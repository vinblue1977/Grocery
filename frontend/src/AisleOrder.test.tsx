import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, Snapshot } from './api';
import { Lists } from './Lists';
import { useLists } from './useLists';

const snapshot = (): Snapshot => ({
  stores: [{ id: 'c', name: 'Costco', order: 0 }],
  items: [
    { id: 'milk', storeId: 'c', name: 'Milk', note: '', checked: false, addedBy: 'Yara', updatedAt: 1 },
    { id: 'bananas', storeId: 'c', name: 'Bananas', note: '', checked: false, addedBy: 'Yara', updatedAt: 1 },
    { id: 'eggs', storeId: 'c', name: 'Eggs', note: '', checked: true, addedBy: 'Victor', updatedAt: 2 },
    { id: 'tea', storeId: 'c', name: 'Tea', note: '', checked: false, addedBy: 'Victor', updatedAt: 3, repeatDays: 7, returnsAt: Date.now() + 86_400_000 },
  ],
  frequent: [],
});
const session = { token: 't', householdId: 'h', deviceId: 'd', deviceName: 'iPhone', person: 'Victor' };

let api: Api;
let root: HTMLElement;

function Harness() {
  const lists = useLists(api, () => undefined);
  return <Lists api={api} lists={lists} session={session} onOpenSettings={() => undefined} />;
}

const flush = () =>
  act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
const click = async (label: string) => {
  act(() => (Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label) as HTMLButtonElement).click());
  await flush();
};
const input = () => root.querySelector('input[placeholder^="Add item"]') as HTMLInputElement;
const type = (value: string) =>
  act(() => {
    input().value = value;
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = async () => {
  act(() => {
    root.querySelector('form.add')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();
};
const headers = () => Array.from(root.querySelectorAll('.ah')).map((h) => h.textContent?.replace('›', ''));
const header = (aisle: string) => Array.from(root.querySelectorAll('button.ah')).find((h) => h.textContent?.includes(aisle)) as HTMLButtonElement;
const names = () => Array.from(root.querySelectorAll('[aria-label="To buy"] button.nm')).map((n) => n.textContent);

beforeEach(async () => {
  localStorage.clear();
  api = {
    sync: vi.fn().mockImplementation(() => Promise.resolve(snapshot())),
    addItem: vi.fn().mockResolvedValue({}),
    updateItem: vi.fn().mockResolvedValue({}),
    deleteItem: vi.fn().mockResolvedValue(undefined),
  } as unknown as Api;
  root = document.createElement('div');
  document.body.append(root);
  act(() => {
    render(<Harness />, root);
  });
  await flush();
});

afterEach(() => {
  act(() => render(null, root));
  document.body.replaceChildren();
  localStorage.clear();
});

describe('aisle order', () => {
  it('groups To buy under section headers in walking order', () => {
    expect(headers()).toEqual(['Produce1', 'Dairy & Eggs1']);
    expect(names()).toEqual(['Bananas', 'Milk']);
  });

  it('collapses a section, keeps its count and remembers it on this device', () => {
    act(() => header('Produce').click());
    expect(names()).toEqual(['Milk']);
    expect(header('Produce').getAttribute('aria-expanded')).toBe('false');
    expect(headers()[0]).toBe('Produce1');
    expect(localStorage.getItem('grocery.shut-aisles')).toBe('["Produce"]');
    act(() => header('Produce').click());
    expect(names()).toEqual(['Bananas', 'Milk']);
  });

  it('opens a collapsed section when something is added to it', async () => {
    act(() => header('Produce').click());
    type('onions');
    await submit();
    expect(api.addItem).toHaveBeenCalled(); // the stub server's next sync does not know the item
    expect(header('Produce').getAttribute('aria-expanded')).toBe('true');
    expect(localStorage.getItem('grocery.shut-aisles')).toBe('[]');
  });

  it('shows a collapsed section while the duplicate question points at a row in it', async () => {
    act(() => header('Produce').click());
    type('bananas');
    await submit();
    expect(names()).toContain('Bananas');
  });

  it('drops the headers when only one section is left', () => {
    act(() => (root.querySelector('[aria-label="Check off Bananas"]') as HTMLButtonElement).click());
    expect(headers()).toEqual([]);
    expect(names()).toEqual(['Milk']);
  });

  const produce = () => header('Produce').getAttribute('aria-expanded');
  const collapse = () => act(() => header('Produce').click());

  it('lets a header tap win over a highlight holding the section open', async () => {
    collapse();
    type('bananas');
    await submit();
    expect(produce()).toBe('true');
    collapse();
    expect(produce()).toBe('false');
    expect(names()).not.toContain('Bananas');
  });

  it('opens a tapped-shut section again when the same name is typed later', async () => {
    collapse();
    type('bananas');
    await submit();
    collapse(); // shut it while the question points at the row
    await click('OK');
    expect(produce()).toBe('false');
    type('bananas');
    await submit();
    expect(produce()).toBe('true');
    expect(root.querySelector('.it.fresh')?.textContent).toContain('Bananas');
  });

  it('reopens the section of an item put back from the cart', async () => {
    act(() => header('Dairy').click());
    act(() => (root.querySelector('[aria-label="Put Eggs back"]') as HTMLButtonElement).click());
    await flush();
    expect(localStorage.getItem('grocery.shut-aisles')).toBe('[]');
  });

  it('reopens the section of a deleted item brought back with Undo', async () => {
    const more = snapshot();
    more.items.push({ id: 'onions', storeId: 'c', name: 'Onions', note: '', checked: false, addedBy: 'Victor', updatedAt: 4 });
    vi.mocked(api.sync).mockImplementation(() => Promise.resolve(more));
    act(() => render(null, root));
    act(() => render(<Harness />, root));
    await flush();
    act(() => (root.querySelector('[aria-label="Delete Bananas"]') as HTMLButtonElement).click());
    collapse(); // Onions keeps the Produce header on screen while Bananas is gone
    expect(produce()).toBe('false');
    await click('Undo');
    expect(produce()).toBe('true');
    expect(names()).toContain('Bananas');
  });

  it('reopens every section a several-at-once add touches', async () => {
    localStorage.setItem('grocery.shut-aisles', '["Produce","Pantry"]');
    act(() => render(null, root));
    act(() => render(<Harness />, root));
    await flush();
    type('onions, rice');
    await submit();
    expect(localStorage.getItem('grocery.shut-aisles')).toBe('[]');
  });
});
