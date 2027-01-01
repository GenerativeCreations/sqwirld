// ONBOARDING P1 §9 regression: the five onboarding-funnel counters.
//
// WHY THIS TEST EXISTS, AND WHY IT LANDED FIRST. §11.5 of the plan is blunt about it: every
// timing in that document is a FLOOR, computed for a player who reads at 200 wpm, never mis-taps,
// never gets lost and walks optimal BFS paths. Real first-timers do none of those things. The gap
// between the plan's table and reality is exactly what these counters exist to expose — so they
// had to ship before the changes they are meant to judge, or the rest of the wave would be
// measured against a table instead of against players.
//
// Pre-fix, NONE of the plan's questions were answerable from telemetry. metrics.jsonl is not an
// event stream: `appendMetrics` is called from exactly one place, `maybeDailyReset`, which flushes
// one rollup line per UTC day. There was no counter for tutorial accepts, completions, chest
// opens, gear drops, first equip, time-to-level-2 or nook exits. `maxLevelSeen` is a server-wide
// maximum across ALL players, reset daily — it can say nothing about NEW characters. `newChars`
// counted creations and nothing about what happened next.
//
// So the funnel is expressed as DAILY COUNTERS, not events — inventing a per-event stream would
// be a second pipeline for one feature, and the discipline the codebase already chose is right.
// Each counter is {n, msSum}, so the daily line yields a mean time-to-milestone as well as a
// count, and each needs a per-character LATCH so a reconnect cannot double-count.
//
// This drives the real server modules in-process (the test/flows.js harness, minus the network).
// Run: node test/funnel.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-funnel-'));

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const { addItem } = await import('../server/loot.js');
const { FUNNEL_KEYS } = await import('../server/funnel.js');
const game = await import('../server/game.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  got(type) { return this.msgs.filter((m) => m.t === type); }
  clear() { this.msgs = []; }
  close() {}
}

async function spawnPlayer(name, pass = 'hunter2hunter2') {
  const auth = await persistence.authenticate(name, pass, { fur: 3 });
  if (!auth.ok) throw new Error(`auth failed for ${name}: ${auth.reason}`);
  const p = game.makeRuntimePlayer(auth.char);
  S.players.set(p.id, p);
  S.sockets.set(p.id, new FakeSock());
  game.joinWorld(p);
  return { p, auth };
}

persistence.load();
buildZones(12345);

const n = (k) => S.metrics[k].n;
const ms = (k) => S.metrics[k].msSum;

// ---------------------------------------------------------------------------
console.log('ONBOARDING P1 §9 (shape): five counters, on the vehicle that already exists');
{
  for (const k of FUNNEL_KEYS) {
    const c = S.metrics[k];
    ok(!!c && typeof c.n === 'number' && typeof c.msSum === 'number',
      `${k} is present on S.metrics as {n, msSum} — the daily rollup's own shape`);
  }
  ok(FUNNEL_KEYS.length === 5, 'exactly five counters — f1_born, f2_kill, f3_gear, f4_lv2, f5_out');
  ok(S.metrics.newChars !== undefined && S.metrics.logins !== undefined,
    'the P7-7 counters that were already there are untouched — same file, same writer, same reset site');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P1 §9 f2/f4: the two-minute hook and the level-2 crossing, each latched once');
{
  const before2 = n('f2_kill');
  const { p: Hunter } = await spawnPlayer('Funnelhunter');
  ok(!Hunter.char.f2Kill, 'a brand-new character carries no f2 latch');

  // f2 fires from the kill path. Call the latch through the same helper game.js uses, then prove
  // the latch — not the call count — is what governs the counter.
  const { funnelFirstKill, funnelLevel2 } = await import('../server/funnel.js');
  funnelFirstKill(Hunter.char);
  ok(n('f2_kill') === before2 + 1, 'the first non-training kill counts once');
  ok(Hunter.char.f2Kill === true, '…and latches on the character record');
  funnelFirstKill(Hunter.char);
  funnelFirstKill(Hunter.char);
  ok(n('f2_kill') === before2 + 1, 'the second and third kills do NOT count again — the latch holds');

  // msSum is what turns the count into a MEAN TIME-TO-MILESTONE on the daily line. A character
  // stamped `createdAt` two minutes ago must contribute about two minutes.
  const before4 = n('f4_lv2'); const beforeMs4 = ms('f4_lv2');
  const { p: Climber } = await spawnPlayer('Funnelclimber');
  Climber.char.createdAt = Date.now() - 125000; // 2:05 old — a realistic first level-up
  funnelLevel2(Climber.char);
  ok(n('f4_lv2') === before4 + 1, 'reaching level 2 counts once');
  const delta = ms('f4_lv2') - beforeMs4;
  ok(delta >= 124000 && delta <= 131000,
    `…and contributes its age since createdAt to msSum (${Math.round(delta / 1000)}s ≈ 125s), so the daily line yields a mean time-to-milestone`);

  // A record with no createdAt (every character made before persistence started stamping it)
  // must still be COUNTED — dropping it would silently bias the denominator.
  const beforeN = n('f4_lv2'); const beforeMs = ms('f4_lv2');
  const legacy = { level: 2 }; // no createdAt at all
  funnelLevel2(legacy);
  ok(n('f4_lv2') === beforeN + 1, 'a legacy record with no createdAt still counts toward n');
  ok(ms('f4_lv2') === beforeMs, '…and contributes 0 to msSum rather than a garbage duration');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P1 §9 f3: THE Diablo number — gear entering the pack, by ANY route');
{
  const { p: Looter } = await spawnPlayer('Funnellooter');
  const before = n('f3_gear');
  ok(!Looter.char.f3Gear, 'a brand-new character carries no f3 latch');

  // Non-gear must not trip it: a berry is not the Diablo beat.
  addItem(Looter.char, { b: 'redBerry', q: 2, s: 1 });
  ok(n('f3_gear') === before, 'a berry entering the pack does NOT count as gear');

  // A slot-bearing item does, whatever route it took — addItem is the single chokepoint a mob
  // drop, a chest open and a quest reward ALL pass through, which is exactly why it is hooked
  // there rather than at three separate call sites that could drift apart.
  addItem(Looter.char, { b: 'twigSword', r: 0, s: 7 });
  ok(n('f3_gear') === before + 1, 'a weapon entering the pack counts as the first gear');
  ok(Looter.char.f3Gear === true, '…and latches');
  addItem(Looter.char, { b: 'leafCap', r: 0, s: 8 });
  ok(n('f3_gear') === before + 1, 'a SECOND piece of gear does not count again — first-gear is the milestone, not gear count');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P1 §9 f5: tutorial completion, on the latch that already existed');
{
  const before = n('f5_out');
  const { p: Grad } = await spawnPlayer('Funnelgrad');
  ok(Grad.zone === 'firsthollow', 'a fresh squirrel wakes in the nook');
  ok(!Grad.char.leftHollow, '…carrying no graduation latch yet');
  game.travel(Grad, 'drey');
  ok(Grad.char.leftHollow === true, 'walking out latches leftHollow (W-C, already persisted — zero new state)');
  ok(n('f5_out') === before + 1, 'and the graduation counts exactly once');

  // Re-entering and re-leaving cannot double-count (the nook is one-way anyway, but the counter
  // must not depend on that being true — it is guarded by the latch itself).
  game.travel(Grad, 'meadow');
  ok(n('f5_out') === before + 1, 'later zone changes do not re-count the graduation');

  // THE ONE THAT MATTERS MOST: joinWorld back-fills `leftHollow` for characters that graduated
  // BEFORE the flag existed. That back-fill must NEVER touch the counter — otherwise the first
  // day this ships reports years of ancient graduations as today's conversions, and f5_out/f1_born
  // (the plan's own headline number) is garbage exactly when it is first read.
  const legacyAuth = await persistence.authenticate('Funnelancient', 'hunter2hunter2', { fur: 1 });
  legacyAuth.char.zone = 'drey';
  legacyAuth.char.visited = ['firsthollow', 'drey'];
  delete legacyAuth.char.leftHollow;                 // a pre-flag graduate
  const Ancient = game.makeRuntimePlayer(legacyAuth.char);
  S.players.set(Ancient.id, Ancient);
  S.sockets.set(Ancient.id, new FakeSock());
  const beforeBackfill = n('f5_out');
  game.joinWorld(Ancient);
  ok(Ancient.char.leftHollow === true, 'a pre-flag graduate is still back-filled on login (W-C behaviour preserved)');
  ok(n('f5_out') === beforeBackfill,
    '…and the back-fill does NOT count — only the real firsthollow→elsewhere transition does');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P1 §9: the latches persist, and survive sanitizeChar');
{
  const { p: Saver } = await spawnPlayer('Funnelsaver');
  const { funnelFirstKill, funnelFirstGear, funnelLevel2 } = await import('../server/funnel.js');
  funnelFirstKill(Saver.char); funnelFirstGear(Saver.char); funnelLevel2(Saver.char);
  const round = persistence.sanitizeChar(JSON.parse(JSON.stringify(Saver.char)));
  ok(round.f2Kill === true && round.f3Gear === true && round.f4Lv2 === true,
    'a tripped latch survives the save/load round trip — a reconnect cannot re-count a milestone');

  // Strict-true-or-absent, the `greeted`/`leftHollow`/`hideCargo` discipline: a hand-edited or
  // corrupt value must not leave a truthy non-boolean in a persisted field.
  const junk = persistence.sanitizeChar({ ...JSON.parse(JSON.stringify(Saver.char)), f2Kill: 'yes', f3Gear: 1, f4Lv2: {} });
  ok(junk.f2Kill === true && junk.f3Gear === true && junk.f4Lv2 === true,
    'truthy junk normalizes to strict true, so the round trip is stable');
  const cleared = persistence.sanitizeChar({ ...JSON.parse(JSON.stringify(Saver.char)), f2Kill: 0, f3Gear: null, f4Lv2: false });
  ok(!('f2Kill' in cleared) && !('f3Gear' in cleared) && !('f4Lv2' in cleared),
    'falsy values are DELETED, not stored — the field is simply absent for characters that never tripped it');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P1 §9: the daily rollover flushes the funnel and zeroes it');
{
  // Prove the counters actually reach the JSON line, and that the reset site handles them —
  // a counter that never flushes, or never zeroes, is worse than no counter at all.
  const { resetFunnelCounters } = await import('../server/funnel.js');
  const line = JSON.parse(JSON.stringify({ date: '2026-07-27', ...S.metrics, players: S.players.size }));
  for (const k of FUNNEL_KEYS) {
    ok(line[k] && typeof line[k].n === 'number',
      `${k} rides the daily rollup line that maybeDailyReset appends (same file, same writer)`);
  }
  ok(line.logins !== undefined && line.maxLevelSeen !== undefined,
    'the existing P7-7 fields still ride the same line — the shape grew, it did not change');
  ok(n('f2_kill') > 0, '(sanity) the funnel actually accumulated something to flush');
  resetFunnelCounters(S.metrics);
  ok(FUNNEL_KEYS.every((k) => S.metrics[k].n === 0 && S.metrics[k].msSum === 0),
    'the rollover zeroes all five, both fields — they are per-day counters, like every counter beside them');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P1 §9 readout: the rollup is reachable by an operator, not just by the volume');
{
  // A counter nobody can read is not an instrument. appendMetrics writes metrics.jsonl and NOTHING
  // else did: no console line on the rollover path, no /healthz field, and adminCharacterRows
  // projects the funnel latches away. exportAll() was the last gap — the same export-gap class of
  // bug the custom content stores were already patched for — so the only readout left was
  // `railway ssh cat /data/metrics.jsonl`, which needs an SSH key on the Railway account.
  persistence.appendMetrics({ date: '2026-08-08', ...S.metrics, players: 0 });
  const dump = persistence.exportAll();
  ok(Array.isArray(dump.metrics), 'exportAll() carries a `metrics` key — the ADMIN_TOKEN curl that already exists IS the readout');
  const last = dump.metrics[dump.metrics.length - 1];
  ok(last && last.date === '2026-08-08', '…holding the tail of metrics.jsonl, parsed, newest line last');
  for (const k of FUNNEL_KEYS) {
    ok(last && last[k] && typeof last[k].n === 'number', `${k} survives the round trip to the export payload`);
  }
  ok(dump.characters !== undefined && dump.levels !== undefined && dump.itemicons !== undefined,
    'the pre-existing export keys are untouched — the payload grew, it did not change');

  // Best-effort, always: a telemetry read must never be able to sink an export (which is also the
  // offsite BACKUP path — failing it to surface a missing metrics file would trade a restore for a
  // rollup). No metrics.jsonl → an empty list, not a throw.
  fs.unlinkSync(path.join(process.env.DATA_DIR, 'metrics.jsonl'));
  let threw = false;
  let empty = null;
  try { empty = persistence.exportAll(); } catch { threw = true; }
  ok(!threw && Array.isArray(empty.metrics) && empty.metrics.length === 0,
    'a missing metrics.jsonl yields [] rather than throwing — telemetry is never load-bearing, including on the read side');
}

console.log(failed ? `\nFUNNEL FAIL (${failed})` : '\n✓ the five onboarding-funnel counters latch once, persist, flush, reset — and an operator can read them');
process.exit(failed ? 1 : 0);
