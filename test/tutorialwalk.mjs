
import { tmpdir as sqwTmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { allocate, waitReady } from './_server.mjs';
import { register } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateZone, tileToWorld, worldToTile, canMoveTo, resolveHeight, isFloor } from '../shared/dungeon.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// coach.js is a BROWSER module (it imports '/shared/…' by root-absolute path). The loader hook
// test/coach.mjs and test/npcfacing.mjs use maps those onto the repo, so §W below reads the exact
// file that ships rather than a copy that could drift out of step with what a player is shown.
register('./_threehook.mjs', import.meta.url);
const { COACH, BEAT_ORDER } = await import('../public/js/coach.js');

// ===========================================================================
// THE HARNESS — one real server, real sockets
// ===========================================================================
const servers = [];
async function startServer(extraEnv = {}) {
  const { port, nonce, env: portEnv } = await allocate();
  const dataDir = `${sqwTmpdir()}/sqw-tutwalk-${process.pid}-${port}`;
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const srv = spawn('node', ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, ...portEnv, ADMIN_TOKEN: '', ...extraEnv, DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const s = { port, nonce, dataDir, srv, err: '', exit: null };
  srv.stderr.on('data', (d) => { s.err += d; });
  srv.on('exit', (c) => { s.exit = c; });
  servers.push(s);
  return s;
}
function cleanup(s) {
  try { s.srv.kill(); } catch { /* already gone */ }
  try { fs.rmSync(s.dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* best-effort */ }
}
// W12-D's bounded probe: an unbounded http.get against a server that accepts the connection and
// then never answers leaves the promise pending forever, so an iteration count bounds nothing.
const healthz = (port) => new Promise((res) => {
  const req = http.get(`http://127.0.0.1:${port}/healthz`, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(b)); });
  req.setTimeout(2000, () => { req.destroy(); res(null); });
  req.on('error', () => res(null));
});
// The boot wait is test/_server.mjs's: the one place that can tell OUR child from anything else
// listening, because the helper hands it a per-run TEST_NONCE that server/index.js echoes on
// /healthz. "A /healthz answered 200" was never proof of ownership, and on port 9000 it cost this
// repo five red assertions against Docker Desktop (PR #136).

// No lane and no walk to the next port: test/_server.mjs asks the OS for one nobody holds, so the
// collision this loop existed to survive cannot happen, and the `'inuse'` third return value it
// branched on has nowhere left to come from. A port that IS somehow occupied is now refused by name
// rather than silently walked past, which is the stronger behaviour: a stale child of a previous run
// is indeed an operator problem, but so is a tutorial played against that child's world.
async function bootServer() {
  const s = await startServer();
  if (await waitReady(s)) return s;
  cleanup(s);
  return null;
}

// A live session. Everything received is kept, in order, so an assertion can look BACKWARD at what
// the server volunteered (a toast, a `stats` flip, a `zone` swap) as well as forward.
//
// EVERY WAIT IS MARK-RELATIVE, and that is not a detail: the chain re-sends `quests` constantly, so
// a predicate like "a frame in which tutHunt is not active" is satisfied by every frame sent before
// tutHunt was ever accepted. A wait that scanned all history would pass on the past. `mark()` is
// taken immediately before the action under test and nothing older is ever consulted.
function openSession(port, join) {
  const s = {
    ws: new WebSocket(`ws://127.0.0.1:${port}`),
    frames: [],
    closed: null,
    send(o) { try { s.ws.send(JSON.stringify(o)); } catch { /* closing */ } },
    mark() { return s.frames.length; },
    from(mark, pred) { return s.frames.slice(mark).filter(pred); },
    last(t, mark = 0) { for (let i = s.frames.length - 1; i >= mark; i--) if (s.frames[i].t === t) return s.frames[i]; return null; },
    async wait(mark, pred, ms = 8000) {
      const until = Date.now() + ms;
      for (;;) {
        for (let i = mark; i < s.frames.length; i++) if (pred(s.frames[i])) return s.frames[i];
        if (s.closed !== null || Date.now() > until) return null;
        await sleep(20);
      }
    },
    close() { try { s.ws.close(); } catch { /* already closing */ } },
  };
  s.ws.on('open', () => s.send(join));
  s.ws.on('message', (raw) => { try { s.frames.push(JSON.parse(raw.toString())); } catch { /* non-JSON */ } });
  s.ws.on('close', (c) => { s.closed = c; });
  s.ws.on('error', () => { s.closed = s.closed ?? -1; });
  return s;
}

// ===========================================================================
// THE WALKER — a real client's job, done honestly
// ===========================================================================
//
// The server clamps every move to `speed · dt · 1.5` and then WALKS it through canMoveTo step by
// step (handleMove's anti-tunnelling march), so this test cannot warp: it has to path like a player
// and pay the wall clock. The BFS is deliberately the SAME rule shared/reachability.js walks with —
// 4-neighbour steps through canMoveTo with allowDrop=false, the layer resolved per step — so a
// route this test can find is a route a player can walk, and one it cannot find is a real
// level-design failure that test/zones.js is already shouting about.
//
// And the walker never trusts its own dead reckoning: position is re-read from the server's own
// snapshot (`t:'s'`, the 11-element self entry) before every step. A move the server REFUSED must
// leave the test where the server thinks it is, or the next frame is a teleport the clamp eats and
// the walk silently stops making progress somewhere in the middle of the zone.
function pathTiles(d, from, to) {
  const idx = (tx, ty) => ty * d.W + tx;
  const prev = new Map();
  const seen = new Set([idx(from.tx, from.ty)]);
  const start = tileToWorld(from.tx, from.ty);
  let queue = [[from.tx, from.ty, resolveHeight(d, start.x, start.z, 0) ?? 0]];
  while (queue.length) {
    const next = [];
    for (const [tx, ty, h] of queue) {
      if (tx === to.tx && ty === to.ty) {
        const out = [];
        for (let k = idx(tx, ty); ; k = prev.get(k)) { out.push({ tx: k % d.W, ty: Math.floor(k / d.W) }); if (!prev.has(k)) break; }
        return out.reverse();
      }
      const a = tileToWorld(tx, ty);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = tx + dx, ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= d.W || ny >= d.H) continue;
        if (seen.has(idx(nx, ny))) continue;
        const b = tileToWorld(nx, ny);
        if (!canMoveTo(d, a.x, a.z, b.x, b.z, 0.45, h)) continue;
        seen.add(idx(nx, ny));
        prev.set(idx(nx, ny), idx(tx, ty));
        next.push([nx, ny, resolveHeight(d, b.x, b.z, h) ?? h]);
      }
    }
    queue = next;
  }
  return null;
}
// A tile a player can stand on, next to something they have to be next to.
const standNextTo = (d, tx, ty) => [[tx + 1, ty], [tx - 1, ty], [tx, ty + 1], [tx, ty - 1], [tx, ty]]
  .find(([x, y]) => x >= 0 && y >= 0 && x < d.W && y < d.H && isFloor(d, x, y));

// One `m` frame is `[x, z, rot, moving, sprint, blocking]` — the exact array main.js sends.
// STEP_MS is the cadence: the server admits `7 · dt · 1.5` u, so 210 ms buys 2.2 u and a tile is 2.
const STEP_MS = 210;

function makeWalker(sess, d, myId) {
  const me = { x: 0, z: 0, rot: 0, elev: 0, hp: 0 };
  const sync = () => {
    const s = sess.last('s');
    const row = s && (s.p || []).find((r) => r[0] === myId);
    if (row) { me.x = row[1]; me.z = row[2]; me.rot = row[3]; me.hp = row[4]; me.elev = row[7]; me.climbing = !!row[8]; }
    return me;
  };
  const frame = (x, z, rot, { sprint = 0, blocking = 0, moving = 1 } = {}) => [x, z, rot, moving, sprint, blocking];
  return {
    me,
    sync,
    seed(x, z) { me.x = x; me.z = z; },
    async stepTo(x, z, opts = {}) {
      const rot = Math.atan2(x - me.x, z - me.z);
      sess.send({ t: 'm', d: frame(x, z, rot, opts) });
      me.x = x; me.z = z; me.rot = rot;
      await sleep(opts.ms ?? STEP_MS);
      sync();
    },
    // Walk to a TILE, re-pathing from the SERVER's position each step so a refused move
    // self-corrects instead of compounding.
    async walkTo(tx, ty, opts = {}) {
      const budget = Date.now() + (opts.budgetMs ?? 45000);
      let guard = 0;
      while (Date.now() < budget) {
        sync();
        const here = worldToTile(me.x, me.z);
        if (here.tx === tx && here.ty === ty) return true;
        const route = pathTiles(d, here, { tx, ty });
        if (!route || route.length < 2) return here.tx === tx && here.ty === ty;
        // Two tiles per iteration where the path is straight — the clamp allows 2.2 u and a
        // diagonal-free path of 2 tiles is 4 u, so take them one at a time but skip the resync
        // on the first: that is the whole of the difference between a 25 s walk and a 50 s one.
        const t = route[1];
        const w = tileToWorld(t.tx, t.ty);
        await this.stepTo(w.x, w.z, opts);
        if (++guard > 400) return false;
      }
      return false;
    },
    // Stand still, holding whatever the frame says (a guard, most importantly).
    async hold(ms, opts = {}) {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        sess.send({ t: 'm', d: frame(me.x, me.z, me.rot, { moving: 0, ...opts }) });
        await sleep(100);
        sync();
        if (opts.stop && opts.stop()) return true;
      }
      return false;
    },
  };
}

// ===========================================================================
// READING THE SERVER'S ANSWER
// ===========================================================================
// `quests` is the only thing that decides a beat. Its `done` field is a COUNT, so "is this beat
// finished" is read the way the client reads it: it left `active`, and the chain moved on.
const activeIds = (q) => (q?.active || []).map((a) => a.id);
const progressOf = (q, id) => (q?.active || []).find((a) => a.id === id)?.n ?? null;
const liveQuests = (s) => s.last('quests');

const start = Date.now();
const S1 = await bootServer();
if (!S1) { console.log('TUTORIAL WALK FAIL (no free port in 8988-8991, or the server never came up)'); servers.forEach(cleanup); process.exit(1); }

// ===========================================================================
// THE WALK
// ===========================================================================
async function walkTheTutorial(sess) {
  const w0 = sess.mark();
  const welcome = await sess.wait(w0, (m) => m.t === 'welcome' || m.t === 'joinfail', 15000);
  ok(welcome && welcome.t === 'welcome', 'a guest joins over a real socket');
  if (!welcome || welcome.t !== 'welcome') return false;

  console.log('\n§0 — the first frame a new player is sent');
  ok(welcome.guest === true, 'joins as a guest — nothing of this run is persisted');
  ok(welcome.zone.id === 'firsthollow', '…and wakes in the First Hollow');
  ok(welcome.tutorialDone === undefined,
    'welcome carries NO `tutorialDone` — absent means false, so the door is bolted from frame one and the field is byte-invisible to an old client');
  await sleep(600);
  ok(sess.from(w0, (m) => m.t === 'dialog').length === 0,
    'NOT ONE dialog is opened at join — the greeter is retired; the first thing on screen is the tracker and a lit key');

  const d = generateZone('firsthollow', welcome.worldSeed);
  const myId = welcome.id;
  const zone = welcome.zone;
  const walk = makeWalker(sess, d, myId);
  walk.seed(welcome.zone.x, welcome.zone.z);
  const burrnip = zone.npcs.find((n) => n.key === 'burrnip');
  const tansy = zone.npcs.find((n) => n.key === 'tansy');
  const exitP = d.exits.find((e) => e.to === 'drey');
  ok(!!burrnip && !!tansy, 'Burrnip and Tansy are both in the zone payload');
  ok(!!exitP && exitP.flagGate === 'tutorialDone' && exitP.tx === 8 && exitP.ty === 13,
    'the exit sits at (8,13) by his den and carries flagGate:tutorialDone');

  // THE BEAT ARRIVES IN THE JOIN BURST, and where exactly is worth stating: `welcome` carries the
  // quest state as it was BEFORE the chain started (publicQuests, sent with the frame), and
  // joinWorld's startTutorialChain runs a few lines later and syncs again — silently, with no
  // accept toast, because the tracker row IS the notification. So the honest assertion is about
  // the burst, not about one frame: within the join, and with no dialog anywhere in it, the
  // player is holding beat 1.
  const q0 = await sess.wait(w0, (m) => m.t === 'quests' && activeIds(m).includes('tutMove'), 6000);
  ok(!!q0, "the chain's first beat lands in the JOIN BURST itself — force-accepted at spawn, silently, with nothing to click");
  ok(progressOf(q0, 'tutMove') === 0, '…at 0 of 4');
  ok(sess.from(w0, (m) => m.t === 'toast' && /^Quest accepted/.test(m.msg || '')).length === 0,
    '…and NO "Quest accepted" toast came with it — a toast on frame one would be a fourth surface saying what the tracker already says');

  // -------------------------------------------------------------------------
  // §1 — MOVEMENT. Four ≥1 u legs, ≥60° apart, derived by the SERVER from `m` frames.
  // -------------------------------------------------------------------------
  console.log('\n§1 — tutMove: four headings, derived from the clamped displacement');
  {
    // THE WRONG ACTION FIRST. A jump is a real, dispatched, server-verified signal — it is simply
    // not THIS beat's — and it must move nothing.
    let mk = sess.mark();
    sess.send({ t: 'jump' });
    await sleep(400);
    ok((progressOf(liveQuests(sess), 'tutMove') ?? 0) === 0, '(1) a jump does not advance the movement beat — a beat completes on ITS action');

    walk.sync();
    const b = { x: walk.me.x, z: walk.me.z };
    const legs = [[1.7, 0], [0, 0], [0, 1.7], [0, 0]]; // E, W (back), N, S (back) — four headings ≥60° apart
    let n = 0;
    for (const [dx, dz] of legs) {
      mk = sess.mark();
      await walk.stepTo(b.x + dx, b.z + dz, { ms: 340 });
      n++;
      const q = await sess.wait(mk, (m) => m.t === 'quests' && (progressOf(m, 'tutMove') ?? 4) >= n, 4000) || liveQuests(sess);
      if (n < 4) ok(progressOf(q, 'tutMove') === n, `(1) leg ${n} of 4 credited by the server (n=${progressOf(q, 'tutMove')})`);
    }
    const done = await sess.wait(mk, (m) => m.t === 'quests' && !activeIds(m).includes('tutMove'), 6000);
    ok(!!done, '(1) four headings complete the movement beat');
    ok(activeIds(done || {}).includes('tutLook'), '(1) …and the chain hands straight on to the camera beat — no walk back to a giver');
  }

  // -------------------------------------------------------------------------
  // §D — THE BOLTED DOOR, walked onto with nine beats still to go.
  // -------------------------------------------------------------------------
  console.log('\n§D — the door, bolted: visible, reachable, and refused');
  {
    const mk = sess.mark();
    ok(await walk.walkTo(exitP.tx, exitP.ty, { sprint: 1 }),
      'the exit is walkable from spawn — the door is VISIBLE and reachable, and it is the walk THROUGH it that is refused');
    await walk.hold(700);
    const bolted = sess.from(mk, (m) => m.t === 'toast' && /🔒/.test(m.msg || ''));
    ok(bolted.length === 1, `standing on the bolted exit sends exactly ONE 🔒 toast (${bolted.length})`);
    ok(bolted[0] && /bolted/i.test(bolted[0].msg), `…and it says "bolted" in words: "${bolted[0]?.msg || ''}"`);
    ok(sess.from(mk, (m) => m.t === 'zone').length === 0, '…and the player does NOT travel — the refusal is the server\'s, not a client\'s drawing');
    // The refusal throttle is 2 s (refuseFlagGate's lastFlagGateToastAt), and the server ticks
    // several times a second — so the window is measured from INSIDE it. A player who stands on
    // the door is refused once, not once per tick.
    const mk2 = sess.mark();
    await walk.hold(900);
    ok(sess.from(mk2, (m) => m.t === 'toast' && /🔒/.test(m.msg || '')).length === 0,
      '…and every tick inside the 2 s window is silent — a player standing on the door is told once, not shouted at');
  }

  // -------------------------------------------------------------------------
  // §2 — CAMERA. The one client-reported goal, over its own message kind.
  // -------------------------------------------------------------------------
  console.log('\n§2 — tutLook: {t:\'coach\'}, and the fence that makes it trustworthy');
  const burrTile = worldToTile(burrnip.x, burrnip.z);
  {
    sess.send({ t: 'coach', step: 'nonsense' });
    await sleep(350);
    ok(progressOf(liveQuests(sess), 'tutLook') === 0, '(2) a coach frame naming a step outside the allowlist is a no-op');
    sess.send({ t: 'coach', step: 'map' });
    await sleep(450);
    ok(progressOf(liveQuests(sess), 'tutLook') === 0,
      '(2) …and an ALLOWLISTED step that is not the live goal is a no-op too — the fence is structural, not a trust check');

    const mk = sess.mark();
    sess.send({ t: 'coach', step: 'look' });
    ok(!!(await sess.wait(mk, (m) => m.t === 'quests' && progressOf(m, 'tutLook') === 1, 4000)),
      '(2) the LIVE step advances the camera beat over the wire');

    // A turn-in from across the Hollow is refused by proximity, and so opens nothing (fix 2 below
    // answers only a turn-in that actually happened).
    const mk0 = sess.mark();
    sess.send({ t: 'qturnin', id: 'tutLook', where: 'burrnip' });
    await sleep(700);
    ok(activeIds(liveQuests(sess) || {}).includes('tutLook') && sess.from(mk0, (m) => m.t === 'dialog').length === 0,
      '(2) a Turn in sent from out of his reach is refused, and brings no window');

    const stand = standNextTo(d, burrTile.tx, burrTile.ty);
    ok(await walk.walkTo(stand[0], stand[1], { sprint: 1 }), '(2) …and the guide is a walk away, not a teleport');
    const mk2 = sess.mark();
    sess.send({ t: 'qturnin', id: 'tutLook', where: 'burrnip' });
    ok(!!(await sess.wait(mk2, (m) => m.t === 'quests' && !activeIds(m).includes('tutLook'), 6000)),
      '(2) the camera beat turns in at the guide, by proximity');

    // fix/small-batch-0927, fix 2: the Turn in itself brings his window back at the next beat. This
    // step used to need a second {t:'interact'} here, which is the second F press the owner hit: the
    // client closes the window on the click, and "Take the job" sat on screen with no Accept.
    const dlg = await sess.wait(mk2, (m) => m.t === 'dialog', 5000);
    ok(dlg?.offer?.id === 'tutDummy', '(2) the Turn in brings his window straight back at the next beat, with no second F: the ONE Accept a new player is asked for mid-chain');
    ok(dlg?.npcId === burrnip.id && sess.from(mk2, (m) => m.t === 'dialog').length === 1, '(2) …his own window, sent once');
    ok(dlg?.controls === undefined, '(2) …and carries NO `controls` field: the second controls summary is retired on the WIRE, not merely unread by the client');
    ok(!dlg?.auto, '(2) …and it answers the PLAYER\'s own Turn in, not a window the server pushed at them');
    const mk4 = sess.mark();
    sess.send({ t: 'qaccept', id: 'tutDummy' });
    ok(!!(await sess.wait(mk4, (m) => m.t === 'quests' && activeIds(m).includes('tutDummy'), 6000)), '(2) Accept takes the dummy beat');
  }

  console.log('\n§3a — tutDummy: one real hit on the practice dummy beside Burrnip');
  {
    const dummy = zone.enemies.find((e) => e.type === 'dummy');
    ok(!!dummy, '(3a) the practice dummy is in the zone payload');
    const dt = worldToTile(dummy.x, dummy.z);
    const fromBurr = Math.hypot(dt.tx - burrTile.tx, dt.ty - burrTile.ty);
    ok(fromBurr <= 3, `(3a) …standing ${fromBurr.toFixed(1)} t from Burrnip, where the Accept was pressed`);
    // THE WRONG ACTIONS FIRST: a swing from Burrnip's side (out of its reach), then one from beside
    // it but aimed straight away. Neither lands, so neither may count.
    sess.send({ t: 'attack', aim: 0 });
    await sleep(550);
    ok(progressOf(liveQuests(sess), 'tutDummy') === 0, '(3a) a swing from out of its reach advances nothing');
    const by = standNextTo(d, dt.tx, dt.ty);
    ok(await walk.walkTo(by[0], by[1]), '(3a) a short walk to the dummy');
    walk.sync();
    const at = Math.atan2(dummy.x - walk.me.x, dummy.z - walk.me.z);
    sess.send({ t: 'attack', aim: at + Math.PI });
    await sleep(550);
    ok(progressOf(liveQuests(sess), 'tutDummy') === 0, '(3a) …nor one from beside it aimed the other way');
    const mk = sess.mark();
    sess.send({ t: 'attack', aim: at });
    const handed = await sess.wait(mk, (m) => m.t === 'quests' && !activeIds(m).includes('tutDummy') && activeIds(m).includes('tutHunt'), 6000);
    ok(!!sess.from(mk, (m) => m.t === 'ev' && m.k === 'hit' && m.tid === dummy.id).length, '(3a) a swing at it lands on it (the zone sees the hit)');
    ok(!!handed, '(3a) …and that hit turns the dummy beat in and hands over the mice, in one quests frame');
    ok(progressOf(handed, 'tutHunt') === 0, '(3a) …at 0 of 2');
    ok(sess.from(mk, (m) => m.t === 'dialog').length === 0, '(3a) …with no window between the two beats');
  }
  const afterAccept = sess.mark();

  // -------------------------------------------------------------------------
  // §3 — ATTACKING. Two field mice, through the real combat path.
  // -------------------------------------------------------------------------
  console.log('\n§3 — tutHunt: two mice, killed with {t:\'attack\'}');
  const enemyNow = (id) => {
    for (let i = sess.frames.length - 1; i >= 0; i--) {
      const m = sess.frames[i];
      if (m.t === 's' && Array.isArray(m.e)) { const r = m.e.find((e) => e[0] === id); if (r) return { id, x: r[1], z: r[2], hp: r[3] }; }
    }
    return null;
  };
  const killedIds = () => new Set(sess.frames.filter((m) => m.t === 'ev' && m.k === 'kill').map((m) => m.id));

  async function slay(target, budgetMs = 35000) {
    const until = Date.now() + budgetMs;
    while (Date.now() < until) {
      if (killedIds().has(target.id)) return true;
      const live = enemyNow(target.id);
      if (!live) { await sleep(200); continue; }   // culled from the snapshot ⇒ dead or gone
      walk.sync();
      const dist = Math.hypot(live.x - walk.me.x, live.z - walk.me.z);
      if (dist > 1.5) {
        const here = worldToTile(walk.me.x, walk.me.z);
        const there = worldToTile(live.x, live.z);
        const route = pathTiles(d, here, there);
        if (route && route.length > 1) { const w = tileToWorld(route[1].tx, route[1].ty); await walk.stepTo(w.x, w.z); }
        else await sleep(150);
        continue;
      }
      const rot = Math.atan2(live.x - walk.me.x, live.z - walk.me.z);
      sess.send({ t: 'm', d: [walk.me.x, walk.me.z, rot, 0, 0, 0] });
      sess.send({ t: 'attack', aim: rot });
      await sleep(240);
    }
    return false;
  }

  const mice = zone.enemies.filter((e) => e.type === 'fieldmouse');
  {
    const before = progressOf(liveQuests(sess), 'tutHunt');
    sess.send({ t: 'attack', aim: 0 });
    await sleep(500);
    ok(progressOf(liveQuests(sess), 'tutHunt') === before, '(3) a swing at empty air advances nothing — the goal is KILLS, not swings');

    let slain = 0;
    for (const e of mice) {
      const mk = sess.mark();
      if (!(await slay(e))) continue;
      slain++;
      if (slain === 1) ok(!!(await sess.wait(mk, (m) => m.t === 'quests' && progressOf(m, 'tutHunt') === 1, 6000)), '(3) the first mouse is bonked, and the server counts it: 1 of 2');
      if (slain === 2) break;
    }
    ok(slain === 2, `(3) two field mice bonked over the wire (${slain})`);
    const done = await sess.wait(afterAccept, (m) => m.t === 'quests' && !activeIds(m).includes('tutHunt') && activeIds(m).includes('tutGuard'), 8000);
    ok(!!done, '(3) the kill beat turns ITSELF in on the second mouse — no round trip to the giver — and hands on to the guard beat');
  }

  // -------------------------------------------------------------------------
  // §4 — BLOCK. A hit that is actually mitigated, by a mouse that actually bites.
  // -------------------------------------------------------------------------
  console.log('\n§4 — tutGuard: a guard up when it bites');
  {
    const killed = killedIds();
    const spar = mice.find((e) => !killed.has(e.id) && enemyNow(e.id))
      || zone.enemies.find((e) => e.type === 'fieldmouse' && !killed.has(e.id));
    ok(!!spar, '(4) a third mouse is anchored on the runway to spar with — the block beat needs an enemy that swings');
    if (spar) {
      const live = enemyNow(spar.id) || spar;
      const t = worldToTile(live.x, live.z);
      const stand = standNextTo(d, t.tx, t.ty);
      await walk.walkTo(stand[0], stand[1], { budgetMs: 30000 });
      // Hold the guard up and let it come. The signal is damagePlayer's MITIGATED branch: nothing
      // here can fake it — the mouse has to swing and the guard has to be up when it lands.
      const until = Date.now() + 40000;
      let done = false;
      while (Date.now() < until && !done) {
        walk.sync();
        const l = enemyNow(spar.id);
        if (l && Math.hypot(l.x - walk.me.x, l.z - walk.me.z) > 2.4) {
          const route = pathTiles(d, worldToTile(walk.me.x, walk.me.z), worldToTile(l.x, l.z));
          if (route && route.length > 1) { const w = tileToWorld(route[1].tx, route[1].ty); await walk.stepTo(w.x, w.z, { blocking: 1 }); continue; }
        }
        sess.send({ t: 'm', d: [walk.me.x, walk.me.z, walk.me.rot, 0, 0, 1] });
        await sleep(120);
        done = !activeIds(liveQuests(sess)).includes('tutGuard');
      }
      ok(done, "(4) holding a guard while a mouse bites completes the block beat — damagePlayer's mitigated branch, which no client can forge");
      ok(activeIds(liveQuests(sess)).includes('tutWear'), '(4) …and the equip beat is in hand');
    }
  }

  // -------------------------------------------------------------------------
  // §5 — EQUIP. The gear the hunt beat rolled, worn through {t:'equip'}.
  // -------------------------------------------------------------------------
  console.log('\n§5 — tutWear: the drop, worn');
  {
    const inv = sess.last('inv');
    const filled = (inv?.inv || []).map((sl, i) => (sl ? i : -1)).filter((i) => i >= 0);
    ok(filled.length > 0, "(5) the hunt beat's gear roll is sitting in the pack");
    // The pack's slot metadata does not ride the wire (the client reads it from shared/items.js),
    // so the wearable is found the way the client's own equip button ultimately resolves it: hand
    // the SERVER an index and let equipFromSlot decide. A slot that is not equippable is refused
    // and the beat does not move, which is itself the assertion that the signal is the equip and
    // not merely "the player poked their pack".
    let worn = false;
    for (const i of filled) {
      if (worn) break;
      const mk = sess.mark();
      sess.send({ t: 'equip', i });
      await sleep(320);
      worn = !!(await sess.wait(mk, (m) => m.t === 'quests' && !activeIds(m).includes('tutWear'), 600));
    }
    ok(worn, '(5) wearing it completes the equip beat — server-side slot resolution, and a signal the game had no hook for at all before this wave');
    ok(activeIds(liveQuests(sess)).includes('tutHop'), '(5) …and the hop beat is in hand');
  }

  // -------------------------------------------------------------------------
  // §6 — JUMP.
  // -------------------------------------------------------------------------
  console.log('\n§6 — tutHop: a real jump');
  {
    sess.send({ t: 'chat', text: 'not a jump' });
    await sleep(500);
    ok(activeIds(liveQuests(sess)).includes('tutHop'), '(6) a line of chat does not complete the hop beat');
    const mk = sess.mark();
    sess.send({ t: 'jump' });
    const done = await sess.wait(mk, (m) => m.t === 'quests' && !activeIds(m).includes('tutHop'), 6000);
    ok(!!done, '(6) a real jump completes the hop beat');
    ok(activeIds(done || {}).includes('tutClimb'), '(6) …and the climb beat is in hand');
  }

  // -------------------------------------------------------------------------
  // §7 — CLIMB. The bark column, the perch, and the hop back down that PROVES the climb.
  // -------------------------------------------------------------------------
  console.log('\n§7 — tutClimb: up the bark, off the perch');
  {
    ok(await walk.walkTo(41, 13, { budgetMs: 60000 }), '(7) the foot of the bark column is reachable on foot');
    // Catch your breath at the foot. Climbing drains 20 stamina/second and latchClimb refuses at
    // zero, so a player who sprinted the runway rests before the trunk — and so does this test,
    // rather than measuring the climb through an empty stamina bar and calling it a routing bug.
    await walk.hold(3500);
    const mk = sess.mark();
    sess.send({ t: 'climb', a: 'on' });
    const latched = await sess.wait(mk, (m) => m.t === 'ev' && m.k === 'climb' && m.on === 1 && m.id === myId, 5000);
    ok(!!latched, "(7) {t:'climb',a:'on'} latches onto the trunk — the nook had ZERO climbable columns before this wave");
    ok(activeIds(liveQuests(sess)).includes('tutClimb'),
      '(7) …and latching alone does NOT complete the beat: the perch, and the way back down from it, is what proves the climb');

    sess.send({ t: 'climb', a: 'up' });
    // OVER THE TOP BY YOUR OWN MOVE (fix/climbing; owner, live: "it teleports you to the platform
    // instead of forcing you to dismount onto the platform"). Holding up climbs to the LIP and stops
    // there, hands on the edge: 2.4 u at 2.4 u/s, so a second and a half of holding is the whole
    // climb and nothing has carried the player off it. Then JUMP, the move the lip's cue names,
    // starts the pull-up (its two ends on the wire), and the landing comes after it.
    await sleep(1600);
    ok(!sess.from(mk, (m) => m.t === 'ev' && m.k === 'climb' && m.on === 0 && m.id === myId).length,
      "(7) holding 'up' climbs to the top and STOPS at the lip: nothing carries the player onto the perch by itself");
    sess.send({ t: 'climb', a: 'jump' });
    const pulled = await sess.wait(mk, (m) => m.t === 'ev' && m.k === 'climb' && m.on === 1 && m.id === myId && Array.isArray(m.pull), 3000);
    ok(!!pulled && pulled.pull[5] >= 4.4, `(7) …jump at the lip starts the PULL-UP, from the lip at ${pulled?.pull?.[2] ?? '—'} onto the perch at ${pulled?.pull?.[5] ?? '—'}`);
    const mantled = await sess.wait(mk, (m) => m.t === 'ev' && m.k === 'climb' && m.on === 0 && m.id === myId && (m.elev ?? 0) >= 4, 20000);
    ok(!!mantled, `(7) …and it ends ON the perch at ${mantled?.elev ?? '—'}, with no sideways shuffle — the only surface in the whole nook a player can stand on above 1.5`);
    ok((mantled?.elev ?? 0) >= 4.4, `(7) …a 3 u ascent to the only ≥4 u surface in the nook (${mantled?.elev ?? '—'})`);
    ok(mantled?.up === 1 && !!pulled && Math.abs(mantled.x - pulled.pull[3]) < 1e-6 && Math.abs(mantled.z - pulled.pull[4]) < 1e-6,
      '(7) …landing exactly where the pull-up said it would, so the client, which played the same path, does not snap (public/js/net.js)');

    // STANDING ON THE PERCH IS NOT THE BEAT. Since THE TREE CALLING (plan §2.5) beat 7 is
    // climb-only: the server marks "reached the perch" on the mantle and credits `drill perch` the
    // first time the player is back down at deck level. So on the perch the beat is still in hand.
    await walk.hold(600);
    walk.sync();
    ok(activeIds(liveQuests(sess)).includes('tutClimb'),
      '(7) standing on the perch does not complete the beat yet: the climb is proven on the way back DOWN');

    // A NEW SQUIRREL IS A GROUND SQUIRREL: the glide is the tree squirrel's now. The hop off the
    // perch is a real jump, and the glide entry a modified client would send on it is REFUSED.
    const mk2 = sess.mark();
    sess.send({ t: 'jump' });
    await sleep(140);
    sess.send({ t: 'glide', on: 1, y: mantled?.elev ?? 4.5 });
    // THE HOP: steer off the perch onto the deck cell beside it (41,13), the one the way-down card
    // points at, inside the jump's airborne window (handleMove lets an airborne body cross a ledge),
    // then report the landing at the deck's own layer, as the client does. The perch is a 3 u
    // island and the ledge bumper refuses a walk off it, so the hop IS the way down.
    const deck = tileToWorld(41, 13);
    for (let i = 0; i < 4; i++) {
      const dx = deck.x - walk.me.x; const dz = deck.z - walk.me.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.4) break;
      const stepLen = Math.min(len, 1.2);
      await walk.stepTo(walk.me.x + (dx / len) * stepLen, walk.me.z + (dz / len) * stepLen, { ms: 150 });
    }
    walk.sync();
    const land = resolveHeight(d, walk.me.x, walk.me.z, 1.5) ?? 1.5;
    sess.send({ t: 'fell', drop: (mantled?.elev ?? 4.5) - land, y: land });
    const done = await sess.wait(mk2, (m) => m.t === 'quests' && !activeIds(m).includes('tutClimb'), 8000);
    ok(!sess.from(mk2, (m) => m.t === 'ev' && m.k === 'glide' && m.on === 1 && m.id === myId).length,
      '(7) the glide entry on the hop is REFUSED: a fresh character is a ground squirrel, and the server gates every glide entry on the tree calling');
    ok(!!done, '(7) hopping back down to the deck completes the climb beat: `drill perch`, fired from the server\'s own mantle flag and landing');
    ok(activeIds(done || {}).includes('tutWave'), '(7) …and the emote beat is in hand');
    await walk.hold(800);
    walk.sync();
    ok((walk.me.elev || 0) < 4, `(7) …and the player is back on the deck (elev ${walk.me.elev}), off a perch there is no walking down from`);
  }

  // -------------------------------------------------------------------------
  // §8 — EMOTE. Parsed out of the slash command, because there is no {t:'emote'} on the wire.
  // -------------------------------------------------------------------------
  console.log('\n§8 — tutWave: manners');
  {
    sess.send({ t: 'chat', text: 'hello hollow' });
    await sleep(800);
    ok(activeIds(liveQuests(sess)).includes('tutWave'),
      '(8) an ordinary line of chat does not complete the manners beat — the signal is parsed out of the COMMAND, past the parser a consumed command never returns from');
    const mk = sess.mark();
    sess.send({ t: 'chat', text: '/dance' });
    const done = await sess.wait(mk, (m) => m.t === 'quests' && !activeIds(m).includes('tutWave'), 6000);
    ok(!!done, '(8) an emote completes the manners beat');
    ok(activeIds(done || {}).includes('tutForage'), '(8) …and the forage beat is in hand');
  }

  // -------------------------------------------------------------------------
  // §9 — FORAGE. Two berries, counted from ACCEPT rather than from the pack.
  // -------------------------------------------------------------------------
  console.log('\n§9 — tutForage: the picking is the lesson');
  {
    ok(progressOf(liveQuests(sess), 'tutForage') === 0,
      "(9) the forage beat starts at 0 even though the nook's passive sweep has already dropped berries in the pack — the `sinceAccept` fix, on the wire");
    const bushes = zone.nodes.filter((n) => n.type === 'berrybush');
    ok(bushes.length === 3, `(9) the forage corner has three bushes (${bushes.length})`);
    let picks = 0, unreachable = 0;
    for (const b of bushes) {
      const t = worldToTile(b.x, b.z);
      const stand = standNextTo(d, t.tx, t.ty);
      if (!stand || !(await walk.walkTo(stand[0], stand[1], { sprint: 1, budgetMs: 60000 }))) { unreachable++; continue; }
      await walk.hold(250);
      sess.send({ t: 'interact', id: b.id });
      await sleep(600);
      picks++;
      if (!activeIds(liveQuests(sess)).includes('tutForage')) break;
    }
    const q = liveQuests(sess);
    ok(!activeIds(q).includes('tutForage'), `(9) picking at the real bushes completes the beat (${picks} interacts, ${unreachable} bushes the walker could not reach from ${JSON.stringify(worldToTile(walk.me.x, walk.me.z))})`);
    ok(activeIds(q).includes('tutTrade'), '(9) …and the trade beat is in hand');
    const inv = sess.last('inv');
    const berries = (inv?.inv || []).reduce((n, sl) => n + (sl && sl.b === 'redBerry' ? (sl.q || 1) : 0), 0);
    ok(berries >= 2,
      `(9) THE BERRY THE PLAYER KEEPS: the turn-in consumed NOTHING, so the pack still holds ${berries} — which is what makes the next beat's "sell one, keep one for when you're hurt" literally true`);
  }

  // -------------------------------------------------------------------------
  // §10 — TRADE. A shop interaction at Tansy, whose reward unbolts the door.
  // -------------------------------------------------------------------------
  console.log('\n§10 — tutTrade: berry money, and the flag');
  {
    const t = worldToTile(tansy.x, tansy.z);
    const stand = standNextTo(d, t.tx, t.ty);
    ok(await walk.walkTo(stand[0], stand[1], { sprint: 1, budgetMs: 60000 }), "(10) Tansy's barrow is on the return leg");
    await walk.hold(300);
    const mk = sess.mark();
    sess.send({ t: 'interact', id: tansy.id });
    const shop = await sess.wait(mk, (m) => m.t === 'shop', 5000);
    ok(!!shop && shop.key === 'tansy', '(10) talking to her opens a SHOP window — the interaction every vendor in the game generalises to');
    ok(typeof shop?.note === 'string' && /keep one for the road/.test(shop.note),
      '(10) …carrying her own second line as the additive optional `note` field, which the client draws in faint ink in place of the generic footnote');
    ok(!(sess.last('stats') || {}).tutorialDone, '(10) the door is still bolted with all but the last beat done');

    const inv = sess.last('inv');
    const i = (inv?.inv || []).findIndex((sl) => sl && sl.b === 'redBerry');
    ok(i !== -1, '(10) …and the player is at her counter holding a berry to sell');
    const mk2 = sess.mark();
    sess.send({ t: 'sell', i });
    const done = await sess.wait(mk2, (m) => m.t === 'quests' && !activeIds(m).includes('tutTrade') && activeIds(m).includes('tutChest'), 8000);
    ok(!!done, '(10) selling at her counter completes the trade beat, and hands on to the chest (round 3)');
    ok(!(sess.last('stats') || {}).tutorialDone, '(10) …and the door stays bolted: two beats are still to come');
  }

  console.log('\n§11 — tutChest: the chest by the path back');
  {
    const chest = (zone.chests || [])[0];
    ok(!!chest, '(11) the nook has its chest');
    const t = worldToTile(chest.x, chest.z);
    const stand = standNextTo(d, t.tx, t.ty);
    ok(await walk.walkTo(stand[0], stand[1], { sprint: 1, budgetMs: 60000 }), '(11) the chest is on the way back from Tansy');
    await walk.hold(300);
    const mk = sess.mark();
    sess.send({ t: 'openchest', id: chest.id });
    const done = await sess.wait(mk, (m) => m.t === 'quests' && !activeIds(m).includes('tutChest') && activeIds(m).includes('tutStash'), 8000);
    ok(!!done, "(11) opening it completes the chest beat on the server's own open, and hands on to the Hollow");
  }
  console.log('\n§12 — tutStash: stuffed cheeks, and the flag');
  {
    const door = zone.npcs.find((n) => n.key === 'hollowdoor');
    ok(!!door, "(12) a knothole (a Hollow door) stands by Burrnip's den");
    const t = worldToTile(door.x, door.z);
    const stand = standNextTo(d, t.tx, t.ty);
    ok(await walk.walkTo(stand[0], stand[1], { sprint: 1, budgetMs: 60000 }), '(12) …on the way back to his den');
    await walk.hold(300);
    const mk = sess.mark();
    sess.send({ t: 'interact', id: door.id });
    const bank = await sess.wait(mk, (m) => m.t === 'bank', 5000);
    ok(!!bank, '(12) the knothole opens the Hollow window');
    const before = sess.last('quests');
    ok(activeIds(before || {}).includes('tutStash'), '(12) opening it is not the lesson: the beat is still open');
    const inv = sess.last('inv');
    const i = (inv?.inv || []).findIndex(Boolean);
    const mk2 = sess.mark();
    sess.send({ t: 'stash', a: 'dep', i });
    const done = await sess.wait(mk2, (m) => m.t === 'quests' && !activeIds(m).includes('tutStash'), 8000);
    ok(!!done, '(12) an actual deposit completes the last beat');
    ok(!!(await sess.wait(mk2, (m) => m.t === 'stats' && m.tutorialDone === true, 6000)),
      "(12) …and `stats.tutorialDone: true` arrives on the same rail — the client's cue to unbolt the ring it has been drawing dim since frame one");
  }

  // -------------------------------------------------------------------------
  // §C — THE CHAIN, AS A WHOLE
  // -------------------------------------------------------------------------
  console.log('\n§C — what the whole run did NOT do');
  ok(sess.from(afterAccept, (m) => m.t === 'dialog').length === 0,
    'NOT ONE dialog interrupted the beats after the Accept — they flow on their own, which is the whole of "the chain IS the tutorial"');
  // The "turn it in!" toast is not banned — it is CONFINED. §2.2 suppresses it for `auto` beats,
  // which is nine of the ten; the tenth (tutLook) is deliberately not auto, because it ends in the
  // one conversation the chain has, and telling the player to go and have it is the whole point of
  // the line. So the assertion is one toast, naming that beat, and none of the other nine.
  const turnIns = sess.from(w0, (m) => m.t === 'toast' && /^Quest goal complete/.test(m.msg || ''));
  ok(turnIns.length === 1, `exactly ONE "turn it in!" toast in the entire run (${turnIns.length}) — every other beat is \`auto\` and has nothing to turn in`);
  ok(turnIns[0] && /Look Around/.test(turnIns[0].msg),
    `…and it belongs to the ONE beat that is finished in conversation: "${turnIns[0]?.msg || ''}"`);
  ok(sess.from(w0, (m) => m.t === 'dialog').length === 1,
    'exactly ONE dialog in the whole tutorial, and the player opened it themselves');

  // -------------------------------------------------------------------------
  // §E — THE DOOR, AFTER. The same tiles, the same tick, a different answer.
  // -------------------------------------------------------------------------
  console.log('\n§E — the door, open');
  {
    const mk = sess.mark();
    // NOT asserted as "walkTo returned true": arriving IS travelling, so the walker's own
    // "am I standing on the target tile" test can never come back true — by the time the tile is
    // underfoot the player is in another zone and the nook's path graph no longer describes them.
    // The arrival assertion is the `zone` frame, which is the thing that actually matters.
    await walk.walkTo(exitP.tx, exitP.ty, { sprint: 1, budgetMs: 90000 });
    const z = await sess.wait(mk, (m) => m.t === 'zone' && m.zone?.id === 'drey', 8000)
      || (await walk.hold(3000, { stop: () => !!sess.from(mk, (m) => m.t === 'zone').length }), sess.from(mk, (m) => m.t === 'zone')[0]);
    ok(!!z && z.zone?.id === 'drey', 'THE DOOR OPENS: with the flag latched, the same walk onto (8,13) carries the player through to the Great Drey');
    ok(sess.from(mk, (m) => m.t === 'toast' && /🔒/.test(m.msg || '')).length === 0,
      '…and not one 🔒 toast on the way — the refusal is GONE, not merely quieter');
  }
  return true;
}

console.log('\nTUTORIAL WALK — a guest plays the whole tutorial over a real socket');
const A = openSession(S1.port, { t: 'join', guest: true, look: { fur: 2 } });
const walked = await walkTheTutorial(A);
A.close();
const walkMs = Date.now() - start;

// ===========================================================================
// §T — TOUCH: what actually differs, and what does not
// ===========================================================================
//
// SAY IT PLAINLY, because the alternative is a test that mimes a difference it cannot see: THE
// SERVER DOES NOT DISTINGUISH A PHONE FROM A KEYBOARD. There is no `touch` field on any
// client→server message; `{t:'m'}` carries the same six numbers off a joystick as off WASD, and
// `{t:'attack'}` is `{t:'attack'}`. So "run the walk again on touch" would replay byte-identical
// frames and prove nothing beyond what the desktop pass already proved.
//
// What CAN be proven, and is, in three parts:
//   1. the server carries no device flag at all — asserted against the source, because an absent
//      read is invisible to a behavioural test;
//   2. a second guest sending touch-shaped client hints (a `touch:1` on the join, the joystick's
//      analogue of the WASD legs) is credited IDENTICALLY through the first two beats — the two
//      whose input shapes differ most between the devices;
//   3. every card the client would show carries BOTH a desktop cap and a touch target, read out
//      of the shipped coach.js — so no beat can be completable on one device and untaught on the
//      other. THAT is where the device split lives, and it is the only place it lives.
console.log('\n§T — the wire is device-blind; the split lives in the card table');
{
  const server = ['server/game.js', 'server/index.js', 'server/quests.js', 'server/zones.js']
    .map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  ok(!/\bmsg\.touch\b|\bp\.touch\b|\bchar\.touch\b/.test(server),
    'NO server file reads a `touch` flag off the wire — the server genuinely cannot tell the devices apart, which is why one walk is enough for both');

  const B = openSession(S1.port, { t: 'join', guest: true, look: { fur: 5 }, touch: 1 });
  const mk = B.mark();
  const w = await B.wait(mk, (m) => m.t === 'welcome' || m.t === 'joinfail', 15000);
  ok(w?.t === 'welcome', 'a second guest joins with touch-shaped client hints');
  if (w?.t === 'welcome') {
    const d2 = generateZone('firsthollow', w.worldSeed);
    const wk = makeWalker(B, d2, w.id);
    wk.seed(w.zone.x, w.zone.z);
    await sleep(400);
    ok(B.from(mk, (m) => m.t === 'dialog').length === 0, '…and is shown no dialog either — the greeter is retired for everyone');
    const b = { x: wk.me.x, z: wk.me.z };
    // The joystick's four wedges produce exactly the four displacements WASD does — that IS the
    // parity claim, and the server credits them without knowing which produced them.
    for (const [dx, dz] of [[1.7, 0], [0, 0], [0, 1.7], [0, 0]]) await wk.stepTo(b.x + dx, b.z + dz, { ms: 340 });
    const moved = await B.wait(mk, (m) => m.t === 'quests' && !activeIds(m).includes('tutMove') && activeIds(m).includes('tutLook'), 8000);
    ok(!!moved, 'four joystick-shaped legs complete tutMove and hand on to tutLook — identical credit, identical frames, no device in the message');
    const mk2 = B.mark();
    B.send({ t: 'coach', step: 'look' });
    ok(!!(await B.wait(mk2, (m) => m.t === 'quests' && progressOf(m, 'tutLook') === 1, 5000)),
      "…and the camera beat's one client-reported step is the same message on a phone (a drag) as on a desktop (a right-drag)");
  }
  B.close();

  let waypoints = 0, split = 0;
  for (const beat of BEAT_ORDER) {
    for (const card of COACH[beat]) {
      if (!card.cap && !card.touch) { waypoints++; continue; } // a place to go, not a control to press
      ok(!!card.cap && !!card.touch, `${beat}/${card.id} names a desktop control AND a touch target — one predicate, two affordances`);
      if (card.cap && card.touch) split++;
    }
  }
  ok(split >= 15, `${split} cards carry both halves of the device split (${waypoints} waypoints, which are places rather than controls)`);
}

// ===========================================================================
// §W — THE TWO BUDGETS: the clock, and the words
// ===========================================================================
console.log('\n§W — the budgets');
{
  // THE CLOCK. The floor here is imposed by the GAME, not by the test: handleMove clamps every
  // step to speed·dt·1.5, so the loop — spawn → door → Burrnip → the mice → the deck → the trunk →
  // the perch → the barrow → back to the door, ~250 u of ground — cannot be walked faster than
  // ~25 s however the frames are batched. The ceiling's job is therefore to catch a HANG (a beat
  // whose signal never arrives sits in its own `wait` until that budget expires, and ten of those
  // compound into a suite that looks wedged) rather than to police performance.
  const total = Date.now() - start;
  console.log(`    wall clock: ${(walkMs / 1000).toFixed(1)}s for the scripted walk · ${(total / 1000).toFixed(1)}s for the file`);
  ok(walked, 'the walk completed all eleven beats');
  ok(walkMs < 210000, `the scripted walk finishes inside 210 s — measured ${(walkMs / 1000).toFixed(1)}s`);
  ok(walkMs > 8000, 'and it is a REAL walk: it took long enough that the server clamped it like a player, rather than a teleport wearing a walk\'s clothes');

  // THE WORDS. §2.1's rule is ≤6 words per coach line; counted here off the SHIPPED table, so the
  // copy budget and the walk that reads it out loud are pinned in the same file.
  const words = (s) => String(s).trim().split(/\s+/).length;
  let lines = 0, worst = 0, worstAt = '', total6 = 0;
  for (const beat of BEAT_ORDER) {
    for (const card of COACH[beat]) {
      lines++;
      const n = words(card.line);
      total6 += n;
      if (n > worst) { worst = n; worstAt = `${beat}/${card.id}`; }
      ok(n <= 6, `coach line "${card.line}" is ${n} words (≤6)`);
      if (card.hint) ok(words(card.hint) <= 8, `…and its waypoint hint "${card.hint}" is ${words(card.hint)} words (≤8)`);
    }
  }
  console.log(`    ${lines} coach lines, ${total6} words in total, longest ${worst} (${worstAt})`);
  ok(lines >= 20, `the eleven beats carry ${lines} cards between them — one lit control at a time, all the way through`);
  ok(total6 <= lines * 6, `and the whole of what the coach ever says is ${total6} words`);
}

ok(!/unhandledRejection|TypeError|ReferenceError/.test(S1.err),
  `no server-side crash in the whole walk${S1.err ? ` (saw: ${S1.err.slice(0, 200)})` : ''}`);

servers.forEach(cleanup);
console.log(failed ? `\nTUTORIAL WALK FAIL (${failed})` : '\nTUTORIAL WALK PASS');
process.exit(failed ? 1 : 0);
