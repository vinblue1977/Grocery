/** Which part of the shop an item is in, so a to-buy list can follow the walk through the store. */
import { emojiFor } from './emoji';

/** In walking order. One order for every store. */
export const AISLES = ['Produce', 'Dairy & Eggs', 'Meat & Fish', 'Pantry', 'Frozen', 'Household', 'Other'] as const;
export type Aisle = (typeof AISLES)[number];

// The item's picture already says what kind of thing it is; anything without a picture listed here is "Other".
const EMOJI: Partial<Record<Aisle, string>> = {
  Produce: '🍌 🍎 🍑 🍊 🍋 🍇 🍓 🍉 🥭 🍍 🥥 🍅 🥕 🥔 🍠 🧅 🧄 🫚 🌶️ 🫑 🥒 🥬 🥦 🌽 🍆 🥑 🍄 🌿',
  'Dairy & Eggs': '🥛 🧀 🧈 🥚 🍦',
  'Meat & Fish': '🍗 🥩 🥓 🐟 🍤',
  Pantry: '🍞 🫓 🥐 🍚 🌾 🫘 🍝 🍜 🍲 🥣 🧂 🍬 🍯 🫒 🥜 🧆 🫙 🥫 ☕ 🍵 🧃 💧 🥤 🍺 🍷 🍪 🍫 🍿 🍟',
  Frozen: '🍨',
  Household: '🧻 🧼 🧽 🪥 🍼 🐾 🕯️ 🔋 💡',
};

const BY_EMOJI = new Map<string, Aisle>();
for (const [aisle, emojis] of Object.entries(EMOJI)) for (const emoji of emojis.split(' ')) BY_EMOJI.set(emoji, aisle as Aisle);

export function aisleFor(name: string): Aisle {
  const lower = name.toLowerCase();
  if (/\bfrozen\b/.test(lower)) return 'Frozen'; // wins over the food word: frozen peas, frozen chicken
  if (/\bcoconut milk\b/.test(lower)) return 'Pantry'; // shares the coconut's picture but comes in a can
  if (/\b(toilet paper|paper towels?|foil|trash bags?)\b/.test(lower)) return 'Household';
  if (/\bhot ?dogs?\b(?! buns?)/.test(lower)) return 'Meat & Fish'; // not a pet, despite the "dog"
  if (/\b(hot sauce|coconut oil|(curry|chill?i|garlic) powder|(chick|split) peas?)\b/.test(lower)) return 'Pantry';
  // Peas have no picture, so anything else that has one ("pea soup") still goes by it.
  return BY_EMOJI.get(emojiFor(name)) ?? (/\bpeas?\b/.test(lower) ? 'Produce' : 'Other');
}

/** The non-empty sections in walking order; items keep their order within one. */
export function byAisle<T extends { name: string }>(items: T[]): { aisle: Aisle; items: T[] }[] {
  const found = items.map((item) => ({ item, aisle: aisleFor(item.name) }));
  return AISLES.map((aisle) => ({ aisle, items: found.filter((f) => f.aisle === aisle).map((f) => f.item) })).filter((s) => s.items.length > 0);
}

const KEY = 'grocery.shut-aisles';

/** The sections this device has collapsed. */
export function loadShut(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return new Set(Array.isArray(saved) ? saved.filter((s): s is string => typeof s === 'string') : []);
  } catch {
    return new Set(); // blocked or garbled storage: everything open
  }
}

export function saveShut(shut: Set<string>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...shut]));
  } catch {
    // Not remembering is fine.
  }
}
