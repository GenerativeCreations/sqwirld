
import { tmpdir as sqwTmpdir } from 'node:os';
import { WebSocket } from 'ws';
import { startServer, stopServer, waitReady } from './_server.mjs';
import { authorTreeSquirrels } from './_treeform.mjs';
import fs from 'node:fs';
import path from 'node:path';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// The port, the boot wait and the teardown come from test/_server.mjs. What stood here was a local
// copy of the same harness pinned to a hand-allotted port base, and two things were wrong with that
// beyond the duplication: the bases had already started colliding with each other as suites were
// added, and a FIXED port means whatever already listens there answers /healthz and the suite then
// asserts against a stranger (PR #136: Docker Desktop on 9000). The helper binds 0 for a free port
// and makes the child prove it is ours by echoing a per-run TEST_NONCE, so neither is reachable here.

// One WS session: join, fire `actions` once welcome arrives, resolve the full message list.
// Actions are sent in order in one burst — jump (opens the 1300ms airborne window) then the glide
// entry then the forged rising report all land well inside the window.
const session = (port, name, pass, actions = [], settleMs = 500) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const seen = [];
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, pass })));
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    seen.push(m);
    if (m.t === 'welcome') { for (const a of actions) ws.send(JSON.stringify(a)); setTimeout(() => { ws.close(); resolve(seen); }, settleMs); }
    if (m.t === 'joinfail') { setTimeout(() => { ws.close(); resolve(seen); }, 80); }
  });
  ws.on('error', () => resolve(seen));
});

const timedSession = (port, name, pass, timed = [], settleMs = 500) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const seen = [];
  const timers = [];
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, pass })));
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    seen.push(m);
    if (m.t === 'welcome') {
      const last = timed.reduce((a, x) => Math.max(a, x.at), 0);
      for (const x of timed) timers.push(setTimeout(() => { try { ws.send(JSON.stringify(x.msg)); } catch { /* closed */ } }, x.at));
      timers.push(setTimeout(() => { for (const t of timers) clearTimeout(t); ws.close(); resolve(seen); }, last + settleMs));
    }
    if (m.t === 'joinfail') { setTimeout(() => { ws.close(); resolve(seen); }, 80); }
  });
  ws.on('error', () => resolve(seen));
});

// Source-level reads. The client and server glide constants are deliberately duplicated across the
// runtime boundary ("kept in sync by hand", same precedent as main.js's ATTACK_RANGE), so the only
// place their RELATIONSHIP can be pinned is a test that reads both. test/pwa.mjs and test/xss.mjs
// already assert against client source this way.
const ROOT = path.join(import.meta.dirname, '..');
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const constOf = (text, name) => {
  const m = text.match(new RegExp(`^const ${name}\\s*=\\s*(-?[\\d.]+)`, 'm'));
  return m ? Number(m[1]) : NaN;
};

const DATA_DIR = `${sqwTmpdir()}/sqw-glidedispatch-${process.pid}`;
fs.rmSync(DATA_DIR, { recursive: true, force: true });
fs.mkdirSync(path.join(DATA_DIR, 'levels'), { recursive: true });

const NAME = 'GlideWireNut';
const PASS = 'glide-wire-pw'; // 8+ chars — clears the new-account passphrase floor

// THE TREE CALLING: the glide is the tree squirrel's, so the three accounts that glide below are
// authored as tree squirrels before the server boots (test/_treeform.mjs); their join is a login.
// A FOURTH, fresh account stays a ground squirrel and proves the gate on the same wire.
ok(authorTreeSquirrels(DATA_DIR, [NAME, 'GlideMute', 'GlideHover'].map((name) => ({ name, pass: PASS }))),
  'the gliding accounts are authored as tree squirrels (the treeform unlock) before boot');

const servers = [];
try {
  const s1 = await startServer({ dataDir: DATA_DIR });
  servers.push(s1);
  ok(await waitReady(s1), 'server boots + answers /healthz');

  const r1 = await session(s1.port, NAME, PASS, [
    { t: 'jump' },                    // opens the airborne window (the glide entry gate)
    { t: 'glide', on: 1, y: 2 },      // entry — should broadcast {ev,k:'glide',on:1}
    { t: 'glide', on: 1, y: 50 },     // a FORGED RISING report — should force-end {on:0,forced:1}
  ]);
  const w1 = r1.find((m) => m.t === 'welcome');
  ok(!!w1, 'account created + welcome received');
  const myId = w1 && w1.id;

  const entered = r1.some((m) => m.t === 'ev' && m.k === 'glide' && m.on === 1 && m.id === myId);
  ok(entered, "index.js's dispatch routes {t:'glide'} to game.handleGlide — saw the {ev,k:'glide',on:1} entry broadcast come back over the wire (a missing/renamed `case 'glide'` would silently drop this, the Wave 5 dead-on-the-wire failure mode)");

  // THE TREE CALLING'S GATE, over the same real wire: a fresh account is a ground squirrel, and the
  // very same jump + glide entry that opens a tree squirrel's wings above opens nothing for it.
  const rg = await session(s1.port, 'GlideGround', PASS, [{ t: 'jump' }, { t: 'glide', on: 1, y: 2 }]);
  const wg = rg.find((m) => m.t === 'welcome');
  ok(!!wg && !rg.some((m) => m.t === 'ev' && m.k === 'glide' && m.on === 1 && m.id === wg.id),
    "a GROUND squirrel's glide entry over the real wire is refused: no {ev,k:'glide',on:1} (handleGlide's treeform gate)");

  const forceEnded = r1.some((m) => m.t === 'ev' && m.k === 'glide' && m.on === 0 && m.forced === 1 && m.id === myId);
  ok(forceEnded, 'a forged RISING altitude report over the real wire is force-ended with {ev,k:glide,on:0,forced:1} — the monotonic-descent anti-cheat is live end-to-end, not just in-process');


  // 1. GOES SILENT → still force-ended. The strongest form of the guarantee: a modified client
  //    that simply STOPS proving it is descending must not get to keep flying. Nothing is sent
  //    after the entry; tickGlide's sinking ceiling has to kill it on its own.
  const rSilent = await timedSession(s1.port, 'GlideMute', PASS, [
    { at: 0, msg: { t: 'jump' } },
    { at: 40, msg: { t: 'glide', on: 1, y: 2 } },
    // ...and then nothing at all. 1.4 s of silence: the ceiling only needs GLIDE_ALT_EPS /
    // GLIDE_MIN_SINK = 0.4 / 0.9 ≈ 444 ms to drop past the last accepted altitude.
  ], 1400);
  const mute = rSilent.find((m) => m.t === 'welcome');
  const muteId = mute && mute.id;
  ok(rSilent.some((m) => m.t === 'ev' && m.k === 'glide' && m.on === 1 && m.id === muteId), 'silent-client case: the glide really did open first (otherwise the force-end below proves nothing)');
  ok(rSilent.some((m) => m.t === 'ev' && m.k === 'glide' && m.on === 0 && m.forced === 1 && m.id === muteId),
    'ANTI-CHEAT — a client that ENTERS a glide and then STOPS REPORTING is force-ended anyway: the descending ceiling in tickGlide kills it with no help from the client. This is what makes a cheaper report cadence safe — the reports are evidence the client offers, never the thing that keeps it airborne.');

  // 2. REPORTS A LEVEL ALTITUDE → still force-ended. The hover a slower cadence might be imagined
  //    to buy: keep talking, keep claiming the same height. flows.js covers this in-process; this
  //    is the same rule proven through index.js's real dispatch.
  const rHover = await timedSession(s1.port, 'GlideHover', PASS, [
    { at: 0, msg: { t: 'jump' } },
    { at: 40, msg: { t: 'glide', on: 1, y: 2 } },
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => ({ at: 40 + i * 120, msg: { t: 'glide', on: 1, y: 2 } })), // dead level, forever
  ], 600);
  const hov = rHover.find((m) => m.t === 'welcome');
  const hovId = hov && hov.id;
  ok(rHover.some((m) => m.t === 'ev' && m.k === 'glide' && m.on === 0 && m.forced === 1 && m.id === hovId),
    'ANTI-CHEAT — a client reporting a LEVEL altitude (an infinite-flight attempt) is force-ended over the real wire: descent must be monotonic, and merely being chatty buys nothing');

  // 3. THE CADENCE IS DERIVED FROM THE SERVER'S TOLERANCE, not chosen. The client may go quiet for
  //    at most GLIDE_REPORT_MAX_MS; the server's ceiling catches an HONEST glider after
  //    GLIDE_ALT_EPS / GLIDE_MIN_SINK. If anyone tunes either side so the first exceeds the second,
  //    legitimate gliders start getting force-ended mid-flight — a silent, miserable bug. Pin it.
  const clientSrc = src('public/js/main.js');
  const serverSrc = src('server/game.js');
  const MAX_MS = constOf(clientSrc, 'GLIDE_REPORT_MAX_MS');
  const DY = constOf(clientSrc, 'GLIDE_REPORT_DY');
  const EPS = constOf(serverSrc, 'GLIDE_ALT_EPS');
  const MIN_SINK = constOf(serverSrc, 'GLIDE_MIN_SINK');
  const SINK_BASE = constOf(clientSrc, 'GLIDE_SINK_BASE');
  const SINK_FLOAT = constOf(clientSrc, 'GLIDE_SINK_FLOAT');
  ok([MAX_MS, DY, EPS, MIN_SINK, SINK_BASE, SINK_FLOAT].every(Number.isFinite),
    `read all six glide constants out of the two sources (client ${DY}/${MAX_MS}, server ${EPS}/${MIN_SINK}, sink ${SINK_BASE}/${SINK_FLOAT})`);
  const ceilingReachMs = (EPS / MIN_SINK) * 1000;
  ok(MAX_MS < ceilingReachMs * 0.75,
    `cadence is inside the server's tolerance with real margin: the client's longest legal silence is ${MAX_MS}ms, and the server's ceiling needs ${ceilingReachMs.toFixed(0)}ms (GLIDE_ALT_EPS ${EPS} / GLIDE_MIN_SINK ${MIN_SINK}) to drop past an honest glider's last report. Raise GLIDE_REPORT_MAX_MS past ~${(ceilingReachMs * 0.75).toFixed(0)}ms — or slow the server's ceiling — and honest gliders start getting force-ended for saying nothing wrong.`);
  ok(DY > 0 && (DY / (SINK_BASE - SINK_FLOAT)) * 1000 < MAX_MS * 1.2,
    `the CHANGE trigger, not the timer, is what normally fires: ${DY} world-Y of descent arrives in ${((DY / (SINK_BASE - SINK_FLOAT)) * 1000).toFixed(0)}ms even at the SLOWEST sink the client can fly (float, ${(SINK_BASE - SINK_FLOAT).toFixed(1)} u/s), so the ${MAX_MS}ms backstop is a safety net rather than the normal path`);
  ok(SINK_BASE - SINK_FLOAT > MIN_SINK,
    `ANTI-HOVER INVARIANT: the client's SLOWEST possible sink (${(SINK_BASE - SINK_FLOAT).toFixed(1)} u/s at full float) still out-descends the server's ceiling (${MIN_SINK} u/s), so an honest glide always satisfies the monotonic-descent rule no matter how gently it is flown. Invert these and every full-float glide dies for cheating.`);

  ok(/!store\.me\.glideNeedsRepress/.test(clientSrc),
    "main.js's glide-entry gate still requires !store.me.glideNeedsRepress — without it a server force-end is re-opened on the next frame and the refusal/retry loop returns at the frame rate");
  ok(/serverForced\)\s*store\.me\.glideNeedsRepress = true/.test(clientSrc) && /glideNeedsRepress = false/.test(clientSrc),
    'the latch is both SET on a server-forced end and CLEARED on release/landing — a latch that never clears would leave the wings permanently pinned shut');
  ok(/glideNeedsRepress = true/.test(src('public/js/net.js')),
    "net.js's force-end paths (the {ev,k:glide,on:0,forced:1} handler and the snapshot reconcile) latch too — they set store.me.gliding directly, bypassing endGlideLocal, so missing this leaves the loop alive on exactly the path the server uses to say no");

  // 5. The entry message IS the first report — it must not be shadowed by an immediate duplicate.
  //    `glideReportAt = 0` used to make the very next frame's elapsed check true, so every entry
  //    (and every re-entry) shipped a second, byte-identical packet 1-2 ms behind it.
  ok(!/store\.me\.glideReportAt = 0;/.test(clientSrc),
    'glide entry seeds the report cadence from the entry itself (glideReportAt = now), not from 0 — seeding 0 made the next frame fire a duplicate report behind every single entry');

  ok(!/unhandledRejection|TypeError|ReferenceError/.test(s1.err), `no server-side crash/errors logged${s1.err ? ` (saw: ${s1.err.slice(0, 80)})` : ''}`);
} finally {
  for (const s of servers) { try { await stopServer(s); } catch { /* gone */ } }
  fs.rmSync(DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

console.log(failed ? `\nGLIDE DISPATCH FAIL (${failed})` : '\nGLIDE DISPATCH PASS');
process.exit(failed ? 1 : 0);
