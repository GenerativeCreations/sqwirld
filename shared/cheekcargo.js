
export const CHEEK_LEVELS = 6; // 0 = empty-cheeked … 5 = fully stuffed

export const CHEEK_REST = 2;

// The cheek value the renderer wants, 0..10 (the head's pouch morph weight is cheeks / 10, face.js
// cheekWeight; 0 reads as lean, 10 as full pouches). Spread the LEVELS evenly across that range.
export function cheekValueForLevel(level) {
  const l = Math.max(0, Math.min(CHEEK_LEVELS - 1, Math.round(level || 0)));
  return Math.round((l / (CHEEK_LEVELS - 1)) * 10);
}

/**
 * How full does the pack have to be before the cheeks visibly fill?
 *
 * @param {number} used  occupied bag slots (0 .. capacity)
 * @param {number} capacity  the character's bagSlots — 20 by default, up to 36 with Cheek Pouch
 *                           upgrades crafted at the Nutsmith. NEVER assume 20.
 * @returns {number} a cheek LEVEL, an integer in [0, CHEEK_LEVELS - 1]
 *
 * THE CURVE, and why it is shaped this way:
 *
 * 1. PROPORTIONAL, not absolute. Capacity grows 20 → 36 via Cheek Pouch upgrades. On an absolute
 *    item count, buying an upgrade would make an unchanged haul suddenly look SMALLER — the
 *    upgrade would read as a cosmetic downgrade, which is exactly backwards. Proportional keeps a
 *    bigger pouch neutral: full is full, whatever full means for you.
 *
 * 2. EASED, not linear. Packs sit part-full most of the time, so a straight line would park
 *    players in levels 1–2 and they'd rarely see the effect that justifies the feature. The 0.7
 *    exponent pulls the middle levels forward — a half-full pack already reads as level 3 — so
 *    the progression is legible during ordinary play rather than only at the extremes.
 *
 * 3. THE TOP LEVEL IS EARNED. Level 5 (visibly stuffed) is gated behind ~90% full and cannot be
 *    reached by the eased curve alone. If it showed up at 70% it would stop meaning anything;
 *    reserved, it's a genuine "that sqwirl is hauling" read from across the clearing.
 *
 * 4. EMPTY IS NEUTRAL, NOT GAUNT. Level 0 needs no resting floor: cheeks=0 is pouch weight 0,
 *    the head exactly as modelled (the pouch is a morph of the head's own skin, so there is nothing
 *    to bury or hollow) — an empty pack renders as an ordinary sqwirl face, not a starved one.
 *
 * Guard rails: a corrupt/forged capacity falls back to the base 20 rather than dividing by zero,
 * `used` is clamped into range, and the result is always an integer in [0, CHEEK_LEVELS-1] — this
 * value is written into persisted look data, so NaN must be impossible here.
 */
export function cheekLevelForCargo(used, capacity) {
  const cap = Number.isFinite(capacity) && capacity > 0 ? capacity : 20;
  const u = Number.isFinite(used) ? Math.max(0, Math.min(cap, used)) : 0;
  if (u <= 0) return 0;                                  // empty → ordinary face (see 4)
  const fill = u / cap;                                  // proportional (see 1)
  if (fill >= 0.9) return CHEEK_LEVELS - 1;              // stuffed, earned (see 3)
  const eased = Math.pow(fill, 0.7);                     // mid-levels arrive sooner (see 2)
  const level = Math.round(eased * (CHEEK_LEVELS - 1));
  // Floor at 1 so ANY cargo shows something; cap at LEVELS-2 so only the 90% gate reaches the top.
  return Math.max(1, Math.min(CHEEK_LEVELS - 2, level));
}

export const TREE_FORM = 'tree';
export const isTreeForm = (look) => !!look && typeof look === 'object' && look.form === TREE_FORM;
export const ACORN_CHEEKS = 10; // cheekValueForLevel(CHEEK_LEVELS - 1): the top level's value
// The cheek value for a cargo LEVEL, by form: the pouch's even spread for a ground squirrel, the two
// states for a tree squirrel.
export function cheekValueForForm(level, tree) {
  if (!tree) return cheekValueForLevel(level);
  return Math.round(level || 0) >= CHEEK_LEVELS - 1 ? ACORN_CHEEKS : 0;
}
// Does a tree squirrel with this cheek value hold the acorn? Only the top level's value does: a ground
// value from before the form changed (2..8), the resting cheeks and junk all read as the lean face.
export function carriesAcorn(cheeks) {
  const n = +cheeks;
  return Number.isFinite(n) && n >= ACORN_CHEEKS;
}

// A LOOK CHANGE THAT ONLY MOVES THE POUCHES (the cheeks lane, client side). Cargo cheeks change a few
// times a session and arrive as the same {ev,k:'look'} event as a cosmetic change, and every client used
// to answer it by rebuilding the whole sqwirl. The pouch is a morph weight on the head now
// (public/js/actors.js restyleCheeks, face.js setCheeks), so when nothing BUT `cheeks` differs the
// client eases that weight instead. True only when both looks are objects, `cheeks` differs, and every
// other field is identical (absent and undefined count as the same); anything else rebuilds as before.
export function cheeksOnlyChange(prev, next) {
  if (!prev || !next || typeof prev !== 'object' || typeof next !== 'object') return false;
  if (prev.cheeks === next.cheeks) return false;
  for (const k of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    if (k !== 'cheeks' && prev[k] !== next[k]) return false;
  }
  return true;
}
