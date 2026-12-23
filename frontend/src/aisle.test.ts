import { describe, expect, it } from 'vitest';
import { aisleFor, byAisle, loadShut, saveShut } from './aisle';

describe('aisleFor', () => {
  it.each([
    ['bananas', 'Produce'],
    ['sweet potato', 'Produce'],
    ['Milk', 'Dairy & Eggs'],
    ['chicken thighs', 'Meat & Fish'],
    ['basmati rice', 'Pantry'],
    ['peanut butter', 'Pantry'],
    ['coconut milk', 'Pantry'],
    ['frozen peas', 'Frozen'],
    ['ice cream', 'Frozen'],
    ['toilet paper', 'Household'],
    ['paper towel', 'Household'],
    ['AA hooks', 'Other'],
    ['hot dogs', 'Meat & Fish'],
    ['hot dog buns', 'Pantry'],
    ['hot sauce', 'Pantry'],
    ['curry powder', 'Pantry'],
    ['chili powder', 'Pantry'],
    ['garlic powder', 'Pantry'],
    ['coconut oil', 'Pantry'],
    ['peas', 'Produce'],
    ['snap peas', 'Produce'],
    ['split peas', 'Pantry'],
  ])('%s is in %s', (name, aisle) => expect(aisleFor(name)).toBe(aisle));
});

describe('byAisle', () => {
  it('orders the sections by the walk, skips empty ones and keeps item order', () => {
    const items = [{ name: 'soap' }, { name: 'onions' }, { name: 'milk' }, { name: 'bananas' }];
    expect(byAisle(items).map((s) => [s.aisle, s.items.map((i) => i.name)])).toEqual([
      ['Produce', ['onions', 'bananas']],
      ['Dairy & Eggs', ['milk']],
      ['Household', ['soap']],
    ]);
  });
});

describe('collapsed sections', () => {
  it('are remembered, and garbled storage opens everything', () => {
    saveShut(new Set(['Produce']));
    expect([...loadShut()]).toEqual(['Produce']);
    localStorage.setItem('grocery.shut-aisles', '{');
    expect(loadShut().size).toBe(0);
    localStorage.clear();
  });
});
