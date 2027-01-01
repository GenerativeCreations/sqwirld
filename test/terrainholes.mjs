
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);

const { canopyShadeTiles, pondFootprint, ELDERWOOD_OPEN_SKY, EDGE_TREATMENTS, EDGE_VOID_KINDS, edgeTreatmentFor } = await import('../public/js/world.js');
const { generateZone, ZONE_DEFS, hasFloorGeometry, bridgeAt, heightAt } = await import('../shared/dungeon.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const SEED = 810502026;
const isVoid = (d, tx, ty) => !hasFloorGeometry(d, tx, ty) && bridgeAt(d, tx, ty) < 0;
// buildZoneMeshes' own wall rule, restated so this test fails if the renderer and the fill ever
// disagree about what already has geometry (same idiom as test/pondwater.mjs).
function rendersAsWall(d, tx, ty) {
  if (!isVoid(d, tx, ty)) return false;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) if (hasFloorGeometry(d, tx + dx, ty + dy)) return true;
  }
  return false;
}
// Every cell that renders as NOTHING today: the bug's exact footprint.
function bareVoid(d) {
  const out = [];
  for (let ty = 0; ty < d.H; ty++) {
    for (let tx = 0; tx < d.W; tx++) if (isVoid(d, tx, ty) && !rendersAsWall(d, tx, ty)) out.push([tx, ty]);
  }
  return out;
}
// Is this void cell connected to the map border through void? (Then it is sky, not a hole.)
function openToSkySet(d) {
  const open = new Uint8Array(d.W * d.H);
  const stack = [];
  const seed = (tx, ty) => { if (!open[ty * d.W + tx] && isVoid(d, tx, ty)) { open[ty * d.W + tx] = 1; stack.push([tx, ty]); } };
  for (let tx = 0; tx < d.W; tx++) { seed(tx, 0); seed(tx, d.H - 1); }
  for (let ty = 0; ty < d.H; ty++) { seed(0, ty); seed(d.W - 1, ty); }
  while (stack.length) {
    const [tx, ty] = stack.pop();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = tx + dx; const ny = ty + dy;
      if (nx >= 0 && ny >= 0 && nx < d.W && ny < d.H) seed(nx, ny);
    }
  }
  return open;
}

// ---------------------------------------------------------------------------------------
// THE GATE, written once so the controls run through the identical assertions.
// ---------------------------------------------------------------------------------------
const OPEN_SKY_ZONES = ['elderwood2', 'elderwood3', 'elderwood5', 'stonebough', 'scarp', 'aerie'];
// …and the subset of them the CENSUS below can hold to zero. ELDERWOOD_OPEN_SKY (elderwood3/4/5)
// is excluded at the CALL SITE rather than inside canopyShadeTiles — see the wiring block at the
// bottom of this file, and the helper's own header — so the helper legitimately returns cells for
// those three and the renderer never asks it. elderwood4 has always been in that position (its
// crown arms enclose sky between them: the 160 cells in the census). The spiral-space pass put
// elderwood3 there too, by the same mechanism: its walkway is 3 tiles wide RADIALLY now instead
// of the 1 tile the tangent-vs-normal bug was actually laying, so the windings stopped leaking
// 4-connected void through themselves and the trunk core reads as enclosed. Nothing about the
// frame changes — the bole fills that core opaquely and the renderer skips the fill regardless;
// what changed is only that the helper can now SEE the enclosure. Holding a zone the renderer
// already skips to zero would be pinning an accident, so the census asks the question only of the
// zones where the answer is load-bearing.
const CENSUS_SKY = OPEN_SKY_ZONES.filter((z) => !ELDERWOOD_OPEN_SKY.has(z));

function gate(fill, assert) {
  for (const zoneId of Object.keys(ZONE_DEFS)) {
    const d = generateZone(zoneId, SEED);
    const tiles = fill(d);
    const open = openToSkySet(d);
    const key = new Set(tiles.map(([tx, ty]) => ty * d.W + tx));
    const pond = d.pois && d.pois.pond ? new Set(pondFootprint(d, d.pois.pond).tiles.map(([tx, ty]) => ty * d.W + tx)) : new Set();

    // 1. NEVER cover something that already has geometry — a fill over a floor tile would
    //    plate the ground, and one over a wall cell would fight the wall block's own faces.
    let overGeometry = 0;
    for (const [tx, ty] of tiles) if (!isVoid(d, tx, ty) || rendersAsWall(d, tx, ty)) overGeometry++;
    assert(overGeometry === 0, `${zoneId}: no fill lands on a cell that already has geometry (${overGeometry})`);

    // 2. NEVER fill open sky. This is the whole reason the rule is enclosure.
    let sky = 0;
    for (const [tx, ty] of tiles) if (open[ty * d.W + tx]) sky++;
    assert(sky === 0, `${zoneId}: no fill lands on void connected to the map border (${sky})`);

    // 3. NEVER fill a pond basin — the water surface owns those cells.
    let inPond = 0;
    for (const [tx, ty] of tiles) if (pond.has(ty * d.W + tx)) inPond++;
    assert(inPond === 0, `${zoneId}: no fill lands inside the pond footprint (${inPond})`);

    // 4. COVER every enclosed hole. This is the bug: an uncovered one shows sky.
    let uncovered = 0;
    for (const [tx, ty] of bareVoid(d)) {
      const i = ty * d.W + tx;
      if (open[i] || pond.has(i)) continue;
      if (!key.has(i)) uncovered++;
    }
    assert(uncovered === 0, `${zoneId}: every enclosed sky-hole is filled (${uncovered} left showing)`);

    // 5. The fill must sit at the surrounding terrain height, or a hole in a raised deck gets
    //    plugged down at y=0 and reads as a pit instead of a floor.
    let wrongHeight = 0;
    for (const [tx, ty, h] of tiles) if (h !== heightAt(d, tx, ty)) wrongHeight++;
    assert(wrongHeight === 0, `${zoneId}: every fill carries its own cell's terrain height (${wrongHeight} wrong)`);
  }
}

function countFailures(body) {
  let n = 0;
  body((cond) => { if (!cond) n++; return !!cond; });
  return n;
}

console.log('the shipping fill (canopyShadeTiles):');
gate(canopyShadeTiles, ok);

// ---------------------------------------------------------------------------------------
// CONTROLS
// ---------------------------------------------------------------------------------------
console.log('\ncontrols:');
// (a) TODAY'S BEHAVIOUR — fill nothing. Must fail gate #4 (the bug itself).
const NO_FILL = () => [];
const noFillFails = countFailures((assert) => gate(NO_FILL, assert));
ok(noFillFails > 0, `PROVEN-FAIL: the unpatched renderer (no fill at all) fails the gate — ${noFillFails} assertions`);

// (b) THE LAZY FIX — fill EVERY bare void cell. Must fail gates #2 and #3: it plates the
//     Elderwood sky and lays a bed under the ponds.
const FILL_EVERYTHING = (d) => bareVoid(d).map(([tx, ty]) => [tx, ty, heightAt(d, tx, ty)]);
const fillAllFails = countFailures((assert) => gate(FILL_EVERYTHING, assert));
ok(fillAllFails > 0, `PROVEN-FAIL: "fill every void" fails the gate too — ${fillAllFails} assertions (it plates the sky decks and the ponds)`);

// ---------------------------------------------------------------------------------------
// THE MEASUREMENT — what actually changed, per zone
// ---------------------------------------------------------------------------------------
console.log('\nholes closed per zone (0 = the zone had none, which is also a result):');
{
  let totalBare = 0; let totalFilled = 0; let skyZonesTouched = 0;
  for (const zoneId of Object.keys(ZONE_DEFS)) {
    const d = generateZone(zoneId, SEED);
    const bare = bareVoid(d).length;
    const filled = canopyShadeTiles(d).length;
    totalBare += bare; totalFilled += filled;
    if (filled && CENSUS_SKY.includes(zoneId)) skyZonesTouched++;
    if (filled) console.log(`    ${zoneId.padEnd(14)} ${String(filled).padStart(4)} filled  (of ${bare} cells drawing nothing)`);
  }
  ok(skyZonesTouched === 0, `the open-sky decks (${CENSUS_SKY.join(', ')}) get ZERO fill — the void up there is the point`);
  ok(canopyShadeTiles(generateZone('meadow', SEED)).length > 50,
    `the meadow's copse interiors are actually filled (${canopyShadeTiles(generateZone('meadow', SEED)).length} cells) — this is the reported bug`);
  ok(canopyShadeTiles(generateZone('glade', SEED)).length === 0,
    "the glade fills NOTHING — its only enclosed void is the koi pond, and the pond exclusion covers it");
  console.log(`    total: ${totalFilled} filled of ${totalBare} cells that draw nothing across all ${Object.keys(ZONE_DEFS).length} zones`);
}

// ---------------------------------------------------------------------------------------
// The renderer must actually CONSUME it (a helper nothing calls is worse than no helper).
// ---------------------------------------------------------------------------------------
console.log('\nwiring:');
{
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../public/js/world.js', import.meta.url), 'utf8');
  ok(/canopyShadeTiles\(dungeon, bareVoid\)/.test(src), 'buildZoneMeshes calls canopyShadeTiles with the bare-void list it already collected');
  // YGGDRASIL: …and does NOT call it on the open-sky Elderwood tiers. This helper's own header
  // already states the rule — "on the Elderwood sky decks the void IS the sky, and ground under
  // it would stand the branch platforms on a solid plate" — but elderwood4 was being filled
  // anyway (the 160 cells in the census above), because its crown arms happen to ENCLOSE the sky
  // between them and enclosure is the only test the helper has. Up there a ring of boughs around
  // a patch of sky is not a hole in a lawn: filling it welds the branches into a plateau with a
  // dark courtyard. The exclusion belongs to the CALLER, since only the caller knows the zone,
  // which is why it is asserted here at the call site rather than inside the helper.
  ok(/const canopyTiles = openSky \? \[\] : canopyShadeTiles\(dungeon, bareVoid\)/.test(src),
    'buildZoneMeshes skips the hole fill on the open-sky Elderwood tiers (enclosed void up there is sky, not a hole)');
  ok(/const openSky = ELDERWOOD_OPEN_SKY\.has\(zoneId\)/.test(src),
    '…derived from the one exported ELDERWOOD_OPEN_SKY set the wall-ring suppression also reads, so the two cannot disagree');

  // ── THE MIRROR IN decor.js MUST NOT DRIFT ──────────────────────────────────────────────
  // decor.js keeps its OWN copy of this set (world.js imports decor.js, so decor.js cannot
  // import world.js back), and its comment says in as many words that "the two must not drift"
  // — with nothing anywhere enforcing it. The consequence is not cosmetic: a cell that is no
  // longer DRAWN as a wall is no longer a surface, so a prop scattered onto its crest hangs in
  // mid-air over the drop. Adding the Scarp to one set and not the other is precisely how that
  // ships, which is why the assertion arrives with the zone that would have caused it.
  const decorSrc = fs.readFileSync(new URL('../shared/dressing.js', import.meta.url), 'utf8');
  const m = decorSrc.match(/const OPEN_SKY_ZONES = new Set\(\[([^\]]*)\]\)/);
  ok(!!m, 'dressing.js still declares its OPEN_SKY_ZONES mirror as a literal set');
  if (m) {
    const mirrored = m[1].split(',').map((t) => t.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean).sort();
    const canonical = [...ELDERWOOD_OPEN_SKY].sort();
    ok(mirrored.join(',') === canonical.join(','),
      `dressing.js's OPEN_SKY_ZONES mirror matches world.js's ELDERWOOD_OPEN_SKY (mirror [${mirrored}] vs canonical [${canonical}])`);
  }
  // ── …AND THE EDGE PASS'S MIRROR (ZONE EDGES, plan R4) ─────────────────────────────────
  // An edge treatment that REMOVES the ring (world.js EDGE_VOID_KINDS: the strata cliff) leaves
  // those cells open sky, so decor.js must stop calling them a surface or a crest prop floats.
  // decor.js keeps that list as a literal set for the same no-cycle reason as OPEN_SKY_ZONES,
  // so it is pinned the same way: it must name exactly the zones world.js assigns a void kind.
  const e = decorSrc.match(/const EDGE_VOID_ZONES = new Set\(\[([^\]]*)\]\)/);
  ok(!!e, 'dressing.js declares its EDGE_VOID_ZONES mirror as a literal set');
  if (e) {
    const mirrored = e[1].split(',').map((t) => t.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean).sort();
    const canonical = Object.keys(EDGE_TREATMENTS).filter((z) => edgeTreatmentFor(z).leavesVoid).sort();
    ok(mirrored.join(',') === canonical.join(','),
      `dressing.js's EDGE_VOID_ZONES matches the zones world.js gives a ring-removing treatment (mirror [${mirrored}] vs canonical [${canonical}])`);
  }
  // The mirror is ZONE-level, so a zone may not mix a void treatment with a mass one: its ring
  // would be half surface and half sky, and one bit per zone could not say which half.
  const mixed = Object.keys(EDGE_TREATMENTS).filter((z) => {
    const t = edgeTreatmentFor(z);
    const kinds = [...t.kinds];
    return kinds.some((k) => EDGE_VOID_KINDS.has(k)) && kinds.some((k) => !EDGE_VOID_KINDS.has(k));
  });
  ok(mixed.length === 0, `no zone mixes a ring-removing edge treatment with a massed one${mixed.length ? ' (' + mixed.join(', ') + ')' : ''}`);
  ok(/if \(d && EDGE_VOID_ZONES\.has\(d\.id\)\) return false;/.test(decorSrc), 'and dressing.js\'s wallCell answers no on those zones');
  ok(/else bareVoid\.push\(\[tx, ty\]\)/.test(src), 'the tile scan collects the fourth bucket instead of discarding it');
  ok(/if \(canopyTiles\.length\)[\s\S]{0,1400}new THREE\.InstancedMesh/.test(src), 'the fill is an InstancedMesh (one draw call per band), built only when there is something to fill');
  ok(/shadeMesh\.userData\.canopyShade = true/.test(src), 'the fill mesh is tagged userData.canopyShade so it can be found from outside');
  ok(/shadeMesh\.userData\.bandHeight = band \* 3/.test(src) && /bands\.push\(shadeMesh\)/.test(src),
    'the fill joins `bands` with a bandHeight, so updateBandFade dissolves a patched hole together with the deck it patches — otherwise walking under an elevated deck leaves dark squares floating overhead');
}

console.log(failed ? `\nTERRAIN HOLES FAIL (${failed})` : '\nTERRAIN HOLES PASS');
process.exit(failed ? 1 : 0);
