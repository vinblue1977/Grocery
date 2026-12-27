import type { Frequent, Item, ItemUpdate, Snapshot, Store } from './api';
import type { Op } from './queue';

/** Pure helpers: what the screen shows, and the instant (optimistic) edits applied before the server answers. */

export const DAY_MS = 86_400_000;

/** A bought repeating item that is waiting for its day to come back; it is not on the list until then. */
export const isResting = (item: Item): boolean => (item.returnsAt ?? 0) > 0;

export function forStore(items: Item[], storeId: string): { toBuy: Item[]; inCart: Item[]; resting: Item[] } {
  const mine = items.filter((item) => item.storeId === storeId);
  const active = mine.filter((item) => !isResting(item));
  return {
    toBuy: active.filter((item) => !item.checked),
    inCart: active.filter((item) => item.checked),
    resting: mine.filter(isResting).sort((a, b) => (a.returnsAt ?? 0) - (b.returnsAt ?? 0) || a.name.localeCompare(b.name)),
  };
}

export function pickStore(stores: Store[], wanted: string | null): string | null {
  return stores.find((store) => store.id === wanted)?.id ?? stores[0]?.id ?? null;
}

export function withNewItem(data: Snapshot, id: string, storeId: string, name: string, addedBy: string): Snapshot {
  const item: Item = { id, storeId, name, note: '', checked: false, addedBy, updatedAt: Date.now() };
  return { ...data, items: [...data.items, item] };
}

export function withNewStore(data: Snapshot, id: string, name: string): Snapshot {
  const order = data.stores.reduce((most, s) => Math.max(most, s.order), -1) + 1;
  return { ...data, stores: [...data.stores, { id, name, order }] };
}

export function withChecked(data: Snapshot, id: string, checked: boolean): Snapshot {
  return { ...data, items: data.items.map((item) => (item.id === id ? { ...item, checked } : item)) };
}

/** The instant version of an item update, including the rest and the interval, which the server turns into a return day. */
export function withItemUpdate(data: Snapshot, id: string, changes: ItemUpdate, now: number): Snapshot {
  const { resting, ...fields } = changes;
  const edit = (item: Item): Item => {
    let next: Item = { ...item, ...fields };
    if (resting === true && (next.repeatDays ?? 0) > 0) next = { ...next, checked: false, returnsAt: now + (next.repeatDays ?? 0) * DAY_MS };
    else if (resting === false) next = { ...next, returnsAt: 0 };
    else if (fields.repeatDays !== undefined && isResting(item)) {
      next = { ...next, returnsAt: (item.returnsAt ?? 0) - (item.repeatDays ?? 0) * DAY_MS + fields.repeatDays * DAY_MS };
    }
    return next;
  };
  return { ...data, items: data.items.map((item) => (item.id === id ? edit(item) : item)) };
}

export function withEditedItem(data: Snapshot, id: string, changes: ItemUpdate): Snapshot {
  return withItemUpdate(data, id, changes, Date.now());
}

export function withoutItem(data: Snapshot, id: string): Snapshot {
  return { ...data, items: data.items.filter((item) => item.id !== id) };
}

/** Done shopping: bought items go, except repeating ones, which rest until their interval is over. */
export function withoutChecked(data: Snapshot, storeId: string, now = Date.now()): Snapshot {
  const items = data.items.flatMap((item): Item[] => {
    if (item.storeId !== storeId || !item.checked || isResting(item)) return [item];
    const days = item.repeatDays ?? 0;
    return days > 0 ? [{ ...item, checked: false, returnsAt: now + days * DAY_MS }] : [];
  });
  return { ...data, items };
}

export function withoutStore(data: Snapshot, id: string): Snapshot {
  return {
    stores: data.stores.filter((s) => s.id !== id),
    items: data.items.filter((item) => item.storeId !== id),
    frequent: data.frequent.filter((f) => f.storeId !== id),
  };
}

export function withRenamedStore(data: Snapshot, id: string, name: string): Snapshot {
  return { ...data, stores: data.stores.map((s) => (s.id === id ? { ...s, name } : s)) };
}

/** The stores in the order of `ids`; ones not named stay after them, as the server does it. */
export function withStoreOrder(data: Snapshot, ids: string[]): Snapshot {
  const rank = (s: Store) => (ids.includes(s.id) ? ids.indexOf(s.id) : ids.length);
  return { ...data, stores: [...data.stores].sort((a, b) => rank(a) - rank(b)).map((s, order) => ({ ...s, order })) };
}

/** True when `itemId` is the only thing left to buy in its store, so ticking it empties the store. */
export function isLastToBuy(items: Item[], storeId: string, itemId: string): boolean {
  const left = items.filter((i) => i.storeId === storeId && !i.checked && !isResting(i)); // resting items are not on the list
  return left.length === 1 && left[0]?.id === itemId;
}

/** The store after this one in tab order (wrapping round), or null when there is no other store. */
export function nextStore(stores: Store[], storeId: string): Store | null {
  const at = stores.findIndex((s) => s.id === storeId);
  if (at < 0 || stores.length < 2) return null;
  return stores[(at + 1) % stores.length] ?? null;
}

const SUGGESTION_LIMIT = 12;

/**
 * The names to offer as chips for one store. Normally ones already on the to-buy list are left out and typing narrows the
 * row (autocomplete); `all` (Edit mode) lists every one so each can be pinned or removed.
 */
export function suggestionsFor(data: Snapshot, storeId: string, typed: string, all = false): Frequent[] {
  const onList = new Set(data.items.filter((i) => i.storeId === storeId && !i.checked).map((i) => i.name.toLowerCase()));
  const needle = typed.trim().toLowerCase();
  const mine = data.frequent.filter((f) => f.storeId === storeId);
  if (all) return mine;
  return mine.filter((f) => !onList.has(f.name.toLowerCase()) && f.name.toLowerCase().includes(needle)).slice(0, SUGGESTION_LIMIT);
}

export function withPinned(data: Snapshot, storeId: string, name: string, pinned: boolean): Snapshot {
  const same = (f: Frequent) => f.storeId === storeId && f.name.toLowerCase() === name.toLowerCase();
  return { ...data, frequent: data.frequent.map((f) => (same(f) ? { ...f, pinned } : f)) };
}

export function withoutFrequent(data: Snapshot, storeId: string, name: string): Snapshot {
  return { ...data, frequent: data.frequent.filter((f) => !(f.storeId === storeId && f.name.toLowerCase() === name.toLowerCase())) };
}

/**
 * Applies a queued edit to a snapshot, the same way the instant (optimistic) edit did. An edit whose target is gone
 * (or, for an add, already there) changes nothing, so re-applying the queue on top of a fresh server snapshot is safe.
 */
export function applyOp(data: Snapshot, op: Op): Snapshot {
  switch (op.kind) {
    case 'addItem': {
      if (data.items.some((i) => i.id === op.id) || !data.stores.some((s) => s.id === op.storeId)) return data;
      const added = withNewItem(data, op.id, op.storeId, op.name, op.addedBy ?? '');
      return op.note ? { ...added, items: added.items.map((i) => (i.id === op.id ? { ...i, note: op.note ?? '' } : i)) } : added;
    }
    case 'updateItem':
      return withItemUpdate(data, op.id, op.changes, Date.now());
    case 'deleteItem':
      return withoutItem(data, op.id);
    case 'clearChecked':
      return withoutChecked(data, op.storeId);
    case 'addStore':
      return data.stores.some((s) => s.id === op.id) ? data : withNewStore(data, op.id, op.name);
    case 'orderStores':
      return withStoreOrder(data, op.ids);
    case 'renameStore':
      return withRenamedStore(data, op.id, op.name);
    case 'deleteStore':
      return withoutStore(data, op.id);
    case 'setFrequent': {
      const hidden = op.changes.hidden ? withoutFrequent(data, op.storeId, op.name) : data;
      return op.changes.pinned === undefined ? hidden : withPinned(hidden, op.storeId, op.name, op.changes.pinned);
    }
  }
}

export const applyOps = (data: Snapshot, ops: Op[]): Snapshot => ops.reduce(applyOp, data);

const sameName = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

export const MAX_NAME = 80;
export const MAX_ADD_TEXT = 500;

// "1,000" is one number, not two names: only a comma followed by exactly three digits is protected ("V8,7up" still splits).
// The stand-in is one character, so positions in the text do not move.
const protect = (text: string) => text.replace(/(\d),(?=\d{3}(?!\d))/g, '$1\u0000');

/** The names in a line as typed, before they are capped or de-duplicated. "and" never splits. */
export const splitParts = (text: string): string[] =>
  protect(text)
    .split(/[,;\n]/)
    .map((part) => part.replaceAll('\u0000', ',').trim())
    .filter(Boolean);

/** "milk, eggs; bread" as separate names, each once and at most MAX_NAME long. */
export function splitNames(text: string): string[] {
  const seen = new Set<string>();
  return splitParts(text)
    .map((part) => part.slice(0, MAX_NAME).replace(/[\uD800-\uDBFF]$/, '').trim()) // never half of an emoji
    .filter((name) => {
      const key = sameName(name);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

// "- ", "* ", "1. ", "2) ", "[ ] " or a bullet at the start of a copied line. Numbers and dashes need a space after them, so
// "7up", "2% milk" and "1.5 l juice" are left alone.
const unmark = (line: string) => line.replace(/^\s*(?:(?:(?:[-*]|\d{1,3}[.)])(?=\s|$)|\[[ xX]?\]|[\u2022\u2023\u25E6\u25AA\u2610\u2611\u2713\u2714])\s*)+/, '');

/**
 * The add box after pasting `pasted` over `value[from:to]`. A one-line paste goes in as usual. A list on several lines, or
 * anything too long for the box, is kept apart from the typed text with commas; if it is still too long, whole names are
 * dropped from the end of the paste (never typed text, never half a name) and `cut` says so. `caret` is the end of what
 * went in.
 */
export function pasteNames(value: string, from: number, to: number, pasted: string): { text: string; cut: boolean; caret: number } {
  const isList = /[\r\n]/.test(pasted.trim());
  const line = pasted.replace(/^[\r\n]+|[\r\n]+$/g, '');
  const insert = line === pasted ? line : unmark(line); // a copied whole line may carry its list marker
  const plain = value.slice(0, from) + insert + value.slice(to);
  if (!isList && plain.length <= MAX_ADD_TEXT) return { text: plain, cut: false, caret: from + insert.length };
  const bare = (part: string) => part.replace(/^[\s,;]+|[\s,;]+$/g, '');
  const before = bare(value.slice(0, from));
  const after = bare(value.slice(to));
  let middle = pasted.split(/[\r\n]+/).map((l) => bare(unmark(l))).filter(Boolean).join(', ');
  const room = MAX_ADD_TEXT - [before, after].reduce((used, part) => used + (part ? part.length + 2 : 0), 0);
  const cut = middle.length > room;
  if (cut) {
    const head = protect(middle).slice(0, Math.max(room + 1, 0));
    middle = middle.slice(0, Math.max(head.lastIndexOf(','), head.lastIndexOf(';'), 0)).trimEnd();
    if (!middle) return { text: value, cut, caret: from };
  }
  return { text: [before, middle, after].filter(Boolean).join(', '), cut, caret: [before, middle].filter(Boolean).join(', ').length };
}

export interface Match {
  item: Item;
  where: 'list' | 'cart' | 'resting';
}

/** The item of this name already in this store: the to-buy one first, then one in the cart, then one coming back. */
export function findExisting(items: Item[], storeId: string, name: string): Match | null {
  const key = sameName(name);
  const { toBuy, inCart, resting } = forStore(items, storeId);
  for (const [where, list] of [['list', toBuy], ['cart', inCart], ['resting', resting]] as const) {
    const item = list.find((i) => sameName(i.name) === key);
    if (item) return { item, where };
  }
  return null;
}
