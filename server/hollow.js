// THE HOLLOW, server half: every item move the Hollow window can ask for, as pure functions of the
// character record (no sockets, no zones, no proximity). game.js's handleStash owns the gates
// (trade lock, a Hollow door within reach on the same layer) and the replies; this file owns what
// actually happens to the items, so the rules can be tested without standing a world up.
//
// THE ONE INVARIANT: an item is never destroyed or duplicated. Every function here moves units from
// one array to another and settles the source by exactly the number of units that landed. A move
// that cannot land anything changes nothing and returns 0.
//
// Stacks merge by base id, the same rule loot.js addItem has always used for the pack, so a stack
// that merges in the Hollow is a stack that would have merged picking it up.

import { maxStack, invSlot } from '../shared/items.js';
import { hollowSlots, HOLLOW_BACK_CEIL } from '../shared/hollow.js';
import { hotbarSlots } from '../shared/hotbar.js';

// Grow the stored Hoard to its capacity in place. Never shrinks it (plan §5.5), so this is safe to
// call on every open and every move: it is what makes a 'treeform' unlock granted LIVE (by the
// later tree lane) turn into ten real slots without waiting for the next load's sanitiser.
export function growHollow(char) {
  if (!Array.isArray(char.stash)) char.stash = [];
  const want = hollowSlots(char);
  let grew = false;
  while (char.stash.length < want) { char.stash.push(null); grew = true; }
  return grew;
}

const unitsOf = (it) => (maxStack(it.b) > 1 ? (it.q || 1) : 1);

// Move units of from[i] into `to`: into same-base stacks with room first, then the first empty
// slot. `one` moves a single unit off a stack (shift-click or a long-press); otherwise the whole
// stack moves (a plain click, "Empty your cheeks", the pack's Deposit button). Returns the number
// of units that landed; the source keeps the rest.
//
// A whole item landing in an empty slot is the SAME object moving, not a copy, so anything that
// holds a reference to it (the trade escrow's checks, the tests) sees one item change arrays.
export function moveInto(from, i, to, { one = false } = {}) {
  const item = from[i];
  if (!item || typeof item !== 'object') return 0;
  const max = maxStack(item.b);
  const have = unitsOf(item);
  let want = one ? 1 : have;
  let moved = 0;
  if (max > 1) {
    for (let j = 0; j < to.length && want > 0; j++) {
      const s = to[j];
      if (s && s !== item && s.b === item.b && (s.q || 1) < max) {
        const t = Math.min(max - (s.q || 1), want);
        s.q = (s.q || 1) + t;
        want -= t;
        moved += t;
      }
    }
  }
  if (want > 0) {
    const free = to.indexOf(null);
    if (free !== -1) {
      if (moved === 0 && want === have) {
        to[free] = item;         // the whole thing moves: same object, source emptied below
        from[i] = null;
        return have;
      }
      const part = { ...item };
      if (max > 1) part.q = want; else delete part.q;
      to[free] = part;
      moved += want;
      want = 0;
    }
  }
  if (moved > 0) {
    const left = have - moved;
    if (left <= 0) from[i] = null;
    else item.q = left;
  }
  return moved;
}

export function depositMany(char, idx) {
  const seen = new Set(hotbarSlots(char.inv)); // pre-seeded: the hotbar's slots are never visited
  let moved = 0;
  let stayed = 0;
  for (const raw of Array.isArray(idx) ? idx : []) {
    const i = invSlot(raw, char.inv.length);
    if (i < 0 || seen.has(i)) continue;
    seen.add(i);
    const it = char.inv[i];
    if (!it || it.b === 'parcel') continue;
    if (moveInto(char.inv, i, char.stash) > 0) moved++;
    if (char.inv[i]) stayed++;
  }
  return { moved, stayed };
}

// Take one entry off the back shelf into the pack (withdraw only: nothing ever deposits there).
// The shelf is kept compact (no holes) and the field is removed when it empties, so a record that
// never had anything roll home never carries the field at all. Returns the units moved.
export function takeFromBack(char, i) {
  const back = Array.isArray(char.hollowBack) ? char.hollowBack : null;
  if (!back) return 0;
  const k = invSlot(i, Math.min(back.length, HOLLOW_BACK_CEIL));
  if (k < 0 || !back[k]) return 0;
  const n = moveInto(back, k, char.inv);
  const left = back.filter(Boolean);
  if (left.length) char.hollowBack = left;
  else delete char.hollowBack;
  return n;
}
