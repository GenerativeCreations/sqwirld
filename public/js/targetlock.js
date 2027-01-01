// Target lock-on — the PURE half of the targeting path (Wave 11.5, X-6).
//
// Why this file exists: everything the client aims at today is recomputed from scratch
// every time you swing (main.js's nearestEnemyTarget), so the answer changes the moment
// something else wanders closer. That is fine as an assist and useless as a COMMITMENT:
// you cannot fight the caster at the back of a pack, and a spiderling walking between
// you and the Broodmother silently steals your next three swings. A lock is the missing
// idea — "this one, until I say otherwise" — and it is a state machine, not a search.
//
// Kept dependency-free ON PURPOSE (no THREE, no DOM, no `store`), exactly like
// picking.js: main.js flattens `store.enemies` into plain {id,x,y,z,dead,burrowed}
// records and hands them in, which is what makes acquire/cycle/break unit-testable in
// plain Node (test/targetlock.mjs). Everything below is pure — no function here mutates
// the lock it is given; each returns the next lock.
//
// RANGES. Acquisition is deliberately TIGHTER than the break: you can only lock what is
// reasonably at hand (14), but once locked you may chase it to 18 before the lock lets
// go. Without that hysteresis a target hovering at the boundary would flicker in and out
// of lock (and spam the break toast) once per frame. 14 also sits comfortably outside
// the 11 the swing/ability auto-aim uses, so locking never *feels* shorter than hitting.
export const LOCK_ACQUIRE_RANGE = 14;
export const LOCK_BREAK_RANGE = 18;
// Same "roughly the same floor/deck" rule main.js's nearestEnemyTarget uses (it allows 2),
// with a little slack so a target hopping a step doesn't drop the lock.
export const LOCK_LAYER_DY = 2.5;

// A lock is one small immutable record. `id` 0 means "not locked" — enemy ids are
// server-assigned and never 0, so a falsy id is an unambiguous "no target".
export function createLock() {
  return { id: 0, at: 0 };
}
const NO_LOCK = createLock();

function dist2d(c, origin) {
  return Math.hypot(c.x - origin.x, c.z - origin.z);
}

// Is this enemy something a lock may point at right now? Dead and burrowed are the same
// two exclusions the swing's auto-aim applies, plus the layer rule (no locking through
// a floor) and the caller's range.
export function isLockable(c, origin, range = LOCK_ACQUIRE_RANGE) {
  if (!c || !c.id) return false;
  if (c.dead || c.burrowed) return false;
  if (Math.abs((c.y || 0) - (origin.y || 0)) > LOCK_LAYER_DY) return false;
  const d = dist2d(c, origin);
  return Number.isFinite(d) && d <= range;
}

// The cycle order: nearest first, ties broken by id so the order is a pure function of
// the geometry and can never depend on Map iteration order (same rule as picking.js).
export function lockCandidates(cands, origin, range = LOCK_ACQUIRE_RANGE) {
  return (cands || [])
    .filter((c) => isLockable(c, origin, range))
    .map((c) => ({ c, d: dist2d(c, origin) }))
    .sort((a, b) => (a.d !== b.d ? a.d - b.d : (a.c.id || 0) - (b.c.id || 0)))
    .map((x) => x.c);
}

/**
 * Press the lock control (Tab / the 🎯 touch button).
 *
 * ONE BUTTON, THREE OUTCOMES — and the spec's two sentences ("pressing again unlocks"
 * and "pressing with a lock held cycles to the next-nearest") are the same rule seen
 * from two ends: the press walks the distance-ordered list one step, and stepping PAST
 * THE END releases. So with a single enemy on screen, press-again unlocks; with a pack,
 * press-again cycles and the lock only falls off after you've been round them all.
 * That also means the control can never strand you in a lock you can't get out of
 * without a second keybind.
 *
 * @returns { lock, event: 'acquired'|'cycled'|'released'|'none', target }
 *   `target` is the candidate now locked (null when released / nothing to lock).
 */
export function pressLock(lock, cands, origin, now = 0) {
  const list = lockCandidates(cands, origin);
  const cur = lock && lock.id ? lock.id : 0;
  const at = now;
  if (!list.length) {
    // Nothing lockable. A held lock is dropped by checkLock (with its own toast), not
    // here — a press with an empty screen is simply a no-op, never a silent unlock.
    return { lock: cur ? lock : NO_LOCK, event: 'none', target: null };
  }
  const i = list.findIndex((c) => c.id === cur);
  if (i < 0) {
    // Not locked (or locked onto something that just left the candidate set) → nearest.
    return { lock: { id: list[0].id, at }, event: 'acquired', target: list[0] };
  }
  const next = list[i + 1];
  if (!next) return { lock: NO_LOCK, event: 'released', target: null }; // walked off the end
  return { lock: { id: next.id, at }, event: 'cycled', target: next };
}

/**
 * Explicit target selection — clicking/tapping an enemy while locked (W-E2's pick path).
 * EXPLICIT BEATS STICKY: a lock exists to stop the target drifting on its own, not to
 * argue with the player, so a deliberate click always wins and does so with no range or
 * validity test of its own (the click already resolved that enemy on screen; letting the
 * lock second-guess it would reintroduce exactly the "I clicked them and nothing
 * happened" feeling W-E2 removed).
 */
export function setLock(lock, id, now = 0) {
  if (!id) return { lock: NO_LOCK, event: 'released', target: null };
  if (lock && lock.id === id) return { lock, event: 'none', target: null }; // already there
  return { lock: { id, at: now }, event: 'set', target: null };
}

export function clearLock() {
  return { lock: NO_LOCK, event: 'released', target: null };
}

/**
 * Per-tick validity check. `cands` here is EVERY enemy the client knows about, dead ones
 * included — that's what lets a corpse be reported as 'dead' rather than 'gone'.
 *
 * NO AUTO-RELOCK, deliberately: every break returns id 0 and the next target is always a
 * decision the player makes. An auto-relock would quietly re-aim your abilities at
 * something you never chose, which is the exact failure the lock exists to prevent.
 *
 * @returns { lock, broke: null|'dead'|'range'|'gone' }
 */
export function checkLock(lock, cands, origin) {
  if (!lock || !lock.id) return { lock: lock || NO_LOCK, broke: null };
  const c = (cands || []).find((x) => x && x.id === lock.id);
  // 'gone' covers both despawn and a zone change (main.js empties the enemy map on
  // clearZone, so a portal hop lands here) — and burrowing, which makes an enemy
  // untargetable for the swing too, so a lock must not outlive it.
  if (!c || c.burrowed) return { lock: NO_LOCK, broke: 'gone' };
  if (c.dead) return { lock: NO_LOCK, broke: 'dead' };
  if (Math.abs((c.y || 0) - (origin.y || 0)) > LOCK_LAYER_DY) return { lock: NO_LOCK, broke: 'range' };
  if (!(dist2d(c, origin) <= LOCK_BREAK_RANGE)) return { lock: NO_LOCK, broke: 'range' }; // NaN-safe
  return { lock, broke: null };
}

// Toast copy for each break reason, kept beside the state machine so the test can assert
// every reason HAS a message (a break the player can't see is the bug this guards).
export const BREAK_TOAST = {
  dead: '🎯 Lock released: target down.',
  range: '🎯 Lock released: target out of range.',
  gone: '🎯 Lock released: target gone.',
};

/**
 * Which enemy an attack/ability should aim at. This is the whole point of the feature:
 * the LOCK OUTRANKS DISTANCE. `nearest` is whatever main.js's auto-aim would have picked
 * and is used only when nothing is locked.
 */
export function aimTarget(lock, byId, nearest) {
  const locked = lock && lock.id ? byId(lock.id) : null;
  return locked || nearest || null;
}
