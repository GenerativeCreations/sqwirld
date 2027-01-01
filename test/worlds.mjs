
import { tmpdir as sqwTmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { allocate, waitReady } from './_server.mjs';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { PROTO } = await import('../shared/proto.js');

// ---------------------------------------------------------------------------
// Half 1 (in-process): peak CCU + the world stamp on the daily rollup.
// ---------------------------------------------------------------------------
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-worlds-'));
const { S, notePlayerPeak } = await import('../server/state.js');
const { sanitizeWorldId, WORLD_ID: MODULE_WORLD_ID, OFFICIAL_WORLD } = await import('../server/world.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
persistence.load();
buildZones(12345);

console.log('STAGE 1/1B: WORLD_ID is sanitized before it reaches HTML, JSON and a storage key');
{
  ok(sanitizeWorldId(undefined) === 'world1' && sanitizeWorldId('') === 'world1' && sanitizeWorldId('   ') === 'world1',
    'unset / blank ⇒ the default "world1" — never an empty namespace');
  ok(sanitizeWorldId('World Two!') === 'worldtwo',
    'lowercased and stripped to [a-z0-9_-] — the charset is what makes it safe in an HTML attribute BY CONSTRUCTION, not by escaping');
  ok(sanitizeWorldId('a"><script>alert(1)</script>') === 'ascriptalert1script',
    'an attribute-breakout attempt cannot survive the charset (this value lands in a <meta content=…>)');
  ok(sanitizeWorldId('x'.repeat(80)).length === 32, 'capped at 32 characters');
  ok(sanitizeWorldId('!!!') === 'world1', 'a value with nothing usable left falls back rather than becoming ""');
  ok(!sanitizeWorldId('a@b').includes('@'),
    '"@" cannot appear in a world id — it is the separator in the client storage key (loginflow.worldKey), so a name containing it would make keys ambiguous');
  ok(MODULE_WORLD_ID === 'world1' && OFFICIAL_WORLD === false,
    'with no env set, the module resolves to the self-host default (world1, founder grant ON)');
}

console.log('\nSTAGE 0: peak CCU — the day\'s high-water mark, not the count at rollover');
{
  ok(S.metrics.peakPlayers === 0, 'peakPlayers starts at 0 on S.metrics, beside the counters it rolls up with');

  // Drive the latch the way the join path does: grow S.players, then note it.
  for (let i = 1; i <= 7; i++) { S.players.set(`p${i}`, {}); notePlayerPeak(); }
  ok(S.metrics.peakPlayers === 7, 'the latch tracks the population up');
  for (let i = 1; i <= 6; i++) S.players.delete(`p${i}`);
  notePlayerPeak();
  ok(S.metrics.peakPlayers === 7,
    'THE POINT: six of seven leave and the peak HOLDS — `players` at rollover would have reported 1');

  // Force a day boundary and read the line that actually gets written.
  S.daily = { date: '2026-08-08', dungeon: 'meadow', merchantHere: false, merchant: [] };
  game.maybeDailyReset(Date.parse('2026-08-09T00:00:01Z'));
  const lines = fs.readFileSync(path.join(process.env.DATA_DIR, 'metrics.jsonl'), 'utf8').trim().split('\n');
  const rollup = JSON.parse(lines[lines.length - 1]);
  ok(rollup.date === '2026-08-08', 'the closing day flushed one JSON line, as before');
  ok(rollup.peakPlayers === 7, '…carrying the day\'s PEAK (7)');
  ok(rollup.players === 1, '…alongside the pre-existing rollover count (1), which is kept and unchanged');
  ok(rollup.worldId === 'world1',
    '…and a worldId stamp, so N worlds\' metrics.jsonl files can be concatenated without their funnel ratios summing into one fictional world');
  ok(rollup.f1_born !== undefined && rollup.logins !== undefined, 'every counter that rode this line before still rides it');
  ok(S.metrics.peakPlayers === S.players.size,
    'the new day\'s peak is SEEDED from the standing population, not zeroed — the players in the world at the stroke of midnight are already its peak-so-far');
}

// ---------------------------------------------------------------------------
// Half 2 (real servers): /healthz, the <meta> stamp, `welcome`, and the founder fork.
// ---------------------------------------------------------------------------

// Same parallel-worktree defence as adminui.mjs: derive the port base from THIS checkout's path,
// or two worktrees running the suite at once bind the same port and one silently asserts against
// the other's build.
const pathHash = crypto.createHash('sha256').update(process.cwd()).digest();

const servers = [];
async function startServer(extraEnv = {}) {
  const { port, nonce, env: portEnv } = await allocate();
  const dataDir = `${sqwTmpdir()}/sqw-worlds-${process.pid}-${port}`;
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const srv = spawn('node', ['server/index.js'], {
    env: { ...process.env, ...portEnv, DATA_DIR: dataDir, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { port, nonce, dataDir, srv, err: '', out: '' };
  srv.stderr.on('data', (d) => { state.err += d; });
  srv.stdout.on('data', (d) => { state.out += d; });
  servers.push(state);
  return state;
}
function cleanup(s) {
  try { s.srv.kill(); } catch { /* already gone */ }
  try { fs.rmSync(s.dataDir, { recursive: true, force: true }); } catch { /* best-effort */ }
}
const GET_TIMEOUT_MS = 2000;
const GET = (port, p) => new Promise((res) => {
  const rq = http.get({ host: '127.0.0.1', port, path: p }, (r) => {
    let b = '';
    r.on('data', (c) => (b += c));
    r.on('end', () => { let json = null; try { json = JSON.parse(b); } catch { /* not JSON */ } res({ status: r.statusCode, headers: r.headers, body: b, json }); });
  });
  rq.setTimeout(GET_TIMEOUT_MS, () => { rq.destroy(); res({ status: 0, headers: {}, body: '', json: null }); });
  rq.on('error', () => res({ status: 0, headers: {}, body: '', json: null }));
});
// W12-D, ported from smoke.mjs. The old poll counted ITERATIONS around an UNBOUNDED probe, and
// that shape has two independent holes:
//   1. `http.get` has NO default timeout, so a server that completes the TCP handshake and then
//      never answers leaves the probe pending forever — the loop never advances and the iteration
//      cap bounds NOTHING. A socket that has stopped talking must read as "not ready".
//   2. N x 100 ms is only N x 100 ms of WALL CLOCK when every probe returns instantly. Under
//      parallel load both the probe and the sleep run long, so the budget actually granted to a
//      booting server SHRINKS exactly when that server — competing for the same cores — needs it
//      most. Measured with a 4-way parallel suite underneath, the sibling attackdispatch suite
//      failed 2 runs in 30 on precisely this poll, cascading into 5 red checks each time.
// So: bound the probe, measure WALL CLOCK, and fail LOUDLY with what is known about the child.
const READY_TIMEOUT_MS = Number(process.env.WORLDS_READY_TIMEOUT_MS || 15000);
function reap(state) {
  if (!state || !state.srv || state.srv.exitCode !== null || state.srv.signalCode) return;
  try { state.srv.kill('SIGTERM'); } catch { /* already gone */ }
  setTimeout(() => { try { state.srv.kill('SIGKILL'); } catch { /* already gone */ } }, 1000).unref();
}
// The boot wait lives in test/_server.mjs now, because it is the one place that can tell OUR child
// from anything else that happens to be listening: the helper hands the child a per-run TEST_NONCE,
// server/index.js echoes it on /healthz, and a response without it is refused by name. "A /healthz
// answered" was never enough on its own, which is what PR #136 cost us on port 9000.

// Join once and return the welcome frame (plus whether a founder toast arrived).
function joinOnce(port, name, pass) {
  return new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const out = { welcome: null, founderToast: false };
    const done = () => { try { ws.close(); } catch { /* already closing */ } res(out); };
    const timer = setTimeout(done, 8000);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, pass, look: { fur: 2 } })));
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t === 'welcome') out.welcome = m;
      if (m.t === 'toast' && /founder/i.test(m.msg || '')) out.founderToast = true;
      // The founder toast is sent immediately after joinWorld, i.e. after `welcome`. Give it a
      // beat to arrive rather than resolving on `welcome` and racing the thing under test.
      if (out.welcome) { clearTimeout(timer); setTimeout(done, 400); }
    });
    ws.on('error', () => { clearTimeout(timer); done(); });
  });
}

console.log('\nSTAGE 0/S2: the server-entry probe contract on /healthz');
const A = await startServer({ ADMIN_TOKEN: '' });
if (!(await waitReady(A))) { console.log('WORLDS FAIL (server A never came up)'); process.exit(1); }
{
  const h = await GET(A.port, '/healthz');
  const j = h.json || {};
  ok(h.status === 200 && j.ok === true, '/healthz still answers 200 {ok:true}');
  ok(j.proto === PROTO, `proto is the live PROTO (${PROTO}) — the picker's version gate, so a stale world renders "updating" instead of desyncing a client`);
  ok(typeof j.cap === 'number' && j.cap === 100, 'cap is MAX_PLAYERS — without a denominator `players` cannot become a quiet/lively/busy/full label');
  ok(typeof j.players === 'number', 'players (= the contract\'s `pop`) is unchanged');
  ok(j.draining === false, 'draining (= the contract\'s `status: draining`) is unchanged');
  ok(j.worldId === 'world1', 'worldId names the world this origin IS');
  ok(h.headers['access-control-allow-origin'] === '*', 'still CORS-open — the probe is a cross-origin fetch from the picker');

  // The security half: what must NOT be here.
  ok(!('sockets' in j) && !('unauth' in j),
    'NO socket/unauth counts: they are the load-shed ladder\'s live telemetry, and this route is public, unauthenticated and CORS-open');

  // cap must track the env, or a right-sized deploy advertises the wrong ceiling and the picker
  // labels a full world "lively".
  const B = await startServer({ MAX_PLAYERS: '400' });
  if (await waitReady(B)) {
    const jb = (await GET(B.port, '/healthz')).json || {};
    ok(jb.cap === 400, 'cap follows MAX_PLAYERS — the advertised ceiling is the enforced one, not a hardcoded default');
  } else { ok(false, 'server B (MAX_PLAYERS=400) came up'); }
  cleanup(B);
}

console.log('\nSTAGE 1/1B: the world identity reaches the client, both ways');
{
  const html = await GET(A.port, '/');
  ok(/<meta name="sqwirld-world" content="world1">/.test(html.body),
    'index.html is served with the world stamped in a <meta> tag — the title screen must know the world BEFORE any socket exists, to answer "Load or Create?" for the right store');
  ok(/<script nonce="/.test(html.body), '…and the CSP nonce injection it composes with is intact');

  const j = await joinOnce(A.port, 'Nutkin', 'hunter2hunter2');
  ok(j.welcome && j.welcome.worldId === 'world1', 'the `welcome` payload carries worldId — additive, so no PROTO bump');
  ok(j.welcome && j.welcome.proto === PROTO, '…and PROTO is untouched by any of this');
  ok(j.founderToast, 'SELF-HOST DEFAULT: the first sqwirl on an empty store IS the founder — a host who cloned the repo owns their world');
}

console.log('\nSTAGE 1/S4: OFFICIAL_WORLD=1 refuses the founder auto-grant');
{
  const C = await startServer({ OFFICIAL_WORLD: '1', WORLD_ID: 'Oak Hollow!' });
  if (!(await waitReady(C))) { ok(false, 'server C (OFFICIAL_WORLD=1) came up'); }
  else {
    const jc = (await GET(C.port, '/healthz')).json || {};
    ok(jc.worldId === 'oakhollow', 'a messy WORLD_ID is sanitized on the way out, not rejected at boot');
    const htmlc = await GET(C.port, '/');
    ok(/<meta name="sqwirld-world" content="oakhollow">/.test(htmlc.body), '…and the <meta> tag agrees with /healthz — one source, two destinations');

    const j = await joinOnce(C.port, 'Stranger', 'hunter2hunter2');
    ok(j.welcome, 'a first login on an official world still succeeds (this closes a hole, it does not close the door)');
    ok(j.welcome && j.welcome.worldId === 'oakhollow', '…and `welcome` reports the sanitized world id too');
    ok(!j.founderToast,
      'THE FIX (HZ-FOUNDER-LAND-GRAB): the first stranger through the door on an official world is NOT auto-granted the editor');
    ok(j.welcome && j.welcome.editor && j.welcome.editor.owner === false,
      '…and the welcome\'s editor payload reports owner:false — the panel stays shut, not merely un-toasted');
    ok(/founder auto-grant refused/i.test(C.out),
      'the refusal is LOGGED — an operator who set the env by accident has no other way to discover it');
    ok(/OFFICIAL_WORLD=1 on an empty world with no OWNER_NAMES/.test(C.out + C.err),
      'and booting official + empty + ownerless warns that NOBODY will get the editor, naming the one env var that fixes it');
    cleanup(C);
  }
}

console.log('\nSTAGE 1/S4: OWNER_NAMES is the official world\'s way in (the escape hatch)');
{
  const D = await startServer({ OFFICIAL_WORLD: '1', OWNER_NAMES: 'robin' });
  if (!(await waitReady(D))) { ok(false, 'server D (OFFICIAL_WORLD=1 + OWNER_NAMES) came up'); }
  else {
    ok(!/OFFICIAL_WORLD=1 on an empty world with no OWNER_NAMES/.test(D.out + D.err),
      'no lockout warning when an owner IS configured — the warning is specific, not noise');
    const j = await joinOnce(D.port, 'Robin', 'hunter2hunter2');
    ok(j.welcome && j.welcome.editor && j.welcome.editor.owner === true,
      'the configured owner DOES get editor access on an official world — without the founder rule being involved at all');
    cleanup(D);
  }
}

for (const s of servers) cleanup(s);
try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* best-effort */ }
console.log(failed ? `\nWORLDS FAIL (${failed})` : '\nWORLDS PASS');
process.exit(failed ? 1 : 0);
