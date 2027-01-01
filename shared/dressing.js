// THE SCATTER: which logs, stones, crates and plants stand on a level's floor, and where. It used to live in the client
// (public/js/decor.js, world.js), so the server never knew a log was there and you walked straight through it. It is pure
// arithmetic on the level, so both sides now work out the same list (scatterOf), the client draws it and shared/solids.js
// makes the hard pieces solid. Nothing here may be read while the module loads: dungeon.js and this import each other.
import { TILE, STEP_MAX, isFloor, tileToWorld, topHeightAt, hasFloorGeometry, heightAt, tileTypeAt, bridgeAt, layersAt } from './dungeon.js';
import { FLOOR_MATERIALS } from './materials.js';
import { onSteps } from './treepath.js';
import { propBoxes, levelLists } from './solids.js';

export const WATER_Y = 0.07;
export const WATER_TILE_KEYS = new Set(['water']);
export const PATCH_CUT = 0.30;    // field level a tile must clear to belong to a patch
// Does buildZoneMeshes render this cell as a WALL block? A non-floor cell that touches floor
// geometry becomes a WALL_H (3.2) box spanning y ≈ -0.3…2.9 — the "ridge" at a pond's rim.
// Water must stop AT these, never run through them.
export function rendersAsWall(d, tx, ty) {
  if (hasFloorGeometry(d, tx, ty)) return false;
  if (bridgeAt(d, tx, ty) >= 0) return false;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) if (hasFloorGeometry(d, tx + dx, ty + dy)) return true;
  }
  return false;
}

// Is this cell part of a pond BASIN — ground at or below the waterline? Two flavours ship:
//   • a CARVED basin (meadow/glade/editor 'clearing'): tiles[] = 0, no floor geometry at all.
//     Its outermost ring renders as wall blocks, so those are excluded.
//   • a PAINTED `water` tile-type (the Sunless Root mirror lake): real floor geometry whose
//     surface (heightAt + heightDelta) sits at or under the waterline.
// Everything else — grass, rock, decks, raised platforms — is terrain the water must not cover.
export function isPondCell(d, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return false;
  if (!hasFloorGeometry(d, tx, ty)) return !rendersAsWall(d, tx, ty);
  const def = tileTypeAt(d, tx, ty);
  if (!def || !WATER_TILE_KEYS.has(def.key)) return false;
  return heightAt(d, tx, ty) + (def.heightDelta || 0) <= WATER_Y;
}

// The pond POI's real footprint: every basin cell 4-connected to the POI centre whose tile
// square reaches inside the POI disc. Returns
//   { tiles: [[tx,ty],…], inscribed, r }
// where `r` is the legacy disc radius and `inscribed` is the largest radius (world units)
// that still lands entirely on basin cells — the cap the ripple rings expand to.
// Pure (no THREE, no scene): unit-testable headless.
export function pondFootprint(d, pond) {
  const r = (pond.r || 5) * TILE * 0.95;
  const c = tileToWorld(pond.tx, pond.ty);
  // Distance from the POI centre to the NEAREST point of a tile's square. A basin tile that
  // merely straddles the disc edge is taken whole — it can only ever be water, so filling it
  // completes the basin instead of leaving a bald crescent of bed showing at the shore.
  const nearDist = (tx, ty) => {
    const w = tileToWorld(tx, ty);
    const dx = Math.max(0, Math.abs(w.x - c.x) - TILE / 2);
    const dz = Math.max(0, Math.abs(w.z - c.z) - TILE / 2);
    return Math.hypot(dx, dz);
  };
  const tiles = [];
  if (!isPondCell(d, pond.tx, pond.ty)) return { tiles, inscribed: r, r };
  const seen = new Set([pond.ty * d.W + pond.tx]);
  const inFoot = new Set(seen);
  const stack = [[pond.tx, pond.ty]];
  while (stack.length) {
    const [tx, ty] = stack.pop();
    tiles.push([tx, ty]);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= d.W || ny >= d.H) continue;
      const k = ny * d.W + nx;
      if (seen.has(k)) continue;
      seen.add(k);
      if (nearDist(nx, ny) > r || !isPondCell(d, nx, ny)) continue;
      inFoot.add(k);
      stack.push([nx, ny]);
    }
  }
  // How far a ripple can grow before its arc crosses the shore: the distance to the nearest
  // point of the nearest cell that ISN'T part of the footprint.
  let inscribed = r;
  const span = Math.ceil(r / TILE) + 2;
  for (let ty = pond.ty - span; ty <= pond.ty + span; ty++) {
    for (let tx = pond.tx - span; tx <= pond.tx + span; tx++) {
      const inb = tx >= 0 && ty >= 0 && tx < d.W && ty < d.H;
      if (inb && inFoot.has(ty * d.W + tx)) continue;
      inscribed = Math.min(inscribed, nearDist(tx, ty));
    }
  }
  return { tiles, inscribed: Math.max(0, inscribed), r };
}

// The low-frequency field, thresholded. Two incommensurate sines (wavelengths ≈ 18 and 27
// tiles) multiplied so they beat, then cut into three levels: +1 the second material,
// −1 bare/worn ground, 0 the zone's own floor. Pure f(tx, ty), so baked levels, the minimap
// and the screenshot harness stay byte-reproducible.
export function groundPatch(tx, ty) {
  const f = Math.sin(tx * 0.34 + ty * 0.21) * Math.cos(tx * 0.13 - ty * 0.29);
  return f > PATCH_CUT ? 1 : (f < -PATCH_CUT ? -1 : 0);
}

// ── W-Q3 · DESIRE PATHS ────────────────────────────────────────────────────────────────
// "No dirt paths" was the critics' second-ranked defect, named in those words, and the
// honest reading of the code is that they were right about a thing that already half
// existed. The patch field has always had a −1 level meaning WORN, and −1 does almost
// nothing: a 5 % value cut and no material change at all (the mix toward the second albedo
// is gated on lvl > 0). So the plane has carried two materials, not three, and the third
// one — bare trodden earth — has been sitting in the enum unrendered.
//
// The other half is that a path is not a NOISE FEATURE. Where the ground is worn through is
// the single most legible piece of authorship a top-down game has, because it is a LINE:
// it says where people go, it connects the two things in frame that matter (you, and the way
// out), and it gives the composition a direction that a scatter — however dense — cannot.
// Dorfromantik and Tunic both lean on exactly this. So the worn level gets its material, and
// the route gets computed rather than sampled: a breadth-first walk from the spawn to every
// exit and every POI, marked on the tiles it actually crosses.
//
// Constraints this respects, in order:
//   • PURE f(dungeon). Fixed neighbour order, integer queue, no Math.random, no float
//     accumulation — the same route on every client and byte-identical in the harness.
//   • RENDER-ONLY, like the dressing. It marks nothing in dungeon.tiles and changes no
//     height; a trail tile is walkable exactly as it was a moment before this ran.
//   • BOUNDED. One BFS over the map (O(W·H)) plus a backtrack per endpoint, endpoints
//     capped. On the biggest shipping zone that is ~5 300 cells visited once at load.
export const TRAIL_STEP = 1.3;      // biggest height change a worn route will take in one tile
export const TRAIL_ENDPOINTS = 14;  // exits + POIs the path net will reach for, most-important first
export const TRAIL_MIX = 0.62;      // how far a trail tile travels toward the worn material
export const TRAIL_WEAR = -0.085;   // and how much value it drops (a path is trodden, so it is darker)

// Every tile a worn route crosses, as a Set of ty*W+tx. Pure; safe on a zone with no exits.
export function trailTiles(dungeon) {
  const { W, H } = dungeon;
  const out = new Set();
  const sp = dungeon.spawn;
  if (!sp || !isFloor(dungeon, sp.tx, sp.ty)) return out;
  // Passable for ROUTING: real walkable ground, or a bridge/ramp deck (which is a route by
  // definition — the trail crosses it but is never painted on it, since a deck is timber).
  const passable = (tx, ty) => {
    if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
    return isFloor(dungeon, tx, ty) || bridgeAt(dungeon, tx, ty) >= 0;
  };
  const start = sp.ty * W + sp.tx;
  const prev = new Int32Array(W * H).fill(-1);
  const seen = new Uint8Array(W * H);
  seen[start] = 1;
  // 4-connected, fixed order: a path that may step diagonally reads as a staircase of
  // disconnected squares under an orthographic camera, which is not what a worn route is.
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let queue = new Int32Array(W * H);
  let qn = 0, qi = 0;
  queue[qn++] = start;
  while (qi < qn) {
    const i = queue[qi++];
    const tx = i % W, ty = (i - tx) / W;
    const h = heightAt(dungeon, tx, ty);
    for (let k = 0; k < 4; k++) {
      const nx = tx + DIRS[k][0], ny = ty + DIRS[k][1];
      if (!passable(nx, ny)) continue;
      const j = ny * W + nx;
      if (seen[j]) continue;
      if (Math.abs(heightAt(dungeon, nx, ny) - h) > TRAIL_STEP) continue;
      seen[j] = 1;
      prev[j] = i;
      queue[qn++] = j;
    }
  }
  // Endpoints: every exit first (the way out is what a path is FOR), then the POIs a player
  // is sent to. Deterministic order — the zone's own declaration order — and capped.
  const ends = [];
  for (const e of dungeon.exits || []) if (Number.isFinite(e.tx)) ends.push([e.tx, e.ty]);
  const pois = dungeon.pois || {};
  for (const key of Object.keys(pois).sort()) {
    const p = pois[key];
    if (p && Number.isFinite(p.tx) && Number.isFinite(p.ty)) ends.push([p.tx, p.ty]);
  }
  const mark = (tx, ty) => {
    // Only real ground takes the wear: never a deck, never water, never a typed surface that
    // is not walkable in the first place.
    if (!isFloor(dungeon, tx, ty) || bridgeAt(dungeon, tx, ty) >= 0) return;
    out.add(ty * W + tx);
  };
  for (let n = 0; n < ends.length && n < TRAIL_ENDPOINTS; n++) {
    const [ex, ey] = ends[n];
    if (ex < 0 || ey < 0 || ex >= W || ey >= H) continue;
    let i = ey * W + ex;
    if (!seen[i]) continue; // unreachable on foot from the spawn — no route to wear
    let guard = W * H;
    while (i >= 0 && guard-- > 0) {
      const tx = i % W;
      mark(tx, (i - tx) / W);
      i = prev[i];
    }
  }
  // A 4-connected route turns square corners, and a lone notch at a corner reads as a chip
  // in the path rather than as its edge. Fill any tile with two or more trail neighbours:
  // one pass, so the path can widen at a junction and nowhere else.
  const fill = [];
  for (const i of out) {
    const tx = i % W, ty = (i - tx) / W;
    for (let k = 0; k < 4; k++) {
      const nx = tx + DIRS[k][0], ny = ty + DIRS[k][1];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx;
      if (out.has(j) || !isFloor(dungeon, nx, ny) || bridgeAt(dungeon, nx, ny) >= 0) continue;
      let n = 0;
      for (let m = 0; m < 4; m++) {
        const ax = nx + DIRS[m][0], ay = ny + DIRS[m][1];
        if (ax >= 0 && ay >= 0 && ax < W && ay < H && out.has(ay * W + ax)) n++;
      }
      if (n >= 2) fill.push(j);
    }
  }
  for (const j of fill) out.add(j);
  return out;
}

// One level's scatter, worked out once per dungeon object.
export function scatterOf(d, zoneId = d.id) {
  if (d.doorways) d = Object.create(d, { exits: { value: d.doorways }, doorways: { value: null } });   // (a tool that draws a level without its door labels)
  const pondCells = new Set(), pond = d.pois && d.pois.pond;
  if (pond) for (const [x, y] of pondFootprint(d, pond).tiles) pondCells.add(y * d.W + x);
  return clearWays(d, extractDressing(d, zoneId, { patchAt: groundPatch, pondCells, trailCells: trailTiles(d) }));
}
// A HARD PIECE MAY NOT STAND IN ANYBODY'S WAY, now that it stops them: not on a townsfolk's round, not over the spawn, a
// door, a station or a quest's spot. Such a piece is left out, of the picture and of the solids alike.
function clearWays(d, list) {
  const out = levelLists(d).drop; if (out && out.length) list = list.filter((r) => !out.includes(r.id));   // (these would close the only way to somewhere)
  const pts = [], legs = [], C = (t) => (t + 0.5) * TILE, npcs = (d.pois && d.pois.npcs) || {};
  const point = (o, r) => { if (o && Number.isFinite(o.tx) && Number.isFinite(o.ty)) pts.push([C(o.tx), C(o.ty), r]); };
  point(d.spawn, 1.2); for (const e of d.exits || []) point(e, 1.6);
  for (const [x, y] of poiTiles(d.pois, [])) pts.push([C(x), C(y), 0.8]);
  for (const t of (d.pois && d.pois.canopyTrees) || []) if (t.seat) pts.push([C(t.tx), C(t.ty), ((t.r || 1) + 1.8) * TILE]);   // nor between anybody and a tree they climb
  for (const t of (d.pois && d.pois.terraces) || []) if (t.tip) pts.push([C(t.tip[0]), C(t.tip[1]), 2.2 * TILE]);                                    // nor where a branch comes in to high land
  for (const o of Object.values(npcs)) if (o && Array.isArray(o.path)) o.path.forEach((a, i) => { const b = o.path[(i + 1) % o.path.length], P = (q) => (Array.isArray(q) ? [C(q[0]), C(q[1])] : [C(q.tx), C(q.ty)]); legs.push([...P(a), ...P(b), 0.5 + (o.wander || 0)]); });
  if (!pts.length && !legs.length) return clearPassages(d, list);
  return clearPassages(d, list.filter((r) => {
    if (r.landmark) return true;   // (landmarkAnchor asked already, and chose a clearing)
    return !propBoxes(r).some((q) => {
      const R = Math.hypot(q.w, q.d);
      if (pts.some(([x, z, m]) => Math.hypot(x - q.x, z - q.z) < R + m)) return true;
      return legs.some(([ax, az, bx, bz, m]) => { const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((q.x - ax) * dx + (q.z - az) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(ax + dx * t - q.x, az + dz * t - q.z) < R + m; });
    });
  }));
}
export const PASSAGE = Object.freeze({ wide: 6, gap: 3.4, apart: 11 });
const underfoot = (d, x, y, h) => layersAt(d, x, y).some((v) => Math.abs(v - h) <= 0.75);
function clearPassages(d, list) {
  const stood = [];
  return list.filter((r) => {
    if (r.landmark) return true;
    const hard = propBoxes(r).filter((q) => q.top - q.h > 0.75); if (!hard.length) return true;
    const tx = Math.floor(r.x / TILE), ty = Math.floor(r.z / TILE), h = r.y; if (!underfoot(d, tx, ty, h)) return true;
    const run = (dx, dy) => { let n = 0; while (n < PASSAGE.wide && underfoot(d, tx + dx * (n + 1), ty + dy * (n + 1), h)) n++; return n; };
    const W = run(-1, 0), E = run(1, 0), N = run(0, -1), S = run(0, 1), across = W + E <= N + S ? 'x' : 'z', a = across === 'x' ? W : N, b = across === 'x' ? E : S;
    if (a + b + 1 > PASSAGE.wide) return true;
    const t = across === 'x' ? tx : ty, lo = (t - a) * TILE, hi = (t + b + 1) * TILE; let from = Infinity, to = -Infinity;
    for (const q of hard) { const c = across === 'x' ? Math.abs(q.w * q.c) + Math.abs(q.d * q.s) : Math.abs(q.w * q.s) + Math.abs(q.d * q.c), m = across === 'x' ? q.x : q.z; from = Math.min(from, m - c); to = Math.max(to, m + c); }
    if (Math.max(from - lo, hi - to) < PASSAGE.gap || stood.some(([x, z, y]) => Math.abs(y - h) < 2 && Math.hypot(x - r.x, z - r.z) < PASSAGE.apart)) return false;
    stood.push([r.x, r.z, h]); return true;
  });
}

// ═══════════════════════════════════════════════════════════════════════════════════════
// W-Q2 · THE DRESSING TABLE — which props a zone is made of, and where they go.
// ═══════════════════════════════════════════════════════════════════════════════════════
// props.js supplies the NOUNS (a vocabulary of ~30 scatter kinds + 16 landmarks); this is
// the GRAMMAR. Four blind critics judging loop 1 against the Monument Valley / Tunic /
// Dorfromantik class all opened with the same sentence — 15 of 24 hero shots are 70–90 %
// bare ground plane — and the reason was not that the props looked wrong. It was that
// outside the Drey's authored market NOTHING WAS PLACED. So:
//
//   • Every zone gets a VOCABULARY of 6–10 kinds that no other zone's list matches, and one
//     LANDMARK with a silhouette that is its alone (the critics' loudest note was that the
//     endgame terrace family reads as one template recoloured — a different scatter density
//     does not fix that, a different skyline does).
//   • Dressing is CLIENT RENDER-ONLY. It is never written into dungeon.props and never
//     touches dungeon.tiles, so walkability, collision, pathing and reachability are
//     provably unchanged by this file — the strongest form of the "props must not change
//     walkability" constraint, since there is no code path by which they could.
//   • It is PURE f(dungeon, zoneId): the same zone dresses identically on every client and
//     on every run (a fixed integer hash, never Math.random), which is also what lets the
//     deterministic screenshot harness diff it.
//   • It BATCHES. world.js merges the entire set into one mesh per (material class, colour),
//     so a 240-piece zone costs ~5 draw calls, not 240. That is why each zone's table below
//     deliberately re-uses a SMALL colour set across its kinds: a kind that invents a shade
//     buys a draw call, a kind that shares one is free.

const CLASSES = ['open', 'edge', 'brink', 'shore', 'moss', 'worn', 'verge', 'crest', 'any'];

// World Y of a wall block's top face. MIRRORS world.js's exported WALL_TOP, and is duplicated
// for the same reason wallCell() below is: world.js imports this module, so importing it back
// would be a cycle between the renderer and the content registry. test/zonedress.mjs asserts
// the two constants agree, which is the cheap half of that trade.
export const CREST_Y = 2.9;
export const CREST_MAX_SCALE = 1.25;

const BIG_SCALE = 2.1;

export const SURFACES = ['ground', 'ledge', 'bark', 'timber', 'crest', 'face', 'water'];
export const SURFACE_BIT = {};
SURFACES.forEach((s, i) => { SURFACE_BIT[s] = 1 << i; });
const SB = SURFACE_BIT;
// bit -> index, so the per-tile classification never has to search the name array.
const SURFACE_INDEX = {};
SURFACES.forEach((s, i) => { SURFACE_INDEX[1 << i] = i; });
export const surfaceName = (bit) => SURFACES[SURFACE_INDEX[bit]] || 'none';

// world.js's own man-made test, restated: an elevated floor cell with no tile type and no
// floor style is drawn in plank timber. Mirrored here for the same reason CREST_Y is —
// world.js imports this module, so importing it back would be a cycle.
export const TIMBER_MIN_HEIGHT = 0.4;
// shared/materials.js FLOOR_MATERIALS keys, split by what the material IS rather than by id,
// so a renamed or custom material degrades to `natural` instead of silently becoming decking.
const BARK_FLOOR_KEYS = new Set(['bark']);
const BUILT_FLOOR_KEYS = new Set(['amber']);

// How far from a wall block's centre a piece standing on its top face may reach before it is
// hanging in the air. The block is exactly one tile wide (TILE / 2 = 1.0 out to its edge), so
// 1.5 lets at most a QUARTER of a tile overhang — enough for grass blades and a rib arc to
// lean over a rim, which is what a real ledge looks like, and not enough for a body to sit
// half off one. A kind that cannot fit even at its smallest authored scale is not eligible for
// wall tops at all, and its share of the budget is re-scattered where it does fit.
export const PEDESTAL_REACH = 1.5;
const CREST_JITTER = 0.34; // TILE * 0.17: // the ± offset place() gives a crest piece (TILE * 0.34 / 2)

const NAT = 'ground ledge';                 // the two natural floor surfaces, everywhere-safe
const R = (on, spread, h) => ({ on: on.split(' ').reduce((m, s) => m | SB[s], 0), spread, h });
export const PLACEMENT_RULES = {
  // ── ground cover ────────────────────────────────────────────────────────────────────
  tussock:      R(`${NAT} crest`, 0.55, 1.16),    // grass: natural ground + natural ledge/wall tops
  mosspatch:    R(`${NAT} bark`, 1.06, 0.61),     // the "lilypad": floor only, never a wall top
  fern:         R(`${NAT} bark crest`, 0.85, 1.27),
  rubble:       R(`${NAT} crest face`, 0.92, 0.71), // scree lodges on a shelf; that IS where it goes
  reeds:        R('ground', 0.50, 2.35),          // the waterline, and only ever the shore tile
  bramble:      R(`${NAT} crest`, 1.00, 1.82),
  // ── forest bodies ───────────────────────────────────────────────────────────────────
  stump:        R(NAT, 0.90, 1.07),
  logfall:      R(NAT, 1.70, 0.95),               // 3.4 units long — never fits a 2-unit block
  snag:         R(NAT, 1.20, 4.60),
  sapling:      R(NAT, 1.10, 3.07),
  rootarch:     R(NAT, 1.45, 1.30),
  // ── the vertical set: things whose design is "attached to something upright" ─────────
  vinehang:     R('ledge bark timber crest face', 0.80, 0.05), // hangs DOWN off its anchor
  shelffungus:  R(`${NAT} bark crest face`, 0.75, 1.52),
  webveil:      R(`${NAT} bark timber crest face`, 0.75, 2.71),
  // ── fungal ──────────────────────────────────────────────────────────────────────────
  shroomcluster: R(`${NAT} bark crest`, 0.95, 1.22),
  glowcap:      R(`${NAT} bark crest`, 0.70, 1.14),
  // ── stone / bone / crystal ──────────────────────────────────────────────────────────
  cairn:        R(`${NAT} crest`, 0.70, 1.15),
  slabshard:    R(`${NAT} crest face`, 1.30, 1.02),
  bonepile:     R(`${NAT} crest`, 1.35, 0.75),
  crystalshard: R(`${NAT} crest`, 0.60, 2.24),
  bracketstone: R(NAT, 0.65, 2.80),               // a 3-unit hoodoo is an occluder on a wall top
  // ── made things ─────────────────────────────────────────────────────────────────────
  sack:         R(`${NAT} bark timber`, 0.55, 1.12),
  cratestack:   R(`${NAT} bark timber`, 1.50, 1.76),
  barrelpair:   R(`${NAT} bark timber`, 1.60, 1.20),
  urnpair:      R(`${NAT} bark timber`, 1.15, 1.18),
  planks:       R(`${NAT} bark timber`, 1.25, 0.50),
  firepit:      R(`${NAT} bark timber`, 1.05, 0.60),
  bannerpole:   R(`${NAT} bark timber`, 0.90, 3.70),
  lanternpost:  R(`${NAT} bark timber`, 0.85, 3.12),
  twignest:     R(`${NAT} bark timber crest`, 0.92, 1.18),
  // ── W2 · the three new kinds ────────────────────────────────────────────────────────
  // The lantern string spans an aisle, so its footprint is its SPAN (4.1 units post to post)
  // and it may only stand where a market stands. `water` is a new surface bit in use, not a
  // relaxed one: the lily pad is the only row in this table that names it, so opening it
  // cannot move a single existing piece off or onto anything.
  lanternstring: R(`${NAT} bark timber`, 2.05, 3.85),
  windstreamer:  R(`${NAT} bark timber`, 1.05, 4.30),
  lilypad:       R('water', 0.90, 0.13),
  // THE DECLUTTER PASS · the Aerie's exclusive kind. Lies flat where the wind put it, so it
  // goes on natural ground and on wall tops (a mesa top is exactly where a moulted feather
  // ends up) and never on a face — nothing lodges on a vertical. 0.35 drawn: it is the one
  // kind in the catalogue that physically cannot occlude anything.
  featherdrift: R(`${NAT} crest`, 0.95, 0.35),
  // ── landmarks ───────────────────────────────────────────────────────────────────────
  // One per zone, placed by SEARCH rather than by scatter (landmarkAnchor) — and until now
  // the one prop path that consulted no placement rule at all. Built landmarks may stand on a
  // deck; grown ones may not. None of them may stand on a wall top, on a wall face or in
  // water: they are 5–10 units tall and placed on floor by construction.
  lmArch:         R(`${NAT} bark timber`, 3.2, 5.65),
  lmHoist:        R(`${NAT} bark timber`, 3.2, 5.88),
  lmLadder:       R(`${NAT} bark timber`, 1.6, 6.81),
  lmBell:         R(`${NAT} bark timber`, 2.0, 4.11),
  lmVats:         R(`${NAT} bark timber`, 2.6, 3.35),
  lmTrellis:      R(`${NAT} bark timber`, 2.6, 3.50),
  lmWindmast:     R(`${NAT} bark timber`, 2.4, 5.60),
  lmHearthstone:  R(`${NAT} bark timber`, 2.4, 2.45),
  lmPerch:        R(`${NAT} bark timber`, 1.8, 6.40),
  lmChasmrig:     R(`${NAT} bark timber`, 2.2, 4.63),
  lmKeystone:     R(`${NAT} bark timber`, 2.4, 4.57),
  lmBeacon:       R(`${NAT} bark timber`, 1.6, 3.90),
  lmObelisk:      R(`${NAT} bark`, 2.0, 6.54),
  lmRibcage:      R(`${NAT} bark`, 2.4, 2.37),
  lmCrown:        R(`${NAT} bark`, 2.2, 4.24),
  lmStandingstones: R(`${NAT} bark`, 3.2, 5.40), // re-measured: the declutter pass gave the ring a hierarchy and a 5.4 u great stone
  lmRootgate:     R(`${NAT} bark`, 3.1, 3.45), // re-measured: the declutter pass made it one bigger arch, not two nested ones
  lmSporetower:   R(`${NAT} bark`, 1.9, 5.33),
  lmShardspire:   R(`${NAT} bark`, 1.9, 6.76),
  lmBrood:        R(`${NAT} bark`, 3.0, 5.62),
  lmMoonperch:    R(`${NAT} bark`, 2.2, 5.40),
  lmGreatcap:     R(`${NAT} bark`, 2.3, 3.50),
};
// A kind with no row is not silently allowed everywhere: it falls back to the two natural
// floor surfaces, which is the conservative half of the table. test/zonedress.mjs asserts
// that every kind the vocabularies actually name has an explicit row, so the fallback is a
// safety net rather than a way to skip the table.
const DEFAULT_RULE = R(NAT, 1.0, 1.5);
export function placementRule(kind) { return PLACEMENT_RULES[kind] || DEFAULT_RULE; }

// Deterministic [0,1) hash of a tile + a stream id. Integer mixing only — no Math.random,
// no Date, no float accumulation — so two clients and two harness runs agree exactly.
export function dhash(tx, ty, stream) {
  let x = (Math.imul(tx + 0x9e37, 374761393) ^ Math.imul(ty + 0x85eb, 668265263) ^ Math.imul(stream + 1, 2246822519)) | 0;
  x = Math.imul(x ^ (x >>> 15), 2654435761) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177) | 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
// A stable integer per zone id, so two zones sharing a generator (bramblewood/warren,
// oakheart/roost) never scatter onto the same tiles in the same order.
function zoneSalt(zoneId) {
  let h = 2166136261;
  const s = String(zoneId);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 65521;
}

const CLUMP_CELL = 5.5;   // tiles per lattice cell — a bit under the ~5-tile visible half-frame,
                          // so a single frame contains both a gathering AND an empty stretch
function clumpAt(tx, ty, stream) {
  const gx = Math.floor(tx / CLUMP_CELL), gy = Math.floor(ty / CLUMP_CELL);
  const fx = tx / CLUMP_CELL - gx, fy = ty / CLUMP_CELL - gy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const h00 = dhash(gx, gy, stream), h10 = dhash(gx + 1, gy, stream);
  const h01 = dhash(gx, gy + 1, stream), h11 = dhash(gx + 1, gy + 1, stream);
  return (h00 + (h10 - h00) * sx) + ((h01 + (h11 - h01) * sx) - (h00 + (h10 - h00) * sx)) * sy;
}
// Kinds that belong to the same story gather in the SAME places, so a clump is a mixed
// grouping — grass and fern and moss in one thicket, crates and sacks and barrels in one
// stack — rather than three independent scatters that happen to overlap. Families get
// different lattice streams, so the green gathers somewhere the stores do not: that is what
// puts more than one kind of place inside a single zone.
const CLUMP_FAMILY = {
  tussock: 0, mosspatch: 0, fern: 0, bramble: 0, reeds: 0, sapling: 0, stump: 0, logfall: 0,
  snag: 0, rootarch: 0, vinehang: 0,
  shroomcluster: 1, glowcap: 1, shelffungus: 1,
  rubble: 2, cairn: 2, slabshard: 2, bracketstone: 2, crystalshard: 2, bonepile: 2,
  sack: 3, cratestack: 3, barrelpair: 3, urnpair: 3, planks: 3, firepit: 3, bannerpole: 3,
  lanternpost: 3, twignest: 3, webveil: 3,
};
// How much denser a clump peak is than a clump trough. 3.0 means a peak carries ~4× the
// density of a trough — enough that at half the old budget the troughs read as genuinely
// empty ground rather than as "slightly less stuff".
const CLUMP_GAIN = 3.0;

// ── GATHER TO A REASON ──────────────────────────────────────────────────────────────────
// The clump field says "things bunch up"; this says WHERE bunching is motivated. Real set
// dressing collects against something — a wall foot, the lip of a drop, a waterline, the
// shoulder of a path. The class system already encodes that for the `edge` / `brink` / `shore`
// / `verge` rows, which is why those rows are the ones worth keeping. It encodes the OPPOSITE
// for `open` and `any`, which are by definition "floor away from anything", and those are
// exactly the rows the owner is looking at when he says littered. So for those two classes the
// weight also falls off with distance from the nearest piece of structure: the middle of a
// field stays clear, and what dressing it does get collects at its margins.
const STRUCT_R = 5;      // tiles; beyond this a tile is "open middle" and gets no bonus
const STRUCT_GAIN = 1.6;

// One entry in a zone's vocabulary. `on` is a placement class; `rate` is the per-eligible-
// tile probability BEFORE the zone's budget scaling; `s` the scale range; `cap` an optional
// hard count ceiling so one kind can't eat the whole budget on a big map.
const K = (kind, on, rate, s, opts = {}) => ({ kind, on, rate, s, ...opts });

// ── THE VOCABULARIES ─────────────────────────────────────────────────────────────────────
// Read a row as a sentence about the place. The Boughmarket is crates, barrels, sacks, cut
// planks, urns, banners and lantern posts under a timber arch, because it is a MARKET and it
// shipped with one cylinder in frame. The Warren is egg sacs and thorn and bone. The Mossy
// Cellar is stores gone over — barrels, sacks, moss, shelf fungus and rubble — under a rack
// of burst vats. Nothing here is a density knob; it is what the room is made of.
//
// `budget` is the scatter-piece ceiling for the zone, sized against the Drey's ~58 k-tri /
// 14-draw-call terrain: at ~90 tris a piece, 240 pieces is ~22 k tris in ~5 merged draws.
export const DRESSING = {
  // ═════════════════════════════════════════════════════════════════════════════════════
  // W-Q5 · THE PRUNING PASS — every zone below is roughly HALF the piece count it shipped
  // with, and the half that is gone was chosen rather than sampled. The rule applied to all
  // nineteen: a row that follows a FEATURE (verge, shore, brink, edge — a path shoulder, a
  // waterline, the lip of a drop, a wall foot) is composition and survives; a row on `open`
  // or `any` follows nothing, is the literal definition of scatter, and is cut first and
  // hardest. Each zone is then left with ONE idea it owns outright, named on its line.
  // ═════════════════════════════════════════════════════════════════════════════════════
  drey: {
    budget: 340, landmark: null,
    kinds: [
      // THE TWO KINDS NOBODY ELSE GETS. Saplings gathered into stands (three trees together
      // is a corner of a green; nine spread evenly is a spawn table) and stumps beside them —
      // a stump is only ever a tree somebody FELLED, which is the strongest single statement
      // of husbandry the catalogue can make. Both raised, since the four shared kinds that
      // were crowding them are gone.
      // …and between them the four rows author exactly FIVE colours (§5.2) — two greens, a
      // bark, a sawn timber and its pale cut face — where the shipped table authored nine, so
      // the merge collapses from nine draw-call buckets to five.
      // fix/tree-collision phase 3 — THE SAPLING ROW IS GONE FROM THIS ZONE, exactly as the
      // Meadow's, the Glade's and the Bramblewood's went in phase 2. Forty-one of them were
      // drawn here and every one was walk-through: this scatter hashes its positions out of the
      // tile grid inside the client, so the level cannot make the ground under them solid —
      // paint a tile and the same hash simply picks another. generateDrey plants them now, as
      // props on tiles it paints non-walkable, in this same bark and this same green and this
      // same 1.2-to-2.2 size range. The STUMP row below stays: a stump is 0.9 to 1.5 units of
      // sawn timber, which is not a tree and is not what was reported.
      // The stump's bark is lifted off the dark-brown default to the SAWN colour the rest of
      // the town's timber is (§5.0 H2: at 0x4a3624 a stump is a mob-sized dark lump in the
      // thornling's own value band, which for the zone's own signature kind is the wrong thing
      // to be), and its cut face keeps the pale ring that says somebody put a saw through it.
      K('stump', 'open', 0.013, [0.9, 1.5], { color: 0x8a6a44, color2: 0xbfa878, cap: 28, snug: true }),
      K('logfall', 'open', 0.007, [1.0, 1.6], { color: 0x4a3524, color2: 0x5c8a3c, cap: 12, snug: true }),
      // THE VERGE — untouched, and now the zone. The town green is the most-walked ground in
      // the game, so its paths are the ones that most need a shoulder: grass crowding the worn
      // line is what makes the line a path rather than a stripe of different dirt.
      K('tussock', 'verge', 0.34, [1.0, 1.6], { color: 0x4e7c34, cap: 190 }),
      // …the open lawn, kept thin and now at a wider size spread, so what stands on it reads
      // as clumps of long grass the mower missed rather than as a uniform stipple.
      K('tussock', 'open', 0.045, [0.9, 1.7], { color: 0x4e7c34, cap: 150 }),
      // …and the damp ground, which keeps its colour shift as the same grass a shade lighter
      // rather than as the cushion five other zones also carry.
      K('tussock', 'moss', 0.10, [0.7, 1.1], { color: 0x5c8a3c, cap: 90 }),
    ],
  },
  boughmarket: { // ★ THE AISLE — stock at the shoulder of the walked line, and empty floor between
    // W2 · DECLUTTER — 329 -> 174. The worst clutter offender in the game and the zone the
    // owner is least happy with: brown stock on a brown deck under brown timber, four `open`
    // made-thing rows summing to a 1-in-6 hit on EVERY open tile, twenty-five pieces in the
    // arrival frame and thirteen of them taller than 1.4 u. A player silhouette vanished into
    // it and the lmArch gate — the best object in the zone — read as one more crate cluster.
    //
    // THE AISLE IS REAL AND THE TABLE HAD NEVER USED IT. The worn route runs due north-south
    // through tx 30, one tile wide, with `verge` tiles at tx 29 and 31 all the way past the
    // spawn: the composition the round-2 comment claims ("the two rows that carry the zone")
    // was there. It was just never asked for at a size that would show. Those two rows are now
    // four, capped small and deliberately MIXED — a crate, a barrel and a sack at the shoulder
    // rather than a line of one glyph — and above them the lantern string, the only overhead
    // element in the game, spanning the route on `across: true` so its two posts stand on the
    // two verges. It is the zone's exclusive kind and it is what makes the aisle a place.
    //
    // Where it is NOT: the ring apron reserves three tiles round the spawn and the portal, and
    // the portal sits three tiles down the aisle from the spawn, so every verge tile inside the
    // establishing frame is inside one apron or the other and nothing 3.9 u tall may stand
    // there. The strings begin seven tiles south and carry the walk, not the arrival; the
    // arrival's one silhouette is the gate, and the gate is now 1.4× (7.9 u, from the frame's
    // bottom edge to just above centre) so that no banner pole reaches 0.7 × its height (H3).
    //
    // Cut: every `open` row's rate to a third and its ink re-sorted, mosspatch outright
    // (§5.3), the `planks` rows outright (§5.3 retires plank piles from `open`; the Roothold
    // keeps the one verge row), and `urnpair` outright — §5.2 gives the urn to the Oak's heart
    // and §5.0 H2 rejects 0xa8683c anyway, which is the squirrel's own fur value. Sacks go
    // CREAM (0xd8c8a0, a full step off the deck) so the one pale mass in the frame is stock
    // and the one rust mass is the player. Six kinds, five inks, and the frame comes down to
    // fifteen pieces with no kind in it more than 5×.
    budget: 430, landmark: { kind: 'lmArch', color: 0x6a4a2a, color2: 0xb0503e, near: 4.5, scale: 1.4 },
    kinds: [
      // THE AISLE, ROOFED. First row in the table because it is the one thing here that cannot
      // be placed anywhere else: it needs a route with a verge on both sides.
      K('lanternstring', 'verge', 0.60, [1.0, 1.15], { color: 0x6f4c28, color2: 0xffd06a, cap: 8, across: true }),
      // …and the shoulder under it: three kinds, four or five pieces each, so the line reads as
      // a market rather than as one glyph repeated down a corridor.
      K('cratestack', 'verge', 0.30, [0.85, 1.55], { color: 0x8a6636, cap: 5 }),
      K('barrelpair', 'verge', 0.28, [0.85, 1.45], { color: 0x6f4c28, color2: 0x8a6636, cap: 5 }),
      K('sack', 'verge', 0.30, [0.8, 1.45], { color: 0xd8c8a0, cap: 4 }),
      // The verticals, moved off `open` and onto `edge`. From an ortho camera a pole is the
      // only thing that says market rather than warehouse, and a pole against the timber rail
      // is where a market hangs its colours; a pole in the middle of the floor is a hazard.
      K('bannerpole', 'edge', 0.10, [1.05, 1.45], { color: 0x6f4c28, color2: 0xb0503e, cap: 22 }),
      K('lanternpost', 'edge', 0.07, [1.0, 1.3], { color: 0x6f4c28, color2: 0xffd06a, cap: 18 }),
      // Stock against the rail — the stall backs.
      K('cratestack', 'edge', 0.10, [0.85, 1.55], { color: 0x8a6636, cap: 20 }),
      K('barrelpair', 'edge', 0.10, [0.85, 1.45], { color: 0x6f4c28, color2: 0x8a6636, cap: 22 }),
      K('sack', 'edge', 0.14, [0.8, 1.45], { color: 0xd8c8a0, cap: 26 }),
      // …and what is left in the open middle, at a third of the old rate, where the clump field
      // and the struct weight gather it into a few stalls instead of tiling the deck.
      K('sack', 'open', 0.022, [0.8, 1.45], { color: 0xd8c8a0, cap: 30 }),
      K('cratestack', 'open', 0.018, [0.85, 1.55], { color: 0x8a6636, cap: 24 }),
      K('barrelpair', 'open', 0.016, [0.85, 1.45], { color: 0x6f4c28, color2: 0x8a6636, cap: 30 }),
    ],
  },
  summithold: { // ★ WIND — the highest town, and the only element an empty plaza can carry
    // W2 · DECLUTTER — 0 -> 124, and the arrow points the other way for exactly one zone in
    // the game. The Summit Hold is the endgame hub, the plaza between the market and the climb
    // with the world tree's face behind it, and it is an olive checkerboard with a beam in it
    // because nobody ever wrote its table: `DRESSING` has no `summithold` key, so
    // `extractDressing` returns [] and the establishing frame contains ONE authored lamp post,
    // off the edge of it. Eight authored props in a 2 324-tile zone. The blind critic scored
    // its arrival frame the lowest of anything in the game and the reason was not clutter.
    //
    // ITS ELEMENT IS WIND. It is the highest town, halfway up the trunk, and a streamer reads
    // as wind only where nothing else moves — which is the one thing an empty olive plaza is
    // good for. So the answer is not to dress it like another room; it is to give it three
    // ribbons on a pole, all leaning the SAME authored way (see props.js windstreamer: the
    // lean is a constant, never a hash, because the whole read depends on every cloth in the
    // frame agreeing about the direction), and then to leave the floor alone. 124 pieces over
    // 2 324 tiles is 5 per hundred — the sparsest table in the file, and deliberately so.
    //
    // WHY THERE ARE TWO STREAMER `verge` ROWS. The rootway is the walked line and the
    // streamers belong along it, but a 4.3 u pole may not stand within three tiles of a portal
    // or the spawn (the ring apron grades its height limit 1.81 / 2.66 / 3.52 by distance) and
    // the rootway portal is four tiles from the spawn, so the whole of the aisle inside the
    // establishing frame is inside one apron or the other. The short row — scale 0.70–0.81,
    // drawn at 3.01–3.48 u — is under the three-tile limit and is what stands beside the
    // threshold; the full-height row picks up further out. Three streamers at three sizes in
    // the arrival frame, leaning one way, is the zone.
    //
    // The rest is a HOLD: barrels and crates against the rail in the hold's own timber, and
    // banner poles at the doors. `sack` is what §4.3 asks for at the hearth and it is not used
    // here — the sack is already in five zones and the repetition gate is four; the crate and
    // the barrel are in three and two, so the stores read is bought without spending the
    // budget. Four kinds, four inks, and the streamer belongs to no other zone.
    budget: 210, landmark: { kind: 'lmWindmast', color: 0x6a5236, color2: 0xd9a441, near: 4.5, scale: 1.6 },
    kinds: [
      K('windstreamer', 'verge', 0.45, [0.70, 0.81], { color: 0x6a5236, color2: 0xd9a441, cap: 8 }),
      K('windstreamer', 'verge', 0.30, [0.95, 1.30], { color: 0x6a5236, color2: 0xd9a441, cap: 8 }),
      K('windstreamer', 'open', 0.016, [0.90, 1.35], { color: 0x6a5236, color2: 0xd9a441, cap: 12 }),
      // The low layer, written ABOVE the crates on purpose: a barrel pair at 0.75–1.35 draws
      // at 0.90–1.62 u and a crate stack never draws under 1.5, so putting the barrels first
      // is what keeps the arrival frame's tall count at six with three poles already in it.
      K('barrelpair', 'edge', 0.18, [0.75, 1.35], { color: 0x6a5236, color2: 0x7d6a4a, cap: 22 }),
      K('barrelpair', 'open', 0.022, [0.75, 1.35], { color: 0x6a5236, color2: 0x7d6a4a, cap: 30 }),
      K('bannerpole', 'edge', 0.10, [1.0, 1.45], { color: 0x6a5236, color2: 0xb0503e, cap: 14 }),
      K('cratestack', 'edge', 0.08, [0.85, 1.55], { color: 0x7d6a4a, cap: 12 }),
      K('cratestack', 'open', 0.014, [0.85, 1.55], { color: 0x7d6a4a, cap: 18 }),
    ],
  },
  oakheart: { // ★ THE HOUSEHOLD AGAINST THE WOOD — everything hugs the wall, the centre stays bare
    // The deliberate INVERSE of the Boughmarket, and that contrast is what stops the game's two
    // brown-props-in-a-brown-room zones reading as one place: market stock stands out in the
    // open at an aisle shoulder; a household's stores stand against the wall it owns. The rows
    // that put loose lumps in the middle of the floor are the ones that go, and the mosspatch
    // cap of 270 in a 310-budget zone — effectively uncapped — comes down to a real number.
    // ── THE DECLUTTER PASS · 76 → 45, SIX KINDS → THREE ────────────────────────────────
    // The critic's note on this frame was three words long: "squirrel-coloured pots". It is
    // the cleanest §5.0 H2 failure in the game — `urnpair` at 0xa8683c sits 3.9 L* and 12
    // a*b* units from the default fur, drawn 1.06-1.65 u on a one-tile footprint, i.e. a
    // squirrel-sized, squirrel-coloured object, twenty-five of them, in the room a player
    // comes home to. Everything else in the frame was small brown lumps in the timber's own
    // value: ferns, moss cushions and plank stacks that this room has no reason to own.
    //
    // The hearth and the west-window light rig (world.js, S5) are the best pair of set pieces
    // in the game and they are what this table now exists to leave alone. So: eight urns, not
    // twenty-five; STACKED, at 1.5-1.9 u drawn, which is both the fix for H2 by size and the
    // right read (a household stacks its stores, it does not leave them lying about); and
    // re-inked to unglazed cream, which is 22.8 L* and 27.8 a*b* off the fur — a value the
    // squirrel standing in front of them is not. Four sacks. The bracket fungus keeps the
    // vertical, where nothing else in the room grows. Nothing at all on the open floor.
    budget: 120, landmark: null,   // (its hearth is one of the level's own props now: generateOakHeart)
    kinds: [
      // THE HOUSEHOLD'S WORD, and the Oak's alone. Against the wall, stacked, cream.
      K('urnpair', 'edge', 0.30, [1.28, 1.60], { color: 0xd9b98a, color2: 0x8a6a44, cap: 6 }),
      K('sack', 'edge', 0.08, [0.95, 1.30], { color: 0xbfa878, cap: 4 }),
      // (the bracket fungus grows on the wall itself now, and the wall is treeroom.js's)
    ],
  },
  roost: { // ★ NESTS ON THE LEDGES, CLOTH ON THE POLES — the colony on the height
    // A nest sitting on flat open deck, attached to nothing, was the most obviously procedural
    // object in the game: nests belong on the EDGES. So the count moves off `open` and onto
    // `crest`, where a nest of pale eggs on a ledge top is a thing no other zone can say, and
    // the signal cloth goes up — the green banner is the only saturated colour in a grey frame.
    // ── THE DECLUTTER PASS · 65 → 45, SEVEN KINDS → THREE ──────────────────────────────
    // 7/10 already, and the critic's one complaint was exact: "eight identical plank pairs".
    // Nineteen plank stacks lying flat on an open deck are the whole clutter of this frame —
    // random lumber on a lookout, at one size, in the deck's own timber — and §5.3 retires
    // `planks` from `open` game-wide for precisely this. With them go the lawn and the moss
    // cushion, which are a Meadow's vocabulary transplanted onto a colony roost forty units
    // up a tree: nothing soft grows here.
    //
    // What is left is the row this zone was already winning with. A nest of pale eggs on a
    // LEDGE TOP is the best "only here" statement in the file — no other zone has a reason to
    // put anything on a wall top, and a nest says a bird chose that spot. It goes from 23 to
    // 30-odd and gains a real size spread, four banner poles keep the deck corners, three
    // sacks keep the wall feet, and the mast is left alone to be the skyline.
    budget: 100, landmark: null,   // (its mast is one of the level's own props now: generateRoost)
    kinds: [
      // Three sacks at the wall feet — ahead of the nests in the table, because rows are laid
      // in TABLE ORDER onto tiles no earlier row took and a capped-at-three kind that goes
      // second gets nothing at all.
      K('sack', 'edge', 0.030, [0.9, 1.25], { color: 0xbfa878, cap: 3 }),
      // …and a few nests on the deck's own lips, where the colony has spilled off the rock.
      K('twignest', 'edge', 0.13, [0.95, 1.45], { color: 0x7a5c34, color2: 0xe6ddc4, cap: 12 }),
      // (the cloth hangs on the wall now, treeroom.js: a pole on the floor stood up through the ledge over it)
    ],
  },
  meadow: { // ★ THE WATERLINE — the field is empty so the pond rim can be the event
    // W2 · DECLUTTER — 527 -> 241. The table has claimed since the vocabulary pass that the
    // waterline is the zone ("THE SIGNATURE ROW — untouched") and the placer has never put one
    // reed on it: `shore` was measured against the RENDERED WATER, and a carved bank ring sits
    // between the water and the grass (see pondBasin). The zone's whole stated idea was a
    // comment. It is now 13 reeds and 9 lily pads on a pond that had NOTHING, and everything
    // the blind critic marked down is what paid for them.
    //
    // The critic read the arrival frame as "ten identical grass tufts at near-even spacing",
    // remembered as "a grey boulder on the rise" — and the grey boulder IS the landmark. A
    // waymark cairn under a signboard cannot read as a waymark while 55 grey rubble pieces of
    // the same ink lie scattered through the same grass, so cutting the grit outright is worth
    // more to the beacon than anything done to the beacon: it becomes the one grey thing in a
    // green frame.
    //
    // THE BEACON WAS CROPPED, AND THE FIX IS `near`, NOT `scale`. The ortho rig sits at yaw
    // π/4, so screen-up is world (-0.45, +0.771, -0.45) per unit and NORTH IS STRAIGHT UP the
    // frame. At near 4.5 the anchor search took (5,32) — two west, four NORTH of the spawn —
    // which puts the base 4.94 of the frame's 6.5 half-heights above centre before the piece
    // is one unit tall: the signboard was off the top edge in the shipped frame, and making
    // the piece bigger (the plan's "beacon 1.4×") only pushes more of it out. near 4.0 lands
    // (8,32) instead — one east, four north — where the base sits 2.24 up and 1.2× (4.7 u)
    // tops out at 5.85 of 6.5, whole, with the sky above it. Nearer still reads better again
    // ((10,34) at near 3.4 sits BELOW centre and would take 2.5×) but is not available: the
    // ring apron reserves three tiles round the spawn and its own test measures the landmark
    // too, so an anchor inside Chebyshev 4 of the spawn or an exit cannot carry a tall piece.
    // Nothing else within 5 tiles reaches 0.7 × its height (§5.0 H3).
    //
    // Cut entirely: mosspatch (98 — the cushion the owner photographed; §5.3 retires it
    // game-wide), rubble (55 — scree does not belong on grass), stump (14 — the Drey owns cut
    // wood), and every `crest` row (89 — beading each copse crown with a tuft is the picket
    // fence the vine comb was cured of). Tussock 319 -> 119. The field stays a field: this is
    // the first OPEN zone in the game and the emptiness is the point — 12 pieces in the
    // arrival frame against the shipped 20, and none of the five kinds appears more than 5×.
    budget: 700, landmark: { kind: 'lmBeacon', color: 0x94897a, color2: 0xa8703a, near: 4.0, scale: 1.2 },
    kinds: [
      // ROW ORDER IS COMPOSITION. Kinds are laid in table order onto tiles no earlier kind
      // took, so the rare silhouette-carrying rows go FIRST and the ground cover fills in
      // around them — the file's own rule, and the reason the old table's two tree rows
      // (written last, behind a 190-cap verge grass row) landed nothing where a player walks.
      //
      // THE SIGNATURE ROWS, and they go first because the pond is what this zone is FOR: the
      // bank tiles are `edge` as well as `shore`, so with the tree rows above them the reeds
      // were being out-bid on their own waterline (13 reeds vs 9). Reeds stand on the bank the
      // basin fix finally exposes; the pads float on the water itself, the first kind in the
      // game allowed to. One pale bud per pad is the zone's entire accent budget.
      K('reeds', 'shore', 0.80, [1.0, 1.8], { color: 0x6f8a3e, cap: 44 }),
      K('lilypad', 'shore', 0.30, [0.8, 1.6], { color: 0x437a34, color2: 0xe8d6e4, cap: 9 }),
      // The bodies. They move off `open` onto `verge` and `edge`, which is the whole reason
      // the arrival frame has anything at eye level in it at all: a sapling dropped anywhere
      // in 4 100 tiles of field is a tree you never see (3 % of the map is in frame, so an
      // even scatter puts 3 % of itself where the player is standing), while the path shoulder
      // and the copse feet are 3.2× and 2.5× concentrated toward the arrival. The field gets a
      // horizon and the walk line gets flanked without one more piece in the middle of it.
      // NB the ink: props.js `sapling` takes C1 as the LEAF and hardcodes its trunk, so every
      // table in this file that authored `color: 0x4a3524, color2: 0x437a34` has been drawing a
      // sapling with dark-brown foliage — visible as near-black blobs in the shipped Meadow
      // frame. The two colours are swapped here to what the row plainly meant. (The same defect
      // is in the drey and glade rows; the Drey's is W1's.)
      // fix/tree-collision phase 2 — THE SAPLING ROWS ARE GONE FROM THIS ZONE. 54 of them were
      // drawn here and every one was walk-through: this scatter hashes its positions out of the
      // tile grid inside the client, so the level cannot make the ground under them solid (paint
      // a tile and the same hash simply picks another). They are planted by generateMeadow now,
      // as props on tiles it makes non-walkable, in this same green and this same size range.
      // Everything else in the vocabulary stays: grass, logs, stumps and flowers are ground cover
      // and walking through them is not what was reported.
      K('logfall', 'verge', 0.09, [1.1, 1.7], { color: 0x4a3524, color2: 0x437a34, cap: 24 }),

      K('logfall', 'edge', 0.075, [1.0, 1.8], { color: 0x4a3524, color2: 0x437a34, cap: 26 }),

      // The path shoulder, at full strength: grass crowding the worn line is what makes the
      // line a path across an open field rather than a stripe of paler dirt. Its top scale
      // comes down 2.0 -> 1.9 for the same reason the open row lost its: at 2.0 a tuft stood
      // near player height in open field, where a mob could hide behind it.
      K('tussock', 'verge', 0.34, [1.0, 1.9], { color: 0x5e8e3a, cap: 60 }),
      // …and the rest of the lawn mown to a third, at three scale steps (H4: a kind with more
      // than three instances in frame carries a spread >= 0.6, or it draws as one glyph
      // repeated — this one carries 1.20 and its five in-frame tufts gather at nnCV 0.40).
      K('tussock', 'edge', 0.12, [0.7, 1.3], { color: 0x5e8e3a, cap: 24 }),
      K('tussock', 'open', 0.007, [0.7, 1.6], { color: 0x5e8e3a, cap: 20 }),
      K('tussock', 'moss', 0.09, [0.7, 1.4], { color: 0x5e8e3a, cap: 44 }),
    ],
  },
  bramblewood: { // ★ THE THORN CORRIDOR — all shoulder and no open ground
    // The dark twin of the meadow, and the pairing only works if the two are opposites: the
    // meadow is open ground with a shouldered path, the bramblewood should be nothing BUT
    // shoulder. It was failing at that because `bramble/any` at 0.055 blanketed all 5 300 tiles
    // at one density — the off-path thorn was as thick as the verge thorn, so the "path through
    // thorn" idea was invisible and forty repeats of one silhouette read as a texture. The two
    // `any` rows lose three quarters of their count; the two verge rows keep every piece.
    //
    // THE DECLUTTER PASS (547 → 380, 8 kinds → 4). The blind critic scored this frame 2/10 and
    // remembered nothing in it, which is what a corridor made of everyone else's vocabulary
    // looks like: the moss cushion (130), the path grit (60) and the red caps (36) were all
    // borrowed, and between them they were more than a third of the zone. They go, and the
    // count they were spending goes to the two nouns nobody else has — the thorn and the dead
    // trunk. Fewer, BIGGER: bramble now starts at 1.2 and the snags roughly double, so the
    // corridor is closed by a handful of masses you cannot walk through rather than by forty
    // repeats of one silhouette.
    //
    // The thorn ball is also re-inked near-black (0x2c3a20 → 0x1c1a10). At L* 0.225 against the
    // thornling's 0.293 it was the mob's own value at the mob's own size — the render pass found
    // the thornling disappearing into it — and the fern was worse (L* 0.302, one hundredth off
    // the mob). The fern leaves that class by SIZE instead of by ink: it grows to 1.1–1.8, so a
    // fern is now clearly a plant twice the height of the thing hunting you.
    budget: 380, landmark: { kind: 'lmStandingstones', color: 0x8a8474, color2: 0x1c1a10, near: 4.5 },
    kinds: [
      // fix/tree-collision phase 2 — the snag row moved into generateWarren, which plants this
      // zone's dead wood on solid tiles (and the thorny understorey world.js used to hash onto
      // the cave edges with it). 61 snags and 54 thicket trees were walk-through here, the worst
      // count in the game, in the zone a player fights through.
      K('logfall', 'open', 0.010, [1.0, 1.6], { color: 0x37291a, color2: 0x1a2612, cap: 42, snug: true }),
      // A path THROUGH thorn is the whole idea of a bramblewood, so the thorn closes on it.
      // Both rows kept at full strength — they are the zone.
      K('bramble', 'verge', 0.34, [1.2, 1.9], { color: 0x2f2718, color2: 0x1c1a10, cap: 170 }),
      K('fern', 'verge', 0.10, [0.85, 1.5], { color: 0x1a2612, cap: 60 }),
      // Fern moves off the open ground it used to blanket and onto the WALL FEET, where the
      // thicket meets the rock. It is the one green in the zone and it belongs at the foot of
      // something, not sprinkled across the middle — and it is inked two steps DOWN from the
      // thornling (L* 0.135 against the mob's 0.293) so the mob reads out of it rather than
      // into it. The old 0x2f4f26 was L* 0.302: the mob's own value, at the mob's own size.
      K('fern', 'edge', 0.11, [0.85, 1.5], { color: 0x1a2612, cap: 70 }),
      K('bramble', 'any', 0.014, [1.3, 2.0], { color: 0x2f2718, color2: 0x1c1a10, cap: 40 }),
      // No crest row: the corridor's walls are hedge now (world.js EDGE_TREATMENTS), low beside a door.
    ],
  },
  cellar: { // ★ STORES AGAINST THE WALL, ROT CLIMBING THEM — in the dark, and never in the open
    // The Cellar shares barrels, crates and sacks with the Boughmarket, so halving both the
    // same way would have made them CONVERGE. The separator is orientation: market stock stands
    // out in the open at an aisle shoulder, cellar stock is pushed against the wall it is stored
    // along, in the dark, with fungus growing up it. So the surviving count here goes to `edge`
    // and `verge` and the open floor empties.
    //
    // The red caps also come down by two thirds. Twenty evenly-sprinkled bright-red objects in
    // the darkest room in the game is both the loudest procedural tell in the zone and a
    // gameplay cost: 0x9a5040 is close to an enemy tell, and training a player to ignore red is
    // not something scenery should be doing.
    //
    // THE DECLUTTER PASS (390 → 254, 10 kinds → 4). This zone scores 9 on the shipped rubric
    // and 7 with the blind critic, so §4.2 marks it "kinds only" and §4.3 says the round-2
    // revert was the correct call — nothing here is recomposed. Five vocabularies leave so that
    // the Cellar OWNS what it is: the vat rack, the barrels along the walk, the sacks and the
    // rot on the wall. The grit (115 pieces across two rows) is the Hollow Deep's and the
    // Scarp's, the moss cushion is retired game-wide, the egg sacs are the Warren's, the mint
    // glowcap is the accent this table's own comment already argued against, and the crate is
    // the Boughmarket's — the one kind that was making the two stores rooms converge.
    //
    // "Seven barrels of one glyph" is the critic's tell and it is a SCALE note, not a count
    // note: 0.9–1.3 is not a ladder. Both barrel rows open to 0.85–1.7, so the frame gets
    // stacked stock at two obviously different sizes and the ≤ 5-in-frame budget buys two reads
    // instead of one repeated five times.
    budget: 540, landmark: { kind: 'lmVats', color: 0x6f4c28, color2: 0x4e7c4a, near: 4.5 },
    kinds: [
      K('barrelpair', 'open', 0.011, [0.85, 1.7], { color: 0x6f4c28, color2: 0x8a6636, cap: 22 }),
      K('sack', 'edge', 0.050, [0.85, 1.45], { color: 0xbfa878, cap: 56 }),
      // Fungus on the VERTICAL is the honest cellar-damp read, and the only row here growing on
      // walls rather than on floor. Kept at full.
      K('shelffungus', 'edge', 0.10, [0.9, 1.5], { color: 0xc0a860, face: true, cap: 80 }),
      K('shroomcluster', 'any', 0.010, [0.9, 1.4], { color: 0x9a5040, color2: 0xd8ccae, cap: 42 }),
      // A cellar floor is a route between stores, so the route gets stock stacked along it and
      // fungus in the damp at its margin. The best-conceived row in the zone; kept at full.
      K('barrelpair', 'verge', 0.16, [0.85, 1.7], { color: 0x6f4c28, color2: 0x8a6636, cap: 48 }),
      K('shroomcluster', 'verge', 0.085, [0.9, 1.4], { color: 0x9a5040, color2: 0xd8ccae, cap: 30 }),
      // The one crest row kept. Red caps on the wall tops of a room whose word is the red cap
      // is the same idea one level up; the cushion and the mint accent that were beside it are
      // the beading §5.3 retires and the accent this table already argued against.
      K('shroomcluster', 'crest', 0.045, [0.8, 1.15], { color: 0x9a5040, color2: 0xd8ccae, cap: 20 }),
    ],
  },
  warren: { // ★ SILK ACROSS THE ROUTE, BONE UNDERNEATH — the web is on the LINE, never on the floor
    // The Warren carried more `any` rows than any zone in the game — web, thorn and fern all
    // blanketing every tile regardless of context — so the frame was three glyphs repeated at
    // constant spacing over the whole plane, which is the strongest procedural tell there is,
    // in the one zone that ought to be all thicket and clearing. Worse, the web was on the
    // FLOOR: silk hangs, and a web scattered flat on open ground is the wrong axis.
    //
    // Two decisions give it a signature its neighbour cannot copy. Web moves onto the walked
    // line, the wall faces and the wall tops and comes off open floor almost entirely. And FERN
    // LEAVES THIS ZONE — it was shared with the Bramblewood next door and the Cellar, and it was
    // the single biggest reason the Warren did not read as its own place. Bramblewood keeps the
    // fern; the Warren keeps the silk.
    //
    // The bone is also retinted off the floor's own value (0xcfc6ae → 0xeae4d2). Bone is the
    // Broodmother's word and it was beige on beige — the shock of the zone, camouflaged.
    //
    // THE DECLUTTER PASS (488 → 285, 8 kinds → 4). The critic scored this 6/10 and remembered
    // "three thorn-stars at equal spacing", which is §5.0 H4 exactly. The three it saw are the
    // `bramble/any` row — (5,17), (5,21), (5,23), one column, one size — and the fix is in two
    // parts, because the row itself cannot simply go.
    //
    // §4.2 says "bramble, verge only", and that was written without the number: this zone has
    // 5 297 walkable tiles and 150 of them are `verge`. Verge-only thorn is fifteen brambles in
    // the whole Tangled Warren, in the zone §4.3 describes as all thicket and clearing — the
    // emptier-and-no-better failure §5 names. So `any` STAYS and is cut to a third with a real
    // scale ladder instead: 1.0–2.1 is a spread of 1.1 against H4's 0.6 floor, and a row of
    // three at three different heights is a thicket rather than a stencil. `verge` keeps its
    // full strength and gets the cap it can actually spend.
    //
    // The moss carpet (120), the grit (37) and the red caps (19) are the Meadow's, the Meadow's
    // and the Cellar's, and they were a third of the zone. Four kinds are left and all four are
    // hers: the silk, the bone, the thorn and the dead trunk.
    //
    // §5.0 H2: `bramble 0x3a3020/0x2f4326` is on the offender list — at L* 0.225 it is the
    // thornling's own value at the thornling's own size, and the render pass found the mob
    // disappearing into it. It takes the Bramblewood's re-ink (0x2f2718 / 0x1c1a10), which is
    // two steps down and makes the thorn the dark the mob reads OUT of.
    budget: 860, landmark: { kind: 'lmBrood', color: 0x3e2c1c, color2: 0xd8d2c4, near: 4.5 },
    kinds: [
      // fix/tree-collision phase 2 — the snag row moved into generateWarren (solid tiles).
      K('bonepile', 'open', 0.022, [0.8, 1.6], { color: 0xeae4d2, cap: 86 }),
      // The one route through is the one she has webbed hardest. All the verge rows kept — and
      // their caps now add up to less than the 150 tiles the class actually holds, so the row
      // order is a priority rather than a monopoly.
      K('webveil', 'verge', 0.20, [1.0, 1.6], { color: 0xd8d2c4, face: true, cap: 70 }),
      K('bramble', 'verge', 0.26, [0.9, 1.9], { color: 0x2f2718, color2: 0x1c1a10, cap: 46 }),
      K('bonepile', 'verge', 0.11, [0.8, 1.5], { color: 0xeae4d2, cap: 38 }),
      K('webveil', 'any', 0.009, [0.9, 1.5], { color: 0xd8d2c4, face: true, cap: 48 }),
      // The thicket off the path: a third of what it was, at three heights instead of one.
      K('bramble', 'any', 0.006, [1.0, 2.1], { color: 0x2f2718, color2: 0x1c1a10, cap: 40 }),
      // Silk on the vertical and on the wall tops — where it hangs from, which is the point.
      // This is the one crest row that survives: §5.3 retires the tuft/cushion/cap beading, but
      // web on a wall top is not beading, it is the thing the web is anchored TO.
      K('webveil', 'crest', 0.12, [0.8, 1.15], { color: 0xd8d2c4, cap: 44 }),
    ],
  },
  roots: { // ★ ARCHITECTURE YOU WALK UNDER — the only zone whose dressing is at head height
    // Three of the game's underground zones (here, Rotheart, the Cellar) were all reading as a
    // floor of red toadstools, so each has been given one axis to own. The Roots owns the ARCH:
    // a root humping out of the ground and back in, with green falling off the lips around it.
    // Its arches were also all landing at one scale and one yaw — three croquet hoops in a row —
    // so the scale range opens up and the count comes down; a thing you walk under has to be
    // big enough to walk under. The confetti rows (`shroomcluster/any`, `fern/any`) go.
    //
    // THE DECLUTTER PASS (357 → 212, 8 kinds → 3). The blind critic remembered this frame as
    // "twin nested root arches" and scored it 3/10: the size range opened but the COUNT did not
    // come down far enough, so 26 arches on 2 355 tiles still put two of them in one frame at
    // near-identical offset — which reads as a repeated prop, not as a threshold. Ten arches
    // now, on the walk line's shoulder rather than on open ground, at 1.6–2.6 so the largest is
    // three metres of root you genuinely walk under and no two can be mistaken for a pair. (The
    // OTHER half of "the arch, duplicated" was never a second prop at all — it was `lmRootgate`
    // itself, a 2.6 torus with a 2.1 torus nested inside it; see props.js.)
    //
    // Everything the Rotheart also says is gone: the red caps, the mint glow, the grey grit and
    // the moss cushion were 221 of the zone's 357 pieces and all four belong to a neighbour.
    // What is left is the arch, the green falling off the lips, and the fern.
    //
    // THE FERN IS INKED TWICE, ON PURPOSE. §5.0 H2 forbids any kind in the actors' silhouette-
    // and-colour class — drawn 0.5–1.3 u, one tile, within 0.15 L* of the thornling's 0x3a4a26
    // — and the old roots fern (0x2f4f26 at 1.27 u) was dead centre of it, which is the "the
    // thornling vanishes on dark ground" finding for this zone. There are only two ways out of
    // that class and this zone needs both, because it needs a MAT and a BODY and has one kind
    // left to make them from:
    //   • the verge/edge rows leave by SIZE — 1.3–1.9 draws 1.65–2.41 u, always above the
    //     class, so a shoulder fern is plainly a plant twice the height of the thing hunting
    //     you. These are the zone's second silhouette after the arch.
    //   • the `moss` row leaves by INK — 0x1a2612, the same near-black green the Bramblewood's
    //     re-ink established (L* 0.135 against the mob's 0.293), drawn small at 0.75–1.05 so it
    //     is a damp mat on the patch field rather than a body.
    // One kind at two scale bands three steps apart is a hierarchy, not a repetition; it is the
    // same move the standing stones got, and it is what keeps a three-kind zone from being bare.
    budget: 470, landmark: { kind: 'lmRootgate', color: 0x4e3a24, color2: 0x3f6330, near: 4.5 },
    kinds: [
      // THE SIGNATURE ROW — ten, on the shoulder of the route, at a scale you cannot mistake
      // for a croquet hoop.
      K('rootarch', 'verge', 0.20, [1.6, 2.6], { color: 0x4e3a24, cap: 10 }),
      // GREEN FALLING OFF EVERY LIP was the other half of the signature, as `vinehang/brink`,
      // and the Underbough has no `brink`: the class is ELEVATED floor touching open void, and
      // measured on the shipped tree this zone offers zero such cells at any seed. The row was
      // authored at cap 110 and has been placing nothing, so the signature it names was only
      // ever half present. It is deleted rather than re-aimed, because the idea it carries is
      // already on screen on the crest row below — the same vine, hanging off the wall tops.
      // The BODY fern: big, at the path shoulder and the wall feet, out of the actor class by
      // size. A root cellar's green grows where the damp is — against the rock and along the
      // route — not sprinkled over the middle, so there is no `open` or `any` row here at all.
      K('fern', 'verge', 0.16, [1.3, 1.9], { color: 0x2f4f26, cap: 12 }),
      K('fern', 'edge', 0.09, [1.3, 1.9], { color: 0x2f4f26, cap: 46 }),
      // The MAT fern: small, near-black, only on the tiles the ground-patch field already reads
      // as overgrown, so the damp has one material instead of a stain and a sticker.
      K('fern', 'moss', 0.13, [0.75, 1.05], { color: 0x1a2612, cap: 74 }),
      // The one crest row kept: vine falling off the wall tops is the same idea one level up,
      // and `over` is what makes it hang past the block rather than stand on it.
      K('vinehang', 'crest', 0.30, [0.85, 1.2], { color: 0x3d6a30, cap: 70, over: true }),
    ],
  },
  canopy: { // ★ NESTS ON TOP, CURTAINS BELOW — the only zone with sky underneath it
    // Four fern rows plus two tussock rows all resolved to the same dark-green spike at ortho
    // distance, so fifty identical triangles read as a noise texture rather than as vegetation —
    // and a fallen log lying on a bough top is the one thing that does not read as "up high".
    // The zone keeps what only IT can say: nests above, vines falling off the lip below, and
    // the eye always finding a hanging edge. `fern/any`, `tussock/open` and `logfall/open` go
    // entirely; the crest rows that carry the bough-tops stay.
    //
    // THE DECLUTTER PASS (239 → 170, 8 kinds → 3). The blind critic scored this 4/10 and
    // remembered "nine tufts ringing the rim" — which is the diagnosis, not a complaint about
    // density: the zone's whole idea is that there is SKY under the floor, and what it had put
    // along every rim was a LAWN. Tussock on a bough top, a moss cushion on a bough top and a
    // fern beaded along every crest are three names for one green triangle at ortho distance,
    // and all three say "meadow" in the one zone that must not. They go, with the bracket
    // fungus and the two saplings. The rim keeps only what can ONLY be up here: the vine
    // falling off the lip, and the nest.
    //
    // §5.0 H2: the fern (0x35592c at 1.27 u) sat inside the thornling's silhouette-and-colour
    // class. It leaves by SIZE — 1.25–1.85 draws 1.59–2.35 u — which also turns it from one
    // more triangle in the noise into the zone's one body at the verge.
    //
    // §5.0 H3, "the perch made to read": the Moonowl's forked bough is the best idea in this
    // zone and in the shipped frame it is a dark stick at the top edge against dark teal. The
    // plan asked for 1.4×; that was rendered and REJECTED, and the reason is a fact about the
    // rig rather than about taste — the gameplay camera is orthographic at VIEW_SIZE 13 /
    // zoom 2, so the frame is about 13 world units tall, and `lmMoonperch` is already 5.8 u.
    // At 1.3× it is 7.5 u: the fork and the feathers go off the top edge and what is left in
    // frame is a featureless dark tower, which is the defect, larger. A landmark that does not
    // FIT the arrival frame cannot be the thing you remember it by.
    //
    // So it reads by VALUE instead, which is what was actually wrong with it: 0x4a3524 on this
    // palette's dark teal is one step of luminance, and the piece was a silhouette with no
    // silhouette. The bark goes to 0x8a6a44 — moonlit bark, three steps up, the lightest warm
    // thing in a cold frame — and the feather drops from 0xc8d8e8 to 0xe4eef8 so the five
    // cords read as feathers rather than as scratches. 1.1× is as much size as the frame has,
    // and `near` stays at 4: at 3 the piece is 5.94 u drawn three tiles from the exit ring and
    // `test/zonedress.mjs`'s apron gate rejects it (limit 3.52 u at that distance), which is
    // the gate doing exactly its job — a landmark this tall standing that close would put
    // itself between the camera and the door.
    //
    // `budget` is 460 against 155 placed, and that is not a mistake: with four rows on a
    // 1 063-tile map every one of them hits its CAP, so the caps are the control here and the
    // budget's only job is to keep the scale factor from throttling them (§ the budget block —
    // it is bidirectional, so a small map fills in).
    budget: 460, landmark: { kind: 'lmMoonperch', color: 0x8a6a44, color2: 0xe4eef8, near: 4, perch: true, scale: 1.1 },
    kinds: [
      // THE SIGNATURE ROWS — vines off every lip, nests on every bough. Kept at full, and now
      // carrying the zone instead of sharing it with a lawn.
      //
      // …minus `vinehang/brink` (cap 150), deleted as dead. The Canopy's bough-tops are drawn as
      // wall blocks, not as elevated floor, so `brink` — ELEVATED floor touching open void — has
      // zero cells here at any seed, and "vines off every lip" has in fact been coming entirely
      // from the `crest` row two lines down. The zone loses no vine and no count by saying so.
      K('fern', 'verge', 0.16, [1.25, 1.85], { color: 0x35592c, cap: 26 }),
      // A THIRD of this zone's frame is bough-tops nothing could reach. They are the branches
      // of the world tree: nests and curtains of leaf falling off their sides — and nothing
      // else, now that the tuft/cushion/fern beading (§5.3) is off them.
      K('vinehang', 'crest', 0.22, [0.9, 1.25], { color: 0x3d6a30, cap: 88, over: true }),
      K('twignest', 'crest', 0.14, [0.95, 1.35], { color: 0x7a5c34, color2: 0xe6ddc4, cap: 40 }),
    ],
  },
  glade: { // ★ THE GARDEN — a big mown lawn and one flowering structure
    // W2 · DECLUTTER — 316 -> 125. The blind critic gave this zone 7/10, the third best frame
    // in the game, and gave it 0 on ONE axis: "fourteen identical bushes tiling the left half".
    // Those are `mosspatch` — the cushion the owner photographed and asked about by name — and
    // there were thirteen of them in the establishing frame beside thirteen tussocks. So the
    // edit here is narrow on purpose (§5.1: a zone that already works is touched for kinds,
    // not for count): the cushion goes with §5.3, and with it the path grit, the crest ferns,
    // the crest tufts and the stump — 10 authored inks come down to 4, and 7 kinds to 3.
    //
    // WHAT IT IS NOW. A lawn is defined by what is NOT on it and the only cultivated thing in
    // the game is standing right here, so: the trellis at 1.2× (4.2 u — it is the smallest
    // landmark in the file and the critic still named it the one genuinely memorable object in
    // the game), the lawn MOWN (the open, moss and edge rows drop to 0.60–1.20 scale and a
    // fifth of their caps, so the grass is short and gathered into stands at nnCV 0.57 rather
    // than tiled), the groomed verge kept at full strength because the shoulder of the walked
    // line is the one place a garden's grass should be long, and the pond finally FRINGED.
    //
    // §4.3 asks for two trellises and for a bigger one, and this ships ONE at 1.2×. Both
    // limits were found by render, not by argument. Two: §5.0 H3 is a hard rule and it names
    // the failure by example — the Roots' twin arches, the Depths' duplicated arch, the
    // Bramblewood's four equal stones — a second copy of the signature is how a zone stops
    // having one. Bigger: the anchor search puts this piece at (10,21), 8.5 of the frame's
    // 10.4 half-widths to the right, and the trellis is a WIDE rail rather than a mast, so at
    // 1.7× it hangs off the right edge and at 2.1× — with the (8,29) anchor `near: 4.0` finds —
    // it lands edge-on to the camera and foreshortens into a bare post. 1.2× is the largest
    // that stays whole from this vantage. The critic already scores B = 2 here; the axis this
    // zone loses on is repetition, and that is what the cushion cut buys.
    //
    // The ink fix, as in the Meadow: props.js `sapling` takes C1 as the LEAF and hardcodes its
    // trunk, so `color: 0x4a3524, color2: 0x4c8438` has been drawing this zone's saplings with
    // dark-brown foliage. C1 is now the leaf green the row plainly meant.
    budget: 400, landmark: { kind: 'lmTrellis', color: 0x8a6636, color2: 0xe4a0c8, near: 4.5, scale: 1.2 },
    kinds: [
      // THE FRINGED POND. `shore` placed ZERO here for the same reason it did in the Meadow
      // (see pondBasin in this file): the koi pond is carved, so the bank belongs to neither
      // the water nor the grass. generateGlade used to paper over it with nine `bush` props at
      // scale 0.45 pretending to be reeds; those are deleted in the same commit and this row
      // puts twelve real ones on the real bank.
      K('reeds', 'shore', 0.60, [1.0, 1.7], { color: 0x7a9646, cap: 44 }),
      // The young trees, off `open` and onto the walked line's shoulder and the tree-line foot
      // — the same move as the Meadow's, and for the same reason: 3 % of this map is in the
      // arrival frame, so a body scattered evenly is a body nobody sees.
      // …and the `verge` half of that move never happened. The Glade has NO worn route — the
      // trail field finds no walked line in a zone whose spawn and single exit sit ten tiles
      // apart across open lawn — so `verge` has zero cells here while the Roots (93) and the
      // Canopy (118) both have plenty. Two rows were aimed at it: `sapling/verge` (cap 24) and
      // `tussock/verge` (cap 90, and the comment below called it "the only long grass in the
      // zone"). Both have always placed nothing, which is why this garden has no long grass at
      // all. They are deleted here as the dead rows they are; giving the Glade a groomed verge
      // is a TERRAIN change (it needs a route), not a dressing one, and is not this pass's.
      // fix/tree-collision phase 2 — the sapling row moved into generateGlade for the same reason
      // the Meadow's did: a tree the client places cannot be made solid from level data.
      // …and the MOWN lawn: short (0.60–1.20, drawn under 1.4 u, so no tuft is ever a thing a
      // mob can stand behind), thin, and clumped into stands by the clump field.
      K('tussock', 'edge', 0.08, [0.60, 1.15], { color: 0x53853a, cap: 24 }),
      K('tussock', 'open', 0.011, [0.62, 1.18], { color: 0x53853a, cap: 30 }),
      K('tussock', 'moss', 0.05, [0.65, 1.20], { color: 0x64983f, cap: 36 }),
    ],
  },
  firsthollow: { // ★ THE ONE LEGIBLE LINE — the tutorial, and mostly bare ground
    // Its distinctness is EMPTINESS: the only zone that is mostly clear floor, so the worn line
    // from the spawn to the way out is the loudest thing in it. The six identical red mushrooms
    // evenly spread across the establishing frame were both the clearest procedural read in the
    // game and a UX cost — they are the highest-saturation objects on screen, at eye level, in
    // the frame where a new player is learning what is worth clicking. Cut to a couple.
    //
    // ── THE DECLUTTER PASS · 146 → 70, SIX KINDS → TWO ─────────────────────────────────
    // The blind critic scored this frame 1/10 — the worst in the game — and its two tells were
    // "seven even red caps" and "no threshold at all". Both are answered upstream of this table
    // (generateFirstHollow: the ring is three tan caps at the den now, and the den MOUTH is the
    // zone's signature — a broadleaf at 1.4x with a fallen log across from it, either side of
    // the trail out). What the table owes that edit is EMPTINESS, and the note above already
    // said so: this is the one zone whose distinctness is bare ground, and it was carrying six
    // kinds — five of which four other green zones also carry — over a 575-tile map.
    //
    // So it keeps exactly the two rows that are about the LINE. Grass shouldering the worn route
    // is the cheapest wayfinding the game has and it is the row this zone was built around; a
    // fallen log is the only body, and a body is what makes a lawn read as somewhere rather than
    // as a texture. Everything else — the cushion, the fern, the grit, the red caps and both
    // crest rows — is vocabulary four other zones already own, and in the tutorial it is also a
    // teaching cost: every extra glyph is one more thing a first-time player has to learn not to
    // click on.
    // Rows are free — what §5.2 budgets is KINDS — so the grass keeps three of them, at three
    // scales, and they are what carries the whole count. One glyph at three sizes on three
    // different reasons (a path shoulder, a damp patch, a gathering against structure) is the
    // opposite of the same glyph at even spacing, which is the tell this pass exists to erase.
    budget: 90, landmark: null,
    kinds: [
      // The one body, and the only silhouette on the lawn that is not authored. First in the
      // table so it claims its ground before the grass fills in; `snug` keeps it against a wall
      // foot, so the open middle of the nook stays open.
      // TWO ROWS, TWO SIZES. One row of fallen timber gives the placer one hash per tile and no
      // guarantee that the two pieces it lands differ — the first cut of this zone put two logs
      // of the same length at the same angle in the arrival frame, which is the "one glyph
      // repeated" tell wearing a different noun. Split into a big one on the open lawn and a
      // couple of smaller ones on their own stream, the SIZES are authored rather than hoped
      // for, and §5.0 H4's three scale steps are structural. (Both rows stay on `open` and
      // `snug`: a 3.4-unit log needs floor on every side, which is exactly what `edge` — a tile
      // against a wall — cannot promise.)
      K('logfall', 'open', 0.010, [1.35, 1.70], { color: 0x4a3524, color2: 0x54803a, cap: 1, snug: true }),
      K('logfall', 'open', 0.012, [0.80, 1.10], { color: 0x4a3524, color2: 0x54803a, cap: 2, snug: true }),
      // THE VERGE — the row the zone is built around, and the one real change to how it is
      // DRAWN. It shipped at [1.1, 1.7], which is 1.97 u at the top: over TALL_H, so the placer
      // treated every blade of grass as a silhouette and refused to put two on neighbouring
      // tiles. A path shoulder that may not be continuous is not a shoulder, which is why the
      // critic saw "ten even tufts" here and in the Meadow — the tall rule was spacing them out
      // on purpose. Brought under 1.4 u drawn, the row becomes what its own comment always
      // claimed: a continuous low mat, against which the two authored bodies at the den mouth
      // are the only silhouettes in the frame. That contrast IS the composition.
      K('tussock', 'verge', 0.34, [0.85, 1.20], { color: 0x4e7c34, cap: 40 }),
      // The damp ground the cushion used to sit on keeps its colour change — as grass, which
      // this zone already has, rather than as a second glyph five other zones also carry.
      // Smallest of the four rows: three sizes of one glyph, never one size repeated.
      K('tussock', 'moss', 0.13, [0.55, 0.95], { color: 0x5c8a3c, cap: 26 }),
      // …and a thin scatter on the open lawn, which `gathers` (STRUCT_GAIN) toward the wall
      // feet and the shelf, so the middle of the runway stays the bare ground it is teaching on.
      // The biggest of the grass rows, so what stands in the open is a stand, not a sprinkle.
      K('tussock', 'open', 0.030, [1.05, 1.35], { color: 0x4e7c34, cap: 22 }),
      // Grass banked against the wall feet — the nook's own boundary, drawn. It is the same
      // idea the Drey's commons is built on (grass grows where feet do not go) and it is what
      // keeps the middle of a mostly-empty zone reading as CLEARED rather than as unfinished.
      K('tussock', 'edge', 0.09, [0.70, 1.10], { color: 0x4e7c34, cap: 22 }),
    ],
  },
  hollowdeep: { // ★ WORKED STONE, STACKED AND ABANDONED — the only zone whose props were MADE by hand
    // Rubble ran through four classes here, which turns debris into a uniform grey dust over
    // every horizontal surface — it stops reading as debris and starts reading as a dirty
    // material. And the green (glowcap, moss, fern) was the reason this frame and the Roots'
    // felt like the same room. Both come down hard, and what is left is the thing no other zone
    // has: STACKED, CUT, STRAIGHT-EDGED stone. Cairns and slabs get a wider size range so they
    // stand above the scatter — a cairn only reads as deliberate if it is taller than the grit.
    //
    // The chasm rig is the landmark and it was drawn in two browns a step off the zone's own
    // dark green — the same defect the Canopy's perch had, and the same fix: 0x4a3420/0x6b4f2a
    // go up to 0x7a5836/0xa8895a so the derrick over the drop is a warm timber silhouette
    // against a cold ground instead of a dark shape inside a dark one. Its `near` comes in
    // 4.5 → 4 (§4.2) so it stands over the rim you arrive looking at.
    //
    // The vine comb along the drop lip is cut for a gameplay reason as much as an art one: at
    // 0.16 unclumped it ran as a continuous picket fence of identical strands that VEILED the
    // fall line instead of marking it. Clumped and thinner, it is punctuation that says "edge".
    //
    // THE DECLUTTER PASS (284 → 174, 8 kinds → 3). The critic scored this 4/10 and remembered
    // "a dozen moss blobs" — in the zone whose whole subject is a CHASM. That is the measure
    // of how badly the green was carrying the frame: mosspatch (44), glowcap (22) and fern (8)
    // are three-quarters of what the eye found, and every one of them is some other zone's
    // word. They go outright.
    //
    // The slab shards go too, and not because there were too many: §4.2 gives cut masonry to
    // the Stonebough Crossing as ITS exclusive noun, and a zone cannot be remembered for a
    // shape its neighbour is also built from. What the Hollow Deep keeps instead is the CAIRN,
    // and the cairn changes job while it is at it. It was on `open` — a stack of stones in the
    // middle of a floor, which is scenery — and it moves to `brink` and `verge` only, which is
    // what a cairn has meant for as long as people have built them: a marker, at the edge, on
    // the way. Half as many at nearly twice the size (1.3–2.2 on the rim), so a cairn is taller
    // than the grit and reads as deliberate rather than as debris that happened to pile up.
    //
    // The vine comb along the drop lip is cut for a gameplay reason as much as an art one: at
    // 0.16 unclumped it ran as a continuous picket fence of identical strands that VEILED the
    // fall line instead of marking it. Clumped and thinner, it is punctuation that says "edge".
    budget: 445, landmark: { kind: 'lmChasmrig', color: 0x7a5836, color2: 0xa8895a, near: 4 },
    kinds: [
      // THE SIGNATURE ROW — cairns as markers OF THE DROP. Biggest first, so the rim gets the
      // large ones and the route shoulder the smaller: two sizes of the same idea, which is a
      // hierarchy, where four rows of grey lumps at one size was a texture.
      K('cairn', 'brink', 0.30, [1.3, 2.0], { color: 0x76705f, cap: 22 }),
      K('cairn', 'verge', 0.12, [1.0, 1.6], { color: 0x76705f, cap: 16 }),
      K('vinehang', 'brink', 0.055, [1.0, 1.6], { color: 0x4a7a3c, cap: 34 }),
      // Scree at the wall feet and on the wall tops — the two places loose stone actually
      // ends up. The `verge` row goes: grit down the shoulder of every path was the "uniform
      // grey dust over every horizontal surface" this zone was already being marked down for.
      K('rubble', 'edge', 0.16, [0.8, 1.8], { color: 0x5c5a50, cap: 58 }),
      K('rubble', 'crest', 0.14, [0.85, 1.25], { color: 0x5c5a50, cap: 26 }),
    ],
  },
  rotheart: { // ★ THE FLOOR IS THE LIGHT SOURCE — amber points, and rot climbing the walls
    // The one zone lit warm from below, and the amber glowcaps that say so were outnumbered
    // about five to one by red toadstools. So the ratio inverts: the glow rows are held and
    // the shroom rows halve, and `shelffungus/edge` — the only row putting rot on the VERTICAL,
    // which reads as infection rather than decoration — is kept at full.
    //
    // The mosspatch rows go almost entirely. Tinted 0x5a4a24 at up to 1.8× they were rendering
    // as mid-brown BOULDERS on a mid-brown floor: mob-sized mass in the mob's own value range,
    // in a zone where a red-brown enemy already struggles to read. The few that stay are
    // retinted amber so they belong to the light instead of competing with it.
    // THE DECLUTTER PASS (348 → 260, 5 kinds → 3) is KINDS ONLY here, deliberately. This zone
    // scored 9/10 on the pass's own rubric and its identity was won by RE-SPENDING in the
    // pruning pass, not by restoring — undoing that is the one mistake the history says not to
    // make. So only the two passengers leave: the root arch, which is the Hollowed Roots' word
    // one room away (and the reason the two read as the same place), and the last of the moss
    // cushion, which is nobody's. What is left is three fungal kinds and one idea: amber light
    // coming off the floor and up the walls.
    //
    // The re-spend is SIZE, not count. The glowcap's top scale goes 1.6 → 2.0, so the amber is
    // no longer a field of equal dots — a few of them are lamps you could stand under, and the
    // rest are the sparks around them. The caps start at 1.15 rather than 0.9 for H2: at
    // 0xb0603a (L* 0.494) a 1.1 u toadstool is the player's own value at the player's own size.
    //
    // NOT FIXED HERE: the critic's two tells for this zone — the portal ring half-sunk in a
    // terrace step, and a cap cluster standing inside the ring's apron — are both threshold
    // defects, not dressing decisions. The ring is W1's (§5.0 H1) and the 0.6 u exit apron that
    // evicts the cluster is W1's rule-4 change to the keep-outs. This block does not pre-empt
    // either; the zone's E axis is re-judged after that lands.
    budget: 260, landmark: null,
    kinds: [
      K('shroomcluster', 'any', 0.014, [1.15, 1.9], { color: 0xb0603a, color2: 0xe0cfa8, cap: 32 }),
      // THE SIGNATURE ROWS — the amber points, and now the loudest thing in the zone. The top of
      // the ladder opens 1.6 → 1.9 and the row's share of the budget goes up by half, so the
      // amber is not a field of equal dots: a few caps are lamps and the rest are sparks.
      K('glowcap', 'any', 0.040, [0.9, 1.9], { color: 0xffb14d, cap: 120 }),
      K('shelffungus', 'edge', 0.11, [0.9, 1.6], { color: 0xc4884a, face: true, cap: 120 }),
      K('shroomcluster', 'verge', 0.14, [1.15, 1.9], { color: 0xb0603a, color2: 0xe0cfa8, cap: 40 }),
      K('glowcap', 'verge', 0.17, [0.9, 1.5], { color: 0xffb14d, cap: 48 }),
      // The one crest row kept. Amber on the wall tops is the same light, one level up.
      K('glowcap', 'crest', 0.07, [0.85, 1.2], { color: 0xffb14d, cap: 28 }),
    ],
  },
  sunlessroot: { // ★ A MIRROR LAKE AND A FEW CRYSTALS TALLER THAN YOU — scale contrast is the idea
    // Crystal was being used as GRASS: 72 shards at 0.9–1.5 scattered evenly over the floor,
    // plus a bristly 0.5-scale fringe along the top of every wall block that gave the algorithm
    // away outright. Crystal should be the one prop in the game that is taller than the player,
    // and there should be few of them. So the count halves, the size range roughly doubles, and
    // the crest fringe is deleted.
    //
    // Cutting here also buys back CONTRAST, which in a dark zone is a gameplay resource: the
    // shards and glowcaps were the brightest values in frame, brighter than any player or mob.
    //
    // THE DECLUTTER PASS (338 → 204, 7 kinds → 3). §4.3 calls this the best frame in the game
    // and §4.2 marks it "kinds only" — nothing here is being composed differently, it is being
    // cleared of four vocabularies that belong to other rooms. The purple caps are the Cellar's
    // glyph in a cold ink, the moss cushion is retired game-wide (§5.3), the grit is a
    // near-invisible dark lump in a dark zone that costs silhouette and pays nothing, and the
    // root arch is the Hollowed Roots' one exclusive noun — 177 of the 338 pieces, none of them
    // this zone's word. Three kinds are left and every one of them is about WATER or LIGHT:
    // the shard, the cyan cap, the reed on the lake rim.
    //
    // The nine identical colonnade cones the critic actually remembered are not in this table
    // at all — they are `generateSunlessRoot` in shared/dungeon.js, and their scales are fixed
    // there in the same commit.
    //
    // KNOWN SHORT: the `reeds` row places 4 pieces, not the ~40 its rate asks for, because
    // `shore` is computed against `pondCells` rather than the carved basin (§3.4 / §6.4 gate
    // 4). That fix is W2's, in `decor.js`'s classifier or `world.js`'s `pondFootprint`; this
    // row is written for the fixed classifier and will fill in when it lands, which is why its
    // cap stays at 110.
    budget: 600, landmark: null,
    kinds: [
      // THE SIGNATURE ROW — fewer, taller, gathered by the clump field. Crystal is the one
      // prop in the game that should be taller than the player, so the top of the range goes
      // 2.6 → 3.0 and the count comes down again: at 3.0 a shard is 6.7 u and it is the only
      // vertical in the room that is not a wall.
      K('crystalshard', 'any', 0.010, [1.4, 3.0], { color: 0x6fe0ff, cap: 30 }),
      // …and the other half of it. A water rim is a shape none of its neighbours can make.
      K('reeds', 'shore', 0.50, [1.0, 1.5], { color: 0x4a7a72, cap: 110 }),
      // The cold light. Kept, and now carrying the floor on its own — `verge` first, because a
      // lit route through a black room is the walk line and the ground cover at once. With
      // three kinds left the cap is the only thing repeating, so its ladder opens right out
      // (0.85–2.0, a spread of 1.15 against §5.0 H4's 0.6 floor): a few of these are lamps you
      // could stand under and the rest are sparks, which is the Rotheart's fix applied cold.
      K('glowcap', 'verge', 0.26, [0.85, 2.0], { color: 0x8fe6ff, cap: 96 }),
      K('glowcap', 'any', 0.014, [0.85, 1.9], { color: 0x8fe6ff, cap: 62 }),
      K('glowcap', 'crest', 0.045, [0.8, 1.1], { color: 0x8fe6ff, cap: 22 }),
    ],
  },
  elderwood1: {
    budget: 300, landmark: { kind: 'lmHoist', color: 0x5c4530, color2: 0xbca877, near: 4, scale: 1.3 },
    kinds: [
      K('firepit', 'verge', 0.06, [1.2, 1.8], { color: 0x6a6458, color2: 0xff9a3c, cap: 2 }),
      K('firepit', 'open', 0.010, [1.15, 1.75], { color: 0x6a6458, color2: 0xff9a3c, cap: 2 }),
      K('fern', 'verge', 0.24, [0.85, 1.45], { color: 0x35592c, cap: 14 }),
      K('fern', 'edge', 0.30, [0.85, 1.6], { color: 0x35592c, cap: 46 }),
      K('fern', 'open', 0.035, [0.9, 1.6], { color: 0x35592c, cap: 22 }),
      K('shroomcluster', 'edge', 0.16, [0.8, 1.9], { color: 0xe8c98a, color2: 0xfff2dc, cap: 18 }),
      K('shroomcluster', 'open', 0.02, [0.8, 1.7], { color: 0xe8c98a, color2: 0xfff2dc, cap: 12 }),
      K('cratestack', 'verge', 0.10, [1.0, 1.5], { color: 0x8a6636, cap: 4 }),
      K('sack', 'verge', 0.14, [0.8, 1.18], { color: 0xbfa878, cap: 5 }),
    ],
  },
  elderwood2: { // ★ THE ONE MUSHROOM — the cap you walk under, in the knothole's light
    // "Roughly 28 identical mushrooms filling every visible tile" (3/8 blind). A field of
    // equals scores zero on axis B however many pieces are in it, and this zone had 66
    // clusters on 446 walkable tiles with seventeen of them in the arrival frame alone.
    //
    // The answer to twenty-eight of a thing is ONE of it at a size you cannot mistake. So the
    // spore tower — which the Depths' fungal band ALSO borrows, breaking §5.0 H3's "a landmark
    // kind is unique to its zone" — gives way to `lmGreatcap` (props.js): a 4.4-unit cap on a
    // 3-unit stem, placed by the strict-clearing search under the knothole's shaft. The tower
    // keeps the band that was already using it, so no landmark is shared any more.
    //
    // What is left around it is the Elderwood's own fungal family and nothing else: bracket
    // fungus on the wall faces and the wall tops (this is the one tier that still HAS wall
    // tops — 90 crest cells to the Spiral's, Crownreach's and the Sunthrone's zero), and a
    // dozen clusters at the great cap's foot over a 1.3-wide scale range so they read as its
    // offspring rather than as a crop. The moss cushion, the path grit, the hanging vine and
    // the acid glowcap all go: four kinds this tier shared with four other tiers.
    budget: 235, landmark: { kind: 'lmGreatcap', color: 0xd8c9a4, color2: 0xb07a44, near: 4 },
    kinds: [
      K('shroomcluster', 'any', 0.030, [0.7, 2.0], { color: 0xa8703e, color2: 0xe0cfa8, cap: 8 }),
      K('shroomcluster', 'verge', 0.18, [0.7, 1.8], { color: 0xa8703e, color2: 0xe0cfa8, cap: 4 }),
      K('shelffungus', 'edge', 0.22, [0.9, 1.5], { color: 0xc0a860, face: true, cap: 14 }),
      K('shelffungus', 'crest', 0.34, [0.85, 1.2], { color: 0xc0a860, cap: 34 }),
    ],
  },
  elderwood3: {
    budget: 300, landmark: { kind: 'lmGreatcap', color: 0xe2d2ac, color2: 0xc4673a, near: 4, perch: true },
    kinds: [
      // THE SIGNATURE ROW — the curtain, at a wider scale range than any other vine row in the
      // file, because these hang against SKY and nothing behind them sets their size.
      K('vinehang', 'brink', 0.15, [1.0, 2.0], { color: 0x3d6a30, cap: 68 }),
      K('fern', 'brink', 0.10, [0.9, 1.6], { color: 0x7fae4e, cap: 30 }),
      K('shroomcluster', 'open', 0.03, [0.8, 1.9], { color: 0xe8b070, color2: 0xfff2dc, cap: 16 }),
    ],
  },
  elderwood4: { // ★ THE NEST OF EGGS — Crownreach: three narrow branch decks in open air
    // "Eight caps ringing the edge" (5/8 blind), and the render is exactly that: eight orange
    // mushrooms strung round the lip of the arrival deck at near-even spacing, one nest, and
    // nothing else. Same OPEN_SKY story as the Spiral, the Sunthrone and the Scarp — this tier
    // draws no wall ring (:1438), so `shelffungus/edge`, `fern/crest`, `vinehang/crest` and
    // `twignest/crest` were four more rows placing nothing.
    //
    // ⚠ THE BELL. §6.2 names this zone's fix as `lmBell` gaining `perch: true, near: 3.5`, and
    // that DOES NOT WORK — nor does any other value. Sweeping `near` 3 → 6 × `perch` × `scale`
    // returns NOT PLACED every time, because the blocker is not the search radius, it is the
    // deck. Of the 352 tiles within Chebyshev 2–9 of the spawn, 312 have NO FLOOR at all (this
    // is three narrow decks in open air, not a room); of the 40 that do, 25 are the worn route
    // — which `landmarkAnchor`'s `clear()` excludes outright, and rightly, since a landmark is
    // the one piece big enough to block a main line — 8 are inside the exit apron, 4 are the
    // spawn's own keep-out, and 3 fail even the `perch` two-neighbour test. ZERO legal tiles,
    // for a landmark of ANY kind: `clear()` is kind-independent apart from its surface mask,
    // so swapping the bell for a big nest would fail identically. §6.2's fallback (`poi:
    // 'den1'`) does place it — 47 tiles from the spawn, which fails §6.4.3's in-frame gate and
    // §5.0 H3 both, and puts the zone's whole identity where nobody arriving will see it.
    // The row keeps the plan's `perch: true, near: 3.5` so it lands the moment the deck gains
    // a tile, and the real fix is §6.3's `pins` — an authored tile for one dressing piece —
    // which is a global mechanism and not this lane's to build.
    //
    // So the signature is carried by SIZE instead. The nests go to [1.3, 2.4], the widest
    // scale range any twignest row has, so the arrival reads as one big nest of eggs with
    // smaller ones behind it rather than as eight mushrooms and a nest. The eggs are the only
    // cream value on a brown deck under a white sky, which is what makes them legible at all.
    // The vines keep the lip, as they do on every tier of this tree.
    budget: 340, landmark: { kind: 'lmBell', color: 0x5c4530, color2: 0xc8a24a, near: 3.5, perch: true },
    kinds: [
      // THE SIGNATURE ROW — the big nests, out on the open deck where there is room for them.
      K('twignest', 'open', 0.026, [1.4, 2.4], { color: 0x7a5c34, color2: 0xe6ddc4, cap: 13 }),
      // …and a second row on the route shoulder, [0.8, 1.9]. At 2.4 a nest draws 2.83 u, which
      // the height-graded ring apron correctly holds three tiles off the spawn and the exit —
      // and on a deck this narrow that emptied the arrival frame completely (measured: 0
      // pieces, against 6 shipped). Under about 1.9 it is allowed in, so the two rows together
      // give the frame the small ones and the middle distance the big ones, which is also what
      // makes the big ones read as big — the great cap's offspring, one tier up. The range is
      // the widest the apron permits, and it matters: at [0.9, 1.25] the same four pieces came
      // out as three near-identical nests round the lip, which is the shipped frame's own tell
      // re-glyphed. At [0.8, 1.9] the in-frame scales are 0.83 / 1.43 / 1.48 / 1.78.
      K('twignest', 'verge', 0.18, [0.8, 1.9], { color: 0x7a5c34, color2: 0xe6ddc4, cap: 20 }),
      K('vinehang', 'brink', 0.20, [1.0, 1.7], { color: 0x3d6a30, cap: 34 }),
    ],
  },
  elderwood5: { // ★ THE CROWN AND THE BANNERS — the top of the tree, and the end of the climb
    // "Tufts evenly along the rim" (4/8 blind). The Sunthrone is the LAST room of a finite
    // climb — the one zone in the game a player reaches by finishing something — and it was
    // dressed as a lawn: 60 tussocks, 54 ferns, 14 moss cushions and 11 glowcaps of ground
    // cover on a bark deck 54 units above the forest floor, in the Meadow's and the Glade's
    // vocabulary. Four of its thirteen rows (`mosspatch/crest`, `tussock/crest`,
    // `vinehang/crest`, `glowcap/crest`) were also placing NOTHING: elderwood5 is in
    // OPEN_SKY_ZONES (:1438) and draws no wall ring, so it has no crest to stand on.
    //
    // What is here instead is the summit's own three things. The CROWN goes to 1.25× — the
    // fungal beacon is the object this whole ascent is climbing towards and it was drawn at
    // the same 4.2 u as any ordinary landmark, so it lost the frame to a lawn. 1.25 is the
    // ceiling, not a preference: the height-graded RING_APRON allows 5.30 u at four tiles and
    // the anchor cannot legally stand closer than four (see the finding below), so 5.30 u is
    // as big as this zone's landmark is allowed to be. It still clears H3's "nothing at
    // ≥ 0.7× within five tiles" (0.7 × 5.30 = 3.71; the banners top out at 3.70 × 1.15 = 4.26
    // — so the banner row is capped at 0.9–1.15 and kept off the crown's five tiles by the
    // clearing search, which is why its scale range is the narrowest in the file).
    // The BANNERS come 10 → 6 and stop being scatter: six poles is a processional line up the
    // last climb, fourteen was bunting. The VINES stay because the drop is the view, but come
    // 119 → 60 so they read as a fringe on the lip rather than as a hedge.
    //
    // The ferns are kept ONLY on the route shoulder — they are the one green the tier is
    // allowed and on `verge` they draw the walk line to the crown instead of beading the rim.
    // Tussock, moss cushion, glowcap and the loose planks all go: four kinds this tier shared
    // with between four and six others, and the tussock ALONE was more pieces than everything
    // this table now places.
    // ⚠ FINDING for the integrator, worth a gate: §6.4.3's landmark test is "within 5.5 tiles
    // of the spawn", and that is NOT the same as "on screen". The rig is orthographic at yaw
    // π/4, so a tile's screen height goes as (dx + dy): a piece four tiles up-screen and two
    // across sums to −6 and lands at the very top of the 1280 × 800 window or above it. The
    // shipped crown sat at d = (−2, −4) — Chebyshev 4, gate PASSED — and only its stem was
    // ever in the picture, which is why a 4.2 u glowing beacon lost the frame to a lawn.
    // `near: 3` pulls the search into the tiles whose (dx + dy) the window actually contains.
    budget: 340, landmark: { kind: 'lmCrown', color: 0x7a6a4a, color2: 0xd8e07a, poi: 'beacon', near: 4.5, scale: 1.25 },
    kinds: [
      // THE SIGNATURE ROW after the crown itself — the processional line, at ONE scale family
      // deliberately: banners lining a route are the one thing in this pass that is supposed
      // to be regular, because a person put them there.
      K('bannerpole', 'open', 0.020, [0.9, 1.15], { color: 0x6f4c28, color2: 0xd8e07a, cap: 6 }),
      K('vinehang', 'brink', 0.16, [1.0, 1.8], { color: 0x4a7a3c, cap: 60 }),
      // The nests go on the LIP, not on the deck. On `open` the placer put four of them in a
      // near-even ring around the spawn — one glyph, four times, at one scale: H4's tell and
      // axis D's zero. A nest belongs where the drop is anyway, so `brink` is both the truer
      // reading and the one that clears the middle of the arrival for the walk line.
      K('twignest', 'brink', 0.055, [0.9, 1.6], { color: 0x7a5c34, color2: 0xe6ddc4, cap: 20 }),
      K('fern', 'verge', 0.28, [0.9, 1.4], { color: 0x4a7a36, cap: 42 }),
      // …and a short row on the deck itself. This is the ONE addition: the arrival of the
      // Sunthrone is a bare bark plate (the shipped frame carried nine pieces, four of them
      // one nest glyph), and everything tall enough to furnish it is excluded by the ring
      // apron within three tiles of the spawn and the exit. A fern draws 0.85 u, so it is the
      // only kind in this tier's vocabulary the apron lets stand near the threshold — and on
      // `open` rather than the retired `any` it stays off the rim, which is where the
      // "tufts evenly along the rim" tell lived.
      K('fern', 'open', 0.030, [0.9, 1.5], { color: 0x4a7a36, cap: 26 }),
    ],
  },
  // ── THE TERRACE FAMILY ────────────────────────────────────────────────────────────────
  // The Crossing, the Scarp and the Aerie are the three lowest-scoring zones in the game and
  // the three the critics named as "one landing-pad slab template visibly recoloured". Two
  // rounds of floor scatter did not move them, and the frame-composition probe says why: a
  // quarter of each frame is bare wall-top, they have the least floor of any zone outside the
  // Spiral, and the plateau silhouette they share is made of blocks nothing has ever stood on.
  // So this is where the `crest` class earns its keep — scree, tufts, bone and hanging green
  // ON the mesas, which is the only surface big enough in these frames to change the read.
  // ── THE TERRACE FAMILY, DIVIDED ────────────────────────────────────────────────────────
  // These three were the game's lowest-scoring zones, called out as "one landing-pad slab
  // template visibly recoloured" — and the loop-2 answer to that was to load all three with
  // wall-top scree, which made the complaint come back as gravel: the same icosahedral rock, in
  // the same grey, at the same scale, on the same four classes, in all three zones. About two
  // thirds of their dressing signal was identical. Worse, `rubble/crest` at 0.30–0.38 laid a
  // continuous single-file bead of it along the top edge of every wall block — a gravel gutter
  // outlining each mesa, which is feature-blind and uniform, i.e. exactly the tell.
  //
  // So each one now OWNS a debris family outright and gives up the others:
  //   the Crossing  → fallen horizontal MASONRY, big enough to be a landmark at a glance
  //   the Scarp     → scree, and standing verticals on the skyline (the only zone that keeps scree)
  //   the Aerie     → bone and nest, pale on grey
  // Horizontal here, vertical there, pale there. That is a difference you can see in one frame.
  stonebough: { // ★ THE SPAN HAS SHED BIG PIECES — masonry lying flat, not gravel
    // ── THE DECLUTTER PASS · 95 → 45, SIX KINDS → ONE AND A HALF ───────────────────────
    // Scored 1/8 by the blind critic, tied for the worst frame in the game, and its tell was
    // "~25 even pebbles; a cairn in the beam". Both halves of that are true and both are this
    // table's fault. The zone was 58 pieces of grey grit out of 95, spread over four classes,
    // in the ground's own value — which is the "same grey rock in all three terraces" complaint
    // the family split above was written to end, restated one paragraph later in the same file.
    // A cairn is HAND-STACKED and there is nobody on this bough to stack one; the moss cushion
    // on bare masonry is the lilypad-on-rock the owner photographed; the hoodoo is the Scarp's
    // word and the hanging vine is the Canopy's.
    //
    // What is left is the one noun the Crossing owns outright and the only one its name gives
    // it: SHED MASONRY. A fallen span sheds at every size, so the slab gets three rows —
    // block, chip and shoulder — and the grit is thinned to a single verge row so the walked
    // line still has a gravel shoulder instead of a gravel field. Nothing else is placed here
    // at all, which is what makes the keystone drum read as the thing it is: the one piece of
    // this bridge big enough to have a shape.
    budget: 62, landmark: { kind: 'lmKeystone', color: 0x7c766c, color2: 0x5a5248, near: 4 },
    kinds: [
      // THE SIGNATURE ROW — the span's big pieces, sized UP again (2.3 → 2.6 at the top) and
      // cut to a handful. Seven blocks that are each bigger than a squirrel say "this fell off
      // something"; twenty-six at the size of a rock say "rocks". First in the table, so they
      // claim their ground before anything fills in around them.
      K('slabshard', 'open', 0.020, [1.5, 2.6], { color: 0x7c766c, cap: 7, snug: true }),
      // …the chips off them, along the walked line: the same noun, a third the size, following
      // the one feature this zone has. A span sheds where people walk under it.
      K('slabshard', 'verge', 0.13, [0.70, 1.15], { color: 0x7c766c, cap: 14 }),
      // …and the shoulder pile at the wall feet, mid-sized. Three rows, three size bands, one
      // kind: §5.0 H4's scale steps authored rather than left to a hash.
      K('slabshard', 'edge', 0.045, [1.05, 1.45], { color: 0x8a8272, cap: 9 }),
      // The grit, thinned from 58 across four classes to one verge row. It is the shoulder of
      // the line, not a surface treatment, and it is the only ink here that is not the slab's.
      K('rubble', 'verge', 0.13, [0.85, 1.25], { color: 0x6e6a60, cap: 15 }),
    ],
  },
  scarp: {
    budget: 228, landmark: { kind: 'lmObelisk', color: 0xb0a898, color2: 0x5c5750, near: 4.5, scale: 1.3 },
    kinds: [
      // THE SIGNATURE ROW — the zone's loudest, and now tall enough AND light enough to be a
      // skyline. Three scale steps across a 0.9 spread (H4) so no two read as the same stone.
      K('bracketstone', 'open', 0.030, [1.3, 2.1], { color: 0x9c948a, cap: 10 }),
      // …and four on the shoulder of the walk line, which is the only class that puts a hoodoo
      // inside the arrival frame at all: a 2.8 u kind is excluded from everything within the
      // ring apron, and the `open` pool has no cell within five tiles of the spawn that clears
      // it (probe: bracketstone/open at rate 0.9 cap 999 yields 32 pieces, 0 of them in frame).
      // Without this row the zone's signature is entirely off-frame and axis B scores 1.
      K('bracketstone', 'verge', 0.10, [1.2, 1.7], { color: 0x9c948a, cap: 4 }),
      // The talus. NOTE for the integrator: §4.2 asks the Scarp for a "crest scree fan", and
      // that is not buildable — `scarp` is in OPEN_SKY_ZONES (:1438), so no wall ring is drawn,
      // and with no wall there is neither a `crest` to stand on nor a `face` to lodge against.
      // THREE of the nine shipped rows here were placing zero pieces and had been since the
      // trunk pass took the ring away: `rubble/edge` (cap 70), `rubble/crest` (cap 46) and
      // `slabshard/crest` (cap 16) — and `slabshard/open` (cap 28) too, because slabshard's
      // placement rule is `crest face` and so it has no surface in this zone either. The
      // shipped "68 pieces from nine rows" was really 68 from five. The fan therefore goes on
      // `verge` (the shoulder of the route) and `open` (the plate itself), which are the two
      // classes this zone actually has.
      K('rubble', 'verge', 0.34, [0.8, 1.7], { color: 0x6e6a60, cap: 14 }),
      K('rubble', 'open', 0.15, [0.8, 1.7], { color: 0x6e6a60, cap: 21 }),
    ],
  },
  aerie: { // ★ BONE, FEATHER AND NEST — the eyrie, and the only zone with a bird in it
    // ── THE DECLUTTER PASS · 102 → 50, SIX KINDS → THREE ───────────────────────────────
    // 1/8 from the blind critic, joint worst in the game, on two tells: "one skeleton glyph
    // times seven" and "the beam ends in mid-air". The second was H1 and is fixed in the
    // generator and in aerie.json (the descent moved off the plateau's south edge, where its
    // ring hung over the drop, onto the spawn's own ledge two tiles out).
    //
    // The first is this table. Thirty-eight bone piles is bone used as TEXTURE, and a texture
    // made of a skull and four ribs is a glyph you read once and then count. A kill floor is
    // not a carpet: it is ONE place where something was eaten, so the bone gathers into a
    // dozen pieces at three sizes on the open plateau, and the twenty-four grey scree pieces
    // that were competing with it in the same value band go entirely (scree is the Scarp's
    // word — see the terrace-family note above, which this zone was quietly breaking).
    //
    // What the bone stops saying, the FEATHER says instead (§5.4.5): moulted vanes lodged
    // against the wall feet and lying on the mesa tops, in the bone's own ink so the merge
    // gains no bucket. Feathers are the one thing in the game that can only mean a bird, and
    // they cost 0.35 units of height — the zone can carry two dozen of them and still have the
    // clearest floor in the terrace family.
    budget: 70, landmark: { kind: 'lmRibcage', color: 0xd6cdb6, color2: 0x6a6458, near: 4, perch: true },
    kinds: [
      // THE KILL FLOOR — one gathering, three sizes. `open` gathers toward structure
      // (STRUCT_GAIN) and the clump field pulls them together, so twelve pieces land as a
      // scatter of two or three groups rather than as thirty-eight beads on a grid.
      K('bonepile', 'open', 0.020, [0.85, 1.75], { color: 0xd6cdb6, cap: 8 }),
      // …and a few along the walked line, because a kill floor you never walk past is a kill
      // floor nobody sees. `verge` follows the route rather than clumping, so these read as
      // "something died beside the path" rather than as a second pile.
      K('bonepile', 'verge', 0.09, [0.90, 1.40], { color: 0xd6cdb6, cap: 5 }),
      // THE FEATHERS — the Aerie's own kind, and nobody else's. Two rows: banked at the wall
      // feet where wind piles them, and lying on the mesa tops where they fell.
      K('featherdrift', 'edge', 0.09, [0.9, 1.5], { color: 0xd6cdb6, color2: 0x6a6458, cap: 13 }),
      K('featherdrift', 'crest', 0.10, [0.8, 1.2], { color: 0xd6cdb6, color2: 0x6a6458, cap: 10 }),
      // …and a thin drift across the open plateau, last in the table so it fills what the rest
      // left. This is the row that costs the zone nothing: a feather is drawn 0.35 units, so it
      // is the one kind in the catalogue that can stand anywhere without hiding anything.
      K('featherdrift', 'open', 0.030, [0.85, 1.35], { color: 0xd6cdb6, color2: 0x6a6458, cap: 10 }),
      // The nests stay on the mesa tops, where a nest means a bird carried it up there — the
      // one place in the game where `crest` is story rather than texture. Cut from 23 to 8 and
      // sized up, so each one is a thing rather than a bead in a line.
      // …and the scale range stays UNDER CREST_MAX_SCALE (1.25) on purpose: anything above it
      // is clamped to exactly 1.25, so a range of [1.15, 1.55] does not make eight nests of
      // varying size, it makes eight nests of identical size. That clamp is why the shipped
      // frame read as one glyph repeated.
      K('twignest', 'crest', 0.05, [0.85, 1.24], { color: 0x7a5c34, color2: 0xe6ddc4, cap: 6 }),
    ],
  },
};

// ── The Endless Depths: one vocabulary per STRATA BAND ───────────────────────────────────
// Same contract as zoneart.js's STRATA_ART — every landing N ≥ 1 resolves to a band, so the
// depths are never undressed, and the five bands differ in what the floor is MADE of, not
// only in what colour it is lit.
const DEPTHS_DRESSING = [
  // W-Q5: each band halved on the same rule as the named zones — the rows that follow a feature
  // survive, the `any`/`open` scatter is cut first, and the band's own noun gets a wider size
  // range so it is the biggest thing in its frame rather than one more object at the same size
  // as everything else. The crest scree is cut hardest of all: at these palettes it is
  // near-invisible against the floor, so it was pure silhouette clutter for no read.
  // ★ ONE ARCH. 5/8 blind, "the arch duplicated".
  //
  // ⚠ FIRST, THE PART THIS TABLE CANNOT FIX. The doubled arch at the bottom-left of the frame
  // is ONE object: `lmRootgate` (props.js) is built from two concentric half-tori, r 2.6 and
  // r 2.1, offset 0.4 — so the landmark reads as its own echo from every yaw, in this band AND
  // in the Roots, which share the kind. The after-render still shows it with zero `rootarch`
  // pieces anywhere in frame. The fix is the builder's inner torus, and props.js is not this
  // lane's to edit beyond the one appended great cap (§6.6) — and the change would land in
  // W3's zone as well as this one. Flagged for the integrator; it is a two-line edit.
  //
  // What the table CAN fix is the field the gate stands in. Fourteen arches at [1.0, 1.9] over
  // 1198 walkable tiles is a hoop field, and a hoop you have seen five times is not a gate any
  // more. Seven big ones out on the floor plus three across the route, pulled apart by the
  // clump field, is a root system you walk through.
  //
  // What goes with it is fern and nothing else, which is what "roots and ferns" means. Out:
  // `mosspatch` (39 pieces, the retired cushion, §5.3 — and in this band it was a dark green
  // lozenge on warm root soil, the single most out-of-palette thing in the frame),
  // `shroomcluster` (20 — the Cellar's and the fungal band's word, not this one), `rubble`
  // (44 pieces of grey grit in a root cellar) and `sack` (a grain sack, six hundred metres
  // underground, in a band with no camp). The two `crest` rows go with them.
  //
  // The gate itself goes to 1.3× (3.93 u). That is not decoration: an arch at 2.2 draws 2.86 u
  // and §5.0 H3 wants nothing at ≥ 0.7× the landmark's height within five tiles, which at the
  // shipped 3.02 u put the bar at 2.11 u — i.e. the arches were out-competing their own gate.
  // At 3.93 u the bar is 2.75 u and the biggest arch clears it, so the gate reads as the
  // parent of the shape rather than as the sixth copy of it.
  //
  // ⚠ lmRootgate is ALSO the Roots' landmark (W3's zone). §5.0 H3 says a landmark kind is
  // unique to its zone and that the band keeps a borrowed one "only where the static zone
  // gives it up" — but §4.2's per-zone plan assigns lmRootgate to BOTH. Same contradiction for
  // lmObelisk (Scarp + this lane's ember band) and lmRibcage (Aerie + the dark band). All
  // three are followed as §4.2 states them, with the two copies pulled apart by ink and scale
  // instead; resolving it properly needs three new landmark builders, and §6.6 gives this lane
  // exactly one. Flagged for the integrator.
  { budget: 200, landmark: { kind: 'lmRootgate', color: 0x4e3a24, color2: 0x3f6330, near: 4, scale: 1.3 }, kinds: [ // 0 ROOT
    // THE SIGNATURE ROWS — six big arches out on the open floor, and three smaller ones ACROSS
    // the route, which is the only class that puts one in the arrival frame (`rootarch/open`
    // at any rate places none within five tiles of the spawn). An arch at 1.2 draws 1.56 u and
    // so passes the ring apron; walking under one on the way out of the portal is the whole
    // point of the noun.
    K('rootarch', 'open', 0.014, [1.4, 2.2], { color: 0x4e3a24, cap: 7 }),
    K('rootarch', 'verge', 0.09, [1.1, 1.6], { color: 0x4e3a24, cap: 5 }),
    // The fern, at a real scale spread. The `any` row is capped hard because at 46 pieces it
    // put NINE ferns in the arrival frame — one glyph carrying the whole picture, which is
    // H4's ceiling of five broken by nearly double and axis D's zero however irregular the
    // spacing is.
    K('fern', 'verge', 0.30, [0.9, 1.7], { color: 0x4a5a2c, cap: 24 }),
    K('fern', 'edge', 0.10, [0.9, 1.7], { color: 0x4a5a2c, cap: 36 }),
    K('fern', 'crest', 0.115, [0.8, 1.2], { color: 0x4a5a2c, cap: 28 }),
    K('fern', 'any', 0.003, [0.8, 1.7], { color: 0x4a5a2c, cap: 8 }),
  ] },
  { budget: 200, landmark: { kind: 'lmSporetower', color: 0x7a6242, color2: 0x9a6a8a, near: 4 }, kinds: [ // 1 FUNGAL
    // THE SIGNATURE ROW. The clusters carry the band and now do it at a range S3's deleted
    // primitives never had — 1.0–2.4 against the mushroom prop's flat 0.8–1.5 — so the band
    // reads as a fungal FOREST with an understorey rather than as a crop at one height. `any`
    // is clump-weighted and pulls toward structure, so they grow in knots at the wall feet
    // and leave the middle of the landing open for the walk line.
    K('shroomcluster', 'any', 0.034, [1.0, 2.4], { color: 0x8a6a3a, color2: 0xd8ccae, cap: 40 }),
    K('shroomcluster', 'crest', 0.05, [0.8, 1.2], { color: 0x8a6a3a, color2: 0xd8ccae, cap: 14 }),
    // The green light, halved on the verge. A verge run is continuous by design, and 36 caps
    // strung down a path shoulder is the same even-spacing tell (H4) the glow-moss paint was
    // just fixed for — with the floor patches now doing the band's green in four bright
    // shapes, the caps do not have to carry it too.
    K('glowcap', 'verge', 0.10, [0.9, 1.5], { color: 0x9fe08a, cap: 18 }),
    K('glowcap', 'any', 0.012, [0.9, 1.5], { color: 0x9fe08a, cap: 14 }),
    // Bracket fungus on the wall faces — the Elderwood's fungal family, and the one thing in
    // this band that is neither on the floor nor at eye level.
    K('shelffungus', 'edge', 0.115, [0.9, 1.5], { color: 0xc0a860, face: true, cap: 39 }),
    // mosspatch (88 pieces over two rows), rubble/edge and both vinehang rows are gone: the
    // cushion is retired game-wide (§5.3) and was the flat dark lozenge on a floor that is
    // already the loudest green in the game; the scree is grey grit in a fungal cave; and the
    // hanging vine belongs to the Canopy and the Spiral, not to a mushroom band five zones
    // down. Seven kinds → three, and every one of the three is a fungus.
  ] },
  // ★ THE SHARD SEAM. The blind critic's joint-worst frame in the game (1/8): "twenty pebbles
  // strewn; a crystal cone touches the ring". Both halves of that are answered here.
  //
  // The pebbles: `rubble` was 81 of the band's 133 pieces across three rows, in a grey that is
  // the floor's own value — it read as gravel and hid the one thing the band is named for. It
  // keeps ONE row, on the path shoulder, at 25.
  // The cone on the ring: that was S3, thirteen bare primitives the decorator pushed with no
  // keep-out (shared/dungeon.js dressDepthsLanding band 2) — deleted there.
  // The re-spend: the shards themselves, in TWO size families instead of one, so the band has
  // a seam rather than a scatter — big blades erupting out of the open floor (they draw
  // 2.7–6.3 u, so the ring apron holds them three tiles off every portal and they land in the
  // mid-ground where a silhouette belongs) and a smaller run of them lodged at the wall feet.
  // Cairn, broken slab, glowcap and bone all leave: none of them is a crystal.
  { budget: 200, landmark: { kind: 'lmShardspire', color: 0x9fd8f0, color2: 0x5a5c68, near: 4, scale: 1.2 }, kinds: [ // 2 CRYSTAL
    K('crystalshard', 'any', 0.040, [1.2, 2.8], { color: 0x9fd8f0, cap: 26 }),
    K('crystalshard', 'edge', 0.08, [0.7, 1.4], { color: 0x9fd8f0, cap: 18 }),
    K('rubble', 'verge', 0.16, [0.9, 1.5], { color: 0x66666e, cap: 25 }),
  ] },
  // ★ HOODOOS AND VENTS. 2/8 blind, and the tell the critic named — "seven lava tiles at even
  // spacing" — is S6 tile paint, not this table; it is answered in shared/dungeon.js, where
  // the ember veins now run as two seams instead of a stipple. What this table owed the band
  // was the other half: `rubble` + `slabshard` were 91 of its 133 pieces in five rows, all in
  // the ash floor's own value, so the frame's only silhouette was a bare S3 cone (also gone).
  // Three kinds now, each doing one job: standing stone, fire, and ember light.
  // The obelisk's ink is lifted two steps off the ash (0x6a4a3a → 0x9a7258): at the band's own
  // palette the old hex was within a step of the floor, so the one silhouette the zone owns
  // was drawn in the ground's value — §5.0 H3 wants the landmark in a value the ground is not.
  { budget: 200, landmark: { kind: 'lmObelisk', color: 0x9a7258, color2: 0x5a463c, near: 4, scale: 1.3 }, kinds: [ // 3 EMBER
    // THE SIGNATURE ROWS — hoodoos at two size families. The open row draws 3.4–6.7 u, so the
    // ring apron holds it three tiles off a portal and it lands as skyline; the wall-foot row
    // is the same stone half the size, which is what makes the big ones read as big.
    K('bracketstone', 'open', 0.038, [1.2, 2.4], { color: 0x7a563e, cap: 24 }),
    K('bracketstone', 'edge', 0.07, [0.8, 1.5], { color: 0x7a563e, cap: 16 }),
    K('firepit', 'open', 0.016, [1.0, 1.8], { color: 0x6a5248, color2: 0xff6a26, cap: 10 }),
    // The ember light gathers — `any` is clump-weighted and pulls toward structure, so the
    // caps grow in knots at the wall feet. The `verge` row is kept small on purpose: a verge
    // run is continuous by design, and six identical caps strung down a path shoulder is the
    // same even-spacing tell the seams were fixed for.
    K('glowcap', 'any', 0.020, [0.8, 1.7], { color: 0xff8040, cap: 22 }),
    K('glowcap', 'verge', 0.10, [0.8, 1.3], { color: 0xff8040, cap: 8 }),
    K('glowcap', 'crest', 0.04, [0.8, 1.1], { color: 0xff8040, cap: 10 }),
  ] },
  // ★ BONE IN THE DARK. 4/8 blind, "three skeletons in a row" — and the render says why the
  // row was all you could see: this band is the only near-black palette in the game, and SIX
  // of its nine rows were authored between 0x4a4c56 and 0x6a7488, which at this lighting is
  // the floor. Forty pieces of `rubble`, sixteen broken slabs, ten crystal shards and forty
  // web veils were, visually, nothing at all — 106 of 122 pieces spent to change no pixel a
  // player could name — while the three things that DID read, the bone, sat in an even run
  // down the path shoulder because `bonepile/verge` at 0.14 is a continuous row by design.
  //
  // A near-black room can hold exactly one value above the floor, and it should be the one the
  // band is named for. So: two kinds. BONE, lifted to 0xc8c2ac (the shipped 0xa8a290 is the
  // ribcage's ink, and at this palette a small piece in it reads as a dark star while the
  // 5.6 u landmark in the same hex reads pale — size is doing the work, so the small pieces
  // need the ink), gathered by the clump field on `open` at a 1.3-wide scale range so it is a
  // KILL FLOOR rather than a trail of markers. And CAIRN, kept dark on purpose: it is the
  // counter-shape, a silhouette you read as an absence against the bone rather than as a
  // second bright thing. The verge row drops to a third of its rate — the walk line through
  // this band should be the dark, not a line of white stones.
  { budget: 175, landmark: { kind: 'lmRibcage', color: 0xd0cbb8, color2: 0x4a4c56, near: 4, scale: 1.15 }, kinds: [ // 4 THE DARK BELOW
    // THE SIGNATURE ROW — the cluster.
    K('bonepile', 'open', 0.028, [0.9, 2.2], { color: 0xc8c2ac, cap: 30 }),
    K('bonepile', 'verge', 0.05, [0.9, 1.5], { color: 0xc8c2ac, cap: 20 }),
    K('cairn', 'open', 0.014, [1.0, 1.9], { color: 0x5a5c66, cap: 16 }),
    K('cairn', 'edge', 0.030, [0.9, 1.5], { color: 0x5a5c66, cap: 14 }),
  ] },
];

// ── The Endless Climb: one vocabulary per REACH BAND ─────────────────────────────────────
// DEPTHS_DRESSING's mirror upward, under the same contract: every bough N >= 1 resolves to a
// band, so a bough is never undressed, and the five reaches differ in WHAT IS GROWING ON THE
// WOOD rather than only in what colour it is lit.
//
// THREE THINGS ABOUT THIS TABLE ARE NOT THE DEPTHS' TABLE, and each is a consequence of a
// bough being an EXTERIOR rather than a room.
//
// 1. NO LANDMARK ROW, deliberately, on any band. Every one of the 22 landmark builders in
//    props.js is already owned by a named zone or by a Depths band, and props.js is outside
//    this lane's file set — so a climb landmark could only be a SIXTH borrow of an existing
//    builder, which is precisely the §5.0 H3 contradiction DEPTHS_DRESSING flags three times
//    (lmRootgate, lmObelisk, lmRibcage) and asks the integrator to settle with new builders.
//    A bough does not need the borrow: it already carries a hero structure nothing else in the
//    game has, authored in the generator rather than scattered here — the WIND SHELF with its
//    takeoff lip and bark column (shared/dungeon.js generateClimbBough), and the THRESHOLD
//    BAND-GATE arch that stands at the arrival deck of every reach's first bough
//    (dressClimbBough). The frame has a subject; it is simply not a decor landmark.
//    Flagged for the integrator as the Depths' three borrows already are: when a reach-specific
//    builder exists (an ice arch, a weathervane), this table is where it lands.
//
// 2. ONLY TWO CLASSES EXIST ON A BOUGH, `any` AND `brink`, and every row below is written
//    against that fact rather than against the nine-class menu. MEASURED, not assumed: the
//    classifier sets `edge` off wallAdj and `crest` off wallCell, and a bough draws no wall
//    ring at all (see wallCell's climb branch below), so BOTH are identically empty here;
//    `open` needs a cell with neither a wall nor void 4-adjacent and a bough is a set of
//    narrow walkways over void, so it is nearly empty too (a first cut of this table put the
//    Windward's streamers and the Frostbough's cairns on `open` and got 3 pieces and 1);
//    `verge` needs a worn trail and `shore` a pond, and a bough has neither. What a bough has
//    in quantity is the LIP OF A DROP, so `brink` is the signature class of three of the five
//    reaches — which is also the one placement on a bough that cannot crowd the walking line,
//    because it is not on the walking line. A row authored on any other class is dead code.
//
// 3. THE SURFACE IS BARK, AND THAT CONSTRAINS THE VOCABULARY HARD. generateClimbBough stamps
//    BARK_FLOOR on every cell it lays, so placementSurface answers `bark` for an undressed
//    bough cell and `ledge`/`ground` only where dressClimbBough repainted it moss / stone /
//    snow. PLACEMENT_RULES is the authority on what may stand on bark, and several kinds that
//    would be obvious here (featherdrift, cairn, crystalshard, snag, bonepile) are NAT-or-crest
//    only — they are legal on a bough exclusively in its painted fraction. So every band below
//    carries at least one BARK-LEGAL row as its floor, and the NAT-only kinds ride on top of
//    the paint rather than carrying a band on their own. A band whose only kinds were NAT-only
//    would render thin at bough 40 and nobody would ever see why.
//
// Budgets are a quarter of the Depths' because a bough IS a quarter of a landing: 292 to 427
// walkable cells against a landing's ~1198 (measured over boughs 1-40).
const CLIMB_DRESSING = [
  { budget: 60, kinds: [ // 0 LEAFWAKE — the last of the real tree
    // THE SIGNATURE ROW — leaf hanging DOWN off the lip, over nothing. vinehang is the one prop
    // in the catalogue that reads downward, and a bough is almost entirely lip: this single row
    // is what sells "you are standing on a branch" from any yaw, and it spends no floor.
    K('vinehang', 'brink', 0.22, [1.1, 2.1], { color: 0x3f6330, cap: 30 }),
    // …and the undergrowth that makes the ground still imaginable. Two size families off one
    // kind, which is the cheapest hierarchy there is: the big ferns read as the band's noun and
    // the small ones as the field it stands in.
    K('fern', 'any', 0.034, [1.2, 2.0], { color: 0x4e7c34, cap: 18 }),
    K('fern', 'any', 0.030, [0.8, 1.15], { color: 0x5e8a3c, cap: 16 }),
  ] },
  { budget: 52, kinds: [ // 1 THE WINDWARD — everything leaning one way
    // THE SIGNATURE ROW — cloth, and all of it blowing one way (props.js windstreamer). This
    // reach's whole idea is a DIRECTION, and this is the only kind in the game that has one.
    K('windstreamer', 'any', 0.030, [1.0, 1.7], { color: 0x8a7a5c, color2: 0xd9a441, cap: 20 }),
    // Nests wedged into the lee of whatever still stands: the last reach with birds in it.
    K('twignest', 'any', 0.022, [0.85, 1.25], { color: 0x7a5c34, color2: 0xe6ddc4, cap: 14 }),
    // Leaf still catching on the underside of the lip, and one row of green on the deck, both
    // kept deliberately small: the forest is LEAVING here, not absent.
    K('vinehang', 'brink', 0.07, [0.85, 1.3], { color: 0x6a7a46, cap: 12 }),
    K('fern', 'any', 0.010, [0.8, 1.2], { color: 0x5e7a3c, cap: 8 }),
  ] },
  { budget: 46, kinds: [ // 2 THE CLOUDLINE — wet bark, short sightlines
    // THE SIGNATURE ROW — brackets on soaked wood. Bark-legal, and the one thing that only
    // grows where the air is permanently wet, which is exactly what this reach is.
    K('shelffungus', 'any', 0.030, [0.9, 1.8], { color: 0xb8c0bc, color2: 0x8a9a96, cap: 22 }),
    // Cloud caught on the wood and left there. Pale, on the lip, reading as mist rather than as
    // spider work, which is what the ink is for.
    K('webveil', 'brink', 0.15, [1.0, 1.7], { color: 0xdee6ea, cap: 16 }),
    K('mosspatch', 'any', 0.020, [0.8, 1.3], { color: 0x6e8276, cap: 14 }),
  ] },
  { budget: 40, kinds: [ // 3 THE FROSTBOUGH — ice on the wood, hard blue light
    // THE SIGNATURE ROW — ICICLES, which is vinehang in a different ink on the same class.
    // Reusing the downward kind across reaches 0 and 3 is the point rather than a shortcut: the
    // same shape in leaf-green and in ice-white is how the Climb shows you how far you have
    // come. Bark-legal, so this row carries the band whatever the paint did.
    K('vinehang', 'brink', 0.19, [1.0, 1.9], { color: 0xdcecf6, cap: 17 }),
    // Waymarks: the one prop that reads as MADE rather than grown (props.js cairn), left by
    // whoever came up here before you and is not here now. NAT-only, so it rides the band's
    // 34 % snow paint — which is also where it belongs, since a cairn stands on rime, not on
    // bare bark. Two size families again, so the big ones read as markers and the small as
    // the rubble they were stacked from.
    K('cairn', 'any', 0.095, [1.1, 1.8], { color: 0x9aa8b4, cap: 14 }),
    K('cairn', 'any', 0.075, [0.8, 1.05], { color: 0x8d9aa6, cap: 10 }),
  ] },
  { budget: 28, kinds: [ // 4 THE EMPTY ABOVE — bare pale wood and nothing else
    // Minimal on purpose, the mirror of The Dark Below's two kinds: a reach named for emptiness
    // is not fixed by filling it. The nests are ABANDONED and they are the only made thing left
    // up here, which says what nothing else on this bough can — something got this far once,
    // and did not stay. Bark-legal, so the band is never bare by accident.
    K('twignest', 'any', 0.024, [0.85, 1.5], { color: 0xc0b8a4, color2: 0xe8e2d2, cap: 18 }),
    // What the wind left. The one kind in the catalogue that physically cannot occlude
    // anything, riding the thin rime paint, and the last thing you see on an endless bough.
    K('featherdrift', 'any', 0.110, [0.9, 1.5], { color: 0xe4ded0, cap: 12 }),
  ] },
];

const DEPTHS_ID = /^depths:(\d+)(?:#\d+)?$/;
const CLIMB_ID = /^climb:(\d+)(?:#\d+)?$/;

// The dressing spec for a zone id (a depths landing resolves to its strata band, a climb bough
// to its reach band), or null for a zone with no entry — which renders exactly as it does today.
export function dressingFor(zoneId) {
  const m = DEPTHS_ID.exec(String(zoneId));
  if (m) {
    const band = Math.max(0, Math.floor((Number(m[1]) - 1) / 5));
    return DEPTHS_DRESSING[Math.min(DEPTHS_DRESSING.length - 1, band)];
  }
  const c = CLIMB_ID.exec(String(zoneId));
  if (c) {
    const band = Math.max(0, Math.floor((Number(c[1]) - 1) / 5));
    return CLIMB_DRESSING[Math.min(CLIMB_DRESSING.length - 1, band)];
  }
  return DRESSING[zoneId] || null;
}

// ── Terrain classification ───────────────────────────────────────────────────────────────
// The open-sky Elderwood tiers, where buildZoneMeshes emits NO wall ring at all (world.js
// ELDERWOOD_OPEN_SKY — its header carries the reasoning). Duplicated here for the same reason
// wallCell below is: world.js imports this module, so this module cannot import world.js. The
// two must not drift — a cell that is no longer DRAWN as a wall is no longer a surface, and a
// prop scattered onto its `crest`/`face` top would hang in mid-air over a twenty-metre drop.
const OPEN_SKY_ZONES = new Set(['elderwood3', 'elderwood4', 'elderwood5', 'scarp']);
// ZONE EDGES (world.js EDGE_TREATMENTS). Most edge treatments REPLACE the wall ring with mass —
// a hedge, a crown, a root wall — that stands in the same cells, so the ring cell stays a wall
// top and a wall foot for this classifier. A treatment in world.js's EDGE_VOID_KINDS (the strata
// cliff) instead REMOVES the ring and leaves those cells open sky, and then the cell is no longer
// a SURFACE: a crest prop on it would float and a `face` kind would lean out over the drop, so
// wallCell answers no. The floor beside it is still the zone's rim, though, so the `edge` CLASS
// (a compositional fact, not a material one) keeps asking rimCell and the Crossing's shed
// masonry still lies along its lip. These are the zones assigned one; duplicated rather than
// imported for the same reason OPEN_SKY_ZONES is, and test/terrainholes.mjs pins the two lists
// against each other the same way.
const EDGE_VOID_ZONES = new Set(['stonebough', 'scarp']);
// The leaf and bark inks the edge pass colours its hedges and crowns with (world.js
// buildEdgeTreatment), exported so a hedge is the same green as the trees in front of it.

// Does buildZoneMeshes draw this cell as a WALL block (or, on a zone with an edge treatment, the
// hedge / crown / root mass that stands in for one)? A surface a prop can stand on or cling to.
function wallCell(d, tx, ty) {
  if (d && EDGE_VOID_ZONES.has(d.id)) return false; // the edge pass removed the ring: open sky, not a wall
  return rimCell(d, tx, ty);
}
// Is this cell part of the zone's rim ring — a floorless cell touching floor that the renderer
// draws as its edge? (Mirrors world.js's rendersAsWall — duplicated rather than imported because
// world.js imports THIS module, and a cycle between the renderer and the content registry is a
// worse trade than eight lines of arithmetic.)
function rimCell(d, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return false;
  if (d && OPEN_SKY_ZONES.has(d.id)) return false; // no wall ring is drawn here — nothing to stand on
  // …and the Endless Climb's boughs, for the same reason and by the same rule. world.js's
  // buildZoneMeshes suppresses the wall ring for any `climb:` id (see its `openSky`), because a
  // bough is every word of ELDERWOOD_OPEN_SKY's header: real elevation, TRUE VOID off every
  // edge, fallTargetOf armed. Derived from the id family rather than added to the set above
  // because a synthesized family has no fixed membership — and because test/terrainholes.mjs
  // pins that literal set against world.js's by exact contents, so a climb id inside it would
  // fail the very check that exists to stop these two from drifting. THE HAZARD THIS ANSWERS IS
  // NOT COSMETIC: a cell the renderer no longer draws is not a surface, so without this line
  // placementSurface would hand back `crest` for the void beside every deck and scatter props
  // into thin air over a forty-unit drop.
  if (d && String(d.id).startsWith('climb:')) return false;
  if (hasFloorGeometry(d, tx, ty)) return false;
  if (bridgeAt(d, tx, ty) >= 0) return false;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) if (hasFloorGeometry(d, tx + dx, ty + dy)) return true;
  }
  return false;
}
// No ground of its own. NOT the same question as wallCell: world.js draws a wall block for
// any floorless cell that touches floor, but it draws it at GROUND level (y ≈ −0.3…2.9)
// regardless of the deck above it — so beside an elevated branch deck that same cell is a
// three-metre drop, not a parapet. The `brink` class is therefore floorless-neighbour AND
// height, which is what actually decides whether vines can hang off this tile.
function noFloor(d, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return true;
  return !hasFloorGeometry(d, tx, ty) && bridgeAt(d, tx, ty) < 0;
}

// ── W2 · THE CARVED BASIN — why the Meadow's and the Glade's signature row placed nothing ──
// Both tables say the waterline is the zone ("THE SIGNATURE ROW — untouched"), and both have
// placed ZERO reeds since the pond footprint changed. The `shore` class asks for a floor tile
// 4-adjacent to a cell of `ctx.pondCells` — world.js's pondFootprint, which is the RENDERED
// WATER SURFACE. But the generators carve the basin as a hole in the tile grid, and world.js
// draws a wall block for every floorless cell that touches floor, so between the water and the
// grass there is a one-cell ring of BANK. Measured on the shipped tree, seed 810502026:
//
//     meadow  water 62 cells · floor tiles 4-adjacent to the water: 0 · to the basin: 34
//     glade   water 39 cells · floor tiles 4-adjacent to the water: 0 · to the basin: 28
//
// Zero, in both, and invisibly so: test/zonedress.mjs passes no pondCells at all, so the band
// was measured without shores and the regression never tripped a gate. The Sunless Root's lake
// is water TILES (it has floor geometry), its bank is not carved, and its 63 shore tiles have
// always worked — which is why the bug looked like it was not there.
//
// The fix is to ask the question about the HOLE rather than about the water in it: the basin is
// the 4-connected floorless region around the pond POI, bank ring included, bounded by r + 1
// tiles so a flood can never escape the lip into the map's general void. A reed then stands on
// the grass at the top of the bank, which is where a reed stands. Nothing is placed IN the
// basin by this — floorless cells are not dressable and the classification loop skips them.
function pondBasin(dungeon) {
  const pond = dungeon.pois && dungeon.pois.pond;
  const cells = new Set();
  if (!pond || !Number.isFinite(pond.tx) || !Number.isFinite(pond.ty)) return cells;
  if (!noFloor(dungeon, pond.tx, pond.ty)) return cells; // a water-TILE lake (Sunless Root): not carved
  const { W, H } = dungeon;
  const R = (pond.r || 5) + 1;
  const stack = [[pond.tx, pond.ty]];
  cells.add(pond.ty * W + pond.tx);
  while (stack.length) {
    const [tx, ty] = stack.pop();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = tx + dx, ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const k = ny * W + nx;
      if (cells.has(k)) continue;
      if (Math.hypot(nx - pond.tx, ny - pond.ty) > R) continue;
      if (!noFloor(dungeon, nx, ny)) continue;
      cells.add(k);
      stack.push([nx, ny]);
    }
  }
  return cells;
}

// ── W-Q4 · THE ONE CLASSIFICATION HELPER ────────────────────────────────────────────────
// The placement surface of a candidate spot, as a single SURFACE_BIT (see SURFACES). Every
// prop-scatter code path in this file goes through it — the per-kind scatter AND the landmark
// search — so there is no placement that answers the "what is this made of" question its own
// way. Pure f(dungeon, tile, env): no THREE, no scene, no randomness, unit-testable headless.
//
// `env` carries the two facts only the caller knows:
//   pondCells  Set of ty*W+tx for the pond's real footprint (world.js pondFootprint)
//   floorKey   (styleId) => material key, from shared/materials.js (built once per pass)
export function placementSurface(dungeon, tx, ty, env = {}) {
  const { W, H } = dungeon;
  if (tx < 0 || ty < 0 || tx >= W || ty >= H) return 0;
  const i = ty * W + tx;
  // W2 — the pond is asked about FIRST. A carved basin has no floor geometry, so this used to
  // fall into the wall-block branch below and answer `none` for the very cells the water plane
  // is drawn on, while the `water` test forty lines down could only ever fire for a lake made
  // of water TILES. That is two answers for one pond, in the function whose whole job is to be
  // the single place the question is asked — so it answers it before it asks about ground.
  if (env.pondCells && env.pondCells.has(i)) return SB.water;
  if (!hasFloorGeometry(dungeon, tx, ty)) {
    if (bridgeAt(dungeon, tx, ty) >= 0) return SB.timber;  // a plank deck with no ground under it
    if (!wallCell(dungeon, tx, ty)) return 0;              // open void: nothing to stand on
    // A wall block is drawn in a FIXED world band whatever the terrain beside it is doing, so
    // its top face is only a ledge top when it is the local high point. Where every floor cell
    // it touches sits above CREST_Y the block is a stub against a taller cliff, and a piece on
    // its roof reads as growing out of a vertical face — the `face` surface.
    let minH = Infinity;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        if (!hasFloorGeometry(dungeon, tx + dx, ty + dy)) continue;
        const h = heightAt(dungeon, tx + dx, ty + dy);
        if (h < minH) minH = h;
      }
    }
    return minH > CREST_Y ? SB.face : SB.crest;
  }
  if (bridgeAt(dungeon, tx, ty) >= 0) return SB.timber;    // bridge / ramp planks
  const def = tileTypeAt(dungeon, tx, ty);
  if (def && def.key === 'water') return SB.water;   // (the pondCells test moved to the top)
  // fix/tree-collision phase 2 — A SOLID TILE IS NOT A SURFACE TO DRESS. A cell the level has
  // made non-walkable by tile type is the inside of something: a tree trunk, a crag, a bark
  // column. It keeps its floor geometry so it still draws as ground rather than sprouting a wall
  // block, which is exactly why this classifier used to read it as plain ground and plant a tuft
  // of grass in the middle of a trunk. Phase 2 plants 196 tree stands on tiles like these, so the
  // question stopped being theoretical. Water is asked first and keeps its own answer.
  if (def && def.walkable === false) return 0;
  const styleId = (dungeon.floorStyle && dungeon.floorStyle[i]) || 0;
  if (styleId && env.floorKey) {
    const key = env.floorKey(styleId);
    if (BARK_FLOOR_KEYS.has(key)) return SB.bark;
    if (BUILT_FLOOR_KEYS.has(key)) return SB.timber;
  }
  const h = heightAt(dungeon, tx, ty);
  // world.js buildZoneMeshes, restated: a floor cell carrying NEITHER a tile type NOR a floor
  // style is painted in trunk timber with plank seams as soon as it clears h = 0.4. Whatever
  // the terrain author meant it to be, that cell is a wooden deck on screen — and matching the
  // screen is the whole job of this classifier.
  if (!def && !styleId && h > TIMBER_MIN_HEIGHT) return SB.timber;
  return h > TIMBER_MIN_HEIGHT ? SB.ledge : SB.ground;
}

// The style-id → material-key lookup placementSurface wants. Built per pass rather than once
// at module load because applyCustomMaterials mutates FLOOR_MATERIALS in place at runtime.
function floorKeyLookup() {
  const m = new Map();
  for (const f of FLOOR_MATERIALS) m.set(f.id, f.key);
  return (id) => m.get(id) || '';
}

// Can this kind stand on a one-tile wall block at all, and at what scale? A pedestal piece is
// clamped by CREST_MAX_SCALE for occlusion already; this clamps it again by FOOTPRINT, so the
// body stays on the block instead of hanging off it. Returns 0 when even the kind's smallest
// authored scale cannot fit, which makes the whole class ineligible for that kind — and the
// budget pass then re-scatters its share onto surfaces where it does fit.
//
// `over` kinds are exempt on purpose: a curtain of vines is DESIGNED to hang off the lip and is
// offset out over it deliberately (see place()). Overhang is the point, not the defect.
function pedestalScale(k, rule) {
  if (k.over) return Math.min(k.s[1], CREST_MAX_SCALE);
  const room = (PEDESTAL_REACH - CREST_JITTER) / Math.max(0.01, rule.spread);
  const hi = Math.min(k.s[1], CREST_MAX_SCALE, room);
  return hi >= k.s[0] ? hi : 0;
}

// Collect every tile a POI names, at any nesting depth. POIs are the zone's FUNCTION —
// NPCs, stations, dens, forage nodes, the boss arena, the knotholes — and burying a
// quest-giver behind a barrel is the one way scenery can break a game. Everything here
// gets a keep-out radius below.
function poiTiles(node, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 4) return out;
  if (Array.isArray(node)) { for (const v of node) poiTiles(v, out, depth + 1); return out; }
  if (Number.isFinite(node.tx) && Number.isFinite(node.ty)) out.push([node.tx, node.ty]);
  if (Number.isFinite(node.cx) && Number.isFinite(node.cy)) out.push([node.cx, node.cy]);
  for (const k of Object.keys(node)) {
    const v = node[k];
    if (v && typeof v === 'object') poiTiles(v, out, depth + 1);
  }
  return out;
}

// The subset of the POI tree a player TALKS TO or ENTERS — NPCs, crafting/service stations
// and den mouths. Rule 4 keeps two tiles clear of anything that stands up around these, which
// the generic poiTiles walk cannot express because it throws the key away on the way down.
function actorPoiTiles(pois) {
  const out = [];
  if (!pois || typeof pois !== 'object') return out;
  for (const [key, node] of Object.entries(pois)) {
    if (key !== 'npcs' && key !== 'stations' && !key.startsWith('den')) continue;
    poiTiles(node, out);
  }
  return out;
}

// ── extractDressing — the whole placement pass ──────────────────────────────────────────
// Pure f(dungeon, zoneId): returns [{ kind, tx, ty, x, y, z, rot, scale, color, color2 }].
// NOTHING here mutates the dungeon. The records are geometry instructions for world.js and
// are never written to dungeon.props, so no dressing piece can ever change where a player
// (or a mob, or a pathfinder) may walk.
//
// `ctx` carries the two facts only the renderer knows:
//   patchAt(tx,ty) → −1 | 0 | +1, world.js's ground-material patch field (the `moss`/`worn`
//                    classes; omit and those classes simply never fire)
//   pondCells      → Set of ty*W+tx for the pond's REAL footprint (W-G's pondFootprint, not
//                    a disc). Water is never dressed; its rim is the `shore` class.
//   trailCells     → Set of ty*W+tx for the zone's worn ROUTE (world.js trailTiles). The path
//                    itself is never dressed — that is what makes it read as a path — and the
//                    floor beside it becomes the `verge` class.
export function extractDressing(dungeon, zoneId, ctx = {}) {
  const spec = dressingFor(zoneId);
  if (!spec) return [];
  const { W, H } = dungeon;
  const patchAt = typeof ctx.patchAt === 'function' ? ctx.patchAt : null;
  const pondCells = ctx.pondCells || null;
  const trailCells = ctx.trailCells || null;
  const salt = zoneSalt(zoneId);

  // KEEP-OUT: the tiles a player has to be able to see, stand on, or click.
  //   • the spawn and every exit portal — a prop growing through a portal ring is the single
  //     most obviously wrong thing here. TWO radii, because one radius is wrong in both
  //     directions: a piece is placed by its TILE but drawn at up to 3.4× scale, so a moss
  //     mat two tiles out still swallows a 2.3-unit ring — while a flat r = 3 for everything
  //     blanks a 7×7 hole, which on the Aerie's small landing pad is the entire platform the
  //     hero shot is looking at. So: r = 2 bans everything, and r = 3 bans only the LARGE
  //     kinds, which is the only class that could reach the ring anyway.
  //   • every POI tile, r = 2 (see poiTiles)
  //   • every authored prop's tile, r = 1 — the hand-placed set dressing wins over scatter
  const blocked = new Uint8Array(W * H);   // nothing at all here
  const apron = new Uint8Array(W * H);     // nothing LARGE here (see BIG_SCALE below)
  const keepOut = (arr, tx, ty, r) => {
    for (let y = Math.max(0, ty - r); y <= Math.min(H - 1, ty + r); y++) {
      for (let x = Math.max(0, tx - r); x <= Math.min(W - 1, tx + r); x++) arr[y * W + x] = 1;
    }
  };
  const ring = new Float32Array(W * H).fill(Infinity);
  const ringApron = (tx, ty, r, limit) => {
    for (let y = Math.max(0, ty - r); y <= Math.min(H - 1, ty + r); y++) {
      for (let x = Math.max(0, tx - r); x <= Math.min(W - 1, tx + r); x++) {
        const d = Math.max(Math.abs(x - tx), Math.abs(y - ty));
        // graded: the innermost tile is the strictest, and the limit relaxes outward
        const lim = limit * (1 + d * 0.9);
        const i = y * W + x;
        if (lim < ring[i]) ring[i] = lim;
      }
    }
  };
  const RING_APRON = 3;      // tiles out from a portal / the spawn
  const RING_LIMIT = 0.95;   // max drawn height allowed on the ring's own tile ring (units)
  const EXIT_LIMIT = 0.6;
  keepOut(blocked, dungeon.spawn.tx, dungeon.spawn.ty, 1);
  keepOut(apron, dungeon.spawn.tx, dungeon.spawn.ty, 3);
  ringApron(dungeon.spawn.tx, dungeon.spawn.ty, RING_APRON, RING_LIMIT);
  for (const e of dungeon.exits || []) {
    keepOut(blocked, e.tx, e.ty, 1);
    keepOut(apron, e.tx, e.ty, 2);
    ringApron(e.tx, e.ty, RING_APRON, RING_LIMIT);
    // DECLUTTER RULE 4 — TWO CLEAR TILES ROUND A THRESHOLD. The graded RING_APRON above
    // relaxes to 1.8 u one tile out and 2.7 u two tiles out, which is how the Roothold ended
    // up with ferns growing through its portal ring and the Rotheart with a red-cap cluster
    // standing inside the apron: both were legal. A door is the one thing in a frame a player
    // must be able to find, so within two tiles of it nothing stands above 0.6 u — a tussock
    // is fine, a barrel is not — and the graded relaxation applies to that limit instead.
    ringApron(e.tx, e.ty, 2, EXIT_LIMIT);
  }
  // A POI is an NPC, a station, a den, a forage node — something you walk up to and click. It
  // does not carry a ring or a beam, so it needs less than a portal does, but a 3-unit banner
  // pole on the next tile still stands between the camera and the thing you came for.
  for (const [tx, ty] of poiTiles(dungeon.pois, [])) { keepOut(blocked, tx, ty, 1); ringApron(tx, ty, 2, 1.6); }
  // …and the same rule-4 limit for the POIs you WALK UP TO AND TALK TO. 1.6 u on the next
  // tile is a barrel, a crate stack or an urn pair standing between the camera and a quest
  // giver; the rest of the POI set (forage nodes, a pond, a trunk centre) keeps 1.6, because
  // those are places rather than faces and the frame does not have to read them at a glance.
  for (const [tx, ty] of actorPoiTiles(dungeon.pois)) ringApron(tx, ty, 2, EXIT_LIMIT);
  for (const p of dungeon.props || []) if (Number.isFinite(p.tx)) keepOut(blocked, p.tx, p.ty, 1);

  // CLASSIFY every tile once. `cls` is a bitmask over CLASSES; 0 = not dressable.
  const BIT = {};
  CLASSES.forEach((c, i) => { BIT[c] = 1 << i; });
  // Uint16, not Uint8: `crest` is the ninth class and 1 << 8 does not survive a byte.
  const cls = new Uint16Array(W * H);
  // W-Q4 — and the SURFACE of every tile alongside its class (see placementSurface). The class
  // census is now a CLASS × SURFACE matrix (`grid`) rather than a per-class total, because a
  // kind's eligible pool is the INTERSECTION of the two: the budget scaling below has to size
  // itself against the tiles the kind may actually stand on, or filtering the wrong surfaces
  // out would simply make the zone sparser instead of re-scattering the same number of pieces.
  const env = { pondCells, floorKey: floorKeyLookup() };
  // W2 — the carved basin (see pondBasin): the hole, bank ring included. This is what the
  // `shore` class is measured against; `pondCells` (the rendered water) is what the `water`
  // SURFACE is measured against. Two different questions about the same pond, and conflating
  // them is what left the Meadow and the Glade with no reeds at all.
  const basinCells = pondBasin(dungeon);
  const NS = SURFACES.length;
  const CREST_C = CLASSES.indexOf('crest');
  const SHORE_C = CLASSES.indexOf('shore');
  const surf = new Uint8Array(W * H);
  const grid = new Int32Array(CLASSES.length * NS);
  for (let ty = 0; ty < H; ty++) {
    for (let tx = 0; tx < W; tx++) {
      const i = ty * W + tx;
      if (blocked[i]) continue;
      // W2 — THE WATER SURFACE, the one class that is not floor and is not a wall top. It has
      // existed in SURFACES since W-Q4 and no tile has ever carried it, because the loop below
      // skips the pond before it can be classified: "nothing in the current vocabulary floats".
      // One kind now does — the lily pad — and it is the only kind whose PLACEMENT_RULES row
      // names `water`, so opening the surface cannot move a single existing piece. The class
      // is `shore` (a pad IS the waterline, seen from above); the surface is what keeps every
      // other kind off it. A pond cell's topHeightAt is 0 and the water plane is drawn at
      // world.js WATER_Y = 0.07, so the pad builder carries that 0.07 itself.
      if (pondCells && pondCells.has(i)) {
        cls[i] = BIT.shore;
        surf[i] = SB.water;
        grid[SHORE_C * NS + SURFACE_INDEX[SB.water]]++;
        continue;
      }
      if (!hasFloorGeometry(dungeon, tx, ty)) {
        // W-Q3 — THE WALL TOPS. The one non-floor class: the top face of a wall block, which
        // no floor class can reach and which is up to a third of the frame in the zones that
        // score worst. Deliberately DISJOINT from `any` — a table row has to ask for `crest`
        // by name, so adding the class cannot silently change a zone that already won.
        if (wallCell(dungeon, tx, ty)) {
          cls[i] = BIT.crest;
          const s = placementSurface(dungeon, tx, ty, env);
          surf[i] = s;
          grid[CREST_C * NS + SURFACE_INDEX[s]]++;
        }
        continue;
      }
      if (bridgeAt(dungeon, tx, ty) >= 0) continue;           // bridges and ramps are ROUTES
      // (W-G's "never dress the water" now happens above, where a pond cell is classified as
      // the `water` surface instead of being dropped — the effect on every kind but the lily
      // pad is identical, because no other kind's PLACEMENT_RULES row names `water`.)
      // The worn route is kept CLEAR. A path with ground cover growing down the middle of it
      // is not a path; the whole read comes from the contrast between the bare line and the
      // crowded margin, which is what the `verge` class below is for.
      if (trailCells && trailCells.has(i)) continue;
      if (onSteps(dungeon, tx, ty)) continue;   // a stair or a rope bridge is kept clear from end to end
      const def = tileTypeAt(dungeon, tx, ty);
      if (def && (def.key === 'water' || def.blocks || def.climb)) continue;
      let m = BIT.any;
      const h = heightAt(dungeon, tx, ty);
      let wallAdj = false, voidAdj = false, shoreAdj = false, trailAdj = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          if (rimCell(dungeon, tx + dx, ty + dy)) wallAdj = true; // the rim's foot, drawn as wall or edge
          if (!dx || !dy) { // 4-neighbours only for the drop / shore / verge tests
            if (noFloor(dungeon, tx + dx, ty + dy)) voidAdj = true;
            // THE SHORE, fixed (see pondBasin): the basin INCLUDING its carved bank ring, or —
            // for a lake made of water tiles rather than of a hole — the water itself.
            const nk = (ty + dy) * W + (tx + dx);
            if ((pondCells && pondCells.has(nk)) || basinCells.has(nk)) shoreAdj = true;
            if (trailCells && trailCells.has((ty + dy) * W + (tx + dx))) trailAdj = true;
          }
        }
      }
      if (wallAdj) m |= BIT.edge;
      if (voidAdj && h > 1.2) m |= BIT.brink; // a LIP, not the map border at ground level
      if (shoreAdj) m |= BIT.shore;
      if (trailAdj) m |= BIT.verge;
      if (!wallAdj && !voidAdj) m |= BIT.open;
      if (patchAt) {
        const lvl = patchAt(tx, ty);
        if (lvl > 0) m |= BIT.moss;
        else if (lvl < 0) m |= BIT.worn;
      }
      cls[i] = m;
      const s = placementSurface(dungeon, tx, ty, env);
      surf[i] = s;
      const si = SURFACE_INDEX[s];
      if (si !== undefined) for (let c = 0; c < CLASSES.length; c++) if (m & (1 << c)) grid[c * NS + si]++;
    }
  }

  // BUDGET. Each kind's authored `rate` is a per-eligible-tile probability; the expected
  // total is the sum over kinds of rate × |class|. Scale every rate by the one factor that
  // brings that total to the zone's budget, so a big map thins out and a small one fills in
  // while the MIX the table authored stays exactly as written.
  //
  // W-Q4: "|class|" is now |class ∩ the surfaces this KIND is allowed on|, which is the whole
  // reason the surface filter costs the zone nothing. Sizing the scale factor against the raw
  // class count and then dropping the disallowed tiles at pick time would simply thin every
  // filtered zone out; counting the eligible pool first means the rate rises to compensate and
  // the zone lands the same number of pieces, redistributed onto surfaces where they belong.
  const idxOf = (c) => CLASSES.indexOf(c);
  // Per-kind eligibility, resolved once: the allowed-surface mask, minus wall tops when the
  // kind's footprint cannot fit on a one-tile block (pedestalScale), and the pedestal scale
  // ceiling the placer will clamp to.
  const kindRule = spec.kinds.map((k) => {
    const rule = placementRule(k.kind);
    const pedScale = pedestalScale(k, rule);
    let on = rule.on;
    if (!pedScale) on &= ~(SB.crest | SB.face);
    return { on, pedScale, spread: rule.spread, h: rule.h };
  });
  const eligible = (ki) => {
    const c = idxOf(spec.kinds[ki].on);
    if (c < 0) return 0;
    let n = 0;
    for (let s = 0; s < NS; s++) if (kindRule[ki].on & (1 << s)) n += grid[c * NS + s];
    return n;
  };
  let expected = 0;
  spec.kinds.forEach((k, ki) => { expected += k.rate * eligible(ki); });
  // A DEAD ROW IS A ROW WITH NO POOL, and this is the only place in the file that can say so.
  // `eligible(ki)` is already the exact question — |class ∩ the surfaces this kind may stand on|
  // — and a row whose answer is 0 adds nothing to `expected`, draws no tile into its pool and
  // places nothing at any seed. Four such rows shipped: the Underbough's and the Canopy's
  // `vinehang/brink` (neither zone has a single `brink` cell) and the Glade's `sapling/verge`
  // and `tussock/verge` (the Glade has no worn route, so no `verge` either). Each was named in
  // its own table as a signature row or as "the only long grass in the zone", so the table said
  // one thing and the frame showed another — silently, because nothing ever asked.
  //
  // test/zonedress.mjs asks now, through this hook. It is write-only and opt-in, so a shipped
  // client never allocates for it, and it is the one fact that cannot be recovered from the
  // returned records: a record carries its KIND but not the CLASS the row aimed it at, so a
  // kind that is alive on one row and dead on another is invisible from the outside.
  if (ctx.rowReport) spec.kinds.forEach((k, ki) => ctx.rowReport.push({ ki, kind: k.kind, cls: k.on, eligible: eligible(ki) }));
  // Bidirectional on purpose: a big map thins out AND a small one fills in, so `budget` is
  // the number of pieces the zone actually gets rather than a ceiling it may never reach
  // (the Underbough is 328 floor tiles and was landing 37 pieces against a budget of 120).
  // The per-kind probability is still capped so no class is ever wall-to-wall.
  const scale = expected > 0 ? spec.budget / expected : 0;

  const out = [];
  const used = new Uint8Array(W * H);
  let seq = 0;
  const place = (kind, tx, ty, rotStream, sRange, o, pedScale = 0) => {
    const w = tileToWorld(tx, ty);
    let jx = (dhash(tx, ty, rotStream + 701) - 0.5) * TILE * 0.62;
    let jz = (dhash(tx, ty, rotStream + 907) - 0.5) * TILE * 0.62;
    let rot = dhash(tx, ty, rotStream + 313) * Math.PI * 2;
    if (o.on === 'brink' || o.face) {
      // WHICH floorless cell to lean on matters. A `brink` kind hangs off the DROP, so any
      // floorless neighbour will do. A `face` kind (shelf fungus, egg sacs) grows on a WALL,
      // and sliding one half a tile toward a floorless cell that is a void rather than a wall
      // is how you get a bracket fungus cantilevered out over a chasm — which is what the
      // Spiral's frame showed. When there is no wall to lean on, it stays on its tile.
      let vx = 0, vz = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const hit = o.on === 'brink' ? noFloor(dungeon, tx + dx, ty + dy) : wallCell(dungeon, tx + dx, ty + dy);
        if (hit) { vx += dx; vz += dy; }
      }
      const len = Math.hypot(vx, vz);
      if (len > 0) {
        jx = (vx / len) * TILE * 0.44;
        jz = (vz / len) * TILE * 0.44;
        // Turned to the edge, but not to attention: a rim is a run of consecutive tiles, so
        // an exactly-outward facing on every one of them draws a picket fence of identical
        // objects — the procedural tell this whole pass is trying to erase. ±0.45 rad is
        // enough to break the row and not enough to point a shelf fungus at the sky.
        rot = Math.atan2(vx, vz) + (dhash(tx, ty, rotStream + 577) - 0.5) * 0.9;
      }
    }
    // W2 — ACROSS THE ROUTE. One kind spans a walked line rather than standing beside it: the
    // Boughmarket's lantern string, whose two posts belong on the two verges of the aisle. So
    // its yaw is the route NORMAL — the direction from this verge tile to the trail it shoulders
    // — and its jitter is zeroed, because a span that is nudged half a tile off the line no
    // longer spans it. This is the mirror of the `brink` rule: that one turns a piece to face
    // the drop, this one turns a piece to reach the far side.
    if (o.across && trailCells) {
      let vx = 0, vz = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (trailCells.has((ty + dy) * W + (tx + dx))) { vx += dx; vz += dy; }
      }
      if (vx || vz) { jx = 0; jz = 0; rot = Math.atan2(vx, vz); }
    }
    const s0 = sRange[0], s1 = sRange[1];
    let scale = s0 + dhash(tx, ty, rotStream + 149) * (s1 - s0);
    // A CREST piece stands on a wall block's top face, not on ground: the cell has no floor,
    // so topHeightAt would put it at y = 0, three metres inside the rock. Its jitter is also
    // pulled in — a block is exactly one tile wide with a drop on every side, and a piece
    // slid 0.62 tiles out would hang off it.
    let y = topHeightAt(dungeon, tx, ty);
    if (o.on === 'crest') {
      y = CREST_Y;
      jx = (dhash(tx, ty, rotStream + 701) - 0.5) * TILE * 0.34;
      jz = (dhash(tx, ty, rotStream + 907) - 0.5) * TILE * 0.34;
      if (scale > CREST_MAX_SCALE) scale = CREST_MAX_SCALE; // never a new occluder (see CLASSES)
      // …and never wider than the block it stands on (see PEDESTAL_REACH). The occlusion clamp
      // above is about the CAMERA; this one is about the GROUND — a piece drawn wider than the
      // one-tile top face has its body hanging in the air beside a vertical rock face, which is
      // exactly what the owner photographed.
      if (pedScale && scale > pedScale) scale = pedScale;
      // `over`: a kind that hangs DOWN the block's face rather than standing on its roof.
      // The visible face of a wall block is the one looking at floor, so lean the piece that
      // way — the mirror of the `brink` rule, which leans a floor piece toward the void.
      if (o.over) {
        let vx = 0, vz = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (hasFloorGeometry(dungeon, tx + dx, ty + dy)) { vx += dx; vz += dy; }
        }
        const len = Math.hypot(vx, vz);
        if (len > 0) {
          jx = (vx / len) * TILE * 0.46;
          jz = (vz / len) * TILE * 0.46;
          rot = Math.atan2(vx, vz) + (dhash(tx, ty, rotStream + 577) - 0.5) * 0.9;
        }
      }
    }
    out.push({
      id: 'w' + (seq++), kind, tx, ty,
      x: w.x + jx, y, z: w.z + jz,
      rot, scale,
      color: o.color, color2: o.color2,
    });
  };

  const snug = (tx, ty) => {
    const h = heightAt(dungeon, tx, ty);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        if (noFloor(dungeon, tx + dx, ty + dy)) return false;
        if (Math.abs(heightAt(dungeon, tx + dx, ty + dy) - h) > 0.6) return false;
      }
    }
    return true;
  };

  const structD = new Uint8Array(W * H).fill(STRUCT_R);
  {
    const q = [];
    for (let ty = 0; ty < H; ty++) {
      for (let tx = 0; tx < W; tx++) {
        const i = ty * W + tx;
        const isStruct = noFloor(dungeon, tx, ty)
          || (pondCells && pondCells.has(i))
          || (trailCells && trailCells.has(i));
        if (isStruct) { structD[i] = 0; q.push(i); }
      }
    }
    for (let head = 0; head < q.length; head++) {
      const i = q[head];
      const d = structD[i];
      if (d >= STRUCT_R) continue;
      const cx = i % W, cy = (i - cx) / W;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const j = ny * W + nx;
          if (structD[j] > d + 1) { structD[j] = d + 1; q.push(j); }
        }
      }
    }
  }

  const FOCUS_R = 7;       // tiles; ≈ 1.4 × the visible half-frame, so the falloff is off-screen
  const FOCUS_GAIN = 4.6;  // rank multiplier at the spawn / an exit
  const FOCUS_GAIN_POI = 2.2; // …and at a POI, which is somewhere you go, not where you arrive
  const focus = new Float32Array(W * H).fill(1);
  const anchors = [[dungeon.spawn.tx, dungeon.spawn.ty, FOCUS_GAIN]];
  for (const e of dungeon.exits || []) anchors.push([e.tx, e.ty, FOCUS_GAIN]);
  for (const [tx, ty] of poiTiles(dungeon.pois, [])) anchors.push([tx, ty, FOCUS_GAIN_POI]);
  for (const [ax, ay, gain] of anchors) {
    for (let ty = Math.max(0, ay - FOCUS_R); ty <= Math.min(H - 1, ay + FOCUS_R); ty++) {
      for (let tx = Math.max(0, ax - FOCUS_R); tx <= Math.min(W - 1, ax + FOCUS_R); tx++) {
        const d = Math.hypot(tx - ax, ty - ay);
        if (d > FOCUS_R) continue;
        const f = 1 + (gain - 1) * (1 - d / FOCUS_R);
        const i = ty * W + tx;
        if (f > focus[i]) focus[i] = f;
      }
    }
  }

  // Kinds are laid in TABLE ORDER onto tiles no earlier kind took, so the row a designer
  // wrote first (the rare, large, silhouette-carrying one) is never crowded out by the
  // ground cover that fills the gaps around it.
  //
  // Within a kind the tiles are chosen BY HASH RANK, not by scan order. That distinction is
  // not cosmetic: taking the first `cap` tiles a raster scan reaches piles every capped kind
  // into the north-west corner of the map and leaves the rest of the zone bare (the Hollow
  // Deep, whose spawn is at the SOUTH rim, was landing one piece anywhere near the player).
  // Ranking a uniform hash spreads the same count evenly over the whole class, and is still
  // pure f(tile) — every client and every harness run picks the identical set.
  // W-Q5 · TALL SEPARATION. A piece drawn above TALL_H is a silhouette in its own right; two of
  // them on neighbouring tiles are not two silhouettes, they are one wall. That is what turned
  // the Boughmarket into a barricade of brown boxes you cannot pick a player out of, and it is
  // the second half of the gameplay-readability gate the ring apron opens. So a tall piece will
  // not stand within one tile of a tall piece already placed. Deliberately NOT a rule about
  // ground cover: moss, scree and grass are supposed to run together, and it is exactly that
  // contrast — a continuous low mat, discrete tall bodies — that reads as composed.
  //
  // 1.4 units is a little under the player's own standing height, so the set it catches is
  // precisely the set that can hide one.
  const TALL_H = 1.4;
  const tall = new Uint8Array(W * H);
  const tallClear = (tx, ty) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = tx + dx, ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        if (tall[ny * W + nx]) return false;
      }
    }
    return true;
  };

  // ── THE LANDMARK GOES FIRST ────────────────────────────────────────────────────────────
  // It used to be appended after the scatter, which meant nothing kept the scatter off it: the
  // Boughmarket's timber gate stood buried in its own crate stacks and read as one more pile of
  // stock, and the Glade's flowering trellis — the single most interesting object in that zone —
  // was out-competed by grass. A landmark is the one silhouette a zone owns, so it is chosen
  // BEFORE anything else and claims its ground first. Its anchor search reads only the terrain
  // (landmarkAnchor takes no scatter state), so moving it earlier changes where nothing goes,
  // not where it goes — every existing anchor is exactly where it was.
  const lm = spec.landmark;
  const lmAnchor = lm ? landmarkAnchor(dungeon, lm, salt, trailCells, env) : null;
  if (lmAnchor) {
    // Reserve the piece's own tile and the ring around it. Landmarks are 2.4–6.8 units tall and
    // 3–5 wide; anything standing against one is inside its footprint, not beside it.
    const [ax, ay] = lmAnchor;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = ax + dx, ny = ay + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        used[ny * W + nx] = 1;
      }
    }
    tall[ay * W + ax] = 1;
  }

  spec.kinds.forEach((k, ki) => {
    const bit = 1 << idxOf(k.on);
    const p = Math.min(0.5, k.rate * scale);
    if (p <= 0) return;
    const stream = salt + ki * 37;
    const big = k.s[1] > BIG_SCALE;
    const allow = kindRule[ki].on;
    const pedScale = kindRule[ki].pedScale;
    // The drawn top height of this row at its LARGEST authored scale — what the ring apron and
    // the tall-separation rule both ask about (see PLACEMENT_RULES.h). A crest row is clamped
    // by CREST_MAX_SCALE / pedScale, so ask about the height it will actually be drawn at.
    const topScale = k.on === 'crest' && pedScale ? Math.min(k.s[1], pedScale) : k.s[1];
    const drawnH = kindRule[ki].h * topScale;
    const isTall = drawnH > TALL_H;
    // Which clump field this row reads. Rows in the same family share one, so a clump is a
    // mixed grouping rather than three scatters that happen to overlap.
    const clumpStream = salt + 9001 + (CLUMP_FAMILY[k.kind] || 0) * 613;
    // `verge` and `shore` follow a feature AND want to be continuous: a path shoulder and a
    // waterline read as one line, and clumping them would break the very thing that makes them
    // legible. `brink` is the exception among the feature rows and gets clumped anyway — a rim
    // run of identical vine strands at even spacing was called "a continuous picket fence, the
    // single most obviously procedural element in the frame", and it VEILS the fall line rather
    // than marking it, which is a safety argument as much as an art one. Gathered into runs of
    // a few with clear lip between, it goes back to being punctuation that says "edge here".
    const clumped = k.on !== 'verge' && k.on !== 'shore';
    const gathers = k.on === 'open' || k.on === 'any';
    const pool = [];
    for (let ty = 0; ty < H; ty++) {
      for (let tx = 0; tx < W; tx++) {
        const i = ty * W + tx;
        if (used[i] || !(cls[i] & bit)) continue;
        // W-Q4 · THE RULE TABLE, applied. The same mask the budget above sized itself against,
        // so a tile this kind may not stand on was never counted as its own in the first place.
        if (!(allow & surf[i])) continue;
        // W-Q5 · THE RING APRON. A piece taller than this tile allows would stand between the
        // camera and a portal ring, its beam or the spawn ring. Height, not scale — see above.
        if (drawnH > ring[i]) continue;
        // Large pieces stay off the affordance aprons — but a CREST piece is exempt, and for
        // a reason rather than for convenience: the apron protects a ring drawn flat on the
        // FLOOR, and a crest cell is a solid three-metre block already standing between that
        // ring and any camera that a prop on its roof could occlude from. Excluding crest
        // cells would only delete the nearest and most useful ring of them.
        if (big && apron[i] && k.on !== 'crest') continue;
        if (k.snug && !snug(tx, ty)) continue;
        let w = focus[i];
        if (clumped) w *= 1 + CLUMP_GAIN * clumpAt(tx, ty, clumpStream);
        if (gathers) w *= 1 + STRUCT_GAIN * (1 - structD[i] / STRUCT_R);
        pool.push([dhash(tx, ty, stream) / w, tx, ty]);
      }
    }
    const want = Math.min(k.cap != null ? k.cap : Infinity, Math.round(p * pool.length));
    if (want <= 0) return;
    // ties broken by tile index so the sort is total (two tiles can share a hash)
    pool.sort((a, b) => (a[0] - b[0]) || ((a[2] * W + a[1]) - (b[2] * W + b[1])));
    let n = 0;
    for (let c = 0; c < pool.length && n < want; c++) {
      const tx = pool[c][1], ty = pool[c][2];
      // A tall body waits for its own space. It skips the tile rather than the row, so the
      // count is spent further along the ranked pool instead of being lost — the zone keeps
      // its density and gains the spacing.
      if (isTall && !tallClear(tx, ty)) continue;
      const i = ty * W + tx;
      used[i] = 1;
      if (isTall) tall[i] = 1;
      place(k.kind, tx, ty, stream, k.s, k, pedScale);
      n++;
    }
  });

  // ── THE LANDMARK ─────────────────────────────────────────────────────────────────────
  // One per zone, and the only piece here placed by SEARCH rather than by scatter. The
  // critics' loudest single note was that the endgame terraces are one slab template
  // recoloured; the answer is a silhouette each zone owns, standing where you first look.
  // Its ground was claimed before the scatter ran (see THE LANDMARK GOES FIRST); this is only
  // where the record is emitted, so it still lands last in the list as it always has.
  if (lmAnchor) {
    const w = tileToWorld(lmAnchor[0], lmAnchor[1]);
    out.push({
      id: 'wlm', kind: lm.kind, tx: lmAnchor[0], ty: lmAnchor[1],
      x: w.x, y: topHeightAt(dungeon, lmAnchor[0], lmAnchor[1]), z: w.z,
      rot: lm.rot != null ? lm.rot : dhash(lmAnchor[0], lmAnchor[1], salt + 4241) * Math.PI * 2,
      scale: lm.scale || 1, color: lm.color, color2: lm.color2, landmark: true,
    });
  }
  return out;
}

// Where the landmark stands. An authored POI wins when the table names one (the Roost's
// perch, the Oak's hearth, the Crown's beacon). Otherwise: the clearest tile in a ring
// `near` tiles out from spawn — clear enough that the piece isn't growing through a wall,
// close enough to be the thing you see when you arrive, and never on top of a portal.
// Deterministic scan order + a deterministic score, so every client picks the same tile.
function landmarkAnchor(dungeon, lm, salt, trailCells, env = {}) {
  const { W, H } = dungeon;
  // W-Q4: the landmark is a prop, so it consults the same table every scatter kind does. Until
  // now this was the ONE placement path in the file that asked no material question at all —
  // it took the clearest tile it could find, which on a branch tier means the timber deck.
  const lmAllow = placementRule(lm.kind).on;
  // A landmark is the one dressing piece big enough to hide something that matters, so this is
  // where the POI keep-out that used to blanket the whole scatter now lives: nothing five
  // metres tall goes within two tiles of a quest-giver, a station, a den or the boss arena.
  const pois = poiTiles(dungeon.pois, []);
  const clear = (tx, ty, mode) => {
    if (tx < 1 || ty < 1 || tx >= W - 1 || ty >= H - 1) return false;
    if (!hasFloorGeometry(dungeon, tx, ty) || bridgeAt(dungeon, tx, ty) >= 0) return false;
    // …and never IN the worn route. The landmark is the one piece placed by search rather
    // than by class, so it never saw the trail exclusion the scatter gets — and it is also the
    // only piece big enough to stand in a path and block it: five zones were putting a five-
    // metre monument down the middle of their own main line.
    if (trailCells && trailCells.has(ty * W + tx)) return false;
    if (!(lmAllow & placementSurface(dungeon, tx, ty, env))) return false;
    const h = heightAt(dungeon, tx, ty);
    if (mode >= 2) {
      let n = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (hasFloorGeometry(dungeon, tx + dx, ty + dy) && Math.abs(heightAt(dungeon, tx + dx, ty + dy) - h) <= 1.6) n++;
      }
      if (n < 2) return false;
    } else {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (mode >= 1 && dx && dy) continue;
          if (!hasFloorGeometry(dungeon, tx + dx, ty + dy)) return false;
          // A stepped tier has no tile whose neighbours all sit within half a block of it.
          if (Math.abs(heightAt(dungeon, tx + dx, ty + dy) - h) > (mode >= 1 ? 1.2 : 0.6)) return false;
        }
      }
    }
    const eR = mode >= 1 ? 2 : 3;
    for (const e of dungeon.exits || []) if (Math.abs(e.tx - tx) <= eR && Math.abs(e.ty - ty) <= eR) return false;
    if (Math.abs(dungeon.spawn.tx - tx) <= 2 && Math.abs(dungeon.spawn.ty - ty) <= 2) return false;
    for (const [px, py] of pois) if (Math.abs(px - tx) <= 2 && Math.abs(py - ty) <= 2) return false;
    return true;
  };
  if (lm.poi && dungeon.pois && dungeon.pois[lm.poi]) {
    const p = dungeon.pois[lm.poi];
    const d = Number.isFinite(p.tx) ? Math.hypot(p.tx - dungeon.spawn.tx, p.ty - dungeon.spawn.ty) : Infinity;
    if (d <= (lm.near || 4) + 3 && clear(p.tx, p.ty)) return [p.tx, p.ty];
  }
  const near = lm.near || 4;
  const sx = dungeon.spawn.tx, sy = dungeon.spawn.ty;
  const ring = (lo, hi, mode) => {
    let best = null, bestScore = -1;
    const R = Math.ceil(hi);
    for (let ty = Math.max(1, sy - R); ty <= Math.min(H - 2, sy + R); ty++) {
      for (let tx = Math.max(1, sx - R); tx <= Math.min(W - 2, sx + R); tx++) {
        const d = Math.hypot(tx - sx, ty - sy);
        if (d < lo || d > hi) continue;
        if (!clear(tx, ty, mode)) continue;
        let openN = 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (hasFloorGeometry(dungeon, tx + dx, ty + dy)) openN++;
        const score = openN * 10 - Math.abs(d - near) * 4 + dhash(tx, ty, salt + 8123);
        if (score > bestScore) { bestScore = score; best = [tx, ty]; }
      }
    }
    return best;
  };
  const lo = Math.max(2.6, near - 0.6), hi = near + 1.8;
  const perch = lm.perch ? 2 : 1;
  return ring(lo, hi, 0) || ring(lo, hi, 1) || ring(lo, hi, perch) || ring(hi, near + 7, perch);
}

