// P12-2 — THE BRICK BUILDER, Phase 2: STROKES, COLUMNS, RETYPE and the INCREMENTAL REMESH.
//
// What this file exists to prevent:
//
//  1. A 100-BRICK DRAG THAT COSTS 100 UNDO ENTRIES. The plan's §6.4 gate, stated as a number:
//     one drag = one undo entry, one BFS, and a rebuild per cell the cursor ENTERS (not per
//     mousemove event). Ctrl+Z after a wall is drawn must remove the wall, not one brick of it.
//  2. AN UNDO DELTA THAT DOESN'T INVERT. Bricks skip snap()/restore() entirely (they would
//     retain 180,000 objects across 60 snapshots), so the delta IS the undo. If it doesn't
//     round-trip, undo silently corrupts the document instead of failing loudly.
//  3. A REBUILD THAT LEAKS OR DESYNCS. rebuildBrickMeshes replaces the brick meshes of a live
//     zone group in place; it must dispose what it drops (the C1 rule), keep the `bands` array
//     IDENTITY (updateBandFade holds the reference across frames), and touch nothing else.
//
// HOW. editor.js is browser code (three.js, DOM, an import map) and cannot be imported under
// node, so the repo's source-contract idiom applies — and, as test/remeshleak.mjs established,
// the honest form of it EXTRACTS the shipped function bodies verbatim and RUNS them, against
// the REAL shared/bricks.js document model rather than a paraphrase of it. A regex would only
// pin the spelling; these bugs are about behaviour over a sequence of events.
//
// Run: node test/brickstroke.mjs
import fs from 'node:fs';
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);

let failures = 0;
const fail = (msg) => { console.log(`  ✗ FAIL: ${msg}`); failures++; };
const ok = (cond, msg) => { if (!cond) fail(msg); };

const bricks = await import('../shared/bricks.js');
const { brickBasesAt } = await import('../shared/dungeon.js');
const { rebuildBrickMeshes, brickInstances, rampGeometry, RAMP_YAW } = await import('../public/js/world.js');
const THREE = await import('three');

const SRC = fs.readFileSync('public/js/editor.js', 'utf8');

// Slice a top-level `function name(...) { ... }` out of the source by brace matching — the same
// extractor test/remeshleak.mjs uses, and asserted below so a refactor that breaks its
// assumptions fails here rather than silently testing nothing.
function extractFunction(src, name) {
  let head = src.indexOf(`\nfunction ${name}(`);
  if (head < 0) head = src.indexOf(`\nexport function ${name}(`);
  if (head < 0) return null;
  const open = src.indexOf('{', head);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(head + 1, i + 1); }
  }
  return null;
}

const NAMES = [
  'brickSlotRefusal', 'strokeCommit', 'strokeAdd', 'strokeRemove', 'strokeCells', 'strokeBand',
  'pushBrickDelta', 'applyBrickDelta', 'raiseBrickColumns', 'retypeSelectedBricks',
];
const bodies = {};
console.log('brick strokes: the shipped functions are extracted, not paraphrased');
for (const n of NAMES) {
  bodies[n] = extractFunction(SRC, n);
  ok(!!bodies[n], `extracted ${n}() from public/js/editor.js`);
}
if (failures) { console.log('BRICK STROKES FAIL (extraction)'); process.exit(1); }

// ---------------------------------------------------------------------------
// The harness: the editor's module-scope collaborators, and nothing else. `stroke` is declared
// INSIDE the factory because it is the editor's own module-scope ledger.
// ---------------------------------------------------------------------------
const W = 16, H = 16;
function flatZone() {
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
const at = (tx, ty) => ty * W + tx;

let dungeon = flatZone();
const counts = { afterEdit: 0, brickScoped: 0, full: 0, validate: 0, toast: [] };
const state = {
  brickShape: 'b', brickOrient: 'n', deckStyle: 1, brickLift: 0,
  sel: [], undo: [], redo: [],
};
const ctx = { getDungeon: () => dungeon, toast: (m) => counts.toast.push(m) };
// Stands in for editor.js's afterEdit — the counter that makes the §6.4 gate a number. The
// real one runs validate() only OUTSIDE the 'bricks' scope, which this mirrors so the deferral
// is measured rather than asserted by regex alone (and is regex-asserted too, below).
const afterEdit = (markDirty = true, scope = 'all') => {
  counts.afterEdit++;
  if (scope === 'bricks') counts.brickScoped++;
  else { counts.full++; counts.validate++; }
};
const idx = (d, tx, ty) => ty * d.W + tx;

const factory = new Function(
  'state', 'ctx', 'afterEdit', 'idx', 'brickBasesAt', 'B',
  `const { BRICK_LATTICE, BRICK_MAX, BRICK_K_MAX, SHAPE_UNITS, latticeIndex, latticeY,
           addBrick, removeBrick, retypeBrick, brickAt, brickCount, brickOccupied,
           brickRunTop, brickRunFrom, brickSupported } = B;
   let stroke = null;
   ${NAMES.map((n) => bodies[n]).join('\n')}
   return {
     ${NAMES.join(', ')},
     beginStroke: (s) => { stroke = s; },
     getStroke: () => stroke,
   };`,
);
const E = factory(state, ctx, afterEdit, idx, brickBasesAt, bricks);

// A stroke exactly as beginBrickStroke arms one.
const arm = (i0, k, mode = 'free', erase = false) => {
  E.beginStroke({ erase, mode, i0, k, tiles: new Map(), removed: [] });
};

// ---------------------------------------------------------------------------
// 1. COALESCING — the plan's §6.4 gate, as a number
// ---------------------------------------------------------------------------
console.log('brick strokes: a 100-brick drag is ONE undo entry and ZERO reachability runs');
{
  dungeon = flatZone();
  counts.afterEdit = 0; counts.brickScoped = 0; counts.full = 0; counts.validate = 0;
  state.undo.length = 0; state.redo.length = 0;

  arm(at(1, 1), 0);
  let laid = 0;
  for (let ty = 1; ty < 11; ty++) {
    for (let tx = 1; tx < 11; tx++) {
      if (E.strokeAdd(dungeon, { i: at(tx, ty), k: 0 })) { laid++; afterEdit(true, 'bricks'); }
    }
  }
  ok(laid === 100, `the drag laid 100 bricks (got ${laid})`);
  ok(state.undo.length === 0, 'and pushed NOTHING onto the undo stack while it was running');
  ok(counts.validate === 0, 'and ran the reachability BFS ZERO times mid-stroke — a full BFS per brick is what §6.4 refuses');
  ok(counts.brickScoped === 100 && counts.full === 0, 'every mid-stroke rebuild took the brick-only scope, never the whole-zone one');

  E.strokeCommit();
  ok(state.undo.length === 1, `THE GATE: the whole 100-brick drag is ONE undo entry (got ${state.undo.length})`);
  ok(counts.validate === 1, 'and exactly ONE reachability run, at the end, where the ribbon is actually read');
  ok(state.undo[0].added.length === 100 && state.undo[0].removed.length === 0, 'the single entry carries all 100 records');
  ok(E.getStroke() === null, 'and the stroke ledger is cleared, so the next press starts clean');
  ok(bricks.brickCount(dungeon) === 100, 'the document holds 100 bricks');

  // …and it inverts.
  E.applyBrickDelta(state.undo[0], true);
  ok(bricks.brickCount(dungeon) === 0, 'ONE undo removes the whole wall, not one brick of it');
  E.applyBrickDelta(state.undo[0], false);
  ok(bricks.brickCount(dungeon) === 100, 'and redo puts all 100 back');
}

// ---------------------------------------------------------------------------
// 2. THE LEDGER — a stroke that backtracks describes only what changed
// ---------------------------------------------------------------------------
console.log('brick strokes: the delta describes the net change, not the gesture');
{
  dungeon = flatZone();
  state.undo.length = 0;
  bricks.addBrick(dungeon, at(5, 5), 0, 'b', 0); // a brick that was already there

  arm(at(3, 3), 0, 'free', true);
  E.strokeRemove(dungeon, at(5, 5), 0);
  E.strokeCommit();
  ok(state.undo.length === 1 && state.undo[0].removed.length === 1 && state.undo[0].added.length === 0, 'an erase stroke commits a removal-only delta');
  E.applyBrickDelta(state.undo[0], true);
  ok(bricks.brickAt(dungeon, at(5, 5), 0) !== null, 'undoing an erase puts the brick back');

  // paint one, then erase it in the SAME stroke: the delta must be empty, not add+remove
  dungeon = flatZone();
  state.undo.length = 0;
  arm(at(4, 4), 0);
  E.strokeAdd(dungeon, { i: at(4, 4), k: 0 });
  E.strokeRemove(dungeon, at(4, 4), 0);
  ok(E.getStroke().tiles.size === 0 && E.getStroke().removed.length === 0, 'a brick added and taken back inside one stroke leaves NO trace in either ledger');
  E.strokeCommit();
  ok(state.undo.length === 0, 'and a stroke that changed nothing pushes no undo entry at all');
}

// ---------------------------------------------------------------------------
// 3. LINE + RECT, and the rubber band
// ---------------------------------------------------------------------------
console.log('brick strokes: line and rect fill, rubber-banded');
{
  dungeon = flatZone();
  ok(E.strokeCells(dungeon, at(3, 3), at(7, 3), 'line').length === 5, 'a 5-tile horizontal line covers 5 cells');
  ok(E.strokeCells(dungeon, at(3, 3), at(3, 8), 'line').length === 6, 'a vertical line covers its run');
  const diag = E.strokeCells(dungeon, at(3, 3), at(8, 5), 'line');
  ok(diag.length === 6 && diag.every((i) => ((i / W) | 0) === 3), 'a diagonal drag AXIS-LOCKS to the longer run — a Bresenham staircase of solid blocks reads as a wall with holes');
  ok(E.strokeCells(dungeon, at(2, 2), at(5, 6), 'rect').length === 20, 'a rect covers the whole 4x5 box');

  // the band: drag out, then drag BACK, and the run shrinks instead of stranding bricks
  state.undo.length = 0;
  arm(at(2, 2), 0, 'rect');
  E.strokeAdd(dungeon, { i: at(2, 2), k: 0 });
  E.strokeBand(dungeon, at(6, 6));
  ok(bricks.brickCount(dungeon) === 25, `the rect fills 5x5 (got ${bricks.brickCount(dungeon)})`);
  E.strokeBand(dungeon, at(4, 4));
  ok(bricks.brickCount(dungeon) === 9, `dragging back SHRINKS it to 3x3 (got ${bricks.brickCount(dungeon)}) — a rubber band, not a paint trail`);
  E.strokeCommit();
  ok(state.undo.length === 1 && state.undo[0].added.length === 9, 'and the committed delta describes the 9 that survived, not the 25 the cursor visited');

  // a band that crosses a cell it cannot build on skips THAT cell and lays the rest
  dungeon = flatZone();
  dungeon.tiles[at(4, 4)] = 0; // a wall cell — no supporting surface at all
  arm(at(3, 4), 0, 'line');
  E.strokeAdd(dungeon, { i: at(3, 4), k: 0 });
  E.strokeBand(dungeon, at(6, 4));
  ok(bricks.brickCount(dungeon) === 3, `the run lays 3 of 4 cells and refuses the wall cell (got ${bricks.brickCount(dungeon)})`);
  ok(bricks.brickAt(dungeon, at(4, 4), 0) === null, 'the grounded rule is enforced per cell — a stroke cannot smuggle a floating brick past it');
}

// ---------------------------------------------------------------------------
// 4. COLUMN RAISE / LOWER
// ---------------------------------------------------------------------------
console.log('brick strokes: column raise / lower on the selection');
{
  dungeon = flatZone();
  state.undo.length = 0;
  bricks.addBrick(dungeon, at(5, 5), 0, 'b', 2);
  bricks.addBrick(dungeon, at(6, 5), 0, 's', 3);
  state.sel = [{ kind: 'brick', i: at(5, 5), k: 0 }, { kind: 'brick', i: at(6, 5), k: 0 }];

  E.raiseBrickColumns(1);
  ok(bricks.brickAt(dungeon, at(5, 5), 2) !== null, 'raise adds a course on TOP of the block column');
  ok(bricks.brickAt(dungeon, at(6, 5), 1) !== null, 'and on top of the slab column — at the slab\'s own 1-unit pitch');
  ok(bricks.brickAt(dungeon, at(6, 5), 1).s === 's', 'the new course matches the shape you selected, not a hardcoded block');
  ok(bricks.brickAt(dungeon, at(5, 5), 2).m === 2, 'and its material');
  ok(state.undo.length === 1 && state.undo[0].added.length === 2, 'both columns rise in ONE undo entry');

  E.raiseBrickColumns(-1);
  ok(bricks.brickAt(dungeon, at(5, 5), 2) === null && bricks.brickAt(dungeon, at(6, 5), 1) === null, 'lower takes the top course back off');
  ok(state.undo.length === 2 && state.undo[1].removed.length === 2, 'as its own single entry');
  E.applyBrickDelta(state.undo[1], true);
  ok(bricks.brickAt(dungeon, at(5, 5), 2) !== null, 'and it inverts');

  // lowering past the bottom empties the column and drops the stale selection entries
  dungeon = flatZone();
  bricks.addBrick(dungeon, at(7, 7), 0, 'b', 0);
  state.sel = [{ kind: 'brick', i: at(7, 7), k: 0 }];
  E.raiseBrickColumns(-1);
  ok(bricks.brickCount(dungeon) === 0, 'the last course comes off');
  ok(state.sel.length === 0, 'and the selection does not keep pointing at a brick that no longer exists');
  E.raiseBrickColumns(-1);
  ok(true, 'lowering an empty selection is a no-op, not a throw');
}

// ---------------------------------------------------------------------------
// 5. RETYPE
// ---------------------------------------------------------------------------
console.log('brick strokes: retype the selection');
{
  dungeon = flatZone();
  state.undo.length = 0;
  bricks.addBrick(dungeon, at(5, 5), 0, 'b', 1);
  bricks.addBrick(dungeon, at(6, 5), 0, 'b', 1);
  state.sel = [{ kind: 'brick', i: at(5, 5), k: 0 }, { kind: 'brick', i: at(6, 5), k: 0 }];

  E.retypeSelectedBricks({ s: 's' });
  ok(bricks.brickAt(dungeon, at(5, 5), 0).s === 's' && bricks.brickAt(dungeon, at(6, 5), 0).s === 's', 'both bricks retype to slabs');
  ok(state.undo.length === 1 && state.undo[0].added.length === 2 && state.undo[0].removed.length === 2, 'a retype is ONE delta carrying the before AND after records');
  E.applyBrickDelta(state.undo[0], true);
  ok(bricks.brickAt(dungeon, at(5, 5), 0).s === 'b', 'and undo restores the original shape');
  E.applyBrickDelta(state.undo[0], false);

  E.retypeSelectedBricks({ s: 'r', o: 'w' });
  ok(bricks.brickAt(dungeon, at(5, 5), 0).o === 'w', 'orientation rides the same verb');
  E.retypeSelectedBricks({ m: 4 });
  ok(bricks.brickAt(dungeon, at(5, 5), 0).m === 4 && bricks.brickAt(dungeon, at(5, 5), 0).s === 'r', 'a material-only retype leaves the shape alone');

  // a partial refusal reports itself instead of silently doing half the job
  dungeon = flatZone();
  state.undo.length = 0; counts.toast.length = 0;
  bricks.addBrick(dungeon, at(5, 5), 0, 's', 0);
  bricks.addBrick(dungeon, at(5, 5), 1, 's', 0); // the unit a block would need
  bricks.addBrick(dungeon, at(6, 5), 0, 's', 0);
  state.sel = [{ kind: 'brick', i: at(5, 5), k: 0 }, { kind: 'brick', i: at(6, 5), k: 0 }];
  E.retypeSelectedBricks({ s: 'b' });
  ok(bricks.brickAt(dungeon, at(5, 5), 0).s === 's', 'the boxed-in slab is left exactly as it was');
  ok(bricks.brickAt(dungeon, at(5, 5), 1) !== null, 'and the brick above it is untouched — the refusal rolled back');
  ok(bricks.brickAt(dungeon, at(6, 5), 0).s === 'b', 'while the one with room did change');
  ok(counts.toast.some((t) => /refused/.test(t)), `and the author is TOLD it was partial (${counts.toast})`);
}

// ---------------------------------------------------------------------------
// 6. THE INCREMENTAL REMESH — real world.js, real THREE
// ---------------------------------------------------------------------------
console.log('brick strokes: rebuildBrickMeshes replaces only the bricks, and disposes what it drops');
{
  dungeon = flatZone();
  for (let tx = 2; tx < 9; tx++) bricks.addBrick(dungeon, at(tx, 4), 0, 'b', 1);
  bricks.addBrick(dungeon, at(3, 6), 0, 'r', 1, 'e'); // a second SHAPE FAMILY -> a second mesh

  // Stand in for what buildZoneMeshes leaves behind: a group with some non-brick meshes, a
  // `bands` array the fader holds by reference, and the brick pass's own output.
  const group = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  floor.userData.band = 0;
  group.add(floor);
  const bands = [floor];
  const built = { group, bands };

  rebuildBrickMeshes(dungeon, built);
  const brickMeshes = () => group.children.filter((o) => o.userData.isBrick);
  ok(brickMeshes().length === 2, `two shape families -> two InstancedMeshes (got ${brickMeshes().length})`);
  ok(brickMeshes().reduce((n, m) => n + m.count, 0) === 8, 'carrying all 8 instances between them');
  ok(bands.length === 3 && bands[0] === floor, 'the brick meshes joined the SAME bands array the fader already holds — a new array would leave it animating orphans');
  ok(group.children.includes(floor), 'and the non-brick geometry is untouched');

  // THE GPU LEDGER (the C1 rule, measured rather than regexed): three.js fires a 'dispose'
  // event on the geometry/material objects themselves, so the count of those events is the
  // count of buffers actually handed back.
  const dropped = brickMeshes();
  let disposals = 0;
  const seen = new Set();
  for (const m of dropped) {
    for (const o of [m.geometry, m.material]) {
      if (!o || seen.has(o)) continue;   // the box geometry is shared across bands
      seen.add(o);
      o.addEventListener('dispose', () => { disposals++; });
    }
  }
  bricks.addBrick(dungeon, at(9, 4), 0, 'b', 1);
  rebuildBrickMeshes(dungeon, built);
  ok(brickMeshes().reduce((n, m) => n + m.count, 0) === 9, 'a second rebuild picks up the new brick');
  ok(!group.children.some((o) => dropped.includes(o)), 'the previous brick meshes are out of the group');
  ok(bands.length === 3 && !bands.some((m) => dropped.includes(m)), 'and out of the bands array — no stale mesh left fading');
  ok(disposals === seen.size, `every dropped geometry and material was disposed (${disposals}/${seen.size}) — C1: buffers live exactly as long as the group that owns them`);

  // …and the draw list still comes from the collision model, not from d.bricks directly.
  bricks.addBrick(dungeon, at(11, 11), 8, 'b', 1); // FLOATING — unsupported
  rebuildBrickMeshes(dungeon, built);
  ok(brickMeshes().reduce((n, m) => n + m.count, 0) === 9, 'the incremental path draws the SUPPORTED run only — same derivation as the full pass, so the two cannot drift');
  ok(brickInstances(dungeon).length === 9, 'and agrees with brickInstances, which is where it got the list');

  // draw-call budget: the plan's ceiling is 12 brick draw calls, worst case
  ok(brickMeshes().length <= 12, `brick draw calls stay inside the plan's §6.1 ceiling (got ${brickMeshes().length})`);
}

// ---------------------------------------------------------------------------
// 7. THE RAMP WEDGE — a solid you can see from outside
// ---------------------------------------------------------------------------
// This caught a real bug during the build: every face of the wedge was wound the wrong way, so
// computeVertexNormals pointed all eight normals INWARD. The brick materials are FrontSide, so
// the ramps would have been invisible from every angle a player can stand at — a brick the
// collision model holds solid that the renderer draws nothing for, which is the W-G failure mode
// with the sign flipped, and it is invisible to any test that only counts instances.
console.log('brick strokes: the ramp wedge is wound to be seen from outside');
{
  const g = rampGeometry();
  const p = g.attributes.position.array;
  const n = g.attributes.normal.array;
  const V = [];
  for (let i = 0; i < p.length; i += 3) V.push([p[i], p[i + 1], p[i + 2]]);
  ok(V.length === 24, `the prism is 8 triangles (got ${V.length / 3})`);
  // CONVEXITY, not a centroid dot: the wedge's slope plane passes through the origin, so a
  // centroid test reads ~0 there and would pass an inverted face. For a convex solid every
  // vertex must lie on or BEHIND every face's plane.
  let inward = 0;
  for (let t = 0; t < V.length / 3; t++) {
    const a = V[t * 3];
    const nx = n[t * 9], ny = n[t * 9 + 1], nz = n[t * 9 + 2];
    let worst = -Infinity;
    for (const v of V) worst = Math.max(worst, (v[0] - a[0]) * nx + (v[1] - a[1]) * ny + (v[2] - a[2]) * nz);
    if (worst > 1e-6) inward++;
  }
  ok(inward === 0, `every face normal points OUT of the solid (${inward} inward) — an inward-wound FrontSide wedge is an invisible one`);

  // The slope's own normal says which way the ramp climbs, and it must agree with RAMP_YAW.
  const slope = [];
  for (let t = 0; t < V.length / 3; t++) {
    const ny = n[t * 9 + 1];
    if (ny > 0.3 && ny < 0.99) slope.push([n[t * 9], ny, n[t * 9 + 2]]);
  }
  ok(slope.length === 2, `exactly two triangles make the sloped face (got ${slope.length})`);
  ok(slope.every((s) => s[2] < -0.2), 'the slope faces the LOW edge at -Z, so the high edge is at +Z');
  ok(RAMP_YAW.s === 0 && Math.abs(RAMP_YAW.n - Math.PI) < 1e-9, 'and the unrotated wedge is the SOUTH-rising one, which is what RAMP_YAW says');
  ok(Object.keys(RAMP_YAW).sort().join('') === 'ensw', 'all four orientations have a yaw');
  const ys = new Set(Object.values(RAMP_YAW).map((v) => Math.round(Math.sin(v) * 1000) + ':' + Math.round(Math.cos(v) * 1000)));
  ok(ys.size === 4, 'and the four yaws are genuinely distinct quarter turns');
  // A ramp is never taller than a block: the render/collision divergence is capped at one step.
  const ymin = Math.min(...V.map((v) => v[1])), ymax = Math.max(...V.map((v) => v[1]));
  ok(Math.abs((ymax - ymin) - 0.75) < 1e-6, `the wedge is exactly BRICK_H tall (got ${(ymax - ymin).toFixed(3)})`);
}

// ---------------------------------------------------------------------------
// 8. SOURCE CONTRACTS — the wiring the extracted functions cannot show
// ---------------------------------------------------------------------------
console.log('brick strokes: the wiring');
{
  const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
  const WORLD = fs.readFileSync('public/js/world.js', 'utf8');
  const afterEditSrc = extractFunction(SRC, 'afterEdit');
  ok(!!afterEditSrc && /scope\s*=\s*'all'/.test(afterEditSrc), 'afterEdit takes a scope, defaulting to the shipped whole-zone behaviour');
  ok(/bricksOnly\s*=\s*scope === 'bricks'/.test(afterEditSrc), 'the brick scope is opt-in and named');
  ok(/if \(!bricksOnly\) validate\(\)/.test(afterEditSrc), 'THE DEFERRAL: validate() does not run on a brick-scoped edit');
  ok(/ctx\.remeshBricks\(\)/.test(afterEditSrc) && /else ctx\.remesh\(\)/.test(afterEditSrc), 'and the brick scope takes the incremental remesh, falling back to the full one');
  ok(!/buildMinimapBase/.test(extractFunction(MAIN, 'remeshBricks') || ''), 'remeshBricks does NOT re-raster the minimap — bricks do not appear on it');
  ok(/rebuildBrickMeshes\(store\.dungeon, store\.zoneMeshes\)/.test(extractFunction(MAIN, 'remeshBricks') || ''), 'remeshBricks delegates to world.js rather than reimplementing the pass');
  ok(/remeshBricks,/.test(MAIN.slice(MAIN.indexOf('editor.init('))), 'and it is injected into the editor context');
  ok(/if \(state\.tool === 'brick'\) \{ beginBrickStroke\(e, cx, cy\); return; \}/.test(SRC), 'the Brick tool\'s press arms a stroke');
  ok(/d\.tool === 'brickstroke'.*continueBrickStroke/.test(SRC), 'the drag continues it');
  ok(/d\.tool === 'brickstroke'.*strokeCommit\(\)/.test(SRC), 'and the release commits it');
  ok((SRC.match(/pushBrickDelta\(/g) || []).length >= 4, 'sanity: pushBrickDelta is still the one way a brick op reaches the undo stack');
  const rb = extractFunction(WORLD, 'rebuildBrickMeshes');
  ok(!!rb && /geometry\.dispose\(\)/.test(rb) && /material\.dispose\(\)/.test(rb), 'rebuildBrickMeshes disposes the meshes it drops');
  ok(/bands\.splice\(at, 1\)/.test(rb), 'and splices `bands` in place rather than rebinding it');
  ok(/buildBrickMeshes\(/.test(rb), 'and rebuilds through the SAME pass the full build uses');
}

console.log(failures === 0 ? 'BRICK STROKES PASS' : `BRICK STROKES FAIL (${failures} failures)`);
process.exit(failures === 0 ? 0 : 1);
