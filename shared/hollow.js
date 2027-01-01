
export const HOLLOW_SLOTS_BASE = 20;   // every squirrel, from the first day (today's stash)
export const HOLLOW_SLOTS_TREE = 30;   // +10 at the tree calling (plan §5.4)
export const TREEFORM_UNLOCK = 'treeform';

// A CORRUPTION CEILING, not a capacity: the only thing it ever trims is EMPTY trailing slots of a
// stored array longer than this (a hand-edited or damaged record). An item is never trimmed, at
// any index: the array keeps every slot up to the last one that holds anything. No legitimate
// Hollow comes near it (30 in v1; the plan's crafted shelf would be a few more).
export const HOLLOW_SLOTS_CEIL = 120;

// The back shelf (plan §5.4): a withdraw-only list for items that roll home from caches. Only the
// caching lane ever adds to it, and the plan bounds it by the cache cap (12). This is again a
// corruption ceiling far above that, so a future cap change can never make the sanitiser the
// thing that drops an item.
export const HOLLOW_BACK_CEIL = 64;

// Capacity: 20, or 30 for a tree squirrel. Garbage-shaped `unlocks` (absent, not an array) reads
// as a ground squirrel, which is the safe answer because the stored length is kept regardless.
export function hollowSlots(char) {
  const u = char && Array.isArray(char.unlocks) ? char.unlocks : null;
  return u && u.includes(TREEFORM_UNLOCK) ? HOLLOW_SLOTS_TREE : HOLLOW_SLOTS_BASE;
}

// How long the stored Hoard array must be after a load: max(stored length, capacity), never less.
// Past the corruption ceiling only EMPTY trailing slots are dropped (see HOLLOW_SLOTS_CEIL).
export function hollowLength(stored, char) {
  const src = Array.isArray(stored) ? stored : [];
  let keep = src.length;
  if (keep > HOLLOW_SLOTS_CEIL) {
    let last = -1;
    for (let i = src.length - 1; i >= 0; i--) {
      if (src[i] && typeof src[i] === 'object') { last = i; break; }
    }
    keep = Math.max(HOLLOW_SLOTS_CEIL, last + 1);
  }
  return Math.max(keep, hollowSlots(char));
}
