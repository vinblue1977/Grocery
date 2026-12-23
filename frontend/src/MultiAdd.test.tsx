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
const button = (label: string) => Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label) as HTMLButtonElement;
const click = async (label: string) => {
  act(() => button(label).click());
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
const nudge = () => root.querySelector('.nudge')?.textContent ?? '';

beforeEach(async () => {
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

describe('duplicate nudge', () => {
  it('asks before adding a name already to buy, and adds it only on "Add anyway"', async () => {
    type('milk');
    await submit();
    expect(nudge()).toContain('Milk is already on Costco');
    expect(api.addItem).not.toHaveBeenCalled();
    await click('Add anyway');
    expect(api.addItem).toHaveBeenCalledWith('c', 'milk', undefined, expect.any(String));
    expect(nudge()).toBe('');
  });

  it('"OK" adds nothing and empties the box', async () => {
    type('milk');
    await submit();
    await click('OK');
    expect(input().value).toBe('');
    expect(api.addItem).not.toHaveBeenCalled();
  });

  it('puts an item in the cart back on the list', async () => {
    type('eggs');
    await submit();
    expect(nudge()).toContain('already in the cart');
    await click('Put back on list');
    expect(api.updateItem).toHaveBeenCalledWith('eggs', { checked: false });
    expect(api.addItem).not.toHaveBeenCalled();
  });

  it('brings a coming-back item back instead of making a second one', async () => {
    type('Tea');
    await submit();
    expect(nudge()).toContain('Tea is coming back');
    act(() => (root.querySelector('.nudge .pri') as HTMLElement).click());
    await flush();
    expect(api.updateItem).toHaveBeenCalledWith('tea', { resting: false });
    expect(api.addItem).not.toHaveBeenCalled();
  });
});

describe('several at once', () => {
  it('previews, adds the new ones, brings back the others, and Undo reverses it all', async () => {
    type('milk, eggs, tea, bread');
    expect(root.querySelector('.prev')?.textContent).toContain('Adds 3 items');
    expect(root.querySelector('.prev .skip')?.textContent).toBe('milk · on list');
    await submit();
    expect(api.addItem).toHaveBeenCalledTimes(1);
    expect(api.addItem).toHaveBeenCalledWith('c', 'bread', undefined, expect.any(String));
    expect(api.updateItem).toHaveBeenCalledWith('eggs', { checked: false });
    expect(api.updateItem).toHaveBeenCalledWith('tea', { resting: false });
    expect(root.textContent).toContain('Added 3 · Milk was already there');
    await click('Undo');
    const id = vi.mocked(api.addItem).mock.calls[0]?.[3];
    expect(api.deleteItem).toHaveBeenCalledWith(id);
    expect(api.updateItem).toHaveBeenCalledWith('eggs', { checked: true });
    expect(api.updateItem).toHaveBeenCalledWith('tea', { resting: true });
  });

  it('treats a name repeated in one line as a single add', async () => {
    type('milk, MILK ,');
    await submit();
    expect(nudge()).toContain('already on Costco'); // one distinct name: the single-item question
  });

  it('turns a pasted multi-line list into separate names', () => {
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => 'bread\nrice\n' } });
    act(() => {
      input().dispatchEvent(paste);
    });
    expect(input().value).toBe('bread, rice');
  });
});
