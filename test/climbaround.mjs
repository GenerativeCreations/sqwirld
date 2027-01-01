import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-climbaround-'));
let T = 1_700_000_000_000;
Date.now = () => T;

const D = await import('../shared/dungeon.js');
const CP = await import('../shared/climbpath.js');
const CM = await import('../public/js/climbmove.js');

let passed = 0;
let failed = 0;
const check = (cond, label) => { if (cond) { passed++; console.log(`  ✓ ${label}`); } else { failed++; console.log(`  ✗ FAIL: ${label}`); } };
const r2 = (v) => Math.round(v * 100) / 100;
const W = (tx, ty) => D.tileToWorld(tx, ty);

const levelsDir = new URL('../shared/levels/', import.meta.url);
for (const f of fs.readdirSync(levelsDir)) if (f.endsWith('.json') && f !== 'index.json') D.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(new URL(f, levelsDir), 'utf8')));
const SEED = 810502026;

// ---------------------------------------------------------------------------------------------
console.log('A — the path hugs the bark the client draws, every climbable cluster in every shipped zone');
{
  const { loadAudit, treesOf } = await import('../scripts/tree-collision-audit.mjs');
  const CTREE = await import('../shared/canopytree.js');
  const env = await loadAudit();
  const decor = env.decor;
  let clusters = 0, worst = 0, worstAt = '', bole = 0;
  for (const z of [...Object.keys(D.ZONE_DEFS), 'climb:1', 'climb:12', 'climb:30']) {
    const d = D.generateZone(z, SEED);
    const cls = decor.climbTrunkClusters(d);
    if (!cls.length) continue;
    const plan = decor.climbBodyPlan(d, z, cls);
    const trees = treesOf(env, d, z);
    for (const p of plan) {
      const cl = p.cluster;
      const t = CP.climbTrunkAt(d, cl.cells[0][0], cl.cells[0][1], z);
      clusters++;
      // the decor-drawn trunks standing in this cluster's footprint
      const xs = cl.cells.map((c) => c[0]), ys = cl.cells.map((c) => c[1]);
      const near = trees.filter((tr) => tr.r > 0.45 && tr.tx >= Math.min(...xs) - 1 && tr.tx <= Math.max(...xs) + 1 && tr.ty >= Math.min(...ys) - 1 && tr.ty <= Math.max(...ys) + 1);
      if (p.by === 'propTree') {
        // the Glade's prop trees: the bark the climber touches is the climb cue's square shell
        check(t.kind === 'shell' && t.parts.every((q) => q.k === 'b'), `${z} ${cl.cells[0]}: a prop tree's bark is the climb cue's shell, a box`);
        continue;
      }
      for (const y of [cl.ground + 0.2, (cl.ground + cl.h) / 2, cl.h - 0.6]) for (const tr of near) {
        if (y < tr.y0 || y > tr.y1) continue;
        const f = (y - tr.y0) / (tr.y1 - tr.y0);
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * Math.PI * 2;
          const R = tr.radiusAt ? tr.radiusAt(a, y) : tr.r + (tr.rTop - tr.r) * f;
          // feat/trees-into-crown: a canopy tree's drawn bole LEANS (decor.js canopyTreeShape) and the
          // audit reads it upright; the slimmer crown trees lean further (a 3 by 3 trunk may tilt to
          // 0.068 rad), so the lean is put back before the bark is compared, not tolerated.
          const crec = t.kind === 'canopy' && (d.pois.canopyTrees || []).find((c) => Math.abs(c.tx * 2 + 1 - tr.x) < 1e-6 && Math.abs(c.ty * 2 + 1 - tr.z) < 1e-6);
          const cg = crec ? CTREE.canopyCrownGeom(crec) : null;
          const lean = cg ? Math.tan(cg.tilt) * (y - tr.y0) : 0;
          const px = tr.x + Math.cos(a) * R + (cg ? lean * Math.cos(cg.dir) : 0), pz = tr.z + Math.sin(a) * R + (cg ? lean * Math.sin(cg.dir) : 0);
          // a point of one stem inside its neighbour is not bark a climber can touch
          if (near.some((o) => o !== tr && Math.hypot(px - o.x, pz - o.z) < o.r + (o.rTop - o.r) * Math.max(0, Math.min(1, (y - o.y0) / (o.y1 - o.y0))) - 0.05)) continue;
          const dd = Math.abs(CP.barkDist(t, px, pz, y).d);
          if (tr.kind === 'greatBole') { bole = Math.max(bole, dd); continue; }
          if (dd > worst) { worst = dd; worstAt = `${z} ${tr.kind} at ${cl.cells[0]}, y ${y.toFixed(1)}`; }
        }
      }
    }
  }
  check(clusters >= 38, `every climbable cluster in the game has a drawn outline (${clusters})`);
  // The drawn boles the audit reads ignore their own lean (a canopy tree leans up to 0.075 rad, and
  // the shared outline follows it), so the residue is the lean, not a disagreement about the bark.
  check(worst <= 0.3, `the climber's path follows the drawn bark everywhere but the great bole: the worst point of any drawn trunk is ${worst.toFixed(2)} u off the shared outline (${worstAt})`);
  check(bole <= 1.5, `the Great Oak's buttressed bole (world.js, not round) stands within ${bole.toFixed(2)} u of its round disc: the one place the path is an approximation (named in the report)`);
}

// ---------------------------------------------------------------------------------------------
console.log('B — round the trunk: the server and the client predictor, one input stream');
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
persistence.load();
buildZones(777);
class FakeSock { constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; } send(m) { this.msgs.push(JSON.parse(m)); } close() {} }
const auth = await persistence.authenticate('RoundClimber', 'roundclimber9', { fur: 1 });
const P = game.makeRuntimePlayer(auth.char);
const SOCK = new FakeSock();
S.players.set(P.id, P);
S.sockets.set(P.id, SOCK);
game.joinWorld(P);
const ZONE = 'meadow';
const zone = S.zones.get(ZONE);
zone.enemies.length = 0; zone.delayed.length = 0;
const tick = () => { T += 100; game.tick(); };
// The client's copy of us, fed the same events and stepped at 60 frames a second.
let ME = null;
function standOn(d, zoneId, tx, ty, elev, faceTx, faceTy) {
  zone.dungeon = d;
  if (P.zone !== ZONE) { P.portalLockUntil = 0; game.placeInZone(P, ZONE); }
  const w = W(tx, ty), f = W(faceTx, faceTy);
  Object.assign(P, { x: w.x, z: w.z, elev, rot: Math.atan2(f.x - w.x, f.z - w.z), dead: false, climbing: false, climbCol: null, climbPull: null, gliding: false, airborneUntil: 0, stamina: 1e9, maxStamina: 1e9, hp: P.maxHp, editing: true });
  ME = { x: P.x, z: P.z, y: elev, rot: P.rot, climbing: false };
  ME.zoneId = zoneId;
}
// Feed the client every climb event the server sent us since `from` (latch, pull, landing).
function deliver(from) {
  for (const m of SOCK.msgs.slice(from)) {
    if (m.t !== 'ev' || m.k !== 'climb' || m.id !== P.id) continue;
    if (m.on && Array.isArray(m.pull)) CM.applyPull(ME, m.pull, T);
    else if (m.on) CM.applyLatch(ME, m, zone.dungeon, ME.zoneId);
    else { ME.climbing = false; ME.climbPull = null; ME.x = m.x; ME.z = m.z; ME.y = m.elev; }
  }
}
function latch() {
  const n = SOCK.msgs.length;
  game.handleClimb(P, 'on');
  deliver(n);
  return P.climbing;
}
// One input held for `ticks` server ticks; the client runs six frames per tick on the same input.
// Returns the largest client/server gap seen at a tick boundary and how far the server body moved.
function hold(dir, ticks, { worstMove = null } = {}) {
  const n = SOCK.msgs.length;
  game.handleClimb(P, dir || 'stop');
  let gap = 0, moved = 0;
  for (let i = 0; i < ticks; i++) {
    const before = { x: P.x, z: P.z, e: P.elev };
    const m0 = SOCK.msgs.length;
    tick();
    // a player who lets go of the key at an edge: held on, up goes over by itself (climbfeel.mjs)
    if (dir === 'up' && P.climbing && !P.climbPull && Math.abs(P.elev - before.e) < 1e-6) game.handleClimb(P, 'stop');
    const step = Math.hypot(P.x - before.x, P.z - before.z, P.elev - before.e);
    moved += step;
    if (worstMove) worstMove.server = Math.max(worstMove.server, step);
    deliver(m0);
    for (let f = 0; f < 6; f++) {
      const b = { x: ME.x, z: ME.z, y: ME.y };
      CM.predictClimb(ME, zone.dungeon, ME.zoneId, dir, 1 / 60, T - 100 + (f + 1) * (100 / 6));
      if (worstMove) worstMove.client = Math.max(worstMove.client, Math.hypot(ME.x - b.x, ME.z - b.z, ME.y - b.y));
    }
    if (P.climbing && ME.climbing) gap = Math.max(gap, Math.hypot(ME.x - P.x, ME.z - P.z, (ME.y || 0) - P.elev));
    if (!P.climbing) break;
  }
  void n;
  return { gap, moved };
}
const facing = () => {
  const t = CP.climbTrunkAt(zone.dungeon, P.climbCol.tx, P.climbCol.ty, ME.zoneId);
  const b = CP.barkDist(t, P.x, P.z, P.elev);
  const want = Math.atan2(-b.nx, -b.nz);
  return { off: Math.abs(Math.atan2(Math.sin(P.rot - want), Math.cos(P.rot - want))), d: b.d };
};
const lawn = (N = 40) => ({
  W: N, H: N, tiles: new Uint8Array(N * N).fill(1), heights: new Float32Array(N * N), bridges: new Float32Array(N * N).fill(-1),
  spawn: { tx: 3, ty: 3 }, exits: [], pois: {}, rooms: [], props: [],
  tileType: new Uint8Array(N * N), tileTypes: [{ id: 1, key: 'bark', label: 'Bark', walkable: false, heightDelta: 0, materialId: 0, hex: 0x6b4a2b, climbable: true, climbTop: 9 }],
});
const paint = (d, cells) => { for (const [x, y] of cells) d.tileType[y * d.W + x] = 1; };
{
  // B1. A one-cell trunk on a lawn: all the way round, 360 degrees, and back.
  const d = lawn();
  paint(d, [[20, 20]]);
  standOn(d, 'm-round', 20, 21, 0, 20, 20);
  check(latch(), 'latched a lone one-cell trunk from its south side');
  const ev = SOCK.msgs.filter((m) => m.t === 'ev' && m.k === 'climb' && m.on === 1).pop();
  check(Array.isArray(ev.c) && ev.c[0] === 20 && ev.c[1] === 20 && ev.x === P.x && ev.z === P.z, `the latch event carries the cell held and the server's exact spot, so the client starts where the server is (${ev.c}, ${ev.x}, ${ev.z})`);
  const start = { x: P.x, z: P.z };
  hold('up', 8);
  const lift = { x: P.x, z: P.z };
  let angle = 0, prevA = Math.atan2(P.z - 41, P.x - 41), gapWorst = 0, faceWorst = 0, standWorst = 0;
  for (let i = 0; i < 60; i++) {
    const r = hold('left', 1);
    gapWorst = Math.max(gapWorst, r.gap);
    const a = Math.atan2(P.z - 41, P.x - 41);
    angle += Math.atan2(Math.sin(a - prevA), Math.cos(a - prevA)); prevA = a;
    const f = facing(); faceWorst = Math.max(faceWorst, f.off); standWorst = Math.max(standWorst, Math.abs(f.d - CP.CLIMB_STANDOFF));
    if (Math.abs(angle) >= Math.PI * 2) break;
  }
  check(Math.abs(angle) >= Math.PI * 2 - 1e-6, `holding LEFT goes all the way round the trunk: ${(Math.abs(angle) * 180 / Math.PI).toFixed(0)} degrees`);
  check(Math.hypot(P.x - lift.x, P.z - lift.z) < CP.CLIMB_SIDE_SPEED * 0.1 + 1e-6, '…and comes back to where it started');
  check(faceWorst < 1e-6 && standWorst < 1e-6, `…facing the bark the whole way (worst ${faceWorst.toExponential(1)} rad off its normal) at the standoff from the drawn bark (worst ${standWorst.toExponential(1)} u)`);
  check(gapWorst < 0.05, `…and the client's prediction, frame by frame on the same function, stays with the server tick by tick (worst gap ${gapWorst.toFixed(3)} u)`);
  let back = 0; prevA = Math.atan2(P.z - 41, P.x - 41);
  for (let i = 0; i < 60; i++) { hold('right', 1); const a = Math.atan2(P.z - 41, P.x - 41); back += Math.atan2(Math.sin(a - prevA), Math.cos(a - prevA)); prevA = a; if (Math.abs(back) >= Math.PI * 2) break; }
  check(Math.abs(back) >= Math.PI * 2 - 1e-6 && Math.sign(back) === -Math.sign(angle), `and RIGHT goes all the way round the other way (${(back * 180 / Math.PI).toFixed(0)} degrees)`);
  check(P.stamina < 1e9, 'going round drains stamina like climbing');
  // The climber's own left: from the south face, facing north (into the bark), its left is west.
  standOn(d, 'm-round', 20, 21, 0, 20, 20);
  latch();
  const x0 = P.x;
  hold('left', 2);
  check(P.x < x0 - 0.3, `LEFT is the climber's own left (facing the bark from the south, it goes west: x ${x0.toFixed(2)} to ${P.x.toFixed(2)}), so on screen A goes left when you see its back`);
  void start;
}
{
  const d = D.generateZone('firsthollow', SEED);
  standOn(d, 'firsthollow', 41, 13, 1.5, 41, 12);
  P.stamina = P.maxStamina = 100;
  check(latch(), 'latched the First Hollow\'s teaching trunk from the deck');
  const t = CP.climbTrunkAt(d, 41, 12, 'firsthollow');
  check(t.kind === 'wild' && t.parts.length === 1 && t.cells.length === 4, `the tutorial trunk is climbed as the one bole the client draws over its four cells (${t.kind}, ${t.parts.length} part, ${t.cells.length} cells)`);
  const cx = t.parts[0].x, cz = t.parts[0].z;
  const lap = (dir) => {
    let a = 0, gap = 0, prev = Math.atan2(P.z - cz, P.x - cx);
    for (let i = 0; i < 80 && P.climbing; i++) {
      gap = Math.max(gap, hold(dir, 1).gap);
      const n = Math.atan2(P.z - cz, P.x - cx);
      a += Math.atan2(Math.sin(n - prev), Math.cos(n - prev)); prev = n;
      if (Math.abs(a) >= Math.PI * 2) break;
    }
    return { a, gap };
  };
  const start = { x: P.x, z: P.z };
  const L = lap('left');
  check(P.climbing && Math.abs(L.a) >= Math.PI * 2 - 1e-6, `from the foot, holding LEFT goes all the way round the tutorial tree: ${(Math.abs(L.a) * 180 / Math.PI).toFixed(0)} degrees on a fresh level-1 bar (${P.stamina.toFixed(0)} of 100 left)`);
  check(Math.hypot(P.x - start.x, P.z - start.z) < CP.CLIMB_SIDE_SPEED * 0.1 + 1e-6, '…and comes back to where it started');
  // and back: a second bar (a lap costs most of one; drop off, rest, latch again) the other way
  P.stamina = 100;
  const R = lap('right');
  check(P.climbing && Math.abs(R.a) >= Math.PI * 2 - 1e-6 && Math.sign(R.a) === -Math.sign(L.a), `and RIGHT goes all the way round the other way (${(R.a * 180 / Math.PI).toFixed(0)} degrees)`);
  check(L.gap < 0.05 && R.gap < 0.05, `server and client agree going round it both ways (worst gaps ${L.gap.toFixed(3)}, ${R.gap.toFixed(3)} u)`);
  P.stamina = P.maxStamina = 1e9;
}
{
  const d = lawn();
  const block = [];
  for (let y = 18; y <= 22; y++) for (let x = 18; x <= 22; x++) block.push([x, y]);
  paint(d, block);
  standOn(d, 'drey', 20, 23, 0, 20, 22);
  check(latch(), 'latched the Drey\'s village tree');
  const t = CP.climbTrunkAt(d, P.climbCol.tx, P.climbCol.ty, 'drey');
  const lp = hold('left', 80), rp = hold('right', 80);
  check(t.kind === 'village' && lp.moved > 10 && lp.gap < 0.05 && rp.gap < 0.05, `round a cluster (${t.kind}, ${t.cells.length} cells): ${lp.moved.toFixed(1)} u one way, server and client within ${Math.max(lp.gap, rp.gap).toFixed(3)} u`);
}
{
  // B4. A bark WALL: an L of bark on a lawn, climbed as the cells it is. Along a face, round the
  // outside corner, and back through the inside one.
  const d = lawn();
  paint(d, [[14, 20], [15, 20], [16, 20], [17, 20], [18, 20], [19, 20], [20, 20], [20, 19], [20, 18], [20, 17], [20, 16]]);
  const t = CP.climbTrunkAt(d, 17, 20);
  check(t.kind === 'wall', 'an L of bark with lawn inside its corner is a WALL: its path is its cells\' own faces');
  standOn(d, 'm-wall', 16, 21, 0, 16, 20);
  latch();
  hold('up', 4);
  const facesBefore = facing();
  const z0 = P.z;
  const r = hold('right', 60);  // facing north, right is east: along the south face toward the corner
  check(r.gap < 0.05 && Math.abs(P.z - z0) > 1.0, `along the wall's south face and round its outside corner, server and client together (gap ${r.gap.toFixed(3)} u; now at ${P.x.toFixed(2)}, ${P.z.toFixed(2)})`);
  check(facesBefore.off < 1e-6 && facing().off < 1e-6, '…squared to the face the whole way');
  // inside corner: from the inside of the L, going round it turns at the corner rather than stopping
  standOn(d, 'm-wall', 18, 19, 0, 18, 20);
  latch();
  hold('up', 4);
  const xin = P.x;
  const rin = hold('right', 30);  // facing south (into the wall's long arm), right is west... toward the corner is east
  const lin = hold('left', 60);
  check(rin.gap < 0.05 && lin.gap < 0.05 && Math.abs(P.x - xin) > 0.5 && P.z < W(18, 19).z, `at the INSIDE corner it turns onto the other arm (now at ${P.x.toFixed(2)}, ${P.z.toFixed(2)}), server and client together`);
}

// ---------------------------------------------------------------------------------------------
console.log('C — blocked by geometry, never through it');
{
  // The tutorial tree stands free now (B2 goes all the way round it), so what this block holds is
  // the other half: going round it, the body's centre never stands in the void past the root bank
  // (tx 43 on, and the corner at 42,10) or on the raised perch (42,13..14), on either hand.
  const d = D.generateZone('firsthollow', SEED);
  standOn(d, 'firsthollow', 41, 13, 1.5, 41, 12);
  latch();
  let inside = false;
  const bad = (c) => c.tx >= 43 || (c.tx === 42 && c.ty === 10) || (c.tx === 42 && (c.ty === 13 || c.ty === 14)) || !d.tiles[c.ty * d.W + c.tx];
  for (const dir of ['left', 'right']) for (let i = 0; i < 50; i++) { hold(dir, 1); if (bad(D.worldToTile(P.x, P.z))) inside = true; }
  check(!inside, 'never through it: going round the tutorial tree both ways, the body\'s centre never stands in the void, past the root bank or on the perch');
}
{
  // a trunk set into a wall: a one-cell trunk with void (a wall) on both its east and west, so its
  // north side is behind the wall line. Going round from the south stops at the wall on both hands.
  const d = lawn();
  paint(d, [[20, 20]]);
  for (let x = 10; x <= 30; x++) if (x !== 20) d.tiles[20 * 40 + x] = 0;
  standOn(d, 'm-set', 20, 21, 0, 20, 20);
  latch();
  hold('up', 6);
  for (const dir of ['left', 'right']) hold(dir, 40);
  const st = D.worldToTile(P.x, P.z);
  check(P.z > W(20, 20).z, `a trunk set into a wall never lets you round it to the wall's far side (still on the south side, z ${P.z.toFixed(2)} > ${W(20, 20).z})`);
  void st;
}
{
  // a deck across the body: a one-cell trunk with a deck at 3 on its east side. Going round at 2.4
  // (the deck's slab is across the body) is blocked; at 3.6 (above the slab) it is not.
  const d = lawn();
  paint(d, [[20, 20]]);
  d.bridges[20 * 40 + 21] = 3;
  standOn(d, 'm-deck', 20, 21, 0, 20, 20);
  latch();
  hold('up', 10);
  const e1 = P.elev;
  hold('right', 20);
  const blockedAt = P.x;
  check(blockedAt < 42.3, `at ${e1.toFixed(2)} a deck at 3 beside the trunk is across the body: going round stops at it (x ${blockedAt.toFixed(2)})`);
  // another trunk: a second one-cell trunk diagonal to the first blocks the way round
  const d2 = lawn();
  paint(d2, [[20, 20], [22, 20]]);
  standOn(d2, 'm-two', 20, 21, 0, 20, 20);
  latch();
  hold('up', 4);
  hold('right', 40);
  check(D.worldToTile(P.x, P.z).tx < 22 && CP.climbTrunkAt(d2, P.climbCol.tx, P.climbCol.ty).cells.length === 1, `another trunk a tile away stops it: it keeps its own trunk (${P.climbCol.tx},${P.climbCol.ty}) and never walks into the other`);
  // a higher tile: raised ground at 3 east of the trunk blocks going round low on the trunk
  const d3 = lawn();
  paint(d3, [[20, 20]]);
  d3.heights[20 * 40 + 21] = 3; d3.heights[19 * 40 + 21] = 3; d3.heights[21 * 40 + 21] = 3;
  standOn(d3, 'm-high', 20, 21, 0, 20, 20);
  latch();
  hold('up', 2);
  hold('right', 40);
  check(P.x < 42.3, `a higher tile beside the trunk stops it low on the trunk (x ${P.x.toFixed(2)})`);
}

// ---------------------------------------------------------------------------------------------
console.log('D — over the top by your own move: the lip, the pull-up, no teleport');
{
  const d = D.generateZone('firsthollow', SEED);
  P.char.quests = P.char.quests || {};
  standOn(d, 'firsthollow', 41, 13, 1.5, 41, 12);
  latch();
  const n0 = SOCK.msgs.length;
  // up to the edge and let go of the key: the hands hang there for free, for as long as you like
  hold('up', Math.ceil((4.5 - CP.LIP_HANG - 1.5) / 0.32));
  hold(0, 30);
  check(P.climbing && Math.abs(P.elev - (4.5 - CP.LIP_HANG)) < 1e-6, `the climb stops at the LIP, hands on the edge, LIP_HANG under the perch (${P.elev}); thirty ticks with no key down later it is still there`);
  check(!SOCK.msgs.slice(n0).some((m) => m.t === 'ev' && m.k === 'climb' && m.on === 0), '…nothing carried it onto the platform by itself');
  check(Math.abs(ME.y - P.elev) < 1e-6, `…and the client's prediction stops at the same lip (${ME.y})`);
  const lip = CM.lipOfMe(ME, d, 'firsthollow');
  check(!!lip && lip.kind === 'top' && Math.abs(lip.elev - 4.5) < 1e-6, `the client knows it is at the lip, for the cue: the perch at ${lip && lip.elev}`);
  // JUMP pulls it up, along a path both sides play
  const n1 = SOCK.msgs.length;
  game.handleClimb(P, 'jump');
  deliver(n1);
  const pullEv = SOCK.msgs.slice(n1).find((m) => m.t === 'ev' && m.k === 'climb' && Array.isArray(m.pull));
  check(!!pullEv && pullEv.pull[0] === r2(P.x) && pullEv.pull[2] === r2(P.elev) && Math.abs(pullEv.pull[5] - 4.5) < 1e-6, `jump at the lip starts the pull-up, its two ends on the wire (${pullEv && pullEv.pull.join(', ')})`);
  const worst = { server: 0, client: 0 };
  let pathGap = 0;
  for (let i = 0; i < 12 && P.climbing; i++) {
    const m0 = SOCK.msgs.length;
    const before = { x: P.x, z: P.z, e: P.elev };
    tick();
    worst.server = Math.max(worst.server, Math.hypot(P.x - before.x, P.z - before.z, P.elev - before.e));
    for (let f = 0; f < 6; f++) {
      const b = { x: ME.x, z: ME.z, y: ME.y };
      CM.predictClimb(ME, d, 'firsthollow', 0, 1 / 60, T - 100 + (f + 1) * (100 / 6));
      worst.client = Math.max(worst.client, Math.hypot(ME.x - b.x, ME.z - b.z, ME.y - b.y));
    }
    if (P.climbing) pathGap = Math.max(pathGap, Math.hypot(ME.x - P.x, ME.z - P.z, ME.y - P.elev));
    deliver(m0);
  }
  const land = SOCK.msgs.filter((m) => m.t === 'ev' && m.k === 'climb' && m.on === 0).pop();
  check(!P.climbing && Math.abs(P.elev - 4.5) < 1e-6 && D.worldToTile(P.x, P.z).tx === 42, `the pull-up ends standing on the perch (${D.worldToTile(P.x, P.z).tx},${D.worldToTile(P.x, P.z).ty} at ${P.elev})`);
  check(land && land.up === 1 && land.x === pullEv.pull[3] && land.z === pullEv.pull[4], '…exactly where the pull-up said it would land, so the client (already there) does not snap');
  check(worst.server <= 0.7 + 1e-9, `NO TELEPORT, server: the largest move in one tick of the top-out is ${worst.server.toFixed(3)} u, a walking squirrel's tick is 0.7`);
  check(worst.client <= 7 / 60 + 1e-9, `NO TELEPORT, client: the largest move in one frame of it is ${worst.client.toFixed(3)} u, a walking frame is ${(7 / 60).toFixed(3)}`);
  check(pathGap < 1e-6, `…and the two sides are on the same path at every tick (worst ${pathGap.toExponential(1)} u)`);
  // (the tutorial's perch beat, set on the server's own top-out in tickPull, is played end to end by
  // test/flows.js WP-3D (7) and test/tutorialwalk.mjs §7)
  // A FRESH up at the lip pulls up too; holding up through the arrival does not.
  standOn(d, 'firsthollow', 41, 13, 1.5, 41, 12);
  latch();
  hold('up', 20);
  hold(0, 1);
  const n2 = SOCK.msgs.length;
  game.handleClimb(P, 'up');
  check(SOCK.msgs.slice(n2).some((m) => m.t === 'ev' && m.k === 'climb' && Array.isArray(m.pull)), 'a FRESH press of up at the lip (released and pressed again) is the player\'s move too: it pulls up');
  for (let i = 0; i < 12 && P.climbing; i++) tick();
  // GOING ROUND PAST THE CORNER IS NOT A MOVE ONTO THE PERCH. The tutorial's perch stands off the
  // trunk's south-east CORNER (so the trunk can be gone round), which puts it behind a climber going
  // round, never toward it: at the lip, holding round past that corner keeps the climber on the bark,
  // every time (the anchor used to graze the perch at the exact corner, a coin toss of a pull).
  standOn(d, 'firsthollow', 41, 13, 1.5, 41, 12);
  latch();
  hold('up', 20);
  const n3 = SOCK.msgs.length;
  const swing = hold('right', 10);
  check(P.climbing && swing.moved > 2 && !SOCK.msgs.slice(n3).some((m) => m.t === 'ev' && m.k === 'climb' && Array.isArray(m.pull)),
    `at the lip, going round past the corner the perch stands off (right, from the south face) keeps the climber on the bark: a perch behind you is the lip's jump, not a push (${swing.moved.toFixed(2)} u round)`);
  // PUSHING TOWARD A PLATFORM BESIDE A FACE does step onto it: a one-cell trunk on a lawn with raised
  // ground level with its top against its east face. At the lip on the south face, going round east
  // carries the climber over that ground, and the pull-up starts by itself.
  const dp = lawn();
  paint(dp, [[20, 20]]);
  dp.heights[20 * 40 + 21] = 9;
  standOn(dp, 'm-face', 20, 21, 0, 20, 20);
  latch();
  hold('up', 40);
  check(P.climbing && Math.abs(P.elev - (9 - CP.LIP_HANG)) < 1e-6, `PREMISE: up stops at the lip of the column, under the ground beside it (${P.elev})`);
  const n4 = SOCK.msgs.length;
  hold('right', 10);
  check(SOCK.msgs.slice(n4).some((m) => m.t === 'ev' && m.k === 'climb' && Array.isArray(m.pull)), 'and at the lip, pushing round the trunk toward a platform beside its face (right, from the south face, east) pulls up onto it');
  for (let i = 0; i < 12 && P.climbing; i++) tick();
  check(!P.climbing && Math.abs(P.elev - 9) < 1e-6 && D.worldToTile(P.x, P.z).tx === 21, `…landing on it (${P.elev}, ${D.worldToTile(P.x, P.z).tx},${D.worldToTile(P.x, P.z).ty})`);
  // DOWN at the lip climbs back down.
  standOn(d, 'firsthollow', 41, 13, 1.5, 41, 12);
  latch();
  hold('up', 20);
  const lipE = P.elev;
  hold('down', 3);
  check(P.climbing && P.elev < lipE - 0.5, `down at the lip climbs back down (${lipE} to ${P.elev.toFixed(2)})`);
}
{
  // The same pull-up replaces v44's snaps: sliding down onto a branch, and jumping onto one beside you.
  const d = lawn();
  paint(d, [[20, 20]]);
  d.bridges[21 * 40 + 20] = 2.5;              // a branch at 2.5 over the south tile: under the climber
  d.bridges[20 * 40 + 21] = 4;                // a branch at 4 off the east face: beside the hands
  standOn(d, 'm-branch', 20, 21, 0, 20, 20);
  latch();
  hold('up', 30);
  check(Math.abs(P.elev - (2.5 - CP.LIP_HANG)) < 1e-6, `a branch over the climber's own tile is a lip too: up stops under it (${P.elev})`);
  const worst = { server: 0, client: 0 };
  game.handleClimb(P, 'jump');
  hold(0, 12, { worstMove: worst });
  check(!P.climbing && Math.abs(P.elev - 2.5) < 1e-6 && worst.server <= 0.7 + 1e-9, `jump pulls up onto it, largest tick ${worst.server.toFixed(2)} u`);
  // from the branch, latch again and climb past it; slide back down onto it: a step, not a snap
  latch();
  hold('up', 12);
  const w2 = { server: 0, client: 0 };
  hold('down', 30, { worstMove: w2 });
  check(!P.climbing && Math.abs(P.elev - 2.5) < 1e-6 && w2.server <= 0.7 + 1e-9, `sliding back down lands on the branch by a step (largest tick ${w2.server.toFixed(2)} u), not a snap to its middle`);
}

// ---------------------------------------------------------------------------------------------
console.log('E — the branch beside your hands is the one on your side');
{
  // a one-cell trunk with one branch at 3, off its NORTH face; the climber latches on the south
  const d = lawn();
  paint(d, [[20, 20]]);
  d.bridges[19 * 40 + 20] = 3;
  d.bridges[18 * 40 + 20] = 3;
  standOn(d, 'm-sides', 20, 21, 0, 20, 20);
  latch();
  const t = CP.climbTrunkAt(d, 20, 20);
  hold('up', 9);
  const col = D.climbColumnAt(d, 20, 20);
  const v44 = D.climbSideExit(d, 20, 20, col, P.x, P.z, 0, P.elev);
  check(!!v44 && D.worldToTile(v44.x, v44.z).ty === 19, `PROVEN-FAIL: v44's rule offered a branch from anywhere round a one-cell trunk: from the south face, the north branch, through the bark (${v44 && D.worldToTile(v44.x, v44.z).tx},${v44 && D.worldToTile(v44.x, v44.z).ty})`);
  const here = CP.climbSideStep(d, { x: P.x, z: P.z, rot: P.rot, elev: P.elev, tx: P.climbCol.tx, ty: P.climbCol.ty, from: 0 }, t);
  check(!here, 'now, from the south face, nothing is offered: the only branch is behind the trunk');
  // go round to the north and the north branch is the one
  let northSeen = null;
  for (let i = 0; i < 40 && !northSeen; i++) {
    hold('left', 1);
    const s = CP.climbSideStep(d, { x: P.x, z: P.z, rot: P.rot, elev: P.elev, tx: P.climbCol.tx, ty: P.climbCol.ty, from: 0 }, t);
    if (s && s.ty === 19) northSeen = s;
  }
  check(!!northSeen, 'after going round to the north face, the north branch is the one offered');
  game.handleClimb(P, 'jump');
  for (let i = 0; i < 12 && P.climbing; i++) tick();
  check(!P.climbing && D.worldToTile(P.x, P.z).ty === 19 && Math.abs(P.elev - 3) < 1e-6, `…and jump steps onto it there (${D.worldToTile(P.x, P.z).tx},${D.worldToTile(P.x, P.z).ty})`);
}

console.log(failed ? `\nCLIMB AROUND FAIL (${failed} failed, ${passed} passed)` : `\nCLIMB AROUND PASS (${passed})`);
process.exit(failed ? 1 : 0);
