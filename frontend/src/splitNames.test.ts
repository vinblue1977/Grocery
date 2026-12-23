import { describe, expect, it } from 'vitest';
import type { Item } from './api';
import { findExisting, splitNames } from './listState';

const item = (over: Partial<Item>): Item => ({ id: 'a', storeId: 's', name: 'Milk', note: '', checked: false, addedBy: 'Victor', updatedAt: 1, ...over });

describe('splitNames', () => {
  it('splits on commas, semicolons and new lines', () => {
    expect(splitNames(' milk, eggs; bread\nrice ,, ')).toEqual(['milk', 'eggs', 'bread', 'rice']);
  });
  it('keeps "and" and a comma between digits, and drops repeats', () => {
    expect(splitNames('mac and cheese, 1,000 island, Milk, milk')).toEqual(['mac and cheese', '1,000 island', 'Milk']);
  });
});

describe('findExisting', () => {
  it('matches the same store only, ignoring case and spacing', () => {
    expect(findExisting([item({ name: 'Olive  Oil' })], 's', ' olive oil ')?.where).toBe('list');
    expect(findExisting([item({})], 'other', 'milk')).toBeNull();
  });
  it('prefers to-buy, then cart, then coming back', () => {
    const resting = item({ id: 'r', returnsAt: 5 });
    const cart = item({ id: 'c', checked: true });
    expect(findExisting([resting], 's', 'milk')?.where).toBe('resting');
    expect(findExisting([resting, cart], 's', 'milk')?.where).toBe('cart');
    expect(findExisting([resting, cart, item({})], 's', 'milk')?.where).toBe('list');
  });
});
