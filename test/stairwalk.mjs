import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-stairwalk-'));

let passed = 0;
let failed = 0;
function check(cond, label) {
  if (cond) { passed++; } else { failed++; console.log(`  ✗ FAIL: ${label}`); }
}

const { tileToWorld, resolveHeight, canMoveTo, STEP_MAX } = await import('../shared/dungeon.js');

// ---------------------------------------------------------------------------
// FIXTURE: the editor's Stairs output, spelled out. A two-wide WALK-UNDER staircase (ground stays
// floor beneath every tread, which is what the Stairs tool lays and what makes the ground the wrong
// answer resolveHeight can give) climbing 0.75 a tread from 0 to 6, then a landing deck at 6.
// ---------------------------------------------------------------------------
const N = 32;
const RISE = 0.75;
const X0 = 6;                       // the first tread
const TREADS = 8;                   // 0.75 .. 6.0
const TOP = RISE * TREADS;
const ROW = [14, 15];
function fixture() {
  const d = {
    W: N, H: N,
    tiles: new Uint8Array(N * N).fill(1),
    heights: new Float32Array(N * N),
    bridges: new Float32Array(N * N).fill(-1),
    spawn: { tx: 2, ty: 14 }, exits: [], pois: {}, rooms: [],
  };
  for (const ty of ROW) {
    for (let k = 0; k < TREADS; k++) d.bridges[ty * N + X0 + k] = RISE * (k + 1);
    for (let tx = X0 + TREADS; tx < X0 + TREADS + 4; tx++) d.bridges[ty * N + tx] = TOP; // the landing
  }
  return d;
}
const D = fixture();
const START = tileToWorld(X0 - 2, 14);
const LANDING = tileToWorld(X0 + TREADS + 2, 14);

// ---------------------------------------------------------------------------
// The client's grounded frame, restated from public/js/main.js (PART C pins the text): the run block
// (refH, canMoveTo with the ledge bumper, axis slide), then the vertical block (the layer under the
// new position, the fall conversion past 1.2, the 14/s ease), then the 15 Hz move cadence.
// `rule` is 'old' (resolve from the eased me.y) or 'new' (resolve from the carried snapped layer).
// ---------------------------------------------------------------------------
const BASE_SPEED = 7, SEND_S = 1 / 15, SMOOTH = 14, FALL_CONVERT = 1.2;
function walkClient({ rule, fps, from, to, onSend }) {
  const dt = Math.min(1 / fps, 0.1);
  const me = { x: from.x, z: from.z, y: from.y };
  let stand = null, standY = NaN;
  const standH = () => (stand !== null && me.y === standY ? stand : (resolveHeight(D, me.x, me.z, me.y) ?? me.y));
  const refOf = () => (rule === 'new' ? standH() : (resolveHeight(D, me.x, me.z, me.y) ?? me.y));
  let accum = 0, fell = false, minRatio = Infinity;
  const dir = Math.sign(to.x - from.x);
  for (let f = 0; f < 20000; f++) {
    if (dir * (to.x - me.x) <= 0) break;
    const refH = refOf();
    const nx = me.x + dir * BASE_SPEED * dt;
    if (canMoveTo(D, me.x, me.z, nx, me.z, 0.45, refH, false)) me.x = nx;
    else break; // a grounded walker the bumper stops: the walk is over (never happens on this stair)
    const targetY = resolveHeight(D, me.x, me.z, refOf()) ?? 0;
    if (me.y - targetY > FALL_CONVERT) { fell = true; break; }
    me.y += (targetY - me.y) * Math.min(1, dt * SMOOTH);
    stand = targetY; standY = me.y;
    accum += dt;
    if (accum > SEND_S) { accum = 0; onSend && onSend({ x: me.x, z: me.z, layer: rule === 'new' ? standH() : targetY, y: me.y }); }
    minRatio = Math.min(minRatio, me.y);
  }
  return { x: me.x, z: me.z, y: me.y, layer: rule === 'new' ? standH() : (resolveHeight(D, me.x, me.z, me.y) ?? me.y), fell };
}

console.log('PART A — the grounded rule on a 0.75 staircase, old beside new');
for (const fps of [30, 60, 144]) {
  const up = { x: START.x, z: START.z, y: 0 };
  const oldWalk = walkClient({ rule: 'old', fps, from: up, to: LANDING });
  check(oldWalk.layer < RISE + 1e-6,
    `PIN @${fps}fps: the OLD rule (resolve from the eased me.y) ends UNDER the stair (layer ${oldWalk.layer.toFixed(2)}), the F28 drop`);
  const newWalk = walkClient({ rule: 'new', fps, from: up, to: LANDING });
  check(Math.abs(newWalk.layer - TOP) < 1e-6 && !newWalk.fell,
    `@${fps}fps: the NEW rule (the carried snapped layer) climbs all eight 0.75 treads to the landing at ${TOP} (got ${newWalk.layer})`);
  check(Math.abs(newWalk.y - TOP) < 0.05, `@${fps}fps: …and the drawn height settles there too (me.y ${newWalk.y.toFixed(3)})`);
  // …and back down again: the same rule walking DOWN never takes the floor for a tread.
  const down = walkClient({ rule: 'new', fps, from: { x: LANDING.x, z: LANDING.z, y: TOP }, to: START });
  check(Math.abs(down.layer) < 1e-6 && !down.fell, `@${fps}fps: down the same stair to the ground, tread by tread (got ${down.layer}, fell ${down.fell})`);
}

// ---------------------------------------------------------------------------
// PART B — the live server, fed the client's own moves
// ---------------------------------------------------------------------------
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  close() {}
}
buildZones(1234);
const ZONE_ID = 'meadow';
const zone = S.zones.get(ZONE_ID);
zone.dungeon = D;              // stage the fixture; everything else about the zone stays real
zone.enemies.length = 0;
zone.delayed.length = 0;

const auth = await persistence.authenticate('stairwalker', 'hunter2', { fur: 2 });
const HERO = game.makeRuntimePlayer(auth.char);
S.players.set(HERO.id, HERO);
S.sockets.set(HERO.id, new FakeSock());
game.joinWorld(HERO);

console.log('PART B — the real server and the client agree at every send, up and down');
for (const fps of [30, 60, 144]) {
  for (const leg of ['up', 'down']) {
    const from = leg === 'up' ? { x: START.x, z: START.z, y: 0 } : { x: LANDING.x, z: LANDING.z, y: TOP };
    const to = leg === 'up' ? LANDING : START;
    game.placeInZone(HERO, ZONE_ID);
    HERO.x = from.x; HERO.z = from.z; HERO.elev = from.y;
    HERO.dead = false; HERO.hp = HERO.maxHp; HERO.lastJumpAt = 0; HERO.airborneUntil = 0;
    let sends = 0, disagree = 0, firstBad = null;
    const res = walkClient({
      rule: 'new', fps, from, to,
      onSend: (m) => {
        // Back-date lastMoveAt by the cadence, exactly as the client's own spacing would: handleMove
        // derives dt from the gap and clamps the move to speed * dt * 1.5.
        HERO.lastMoveAt = Date.now() - 67;
        game.handleMove(HERO, [m.x, m.z, 0, 1, 0, 0]);
        sends++;
        const okPos = Math.hypot(HERO.x - m.x, HERO.z - m.z) < 1e-6;
        if (!okPos || Math.abs(HERO.elev - m.layer) > 1e-6) { disagree++; if (!firstBad) firstBad = { m, elev: HERO.elev, x: HERO.x }; }
      },
    });
    check(sends > 10, `@${fps}fps ${leg}: the walk sent its moves (${sends})`);
    check(disagree === 0, `@${fps}fps ${leg}: server p.elev equals the client's snapped layer at all ${sends} sends` +
      (firstBad ? ` (first disagreement: client ${firstBad.m.layer} at x ${firstBad.m.x.toFixed(2)}, server ${firstBad.elev} at x ${firstBad.x.toFixed(2)})` : ''));
    check(Math.abs(HERO.elev - (leg === 'up' ? TOP : 0)) < 1e-6 && Math.abs(res.layer - HERO.elev) < 1e-6,
      `@${fps}fps ${leg}: both end on the ${leg === 'up' ? 'landing' : 'ground'} (server ${HERO.elev}, client ${res.layer})`);
  }
}
// The old rule against the same server: the server climbs, the client does not. That disagreement
// is the desync the owner would have seen as "falls through the stairs".
{
  game.placeInZone(HERO, ZONE_ID);
  HERO.x = START.x; HERO.z = START.z; HERO.elev = 0; HERO.airborneUntil = 0;
  let split = 0;
  walkClient({
    rule: 'old', fps: 60, from: { x: START.x, z: START.z, y: 0 }, to: LANDING,
    onSend: (m) => { HERO.lastMoveAt = Date.now() - 67; game.handleMove(HERO, [m.x, m.z, 0, 1, 0, 0]); if (Math.abs(HERO.elev - m.layer) > 1e-6) split++; },
  });
  check(split > 0 && HERO.elev > 1, `PIN: with the OLD rule the server climbs (elev ${HERO.elev}) while the client walks under it (${split} sends apart)`);
}

// ---------------------------------------------------------------------------
// PART C — the shipped files say what PART A restated
// ---------------------------------------------------------------------------
console.log('PART C — main.js carries the snapped layer; the editor allows the full step again');
const main = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
const editor = fs.readFileSync(new URL('../public/js/editor.js', import.meta.url), 'utf8');
const has = (s, re) => re.test(s);
check(has(main, /function standLayerH\(\) \{\s*if \(standLayer !== null && store\.me\.y === standLayerY\) return standLayer;\s*return resolveHeight\(store\.dungeon, store\.me\.x, store\.me\.z, store\.me\.y\) \?\? store\.me\.y;\s*\}/),
  'main.js: standLayerH() trusts the carried layer only while me.y is the value the grounded block left');
check(has(main, /const targetY = resolveHeight\(store\.dungeon, store\.me\.x, store\.me\.z, standLayerH\(\)\)/),
  'main.js: the grounded vertical block resolves FROM the carried layer, not from the eased me.y');
check(has(main, /store\.me\.y \+= \(targetY - store\.me\.y\) \* Math\.min\(1, dt \* 14\);\s*standLayer = targetY; standLayerY = store\.me\.y;/),
  'main.js: …and carries what it resolved to the next frame');
check(has(main, /const refH = store\.me\.jumping \? airRefH\(\) : standLayerH\(\); \/\/ F28/),
  'main.js: the run block gates its step on the same carried layer');
check(!has(main, /resolveHeight\(store\.dungeon, store\.me\.x, store\.me\.z, store\.me\.y\) \?\? entityY/),
  'main.js: the eased-height resolve (the F28 line) is gone');
check(has(editor, /const RISE_MIN = 0\.25, RISE_MAX = STEP_MAX;/), 'editor.js: the rise-per-step cap is STEP_MAX (0.75), no longer 0.6');
check(STEP_MAX === 0.75, `the engine step is still 0.75 (got ${STEP_MAX})`);

console.log(failed ? `\nSTAIRWALK FAIL (${failed} failed, ${passed} passed)` : `\nSTAIRWALK PASS (${passed})`);
process.exit(failed ? 1 : 0);
