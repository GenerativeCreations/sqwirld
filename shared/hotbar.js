import { BASES } from './items.js';

export const HOTBAR_CONSUMABLES = 3;

// Pack slot indices on the hotbar, in hotbar order (at most HOTBAR_CONSUMABLES).
export function hotbarSlots(inv) {
  const out = [];
  for (let i = 0; i < (inv?.length || 0) && out.length < HOTBAR_CONSUMABLES; i++) {
    const it = inv[i];
    if (it && BASES[it.b]?.slot === 'consumable') out.push(i);
  }
  return out;
}
