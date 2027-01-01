
export const STALL_MS = 60000;

export function createStallClock(limit = STALL_MS) {
  let key = null;      // the progress signature being watched, or null (nothing to watch)
  let ms = 0;          // focused milliseconds since that signature last changed
  let stalled = false;
  return {
    get stalled() { return stalled; },
    get ms() { return ms; },
    get key() { return key; },
    // Point the clock at a signature. A different one restarts it. Returns true when this call
    // CLEARED a stall (the caller has a hint to take down).
    observe(k) {
      const next = k === undefined ? null : k;
      if (next === key) return false;
      key = next;
      ms = 0;
      const was = stalled;
      stalled = false;
      return was;
    },
    // Add focused time. Returns true on the tick that crosses the limit (the caller has a hint to
    // put up). Nothing is watched, or the time is not focused, or it has already fired: no-op.
    tick(dt, paused = false) {
      if (paused || stalled || key === null) return false;
      ms += Math.max(0, Number(dt) || 0);
      if (ms >= limit) { stalled = true; return true; }
      return false;
    },
    // Start over on the same signature (the player pressed Reset).
    restart() { ms = 0; stalled = false; },
  };
}

// WHICH QUEST THE NON-TUTORIAL HINT WATCHES: the tracked one, if it is a quest the player can
// actually be stuck on. Not a tutorial beat (those get the coach's reset instead), and not a quest
// whose count is already met: that one is waiting to be handed in, and telling a player to abandon
// a finished quest would be the worst advice on the screen. Returns {id, key} or null.
export function questStallTarget(active, trackedId, tutorialIds = []) {
  if (!trackedId || !Array.isArray(active)) return null;
  const q = active.find((a) => a && a.id === trackedId);
  if (!q || tutorialIds.includes(q.id)) return null;
  const n = Number(q.n) || 0;
  const need = Number(q.need) || 1;
  if (n >= need) return null;
  return { id: q.id, key: `${q.id}:${n}` };
}
