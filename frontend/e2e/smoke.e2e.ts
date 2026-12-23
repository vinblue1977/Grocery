// Browser smoke test: the built app in WebKit at an iPhone size, on invented data (see fixtures.ts).
import { expect, type Page, test as base } from '@playwright/test';

import type { Snapshot } from '../src/api';
import { serve, SESSION } from './fixtures';

/** Every test fails on a console error, an uncaught exception or a request the fake API does not answer. */
const test = base.extend<{ signedIn: boolean; writes: { call: string; body: unknown }[] }>({
  signedIn: [true, { option: true }],
  writes: [
    async ({ page, baseURL, signedIn }, use) => {
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(e.message));
      const { writes, unexpected } = await serve(page, new URL(baseURL ?? '').origin);
      if (signedIn) await page.addInitScript((session) => localStorage.setItem('grocery.session', JSON.stringify(session)), SESSION);
      await use(writes);
      expect(errors, 'console errors').toEqual([]);
      expect(unexpected, 'requests nothing answers').toEqual([]);
    },
    { auto: true },
  ],
});

async function fitsTheScreen(page: Page) {
  const { wide, width } = await page.evaluate(() => ({ wide: document.documentElement.scrollWidth, width: window.innerWidth }));
  expect(width, 'the page was zoomed out to fit something').toBe(page.viewportSize()?.width);
  expect(wide, 'horizontal page scroll').toBeLessThanOrEqual(width);
}

const toBuy = (page: Page) => page.getByRole('region', { name: 'To buy' });

test('adds an item, ticks it off and keeps it in the cart after a reload', async ({ page, writes }) => {
  await page.goto('/');
  await expect(toBuy(page).getByText('Milk')).toBeVisible();
  await fitsTheScreen(page);

  await page.getByPlaceholder('Add item to Costco…').fill('Bananas');
  await page.getByRole('button', { name: 'Add item', exact: true }).click();
  await expect(toBuy(page).getByText('Bananas')).toBeVisible();

  // The sync that shows the tick on the server's side: waiting for it means the reload can't cut a request off.
  const synced = page.waitForResponse(
    async (r) => r.url().endsWith('/sync') && ((await r.json()) as Snapshot).items.some((i) => i.name === 'Bananas' && i.checked),
  );
  await page.getByRole('button', { name: 'Check off Bananas' }).click();
  const cart = page.getByRole('region', { name: 'In cart' });
  await expect(cart.getByText('Bananas')).toBeVisible();
  await synced;
  expect(writes.map((w) => w.call.split('/').slice(0, 2).join('/'))).toEqual(['POST /items', 'PATCH /items']);
  expect(writes[1]?.body).toEqual({ checked: true });

  // Without the saved list and queue, only the server can put Bananas in the cart after the reload.
  await page.evaluate(() => {
    localStorage.removeItem('grocery.snapshot');
    localStorage.removeItem('grocery.queue');
  });
  await page.reload();
  await expect(cart.getByText('Bananas')).toBeVisible();
});

test('switches stores and shows them all together', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Patel' }).click();
  await expect(toBuy(page).getByText('Basmati rice')).toBeVisible();
  await expect(toBuy(page).getByText('Milk')).toBeHidden();

  await page.getByRole('tab', { name: 'All' }).click();
  await expect(toBuy(page).getByText('Basmati rice')).toBeVisible();
  await expect(toBuy(page).getByText('Milk')).toBeVisible();
  await fitsTheScreen(page);
});

test('opens Settings and comes back', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText('Appearance')).toBeVisible();
  await fitsTheScreen(page);
  await page.goBack();
  await expect(toBuy(page).getByText('Milk')).toBeVisible();
});

test.describe('signed out', () => {
  test.use({ signedIn: false });

  test('shows the welcome screen', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Create household' })).toBeVisible();
    await fitsTheScreen(page);
  });
});
