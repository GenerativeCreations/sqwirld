
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem: () => {} }; // browser-only shim

const THREE = await import('../public/vendor/three/three.module.js');
const world = await import('../public/js/world.js');
const decor = await import('../public/js/decor.js');
const { STEP_MAX, TILE, tileToWorld } = await import('../shared/dungeon.js');
const { STARTER_TILE_TYPES } = await import('../shared/tiletypes.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ── The synthetic village ──────────────────────────────────────────────────────────────
// A flat 30 by 30 floor. Two small trees: a bark cell beside a 3 by 3 pad at 6 (north) and one
// beside a pad at 9 (south-east). A seven-cell rope run from the first pad rising 6 to 9 along
// x with the generator's own sag written into the data, and a flat five-cell rope run along z
// with NO sag in the data (the hand-laid case). A hut on each pad, one lantern string between
// the two trunk tops.
const W = 30, H = 30;
const T_BARK = 1;
function village({ rope = true, trees = true } = {}) {
  const d = {
    W, H,
    tiles: new Uint8Array(W * H).fill(1), heights: new Float32Array(W * H),
    bridges: new Float32Array(W * H).fill(-1), bridgeStyle: new Uint8Array(W * H),
    tileType: new Uint8Array(W * H),
    tileTypes: [{ id: T_BARK, ...STARTER_TILE_TYPES.find((t) => t.key === 'bark') }],
    rooms: [], spawn: { tx: 15, ty: 15 }, exits: [], pois: {},
  };
  const ix = (tx, ty) => ty * W + tx;
  const pad = (x0, y0, h) => { for (let ty = y0; ty < y0 + 3; ty++) for (let tx = x0; tx < x0 + 3; tx++) d.bridges[ix(tx, ty)] = h; };
  const bark = (tx, ty) => { d.tileType[ix(tx, ty)] = T_BARK; };
  // tree 1: trunk (8,6), pad (7..9, 7..9) at 6; tree 2: trunk (22,19), pad (19..21, 18..20) at 9
  pad(7, 7, 6); bark(8, 6);
  pad(19, 18, 9); bark(22, 19);
  if (rope) {
    // sloped run: (10,8) .. (16,8), 6 -> 9, the generator's sag in the data
    const n = 7, h0 = 6, h1 = 9, sag = world.ropeSagFor(n, h0, h1);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      d.bridges[ix(10 + i, 8)] = Math.round((h0 + (h1 - h0) * t - sag * Math.sin(Math.PI * t)) * 100) / 100;
      d.bridgeStyle[ix(10 + i, 8)] = 4;
    }
    // (16,8) is the run's last cell at 9; continue as a landing pad cell? no: keep it a rope cell.
    // flat run: (20,10) .. (20,14) at 6, no sag in the data
    for (let i = 0; i < 5; i++) { d.bridges[ix(20, 10 + i)] = 6; d.bridgeStyle[ix(20, 10 + i)] = 4; }
  }
  if (trees) {
    d.pois.climbTrees = [{ cx: 8, cy: 6, r: 1.2, h: 6 }, { cx: 22, cy: 19, r: 1.2, h: 9 }];
    d.pois.huts = [{ tx: 7, ty: 7, w: 2, h: 6, roof: 'pitched' }, { tx: 20, ty: 18, w: 2, h: 9, roof: 'cone' }];
    d.pois.lanternStrings = [{ ax: 8, ay: 6, ah: 12, bx: 22, by: 19, bh: 15 }];
  }
  return d;
}
const ropeCellsOf = (d) => {
  const out = [];
  for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) if (d.bridgeStyle[ty * W + tx] === 4) out.push([tx, ty, d.bridges[ty * W + tx]]);
  return out;
};
// buildZoneMeshes draws a canvas label sprite per exit, and there is no canvas under Node
// (gotcha: test/zonedress.mjs avoids the same trap). A shipped zone's portals are irrelevant to
// every geometry question below, so they are dropped rather than shimmed.
const noPortals = (d) => ({ ...d, exits: [] });
const finsOf = (built) => {
  const out = [];
  built.group.traverse((o) => { if (o.isMesh && o.userData && o.userData.trunkFin) out.push(o); });
  return out;
};
function build(d) {
  const scene = new THREE.Scene();
  const built = world.buildZoneMeshes(d, 'drey', scene);
  const kinds = new Map();
  built.group.traverse((o) => {
    if (!o.isMesh || !o.userData || !o.userData.village) return;
    const k = o.userData.village;
    if (!kinds.has(k)) kinds.set(k, []);
    kinds.get(k).push(o);
  });
  return { built, kinds };
}

// ── E1 · the rope bridge geometry builder ──────────────────────────────────────────────
console.log('\nE1: ropeBridgeLayout');
{
  const d = village();
  const lay = world.ropeBridgeLayout(d, ropeCellsOf(d));
  ok(lay.runs.length === 2, `two rope runs found (got ${lay.runs.length})`);
  const sloped = lay.runs.find((r) => r.h0 !== r.h1);
  const flat = lay.runs.find((r) => r.h0 === r.h1);
  ok(sloped && sloped.n === 7 && sloped.h0 === 6 && sloped.h1 === 9, 'the sloped run is seven cells, 6 to 9');
  ok(flat && flat.n === 5 && flat.h0 === 6, 'the flat run is five cells at 6');
  // heights follow the cells: the data already carries the curve, so the drawn plank IS the cell
  ok(sloped.sag === 0, `a run whose data carries its sag gets no extra visual dip (extra ${sloped.sag})`);
  ok(sloped.cells.every((c) => near(c.y, c.b)), 'sloped run: every drawn plank sits exactly at its cell\'s walkable height');
  ok(near(sloped.dataDip, world.ropeSagFor(7, 6, 9), 0.01), `the data dip is the generator's sag (${sloped.dataDip.toFixed(3)} vs ${world.ropeSagFor(7, 6, 9).toFixed(3)})`);
  // the flat run hangs: a visual dip, biggest at mid-span, zero at both ends
  ok(flat.sag > 0, `a flat run gets a visual sag (${flat.sag.toFixed(3)})`);
  ok(flat.sag <= world.ropeSagFor(5, 6, 6) + 1e-9, 'the visual sag never exceeds the plan\'s sag rule');
  ok(flat.sag <= world.ROPE_VISUAL_SAG_CAP + 1e-9, 'the visual sag never exceeds ROPE_VISUAL_SAG_CAP');
  ok(near(flat.cells[0].y, 6) && near(flat.cells[4].y, 6), 'flat run: both end planks sit at the walkable height');
  ok(flat.cells[2].y < flat.cells[1].y && flat.cells[1].y < flat.cells[0].y, 'flat run: the dip is deepest at mid-span');
  ok(flat.cells.every((c) => c.b === 6), 'flat run: the walkable heights are untouched (collision is the level\'s)');
  // the step invariant, sag on top of slope
  for (const run of lay.runs) {
    let worst = 0;
    for (let i = 1; i < run.n; i++) worst = Math.max(worst, Math.abs(run.cells[i].y - run.cells[i - 1].y));
    ok(worst <= STEP_MAX + 1e-9, `run ${run.h0}->${run.h1}: worst adjacent DRAWN step ${worst.toFixed(3)} <= STEP_MAX ${STEP_MAX}`);
  }
  // rails follow the planks, posts at both ends and every third cell
  const railY = (c) => c.y + world.ROPE_RAIL_H;
  ok(lay.ropes.every((r) => {
    const a = lay.cells.get(r.tx + ',' + r.ty);
    return near(r.y0, railY(a));
  }), 'every rope segment starts at its own cell\'s rail height');
  const slopedRopes = lay.ropes.filter((r) => r.ty === 8);
  ok(slopedRopes.length === 2 * 6, `sloped run: two rails per adjacent pair (${slopedRopes.length} segments for 6 pairs)`);
  ok(slopedRopes.filter((r) => r.y1 > r.y0).length === slopedRopes.length, 'sloped run: every rail segment climbs with the planks');
  const ends = [sloped.cells[0], sloped.cells[6], flat.cells[0], flat.cells[4]];
  ok(ends.every((c) => c.post), 'posts stand at both ends of every run');
  ok(lay.posts.filter((p) => p.tx === 10 && p.ty === 8).length === 2, 'a post pair per posted cell, one each side');
  ok(sloped.cells.filter((c) => c.post).length === 3, 'seven-cell run: posts at cells 0, 3 and 6 (both ends and every third cell)');
  // axis inference
  ok(sloped.cells.every((c) => c.axis === 'x') && flat.cells.every((c) => c.axis === 'z'), 'plank axis follows the run direction');
  ok(lay.ropes.filter((r) => r.ty === 8).every((r) => near(r.z0, r.z1) && !near(r.x0, r.x1)), 'sloped run rails run along x, offset across it');
}

console.log('\nE1: the bridge pass');
{
  const { built, kinds } = build(village());
  const rails = kinds.get('ropeRail') || [], posts = rails;
  ok(rails.length > 0 && rails.every((m) => m.count > 0) && rails.some((m) => m.userData.ropePosts > 0 && m.count > m.userData.ropePosts), `rope band groups draw rail posts and rope rails in one mesh (${rails.map((m) => m.userData.ropePosts + '+' + (m.count - m.userData.ropePosts)).join(', ')})`);
  ok(rails.every((m) => m.isInstancedMesh && m.instanceColor), 'the rope mesh is instanced, coloured per instance, not per-cell meshes');
  ok(rails.every((m) => built.bands.includes(m)), 'rope rails and posts ride `bands` (they fade with the deck they belong to)');
  ok(rails.every((m) => Number.isFinite(m.userData.bandHeight)), 'each carries the group\'s bandHeight');
  // the group at band 2 (heights 6..8.6) owns both runs' bodies: exactly one extra mesh for it
  const band2 = rails.filter((m) => m.userData.bandHeight === 6);
  ok(band2.length === 1, `the band-2 group gets exactly one extra instanced mesh (${band2.length})`);
  ok([...posts, ...rails].every((m) => !m.castShadow), 'rope rails cast no shadow (the map cannot resolve a 0.03 rope)');
  const { kinds: none } = build(village({ rope: false }));
  ok(!none.has('ropePost') && !none.has('ropeRail'), 'a zone with no rope cell builds no rope meshes at all (every shipped level)');
}

// ── E2 · the climbable trunk's body ────────────────────────────────────────────────────
console.log('\nE2: climbTrunkClusters (the footprint sweep)');
{
  const d = village();
  const cl = decor.climbTrunkClusters(d);
  ok(cl.length === 2, `two trunk clusters on the grid (got ${cl.length})`);
  const a = cl.find((c) => c.cx === 8), b = cl.find((c) => c.cx === 22);
  ok(a && near(a.cy, 6) && near(a.r, 0.5), 'a single bark cell is a cluster of footprint half-width 0.5 tiles (one cell wide)');
  ok(a && near(a.h, 6), `the column top is the pad it carries (${a && a.h})`);
  ok(b && near(b.h, 9), `the second trunk carries the 9 pad (${b && b.h})`);
  ok(a && near(a.ground, 0), 'the cluster remembers the ground its bole stands on');
  // the v3 case: a 2 by 2 bark block is ONE tree, not four, and its radius is the block's
  const v3 = village();
  for (const [tx, ty] of [[8, 6], [9, 6], [8, 5], [9, 5]]) v3.tileType[ty * 30 + tx] = 1;
  const cl3 = decor.climbTrunkClusters(v3);
  const big = cl3.find((c) => c.cx > 7 && c.cx < 10);
  ok(cl3.length === 2, `a 2 by 2 bark block floods to ONE cluster, not four (got ${cl3.length} clusters total)`);
  ok(big && near(big.cx, 8.5) && near(big.cy, 5.5), 'its centre is the block centroid, between the cells');
  ok(big && near(big.r, 1), 'its radius is the block half-width, 1.0 tiles, so the bole meets a ring that hugs at Chebyshev 1');
}

console.log('\nE2: the climbTree record and its body');
{
  const d = village();
  const recs = decor.extractDecor(d, 'drey');
  const trees = recs.filter((r) => r.type === 'climbTree');
  ok(trees.length === 2, `two climbTree records from the tile sweep (got ${trees.length})`);
  ok(trees.some((r) => r.cx === 8 && near(r.h, 6)) && trees.some((r) => r.cx === 22 && near(r.h, 9)), 'each record carries its trunk centre and the platform height it holds');
  ok(trees.every((r) => Math.hypot(r.leanX, r.leanZ) > 0.5), 'a one-sided platform gives the canopy a direction to lean away from');
  // the POI list is not a second source of truth: the count is the same without it
  const bare = village();
  delete bare.pois.climbTrees;
  ok(decor.extractDecor(bare, 'drey').filter((r) => r.type === 'climbTree').length === 2, 'the sweep, not pois.climbTrees, is what emits the bodies');
  // the body itself
  const body = decor.DECOR_BUILDERS.climbTree(trees[0]);
  const meshes = [];
  body.traverse((o) => { if (o.isMesh) meshes.push(o); });
  ok(meshes.length === 4, `a trunk and three canopy puffs (${meshes.length} meshes)`);
  const trunk = meshes[0], leaves = meshes.slice(1);
  const rr = trees[0].r * TILE;
  ok(trunk.geometry.parameters.radiusBottom <= rr + 1e-9 && trunk.geometry.parameters.radiusTop <= rr + 1e-9,
    'the bole never exceeds the footprint radius, so it cannot poke through the ring that hugs it');
  ok(near(trunk.position.y - trunk.geometry.parameters.height / 2, trees[0].ground, 1e-6), 'the bole starts at the ground the cluster stands on');
  ok(trunk.position.y + trunk.geometry.parameters.height / 2 > trees[0].h + 6, 'and carries on well above the platform it holds');
  const lowestLeaf = Math.min(...leaves.map((m) => m.position.y - m.geometry.parameters.radius));
  ok(lowestLeaf >= trees[0].h + 4.19, `the lowest leaf clears the top platform by over four units (${lowestLeaf.toFixed(2)} against pad ${trees[0].h})`);
  ok(new Set(leaves.map((m) => m.material.color.getHex())).size === 2, 'two leaf shades, so two merged buckets and not three');
  ok(leaves.every((m) => m.material.flatShading), 'flat-shaded leaves, like every other canopy in the town');
}

console.log('\nE2: the merge path');
{
  const { built, kinds } = build(village());
  const bodies = kinds.get('climbTree') || [];
  ok(bodies.length === 1 && bodies.every((m) => m.material.vertexColors && !m.material.flatShading), `the two tree bodies merge to one mesh: bark and leaves, colours per vertex, the leaves' facets baked into their normals (${bodies.length})`);
  ok(bodies.every((m) => !m.isInstancedMesh), 'merged, not instanced per record, and not a Group per record');
  ok(bodies.every((m) => !built.bands.includes(m)), 'tree bodies are NOT in `bands`: the band fade must not dissolve the tree you are standing in');
  ok(bodies.every((m) => m.castShadow), 'the canopy shadow web on the floor is most of the arrival frame, so they cast');
  const plain = village({ trees: false, rope: false });
  plain.tileType.fill(0);   // no bark anywhere: the shape of every shipped level today
  const { kinds: none } = build(plain);
  ok(!none.has('climbTree'), 'a level with no climbable cell builds no tree body (every shipped level)');
}

console.log('\nE2: the corner-tree exclusion');
{
  const d = village();
  const cl = decor.climbTrunkClusters(d);
  ok(decor.cornerTreeExcluded(d, 8, 7, cl), 'the deck corner right beside a trunk is excluded');
  ok(decor.cornerTreeExcluded(d, 7, 7, cl) && decor.cornerTreeExcluded(d, 20, 18, cl), 'so is a cell inside a hut footprint');
  ok(decor.cornerTreeExcluded(d, 2, 27, cl), 'a corner far from every trunk and hut is excluded too, because it is standable ground');
  const carved = { ...d, tiles: d.tiles.slice(), bridges: d.bridges.slice() };
  carved.tiles[27 * W + 2] = 0;
  ok(!decor.cornerTreeExcluded(carved, 2, 27, cl), '...and the same cell with no walkable layer at all is left alone');
  d.pois.trunk = { cx: 15, cy: 25, r: 4 };
  ok(decor.cornerTreeExcluded(d, 17, 26, cl), 'and the great trunks keep their own clearance');
}

console.log('\nE2: the shipped Drey is the village, and nothing else moves');
{
  const { generateZone } = await import('../shared/dungeon.js');
  const drey = generateZone('drey', 12345);
  const recs = decor.extractDecor(drey, 'drey');
  const countOf = (kind) => recs.filter((r) => r.type === kind).length;
  ok(drey.pois.climbTrees.length === 7 && drey.pois.huts.length === 10 && drey.pois.lanternStrings.length === 7,
    `(precondition) the shipped Drey authors 7 trunks, 10 huts and 7 lantern strings (got ${drey.pois.climbTrees.length}/${drey.pois.huts.length}/${drey.pois.lanternStrings.length})`);
  ok(countOf('climbTree') === 5,
    `five climbTree bodies: one per THICK trunk, with the two great: true records skipped because pois.trunk and pois.trunk2 already give them bodies (got ${countOf('climbTree')})`);
  ok(countOf('hut') === 10, `one hut record per authored hut (got ${countOf('hut')})`);
  ok(countOf('lanternString') === 7, `one lanternString record per authored string (got ${countOf('lanternString')})`);
  ok(decor.climbTrunkClusters(drey).length === 16,
    `the seven trunks plus the climbable canopy trunks cluster, which is what puts the Drey inside test/flows.js's REDRESS_CLIMB_ZONES (got ${decor.climbTrunkClusters(drey).length})`);

  for (const zoneId of ['roost', 'oakheart']) {
    const d = generateZone(zoneId, 12345);
    const r = decor.extractDecor(d, zoneId);
    for (const kind of ['climbTree', 'hut', 'lanternString']) {
      ok(r.filter((x) => x.type === kind).length === 0, `${zoneId} emits no ${kind} record: no poi, no record`);
    }
    ok(decor.climbTrunkClusters(d).length === 0, `${zoneId} carries no climbable trunk: no poi, no bark`);
  }
}

// ── E3 · the framing ring reads its radius from the level ──────────────────────────────
console.log('\nE3: the framing ring');
{
  const ringOf = (plazaR) => {
    const d = village();
    d.pois.trunk = { cx: 15, cy: 15, r: 4 };
    if (plazaR != null) d.pois.plazaR = plazaR;
    const tw = tileToWorld(15, 15);
    return decor.extractDecor(d, 'drey').filter((r) => r.type === 'framingTree')
      .map((r) => Math.hypot(r.x - tw.x, r.z - tw.z) / TILE);
  };
  const shipped = ringOf(null);
  ok(shipped.length === 12, `twelve framing trees, unchanged by E3 (${shipped.length})`);
  ok(near(Math.min(...shipped), 35, 1e-9), `without plazaR the ring is the shipped 35 tiles (${Math.min(...shipped)})`);
  ok(near(Math.max(...shipped), 41, 1e-9), 'and the jitter still runs 0 to 6 tiles outward from it');
  const big = ringOf(44);
  ok(near(Math.min(...big), 44, 1e-9), `with plazaR 44 the ring stands at the plaza rim, 44 tiles (${Math.min(...big)})`);
  ok(near(Math.max(...big), 50, 1e-9), 'and its outermost tree lands at 50, two tiles inside a 104 grid');
  // the fallback bush spiral scales with it, so a town does not get a huddle in its middle
  const bushes = (plazaR) => {
    const d = village();
    d.pois.trunk = { cx: 15, cy: 15, r: 4 };
    if (plazaR != null) d.pois.plazaR = plazaR;
    const tw = tileToWorld(15, 15);
    return decor.extractDecor(d, 'drey').filter((r) => r.type === 'plazaBush')
      .map((r) => Math.hypot(r.x - tw.x, r.z - tw.z));
  };
  ok(near(Math.min(...bushes(null)), 32, 1e-9), 'the fallback bush spiral starts at the shipped 32 world units');
  ok(near(Math.min(...bushes(44)), 32 * (44 / 35), 1e-9), 'and scales with the plaza, not with nothing');
}

// ── E4 · the hut, E4b · the lantern string, E6a · what must not fade ───────────────────
console.log('\nE4: the hut record and its body');
{
  const d = village();
  const huts = decor.extractDecor(d, 'drey').filter((r) => r.type === 'hut');
  ok(huts.length === 2, `two hut records (got ${huts.length})`);
  ok(huts[0].roof === 'pitched' && huts[1].roof === 'cone', 'each keeps the roof the level authored');
  // hut 1 is (7..8, 7..8) on a 3 by 3 pad at 6: north is the bark cell and the floor, west is
  // the floor, east and south are pad. n, e, s, w order makes it east.
  ok(huts[0].face === 'e', `the door faces the side the pad walks on (${huts[0].face})`);
  ok(decor.hutDoorFace(d, { tx: 2, ty: 26, w: 2, h: 6 }) === 's', 'a hut with no walkable side at its height still gets a door rather than none');
  const body = decor.DECOR_BUILDERS.hut(huts[0]);
  const meshes = [];
  body.traverse((o) => { if (o.isMesh) meshes.push(o); });
  ok(meshes.length === 4, `walls, roof, door and one window (${meshes.length} meshes)`);
  const [walls, roof, door, win] = meshes;
  ok(near(walls.position.y - walls.geometry.parameters.height / 2, 6), 'the walls stand ON the pad, not in it');
  ok(roof.material.color.getHex() === door.material.color.getHex(), 'the door takes the roof colour, so trim costs no second bucket');
  ok(win.material.isMeshBasicMaterial && win.material.color.getHex() === 0xffd06a, 'the window is an unlit warm quad');
  box: {
    const b = new THREE.Box3().setFromObject(body);
    ok(b.max.y - 6 <= 3.8 && b.max.y - 6 >= 3.5, `the hut stands 3.7 units over its pad, which is what the canopy clearance assumes (${(b.max.y - 6).toFixed(2)})`);
    break box;
  }
  // the door and the window are on different faces: you read a lit hut side-on
  ok(Math.abs(door.position.x - win.position.x) > 0.5 || Math.abs(door.position.z - win.position.z) > 0.5, 'the window is not on the door face');
}

console.log('\nE4b: the lantern string');
{
  const d = village();
  const strings = decor.extractDecor(d, 'drey').filter((r) => r.type === 'lanternString');
  ok(strings.length === 1, `one lantern string record (got ${strings.length})`);
  ok(strings[0].ah === 12 && strings[0].bh === 15, 'it keeps the authored trunk tops');
  const noH = village();
  noH.pois.lanternStrings = [{ ax: 8, ay: 6, bx: 22, by: 19 }];
  const fell = decor.extractDecor(noH, 'drey').filter((r) => r.type === 'lanternString')[0];
  ok(fell.ah === 11 && fell.bh === 14, `with no authored height it hangs off the trunk tops plus five (${fell.ah}, ${fell.bh})`);
  const body = decor.DECOR_BUILDERS.lanternString(strings[0]);
  const meshes = [];
  body.traverse((o) => { if (o.isMesh) meshes.push(o); });
  ok(meshes.length === 12, `eight cord runs and four lanterns (${meshes.length} meshes)`);
  const lamps = meshes.filter((m) => m.material.isMeshBasicMaterial);
  ok(lamps.length === 4, 'four lanterns');
  ok(lamps.every((m) => m.material.color.getHex() === 0xffd06a), 'lit the same warm colour as a hut window, so they share its bucket');
  // the cord dips, and it dips below the straight chord between the two ends
  const cord = meshes.filter((m) => !m.material.isMeshBasicMaterial);
  const mid = cord[4].position.y;
  ok(mid < (12 + 15) / 2, `the cord hangs below the chord between the two tops (${mid.toFixed(2)} under ${(13.5).toFixed(2)})`);
}

console.log('\nE4/E6a: the merged buckets, and what is not in `bands`');
{
  const { built, kinds } = build(village());
  const perKind = [...kinds.entries()].map(([k, v]) => `${k} ${v.length}`).sort().join(', ');
  ok(kinds.has('hut') && kinds.has('lanternString'), `the village kinds reach the scene merged: ${perKind}`);
  ok((kinds.get('hut') || []).length === 1, `a hut is one lit bucket, walls and timber in their colours per vertex (${(kinds.get('hut') || []).length})`);
  ok((kinds.get('lanternString') || []).length === 1, `a string is one lit bucket, the cord (${(kinds.get('lanternString') || []).length})`);
  ok((kinds.get('villageLight') || []).length === 1, 'and every warm light in the town, windows and lanterns alike, is ONE bucket');
  const VILLAGE = ['climbTree', 'hut', 'lanternString', 'villageLight'];
  const village9 = [...kinds.entries()].filter(([k]) => VILLAGE.includes(k)).flatMap(([, v]) => v);
  ok(village9.length === 4, `four merged village meshes for two trees, two huts and one string (${village9.length}): one a kind, so a stray per-colour or per-shading bucket fails by name`);
  // E6a: the emissive buckets are never in `bands`, so the band fade cannot dissolve them
  const unlit = village9.filter((m) => m.material.isMeshBasicMaterial);
  ok(unlit.length === 1, `one unlit bucket in the village: every warm light in it (${unlit.length})`);
  ok(unlit.every((m) => !built.bands.includes(m)), 'E6a: no lit window or lantern is in `bands`, so the band fade can never dissolve it');
  ok(unlit.every((m) => !m.castShadow), 'and an emissive bucket casts no shadow');
  ok(village9.every((m) => !built.bands.includes(m)), 'no village mesh at all rides `bands`');
}

// ── E5 · the buttressed Elderwood trunk on the Great Oak ───────────────────────────────
console.log('\nE5: the Drey joins the buttressed trunk pass');
{
  const { generateZone } = await import('../shared/dungeon.js');
  const drey = generateZone('drey', 810502026);
  const recs = decor.extractDecor(drey, 'drey');
  const greats = recs.filter((r) => r.type === 'greatTree');
  ok(greats.length === 1, `only ONE plain greatTree record is left in the Drey (${greats.length})`);
  ok(greats[0].cx === drey.pois.trunk2.cx && greats[0].cy === drey.pois.trunk2.cy, 'and it is the Lookout Oak, not the Great Oak the buttressed pass now draws');
  ok(recs.filter((r) => r.type === 'treeDoor').length === drey.exits.filter((e) => e.to === 'oakheart' || e.to === 'roost').length, 'one tree door for every way into the two great oaks, where the exit is');
  const scene = new THREE.Scene();
  const built = world.buildZoneMeshes(noPortals(drey), 'drey', scene);
  ok(built.boleFade && built.boleFade.profile.length === 96,
    `the Drey now hands out a boleFade with the full 96-sector lathe profile (${built.boleFade && built.boleFade.profile.length})`);
  ok(built.boleFade.top > 90, `the bole leaves the world upward rather than growing a crown (top ${Math.round(built.boleFade.top)})`);
  // THE GOTCHA THIS TEST EXISTS FOR: the Roothold's fin profile would drive a spear through the
  // Oak's own spiral walkway. This reads the DRAWN vertices of the merged root mass rather than
  // a fin's transform, so it pins what the player actually sees rather than what was intended.
  const roots = finsOf(built);
  ok(roots.length === 1, `the Drey's whole root mass is ONE merged mesh (${roots.length}), where an Elderwood tier draws twenty-six`);
  const tw = tileToWorld(drey.pois.trunk.cx, drey.pois.trunk.cy);
  const pos = roots[0].geometry.attributes.position;
  let worstOver = -Infinity, sampled = 0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const rad = Math.hypot(x - tw.x, z - tw.z) / TILE;
    if (rad < 5.0 || rad > 7.2) continue;            // the Oak's spiral annulus, 5.3 to 6.8 tiles
    sampled++;
    worstOver = Math.max(worstOver, y - 5.5);        // the spiral's lowest tread, less a margin
  }
  ok(sampled > 0, `the root mass does cross the spiral's radius band (${sampled} vertices in it), so the clearance below is a real measurement`);
  ok(worstOver < 0, `and no part of it reaches the spiral's lowest tread: the worst crossing sits ${(-worstOver).toFixed(2)} units under it`);
  // the bole itself is what the spiral wraps, so its own bark must stay inside the annulus
  ok(Math.max(...built.boleFade.profile) < 5.3, `the bole's widest sector (${Math.max(...built.boleFade.profile).toFixed(2)} tiles) stays inside the spiral's 5.3`);
}

console.log('\nE5: Elderwood and the Bough Market keep the flare they were tuned with');
{
  const { generateZone } = await import('../shared/dungeon.js');
  {
    const d = generateZone('elderwood1', 810502026), roots = d.pois.ways.filter((w) => w.a === 'root' && w.z === 'bole');
    ok(roots.length >= 4 && roots.every((w) => w.p[0][2] <= 0.5 && w.p.at(-1)[2] > 3), `elderwood1: its flare is ${roots.length} great roots, each from the ground up to the bark`);
    ok(finsOf(world.buildZoneMeshes(noPortals(d), 'elderwood1', new THREE.Scene())).length === 0, 'elderwood1: and no drawn-on fin stands beside them');
  }
  for (const zone of ['boughmarket']) {
    const d = generateZone(zone, 810502026);
    const built = world.buildZoneMeshes(noPortals(d), zone, new THREE.Scene());
    const fins = finsOf(built);
    ok(fins.length === 7, `${zone}: still seven fins`);
    const tops = fins.map((f) => { f.geometry.computeBoundingBox(); return f.position.y + f.geometry.boundingBox.max.y; })   /* a bent root now, not a cone */;
    ok(Math.max(...tops) > 8, `${zone}: they still leave the bark high overhead (${Math.max(...tops).toFixed(1)}), which the Drey's root profile deliberately does not`);
  }
}

console.log('\nA floor below ground level still lies under your paws');
{
  const { generateZone, hasFloorGeometry, heightAt, worldToTile: w2t } = await import('../shared/dungeon.js');
  const d = generateZone('boughmarket', 810502026), built = world.buildZoneMeshes(noPortals(d), 'boughmarket', new THREE.Scene());
  const M = new THREE.Matrix4(), box = new THREE.Box3(); let low = 0, stands = 0;
  built.group.traverse((o) => {
    if (!o.isInstancedMesh || o.geometry.type !== 'BoxGeometry' || o.geometry.parameters.width !== TILE) return;
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, M); const { tx, ty } = w2t(M.elements[12], M.elements[14]); if (!hasFloorGeometry(d, tx, ty) || heightAt(d, tx, ty) >= -0.3) continue;
      box.setFromBufferAttribute(o.geometry.attributes.position).applyMatrix4(M); low++; if (box.max.y > heightAt(d, tx, ty) + 0.3) stands++;
    }
  });
  ok(low > 50 && stands === 0, `the Boughmarket's lower room: ${low} floor blocks, ${stands} of them standing up out of the floor`);
}

// ── E6 · what must not fade, and what now does ─────────────────────────────────────────
console.log('\nE6b: a great tree\'s crown dissolves for a player standing in it');
{
  const { generateZone, tileToWorld: t2w } = await import('../shared/dungeon.js');
  const drey = generateZone('drey', 810502026);
  const built = world.buildZoneMeshes(noPortals(drey), 'drey', new THREE.Scene());
  ok(built.canopyFade.length === 2, `two crowns to fade in the Drey: the Lookout Oak's and the forest's merged leaf layer (${built.canopyFade.length})`);
  const withR = built.canopyFade.filter((c) => Number.isFinite(c.r));
  ok(withR.length === 1, `and exactly one of them is a great tree's own crown, with its own radius (${withR.length})`);
  const cp = withR[0];
  ok(cp.meshes.length === 1 && cp.meshes[0].material.vertexColors, `its five leaf spheres, one mesh with their colours per vertex (Lane O) (${cp.meshes.length})`);
  ok(cp.meshes.every((m) => m.material.transparent), 'their material is transparent, or a lerped opacity would do nothing');
  const t2 = drey.pois.trunk2;
  ok(near(cp.r, t2.r * TILE + world.CANOPY_FADE_MARGIN), `the radius is the trunk plus the plan's margin (${cp.r})`);
  const c = t2w(t2.cx, t2.cy);
  const opacity = () => cp.meshes[0].material.opacity;
  // standing on the perch at 12, inside the crown: it dissolves
  for (let i = 0; i < 80; i++) world.updateBoleFade(built, c.x + 60, c.z + 60, c.x + 1, c.z + 1, 12);
  ok(opacity() < world.BOLE_FADE_OPACITY + 0.02, `up on the perch the crown dissolves to the band-fade value (${opacity().toFixed(3)})`);
  // …and comes back when you walk out from under it
  for (let i = 0; i < 80; i++) world.updateBoleFade(built, c.x + 60, c.z + 60, c.x + 40, c.z + 40, 12);
  ok(opacity() > 0.98, `step off the tree and it comes back (${opacity().toFixed(3)})`);
  // on the lawn UNDER it, it stays: a tree seen from the ground is a tree
  for (let i = 0; i < 80; i++) world.updateBoleFade(built, c.x + 60, c.z + 60, c.x + 1, c.z + 1, 0);
  ok(opacity() > 0.98, `standing on the lawn beneath it, the crown stays solid (${opacity().toFixed(3)})`);
  // the shipped signature still works: no playerY, and the height comes off the level itself.
  // Stand on a real tile of the Lookout's perch rather than inside the trunk, which is solid.
  const { topHeightAt: topAt } = await import('../shared/dungeon.js');
  let perch = null;
  for (let ty = 0; ty < drey.H && !perch; ty++) for (let tx = 0; tx < drey.W; tx++) {
    const w = t2w(tx, ty);
    if (Math.hypot(w.x - c.x, w.z - c.z) >= cp.r) continue;
    if (topAt(drey, tx, ty) > 6) { perch = w; break; }
  }
  ok(!!perch, 'the Lookout Oak has a deck you can stand on inside its own crown, which is the whole problem');
  for (let i = 0; i < 80; i++) world.updateBoleFade(built, c.x + 60, c.z + 60, perch.x, perch.z);
  ok(opacity() < world.BOLE_FADE_OPACITY + 0.02, `and with no playerY at all it reads that standing height off the level (${opacity().toFixed(3)})`);
  // a zone with no great tree neither crashes nor keeps a list
  const hollow = generateZone('firsthollow', 810502026);
  const hb = world.buildZoneMeshes(noPortals(hollow), 'firsthollow', new THREE.Scene());
  // The tutorial's climb tree wears a crown (zone-walls Lane B) and joins the canopy dissolve as a
  // CROWNS entry; what a zone with no great tree must not carry is a great tree's single-centre one.
  ok(hb.canopyFade.every((cp) => Array.isArray(cp.crowns)) && hb.canopyFade.reduce((n, cp) => n + cp.crowns.length, 0) === 3,
    `a zone with no great tree carries no great-tree entry: only the tutorial climb tree's three crown puffs (${hb.canopyFade.map((cp) => (cp.crowns ? cp.crowns.length + ' crowns' : 'centre')).join(', ')})`);
  world.updateBoleFade(hb, 0, 0, 0, 0);
  ok(true, 'and updateBoleFade on it is a no-op rather than a throw');
}

console.log('\nE6a: the whole must-not-fade list, stated once');
{
  const { built, kinds } = build(village());
  const inBands = new Set(built.bands);
  const mustNotFade = [];
  built.group.traverse((o) => { if (o.isMesh && o.userData && o.userData.village) mustNotFade.push(o); });
  const lights = mustNotFade.filter((m) => m.material.isMeshBasicMaterial && !m.isInstancedMesh);
  const bodies = mustNotFade.filter((m) => (m.userData.village === 'climbTree' || m.userData.village === 'hut'));
  ok(lights.length >= 1 && lights.every((m) => !inBands.has(m)), 'lit hut windows and lanterns: never in `bands`');
  ok(bodies.length >= 1 && bodies.every((m) => !inBands.has(m)), 'tree bodies and hut walls: never in `bands`');
  const ropes = mustNotFade.filter((m) => m.userData.village === 'ropePost' || m.userData.village === 'ropeRail');
  ok(ropes.length >= 1 && ropes.every((m) => inBands.has(m)), 'and the rope rails DO fade, because they belong to the deck they carry');
}

// ═══════════════════════════════════════════════════════════════════════════════════════
// THE CANOPY TREES — the forest the town is built inside
// ═══════════════════════════════════════════════════════════════════════════════════════
// The owner asked for "a bunch of big trees in town so it looks like a forest canopy... trees of
// various heights by large thicknesses". `pois.canopyTrees` is the contract between the renderer
// (this lane) and the lane that will place them in the level. Everything below is stated against
// a SYNTHETIC list rather than a shipped level, because the level does not exist yet and the
// contract is precisely what the two lanes have to agree on before it does.

// The world-space box of a built tree's CROWN only (the canopy-tagged meshes), so the clearance
// and the crown top are read off the drawn vertices rather than off the numbers that made them.
const crownBox = (body) => {
  const b = new THREE.Box3();
  body.traverse((o) => { if (o.isMesh && o.userData && o.userData.canopy && !o.userData.canopyTuft) b.expandByObject(o); });
  return b;
};
// The LIMB tufts, which ride the same leaf buckets and the same dissolve but are not part of the
// crown the fade tests against: a tuft is a small ball on the end of a stick, never a lid.
const tuftsOf = (body) => {
  const out = [];
  body.traverse((o) => { if (o.isMesh && o.userData && o.userData.canopyTuft) out.push(o); });
  return out;
};
const triCount = (o) => {
  let t = 0;
  o.traverse((n) => { if (n.isMesh && n.geometry) t += (n.geometry.index ? n.geometry.index.count : n.geometry.attributes.position.count) / 3; });
  return t;
};

console.log('\ncanopy trees: the contract, and the absent list');
{
  const before = decor.extractDecor(village(), 'drey');
  ok(!before.some((r) => r.type === 'canopyTree'), 'no `pois.canopyTrees` draws no canopy tree at all');
  const empty = village(); empty.pois.canopyTrees = [];
  ok(JSON.stringify(decor.extractDecor(empty, 'drey')) === JSON.stringify(before),
    'an EMPTY list emits the identical record set, so a zone that does not declare one is untouched');
  const authored = [{ tx: 4, ty: 4, r: 1, h: 9 }, { tx: 26, ty: 4, r: 2, h: 17 }, { tx: 4, ty: 26, r: 3, h: 26 }];
  const d = village(); d.pois.canopyTrees = authored;
  const recs = decor.extractDecor(d, 'drey').filter((r) => r.type === 'canopyTree');
  ok(recs.length === 3, `one record per entry (${recs.length})`);
  ok(recs.every((r, i) => r.tx === authored[i].tx && r.ty === authored[i].ty && r.r === authored[i].r && r.h === authored[i].h),
    'and each carries the authored tx, ty, r and h through unchanged: the entry IS the truth, nothing is derived from the tiles');
  const away = village(); away.pois.canopyTrees = [{ tx: 10, ty: 20, r: 2, h: 15 }];
  ok(decor.extractDecor(away, 'a-wood-outside-town').filter((r) => r.type === 'canopyTree').length === 1,
    'the list is read in ANY zone, so a wood outside the Drey needs no special case');
  // Since the zone-walls Lane B pass a climbable column gets a body in EVERY zone, so the two bark
  // cells here are two wild climb trees outside the town; the village kinds stay the Drey's alone.
  const awayRecs = decor.extractDecor(village(), 'a-wood-outside-town');
  ok(awayRecs.filter((r) => r.type !== 'climbTree').length === 0 && awayRecs.filter((r) => r.style === 'wild').length === 2,
    `and a zone with no list emits nothing but the climb bodies its bark calls for: no hut, no lantern string (${awayRecs.map((r) => r.type + '/' + (r.style || '-')).join(', ')})`);
  // out-of-range values are clamped rather than refused, so no level can break the rules below
  const wild = decor.canopyTreeShape({ tx: 5, ty: 5, r: 9, h: 400 });
  const top = decor.canopyTreeShape({ tx: 5, ty: 5, r: 3, h: 26 });
  ok(wild.r === top.r && wild.h === top.h, 'an entry past the top of the range is clamped to 3.0 and 26, not refused');
  const tiny = decor.canopyTreeShape({ tx: 5, ty: 5, r: 0.1, h: 1 });
  const bot = decor.canopyTreeShape({ tx: 5, ty: 5, r: 1, h: 9 });
  ok(tiny.r === bot.r && tiny.h === bot.h, 'and one under the bottom is clamped to 1.0 and 9');
}

console.log('\ncanopy trees: a climbable canopy trunk is ONE tree, not two');
{
  // The placing lane makes a canopy tree's footprint solid non-walkable ground, and the natural
  // way to make ground solid AND climbable is the bark tile type: it is what the town's own
  // trunks use, and it is what lets a squirrel climb the trunk and mantle onto a walkable bough.
  // Bark is also what climbTrunkClusters sweeps for, so without a rule the same trunk is drawn
  // twice, a canopy tree's bole with a climbTree's thinner bole and canopy standing inside it.
  const d = village();
  d.pois.canopyTrees = [{ tx: 15, ty: 12, r: 2, h: 18 }];
  for (let ty = 11; ty <= 13; ty++) for (let tx = 14; tx <= 16; tx++) d.tileType[ty * 30 + tx] = T_BARK;
  const clusters = decor.climbTrunkClusters(d);
  const recs = decor.extractDecor(d, 'drey');
  const kinds = (k) => recs.filter((r) => r.type === k).length;
  ok(clusters.length === 3, `the bark still clusters, so the climb and the latch are untouched (${clusters.length}: the village's two trunks and the canopy tree's own footprint)`);
  ok(kinds('canopyTree') === 1, 'the canopy tree draws its one body');
  ok(kinds('climbTree') === 2, `and no climbTree body is drawn inside it: still just the village's two (${kinds('climbTree')})`);
  ok(decor.canopyCovers(d.pois, 15, 12) && !decor.canopyCovers(d.pois, 22, 19),
    'the rule is the footprint plus a tile, so a climbable trunk elsewhere in town keeps its own body');
}

console.log('\ncanopy trees: the shape holds across the WHOLE declared range');
{
  // Swept over the whole contract, on a spread of tiles, so every claim is about the range and
  // not about one lucky hash. The clearance is E6's construction half: a merged bucket cannot
  // ride `bands`, so a crown that closed over the street would close over it permanently.
  let worstLeaf = Infinity, worstTopMiss = 0, thinnestHat = Infinity, worstSpill = -Infinity;
  const tri = { 1: [Infinity, 0], 2: [Infinity, 0], 3: [Infinity, 0] };
  for (const r of [1.0, 1.5, 2.0, 2.5, 3.0]) {
    for (const h of [9, 12, 15, 18, 22, 26]) {
      for (let tx = 3; tx < 27; tx++) {
        const rec = { type: 'canopyTree', tx, ty: 3 + ((tx * 7) % 24), r, h };
        const s = decor.canopyTreeShape(rec);
        const box = crownBox(decor.DECOR_BUILDERS.canopyTree(rec));
        worstLeaf = Math.min(worstLeaf, box.min.y);
        worstTopMiss = Math.max(worstTopMiss, Math.abs(box.max.y - h));
        thinnestHat = Math.min(thinnestHat, s.cr / s.rr);
        // the drawn crown never spills outside the plan circle the fade is going to test
        worstSpill = Math.max(worstSpill,
          Math.max(box.max.x - (s.cx + s.cr), (s.cx - s.cr) - box.min.x, box.max.z - (s.cz + s.cr), (s.cz - s.cr) - box.min.z));
        if (tri[r]) {
          const t = triCount(decor.DECOR_BUILDERS.canopyTree(rec));
          tri[r][0] = Math.min(tri[r][0], t); tri[r][1] = Math.max(tri[r][1], t);
        }
      }
    }
  }
  ok(worstTopMiss < 1e-6, `h means the TOP of the canopy, where the drawn crown's highest leaf lands everywhere (worst miss ${worstTopMiss.toExponential(1)})`);
  ok(worstLeaf >= 3.8 - 1e-6, `and its lowest leaf never comes below a hut's own ridge height (${worstLeaf.toFixed(2)}), so a crown cannot close over the street`);
  ok(thinnestHat > 1, `no tree wears a small hat: the crown is wider than the bole at every r and h (thinnest ${thinnestHat.toFixed(2)}x)`);
  ok(worstSpill < 1e-6, `and no puff spills outside the crown radius the fade tests against (worst ${worstSpill.toExponential(1)})`);
  ok(tri[1][0] === 528 && tri[1][1] === 648, `one tree with its limbs at r 1.0 costs 528 or 648 triangles (${tri[1].join(' or ')})`);
  ok(tri[2][0] === 654 && tri[2][1] === 774, `at r 2.0, 654 or 774 (${tri[2].join(' or ')})`);
  ok(tri[3][0] === 778 && tri[3][1] === 898, `at r 3.0, 778 or 898 (${tri[3].join(' or ')})`);
  const worst = Math.max(tri[1][1], tri[2][1], tri[3][1]);
  const free = 160000 - 116842;
  ok(decor.CANOPY_TREE_MAX * worst <= free,
    `CANOPY_TREE_MAX (${decor.CANOPY_TREE_MAX}) of the DEAREST tree fits the free budget (${decor.CANOPY_TREE_MAX * worst} of ${free})`);
  ok((decor.CANOPY_TREE_MAX + 1) * worst > free, 'and one more does not, so the number the placement lane is given is the budget rather than a round figure');
}

console.log('\ncanopy trees: twenty of them do not read as twenty copies');
{
  const at = (tx, ty) => decor.canopyTreeShape({ tx, ty, r: 2, h: 18 });
  const sample = [];
  for (let i = 0; i < 20; i++) sample.push(at(4 + i, 5 + ((i * 5) % 17)));
  const spread = (f) => new Set(sample.map((s) => Math.round(f(s) * 1000))).size;
  ok(spread((s) => s.tilt) >= 18, `the bole's lean differs tree to tree (${spread((s) => s.tilt)} of 20 distinct)`);
  ok(spread((s) => s.dir) >= 18, `and the direction it leans (${spread((s) => s.dir)})`);
  ok(spread((s) => s.flat) >= 18, `and the crown's squash (${spread((s) => s.flat)})`);
  ok(spread((s) => s.taper) >= 18, `and the bole's taper (${spread((s) => s.taper)})`);
  ok(new Set(sample.map((s) => s.puffs.length)).size > 1, 'the puff count is not one number for the whole forest');
  ok(new Set(sample.map((s) => s.shade)).size > 1, 'nor is the leaf shade');
  const offsets = new Set(sample.map((s) => s.puffs.map((p) => Math.round(p.dx * 100) + ':' + Math.round(p.dy * 100) + ':' + Math.round(p.r * 100)).join('|')));
  ok(offsets.size === 20, `and no two crowns arrange their puffs the same way (${offsets.size} of 20)`);
  // it is a HASH of the tile, not a counter: two clients and two harness runs build the same tree
  const key = (s) => [s.tilt, s.dir, s.flat, s.taper, s.shade, s.puffs.length].join(',');
  ok(key(at(9, 9)) === key(at(9, 9)), 'the same tile builds the same tree every time, so two clients agree');
  ok(key(at(9, 9)) !== key(at(10, 9)), 'and the tile next door does not');
}

console.log('\ncanopy trees: four merged buckets for the whole forest');
{
  ok(decor.DECOR_MERGED.has('canopyTree'), 'canopyTree is on the merge list, so a forest is buckets and not a hundred Groups');
  const forest = (n) => {
    const d = village();
    d.pois.canopyTrees = [];
    for (let i = 0; i < n; i++) d.pois.canopyTrees.push({ tx: 3 + (i % 4) * 7, ty: 3 + Math.floor(i / 4) * 8, r: 1 + (i % 3), h: 10 + i });
    return build(d);
  };
  const big = forest(12);
  const mine = big.kinds.get('canopyTree') || [];
  ok(mine.length === 2, `twelve trees reach the scene as TWO meshes, the bark and the leaves, the three leaf shades per vertex (Lane O) (${mine.length})`);
  ok((forest(3).kinds.get('canopyTree') || []).length === 2, 'and three trees cost the same two, so the forest is flat in draw calls and scene meshes');
  ok(mine.every((m) => !big.built.bands.includes(m)), 'no canopy bucket rides `bands`, so the deck fade can never dissolve the forest');
  const leafy = mine.filter((m) => m.material.transparent);
  ok(leafy.length === 1, `one of the two is the leaf bucket, and only it is transparent (${leafy.length})`);
  const village9 = [...big.kinds.entries()].filter(([k]) => k === 'climbTree' || k === 'hut' || k === 'lanternString' || k === 'villageLight').flatMap(([, v]) => v);
  ok(village9.length === 4, `and the village kinds are untouched by it: still four meshes (${village9.length})`);
}

console.log('\ncanopy trees: E6, a crown over the player must not become an opaque lid');
{
  const rec = { tx: 15, ty: 22, r: 2, h: 18 };
  const d = village(); d.pois.canopyTrees = [rec];
  const built = world.buildZoneMeshes(noPortals(d), 'drey', new THREE.Scene());
  const cp = built.canopyFade.find((c) => c.crowns);
  ok(!!cp && cp.crowns.length === 1, 'the forest arrives as ONE fade entry carrying one crown per tree');
  ok(cp.meshes.length === 1 && cp.meshes[0].material.vertexColors, `holding the one merged leaf mesh it was folded into, its shades per vertex (Lane O) (${cp.meshes.length})`);
  ok(cp.meshes.every((m) => m.material.transparent), 'their material is transparent, or a lerped opacity would do nothing');
  const s = decor.canopyTreeShape(rec);
  ok(Math.abs(cp.crowns[0].x - s.cx) < 1e-9 && Math.abs(cp.crowns[0].r - s.cr) < 1e-9 && Math.abs(cp.crowns[0].ry - s.cr * s.flat) < 1e-9,
    'and the volume it tests is the ELLIPSOID the builder drew, not a cylinder over its plan circle');
  const opacity = () => cp.meshes[0].material.opacity;
  // The shipped rig hangs the lens 28 units up and about 24 by 24 out (CAM_RADIUS 44, yaw pi/4,
  // pitch asin(28/44)), which is the line every claim below is about.
  const settle = (px, pz, py) => { for (let i = 0; i < 80; i++) world.updateBoleFade(built, px + 24, pz + 24, px, pz, py, py + 28); };
  const t = s.cy / 28;                       // where on that line the crown's own centre sits
  settle(s.cx - 24 * t, s.cz - 24 * t, 0);
  ok(opacity() < world.BOLE_FADE_OPACITY + 0.02, `a crown lying across the line from the street to the lens dissolves (${opacity().toFixed(3)})`);
  settle(s.cx, s.cz, 0);
  ok(opacity() > 0.98, `but standing at the tree's own foot and looking UP, the canopy over you stays solid (${opacity().toFixed(3)})`);
  settle(s.cx, s.cz, s.cy);
  ok(opacity() < world.BOLE_FADE_OPACITY + 0.02, `and a player standing up INSIDE the crown dissolves it, exactly as a great tree's does (${opacity().toFixed(3)})`);
  settle(s.cx + 70, s.cz + 70, 0);
  ok(opacity() > 0.98, `walk out from under the forest and it comes back (${opacity().toFixed(3)})`);
  // THE SHIPPED CALL. main.js passes the lens's plan position and the player's and no heights, so
  // the lens height comes off the rig: the camera always hangs CAM_RADIUS from the player,
  // whatever the pitch. Swept over the whole band a player can reach, from the chase cam's floor
  // to the drag ceiling, the five-argument call must dissolve exactly the crowns the full call
  // does: a crown lying on the sightline, the tree's own foot, and out from under the forest.
  const { readFileSync } = await import('node:fs');
  const { worldToTile, topHeightAt } = await import('../shared/dungeon.js');
  const camRadius = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8').match(/const CAM_RADIUS = (\d+(?:\.\d+)?);/);
  ok(camRadius && Number(camRadius[1]) === world.LENS_RIG_RADIUS,
    `the rig radius the fade recovers the lens from is main.js's own CAM_RADIUS (${camRadius && camRadius[1]} and ${world.LENS_RIG_RADIUS})`);
  const R = world.LENS_RIG_RADIUS;
  const settledLid = (args) => { for (let i = 0; i < 80; i++) world.updateBoleFade(built, ...args); return opacity() < 0.5; };
  const standAt = (px, pz) => { const tt = worldToTile(px, pz); return topHeightAt(d, tt.tx, tt.ty) || 0; };
  let disagree = 0, lidsSeen = 0, cases = 0;
  for (const pitch of [0.30, 0.44, 0.69, 1.0, 1.25]) {
    const off = Math.cos(pitch) * R * Math.SQRT1_2, rise = Math.sin(pitch) * R;
    const g = s.cy / Math.tan(pitch);        // the ground distance at which this sightline meets the crown centre
    const spots = [[s.cx - g * Math.SQRT1_2, s.cz - g * Math.SQRT1_2], [s.x, s.z], [s.cx + 70, s.cz + 70]];
    spots.forEach(([px, pz], k) => {
      const py = standAt(px, pz);
      const full = settledLid([px + off, pz + off, px, pz, py, py + rise]);
      const shipped = settledLid([px + off, pz + off, px, pz]);
      cases++;
      if (full !== shipped) disagree++;
      if (k === 0 && shipped) lidsSeen++;
    });
  }
  ok(lidsSeen === 5, `at every pitch from 17 to 72 degrees the shipped call dissolves the crown lying across its sightline (${lidsSeen} of 5)`);
  ok(disagree === 0, `and it agrees with the full call everywhere it is asked (${cases - disagree} of ${cases})`);
  const none = world.buildZoneMeshes(noPortals(village()), 'drey', new THREE.Scene());
  ok(!none.canopyFade.some((c) => c.crowns), 'and a zone with no canopy trees carries no canopy-tree fade entry at all');
}

console.log('\ncanopy TIER 1: the decorative boughs off the lower trunk');
{
  // The owner's note: no tree in the game has branches. A mature oak throws heavy limbs off its
  // LOWER trunk at thirty to sixty degrees, thick at the bark and tapering to a point, arching up
  // and then dipping, with the foliage in tufts at the tips. These are decoration only: they
  // carry no collision and change no tile (the walkable ones are bridgeStyle 6, below).
  let fewest = 99, most = 0, worstFloat = 0, flattest = 99, steepest = 0, notArching = 0, tuftless = 0;
  for (const r of [1.0, 1.5, 2.0, 2.5, 3.0]) {
    for (const h of [9, 14, 20, 26]) {
      for (let tx = 3; tx < 27; tx++) {
        const rec = { type: 'canopyTree', tx, ty: 4 + ((tx * 11) % 22), r, h };
        const st = decor.canopyTreeShape(rec);
        fewest = Math.min(fewest, st.limbs.length); most = Math.max(most, st.limbs.length);
        for (const L of st.limbs) {
          flattest = Math.min(flattest, L.ang); steepest = Math.max(steepest, L.ang);
          // it springs from the LOWER and middle bole, never out of the crown or out of the soil
          worstFloat = Math.max(worstFloat, Math.max(0, 0.15 - L.y0 / st.boleLen, L.y0 / st.boleLen - 0.7));
          // the arch: the second segment leaves at a shallower angle than the first, so the limb
          // rises and then falls away rather than running straight out
          if (L.ang - L.droop >= L.ang) notArching++;
        }
        const body = decor.DECOR_BUILDERS.canopyTree(rec);
        if (tuftsOf(body).length !== st.limbs.length) tuftless++;
      }
    }
  }
  ok(fewest === 4 && most === 7, `every tree carries four to seven limbs, more on a thicker one (${fewest} to ${most})`);
  ok(worstFloat === 0, 'and every one springs from the lower or middle bole, never out of the crown or the soil');
  ok(flattest >= 0.52 - 1e-9 && steepest <= 1.05 + 1e-9,
    `they leave the bark between thirty and sixty degrees (${(flattest * 180 / Math.PI).toFixed(0)} to ${(steepest * 180 / Math.PI).toFixed(0)})`);
  ok(notArching === 0, 'every limb ARCHES: its outer segment falls away from the angle its inner one rose at');
  // NOTHING IS BURIED. A limb that droops into the soil is a branch ending in the grass, and it
  // also hid a whole tree from scripts/tree-collision-audit.mjs, which measures a trunk from the
  // foot of the object it belongs to and skips a bole that does not start there.
  let lowest = Infinity, lowestTuft = Infinity, lowestLimb = Infinity;
  for (const r of [1.0, 1.5, 2.0, 2.5, 3.0]) {
    for (const h of [9, 14, 20, 26]) {
      for (let tx = 3; tx < 27; tx++) {
        const body = decor.DECOR_BUILDERS.canopyTree({ type: 'canopyTree', tx, ty: 4 + ((tx * 11) % 22), r, h });
        body.updateMatrixWorld(true);
        lowest = Math.min(lowest, new THREE.Box3().setFromObject(body).min.y);
        for (const t of tuftsOf(body)) lowestTuft = Math.min(lowestTuft, new THREE.Box3().setFromObject(t).min.y);
        // the bole is the first child; everything else that is a cylinder is a limb segment
        body.children.forEach((m, i) => { if (i && m.isMesh && m.geometry.type === 'CylinderGeometry') lowestLimb = Math.min(lowestLimb, new THREE.Box3().setFromObject(m).min.y); });
      }
    }
  }
  ok(lowestLimb >= -1e-9, `no limb in the whole contract range dips below the ground it stands on (lowest ${lowestLimb.toFixed(3)})`);
  ok(lowestTuft >= -1e-9, `and no leaf tuft is buried either (lowest ${lowestTuft.toFixed(3)})`);
  // …and the tree stays VISIBLE TO THE COLLISION AUDIT. scripts/tree-collision-audit.mjs takes the
  // lowest point of the object as the tree's foot and measures only a cylinder that rises from it
  // (within 0.35), so a bole whose leaning base rim dips further than that is not counted as a
  // trunk at all and the tree goes missing from the audit. Measured on the real Drey, that hid a
  // 2.8-tile trunk from the count.
  ok(lowest >= -0.35 + 1e-9, `and every bole's foot stays planted within the audit's own 0.35, so no canopy tree can hide from the collision count (worst ${lowest.toFixed(3)})`);
  ok(tuftless === 0, 'and every limb ends in a leaf tuft, which is where the reference photos carry the foliage');
  // the butt is IN the bark, not on the axis and not hanging in the air beside the trunk
  const rec = { type: 'canopyTree', tx: 12, ty: 9, r: 3, h: 22 };
  const st = decor.canopyTreeShape(rec);
  const body = decor.DECOR_BUILDERS.canopyTree(rec);
  const limbMeshes = [];
  body.traverse((o) => { if (o.isMesh && o.geometry.type === 'CylinderGeometry' && !o.userData.canopy && o !== body.children[0]) limbMeshes.push(o); });
  ok(limbMeshes.length === st.limbs.length * 2, `each limb is two tapered segments (${limbMeshes.length} for ${st.limbs.length} limbs)`);
  const fromAxis = limbMeshes.map((m) => Math.hypot(m.position.x - st.x, m.position.z - st.z));
  ok(Math.min(...fromAxis) > st.rr * 0.5,
    `no segment's midpoint sits buried on the trunk's own axis (nearest ${Math.min(...fromAxis).toFixed(2)} against a bole radius of ${st.rr})`);
  // a tuft is NOT part of the crown the fade tests, and it is in the leaf buckets all the same
  ok(tuftsOf(body).every((t) => t.userData.canopy), 'a tuft rides the leaf buckets and the crown dissolve');
  const cb = crownBox(body);
  ok(tuftsOf(body).some((t) => t.position.y < cb.min.y), 'but tufts hang BELOW the crown, which is the half of a tree that was missing');
  // the hash drives them: two trees do not carry the same limbs
  const k = (o) => o.limbs.map((L) => [L.az, L.ang, L.y0, L.len].map((v) => Math.round(v * 100)).join(':')).join('|');
  ok(k(decor.canopyTreeShape({ tx: 5, ty: 6, r: 2, h: 18 })) !== k(decor.canopyTreeShape({ tx: 6, ty: 6, r: 2, h: 18 })),
    'two trees of the same size carry different limbs');
  // and they cost nothing in draw calls: still two merged meshes for the whole forest
  const d = village();
  d.pois.canopyTrees = [{ tx: 5, ty: 5, r: 2, h: 18 }, { tx: 24, ty: 24, r: 3, h: 24 }];
  ok((build(d).kinds.get('canopyTree') || []).length === 2, 'and the limbs merge into the meshes the body already had: still two');
}

console.log('\nTIER 2: the walkable bough');
{
  const { STEP_MAX: SM } = await import('../shared/dungeon.js');
  const { STRUCT_BUILTIN_COUNT } = await import('../shared/materials.js');
  const { readFileSync } = await import('node:fs');
  // THE STYLE ID. 6 is NOT free: server/palette.js allocates custom struct ids upward from
  // STRUCT_BUILTIN_COUNT, lowest free first, so 6 is the id handed to the first custom structure
  // material anybody makes in the palette editor, and in a world that has one every deck painted
  // with it would draw as a branch. The bough takes the far end of the byte instead. Read out of
  // the server's source rather than imported, because importing it would drag the whole server in.
  const cap = Number((readFileSync(new URL('../server/palette.js', import.meta.url), 'utf8').match(/MAX_CUSTOM_PER_TABLE = (\d+)/) || [])[1]);
  ok(cap > 0 && world.BOUGH_STYLE >= STRUCT_BUILTIN_COUNT + cap && world.BOUGH_STYLE <= 255,
    `the bough style (${world.BOUGH_STYLE}) is past every id the palette can ever allocate (${STRUCT_BUILTIN_COUNT} builtins + ${cap} customs) and inside the byte the level stores`);
  ok(world.BOUGH_SLOPE_MAX <= SM, `the contract's slope ceiling (${world.BOUGH_SLOPE_MAX}) sits inside the walker's own STEP_MAX (${SM})`);
  ok(world.BOUGH_RUN_MIN === 2 && world.BOUGH_RUN_MAX === 7, 'and a run is two to seven cells');

  // A five-cell limb running east off a canopy tree at (15,22), arching up then dipping. The
  // inner cell is (18,22), the first cell outside the tree's own two-tile footprint.
  const HS = [6.0, 6.5, 7.0, 6.75, 6.25];
  const limbed = (extra = false) => {
    const d = village();
    d.pois.canopyTrees = [{ tx: 15, ty: 22, r: 2, h: 18 }];
    for (let i = 0; i < HS.length; i++) { const j = 22 * 30 + (18 + i); d.bridges[j] = HS[i]; d.bridgeStyle[j] = world.BOUGH_STYLE; }
    // …and, for the band question, a second run three bands lower off the same town
    if (extra) for (let i = 0; i < 2; i++) { const j = 26 * 30 + (24 + i); d.bridges[j] = 2 - i * 0.5; d.bridgeStyle[j] = world.BOUGH_STYLE; }
    return d;
  };
  const d = limbed();
  const tiles = HS.map((b, i) => [18 + i, 22, b]);
  const lay = world.boughLayout(d, tiles);
  const run = lay.runs[0];
  ok(lay.runs.length === 1 && run.n === 5, `a five-cell run is found as one run (${lay.runs.length} runs)`);
  ok(run.cells[0].tx === 18, `and it is ordered from the trunk outward (${run.cells.map((c) => c.tx).join(',')})`);
  ok(run.rooted && run.root.kind === 'canopyTree', `rooted in the canopy tree it leaves, measured bark to cell (gap ${run.gap.toFixed(2)} units)`);
  ok(lay.segs.length === 6, `one segment per cell plus the butt and the tip (${lay.segs.length} for five cells)`);
  ok(lay.tufts.length === 1, 'and one leaf tuft, at the outer end');

  // THE SURFACE. The walker resolves a bridge height per TILE, so a squirrel standing on a cell
  // has its feet at that cell's own height, and the top of the limb has to be exactly there.
  const surfaceMiss = tiles.map(([, , b], i) => Math.abs((lay.segs[i + 1].y0 + lay.segs[i + 1].r) - b));
  ok(Math.max(...surfaceMiss) < 1e-9,
    `the limb's top face is each cell's OWN walkable height at its centre, not a mean of its neighbours (worst miss ${Math.max(...surfaceMiss).toExponential(1)})`);
  ok(lay.segs.some((g, i) => i && g.y0 > lay.segs[i - 1].y0) && lay.segs.some((g, i) => i && g.y0 < lay.segs[i - 1].y0),
    'and it arches: the limb rises and then falls, because the cells say so and the renderer follows them');

  // THE TAPER, and the BUTT buried in the bark of the trunk it leaves.
  ok(lay.segs[1].r > lay.segs[5].r, `thick at the bark and thin at the tip (${lay.segs[1].r.toFixed(2)} to ${lay.segs[5].r.toFixed(2)})`);
  ok(Math.abs(lay.segs[5].r - run.r0 * world.BOUGH_TAPER ** 4) < 1e-9, 'tapering by the declared ratio per tile');
  const bark0 = decor.barkAt(run.root, HS[0]);
  const butt = run.nodes[0];
  const buried = bark0.r - Math.hypot(butt.x - bark0.x, butt.z - bark0.z);
  ok(buried > 0, `the butt ENDS INSIDE the bark rather than short of it (${buried.toFixed(2)} units in, on a bole of radius ${bark0.r.toFixed(2)})`);
  ok(Math.abs(buried - bark0.r * world.BOUGH_BURY) < 1e-9, 'exactly BOUGH_BURY of that bole radius deep, whatever the trunk and however it leans');
  // …and the limb is sized off the trunk, so a branch on a thick bole is not a twig stuck to a wall
  const thick = village(); thick.pois.canopyTrees = [{ tx: 15, ty: 22, r: 3, h: 22 }];
  const thin = village(); thin.pois.canopyTrees = [{ tx: 15, ty: 22, r: 1, h: 10 }];
  const r0Of = (dd) => world.boughLayout(dd, tiles).runs[0].r0;
  ok(r0Of(thick) > r0Of(thin), `a limb is sized off the bole it leaves (${r0Of(thick).toFixed(2)} on a three-tile trunk against ${r0Of(thin).toFixed(2)} on a one-tile one)`);
  ok(r0Of(thick) <= world.BOUGH_R_MAX + 1e-9 && r0Of(thin) >= world.BOUGH_R_MIN - 1e-9, 'inside the declared range at both ends');

  // THE TUFT sits past the last cell, in the leaf shade of the tree it belongs to.
  ok(lay.tufts[0].x > tiles[4][0] * 0 + lay.segs[5].x0, 'the tuft sits past the last cell, on the tip');
  ok(lay.tufts[0].leaf === run.root.leaf && lay.segs[0].bark === run.root.bark,
    'and a limb wears the bark and the leaf of the trunk it grew from, which is what the per-instance colour is for');

  // THE DEGRADES. A fork and a lone cell still draw, because they are walkable ground.
  const forked = [[18, 22, 6], [19, 22, 6], [20, 22, 6], [19, 21, 6]];
  const fl = world.boughLayout(d, forked, []);
  ok(fl.runs.length === 0 && fl.segs.length >= 3 && fl.tufts.length === 0,
    `a fork draws untapered and carries no tuft rather than vanishing (${fl.segs.length} segments, ${fl.tufts.length} tufts)`);
  ok(fl.segs.every((g) => Math.abs(g.r - world.BOUGH_R_MIN) < 1e-9), 'and every one of its segments is the plain radius');
  const single = world.boughLayout(d, [[18, 22, 6]]);
  ok(single.segs.length === 2 && single.tufts.length === 1, 'a lone rooted cell is a stub with a tuft: a short branch is still a branch');
  ok(Math.abs(single.runs[0].nodes[1].x - tileToWorld(18, 22).x) < 1e-9, 'and it still hangs off the trunk, not off the compass');
  const noAnchor = world.boughLayout(d, tiles, []);
  ok(noAnchor.runs[0].cells[0].b >= noAnchor.runs[0].cells[4].b, 'with no trunk anchor in reach, the HIGHER end is taken as the inner one');

  // …AND IN THE BUILT ZONE. Two meshes for the whole forest of branches, whatever the band
  // spread, and neither of them in `bands`: a bough is part of a tree, and a tree body never
  // fades (E6a). The decorative limbs on the same trunk do not fade either.
  const built = world.buildZoneMeshes(noPortals(limbed(true)), 'drey', new THREE.Scene());
  const kinds = new Map();
  built.group.traverse((o) => { if (o.isMesh && o.userData && o.userData.village) kinds.set(o.userData.village, (kinds.get(o.userData.village) || 0) + 1); });
  ok(kinds.get('bough') === 1 && kinds.get('boughTuft') === 1,
    `two runs three bands apart still draw as ONE limb mesh and ONE tuft mesh (${kinds.get('bough')} + ${kinds.get('boughTuft')})`);
  let limbMesh = null, tuftMesh = null;
  built.group.traverse((o) => { if (o.userData.village === 'bough') limbMesh = o; if (o.userData.village === 'boughTuft') tuftMesh = o; });
  ok(limbMesh.count === 9 && tuftMesh.count === 2, `nine limb instances over the two runs and one tuft each (${limbMesh.count}, ${tuftMesh.count})`);
  ok(!built.bands.includes(limbMesh) && !built.bands.includes(tuftMesh),
    'neither rides `bands`: the branch you are meant to climb does not ghost when you stand under it');
  ok(limbMesh.castShadow && tuftMesh.castShadow, 'and both cast, because the shadow is how you read a branch over your head from the street');
  ok(!!limbMesh.instanceColor && !!tuftMesh.instanceColor, 'both colour per instance, so many trunks cost no extra draw call');
  // a bough cell draws NO deck slab: a plank under a branch is what would give the trick away
  const slabCount = (dd) => {
    const b = world.buildZoneMeshes(noPortals(dd), 'drey', new THREE.Scene());
    let n = 0;
    b.group.traverse((o) => { if (o.isInstancedMesh && o.geometry.type === 'BoxGeometry' && o.geometry.parameters.height === 0.4) n += o.count - (o.userData.posts || 0); });   // Lane O: the band's posts ride in the slab mesh
    return n;
  };
  const plain = village();
  ok(slabCount(d) === slabCount(plain), `the five bough cells add no deck slabs at all (${slabCount(d)} against ${slabCount(plain)})`);
  ok(!(build(plain).kinds.has('bough')), 'and a zone with no bough cell draws no bough machinery whatever');
}

console.log('\nfix 5 (fix/small-batch-0927): the tree props are merged, and the Drey is back under its 240-mesh line');
{
  // Since the solid-trees passes the generators PLANT their stands as props, and world.js drew each
  // one as its own Group of two or three meshes: 336 scene meshes on the shipped Drey (41 saplings)
  // against the town's 240 line (treehouse-engine handoff, section 3). A tree kind now goes to the
  // merge buckets, and leaves a mesh-less pick proxy so the editor can still select it. Built here
  // from the SHIPPED level (its baked JSON), with the portals dropped as everywhere in this file.
  const fs = await import('node:fs');
  const { generateZone, registerBakedLevel } = await import('../shared/dungeon.js');
  const props = await import('../public/js/props.js');
  registerBakedLevel('drey', JSON.parse(fs.readFileSync(new URL('../shared/levels/drey.json', import.meta.url), 'utf8')));
  const d = noPortals(generateZone('drey', 810502026));
  const TREES = new Set(['tree', 'pine', 'sapling', 'snag']);
  const trees = (d.props || []).filter((p) => TREES.has(p.kind));
  ok(trees.length === 35, `(precondition) the shipped Drey plants 35 tree props (41 before the tree village cleared six for its trunks) (got ${trees.length})`);
  const b = world.buildZoneMeshes(d, 'drey', new THREE.Scene());
  let meshes = 0; const proxies = []; const merged = []; let stray = 0;
  b.group.traverse((o) => {
    if (o.isMesh) meshes++;
    if (o.userData.propProxy) proxies.push(o);
    else if (o.userData.propId !== undefined) stray++;
    if (o.userData.propMerged) merged.push(o);
  });
  ok(meshes < 240, `the shipped Drey builds ${meshes} scene meshes, under the 240 line (317 here before this fix, one Group per tree prop; the art harness, which also draws the portals, read 336)`);
  ok(proxies.length === trees.length && stray === 0 && proxies.every((o) => !o.isMesh),
    `every tree prop is merged and leaves exactly one mesh-less pick proxy (${proxies.length} proxies, ${stray} per-prop groups left)`);
  // The same geometry, in the same material, casting what it cast: the merged buckets hold exactly
  // the triangles the per-record props drew, and a sapling (whose meshes cast nothing) casts nothing.
  const triOf = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
  const { isLeafMass, leafPuff } = await import('../public/js/foliage.js'), { tileToWorld, topHeightAt } = await import('../shared/dungeon.js');
  let want = 0, wantCast = 0, leafy = 0;
  for (const p of trees) {
    const o = props.buildProp(p), w = tileToWorld(p.tx, p.ty); o.position.set(w.x, p.elev != null ? p.elev : topHeightAt(d, p.tx, p.ty), w.z); o.updateMatrixWorld(true);
    let leaves = 0;
    o.traverse((n) => {
      if (!n.isMesh) return;
      const leaf = isLeafMass(n.geometry, n.material.color), g = (n.geometry.index ? n.geometry.toNonIndexed() : n.geometry.clone()).applyMatrix4(n.matrixWorld);
      const t = triOf(leaf ? leafPuff(g, n.material.color, { sprig: true, fine: 1 }) : g); if (leaf) leaves++;
      want += t; if (n.castShadow) wantCast += t;
    });
    if (leaves) leafy++;
  }
  ok(leafy === trees.length, `every one of the town's saplings wears leaves (${leafy} of ${trees.length})`);
  const got = merged.reduce((a, m) => a + triOf(m.geometry), 0);
  const gotCast = merged.filter((m) => m.castShadow).reduce((a, m) => a + triOf(m.geometry), 0);
  ok(got === want, `the merged buckets carry exactly the per-prop triangles (${got} of ${want})`);
  ok(gotCast === wantCast, `and cast exactly the shadows the per-prop meshes cast (${gotCast} casting triangles of ${wantCast}; a sapling casts none)`);
  ok(merged.every((m) => m.material.roughness === 1 && m.raycast.length === 0 && !m.userData.dressing && !m.userData.village),
    'in the dressing\'s own material settings, never a pick target, and tagged apart from the dressing and the village buckets');
  // The editor walks a ray hit up its parents to `propId` (editor.js pick): a ray straight down onto
  // a sapling must still name it, as the per-prop Group did.
  const s0 = trees[0];
  const w = tileToWorld(s0.tx, s0.ty);
  b.group.updateMatrixWorld(true);   // as the renderer does every frame before the editor's pick
  const ray = new THREE.Raycaster(new THREE.Vector3(w.x, 60, w.z), new THREE.Vector3(0, -1, 0));
  const idOf = (o) => { while (o && o.userData.propId === undefined) o = o.parent; return o ? o.userData.propId : undefined; };
  const picked = ray.intersectObject(b.group, true).map((h) => idOf(h.object)).find((id) => id !== undefined);
  ok(picked === s0.id, `a ray onto sapling ${s0.id} still picks it by id, for the editor (${picked})`);
}

// EDITOR E2E: the 🛖 Village pieces tool works in ANY map, but every piece was drawn only in the
// Drey, so in a ＋ New map a hut, a lantern string, a grove tree, a market piece or a tree anchor
// placed a handle and nothing else. Editor-made maps (ids `m-…`) now draw them; shipped zones that
// are not the Drey still draw none (byte-identical), and the Drey's own records are untouched.
{
  const { addHut, addLanternString, addPoiPoint, setPoiMarker, setPoiArea } = await import('../shared/leveledit.js');
  const W = 30, H = 30;
  const mk = () => ({ W, H, tiles: new Uint8Array(W * H).fill(1), heights: new Float32Array(W * H), bridges: new Float32Array(W * H).fill(-1), rooms: [], spawn: { tx: 15, ty: 15 }, exits: [], pois: {}, props: [] });
  const d = mk();
  addHut(d, 5, 5, { roof: 'domed' });
  addLanternString(d, 8, 8, 12, 8);
  addPoiPoint(d, 'groveTrees', 20, 20);
  addPoiPoint(d, 'market.stalls', 18, 10);
  addPoiPoint(d, 'market.benches', 19, 12);
  setPoiMarker(d, 'market.well', 22, 12);
  setPoiArea(d, 'trunk', 10, 22);
  const types = (z) => decor.extractDecor(d, z).map((r) => r.type);
  const custom = types('m-acorn-glen');
  for (const t of ['hut', 'lanternString', 'groveTree', 'marketStall', 'marketBench', 'marketWell', 'greatTree']) {
    ok(custom.includes(t), `an editor-made map draws a placed ${t}`);
  }
  const shipped = types('meadow');
  ok(!['hut', 'lanternString', 'groveTree', 'marketStall', 'marketBench', 'marketWell', 'greatTree'].some((t) => shipped.includes(t)), `a shipped non-Drey zone still draws no village pieces (${shipped.join(',') || 'none'})`);
}

// EDITOR E2E: deleting the Drey's market well with its handle must not break every later edit.
{
  const { generateZone } = await import('../shared/dungeon.js');
  const d = generateZone('drey', 810502026);
  delete d.pois.market.well;
  let threw = null;
  try { decor.extractDecor(d, 'drey'); } catch (err) { threw = err.message; }
  ok(threw === null, `the Drey's set-pieces still derive after its market well is deleted (${threw || 'no error'})`);
}

{
  const W = 20, H = 20, flat = () => ({ W, H, tiles: new Array(W * H).fill(1), heights: new Array(W * H).fill(0), bridges: new Array(W * H).fill(-1) });
  const you = { x: 20, y: 0, z: 20 }, cam = { x: 20, y: 9, z: 31 }, way = (d, at = you) => [...world.bandsInTheWay(d, at, cam)];
  const far = flat(), near = flat(), over = flat(), beside = flat();
  for (let x = 0; x < W; x++) { for (let y = 0; y < 7; y++) far.heights[y * W + x] = 6; near.heights[11 * W + x] = 6; }
  for (let y = 0; y < H; y++) for (let x = 0; x < 9; x++) beside.heights[y * W + x] = 6;
  over.bridges.fill(4);
  ok(way(flat()).length === 0, 'on open ground no layer is in the way');
  ok(way(far).length === 0, 'a high ledge beyond you stays solid');
  ok(way(beside).length === 0, 'a high ledge beside you stays solid');
  ok(way(near).includes(6), 'a high ledge between you and the lens clears');
  ok(way(over).includes(3), 'a deck over your head clears');
  const mesh = { userData: { bandHeight: 6 }, material: { opacity: 1, depthWrite: true } }, run = (d) => { for (let i = 0; i < 120; i++) world.updateBandFade([mesh], 0, 2, world.bandsInTheWay(d, you, cam)); return mesh.material.opacity; };
  ok(run(near) < 0.2 && run(far) > 0.95, 'and it comes back once it is out of the way');
}

console.log(failed ? `\n${failed} FAILED` : '\nall green');
process.exit(failed ? 1 : 0);
