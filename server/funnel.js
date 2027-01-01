import { S } from './state.js';
import { markDirty } from './persistence.js';

// The five keys, in funnel order. Exported so the daily reset and the regression test both walk
// the same list instead of each carrying their own copy.
export const FUNNEL_KEYS = ['f1_born', 'f2_kill', 'f3_gear', 'f4_lv2', 'f5_out'];
export function resetFunnelCounters(metrics) {
  for (const k of FUNNEL_KEYS) metrics[k] = { n: 0, msSum: 0 };
}

// Record one crossing. Guarded so a metrics bug can never take a gameplay path down with it —
// the same "never load-bearing" contract appendMetrics itself keeps.
function bump(key, char) {
  try {
    const c = S.metrics[key] || (S.metrics[key] = { n: 0, msSum: 0 });
    c.n++;
    const born = typeof char?.createdAt === 'number' ? char.createdAt : 0;
    if (born > 0) c.msSum += Math.max(0, Date.now() - born);
  } catch { /* telemetry is never load-bearing */ }
}

// Latch-and-count. Returns nothing; the latch is written onto the character record so it
// persists, and markDirty schedules the save that carries it.
function latch(char, flag, key) {
  if (!char || char[flag]) return;
  char[flag] = true;
  bump(key, char);
  markDirty();
}

// f1 — the DENOMINATOR. Creation IS the event, so there is no latch: it fires once, from the
// one place a brand-new character is minted (index.js, `auth.created`). `S.metrics.newChars`
// already counted exactly this, so f1 is that counter re-expressed with a msSum of 0 (a
// character is 0 ms old at creation) rather than a second, independently-drifting count.
export function funnelBorn(char) {
  const c = S.metrics.f1_born || (S.metrics.f1_born = { n: 0, msSum: 0 });
  c.n++;
}

// f2 — IS THE TWO-MINUTE HOOK LANDING? First kill of a NON-training enemy. The practice dummy
// is excluded by the flag that already exists (`enemies.js` `training: true`); this is called
// from the kill path in game.js, which the dummy short-circuits before ever reaching.
export function funnelFirstKill(char) { latch(char, 'f2Kill', 'f2_kill'); }

// f3 — THE DIABLO NUMBER, the one this plan exists to move from 8:11 to under 3:00. First item
// carrying an EQUIP SLOT to enter the pack, by any route: a mob drop, a chest, or a quest
// reward. Hooked at loot.js `addItem`, which is the single chokepoint all three pass through.
export function funnelFirstGear(char) { latch(char, 'f3Gear', 'f3_gear'); }

// f4 — Jagex's 2x-retention lever (a quest AND a level). First time `char.level` reaches 2.
export function funnelLevel2(char) { latch(char, 'f4Lv2', 'f4_lv2'); }

// f5 — TUTORIAL COMPLETION. The character graduates the nook. Rides `char.leftHollow`, which is
// already persisted (W-C) — zero new state. Deliberately fired ONLY from the real
// firsthollow-to-elsewhere transition in placeInZone, never from joinWorld's backfill, which
// exists to retro-flag characters that graduated before the flag did and would otherwise report
// a decade of ancient graduations as today's conversions.
export function funnelLeftHollow(char) {
  if (!char) return;
  bump('f5_out', char); // the leftHollow latch itself is written by the caller (placeInZone)
}
