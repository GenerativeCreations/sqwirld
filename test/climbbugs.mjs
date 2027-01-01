import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-climbbugs-'));
let T = 1_700_000_000_000;
Date.now = () => T;

const D = await import('../shared/dungeon.js');
const CM = await import('../public/js/climbmove.js');
const CUE = await import('../public/js/climbcue.js');
const HM = await import('../shared/honestmoves.js');

let passed = 0;
let failed = 0;
const check = (cond, label) => { if (cond) { passed++; console.log(`  ✓ ${label}`); } else { failed++; console.log(`  ✗ FAIL: ${label}`); } };
const W = (tx, ty) => D.tileToWorld(tx, ty);

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
persistence.load();
buildZones(777);
class FakeSock { constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; } send(m) { this.msgs.push(JSON.parse(m)); } close() {} }
const auth = await persistence.authenticate('BugClimber', 'bugclimber9', { fur: 1 });
const P = game.makeRuntimePlayer(auth.char);
const SOCK = new FakeSock();
S.players.set(P.id, P);
S.sockets.set(P.id, SOCK);
game.joinWorld(P);
const zone = S.zones.get('meadow');
zone.enemies.length = 0; zone.delayed.length = 0;
const tick = () => { T += 100; game.tick(); };
const lawn = (N = 40) => ({
  W: N, H: N, tiles: new Uint8Array(N * N).fill(1), heights: new Float32Array(N * N), bridges: new Float32Array(N * N).fill(-1),
  spawn: { tx: 3, ty: 3 }, exits: [], pois: {}, rooms: [], props: [],
  tileType: new Uint8Array(N * N), tileTypes: [{ id: 1, key: 'bark', label: 'Bark', walkable: false, heightDelta: 0, materialId: 0, hex: 0x6b4a2b, climbable: true, climbTop: 9 }],
});
function standOn(d, tx, ty, elev, faceTx, faceTy) {
  zone.dungeon = d;
  if (P.zone !== 'meadow') { P.portalLockUntil = 0; game.placeInZone(P, 'meadow'); }
  const w = W(tx, ty), f = W(faceTx, faceTy);
  Object.assign(P, { x: w.x, z: w.z, elev, rot: Math.atan2(f.x - w.x, f.z - w.z), dead: false, climbing: false, climbCol: null, climbPull: null, gliding: false, airborneUntil: 0, stamina: 100, hp: P.maxHp, editing: true });
}
const evs = (from) => SOCK.msgs.slice(from).filter((m) => m.t === 'ev' && m.k === 'climb' && m.id === P.id);

// ---------------------------------------------------------------------------------------------
console.log('3 — the wall-jump\'s kick reaches the client');
{
  const d = lawn();
  d.tileType[20 * 40 + 20] = 1;                      // a lone one-cell trunk: no far wall to catch
  standOn(d, 20, 21, 0, 20, 20);
  game.handleClimb(P, 'on');
  game.handleClimb(P, 'up');
  for (let i = 0; i < 8; i++) tick();
  const pre = { x: P.x, z: P.z, e: P.elev };
  const n = SOCK.msgs.length;
  game.handleClimb(P, 'jump');
  const kick = Math.hypot(P.x - pre.x, P.z - pre.z);
  check(!P.climbing && kick > 2.5, `the server kicks the body off the bark (${kick.toFixed(2)} u)`);
  const off = evs(n).find((m) => m.on === 0 && m.walljump === 1);
  check(!!off && off.x === Math.round(P.x * 100) / 100 && off.z === Math.round(P.z * 100) / 100,
    `PROVEN-FAIL RETIRED: the unlatch the client hears now carries the KICKED spot (${off && off.x}, ${off && off.z}), not the one on the bark the client used to snap back to`);
  check(!!off && Number.isFinite(off.fx) && Math.hypot(off.fx - pre.x, off.fz - pre.z) < 1.2, '…and where the kick left the bark, so the client can play the kick rather than appear at its end');
  check(!!off && Math.abs(off.elev - pre.e) < 0.01, `…and the height it kicked from (${off && off.elev}), so the client falls from there`);
  check(Math.abs(P.elev - 0) < 1e-6, `…while the server, with nothing to catch, puts the body on the ground under the kick's end, as it always did (${P.elev}); the landing report bills the drop`);
  // the client: lands where the server put it, and plays the kick from the bark to there
  const me = { x: pre.x, z: pre.z, y: pre.e, rot: P.rot, climbing: true };
  CM.applyKick(me, off, 1000);
  check(me.x === off.x && me.z === off.z, 'the client\'s own position (what its move reports start from) is the kicked spot, so no report drags the server back');
  const v0 = CM.kickOffset(me, 1000), v1 = CM.kickOffset(me, 1000 + CM.KICK_MS);
  check(Math.hypot(v0.x, v0.z) > 2 && Math.hypot(v1.x, v1.z) < 1e-9, `…while the DRAWN body starts on the bark (${Math.hypot(v0.x, v0.z).toFixed(2)} u back) and travels out to it over ${CM.KICK_MS} ms`);
  const net = fs.readFileSync('public/js/net.js', 'utf8');
  check(/if \(ev\.walljump\) \{[\s\S]{0,600}applyKick\(store\.me, ev, performance\.now\(\)\)/.test(net), 'net.js hands the wall-jump unlatch to that same applyKick');
  const main = fs.readFileSync('public/js/main.js', 'utf8');
  check(/const kickOff = kickOffset\(store\.me, performance\.now\(\)\);/.test(main) && /store\.me\.entity\.group\.position\.set\(store\.me\.x \+ kickOff\.x \+ ft\.dx, store\.me\.y \+ store\.me\.jumpY \+ hop \+ ft\.dy, store\.me\.z \+ kickOff\.z \+ ft\.dz\);/.test(main),
    'main.js draws the body at its position plus the kick still to play');
}

// ---------------------------------------------------------------------------------------------
console.log('4 — a chimney catch keeps the height it kicked from');
{
  // two one-cell trunks two tiles apart with ground between: the chimney
  const d = lawn();
  d.tileType[20 * 40 + 19] = 1; d.tileType[20 * 40 + 22] = 1;
  standOn(d, 20, 20, 0, 19, 20);
  game.handleClimb(P, 'on');
  game.handleClimb(P, 'up');
  for (let i = 0; i < 10; i++) tick();
  game.handleClimb(P, 'stop');
  const from = P.elev;
  const n = SOCK.msgs.length;
  game.handleClimb(P, 'jump');
  check(P.climbing && P.climbCol && P.climbCol.tx === 22, `the kick catches the chimney's other wall (${P.climbCol && `${P.climbCol.tx},${P.climbCol.ty}`})`);
  check(Math.abs(P.elev - from) < 1e-6, `PROVEN-FAIL RETIRED: …at the height it kicked from (${from.toFixed(2)} → ${P.elev.toFixed(2)}), not at the far trunk's foot`);
  const on = evs(n).find((m) => m.on === 1);
  check(!!on && Math.abs(on.elev - from) < 0.01, 'and the catch the client hears is at that height too');
}

// ---------------------------------------------------------------------------------------------
console.log('6 — opening the wings ends a leap\'s impulse');
{
  const main = fs.readFileSync('public/js/main.js', 'utf8');
  const at = main.indexOf('store.me.gliding = true;\n        store.me.hasGlidedThisAir = true;');
  const block = at > 0 ? main.slice(at, at + 900) : '';
  check(at > 0 && /store\.me\.leaping = false; store\.me\.leapVx = 0; store\.me\.leapVz = 0;/.test(block),
    'the glide entry ends the leap: its speed is not carried on after the wings fold, when the server\'s leap window has long shut (the post-glide snap-backs over the void)');
  const game2 = fs.readFileSync('server/game.js', 'utf8');
  check(/const LEAP_[A-Z_]+|leapUntil = p\.airborneUntil;/.test(game2), '(the server\'s leap window is the jump\'s airborne window, which a long glide outlives: server/game.js handleJump)');
}

// ---------------------------------------------------------------------------------------------
console.log('8 — no free lift onto a column whose foot is over your head');
{
  for (const f of fs.readdirSync('shared/levels')) if (f.endsWith('.json') && f !== 'index.json') D.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(path.join('shared/levels', f), 'utf8')));
  const d = D.generateZone('elderwood3', 810502026);
  { const put = (x, y, h) => { const i = y * d.W + x; d.tiles[i] = 1; d.heights[i] = h; d.bridges[i] = -1; d.tileType[i] = 0; }; put(68, 33, 10); put(67, 33, 10); put(69, 33, 13); d.tileType[33 * d.W + 69] = 1; put(70, 33, 17); }
  const col = D.climbColumnAt(d, 69, 33);
  const deck = D.layersAt(d, 68, 33);
  check(!!col && deck.some((h) => col.base > h + D.STEP_MAX), `PREMISE: the Spiral's vine (69,33) has its foot at ${col && col.base}, over the deck beside it at ${deck.join('/')}`);
  const h = deck.find((v) => col.base > v + D.STEP_MAX);
  const z3 = S.zones.get('elderwood3');
  const real = z3.dungeon;
  z3.dungeon = d;
  P.portalLockUntil = 0; game.placeInZone(P, 'elderwood3');
  const w = W(68, 33), c = W(69, 33);
  Object.assign(P, { x: w.x, z: w.z, elev: h, rot: Math.atan2(c.x - w.x, c.z - w.z), climbing: false, climbCol: null, airborneUntil: 0, stamina: 100, editing: true });
  game.handleClimb(P, 'on');
  check(!P.climbing && P.elev === h, `PROVEN-FAIL RETIRED: from the deck at ${h} the vine is not grabbed, so nothing lifts you ${(col.base - h).toFixed(1)} u for free`);
  P.airborneUntil = T + 1000;
  game.handleClimb(P, 'on', 2.6);
  check(P.climbing && Math.abs(P.elev - Math.max(h + 2.6, col.base)) < 1e-6, `…but jump at it and the air grab still catches it, at its foot, a step over the height the jump reached (${P.elev})`);
  game.handleClimb(P, 'off');
  z3.dungeon = real;
  // the client asks the same question, so F and the cue never offer it
  check(D.climbLatchTargetAt(d, w.x, w.z, 1, 0, h) === null, 'the client\'s latch rule (shared/dungeon.js climbLatchTargetAt) refuses it from the deck too');
  const face = CUE.nearestClimbFace(d, w.x, w.z, h);
  check(!face || face.tx !== 69 || face.ty !== 33, 'and the climb cue does not name it from there');
  check(!HM.climbEdges(d, 68, 33, h).some((e) => e.col.tx === 69 && e.col.ty === 33), 'and the save check does not climb it from there');
  // every such column in the game, by name: the vine, and the First Hollow's tree from the slot
  const found = new Set();
  for (const id of Object.keys(D.ZONE_DEFS)) {
    const z = D.generateZone(id, 810502026);
    for (let ty = 0; ty < z.H; ty++) for (let tx = 0; tx < z.W; tx++) {
      const cc = D.climbColumnAt(z, tx, ty);
      if (!cc) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const v of D.layersAt(z, tx + dx, ty + dy)) {
        if (cc.top > v + D.STEP_MAX && cc.base > v + D.STEP_MAX) found.add(`${id} ${tx},${ty}`);
      }
    }
  }
  const want = ['firsthollow 40,11', 'firsthollow 40,12'];
  check(found.size === want.length && want.every((k) => found.has(k)),
    `the columns a latch used to lift you onto are the First Hollow's tree from the slot floor, and nothing else (${[...found].join('; ')})`);
  const fh = D.generateZone('firsthollow', 810502026);
  const slot = W(39, 12);
  check(D.climbLatchTargetAt(fh, slot.x, slot.z, 1, 0, 0) === null && !!D.climbLatchTargetAt(fh, slot.x, slot.z, 1, 0, 1.0),
    'from the slot floor at 0 the tutorial tree (foot 1.5) is a jump to grab: a walk-in is refused, a jump that rises 1 reaches it');
}

// ---------------------------------------------------------------------------------------------
console.log('the grip at the foot holds through a bite (the tutorial walk\'s "lets go by itself")');
{
  // The tutorial lane's real-browser walk: a grab at the trunk foot let go within 0.1-0.9 s with
  // nothing pressed. It was the hunt beat's field mice following the squirrel to the trunk: every
  // bite knocked the climber off (WP-1E, "any hit"), with a full bar, before it had climbed at all.
  const { makeEnemy } = await import('../server/enemies.js');
  const d = lawn();
  d.tileType[20 * 40 + 20] = 1;
  standOn(d, 20, 21, 0, 20, 20);
  P.editing = false; P.hp = P.maxHp; P.stamina = 100;
  game.handleClimb(P, 'on');
  const m = makeEnemy('fieldmouse', P.x + 1.0, P.z + 0.4, 'meadow');
  m.targetId = P.id; zone.enemies.push(m);
  const hp0 = P.hp;
  const n = SOCK.msgs.length;
  for (let i = 0; i < 30 && P.climbing; i++) tick();
  check(P.climbing, 'PROVEN-FAIL RETIRED: three seconds at the trunk foot beside a biting field mouse, nothing pressed, the grip holds');
  check(P.hp < hp0 && !evs(n).some((e) => e.on === 0), `…and the bites still land (hp ${hp0} to ${P.hp}): the hit is real, it just has nothing to knock the climber down from`);
  // up the bark, out of a ground biter's reach (server/reach.js judges a climber at its live height)
  P.stamina = 100; // (setup: the three seconds above cost 60 of the bar)
  game.handleClimb(P, 'up');
  for (let i = 0; i < 6; i++) tick();
  game.handleClimb(P, 'stop');
  const hp1 = P.hp, e1 = P.elev;
  for (let i = 0; i < 25 && P.climbing; i++) tick();
  check(P.climbing && e1 > D.STEP_MAX && P.hp === hp1, `above a step (${e1.toFixed(2)}) the mouse cannot reach the climber at all: no bite, no knock-off`);
  // a light hit up there shakes the grip (stamina), it does not throw the climber down the trunk
  P.stamina = 100;
  game.damagePlayer(P, 1, m);
  check(P.climbing && P.stamina === 85, `a light hit costs grip, not the climb (stamina ${P.stamina})`);
  // …and a real blow still knocks them off, as WP-1E meant
  game.damagePlayer(P, P.maxHp * 0.6, m);
  check(!P.climbing && evs(n).some((e) => e.on === 0 && e.knocked === 1), 'and a heavy hit that reaches a climber more than a step up still knocks them off (a shot, a swoop, a biter on a deck beside the bark)');
  zone.enemies.length = 0;
  P.editing = true;
}

// ---------------------------------------------------------------------------------------------
console.log('the hang at the foot is free (fix/climb-hang: grab, stop to read the card, still there)');
{
  const CP = await import('../shared/climbpath.js');
  const d = lawn();
  d.tileType[20 * 40 + 20] = 1;
  standOn(d, 20, 21, 0, 20, 20);
  P.stamina = 100; P.maxStamina = 100;
  game.handleClimb(P, 'on');
  for (let i = 0; i < 300 && P.climbing; i++) tick();   // thirty seconds, nothing pressed
  check(P.climbing && P.stamina === 100, `PROVEN-FAIL RETIRED: a grab at the foot with no input holds indefinitely at a full bar (30 s later: climbing ${P.climbing}, stamina ${P.stamina}; it used to slide off after 5 s)`);
  game.handleClimb(P, 'up');
  tick();
  check(P.stamina < 100, `…moving up drains as before (${P.stamina})`);
  for (let i = 0; i < 3; i++) tick();
  game.handleClimb(P, 'stop');
  const s0 = P.stamina, e0 = P.elev;
  for (let i = 0; i < 10; i++) tick();
  check(e0 > D.STEP_MAX && P.climbing && P.stamina === s0, `…and a still hang more than a step up (${e0.toFixed(2)}) is free too (${s0.toFixed(0)} to ${P.stamina.toFixed(0)} in 1 s)`);
  game.handleClimb(P, 'left');
  const s1 = P.stamina; tick();
  check(P.stamina < s1, '…and so does going round');
  // the client predicts the bar with the SAME rule
  check(CP.climbHangIsFree(d, { x: P.x, z: P.z, elev: 0 }, 0) && !CP.climbHangIsFree(d, { x: P.x, z: P.z, elev: 0 }, 'up') && CP.climbHangIsFree(d, { x: P.x, z: P.z, elev: 1.0 }, 0),
    'climbHangIsFree: free with no direction held, at any height; never while a direction is');
  const main = fs.readFileSync('public/js/main.js', 'utf8');
  check(/!climbHangIsFree\(store\.dungeon, \{ x: store\.me\.x, z: store\.me\.z, elev: store\.me\.y \}, store\.me\.climbDir\)\) meStamina = Math\.max\(0, meStamina - CLIMB_DRAIN \* dt\)/.test(main),
    "main.js predicts the bar with the same rule, so the client's bar does not drain where the server's does not");
  game.handleClimb(P, 'off');
}

// ---------------------------------------------------------------------------------------------
console.log('dying on the bark lets go of it (you used to wake still climbing, and could not move)');
// In the First Hollow, whose dead wake where they died: a wake in another zone (the meadow's) always reset the latch.
const fh = S.zones.get('firsthollow'), fhReal = fh.dungeon;
for (const [where, ups] of [['at the foot', 0], ['up the trunk', 8]]) {
  const d = lawn();
  d.tileType[20 * 40 + 20] = 1;
  standOn(d, 20, 21, 0, 20, 20);
  const at = { x: P.x, z: P.z, rot: P.rot };
  fh.dungeon = d; fh.enemies.length = 0;
  P.portalLockUntil = 0; game.placeInZone(P, 'firsthollow');
  Object.assign(P, at, { elev: 0, airborneUntil: 0, stamina: 100 });
  P.editing = false;
  game.handleClimb(P, 'on');
  if (ups) { game.handleClimb(P, 'up'); for (let i = 0; i < ups; i++) tick(); }
  const held = P.climbing;
  const n = SOCK.msgs.length;
  game.damagePlayer(P, P.maxHp * 10, null);
  check(held && P.dead && !P.climbing && !P.climbCol, `${where}: the blow that kills a climber ends the climb`);
  const mine = SOCK.msgs.slice(n).filter((m) => m.t === 'ev' && m.id === P.id);
  const off = mine.findIndex((m) => m.k === 'climb' && m.on === 0), die = mine.findIndex((m) => m.k === 'die');
  check(off >= 0 && die > off && !mine[off].knocked, '…and the client hears it let go, then die');
  for (let i = 0; i < 200 && P.dead; i++) tick();
  check(!P.dead && P.zone === 'firsthollow' && !P.climbing, '…waking in the same zone, off the trunk');
  const x0 = P.x, z0 = P.z;
  P.lastMoveAt = T - 200;
  const to = [[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]];
  for (const [dx, dz] of to) { if (P.x !== x0 || P.z !== z0) break; game.handleMove(P, [x0 + dx, z0 + dz, 0, 1, P.elev, 0]); }
  check(P.x !== x0 || P.z !== z0, '…and able to walk');
  P.editing = true;
}
fh.dungeon = fhReal;

console.log(failed ? `\nCLIMB BUGS FAIL (${failed} failed, ${passed} passed)` : `\nCLIMB BUGS PASS (${passed})`);
process.exit(failed ? 1 : 0);
