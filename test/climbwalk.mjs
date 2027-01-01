import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { allocate, waitReady, reap, waitExit } from './_server.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAME = 'Climbwalker';
// Three of them, because the summit's boss can blow one off the crown the moment they arrive (phase 3).
const UNGATED = ['Groundling', 'Groundlinb', 'Groundlinc'];
const PASS = 'sunthrone-beacon-1';
const SEED = 810502026;

// DATA_DIR and OWNER_NAMES must be set BEFORE server/persistence.js is imported (it resolves the
// store path at module load) and before the child inherits the env. The same discipline
// test/admintp.mjs uses for the same reason.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-climbwalk-'));
process.env.DATA_DIR = dataDir;
process.env.OWNER_NAMES = NAME;
process.env.WORLD_SEED = String(SEED);

const persistence = await import('../server/persistence.js');
const {
  generateZone, tileToWorld, worldToTile, canMoveTo, resolveHeight, isFloor, zoneDefOf,
  CLIMB_ENTRY_ZONE, parseClimbId,
} = await import('../shared/dungeon.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ===========================================================================
// THE HARNESS
// ===========================================================================
// No port lane and no fixed number: test/_server.mjs asks the OS for a port nobody holds and proves
// the thing answering on it is OUR child, by a per-run TEST_NONCE that /healthz echoes. That guard is
// why this suite can never assert against a stranger's server, which on port 9000 once cost this
// repo five red assertions against Docker Desktop (PR #136).
const live = [];
async function boot() {
  const a = await allocate();
  const srv = spawn('node', ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, ...a.env, DATA_DIR: dataDir, OWNER_NAMES: NAME, WORLD_SEED: String(SEED), ADMIN_TOKEN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const s = { port: a.port, nonce: a.nonce, srv, err: '' };
  srv.stderr.on('data', (d) => { s.err += d; });
  live.push(s);
  if (!await waitReady(s)) return null;
  return s;
}
async function stop(s) {
  if (!s) return;
  try { s.srv.kill('SIGTERM'); } catch { /* already gone */ }
  await waitExit(s);
}
function cleanup() {
  for (const s of live) reap(s);
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* best effort */ }
}

// A live session. Everything received is kept in order, so an assertion can look backward at what the
// server volunteered as well as forward. EVERY WAIT IS MARK-RELATIVE: `stats` and `s` repeat
// constantly, so a predicate scanned over all history would be satisfied by the past.
//
// THE ZONE PAYLOAD ARRIVES TWO WAYS and both are read here: inside the `welcome` frame on join
// (joinWorld composes it there, so a join is ONE frame), and as a standalone {t:'zone'} on every
// travel after that. A suite that waited for a {t:'zone'} frame on join waits forever.
function openSession(port, join) {
  const s = {
    ws: new WebSocket(`ws://127.0.0.1:${port}`),
    frames: [],
    closed: null,
    send(o) { try { s.ws.send(JSON.stringify(o)); } catch { /* closing */ } },
    mark() { return s.frames.length; },
    last(t, from = 0) { for (let i = s.frames.length - 1; i >= from; i--) if (s.frames[i].t === t) return s.frames[i]; return null; },
    async wait(mark, pred, ms = 12000) {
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
// THE WALKER: a real client's job, done honestly
// ===========================================================================
// The server clamps every move to `speed · dt · 1.5` and then marches it through canMoveTo step by
// step (handleMove's anti-tunnelling walk), so this test cannot warp: it paths like a player and pays
// the wall clock. The BFS is deliberately the rule shared/reachability.js walks with, 4-neighbour
// steps through canMoveTo with the layer resolved per step, so a route this finds is a route a player
// can walk and one it cannot find is a real level-design failure test/climb.js already shouts about.
//
// And it never trusts its own dead reckoning: the position is re-read from the server's own snapshot
// before every step, so a move the server REFUSED leaves the walker where the server thinks it is
// rather than compounding into a teleport the clamp eats.
function pathTiles(d, from, to) {
  const N = d.W * d.H, idx = (tx, ty, h) => ty * d.W + tx + N * Math.round(h * 4);
  const prev = new Map();
  const start = tileToWorld(from.tx, from.ty), h0 = resolveHeight(d, start.x, start.z, from.elev ?? 0) ?? 0;
  const seen = new Set([idx(from.tx, from.ty, h0)]);
  let queue = [[from.tx, from.ty, h0]];
  while (queue.length) {
    const next = [];
    for (const [tx, ty, h] of queue) {
      if (tx === to.tx && ty === to.ty && (to.elev === undefined || Math.abs(h - to.elev) < 1)) {
        const out = [];
        for (let k = idx(tx, ty, h); ; k = prev.get(k)) { const t = k % N; out.push({ tx: t % d.W, ty: Math.floor(t / d.W) }); if (!prev.has(k)) break; }
        return out.reverse();
      }
      const a = tileToWorld(tx, ty);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = tx + dx, ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= d.W || ny >= d.H) continue;
        const b = tileToWorld(nx, ny);
        if (!canMoveTo(d, a.x, a.z, b.x, b.z, 0.45, h)) continue;
        const nh = resolveHeight(d, b.x, b.z, h) ?? h, key = idx(nx, ny, nh);
        if (seen.has(key)) continue;
        seen.add(key);
        prev.set(key, idx(tx, ty, h));
        next.push([nx, ny, nh]);
      }
    }
    queue = next;
  }
  return null;
}
const STEP_MS = 200; // the server admits 7 · dt · 1.5 u, so 200 ms buys ~2.1 u and a tile is 2

function makeWalker(sess, myId) {
  const me = { x: 0, z: 0, rot: 0, elev: 0 };
  const sync = () => {
    const s = sess.last('s');
    const row = s && (s.p || []).find((r) => r[0] === myId);
    if (row) { me.x = row[1]; me.z = row[2]; me.rot = row[3]; me.elev = row[7]; }
    return me;
  };
  return {
    me,
    sync,
    async stepTo(x, z) {
      const rot = Math.atan2(x - me.x, z - me.z);
      sess.send({ t: 'm', d: [x, z, rot, 1, 0, 0] });
      me.x = x; me.z = z; me.rot = rot;
      await sleep(STEP_MS);
      sync();
    },
    // Walk to a tile, re-pathing from the SERVER's position every step. `stop` lets the caller bail
    // the instant the thing they were walking toward happens (a portal fires mid-route, so the
    // destination tile is never actually stood on).
    async walkTo(d, tx, ty, { budgetMs = 90000, stop = null, elev } = {}) {
      const budget = Date.now() + budgetMs;
      let guard = 0;
      while (Date.now() < budget) {
        if (stop && stop()) return true;
        sync();
        const here = worldToTile(me.x, me.z);
        if (here.tx === tx && here.ty === ty && (elev === undefined || Math.abs((me.elev || 0) - elev) < 1)) return true;
        const route = pathTiles(d, { ...here, elev: me.elev || 0 }, { tx, ty, elev });
        if (!route || route.length < 2) return !!(stop && stop());
        const t = route[1];
        const w = tileToWorld(t.tx, t.ty);
        await this.stepTo(w.x, w.z);
        if (++guard > 600) return !!(stop && stop());
      }
      return !!(stop && stop());
    },
  };
}

// A tile a player can stand on, at or beside something they must be beside. An npc is interactable
// from 4 units away on the same layer, so the brazier's own tile is the natural mark.
const standNextTo = (d, tx, ty) => [[tx, ty], [tx + 1, ty], [tx - 1, ty], [tx, ty + 1], [tx, ty - 1]]
  .find(([x, y]) => x >= 0 && y >= 0 && x < d.W && y < d.H && isFloor(d, x, y));

// ===========================================================================
// PHASE 1 — two real accounts, and the one story beat that separates them
// ===========================================================================
console.log('\nPHASE 1 — two accounts, one of them has finished Old Mast\'s last errand');
const summit = generateZone(CLIMB_ENTRY_ZONE, SEED);
const beaconPoi = summit.pois.beacon;
ok(!!beaconPoi, `${CLIMB_ENTRY_ZONE} carries a beacon POI in its BAKED level, which is why the door costs no re-bake`);
const standTile = standNextTo(summit, beaconPoi.tx, beaconPoi.ty);
ok(!!standTile, 'there is a standable tile at the brazier');
const standWorld = tileToWorld(standTile[0], standTile[1]);

persistence.load();
for (const name of [NAME, ...UNGATED]) {
  const auth = await persistence.authenticate(name, PASS, { fur: 3 });
  ok(auth.ok, `${name} created through the real credential path (${auth.ok ? 'ok' : auth.reason})`);
  if (!auth.ok) continue;
  const c = auth.char;
  // Only what a real player would arrive with.
  c.zone = CLIMB_ENTRY_ZONE;
  c.x = standWorld.x;
  c.z = standWorld.z;
  c.level = 46;                       // a plausible climber: bough 1 is [46, 48]
  c.visited = [...new Set([...(c.visited || []), CLIMB_ENTRY_ZONE])];
  c.leftHollow = true;                // a graduate; the one-way nook must not claim them
  c.tutorialDone = true;
  if (name === NAME) {
    c.quests = { active: {}, done: ['firstDrey'] };
    ok(!c.highest, 'the gated character has NO `highest`, so the grandfather clause is not what opens the door');
  }
}
persistence.markDirty();
persistence.saveAll();
ok(fs.existsSync(path.join(dataDir, 'characters.json')), 'both records flushed to the store the server will load');

// ===========================================================================
// PHASE 2 — the door, bough 1, bough 2, and the record
// ===========================================================================
console.log('\nPHASE 2 — the Skyward Door, bough 1, bough 2, and `highest`');
const S = await boot();
if (!S) { console.log('CLIMB WALK FAIL (the server never came up)'); cleanup(); process.exit(1); }

const sess = openSession(S.port, { t: 'join', name: NAME, pass: PASS });
const welcome = await sess.wait(0, (f) => f.t === 'welcome' || f.t === 'joinfail');
ok(welcome && welcome.t === 'welcome', `${NAME} logged in (${welcome ? welcome.t : 'no frame'})`);
if (!welcome || welcome.t !== 'welcome') { console.log('CLIMB WALK FAIL (no welcome)'); sess.close(); await stop(S); cleanup(); process.exit(1); }
const myId = welcome.id;
// HZ-EditGod, armed now and re-armed after every arrival. See the header: nothing under test reads it.
const armGod = () => sess.send({ t: 'editmode', on: true });
armGod();
ok(welcome.zone && welcome.zone.id === CLIMB_ENTRY_ZONE, `and stands on ${CLIMB_ENTRY_ZONE} (got ${welcome.zone && welcome.zone.id})`);

// --- the door is in the payload, and the dispatcher's branch key is read off the frame
const door = (welcome.zone?.npcs || []).find((n) => n.key === 'skyward');
ok(!!door, 'the Skyward Door is in the gated player\'s zone payload');
ok(door && door.npcKind === 'skyward', `its npcKind is 'skyward', the key handleInteract branches on (got ${door && door.npcKind})`);
ok(door && door.name === 'The Skyward Door', `it names itself (got ${door && door.name})`);
{
  const brazier = tileToWorld(beaconPoi.tx, beaconPoi.ty);
  const d = door ? Math.hypot(door.x - brazier.x, door.z - brazier.z) : Infinity;
  ok(d < 1.5, `it stands at the Sunthrone's EXISTING beacon POI (${Number.isFinite(d) ? d.toFixed(2) : '?'}u away)`);
}
{
  // The way up is an interactable, not a portal, so the summit's geometry is untouched and EW-3 /
  // EW-4 / EW-5 never had to be re-baked or relaxed. Asserted off the wire rather than off the plan.
  const climbPortals = (welcome.zone?.portals || []).filter((pt) => String(pt.to || '').startsWith('climb:'));
  const tports = welcome.zone?.tports || [];
  ok(climbPortals.length === 0 && tports.length === 0, 'the summit grows NO portal to a bough: the way up is an interactable');
}

// --- walk to the brazier and open the door
const walker = makeWalker(sess, myId);
await sess.wait(0, (f) => f.t === 's' && (f.p || []).some((r) => r[0] === myId));
walker.sync();
{
  const here = worldToTile(walker.me.x, walker.me.z);
  const already = here.tx === standTile[0] && here.ty === standTile[1];
  const reached = already || await walker.walkTo(summit, standTile[0], standTile[1], { budgetMs: 40000 });
  ok(reached, 'the player is standing at the brazier');
}
let mark = sess.mark();
sess.send({ t: 'interact', id: door && door.id });
const boughFrame = await sess.wait(mark, (f) => f.t === 'zone' && String(f.zone.id).startsWith('climb:'), 15000);
ok(!!boughFrame, 'interacting with the Skyward Door travels the player into the Endless Climb');
ok(boughFrame && boughFrame.zone.id === 'climb:1', `the destination is bough 1, named by the SERVER (got ${boughFrame && boughFrame.zone.id})`);
ok(boughFrame && boughFrame.zone.name === zoneDefOf('climb:1').name, `the arrival carries the reach name in one string: "${boughFrame && boughFrame.zone.name}"`);
ok(boughFrame && boughFrame.zone.bough === 1, 'the payload carries `bough` beside the Depths\' `landing`');
ok(boughFrame && boughFrame.zone.landing === null, 'and `landing` is null, so a client cannot mistake a bough for a landing');
ok(boughFrame && Array.isArray(boughFrame.zone.affix) && boughFrame.zone.affix.length === 1,
  `the bough's curse arrives as ONE label: ${JSON.stringify(boughFrame && boughFrame.zone.affix)}`);
ok(boughFrame && boughFrame.zone.affix.every((a) => /\w+ \w+/.test(a) && a.includes(',')),
  'and it is a SENTENCE, which is the proof game.js resolved it against the Climb table and not the Depths one');
armGod();
// The toasts follow the zone frame as messages of their own. On a slow machine they arrive after it, so wait
// for the last one the server sends; otherwise it is missed here and counted against bough 2 below.
await sess.wait(mark, (f) => f.t === 'toast' && f.msg.includes('does not stop'), 15000);
{
  const toasts = sess.frames.slice(mark).filter((f) => f.t === 'toast').map((f) => f.msg);
  ok(toasts.some((m) => m.includes('does not stop')), 'the first-ever arrival says what the sky is');
  ok(toasts.some((m) => m.includes('First Light')), 'and the day\'s first climb is blessed (+25% loot)');
  ok(toasts.some((m) => m.includes('This bough:')), 'the curse is toasted as the BOUGH\'s, not a landing\'s');
  ok(toasts.every((m) => !m.includes('—')), 'no arrival toast carries an em dash');
}
{
  const st = sess.last('stats', mark);
  ok(st && st.highest === 1, `a stats frame reads highest 1 on arrival (got ${st && st.highest})`);
  ok(st && st.diveBonus === 1.25, `and carries First Light's loot multiplier (got ${st && st.diveBonus})`);
}

// --- walk bough 1 to its knothole; the REAL portal tick carries the player to bough 2
const bough1 = generateZone('climb:1', SEED);
const knothole = bough1.exits.find((e) => String(e.to).startsWith('climb:'));
ok(!!knothole, 'bough 1 has an ascent knothole to climb:2');
ok(bough1.exits.some((e) => e.to === CLIMB_ENTRY_ZONE), 'and a return leaf back to the Sunthrone');
mark = sess.mark();
{
  const arrived = () => !!sess.frames.slice(mark).find((f) => f.t === 'zone' && f.zone.id === 'climb:2');
  const walked = await walker.walkTo(bough1, knothole.tx, knothole.ty, { budgetMs: 120000, stop: arrived, elev: knothole.elev });
  ok(walked, 'the knothole is reachable ON FOOT from the arrival deck (gaps and columns are shortcuts, never the only route)');
}
const bough2 = await sess.wait(mark, (f) => f.t === 'zone' && String(f.zone.id).startsWith('climb:') && f.zone.id !== 'climb:1', 20000);
ok(bough2 && bough2.zone.id === 'climb:2', `the knothole carries the player to bough 2 (got ${bough2 && bough2.zone.id})`);
ok(bough2 && parseClimbId(bough2.zone.id)?.bough === 2, 'and the id parses as bough 2');
ok(bough2 && bough2.zone.name === zoneDefOf('climb:2').name, `bough 2 names itself: "${bough2 && bough2.zone.name}"`);
armGod();
{
  const toasts = sess.frames.slice(mark).filter((f) => f.t === 'toast').map((f) => f.msg);
  ok(!toasts.some((m) => m.includes('First Light')), 'First Light does not re-fire bough to bough: it is a DAILY on the summit entrance');
  ok(!toasts.some((m) => m.includes('does not stop')), 'and the first-arrival line fires once per character, not once per bough');
}

// --- THE RECORD, which is what the HUD, the Specs panel and the leaderboard read
{
  const st = await sess.wait(mark, (f) => f.t === 'stats' && f.highest === 2, 15000);
  ok(!!st, `a stats frame reads highest 2 (latest saw ${sess.last('stats')?.highest})`);
  ok(st && st.deepest === 0, 'and the Depths record is untouched: the two ladders keep separate books');
}
{
  const lb = sess.mark();
  sess.send({ t: 'leaderboard' });
  const board = await sess.wait(lb, (f) => f.t === 'leaderboard', 10000);
  const row = board && (board.rows || []).find((r) => r.name === NAME);
  ok(!!row, 'the climber appears on the leaderboard');
  ok(row && row.highest === 2, `and their row carries highest 2 beside deepest (got ${row && row.highest})`);
}
{
  // /dare is refused on a bough whose Warden still stands, and the refusal is the BOUGH's wording.
  // Bough 1 has no Warden at all (they stand every fifth), so this is the permanent refusal there,
  // which is exactly the case a climber meets first.
  const dm = sess.mark();
  sess.send({ t: 'chat', text: '/dare' });
  const t = await sess.wait(dm, (f) => f.t === 'toast', 8000);
  ok(t && /Warden before you tempt the sky/.test(t.msg), `/dare on a Wardenless bough is refused in the sky's words (got "${t && t.msg}")`);
}

// ===========================================================================
// PHASE 3 — THE REFUSAL: an ungated player sees an ordinary summit
// ===========================================================================
console.log('\nPHASE 3 — the refusal, which is the half a happy path would miss');
for (const [i, who] of UNGATED.entries()) {
  const other = openSession(S.port, { t: 'join', name: who, pass: PASS });
  const w = await other.wait(0, (f) => f.t === 'welcome' || f.t === 'joinfail');
  ok(w && w.t === 'welcome', `${who} logged in (${w ? w.t : 'no frame'})`);
  ok(w && w.zone && w.zone.id === CLIMB_ENTRY_ZONE, `and stands on the summit too (got ${w && w.zone && w.zone.id})`);
  ok(w && !(w.zone.npcs || []).some((n) => n.key === 'skyward'),
    'the Skyward Door is ABSENT from an ungated player\'s payload entirely: they see an ordinary summit');
  // The forged interact, at the door's REAL id, read out of the gated session's payload. nid() is
  // sequential, so this is the information a hostile client has for free and the attack is real.
  const m2 = other.mark();
  other.send({ t: 'interact', id: door && door.id });
  const travelled = await other.wait(m2, (f) => f.t === 'zone' && String(f.zone.id).startsWith('climb:'), 3000);
  ok(!travelled, 'a forged interact at the door\'s real id does NOT travel an ungated player');
  const refused = await other.wait(m2, (f) => f.t === 'toast' && /Redtail/.test(f.msg), 8000);   // a busy machine can take longer than the 3 s above to answer
  // The Peckwarden is awake from phase 2 and its gale can carry a player down to the zone below before their first
  // message is read. The door is then out of reach and nothing is answered, which says nothing about the refusal.
  const blown = other.frames.find((f) => f.t === 'zone' && !String(f.zone.id).startsWith('climb:') && f.zone.id !== CLIMB_ENTRY_ZONE);
  if (!refused && blown && !travelled && i < UNGATED.length - 1) {
    console.log(`  ~ ${who} was blown off the summit to ${blown.zone.id} before the door could answer; the next one tries`);
    other.close();
    continue;
  }
  const toasts = other.frames.slice(m2).filter((f) => f.t === 'toast').map((f) => f.msg);
  ok(toasts.some((m) => m.includes('shut until the Redtail falls')), 'it is refused with a toast that names the story beat, not the mechanism');
  ok(toasts.every((m) => !m.includes('—')), 'and the refusal carries no em dash');
  const st = other.last('stats', m2);
  ok(!st || !st.highest, `nothing was written to their record (highest ${st ? st.highest : 'absent'})`);
  other.close();
  break;
}

sess.close();
await sleep(250);
await stop(S);
cleanup();

console.log(failed ? `\nCLIMB WALK FAIL (${failed})` : '\nCLIMB WALK PASS');
process.exit(failed ? 1 : 0);
