import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);

const {
  generateZone, clearBakedLevels, registerBakedLevel, layersAt, brickBasesAt, canMoveTo,
  resolveHeight, groundBelow, tileToWorld, heightAt, isFloor, hasFloorGeometry, bridgeAt,
  STEP_MAX, TILE, layerKey, layerKeyY, LAYER_KEY_SCALE,
} = await import('../shared/dungeon.js');
const {
  BRICK_H, BRICK_LATTICE, BRICK_MAX, BRICK_K_MAX, SHAPE_UNITS, isBrickShape, latticeIndex, latticeY,
  addBrick, removeBrick, brickAt, brickCount, brickOccupied, brickRunTop, brickRunFrom,
  brickSupported, brickFillsCell, buildBrickIndex, encodeBrick, decodeBrick, retypeBrick,
  isOrientedShape, isBrickOrient, BRICK_ORIENTS, DEFAULT_ORIENT,
} = await import('../shared/bricks.js');
const { serializeDungeon, deserializeDungeon, stringifyLevel, LEVEL_FORMAT_VERSION } = await import('../shared/levelformat.js');
const { checkZoneReachable, reachable } = await import('../shared/reachability.js');
const { brickInstances } = await import('../public/js/world.js');

let failures = 0;
const fail = (msg) => { console.log(`  ✗ ${msg}`); failures++; };
const ok = (cond, msg) => { if (!cond) fail(msg); };
const near = (a, b) => Math.abs(a - b) < 1e-6;

// A tiny flat sandbox: one open plaza, spawn in the middle, walled border. Built by hand
// rather than from a generator so every assertion below is about bricks and nothing else.
function flatZone(W = 12, H = 12) {
  const d = {
    W, H,
    tiles: new Uint8Array(W * H).fill(1),
    heights: new Float32Array(W * H),
    bridges: new Float32Array(W * H).fill(-1),
    rooms: [], spawn: { tx: 2, ty: 2 }, exits: [], pois: {}, props: [],
  };
  for (let t = 0; t < W; t++) { d.tiles[t] = 0; d.tiles[(H - 1) * W + t] = 0; }
  for (let t = 0; t < H; t++) { d.tiles[t * W] = 0; d.tiles[t * W + W - 1] = 0; }
  return d;
}
const at = (d, tx, ty) => ty * d.W + tx;
const worldOf = (tx, ty) => tileToWorld(tx, ty);

// ── 1. the constants are the design ───────────────────────────────────────────────────────
console.log('bricks: constants');
ok(BRICK_H === STEP_MAX, `BRICK_H (${BRICK_H}) must BE STEP_MAX (${STEP_MAX}) — one brick is one step, two courses are a wall. If these ever drift the whole feel argument is void.`);
ok(near(SHAPE_UNITS.b * BRICK_LATTICE, BRICK_H), 'a block must be exactly BRICK_H tall on the lattice');
ok(BRICK_MAX === 3000, 'BRICK_MAX is the documented render/payload budget (3000)');
ok(isBrickShape('b') && isBrickShape('s') && isBrickShape('r'), 'P2 implements all three shapes — block, slab, ramp');
ok(Object.keys(SHAPE_UNITS).sort().join('') === 'brs', `the shape vocabulary is EXACTLY three (got ${Object.keys(SHAPE_UNITS)}). Every extra shape is a new layersAt branch, a new mental model for the reachability author and a new InstancedMesh family — the plan's §3.3 rejection list (post/pillar/fence/pane/stair/corner/arch) is a budget, not a mood.`);
ok(!isBrickShape('x') && !isBrickShape('') && !isBrickShape('B') && !isBrickShape('toString'), 'anything else still fails CLOSED — including a prototype key, which is why isBrickShape uses hasOwnProperty');
ok(near(SHAPE_UNITS.s * BRICK_LATTICE, BRICK_H / 2), 'a slab is exactly HALF a course on the lattice');
ok(SHAPE_UNITS.r === SHAPE_UNITS.b, 'a ramp is exactly as tall as a block — the render/collision divergence can never exceed one step (shared/bricks.js header)');
ok(isOrientedShape('r') && !isOrientedShape('b') && !isOrientedShape('s'), 'only the ramp carries an orientation');
ok(BRICK_ORIENTS.every(isBrickOrient) && !isBrickOrient('x') && !isBrickOrient(undefined), 'the orientation vocabulary is n|e|s|w and nothing else');
ok(isBrickOrient(DEFAULT_ORIENT), 'the fallback orientation is itself legal');
ok(latticeIndex(0) === 0 && latticeIndex(0.75) === 2 && latticeIndex(1.5) === 4, 'lattice indices are exact for the 0.75 family');
ok(latticeIndex(0.25) === null, 'an off-lattice surface reports null — nothing rests flush on it');
ok(latticeIndex(NaN) === null, 'a non-finite height is not a lattice index');

// ── 2. THE COLLISION GATE (proven-fail) ───────────────────────────────────────────────────
// The pondwater.mjs discipline: assert the fix, and assert that the pre-fix model was broken.
console.log('bricks: collision — one brick is a step, two are a wall');
{
  const d = flatZone();
  const [wx, wy] = [5, 5];
  const i = at(d, wx, wy);
  const from = worldOf(wx - 1, wy);
  const to = worldOf(wx, wy);

  ok(JSON.stringify(layersAt(d, wx, wy)) === '[0]', 'a bare plaza cell has exactly its ground layer');

  addBrick(d, i, 0, 'b', 0);
  ok(near(layersAt(d, wx, wy)[0], 0.75), `one brick raises the cell to 0.75 (got ${layersAt(d, wx, wy)})`);
  ok(layersAt(d, wx, wy).length === 1, 'a brick REPLACES the surface it rests on — you cannot stand inside your own wall');
  ok(canMoveTo(d, from.x, from.z, to.x, to.z, 0.45, 0, true), 'a squirrel on the ground CAN step up onto a single brick');
  ok(near(resolveHeight(d, to.x, to.z, 0), 0.75), 'resolveHeight lands the walker on the brick top');

  addBrick(d, i, 2, 'b', 0);
  ok(near(layersAt(d, wx, wy)[0], 1.5), `two bricks put the top at 1.5 (got ${layersAt(d, wx, wy)})`);
  ok(!canMoveTo(d, from.x, from.z, to.x, to.z, 0.45, 0, true), 'a two-course brick wall BLOCKS the step — 1.5 is past STEP_MAX');
  ok(!canMoveTo(d, from.x, from.z, to.x, to.z, 0.45, 0, false), 'and blocks the strict (enemy / placement) rule too');

  // THE PRE-CHANGE MODEL — what layersAt returned before this bundle, and what a stale client
  // (PROTO < 24) still computes today. It sees the bare ground, so it walks straight through
  // the wall the server holds solid. This is the desync PROTO 24 exists to force off the wire.
  const legacyLayersAt = (dd, tx, ty) => {
    const out = [];
    if (isFloor(dd, tx, ty)) out.push(heightAt(dd, tx, ty));
    const b = bridgeAt(dd, tx, ty);
    if (b >= 0) out.push(b);
    return out;
  };
  ok(JSON.stringify(legacyLayersAt(d, wx, wy)) === '[0]', 'PROVEN-FAIL: the pre-change layersAt sees a 2-brick wall as bare ground at 0');
  ok(legacyLayersAt(d, wx, wy)[0] !== layersAt(d, wx, wy)[0], 'PROVEN-FAIL: old and new disagree about this cell — exactly the client/server split PROTO 24 catches');

  // falling still works: step off the wall's neighbour onto it and you land ON it, not in it
  ok(near(groundBelow(d, to.x, to.z, 4), 1.5), 'a faller lands on the brick top, not the ground under it');
  ok(groundBelow(d, to.x, to.z, 0.2) === 1.5 || near(groundBelow(d, to.x, to.z, 0.2), 1.5), 'the only layer at this cell is the run top, so a low fall still resolves to it');
}

// ── 3. the grounded rule ──────────────────────────────────────────────────────────────────
console.log('bricks: grounded stacks only');
{
  const d = flatZone();
  const i = at(d, 4, 4);
  const bases = () => brickBasesAt(d, 4, 4);
  ok(brickSupported(d, 4, 4, 0, bases()), 'lattice 0 rests flush on ground at 0');
  ok(!brickSupported(d, 4, 4, 2, bases()), 'lattice 2 floats over empty air until something fills 0');
  addBrick(d, i, 0, 'b', 0);
  ok(brickSupported(d, 4, 4, 2, bases()), 'once a block sits at 0, lattice 2 is its top and is supported');
  ok(!brickSupported(d, 4, 4, 1, bases()), 'lattice 1 is INSIDE the block below — not a base');
  ok(brickOccupied(d, i, 1, 'b'), 'a 2-unit block owns both of its lattice units');
  ok(addBrick(d, i, 1, 'b', 0) === null, 'addBrick refuses to intrude on an existing block');

  // a wall cell has no supporting surface at all
  ok(brickBasesAt(d, 0, 0).length === 0, 'a wall cell exposes no base surface');
  ok(!brickSupported(d, 0, 0, 0, brickBasesAt(d, 0, 0)), 'a brick cannot be grounded in a wall cell');

  // a deck cell exposes TWO bases and each carries its own independent run
  const dd = flatZone();
  const dt = at(dd, 6, 6);
  dd.bridges[dt] = 3; // a walk-under deck at 3
  ok(JSON.stringify(brickBasesAt(dd, 6, 6)) === '[0,3]', 'a walk-under deck cell exposes ground AND deck as bases');
  addBrick(dd, dt, 0, 'b', 0);   // a column foot on the ground
  addBrick(dd, dt, 8, 'b', 0);   // a brick ON the deck (3 / 0.375 = 8)
  const ls = layersAt(dd, 6, 6);
  ok(ls.length === 2 && near(ls[0], 0.75) && near(ls[1], 3.75), `both runs substitute independently (got ${ls})`);
  ok(near(brickRunTop(dd, 6, 6, 0), 0.75) && near(brickRunTop(dd, 6, 6, 3), 3.75), 'each base resolves its OWN run');
  ok(brickRunTop(dd, 6, 6, 1.5) === undefined, 'a base with no run based on it returns undefined, so the caller keeps its surface');
}

// ── 4. RENDER == COLLISION (the W-G invariant) ────────────────────────────────────────────
console.log('bricks: the renderer draws exactly what collision sees');
{
  const d = flatZone();
  const i = at(d, 7, 7);
  addBrick(d, i, 0, 'b', 1);
  addBrick(d, i, 2, 'b', 1);
  addBrick(d, at(d, 8, 7), 6, 'b', 1); // FLOATING — no support under lattice 6
  const inst = brickInstances(d);
  ok(inst.length === 2, `only the supported run is drawn (${inst.length} instances)`);
  ok(!inst.some((x) => x.tx === 8), 'the floating brick is drawn by NOBODY — it is invisible to layersAt, so it is invisible to the renderer');
  ok(JSON.stringify(layersAt(d, 8, 7)) === '[0]', 'and the cell under it still collides as plain ground — no phantom solid');
  ok(near(inst[1].y1, 1.5), 'the emitted instance tops match the collision layer exactly');

  // brickBasesAt must stay in lockstep with layersAt's inline copy, cell for cell.
  for (let ty = 0; ty < d.H; ty++) {
    for (let tx = 0; tx < d.W; tx++) {
      const bs = brickBasesAt(d, tx, ty);
      const ls = layersAt(d, tx, ty);
      if (bs.length !== ls.length) { fail(`brickBasesAt/layersAt length drift at ${tx},${ty}`); ty = d.H; break; }
    }
  }

  // WALL-CLASSIFICATION AUDIT (HZ-4, fourth axis). buildZoneMeshes draws a 3.2-tall wall block
  // in any cell that has NO floor geometry and NO bridge; a brick exists only where a run rests
  // on a brickBasesAt surface, which requires isFloor or a bridge. The two are disjoint — and
  // this loop is what stops a future cantilever rule from quietly drawing a wall inside a tower.
  for (const it of brickInstances(d)) {
    const wallCell = !hasFloorGeometry(d, it.tx, it.ty) && bridgeAt(d, it.tx, it.ty) < 0;
    if (wallCell) fail(`a brick is drawn into a wall-classified cell (${it.tx},${it.ty}) — buildZoneMeshes would draw a wall block through it`);
  }
  ok(brickFillsCell(d, 7, 7, brickBasesAt(d, 7, 7)), 'brickFillsCell reports the bricked cell');
  ok(!brickFillsCell(d, 8, 7, brickBasesAt(d, 8, 7)), 'brickFillsCell ignores an unsupported brick');
}

// ── 5. serialization: sparse, sorted, byte-stable ─────────────────────────────────────────
console.log('bricks: serialize / deserialize');
{
  clearBakedLevels();
  const clean = flatZone();
  ok(serializeDungeon(clean).bricks === undefined, 'a zone with no bricks emits NO bricks key — the sparse contract every shipped level rides');
  ok(serializeDungeon(clean).format === LEVEL_FORMAT_VERSION && LEVEL_FORMAT_VERSION === 5, 'the format version is 5');

  const d = flatZone();
  addBrick(d, at(d, 5, 5), 2, 'b', 3);
  addBrick(d, at(d, 5, 5), 0, 'b', 3); // deliberately out of order
  addBrick(d, at(d, 3, 3), 0, 'b', 0);
  const js = serializeDungeon(d);
  ok(Array.isArray(js.bricks) && js.bricks.length === 3, 'three bricks serialize to three lines');
  const sorted = js.bricks.slice().sort();
  ok(js.bricks[0].startsWith(String(at(d, 3, 3))), 'lines are sorted by cell index, then lattice — deterministic regardless of click order');
  ok(js.bricks[1] === `${at(d, 5, 5)}:0:b3` && js.bricks[2] === `${at(d, 5, 5)}:2:b3`, `the line encoding is "<i>:<k>:<shape><mat>" (got ${js.bricks.slice(1)})`);
  const disk = stringifyLevel(js);
  const d2 = deserializeDungeon(JSON.parse(disk));
  ok(stringifyLevel(serializeDungeon(d2)) === disk, 'serialize(deserialize(serialize)) is byte-identical');
  ok(near(layersAt(d2, 5, 5)[0], 1.5), 'the round-tripped document collides identically');
  ok(decodeBrick(encodeBrick({ i: 9, k: 4, s: 'b', m: 2 })).k === 4, 'encode/decode round-trip a record');
  ok(sorted.length === 3, 'sanity');

  // the baked-registry path (registerBakedLevel → generateZone clone) must carry bricks AND
  // rebuild the derived index — a clone that shared it would let an edit reach the registry.
  const meadow = generateZone('meadow', 4242);
  const mi = at(meadow, meadow.spawn.tx, meadow.spawn.ty);
  addBrick(meadow, mi, latticeIndex(heightAt(meadow, meadow.spawn.tx, meadow.spawn.ty)), 'b', 0);
  registerBakedLevel('meadow', JSON.parse(stringifyLevel(serializeDungeon(meadow))));
  const baked = generateZone('meadow', 4242);
  ok((baked.bricks || []).length === 1, 'a baked level carries its bricks through the registry clone');
  ok(near(layersAt(baked, meadow.spawn.tx, meadow.spawn.ty)[0], heightAt(meadow, meadow.spawn.tx, meadow.spawn.ty) + 0.75), 'the baked clone collides with its bricks');
  removeBrick(baked, mi, latticeIndex(heightAt(meadow, meadow.spawn.tx, meadow.spawn.ty)));
  const baked2 = generateZone('meadow', 4242);
  ok((baked2.bricks || []).length === 1, 'editing the clone did NOT reach back into the registry (the index is rebuilt per clone, never shared)');
  clearBakedLevels();
}

// ── 6. BEATABILITY: a brick wall that seals the boss must FAIL the save ───────────────────
console.log('bricks: reachability gates the save');
{
  const d = flatZone(14, 14);
  d.spawn = { tx: 2, ty: 7 };
  d.pois = { boss: { tx: 11, ty: 7 } };
  const before = checkZoneReachable(d);
  ok(before.ok, `the open plaza is beatable to start with (${before.failures.map((f) => f.kind)})`);

  // two courses across the full corridor width — a wall, not a step
  for (let ty = 1; ty < 13; ty++) {
    const i = at(d, 7, ty);
    addBrick(d, i, 0, 'b', 1);
    addBrick(d, i, 2, 'b', 1);
  }
  const sealed = checkZoneReachable(d);
  ok(!sealed.ok, 'a two-course brick wall sealing the boss FAILS checkZoneReachable — so handleSaveZone refuses to persist it');
  ok(sealed.failures.some((f) => f.kind === 'boss' || f.kind === 'floor'), `and the failure names the boss / coverage (${sealed.failures.map((f) => f.kind)})`);

  // knock ONE course out of the middle and the wall becomes a step you can walk over
  for (let ty = 5; ty <= 9; ty++) removeBrick(d, at(d, 7, ty), 2);
  const stepped = checkZoneReachable(d);
  ok(stepped.ok, `a single course is a walkable step, so the BFS routes over it again (${stepped.failures.map((f) => `${f.kind}:${f.msg}`)})`);
}

// ── 7. the cap, and the index under load ──────────────────────────────────────────────────
console.log('bricks: BRICK_MAX and the column index');
{
  const d = flatZone(64, 64);
  let placed = 0;
  for (let ty = 1; ty < 63 && placed < BRICK_MAX + 50; ty++) {
    for (let tx = 1; tx < 63 && placed < BRICK_MAX + 50; tx++) {
      if (addBrick(d, at(d, tx, ty), 0, 'b', 0)) placed++;
    }
  }
  ok(placed === BRICK_MAX, `addBrick stops at the cap (placed ${placed})`);
  ok(brickCount(d) === BRICK_MAX, 'brickCount agrees');
  ok(addBrick(d, at(d, 1, 1), 2, 'b', 0) === null, 'a brick over the cap is refused, not queued');
  ok(addBrick(d, at(d, 1, 1), BRICK_K_MAX + 1, 'b', 0) === null, 'a lattice index past BRICK_K_MAX is refused');
  ok(addBrick(d, -1, 0, 'b', 0) === null && addBrick(d, d.W * d.H, 0, 'b', 0) === null, 'an out-of-grid cell index is refused');

  // removing the last brick drops the key entirely, so a zone edited back to empty serializes
  // byte-identically to one that never had bricks.
  const e = flatZone();
  addBrick(e, at(e, 3, 3), 0, 'b', 0);
  removeBrick(e, at(e, 3, 3), 0);
  ok(e.bricks === undefined, 'removing the last brick removes the key — back to the sparse contract');
  ok(serializeDungeon(e).bricks === undefined, 'and the zone serializes with no bricks key');
  ok(stringifyLevel(serializeDungeon(e)) === stringifyLevel(serializeDungeon(flatZone())), 'byte-identical to a zone that never had a brick');
}

// ── 8. the index is derived, never serialized ─────────────────────────────────────────────
console.log('bricks: the derived index stays derived');
{
  const d = flatZone();
  addBrick(d, at(d, 4, 4), 0, 'b', 0);
  ok(Object.keys(d).indexOf('_brickCols') === -1, '_brickCols is non-enumerable — no spread / JSON copy can carry a stale index across a boundary');
  ok(JSON.parse(JSON.stringify(d))._brickCols === undefined, 'and JSON.stringify never emits it');
  const rebuilt = { ...d, bricks: d.bricks.map((b) => ({ ...b })) };
  buildBrickIndex(rebuilt);
  ok(near(brickRunTop(rebuilt, 4, 4, 0), 0.75), 'buildBrickIndex reconstructs a working index from the record list alone');
  ok(brickAt(d, at(d, 4, 4), 0) !== null && brickAt(d, at(d, 4, 4), 9) === null, 'brickAt addresses a single brick');
  ok(brickRunFrom(d, 4, 4, 0).length === 1 && brickRunFrom(d, 4, 4, 9).length === 0, 'brickRunFrom returns the run, or nothing');
  ok(TILE === 2, 'sanity: bricks are tile-locked to TILE');
}

// ── 9. P2 SHAPES: the slab is half a step, the ramp is a climb ────────────────────────────
console.log('bricks: slab + ramp collision truth');
{
  const d = flatZone();
  const si = at(d, 4, 4);
  const from = worldOf(3, 4), to = worldOf(4, 4);

  addBrick(d, si, 0, 's', 0);
  ok(near(layersAt(d, 4, 4)[0], 0.375), `a slab raises the cell HALF a course, to 0.375 (got ${layersAt(d, 4, 4)})`);
  ok(canMoveTo(d, from.x, from.z, to.x, to.z, 0.45, 0, false), 'a slab is a walkable step even under the strict rule');
  ok(brickSupported(d, 4, 4, 1, brickBasesAt(d, 4, 4)), 'a slab occupies ONE unit, so lattice 1 is its top and takes the next brick');
  ok(!brickOccupied(d, si, 1, 'b'), 'and lattice 1 is genuinely free — the block\'s 2-unit footprint is not assumed for every shape');
  addBrick(d, si, 1, 's', 0);
  ok(near(layersAt(d, 4, 4)[0], 0.75), 'two slabs make exactly one course');
  addBrick(d, si, 2, 's', 0);
  ok(near(layersAt(d, 4, 4)[0], 1.125), 'three slabs stand at 1.125');
  ok(!canMoveTo(d, from.x, from.z, to.x, to.z, 0.45, 0, true), 'and 1.125 is past STEP_MAX from the ground — a slab wall blocks like a brick wall');

  // THE RAMP — a legal one-step climb from the surface it rests on, by construction.
  const r = flatZone();
  const ri = at(r, 4, 4);
  const rfrom = worldOf(3, 4), rto = worldOf(4, 4);
  const rec = addBrick(r, ri, 0, 'r', 2, 'e');
  ok(rec && rec.o === 'e', 'a ramp records the orientation it was placed with');
  ok(near(layersAt(r, 4, 4)[0], 0.75), 'a ramp exposes its HIGH EDGE — base + BRICK_H, exactly as a block does');
  ok(canMoveTo(r, rfrom.x, rfrom.z, rto.x, rto.z, 0.45, 0, false), 'CANMOVETO UP A RAMP: base -> base + BRICK_H is exactly STEP_MAX, so the climb is always legal');
  ok(near(resolveHeight(r, rto.x, rto.z, 0), 0.75), 'and the walker resolves onto the ramp top');
  ok(addBrick(r, ri, 1, 'b', 0) === null, 'a ramp owns TWO lattice units like a block — nothing fits inside it');
  ok(addBrick(r, ri, 2, 'b', 0) !== null, 'but a brick stacks on a ramp\'s top');
  ok(near(brickRunTop(r, 4, 4, 0), 1.5), 'and the run walks straight through the ramp to the block above it');
  ok(brickRunFrom(r, 4, 4, 0).map((b) => b.s).join('') === 'rb', 'the run reports its shapes in order, bottom-up');
  for (const o of BRICK_ORIENTS) {
    const z = flatZone();
    addBrick(z, at(z, 4, 4), 0, 'r', 0, o);
    ok(near(layersAt(z, 4, 4)[0], 0.75), `a ${o}-facing ramp collides identically — orientation is render + authoring, never collision`);
  }

  // A RAMP STAIRCASE, walked by the reachability BFS — plan §P2 gate 4.
  const st = flatZone(16, 8);
  st.spawn = { tx: 2, ty: 4 };
  for (let n = 0; n < 5; n++) {          // course n at tx = 4+n: (n) blocks with a ramp on top
    const c = at(st, 4 + n, 4);
    for (let u = 0; u < n; u++) addBrick(st, c, u * 2, 'b', 1);
    addBrick(st, c, n * 2, 'r', 1, 'e');
  }
  st.pois = { summit: { tx: 8, ty: 4 } };
  const climb = checkZoneReachable(st, { minFloorPct: 0 });
  ok(near(layersAt(st, 8, 4)[0], 3.75), `the top of the staircase stands at 3.75 (got ${layersAt(st, 8, 4)})`);
  ok(climb.ok, `THE BFS WALKS UP A RAMP STAIRCASE (${climb.failures.map((f) => `${f.kind}:${f.msg}`)})`);
  ok(reachable(st).seenTiles[4 * st.W + 8] === 1, 'and the summit tile is genuinely in the reached set');
}

// ── 10. THE BFS LAYER KEY (proven-fail) ───────────────────────────────────────────────────
// The visited key used to bucket heights half a world unit wide. On the 0.375 brick lattice that
// merges genuinely distinct states — and merging in a VISITED set makes the walker SKIP a state
// it never visited, so a walkable zone reports as unreachable. §2's discipline again: assert the
// fix, and carry a model of the pre-change behaviour asserting that model was broken.
console.log('bricks: the reachability layer key separates the brick lattice');
{
  ok(layerKey(1.0) !== layerKey(1.125), 'a deck at 1.0 and a slab-topped column at 1.125 are DIFFERENT keys');
  ok(layerKey(0.375) !== layerKey(0.5) && layerKey(0.375) !== layerKey(0.25), 'and the lattice separates from the quarter-step terrain family');
  ok(layerKey(0.375) === 24 && LAYER_KEY_SCALE === 64, 'BRICK_LATTICE is an exact multiple of the key quantum — no lattice height can ever land between two buckets');
  ok(layerKey(0.75) === layerKey(0.75 + 1e-9), 'the key still absorbs float noise, which is the only thing the rounding was ever for');
  ok(near(layerKeyY(1.125), 1.125), 'and snapping back to world Y is lossless for a real layer');
  ok(Math.round(1.0 * 2) === Math.round(1.125 * 2), 'PROVEN-FAIL: the OLD key (round(h*2)) puts 1.0 and 1.125 in the same bucket');

  // A zone whose only route to the goal is through a tile reachable at BOTH 1.0 and 1.125.
  const d = flatZone(12, 12);
  d.spawn = { tx: 6, ty: 4 };
  const set = (tx, ty, h) => { d.heights[at(d, tx, ty)] = h; };
  set(6, 4, 0.25);   // spawn — adjacent to T, so the BFS reaches T at 1.0 on its FIRST expansion
  set(5, 4, 0.5);
  set(5, 5, 0.5);    // the detour that arrives at T high enough to resolve the 1.125 layer
  set(7, 5, 1.875);  // THE GOAL — 0.75 above 1.125, and 0.875 above 1.0
  for (const [tx, ty] of [[7, 4], [7, 6], [8, 5]]) d.tiles[at(d, tx, ty)] = 0; // sealed except via T
  const T = at(d, 6, 5);
  d.bridges[T] = 1.0;                 // a deck layer at 1.0 …
  addBrick(d, T, 0, 'b', 0);          // … and a ground column topping out at 1.125
  addBrick(d, T, 2, 's', 0);
  const ls = layersAt(d, 6, 5);
  ok(ls.length === 2 && near(ls[0], 1.125) && near(ls[1], 1.0), `T genuinely exposes two layers 0.125 apart (got ${ls})`);

  // The pre-change walker, verbatim except for the key. If this ever reaches the goal, the
  // scenario has stopped reproducing the bug and the assertion below is worthless.
  const legacyReachable = (dd) => {
    const seenTiles = new Uint8Array(dd.W * dd.H);
    const seenStates = new Set();
    const start = tileToWorld(dd.spawn.tx, dd.spawn.ty);
    const h0 = resolveHeight(dd, start.x, start.z, 0);
    const queue = [[dd.spawn.tx, dd.spawn.ty, h0]];
    const key = (tx, ty, h) => `${tx},${ty},${Math.round(h * 2)}`; // ← the bug
    seenStates.add(key(dd.spawn.tx, dd.spawn.ty, h0));
    seenTiles[dd.spawn.ty * dd.W + dd.spawn.tx] = 1;
    while (queue.length) {
      const [tx, ty, h] = queue.pop();
      const f = tileToWorld(tx, ty);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = tx + dx, ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= dd.W || ny >= dd.H) continue;
        const to = tileToWorld(nx, ny);
        if (!canMoveTo(dd, f.x, f.z, to.x, to.z, 0.45, h)) continue;
        const nh = resolveHeight(dd, to.x, to.z, h);
        const k = key(nx, ny, nh);
        if (seenStates.has(k)) continue;
        seenStates.add(k);
        seenTiles[ny * dd.W + nx] = 1;
        queue.push([nx, ny, nh]);
      }
    }
    return seenTiles;
  };
  const goal = 5 * d.W + 7;
  ok(legacyReachable(d)[goal] === 0, 'PROVEN-FAIL: the OLD key strands the goal — it marks T\'s 1.0 state as covering T\'s 1.125 state and never explores the route that exists');
  ok(reachable(d).seenTiles[goal] === 1, 'the widened key reaches it: the two layers are two states again');
}

// ── 11. MIXED-SHAPE SERIALIZATION ─────────────────────────────────────────────────────────
console.log('bricks: mixed shapes serialize, sanitize and round-trip');
{
  ok(encodeBrick({ i: 5, k: 2, s: 'b', m: 3 }) === '5:2:b3', 'a block encodes with NO suffix — byte-identical to what P1 wrote');
  ok(encodeBrick({ i: 5, k: 2, s: 's', m: 3 }) === '5:2:s3', 'a slab carries no orientation either — the suffix is sparse, not positional padding');
  ok(encodeBrick({ i: 5, k: 2, s: 'r', m: 3, o: 'w' }) === '5:2:r3w', 'a ramp appends its orientation to the RESERVED positional slot — no delimiter, no format bump');
  ok(encodeBrick({ i: 5, k: 2, s: 'r', m: 3 }) === '5:2:r3n', 'a ramp with no orientation encodes the default rather than an ambiguous blank');
  ok(encodeBrick({ i: 5, k: 2, s: 'b', m: 3, o: 'w' }) === '5:2:b3', 'an orientation on an UNORIENTED shape is dropped at encode — one canonical spelling per brick');
  const rd = decodeBrick('5:2:r3w');
  ok(rd && rd.s === 'r' && rd.o === 'w' && rd.m === 3, 'decode reads the orientation back');
  ok(decodeBrick('5:2:b3').o === undefined, 'and invents none for a block');
  ok(decodeBrick('5:2:r3ww') === null && decodeBrick('5:2:r') === null, 'a malformed body is not a record');

  const d = flatZone();
  addBrick(d, at(d, 5, 5), 0, 'r', 3, 'e');
  addBrick(d, at(d, 5, 5), 2, 's', 3);
  addBrick(d, at(d, 3, 3), 0, 'b', 0);
  const js = serializeDungeon(d);
  ok(js.bricks.join('|') === `${at(d, 3, 3)}:0:b0|${at(d, 5, 5)}:0:r3e|${at(d, 5, 5)}:2:s3`, `mixed shapes serialize sorted and suffixed (got ${js.bricks})`);
  const disk = stringifyLevel(js);
  const d2 = deserializeDungeon(JSON.parse(disk));
  ok(stringifyLevel(serializeDungeon(d2)) === disk, 'MIXED-SHAPE ROUND-TRIP IS BYTE-STABLE');
  ok(near(layersAt(d2, 5, 5)[0], 1.125), 'and the round-tripped ramp+slab column collides at 1.125');
  ok(brickAt(d2, at(d, 5, 5), 0).o === 'e', 'the orientation survives the round trip');

  // A P1-AUTHORED FILE (blocks only) must be byte-identical through P2 code — plan §P2 gate 5.
  const p1 = flatZone();
  addBrick(p1, at(p1, 2, 2), 0, 'b', 1);
  addBrick(p1, at(p1, 2, 2), 2, 'b', 1);
  addBrick(p1, at(p1, 9, 4), 0, 'b', 5);
  const p1disk = stringifyLevel(serializeDungeon(p1));
  ok(!/[nesw]/.test(JSON.stringify(serializeDungeon(p1).bricks)), 'a blocks-only zone emits no orientation letters anywhere');
  ok(stringifyLevel(serializeDungeon(deserializeDungeon(JSON.parse(p1disk)))) === p1disk, 'a P1-authored file round-trips byte-identically through P2 code');

  // THE SANITIZER accepts exactly the three shapes, and nothing else.
  const cell = 5 * 12 + 5;
  const hostile = {
    format: 4, W: 12, H: 12,
    tiles: Array.from({ length: 12 }, () => '0,12'), // one all-floor run per row (0 walls, then 12 floors)
    spawn: { tx: 2, ty: 2 }, exits: [], pois: {}, props: [],
    bricks: [
      `${cell}:0:b1`, `${cell + 1}:0:s1`, `${cell + 2}:0:r1e`,   // the three legal shapes
      `${cell + 3}:0:x1`, `${cell + 4}:0:B1`, `${cell + 5}:0:P1`, // unknown shapes — dropped
      `${cell + 6}:0:r1q`,                                       // ramp, illegal orientation — DEFAULTED
      `${cell + 7}:0:r1`,                                        // ramp, no orientation — DEFAULTED
      `${cell + 8}:0:b1e`,                                       // block with an orientation — STRIPPED
    ],
  };
  const hz = deserializeDungeon(hostile);
  const shapes = (hz.bricks || []).map((b) => b.s).sort().join('');
  ok(shapes === 'bbrrrs', `exactly the three known shapes survive, six records from nine lines (got "${shapes}")`);
  ok((hz.bricks || []).filter((b) => b.s === 'r').every((b) => isBrickOrient(b.o)), 'every surviving ramp has a legal orientation');
  ok(hz.bricks.find((b) => b.i === cell + 6).o === DEFAULT_ORIENT && hz.bricks.find((b) => b.i === cell + 7).o === DEFAULT_ORIENT, 'an illegal or missing ramp orientation DEFAULTS — cosmetic fields must not punch holes in walls');
  ok(hz.bricks.find((b) => b.i === cell + 8).o === undefined, 'and an orientation on a block is stripped, so the sparse contract holds');
  ok(stringifyLevel(serializeDungeon(hz)) === stringifyLevel(serializeDungeon(deserializeDungeon(serializeDungeon(hz)))), 'a sanitized hostile document is stable on re-serialization');

  // OVERLAP with mixed footprints: a slab owns ONE unit, so a record at k+1 is legal above it,
  // but a ramp/block at k still swallows k+1.
  const ov = deserializeDungeon({
    format: 4, W: 12, H: 12, tiles: Array.from({ length: 12 }, () => '0,12'),
    spawn: { tx: 2, ty: 2 }, exits: [], pois: {}, props: [],
    bricks: [`${cell}:0:s1`, `${cell}:1:s1`, `${cell}:2:r1n`, `${cell}:3:b1`],
  });
  ok(ov.bricks.length === 3, `the block at 3 intrudes on the ramp that owns 2-3 and is dropped (kept ${ov.bricks.map((b) => b.k + b.s)})`);
  ok(near(brickRunTop(ov, 5, 5, 0), 1.5), 'and the surviving run resolves slab+slab+ramp to 1.5');
}

// ── 12. RETYPE ────────────────────────────────────────────────────────────────────────────
console.log('bricks: retype in place');
{
  const d = flatZone();
  const i = at(d, 4, 4);
  addBrick(d, i, 0, 'b', 1);
  ok(retypeBrick(d, i, 0, { s: 's' }).s === 's', 'a block shrinks to a slab');
  ok(near(layersAt(d, 4, 4)[0], 0.375), 'and the collision layer follows immediately');
  ok(retypeBrick(d, i, 0, { s: 'r', o: 'w' }).o === 'w', 'a slab grows into an oriented ramp when the unit above is free');
  addBrick(d, i, 2, 'b', 1);
  ok(retypeBrick(d, i, 0, { s: 'b', m: 4 }).m === 4, 'material changes ride the same op');
  ok(retypeBrick(d, i, 2, { s: 'b' }) !== null, 'a no-op retype is still a success, not a refusal');
  // the refusal + rollback: shrink to a slab, fill the freed unit, then try to grow back
  retypeBrick(d, i, 0, { s: 's' });
  addBrick(d, i, 1, 's', 1);
  ok(retypeBrick(d, i, 0, { s: 'b' }) === null, 'growing back into an occupied unit is REFUSED');
  ok(brickAt(d, i, 0) && brickAt(d, i, 0).s === 's' && brickAt(d, i, 1), 'and the refusal rolls back — no hole where the brick used to be');
  ok(retypeBrick(d, i, 99, { s: 'b' }) === null, 'retyping a brick that is not there is a refusal, not a throw');
}

console.log(failures === 0 ? 'BRICKS PASS' : `BRICKS FAIL (${failures} failures)`);
process.exit(failures === 0 ? 0 : 1);
