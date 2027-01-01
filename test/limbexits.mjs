// A TREE DRAWN AS TALL AS IT LOOKS, WITH AN EXIT AT EVERY LIMB (tree world v2, step 4; tree-world
// F15; editor-e2e P10).
//
// A climb used to leave its column only at the top, and a painted trunk was drawn exactly as tall as
// its climb, so "a big oak with a low first limb" could not exist: the trunk either stopped at the
// limb (a stump) or ran on past it with no way off. Now (shared/dungeon.js climbExitsUp and friends,
// server/game.js tickClimb and handleClimb):
//   · a limb under the climber's OWN tile is an exit it takes on the way up (you come out on top of
//     the branch you would otherwise climb through), and sliding down onto one puts you on it;
//   · a limb BESIDE the hands (the top-out's own reach, diagonals too) is an exit by choice: jump
//     while level with it, or hold up and climb on past it;
//   · a climbable type may carry `trunkH`, the trunk's DRAWN height, apart from where its climb ends.
//
// PART A the shared rule on a hand-built trunk; PART B the real server climbing it (latch, ticks,
// jump); PART C what changed in the shipped zones (the Drey alone, ten latch spots that climbed
// through a deck overhead now stop on it; the tutorial's trunk is unchanged); PART D the drawn height.
//
// Run: node test/limbexits.mjs
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-limbexits-'));
let T = 1_700_000_000_000;
Date.now = () => T;

const D = await import('../shared/dungeon.js');
const { TERRACES } = await import('../shared/terraces.js');
const E = await import('../shared/leveledit.js');
const R = await import('../shared/reachability.js');
const decor = await import('../public/js/decor.js');
const CP = await import('../shared/climbpath.js');

let passed = 0;
let failed = 0;
const check = (cond, label) => { if (cond) passed++; else { failed++; console.log(`  ✗ FAIL: ${label}`); } };

// A 3 by 3 bark trunk at (19..21, 19..21) that climbs to 10, on a lawn, with three limbs:
//   OWN    a limb at 4 on (20,22): the tile a climber on the trunk's south face hangs from
//   SIDE   a limb at 6.5 on (22,22): diagonal to the south-east column, beside a climber's hands
//   TOP    a limb at 10 on (22,20): where the east face tops out
const N = 40;
const I = (x, y) => y * N + x;
function trunk({ trunkH } = {}) {
  const d = {
    W: N, H: N, tiles: new Uint8Array(N * N).fill(1), heights: new Float32Array(N * N), bridges: new Float32Array(N * N).fill(-1),
    spawn: { tx: 5, ty: 5 }, exits: [], pois: {}, rooms: [], props: [],
    tileType: new Uint8Array(N * N),
    tileTypes: [{ id: 1, key: 'bark', label: 'Bark', walkable: false, heightDelta: 0, materialId: 0, hex: 0x6b4a2b, climbable: true, climbTop: 10, ...(trunkH ? { trunkH } : {}) }],
  };
  for (let y = 19; y <= 21; y++) for (let x = 19; x <= 21; x++) d.tileType[I(x, y)] = 1;
  d.bridges[I(20, 22)] = 4; d.bridges[I(20, 23)] = 3.5;     // OWN, a two-cell limb running south
  d.bridges[I(22, 22)] = 6.5; d.bridges[I(23, 23)] = 6.5;   // SIDE (diagonal pair, kept apart from OWN)
  d.bridges[I(22, 20)] = 10; d.bridges[I(23, 20)] = 9.5;    // TOP
  return d;
}
const W = (tx, ty) => D.tileToWorld(tx, ty);

// ---------------------------------------------------------------------------------------------
console.log('PART A — the rule: own-tile limbs are taken, side limbs are offered, the top is the top');
{
  const d = trunk();
  const colS = D.climbColumnAt(d, 20, 21);
  const under = W(20, 22);
  const ex = D.climbExitsUp(d, 20, 21, colS, under.x, under.z, 0);
  check(ex.length >= 1 && ex[0].own && ex[0].at === 4, `from the ground under the low limb, the first exit going up is that limb, under your own tile (at ${ex[0] && ex[0].at})`);
  const crossed = D.climbExitCrossed(d, 20, 21, colS, under.x, under.z, 0, 3.9, 4.02);
  check(!!crossed && crossed.own && crossed.elev === 4, 'and the climb tick takes it as it rises through 4');
  check(D.climbExitCrossed(d, 20, 21, colS, under.x, under.z, 0, 3.0, 3.9) === null, 'not before it gets there');

  const colSE = D.climbColumnAt(d, 21, 21);
  const beside = W(21, 22);
  const ex2 = D.climbExitsUp(d, 21, 21, colSE, beside.x, beside.z, 0);
  const side = ex2.find((e) => e.at === 6.5);
  check(!!side && !side.own, 'one column over, the 6.5 limb is BESIDE the hands: offered, not under the feet');
  check(D.climbExitCrossed(d, 21, 21, colSE, beside.x, beside.z, 0, 6.4, 6.6) === null, 'holding up climbs on past it (a side limb is never taken for you)');
  check(!!D.climbSideExit(d, 21, 21, colSE, beside.x, beside.z, 0, 6.2) && D.climbSideExit(d, 21, 21, colSE, beside.x, beside.z, 0, 5.8) === null,
    'jump steps onto it from within half a unit of its height, and not from further');
  const colE = D.climbColumnAt(d, 21, 20);
  const east = W(22, 21);
  const top = D.climbExitCrossed(d, 21, 20, colE, east.x, east.z, 0, 9.95, 10);
  check(!!top && top.top && top.elev === 10, 'and the top still tops out where it always did');

  // Down: a climber who latched from the low limb, climbed up and slides back down lands on it.
  const land = D.climbExitDown(d, colS, under.x, under.z, 4.2, 3.95);
  check(!!land && land.elev === 4, 'sliding down onto the limb under your own tile puts you on it');
  check(D.climbExitDown(d, colS, under.x, under.z, 4, 3.8) === null, 'but climbing down FROM it (latched at its height) carries on to the ground');
  // A limb within a step of where the hands went on is where you came from, not an exit.
  const fromLimb = D.climbExitsUp(d, 20, 21, colS, under.x, under.z, 4);
  check(!fromLimb.some((e) => e.at <= 4.75 && !e.top), 'latched from the low limb, nothing within a step of it counts as an exit');
}

// ---------------------------------------------------------------------------------------------
console.log('PART B — the real server climbs it');
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
persistence.load();
buildZones(777);
class FakeSock { constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; } send(m) { this.msgs.push(JSON.parse(m)); } close() {} }
const auth = await persistence.authenticate('LimbClimber', 'limbclimber9', { fur: 1 });
const P = game.makeRuntimePlayer(auth.char);
const SOCK = new FakeSock();
S.players.set(P.id, P);
S.sockets.set(P.id, SOCK);
game.joinWorld(P);
const zone = S.zones.get('meadow');
zone.enemies.length = 0; zone.delayed.length = 0;
function stand(d, tx, ty, elev, faceTx, faceTy) {
  zone.dungeon = d;
  if (P.zone !== 'meadow') { P.portalLockUntil = 0; game.placeInZone(P, 'meadow'); }
  const w = W(tx, ty), f = W(faceTx, faceTy);
  Object.assign(P, { x: w.x, z: w.z, elev, rot: Math.atan2(f.x - w.x, f.z - w.z), dead: false, climbing: false, climbCol: null, gliding: false, airborneUntil: 0, stamina: P.maxStamina, hp: P.maxHp });
}
const tick = (n = 1) => { for (let i = 0; i < n; i++) { T += 50; game.tick(); } };
const climbUntil = (pred, max = 400) => { for (let i = 0; i < max && P.climbing && !pred(); i++) tick(); };
const at = () => { const t = D.worldToTile(P.x, P.z); return `${t.tx},${t.ty}@${P.elev}`; };
// fix/climbing: OVER THE TOP BY YOUR OWN MOVE. Holding up now stops at the LIP of a top or of a branch
// over the climber's own tile (LIP_HANG under it, hands on the edge) and nothing carries the climber
// on; jump there starts the pull-up, a short move the ticks play out. These two helpers are that:
// climb until the body stops rising, then press jump and tick until it has landed.
const climbToLip = (max = 400) => { let last = -1; for (let i = 0; i < max && P.climbing && P.elev !== last; i++) { last = P.elev; tick(); } };
const pullUp = () => { game.handleClimb(P, 'jump'); climbUntil(() => false, 40); };
{
  // 1. from the ground under the low limb: the climb stops at its lip, and jump pulls up ONTO it.
  const d = trunk();
  stand(d, 20, 22, 0, 20, 21);
  game.handleClimb(P, 'on');
  check(P.climbing, 'latched the south face from the ground under the low limb');
  const before = SOCK.msgs.length;
  game.handleClimb(P, 'up');
  climbToLip();
  check(P.climbing && Math.abs(P.elev - (4 - CP.LIP_HANG)) < 1e-6, `holding up, it STOPPED at the limb's lip, hands on the edge (${P.elev.toFixed(2)}), rather than being carried onto it`);
  pullUp();
  check(!P.climbing && at() === '20,22@4', `jump at the lip pulled it up ONTO the limb (${at()})`);
  check(SOCK.msgs.slice(before).some((m) => m.t === 'ev' && m.k === 'climb' && m.on === 1 && Array.isArray(m.pull)), 'with the pull-up event the client plays');
  check(SOCK.msgs.slice(before).some((m) => m.t === 'ev' && m.k === 'climb' && m.on === 0 && m.up === 1), 'and the top-out\'s landing event');
  // 2. back into the bark from the limb, on up: the 4 is behind it now, so the climb goes on.
  game.handleClimb(P, 'on');
  check(P.climbing && P.elev === 4, 'walking back into the bark from the limb latches again, at the limb\'s height');
  game.handleClimb(P, 'up');
  climbUntil(() => P.elev >= 7);
  check(P.climbing && P.elev >= 7, `and climbs on up past it (${P.elev.toFixed(2)})`);
  // 3. …and sliding back down lands on the limb, not the lawn (a step, played out over the ticks).
  game.handleClimb(P, 'down');
  climbUntil(() => false);
  check(!P.climbing && at() === '20,22@4', `sliding down, it landed back on the limb (${at()})`);
}
{
  // 4. one column over: hold up past the side limb, stop at the top's lip, and pull up at 10…
  const d = trunk();
  stand(d, 21, 22, 0, 21, 21);
  game.handleClimb(P, 'on');
  game.handleClimb(P, 'up');
  climbToLip();
  check(P.climbing && Math.abs(P.elev - (10 - CP.LIP_HANG)) < 1e-6, `holding up climbs past the side limb and stops at the top's lip (${P.elev.toFixed(2)})`);
  pullUp();
  check(!P.climbing && P.elev === 10, `and jump there pulls up onto the top at 10 (${at()})`);
  // 5. …or stop level with it and jump onto it.
  stand(d, 21, 22, 0, 21, 21);
  game.handleClimb(P, 'on');
  game.handleClimb(P, 'up');
  climbUntil(() => P.elev >= 6.3);
  game.handleClimb(P, 'stop');
  const elevAtJump = P.elev;
  pullUp();
  check(!P.climbing && at() === '22,22@6.5', `level with the side limb (${elevAtJump.toFixed(2)}), jump stepped onto it (${at()})`);
  // 6. jump with no limb in reach is still the wall-jump / dismount it always was.
  stand(d, 21, 22, 0, 21, 21);
  game.handleClimb(P, 'on');
  game.handleClimb(P, 'up');
  climbUntil(() => P.elev >= 2.5);
  game.handleClimb(P, 'jump');
  check(!P.climbing && P.elev < 1, `with nothing level, jump kicks off the trunk as before (${at()})`);
}
{
  // 7. the big tree piece: a two-crown oak's low bough is a stop on the way to the high one.
  const d = { W: N, H: N, tiles: new Uint8Array(N * N).fill(1), heights: new Float32Array(N * N), bridges: new Float32Array(N * N).fill(-1), spawn: { tx: 3, ty: 3 }, exits: [], pois: {}, rooms: [], props: [] };
  const res = E.addCanopyTree(d, 20, 20, { size: 'oak', crowns: 2, h: 15 });
  const lo = res.plan.limbs.find((l) => l.H === res.plan.heights[0]);
  const [bx, by] = lo.cells[0];
  stand(d, bx, by, 0, bx - lo.dx, by - lo.dy);
  game.handleClimb(P, 'on');
  game.handleClimb(P, 'up');
  climbToLip();
  pullUp();
  check(!P.climbing && at() === `${bx},${by}@${lo.H}`, `climbing the oak from under its low bough, the climb stops at the bough and pulls up onto it at ${lo.H} (${at()}) though the bark climbs to ${res.plan.climbTop}`);
}

{
  // 8. THE DECK-START CLIMB, both ways (the climbing audit: the Great Oak, from its 6 ring at 54,47,
  // is the one climb in the game that starts on a deck). Latched from the ring it still climbs to 12
  // and tops out there. Latched from the plaza under the ring, the ring overhead is now a stop on the
  // way: the climb comes out on it, and from it the same column goes on to 12. That rest is also what
  // lets a level-1 squirrel (100 stamina) top a 12 u trunk it could not climb in one go.
  const levelsDir = new URL('../shared/levels/', import.meta.url);
  D.registerBakedLevel('drey', JSON.parse(fs.readFileSync(new URL('drey.json', levelsDir), 'utf8')));
  {
    const drey = D.generateZone('drey', 1);
    const dz = S.zones.get('drey');
    const real = dz.dungeon;
    dz.dungeon = drey;
    const standDrey = (elev) => {
      if (P.zone !== 'drey') { P.portalLockUntil = 0; game.placeInZone(P, 'drey'); }
      const w = W(54, 47), f = W(53, 47);
      Object.assign(P, { x: w.x, z: w.z, elev, rot: Math.atan2(f.x - w.x, f.z - w.z), dead: false, climbing: false, climbCol: null, gliding: false, airborneUntil: 0, stamina: 100, hp: P.maxHp, editing: false });
    };
    standDrey(6);
    game.handleClimb(P, 'on');
    game.handleClimb(P, 'up');
    climbToLip();
    pullUp();
    check(!P.climbing && Math.abs(P.elev - 12) < 1e-6, `from the Great Oak's deck at 6 the climb comes out on the deck at 12 (${P.elev})`);
    { const w = W(53, 58), f = W(53, 57); Object.assign(P, { x: w.x, z: w.z, elev: 12, rot: Math.atan2(f.x - w.x, f.z - w.z), stamina: 100 }); }
    game.handleClimb(P, 'on'); game.handleClimb(P, 'up'); climbToLip(); pullUp();
    check(!P.climbing && Math.abs(P.elev - 18) < 1e-6, `and from there on the top deck at 18 (${P.elev})`);
    standDrey(0);
    game.handleClimb(P, 'on');
    game.handleClimb(P, 'up');
    climbToLip();
    pullUp();
    check(!P.climbing && at() === '54,47@6', `from the plaza under the ring it comes out on the ring (${at()})`);
    const left = P.stamina;
    P.stamina = Math.min(100, left + 60);   // a rest on the ring (regen is 18 a second standing still)
    game.handleClimb(P, 'on');
    game.handleClimb(P, 'up');
    climbToLip();
    pullUp();
    check(!P.climbing && Math.abs(P.elev - 12) < 1e-6, `and from the ring, after a rest, on up to the deck at 12 (it had ${left.toFixed(0)} stamina left at the ring; ${P.elev})`);
    dz.dungeon = real;
  }
  D.clearBakedLevels();
}

// ---------------------------------------------------------------------------------------------
console.log('PART C — what changed in the shipped zones');
{
  const levelsDir = new URL('../shared/levels/', import.meta.url);
  for (const f of fs.readdirSync(levelsDir)) if (f.endsWith('.json') && f !== 'index.json') D.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(new URL(f, levelsDir), 'utf8')));
  const stops = {};
  for (const id of Object.keys(D.ZONE_DEFS)) {
    const d = D.generateZone(id, 12345);
    let n = 0;
    for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
      if (!D.isClimbable(d, tx, ty)) continue;
      const col = D.climbColumnAt(d, tx, ty);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const h of D.layersAt(d, tx + dx, ty + dy)) {
        if (col.top <= h + D.STEP_MAX) continue;
        const c = W(tx + dx, ty + dy);
        if (D.climbExitsUp(d, tx, ty, col, c.x, c.z, Math.min(col.top, Math.max(h, col.base))).some((e) => e.own)) n++;
      }
    }
    if (n) stops[id] = n;
  }
  // feat/trees-into-crown: the crown-tree zones (test/treeheight.mjs DONE) climb into boughs by
  // design, so a latch under a bough stops on it (the rest bough). Those are the only other zones.
  const crownZones = ['glade', 'meadow', 'bramblewood', 'canopy', ...Object.keys(TERRACES)];
  check(stops.drey > 0 && Object.keys(stops).every((z) => z === 'drey' || crownZones.includes(z)),
    `only the Drey and the crown-tree zones have climbs that stop on a deck overhead (${JSON.stringify(stops)})`);
  check(stops.drey <= 200, `and in the Drey it is the decks round its trunks that do it (${stops.drey} latch spots)`);
  const fh = D.generateZone('firsthollow', 12345);
  let tutorialSame = true;
  for (let ty = 0; ty < fh.H; ty++) for (let tx = 0; tx < fh.W; tx++) {
    if (!D.isClimbable(fh, tx, ty)) continue;
    const col = D.climbColumnAt(fh, tx, ty);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const h of D.layersAt(fh, tx + dx, ty + dy)) {
      const c = W(tx + dx, ty + dy);
      const ex = D.climbExitsUp(fh, tx, ty, col, c.x, c.z, Math.max(h, col.base));
      if (ex.some((e) => !e.top)) tutorialSame = false;
    }
  }
  check(tutorialSame, 'the tutorial\'s teaching trunk offers no new exit: its climb is exactly the one the lesson teaches');
}

// ---------------------------------------------------------------------------------------------
console.log('PART D — a painted trunk drawn as tall as it looks, apart from its climb');
{
  const d = trunk({ trunkH: 18 });
  d.tileTypes[0].climbTop = 4; // the climb ends at the low limb…
  d.bridges[I(22, 22)] = -1; d.bridges[I(23, 23)] = -1; d.bridges[I(22, 20)] = -1; d.bridges[I(23, 20)] = -1;
  const cl = decor.climbTrunkClusters(d)[0];
  check(cl.h === 18 && cl.climbTop === 4, `…but the trunk is drawn 18 tall (h ${cl.h}, climb top ${cl.climbTop})`);
  const recs = decor.extractDecor(d, 'm-limbexits').filter((r) => r.type === 'climbTree');
  check(recs.length === 1 && recs[0].h === 18, 'and the climb tree body the client draws is that tall');
  const g = R.checkZoneReachable(d, { moves: 'ground' });
  check(g.ok && [...(g.states.get('20,22') || [])].some((v) => Math.abs(v - 4) < 0.02), 'the low limb is still reached by climbing the tall trunk');
  const plain = trunk();
  const cl2 = decor.climbTrunkClusters(plain)[0];
  check(cl2.h === 10 && cl2.climbTop === undefined, 'with no drawn height the trunk is drawn as tall as its climb, exactly as before');
  const { serializeDungeon, deserializeDungeon } = await import('../shared/levelformat.js');
  const rt = deserializeDungeon(JSON.parse(JSON.stringify(serializeDungeon(d))));
  check(rt.tileTypes[0].trunkH === 18, 'the drawn height round-trips the level format');
  const bad = deserializeDungeon(JSON.parse(JSON.stringify({ ...serializeDungeon(d), tileTypes: [{ ...d.tileTypes[0], trunkH: 'tall' }] })));
  check(!('trunkH' in bad.tileTypes[0]), 'and a junk drawn height is dropped on load, not drawn');
}

console.log(failed ? `\nLIMBEXITS FAIL (${failed} failed, ${passed} passed)` : `\nLIMBEXITS PASS (${passed})`);
process.exit(failed ? 1 : 0);
