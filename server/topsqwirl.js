// TOP SQWIRL — who wears the crown, and the one place that decides it.
//
// THE BOARD. The game has exactly one board a player already reads as "the ranking": the 🏆
// window, titled TOP SQWIRLS, fed by game.js handleLeaderboard. Its order is `level` descending,
// `xp` descending, with `usedCustom` characters filtered out (WP-2: a character that has ever
// carried a custom item is a sandbox toy, not a ranked record). The Top Sqwirl is row 1 of THAT
// board and nothing else. The alternative candidate was the deepest Endless Depths landing
// (char.deepest), which the same window prints as a sub-line — rejected because it is a
// SECONDARY stat on the level board, not a board of its own: nothing sorts by it, and crowning a
// player who is #40 on the only visible ranking would read as a bug. So: level/XP, and the crown
// is literally "the sqwirl at the top of the list the 🏆 window already shows you".
//
// PURE BY DESIGN. pickTopSqwirl takes an iterable of character records and returns a NAME. It
// imports nothing, touches no store and sends no frame, so test/topsqwirl.mjs can lock the
// eligibility rules and the tie rule against hand-built records with no server booted.
//
// ELIGIBILITY, and why each exclusion is here rather than in the caller:
//   · usedCustom — the leaderboard's own exclusion. If the crown used a different rule the
//     nameplate and the 🏆 window would disagree about who is #1, which is the one thing this
//     feature must never do.
//   · guest — a guest record lives in memory for the length of one socket and is never in
//     `characters` (persistence.js makeGuestCharacter), so allCharacters() already cannot yield
//     one. Checked anyway, and tested, because "already impossible" is a property of a DIFFERENT
//     file: the day a guest is handed to this function the crown must not float away when they
//     close the tab.
//   · a nameless / non-object record — defensive only.
//
// THE TIE RULE: "earliest to reach the value keeps it", with NOTHING NEW PERSISTED.
// A true answer would need a timestamp of the moment a character reached its current (level, xp),
// which nothing in the save records. Two existing facts stand in for it, in order:
//   1. THE INCUMBENT WINS A TIE. Whoever already holds the crown got to that value first, by
//      definition, because they were crowned before the challenger drew level. This is the rule
//      doing the real work: it means passing the holder requires strictly BEATING them, and it
//      makes the crown stable instead of flapping between two equal characters on every refresh.
//   2. COLD START falls back to `createdAt` ascending, then name ascending. On a fresh process
//      there is no incumbent to defer to, and the older account is the better guess at "got there
//      first"; the name is the last resort so the answer is deterministic rather than dependent on
//      map insertion order.
// The holder is DERIVED, every time, from records the ranking already persists. Nothing about the
// crown is written to disk, so it cannot drift out of agreement with the board.

// Is this record allowed to hold the crown at all?
export function eligibleForCrown(c) {
  if (!c || typeof c !== 'object') return false;
  if (typeof c.name !== 'string' || !c.name) return false;
  if (c.guest) return false;
  if (c.usedCustom) return false;
  return true;
}

// The board's comparator, in one place: negative if `a` outranks `b`. `incumbent` is the current
// holder's name, which breaks a dead-level tie in their favour (rule 1 above).
function compare(a, b, incumbent) {
  const al = a.level | 0, bl = b.level | 0;
  if (al !== bl) return bl - al;
  const ax = a.xp | 0, bx = b.xp | 0;
  if (ax !== bx) return bx - ax;
  if (incumbent) {
    if (a.name === incumbent) return -1;
    if (b.name === incumbent) return 1;
  }
  const ac = a.createdAt || 0, bc = b.createdAt || 0;
  if (ac !== bc) return ac - bc; // older account first
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

// The whole decision. Returns the holder's NAME, or null when nobody is eligible.
export function pickTopSqwirl(chars, incumbent = null) {
  let best = null;
  for (const c of chars || []) {
    if (!eligibleForCrown(c)) continue;
    if (!best || compare(c, best, incumbent) < 0) best = c;
  }
  return best ? best.name : null;
}

// ---------------------------------------------------------------------------
// The live holder
// ---------------------------------------------------------------------------
// Session state, not saved state: one name, recomputed from the store on the events that can move
// it. Kept in this module rather than in game.js's S so the change detector and the rule that
// feeds it are read together, and so a test can drive a whole handoff with no world booted.
let holder = null;

export function topSqwirlName() { return holder; }

// THE FLAG, in one place. Every payload that carries the crown (publicPlayer, the leaderboard
// rows, the 👁 roster) spreads THIS, so "present only on the holder" is a property of one
// function rather than three copies of a ternary that can drift apart. Returns an EMPTY object
// for everybody else — spread adds no key at all, so JSON.stringify emits the same bytes it
// emitted before this feature existed and an old client sees an unchanged frame.
export function crownFlag(name) {
  return name && name === holder ? { top: 1 } : {};
}

// Test/boot seam. Sets the holder WITHOUT announcing — used to seed a fixture and to reset
// between cases, never on a live handoff (that is refreshTopSqwirl's job).
export function setTopSqwirl(name) { holder = name || null; }

// Recompute and, IF AND ONLY IF the holder actually changed, call `announce(from, to)` exactly
// once. Returns the {from, to} of the change, or null when nothing moved — so a caller can be
// hammered (level-up fires on every ding) without the world hearing about it.
export function refreshTopSqwirl(chars, announce) {
  const next = pickTopSqwirl(chars, holder);
  if (next === holder) return null;
  const from = holder;
  holder = next;
  if (typeof announce === 'function') announce(from, next);
  return { from, to: next };
}
