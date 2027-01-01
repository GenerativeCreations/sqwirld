// remeshWorld must DISPOSE the outgoing world group, not just scene.remove() it.
//
// THE BUG (pre-existing, found while inventorying the editor for the brick builder):
// clearZone — the zone-travel path — has called disposeZoneTree since the C1 fix, freeing the
// old zone's geometries and materials before dropping the group. remeshWorld — the LEVEL
// EDITOR's path — only did `scene.remove(worldGroup.current)`. buildZoneMeshes allocates every
// geometry, material and instance buffer fresh on each call, so each remesh orphaned a whole
// zone's worth of GPU buffers. And remesh is not a rare event on that path: afterEdit →
// ctx.remesh() fires once per tile the paint cursor crosses, so an ordinary editing session
// leaks hundreds of zone-sized allocations and window.__renderInfo().geometries climbs
// monotonically. The asymmetry between two functions that do the same job is the whole bug.
//
// HOW THIS IS TESTED. main.js is browser code (three.js, DOM, an import map) and cannot be
// imported under node, so the repo's source-contract idiom applies (test/loginflow.mjs's second
// half is the precedent). But a regex alone would only pin the SPELLING of the fix, and this bug
// is about behaviour over many calls. So instead of matching text, this file EXTRACTS the two
// shipped function bodies verbatim from public/js/main.js and RUNS them against a fake THREE
// object graph that counts live geometries/materials/textures. The assertion is the one the plan
// states: the live count returns to baseline after 100 simulated edits instead of climbing.
// Delete the dispose call and the count climbs to ~101x baseline — red, loudly, with numbers.
//
// Run: node test/remeshleak.mjs
import fs from 'node:fs';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const SRC = fs.readFileSync('public/js/main.js', 'utf8');

// Slice a top-level `function name(...) { ... }` out of the source by brace matching. Both
// functions this file extracts are brace-clean (no braces inside strings, comments or regexes
// in either body), and the extraction is asserted below so a future refactor that breaks that
// assumption fails here rather than silently testing nothing.
function extractFunction(src, name) {
  const head = src.indexOf(`\nfunction ${name}(`);
  if (head < 0) return null;
  const open = src.indexOf('{', head);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(head + 1, i + 1);
    }
  }
  return null;
}

const disposeSrc = extractFunction(SRC, 'disposeZoneTree');
const remeshSrc = extractFunction(SRC, 'remeshWorld');
const clearSrc = extractFunction(SRC, 'clearZone');

console.log('remesh leak: the editor\'s remesh frees the GPU buffers it replaces');

ok(!!disposeSrc && /root\.traverse/.test(disposeSrc), 'extracted disposeZoneTree from public/js/main.js');
ok(!!remeshSrc && /buildZoneMeshes\(/.test(remeshSrc), 'extracted remeshWorld from public/js/main.js');
ok(!!clearSrc, 'extracted clearZone from public/js/main.js');

// ---------------------------------------------------------------------------
// A fake THREE graph with a GPU ledger. Nothing here models three.js beyond the four things
// disposeZoneTree actually touches: traverse(), .geometry, .material and .map.
// ---------------------------------------------------------------------------
const live = { geometries: 0, materials: 0, textures: 0 };
const alloc = { geometries: 0, materials: 0, textures: 0 };

function makeTexture() {
  alloc.textures++; live.textures++;
  let gone = false;
  return { dispose() { if (!gone) { gone = true; live.textures--; } } };
}
function makeGeometry(shared = false) {
  alloc.geometries++; live.geometries++;
  let gone = false;
  return { userData: shared ? { shared: true } : {}, get disposed() { return gone; }, dispose() { if (!gone) { gone = true; live.geometries--; } } };
}
function makeMaterial(withMap, shared = false) {
  alloc.materials++; live.materials++;
  let gone = false;
  return {
    userData: shared ? { shared: true } : {},
    map: withMap ? makeTexture() : null,
    get disposed() { return gone; },
    dispose() { if (!gone) { gone = true; live.materials--; } },
  };
}
function makeObject3D(children = []) {
  return {
    children,
    geometry: null,
    material: null,
    userData: {},
    add(c) { this.children.push(c); },
    traverse(fn) { fn(this); for (const c of this.children) c.traverse(fn); },
  };
}
function makeMesh(opts = {}) {
  const m = makeObject3D();
  m.geometry = makeGeometry(opts.sharedGeo);
  m.material = opts.multi
    ? [makeMaterial(false), makeMaterial(true)]
    : makeMaterial(!!opts.map, opts.sharedMat);
  return m;
}

// A stand-in for buildZoneMeshes: fresh allocations every call, exactly as the real one does
// (world.js holds no module-scope geometry/material cache — every mesh in a zone group is
// allocated inside buildZoneMeshes). 14 meshes ≈ the Drey's measured terrain draw calls.
const MESHES_PER_BUILD = 14;
let sharedGeo = null;
let sharedMat = null;
function fakeBuildZoneMeshes() {
  const group = makeObject3D();
  for (let i = 0; i < MESHES_PER_BUILD - 2; i++) group.add(makeMesh({ map: i % 3 === 0, multi: i % 5 === 0 }));
  // Two meshes carrying MODULE-SCOPE shared assets (actors.js's actorMaterial/glowMaterial and
  // main.js's _partyMarkerGeo are tagged userData.shared for exactly this reason). If the fix
  // ever disposes these, living entities break — so the test allocates them once and asserts
  // they survive every rebuild.
  if (!sharedGeo) { sharedGeo = makeGeometry(true); sharedMat = makeMaterial(false, true); }
  const a = makeObject3D(); a.geometry = sharedGeo; a.material = sharedMat; group.add(a);
  const b = makeObject3D(); b.geometry = sharedGeo; b.material = sharedMat; group.add(b);
  return { group, palette: { fog: 1 } };
}

const scene = { removed: 0, remove() { this.removed++; }, add() {} };
const worldGroup = { current: null };
const store = { dungeon: { W: 1, H: 1 }, currentZoneId: 'drey', zoneMeshes: null, minimapBase: null };
const lights = {};
const applyPalette = () => {};
const buildMinimapBase = () => ({});
// The bolted-door pass. A rebuild allocates FRESH portal objects, so the gate has to be re-applied
// or an editor remesh in the nook would un-bolt the exit — hence its presence in remeshWorld, and
// hence these two stubs. Neither allocates, so neither can affect the leak ledger this file counts.
const applyPortalGates = () => 0;
const coachFlags = () => ({});

const factory = new Function(
  'scene', 'worldGroup', 'store', 'lights', 'buildZoneMeshes', 'applyPalette', 'buildMinimapBase',
  'applyPortalGates', 'coachFlags',
  `${disposeSrc}\n${remeshSrc}\nreturn { remeshWorld, disposeZoneTree };`,
);
const { remeshWorld } = factory(scene, worldGroup, store, lights, fakeBuildZoneMeshes, applyPalette,
  buildMinimapBase, applyPortalGates, coachFlags);

// ---------------------------------------------------------------------------
// THE PROVEN-FAIL: 100 edits, and the ledger comes back to baseline.
// ---------------------------------------------------------------------------
remeshWorld(); // the initial build — this is the baseline every later edit must return to
const baseline = { ...live };
ok(baseline.geometries > 0 && baseline.materials > 0, `a built zone holds real GPU objects (${baseline.geometries} geometries, ${baseline.materials} materials, ${baseline.textures} textures)`);

const EDITS = 100;
const peak = { geometries: baseline.geometries };
for (let i = 0; i < EDITS; i++) {
  remeshWorld();
  if (live.geometries > peak.geometries) peak.geometries = live.geometries;
}

ok(live.geometries === baseline.geometries,
  `THE PROVEN-FAIL: after ${EDITS} editor remeshes, live geometries are back at baseline (${live.geometries}, expected ${baseline.geometries}; allocated ${alloc.geometries} in total)`);
ok(live.materials === baseline.materials,
  `…and live materials are back at baseline (${live.materials}, expected ${baseline.materials})`);
ok(live.textures === baseline.textures,
  `…and every material.map texture was released too (${live.textures}, expected ${baseline.textures})`);
ok(peak.geometries <= baseline.geometries,
  'the count never climbs mid-run either — the old group is freed BEFORE the new one is built, not batched up for later');
// EDITS removals, not EDITS + 1: the very first build has no outgoing group to remove.
ok(scene.removed === EDITS, `each remesh still removes the outgoing group from the scene exactly once (${scene.removed})`);

// The current group must be INTACT — a dispose that ran one call too late (or on the wrong
// group) would show up as a baseline-looking count made of dead objects.
{
  let liveInCurrent = 0;
  let deadInCurrent = 0;
  worldGroup.current.traverse((o) => {
    if (!o.geometry) return;
    if (o.geometry.disposed) deadInCurrent++; else liveInCurrent++;
  });
  ok(deadInCurrent === 0 && liveInCurrent === MESHES_PER_BUILD,
    `the CURRENT zone group is fully alive after the sweep (${liveInCurrent} live, ${deadInCurrent} disposed) — nothing disposed the group it just built`);
}
ok(!sharedGeo.disposed && !sharedMat.disposed,
  'module-scope userData.shared assets are never disposed — living entities survive an edit (the C1 carve-out)');

// ---------------------------------------------------------------------------
// SOURCE CONTRACT: the two paths stay symmetric, and dispose happens before the swap.
// The behavioural test above already fails if the call is deleted; these pin the SHAPE, so a
// reordering that happens to pass the fake ledger still can't ship.
// ---------------------------------------------------------------------------
console.log('\nsource contract: travel and remesh dispose the same way');
{
  const dIdx = remeshSrc.indexOf('disposeZoneTree(');
  const rIdx = remeshSrc.indexOf('scene.remove(');
  const bIdx = remeshSrc.indexOf('buildZoneMeshes(');
  ok(dIdx >= 0, 'remeshWorld calls disposeZoneTree');
  ok(dIdx >= 0 && rIdx > dIdx, 'contract: it disposes BEFORE it removes the group from the scene');
  ok(dIdx >= 0 && bIdx > dIdx, 'contract: …and before it builds the replacement, so peak VRAM never holds two zones');
  ok(/disposeZoneTree\(/.test(clearSrc || ''),
    'contract: clearZone (zone travel) still disposes too — the asymmetry between the two paths WAS the bug');
}

console.log(failed ? `\nREMESH LEAK FAIL (${failed})` : '\n✓ the editor\'s remesh returns GPU memory to baseline, and travel/remesh stay symmetric');
process.exit(failed ? 1 : 0);
