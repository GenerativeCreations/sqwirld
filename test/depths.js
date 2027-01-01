// Endless Depths landing sanity (P7-1): every landing generates a reachable map, the shard suffix
// never changes generation (HZ-A — the client regenerates locally, so shard N#a must equal N#b),
// and landings stay small. Run: node test/depths.js
import { generateZone, parseDepthsId, zoneDefOf, isFloor, depthsBand, depthsStrataName, DEPTHS_STRATA, DEPTHS_ENTRY_ZONE, tileTypeAt } from '../shared/dungeon.js';
import { reachable } from '../shared/reachability.js';

let failed = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ FAIL: ${msg}`); failed++; } };

// A tile is reachable if any tile within `fuzzy` of it was seen by the spawn BFS.
function reach(d, seen, tx, ty, fuzzy = 2) {
  for (let dy = -fuzzy; dy <= fuzzy; dy++) {
    for (let dx = -fuzzy; dx <= fuzzy; dx++) {
      const nx = tx + dx; const ny = ty + dy;
      if (nx >= 0 && ny >= 0 && nx < d.W && ny < d.H && seen[ny * d.W + nx]) return true;
    }
  }
  return false;
}
const serialize = (d) => JSON.stringify({ W: d.W, H: d.H, spawn: d.spawn, exits: d.exits, tiles: [...d.tiles] });

// parse + def
ok(parseDepthsId('depths:12')?.landing === 12 && parseDepthsId('depths:12').shard === 0, 'parseDepthsId depths:12');
ok(parseDepthsId('depths:12#3')?.shard === 3, 'parseDepthsId depths:12#3 shard');
ok(parseDepthsId('canopy') === null && parseDepthsId('drey') === null, 'parseDepthsId ignores static zones');
const def = zoneDefOf('depths:8');
// WP-4C/HZ-4-D: the Depths entry moved from the Canopy (L15) to the Sunless Root (L33) —
// the landing-level offset moved from 15+N to 33+N in the SAME commit as game.js
// travel()'s gate-quest swap (main7 → main10), so landing 8 now reads L41, not L23.
ok(def && def.safe === false && def.level[0] === 41 && /Landing 8/.test(def.name), 'zoneDefOf synthesizes a depths def (safe:false, level 41+ post-WP-4C relocation)');

const SEEDS = [810502026, 4242];
let maxW = 0; let maxH = 0;
for (const seed of SEEDS) {
  for (let N = 1; N <= 30; N++) {
    const d = generateZone(`depths:${N}`, seed);
    maxW = Math.max(maxW, d.W); maxH = Math.max(maxH, d.H);
    ok(isFloor(d, d.spawn.tx, d.spawn.ty), `depths:${N} (seed ${seed}) spawn is floor`);
    ok(d.exits.length === 2, `depths:${N} has exactly two exits`);
    const hatch = d.exits.find((e) => e.to === `depths:${N + 1}`);
    // W12-A / atlas F3: the burrow used to hardcode 'canopy' — stale since WP-4C moved the
    // Depths entry to the Sunless Root. It surfaces at DEPTHS_ENTRY_ZONE now, so this
    // assertion follows the entry wherever it next moves.
    const burrow = d.exits.find((e) => e.to === DEPTHS_ENTRY_ZONE);
    ok(!!hatch && !!burrow, `depths:${N} wires a descent hatch (→${N + 1}) + a return burrow (→${DEPTHS_ENTRY_ZONE})`);
    const { seenTiles } = reachable(d);
    if (hatch) ok(reach(d, seenTiles, hatch.tx, hatch.ty), `depths:${N} descent hatch reachable from spawn`);
    if (burrow) ok(reach(d, seenTiles, burrow.tx, burrow.ty), `depths:${N} return burrow reachable from spawn`);
    // HZ-A: shards must be byte-identical to the canonical landing
    if (N <= 6) {
      const canon = serialize(d);
      ok(serialize(generateZone(`depths:${N}#1`, seed)) === canon && serialize(generateZone(`depths:${N}#9`, seed)) === canon,
        `depths:${N} — all shards (#1, #9) generate byte-identical maps`);
    }
  }
}
ok(maxW <= 45 && maxH <= 45, `landings stay small (max ${maxW}×${maxH} ≤ 45×45)`);

// --- WP-4 STRATA BANDING ---------------------------------------------------------------
// R5: the band NAME rides in zoneDefOf's name — the HUD banner / Return label / death read
// all inherit it. band = floor((N-1)/5): 1→Root, 6→Fungal, 11→Crystal, 16→Ember, 21→Dark.
ok(depthsBand(1) === 0 && depthsBand(5) === 0 && depthsBand(6) === 1 && depthsBand(11) === 2 && depthsBand(16) === 3 && depthsBand(21) === 4,
  'depthsBand: floor((N-1)/5) bands the descent every 5 landings');
ok(zoneDefOf('depths:1').name === 'The Endless Depths: Root Strata · Landing 1', 'landing 1 names the Root Strata');
ok(zoneDefOf('depths:6').name === 'The Endless Depths: Fungal Strata · Landing 6', 'landing 6 names the Fungal Strata');
ok(zoneDefOf('depths:11').name === 'The Endless Depths: Crystal Strata · Landing 11', 'landing 11 names the Crystal Strata');
// R5's own worked example — assert it verbatim so the highest-yield line can't silently drift.
ok(zoneDefOf('depths:16').name === 'The Endless Depths: Ember Strata · Landing 16', 'landing 16 reads "Ember Strata · Landing 16" (R5 verbatim)');
ok(zoneDefOf('depths:21').name === 'The Endless Depths: The Dark Below · Landing 21', 'landing 21 names The Dark Below');
// The band function is TOTAL: every N≥1 resolves to a real strata name (the dark is endless).
let totalOk = true;
for (let N = 1; N <= 500; N++) { const s = depthsStrataName(N); if (!s || !DEPTHS_STRATA.includes(s)) totalOk = false; }
ok(totalOk, 'depthsStrataName is total for N=1..500 (band ≥5 clamps to The Dark Below)');
ok(depthsStrataName(26) === 'The Dark Below' && depthsStrataName(999) === 'The Dark Below', 'past the last band, the name stays The Dark Below');

// Full byte-lock: a landing regenerates IDENTICALLY including the banded paint/props, and its
// shards stay identical too (HZ-A — the banding RNG is seeded from N only, never the shard).
const serializeFull = (d) => JSON.stringify({
  W: d.W, H: d.H, spawn: d.spawn, exits: d.exits, tiles: [...d.tiles],
  floorStyle: d.floorStyle ? [...d.floorStyle] : null,
  tileType: d.tileType ? [...d.tileType] : null,
  tileTypes: d.tileTypes || null,
  props: d.props || null,
});
for (const N of [1, 6, 11, 16, 21, 26]) {
  const a = serializeFull(generateZone(`depths:${N}`, 810502026));
  const b = serializeFull(generateZone(`depths:${N}`, 810502026));
  ok(a === b, `depths:${N} regenerates byte-identically WITH banded paint/props`);
  ok(serializeFull(generateZone(`depths:${N}#4`, 810502026)) === a, `depths:${N} banding is shard-independent (#4 === canonical)`);
}

// Per-band paint: the two emissive bands actually paint their WALKABLE emissive tile-type, and
// every painted type stays walkable so reachability is preserved by construction.
{
  const countType = (d, key) => {
    let n = 0;
    for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) { const def = tileTypeAt(d, tx, ty); if (def && def.key === key) n++; }
    return n;
  };
  const fungal = generateZone('depths:7', 4242);   // band 1
  const ember = generateZone('depths:17', 4242);   // band 3
  ok(countType(fungal, 'glowmoss') > 0, 'FUNGAL band paints glow-moss (green emissive) cells');
  ok(countType(ember, 'embervein') > 0, 'EMBER band paints ember-vein (orange emissive) cells');
  const emberDef = (ember.tileTypes || []).find((t) => t.key === 'embervein');
  ok(emberDef && emberDef.emissive === true && emberDef.walkable === true, 'ember-vein is emissive AND walkable (glows without severing reach)');
  const allWalkable = (d) => (d.tileTypes || []).every((t) => t.walkable === true);
  ok(allWalkable(fungal) && allWalkable(ember), 'no banded tile-type is non-walkable (reachability held by construction)');
}

// R5 THRESHOLD LANDINGS: the first landing of a new band gets a band-gate arch (3 gate props
// at spawn); a mid-band landing gets none. This makes crossing strata an event.
{
  const gateProps = (d) => (d.props || []).filter((p) => p.id && p.id.startsWith('sdgate'));
  for (const N of [6, 11, 16, 21]) {
    const d = generateZone(`depths:${N}`, 4242);
    const g = gateProps(d);
    ok(g.length === 3 && g.some((p) => p.kind === 'plank') && g.filter((p) => p.kind === 'post').length === 2,
      `threshold landing ${N} raises a band-gate arch (2 posts + a lintel) at the entry`);
  }
  ok(gateProps(generateZone('depths:8', 4242)).length === 0, 'a mid-band landing (8) has no band-gate arch');
  ok(gateProps(generateZone('depths:1', 4242)).length === 0, 'landing 1 (the first stratum, no crossing) has no arch');
}

console.log(failed ? `\nDEPTHS FAIL (${failed})` : '\nDEPTHS PASS');
process.exit(failed ? 1 : 0);
