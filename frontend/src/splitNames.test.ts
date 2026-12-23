import { describe, expect, it } from 'vitest';
import type { Item } from './api';
import { findExisting, pasteNames, splitNames } from './listState';

const item = (over: Partial<Item>): Item => ({ id: 'a', storeId: 's', name: 'Milk', note: '', checked: false, addedBy: 'Victor', updatedAt: 1, ...over });

describe('splitNames', () => {
  it('splits on commas, semicolons and new lines', () => {
    expect(splitNames(' milk, eggs; bread\nrice ,, ')).toEqual(['milk', 'eggs', 'bread', 'rice']);
  });
  it('keeps "and" and a comma between digits, and drops repeats', () => {
    expect(splitNames('mac and cheese, 1,000 island, Milk, milk')).toEqual(['mac and cheese', '1,000 island', 'Milk']);
  });
});

describe('splitNames and digits', () => {
  it('protects only a comma before exactly three digits', () => {
    expect(splitNames('V8,7up')).toEqual(['V8', '7up']);
    expect(splitNames('1,000,000 island, 2,50 kg')).toEqual(['1,000,000 island', '2', '50 kg']);
  });
});

describe('long names with emoji', () => {
  it('does not leave half an emoji when cutting', () => {
    expect(splitNames(`${'a'.repeat(79)}\u{1F95B}`)).toEqual(['a'.repeat(79)]);
  });
});

describe('pasteNames', () => {
  it('strips list markers from pasted lines but not from names', () => {
    const list = '- milk\n* eggs\n\u2022bread\n1. rice\n2) tea\n- [ ] ghee\n[x] salt\n7up\n2% milk\n1.5 l juice';
    expect(pasteNames('', 0, 0, list).text).toBe('milk, eggs, bread, rice, tea, ghee, salt, 7up, 2% milk, 1.5 l juice');
    expect(pasteNames('', 0, 0, '- milk\n').text).toBe('milk');
  });
  it('puts the cursor after what was pasted', () => {
    expect(pasteNames('milk, tea', 4, 4, 'bread\nrice').caret).toBe('milk, bread, rice'.length);
    expect(pasteNames('ab', 1, 1, 'x\n').caret).toBe(2);
  });
  it('pastes one line with a trailing newline as usual', () => {
    expect(pasteNames('almond ', 7, 7, 'milk\n')).toMatchObject({ text: 'almond milk', cut: false });
  });
  it('never wipes or glues onto typed text when a long line does not fit', () => {
    expect(pasteNames('tea', 3, 3, 'x'.repeat(600))).toMatchObject({ text: 'tea', cut: true });
    const long = Array.from({ length: 80 }, (_, i) => `thing ${i}`).join(', ');
    const { text, cut } = pasteNames('tea', 3, 3, long);
    expect(cut).toBe(true);
    expect(text).toMatch(/^tea, thing 0, .*, thing \d+$/);
    expect(text.length).toBeLessThanOrEqual(500);
    expect(pasteNames('tea', 0, 0, long).text).toMatch(/, tea$/);
  });
  it('keeps a pasted list apart from the text around it', () => {
    expect(pasteNames('milk', 4, 4, 'bread\nrice\n').text).toBe('milk, bread, rice');
    expect(pasteNames('milk, tea', 6, 6, 'bread,\r\nrice').text).toBe('milk, bread, rice, tea');
  });
  it('drops whole names from the end of a long paste', () => {
    const { text, cut } = pasteNames('', 0, 0, Array.from({ length: 80 }, (_, i) => `item number ${i}`).join('\n'));
    expect(cut).toBe(true);
    expect(text.length).toBeLessThanOrEqual(500);
    expect(text).toMatch(/, item number \d+$/);
    expect(pasteNames('', 0, 0, 'x'.repeat(600))).toMatchObject({ text: '', cut: true });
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
