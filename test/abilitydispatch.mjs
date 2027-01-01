
import { tmpdir as sqwTmpdir } from 'node:os';
import { WebSocket } from 'ws';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, stopServer, waitReady, sleep } from './_server.mjs';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
// The port, the boot wait and the teardown all come from test/_server.mjs now. What used to stand
// here was ~60 lines of local harness pinned to `let portSeq = 4090`, duplicated almost verbatim in
// attackdispatch/climbdispatch/glidedispatch. Two things were wrong with it beyond the duplication:
// 4090 was ALSO test/worldsscreen.mjs's base, and a fixed port means whatever already listens there
// answers /healthz and the suite tests a stranger. The helper binds 0 for a free port and makes the
// child prove it is ours via TEST_NONCE, so neither failure is reachable from here any more.

// One WS session: join, fire `actions` once welcome arrives, resolve the full message list.
//
// `until` is the fix for the second half of this suite's flake. A fixed `settleMs` makes every
// assertion below a bet on the SCHEDULER: the frames this test reads land ~1ms after the send on an
// idle machine, but the socket closed at a flat 300ms whatever the machine was doing, so under a
// parallel test run the suite could go red with nothing wrong with the server. With a predicate the
// wait ends the instant the frames it needs have arrived (so an idle run is no slower than before)
// and only spends the long budget when the machine is actually starved. `settleMs` is kept as the
// floor AFTER the predicate passes, so trailing frames that a later assertion reads are still
// collected; on the deadline path the full list is returned and the callers' own `ok()` lines report
// what was missing, which is what makes a timeout here diagnosable instead of a bare hang.
const session = (port, name, pass, actions = [], { settleMs = 300, until = null, budgetMs = 15000 } = {}) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const seen = [];
  let done = false;
  const finish = () => { if (done) return; done = true; try { ws.close(); } catch { /* closing */ } resolve(seen); };
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, pass })));
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    seen.push(m);
    if (m.t === 'welcome') {
      for (const a of actions) ws.send(JSON.stringify(a));
      if (!until) { setTimeout(finish, settleMs); return; }
      const deadline = Date.now() + budgetMs;
      const poll = () => {
        if (done) return;
        if (until(seen)) { setTimeout(finish, settleMs); return; }
        if (Date.now() >= deadline) { finish(); return; }
        setTimeout(poll, 25);
      };
      poll();
    }
    if (m.t === 'joinfail') { setTimeout(finish, 80); }
  });
  ws.on('error', () => finish());
});

// THE SPEND, read as a DELTA rather than as the absolute number 4.
//
// This is the flake that sent the suite red about one run in two under load, and the cause was not a
// slow frame: it was an assertion on an absolute count that the live world can change underneath.
// Measured on the wire (8 servers booted in a loop, 4-way smoke.mjs running underneath), the normal
// sequence is `stats acorns=4` at ~1ms and then `stats acorns=5` at ~88ms, because the throw KILLS
// the fieldmouse it hits, the kill drops an acorn and the player walks over it. One run in fourteen
// instead carried `acorns=[6,5]`: tailsweep, fired in the same burst, killed something first, that
// drop was picked up BEFORE the throw was processed, so the count went 5 -> 6 -> 5 and the frame the
// test demanded (`acorns === 4`) was never going to exist. Waiting longer cannot fix that, and
// seeding more acorns would only move the coincidence.
//
// So the assertion is re-anchored to what the contract actually says: the successful throw bills
// exactly one acorn and mirrors the new count. `ev ability` is broadcast by handleAbility one line
// before the branch that does `p.char.acorns -= 1; sendStats(p)`, both synchronous in the same
// message handler, so THE FIRST `stats` FRAME AFTER THAT `ev` IS THE THROW'S OWN, and the value it
// must carry is one less than whatever the last `stats` before the `ev` reported. A pickup that
// sneaks in first now simply moves the baseline it is measured against (6 -> 5 reads as the same
// spend), while a throw that billed nothing, billed twice, or sent no frame at all still fails.
// Strictly stronger than `=== 4`, which only ever encoded "5 minus 1" by hand.
function throwSpend(seen, startAcorns) {
  const i = seen.findIndex((m) => m.t === 'ev' && m.k === 'ability' && m.ability === 'acorn-throw');
  if (i < 0) return null;
  let before = startAcorns;
  for (let j = 0; j < i; j++) if (seen[j].t === 'stats' && Number.isFinite(seen[j].acorns)) before = seen[j].acorns;
  for (let j = i + 1; j < seen.length; j++) {
    if (seen[j].t === 'stats' && Number.isFinite(seen[j].acorns)) return { before, after: seen[j].acorns };
  }
  return null;
}

const DATA_DIR = `${sqwTmpdir()}/sqw-abildispatch-${process.pid}`;
fs.rmSync(DATA_DIR, { recursive: true, force: true });
const NAME = 'DispatchNut';
const PASS = 'wire-dispatch-pw'; // 8+ chars — clears the new-account passphrase floor
// The pouch phase 2 is seeded with. Only the BASELINE for the spend assertion, never the expected
// answer: the world can hand the player more acorns between the join and the throw (a kill drop
// walked over), so what is checked is the one-acorn delta, not this number minus one.
const SEEDED_ACORNS = 5;

const servers = [];
try {
  // --- Phase 1: create the account for real (server's own scrypt path, never hand-rolled) and
  // force an immediate on-disk save. ---
  const s1 = await startServer({ dataDir: DATA_DIR });
  servers.push(s1);
  ok(await waitReady(s1), 'phase 1 server boots + answers /healthz');

  // Wait for the save ACK, not for 300ms: the next phase reads the characters.json this flush
  // writes, so "the ack arrived" is the real precondition and a clock was only ever standing in for
  // it. On a starved boot the flat wait could return before the server had answered at all, which
  // failed the acked-save assertion AND left phase 2 reading a file that was not there yet.
  const r1 = await session(s1.port, NAME, PASS, [{ t: 'save' }], {
    until: (seen) => seen.some((m) => m.t === 'toast' && /Progress saved/.test(m.msg || '')),
  });
  const w1 = r1.find((m) => m.t === 'welcome');
  ok(!!w1 && w1.you.level === 1, 'phase 1: fresh account created at level 1 (tailsweep is L3-gated — not usable yet)');
  ok(r1.some((m) => m.t === 'toast' && /Progress saved/.test(m.msg || '')), "phase 1: {t:'save'} acked — characters.json is flushed to disk");
  // The ack is sent BEFORE the write: saveNow rides scheduleSave's 2s coalescer. On Linux the
  // SIGTERM in stopServer flushed it anyway; on Windows kill() ends the child with no handler, so
  // wait for the account to reach the disk instead of relying on the signal.
  {
    const file = path.join(DATA_DIR, 'characters.json');
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      try { if (JSON.parse(fs.readFileSync(file, 'utf8')).some((c) => c.name.toLowerCase() === NAME.toLowerCase())) break; } catch { /* not written yet */ }
      await sleep(100);
    }
  }
  await stopServer(s1); // fully exit before phase 2 touches the same characters.json

  // --- Between phases: bump the saved level past tailsweep's L3 gate, exactly like a real
  // player's file would look after leveling up in an earlier session. Also stock a few acorns —
  // acorn-throw (HZ-D resolved: 1 throw = 1 acorn) is level-1-gated but ammo-gated, and a fresh
  // account's acorns default to 0, which would silently reject the dispatch check below for the
  // wrong reason (no acorns) rather than exercising the routing path this test guards. ---
  const file = path.join(DATA_DIR, 'characters.json');
  const chars = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rec = chars.find((c) => c.name.toLowerCase() === NAME.toLowerCase());
  ok(!!rec, 'phase 1 account round-tripped into characters.json');
  if (rec) { rec.level = 3; rec.acorns = SEEDED_ACORNS; } // fields handleAbility gates on — nothing else touched
  fs.writeFileSync(file, JSON.stringify(chars));

  // --- Phase 2: fresh server process, same DATA_DIR. Rejoin, confirm the level-3 load, then fire
  // both a level-gated ability and the acorns-as-ammo one over the wire — the actual path this
  // test exists to guard. ---
  const s2 = await startServer({ dataDir: DATA_DIR });
  servers.push(s2);
  ok(await waitReady(s2), 'phase 2 server boots against the same DATA_DIR');

  // Hold the socket open until BOTH ability broadcasts and the throw's own stats frame have landed,
  // or the budget is spent. Every assertion below reads one of those three, so this is the bounded
  // version of the 300ms guess they all used to share.
  const r2 = await session(s2.port, NAME, PASS, [
    { t: 'ability', k: 'tailsweep', aim: 0 },
    { t: 'ability', k: 'acorn-throw', aim: 0 },
  ], {
    until: (seen) => seen.some((m) => m.t === 'ev' && m.k === 'ability' && m.ability === 'tailsweep')
      && throwSpend(seen, SEEDED_ACORNS) !== null,
  });
  const w2 = r2.find((m) => m.t === 'welcome');
  ok(!!w2 && w2.you.level === 3, "phase 2: the bumped level (3) loaded on rejoin — tailsweep's level gate now clears");

  const myId = w2 && w2.id;
  const fired = r2.some((m) => m.t === 'ev' && m.k === 'ability' && m.ability === 'tailsweep' && m.id === myId);
  ok(fired, "WP-5B: index.js's dispatch routes {t:'ability'} to game.handleAbility — saw the server's {t:'ev',k:'ability'} broadcast come back over the wire (a missing/wrong `case 'ability'` in index.js would silently drop this, exactly like the Wave 5 bug)");

  const thrown = r2.some((m) => m.t === 'ev' && m.k === 'ability' && m.ability === 'acorn-throw' && m.id === myId);
  ok(thrown, "acorn-throw: fires over the real socket now that the client is wired to send it — saw {t:'ev',k:'ability',ability:'acorn-throw'} come back");
  const spend = throwSpend(r2, SEEDED_ACORNS);
  ok(!!spend && spend.after === spend.before - 1,
    'acorn-throw: the successful throw sends a `stats` update reflecting the spent acorn over the wire '
    + `(${spend ? `${spend.before}→${spend.after}` : 'no stats frame followed the throw'})`);

  ok(!/unhandledRejection|TypeError|ReferenceError/.test(s2.err), `no server-side crash/errors logged${s2.err ? ` (saw: ${s2.err.slice(0, 80)})` : ''}`);
} finally {
  // Await each child's actual exit before removing DATA_DIR — a killed server can still be
  // mid-flush (atomicWrite's write→fsync→rename), and rmSync racing that flush is exactly the
  // ENOTEMPTY that failed CI. maxRetries is a second belt for any straggling fd on slow runners.
  for (const s of servers) { try { await stopServer(s); } catch { /* already gone */ } }
  fs.rmSync(DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

console.log(failed ? `\nABILITY DISPATCH FAIL (${failed})` : '\nABILITY DISPATCH PASS');
process.exit(failed ? 1 : 0);
