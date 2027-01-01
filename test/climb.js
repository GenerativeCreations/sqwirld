// Endless Climb bough sanity, modelled line for line on test/depths.js and then extended with the
// three things a bough has that a landing does not: ALTITUDE, a glide gap, and climb columns.
//
// WHY THE EXTENSIONS ARE NOT OPTIONAL. A `climb:N` bough is a synthesized zone, so it is invisible
// to every suite that iterates `Object.keys(ZONE_DEFS)` — EW-3, terrainholes, pondwater,
// patrolpaths, ambient, music, and in particular test/flows.js's REDRESS_CLIMB_ZONES audit
// (test/flows.js:3489), which is the audit that says "climbing must never grant access a walker
// cannot already get". That invisibility is the whole reason the feature costs those suites nothing
// (plan §2.1), and it is also the whole reason this file has to run that audit itself. A generator
// that quietly made a knothole climb-only would ship a SOFT-LOCKED bough to a player with no
// stamina, and nothing else in the repository would notice.
//
// Run: node test/climb.js
import fs from 'node:fs';
import { register } from 'node:module';
import {
  generateZone, parseClimbId, zoneDefOf, fallTargetOf, isFloor, isClimbable, climbColumnAt,
  worldToTile, topHeightAt, heightAt, tileTypeAt, climbBand, climbReachName, ascentAltitude,
  CLIMB_REACHES, CLIMB_ENTRY_ZONE, CLIMB_LEVEL_BASE, ZONE_DEFS, STEP_MAX,
  authorEdgeClimb, EDGE_CLIMB_RAMP_STEP, layersAt, tileToWorld, hasFloorGeometry, registerBakedLevel,
} from '../shared/dungeon.js';
import { reachable, checkZoneReachable, poiPoints } from '../shared/reachability.js';
import { waysOf } from '../shared/treepath.js';
import { STARTER_TILE_TYPES } from '../shared/tiletypes.js';
// The climb BODIES section below builds client geometry (public/js/decor.js, world.js), which
// imports `three` and root-absolute `/shared/...` paths the way the browser does.
register('./_threehook.mjs', import.meta.url);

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

// --- THE ID FAMILY AND THE SYNTHESIZED DEF ----------------------------------------------
ok(parseClimbId('climb:12')?.bough === 12 && parseClimbId('climb:12').shard === 0, 'parseClimbId climb:12');
ok(parseClimbId('climb:12#3')?.shard === 3, 'parseClimbId climb:12#3 shard');
ok(parseClimbId('elderwood5') === null && parseClimbId('drey') === null, 'parseClimbId ignores static zones');
// The two endless families must never read each other's ids: one regex each, mutually exclusive.
ok(parseClimbId('depths:4') === null, 'parseClimbId ignores a depths landing (the two families never collide)');
ok(parseClimbId('climb:0#') === null && parseClimbId('climb:') === null && parseClimbId('climb:4x') === null,
  'parseClimbId rejects malformed ids (a forged zone id cannot mint a bough)');

const def = zoneDefOf('climb:8');
ok(def && def.safe === false && def.gen === 'climb', 'zoneDefOf synthesizes a climb def (safe:false buys the death-to-Drey rule and the periscope gate with no new code)');
// The DISPLAYED level and server/climb.js's FOUGHT level are the same CONSTANT read twice, never
// the same number typed twice — the Depths' standing 33+N hazard, deleted. Asserted against the
// import, so a worker who types 45 anywhere fails here.
ok(def.level[0] === CLIMB_LEVEL_BASE + 8 && def.level[1] === CLIMB_LEVEL_BASE + 10,
  `bough 8 is Lv ${CLIMB_LEVEL_BASE + 8} to ${CLIMB_LEVEL_BASE + 10}, derived from the imported CLIMB_LEVEL_BASE and not from a typed number`);
// ACT IV MOVED IT, 45 -> 60, in the same wave the Watcher's Throne landed. The Climb was authored
// as "the level-45-to-60 ladder the authored game does not have yet", and the Shade Gate, the Cold
// Marrow and the Watcher's Throne are now that ladder; left at 45 the Climb would be a SECOND claim
// on the same fifteen levels. The assertion is kept as a hard equality rather than relaxed to a
// range, because its job is to make the move DELIBERATE: one line here, one line in
// shared/dungeon.js, and the climbV waypoint migration in server/persistence.js, together or not
// at all. Bough 1 now reads L61 and the Climb is the post-cap ladder.
ok(CLIMB_LEVEL_BASE === 60, 'CLIMB_LEVEL_BASE is 60 — one level above the Watcher\'s Throne\'s 55-60 band, so bough 1 reads L61');
ok(CLIMB_ENTRY_ZONE === 'elderwood5' && !!ZONE_DEFS[CLIMB_ENTRY_ZONE], 'CLIMB_ENTRY_ZONE names the Sunthrone, and the Sunthrone is a real zone');

// --- EVERY BOUGH, TWO SEEDS, 1 TO 30 ----------------------------------------------------
const SEEDS = [810502026, 4242];
let maxW = 0; let maxH = 0; let minSpan = Infinity; let maxSpan = 0;
for (const seed of SEEDS) {
  for (let N = 1; N <= 30; N++) {
    const d = generateZone(`climb:${N}`, seed);
    maxW = Math.max(maxW, d.W); maxH = Math.max(maxH, d.H);
    ok(isFloor(d, d.spawn.tx, d.spawn.ty), `climb:${N} (seed ${seed}) spawn is floor`);
    ok(d.exits.length === 2, `climb:${N} has exactly two exits`);
    const knot = d.exits.find((e) => e.to === `climb:${N + 1}`);
    // Both target AND label derive from CLIMB_ENTRY_ZONE, so this assertion follows the entry
    // wherever it next moves — the W12-A / atlas F3 lesson the Depths' burrow learned the hard way.
    const leaf = d.exits.find((e) => e.to === CLIMB_ENTRY_ZONE);
    ok(!!knot && !!leaf, `climb:${N} wires an ascent knothole (→${N + 1}) + a return leaf (→${CLIMB_ENTRY_ZONE})`);
    const { seenTiles } = reachable(d);
    if (knot) ok(reach(d, seenTiles, knot.tx, knot.ty), `climb:${N} ascent knothole reachable from spawn`);
    if (leaf) ok(reach(d, seenTiles, leaf.tx, leaf.ty), `climb:${N} return leaf reachable from spawn`);
    // THE EXIT-ELEVATION CONTRACT, and on a tier that climbs 40-odd units it is the difference
    // between a door and a decoration: the portal proximity check is |p.elev - portal.elev| < 2,
    // so a knothole whose declared elev drifts off the floor under it stops firing SILENTLY. This
    // is EW-3's gate, run here because no ZONE_DEFS-walking suite can see a bough.
    for (const e of d.exits) {
      const h = topHeightAt(d, e.tx, e.ty);
      ok(Math.abs(h - e.elev) <= 0.01, `climb:${N} exit →${e.to} declares elev ${e.elev} and stands on floor at ${h.toFixed(2)}`);
    }
    if (knot) { minSpan = Math.min(minSpan, knot.elev); maxSpan = Math.max(maxSpan, knot.elev); }
    // HZ-A: shards must be byte-identical to the canonical bough
    if (N <= 6) {
      const canon = serialize(d);
      ok(serialize(generateZone(`climb:${N}#1`, seed)) === canon && serialize(generateZone(`climb:${N}#9`, seed)) === canon,
        `climb:${N} — all shards (#1, #9) generate byte-identical maps`);
    }
  }
}
ok(maxW <= 48 && maxH <= 48, `boughs stay small (max ${maxW}×${maxH} ≤ 48×48)`);
// The span is an OUTPUT of the derived grade, not a declared number. It must be a real climb and
// it must stay inside the range the plan budgeted, so a layout re-tune that accidentally makes a
// bough flat (or a skyscraper) shows up here instead of in play.
ok(minSpan >= 20 && maxSpan <= 60, `a bough is a real climb: knothole elevations span ${minSpan.toFixed(2)} to ${maxSpan.toFixed(2)} (expected 20 to 60)`);

// --- REACH BANDING ----------------------------------------------------------------------
// band = floor((N-1)/5), the Depths' own function: 1→Leafwake, 6→Windward, 11→Cloudline,
// 16→Frostbough, 21→The Empty Above. The band NAME rides in zoneDefOf's name string, so the HUD
// banner, the "Back to" label and the death read all inherit it for free.
ok(climbBand(1) === 0 && climbBand(5) === 0 && climbBand(6) === 1 && climbBand(11) === 2 && climbBand(16) === 3 && climbBand(21) === 4,
  'climbBand: floor((N-1)/5) bands the ascent every 5 boughs, exactly as depthsBand bands the descent');
ok(zoneDefOf('climb:1').name === 'The Endless Climb: Leafwake · Bough 1', 'bough 1 names Leafwake');
ok(zoneDefOf('climb:6').name === 'The Endless Climb: The Windward · Bough 6', 'bough 6 names The Windward');
// The plan's own worked example, asserted verbatim so the highest-yield display string cannot drift.
ok(zoneDefOf('climb:13').name === 'The Endless Climb: The Cloudline · Bough 13', 'bough 13 reads "The Cloudline · Bough 13" (plan §3.3 verbatim)');
ok(zoneDefOf('climb:16').name === 'The Endless Climb: The Frostbough · Bough 16', 'bough 16 names The Frostbough');
ok(zoneDefOf('climb:21').name === 'The Endless Climb: The Empty Above · Bough 21', 'bough 21 names The Empty Above');
// TOTAL past the last band: the sky is endless, so the fifth name is a total function.
let totalOk = true;
for (let N = 1; N <= 500; N++) { const s = climbReachName(N); if (!s || !CLIMB_REACHES.includes(s)) totalOk = false; }
ok(totalOk, 'climbReachName is total for N=1..500 (band ≥5 clamps to The Empty Above)');
ok(climbReachName(26) === 'The Empty Above' && climbReachName(999) === 'The Empty Above', 'past the last band, the name stays The Empty Above');
ok(CLIMB_REACHES.length === 5, 'five reaches, one per band, the mirror of the five strata');
// The display contract the owner set: a colon and a middle dot, and never an em dash. test/noemdash
// walks exported TABLES, so CLIMB_REACHES is covered there the moment it is added to that file's
// section 3 — until then this line is the fence, and it walks the generated names too.
const DASH = '—';
ok(CLIMB_REACHES.every((r) => !r.includes(DASH)), 'no reach name carries an em dash');
for (const N of [1, 6, 11, 16, 21, 26, 999]) {
  const n = zoneDefOf(`climb:${N}`).name;
  ok(!n.includes(DASH) && n.includes(': ') && n.includes(' · '), `the generated name for bough ${N} uses a colon and a middle dot and no em dash`);
}

// --- THE BOUGH IS NOT ON THE LADDER (plan §2.3, and EW-6 pins the rest) -----------------
// Asserted here as well as in test/travelgates.mjs on purpose: this is the decision the whole
// feature rests on, and it is cheap to state twice.
ok(!Object.keys(ZONE_DEFS).some((z) => parseClimbId(z)), 'no climb id leaks into ZONE_DEFS (that is what keeps EW-3/EW-4 free)');
for (const N of [1, 7, 25, 400]) ok(ascentAltitude(`climb:${N}`, 12) === null, `ascentAltitude is null in the sky (climb:${N}) — the altimeter blanks with no change to its arithmetic`);
for (const N of [1, 7, 25]) ok(zoneDefOf(`climb:${N}`).baseY === undefined && !zoneDefOf(`climb:${N}`).summit,
  `bough ${N} carries no baseY and no summit flag (it is off the ladder, and it must never re-fire the Sunthrone's one-time ritual)`);

// --- THE FALL EDGE: A FALL COSTS A BOUGH, NEVER A LIFE ----------------------------------
for (const N of [2, 7, 25, 400]) {
  const t = fallTargetOf(`climb:${N}`);
  ok(t && t.to === `climb:${N - 1}`, `a fall from climb:${N} routes exactly ONE bough down, to climb:${N - 1}`);
}
ok(fallTargetOf('climb:1')?.to === CLIMB_ENTRY_ZONE, 'a fall from bough 1 routes out to the Sunthrone you stepped off');
ok(fallTargetOf('climb:1')?.tile === null, 'the fall carries NO catch tile — nothing names a coordinate in another zone, so nothing can go stale (the EW-5 bug class)');
ok(Number.isFinite(fallTargetOf('climb:9')?.voidY), 'a bough declares a voidY, so the client can arm its void-plane detection');
// THE ANTI-CHEAT, stated as an assertion rather than as a comment: no climb fall target is ever
// HIGHER than the zone it falls from. There is no field anywhere that names an UP target, so the
// worst a forged {t:'fellThrough'} achieves is sending the sender one bough DOWN (HZ-Vertical).
let upward = 0;
for (let N = 1; N <= 60; N++) {
  const t = fallTargetOf(`climb:${N}`);
  const c = parseClimbId(t.to);
  if (c && c.bough >= N) upward++;
}
ok(upward === 0, 'no climb fall edge routes UP (a forged fall can only ever cost the sender a bough)');

// --- FULL BYTE-LOCK, BANDED PAINT AND PROPS INCLUDED ------------------------------------
const serializeFull = (d) => JSON.stringify({
  W: d.W, H: d.H, spawn: d.spawn, exits: d.exits, tiles: [...d.tiles],
  heights: [...d.heights],
  floorStyle: d.floorStyle ? [...d.floorStyle] : null,
  tileType: d.tileType ? [...d.tileType] : null,
  tileTypes: d.tileTypes || null,
  props: d.props || null,
  pois: d.pois || null,
});
for (const N of [1, 6, 11, 16, 21, 26]) {
  const a = serializeFull(generateZone(`climb:${N}`, 810502026));
  const b = serializeFull(generateZone(`climb:${N}`, 810502026));
  ok(a === b, `climb:${N} regenerates byte-identically WITH heights, banded paint and props`);
  ok(serializeFull(generateZone(`climb:${N}#4`, 810502026)) === a, `climb:${N} dressing is shard-independent (#4 === canonical)`);
}

// --- PER-BAND PAINT: EVERY PAINTED TYPE STAYS WALKABLE ----------------------------------
{
  const countType = (d, key) => {
    let n = 0;
    for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) { const t = tileTypeAt(d, tx, ty); if (t && t.key === key) n++; }
    return n;
  };
  const leafwake = generateZone('climb:2', 4242);    // band 0
  const frost = generateZone('climb:17', 4242);      // band 3
  ok(countType(leafwake, 'leafdrift') > 0, 'LEAFWAKE paints leaf-drift cells');
  ok(countType(frost, 'rime') > 0, 'THE FROSTBOUGH paints rime cells');
  const walkablePaint = (d) => (d.tileTypes || []).filter((t) => t.key !== 'bark' && t.key !== 'vine').every((t) => t.walkable === true);
  ok(walkablePaint(leafwake) && walkablePaint(frost), 'no PAINTED tile type is non-walkable (reachability held by construction; only bark/vine, the authored climb surfaces, are not)');
  // The two climb surfaces come from the shared Elderwood registry, so a bough's climbs are the
  // region's climbs and not a bespoke copy.
  const bark = (leafwake.tileTypes || []).find((t) => t.key === 'bark');
  ok(bark && bark.walkable === false && bark.climbable === true, 'the bark climb surface is the Elderwood\'s own: non-walkable, climbable');
}

// --- THRESHOLD BOUGHS: crossing into a new reach is an event ----------------------------
{
  const gateProps = (d) => (d.props || []).filter((p) => p.id && p.id.startsWith('cbgate'));
  for (const N of [6, 11, 16, 21, 26]) {
    const g = gateProps(generateZone(`climb:${N}`, 4242));
    ok(g.length === 3 && g.some((p) => p.kind === 'plank') && g.filter((p) => p.kind === 'post').length === 2,
      `threshold bough ${N} raises a reach-gate arch (2 posts + a lintel) at the arrival deck`);
  }
  ok(gateProps(generateZone('climb:8', 4242)).length === 0, 'a mid-reach bough (8) has no reach-gate arch');
  ok(gateProps(generateZone('climb:1', 4242)).length === 0, 'bough 1 (the first reach, no crossing) has no arch');
}

// ========================================================================================
// THE REDRESS AUDIT, RUN OVER BOUGHS 1 TO 30 — the premise, verbatim from test/flows.js:3480:
// "climbing must never grant access a walker cannot already get". A column is safe iff EITHER
//   (a) it is FREE-STANDING (climbColumnAt(...).mantle === null): it rises to nothing, so you
//       climb, look around and drop back; OR
//   (b) its MANTLE TARGET is reachable ON FOOT — already in checkZoneReachable's foot BFS, which
//       models no climb latching at all, so a target it marks reached is one a walker gets to
//       via ramps and floor alone.
// Plus the zone stays fully foot-traversable, so no deck is climb-only. Boughs are not in
// ZONE_DEFS, so the real audit cannot see them; this IS the audit, for the sky.
// ========================================================================================
console.log('REDRESS (sky): boughs 1-30 stay fully foot-traversable and no climb column grants foot-unreachable access');
{
  let audited = 0; let columns = 0; let freeStanding = 0; let mantling = 0;
  for (const seed of SEEDS) {
    for (let N = 1; N <= 30; N++) {
      const d = generateZone(`climb:${N}`, seed);
      const rz = checkZoneReachable(d);
      // THE WHOLE ZONE stays foot-traversable: every exit, every POI (the walker enumerates the
      // pois tree generically, so the wind shelf's apron and the glide lip are both pinned the day
      // they are authored), and the floor-coverage floor.
      if (!rz.ok) {
        console.log(`  ✗ climb:${N} (seed ${seed}) ${rz.pct}% reachable: ${rz.failures.map((f) => `${f.kind}/${f.label}: ${f.msg}`).join('; ')}`);
      }
      ok(rz.ok, `climb:${N} (seed ${seed}) stays fully reachable on foot — no climb-only geometry`);
      // A bough must NOT need the authored climb-only escape hatch. If a future generator reaches
      // for `climbOnly: true` to paper over a stranded deck, this fails loudly instead of blessing it.
      ok(rz.exempt.every((e) => e.exempt !== 'climbOnly'), `climb:${N} (seed ${seed}) claims no climbOnly POI exemption`);
      let unsafe = 0; let here = 0;
      for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
        if (!isClimbable(d, tx, ty)) continue;
        here++; columns++;
        const col = climbColumnAt(d, tx, ty);
        if (!col || col.mantle === null) { freeStanding++; continue; }   // (a)
        mantling++;
        const mt = worldToTile(col.mantle.x, col.mantle.z);              // (b)
        if (!rz.seenTiles[mt.ty * d.W + mt.tx]) unsafe++;
      }
      ok(unsafe === 0, `climb:${N} (seed ${seed}) climb columns grant no foot-unreachable access (free-standing or target reachable on foot)`);
      // The plan's budget: one or two bark columns per bough. Zero would mean the sky's signature
      // verb never appears; a spray would mean the switchback has stopped being the route.
      ok(here >= 1 && here <= 2, `climb:${N} (seed ${seed}) paints one or two bark climb columns (got ${here})`);
      audited++;
    }
  }
  ok(audited === 60, `audited every bough 1-30 on both seeds (${audited})`);
  // Every column on a bough is a real climb with a real mantle — not the Scarp's pre-fix state,
  // where six authored crags all resolved `mantle: null` because the zone was a plane.
  ok(mantling === columns && freeStanding === 0,
    `every one of the ${columns} columns resolves a MANTLE onto foot-reachable deck (the Scarp shipped six that resolved none)`);
}

// ========================================================================================
// THE GLIDE GAP — a takeoff at least 4 units above its landing apron, with void between, and a
// foot route to that apron that does not use the gap. GLIDE_MAX_TAKEOFF is 4 and handleGlide's
// drill gate fires at `p.elev >= 4`, so 4 is the number that makes a lip a real takeoff rather
// than a step down; anything shorter is a hop.
// ========================================================================================
console.log('GLIDE GAPS: every bough carries one or two, each a real takeoff over real void, and never the only route');
{
  for (const seed of SEEDS) {
    for (let N = 1; N <= 30; N++) {
      const d = generateZone(`climb:${N}`, seed);
      const lips = d.pois.glide || [];
      const aprons = d.pois.apron || [];
      ok(lips.length >= 1 && lips.length <= 2, `climb:${N} (seed ${seed}) carries one or two glide gaps (got ${lips.length})`);
      ok(lips.length === aprons.length, `climb:${N} (seed ${seed}) every takeoff lip is paired with an apron`);
      const { seenTiles } = reachable(d);
      for (let i = 0; i < lips.length; i++) {
        const g = lips[i]; const a = aprons[i];
        const hg = topHeightAt(d, g.tx, g.ty); const ha = topHeightAt(d, a.tx, a.ty);
        ok(isFloor(d, g.tx, g.ty) && isFloor(d, a.tx, a.ty), `climb:${N} gap ${i}: both the lip and the apron are real walkable floor`);
        ok(hg - ha >= 4, `climb:${N} gap ${i}: the lip stands ${(hg - ha).toFixed(2)} above its apron (a real takeoff needs 4)`);
        // VOID BETWEEN THEM, or it is a ledge and not a gap. The two are authored on one axis, so
        // the cells strictly between them are the gap.
        let voids = 0;
        const step = Math.sign(a.ty - g.ty) || Math.sign(a.tx - g.tx);
        const n = Math.max(Math.abs(a.ty - g.ty), Math.abs(a.tx - g.tx));
        for (let k = 1; k < n; k++) {
          const tx = g.tx + (a.tx === g.tx ? 0 : step * k);
          const ty = g.ty + (a.ty === g.ty ? 0 : step * k);
          if (d.tiles[ty * d.W + tx] !== 1) voids++;
        }
        ok(voids >= 1, `climb:${N} gap ${i}: at least one VOID cell divides the lip from the apron (${voids}) — you glide it, you do not step it`);
        // …AND THE GAP IS A SHORTCUT, NEVER THE ONLY ROUTE. The apron is in the foot BFS, whose
        // 4-neighbour steps cannot cross void and whose STEP_MAX cannot drop 4 units, so the only
        // way it got there is the wind shelf's own ramp.
        ok(seenTiles[a.ty * d.W + a.tx], `climb:${N} gap ${i}: the apron is reachable ON FOOT (the gap is a shortcut past the ramp, never the only route)`);
        // The lip itself must be stood on, or nobody can take off from it.
        ok(seenTiles[g.ty * d.W + g.tx], `climb:${N} gap ${i}: the takeoff lip is reachable on foot`);
      }
    }
  }
}

// ========================================================================================
// THE GRADE — the claim the whole generator rests on: every walkable step a foot can take on a
// bough is under STEP_MAX, with margin, because the rises are DERIVED from the rim-to-rim step
// counts rather than declared. Measured over the reachable mesh on both seeds, all 30 boughs.
// ========================================================================================
console.log('THE GRADE: every adjacent reachable pair on every bough is a legal step');
{
  let worst = 0; let worstAt = null;
  for (const seed of SEEDS) {
    for (let N = 1; N <= 30; N++) {
      const d = generateZone(`climb:${N}`, seed);
      const { seenTiles } = reachable(d);
      for (let ty = 1; ty < d.H - 1; ty++) for (let tx = 1; tx < d.W - 1; tx++) {
        if (!isFloor(d, tx, ty) || !seenTiles[ty * d.W + tx]) continue;
        for (const [dx, dy] of [[1, 0], [0, 1]]) {
          const nx = tx + dx; const ny = ty + dy;
          if (!isFloor(d, nx, ny) || !seenTiles[ny * d.W + nx]) continue;
          const s = Math.max(0, ...layersAt(d, tx, ty).map((h) => Math.min(...layersAt(d, nx, ny).map((q) => Math.abs(q - h)))).filter((v) => v <= STEP_MAX));
          if (s > worst) { worst = s; worstAt = `climb:${N} seed ${seed} (${tx},${ty})→(${nx},${ny})`; }
        }
      }
    }
  }
  console.log(`    steepest adjacent reachable step: ${worst.toFixed(3)} against STEP_MAX ${STEP_MAX} (worst at ${worstAt})`);
  ok(worst <= STEP_MAX, `the steepest walkable step on any bough is ${worst.toFixed(3)}, under STEP_MAX ${STEP_MAX}`);
  // The plan's reference band is 0.40 to 0.66, so a margin this wide is also a claim that nothing
  // is sneaking up on the limit.
  // (Where two limbs run side by side at different heights the step between them can be anything up to STEP_MAX, and past that
  // it is a drop: that is a shortcut and not the way. The grade is a claim about the way itself, so it is read along each one.)
  let grade = 0;
  for (const seed of SEEDS) for (let N = 1; N <= 30; N++) for (const { line } of waysOf(generateZone(`climb:${N}`, seed)).lines) for (let i = 1; i < line.length; i++) {
    const run = Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y);
    if (run > 1e-3) grade = Math.max(grade, Math.abs(line[i].h - line[i - 1].h) / run);
  }
  ok(grade > 0.2 && grade <= 0.66, `…and along every limb, stair and rope the rise per tile is inside Crownreach's own reference grade band (${grade.toFixed(3)} ≤ 0.66), so the margin is real and not luck`);
}

// ========================================================================================
// EDGE CLIMB TOP-OUTS (zone-walls plan, section 4 rule 3): shared/dungeon.js authorEdgeClimb.
// A column at a zone's edge tops out onto a rim walkway, a lookout ledge or a nook, or it is a
// wall with handholds. The helper is called by NOTHING shipped; these are its invariants, run on
// a synthetic box zone (floor inside a one-tile void border) and on a copy of the First Hollow.
// ========================================================================================
console.log('EDGE CLIMB: authorEdgeClimb lays a walkway, a lookout or a nook, and refuses the rest');
{
  const W = 24, H = 24;
  const box = ({ climbTop } = {}) => {
    const d = {
      W, H, tiles: new Uint8Array(W * H), heights: new Float32Array(W * H), bridges: new Float32Array(W * H).fill(-1),
      tileType: new Uint8Array(W * H), rooms: [], spawn: { tx: 5, ty: 12 }, exits: [], pois: {},
      tileTypes: [{ id: 1, ...STARTER_TILE_TYPES.find((t) => t.key === 'bark'), ...(Number.isFinite(climbTop) ? { climbTop } : {}) }],
    };
    for (let ty = 1; ty < H - 1; ty++) for (let tx = 1; tx < W - 1; tx++) d.tiles[ty * W + tx] = 1;
    return d;
  };
  const bark = (d, cells) => { for (const [x, y] of cells) d.tileType[y * W + x] = 1; };
  const snap = (d) => JSON.stringify([[...d.tiles], [...d.heights], [...d.bridges], [...d.tileType]]);
  const orthTo = (c, cells) => cells.some(([x, y]) => Math.abs(x - c.tx) + Math.abs(y - c.ty) === 1);
  const inRim = (c, d) => c.tx >= 1 && c.ty >= 1 && c.tx <= d.W - 2 && c.ty <= d.H - 2;
  // The invariants every shape shares: the top-out is inside the rim, at exactly climbTop,
  // orthogonal to the column, and it IS the column's advertised mantle.
  const common = (label, d, cells, top, made) => {
    const tops = made.filter((c) => c.role === 'topout');
    ok(tops.length >= 1, `${label}: it names at least one top-out tile (${tops.length})`);
    ok(tops.every((c) => inRim(c, d)), `${label}: every top-out tile is inside the rim`);
    ok(tops.every((c) => { const L = layersAt(d, c.tx, c.ty); return L.length === 1 && Math.abs(L[0] - top) < 1e-9; }), `${label}: every top-out tile stands at exactly climbTop ${top}`);
    ok(tops.every((c) => orthTo(c, cells)), `${label}: every top-out tile is orthogonally adjacent to the column`);
    const mantles = cells.map(([x, y]) => climbColumnAt(d, x, y)).filter((cc) => cc && cc.mantle).map((cc) => worldToTile(cc.mantle.x, cc.mantle.z));
    ok(mantles.length >= 1 && mantles.every((m) => tops.some((c) => c.tx === m.tx && c.ty === m.ty)),
      `${label}: the column advertises its mantle onto the top-out (${JSON.stringify(mantles)})`);
    ok(cells.every(([x, y]) => Math.abs(climbColumnAt(d, x, y).top - top) < 1e-9), `${label}: every column cell resolves its top to ${top}`);
  };
  // A ramp back down: consecutive cells a step apart at most, never steeper than the ramp step, from
  // the last walkway cell to a landing on the column's own floor.
  const rampDown = (label, d, made, base) => {
    const ramp = made.filter((c) => c.role === 'ramp');
    const last = made[made.length - 1];
    const seq = made.filter((c) => c.role !== 'topout' || made.length === 1);
    let steep = 0;
    for (let i = 1; i < seq.length; i++) if (Math.abs(seq[i].tx - seq[i - 1].tx) + Math.abs(seq[i].ty - seq[i - 1].ty) === 1) steep = Math.max(steep, Math.abs(seq[i].h - seq[i - 1].h));
    ok(ramp.length >= 1 && steep <= EDGE_CLIMB_RAMP_STEP + 1e-9, `${label}: it has a ramp back down, ${ramp.length} cells, steepest step ${steep.toFixed(2)} (limit ${EDGE_CLIMB_RAMP_STEP})`);
    const land = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [last.tx + dx, last.ty + dy])
      .filter(([x, y]) => !made.some((c) => c.tx === x && c.ty === y))
      .some(([x, y]) => layersAt(d, x, y).some((h) => Math.abs(h - base) < 1e-9 && Math.abs(last.h - h) <= STEP_MAX));
    ok(last.role === 'ramp' && land, `${label}: the ramp's last cell lands a step above the floor the column stands on`);
  };

  // 1. THE LOOKOUT, the tutorial's own shape: a two-cell column on the east edge, climbTop authored.
  {
    const d = box({ climbTop: 3 });
    const cells = [[22, 10], [22, 11]];
    bark(d, cells);
    const made = authorEdgeClimb(d, cells, 3, 'lookout');
    common('lookout', d, cells, 3, made);
    ok(made.length === 2 && made.every((c) => c.tx === 21), `lookout: two cells on the column's inward face (${JSON.stringify(made.map((c) => [c.tx, c.ty]))})`);
    const { seenTiles } = reachable(d);
    ok(made.every((c) => !seenTiles[c.ty * W + c.tx]), 'lookout: a DEAD END, unreachable on foot (it is what the climb is for)');
    const one = box({ climbTop: 3 });
    bark(one, [[22, 10]]);
    const m1 = authorEdgeClimb(one, [[22, 10]], 3, 'lookout');
    ok(m1.length === 2, `lookout: a one-cell column still gets a two-cell ledge (${m1.length})`);
  }
  // 2. THE RIM WALKWAY, off a one-cell column, with the climbTop left to resolve off the top-out.
  {
    const d = box();
    const cells = [[22, 5]];
    bark(d, cells);
    const made = authorEdgeClimb(d, cells, 3, 'walkway');
    common('walkway', d, cells, 3, made);
    const walk = made.filter((c) => c.role === 'topout' || c.role === 'walkway');
    ok(walk.length >= 4 && walk.every((c) => Math.abs(c.h - 3) < 1e-9 && !hasFloorGeometry(d, c.tx + 1, c.ty)),
      `walkway: ${walk.length} cells at climbTop, every one against the void`);
    rampDown('walkway', d, made, 0);
    const { seenTiles } = reachable(d);
    ok(made.every((c) => seenTiles[c.ty * W + c.tx]), 'walkway: every cell of it is reachable on FOOT, so it costs no coverage');
    ok(checkZoneReachable(d).pct === 100, `walkway: the zone stays wholly reachable (${checkZoneReachable(d).pct}%)`);
  }
  // 3. THE NOOK, off a one-cell column on the south edge.
  {
    const d = box({ climbTop: 2.5 });
    const cells = [[12, 22]];
    bark(d, cells);
    const made = authorEdgeClimb(d, cells, 2.5, 'nook');
    common('nook', d, cells, 2.5, made);
    ok(made.filter((c) => c.role !== 'ramp').length >= 5 && made.filter((c) => c.role !== 'ramp').every((c) => Math.abs(c.h - 2.5) < 1e-9),
      `nook: a pocket of ${made.filter((c) => c.role !== 'ramp').length} cells at climbTop`);
    rampDown('nook', d, made, 0);
    const { seenTiles } = reachable(d);
    ok(made.every((c) => seenTiles[c.ty * W + c.tx]), 'nook: reachable on foot by its own ramp, so it may carry a POI');
  }
  // 4. REFUSALS, and each one leaves the dungeon exactly as it was.
  const refuses = (label, build, cells, top, kind) => {
    const d = build();
    const before = snap(d);
    let threw = null;
    try { authorEdgeClimb(d, cells, top, kind); } catch (e) { threw = e.message; }
    ok(!!threw && snap(d) === before, `refuses ${label}, and leaves the dungeon untouched (${threw ? threw.slice(0, 90) : 'did not throw'})`);
  };
  refuses('a column on the map border', () => { const d = box(); d.tiles[10 * W + 23] = 1; bark(d, [[23, 10]]); return d; }, [[23, 10]], 3, 'lookout');
  refuses('a column that is not climbable', () => box(), [[22, 10]], 3, 'lookout');
  refuses('a column in the middle of the floor', () => { const d = box(); bark(d, [[12, 12]]); return d; }, [[12, 12]], 3, 'lookout');
  refuses('a "climb" no taller than a step', () => { const d = box(); bark(d, [[22, 10]]); return d; }, [[22, 10]], 0.5, 'lookout');
  refuses('a climbTop that disagrees with the one authored on the column', () => { const d = box({ climbTop: 4.5 }); bark(d, [[22, 10], [22, 11]]); return d; }, [[22, 10], [22, 11]], 3, 'lookout');
  refuses('a lookout a walker could step onto', () => { const d = box(); bark(d, [[22, 10], [22, 11]]); d.heights[10 * W + 20] = 2.6; return d; }, [[22, 10], [22, 11]], 3, 'lookout');
  refuses('a walkway laid over an exit', () => { const d = box(); bark(d, [[22, 5]]); d.exits.push({ tx: 22, ty: 7, to: 'x' }); d.exits.push({ tx: 22, ty: 3, to: 'y' }); return d; }, [[22, 5]], 3, 'walkway');
  refuses('a walkway with no room for its ramp', () => { const d = box(); for (let ty = 1; ty < H - 1; ty++) if (ty < 3 || ty > 9) d.tiles[ty * W + 22] = 0; bark(d, [[22, 5]]); return d; }, [[22, 5]], 3, 'walkway');

  // 5. THE FIRST HOLLOW'S TREE IS NO LONGER AN EDGE CLIMB. Its trunk was a line of two cells against
  // the void past the map's edge, and its perch was the lookout this helper would lay. fix/climbing
  // moved it one step in so a climber can go all the way round it (shared/dungeon.js
  // generateFirstHollow): no cell of the trunk has the void on any side now, so the edge rule has
  // nothing to say about it, and the helper refuses to treat it as an edge column.
  {
    const d = generateZone('firsthollow', 810502026);
    const trunk = [[40, 11], [41, 11], [40, 12], [41, 12]];
    ok(trunk.every(([x, y]) => isClimbable(d, x, y)) && trunk.every(([x, y]) => [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => isClimbable(d, x + dx, y + dy) || d.tiles[(y + dy) * d.W + x + dx] === 1)),
      'the tutorial trunk stands free: every side of every one of its cells is bark or floor, never the void');
    let refused = '';
    try { authorEdgeClimb(d, [[41, 11], [41, 12]], 4.5, 'lookout'); } catch (e) { refused = e.message; }
    ok(!!refused, `…so the edge helper refuses it as an edge column (${refused.slice(0, 90)})`);
  }

  // 6. NOTHING SHIPPED CALLS IT. A generator that does is a generated-geometry change and a PROTO
  // bump, which is the integrator's call (plan section 7, R6), so the first caller has to be deliberate.
  const callers = [];
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = dir + '/' + f.name;
      if (f.isDirectory()) { if (f.name !== 'vendor' && f.name !== 'levels') walk(p); continue; }
      if (!/\.(m?js)$/.test(f.name)) continue;
      const src = fs.readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');   // code only
      const n = (src.match(/authorEdgeClimb\(/g) || []).length - (src.match(/export function authorEdgeClimb\(/g) || []).length;
      if (n > 0) callers.push(p);
    }
  };
  for (const dir of ['shared', 'server', 'public/js']) walk(dir);
  ok(callers.length === 0, `nothing in shared/, server/ or public/js calls authorEdgeClimb (${callers.join(', ') || 'none'})`);
}

// ========================================================================================
// CLIMB BODIES (zone-walls plan, section 4 rule 2): every climbable column is drawn as something,
// in every zone, and drawing it changes no tile. public/js/decor.js climbBodyPlan is the rule.
// ========================================================================================
console.log('CLIMB BODIES: a tree, a root column or a crag spur on every climbable column, and no tile touched');
{
  globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem: () => {} };
  const THREE = await import('three');
  const decor = await import('../public/js/decor.js');
  const world = await import('../public/js/world.js');
  for (const f of fs.readdirSync('shared/levels')) {
    if (f.endsWith('.json') && f !== 'index.json') registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync('shared/levels/' + f, 'utf8')));
  }
  const SEED = 810502026;
  const snap = (d) => JSON.stringify([[...d.tiles], [...d.heights], [...d.bridges], [...(d.tileType || [])]]);
  const trisOf = (o) => { let n = 0; o.traverse((m) => { if (m.isMesh) n += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3; }); return n; };

  // THE TUTORIAL TRUNK, and the R7 guard: two climbable cells, the den broadleaf solid and NOT
  // climbable, and building the body writes nothing.
  {
    const d = generateZone('firsthollow', SEED);
    const before = snap(d);
    const climbable = [];
    for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) if (isClimbable(d, tx, ty)) climbable.push([tx, ty]);
    ok(JSON.stringify(climbable) === '[[40,11],[41,11],[40,12],[41,12]]', `the First Hollow has exactly its trunk's four bark cells (${JSON.stringify(climbable)})`);
    const trunkType = (d.tileTypes || []).find((t) => t.key === 'trunk');
    ok(!!trunkType && !trunkType.climbable, 'the den-mouth broadleaf is solid and NOT climbable');
    const recs = decor.extractDecor(d, 'firsthollow').filter((r) => r.type === 'climbTree');
    ok(recs.length === 1 && recs[0].style === 'wild' && !recs[0].stems,
      `one wild body over the 2 by 2 footprint, a single round bole (${JSON.stringify(recs.map((r) => ({ style: r.style, stems: r.stems })))})`);
    const t = recs[0];
    // fix/climbing: the perch is DIAGONAL to the trunk's south-east corner now, so no cell advertises
    // an orthogonal mantle and the fork follows the climb's own top-out (decor.js, mantleTargetAt).
    ok(t && Math.abs(t.forkX - Math.SQRT1_2) < 1e-3 && Math.abs(t.forkZ - Math.SQRT1_2) < 1e-3, `its fork limb points at the perch, south-east (${t && [t.forkX, t.forkZ]})`);
    const L = decor.wildClimbLayout(t);
    const fc = tileToWorld(40.5, 11.5);
    ok(L.stems.length === 1 && Math.hypot(L.stems[0].from[0] - fc.x, L.stems[0].from[2] - fc.z) < 1e-9 && L.stems[0].r0 <= 2 + 0.25,
      `the bole stands on the footprint's centre and reaches at most the audit's 0.25 past its cells (foot radius ${L.stems[0].r0.toFixed(2)})`);
    ok(Math.abs(L.stems[0].from[1] - 1.5) < 1e-9 && L.stems[0].to[1] >= 11 - 1e-9, `the trunk rises from the deck at 1.5 to ${L.stems[0].to[1]} (the plan: 1.5 to 11)`);
    // THE FORK CLEARS A SQUIRREL ON THE PERCH. The limb's underside, over every spot a body centre
    // can stand on the two perch cells, at least 1.3 above the 4.5 perch (a squirrel is about a
    // unit tall; the prototype's limb lay 0.1 to 0.75 above it).
    const f = L.fork;
    const len = Math.hypot(f.to[0] - f.from[0], f.to[1] - f.from[1], f.to[2] - f.from[2]);
    const pitchCos = Math.hypot(f.to[0] - f.from[0], f.to[2] - f.from[2]) / len;
    let minClear = Infinity;
    for (const [px0, pz0] of [[42, 13], [42, 14]].map(([x, y]) => [x * 2, y * 2])) {
      for (let px = px0 + 0.45; px <= px0 + 2 - 0.45 + 1e-9; px += 0.05) {
        for (let pz = pz0 + 0.45; pz <= pz0 + 2 - 0.45 + 1e-9; pz += 0.05) {
          // the nearest point of the limb's axis to this spot, in plan
          const ax = f.to[0] - f.from[0], az = f.to[2] - f.from[2];
          const u = Math.max(0, Math.min(1, ((px - f.from[0]) * ax + (pz - f.from[2]) * az) / (ax * ax + az * az)));
          const qx = f.from[0] + ax * u, qz = f.from[2] + az * u;
          const r = f.r0 + (f.r1 - f.r0) * u;
          if (Math.hypot(px - qx, pz - qz) > r + 0.45) continue;   // the limb is not over this body
          minClear = Math.min(minClear, f.from[1] + (f.to[1] - f.from[1]) * u - r / pitchCos - 4.5);
        }
      }
    }
    ok(minClear >= 1.3, `the fork limb's underside clears the perch by at least 1.3 wherever a squirrel stands under it (${minClear.toFixed(2)})`);
    ok(Math.min(...L.puffs.map((p) => p.y - p.r)) - 4.5 >= 4, `the crown's lowest leaf is over four units above the perch (${(Math.min(...L.puffs.map((p) => p.y - p.r)) - 4.5).toFixed(2)})`);
    world.buildZoneMeshes({ ...d, exits: [] }, 'firsthollow', new THREE.Scene());
    ok(snap(d) === before, 'extracting and building the body changes no tile, height, deck or type of the First Hollow');
  }

  // EVERY ZONE: a body per cluster not drawn by something else, each within the triangle budget,
  // every zone's bodies within five merged buckets, and the Drey's village bodies as they were.
  const zones = [...Object.keys(ZONE_DEFS), 'climb:1', 'climb:12', 'climb:30'];
  let maxTris = 0, maxTrisAt = '', maxBuckets = 0, maxBucketsAt = '', bodies = 0; const gained = [];
  for (const zid of zones) {
    let d;
    try { d = generateZone(zid, SEED); } catch { continue; }
    const plan = decor.climbBodyPlan(d, zid);
    if (!plan.length) continue;
    const recs = decor.extractDecor(d, zid).filter((r) => r.type === 'climbTree' || r.type === 'climbSpur' || r.type === 'climbRig');   // climbRig: the Drey playground's ladder and net
    ok(recs.length === plan.filter((p) => p.rec).length, `${zid}: one body record per cluster it plans a body for (${recs.length})`);
    for (const r of recs) {
      const n = trisOf(decor.DECOR_BUILDERS[r.type](r));
      if (n > maxTris) { maxTris = n; maxTrisAt = `${zid} ${r.type}/${r.style || 'village'}`; }
    }
    const built = world.buildZoneMeshes({ ...d, exits: [] }, zid, new THREE.Scene());
    const buckets = built.group.children.filter((m) => m.userData && (m.userData.village === 'climbTree' || m.userData.village === 'climbSpur'));
    if (buckets.length > maxBuckets) { maxBuckets = buckets.length; maxBucketsAt = zid; }
    const kinds = new Set(buckets.map((m) => `${m.userData.village}|${m.material.transparent ? 'leaves' : 'wood'}`));
    ok(kinds.size === buckets.length && buckets.every((m) => m.material.vertexColors), `${zid}: one merged bucket a kind and layer for its bodies, colours per vertex (${buckets.length} buckets, ${kinds.size} kinds)`);
    if (zid !== 'drey' && recs.length) gained.push(`${zid} ${recs.length}`);
    bodies += recs.length;
    if (zid === 'drey') ok(recs.length === 0 && (generateZone('drey', SEED).pois.boles || []).length === 8, `the Drey has no climb body of the old kinds: its trunks are drawn with its ways (${recs.length})`);
  }
  console.log(`    bodies outside the Drey: ${gained.join(', ')}`);

  {
    const yaw = Math.PI / 4, pitch = Math.asin(28 / 44);
    const V = { x: Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) };
    const markersOf = (d) => {
      const out = [];
      const add = (tx, ty, y, r, kind) => { if (Number.isFinite(y)) { const w = tileToWorld(tx, ty); out.push({ kind: `${kind}@${tx},${ty}`, x: w.x, y, z: w.z, r }); } };
      for (const e of d.exits || []) add(e.tx, e.ty, e.elev !== undefined ? e.elev : topHeightAt(d, e.tx, e.ty), 0.95, 'exit');
      add(d.spawn.tx, d.spawn.ty, topHeightAt(d, d.spawn.tx, d.spawn.ty), 1.0, 'spawn');
      for (const p of poiPoints(d.pois || {})) if (!p.exempt) add(p.tx, p.ty, topHeightAt(d, p.tx, p.ty), 1.0, 'poi:' + p.path);
      return out;
    };
    const partsOf = (rec) => {
      const o = decor.DECOR_BUILDERS[rec.type](rec);
      o.updateMatrixWorld(true);
      const spheres = [], trunks = [], limbs = [];
      o.traverse((m) => {
        if (!m.isMesh) return;
        const g = m.geometry;
        if (g.type === 'IcosahedronGeometry') { const p = new THREE.Vector3().setFromMatrixPosition(m.matrixWorld); spheres.push([p.x, p.y, p.z, g.parameters.radius]); return; }
        if (g.type !== 'CylinderGeometry') return;
        const { radiusTop, radiusBottom, height } = g.parameters;
        const a = new THREE.Vector3(0, -height / 2, 0).applyMatrix4(m.matrixWorld), b = new THREE.Vector3(0, height / 2, 0).applyMatrix4(m.matrixWorld);
        const cyl = { a, b, r0: radiusBottom, r1: radiusTop };
        if ((b.y - a.y) / a.distanceTo(b) >= 0.9) trunks.push(cyl); else limbs.push(cyl);
      });
      const inBark = (x, y, z) => trunks.some((t) => { const u = (y - t.a.y) / ((t.b.y - t.a.y) || 1); if (u < 0 || u > 1) return false; return Math.hypot(x - (t.a.x + (t.b.x - t.a.x) * u), z - (t.a.z + (t.b.z - t.a.z) * u)) < t.r0 + (t.r1 - t.r0) * u; });
      for (const l of limbs) for (let i = 0; i <= 12; i++) {
        const u = i / 12, x = l.a.x + (l.b.x - l.a.x) * u, y = l.a.y + (l.b.y - l.a.y) * u, z = l.a.z + (l.b.z - l.a.z) * u;
        if (!inBark(x, y, z)) spheres.push([x, y, z, l.r0 + (l.r1 - l.r0) * u]);
      }
      return spheres;
    };
    const covers = (spheres, markers) => markers.filter((mk) => {
      for (let j = 0; j <= 8; j++) {
        const a = (j / 8) * Math.PI * 2, px = mk.x + (j === 8 ? 0 : Math.cos(a) * mk.r), pz = mk.z + (j === 8 ? 0 : Math.sin(a) * mk.r);
        for (const py of [mk.y + 0.1, mk.y + 1.2]) {
          for (const [cx, cy, cz, r] of spheres) {
            const wx = cx - px, wy = cy - py, wz = cz - pz, t = wx * V.x + wy * V.y + wz * V.z;
            if (t > 0 && wx * wx + wy * wy + wz * wz - t * t < r * r) return true;
          }
        }
      }
      return false;
    });
    // fix/small-batch-0927, fix 6. A village bole is the level's own solid core, up to 10 units thick,
    // with its platform ring hugging it, so it hides the far side of that ring from this camera whatever
    // its crown does, and the trunk is exempt here as a wild one is. So for a village body the question
    // is asked per SIGHT LINE: does its crown (or bark a lift added above the shipped trunk top) close
    // a line to a marker that the SHIPPED trunk leaves open? Built meshes again, same geometry as above.
    const lines = (spheres, mk) => {
      const out = new Set();
      for (let j = 0; j <= 8; j++) {
        const a = (j / 8) * Math.PI * 2, px = mk.x + (j === 8 ? 0 : Math.cos(a) * mk.r), pz = mk.z + (j === 8 ? 0 : Math.sin(a) * mk.r);
        for (const hy of [0.1, 1.2]) {
          const py = mk.y + hy;
          if (spheres.some(([cx, cy, cz, r]) => { const wx = cx - px, wy = cy - py, wz = cz - pz, t = wx * V.x + wy * V.y + wz * V.z; return t > 0 && wx * wx + wy * wy + wz * wz - t * t < r * r; })) out.add(`${j}/${hy}`);
        }
      }
      return out;
    };
    const villageOpenCovers = (rec, markers) => {
      const o = decor.DECOR_BUILDERS[rec.type](rec);
      o.updateMatrixWorld(true);
      const crown = [], shipped = [], added = [];
      const shipTop = rec.h + 6.5;   // decor.js CLIMB_TRUNK_ABOVE: the top the village always drew
      o.traverse((m) => {
        if (!m.isMesh) return;
        const g = m.geometry;
        if (g.type === 'IcosahedronGeometry') { const p = new THREE.Vector3().setFromMatrixPosition(m.matrixWorld); crown.push([p.x, p.y, p.z, g.parameters.radius]); return; }
        if (g.type !== 'CylinderGeometry') return;
        const { radiusTop, radiusBottom, height } = g.parameters;
        const a = new THREE.Vector3(0, -height / 2, 0).applyMatrix4(m.matrixWorld), b = new THREE.Vector3(0, height / 2, 0).applyMatrix4(m.matrixWorld);
        for (let i = 0; i <= 40; i++) { const u = i / 40, y = a.y + (b.y - a.y) * u; (y <= shipTop + 1e-6 ? shipped : added).push([a.x + (b.x - a.x) * u, y, a.z + (b.z - a.z) * u, radiusBottom + (radiusTop - radiusBottom) * u]); }
      });
      const hits = [];
      for (const mk of markers) {
        const trunkLines = lines(shipped, mk);
        const shut = [...lines([...crown, ...added], mk)].filter((l) => !trunkLines.has(l));
        if (shut.length) hits.push(`${mk.kind}(${shut.length})`);
      }
      return hits;
    };
    let checked = 0; const offenders = []; const villageCovers = []; const villageOpen = []; const changed = [];
    for (const zid of [...Object.keys(ZONE_DEFS), ...Array.from({ length: 30 }, (_, i) => `climb:${i + 1}`)]) {
      let d;
      try { d = generateZone(zid, SEED); } catch { continue; }
      const recs = decor.extractDecor(d, zid).filter((r) => r.type === 'climbTree');
      if (!recs.length) continue;
      const markers = markersOf(d);
      for (const r of recs) {
        const hit = covers(partsOf(r), markers).map((m) => m.kind);
        if (!r.style) {
          if (hit.length) villageCovers.push(`${zid}@${r.cx},${r.cy}: ${hit.join(' ')}`);
          const open = villageOpenCovers(r, markers);
          if (open.length) villageOpen.push(`${zid}@${r.cx},${r.cy}: ${open.join(' ')}`);
          continue;
        }
        checked++;
        if (hit.length) offenders.push(`${zid}@${r.cx},${r.cy}: ${hit.join(' ')}`);
        const v = ['lift', 'crownK', 'mirror', 'crown', 'side', 'fork'].filter((k) => k in r);
        if (v.length) changed.push(`${zid}@${r.cx},${r.cy} ${JSON.stringify(Object.fromEntries(v.map((k) => [k, r[k]])))}`);
      }
    }
    console.log(`    bodies that had to give way to a marker: ${changed.join('; ') || 'none'}`);
    ok(checked >= 20 && offenders.length === 0, `no climb body's crown, tuft or limb covers an exit ring, the spawn or a POI from the play camera (${checked} bodies in every zone and 30 boughs; ${offenders.join('; ') || 'none covered'})`);
    ok(!changed.some((c) => c.startsWith('firsthollow')), 'the tutorial tree needed no change for it: it is the approved body, whole');
    const spiral = decor.extractDecor(generateZone('elderwood3', SEED), 'elderwood3').find((r) => r.type === 'climbTree' && r.cx === 38 && r.cy === 17);
    ok(!!spiral && spiral.crown !== false && decor.climbTreeCrowns(spiral).length === 3, `the Spiral's bark climb keeps its whole crown, clear of every marker (${spiral && JSON.stringify({ lift: spiral.lift, crownK: spiral.crownK, mirror: spiral.mirror })})`);
    // The Drey's village bodies were held out of this rule at first (they had to look as they did) and
    // four of the five crowns covered POIs: the tinker station and hut 6, hut 8, Cobb and market stall
    // 0, the shrine and hut 7. fix/small-batch-0927 (fix 6) puts them under the same rule in decor.js
    // (climbBodyPlan's village branch, villageClimbLayout's lift / placement / size variants, crown size
    // kept longest), so the recorded count is now ZERO and may not grow back. Measured off the built
    // meshes exactly as above, so the check is independent of the variant search it checks.
    // Recorded before fix 6: four bodies' crowns over a POI by the wild rule's measure (tinker and hut
    // 6, hut 8, Cobb and stall 0, shrine and hut 7), of which two closed lines their own trunks left
    // open (Cobb's crown over Cobb and stall 0, the shrine's over the shrine). Both counts are logged.
    console.log(`    Drey village crowns over a POI, any line (the wild rule's measure): ${villageCovers.join('; ') || 'none'}`);
    console.log(`    Drey village crowns closing a line their own trunk leaves open: ${villageOpen.join('; ') || 'none'}`);
    ok(villageOpen.length === 0, `no Drey village crown closes a sight line to a POI that its own trunk leaves open (${villageOpen.length} bodies; it was 2)`);
    ok(villageCovers.length <= 4, `and by the wild rule's cruder any-line measure the count has not grown (${villageCovers.length}; it was 4): what is left there is lines their own boles already close`);
    const moved = decor.extractDecor(generateZone('drey', SEED), 'drey').filter((r) => r.type === 'climbTree' && !r.style && ['lift', 'crownK', 'crownX'].some((k) => k in r));
    console.log(`    Drey village crowns that gave way: ${moved.map((r) => `${r.cx},${r.cy} ${JSON.stringify({ lift: r.lift, crownK: r.crownK, crownX: r.crownX, crownZ: r.crownZ })}`).join('; ') || 'none'}`);
    ok(moved.length === 0, `no Drey village crown gives way any more: every tree is a ring tree (${moved.length})`);
  }
  ok(maxTris <= 1200, `no body is over 1,200 triangles (largest ${maxTris}: ${maxTrisAt})`);
  ok(maxBuckets <= 5, `no zone's bodies take more than five merged buckets (most ${maxBuckets}: ${maxBucketsAt})`);
  ok(bodies > 5, `bodies are drawn outside the Drey (${bodies} in all)`);
}

// fix/small-batch-0927, fix 7. THE ROOTHOLD TREE STOOD IN FRONT OF THE COILMOTHER'S SPAWN. The body at
// elderwood1 (23,16) stands on a one-cell climbable column one tile from her spawn at (23,15), and from
// the play camera its trunk hid her. The sight-line rule above exempts trunks, because a trunk stands
// on the column the level authored; but only the column's own height (ground to the top-out) is
// authored, and the bark above it is decor. So the bark above the column now leans off a boss spawn
// it would hide (decor.js bossClearBend). Measured here off the BUILT body, with the spawn as a marker
// as tall as the boss drawn on it (the Coilmother's coils and head reach about 3.4 u).
console.log('\nBOSS SPAWN IN VIEW: no bark above a climb column stands in front of a boss spawn');
{
  const decor = await import('../public/js/decor.js');
  const SEED = 810502026;
  const yaw = Math.PI / 4, pitch = Math.asin(28 / 44);
  const V = { x: Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) };
  const H = [0.1, 1.2, 2.3, 3.4];
  const d = generateZone('elderwood1', SEED), at = (x, y) => y * d.W + x;
  ok(d.pois.boss && d.pois.boss.tx === 23 && d.pois.boss.ty === 11, '(precondition) the Coilmother spawns at 23,11 on the Roothold');
  d.tileType[at(23, 12)] = 1; d.heights[at(23, 12)] = 0; d.tiles[at(23, 13)] = 1; d.heights[at(23, 13)] = 4; d.bridges[at(23, 13)] = -1;
  const w = tileToWorld(23, 11);
  const mk = { x: w.x, y: topHeightAt(d, 23, 11), z: w.z, r: 1.0 };
  const lines = (spheres) => {
    const out = new Set();
    for (let j = 0; j <= 8; j++) {
      const a = (j / 8) * Math.PI * 2, px = mk.x + (j === 8 ? 0 : Math.cos(a) * mk.r), pz = mk.z + (j === 8 ? 0 : Math.sin(a) * mk.r);
      for (const hy of H) {
        const py = mk.y + hy;
        if (spheres.some(([cx, cy, cz, r]) => { const wx = cx - px, wy = cy - py, wz = cz - pz, t = wx * V.x + wy * V.y + wz * V.z; return t > 0 && wx * wx + wy * wy + wz * wz - t * t < r * r; })) out.add(`${j}/${hy}`);
      }
    }
    return out;
  };
  // The built body split at the top-out: the authored column below it, everything else above.
  const split = (rec) => {
    const o = decor.DECOR_BUILDERS.climbTree(rec);
    o.updateMatrixWorld(true);
    const column = [], rest = [], stems = [];
    o.traverse((m) => {
      if (!m.isMesh) return;
      const g = m.geometry;
      if (g.type === 'IcosahedronGeometry') { const p = new THREE.Vector3().setFromMatrixPosition(m.matrixWorld); rest.push([p.x, p.y, p.z, g.parameters.radius]); return; }
      if (g.type !== 'CylinderGeometry') return;
      const { radiusTop, radiusBottom, height } = g.parameters;
      const a = new THREE.Vector3(0, -height / 2, 0).applyMatrix4(m.matrixWorld), b = new THREE.Vector3(0, height / 2, 0).applyMatrix4(m.matrixWorld);
      stems.push({ a, b, radiusBottom });
      for (let i = 0; i <= 40; i++) { const u = i / 40, y = a.y + (b.y - a.y) * u; (y <= rec.h + 1e-6 ? column : rest).push([a.x + (b.x - a.x) * u, y, a.z + (b.z - a.z) * u, radiusBottom + (radiusTop - radiusBottom) * u]); }
    });
    return { column, rest, stems };
  };
  const THREE = await import('three');
  const rec = decor.extractDecor(d, 'elderwood1').find((r) => r.type === 'climbTree' && r.cx === 23 && r.cy === 12);
  const plain = { ...rec }; delete plain.bendX; delete plain.bendZ;
  const before = split(plain), after = split(rec);
  const colLines = lines(before.column);
  const shutBefore = [...lines(before.rest)].filter((l) => !colLines.has(l));
  const shutAfter = [...lines(after.rest)].filter((l) => !lines(after.column).has(l));
  ok(shutBefore.length > 0, `(the test bites) the unbent tree's bark above its column closed ${shutBefore.length} of her ${9 * H.length} sight lines`);
  ok(shutAfter.length === 0, `with the bark above the column leaning away (${JSON.stringify({ bendX: rec.bendX, bendZ: rec.bendZ })}), it closes none (${shutAfter.length})`);
  ok(Math.hypot(rec.bendX || 0, rec.bendZ || 0) <= 3.5 && Math.hypot(before.column.length, 0) > 0, 'and the lean is at most 3.5 u over the bark above the top-out');
  // The column is untouched: the same stem, from the ground to the top-out, at the same girth, on the cell.
  const col0 = before.stems[0], col1 = after.stems[0];
  ok(Math.abs(col1.a.y - rec.ground) < 1e-6 && Math.abs(col1.b.y - rec.h) < 1e-6 && Math.abs(col1.radiusBottom - col0.radiusBottom) < 1e-9
    && Math.hypot(col1.a.x - col0.a.x, col1.a.z - col0.a.z) < 1e-9 && Math.hypot(col1.b.x - col1.a.x, col1.b.z - col1.a.z) < 1e-9,
    'the climbable column is the one the level authored: upright on its cell, ground to top-out, full girth (a climber still hangs on bark)');
  // Blast radius: every zone and 30 climb boughs, and this is the only body that leans.
  const leaners = [];
  for (const zid of [...Object.keys(ZONE_DEFS), ...Array.from({ length: 30 }, (_, i) => `climb:${i + 1}`)]) {
    let dz; try { dz = generateZone(zid, SEED); } catch { continue; }
    for (const r of decor.extractDecor(dz, zid)) if (r.type === 'climbTree' && 'bendX' in r) leaners.push(`${zid}@${r.cx},${r.cy}`);
  }
  ok(leaners.length === 0, `no shipped climb stands in front of a boss any more, so none leans (${leaners.join(', ') || 'none'})`);
}

console.log(failed ? `\nCLIMB FAIL (${failed})` : '\nCLIMB PASS');
process.exit(failed ? 1 : 0);
