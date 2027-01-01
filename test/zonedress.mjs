// W-Q3 — THE PROP-DENSITY / COMPOSITION CONTRACT: wall-top dressing and desire paths.
//
// Two systems land in this pass and both of them touch terrain the player interacts with, so
// both need a gate rather than a screenshot.
//
// 1. `crest` — dressing on the TOP FACE of a wall block. Every placement class before it was
//    a FLOOR class, which is why two rounds of scatter never touched the surface that is
//    16–33 % of the hero frame in seventeen of the twenty-four zones and the DOMINANT one in
//    the five that score worst. The risk it introduces is not walkability (a wall cell has no
//    floor; nothing can stand there by construction) — it is GEOMETRY: a crest piece placed at
//    the floor's height would be buried three metres inside the rock, and a tall one standing
//    on a 2.9-unit block can occlude the player from a camera that orbits 360°. Both are
//    asserted below, including the constant CREST_Y, which decor.js has to duplicate from
//    world.js's WALL_TOP because world.js imports decor.js and the reverse would be a cycle.
//
// 2. `trailTiles` — the worn route from the spawn to every exit and POI. This is the one thing
//    in the art pass that reads a zone's CONNECTIVITY, so the ways it could be wrong are the
//    interesting ones: a path painted onto water, onto a deck, onto a tile that isn't walkable,
//    or onto a set of tiles that does not actually join the spawn to anything.
//
// And, standing over both: the constraint the whole dressing system exists under, restated as
// a test rather than as a comment — extractDressing MUTATES NOTHING. Walkability, collision,
// pathing and reachability cannot be changed by this pass, and the check below is a deep
// before/after compare of every array the movement code reads.
//
// Run: node test/zonedress.mjs

import { terrainOf } from '../shared/terrain.js';
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);

globalThis.localStorage = { getItem: () => null, setItem: () => {} }; // browser-only shim

import fs from 'node:fs';
import path from 'node:path';
import { waysOf } from '../shared/treepath.js';

const { WALL_TOP, ELDERWOOD_OPEN_SKY, trailTiles, groundPatch, wornMaterial, TRAIL_MIX, TRAIL_WEAR, PALETTES, pondFootprint } =
  await import('../public/js/world.js');
const { extractDressing, dressingFor, CREST_Y, CREST_MAX_SCALE, placementRule, PLACEMENT_RULES } =
  await import('../public/js/decor.js');
const geom = await import('../shared/dungeon.js');
const { generateZone, ZONE_DEFS, registerBakedLevel, hasFloorGeometry, isFloor, bridgeAt, tileTypeAt,
  topHeightAt, tileToWorld, TILE } = geom;

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const SEED = 810502026;
// The shipped client registers baked geometry before meshing (net.js); so does the screenshot
// harness. Without it the baked zones generate their procedural fallback and this file would be
// testing terrain nobody ships.
const LEVELS = path.join(process.cwd(), 'shared', 'levels');
for (const f of fs.readdirSync(LEVELS)) {
  if (!f.endsWith('.json') || f === 'index.json') continue;
  registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(LEVELS, f), 'utf8')));
}
const ZONES = [...Object.keys(ZONE_DEFS).filter((z) => !z.startsWith('depths:')), 'depths:12'];
const dungeons = new Map(ZONES.map((z) => [z, generateZone(z, SEED)]));
const dress = (z, d) => extractDressing(d, z, { patchAt: groundPatch, trailCells: trailTiles(d) });

// ── 1. THE TWO WALL-TOP CONSTANTS AGREE ────────────────────────────────────────────────
// decor.js cannot import world.js (world.js imports decor.js), so CREST_Y is a hand-copy of
// WALL_TOP. This is the assertion that makes that copy safe: change one and this fails.
ok(CREST_Y === WALL_TOP, `decor.js CREST_Y (${CREST_Y}) is world.js WALL_TOP (${WALL_TOP})`);
ok(CREST_MAX_SCALE > 0 && CREST_MAX_SCALE < 2,
  `a crest piece is clamped small enough not to become an occluder (${CREST_MAX_SCALE}×)`);

// ── 2. CREST PIECES STAND ON ROCK, AT ROCK HEIGHT, AND STAY SMALL ──────────────────────
{
  // Which kinds a zone declares as crest kinds — asked by name, because `crest` is deliberately
  // disjoint from `any`: adding the class must not silently re-dress a zone that already won.
  let zonesWithCrest = 0, totalCrest = 0, buried = 0, onFloor = 0, oversize = 0;
  for (const z of ZONES) {
    const spec = dressingFor(z);
    if (!spec) continue;
    const crestKinds = new Set(spec.kinds.filter((k) => k.on === 'crest').map((k) => k.kind));
    if (!crestKinds.size) continue;
    const d = dungeons.get(z);
    const recs = dress(z, d);
    const crest = recs.filter((r) => r.y === CREST_Y);
    if (crest.length) zonesWithCrest++;
    totalCrest += crest.length;
    for (const r of crest) {
      if (hasFloorGeometry(d, r.tx, r.ty)) onFloor++;
      if (r.scale > CREST_MAX_SCALE + 1e-9) oversize++;
    }
    // The failure this replaces: a crest record left at topHeightAt() — which for a floorless
    // cell is 0 — is drawn three metres inside the block it was meant to stand on.
    for (const r of recs) if (crestKinds.has(r.kind) && !hasFloorGeometry(d, r.tx, r.ty) && r.y !== CREST_Y) buried++;
  }
  ok(zonesWithCrest >= 9, `${zonesWithCrest} zones actually place wall-top dressing (the class fires, it is not dead config)`);
  ok(totalCrest > 200, `and it is a real quantity of it: ${totalCrest} pieces across the game`);
  ok(onFloor === 0, 'no crest piece is placed on a tile that has floor geometry');
  ok(buried === 0, 'no crest piece is left at ground height, buried inside its own block');
  ok(oversize === 0, 'no crest piece is drawn above the occlusion clamp');
}

// ── 3. THE DRESSING PASS MUTATES NOTHING ───────────────────────────────────────────────
// The strongest form of "props must not change walkability": not "we checked the result", but
// "the input is byte-identical afterwards", so there is no code path by which movement,
// collision, pathing or reachability could have moved.
{
  const snap = (d) => JSON.stringify({
    tiles: [...d.tiles], heights: [...d.heights], bridges: d.bridges ? [...d.bridges] : null,
    props: d.props || null, exits: d.exits, spawn: d.spawn, tileTypes: d.tileTypes ? [...d.tileTypes] : null,
  });
  let clean = 0;
  for (const z of ZONES) {
    const d = dungeons.get(z);
    const before = snap(d);
    dress(z, d);
    trailTiles(d);
    if (snap(d) === before) clean++;
  }
  ok(clean === ZONES.length, `all ${ZONES.length} zones come out of the dressing + trail pass byte-identical`);
}

// ── 4. IT IS PURE ──────────────────────────────────────────────────────────────────────
// Every client and every harness run must place the identical set, or the deterministic
// screenshot diff is meaningless and two players see two different rooms.
{
  let same = 0;
  for (const z of ZONES) {
    const d = dungeons.get(z);
    same += JSON.stringify(dress(z, d)) === JSON.stringify(dress(z, d)) ? 1 : 0;
  }
  ok(same === ZONES.length, 'dressing is a pure function of (dungeon, zone) — two calls, one answer');
  let sameTrail = 0;
  for (const z of ZONES) {
    const d = dungeons.get(z);
    const a = [...trailTiles(d)].sort((x, y) => x - y).join(',');
    const b = [...trailTiles(d)].sort((x, y) => x - y).join(',');
    sameTrail += a === b ? 1 : 0;
  }
  ok(sameTrail === ZONES.length, '…and so is the worn route');
}

// ── 5. THE WORN ROUTE IS A ROUTE ───────────────────────────────────────────────────────
// An independent 4-connected ground flood from the spawn: which tiles a player could reach on
// foot, restated here rather than imported so the assertions below are not checking the
// implementation against itself.
function groundReach(d) {
  const seen = new Set();
  const { heightAt } = geom;
  if (!isFloor(d, d.spawn.tx, d.spawn.ty)) return seen;
  const start = d.spawn.ty * d.W + d.spawn.tx;
  seen.add(start);
  const st = [start];
  while (st.length) {
    const i = st.pop();
    const tx = i % d.W, ty = (i - tx) / d.W;
    const h = heightAt(d, tx, ty);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = tx + dx, ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= d.W || ny >= d.H) continue;
      const j = ny * d.W + nx;
      if (seen.has(j)) continue;
      if (!isFloor(d, nx, ny) && bridgeAt(d, nx, ny) < 0) continue;
      if (Math.abs(heightAt(d, nx, ny) - h) > 1.3) continue; // world.js TRAIL_STEP
      seen.add(j);
      st.push(j);
    }
  }
  return seen;
}
{
  let zonesWithTrail = 0, badSurface = 0, unreachedExits = 0, reachedExits = 0, disconnected = 0;
  for (const z of ZONES) {
    const d = dungeons.get(z);
    const trail = trailTiles(d);
    if (trail.size) zonesWithTrail++;
    for (const i of trail) {
      const tx = i % d.W, ty = (i - tx) / d.W;
      // Never a deck, never water, never a cell that is not walkable ground in the first place.
      const def = tileTypeAt(d, tx, ty);
      if (!isFloor(d, tx, ty) || bridgeAt(d, tx, ty) >= 0 || (def && def.key === 'water')) badSurface++;
    }
    // Every exit the spawn can actually WALK to has to be on the path. "Walk to" is the load-
    // bearing qualifier and it is not the same as "is standing on floor": the Spiral's upper
    // exit sits on ground the player reaches by CLIMBING, and a worn footpath up a vertical
    // bark face would be a lie about how that zone is traversed. So the reference is a
    // 4-connected ground flood under the same height-step rule the route itself uses, computed
    // here independently of the implementation.
    const walkable = groundReach(d);
    const at = (tx, ty) => trail.has(ty * d.W + tx);
    for (const e of d.exits || []) {
      if (!Number.isFinite(e.tx)) continue;
      if (!walkable.has(e.ty * d.W + e.tx)) continue; // reached by climbing/gliding, not on foot
      // …and an exit standing on a BRIDGE tile is a deck, which never takes wear: the route
      // runs up to it and stops, which is what a plank walkway looks like when it is used.
      if (!isFloor(d, e.tx, e.ty) || bridgeAt(d, e.tx, e.ty) >= 0) continue;
      if (at(e.tx, e.ty)) reachedExits++; else unreachedExits++;
    }
    // Connected from the spawn — ACROSS BRIDGES. A route that crosses a deck is still one
    // route; the deck is timber and never takes the wear, so the painted tiles either side of
    // it are two sets and one path. Walking the connectivity check over bridge tiles as well is
    // what distinguishes that from an actual island of dirt somewhere else in the map, which is
    // what the fill step could in principle produce.
    if (trail.size) {
      const seen = new Set();
      const start = d.spawn.ty * d.W + d.spawn.tx;
      if (trail.has(start)) {
        const st = [start];
        seen.add(start);
        let hops = 0;
        while (st.length && hops++ < d.W * d.H * 4) {
          const i = st.pop();
          const tx = i % d.W, ty = (i - tx) / d.W;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = tx + dx, ny = ty + dy;
            if (nx < 0 || ny < 0 || nx >= d.W || ny >= d.H) continue;
            const j = ny * d.W + nx;
            if (seen.has(j)) continue;
            if (trail.has(j) || bridgeAt(d, nx, ny) >= 0) { seen.add(j); st.push(j); }
          }
        }
        for (const i of trail) if (!seen.has(i)) { disconnected++; break; }
      }
    }
  }
  ok(zonesWithTrail >= 18, `${zonesWithTrail} of ${ZONES.length} zones have a worn route through them`);
  ok(badSurface === 0, 'no worn tile is a deck, a ramp, water, or anything but walkable ground');
  ok(reachedExits > 0 && unreachedExits === 0,
    `every exit reachable ON FOOT is on the path (${reachedExits} reached, ${unreachedExits} missed)`);
  ok(disconnected === 0, 'the worn route is one connected run from the spawn, not islands of dirt');
}

// ── 6. THE PATH IS KEPT CLEAR, AND ITS MARGIN IS NOT ───────────────────────────────────
// This is what makes a desire path read as one rather than as a stripe of different dirt: the
// contrast between a bare line and a crowded shoulder. Ground cover growing down the middle of
// it would erase the whole effect.
{
  let onPath = 0, versePieces = 0;
  for (const z of ZONES) {
    const d = dungeons.get(z);
    const spec = dressingFor(z);
    if (!spec) continue;
    const trail = trailTiles(d);
    if (!trail.size) continue;
    const recs = dress(z, d);
    for (const r of recs) {
      if (r.y === CREST_Y) continue; // a wall top is never a trail tile; it has no floor
      if (trail.has(r.ty * d.W + r.tx)) onPath++;
    }
    if (spec.kinds.some((k) => k.on === 'verge')) versePieces += recs.length;
  }
  ok(onPath === 0, 'nothing is planted in the worn route itself');
  ok(versePieces > 0, 'zones that author a verge row get pieces from it');
}

// ── 7. THE THIRD GROUND MATERIAL IS A MATERIAL ─────────────────────────────────────────
// The −1 patch level has meant "worn" since loop 1 and rendered as a 5 % value cut and nothing
// else — the mix toward a second albedo was gated on lvl > 0 — so the plane has carried two
// materials while the enum claimed three. wornMaterial is the missing one, and it follows
// secondMaterial's rule: a HUE at the base's own luminance, never a darker version of the same
// colour, because "a value alternation on a single hue" is the defect being answered.
{
  const rel = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const hueGap = (a, b) => Math.abs((a[0] - a[1]) - (b[0] - b[1])) + Math.abs((a[1] - a[2]) - (b[1] - b[2]));
  let valueSafe = 0, distinct = 0, legal = 0;
  const all = Object.entries(PALETTES);
  for (const [, pal] of all) {
    const w = wornMaterial(pal.floor, pal.wall);
    if (Math.abs(rel(w) - rel(pal.floor)) < 1e-9) valueSafe++;
    if (hueGap(w, pal.floor) > 0.005) distinct++;
    if (w.every((v) => v >= 0 && v <= 1.5)) legal++;
  }
  ok(valueSafe === all.length, 'the worn material matches the floor in VALUE in every zone (hue only)');
  ok(distinct >= all.length - 2, `and is a genuinely different hue in ${distinct} of ${all.length} zones`);
  ok(legal === all.length, '…and stays a legal albedo everywhere');
  ok(wornMaterial([0.3, 0.2, 0.1], [0, 0, 0]).every((v, i) => v === [0.3, 0.2, 0.1][i]),
    'a black wall colour degenerates to the base albedo, not to NaN');
  // The path is DARKER as well as differently-coloured — it is trodden — but it is still a
  // shading pass, not a re-light: the same discipline the form/patch temperatures are held to.
  ok(TRAIL_WEAR < 0 && TRAIL_WEAR > -0.2, `a trail is trodden darker, within a shading pass (${TRAIL_WEAR})`);
  ok(TRAIL_MIX > 0.4 && TRAIL_MIX <= 1,
    `and travels far enough toward the worn material to read as a line (${TRAIL_MIX})`);
}

// ── 8. EVERY ZONE STILL HAS A VOCABULARY NOTHING ELSE HAS ──────────────────────────────
// Carried forward from the pass that introduced the tables: the identity claim is that no two
// zones share a kind list, and a bulk edit like this one is exactly how that quietly stops
// being true.
{
  const sig = new Map();
  for (const z of ZONES) {
    const spec = dressingFor(z);
    if (!spec) continue;
    const key = [...new Set(spec.kinds.map((k) => k.kind))].sort().join('|') + '#' + (spec.landmark ? spec.landmark.kind : '-');
    if (!sig.has(key)) sig.set(key, []);
    sig.get(key).push(z);
  }
  const clashes = [...sig.values()].filter((v) => v.length > 1);
  ok(clashes.length === 0, `no two zones share a vocabulary${clashes.length ? ' (' + clashes.map((c) => c.join('=')).join(', ') + ')' : ''}`);
}

// ── 8b. NO ROW IS DEAD — every authored row has somewhere to put its pieces ─────────────
// The failure mode section 8 cannot see. A row is (kind, class), and a class a zone does not
// HAVE makes the row a comment: it adds nothing to the budget, draws no tile into its pool and
// places nothing at any seed. Four shipped that way — the Underbough's and the Canopy's
// `vinehang/brink` in zones with zero `brink` cells, and the Glade's `sapling/verge` and
// `tussock/verge` in a zone with no worn route — and every one of them was named in its own
// table as a signature row or as "the only long grass in the zone". So the tables described
// frames the game was not drawing, and nothing caught it for the same reason nothing caught the
// open-sky crest rows before: a dressing record carries its KIND but not the CLASS that aimed
// it, so a kind alive on one row and dead on another is invisible from outside the module.
//
// decor.js's `ctx.rowReport` hook answers it from the inside, where `eligible(ki)` already is
// the exact question. Measured across FIVE seeds, because "this zone has no brink" is a claim
// about the table and the generator, not about one roll of the dice.
{
  const SEEDS = [SEED, 1, 7, 12345, 99991];
  const dead = [];
  for (const z of ZONES) {
    if (!dressingFor(z)) continue;
    const best = new Map(); // ki -> the most generous pool this row was ever offered
    for (const s of SEEDS) {
      const d = generateZone(z, s);
      const pondCells = new Set();
      const pp = d.pois && d.pois.pond;
      // `shore` is computed against the pond footprint, so a probe that passes none reads every
      // waterline row as dead. That is exactly how the Meadow's and the Glade's reed rows hid.
      if (pp) for (const [px, py] of pondFootprint(d, pp).tiles) pondCells.add(py * d.W + px);
      const rowReport = [];
      extractDressing(d, z, { patchAt: groundPatch, trailCells: trailTiles(d), pondCells, rowReport });
      for (const r of rowReport) {
        const cur = best.get(r.ki);
        if (!cur || r.eligible > cur.eligible) best.set(r.ki, r);
      }
    }
    for (const r of best.values()) if (!r.eligible) dead.push(`${z} ${r.kind}/${r.cls}`);
  }
  ok(dead.length === 0,
    `every authored dressing row has a pool to draw from — no row is a comment${dead.length ? ' (dead: ' + dead.join(', ') + ')' : ''}`);
}

const FLOOR_MATS = (await import('../shared/materials.js')).FLOOR_MATERIALS;
const floorKeyOf = (id) => { const m = FLOOR_MATS.find((f) => f.id === id); return m ? m.key : ''; };

function surfaceOfTile(d, tx, ty, pondCells) {
  const { heightAt } = geom;
  const i = ty * d.W + tx;
  if (!hasFloorGeometry(d, tx, ty)) {
    if (bridgeAt(d, tx, ty) >= 0) return 'timber';
    let touches = false, minH = Infinity;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        if (!hasFloorGeometry(d, tx + dx, ty + dy)) continue;
        touches = true;
        minH = Math.min(minH, heightAt(d, tx + dx, ty + dy));
      }
    }
    if (!touches) return 'none';
    return minH > WALL_TOP ? 'face' : 'crest';
  }
  if (bridgeAt(d, tx, ty) >= 0) return 'timber';
  const def = tileTypeAt(d, tx, ty);
  if (def && def.key === 'water') return 'water';
  if (pondCells && pondCells.has(i)) return 'water';
  const styleId = (d.floorStyle && d.floorStyle[i]) || 0;
  const key = styleId ? floorKeyOf(styleId) : '';
  if (key === 'bark') return 'bark';
  if (key === 'amber') return 'timber';
  const h = heightAt(d, tx, ty);
  if (!def && !styleId && h > 0.4) return 'timber';   // world.js's own plank branch
  return h > 0.4 ? 'ledge' : 'ground';
}

// What the owner asked for, restated as two sets rather than as a table lookup — so the
// assertion is a statement about the ART, not a re-read of the implementation's own config.
//   • ground cover never stands on man-made timber, and never on a vertical wall face
//   • the only things allowed on a wall FACE are the kinds whose whole design is "attached to
//     something upright" (a hanging curtain, a bracket fungus, a slung egg sac) plus the two
//     mineral kinds that genuinely lodge on a shelf halfway down a cliff
const GROUND_COVER = new Set(['tussock', 'mosspatch', 'fern', 'reeds', 'bramble']);
const FACE_LEGAL = new Set(['vinehang', 'shelffungus', 'webveil', 'rubble', 'slabshard']);

{
  let onTimber = 0, onFace = 0, onWater = 0, timberZones = [], faceZones = [];
  for (const z of ZONES) {
    const d = dungeons.get(z);
    if (!dressingFor(z)) continue;
    const recs = dress(z, d);
    let t = 0, f = 0;
    for (const r of recs) {
      const s = surfaceOfTile(d, r.tx, r.ty, null);
      if (s === 'water') onWater++;
      if (GROUND_COVER.has(r.kind) && s === 'timber') { onTimber++; t++; }
      if (s === 'face' && !FACE_LEGAL.has(r.kind)) { onFace++; f++; }
    }
    if (t) timberZones.push(`${z}:${t}`);
    if (f) faceZones.push(`${z}:${f}`);
  }
  ok(onTimber === 0,
    `no grass, moss, fern, reed or bramble grows on man-made plank decking (${onTimber} found${timberZones.length ? ' — ' + timberZones.join(' ') : ''})`);
  ok(onFace === 0,
    `nothing but the cling/scree set stands on a wall block that is BELOW the terrain it abuts (${onFace} found${faceZones.length ? ' — ' + faceZones.join(' ') : ''})`);
  ok(onWater === 0, `nothing is planted in standing water (${onWater} found)`);
}

// ── THE TABLE ITSELF ───────────────────────────────────────────────────────────────────
// Requirement 1 of the pass: ONE classification helper, and no prop type that bypasses it.
table: {
  const decor = await import('../public/js/decor.js');
  const { PLACEMENT_RULES, placementSurface, placementRule, SURFACE_BIT, SURFACES, PEDESTAL_REACH } = decor;
  ok(!!PLACEMENT_RULES && !!placementSurface, 'decor.js exports a placement rule table and one classification helper');
  if (!PLACEMENT_RULES || !placementSurface) break table; // nothing further is expressible

  // Every kind any vocabulary actually names — scatter rows AND landmarks — has a deliberate
  // row. The fallback exists so a new kind degrades safely, not so a kind can skip the table.
  const named = new Set();
  for (const z of ZONES) {
    const spec = dressingFor(z);
    if (!spec) continue;
    for (const k of spec.kinds) named.add(k.kind);
    if (spec.landmark) named.add(spec.landmark.kind);
  }
  const missing = [...named].filter((k) => !PLACEMENT_RULES[k]).sort();
  ok(missing.length === 0, `every one of the ${named.size} kinds the vocabularies place has an explicit rule${missing.length ? ' (missing: ' + missing.join(', ') + ')' : ''}`);
  const badSpread = Object.entries(PLACEMENT_RULES).filter(([, r]) => !(r.spread > 0) || !(r.on > 0));
  ok(badSpread.length === 0, 'every rule declares a positive footprint and at least one legal surface');

  // ── THE THREE PINS FROM THE REPORT ───────────────────────────────────────────────────
  // A hand-built 7×7 dungeon with one of each surface, so the three calls the owner made are
  // asserted directly rather than inferred from a shipping zone that happens to contain them.
  //   (2,3) natural ground        (4,3) a natural ledge top    (2,5) an untyped elevated cell,
  //   which world.js paints as plank decking                   (5,1) a wall block whose only
  //   neighbour is floor at h = 6, i.e. a stub against a cliff — a vertical WALL FACE.
  const W = 7, H = 7;
  const d = {
    W, H, tiles: new Uint8Array(W * H), heights: new Float32Array(W * H),
    bridges: new Float32Array(W * H).fill(-1), spawn: { tx: 0, ty: 0 }, exits: [], pois: {}, props: [],
    floorStyle: new Uint8Array(W * H),
  };
  const put = (tx, ty, h, style = 0) => { d.tiles[ty * W + tx] = 1; d.heights[ty * W + tx] = h; d.floorStyle[ty * W + tx] = style; };
  put(2, 3, 0);                       // natural ground
  put(3, 3, 0);
  put(4, 3, 2.0, 3);                  // a natural LEDGE top (floorStyle 3 = stone)
  put(2, 5, 2.0);                     // elevated, untyped, unstyled → world.js draws PLANKS
  put(5, 2, 6.0); put(6, 2, 6.0);     // a high deck…
  // …so (5,1) is floorless, touches only floor at h = 6, and its 2.9-unit block top is a
  // shelf partway up that cliff.
  const S = SURFACE_BIT;
  const nameOf = (bit) => SURFACES[Math.log2(bit)] || 'none';
  const at = (tx, ty) => placementSurface(d, tx, ty, { floorKey: floorKeyOf });
  ok(at(2, 3) === S.ground, `a plain ground cell classifies as ground (got ${nameOf(at(2, 3))})`);
  ok(at(4, 3) === S.ledge, `a natural elevated cell classifies as a ledge top (got ${nameOf(at(4, 3))})`);
  ok(at(2, 5) === S.timber, `an untyped elevated cell — what world.js paints as plank decking — classifies as timber (got ${nameOf(at(2, 5))})`);
  ok(at(5, 1) === S.face, `a wall block standing below the deck it abuts classifies as a wall face (got ${nameOf(at(5, 1))})`);

  const may = (kind, tx, ty) => !!(placementRule(kind).on & at(tx, ty));
  // The report, pin by pin.
  ok(!may('mosspatch', 5, 1), 'REJECTED: a moss cushion — the "lilypad" of the report — on a vertical wall face');
  ok(!may('tussock', 5, 1), 'REJECTED: grass on a vertical wall face');
  ok(may('tussock', 4, 3), 'ALLOWED: grass on a natural ledge top — the spillover the owner asked to keep');
  ok(may('mosspatch', 4, 3), 'ALLOWED: moss on a natural ledge top');
  ok(!may('tussock', 2, 5), 'REJECTED: grass on a man-made wood deck');
  ok(!may('mosspatch', 2, 5), 'REJECTED: a moss cushion on a man-made wood deck');
  ok(may('cratestack', 2, 5), 'ALLOWED: a crate stack on a man-made wood deck — a deck is for standing things on');
  ok(may('vinehang', 5, 1), 'ALLOWED: a curtain of vines down a wall face — the one thing that reads RIGHT there');
  ok(may('shelffungus', 5, 1), 'ALLOWED: a bracket fungus on a wall face');
  ok(!may('reeds', 4, 3), 'REJECTED: reeds anywhere but the waterline');
  // ONE thing floats, and it is the lily pad. This assertion used to read `floaters.length === 0`
  // ("the game has no floating prop"), which was true and was also the reason the Meadow's pond
  // — the feature its own dressing table calls "the zone" — could only ever be a bare hole in
  // the grass. The declutter pass gives the pond reeds on its bank (see decor.js pondBasin) and
  // pads on its water, so the floor is RE-BASED rather than deleted: it is now the stricter
  // claim, because it names the one kind allowed to float instead of counting to zero. Any
  // second kind that reaches for `water` fails here and has to argue for itself.
  const floaters = Object.entries(PLACEMENT_RULES).filter(([, r]) => r.on & S.water).map(([k]) => k).sort();
  ok(floaters.length === 1 && floaters[0] === 'lilypad',
    `exactly one kind claims open water, and it is the lily pad (${floaters.join(', ') || 'none'})`);
  ok(!may('lilypad', 0, 3) && !may('lilypad', 2, 5) && !may('lilypad', 4, 3),
    'REJECTED: a lily pad on ground, on a deck or on a ledge — it floats or it does not exist');

  // ── PEDESTAL FIT ─────────────────────────────────────────────────────────────────────
  // A wall block is exactly one tile wide. A piece drawn wider than its top face has its body
  // hanging in the air beside a vertical rock — which is the second half of what the owner
  // photographed, and it is a GEOMETRY question, separate from whether the surface is legal.
  let overhang = 0, worst = 0, pedestals = 0;
  for (const z of ZONES) {
    const dd = dungeons.get(z);
    if (!dressingFor(z)) continue;
    const spec = dressingFor(z);
    const overKinds = new Set(spec.kinds.filter((k) => k.over).map((k) => k.kind));
    for (const r of dress(z, dd)) {
      if (r.y !== CREST_Y) continue;
      pedestals++;
      if (overKinds.has(r.kind)) continue; // designed to hang off the lip; overhang is the point
      const reach = placementRule(r.kind).spread * r.scale
        + Math.max(Math.abs(r.x - (r.tx + 0.5) * 2), Math.abs(r.z - (r.ty + 0.5) * 2));
      if (reach > worst) worst = reach;
      if (reach > PEDESTAL_REACH + 1e-9) overhang++;
    }
  }
  ok(pedestals > 200, `wall tops are still dressed at scale after the filter (${pedestals} pieces)`);
  ok(overhang === 0, `no wall-top piece reaches past ${PEDESTAL_REACH} units from its block centre (worst ${worst.toFixed(2)}, ${overhang} over)`);
}

// ── 5. TERRAIN MATERIALS: A NATURAL RISE CARRIES A MATERIAL TAG ────────────────────────
// The other half of the surface filter above, and the half that lives in the TERRAIN rather
// than in the placement code.
//
// world.js's floor pass has exactly one fallback with teeth: a floor cell that clears
// h = 0.4 carrying NEITHER a tile type NOR a floorStyle is painted in Great-Oak trunk timber
// WITH PLANK SEAMS. That is the right default for a built deck and a lie for a knoll — and
// the classifier above agrees with the screen ON PURPOSE, so an untagged natural rise is not
// merely mis-coloured: the prop pass treats it as sawn decking and (correctly, for what is
// drawn) refuses to grow anything living on it. Four zones shipped natural terrain with no
// material tag — the glade's walk-up knoll, the First Hollow's earthen shelf, the Firstbranch
// Overlook at the top of the Spiral, Crownreach's lookout knot — so those read as bare
// wooden platforms standing in open country.
//
// Two assertions, and the first is the one that keeps it fixed. The trap is SILENT, so it is
// pinned GLOBALLY rather than zone by zone: raise a floor tile anywhere in the game without
// saying what it is made of and this fails, naming the cell.
{
  const untagged = [];
  for (const z of ZONES) {
    const d = dungeons.get(z);
    const { W, H } = d;
    let n = 0, first = null;
    for (let ty = 0; ty < H; ty++) {
      for (let tx = 0; tx < W; tx++) {
        const i = ty * W + tx;
        if (d.tiles[i] !== 1) continue;
        if (!(d.heights[i] > 0.4)) continue;                     // below the plank fallback
        if (d.tileType && d.tileType[i]) continue;               // a tile type says what it is
        if (d.floorStyle && d.floorStyle[i]) continue;           // so does a floor style
        if (bridgeAt(d, tx, ty) >= 0) continue;                  // a deck IS timber; that is honest
        if (terrainOf(z)) continue;                                // raised land: world.js draws it as the zone's own ground on rock (cliffs.js)
        if (!n) first = `${tx},${ty}@${d.heights[i]}`;
        n++;
      }
    }
    if (n) untagged.push(`${z}: ${n} cell(s), first ${first}`);
  }
  ok(untagged.length === 0,
    `no zone raises a floor cell past 0.4 without saying what it is made of — an untagged rise is drawn as plank decking${untagged.length ? ' (' + untagged.join('; ') + ')' : ''}`);

  // And the four zones by name, so a future re-tag that silently flips a knoll to `amber`
  // (which IS built) or drops the tag again is caught as the ART regression it would be.
  // `min` is the size of the rise, so tagging one witness cell and losing the rest fails too.
  // the middle of every limb that stands clear of the ground (a cell another way or an amber knot has the say over is left out)
  const onWays = (z, k) => { const d = dungeons.get(z); return waysOf(d).lines.filter(({ way }) => way.k === k).map(({ line }) => line[line.length >> 1]).map((q) => [Math.round(q.x), Math.round(q.y), q.h]).filter(([x, y, h]) => h > 1 && Math.abs(d.heights[y * d.W + x] - h) < 0.6 && d.floorStyle[y * d.W + x] !== 9).map(([x, y]) => [x, y]); };
  ok(['elderwood3', 'elderwood4', 'elderwood5'].every((z) => onWays(z, 'limb').length >= 4), 'the witness cells below are real: at least four limbs a level');
  const RISES = {
    glade:       { surface: 'ledge', min: 170, why: 'the "gentle grassy knoll you can walk up"',   cells: [[22, 34], [21, 33], [22, 41]] },
    firsthollow: { surface: 'ledge', min: 35,  why: 'the tutorial\'s "raised earthen shelf"',      cells: [[37, 10], [40, 10], [42, 16]] },
    elderwood3:  { surface: 'bark',  min: 440, why: 'the Spiral\'s limbs, end to end', cells: onWays('elderwood3', 'limb') },
    // RE-SITED BY THE THREADED-TRUNK PASS, for the third consecutive time on this table and for
    // the same structural reason: a witness cell addressed in ABSOLUTE tile coordinates cannot
    // survive its zone being re-baked. Crownreach went from a flat plane to a 0 → 37 climb, and
    // the lookout knot moved with it — it used to sit at (50,22) at h=3, reachable by nothing
    // (its entry step was 1 → 3 against STEP_MAX 0.75), and it is now a real dead-end view at
    // (47,22) at h=27, up a ramp that goes the long way round to buy itself a legal grade.
    // Cells below: the knob's centre, its west lip, and its approach ramp.
    //
    // min 20 → 300, and the old number was toothless rather than merely stale: the whole tier
    // is elevated bark now (339 cells above 0.4 against the 20 it asked for), so dropping the
    // tag on the knob entirely would still have passed. 300 is ~90 % of the real figure, the
    // same slack elderwood3's entry runs on.
    elderwood4:  { surface: 'bark',  min: 300, why: 'Crownreach\'s limbs, end to end', cells: onWays('elderwood4', 'limb') },
    // ADDED. The Sunthrone had nothing to pin: its `heights` array was EMPTY, so not one cell in
    // it cleared the 0.4 plank-fallback line and the whole zone was invisible to this gate. It is
    // now a 55-unit bark spiral (768 cells above 0.4) winding in to the beacon deck, which makes
    // it the largest single expanse of tagged rise in the game and exactly the kind of thing that
    // should never be able to lose its material silently. Cells: the deck's west and east lips
    // and one mid-climb winding — the brazier dais at (34,31) is deliberately NOT among them, it
    // is amber (floorStyle 9) and pinning it here would fail the day it is correct.
    // (690 to 390: a limb is narrower than the deck it replaced. 435 cells today.)
    elderwood5:  { surface: 'bark',  min: 390, why: 'the Sunthrone\'s limbs and its broken top', cells: [...onWays('elderwood5', 'limb'), [30, 34], [38, 34], [34, 38]] },
  };
  for (const [z, r] of Object.entries(RISES)) {
    const d = dungeons.get(z);
    const bad = r.cells.filter(([tx, ty]) => surfaceOfTile(d, tx, ty, null) !== r.surface);
    ok(bad.length === 0,
      `${z}: ${r.why} reads as ${r.surface}, not decking${bad.length ? ' (wrong at ' + bad.map(([x, y]) => `${x},${y} = ${surfaceOfTile(d, x, y, null)}`).join(', ') + ')' : ''}`);
    let n = 0;
    for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
      if (d.heights[ty * d.W + tx] > 0.4 && surfaceOfTile(d, tx, ty, null) === r.surface) n++;
    }
    ok(n >= r.min, `${z}: the whole rise is tagged, not just a witness cell (${n} ${r.surface} cells above 0.4, want ≥ ${r.min})`);
  }

  // FLOOR MATERIAL IS COSMETIC. The tags above changed 294 cells across four zones, and the
  // one thing that must not have moved is where a body may stand. §3 proves the DRESSING pass
  // mutates nothing; this proves the same of the material channel — strip every floorStyle in
  // the game and the movement code cannot tell the difference.
  const { isWalkableWorld, topHeightAt, tileToWorld, resolveHeight } = geom;
  let swept = 0, drift = 0, firstDrift = '';
  for (const z of ZONES) {
    const d = dungeons.get(z);
    if (!d.floorStyle) continue;
    { const at = tileToWorld(d.spawn.tx, d.spawn.ty); resolveHeight(d, at.x, at.z, 0); }   // (works the boxes out)
    const bare = { ...d, floorStyle: new Uint8Array(d.W * d.H) };
    // (the solid boxes ride on the level as a hidden field a spread leaves behind; a log is no floor material)
    for (const k of ['__solids', '__built']) if (d[k] !== undefined) Object.defineProperty(bare, k, { value: d[k], enumerable: false });
    for (let ty = 0; ty < d.H; ty++) {
      for (let tx = 0; tx < d.W; tx++) {
        const { x, z: wz } = tileToWorld(tx, ty);
        swept++;
        if (isWalkableWorld(d, x, wz) !== isWalkableWorld(bare, x, wz)
          || topHeightAt(d, tx, ty) !== topHeightAt(bare, tx, ty)
          || resolveHeight(d, x, wz, 0) !== resolveHeight(bare, x, wz, 0)) {
          if (!drift) firstDrift = `${z} ${tx},${ty}`;
          drift++;
        }
      }
    }
  }
  ok(swept > 20000, `the cosmetic check swept every styled zone in the game (${swept} cells)`);
  ok(drift === 0, `stripping every floorStyle changes no walkability, standing height or landing height${drift ? ` (${drift} cells, first ${firstDrift})` : ''}`);
}

{
  // per-zone count committed by this branch (seed 810502026)
  const COMMITTED = {
    // ── fix/tree-collision PHASE 2 (the canopy lane) ─────────────────────────────────────
    // meadow 241 -> 199, bramblewood 311 -> 238, glade 125 -> 98. Not a decluttering pass and
    // not a loss of pieces: these three zones' TREES moved out of the dressing scatter and into
    // the level. 54 Meadow saplings, 61 Bramblewood snags with the 54 cave-edge thicket trees
    // world.js used to hash beside them, and 22 Glade saplings are now props planted by their
    // generators on tiles those generators paint non-walkable, so a squirrel leans on them
    // instead of standing inside them. They are drawn by the same builder with the same colours
    // and sizes, so the zones look as they did and carry MORE standing pieces than before, not
    // fewer: 54 props against 42 dressing pieces in the Meadow, 96 against 73, 22 against 27.
    // The rest of the drop is the classifier no longer dressing a solid tile: grass in the
    // middle of a trunk was always wrong and there are 196 more solid trunks now.
    boughmarket: 174, meadow: 199,
    // THE DECLUTTER PASS (W3). bramblewood 529 → 311: the moss cushion, the path grit and the
    // red caps were a third of the zone and all three are other zones' words, so they are gone
    // and the count they carried went to thorn and dead trunks — the two nouns this corridor
    // owns. Chosen, not measured: 4 kinds, 7 rows, ceiling 380.
    bramblewood: 183,
    cellar: 261,
    // THE DECLUTTER PASS (W3). warren 488 → 319. The critic remembered "three thorn-stars at
    // equal spacing" — (5,17), (5,21), (5,23), one column, one size — so the thicket row is cut
    // to a third and given a real ladder (1.0–2.1, spread 1.1 against §5.0 H4's 0.6 floor)
    // rather than deleted: §4.2 says "bramble, verge only", and this zone has 5297 walkable
    // tiles against 150 `verge` ones, so verge-only thorn is fifteen brambles in the whole
    // Tangled Warren. The moss carpet (120), the grit (37) and the red caps (19) are the
    // Meadow's, the Meadow's and the Cellar's and they go outright. Bone goes UP — 73 → 107,
    // and it is the only kind short enough (0.75 u) to stand inside the arrival ring's
    // height-graded apron, which is why cutting the borrowed rows would otherwise have left
    // the one frame every player sees bare. Chosen, not measured: 4 kinds, 8 rows, ceiling 330.
    warren: 319,
    // THE DECLUTTER PASS (W3). roots 356 → 212. The critic remembered "twin nested root arches"
    // — the arch REPEATED, which is the one thing a threshold must not be. Half of that was the
    // scatter (26 arches on 2 355 tiles) and half was `lmRootgate` itself, which was built as a
    // torus nested inside a torus; the scatter comes down to ten at 1.6–2.6 on the route's
    // shoulder and the landmark becomes ONE bigger arch with straight root braces. The red caps,
    // the mint glow, the grey grit and the moss cushion that made this room the Rotheart's twin
    // (221 of its 356 pieces, all four some other zone's word) leave outright.
    //
    // A first attempt at this row landed 137 and its render was EMPTIER AND NO BETTER, which is
    // the one outcome this pass calls a failure: three kinds spread over `verge` and `brink`
    // alone cannot dress 2 355 tiles. The fix is not more kinds, it is the surviving kind used
    // at two scale bands — big fern on the shoulder and the wall feet, a near-black fern mat on
    // the damp patch field — so the zone has a body and a mat without borrowing a noun. Chosen,
    // not measured: 3 kinds, 6 rows, ceiling 220.
    roots: 212,
    // THE DECLUTTER PASS (W3). canopy 234 → 155. "Nine tufts ringing the rim" was the critic's
    // memory of the one zone with sky under its floor, so the lawn goes: tussock/crest,
    // mosspatch/verge, mosspatch/moss and fern/crest were four rows of one green triangle at
    // ortho distance, and with the bracket fungus and the saplings they were 90 of the zone's
    // 234 pieces. What is left is what can only be up here — vine off the lip, vine over the
    // bough top, and the nest. Chosen, not measured: 3 kinds, 4 rows, ceiling 170.
    canopy: 155,
    // glade 315 -> 125 (W2 · declutter). The blind critic gave this zone 7/10 and 0 on exactly
    // one axis — "fourteen identical bushes tiling the left half" — so the edit is narrow by
    // decision: those are `mosspatch`, the cushion §5.3 retires game-wide, and thirteen of them
    // stood in the arrival frame. Out with it go the path grit, the crest ferns, the crest
    // tufts and the stump (§5.2 gives cut wood to the Drey), taking 7 kinds to 3 and 10
    // authored inks to 4. The lawn is then MOWN rather than merely thinned: the open, moss and
    // edge rows drop to 0.60–1.20 scale — no tuft drawn over 1.4 u, so nothing on the lawn can
    // hide a mob — and to a fifth of their caps, while the groomed verge keeps full strength
    // because the shoulder of the walked line is where a garden's grass should be long. What
    // the cut buys: the trellis at 1.2× (the largest that stays whole from the arrival vantage
    // — it is a wide rail, 8.5 of 10.4 half-widths off centre, and 1.7× hangs off the edge)
    // and twelve real reeds on the koi pond's bank, which
    // `shore` had never reached. 17 pieces in the arrival frame, four of them over 1.4 u,
    // grass gathered at nnCV 0.57 instead of tiled.
    summithold: 124,
    // summithold 0 -> 124 (W2 · declutter) — the one row in this table that goes UP, and the
    // only zone in ZONE_DEFS that had no `DRESSING` key at all: `extractDressing` returned []
    // and the endgame hub's establishing frame was an olive checkerboard with a beam in it.
    // Not "measured": 124 is 5 pieces per hundred walkable tiles, the sparsest table in the
    // file, because the zone's element is WIND and a streamer only reads as wind where nothing
    // else moves. 28 streamers all leaning the same authored way (16 along the rootway verge,
    // 12 in the open), the wind mast as the landmark at 1.6×, and barrels, crates and banner
    // poles against the rail for the hold. 4 kinds, 4 inks, 9 pieces in the arrival frame
    // against the plan's ceiling of 14, six of them taller than 1.4 u.
    // boughmarket 324 -> 174 (W2 · declutter). By decision: `urnpair` is gone because §5.2 gives
    // the urn to the Oak's heart and §5.0 H2 rejects its 0xa8683c outright — that is the
    // squirrel's own fur value at the squirrel's own size; `planks` is gone because §5.3 retires
    // plank piles from `open` game-wide; `mosspatch` is gone with the cushion. The four `open`
    // stores rows that put crates and sacks IN the aisle drop to a third and keep only what the
    // clump field gathers into stalls. What the cut pays for is the aisle the round-2 comment
    // claimed and never used: the worn route is one tile wide with a verge on both sides, so
    // the shoulder gets a MIXED four rows (crate, barrel, sack, and the lantern string spanning
    // the route on `across`) instead of one glyph repeated down a corridor. 6 kinds, 5 inks,
    // sacks re-inked cream, 15 pieces in the arrival frame — down from 25 — and no kind more
    // than 5× in it.
    // meadow 534 -> 241 (W2 · declutter). Not "measured": the moss cushion (98), the path grit
    // (55), the stump row (14) and every crest row (89) are GONE by decision — §5.3 retires the
    // cushion game-wide, scree does not belong on grass, the Drey owns cut wood, and beading
    // each copse crown with a tuft is the picket fence the vine comb was cured of — and the
    // lawn is mown 319 -> 118. What was saved is re-spent twice over: on the pond the table has
    // always called this zone's signature and never dressed (13 reeds on the bank the shore fix
    // exposes — it placed ZERO before — and 9 lily pads on the water), and on the ARRIVAL,
    // where saplings and fallen logs move off `open` onto the `verge` and the copse-foot `edge`
    // so the walk line is flanked instead of the field being speckled. That last move is the
    // number's other half: 3 % of this map is in the establishing frame, so an even scatter
    // spends 97 % of itself where nobody stands, and the cut would have taken the frame from 20
    // pieces to 6. It ends at 12 — inside the 10–24 field band — with 5 kinds, 5 inks, 6 tall
    // pieces plus the beacon, and no kind appearing more than 5× in it.
    glade: 98,
    roost: 14,
    oakheart: 9,
    // THE DECLUTTER PASS · drey 614 → 293. Not a density edit — 614 over 3,732 tiles is
    // mid-table and the arrival frame carried eight pieces. It is an IDENTITY edit: the town
    // green's whole vocabulary (tussock, moss cushion, path grit, fern) was the Meadow's and
    // the Glade's in slightly different greens, so the one groomed place in the game read as
    // "the green zone you came from, with a boardwalk". The cushion, the grit and the fern go
    // out — 231 pieces, every one of them shared — and the SAPLING and the STUMP become the
    // Drey's alone: a planted tree and a felled one, which between them are the only two props
    // in the catalogue that can only mean husbandry. The verge row is untouched; it is the
    // whole idea of the zone and it was already right.
    // TREEHOUSE DREY re-baseline, 293 -> 299 (*measured* on the rebuilt bake). The town went
    // from a 3,724 tile floor to a 6,204 tile one, and the scatter moved by six pieces: the
    // density rules are per surface and the Drey's budget of 340 was already the binding cap,
    // so a 67 percent bigger floor spreads the same handful of props rather than multiplying
    // them. Re-measured once here, as the plan's R10 asks; the band above is what absorbs the
    // art pass if somebody later decides the bigger town wants a bigger budget.
    drey: 299,
    // THE DECLUTTER PASS · firsthollow 145 → 71. Six kinds → two, and the reason is the
    // tutorial's own brief: this is the zone whose distinctness is BARE GROUND, and it was
    // carrying the moss cushion, the fern, the grit and the red caps — four glyphs that four
    // other green zones also carry — over a 575-tile map, in the one frame where a new player
    // is learning which shapes are worth clicking. What is left is grass (four rows, four
    // sizes, one on the worn line) and three fallen logs, against a den mouth that is now
    // authored: a broadleaf at 1.45 and a log either side of the way out.
    firsthollow: 71,
    // THE THREADED-TRUNK PASS moves scarp: 161 → 68, and unlike the elderwood rows above this
    // one has TWO causes, both of them consequences rather than dressing decisions:
    //   • the cliff stopped being flat, and the switchback legs are narrow stone ledges — 592
    //     walkable tiles → 450, and the scatter is proportional to surface;
    //   • the Scarp joined world.js's ELDERWOOD_OPEN_SKY, so it no longer emits a wall ring,
    //     so its wall CRESTS are no longer surfaces and nothing is scattered onto them. That is
    //     the point of the change, not a side effect: a crest that is not drawn cannot hold a
    //     prop, and a prop on one hangs in mid-air over a forty-two unit drop.
    // 68 makes the Scarp the sparsest zone in the game, which is a live question for the
    // elderwood pruning follow-up — and one that may want to ADD rather than cut.
    // THE DECLUTTER PASS (W3). hollowdeep 284 → 144. The critic remembered "a dozen moss blobs"
    // in the zone whose subject is a CHASM, which is the whole diagnosis: mosspatch, glowcap
    // and fern were 74 pieces of borrowed green carrying a frame made of stone. They go, and so
    // do the slab shards — not for count but because §4.2 gives cut masonry to the Stonebough
    // Crossing as its exclusive noun. What is left is the cairn, moved off `open` (a stack of
    // stones in the middle of a floor is scenery) onto `brink` and `verge` at nearly twice the
    // size, which is what a cairn has always meant: a marker, at the edge, on the way. Landing
    // 144 against a 190 ceiling is a consequence of that move — this zone has 2 117 `open`
    // tiles and only 177 `brink` — and the render is the check: the arrival frame keeps its
    // walk line, its ring and three sizes of cairn on the rim. Chosen, not measured: 3 kinds,
    // 5 rows.
    hollowdeep: 144,
    // THE DECLUTTER PASS (W3). rotheart 348 → 241, KINDS ONLY: the root arch (the Hollowed
    // Roots' word, one room away) and the last moss cushion leave, and nothing else does. The
    // zone scored 9/10 on the pass's rubric and its identity was bought by re-spending, so the
    // budget it frees goes back into the amber — glowcap tops out at 2.0 now, so the floor
    // light has lamps in it and not only sparks. Chosen, not measured: 3 kinds, 6 rows.
    rotheart: 232,
    // THE DECLUTTER PASS (W3). sunlessroot 337 → 204, and §4.2 marks this one "kinds only":
    // §4.3 calls it the best frame in the game, so nothing here is recomposed, it is cleared of
    // four vocabularies that belong to other rooms. The purple caps are the Cellar's glyph in a
    // cold ink, the moss cushion is retired game-wide, the grit is a near-invisible dark lump
    // in a dark zone (silhouette cost, no read) and the root arch is the Hollowed Roots' one
    // exclusive noun — 177 of the 337 pieces, none of them this zone's word. What is left is
    // about water and light: the shard, the cyan cap, the reed on the lake rim. The `reeds` row
    // is still short (9, not ~40) because `shore` is computed against pondCells rather than the
    // carved basin — W2's fix, §6.4 gate 4 — and this number moves up when that lands.
    // Chosen, not measured: 3 kinds, 5 rows, ceiling 230.
    sunlessroot: 204,
    // THE DECLUTTER PASS · stonebough 95 → 45. The zone was 58 pieces of grey grit out of 95,
    // over four classes, in the ground's own value — the "same grey rock in all three terraces"
    // complaint the terrace-family comment two paragraphs above it was written to end. Six kinds
    // → the one noun the Crossing's own name gives it: shed masonry, in three size bands, plus
    // a single verge row of grit as the walked line's shoulder. The cairn goes to zero (nobody
    // is up here to stack one), the moss cushion off bare stone, the hoodoo back to the Scarp
    // and the hanging vine back to the Canopy. lmKeystone pulled from near 5 to near 4 so the
    // drum is whole in the arrival frame instead of cropped at its edge.
    stonebough: 45,
    scarp: 50,
    // THE DECLUTTER PASS · aerie 102 → 51. Thirty-eight bone piles is bone used as TEXTURE,
    // and a texture made of one skull and four ribs is a glyph you read once and then count —
    // the critic's "one skeleton glyph times seven". A kill floor is ONE place where something
    // was eaten, so the bone gathers to eleven at three sizes plus a few along the walked line,
    // the twenty-four grey scree pieces that were competing with it in the same value band go
    // back to the Scarp, and what the bone stops saying the FEATHER says instead: thirty-three
    // moulted vanes at the wall feet, on the mesa tops and drifting across the plateau, in the
    // bone's own ink so the merge gains no bucket and at 0.35 u drawn so they occlude nothing.
    // The nests keep their mesa tops but under CREST_MAX_SCALE, where their sizes still vary.
    aerie: 51,
    'depths:12': 70,
    elderwood1: 111,
    // The Underbough: the mushroom FIELD becomes the one mushroom. 66 clusters → 12 at three
    // sizes at its foot, the moss/grit/vine/glowcap the tier shared with four others go, and
    // the spore tower is replaced by `lmGreatcap` — a 4.4 u cap you walk under. 104 → 41.
    elderwood2: 41,
    // The Spiral: SEVEN of thirteen rows were placing nothing. Yggdrasil put this tier into
    // OPEN_SKY_ZONES, so it has neither a crest to stand on nor a face to cling to, and every
    // `crest`/`edge` row went dead with the wall ring — including the one carrying a W-Q4 note
    // about scree lodging on face stubs, which describes terrain the zone no longer has. 166
    // came out of five rows. What the Spiral IS now is a bark ramp round the bole with sky on
    // the outside, so it gets two kinds, both on the lip: the vine curtain hanging into the
    // open air, and bracket fungus on the lip's own bark. 167 -> 110.
    elderwood3: 110,
    // Crownreach: eight orange caps strung round the lip at near-even spacing, plus four more
    // dead OPEN_SKY rows. Two kinds now, and the signature is carried by SIZE because the BELL
    // CANNOT LAND — see the note in decor.js: of 352 tiles within Chebyshev 2-9 of the spawn,
    // 312 have no floor, and all 40 that do are worn route, exit apron, spawn keep-out or fail
    // the perch test. Zero legal tiles for a landmark of any kind. 82 -> 50.
    elderwood4: 68,
    elderwood5: 142,
  };
  const BAND = 0.12;
  const drift = [];
  for (const z of ZONES) {
    const want = COMMITTED[z];
    if (want == null) continue;
    const n = dress(z, dungeons.get(z)).length;
    if (n < Math.floor(want * (1 - BAND)) || n > Math.ceil(want * (1 + BAND))) drift.push(`${z} ${n}≠${want}`);
  }
  ok(drift.length === 0, `every zone lands within ±${BAND * 100} % of its committed dressing density${drift.length ? ' (' + drift.join(', ') + ')' : ''}`);

  // …and the pass did what it said it did. The owner asked for roughly half, across almost
  // every zone; this asserts the headline rather than trusting the per-zone table above to
  // add up. The elderwoods are excluded because they are explicitly not part of this pass.
  const LOOP2 = {
    drey: 1324, boughmarket: 738, oakheart: 138, roost: 119, meadow: 1133, bramblewood: 1157,
    cellar: 862, warren: 1140, roots: 773, canopy: 504, glade: 713, firsthollow: 319,
    hollowdeep: 636, rotheart: 714, sunlessroot: 766, stonebough: 198, scarp: 343,
    aerie: 188, 'depths:12': 269,
  };
  let was = 0, now = 0, everyZoneDown = 0, n19 = 0;
  for (const z of Object.keys(LOOP2)) {
    const n = dress(z, dungeons.get(z)).length;
    was += LOOP2[z]; now += n; n19++;
    if (n < LOOP2[z] * 0.75) everyZoneDown++; // each zone individually down by at least a quarter
  }
  const cut = 1 - now / was;
  // THE DECLUTTER PASS moves this window, exactly as the plan says it must (§6.4: "its LOOP2
  // denominator stays, the numerator falls further and the window 0.42–0.62 must be moved to
  // 0.62–0.80 in the same commit that first breaks it"). The denominator is loop 2's shipped
  // count and does not move — that is the whole point of the assertion — and the declutter
  // pass is a SECOND cut on top of the pruning pass, so the headline is now the two of them
  // together. Moved here, in W3's warren commit, because that is the commit that first crossed
  // 0.62 (63.0 %); the number keeps climbing as the other lanes land, which is why the new
  // ceiling is 0.80 rather than something tight.
  ok(cut > 0.62 && cut < 0.80, `the pruning + declutter passes took two thirds of the props out of the game (${(cut * 100).toFixed(1)} % across ${n19} zones, ${was} → ${now})`);
  ok(everyZoneDown === n19, `and it is not one zone carrying the average: all ${n19} came down by at least a quarter (${everyZoneDown})`);
}

{
  const RING_APRON = 3, RING_LIMIT = 0.95;
  let checked = 0, intrusions = 0, worst = null;
  for (const z of ZONES) {
    const d = dungeons.get(z);
    if (!dressingFor(z)) continue;
    const rings = [[d.spawn.tx, d.spawn.ty], ...(d.exits || []).map((e) => [e.tx, e.ty])];
    for (const r of dress(z, d)) {
      if (r.y === CREST_Y) continue; // a wall block is a 3 m occluder already; see the comment in decor.js
      const h = placementRule(r.kind).h * (r.scale || 1);
      for (const [ax, ay] of rings) {
        const dist = Math.max(Math.abs(r.tx - ax), Math.abs(r.ty - ay));
        if (dist > RING_APRON) continue;
        checked++;
        const limit = RING_LIMIT * (1 + dist * 0.9);
        if (h > limit + 1e-9) {
          intrusions++;
          if (!worst || h - limit > worst.over) worst = { z, kind: r.kind, dist, h, limit, over: h - limit };
        }
      }
    }
  }
  ok(checked > 200, `the apron is actually exercised — ${checked} piece/ring pairs inside it across the game`);
  ok(intrusions === 0,
    `nothing tall enough to occlude a portal ring, its beam or the spawn ring stands inside the apron${worst ? ` (worst: ${worst.z} ${worst.kind} ${worst.h.toFixed(2)}u at ${worst.dist} tiles, limit ${worst.limit.toFixed(2)})` : ''}`);
}

// ── W-Q5 · TALL SEPARATION — tall bodies read as bodies, not as a hedge ────────────────
// The other half of the readability gate. Two pieces above player height on neighbouring tiles
// are not two silhouettes, they are one wall — which is what turned the Boughmarket into a
// field of brown boxes a player could not be picked out of. Ground cover is deliberately
// exempt: a continuous low mat against discrete tall bodies is the contrast that reads as
// composed, so this asserts a rule about tall pieces only.
{
  const TALL_H = 1.4;
  let tallTotal = 0, adjacent = 0, worstZone = null;
  for (const z of ZONES) {
    const d = dungeons.get(z);
    if (!dressingFor(z)) continue;
    const occupied = new Set();
    let zoneAdj = 0;
    for (const r of dress(z, d)) {
      if (r.y === CREST_Y) continue; // wall tops are one-tile islands with a drop all round
      if (placementRule(r.kind).h * (r.scale || 1) <= TALL_H) continue;
      tallTotal++;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          if (occupied.has((r.ty + dy) * d.W + (r.tx + dx))) { zoneAdj++; dy = dx = 2; break; }
        }
      }
      occupied.add(r.ty * d.W + r.tx);
    }
    adjacent += zoneAdj;
    if (zoneAdj && (!worstZone || zoneAdj > worstZone.n)) worstZone = { z, n: zoneAdj };
  }
  ok(tallTotal > 150, `the rule has something to bite on — ${tallTotal} pieces stand above ${TALL_H} units`);
  ok(adjacent === 0,
    `no two of them are placed on neighbouring tiles${worstZone ? ` (worst ${worstZone.z}: ${worstZone.n})` : ''}`);
}

// ── W-Q5 · EVERY RULE DECLARES A MEASURED HEIGHT ───────────────────────────────────────
// `h` is what both gates above ask about, so a kind added without one would silently opt out
// of the readability contract rather than fail loudly.
{
  const noH = Object.entries(PLACEMENT_RULES).filter(([, r]) => !(r.h >= 0)).map(([k]) => k);
  ok(noH.length === 0, `every placement rule declares a drawn height${noH.length ? ' (missing: ' + noH.join(', ') + ')' : ''}`);
}

// ── DECLUTTER H1 · THE THRESHOLD RING IS WHOLE, ON SOLID GROUND, AND IN SIGHT ──────────
// The blind critic's single most repeated cross-cutting finding was "no ring" / "the ring is
// clipped" / "the beam ends in mid-air" — five arrival frames with no ring at all and three
// more with half a ring. All eight were geometry, and none of them could be caught by anything
// in this file, because every gate above asks about DRESSING and the portal ring is drawn by
// world.js out of the level's own `exits`. A prop-free zone can still fail to show a door.
//
// So this reproduces what `buildZoneMeshes` actually draws (world.js:2706+) and ray-marches
// from thirteen points on the drawn ring toward the gameplay camera:
//
//   • THE RING FITS ITS OWN TILE. A tile is TILE = 2 units across, so a ring may reach 1.0 u
//     from the tile centre and no further. The shipped key ring reached 1.46 and hung half a
//     unit into four neighbouring tiles — over a void on the Aerie's plateau edge, under the
//     next band's drawn step in the Rotheart. PORTAL_FOOT below is the scale world.js applies;
//     if someone raises a radius past the half-tile, this fails before a render does.
//   • THE RING STANDS ON DRAWN GROUND. Every sample point's tile must have floor geometry or a
//     bridge — never open void, never a wall cap.
//   • THE RING IS IN SIGHT. The gameplay camera is FIXED (yaw π/4 at (+x,+z), pitch
//     asin(28/44) — main.js's rig, reproduced by scripts/artshots.mjs), so "camera-ward" is a
//     constant direction in tile space and occlusion is decidable without a renderer. A wall
//     block draws to WALL_TOP = 2.9 u, which at this pitch hides 3.5 u — nearly two tiles — of
//     the ground behind it, and that is what buried five of the critic's frames.
//
// KNOWN_OCCLUDED is a RATCHET, not an amnesty. It names every exit whose ring the shipped tree
// still cannot show, with the count of clipped samples and why; the gate fails if any zone gets
// worse or if a zone not on the list clips at all. Shrinking it is the work; growing it is a
// regression. On origin/main @ 66c87ba this list had fourteen entries — the eight the critic
// found plus six nobody had looked at.
{
  // world.js:2706+ — READ OUT OF THE SOURCE, not restated. A gate that hard-copies the radius
  // it is checking cannot fail when someone changes the radius, which is the only failure it
  // exists for; test/terrainholes.mjs pins OPEN_SKY_ZONES by regex for exactly this reason.
  const WORLD_SRC = fs.readFileSync(new URL('../public/js/world.js', import.meta.url), 'utf8');
  const footM = WORLD_SRC.match(/const PORTAL_FOOT = ([0-9.]+);/);
  const keyM = WORLD_SRC.match(/new THREE\.RingGeometry\(\s*([0-9.]+) \* PORTAL_FOOT,\s*([0-9.]+) \* PORTAL_FOOT/);
  const liftM = WORLD_SRC.match(/const RING_LIFT_MAX = ([0-9.]+);/);
  ok(!!footM && !!keyM && !!liftM,
    'the portal ring still scales its ground footprint by PORTAL_FOOT (world.js buildZoneMeshes)');
  const PORTAL_FOOT = footM ? Number(footM[1]) : 1;
  const RING_OUTER = (keyM ? Number(keyM[2]) : 1.46) * PORTAL_FOOT;
  const RING_LIFT_MAX = liftM ? Number(liftM[1]) : 0.6;
  const RING_Y_OVER = 0.04;
  const CAM_YAW = Math.PI / 4, CAM_RADIUS = 44, CAM_PITCH = Math.asin(28 / CAM_RADIUS);
  const cp = Math.cos(CAM_PITCH);
  const V = { x: Math.sin(CAM_YAW) * cp, y: Math.sin(CAM_PITCH), z: Math.cos(CAM_YAW) * cp };

  // What the mesher draws on top of a cell: a wall block's cap, a floor's top layer, a bridge
  // deck — or nothing at all over open void.
  let sky = false;   // a zone in open sky draws no wall ring, so none of its empty cells can hide a door
  const drawnTop = (d, tx, ty) => {
    if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return null;
    if (hasFloorGeometry(d, tx, ty) || bridgeAt(d, tx, ty) >= 0) return topHeightAt(d, tx, ty);
    if (sky) return null;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
      if (hasFloorGeometry(d, tx + dx, ty + dy)) return WALL_TOP; // rendersAsWall (world.js:535)
    return null;
  };
  const ringY = (d, e) => {
    const h = e.elev !== undefined ? e.elev : topHeightAt(d, e.tx, e.ty);
    let hRing = h;
    for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nx = e.tx + ox, ny = e.ty + oy;
      if (!hasFloorGeometry(d, nx, ny) && bridgeAt(d, nx, ny) < 0) continue;
      const nh = topHeightAt(d, nx, ny);
      if (nh > hRing && nh - h <= RING_LIFT_MAX) hRing = nh;
    }
    return hRing + RING_Y_OVER;
  };
  const probe = (d, e) => {
    const w = tileToWorld(e.tx, e.ty), y = ringY(d, e);
    const pts = [{ x: w.x, z: w.z }];
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      pts.push({ x: w.x + Math.cos(a) * RING_OUTER, z: w.z + Math.sin(a) * RING_OUTER });
    }
    let overVoid = 0, hidden = 0, centreHidden = false;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const top = drawnTop(d, Math.floor(p.x / TILE), Math.floor(p.z / TILE));
      if (top === null) overVoid++;
      let blocked = false;
      for (let t = 0.35; t <= 14 && !blocked; t += 0.25) {
        const rx = p.x + V.x * t, ry = y + V.y * t, rz = p.z + V.z * t;
        const o = drawnTop(d, Math.floor(rx / TILE), Math.floor(rz / TILE));
        if (o !== null && o > ry + 1e-6) blocked = true;
      }
      if (blocked) { hidden++; if (i === 0) centreHidden = true; }
    }
    return { overVoid, hidden, centreHidden, samples: pts.length };
  };

  // zone → clipped samples still tolerated on its nearest exit, and why. Every one of these is
  // a WALL BLOCK camera-ward of the door — the one thing no radius and no lift can reach.
  const KNOWN_OCCLUDED = {
    // …grazed: a wall two tiles camera-ward clips the ring's far rim by 0.41 u. The ring reads;
    // the three samples are the arc furthest from the lens. Owner of the zone may move the tile.
    // NOW KEYED PER EXIT — `zone@tx,ty` — because this gate used to probe ONE door per zone
    // (the Chebyshev-nearest to the spawn) and let every other door in the game go unmeasured.
    // Six more clipped rings were hiding behind that, three of them buried outright, and the
    // ratchet cannot name a door it has no key for. Every entry below is a measured figure.
    'summithold@35,53': 3, 'bramblewood@3,24': 3, 'elderwood1@23,40': 3,
    'stonebough@48,20': 3, 'scarp@24,52': 3,
    // …the disputed one (§5.0 H1). CONFIRMED as a graze, not a step: ten of thirteen samples are
    // in sight and the clipped three are the far rim behind a wall two tiles out. Not a clip
    // across an ember-tile boundary, and not W4's to fix.
    'depths:18@25,32': 3,
    'boughmarket@30,65': 13, // centre hidden — the Boughmarket's far door, buried
    'depths:3@30,13': 13,    // centre hidden
    'depths:23@30,20': 13,   // centre hidden
    'canopy@54,16': 6,       // half the rim, behind a bough-top wall block
    'sunlessroot@64,50': 6,
    'drey@52,57': 13,
    'drey@72,49': 13, 'drey@55,48': 13,
  };

  const ZR = [...ZONES, 'depths:3', 'depths:8', 'depths:18', 'depths:23'];
  const dungeonOf = (z) => dungeons.get(z) || generateZone(z, SEED);
  let worse = [], voids = [], listed = 0, doors = 0;
  for (const z of ZR) {
    const d = dungeonOf(z); sky = ELDERWOOD_OPEN_SKY.has(z) || !!d.pois.hollow;   // (and inside a tree the near wall is not drawn: treeroom.js)
    // EVERY door, not the nearest one. A player walks through all of them, and the gate used to
    // sort the list by Chebyshev distance from the spawn and probe `exits[0]` — so a zone with
    // two doors had one of them measured and the other one had never been looked at by anything
    // in this suite. Six clipped rings were behind that, three with their centre buried.
    for (const e of d.exits || []) {
      doors++;
      const key = `${z}@${e.tx},${e.ty}`;
      const r = probe(d, e);
      const allowed = KNOWN_OCCLUDED[key] || 0;
      if (allowed) listed++;
      if (r.overVoid) voids.push(`${key} ${r.overVoid}/${r.samples}`);
      if (r.hidden > allowed) worse.push(`${key} ${r.hidden}/${r.samples} hidden (allowed ${allowed})`);
      if (!allowed && r.centreHidden) worse.push(`${key} ring centre hidden`);
    }
  }
  ok(RING_OUTER <= TILE / 2 + 1e-9,
    `the drawn portal ring fits inside its own tile — outer radius ${RING_OUTER.toFixed(2)} u against a ${(TILE / 2).toFixed(2)} u half-tile`);
  ok(voids.length === 0,
    `no portal ring hangs over a void or a wall cap${voids.length ? ' (' + voids.join(', ') + ')' : ''}`);
  ok(doors > 50, `every door in the game is probed, not just the nearest one per zone — ${doors} exits`);
  ok(listed === Object.keys(KNOWN_OCCLUDED).length,
    `the ratchet still describes the tree — all ${listed} known-occluded exits are present (of ${Object.keys(KNOWN_OCCLUDED).length} listed)`);
  ok(worse.length === 0,
    `every other arrival ring is whole and in sight from the gameplay camera${worse.length ? ' (' + worse.join('; ') + ')' : ''}`);
}

// ── THE LANDMARK IS IN THE FRAME, ON BOTH SCREEN AXES ──────────────────────────────────
// decor.js's Sunthrone row carries this as a ⚠ FINDING addressed to whoever came next, and this
// is it, measured. Its words: "§6.4.3's landmark test is 'within 5.5 tiles of the spawn', and
// that is NOT the same as 'on screen'. The rig is orthographic at yaw π/4, so a tile's screen
// height goes as (dx + dy) … The shipped crown sat at d = (−2, −4) — Chebyshev 4, gate PASSED —
// and only its stem was ever in the picture."
//
// That is what "one axis" costs. A Chebyshev radius asks max(|dx|, |dy|) and so treats the two
// TILE axes as interchangeable, but the screen does not: at yaw π/4 the two axes that matter are
// the diagonals, and they are not even scaled alike. Measured on the shipped tree, EVERY landmark
// in the game sits at Chebyshev 4 (the Aerie's at 5), so a 5.5-tile radius has never excluded one
// — while the screen-vertical figure reaches 6 tiles, which is off the top of the window.
//
// So this asks the question in SCREEN space, on both axes, and reads the rig out of the source
// rather than hard-copying it (the same reason the ring gate above parses PORTAL_FOOT: a gate
// that restates the number it checks cannot fail when someone changes that number):
//
//   screen-x = (dx − dy) · TILE/√2              the across axis, halved by the diagonal
//   screen-y = −(dx + dy) · TILE·sin(pitch)/√2  the up axis, flattened by the pitch as well
//   …and the piece's own height adds h·cos(pitch) to its TOP, which is the half that the
//   decor.js finding is actually about: a landmark is tall, and a tall thing at the top of the
//   frame loses its head rather than its footing.
//
// THE RESULT IS A RATCHET, not a pass. Nine of the twenty placed landmarks lose their tops at the
// resting zoom, so the list below is the finding rather than a set of exceptions waiting to be
// excused: the Sunthrone is merely the one somebody noticed. Shrinking it means retuning `near`
// per zone and re-rendering those arrival frames, which is art work and is NOT this pass's — but
// it can now only get better, and a tenth zone cannot join the list quietly.
{
  const MAIN = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const vsM = MAIN.match(/const VIEW_SIZE = ([0-9.]+);/);
  const pzM = MAIN.match(/const PLAY_ZOOM = ([0-9.]+);/);
  const crM = MAIN.match(/const CAM_RADIUS = ([0-9.]+);/);
  ok(!!vsM && !!pzM && !!crM, 'the gameplay frustum is still VIEW_SIZE / PLAY_ZOOM at CAM_RADIUS (main.js applyFrustum)');
  const VIEW_SIZE = vsM ? Number(vsM[1]) : 13, PLAY_ZOOM = pzM ? Number(pzM[1]) : 2;
  // 1.6 is the 1280 × 800 reference window every art pass in this repo is composed against, and
  // it clears camassist.MIN_ASPECT (1.2) so frustumHalf applies no portrait floor to it.
  const halfH = VIEW_SIZE / PLAY_ZOOM, halfW = halfH * 1.6;
  const SIN_P = 28 / (crM ? Number(crM[1]) : 44), COS_P = Math.sqrt(1 - SIN_P * SIN_P);
  const AX = TILE / Math.SQRT2, AY = TILE * SIN_P / Math.SQRT2;

  // zone → how far over the top edge its landmark's head already stands, in world units.
  const KNOWN_OFF_FRAME = {
    elderwood1: 3.90, scarp: 3.66, depths: 3.36, elderwood3: 3.25, elderwood5: 2.99,
    roost: 2.94, canopy: 2.58, hollowdeep: 1.57, stonebough: 1.53,
  };
  const key = (z) => (z.startsWith('depths') ? 'depths' : z);
  let off = [], placed = 0, unlisted = [];
  for (const z of ZONES) {
    const spec = dressingFor(z);
    if (!spec || !spec.landmark) continue;
    const d = dungeons.get(z);
    const lm = dress(z, d).find((r) => r.landmark);
    // A landmark that places NOTHING is a separate, documented state (Crownreach's bell has zero
    // legal tiles — see its row in decor.js) and not this gate's business.
    if (!lm) continue;
    placed++;
    const dx = lm.tx - d.spawn.tx, dy = lm.ty - d.spawn.ty;
    const sx = AX * (dx - dy);
    const foot = -AY * (dx + dy), top = foot + COS_P * placementRule(lm.kind).h * (lm.scale || 1);
    const allow = KNOWN_OFF_FRAME[key(z)] || 0;
    if (Math.abs(sx) > halfW) off.push(`${z} ${Math.abs(sx).toFixed(2)} off the SIDE (limit ${halfW})`);
    if (foot < -halfH) off.push(`${z} foot ${foot.toFixed(2)} below the frame`);
    const over = top - halfH;
    if (over > allow + 0.01) off.push(`${z} head ${over.toFixed(2)} over the top (allowed ${allow})`);
    if (over > 0.01 && !allow) unlisted.push(z);
  }
  ok(placed >= 18, `the gate has the whole roster to bite on — ${placed} zones place a landmark`);
  ok(Object.keys(KNOWN_OFF_FRAME).length === 9, 'the ratchet still lists the nine zones whose landmark loses its head');
  ok(unlisted.length === 0, `no unlisted zone puts its landmark off the frame${unlisted.length ? ' (' + unlisted.join(', ') + ')' : ''}`);
  ok(off.length === 0,
    `every landmark sits inside the arrival frame on BOTH screen axes, or no further outside it than it already did${off.length ? ' (' + off.join('; ') + ')' : ''}`);
}

// ── DECLUTTER H2 · NO PROP KIND WEARS THE ACTORS' SILHOUETTE AND COLOUR ────────────────
// The figure/ground axis of the rubric, made checkable. A player squirrel and a thornling are
// both a rounded body roughly 0.5–1.3 u tall on a single tile; a prop of that height, that
// footprint AND that ink is a thing a player mistakes for a mob at a glance, which is the one
// composition failure that costs gameplay rather than taste. A kind leaves the class by INK
// (≥ 0.15 in relative luminance from both actor inks, or a clearly different hue) or by SIZE
// (drawn ≥ 1.6 u or ≤ 0.35 u) — the Oak's urns leave by both: stacked and re-inked cream.
//
// PENDING is the same ratchet the ring gate uses: the rows that are still in the class today,
// each tagged with the lane that re-inks or re-scales it. It fails on a NEW offender, and it
// fails if a name in it has already been fixed (so the list cannot rot).
{
  const { FUR_COLORS } = await import('../public/js/actors.js');
  const { ENEMY_VISUALS } = await import('../public/js/enemyvisuals.js');
  const THORNLING = ENEMY_VISUALS.thornling.parts[0].color; // the body sphere — 0x3a4a26
  const ACTOR_INKS = [FUR_COLORS[0], THORNLING];            // default fur + the starter mob

  // CIELAB (D65) — perceptual lightness AND perceptual colour, which is the only pair of
  // rulers that answers the question the rule asks. Raw luminance is the wrong ruler for the
  // first half (two dark inks 0.02 apart in Y look nothing alike) and HUE ANGLE is the wrong
  // ruler for the second: hue is meaningless on a near-grey, so a hue gate calls every piece
  // of grey scree "the squirrel's colour" and the gate becomes noise. In a*b* a grey sits at
  // the origin, a long way from the fur's warm orange, which is exactly right — nobody has
  // ever mistaken a rubble pile for a squirrel.
  const lab = (hex) => {
    const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const r = lin(((hex >> 16) & 255) / 255), g = lin(((hex >> 8) & 255) / 255), b = lin((hex & 255) / 255);
    const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
    const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
  };
  const L_CLEAR = 15, AB_CLEAR = 20;    // 15 L* units of value; 20 units of chroma-plane distance
  const H_LO = 0.5, H_HI = 1.3;         // the actors' drawn band
  // `spread` is a footprint HALF-WIDTH in world units (decor.js:415), so a tile is 1.0 and a
  // piece at 1.2 still covers about the ground a squirrel does once the placer's jitter is in.
  // Above that a prop is plainly scenery — a log, a crate stack, a slab — and nobody reads it
  // as a mob however dark it is.
  const SPREAD_MAX = 1.2;

  // zone/kind rows still in the class, and who moves them. Ordered as §4.2 orders the lanes.
  const PENDING = new Set([
    // W1 — this lane. The Oak's urns leave by ink AND size (cream, stacked); the tutorial's
    // caps go tan; the ferns and the cushion retire outright (§5.3).
    // (firsthollow/fern and firsthollow/shroomcluster are gone — the tutorial's whole
    // vocabulary is now grass and fallen timber, and its caps are authored and tan.)
    // (drey/fern and drey/stump are gone: the fern with the rest of the shared vocabulary,
    // the stump because it was re-inked to sawn timber when it became a signature kind.)
    // (oakheart/fern, /mosspatch and /urnpair are all gone — the first two retired, the urns
    // re-inked to cream AND stacked past 1.3 u, so they leave the class twice over.)
    // W2 — the towns and the green field. The market's urns and cushion; the two lawns' stumps.
    // W3 — the under-zones, where the thornling actually lives and actually vanishes.
    'canopy/fern', 'cellar/shroomcluster', 'hollowdeep/rubble',
    'roots/fern', 'rotheart/shroomcluster',
    // W4 — the ascent. The Roothold's fire ring reads as a mob-sized dark lump on its own deck.
    'elderwood1/fern', 'elderwood1/firepit',
    'elderwood2/shroomcluster',
  ]);

  const offenders = [];
  for (const z of ZONES) {
    const spec = dressingFor(z);
    if (!spec) continue;
    for (const k of spec.kinds) {
      const rule = placementRule(k.kind);
      if (!rule) continue;
      // The whole authored scale RANGE, not just its top: a row that draws 1.06 u at s0 and
      // 1.65 u at s1 puts squirrel-sized pieces on the floor even though its tallest is safe.
      const s0 = Array.isArray(k.scale) ? k.scale[0] : 1, s1 = Array.isArray(k.scale) ? k.scale[1] : 1;
      if (rule.h * s1 < H_LO || rule.h * s0 > H_HI) continue;   // out by SIZE at every scale
      if ((rule.spread || 0) > SPREAD_MAX) continue;   // out by FOOTPRINT — wider than a tile
      for (const ink of [k.color, k.color2].filter((c) => c != null)) {
        const p = lab(ink);
        const near = ACTOR_INKS.some((a) => {
          const q = lab(a);
          return Math.abs(p[0] - q[0]) < L_CLEAR && Math.hypot(p[1] - q[1], p[2] - q[2]) < AB_CLEAR;
        });
        if (near) { offenders.push(`${z}/${k.kind}`); break; }
      }
    }
  }
  const uniq = [...new Set(offenders)];
  const fresh = uniq.filter((o) => !PENDING.has(o));
  const stale = [...PENDING].filter((o) => !uniq.includes(o));
  ok(uniq.length > 0, `the actor-class rule has something to bite on — ${uniq.length} rows sit in the squirrel's silhouette and value band`);
  ok(fresh.length === 0,
    `no NEW prop kind was given the actors' silhouette and colour${fresh.length ? ' (' + fresh.join(', ') + ')' : ''}`);
  ok(stale.length === 0,
    `the pending list carries no rows that are already fixed${stale.length ? ' (' + stale.join(', ') + ')' : ''}`);
}

// ── THE GREAT BOLE MAY NEVER SWALLOW A WALKWAY ─────────────────────────────────────────
// The one safety property the whole colossal pass rests on, and the reason the trunk's radius
// is MEASURED from the level rather than authored: collision is the tile grid, so a bole drawn
// too fat does not block you — it renders BETWEEN the camera and the deck you are standing on
// and fills the screen with bark while you walk around inside an opaque solid. That is a purely
// visual failure, which is exactly why it needs a test rather than an eye: it cannot show up in
// reachability, in the density band, or in any gate the suite already has.
//
// So: for every exterior Elderwood tier, reproduce the radius buildZoneMeshes actually uses —
// the measured per-sector profile, with the one-tree girth ladder applied the same way — and
// assert every walkable tile CENTRE stands outside it. TRUNK_OVERLAP is −0.15 tiles, so the
// intended margin is 0.15 tiles (0.3 world units) and the assertion is that nothing is inside
// the bark at all.
//
// This is what makes the Spiral's R0 6 → 9 safe to have shipped: the widened windings let the
// bole grow to 1.87 frame-widths, and it is this that proves the growth stopped where the level
// said it had to.
{
  const { trunkRadiusProfile, trunkGirthAt } = await import('../public/js/world.js');
  const SECTORS = 96;
  const EXTERIOR = ['elderwood1', 'elderwood3']; // crown tiers hang their bole BELOW every deck
  for (const z of EXTERIOR) {
    const d = dungeons.get(z);
    const tk = d.pois && d.pois.trunk;
    ok(!!tk, `${z}: carries pois.trunk (the bole's anchor)`);
    if (!tk) continue;
    const profile = trunkRadiusProfile(d, tk.cx, tk.cy, { minR: Math.max(2.5, tk.r * 0.75), maxR: Math.max(tk.r * 2.6, 9) });
    const alt = (PALETTES[z] && PALETTES[z].ascent && PALETTES[z].ascent.alt) || 0;
    const girth = trunkGirthAt(alt);
    let minR = Infinity;
    for (let k = 0; k < SECTORS; k++) if (profile[k] < minR) minR = profile[k];
    const scale = minR > girth ? girth / minR : 1;

    let worst = Infinity, worstAt = null, n = 0;
    for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
      if (!hasFloorGeometry(d, tx, ty) && bridgeAt(d, tx, ty) < 0) continue;
      n++;
      const dx = tx - tk.cx, dy = ty - tk.cy;
      const dist = Math.hypot(dx, dy);
      const s = Math.floor(((Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * SECTORS) % SECTORS;
      const clear = dist - profile[s] * scale;
      if (clear < worst) { worst = clear; worstAt = `${tx},${ty}`; }
    }
    ok(worst > 0,
      `${z}: the bole swallows no walkway — tightest walkable tile centre stands ${worst.toFixed(2)} tiles outside the bark (${n} tiles checked, tightest at ${worstAt})`);
  }
}

console.log(failed ? `\nzone dressing contract: ${failed} FAILURE(S)` : '\nzone dressing contract: all green');
process.exit(failed ? 1 : 0);
