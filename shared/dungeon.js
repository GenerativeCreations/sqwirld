// Shared zone generation — runs identically on server (Node) and client (browser).
// The server picks seeds and every client regenerates the exact same zones.
//
// Generators:
//   rooms  — classic rooms + L-corridors (The Mossy Cellar)
//   warren — cellular-automata caves (The Tangled Warren)
//   roots  — concentric ring corridors around a great root column (The Hollowed Roots)
//   drey   — authored hub town with elevated treehouse platforms (The Great Drey)
//
// Every zone returns: { W, H, tiles (0 wall / 1 floor), heights (Float32 world-Y
// per tile), rooms, spawn {tx,ty}, exits [{tx,ty,to,label}], pois {…} }

import { deserializeDungeon } from './levelformat.js';
import { STARTER_TILE_TYPES, TILE_SLOW_MIN } from './tiletypes.js';
import { brickRunTop, buildBrickIndex } from './bricks.js';
import { deckIndex, buildDeckIndex } from './decklayers.js'; // feat/platform-layers (P12)
import { layWays, onSteps, onSlope } from './treepath.js';
export { DECK_LAYER_GAP, DECK_EXTRA_MAX, deckLayersOf, allDeckLayers, writeDeckLayers, addDeckLayer, removeDeckLayer, hasExtraDecks, buildDeckIndex } from './decklayers.js';
import { raiseTerrain, TERRAIN } from './terrain.js';
import { raiseTerraces, farHeaps, bestStorey, growGroves, TERRACES } from './terraces.js';
import { solidStops, solidAt, solidTop, floorUnder, refreshSolids, AIR_UP } from './solids.js';
import { CANOPY_TREE_SIZES, canopyTreePlan, canopyHeightForSeat, BOUGH_STYLE_ID, boughRootGap, BOUGH_ROOT_MAX } from './canopytree.js'; // feat/trees-into-crown

export const TILE = 2; // world units per tile
export const STEP_MAX = 0.75; // max walkable height delta between adjacent positions

// THE LAYER KEY — the quantizer every (tile, layer) VISITED SET and every (tile, layer) CACHE
// keys on. It exists because a walkable height is a float and two arrivals at the SAME layer
// must hash the same; the bug it now prevents is the opposite one.
//
// It used to be `Math.round(h * 2)` — buckets HALF A WORLD UNIT wide — written when every
// walkable height in the game was a multiple of 0.75 and the only two layers a tile could
// expose were a ground and a deck far above it. Bricks broke that premise: BRICK_LATTICE is
// 0.375, so a slab-topped column at 1.125 and a deck at 1.0 land in the SAME bucket while being
// genuinely distinct BFS states. Merging distinct states in a VISITED set does not merely blur a
// number — it makes the walker skip a state it never visited, so the reachability ribbon (and
// `npm test`'s zone gate, and handleSaveZone's refusal) can report a perfectly walkable zone as
// unreachable. test/bricks.js §9 builds exactly that zone and runs the OLD key over it, red.
//
// WHY 64ths and not the coarsest key that separates today's quanta (8ths would separate the
// 0.375 lattice from the 0.25 heightDelta family): the fineness costs NOTHING. The number of
// states per tile is bounded by layersAt's length — at most a ground layer and a deck layer —
// not by the key's resolution, so a finer key can only ever stop a false merge; it can never
// add states that don't exist. 1/64 sits well below the finest authored quantum (BRICK_LATTICE
// is 24/64) and well above float noise, which is the only thing the rounding is still for.
export const LAYER_KEY_SCALE = 64;
export const layerKey = (h) => Math.round((h || 0) * LAYER_KEY_SCALE);
export const layerKeyY = (h) => layerKey(h) / LAYER_KEY_SCALE;
const DEFAULT_CLIMB_HEIGHT = 3; // Locomotion P1: how tall a climbable column rises when no
                                // adjacent deck sets its top and no explicit climbTop is authored

// Baked-level registry. When a zone has a committed/edited level file, it is
// deserialized and registered here; generateZone then returns a clone of it INSTEAD
// of running the procedural generator. Empty registry (the default) === legacy
// behavior, byte-for-byte. Filled by the server (fs) and client (fetch) at startup.
const BAKED = new Map();
export function registerBakedLevel(zoneId, json) { BAKED.set(zoneId, deserializeDungeon(json)); }
export function hasBakedLevel(zoneId) { return BAKED.has(zoneId); }
export function clearBakedLevels() { BAKED.clear(); }

// Deep copy a dungeon template so callers can mutate freely without touching the
// registry's immutable copy. Typed arrays are cloned; data is JSON-deep-copied.
// `bricks` is deep-copied like any other authored list; its derived column index is REBUILT on
// the copy rather than shared, so an edit to the clone can never reach back into the registry's
// immutable one (the index holds references to the very record objects layersAt reads).
function cloneDungeon(d) {
  const out = {
    W: d.W,
    H: d.H,
    tiles: d.tiles.slice(),
    heights: d.heights.slice(),
    bridges: d.bridges.slice(),
    rooms: JSON.parse(JSON.stringify(d.rooms || [])),
    spawn: { tx: d.spawn.tx, ty: d.spawn.ty },
    exits: JSON.parse(JSON.stringify(d.exits || [])),
    pois: JSON.parse(JSON.stringify(d.pois || {})),
    props: JSON.parse(JSON.stringify(d.props || [])),
    ...(d.bridgeStyle ? { bridgeStyle: d.bridgeStyle.slice() } : {}),
    ...(d.floorStyle ? { floorStyle: d.floorStyle.slice() } : {}),
    ...(d.tileType ? { tileType: d.tileType.slice() } : {}),
    ...(d.tileTypes ? { tileTypes: JSON.parse(JSON.stringify(d.tileTypes)) } : {}),
    ...(d.decor ? { decor: JSON.parse(JSON.stringify(d.decor)) } : {}),
    ...(d.bricks ? { bricks: JSON.parse(JSON.stringify(d.bricks)) } : {}),
    ...(d.decks2 && d.decks2.length ? { decks2: d.decks2.map((r) => ({ i: r.i, h: r.h, s: r.s })) } : {}),
  };
  if (out.bricks) buildBrickIndex(out);
  if (out.decks2) buildDeckIndex(out);   // the copy's own index, never the registry's
  return out;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function blank(W, H) {
  return {
    W, H,
    tiles: new Uint8Array(W * H),
    heights: new Float32Array(W * H),
    // second walkable layer: a true bridge above the base floor (-1 = none).
    // A bridge tile is walkable BOTH at heights[i] (underneath) and bridges[i].
    bridges: new Float32Array(W * H).fill(-1),
    rooms: [],
    spawn: { tx: 2, ty: 2 },
    exits: [],
    pois: {},
  };
}

// WP-B — the tile-type def governing a cell, or null for plain (tileType 0) cells, an
// absent registry, or an id the registry doesn't carry. Fail-OPEN on an unknown id (treat
// as plain/walkable): a stale or partial registry must never wall a mover into a client<->
// server disagreement — the PROTO bump that ships tile types is what guarantees every
// client has the reading code, not a fail-closed default here. Linear scan over a tiny
// per-zone array, and only for the rare non-zero cell (plain cells short-circuit), so this
// stays cheap on the per-tick collision path.
function typeDefAt(d, tx, ty) {
  if (!d.tileType || !d.tileTypes) return null;
  const id = d.tileType[ty * d.W + tx];
  if (!id) return null;
  for (let k = 0; k < d.tileTypes.length; k++) if (d.tileTypes[k].id === id) return d.tileTypes[k];
  return null;
}
// Public accessor for the renderer (world.js) — bounds-checked.
export function tileTypeAt(d, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return null;
  return typeDefAt(d, tx, ty);
}
// Locomotion Phase 1 — CLIMBING. A tile is climbable when its tile-type def carries the
// optional `climbable` flag (see shared/tiletypes.js). Shared so server validation
// (server/game.js handleClimb) and the client's latch/pose read the SAME geometry — the
// same by-construction agreement WP-B relies on for `walkable`. Fail-CLOSED here (an
// unknown/absent def is not climbable): unlike the walkable read, treating a mystery cell
// as climbable would let a modified/stale client latch onto nothing, so a missing def just
// means "you can't climb it" — a safe degrade the PROTO bump backstops anyway.
export function isClimbable(d, tx, ty) {
  const def = tileTypeAt(d, tx, ty);
  return !!(def && def.climbable);
}

// The climb "column" at a climbable cell: { base, top, mantle } or null if not climbable.
//   base   — the ground world-Y at the column's foot (where you latch on).
//   top    — the world-Y the column rises to: the type's explicit climbTop when authored,
//            else the tallest adjacent walkable layer (a deck/branch beside the trunk), else
//            base + DEFAULT_CLIMB_HEIGHT (a free-standing trunk you can scale but not exit).
//   mantle — { x, z, elev } of the neighbouring deck tile to step onto at the top, or null
//            (a column with nothing to mantle onto — you climb, look around, drop back down).
// Deterministic in (d, tx, ty): server latch/tick and client prediction resolve it identically.
export function climbColumnAt(d, tx, ty) {
  const def = tileTypeAt(d, tx, ty);
  if (!def || !def.climbable) return null;
  const base = heightAt(d, tx, ty);
  // Tallest adjacent stand-able layer above a step from the foot — the natural top + mantle.
  let mantle = null;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = tx + dx;
    const ny = ty + dy;
    const layers = layersAt(d, nx, ny);
    if (!layers.length) continue;
    const h = Math.max(...layers);
    if (h > base + STEP_MAX && (mantle === null || h > mantle.elev)) {
      const c = tileToWorld(nx, ny);
      mantle = { x: c.x, z: c.z, elev: h };
    }
  }
  const top = Number.isFinite(def.climbTop) ? def.climbTop : (mantle ? mantle.elev : base + DEFAULT_CLIMB_HEIGHT);
  // Only offer the mantle when the deck actually sits at (near) the column top — an explicit
  // climbTop shorter/taller than the neighbour means you don't step off onto it.
  if (mantle && Math.abs(mantle.elev - top) > STEP_MAX) mantle = null;
  return { base, top, mantle };
}

export function mantleTargetAt(d, tx, ty, top, tol = STEP_MAX) {
  let best = null;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const layers = layersAt(d, tx + dx, ty + dy);
      if (!layers.length) continue;
      // The layer nearest the top, not the tallest: a tile with a deck at the top AND a floor far
      // below must be judged on the deck, and a tile whose only layer is a storey up is not a step.
      let h = null;
      for (const L of layers) if (Math.abs(L - top) <= tol && (h === null || Math.abs(L - top) < Math.abs(h - top))) h = L;
      if (h === null) continue;
      const diag = dx !== 0 && dy !== 0;
      // Preference order: orthogonal before diagonal, then the layer closest to the top.
      if (best && (best.diag === diag ? Math.abs(best.elev - top) <= Math.abs(h - top) : !best.diag)) continue;
      const c = tileToWorld(tx + dx, ty + dy);
      best = { x: c.x, z: c.z, elev: h, diag };
    }
  }
  return best ? { x: best.x, z: best.z, elev: best.elev } : null;
}

// THE EXITS A CLIMB MEETS ON THE WAY (tree world v2, step 4; tree-world F15, editor-e2e P10).
//
// A climb used to leave its column at the TOP only. That made the big tree a creator wants (a tall
// oak with a low first limb) impossible: the trunk's climb had to stop at the limb, so it was drawn
// as a stump, or it went on past the limb with no way off. Now a climb leaves at every limb or
// platform it passes, in two ways, and both are the same rule here, on the server and in the save
// check (shared/honestmoves.js climbEdges):
//
//   · UNDER YOUR FEET (automatic). A layer on the climber's OWN tile, the tile it hangs from, that
//     the climb rises (or slides) through. You cannot climb through a branch that is right where
//     you are, so you come out on top of it, as you would at the top. Climb on from it by walking
//     back into the bark, which latches again.
//   · BESIDE YOUR HANDS (by choice). A layer of any other tile around the column (diagonals too,
//     the top-out's own reach), within half a unit of where the climber is. Pressing jump steps
//     onto it (server/game.js handleClimb); holding up climbs on past it.
//
// Either way a layer counts only when it is a real step off the bark: more than a step over the
// column's foot (that is ground) and more than a step over where the hands went on (that is where
// you came from), and below the top, which keeps its own rule (col.mantle, else mantleTargetAt).
// Every exit is { x, z, elev, at, own }: where you stand after it, and the climb height that meets it.
const CLIMB_SIDE_REACH = 0.5;   // how near a side limb must be to the climber's height to step onto it
function climbLimbs(d, cx, cy, col, climberX, climberZ, fromElev) {
  const me = worldToTile(climberX, climberZ);
  const lo = Math.max(col.base, fromElev) + STEP_MAX;
  const best = new Map(); // layerKey -> exit
  const take = (x, y, rank) => {
    if (isClimbable(d, x, y)) return;
    for (const L of layersAt(d, x, y)) {
      if (L <= lo + 1e-6 || L >= col.top - 1e-3) continue;
      const k = layerKey(L);
      const prev = best.get(k);
      if (prev && prev.rank <= rank) continue;
      const c = tileToWorld(x, y);
      best.set(k, { x: c.x, z: c.z, elev: L, at: L, own: rank === 0, rank });
    }
  };
  take(me.tx, me.ty, 0);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (cx + dx !== me.tx || cy + dy !== me.ty) take(cx + dx, cy + dy, 1);
  for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) if (cx + dx !== me.tx || cy + dy !== me.ty) take(cx + dx, cy + dy, 2);
  return [...best.values()].sort((a, b) => a.at - b.at || a.rank - b.rank).map(({ rank, ...e }) => e);
}
// Every exit going up from `fromElev`, rising: the limbs, then the top-out (when there is one).
export function climbExitsUp(d, cx, cy, col, climberX, climberZ, fromElev) {
  const out = climbLimbs(d, cx, cy, col, climberX, climberZ, fromElev);
  const exit = col.mantle || mantleTargetAt(d, cx, cy, col.top);
  if (exit) out.push({ x: exit.x, z: exit.z, elev: exit.elev, at: col.top, own: false, top: true });
  return out;
}
// The exit a climb tick going UP from `prev` to `next` takes on its own: the first limb under the
// climber's own tile it rose through, else the top-out once it is at the top. Null: climb on.
export function climbExitCrossed(d, cx, cy, col, climberX, climberZ, fromElev, prev, next) {
  for (const e of climbLimbs(d, cx, cy, col, climberX, climberZ, fromElev)) {
    if (e.own && e.at > prev + 1e-9 && e.at <= next + 1e-3) return e;
  }
  if (next >= col.top - 1e-3) {
    const exit = col.mantle || mantleTargetAt(d, cx, cy, col.top);
    if (exit) return { x: exit.x, z: exit.z, elev: exit.elev, at: col.top, own: false, top: true };
  }
  return null;
}
// The limb a climb SLIDING DOWN from `prev` to `next` lands on: a layer of the climber's own tile it
// came down through (feet first onto the branch below), never the ground the column stands on.
export function climbExitDown(d, col, climberX, climberZ, prev, next) {
  const me = worldToTile(climberX, climberZ);
  let best = null;
  for (const L of layersAt(d, me.tx, me.ty)) {
    if (L <= col.base + STEP_MAX || L >= prev - 1e-9 || L < next - 1e-3) continue;
    if (best === null || L > best) best = L;
  }
  if (best === null) return null;
  const c = tileToWorld(me.tx, me.ty);
  return { x: c.x, z: c.z, elev: best, at: best, own: true };
}
// The side limb the climber can step onto by choice right now: the nearest one within
// CLIMB_SIDE_REACH of its height. Null when there is none.
export function climbSideExit(d, cx, cy, col, climberX, climberZ, fromElev, elev) {
  let best = null;
  for (const e of climbLimbs(d, cx, cy, col, climberX, climberZ, fromElev)) {
    const gap = Math.abs(e.at - elev);
    if (gap <= CLIMB_SIDE_REACH && (!best || gap < Math.abs(best.at - elev))) best = e;
  }
  return best;
}

// THE TOP-OUT SHAPES FOR A CLIMB AT THE EDGE OF A ZONE (zone-walls plan, section 4 rule 3).
//
// A climbable column that stands at a zone's edge must top out onto one of three authored shapes,
// or it is a wall with handholds. This lays one and returns the cells it made:
//
//   'walkway'  a RIM WALKWAY: four cells at climbTop running along the edge from the column's end,
//              every one of them against the void, then a ramp down the same line at RAMP_STEP a
//              tile onto the floor the column stands on. Walk-reachable, so it costs no coverage.
//   'lookout'  a LOOKOUT LEDGE: two to four cells at climbTop on the column's inward face, a dead
//              end (no walkable neighbour within a step of it), left by the drop or the glide. The
//              First Hollow's perch is exactly this shape, authored by hand before this existed.
//   'nook'     a NOOK: a two-deep pocket of at least six cells at climbTop on the inward face, with
//              its own ramp down inward onto the floor. Walk-reachable, so it may carry a POI.
//
// `cells` is the column: one cell or a one-wide straight line, already climbable, every cell inside
// the rim (1 <= tx <= W-2, the same for ty) with void on its outward side. `climbTop` is the height
// the column must resolve to once the shape is laid: authored on the column's type (rule 2 asks for
// that) or left to resolve off the new top-out, and either way it is checked, not assumed. The
// top-out tile is orthogonal to a column cell, at exactly climbTop, inside the rim, and it is the
// column's ADVERTISED mantle (climbColumnAt), which is what the climb cue aims at.
//
// Every cell it would make must be plain walkable ground today: floor geometry, no tile type, no
// deck, no brick, no exit, no spawn, no POI. It lays raised GROUND (heights), never a bridge, for
// the reason the First Hollow's perch gives: a climb-only deck fails the dual-layer invariant for
// doing exactly what it is for. It refuses (throws) rather than bending a rule, and it is ATOMIC: a
// refusal leaves the dungeon untouched. It does not check the whole zone's reachability (that is
// shared/reachability.js, which imports this file); a caller that ships one runs the zone gates,
// and a generator that calls it changes generated geometry, which is a PROTO bump.
//
// NOTHING SHIPPED CALLS THIS YET (test/climb.js pins that). It exists so the lane that authors the
// first rim climb has the rule as code rather than as a paragraph.
export const EDGE_CLIMB_RAMP_STEP = 0.5;   // a ramp's rise per tile, the generators' own (Roothold, Rotheart)
export function authorEdgeClimb(d, cells, climbTop, kind) {
  const W = d.W, H = d.H;
  const fail = (msg) => { throw new Error(`authorEdgeClimb, ${kind}: ${msg}`); };
  if (!['walkway', 'lookout', 'nook'].includes(kind)) fail('kind must be walkway, lookout or nook');
  if (!Array.isArray(cells) || !cells.length) fail('no column cells');
  if (!Number.isFinite(climbTop)) fail('climbTop must be a number');
  const key = (x, y) => x + ',' + y;
  const col = new Set(cells.map(([x, y]) => key(x, y)));
  const inRim = (x, y) => x >= 1 && y >= 1 && x <= W - 2 && y <= H - 2;
  for (const [x, y] of cells) {
    if (!inRim(x, y)) fail(`column cell ${x},${y} is on or past the map border; a climb column stands inside the rim`);
    if (!isClimbable(d, x, y)) fail(`column cell ${x},${y} is not climbable`);
  }
  const xsC = cells.map(([x]) => x), ysC = cells.map(([, y]) => y);
  const alongX = new Set(ysC).size === 1, alongY = new Set(xsC).size === 1;
  if (!alongX && !alongY) fail('the column must be one cell or a one-wide straight line');
  if (col.size !== cells.length) fail('the column lists a cell twice');
  const spanOK = alongX ? Math.max(...xsC) - Math.min(...xsC) + 1 === cells.length : Math.max(...ysC) - Math.min(...ysC) + 1 === cells.length;
  if (!spanOK) fail('the column line has a gap in it');
  const base = Math.min(...cells.map(([x, y]) => heightAt(d, x, y)));
  if (climbTop <= base + STEP_MAX) fail(`climbTop ${climbTop} is within a step of the column foot ${base}: that is a step, not a climb`);

  // What must be true of every cell this lays, BEFORE it is laid.
  const taken = new Set();
  for (const e of d.exits || []) taken.add(key(e.tx, e.ty));
  if (d.spawn) taken.add(key(d.spawn.tx, d.spawn.ty));
  const noteTile = (p) => { if (p && Number.isFinite(p.tx) && Number.isFinite(p.ty)) taken.add(key(p.tx, p.ty)); };
  for (const v of Object.values(d.pois || {})) {
    if (Array.isArray(v)) v.forEach(noteTile);
    else if (v && typeof v === 'object') { noteTile(v); for (const w of Object.values(v)) if (w && typeof w === 'object' && !Array.isArray(w)) noteTile(w); }
  }
  const plainGround = (x, y) => {
    if (!inRim(x, y)) return 'outside the rim';
    if (col.has(key(x, y))) return 'part of the column';
    if (!isFloor(d, x, y) || isClimbable(d, x, y)) return 'not walkable ground';
    if (d.tileType && d.tileType[y * W + x]) return 'a typed tile';
    if (bridgeAt(d, x, y) >= 0) return 'under a deck';
    const L = layersAt(d, x, y);
    if (L.length !== 1 || Math.abs(L[0] - heightAt(d, x, y)) > 1e-6) return 'carrying a brick or a second layer';
    if (taken.has(key(x, y))) return 'an exit, the spawn or a POI';
    return null;
  };
  const isVoid = (x, y) => !hasFloorGeometry(d, x, y);

  // The outward normal: a side on which EVERY column cell meets void. A line only faces across
  // itself; a single cell may face any way (a corner offers two, tried in a fixed order).
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const normals = DIRS.filter(([dx, dy]) => {
    if (cells.length > 1 && ((alongX && dx !== 0) || (alongY && dy !== 0))) return false;
    return cells.every(([x, y]) => isVoid(x + dx, y + dy));
  });
  if (!normals.length) fail('the column has no void on any side: it is not at an edge');

  // Ramp heights from the top down to `floorH`, never steeper than EDGE_CLIMB_RAMP_STEP a tile.
  const rampHeights = (floorH) => {
    const steps = Math.ceil((climbTop - floorH) / EDGE_CLIMB_RAMP_STEP - 1e-9);
    const out = [];
    for (let k = 1; k < steps; k++) out.push(climbTop - (climbTop - floorH) * (k / steps));
    return out;
  };
  const landingOK = (x, y, lastH) => {
    const L = layersAt(d, x, y);
    return !col.has(key(x, y)) && inRim(x, y) && L.some((h) => Math.abs(h - base) <= STEP_MAX && Math.abs(lastH - h) <= STEP_MAX);
  };

  // One candidate plan per (normal, direction along the edge); the first that passes is laid.
  const reasons = [];
  let plan = null;
  for (const [nx, ny] of normals) {
    const ix = -nx, iy = -ny;                  // inward
    const ax = Math.abs(ny), ay = Math.abs(nx); // the edge axis (unit, positive)
    const along = (x, y) => (ax ? x : y);
    const sorted = [...cells].sort((p, q) => along(...p) - along(...q));
    for (const sgn of [1, -1]) {
      const cellsOut = [];
      const why = (m) => { reasons.push(`normal ${nx},${ny} dir ${sgn}: ${m}`); return null; };
      const lay = (x, y, h, role) => { const r = plainGround(x, y); if (r) return why(`${x},${y} is ${r}`); cellsOut.push({ tx: x, ty: y, h, role }); return true; };
      let ok = true;
      if (kind === 'lookout') {
        for (const [x, y] of sorted) ok = ok && !!lay(x + ix, y + iy, climbTop, 'topout');
        // one cell of column still wants a two-cell ledge: stretch it one tile along the edge
        if (ok && cellsOut.length < 2) { const e = sgn > 0 ? sorted[sorted.length - 1] : sorted[0]; ok = !!lay(e[0] + ix + sgn * ax, e[1] + iy + sgn * ay, climbTop, 'ledge'); }
        if (ok && cellsOut.length > 4) ok = !!why('a lookout is two to four cells');
        if (ok) {
          // a DEAD END: nothing walkable within a step of the ledge, on any of its eight sides
          const mine = new Set(cellsOut.map((c) => key(c.tx, c.ty)));
          for (const c of cellsOut) {
            for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1 && ok; dx++) {
              const qx = c.tx + dx, qy = c.ty + dy;
              if ((!dx && !dy) || mine.has(key(qx, qy)) || col.has(key(qx, qy))) continue;
              if (layersAt(d, qx, qy).some((h) => Math.abs(h - climbTop) <= STEP_MAX)) ok = !!why(`${qx},${qy} walks onto the ledge, so it is not a dead end`);
            }
          }
        }
      } else if (kind === 'walkway') {
        const end = sgn > 0 ? sorted[sorted.length - 1] : sorted[0];
        const step = (k) => [end[0] + sgn * ax * k, end[1] + sgn * ay * k];
        let k = 1;
        for (; ok && k <= 4; k++) {
          const [x, y] = step(k);
          ok = !!lay(x, y, climbTop, k === 1 ? 'topout' : 'walkway') && (isVoid(x + nx, y + ny) || !!why(`${x},${y} is not against the void`));
        }
        const hs = rampHeights(base);
        for (let j = 0; ok && j < hs.length; j++, k++) { const [x, y] = step(k); ok = !!lay(x, y, hs[j], 'ramp'); }
        if (ok) { const [x, y] = step(k); ok = landingOK(x, y, hs.length ? hs[hs.length - 1] : climbTop) || !!why(`the ramp lands on ${x},${y}, which is not floor at the column foot`); }
      } else {
        // nook: two deep on the inward face, at least three wide along the edge
        const lo = along(...sorted[0]), hi = along(...sorted[sorted.length - 1]);
        let a0 = lo, a1 = hi;
        while (a1 - a0 + 1 < 3) { if (sgn > 0) a1++; else a0--; }
        const at = (a, depth) => {
          const [x0, y0] = sorted[0];
          const x = ax ? a : x0, y = ax ? y0 : a;
          return [x + ix * depth, y + iy * depth];
        };
        for (let depth = 1; ok && depth <= 2; depth++) for (let a = a0; ok && a <= a1; a++) { const [x, y] = at(a, depth); ok = !!lay(x, y, climbTop, depth === 1 && a >= lo && a <= hi ? 'topout' : 'nook'); }
        const aRamp = sgn > 0 ? a1 : a0;
        const hs = rampHeights(base);
        let depth = 3;
        for (let j = 0; ok && j < hs.length; j++, depth++) { const [x, y] = at(aRamp, depth); ok = !!lay(x, y, hs[j], 'ramp'); }
        if (ok) { const [x, y] = at(aRamp, depth); ok = landingOK(x, y, hs.length ? hs[hs.length - 1] : climbTop) || !!why(`the ramp lands on ${x},${y}, which is not floor at the column foot`); }
      }
      if (ok) { plan = cellsOut; break; }
    }
    if (plan) break;
  }
  if (!plan) fail(`no shape fits here (${reasons.join('; ')})`);

  // LAY IT, then check the column now tops out where the plan says; undo everything if not.
  const saved = plan.map((c) => { const i = c.ty * W + c.tx; return { i, t: d.tiles[i], h: d.heights[i] }; });
  for (const c of plan) { const i = c.ty * W + c.tx; d.tiles[i] = 1; d.heights[i] = c.h; }
  const tops = new Set(plan.filter((c) => c.role === 'topout').map((c) => key(c.tx, c.ty)));
  const bad = [];
  let advertised = 0;
  for (const [x, y] of cells) {
    const cc = climbColumnAt(d, x, y);
    if (!cc || Math.abs(cc.top - climbTop) > 1e-6) { bad.push(`${x},${y} resolves top ${cc && cc.top}, not ${climbTop}`); continue; }
    if (cc.mantle) {
      const m = worldToTile(cc.mantle.x, cc.mantle.z);
      if (tops.has(key(m.tx, m.ty)) && Math.abs(cc.mantle.elev - climbTop) < 1e-6) advertised++;
      else bad.push(`${x},${y} advertises its mantle onto ${m.tx},${m.ty}, not the new top-out`);
    }
  }
  if (!bad.length && !advertised) bad.push('no column cell advertises the new top-out as its mantle');
  if (bad.length) {
    for (const s of saved) { d.tiles[s.i] = s.t; d.heights[s.i] = s.h; }
    fail(bad.join('; '));
  }
  return plan;
}

export const DOORWAY = 2.6;
export function inDoorway(d, x, z, h) {
  return (d.exits || []).some((e) => Math.hypot((e.tx + 0.5) * TILE - x, (e.ty + 0.5) * TILE - z) < DOORWAY && Math.abs((e.elev ?? heightAt(d, e.tx, e.ty)) - h) < 1.5);
}
export function climbLatchTargetAt(d, x, z, dirX, dirZ, feetH, reach = 1.2) {
  if (inDoorway(d, x, z, feetH)) return null;
  const here = worldToTile(x, z);
  const cands = [];
  const len = Math.hypot(dirX || 0, dirZ || 0);
  if (len > 1e-6) cands.push([here.tx + Math.round(dirX / len), here.ty + Math.round(dirZ / len)]);
  cands.push([here.tx + 1, here.ty], [here.tx - 1, here.ty], [here.tx, here.ty + 1], [here.tx, here.ty - 1]);
  for (const [cx, cy] of cands) {
    if (cx === here.tx && cy === here.ty) continue;            // our own tile is never the column
    const col = climbColumnAt(d, cx, cy);
    if (!col) continue;
    if (col.top <= feetH + STEP_MAX) continue;                 // nothing meaningfully above to climb
    if (col.base > feetH + STEP_MAX) continue;                 // its foot is out of reach above (server latchClimb, fix/climbing)
    const c = tileToWorld(cx, cy);
    if (Math.hypot(c.x - x, c.z - z) > TILE + reach) continue;  // must be right next to it
    return { tx: cx, ty: cy, col };
  }
  return null;
}

// Raw floor GEOMETRY (ground present), IGNORING walkability. The renderer and line-of-sight
// use this so a non-walkable typed cell (water) still draws as a ground tile and projectiles
// still fly over it exactly as they did before tile types existed — only MOVEMENT honors
// `walkable`. For an untyped zone this equals the legacy isFloor (tiles[i]===1).
export function hasFloorGeometry(d, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return false;
  return d.tiles[ty * d.W + tx] === 1;
}

// WALKABLE ground present. The legacy rule (tiles[i]===1) PLUS the WP-B tile-type gate: a
// cell tagged with a non-zero tile type whose def is `walkable:false` (e.g. water) is NOT
// walkable floor, so every collision consumer built on this — layersAt/resolveHeight/
// canMoveTo, the reachability BFS, spawn/enemy placement — blocks it the same way a wall is
// blocked. Untyped cells and walkable types are unchanged.
// THE NAMES A SIGNPOST POINTS TO (fix/world-notes). Owner: "you should be able to mouse over
// them and see the locations they are pointing to." A signpost (a `sign` prop, or a landmark that
// carries a signboard, the Meadow's waymark) names the zones its arms point to: its own `points`
// (zone ids) when it was authored with them, else every zone the level's doors lead to, in door
// order, each once. The words are ZONE_DEFS' own names, so they can never drift from the map.
export const SIGNPOST_KINDS = new Set(['sign', 'lmBeacon']);
export function signpostNames(d, sign) {
  const ids = Array.isArray(sign && sign.points) && sign.points.length ? sign.points : (d.exits || []).map((e) => e.to);
  const out = [];
  for (const id of ids) { const name = ZONE_DEFS[id] && ZONE_DEFS[id].name; if (name && !out.includes(name)) out.push(name); }
  return out;
}

export function isFloor(d, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return false;
  if (d.tiles[ty * d.W + tx] !== 1) return false;
  const def = typeDefAt(d, tx, ty);
  if (def && def.walkable === false) return false;
  return true;
}

export function heightAt(d, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return 0;
  return d.heights[ty * d.W + tx];
}

export function tileToWorld(tx, ty) {
  return { x: (tx + 0.5) * TILE, z: (ty + 0.5) * TILE };
}

export function worldToTile(x, z) {
  return { tx: Math.floor(x / TILE), ty: Math.floor(z / TILE) };
}

// A "safe bubble": a no-aggro disc around a zone's spawn point. Only zones that opt in via
// def.safeBubbleR (a radius in TILES) have one — currently just the First Hollow tutorial nook,
// so a fresh squirrel can wake, meet the guide and find their paws before anything bites. Purely
// server-authoritative: enemies won't ACQUIRE a target standing inside it, a chaser leashes when
// its quarry ducks in, and no mob is ever placed here (see server/enemies.js + server/zones.js).
export function safeBubbleWorldR(def) {
  return def && def.safeBubbleR ? def.safeBubbleR * TILE : 0;
}

export function inSafeBubble(dungeon, def, x, z) {
  const r = safeBubbleWorldR(def);
  if (!r) return false;
  const s = tileToWorld(dungeon.spawn.tx, dungeon.spawn.ty);
  return Math.hypot(x - s.x, z - s.z) <= r;
}

// …and the same question asked about a WHOLE WALK rather than one point: does the straight
// segment a→b pass through the bubble at any point along it? Testing only the endpoints is not
// enough, because a chord between two points that both sit a hair outside a circle dips INSIDE
// it — the sagitta of a 4-unit step across a 20-unit rim is ~0.1 units, so a mob handed a
// destination 0.01 units outside the bubble walks a tenth of a unit into the den on the way
// there. Enemies move in straight lines (server/enemies.js moveToward), so the segment is the
// honest unit of "where this mob will be", and this is what the idle-wander rejection sampler
// checks. Exact closest-approach test, no sampling: clamp the centre's projection onto a→b.
export function segmentInSafeBubble(dungeon, def, ax, az, bx, bz) {
  const r = safeBubbleWorldR(def);
  if (!r) return false;
  const s = tileToWorld(dungeon.spawn.tx, dungeon.spawn.ty);
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  // Degenerate segment (a mob already standing on its destination) — fall back to the point test.
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((s.x - ax) * dx + (s.z - az) * dz) / len2)) : 0;
  return Math.hypot(ax + t * dx - s.x, az + t * dz - s.z) <= r;
}

export function heightAtWorld(d, x, z) {
  const { tx, ty } = worldToTile(x, z);
  return heightAt(d, tx, ty);
}

// WP-C — TILE GAMEPLAY FLAGS (damage / slow). The def of the hazard tile a player is actually
// STANDING ON — its own walkable ground layer (heightAt + heightDelta) within a step of the
// player's feet — or null. A damage/slow tile UNDER a bridge or deck must never affect a
// player crossing on the layer above it (HZ-Layer): the elev gate is what distinguishes
// "standing on the embers" from "walking the deck over them". Non-walkable types (water) are
// excluded — you never stand on them, so they can't host damage/slow. Deterministic in
// (d, x, z, elev), so the server tick, the server speed clamp, and the client speed predictor
// all resolve the SAME tile — the parity the SLOW PROTO bump exists to guarantee.
export function tileHazardAt(d, x, z, elev) {
  const { tx, ty } = worldToTile(x, z);
  const def = tileTypeAt(d, tx, ty);
  if (!def || def.walkable === false) return null;
  const surf = heightAt(d, tx, ty) + (def.heightDelta || 0);
  if (Math.abs(elev - surf) > STEP_MAX) return null; // on a layer above/below, not on THIS surface
  return def;
}

// The move-speed multiplier of the hazard tile the player stands on (1 = normal, <1 = slower).
// Reads the SAME layer-gated def as damage so client prediction and the server clamp slow
// identically and never rubber-band (HZ-SlowDesync). A default/absent slowMult reads as 1.
// SEC belt-and-braces: this READ clamps to [TILE_SLOW_MIN, 1] as well. The registry is already
// sanitized on load (shared/levelformat.js), but this value multiplies the server's own
// anti-teleport speed clamp in handleMove — a slowMult > 1 arriving from ANY future path (a
// generator, a hand-edited draft, a hot-patched registry) would loosen that clamp rather than
// tighten it, which is the one direction that must never be possible. A hazard may slow you to a
// crawl; it may never speed you up or freeze you solid.
export function tileSlowMultAt(d, x, z, elev) {
  const def = tileHazardAt(d, x, z, elev);
  const m = def && def.slowMult;
  if (!Number.isFinite(m) || m >= 1) return 1;
  return Math.max(TILE_SLOW_MIN, m);
}

export function bridgeAt(d, tx, ty) {
  if (!d.bridges || tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return -1;
  return d.bridges[ty * d.W + tx];
}

// All walkable heights of a tile. Ground (tiles==1) and the suspended layer
// (bridges>=0) are INDEPENDENT, so a tile can be:
//   - ground only      (plaza): [0]
//   - walk-under deck   (tiles=1 + bridge): [0, 6]  — walk beneath or on top
//   - elevated-only ramp/plank (tiles=0 + bridge): [3] — only the plank, no
//     ground beneath; this lets ramp feet rise cleanly without the resolver
//     snapping the climber back to ground level.
//
// BRICKS (P12-2) substitute here and NOWHERE else. A brick run resting flush on a surface
// RAISES that surface rather than adding a second one — you cannot stand inside your own wall —
// so the array stays exactly as long as it was and every consumer below (resolveHeight,
// canMoveTo, groundBelow, bodyFits/hasEscape/findLandingSpot, climbColumnAt, the reachability
// BFS) inherits blocking, corner support, falling, rescue, climbing and beatability with ZERO
// changes. Two courses put the top 1.5 above the neighbour — past STEP_MAX — so a wall falls
// out of the step rule rather than needing one of its own.
export function layersAt(d, tx, ty) {
  // THE CHECK'S MEMO (tree world v2). shared/reachability.js runs thousands of simulated jumps over a
  // map that cannot change while it runs, and each frame of each one asks this about the same few
  // hundred tiles, so the save check hands its walk a throwaway VIEW of the dungeon
  // (Object.create(d)) carrying `__layerMemo`, and the answer is computed here once per tile and
  // reused. Same function, same answer: only the repetition is saved. No other caller sets it, so
  // movement, the server tick and the renderer are untouched. Callers only ever read the array.
  const memo = d.__layerMemo;
  if (memo && tx >= 0 && ty >= 0 && tx < d.W && ty < d.H) {
    const i = ty * d.W + tx;
    const hit = memo[i];
    if (hit !== undefined) return hit;
    return (memo[i] = layersAtRaw(d, tx, ty));
  }
  return layersAtRaw(d, tx, ty);
}
function layersAtRaw(d, tx, ty) {
  const out = [];
  if (isFloor(d, tx, ty)) {
    // WP-B: a walkable tile type may raise (rubble) or sink (mud) its walkable surface a
    // little via heightDelta. isFloor already excluded non-walkable types, so this delta
    // only ever adjusts a surface you can actually stand on.
    const def = typeDefAt(d, tx, ty);
    const surf = heightAt(d, tx, ty) + (def && def.heightDelta ? def.heightDelta : 0);
    const top = brickRunTop(d, tx, ty, surf); // undefined = no run here; null = top not standable (P3)
    if (top === undefined) out.push(surf);
    else if (top !== null) out.push(top);
  }
  const b = bridgeAt(d, tx, ty);
  if (b >= 0) {
    const top = brickRunTop(d, tx, ty, b); // the same substitution, against a run based on the deck
    if (top === undefined) out.push(b);
    else if (top !== null) out.push(top);
    // P12 (feat/platform-layers): the platforms stacked over the first, lowest first. A zone with
    // none skips this on one property read (and the walk lives in its own function so this one stays
    // small enough to inline into canMoveTo and resolveHeight, which is what the hot path relies on).
    if (d.decks2 !== undefined) pushStackedLayers(d, tx, ty, out);
  }
  return out;
}
function pushStackedLayers(d, tx, ty, out) {
  const ix = deckIndex(d);
  if (!ix) return;
  const i = ty * d.W + tx;
  for (let j = ix.head[i]; j >= 0 && j < ix.n && ix.cs[j] === i; j++) {
    const hj = ix.hs[j];
    const tj = brickRunTop(d, tx, ty, hj);
    if (tj === undefined) out.push(hj);
    else if (tj !== null) out.push(tj);
  }
}

// The SUPPORTING SURFACES of a tile — the base world-Ys layersAt substitutes brick runs
// against, in the same order. The renderer (buildBrickMeshes) and the editor's placement
// validator both resolve support from HERE, so "what you can build on", "what gets drawn" and
// "what you can stand on" are three readings of ONE derivation. layersAt keeps its own inline
// copy rather than calling this: it runs on every movement sub-step and every reachability BFS
// state, and a second array allocation per call is a real tax there. test/bricks.js pins the
// two cell-for-cell across a bricked zone, so the copy cannot drift unnoticed.
export function brickBasesAt(d, tx, ty) {
  const out = [];
  if (isFloor(d, tx, ty)) {
    const def = typeDefAt(d, tx, ty);
    out.push(heightAt(d, tx, ty) + (def && def.heightDelta ? def.heightDelta : 0));
  }
  const b = bridgeAt(d, tx, ty);
  if (b >= 0) {
    out.push(b);
    if (d.decks2 !== undefined) {   // P12: the stacked platforms, the same order layersAt walks them
      const ix = deckIndex(d);
      if (ix) { const i = ty * d.W + tx; for (let j = ix.head[i]; j >= 0 && j < ix.n && ix.cs[j] === i; j++) out.push(ix.hs[j]); }
    }
  }
  return out;
}

// Highest walkable layer of a tile (deck/bridge top if present, else ground).
export function topHeightAt(d, tx, ty) {
  const layers = layersAt(d, tx, ty);
  return layers.length ? Math.max(...layers) : 0;
}

// The walkable height at (x,z) for a mover whose feet are at refH.
//
// Prefer the HIGHEST layer you could step UP onto (within STEP_MAX of your feet) — so
// a walk-under STAIR climbs instead of snapping to the floor beneath it, yet a walk-
// under DECK far overhead isn't steppable-up, so you pass underneath it. If nothing is
// steppable-up (e.g. you walked off a ledge), fall to the nearest layer. This is what
// lets stairs keep their ground (no carved indents) and still be climbable.
export function resolveHeight(d, x, z, refH = 0) {
  const layers = layersAt(d, Math.floor(x / TILE), Math.floor(z / TILE)); // worldToTile, without the object (hot path)
  if (!layers.length) return null;
  if (d.__solids === undefined) refreshSolids(d, layersAt);
  let up = d.__solids === null ? null : solidTop(d, x, z, refH + STEP_MAX);   // the top of a log or a low stone is a surface too
  for (const h of layers) if (h <= refH + STEP_MAX && (up === null || h > up)) up = h;
  // the next square of the same stair can stand a little more than a step up (STAIR_STEP): it is still the way on, not the floor far below
  if ((up === null || up < refH - STEP_MAX) && layers.length > 1) for (const h of layers) if (h > refH + STEP_MAX && h <= refH + STAIR_STEP && onSlope(d, Math.floor(x / TILE), Math.floor(z / TILE), h)) return h;
  if (up !== null) return up;
  let near = layers[0];
  for (const h of layers) if (Math.abs(h - refH) < Math.abs(near - refH)) near = h;
  return near;
}

// Movement check with elevation + bridge layers: the destination resolves to
// the layer nearest the mover's current height, and a squirrel on the ground
// walks UNDER a bridge while one up top walks ACROSS it.
//
// Edge behaviour depends on `allowDrop`:
//  - allowDrop=false (enemies, spawn placement): STRICT — every corner must be
//    supported within a step of the destination, so a mover never walks off a
//    deck/stair edge or hangs over a drop.
//  - allowDrop=true (players walking/running/jumping): a corner only blocks when
//    it's a TRUE void (a wall or off-map — no floor at all). A corner over LOWER
//    ground no longer walls you in, so you can run or hop off any deck/stair side
//    and just take the (non-lethal) fall. This is the edge re-do players wanted.
// `allowVoid` (W10-B Phase 2): a LEAP off a fall-to-below edge. Normally a body-corner
// (or the destination) over true void always blocks — the invisible edge-wall that keeps
// you from walking off a bridge into nothing. On the Elderwood's exterior tiers a jump off
// the void edge is the whole point (you fall a tier), so the airborne mover passes
// allowVoid=true ONLY in a fellThrough-armed zone: a leap into void is then permitted (you
// keep your take-off height and the client's void-plane detection routes the fall). It's
// gated on `airborne` (you must JUMP — grounded movement still can't drift off) and on the
// zone carrying a fellThrough (interior/floor tiers keep the edge-wall, so their falls stay
// in-zone). Downward-only and server-owned — see server/game.js handleMove + handleFellThrough.
//
// `foot` (in the air only): how high the feet really are. refH is the layer the body is flying over, so without it a
// jump could not clear a log, and a glide went through a nest at any height but its take-off's.
//
// A STAIR IS ONE SLOPE. Its floor is kept in squares, and where it turns, two squares side by side can be more than a
// step apart though the treads between them are not: walking up the middle of it you were stopped, and a hop up it went
// in under the next square and down through the stair. So from one square of a stair to another the step is this much.
export const STAIR_STEP = 1.3;
export const stairAt = (d, x, z, h) => onSlope(d, Math.floor(x / TILE), Math.floor(z / TILE), h);
export function canMoveTo(d, fromX, fromZ, toX, toZ, r = 0.45, refH, allowDrop = false, allowVoid = false, foot = undefined) {
  const hFrom = refH !== undefined && refH !== null ? refH : heightAtWorld(d, fromX, fromZ);
  const hTo = resolveHeight(d, toX, toZ, hFrom);
  if (hTo === null) return allowVoid;                 // no floor at all → block, unless leaping into void
  // On top of a log or a crate there is no lip to hold you back: you may always walk off it.
  // (Off it, not off the cliff it stands beside: the step is judged from the floor under it.)
  let hLow = hFrom, toFloor = hTo;
  if (!allowDrop && d.__solids !== null) { const on = solidTop(d, fromX, fromZ, hFrom + 0.05, r); if (on !== null && on >= hFrom - 0.05) hLow = floorUnder(d, fromX, fromZ, on, r); toFloor = floorUnder(d, toX, toZ, hTo, r); }
  const step = hTo - hFrom;
  const most = Math.abs(step) > STEP_MAX && Math.abs(step) <= STAIR_STEP && stairAt(d, fromX, fromZ, hFrom) && stairAt(d, toX, toZ, hTo) ? STAIR_STEP : STEP_MAX;
  if (step > most && !(foot !== undefined && hTo <= foot + AIR_UP)) return false;
  if (hTo - hLow < -most && step < -most && !allowDrop) return false;   // only drop off a ledge when allowed
  if (d.__solids !== null && solidStops(d, fromX, fromZ, toX, toZ, foot === undefined ? hFrom : foot, r, foot === undefined ? hFrom + STEP_MAX : Math.max(hFrom + STEP_MAX, foot + AIR_UP))) return false;   // a house or a big table on this deck
  // The four body corners in the order they were always tested ((-r,-r), (r,-r), (-r,r), (r,r)),
  // walked without allocating: this runs on every movement sub-step on both sides and on every frame
  // of every jump the save check simulates (tree world v2), so the garbage it made was most of its cost.
  for (let k = 0; k < 4; k++) {
    const layers = layersAt(d, Math.floor((toX + (k & 1 ? r : -r)) / TILE), Math.floor((toZ + (k & 2 ? r : -r)) / TILE));
    if (!layers.length) { if (allowVoid) continue; return false; } // corner over true void blocks (unless leaping)
    if (allowDrop) continue;                           // dropping allowed → any solid corner is fine, even a lower ledge
    let supported = false;
    for (let j = 0; j < layers.length; j++) if (Math.abs(layers[j] - hTo) <= STEP_MAX || Math.abs(layers[j] - toFloor) <= STEP_MAX) { supported = true; break; }
    if (!supported && stairAt(d, toX, toZ, hTo)) for (let j = 0; j < layers.length && !supported; j++) supported = Math.abs(layers[j] - hTo) <= STAIR_STEP && stairAt(d, toX + (k & 1 ? r : -r), toZ + (k & 2 ? r : -r), layers[j]);
    if (!supported) return false;                      // strict: body fully supported on its layer
  }
  return true;
}

// The highest walkable layer at (x,z) at or below `fromH` — what a falling
// squirrel lands on. Falls back to the lowest layer if none sits below.
export function groundBelow(d, x, z, fromH) {
  const { tx, ty } = worldToTile(x, z);
  const layers = layersAt(d, tx, ty);
  if (!layers.length) return null;
  if (d.__solids === undefined) refreshSolids(d, layersAt);
  let best = d.__solids === null ? null : solidTop(d, x, z, fromH + 0.05);
  for (const h of layers) if (h <= fromH + 0.05 && (best === null || h > best)) best = h;
  return best !== null ? best : Math.min(...layers);
}

// WHAT A BODY IN THE AIR COMES DOWN ON. `reach`: its feet, and a little over them. `over`: the surface it was flying over
// a moment ago. Jump up a rising limb and the wood ahead climbs above your feet between two frames; asked only for "the
// highest layer under my feet" the old test missed it and dropped you through the branch. So a surface that carries on
// from the one you were over, by a step you could have walked, still counts when it is above your feet.
export function airSurface(d, x, z, reach, over) {
  const s = groundBelow(d, x, z, reach);
  if (over === null || over === undefined) return s;
  const c = resolveHeight(d, x, z, over);
  return c !== null && (Math.abs(c - over) <= STEP_MAX || (Math.abs(c - over) <= STAIR_STEP && stairAt(d, x, z, c))) && (s === null || c > s) ? c : s;
}
// A step in the air, as the client takes it (it alone knows how high the feet are; the server asks canMoveTo with the
// highest they can be). The edge of a deck at body height is in the way: you rise past it and come down on top, where
// you used to slip in underneath and pop up through the boards.
export function airMoveTo(d, fromX, fromZ, toX, toZ, r, refH, allowDrop, allowVoid, foot) {
  if (foot !== undefined) {
    const now = layersAt(d, Math.floor(fromX / TILE), Math.floor(fromZ / TILE));
    for (const h of layersAt(d, Math.floor(toX / TILE), Math.floor(toZ / TILE))) if (h > foot + AIR_UP && h > refH + STEP_MAX && h - WOOD_THICK < foot + HEAD && !now.some((q) => Math.abs(q - h) <= STEP_MAX || (Math.abs(q - h) <= STAIR_STEP && stairAt(d, fromX, fromZ, q) && stairAt(d, toX, toZ, h)))) return false;
  }
  return canMoveTo(d, fromX, fromZ, toX, toZ, r, refH, allowDrop, allowVoid, foot);
}
// WOOD OVERHEAD: the underside a rising body would knock its head on, or null. `s` is the surface it is over.
export const HEAD = 0.9, WOOD_THICK = 0.25;
export function headStops(d, x, z, foot, s) {
  const { tx, ty } = worldToTile(x, z);
  for (const h of layersAt(d, tx, ty)) if (h > foot + 0.25 && h > (s ?? foot) + STEP_MAX && foot + HEAD > h - WOOD_THICK) return h;
  return null;
}

// Flat-world compatibility check (spawn placement etc.)
export function isWalkableWorld(d, x, z, r = 0.45) {
  for (const [ox, oz] of [[-r, -r], [r, -r], [-r, r], [r, r]]) {
    const { tx, ty } = worldToTile(x + ox, z + oz);
    if (!isFloor(d, tx, ty)) return false;
  }
  return true;
}

// Line-of-sight for ranged/aoe attacks: samples the segment every ~0.4 world units
// (a fifth of a TILE) and blocks on the first non-floor tile. Walls AND void both
// block — conservative, and fine for this game (no diagonal-corner peeking through
// walls). Skips the two endpoint tiles themselves (the attacker's and target's own
// tiles are already known-floor, and re-checking them wastes samples), so a target
// standing right next to the attacker always has clear LOS. Allocation-light: no
// arrays, just scalars in the loop (worldToTile's small {tx,ty} per sample is the
// only allocation, matching the rest of this file's style).
export function hasLineOfSight(d, x1, z1, x2, z2) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const dist = Math.hypot(dx, dz);
  const STEP = 0.4;
  const n = Math.floor(dist / STEP);
  for (let i = 1; i < n; i++) {
    const t = (i * STEP) / dist;
    const { tx, ty } = worldToTile(x1 + dx * t, z1 + dz * t);
    // GEOMETRY, not walkability: a non-walkable typed cell (a shallow water moat) still
    // has ground, so projectiles pass over it exactly as before tile types existed. Only a
    // true wall / void (no ground) blocks line of sight — the unchanged legacy rule.
    if (!hasFloorGeometry(d, tx, ty)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Landing rescue (WP-2D): jumping off platforms can end a fall inside a pocket the
// collision body can't leave — a spot where canMoveTo fails toward EVERY direction,
// even with airborne drops allowed (all four destination corners hit wall/void). The
// "squirrel parkour" trap. These helpers detect a trapped landing and find the
// nearest spot that both FITS the body and has at least one way out. Shared, fully
// deterministic in (d, x, z, refH): the client applies it at its landing moment and
// the server applies it in handleFell — same inputs, same answer, no desync.

// Does the body (radius r) stand fully supported at (x,z) on the layer nearest refH?
// Mirrors canMoveTo's strict corner rule.
export function bodyFits(d, x, z, refH, r = 0.45) {
  const h = resolveHeight(d, x, z, refH);
  if (h === null || (d.__solids !== null && solidAt(d, x, z, h, r))) return false;   // (nobody lands in a house)
  const under = d.__solids === null ? h : floorUnder(d, x, z, h, r);   // on top of a barrel you are held up by the barrel: its corners are judged from the floor it stands on
  for (const [ox, oz] of [[-r, -r], [r, -r], [-r, r], [r, r]]) {
    const { tx, ty } = worldToTile(x + ox, z + oz);
    const layers = layersAt(d, tx, ty);
    if (!layers.length) return false;
    if (!layers.some((lh) => Math.abs(lh - h) <= 0.75 || Math.abs(lh - under) <= 0.75)) return false;
  }
  return true;
}

// Can the body leave (x,z) in at least one of 8 directions? Escapes count if they'd
// work while AIRBORNE (allowDrop) — a pillar top you can jump off is not a trap.
export function hasEscape(d, x, z, refH, r = 0.45) {
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    if (canMoveTo(d, x, z, x + Math.cos(a) * 0.6, z + Math.sin(a) * 0.6, r, refH, true)) return true;
  }
  return false;
}

// null = the landing is fine. Otherwise the {x, z} of the CLOSEST STEADY FOOTING JUST
// BENEATH the feet (spiral out to ~4.2u, 12 bearings per ring) where the body fits AND has
// an escape. null fallback if the spiral finds nothing (the /unstick command remains the
// manual escape hatch).
//
// MULTI-TIER RESCUE (the "second floor" fix): a fall into a pocket must settle the player on
// the NEAREST valid footing one tier down — never skip through an intervening solid deck to
// the ground. The earlier version returned the first body-fitting spot in ring order
// regardless of its ELEVATION, so when the closest fitting spot happened to sit over a tile
// that lacks the intermediate deck layer, resolveHeight snapped the player all the way down to
// that tile's ground — dropping them through the deck they should have caught (the Great Drey's
// stacked decks, the Elderwood's exterior tiers). So we now scan every candidate and pick the
// one whose resolved footing is HIGHEST at-or-below the feet (the smallest legal descent),
// tie-broken by nearest radius. A rescue only ever settles you level or DOWN — never lifts you
// up a ledge (candidates that resolve above refH + STEP_MAX are skipped). Deterministic in
// (d, x, z, refH), so the client's landing-moment rescue and the server's handleFell converge.
export function findLandingSpot(d, x, z, refH, r = 0.45) {
  if (bodyFits(d, x, z, refH, r) && hasEscape(d, x, z, refH, r)) return null;
  let best = null;
  for (let ring = 1; ring <= 7; ring++) {
    const rad = ring * 0.6;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const cx = x + Math.cos(a) * rad;
      const cz = z + Math.sin(a) * rad;
      if (!(bodyFits(d, cx, cz, refH, r) && hasEscape(d, cx, cz, refH, r))) continue;
      const h = resolveHeight(d, cx, cz, refH);
      if (h === null || h > refH + STEP_MAX) continue; // a rescue never lifts you UP onto a higher ledge
      // Prefer the highest footing (least descent — the tier just below), nearest radius to break ties.
      if (best === null || h > best.h + 1e-6 || (Math.abs(h - best.h) <= 1e-6 && rad < best.rad)) {
        best = { x: cx, z: cz, h, rad };
      }
    }
  }
  return best ? { x: best.x, z: best.z } : null;
}

export function randomFloorWorld(d, rand, minRoomIndex = 0) {
  if (d.rooms.length > 0) {
    const room = d.rooms[minRoomIndex + Math.floor(rand() * (d.rooms.length - minRoomIndex))];
    const tx = room.x + 1 + Math.floor(rand() * (room.w - 2));
    const ty = room.y + 1 + Math.floor(rand() * (room.h - 2));
    if (isFloor(d, tx, ty)) return tileToWorld(tx, ty);
  }
  // fallback: rejection-sample any floor tile
  for (let i = 0; i < 500; i++) {
    const tx = Math.floor(rand() * d.W);
    const ty = Math.floor(rand() * d.H);
    if (isFloor(d, tx, ty) && !onSteps(d, tx, ty)) return tileToWorld(tx, ty);
  }
  return tileToWorld(d.spawn.tx, d.spawn.ty);
}

// ---------------------------------------------------------------------------
// Generator: rooms (classic dungeon)
// ---------------------------------------------------------------------------
export function generateRooms(seed, gw = 84, gh = 84) {
  const d = blank(gw, gh);
  const { W, H, tiles } = d;
  const rand = mulberry32(seed);

  const MAX_ROOMS = 18;
  for (let i = 0; i < 120 && d.rooms.length < MAX_ROOMS; i++) {
    const w = 6 + Math.floor(rand() * 9);
    const h = 6 + Math.floor(rand() * 9);
    const x = 2 + Math.floor(rand() * (W - w - 4));
    const y = 2 + Math.floor(rand() * (H - h - 4));
    let overlaps = false;
    for (const r of d.rooms) {
      if (x < r.x + r.w + 2 && x + w + 2 > r.x && y < r.y + r.h + 2 && y + h + 2 > r.y) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;
    for (let ty = y; ty < y + h; ty++) {
      for (let tx = x; tx < x + w; tx++) tiles[ty * W + tx] = 1;
    }
    d.rooms.push({ x, y, w, h, cx: x + (w >> 1), cy: y + (h >> 1) });
  }

  const carve = (tx, ty) => {
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const px = tx + dx;
        const py = ty + dy;
        if (px > 0 && py > 0 && px < W - 1 && py < H - 1) tiles[py * W + px] = 1;
      }
    }
  };
  for (let i = 1; i < d.rooms.length; i++) {
    const a = d.rooms[i - 1];
    const b = d.rooms[i];
    let x = a.cx;
    let y = a.cy;
    if (rand() < 0.5) {
      while (x !== b.cx) { carve(x, y); x += Math.sign(b.cx - x); }
      while (y !== b.cy) { carve(x, y); y += Math.sign(b.cy - y); }
    } else {
      while (y !== b.cy) { carve(x, y); y += Math.sign(b.cy - y); }
      while (x !== b.cx) { carve(x, y); x += Math.sign(b.cx - x); }
    }
    carve(x, y);
  }

  d.spawn = { tx: d.rooms[0].cx, ty: d.rooms[0].cy };

  // Boss room = room furthest from spawn
  let bossRoom = d.rooms[0];
  let bestD = -1;
  for (const r of d.rooms) {
    const dist = Math.hypot(r.cx - d.spawn.tx, r.cy - d.spawn.ty);
    if (dist > bestD) { bestD = dist; bossRoom = r; }
  }
  d.pois.bossRoom = bossRoom;
  d.pois.boss = { tx: bossRoom.cx, ty: bossRoom.cy };
  return d;
}

// Keep only the largest connected open region (safety pass for organic maps).
function keepLargestRegion(d) {
  const { W, H } = d;
  const region = new Int32Array(W * H).fill(-1);
  let bestRegion = -1;
  let bestSize = 0;
  let nRegions = 0;
  const stack = [];
  for (let i = 0; i < W * H; i++) {
    if (d.tiles[i] !== 1 || region[i] !== -1) continue;
    const id = nRegions++;
    let size = 0;
    stack.push(i);
    region[i] = id;
    while (stack.length) {
      const j = stack.pop();
      size++;
      const tx = j % W;
      const ty = (j / W) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = tx + dx;
        const ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const k = ny * W + nx;
        if (d.tiles[k] === 1 && region[k] === -1) {
          region[k] = id;
          stack.push(k);
        }
      }
    }
    if (size > bestSize) { bestSize = size; bestRegion = id; }
  }
  for (let i = 0; i < W * H; i++) {
    if (d.tiles[i] === 1 && region[i] !== bestRegion) d.tiles[i] = 0;
  }
}

function carveDiscInto(d, cx, cy, r) {
  for (let ty = Math.floor(cy - r); ty <= Math.ceil(cy + r); ty++) {
    for (let tx = Math.floor(cx - r); tx <= Math.ceil(cx + r); tx++) {
      if (tx > 0 && ty > 0 && tx < d.W - 1 && ty < d.H - 1 && Math.hypot(tx - cx, ty - cy) <= r) {
        d.tiles[ty * d.W + tx] = 1;
      }
    }
  }
}

// Carve a chain of overlapping discs along the straight segments between
// waypoints — a wobble-free organic corridor between hand-placed pockets
// (used by generateFirstHollow's loop; every waypoint disc + every stepping
// disc between it and the previous one overlaps its neighbor, so the whole
// chain is guaranteed connected regardless of spacing).
function carvePath(d, pts, r) {
  for (let i = 0; i < pts.length; i++) {
    const [cx, cy] = pts[i];
    carveDiscInto(d, cx, cy, r);
    if (i > 0) {
      const [px, py] = pts[i - 1];
      const steps = Math.ceil(Math.hypot(cx - px, cy - py) / (r * 0.75));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        carveDiscInto(d, px + (cx - px) * t, py + (cy - py) * t, r);
      }
    }
  }
}

// ── NATURAL FLOOR MATERIAL IDS (shared/materials.js FLOOR_MATERIALS) ────────────────────
// Named here because the generators below have to TAG natural elevated terrain explicitly.
// world.js's floor pass has one fallback with real teeth: a floor cell above h = 0.4 with
// neither a tile type nor a floorStyle is painted in Great-Oak trunk timber WITH PLANK SEAMS.
// That default is right for a built deck and a lie for a knoll, a shelf or a bough — and
// decor.js's placement classifier deliberately agrees with the screen, so an untagged natural
// rise is not merely mis-coloured, it is treated as sawn decking by the prop pass too. Every
// generator that raises NATURAL ground therefore names its material. The elderwood tiers keep
// their own BARK_FLOOR / AMBER_FLOOR pair (declared beside those generators).
const GRASS_FLOOR = 1; // 🌿 lawn / meadow turf
const DIRT_FLOOR = 2;  // 🟫 bare earth — trodden ground, earthen shelves and banks

export function plantCrownTrees(d, rand, opts = {}) {
  const { count = 0, species = 'oak', size = 'oak', seat = 7, clear = 6, gap = 10, tag = 'ct', tries = 4000, ring = 2, doorView = 12, rim = true, from = 0 } = opts;
  if (!count) return [];
  const { W, H } = d;
  if (!d.tileType) d.tileType = new Uint8Array(W * H);
  if (!d.tileTypes) d.tileTypes = [];
  if (!d.bridgeStyle) d.bridgeStyle = new Uint8Array(W * H);
  const S = CANOPY_TREE_SIZES[size] || CANOPY_TREE_SIZES.oak;
  const keepOut = [[d.spawn.tx, d.spawn.ty], ...(d.exits || []).map((e) => [e.tx, e.ty])];
  (function walk(n, depth) {
    if (!n || typeof n !== 'object' || depth > 5) return;
    if (Array.isArray(n)) { for (const v of n) walk(v, depth + 1); return; }
    if (Number.isFinite(n.tx) && Number.isFinite(n.ty)) keepOut.push([n.tx, n.ty]);
    if (Number.isFinite(n.cx) && Number.isFinite(n.cy)) keepOut.push([Math.round(n.cx), Math.round(n.cy)]);
    for (const k of Object.keys(n)) walk(n[k], depth + 1);
  })(d.pois, 0);
  const propsAt = (d.props || []).map((p) => [p.tx, p.ty]);   // props keep their room, but are not markers
  const list = d.pois.canopyTrees || (d.pois.canopyTrees = []);
  // (level ground at 0 only: decor.js draws a canopy tree's bole and crown from 0, as the Drey's are)
  const open = (x, y) => isFloor(d, x, y) && d.bridges[y * W + x] < 0 && !d.tileType[y * W + x] && !d.heights[y * W + x];
  let barkId = null;
  const out = [];
  for (let t = 0; t < tries && out.length < count; t++) {
    const tx = 3 + Math.floor(rand() * (W - 6)), ty = 3 + Math.floor(rand() * (H - 6));
    if (ty < from || keepOut.some(([kx, ky]) => Math.hypot(tx - kx, ty - ky) < clear)) continue;
    if (propsAt.some(([kx, ky]) => Math.hypot(tx - kx, ty - ky) < 3)) continue;
    if (list.some((c) => Math.hypot(tx - c.tx, ty - c.ty) < gap)) continue;
    // never between the gameplay camera and a door, the spawn or a marker: the camera looks from +x,
    // +z, so a crown that far camera-ward of one stands over it in the frame (test/zonedress.mjs's
    // rings, test/visibility.mjs's targets)
    if (keepOut.some(([ex, ey]) => (tx - ex) + (ty - ey) > -2 && Math.hypot(tx - ex, ty - ey) < doorView)) continue;
    const k = Math.ceil(S.r) + ring;                       // the footprint and the open ring round it (`ring` deep)
    let roomy = true;
    for (let dy = -k; dy <= k && roomy; dy++) for (let dx = -k; dx <= k; dx++) if ((ring >= 2 || Math.hypot(dx, dy) <= S.r + ring + 0.5) && !open(tx + dx, ty + dy)) { roomy = false; break; }   // a square of open floor; a disc for a tight ring
    if (!roomy) continue;
    const sol = canopyHeightForSeat({ tx, ty, r: S.r }, seat, S.hMin);
    const plan = canopyTreePlan(d, tx, ty, { size, h: sol.h, exactH: true, heights: [Math.max(3, seat - 2.5), seat] });
    if (plan.error || plan.climbTop !== seat || plan.limbs.length < 3) continue;
    // two boughs at the top, on opposite sides: whichever face you climb, a top bough is at most a
    // quarter of the way round (one alone left the far face's climber at the top with nowhere to step)
    if (plan.limbs.filter((l) => l.H === seat).length < 2) continue;
    // every bough must draw rooted in the bole (world.js boughLayout's own measure, restated)
    if (plan.limbs.some((l) => boughRootGap({ tx, ty, r: plan.r, h: plan.h }, l.x, l.y, l.H) > BOUGH_ROOT_MAX)) continue;
    if (plan.limbs.some((l) => l.cells.some(([x, y]) => keepOut.some(([kx, ky]) => Math.abs(x - kx) <= 1 && Math.abs(y - ky) <= 1)))) continue;
    // …and never out to the zone's rim or a pond's bank: a deck beside an edge cell makes the edge pass
    // raise a hedge there (test/zoneedges.mjs holds the pond's dark rim low)
    // (the High Canopy passes rim: false: its boughs reach out over the drop between branch walks, as its own do)
    if (rim && plan.limbs.some((l) => l.cells.some(([x, y]) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!isFloor(d, x + dx, y + dy) || d.tileType[(y + dy) * W + x + dx]) return true; return false; }))) continue;
    if (d.pois.pond && plan.limbs.some((l) => l.cells.some(([x, y]) => Math.hypot(x - d.pois.pond.tx, y - d.pois.pond.ty) < (d.pois.pond.r || 5) + 3))) continue;   // (nor over a pond's bank, rim or no rim)
    // …and never through another tree's crown: a bough run past a lawn tree would draw inside its leaves
    if (plan.limbs.some((l) => l.cells.some(([x, y]) => propsAt.some(([kx, ky]) => Math.hypot(x - kx, y - ky) < 2.5)))) continue;
    if (barkId === null) {
      const have = d.tileTypes.find((x) => x.key === 'bark' && x.climbable && x.climbTop === seat && x.crown === 1);
      if (have) barkId = have.id;
      else {
        barkId = d.tileTypes.reduce((m, x) => Math.max(m, x.id), 0) + 1;
        d.tileTypes.push({ id: barkId, key: 'bark', label: `🌳 Crown tree bark, climbs to ${seat}`, walkable: false, heightDelta: 0, materialId: 0, hex: 0x4a3520, climbable: true, climbTop: seat, crown: 1 });
      }
    }
    for (const [x, y] of plan.foot) d.tileType[y * W + x] = barkId;
    for (const l of plan.limbs) for (const [x, y, hh] of l.cells) { d.bridges[y * W + x] = hh; d.bridgeStyle[y * W + x] = BOUGH_STYLE_ID; }
    const rec = { id: tag + out.length, tx, ty, r: plan.r, h: plan.h, size: plan.size, species, seat, crowns: plan.crowns, climbTop: plan.climbTop, bark: barkId,
      limbs: plan.limbs.map((l) => [l.x, l.y, l.dx, l.dy, l.n, l.H]) };
    list.push(rec);
    out.push(rec);
  }
  return out;
}

export function plantCrownOutpost(d, opts = {}) {
  const { id = 'outpost', name = 'Outpost', keeper = null, perch = null, trees = (d.pois.canopyTrees || []), clear = 4, size = 's', roof = 'curved' } = opts;
  const { rim = true, shifts = [0], boughTol = 0 } = opts;
  const { W } = d;
  if (!d.tileType) d.tileType = new Uint8Array(W * d.H);
  if (!d.tileTypes) d.tileTypes = [];
  if (!d.bridgeStyle) d.bridgeStyle = new Uint8Array(W * d.H);
  const markers = [[d.spawn.tx, d.spawn.ty], ...(d.exits || []).map((e) => [e.tx, e.ty])];
  for (const v of Object.values(d.pois.npcs || {})) markers.push([v.tx, v.ty]);
  for (const v of Object.values(d.pois.stations || {})) markers.push([v.tx, v.ty]);
  const bare = (x, y) => isFloor(d, x, y) && d.bridges[y * W + x] < 0 && !d.tileType[y * W + x] && !d.heights[y * W + x];
  const ringOk = (x, y) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!hasFloorGeometry(d, x + dx, y + dy)) return false; return true; };
  // [out of the bole, across the deck], camera-facing first
  const SIDES = [[[0, 1], [1, 0]], [[1, 0], [0, 1]], [[0, 1], [-1, 0]], [[1, 0], [0, -1]], [[0, -1], [1, 0]], [[-1, 0], [0, 1]], [[0, -1], [-1, 0]], [[-1, 0], [0, -1]]];
  const DW = 4, DD = 3;                       // the deck: DW cells across, DD out from the bole
  for (const t of trees) {
    const seat = t.seat;
    const fh = 1;                             // the bark footprint's half width (every crown tree's is 3 x 3)
    for (const [[sx, sy], [lx, ly]] of SIDES) for (const o of shifts) {
      const at = (a, b) => [t.tx + sx * (fh + 1 + b) + lx * (a + o), t.ty + sy * (fh + 1 + b) + ly * (a + o)];
      const cells = [];
      let ok = true;
      for (let b = 0; b < DD && ok; b++) for (let a = 0; a < DW; a++) {
        const [x, y] = at(a, b);
        const i = y * W + x;
        if ((rim && !ringOk(x, y)) || markers.some(([mx, my]) => Math.hypot(x - mx, y - my) < clear)) { ok = false; break; }
        if (d.bridges[i] >= 0) {
          if ((a === 0 || boughTol > 0) && d.bridgeStyle[i] === BOUGH_STYLE_ID && Math.abs(d.bridges[i] - seat) <= boughTol) { cells.push([x, y, true]); continue; }
          ok = false; break;
        }
        if (!bare(x, y)) { ok = false; break; }
        cells.push([x, y, false]);
      }
      if (!ok) continue;
      const [hx, hy] = at(DW - 1, DD - 1), [kx, ky] = at(DW - 2, DD - 1), [px, py] = at(DW - 1, 0);
      // the house, the keeper and the perch stand on planks of the new deck, never on a kept bough
      if (cells.some(([x, y, kept]) => kept && ((x === hx && y === hy) || (x === kx && y === ky) || (x === px && y === py)))) continue;
      let post = d.tileTypes.find((x) => x.key === 'post' && x.walkable === false);
      if (!post) {
        post = { id: d.tileTypes.reduce((m, x) => Math.max(m, x.id), 0) + 1, key: 'post', label: '🪵 Treehouse stilt', walkable: false, heightDelta: 0, materialId: 0, hex: 0x5a4028 };
        d.tileTypes.push(post);
      }
      for (const [x, y, kept] of cells) {
        if (kept) continue;
        if (x === hx && y === hy) { d.tileType[y * W + x] = post.id; continue; }
        d.bridges[y * W + x] = seat; d.bridgeStyle[y * W + x] = 0;
      }
      const face = lx > 0 ? 'w' : lx < 0 ? 'e' : ly > 0 ? 'n' : 's';   // the door looks back along the deck
      const rot = Math.atan2(-sx, -sy);                                   // the keeper faces the bole: who climbs up meets her
      if (keeper) (d.pois.npcs || (d.pois.npcs = {}))[keeper] = { tx: kx, ty: ky, rot };
      if (perch) (d.pois.stations || (d.pois.stations = {}))[perch] = { tx: px, ty: py, rot: Math.atan2(sx, sy) };   // its board points out, off the deck
      const rec = { id, name, tree: t.id, tx: hx, ty: hy, h: seat, size, roof, face, keeper, perch, side: [sx, sy],
        deck: cells.filter(([x, y]) => !(x === hx && y === hy)).map(([x, y]) => [x, y]) };
      (d.pois.outposts || (d.pois.outposts = [])).push(rec);
      return rec;
    }
  }
  return null;
}

export function plantLedgeOutpost(d, opts = {}) {
  const { id = 'outpost', name = 'Outpost', keeper = null, perch = null, near = d.spawn, radius = 12, clear = 3.5, minH = 1, size = 's', roof = 'curved' } = opts;
  const { W, H } = d;
  if (!d.tileType) d.tileType = new Uint8Array(W * H);
  if (!d.tileTypes) d.tileTypes = [];
  const markers = [[d.spawn.tx, d.spawn.ty], ...(d.exits || []).map((e) => [e.tx, e.ty])];
  (function walk(n, depth) {
    if (!n || typeof n !== 'object' || depth > 5) return;
    if (Array.isArray(n)) { for (const v of n) walk(v, depth + 1); return; }
    if (Number.isFinite(n.tx) && Number.isFinite(n.ty)) markers.push([n.tx, n.ty]);
    for (const k of Object.keys(n)) walk(n[k], depth + 1);
  })(d.pois, 0);
  const props = new Set((d.props || []).map((p) => p.tx + ',' + p.ty));
  // a plain ground cell at exactly one walkable height (no deck over it, nothing typed, nothing planted)
  const flat = (x, y) => {
    if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) return null;
    const i = y * W + x;
    if (d.tiles[i] !== 1 || d.bridges[i] >= 0 || d.tileType[i] || props.has(x + ',' + y)) return null;
    const L = layersAt(d, x, y);
    return L.length === 1 ? L[0] : null;
  };
  const open = (x, y) => layersAt(d, x, y).length === 0;
  let best = null;
  for (let y = Math.floor(near.ty - radius); y <= near.ty + radius; y++) for (let x = Math.floor(near.tx - radius); x <= near.tx + radius; x++) {
    for (const [w, h] of [[4, 3], [3, 4]]) {
      const h0 = flat(x, y);
      if (h0 === null || h0 < minH) continue;
      let ok = true;
      for (let j = 0; j < h && ok; j++) for (let i = 0; i < w; i++) { const v = flat(x + i, y + j); if (v === null || Math.abs(v - h0) > 1e-6) { ok = false; break; } }
      if (!ok) continue;
      const cx = x + (w - 1) / 2, cy = y + (h - 1) / 2;
      if (markers.some(([mx, my]) => Math.hypot(mx - cx, my - cy) < clear)) continue;
      // the corner with the most open air round it holds the house
      for (const [hx, hy] of [[x, y], [x + w - 1, y], [x, y + h - 1], [x + w - 1, y + h - 1]]) {
        let air = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (open(hx + dx, hy + dy)) air++;
        const score = air * 100 - Math.hypot(cx - near.tx, cy - near.ty);
        if (!best || score > best.score) best = { score, x, y, w, h, h0, hx, hy };
      }
    }
  }
  if (!best || best.score < 100) return null;          // a camp needs its back to the air
  const { x, y, w, h, h0, hx, hy } = best;
  // along the long edge from the house: the keeper next to it, the perch at the far end
  const ax = w >= h ? (hx === x ? 1 : -1) : 0, ay = w >= h ? 0 : (hy === y ? 1 : -1);
  const long = Math.max(w, h);
  const kx = hx + ax, ky = hy + ay;
  // the perch on the corner across the camp from the house, as far from the keeper as the camp allows
  // (a perch beside her would put her nearer the paw that reaches for the perch)
  const px = hx === x ? x + w - 1 : x, py = hy === y ? y + h - 1 : y;
  let post = d.tileTypes.find((t) => t.key === 'post' && t.walkable === false);
  if (!post) {
    post = { id: d.tileTypes.reduce((m, t) => Math.max(m, t.id), 0) + 1, key: 'post', label: '🪵 Treehouse stilt', walkable: false, heightDelta: 0, materialId: 0, hex: 0x5a4028 };
    d.tileTypes.push(post);
  }
  d.tileType[hy * W + hx] = post.id;
  const face = ax > 0 ? 'e' : ax < 0 ? 'w' : ay > 0 ? 's' : 'n';      // the door looks along the edge, at the keeper
  // out over the air: the side of the house with the most open cells beside it
  let ox = 0, oy = 0;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (open(px + dx, py + dy)) { ox = dx; oy = dy; break; }
  if (keeper) (d.pois.npcs || (d.pois.npcs = {}))[keeper] = { tx: kx, ty: ky, rot: Math.atan2(-ax, -ay) };
  if (perch) (d.pois.stations || (d.pois.stations = {}))[perch] = { tx: px, ty: py, rot: Math.atan2(ox || ax, oy || ay) };
  const deck = [];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (!(x + i === hx && y + j === hy)) deck.push([x + i, y + j]);
  const rec = { id, name, tree: null, ledge: true, tx: hx, ty: hy, h: h0, size, roof, face, keeper, perch, side: [ax, ay], deck };
  (d.pois.outposts || (d.pois.outposts = [])).push(rec);
  return rec;
}

// THE OUTPOSTS ON THE ROAD (outposts 2): one camp per wild zone that has one, each with its own keeper
// (server/npcs.js) and a Glide Perch. generateZone plants it at the end of a GENERATED zone. A baked
// zone (Crownreach, elderwood4) carries its camp in its committed file: it was laid by this same rule
// and written with the bake's own writer, so the file is the truth the editor loads and saves, and the
// procedural fallback plants the same camp (test/zones.js holds the two together). Planting is
// idempotent (a zone already carrying the camp's id gets nothing). The Meadow's Oakrest is planted
// inside generateMeadow, where it was first built, and is not in this table.
//   crown: plantCrownOutpost in the named tree (`tree`) or the crown nearest the door `toward` leads to
//   ledge: plantLedgeOutpost on the floor nearest the door `toward` leads to
export const ZONE_OUTPOSTS = Object.freeze({
  bramblewood: Object.freeze({ kind: 'crown', id: 'bramblewoodOutpost', name: 'Thornrest', keeper: 'thornrest', toward: 'cellar' }),
  canopy: Object.freeze({ kind: 'crown', id: 'canopyOutpost', name: 'Gloamrest', keeper: 'gloamrest', tree: 'co0', toward: 'hollowdeep', rim: false, shifts: [0, -1, -2, -3], boughTol: 0.5 }),
  elderwood4: Object.freeze({ kind: 'ledge', id: 'crownreachOutpost', name: 'Windward Camp', keeper: 'windward', toward: 'elderwood5', minH: 30 }),
});
export function plantZoneOutposts(d, zoneId) {
  const o = ZONE_OUTPOSTS[zoneId];
  if (!o || (d.pois.outposts || []).some((x) => x.id === o.id)) return null;
  const door = (d.exits || []).find((e) => e.to === o.toward) || d.spawn;
  if (o.kind === 'ledge') return plantLedgeOutpost(d, { id: o.id, name: o.name, keeper: o.keeper, perch: 'glideperch', near: door, minH: o.minH });
  const trees = (d.pois.canopyTrees || []).slice().sort((a, b) => (b.id === o.tree) - (a.id === o.tree) || Math.hypot(a.tx - door.tx, a.ty - door.ty) - Math.hypot(b.tx - door.tx, b.ty - door.ty));
  return plantCrownOutpost(d, { id: o.id, name: o.name, keeper: o.keeper, perch: 'glideperch', trees, rim: o.rim, shifts: o.shifts, boughTol: o.boughTol });
}

export const MEADOW_SIZE = 72;
export const MEADOW_GATES = {
  drey:        { tx: 7, ty: 36 },                 // western gate — also the meadow spawn
  briarGate:   { tx: 36, ty: MEADOW_SIZE - 7 },   // southern gate (to the Bramblewood)
  gladeGate:   { tx: 36, ty: 7 },
};
export function plantStands(d, rand, opts = {}) {
  const { count = 0, kind = 'sapling', color, color2, scale = [1, 1.4], clear = 3, tag = 'st' } = opts;
  if (!count) return 0;
  const { W, H } = d;
  if (!d.tileType) d.tileType = new Uint8Array(W * H);
  if (!d.tileTypes) d.tileTypes = [];
  if (!d.props) d.props = [];     // an open-field zone carries none until something is planted
  let def = d.tileTypes.find((t) => t.key === 'trunk');
  if (!def) {
    const id = d.tileTypes.reduce((m, t) => Math.max(m, t.id), 0) + 1;
    def = { id, key: 'trunk', label: '🪵 Tree trunk', walkable: false, heightDelta: 0, materialId: 0, hex: 0x5a4028 };
    d.tileTypes.push(def);
  }
  // Every tile the zone's FUNCTION lives on, at any depth: NPCs, stations, dens, forage nodes,
  // patrol waypoints, the boss anchor. A tree in front of a quest giver is the one way scenery
  // breaks a game, so they get a keep-out radius.
  const keepOut = [[d.spawn.tx, d.spawn.ty], ...(d.exits || []).map((e) => [e.tx, e.ty])];
  (function walk(n, depth) {
    if (!n || typeof n !== 'object' || depth > 5) return;
    if (Array.isArray(n)) { for (const v of n) walk(v, depth + 1); return; }
    if (Number.isFinite(n.tx) && Number.isFinite(n.ty)) keepOut.push([n.tx, n.ty]);
    if (Number.isFinite(n.cx) && Number.isFinite(n.cy)) keepOut.push([Math.round(n.cx), Math.round(n.cy)]);
    for (const k of Object.keys(n)) walk(n[k], depth + 1);
  })(d.pois, 0);
  const RING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const simple = (tx, ty) => {
    const w = RING.map(([dx, dy]) => isFloor(d, tx + dx, ty + dy));
    const open = w.filter(Boolean).length;
    if (open < 5) return false;                                   // a pinch point, not a clearing
    let orth = 0;
    for (const i of [0, 2, 4, 6]) if (w[i]) orth++;
    if (orth < 3) return false;                                   // never the last tile of a lane
    if (open === 8) return true;
    let runs = 0;
    for (let i = 0; i < 8; i++) if (w[i] && !w[(i + 7) % 8]) runs++;
    return runs === 1;                                            // one arc: a simple point
  };
  const ok = (tx, ty) => {
    if (!isFloor(d, tx, ty)) return false;
    if (d.bridges && d.bridges[ty * W + tx] >= 0) return false;    // never under a deck or a ramp
    if (d.tileType[ty * W + tx]) return false;                     // already something
    if ((d.props || []).some((p) => Math.abs(p.tx - tx) <= 1 && Math.abs(p.ty - ty) <= 1)) return false;
    for (const [kx, ky] of keepOut) if (Math.hypot(tx - kx, ty - ky) <= clear) return false;
    return simple(tx, ty);
  };
  // Candidates, scored by how much wall their ring carries, so a stand lands where the dressing
  // used to put one: against the treeline and the pond bank rather than out in the open field.
  const cands = [];
  for (let ty = 2; ty < H - 2; ty++) for (let tx = 2; tx < W - 2; tx++) {
    if (!ok(tx, ty)) continue;
    const walls = RING.reduce((n2, [dx, dy]) => n2 + (isFloor(d, tx + dx, ty + dy) ? 0 : 1), 0);
    cands.push({ tx, ty, walls, r: rand() });
  }
  cands.sort((a, b) => b.walls - a.walls || a.r - b.r);
  const placed = [];
  let n = 0;
  for (const c of cands) {
    if (n >= count) break;
    if (placed.some(([px, py]) => Math.abs(px - c.tx) <= 1 && Math.abs(py - c.ty) <= 1)) continue;
    if (!ok(c.tx, c.ty)) continue;                                 // re-asked against the updated grid
    d.tileType[c.ty * W + c.tx] = def.id;
    const prop = { id: tag + n, kind, tx: c.tx, ty: c.ty, rot: rand() * 6.28, scale: scale[0] + rand() * (scale[1] - scale[0]) };
    if (color !== undefined) prop.color = color;
    if (color2 !== undefined) prop.color2 = color2;
    d.props.push(prop);
    placed.push([c.tx, c.ty]);
    n++;
  }
  return n;
}

export function generateMeadow(seed) {
  const d = blank(MEADOW_SIZE, MEADOW_SIZE);
  const { W, H } = d;
  const rand = mulberry32(seed);

  // open field
  for (let ty = 2; ty < H - 2; ty++) {
    for (let tx = 2; tx < W - 2; tx++) d.tiles[ty * W + tx] = 1;
  }
  // a pond (impassable) somewhere center-north
  const px = 30 + Math.floor(rand() * 14);
  const py = 14 + Math.floor(rand() * 10);
  for (let ty = 0; ty < H; ty++) {
    for (let tx = 0; tx < W; tx++) {
      if (Math.hypot((tx - px) * 0.8, ty - py) <= 5.5) d.tiles[ty * W + tx] = 0;
    }
  }
  d.pois.pond = { tx: px, ty: py, r: 6 };
  // tree copses
  for (let i = 0; i < 26; i++) {
    const bx = 4 + Math.floor(rand() * (W - 8));
    const by = 4 + Math.floor(rand() * (H - 8));
    const br = 1.4 + rand() * 2.2;
    for (let ty = Math.floor(by - br); ty <= Math.ceil(by + br); ty++) {
      for (let tx = Math.floor(bx - br); tx <= Math.ceil(bx + br); tx++) {
        if (tx > 1 && ty > 1 && tx < W - 2 && ty < H - 2 && Math.hypot(tx - bx, ty - by) <= br) {
          d.tiles[ty * W + tx] = 0;
        }
      }
    }
  }

  d.spawn = { ...MEADOW_GATES.drey };          // western gate (from the Drey)
  d.pois.briarGate = { ...MEADOW_GATES.briarGate }; // southern gate (to the Bramblewood)
  d.pois.gladeGate = { ...MEADOW_GATES.gladeGate }; // northern gate (to the Sunlit Glade)
  d.pois.boss = { tx: px, ty: Math.min(H - 8, py + 9) }; // Old Warthopper suns by his pond
  carveDiscInto(d, d.spawn.tx, d.spawn.ty, 4);
  carveDiscInto(d, d.pois.briarGate.tx, d.pois.briarGate.ty, 4);
  carveDiscInto(d, d.pois.gladeGate.tx, d.pois.gladeGate.ty, 4);
  carveDiscInto(d, d.pois.boss.tx, d.pois.boss.ty, 5);
  keepLargestRegion(d);
  // fix/tree-collision phase 2 — THE FIELD'S SAPLINGS BECOME REAL TREES. 54 of them were drawn by
  // the dressing scatter and every one was walk-through: at 2.1 to 3.0 units they are trees, not
  // ground cover. They are planted here instead, on tiles this pass makes solid, in the same leaf
  // green and the same size range decor.js used, and the dressing table's sapling rows are gone.
  // feat/trees-into-crown: THE MEADOW'S OAKS, broad sunlit field oaks you climb into (decor.js
  // TREE_SPECIES.meadowOak), on their own stream of draws so the field's saplings keep their places.
  plantCrownTrees(d, mulberry32(seed ^ 0x3a7d91), { count: 4, species: 'meadowOak', size: 'oak', seat: 7, clear: 7, gap: 12, tag: 'mo' });
  plantStands(d, rand, { count: 54, kind: 'sapling', color: 0x437a34, scale: [1.0, 1.45], clear: 4, tag: 'ms' });
  // cozy treehouses: THE MEADOW'S ONE OUTPOST, up in a field oak on the road between the Glade and
  // the Bramblewood. Planted after the saplings (it takes no draws), so every sapling keeps its place.
  plantCrownOutpost(d, { id: 'meadowOutpost', name: 'Oakrest', keeper: 'oakrest', perch: 'glideperch' });
  return d;
}

// The Sunlit Glade — a small, safe clearing off the north of the meadow: a koi pond, a
// gentle grassy knoll, scattered trees, a friendly squirrel (Maple) and a noticeboard.
// Built hand-by-hand as game content (the kind of thing the editor produces, in code).
export function generateGlade(seed) {
  const d = blank(50, 50);
  const { W, H } = d;
  const rand = mulberry32(seed);
  for (let ty = 3; ty < H - 3; ty++) for (let tx = 3; tx < W - 3; tx++) d.tiles[ty * W + tx] = 1; // grass
  // scallop the border so the clearing reads as a wavy tree-line, not a rectangle
  for (let i = 0; i < 26; i++) {
    const side = i % 4;
    const along = 4 + Math.floor(rand() * (W - 8));
    const r = 2 + Math.floor(rand() * 2);
    const [sx, sy] = side === 0 ? [along, 3] : side === 1 ? [along, H - 4] : side === 2 ? [3, along] : [W - 4, along];
    for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) if (Math.hypot(tx - sx, ty - sy) <= r) d.tiles[ty * W + tx] = 0;
  }
  // a koi pond (impassable) in the north-east
  const px = 33, py = 15;
  for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) if (Math.hypot((tx - px) * 0.85, ty - py) <= 4.5) d.tiles[ty * W + tx] = 0;
  d.pois.pond = { tx: px, ty: py, r: 5 };
  // a gentle stepped knoll in the south you can walk up
  //
  // TERRAIN MATERIALS PASS — the knoll is TAGGED GRASS, and it has to be. world.js's floor
  // pass paints any floor cell that clears h = 0.4 with NO tile type and NO floorStyle in
  // Great-Oak trunk timber with plank seams (buildZoneMeshes), so an untagged rise is a
  // wooden deck as far as the screen — and as far as decor.js's placement classifier, which
  // matches the screen on purpose — is concerned. This zone's own header calls it "a gentle
  // grassy knoll" and the clearing it sits in is grass (d.tiles = 1 // grass, above); it was
  // being drawn as plank decking in the middle of a lawn. Only the RAISED steps are tagged:
  // the h = 0 apron round the foot already renders as the palette lawn, and styling it would
  // stamp a visible disc of near-but-not-quite grass into the field.
  const hx = 22, hy = 34;
  d.floorStyle = d.floorStyle || new Uint8Array(W * H);
  for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) {
    const dd = Math.hypot(tx - hx, ty - hy);
    if (dd >= 8) continue;
    const i = ty * W + tx;
    d.heights[i] = Math.max(0, Math.round((8 - dd) * 0.35 / 0.5) * 0.5);
    if (d.heights[i] > 0 && d.tiles[i] === 1) d.floorStyle[i] = GRASS_FLOOR;
  }
  // scattered trees on open grass (kept clear of the pond, knoll-top and spawn)
  //
  // W2 · DECLUTTER — 34 -> 14, AND OFF THE LAWN. This zone's whole idea is a big cleared green
  // with one cultivated thing standing in it, and thirty-four trees dropped anywhere on that
  // green by a raw hash is the opposite of a clearing: they stood in the middle of the one
  // thing the zone is FOR, they out-competed the trellis at the arrival, and S3 scatter
  // competing with S1 scatter is §3.4.6's complaint in its plainest form. A clearing's trees
  // are at its EDGE, so the accept test now also asks that the tile be within three of a
  // non-grass cell — the scalloped tree-line this generator carves above, or the pond. Same
  // hash, same kinds, same rejections; one more test and a wider scale range (0.75–1.65, so
  // fourteen trees read as three sizes rather than one). The attempt budget goes 70 -> 190
  // because the test is stricter, and the loop still stops the moment it has its fourteen.
  d.props = [];
  let pc = 0;
  const atTreeline = (tx, ty) => {
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const nx = tx + dx, ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) return true;
      if (d.tiles[ny * W + nx] !== 1) return true;
    }
    return false;
  };
  for (let i = 0; i < 190 && pc < 14; i++) {
    const tx = 5 + Math.floor(rand() * (W - 10));
    const ty = 5 + Math.floor(rand() * (H - 10));
    if (d.tiles[ty * W + tx] !== 1) continue;
    if (Math.hypot(tx - px, ty - py) < 7) continue;
    if (Math.hypot(tx - hx, ty - hy) < 4) continue;
    if (Math.hypot(tx - 9, ty - 25) < 5) continue; // keep the entrance plaza open
    if (!atTreeline(tx, ty)) continue;             // …and keep the LAWN open (W2)
    const r = rand();
    d.props.push({ id: 'g' + (pc++), kind: r < 0.25 ? 'pine' : r < 0.45 ? 'bush' : r < 0.55 ? 'mushroom' : 'tree', tx, ty, rot: rand() * 6.28, scale: 0.75 + rand() * 0.9 });
  }
  // ── SOLID, CLIMBABLE TREES (fix/tree-collision) ────────────────────────────────────────
  // The owner, playing: "lots of trees are missing collision objects so it's almost impossible
  // to even get in position to climb." A tree mesh carries no collision of its own — the only
  // collision in this game is the tile grid every move is validated against (canMoveTo) — so a
  // trunk drawn over a walkable tile is a trunk you stand inside. Ten of them stood on this
  // lawn. The fix is the tile under the trunk and never the mesh: paint it `bark`, the same
  // non-walkable climbable type the First Hollow's tutorial trunk and the Treehouse Drey's
  // seven trunks already use, so the renderer and the movement rules agree by construction.
  //
  // ONE TILE PER TREE IS THE WHOLE FOOTPRINT. The widest broadleaf here draws a trunk of radius
  // 1.13 against a tile half-width of 1.0, so at the very foot the bark overhangs its own tile
  // by 0.13 units — inside the 0.25 the audit (scripts/tree-collision-audit.mjs) allows a round
  // trunk meeting a square tile, and far better than the alternative: blocking the neighbours
  // too would stand an invisible wall a metre out from the bark, which is the worse defect.
  //
  // CLIMBABLE, not merely solid, because "I cannot get in position to climb" is the report. Each
  // column is FREE-STANDING (no walkable surface stands within a step of a trunk top, so
  // climbColumnAt's mantle is null): you climb, look around and drop back down, which grants
  // access to nothing. That is how this zone earns its seat in test/flows.js's
  // REDRESS_CLIMB_ZONES audit — by that audit's own clause (a), not by exemption.
  //
  // Bushes and mushrooms are deliberately NOT painted: they are ground cover under 1.5 units
  // tall, walking through a shrub is not what was reported, and a solid tile under every shrub
  // would turn a clearing into a maze.
  // feat/trees-into-crown: the ten lawn trees stay SOLID but stop being climbable. Each was a bark
  // column to 3 under a crown at 4 to 8, free-standing, a climb that ended short of its tree with
  // nowhere to be at the top; the owner's rule ("as high as the tree is", climbed INTO the crown) is
  // that such a tree is solid rather than a dead end. The Glade's climbable trees are the birches
  // planted below, which you climb up into.
  const T_TRUNK = 1;
  d.tileType = new Uint8Array(W * H);
  d.tileTypes = [{ id: T_TRUNK, key: 'trunk', label: '🪵 Tree trunk', walkable: false, heightDelta: 0, materialId: 0, hex: 0x5a4028 }];
  for (const p of d.props) {
    if (p.kind !== 'tree' && p.kind !== 'pine') continue;
    d.tileType[p.ty * W + p.tx] = T_TRUNK;
  }
  // The nine `bush` props that used to fringe the pond are GONE: they were a stand-in for reeds
  // written when the `shore` class placed nothing (see decor.js pondBasin), and the shore row
  // now puts real reeds on the real bank. A bush at scale 0.45 pretending to be a reed is the
  // Glade's half of the same bug the Meadow's table described in a comment for two passes.
  d.spawn = { tx: 8, ty: 25 };                          // arrive from the meadow on the west
  d.pois.npcs = { maple: { tx: 14, ty: 24 } };          // a friendly forager
  d.pois.stations = { noticeboard: { tx: 16, ty: 28 } }; // glade quest board
  carveDiscInto(d, d.spawn.tx, d.spawn.ty, 5);
  keepLargestRegion(d);
  // fix/tree-collision phase 2 — the clearing's 22 dressing saplings were the last walk-through
  // trees on a green whose ten real trees phase 1 made solid and climbable. Planted here in the
  // same leaf green and size range, solid but NOT climbable: at 1.3 to 2.5 units a climb column
  // would stand higher than the sapling, and the zone's climbable trees are the ten broadleaves.
  // feat/trees-into-crown: THE GLADE'S BIRCHES, three you climb up into and step out among the leaves
  // (white bark, bright small leaves: decor.js TREE_SPECIES.birch). Its own stream of draws, so the
  // clearing's other props and saplings land exactly where they did.
  plantCrownTrees(d, mulberry32(seed ^ 0x6b1c4e), { count: 3, species: 'birch', size: 'oak', seat: 7, clear: 6, gap: 9, tag: 'gb', doorView: 9, ring: 1 });
  plantStands(d, rand, { count: 22, kind: 'sapling', color: 0x4c8438, scale: [0.62, 1.22], clear: 4, tag: 'gs' });
  return d;
}

export function generateFirstHollow(seed) {
  const d = blank(44, 44);
  const { W, H } = d;
  const rand = mulberry32(seed);

  // --- the den (spawn) + the guide's nook, just north of it -----------------------------
  carveDiscInto(d, 8, 22, 6);
  carveDiscInto(d, 10, 18, 3);  // stepping clearing toward the guide
  carveDiscInto(d, 12, 15, 3);  // the guide's den

  // --- north leg: the hunting run, then the optional sprint stretch + low deck ----------
  // 20 tiles of straight corridor east off the elbow at (14,14). ONBOARDING P2: the FIRST
  // HALF of it is now the arena — the two anchored mice sit at x=18 and x=23 (pois.spawns,
  // below), so the required leg ends 10 tiles in and the player turns around there. The
  // second half stays exactly as built: uninterrupted straight corridor, nothing to dodge,
  // walked once at the end on the way to the exit (or sprinted, for anyone who wants to).
  carvePath(d, [[8, 22], [10, 17], [14, 14], [34, 14]], 3);
  // The low deck: a raised earthen shelf at the runway's end, split in two by the
  // JUMP GAP — a 1-tile-wide ground-level slot (x=39) cut clean through it. The
  // deck tops sit 1.5 high (2×STEP_MAX), so walking off either rim is blocked by
  // the ledge bumper — but a jump carries you straight across the slot (airborne
  // moves keep the take-off layer, the same rule the Drey's decks use). Nobody is
  // hard-gated: the west half has its gentle approach ramp off the runway, the
  // east half its own walk-down ramp on the south flank, and the slot itself
  // drains south to open ground — every surface stays walk-reachable.
  //
  // TERRAIN MATERIALS PASS — the shelf is TAGGED EARTH. It is described three lines up as "a
  // raised EARTHEN shelf", and it is: a bank of ground shoved up out of a forest nook, not
  // carpentry. Untagged it cleared world.js's h > 0.4 timber fallback and was drawn as plank
  // decking with seams — which also told decor.js's classifier it was sawn wood, so the
  // teaching structure at the end of the tutorial runway read as a man-made platform standing
  // in a glade. Every RAISED cell of the shelf and both its ramps carry `dirt`; the h = 0
  // cells (the runway floor at tx 34, the jump-gap slot at tx 39, the foot of the south ramp)
  // stay palette lawn, so the colour changes exactly where the ground starts to rise.
  carveDiscInto(d, 38, 13, 4.2);
  carvePath(d, [[39, 12], [39, 16]], 1);    // the slot floor, drained south to open ground
  carvePath(d, [[41, 14], [41, 19]], 1.6);  // the east ramp's column + its landing
  d.floorStyle = d.floorStyle || new Uint8Array(W * H);
  for (let ty = 0; ty < H; ty++) {
    for (let tx = 0; tx < W; tx++) {
      if (d.tiles[ty * W + tx] !== 1) continue;
      const i = ty * W + tx;
      if (ty >= 10 && ty <= 14) {
        if (tx >= 34 && tx <= 38) {
          // west approach ramp + west deck half: 0 at the runway, up 0.5/tile to 1.5
          d.heights[i] = Math.max(d.heights[i], Math.min(1.5, (tx - 34) * 0.5));
        } else if (tx === 39) {
          d.heights[i] = 0; // the jump gap: a 1-tile ground-level slot through the deck
        } else if (tx >= 40 && tx <= 42) {
          d.heights[i] = 1.5; // east deck half
        } else continue;
      } else if (ty >= 15 && ty <= 17 && tx >= 40 && tx <= 42) {
        // the east half's walk-around ramp, stepping down its south flank
        d.heights[i] = Math.max(d.heights[i], 1.5 - (ty - 14) * 0.5);
      } else continue;
      if (d.heights[i] > 0) d.floorStyle[i] = DIRT_FLOOR;
    }
  }

  const T_BARK = 1, T_TRUNK = 2;   // this zone's tile-type ids; the registry is built just below
  {
    d.tileType = d.tileType || new Uint8Array(W * H);
    d.tileTypes = [
      // climbTop is AUTHORED here (see the header): the tutorial trunk rises from the deck at 1.5
      // to the perch at 4.5, and saying so keeps that number a decision rather than a side effect
      // of whatever happens to stand next to the bark.
      { id: T_BARK, ...STARTER_TILE_TYPES.find((t) => t.key === 'bark'), climbTop: 4.5 },
      // fix/tree-collision — THE DEN-MOUTH BROADLEAF'S OWN FOOTPRINT, and the one place in the
      // game where a big trunk is made solid but NOT climbable. This nook teaches one verb at a
      // time and the climb is beat 7, on the bark trunk at (40..41,11..12) across the map; a second
      // climbable column three tiles from the wake spot would offer the climb before the walk,
      // and test/flows.js pins this zone at exactly that trunk's four cells for that reason. Solid
      // alone fixes what was reported here: you can lean on the tree you woke under instead of
      // standing inside it. Making it climbable later is a one-word change to this entry.
      { id: T_TRUNK, key: 'trunk', label: '🪵 Tree trunk', walkable: false, heightDelta: 0, materialId: 0, hex: 0x5a4028 },
    ];
    // The way round: two deck cells just outside the shelf's disc, opened at its height.
    for (const [tx, ty] of [[41, 10], [42, 11]]) {
      const i = ty * W + tx;
      d.tiles[i] = 1;
      d.heights[i] = 1.5;
      d.floorStyle[i] = DIRT_FLOOR;
    }
    for (const [tx, ty] of [[40, 11], [41, 11], [40, 12], [41, 12]]) {
      const i = ty * W + tx;
      d.tiles[i] = 1;
      d.heights[i] = 1.5;      // flush with the east deck, so the latch resolves from the deck top
      d.tileType[i] = T_BARK;  // …and non-walkable + climbable from here on
    }
    // The perch: diagonal to the trunk's south-east corner (see the header).
    for (const [tx, ty] of [[42, 13], [42, 14]]) {
      const i = ty * W + tx;
      d.tiles[i] = 1;
      d.heights[i] = 4.5;
      d.floorStyle[i] = DIRT_FLOOR;
    }
  }

  // --- south leg: the walk-around loop back, with a forage corner -----------------------
  carvePath(d, [[8, 22], [12, 29], [20, 33], [30, 33]], 3.4); // to the forage corner
  carvePath(d, [[30, 33], [36, 31], [39, 26], [39, 22]], 3);  // forage corner → deck's foot
  // TUTORIAL ONBOARDING §3 — THE GLIDE APRON. The perch faces south down the deck's flank, so the
  // corridor the glider comes down in is the x=39 column from the slot's drain to the south leg.
  // Carved explicitly and kept prop-free (no `put` below targets it) so the one moment of air in
  // the tutorial lands on open ground rather than in a bush.
  carvePath(d, [[39, 16], [39, 26]], 2);

  // --- props: decor pockets so each teaching beat reads at a glance ---------------------
  d.props = [];
  let pc = 0;
  const put = (tx, ty, kind, scale, extra) => { if (d.tiles[ty * W + tx] === 1) d.props.push({ id: 'h' + (pc++), kind, tx, ty, rot: rand() * 6.28, scale: scale || (0.8 + rand() * 0.4), ...(extra || {}) }); };
  // ── THE DECLUTTER PASS · THE DEN MOUTH IS THE THRESHOLD ──────────────────────────────
  // The blind critic scored this arrival frame 1/10, the worst in the game, on two tells: "seven
  // even red caps" and "no threshold at all". Both are here rather than in decor.js.
  //
  // THE CAPS. Two judges in the previous loop and the blind critic in this one independently
  // named the mushroom ring as the clearest procedural read in the game — five identical caps at
  // near-equal spacing round the wake spot, and the highest-saturation objects on screen in the
  // one frame where a player is learning what is worth clicking. Worse, that saturation is
  // ENEMY-TELL RED (§5.0 H2: the default fur is 0xc1694f and the cap was 0xc0503e — 11 L* and
  // 8 a*b* units apart, i.e. the same colour at squirrel size). Three caps now, at three sizes,
  // tan, on the two tiles either side of the trail out plus one at the chest — a den mouth
  // rather than a fairy ring, and the only saturated red left on screen is a mob.
  //
  // THE THRESHOLD. The nearest portal is thirty-two tiles east, so no ring can ever be in this
  // frame and H1's rule is scored on the den mouth instead: the broadleaf you woke under, grown
  // to 1.4x so it is unambiguously the biggest thing in the zone, and a fallen log across from
  // it — two bodies flanking the one line out, which is what E ("are the doors framed?") is
  // actually asking for. Nothing else in the nook stands up at all.
  for (const [ox, oy, sc] of [[-2, 2, 0.85], [2, -2, 0.62]]) put(8 + ox, 22 + oy, 'mushroom', sc, { color: 0xcaa46a });
  put(6, 19, 'bush'); put(6, 25, 'bush');
  put(11, 20, 'tree', 1.45);          // the broadleaf you woke under — 1.1 x 1.4, the zone's signature
  // …and the log at the den mouth's elbow, where the trail turns north out of the nook: the
  // other jamb. (13,23) is clear of the dummy, the chest and every 2-tile ring, and it is the
  // outside of the corner — which is where a thing you steer around belongs.
  put(13, 23, 'logfall', 1.55);
  // ONBOARDING P2 (2.3) — the STARTER CHEST's pocket. The chest is anchored five tiles
  // south-east of the wake spot (pois.spawns, below) so it is in frame the moment the player
  // stands up, and these two mushrooms are its silhouette read: a T1 box is the smallest
  // grade in the game (a 0.72-scale "cache", entities.js chestGrade) and reads as a brown
  // lump on open ground. Ground cover only, and deliberately so — the chest sits inside the
  // 3-tile spawn-ring apron (test/zonedress.mjs), where anything tall enough to hide an
  // affordance is exactly what that gate exists to reject. They frame it; they never mask it.
  // …one cap, not two, and tan like the den's: the chest's silhouette read survives, the row of
  // three identical red lumps across the frame's foreground does not.
  put(10, 27, 'mushroom', 0.55, { color: 0xcaa46a });
  // The runway's mouth kept ONE marker tree, not a matched pair. Two identical pines flanking a
  // corridor at equal spacing is the "evenly spaced" tell again (§5.0 H4), and one tree on the
  // outside of a turn is the stronger wayfinding read anyway: it says which way the corner goes.
  put(15, 17, 'pine', 1.15);
  for (const [ox, oy] of [[-2, -1], [1, 1], [3, -1], [0, -2]]) put(30 + ox, 33 + oy, 'bush', 0.7 + rand() * 0.3);
  // The runway verge keeps a couple of bushes as DECOR (`put`, not nodes): it is still a leafy
  // south edge to the arena, it just no longer holds the quest's berries.
  for (const ox of [-3, 2]) put(19 + ox, 16, 'bush', 0.7 + rand() * 0.3);
  // The two caps that stood on the teaching deck are gone: nine mushrooms across one small map
  // is the repetition this pass exists to end, and the deck's own geometry is the teaching beat.

  // fix/tree-collision — THE TREES GET THEIR TILES. Collision is the tile grid and nothing else,
  // so the den-mouth broadleaf `put` above was a ten-unit trunk a player walked into and stood
  // inside (measured at 0.04 units from its axis, against a trunk radius of 1.01). Painting its
  // own tile T_TRUNK makes the drawn tree and the movement rules agree; one tile is the whole
  // footprint at that radius against a tile half-width of 1.0. Read off the props rather than
  // hard-coded, so the solid tile follows the tree if the tree is ever moved.
  for (const p of d.props) {
    if (p.kind !== 'tree' && p.kind !== 'pine') continue;
    d.tileType[p.ty * W + p.tx] = T_TRUNK;
  }

  d.spawn = { tx: 8, ty: 22 };            // wake in the den, west side
  // TUTORIAL ONBOARDING §2.5: Tansy the Hollow Peddler stands on the south-east bend, on the
  // glide's landing leg, four tiles from the berry nodes and 25 t from Burrnip — a counter to sell
  // at where the loop already turns for home. `kind:'shop'` (server/npcs.js) so she carries no
  // quest marker: the nook's marker count stays 0–1 with the chain running.
  d.pois.npcs = { burrnip: { tx: 12, ty: 15 }, tansy: { tx: 30, ty: 33 } };
  d.pois.stations = { hollowdoor: { tx: 13, ty: 13 } };
  // TUTORIAL ONBOARDING §2.8/§3 — THE EXIT MOVES TO BURRNIP'S DEN, and carries a flagGate.
  //
  // It sat at (40,19): 32 tiles east of Burrnip, on the far side of the mouse field. The
  // researcher's wire bot died to those mice TWICE trying to walk to it — and, worse, it was the
  // wrong PLACE for a door that opens when you finish a conversation beside Burrnip. At (8,13) it
  // is 9 t from the wake spot (inside the safe bubble, which a portal has no reason to be outside
  // of), 4.5 t from Burrnip, and in view from his den — so the moment the last beat pays out, the
  // ring lights five tiles from where the player is standing.
  //
  // The old (40,19) clearing STAYS (carved below) as the glide's landing apron; it is simply no
  // longer a door. The gate itself is authored on the exit in ZONE_EXITS' firsthollow branch, on
  // the Drey cellar hatch's exact idiom — see there.
  d.pois.exit = { tx: 8, ty: 13 };        // the way down to the Drey, off the guide's den
  carvePath(d, [[12, 15], [8, 13]], 2);   // …and the short walk to it from Burrnip
  carveDiscInto(d, 40, 19, 3);
  d.pois.spawns = [
    { id: 'dummy0', kind: 'enemy', type: 'dummy', tx: 13, ty: 17 },
    { id: 'mouse0', kind: 'enemy', type: 'fieldmouse', tx: 18, ty: 14 },
    { id: 'mouse1', kind: 'enemy', type: 'fieldmouse', tx: 23, ty: 15 },
    { id: 'mouse2', kind: 'enemy', type: 'fieldmouse', tx: 27, ty: 14 },
    { id: 'chest0', kind: 'chest', tx: 11, ty: 26 },
  ];
  // The berry patch goes HERE, not scattered at random — it is a teaching pocket, so the
  // server pins its berrybush nodes to these tiles (zones.js).
  //
  // TUTORIAL ONBOARDING §3: back onto the south-east bend, 2.2 / 1.4 / 3.2 tiles from Tansy's
  // barrow at (30,33). P2 moved these onto the runway verge because the south leg was optional
  // and the trip was a 71-tile errand; the ten-beat chain makes that leg the return route — the
  // glide lands on it and the sell beat happens on it — so picking a berry is once again
  // something you do in passing, four paces from the counter you sell it at. Same three nodes,
  // same mechanism, same `nodes.berrybush: 3` budget in zones.js.
  d.pois.forage = [{ tx: 28, ty: 32 }, { tx: 31, ty: 34 }, { tx: 33, ty: 32 }];
  carveDiscInto(d, d.pois.exit.tx, d.pois.exit.ty, 3);
  keepLargestRegion(d);
  {
    const ex = d.pois.exit;
    const at = [[1, 2], [2, 1], [1, 1], [2, 2]].map(([ox, oy]) => [ex.tx + ox, ex.ty + oy]).find(([x, y]) => d.tiles[y * W + x] === 1);
    if (at) d.props.push({ id: 'hsign', kind: 'sign', tx: at[0], ty: at[1], rot: Math.atan2(-(ex.ty - at[1]), ex.tx - at[0]), scale: 1.15, points: ['drey'] });
  }
  return d;
}

// ---------------------------------------------------------------------------
// Generator: canopy (winding branch-paths radiating from a great bough)
// ---------------------------------------------------------------------------
export function generateCanopy(seed) {
  const d = blank(72, 72);
  const { W, H } = d;
  const rand = mulberry32(seed);
  const cx = W / 2;
  const cy = H / 2;

  carveDiscInto(d, cx, cy, 6); // the great bough (boss perch)

  const branchEnds = [];
  const nBranches = 6;
  for (let b = 0; b < nBranches; b++) {
    let angle = (b / nBranches) * Math.PI * 2 + (rand() - 0.5) * 0.5;
    let x = cx + Math.cos(angle) * 5;
    let y = cy + Math.sin(angle) * 5;
    const steps = 26 + Math.floor(rand() * 10);
    for (let s = 0; s < steps; s++) {
      angle += (rand() - 0.5) * 0.45; // wobble
      // drift back outward so branches keep heading away from the bough
      const out = Math.atan2(y - cy, x - cx);
      angle = angle * 0.82 + out * 0.18;
      x += Math.cos(angle) * 1.1;
      y += Math.sin(angle) * 1.1;
      if (x < 4 || y < 4 || x > W - 4 || y > H - 4) break;
      carveDiscInto(d, x, y, 1.6);
      if (s % 9 === 8) carveDiscInto(d, x, y, 3); // rest platforms
    }
    carveDiscInto(d, x, y, 3.6); // leaf platform at the branch tip
    branchEnds.push({ tx: Math.round(x), ty: Math.round(y) });
  }
  // a partial ring path ties the branches together for loops
  for (let a = 0; a < Math.PI * 2; a += 0.01) {
    const r = 17 + Math.sin(a * 4 + seed % 7) * 1.5;
    carveDiscInto(d, cx + Math.cos(a) * r, cy + Math.sin(a) * r, 1.2);
  }

  // entrance: the southernmost branch tip (furthest from the boss perch)
  let entrance = branchEnds[0];
  for (const e of branchEnds) {
    if (e.ty > entrance.ty) entrance = e;
  }
  d.spawn = entrance;
  d.pois.boss = { tx: Math.round(cx), ty: Math.round(cy) };
  carveDiscInto(d, d.spawn.tx, d.spawn.ty, 4);
  keepLargestRegion(d);
  // feat/trees-into-crown: THE HIGH CANOPY'S GIANT BOLES. Up here the branches are the ground, and
  // where one widens enough to hold one, a giant bole rises through it with a crown you climb into
  // (decor.js TREE_SPECIES.giant). A great 5 by 5 trunk where the wood has room, an oak's 3 by 3
  // where it has less; their own streams of draws.
  // (ring 1: a leaf platform is seven tiles across, so the bole keeps one open tile all round it and
  // its boughs run out to the platform's rim.)
  plantCrownTrees(d, mulberry32(seed ^ 0x7e2a19), { count: 2, species: 'giant', size: 'great', seat: 6, clear: 7, gap: 12, tag: 'cg', ring: 1, rim: false });
  plantCrownTrees(d, mulberry32(seed ^ 0x2c9b45), { count: 3, species: 'giant', size: 'oak', seat: 7, clear: 7, gap: 12, tag: 'co', ring: 1, rim: false });
  return d;
}

// ---------------------------------------------------------------------------
// Generator: warren (cellular-automata caves)
// ---------------------------------------------------------------------------
// `zoneId` is threaded in only so the tree stand below can tell the Bramblewood's thorny wood
// from the Warren's burrow: the two zones share this generator and differ by seed alone, and the
// dressing tables they used to get their trees from are per zone. Everything else ignores it, and
// it DEFAULTS TO NOTHING on purpose: the odd-numbered Endless Depths landings are cut with this
// same generator (generateDepthsLanding), and they must carry no non-walkable tile type at all,
// because down there reachability is held by construction rather than by an audit (test/depths.js).
// A caller that does not name its zone gets the cave and no trees.
export function generateWarren(seed, gw = 76, gh = 76, zoneId = null) {
  const d = blank(gw, gh);
  const { W, H } = d;
  const rand = mulberry32(seed);

  let cur = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) cur[i] = rand() < 0.45 ? 0 : 1;

  for (let iter = 0; iter < 5; iter++) {
    const next = new Uint8Array(W * H);
    for (let ty = 0; ty < H; ty++) {
      for (let tx = 0; tx < W; tx++) {
        let walls = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = tx + dx;
            const ny = ty + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H || cur[ny * W + nx] === 0) walls++;
          }
        }
        next[ty * W + tx] = walls >= 5 ? 0 : 1;
      }
    }
    cur = next;
  }
  // border walls
  for (let tx = 0; tx < W; tx++) { cur[tx] = 0; cur[(H - 1) * W + tx] = 0; }
  for (let ty = 0; ty < H; ty++) { cur[ty * W] = 0; cur[ty * W + W - 1] = 0; }

  // keep only the largest connected open region
  const region = new Int32Array(W * H).fill(-1);
  let bestRegion = -1;
  let bestSize = 0;
  let nRegions = 0;
  const stack = [];
  for (let i = 0; i < W * H; i++) {
    if (cur[i] !== 1 || region[i] !== -1) continue;
    const id = nRegions++;
    let size = 0;
    stack.push(i);
    region[i] = id;
    while (stack.length) {
      const j = stack.pop();
      size++;
      const tx = j % W;
      const ty = (j / W) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = tx + dx;
        const ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const k = ny * W + nx;
        if (cur[k] === 1 && region[k] === -1) {
          region[k] = id;
          stack.push(k);
        }
      }
    }
    if (size > bestSize) { bestSize = size; bestRegion = id; }
  }
  for (let i = 0; i < W * H; i++) d.tiles[i] = (cur[i] === 1 && region[i] === bestRegion) ? 1 : 0;

  // entrance = open tile nearest the west edge; boss lair = nearest the east edge
  const carveDisc = (cx, cy, r) => {
    for (let ty = cy - r; ty <= cy + r; ty++) {
      for (let tx = cx - r; tx <= cx + r; tx++) {
        if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1 && Math.hypot(tx - cx, ty - cy) <= r) {
          d.tiles[ty * W + tx] = 1;
        }
      }
    }
  };
  const findOpen = (fromWest) => {
    for (let tx = fromWest ? 1 : W - 2; fromWest ? tx < W : tx > 0; tx += fromWest ? 1 : -1) {
      for (let ty = Math.floor(H * 0.3); ty < Math.floor(H * 0.7); ty++) {
        if (d.tiles[ty * W + tx] === 1) return { tx, ty };
      }
    }
    return { tx: W >> 1, ty: H >> 1 };
  };
  const entrance = findOpen(true);
  const lair = findOpen(false);
  carveDisc(entrance.tx, entrance.ty, 4);
  carveDisc(lair.tx, lair.ty, 6);
  d.spawn = entrance;
  d.pois.boss = lair;
  // fix/tree-collision phase 2 — THE DEAD TREES GET THEIR TILES. Both zones this generator makes
  // were full of walk-through trunks: 61 dressing snags in the Bramblewood plus the 54 small dark
  // trees world.js used to hash onto its cave edges, and 24 snags in the Warren. They are planted
  // here instead, solid, in the same colours and sizes those passes used. The Bramblewood keeps
  // its two layers, tall snags and a low thorny understorey, because that is what makes it a
  // thicket rather than a room with trees in it.
  if (zoneId === 'bramblewood') {
    // feat/trees-into-crown: the thicket's few great old trees, dark and close, that you climb up
    // into (decor.js TREE_SPECIES.bramble); their own stream of draws, so the snags keep their places.
    plantCrownTrees(d, mulberry32(seed ^ 0x51b7e3), { count: 3, species: 'bramble', size: 'oak', seat: 7, clear: 7, gap: 10, tag: 'bo' });
    plantStands(d, rand, { count: 56, kind: 'snag', color: 0x37291a, scale: [1.1, 1.9], clear: 4, tag: 'bs' });
    plantStands(d, rand, { count: 40, kind: 'sapling', color: 0x2e4a22, scale: [0.7, 1.1], clear: 3, tag: 'bt' });
  } else if (zoneId === 'warren') {
    plantStands(d, rand, { count: 24, kind: 'snag', color: 0x3e2c1c, scale: [1.1, 2.0], clear: 4, tag: 'ws' });
  }
  return d;
}

// ---------------------------------------------------------------------------
// Generator: roots (ring corridors around a central root column)
// ---------------------------------------------------------------------------
export function generateRoots(seed) {
  const d = blank(70, 70);
  const { W, H } = d;
  const rand = mulberry32(seed);
  const cx = W / 2;
  const cy = H / 2;

  const set = (tx, ty) => {
    if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1) d.tiles[ty * W + tx] = 1;
  };

  // ring corridors (wobbly, root-like)
  const rings = [11, 17, 23, 29];
  for (const baseR of rings) {
    for (let a = 0; a < Math.PI * 2; a += 0.01) {
      const wob = Math.sin(a * 5 + baseR) * 1.2 + Math.sin(a * 3 - baseR) * 0.8;
      const r = baseR + wob;
      for (let w = -1.5; w <= 1.5; w += 0.5) {
        set(Math.round(cx + Math.cos(a) * (r + w)), Math.round(cy + Math.sin(a) * (r + w)));
      }
    }
  }
  // radial connectors at staggered angles
  for (let i = 0; i < rings.length; i++) {
    const inner = i === 0 ? 4 : rings[i - 1];
    const outer = rings[i];
    const nSpokes = 3;
    for (let s = 0; s < nSpokes; s++) {
      const a = (s / nSpokes) * Math.PI * 2 + i * 0.7 + rand() * 0.5;
      for (let r = inner; r <= outer; r += 0.5) {
        for (let w = -1; w <= 1; w += 0.5) {
          set(Math.round(cx + Math.cos(a + w * 0.04) * r), Math.round(cy + Math.sin(a + w * 0.04) * r));
        }
      }
    }
  }
  // chambers at compass points on ring 2
  for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    const chx = Math.round(cx + Math.cos(a) * rings[2]);
    const chy = Math.round(cy + Math.sin(a) * rings[2]);
    for (let ty = chy - 4; ty <= chy + 4; ty++) {
      for (let tx = chx - 4; tx <= chx + 4; tx++) {
        if (Math.hypot(tx - chx, ty - chy) <= 4) set(tx, ty);
      }
    }
  }
  // central boss hollow inside the column
  for (let ty = Math.round(cy) - 5; ty <= Math.round(cy) + 5; ty++) {
    for (let tx = Math.round(cx) - 5; tx <= Math.round(cx) + 5; tx++) {
      if (Math.hypot(tx - cx, ty - cy) <= 5) set(tx, ty);
    }
  }

  // entrance at south of outer ring
  const entrance = { tx: Math.round(cx), ty: Math.round(cy + rings[3]) };
  for (let ty = entrance.ty - 2; ty <= entrance.ty + 2; ty++) {
    for (let tx = entrance.tx - 2; tx <= entrance.tx + 2; tx++) set(tx, ty);
  }
  d.spawn = entrance;
  d.pois.boss = { tx: Math.round(cx), ty: Math.round(cy) };
  d.pois.column = { cx, cy, r: 5.5 };
  return d;
}

// ---------------------------------------------------------------------------
// Generator: hollowdeep (VERTICALITY PASS) — The Hollow Deep, Act II zone 1.
//
// A rebuild of the Deep away from the flat cellular-automata cave it inherited from the
// warren generator (which stays untouched — bramblewood + warren still use it). The Deep
// is now a great CHASM: concentric ring TERRACES descending inward, a true VOID at the
// centre (tiles=0 — no floor, a black pit you glimpse from every ring), and the Gnarl's
// arena on the lowest terrace ringing the abyss. You fight DOWNWARD, ring to ring, via
// broad ramps that stagger around the pit (a spiralling descent), with plank catwalks
// slung across the void (the pathDeck vocabulary — walk-under decks over the low ring,
// planks over the void). Rot-green glow-moss veins mark the ramp mouths so the way down
// reads at a glance. It carries NO fellThrough — the void edges are walled by canMoveTo
// (no leap without a fellThrough), so a fall always lands in-zone. BAKED: this is the
// bake SOURCE; the committed shared/levels/hollowdeep.json is what ships.
//
// Determinism: the geometry is a pure function of fixed radii/angles (zero rng). `seed`
// is accepted for signature parity with the other generators but unused.
// ---------------------------------------------------------------------------
const HOLLOWDEEP_GLOW = 1; // registry id of the rot-green glow-moss vein tile-type
export function generateHollowDeep(seed) {
  const W = 72, H = 72, cx = 36, cy = 36;
  const d = blank(W, H);
  d.tileTypes = [{ id: HOLLOWDEEP_GLOW, key: 'glowmoss', label: '🌟 Rot-glow', walkable: true, heightDelta: 0, materialId: 0, hex: 0x6fd08a }];
  d.tileType = new Uint8Array(W * H);
  d.floorStyle = new Uint8Array(W * H);
  const inb = (tx, ty) => tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1;
  const set = (tx, ty, h) => { if (inb(tx, ty)) { const i = ty * W + tx; d.tiles[i] = 1; d.heights[i] = h; } };
  const style = (tx, ty, s) => { if (inb(tx, ty)) d.floorStyle[ty * W + tx] = s; };
  const glow = (tx, ty) => { if (inb(tx, ty) && d.tiles[ty * W + tx] === 1) d.tileType[ty * W + tx] = HOLLOWDEEP_GLOW; };
  const plank = (tx, ty, h) => { if (inb(tx, ty)) { const i = ty * W + tx; d.bridges[i] = h; } };

  // The descending ring TERRACES. Each band is a full annulus at a fixed height; adjacent
  // bands differ by 3 (a cliff you can DROP off but not step up — the ramps are the way
  // down for the reachability BFS, which never drops). VOID_R inward is left as tiles=0.
  const VOID_R = 6;
  const bands = [
    { r0: 23, r1: 29, h: 9 }, // A — the outer arrival terrace (spawn), highest
    { r0: 17, r1: 23, h: 6 }, // B
    { r0: 11, r1: 17, h: 3 }, // C
    { r0: VOID_R, r1: 11, h: 0 }, // D — the Gnarl's arena, ringing the abyss (lowest)
  ];
  const bandFloorStyle = [2, 3, 5, 7]; // dirt / stone / moss / ash — the deeper, the darker
  for (let ty = 1; ty < H - 1; ty++) {
    for (let tx = 1; tx < W - 1; tx++) {
      const r = Math.hypot(tx - cx, ty - cy);
      for (let b = 0; b < bands.length; b++) {
        const band = bands[b];
        if (r >= band.r0 && r < band.r1) { set(tx, ty, band.h); style(tx, ty, bandFloorStyle[b]); break; }
      }
    }
  }

  // The staggered descent RAMPS. Each carves a sloped wedge across one band boundary so
  // its floor blends flush into the terrace above (at r=Rb+3) and below (at r=Rb-3) — a
  // 0.5/tile grade (< STEP_MAX). Two ramps per boundary at opposite sides, rotated per
  // level so the descent SPIRALS round the pit (never one straight chute down).
  const angDiff = (a, b) => { let dth = a - b; while (dth > Math.PI) dth -= 2 * Math.PI; while (dth < -Math.PI) dth += 2 * Math.PI; return Math.abs(dth); };
  const ramp = (Rb, hO, hI, ac, aw) => {
    for (let ty = 1; ty < H - 1; ty++) {
      for (let tx = 1; tx < W - 1; tx++) {
        const r = Math.hypot(tx - cx, ty - cy);
        if (r < Rb - 3 || r > Rb + 3) continue;
        const a = Math.atan2(ty - cy, tx - cx);
        if (angDiff(a, ac) > aw) continue;
        const h = hO + (hI - hO) * ((Rb + 3 - r) / 6);
        const i = ty * W + tx;
        if (d.tiles[i] === 1) { d.heights[i] = h; d.tileType[i] = HOLLOWDEEP_GLOW; d.floorStyle[i] = 0; }
      }
    }
  };
  const AW = 0.30;
  ramp(23, 9, 6, 0.0, AW);           ramp(23, 9, 6, Math.PI, AW);            // A→B
  ramp(17, 6, 3, 2.09, AW);          ramp(17, 6, 3, 2.09 - Math.PI, AW);     // B→C (rotated ~120°)
  ramp(11, 3, 0, 4.19, AW);          ramp(11, 3, 0, 4.19 - Math.PI, AW);     // C→D (rotated ~240°)

  // Plank CATWALKS slung across the abyss (pathDeck vocabulary). A low span at the arena
  // floor (h=0) and a mid span at h=3 crossing it — an X of walkways over the void. Over
  // the void (r<VOID_R) they are planks (tiles=0 + bridge); where the h=3 span passes over
  // the arena ring they are walk-under DECKS (tiles=1 + bridge), so the pit stays visible
  // beneath. Both ends land on a real terrace, so the reachability BFS crosses them.
  for (let t = -13; t <= 13; t++) {          // low span along +X, h=0 across the void mouth
    const tx = cx + t;
    const r = Math.abs(t);
    if (r < VOID_R) for (let w = -1; w <= 1; w++) plank(tx, cy + w, 0);
  }
  for (let t = -15; t <= 15; t++) {          // high span along +Y, h=3 (deck over arena, plank over void)
    const ty = cy + t;
    const r = Math.abs(t);
    if (r < 15) for (let w = -1; w <= 1; w++) { const tx = cx + w; if (r >= 11) continue; plank(tx, ty, 3); }
  }

  // Rot-green glow veins ringing the pit rim (the arena's inner edge) — the descent's
  // deepest marker, pulsing under the Gnarl (world.js/zoneart give it the emissive breath).
  for (let a = 0; a < Math.PI * 2; a += 0.06) { glow(Math.round(cx + Math.cos(a) * 10.4), Math.round(cy + Math.sin(a) * 10.4)); }

  d.spawn = { tx: cx, ty: cy + 26 }; // arrive on the outer terrace (band A, h=9), south rim
  d.pois.boss = { tx: cx + 7, ty: cy + 4 }; // the Gnarl on the arena ring (band D, h=0); its onward-exit offset (−4,+4) lands on the same terrace
  d.pois.chasm = { cx, cy, r: VOID_R }; // the central void — world.js hangs the rot-green shaft here
  return d;
}

// ---------------------------------------------------------------------------
// W10-A WP-2 — RE-DRESS ROTHEART (amber / alive jewel-box).
//
// A POST-PROCESS DECORATOR that WRAPS generateRoots — it never edits the generator, so
// the base 'roots' zone (The Hollowed Roots, L8-13) stays byte-identical while ONLY the
// Rotheart gets the signature move: concentric growth-ring chamber floors (R3), a dark
// rot-scar stripe pointing at the Heart (R3), pulsing glow-moss veins radiating from the
// Heart (R2, glow + heartbeat wired in world.js/zoneart.js), fungal-shelf DECKS + walkable
// RAMPS with BARK climb columns (the missing verticality), and 3 see-through sightline
// APERTURES cut through the inner ring walls so the Heart is GLIMPSED from the mid rings
// (R1) — you navigate by the amber long before you reach the door.
//
// HZ-A DETERMINISM: this function uses ZERO randomness — it reads only fixed geometry
// (ring radii, compass angles, the center), so every shard regenerates it byte-identically.
// HZ-Reach: every deck carries a walkable ramp (the reachability BFS does NOT model climb
// latching, so a bark column can never be a deck's ONLY route); apertures + bark are all
// non-walkable, so they open sightlines / climb flavor WITHOUT creating or severing paths.
//
// THE APERTURE MECHANISM (grounded honestly): the engine has NO partial-height see-through
// wall and NO "transparent wall" tile — a wall is a full-height solid box, a floor is a low
// slab. So an aperture is a wall cell OPENED to floor GEOMETRY (hasFloorGeometry → true, it
// renders as a low sill instead of a 3.2-tall wall, opening the sightline) but painted with
// a NON-WALKABLE, NON-CLIMBABLE tile type ('rotsill'): isFloor → false, isClimbable → false.
// You SEE the amber Heart and its tall glow column through the slot; you cannot path or
// climb through it. This is the plan's documented fallback ("a normal gap with a sill that
// blocks walking but not sight"), realized with the shipped tileType walkability channel.
export function dressRotheart(d) {
  const { W, H } = d;
  const cx = W / 2, cy = H / 2;            // 35,35 — the Heart
  const rings = [11, 17, 23, 29];          // MUST mirror generateRoots' ring radii
  const idx = (tx, ty) => ty * W + tx;
  const inb = (tx, ty) => tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1;
  const hasFloor = (tx, ty) => inb(tx, ty) && d.tiles[idx(tx, ty)] === 1;

  // Per-zone paint channels — all optional/sparse (absent on the base 'roots' zone, so it
  // still serializes byte-identically). A ZONE-LOCAL tileTypes registry (not the editor
  // STARTER palette): glow-moss keeps its key so isEmissiveTile() lights it, but takes an
  // amber hex here so its base floor reads warm under the amber emissive glow slab.
  d.floorStyle = new Uint8Array(W * H);
  d.tileType = new Uint8Array(W * H);
  d.bridgeStyle = new Uint8Array(W * H);
  d.tileTypes = [
    { id: 1, key: 'glowmoss', label: '🌟 Heart vein',  walkable: true,  heightDelta: 0, materialId: 0, hex: 0x6a4a24 },
    { id: 2, key: 'bark',     label: '🌳 Bark climb',  walkable: false, heightDelta: 0, materialId: 0, hex: 0x6b4a2b, climbable: true },
    { id: 3, key: 'rotsill',  label: '🪟 Aperture sill', walkable: false, heightDelta: 0, materialId: 0, hex: 0x241810 },
  ];
  const GLOWMOSS = 1, BARK = 2, SILL = 3;
  // FLOOR_MATERIALS ids (shared/materials.js): 4 sand (light heartwood), 2 dirt (dark
  // heartwood), 7 ash (the rot-scar). Light/dark alternation = growth rings; ash = the wound.
  const RING_LIGHT = 4, RING_DARK = 2, SCAR = 7;

  // The 4 compass chambers on ring[2] (generateRoots places discs of radius 4 here).
  const chambers = [
    { cx: Math.round(cx + rings[2]), cy: Math.round(cy) },  // E (58,35)
    { cx: Math.round(cx), cy: Math.round(cy + rings[2]) },  // S (35,58)
    { cx: Math.round(cx - rings[2]), cy: Math.round(cy) },  // W (12,35)
    { cx: Math.round(cx), cy: Math.round(cy - rings[2]) },  // N (35,12)
  ];

  // --- R3: concentric growth-ring chamber floors (heartwood — alternating light/dark). ---
  for (const ch of chambers) {
    for (let ty = ch.cy - 4; ty <= ch.cy + 4; ty++) {
      for (let tx = ch.cx - 4; tx <= ch.cx + 4; tx++) {
        if (!hasFloor(tx, ty)) continue;
        const rr = Math.round(Math.hypot(tx - ch.cx, ty - ch.cy));
        if (rr > 4) continue;
        d.floorStyle[idx(tx, ty)] = (rr % 2 === 0) ? RING_LIGHT : RING_DARK;
      }
    }
  }

  // --- R3: ONE dark rot-scar stripe crossing the rings toward the Heart (the wound leads
  // inward). A ~2-wide radial of ash floor from the boss hollow out through the WEST chamber. ---
  const scarA = Math.PI; // due west — crosses ring0/ring1/the west growth-ring chamber/ring3
  const perp = scarA + Math.PI / 2;
  for (let r = 5; r <= 31; r += 0.5) {
    for (let w = -1; w <= 1; w += 0.5) {
      const px = Math.round(cx + Math.cos(scarA) * r + Math.cos(perp) * w);
      const py = Math.round(cy + Math.sin(scarA) * r + Math.sin(perp) * w);
      if (hasFloor(px, py)) d.floorStyle[idx(px, py)] = SCAR;
    }
  }

  // --- R2: pulsing glow-moss VEINS along the radial connectors to each compass chamber.
  // Painted on existing floor only (walkable — no reachability change); the emissive glow +
  // heartbeat radiation from the Heart are wired client-side (world.js / zoneart.js). The
  // scarred west radial is left DARK (skip SCAR cells) so 3 veins glow, 1 wound does not. ---
  for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    const pa = a + Math.PI / 2;
    for (let r = 6; r <= rings[2] + 4; r += 0.5) {
      for (let w = -0.5; w <= 0.5; w += 0.5) {
        const px = Math.round(cx + Math.cos(a) * r + Math.cos(pa) * w);
        const py = Math.round(cy + Math.sin(a) * r + Math.sin(pa) * w);
        if (hasFloor(px, py) && d.floorStyle[idx(px, py)] !== SCAR) d.tileType[idx(px, py)] = GLOWMOSS;
      }
    }
  }

  // --- Fungal-shelf DECKS + walkable RAMPS + BARK climb columns (the missing verticality)
  // at 2 chambers (E + S — NEITHER carries an exit/POI; N holds the Sunless Root door and
  // stays clear, spawn/return sit south of it). Every deck tile keeps its ground (walk-under)
  // and is reached by a 1-wide plank ramp climbing 0.5/tile (< STEP_MAX) — checkZoneReachable
  // proves it. The bark column is a SECOND, flavorful way up (climb), never a deck's only route. ---
  const L1 = 2.5;
  const deckTile = (tx, ty) => { if (hasFloor(tx, ty)) { d.bridges[idx(tx, ty)] = L1; d.bridgeStyle[idx(tx, ty)] = 5; } };
  const rampTile = (tx, ty, h) => { if (hasFloor(tx, ty)) { d.bridges[idx(tx, ty)] = h; d.bridgeStyle[idx(tx, ty)] = 5; } };
  const shelf = (ch, rampFromDy) => {
    // ramp climbs along +Y toward the chamber center from the chamber's far edge up to L1
    const rx = ch.cx;
    const y0 = ch.cy + rampFromDy * 4;         // start at the chamber rim
    const steps = Math.round(L1 / 0.5);        // 5 tiles: 0,0.5,1,1.5,2,2.5
    for (let i = 0; i <= steps; i++) rampTile(rx, y0 - rampFromDy * i, (i / steps) * L1);
    // the flat shelf sits just past the ramp top, at L1
    const dy0 = ch.cy + rampFromDy * (4 - steps) - rampFromDy; // one tile beyond the ramp top
    for (let j = 0; j < 3; j++) {
      const ty = dy0 - rampFromDy * j;
      for (let tx = ch.cx - 1; tx <= ch.cx + 1; tx++) deckTile(tx, ty);
    }
    // a BARK climb column on the shelf's flank: a second way up (latch + mantle onto the deck)
    const bx = ch.cx - 2, by = dy0;
    if (hasFloor(bx, by)) d.tileType[idx(bx, by)] = BARK;
  };
  shelf(chambers[0], -1); // E chamber: ramp climbs north (−Y) toward center, shelf beyond
  shelf(chambers[1], -1); // S chamber

  // --- R1: 3 see-through sightline APERTURES cut radially through the inner ring walls so
  // the Heart is GLIMPSED from the mid rings. Each cuts a slot of NON-WALKABLE sill cells
  // (see the mechanism note above) from just outside the boss hollow out through ring0/ring1;
  // existing ring-corridor floor on the radial is LEFT walkable (we only open wall cells).
  // Angles offset 45° from the compass spokes so the slots bite into wall, not down a spoke. ---
  const cutSightSlot = (A) => {
    for (let r = 5.5; r <= 16; r += 0.5) {
      const tx = Math.round(cx + Math.cos(A) * r), ty = Math.round(cy + Math.sin(A) * r);
      if (!inb(tx, ty)) continue;
      if (d.tiles[idx(tx, ty)] === 1) continue; // keep real floor (corridors/spokes) walkable
      d.tiles[idx(tx, ty)] = 1;                  // open the wall to floor GEOMETRY (a low sill)
      d.tileType[idx(tx, ty)] = SILL;            // …but non-walkable + non-climbable: window, not door
    }
  };
  cutSightSlot(Math.PI / 4);
  cutSightSlot(Math.PI / 4 + (Math.PI * 2) / 3);
  cutSightSlot(Math.PI / 4 + (Math.PI * 4) / 3);

  return d;
}

// ---------------------------------------------------------------------------
// W10-A WP-3 — SUNLESS ROOT re-dress (bioluminescent underworld).
//
// A DETERMINISTIC post-process decorator over generateRoots(seed), run ONLY for the
// 'sunlessroot' zone (one dispatch line in generateZone). generateRoots itself is never
// touched, so the base 'roots' zone and its live players stay byte-identical. Every art
// beat rides an EXISTING data channel that already round-trips at LEVEL_FORMAT v2 —
// floorStyle / bridgeStyle / tileType+tileTypes / bridges / props / pois — so this needs
// no format bump (it does ride the wave's shared-gen PROTO bump, noted at funnel landing).
//
// The signature moves (doc §WP-3 + the LEAD CREATIVE REVIEW R4/R6):
//   • a long CRYSTAL GALLERY — the west arc of ring[2] widened into a broad hall, stone
//     floor paint, glow-moss + crystal-prop COLONNADE PAIRS (rhythm, not scatter), bark
//     climb columns at the hall edge.
//   • a MIRROR LAKE across the east chamber — `water` tile-type footprint (flat cyan per
//     tile) with a `pois.pond` over it so the animated reflective surface reads as a
//     mirror; a rope-bridge (`bridgeStyle` 4) N–S span keeps BOTH BANKS reachable
//     (HZ-Reach — checkZoneReachable post-resolution must pass).
//   • the ONE warm SUNBEAM as a PLACE (R4): a small dead-end alcove OFF the critical path
//     (the ESE outer margin — never the depths far-exit, which sits due north), a single
//     living-green sapling prop in the beam, warm sand floor, and a `pois.sunbeam` the
//     renderer strikes with the zone's only warm knotholeShaft. The gold-mote override
//     inside the beam is the WP-1 `regions` mechanism (ZONE_ART.sunlessroot, world coords
//     locked to this fixed alcove tile).
//   • crystal light-shaft POIs (cool cyan/violet in the renderer), one of them ON the lake
//     center so the pond surface catches the beam (the look-down-from-the-bridge beat).
//
// The lake/gallery/alcove geometry is derived ONLY from the ring constants + the chamber
// centers — all seed-INDEPENDENT in generateRoots — so the dress is identical across every
// world seed and every shard (HZ-A determinism).
export function dressSunlessRoot(d) {
  const { W, H } = d;
  const cx = W / 2, cy = H / 2;    // 35,35 on the 70×70 roots grid
  const rings = [11, 17, 23, 29];  // MUST match generateRoots' ring radii

  // sparse typed-array channels (absent on the base zone → serialize byte-identically)
  if (!d.floorStyle) d.floorStyle = new Uint8Array(W * H);
  if (!d.bridgeStyle) d.bridgeStyle = new Uint8Array(W * H);
  if (!d.tileType) d.tileType = new Uint8Array(W * H);
  // Stable per-zone tile-type registry (ids local to the document). Copy the day-one defs
  // so server collision (isFloor/isClimbable) + client render read ONE vocabulary.
  const pick = (key) => STARTER_TILE_TYPES.find((t) => t.key === key);
  const T_WATER = 1, T_GLOW = 2, T_BARK = 3, T_TRUNK = 4;
  d.tileTypes = [
    { id: T_WATER, ...pick('water') },
    { id: T_GLOW, ...pick('glowmoss') },
    { id: T_BARK, ...pick('bark') },
    // fix/tree-collision — the foot of the two alcove saplings. Solid but not climbable: at 2.1
    // and 2.9 units of living green they are plants rather than trees to a squirrel, and a climb
    // column on one would rise higher than the sapling it grew from.
    { id: T_TRUNK, key: 'trunk', label: '🪵 Tree trunk', walkable: false, heightDelta: 0, materialId: 0, hex: 0x5a4028 },
  ];
  d.props = d.props || [];

  const inb = (tx, ty) => tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1;
  const ix = (tx, ty) => ty * W + tx;
  const setFloor = (tx, ty) => { if (inb(tx, ty)) d.tiles[ix(tx, ty)] = 1; };
  const paintStyle = (tx, ty, id) => { if (inb(tx, ty) && d.tiles[ix(tx, ty)] === 1) d.floorStyle[ix(tx, ty)] = id; };
  const paintType = (tx, ty, id) => { if (inb(tx, ty)) { d.tiles[ix(tx, ty)] = 1; d.tileType[ix(tx, ty)] = id; } };
  const disc = (ctx, cty, r, fn) => {
    for (let ty = Math.floor(cty - r); ty <= Math.ceil(cty + r); ty++)
      for (let tx = Math.floor(ctx - r); tx <= Math.ceil(ctx + r); tx++)
        if (Math.hypot(tx - ctx, ty - cty) <= r) fn(tx, ty);
  };

  // ── 3A · THE CRYSTAL GALLERY ───────────────────────────────────────────────────────
  // Widen the WEST arc of ring[2] into a long broad hall (base run is ±1.5 tiles → ±3.5),
  // and pave it with stone so the gallery reads as built, not carved.
  const gA0 = Math.PI * 0.70, gA1 = Math.PI * 1.30; // arc centered on due-west (π)
  for (let a = gA0; a <= gA1; a += 0.011) {
    for (let w = -3.5; w <= 3.5; w += 0.5) {
      const r = rings[2] + w;
      const tx = Math.round(cx + Math.cos(a) * r);
      const ty = Math.round(cy + Math.sin(a) * r);
      setFloor(tx, ty);
      paintStyle(tx, ty, 3); // FLOOR_MATERIALS id 3 = stone
    }
  }
  // COLONNADE PAIRS give the hall its rhythm: at regular angular stations, a matched pair
  // of glow-moss beds (inner + outer edge) each rooted by a cyan crystal prop.
  //
  // THE DECLUTTER PASS. The blind critic's whole memory of the Sunless Root — the zone §4.3
  // otherwise calls the best frame in the game — was "nine identical cones", and this loop is
  // where those cones come from: every one was `scale: 1.7`. A colonnade is a rhythm, and a
  // rhythm needs a beat you can hear; nine identical crystals at even angular spacing is a
  // metronome, which is the same defect as a row of equal props (§5.0 H4).
  //
  // So the COUNT does not move — `test/sunlessroot.mjs:158` pins these as inner+outer pairs at
  // an even count ≥ 8 and that pairing IS the rhythm — and the SCALE does. Each station's pair
  // stays matched (a pair with two different crystals is not a pair) and successive stations
  // walk a three-step cycle, 2.4 / 1.2 / 1.7, so no two neighbouring stations are the same
  // height and the hall reads as a colonnade receding rather than as one prop stamped nine
  // times. The cycle length (3) and the station count are coprime in every seed's arc, so the
  // pattern never lines up with itself.
  const COLONNADE_SCALES = [2.4, 1.2, 1.7];
  let propN = 1, station = 0;
  for (let a = gA0 + 0.06; a <= gA1 - 0.06; a += Math.PI * 0.075) {
    const cScale = COLONNADE_SCALES[station++ % COLONNADE_SCALES.length];
    for (const rr of [rings[2] - 3, rings[2] + 3]) { // inner + outer = the two colonnades
      const ptx = Math.round(cx + Math.cos(a) * rr);
      const pty = Math.round(cy + Math.sin(a) * rr);
      // a small plus of glow-moss at the column foot (emissive cyan in the renderer)
      paintType(ptx, pty, T_GLOW);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) paintType(ptx + dx, pty + dy, T_GLOW);
      // the crystal itself — a cyan shard rising from the moss
      d.props.push({ id: 'sr-crys-' + (propN++), kind: 'cone', tx: ptx, ty: pty, scale: cScale, rot: 0, color: 0x6fe0ff });
    }
  }
  // BARK climb columns at the hall's outer edge — free-standing scale-able pillars (a look
  // over the gallery), non-walkable so they never wall the walk down the centerline.
  for (const a of [gA0 + 0.16, Math.PI, gA1 - 0.16]) {
    paintType(Math.round(cx + Math.cos(a) * (rings[2] + 4)), Math.round(cy + Math.sin(a) * (rings[2] + 4)), T_BARK);
  }

  // ── 3A · THE MIRROR LAKE (east chamber) ────────────────────────────────────────────
  // Paint a `water` footprint across the east compass chamber. Per-tile water is FLAT
  // (HZ-Water) — the animated mirror surface comes from the pond POI aligned over it.
  const lakeCx = Math.round(cx + rings[2]); // 58
  const lakeCy = Math.round(cy);            // 35
  const lakeR = 4.5;
  disc(lakeCx, lakeCy, lakeR, (tx, ty) => paintType(tx, ty, T_WATER));
  d.pois.pond = { tx: lakeCx, ty: lakeCy, r: 5 }; // radius kept in sync with the footprint
  // Rope-bridge N–S span across the lake — the shipped reachability gate (HZ-Reach). Set
  // the deck ONLY on the actual water strip (tiles=1 + water = a PLANK, walkable on TOP
  // only) at h 0.5, within STEP_MAX of the h0 banks so a squirrel steps on from either
  // shore, crosses, and steps down — no dual-layer deck invariant to satisfy.
  const bh = 0.5;
  for (let ty = lakeCy - 6; ty <= lakeCy + 6; ty++) {
    for (let tx = lakeCx - 1; tx <= lakeCx + 1; tx++) { // a 3-wide span
      if (inb(tx, ty) && d.tileType[ix(tx, ty)] === T_WATER) {
        d.bridges[ix(tx, ty)] = bh;
        d.bridgeStyle[ix(tx, ty)] = 4; // STRUCT_MATERIALS id 4 = rope & plank
      }
    }
  }

  // ── 3C · CRYSTAL LIGHT-SHAFT POIs (renderer colors these cool cyan/violet) ──────────
  // One lands ON the lake center so the pond mirror catches the beam (R4 look-down beat);
  // the other two punctuate the gallery hall.
  d.pois.crystalShafts = [
    { tx: lakeCx, ty: lakeCy },
    { tx: Math.round(cx + Math.cos(Math.PI * 0.85) * rings[2]), ty: Math.round(cy + Math.sin(Math.PI * 0.85) * rings[2]) },
    { tx: Math.round(cx + Math.cos(Math.PI * 1.15) * rings[2]), ty: Math.round(cy + Math.sin(Math.PI * 1.15) * rings[2]) },
  ];

  // ── R4 · THE SUNBEAM ALCOVE — the one warm light, and now THE DOOR ──────────────────
  // A pocket carved OUTWARD from the outer ring (nothing lies beyond ring[3]) into the ESE
  // margin — far from the south spawn and never the due-north depths far-exit, so it is
  // FOUND, not passed. The center tile is FIXED so the ZONE_ART gold-mote region's world
  // coords stay locked to it.
  //
  // P13-2 WP-1A/1B — THE SURFACING. This was a dead end for three waves: the warmest, only
  // sunlit room in the darkest zone in the game, with the only living green in it, leading
  // nowhere. It is now the Rootstair mouth (the exit is pushed in generateZone's sunlessroot
  // branch, which runs AFTER this decorator so pois.sunbeam exists). The dressing follows the
  // promotion: a SECOND sapling on the approach tile so the door is framed by living green
  // rather than marked by one lone plant, and a wider ZONE_ART mote region (zoneart.js) so the
  // gold drifts across the whole pocket instead of pooling on the centre tile.
  const sbTx = 64, sbTy = 50;
  const sbA = Math.atan2(sbTy - cy, sbTx - cx);
  const rLink = rings[3] - 1;
  const steps = 14;
  for (let s = 0; s <= steps; s++) {
    const r = rLink + (33.5 - rLink) * (s / steps);
    disc(cx + Math.cos(sbA) * r, cy + Math.sin(sbA) * r, 1, setFloor); // the connecting spur
  }
  disc(sbTx, sbTy, 2, (tx, ty) => { setFloor(tx, ty); paintStyle(tx, ty, 4); }); // FLOOR_MATERIALS 4 = sand (warm, sun-touched)
  d.pois.sunbeam = { tx: sbTx, ty: sbTy };
  // The living green of the alcove — two saplings FLANKING the way in, so the mouth reads as a
  // threshold you step BETWEEN rather than a plant you stand next to.
  //
  // fix/tree-collision moved them off the line and onto its shoulders. They used to stand ON the
  // walk-in: one on the Rootstair tile itself and one on the tile you cross to reach it, and
  // since a prop carries no collision the only way through this door was to walk through a tree
  // (both measured at zero distance from the trunk axis). The stair tile must stay walkable — it
  // is the door, and the Boughmarket's exit arrives on it — so the trees move rather than the
  // door: one tile north-west and one tile south-west of the beam, a tile either side of the
  // open lane at (sbTx-1, sbTy). Their own tiles are painted T_TRUNK, so a squirrel now leans on
  // a sapling instead of standing inside it, and both stay inside the r = 2 sand pocket and in
  // the beam's light. The mouth is a gate you walk between, which is what the note above always
  // said it was.
  d.props.push({ id: 'sr-sapling', kind: 'tree', tx: sbTx - 1, ty: sbTy - 1, scale: 0.42, rot: 0, color: 0x6fd07a });
  d.props.push({ id: 'sr-sapling2', kind: 'tree', tx: sbTx - 1, ty: sbTy + 1, scale: 0.30, rot: 2, color: 0x8ada84 });
  for (const [ptx, pty] of [[sbTx - 1, sbTy - 1], [sbTx - 1, sbTy + 1]]) paintType(ptx, pty, T_TRUNK);

  return d;
}

export function generateDrey() {
  const d = blank(104, 104);
  const { W, H } = d;
  const cx = 52;
  const cy = 52;
  const R_SOUTH = 44; // the plaza radius south of centre; pois.plazaR publishes it to decor.js
  const R_NORTH = 46; // deeper to the north so the wood reaches under the Lookout Oak
  const L1 = 3.0;
  const L2 = 6.0;
  const L3 = 9.0;
  const L4 = 12.0;
  const T_BARK = 1;
  const ROPE = 4;        // STRUCT_MATERIALS id 4 = rope and plank
  const RISE_MAX = 0.5;  // sloped bridges rise 0.5 per tile, leaving 0.25 of STEP_MAX for the sag

  // Climbable bark, registered exactly as generateFirstHollow registers its column.
  d.bridgeStyle = new Uint8Array(W * H);
  d.tileType = new Uint8Array(W * H);
  d.tileTypes = [{ id: T_BARK, ...STARTER_TILE_TYPES.find((t) => t.key === 'bark') }];
  d.spawn = { tx: 66, ty: 58 };

  const ix = (tx, ty) => ty * W + tx;
  const inb = (tx, ty) => tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1;
  const key = (tx, ty) => `${tx},${ty}`;
  const setTile = (tx, ty, h = 0) => { if (inb(tx, ty)) { d.tiles[ix(tx, ty)] = 1; d.heights[ix(tx, ty)] = h; } };
  const authorFails = [];
  const fail = (m) => { authorFails.push(m); };

  // Provenance, so the anchoring sweep can tell a platform cell from a stair tread or a rope cell.
  const ropeCells = new Set();
  const rampCells = new Set();
  const platformOwner = new Map();

  const deckCell = (tx, ty, h, style = 0, who = '?') => {
    if (!inb(tx, ty)) return fail(`${who}: out of bounds ${tx},${ty}`);
    const i = ix(tx, ty);
    if (d.tileType[i] === T_BARK) return fail(`${who}: bridge over a trunk at ${tx},${ty}`);
    if (d.bridges[i] >= 0 && Math.abs(d.bridges[i] - h) > 0.01) return fail(`${who}: bridge overwrite at ${tx},${ty} ${d.bridges[i]} -> ${h}`);
    d.tiles[i] = 1; d.bridges[i] = h; d.bridgeStyle[i] = style;
  };
  const bark = (tx, ty, who = 'trunk') => {
    if (!inb(tx, ty)) return;
    const i = ix(tx, ty);
    if (d.bridges[i] >= 0) return fail(`${who}: trunk under a bridge at ${tx},${ty}`);
    d.tiles[i] = 1; d.heights[i] = 0; d.tileType[i] = T_BARK;
  };
  const solid = (tx, ty) => { if (!inb(tx, ty)) { return; } const i = ix(tx, ty); d.tiles[i] = 0; d.bridges[i] = -1; d.tileType[i] = 0; };
  // Solid props (collision): carve the ground tile under a prop so you cannot walk through the
  // mesh the client renders there. Ground level only; a prop under a bridge would lose its
  // collision to the deck above, so that is an author failure rather than a silent no-op.
  const blockProp = (tx, ty, who = 'prop') => {
    if (!inb(tx, ty)) return;
    const i = ix(tx, ty);
    if (d.bridges[i] >= 0) return fail(`${who}: blocked prop under a bridge at ${tx},${ty} (collision would be lost)`);
    if (d.tileType[i] === T_BARK) return fail(`${who}: prop on a trunk ${tx},${ty}`);
    d.tiles[i] = 0;
  };

  // --- 1. the ground: a flat forest floor (heights stay 0; the dressing pass makes it ferny) --
  for (let ty = 2; ty < H - 2; ty++) {
    for (let tx = 2; tx < W - 2; tx++) {
      const rad = ty > cy ? R_SOUTH : R_NORTH;
      if (Math.hypot(tx - cx, ty - cy) <= rad) setTile(tx, ty, 0);
    }
  }

  // --- 2. THE TREES, PLACED FIRST -------------------------------------------------------
  // Every tree is a solid footprint of 2 by 2 or larger, wrapped in a bark face (Chebyshev 1),
  // wrapped in its platform ring (Chebyshev 1 outside the face). Nothing else in the village
  // carries a walkway: if a cell is a platform it belongs to exactly one of these seven.
  const TREES = [];
  function registerTree(t) {
    // ring = the 8-neighbour shell of (footprint union face); by construction every ring cell
    // is within Chebyshev 1 of a footprint or face cell, which IS the anchoring rule.
    const body = new Set([...t.foot, ...t.face]);
    const ring = new Set();
    for (const k of body) {
      const [bx, by] = k.split(',').map(Number);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = bx + dx, ny = by + dy;
          if (!inb(nx, ny) || body.has(key(nx, ny))) continue;
          ring.add(key(nx, ny));
        }
      }
    }
    t.body = body; t.ring = ring;
    TREES.push(t);
    return t;
  }
  // The two great trunks: the shipped solid disc (radius 4) with a bark face out to 5.2.
  function greatTree(name, tcx, tcy, purpose, porchSkip = () => false) {
    const foot = new Set(), face = new Set(), skipped = [];
    for (let ty = tcy - 7; ty <= tcy + 7; ty++) {
      for (let tx = tcx - 7; tx <= tcx + 7; tx++) {
        if (!inb(tx, ty)) continue;
        const r = Math.hypot(tx - tcx, ty - tcy);
        if (r <= 4) { solid(tx, ty); foot.add(key(tx, ty)); }
        else if (r <= 5.2) {
          if (porchSkip(tx, ty)) { skipped.push([tx, ty]); continue; } // the ground door porch
          bark(tx, ty, name); face.add(key(tx, ty));
        }
      }
    }
    // The skipped porch cells stay plain floor but still belong to the trunk's body for ring shape.
    for (const [tx, ty] of skipped) foot.add(key(tx, ty));
    return registerTree({ name, kind: 'great', cx: tcx, cy: tcy, r: 4.5, purpose, foot, face, footW: 9, footH: 9, porch: skipped });
  }
  // A thick tree: a solid w by h footprint ringed by a bark face, ringed by its platform.
  function thickTree(name, x0, y0, w, h, purpose) {
    const foot = new Set(), face = new Set();
    for (let ty = y0; ty < y0 + h; ty++) for (let tx = x0; tx < x0 + w; tx++) { solid(tx, ty); foot.add(key(tx, ty)); }
    for (let ty = y0 - 1; ty <= y0 + h; ty++) {
      for (let tx = x0 - 1; tx <= x0 + w; tx++) {
        if (foot.has(key(tx, ty))) continue;
        bark(tx, ty, name); face.add(key(tx, ty));
      }
    }
    if (w < 2 || h < 2) fail(`${name}: footprint ${w}x${h} is smaller than 2 by 2`);
    return registerTree({ name, kind: 'thick', cx: x0 + (w - 1) / 2, cy: y0 + (h - 1) / 2, r: Math.max(w, h) / 2 + 0.5, purpose, foot, face, footW: w, footH: h, x0, y0, w, h });
  }

  const OAK = greatTree('The Great Oak', cx, cy, 'civic', (tx, ty) => tx === cx && ty === cy + 5);
  const LOOKOUT = greatTree('The Lookout Oak', 33, 49, 'the watch');
  const CRAFT = thickTree('The Crafting Tree', 61, 39, 3, 3, 'craft');
  const MARKET = thickTree('The Market Tree', 39, 62, 3, 3, 'commerce');
  const WELCOME = thickTree('The Welcome Tree', 61, 62, 2, 2, 'the welcome');
  const ROOTS = thickTree('The Roots Tree', 71, 45, 2, 2, 'the roots');
  const GATE = thickTree('The Gate Tree', 53, 69, 2, 2, 'the gate');

  // --- 3. the platform rings that hug them ----------------------------------------------
  const q5 = (h) => Math.round(h * 2) / 2;
  const angle = (tcx, tcy, tx, ty) => { let a = Math.atan2(tx - tcx, -(ty - tcy)) * 180 / Math.PI; if (a < 0) a += 360; return a; }; // 0 = north, clockwise
  const platforms = [];
  function ringArc(tree, label, heightFn, pick = () => true) {
    let n = 0; const heights = new Set();
    for (const k of tree.ring) {
      const [tx, ty] = k.split(',').map(Number);
      if (!pick(tx, ty)) continue;
      const h = heightFn(tx, ty);
      deckCell(tx, ty, h, 0, `${tree.name} / ${label}`);
      platformOwner.set(k, tree.name); heights.add(h); n++;
    }
    platforms.push({ tree: tree.name, label, cells: n, heights: [...heights].sort((a, b) => a - b) });
    return n;
  }
  const ringHeightAt = (tx, ty) => d.bridges[ix(tx, ty)];

  // THE GREAT OAK: one spiral walkway, three tiers.
  //   20..60 deg  (NE):     flat 6, the door landing, `Up into the Oak`
  //   60..200 deg (E, S):   rises 6 to 9
  //  200..240 deg (SW):     flat 9, the Bough Hall landing and the Founding Bell
  //  240..330 deg (W, NW):  rises 9 to 12
  //  330..20 deg  (N):      flat 12, the crow's nest
  const oakH = (tx, ty) => {
    const a = angle(cx, cy, tx, ty);
    if (a >= 20 && a < 60) return L2;
    if (a >= 60 && a < 200) return q5(L2 + (a - 60) / 140 * (L3 - L2));
    if (a >= 200 && a < 240) return L3;
    if (a >= 240 && a < 330) return q5(L3 + (a - 240) / 90 * (L4 - L3));
    return L4;
  };
  ringArc(OAK, 'the spiral walkway (6 to 12)', oakH);

  // THE LOOKOUT OAK: the Crown, flat 9, rising through the west into the perch at 12.
  const crownH = (tx, ty) => {
    const a = angle(LOOKOUT.cx, LOOKOUT.cy, tx, ty);
    if (a >= 250 && a < 330) return q5(L3 + (a - 250) / 80 * (L4 - L3));
    if (a >= 330) return L4;
    return L3;
  };
  ringArc(LOOKOUT, 'the Crown (9) and the perch (12)', crownH);

  // THE CRAFTING TREE: south arc at 6 (the smithy), north arc at 9 (the lofts); the two mid
  // cells on the flanks stay unauthored so the arcs are separate platforms, as a cell holds
  // exactly one bridge height.
  ringArc(CRAFT, 'the smithy arc (6)', () => L2, (tx, ty) => ty >= CRAFT.cy + 1);
  ringArc(CRAFT, 'the lofts arc (9)', () => L3, (tx, ty) => ty <= CRAFT.cy - 1);
  // THE MARKET TREE: south arc at 3 (the stalls), north arc at 6 (the bank).
  ringArc(MARKET, 'the stall arc (3)', () => L1, (tx, ty) => ty >= MARKET.cy + 1);
  ringArc(MARKET, 'the bank arc (6)', () => L2, (tx, ty) => ty <= MARKET.cy - 1);
  // The three 2 by 2 trees carry one full ring each.
  ringArc(WELCOME, "Sorrel's roost ring (3)", () => L1);
  ringArc(ROOTS, 'the Watch ring (6)', () => L2);
  ringArc(GATE, "Rill's post ring (3)", () => L1);

  // --- 4. the five plank staircases (the shipped plankRamp geometry, verbatim) -----------
  const stairs = [];
  function plankRamp(name, x, y, dx, dy, fromH, toH) {
    const steps = Math.max(1, Math.round(Math.abs(toH - fromH) / 0.5));
    for (let i = 0; i <= steps; i++) {
      const h = fromH + (i / steps) * (toH - fromH);
      const a = [x + dx * i, y + dy * i];
      const b = [x + dx * i + (dy !== 0 ? 1 : 0), y + dy * i + (dx !== 0 ? 1 : 0)];
      for (const [tx, ty] of [a, b]) { deckCell(tx, ty, h, 0, name); rampCells.add(key(tx, ty)); }
    }
    stairs.push({ name, from: [x, y, fromH], to: [x + dx * steps, y + dy * steps, toH], cells: 2 * (steps + 1) });
  }
  plankRamp('S1 floor to the Welcome ring', 71, 62, -1, 0, 0, L1);
  plankRamp('S2 floor to the Market stall arc', 39, 73, 0, -1, 0, L1);
  plankRamp('S3 the stall arc up to the bank arc', 35, 66, 0, -1, L1, L2);
  plankRamp('S4 floor to the Crafting smithy arc', 64, 56, 0, -1, 0, L2);
  plankRamp('S5 the smithy arc up to the lofts arc', 57, 43, 0, -1, L2, L3);

  // --- 5. the rope bridges: only where the grove puts two rings 3 to 8 cells apart -------
  const ropes = [];
  function ropeBridge(name, legs, h0, h1) {
    const cells = [];
    for (const [x0, y0, x1, y1] of legs) {
      const dx = Math.sign(x1 - x0), dy = Math.sign(y1 - y0);
      const n = Math.abs(x1 - x0) + Math.abs(y1 - y0) + 1;
      for (let i = 0; i < n; i++) cells.push([x0 + dx * i, y0 + dy * i]);
    }
    const n = cells.length;
    if (n < 3 || n > 8) fail(`${name}: ${n} cells (must be 3..8)`);
    const rise = (h1 - h0) / (n - 1);
    if (Math.abs(rise) > RISE_MAX + 1e-9) fail(`${name}: rise ${rise.toFixed(2)} per tile above ${RISE_MAX}`);
    // Sag budget: what STEP_MAX leaves after the slope, spent on a half sine whose max slope
    // is sag * pi / (n - 1), so the rails read as a rope and the walker still clears the step.
    const sagRoom = Math.max(0, STEP_MAX - Math.abs(rise) - 0.05) * (n - 1) / Math.PI;
    const sag = Math.min(1.0, n * 0.08, sagRoom);
    let maxStep = 0, prev = null;
    cells.forEach(([tx, ty], i) => {
      const t = i / (n - 1);
      const hh = Math.round((h0 + (h1 - h0) * t - sag * Math.sin(Math.PI * t)) * 100) / 100;
      deckCell(tx, ty, hh, ROPE, name); ropeCells.add(key(tx, ty));
      if (prev !== null) maxStep = Math.max(maxStep, Math.abs(hh - prev));
      prev = hh;
    });
    if (maxStep > STEP_MAX) fail(`${name}: step ${maxStep} above STEP_MAX`);
    // Both ends must land beside a platform cell of the height they claim.
    const endOk = (tx, ty, h) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
      const k = key(tx + dx, ty + dy);
      return platformOwner.has(k) && Math.abs(d.bridges[ix(tx + dx, ty + dy)] - h) <= STEP_MAX + 1e-9;
    });
    if (!endOk(cells[0][0], cells[0][1], h0)) fail(`${name}: head ${cells[0]} does not meet a platform at ${h0}`);
    if (!endOk(cells[n - 1][0], cells[n - 1][1], h1)) fail(`${name}: tail ${cells[n - 1]} does not meet a platform at ${h1}`);
    ropes.push({ name, cells: n, h0, h1, risePerTile: +Math.abs(rise).toFixed(3), sag: +sag.toFixed(2), maxStep: +maxStep.toFixed(3), from: cells[0], to: cells[n - 1], layerChange: h0 !== h1 });
  }
  ropeBridge('B1 the Oak west arc to the Crown', [[40, 49, 46, 49]], L3, ringHeightAt(47, 49));
  ropeBridge('B2 the Oak door landing to the smithy arc', [[57, 47, 57, 44], [58, 44, 59, 44]], L2, L2);
  ropeBridge('B3 the smithy arc to the Watch ring', [[66, 42, 68, 42], [68, 43, 68, 43]], L2, L2);
  ropeBridge('B4 the lofts arc down to the Watch ring', [[66, 38, 69, 38], [69, 39, 69, 42]], L3, L2);
  ropeBridge('B5 the Bough Hall down to the bank arc', [[46, 56, 44, 56], [44, 57, 44, 60]], L3, L2);
  ropeBridge('B6 the Crown down to the bank arc', [[37, 55, 37, 59], [38, 59, 39, 59]], L3, L2);
  ropeBridge("B7 the stall arc to Rill's post", [[44, 66, 50, 66], [50, 67, 50, 67]], L1, L1);
  ropeBridge("B8 Rill's post to Sorrel's roost", [[56, 66, 59, 66]], L1, L1);

  // --- 6. huts: 1 by 2 or 1 by 3 strips on a ring, with their backs to the bark ----------
  // Huts are decor (client side, no collision), so the ring cells under them stay walkable
  // and the ring is walked THROUGH the hut. That is deliberate: a solid strip would cut
  // several rings in half. See the plan's R13.
  const huts = [];
  function hut(name, tx, ty, w, axis, roof = 'pitched') {
    const cells = [];
    for (let i = 0; i < w; i++) cells.push(axis === 'x' ? [tx + i, ty] : [tx, ty + i]);
    for (const [hx, hy] of cells) {
      if (!platformOwner.has(key(hx, hy))) fail(`hut ${name}: cell ${hx},${hy} is not a platform cell`);
    }
    const h = d.bridges[ix(tx, ty)];
    huts.push({ name, tx, ty, w, axis, h, roof, cells });
    return huts[huts.length - 1];
  }
  hut('The Bough Hall', 48, 57, 2, 'x');       // the Oak's 9 arc, beside the Founding Bell
  hut("The crow's nest", 52, 46, 2, 'x');      // the Oak's 12 arc
  hut("Nibbles' bank", 40, 60, 3, 'x');        // the Market bank arc at 6
  hut("Maple's goods", 38, 66, 2, 'x');        // the Market stall arc at 3
  hut("Pemberton's stall", 41, 66, 2, 'x');    // the Market stall arc at 3
  hut("Hazel's smithy", 60, 43, 3, 'x');       // the Crafting smithy arc at 6
  hut('The crafting lofts', 61, 37, 3, 'x');   // the Crafting lofts arc at 9
  hut("Sorrel's roost", 61, 60, 2, 'x');       // the Welcome ring at 3
  hut('The Watch post', 70, 43, 3, 'x');       // the Roots ring at 6
  hut("Rill's post", 53, 72, 3, 'x');          // the Gate ring at 3

  // --- 7. POIs, doors, market, strollers -------------------------------------------------
  d.pois.npcs = {
    sprig: { tx: 65, ty: 58 },        // the greeter one tile west of the spawn, the Welcome Tree behind him
    captain: { tx: 70, ty: 61 },      // Sqwarrior Captain (#43) on the lawn south-east of the spawn
    maple: { tx: 39, ty: 66 },        // her hut's doorway on the Market stall arc (3)
    hazel: { tx: 61, ty: 43 },        // her hut's doorway on the Crafting smithy arc (6)
    nibbles: { tx: 41, ty: 60 },      // his hut's doorway on the Market bank arc (6)
    merchant: { tx: 42, ty: 66 },     // Pemberton's stall hut on the Market stall arc (3)
    pip: { tx: 36, ty: 69 },          // market townsfolk, on the floor by the stalls
    nutmeg: { tx: 35, ty: 67 },       // market townsfolk, on the floor by the stalls
    // The Drey Watch (#3) and the LIVING DREY strollers ride one substrate: `path` is a closed
    // loop of tile waypoints, `dwell` the pause in seconds at each post, and the three optional
    // fields below are clamped at spawn (server/zones.js).
    //   speed       : u/s, band [0.8, 2.2]. Distinct per walker so no two laps stay in step.
    //   wander      : the +-u lateral drift per leg. THIS NUMBER IS NOT FREE TO PICK, it has to
    //                 fit inside the loop's own measured corridor, and test/patrolpaths.mjs both
    //                 prints the corridor and ASSERTS that 0.45 + wander stays collision-clean.
    //                 Cobb's stall lane is 0.90u, the tightest gap any walker threads in town.
    //   dwellJitter : +-fraction on each stop, overriding the 0.3 default.
    // Seven fat trunks are easier to walk around than the old slab town's stilts, and every
    // loop below is re-measured by test/patrolpaths.mjs at the real 0.15u/tick step. Moving one
    // waypoint without re-running that test is how a townsfolk ends up inside a market stall.
    bramble: {
      tx: 52, ty: 64, dwell: 3, speed: 1.45, wander: 0.4, // corridor 1.05u, a box around the Oak
      path: [{ tx: 52, ty: 64 }, { tx: 64, ty: 52 }, { tx: 52, ty: 40 }, { tx: 40, ty: 52 }],
    },
    thistle: {
      tx: 46, ty: 66, dwell: 2.5, speed: 1.6, wander: 0.4, // corridor 1.20u, the south front under the low road
      path: [{ tx: 46, ty: 66 }, { tx: 57, ty: 66 }, { tx: 57, ty: 76 }, { tx: 46, ty: 76 }],
    },
    cobb: {
      tx: 33, ty: 58, dwell: 3, speed: 1.35, wander: 0.4, dwellJitter: 0.4, // corridor 0.90u, the stall lane
      path: [{ tx: 33, ty: 58 }, { tx: 45, ty: 58 }, { tx: 45, ty: 70 }, { tx: 33, ty: 70 }],
    },
    rill: {
      tx: 54, ty: 77, dwell: 3, speed: 1.8, wander: 0.4, // corridor 1.20u. A courier who is always late is the point.
      path: [{ tx: 54, ty: 77 }, { tx: 57, ty: 74 }, { tx: 57, ty: 62 }, { tx: 50, ty: 62 }, { tx: 50, ty: 74 }], // x 57: clear of the Welcome Oak's bark (slice)
    },
    sorrel: {
      tx: 66, ty: 55, dwell: 5, speed: 1.1, wander: 0.6, dwellJitter: 0.5,
      path: [{ tx: 66, ty: 55 }, { tx: 69, ty: 55 }, { tx: 69, ty: 60 }, { tx: 66, ty: 60 }],
    },
  };
  d.pois.stations = {
    tinker: { tx: 60, ty: 37 },      // the Crafting lofts arc (9), west of the lofts hut
    nutsmith: { tx: 64, ty: 37 },    // the Crafting lofts arc (9), east of the lofts hut
    mirror: { tx: 68, ty: 58 },
    noticeboard: { tx: 62, ty: 57 }, // the arrival lawn, four tiles west of the spawn
    bell: { tx: 47, ty: 56 },        // the Oak's Bough Hall arc (9), the Founding Bell is civic
    lookout: { tx: 33, ty: 55 },     // the Crown's south arc (9), the Drey Almanac
    carve: { tx: 61, ty: 58 },       // beside the board, carve a mark
    shrine: { tx: 63, ty: 55 },      // the arrival lawn's north end, clear of the climb tree's crown at (61.5,62.5)
  };
  d.pois.trunk = { cx, cy, r: 4.5 };
  d.pois.trunk2 = { cx: LOOKOUT.cx, cy: LOOKOUT.cy, r: 4.5 };
  // The seven climbable trunks as AREA anchors, each carrying its own footprint size so the
  // client draws a body of the right thickness rather than guessing one off a single cell.
  // The two `great` records already have bodies from pois.trunk / pois.trunk2.
  d.pois.climbTrees = TREES.map((t) => ({
    cx: t.cx, cy: t.cy, r: t.r, w: t.footW, h: t.footH, great: t.kind === 'great' || undefined,
    top: Math.max(...[...t.ring].map((k) => d.bridges[ix(...k.split(',').map(Number))]).filter((v) => v >= 0)),
  }));
  d.pois.huts = huts.map((h) => ({ tx: h.tx, ty: h.ty, w: h.w, axis: h.axis, h: h.h, roof: h.roof }));
  // Lantern strings run trunk top to trunk top along the lines the bridges take. Keyed without
  // tx/ty on purpose, so the on-foot POI walker ignores them.
  d.pois.lanternStrings = [
    { ax: 52, ay: 52, ah: 18, bx: 33, by: 49, bh: 16 },
    { ax: 52, ay: 52, ah: 18, bx: 62, by: 40, bh: 13 },
    { ax: 52, ay: 52, ah: 18, bx: 40, by: 63, bh: 10 },
    { ax: 62, ay: 40, ah: 13, bx: 71.5, by: 45.5, bh: 10 },
    { ax: 40, ay: 63, ah: 10, bx: 53.5, by: 69.5, bh: 7 },
    { ax: 53.5, ay: 69.5, ah: 7, bx: 61.5, by: 62.5, bh: 7 },
    { ax: 33, ay: 49, ah: 16, bx: 40, by: 63, bh: 10 },
  ];
  d.pois.plazaR = R_SOUTH; // decor.js scales the framing ring and the bush spiral off this
  blockProp(d.pois.stations.shrine.tx, d.pois.stations.shrine.ty, 'shrine');

  // The ground market under the Market Tree: a well, awning stalls and benches. Defined here
  // in tiles so the client renders them AND the solid ones get collision.
  d.pois.market = {
    well: { tx: 37, ty: 68 },
    stalls: [
      { tx: 34, ty: 61, awning: 0 },
      { tx: 34, ty: 68, awning: 1 },
      { tx: 38, ty: 69, awning: 2 },
    ],
    benches: [{ tx: 43, ty: 68 }, { tx: 44, ty: 62 }],
  };
  blockProp(d.pois.market.well.tx, d.pois.market.well.ty, 'well');
  for (const s of d.pois.market.stalls) blockProp(s.tx, s.ty, 'stall');

  // The wood: grove props on two rings, sparse, clear of every platform ring, stair end,
  // bridge end, door, spawn and loop post, so a shade tree never blocks a route or a walker.
  const groveTrees = [];
  const near = (tx, ty, x, y, r) => Math.hypot(tx - x, ty - y) < r;
  const keepOut = [];
  for (const t of TREES) for (const k of t.ring) { const [rx, ry] = k.split(',').map(Number); keepOut.push([rx, ry]); }
  for (const s of stairs) keepOut.push([s.from[0], s.from[1]], [s.to[0], s.to[1]]);
  for (const r of ropes) keepOut.push(r.from, r.to);
  for (const n of Object.values(d.pois.npcs)) { keepOut.push([n.tx, n.ty]); for (const w of n.path || []) keepOut.push([w.tx, w.ty]); }
  keepOut.push([66, 58], [72, 49], [54, 78], [cx, cy + 5]);   // the spawn, the hatch, the meadow gate, the Oak door
  for (const [rad, n] of [[28, 6], [35, 6]]) {
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + (rad === 35 ? Math.PI / n : 0);
      const tx = Math.round(cx + Math.sin(a) * rad), ty = Math.round(cy - Math.cos(a) * rad);
      if (!inb(tx, ty) || d.tiles[ix(tx, ty)] !== 1 || d.bridges[ix(tx, ty)] >= 0 || d.tileType[ix(tx, ty)]) continue;
      if (keepOut.some(([kx, ky]) => near(tx, ty, kx, ky, 4))) continue;
      groveTrees.push({ tx, ty });
    }
  }
  d.pois.groveTrees = groveTrees;
  for (const t of d.pois.groveTrees) blockProp(t.tx, t.ty, 'grove');

  d.pois.cellarHatch = { tx: 72, ty: 49 };
  d.exits.push({ tx: 72, ty: 49, to: 'cellar', label: 'The old cellar hatch', toElev: 0, flagGate: 'cellarFound' });
  d.pois.meadowGate = { tx: 54, ty: 78 }; // the south front, below the Gate Tree and still south of the hatch
  d.exits.push({ tx: 54, ty: 78, to: 'meadow', label: 'The Sunlit Meadow', toElev: 0 });
  // The door at the foot of the Great Oak's south face, into the Heart of the Oak. This is the
  // one bark cell the trunk skips, so it is entered from the floor under the spiral overhead.
  d.pois.oakdoor = { tx: cx, ty: cy + 5 };
  d.exits.push({ tx: cx, ty: cy + 5, to: 'oakheart', label: 'Into the Great Oak', toElev: 0 });
  // A second, upper knothole on the Oak's north-east face, on the spiral's flat 6 arc. Drops
  // you onto the Heart's gallery, so you can climb out the top.
  d.pois.oakdoorUp = { tx: 56, ty: 47 };
  d.exits.push({ tx: 56, ty: 47, to: 'oakheart', label: 'Up into the Oak', elev: L2, toTile: { tx: 18, ty: 9 }, toElev: 6 });
  // THE LOOKOUT OAK's door sits in a CARVED porch: the Crown cells around it lose their ground
  // (walkable on top, nothing underneath) exactly as the shipped porch did, so the door reads
  // as a cut in the trunk and can never be triggered from the floor below.
  d.pois.oakdoor2 = { tx: 37, ty: 53 };
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const i = ix(37 + dx, 53 + dy);
      if (d.bridges[i] === L3 && platformOwner.has(key(37 + dx, 53 + dy))) d.tiles[i] = 0;
    }
  }
  d.exits.push({ tx: 37, ty: 53, to: 'roost', label: 'Into the Lookout Oak' });
  // A second way in and out high on the perch at 12: drop into the Roost's gallery, so you can
  // enter at the Crown and climb out the very top, or the other way round.
  d.pois.roostdoorUp = { tx: 31, ty: 43 };
  d.exits.push({ tx: 31, ty: 43, to: 'roost', label: 'Down the Lookout Oak', elev: L4, toTile: { tx: 13, ty: 8 }, toElev: 3 });

  // --- 7C · THE FOREST CANOPY, and the limbs a squirrel walks out on --------------------
  // The owner: the town should read as a VILLAGE INSIDE A FOREST rather than as seven trunks
  // alone on a lawn, with "branches a squirrel can walk out on and leap from". Everything below
  // is the PLACEMENT half of the two kinds PR #180 landed and no level had yet declared:
  // `pois.canopyTrees` (the render contract lives in public/js/decor.js beside canopyTreeShape)
  // and the walkable bough, which is a run of bridge cells wearing bridgeStyle 255 (the contract
  // is in public/js/world.js beside boughLayout). Neither file is touched here. This is the lane
  // those two contracts were written for, and it authors nothing they do not already define.
  //
  // WHAT A CANOPY TREE COSTS THE LEVEL. decor.js leaves the FOOTPRINT to the placing lane and
  // guarantees only that a tree stands on solid non-walkable ground. The rule is here, and it is
  // NOT `hypot(dx, dy) <= r` over cell centres. A bole is round, a tile is square, and what a
  // body square reaches is a tile's CORNER, not its centre: the cell two east and two north of a
  // 2.4-tile trunk has its centre 2.83 tiles out and its nearest corner 2.12 tiles out, so a
  // centre-radius footprint leaves a squirrel standing well inside the bark. That is measured,
  // not argued: scripts/tree-collision-audit.mjs reported exactly two walk-through canopy trees
  // when this lane painted by centres, at 0.51 and 0.63 world units of penetration against its
  // 0.25 graze tolerance.
  //
  // So the footprint is painted by the corner the body can reach. A cell is inside the trunk
  // when its NEAREST CORNER lies within r + CANOPY_GRAZE tiles of the trunk's axis, which is
  // the audit's own question asked in the level's own units, and it holds at every radius the
  // contract allows instead of at the one the margin was tuned on. CANOPY_GRAZE is the slack:
  // 0.15 of a tile, i.e. 0.30 world units, comfortably over the audit's 0.25 graze tolerance
  // and still small enough that the first free cell outside the paint stays within
  // BOUGH_ATTACH_MAX of the bark, which is what lets a limb spring OUT of a trunk instead of
  // floating beside it.
  const CANOPY_GRAZE = 0.15;
  const canopyTrees = [];
  const boughCells = new Set();
  const boughs = [];
  {
    const rnd = mulberry32(0x0d2e9a17);   // fixed: the Drey is an authored zone, so its wood is too
    const BOUGH_STYLE_ID = 255;
    const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    // THE TOWN'S WALKWAY, DILATED BY TWO. A canopy tree keeps two clear tiles from every cell of
    // the walkway: a six-unit bole rising through a deck is the one mistake this kind can make
    // that no clamp in decor.js can undo. The mask is UPDATED as boughs are authored, so a later
    // tree keeps its distance from the limbs as well as from the town.
    const nearDeck = new Uint8Array(W * H);
    const markDeck = (tx, ty) => {
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (Math.hypot(dx, dy) <= 2 && inb(tx + dx, ty + dy)) nearDeck[ix(tx + dx, ty + dy)] = 1;
    };
    for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) if (d.bridges[ix(tx, ty)] >= 0) markDeck(tx, ty);
    // EVERY TILE THE TOWN'S FUNCTION LIVES ON, three tiles of keep-out each: the spawn, every
    // exit, every NPC post, every station, the market, the hatch and the doors. The same rule
    // plantStands keeps for the same reason — a tree in front of a quest giver is the one way
    // scenery breaks a game.
    const guard = [[d.spawn.tx, d.spawn.ty], ...d.exits.map((e) => [e.tx, e.ty])];
    (function walkPois(n, depth) {
      if (!n || typeof n !== 'object' || depth > 5) return;
      if (Array.isArray(n)) { for (const v of n) walkPois(v, depth + 1); return; }
      if (Number.isFinite(n.tx) && Number.isFinite(n.ty)) guard.push([n.tx, n.ty]);
      for (const k of Object.keys(n)) walkPois(n[k], depth + 1);
    })(d.pois, 0);
    for (let k = 0; k < 3; k++) guard.push([62 + k, 69]);   // the three training dummies (server/zones.js)
    // THE STROLLER LANES. test/patrolpaths.mjs walks all five loops at the real 0.15 u/tick step
    // and measures the corridor each one threads; Cobb's stall lane is the tightest in town at
    // 0.90 units. A trunk that closes a leg does not fail reachability, because the walker is not
    // the player, so the legs are kept clear HERE — by the SEGMENT, not by the waypoint.
    const legs = [];
    for (const n of Object.values(d.pois.npcs)) {
      const pth = n.path || [];
      for (let i = 0; i < pth.length; i++) { const a = pth[i], b = pth[(i + 1) % pth.length]; legs.push([a.tx, a.ty, b.tx, b.ty]); }
    }
    const segDist = (px, py, x0, y0, x1, y1) => {
      const vx = x1 - x0, vy = y1 - y0;
      const L2 = vx * vx + vy * vy;
      const t = L2 ? Math.max(0, Math.min(1, ((px - x0) * vx + (py - y0) * vy) / L2)) : 0;
      return Math.hypot(px - (x0 + vx * t), py - (y0 + vy * t));
    };
    // A footprint cell has to be plain, unclaimed forest floor, and far enough inside the plaza
    // rim that a trunk cannot seal a pocket of lawn against the edge of the world.
    const freeCell = (tx, ty) => inb(tx, ty) && d.tiles[ix(tx, ty)] === 1 && d.bridges[ix(tx, ty)] < 0
      && !d.tileType[ix(tx, ty)] && !nearDeck[ix(tx, ty)]
      && Math.hypot(tx - cx, ty - cy) <= (ty > cy ? R_SOUTH : R_NORTH) - 4;
    const cornerDist = (dx, dy) => Math.hypot(Math.max(0, Math.abs(dx) - 0.5), Math.max(0, Math.abs(dy) - 0.5));
    const footOf = (tx, ty, r) => {
      const out = [];
      const k = Math.ceil(r + CANOPY_GRAZE) + 1;
      for (let dy = -k; dy <= k; dy++) for (let dx = -k; dx <= k; dx++) if (cornerDist(dx, dy) <= r + CANOPY_GRAZE) out.push([tx + dx, ty + dy]);
      return out;
    };
    // The first cell along an axis whose nearest corner is OUTSIDE the paint: where a limb's
    // butt cell goes, and the closest a bough can be laid to this trunk.
    const firstFree = (r) => Math.floor(r + CANOPY_GRAZE + 0.5) + 1;
    const fits = (tx, ty, r, gap = 2) => {
      const foot = footOf(tx, ty, r);
      for (const [fx, fy] of foot) {
        if (!freeCell(fx, fy)) return null;
        for (const [gx, gy] of guard) if (Math.hypot(fx - gx, fy - gy) <= 3) return null;
        for (const [x0, y0, x1, y1] of legs) if (segDist(fx, fy, x0, y0, x1, y1) < 2) return null;
        for (const p of (d.props || [])) if (Math.max(Math.abs(p.tx - fx), Math.abs(p.ty - fy)) <= 1) return null;
      }
      // A GROVE, NOT AN ORCHARD: bark keeps two tiles of open ground from bark, which is also
      // what stops a pair of trunks pinching a lane shut between them.
      for (const t of canopyTrees) if (Math.hypot(tx - t.tx, ty - t.ty) < r + t.r + 2 * CANOPY_GRAZE + gap) return null;
      return foot;
    };
    // A tree is painted the moment it is accepted, so every later candidate is asked against the
    // grid as it now stands. BARK is solid AND climbable, which is what lets a squirrel go up a
    // canopy trunk and step onto its limb; decor.js's canopyCovers keeps climbTrunkClusters from
    // drawing a second, thinner tree inside this one, so the bark costs no extra geometry.
    const plant = (tx, ty, r, h, climb, gap) => {
      const foot = fits(tx, ty, r, gap);
      if (!foot) return null;
      const t = { tx, ty, r, h, climb, foot };
      for (const [fx, fy] of foot) { if (climb) bark(fx, fy, 'canopy'); else solid(fx, fy); }
      canopyTrees.push(t);
      return t;
    };

    // ── THE WALKABLE BOUGHS ─────────────────────────────────────────────────────────────
    // A bough is not a new collision system and not a mesh: it is a short run of cells on the
    // bridge layer, so walking out along it, the climb column mantling onto it, leaping off it,
    // checkZoneReachable and the step rule all come free, and world.js draws it as a tapered
    // bark limb with a leaf tuft on the end.
    //
    // THE RULE THAT CANNOT BE BENT: a bough cell is a deck cell like any other, so the WALKER
    // has to reach every one of them. checkZoneReachable's BFS knows nothing about climbing
    // (shared/reachability.js, the climbOnly note) and test/zones.js asserts that every Drey
    // deck tile is walkable above and below. So each run is laid with one cell orthogonally
    // beside a platform ring cell at exactly that ring's height: step off the ring onto the
    // limb, walk out, and the stairs that got you to the ring are still the safe way up. The
    // climb up the canopy trunk is the fast way to the same limb, never the only way.
    //
    // THE ARCH. A limb leaves the bark, lifts half a unit, then falls half a unit per tile —
    // the town's own convention and well inside STEP_MAX (0.75). The profile is RELATIVE and
    // the whole run is slid vertically until the contact cell lands exactly on its ring, so
    // the join is a step of zero and the walker is never asked to be generous.
    const boughProfile = (n) => {
      const p = [0];
      if (n > 1) p.push(0.5);
      for (let i = 2; i < n; i++) p.push(p[i - 1] - 0.5);
      return p;
    };
    const deckBefore = Float32Array.from(d.bridges);
    const boughFree = (tx, ty) => inb(tx, ty) && d.tiles[ix(tx, ty)] === 1 && d.bridges[ix(tx, ty)] < 0
      && !d.tileType[ix(tx, ty)] && !(d.props || []).some((p) => p.tx === tx && p.ty === ty)
      && Math.hypot(tx - cx, ty - cy) <= (ty > cy ? R_SOUTH : R_NORTH) - 3;
    // Two limbs that share an edge merge into one FORKED component, which boughLayout draws
    // untapered and tuftless (its documented degrade), so runs keep a cell between them.
    const boughClear = (tx, ty) => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (boughCells.has(key(tx + dx, ty + dy))) return false;
      return true;
    };
    const ringAt = (tx, ty) => (inb(tx, ty) ? deckBefore[ix(tx, ty)] : -1);
    // THE LIMB TREES, placed BACKWARD from the walkway they serve. Dart-throwing a wood and then
    // hoping a trunk landed within a limb's reach of a ring is how you get nine limbs that go
    // nowhere; this picks the ring cell and the lane FIRST and then stands a thick tree at the
    // far end of it, so every limb is a route by construction.
    const boughSites = [];
    for (const tree of TREES) {
      for (const k of tree.ring) {
        const [rx, ry] = k.split(',').map(Number);
        const hR = ringAt(rx, ry);
        if (hR < 2.5) continue;                                     // a limb at 0 is a kerb
        for (const [dx, dy] of DIRS) {
          // outward only: the lane has to leave the trunk, not cross it
          if ((rx - tree.cx) * dx + (ry - tree.cy) * dy <= 0) continue;
          boughSites.push({ tree: tree.name, rx, ry, hR, dx, dy });
        }
      }
    }
    // Deterministic, and spread around the town rather than clustered on whichever trunk is
    // swept first: the sites are shuffled by the same fixed stream everything else here uses.
    for (let i = boughSites.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [boughSites[i], boughSites[j]] = [boughSites[j], boughSites[i]]; }
    // WHICH LIMBS ARE THE FUN ONES. A limb whose far end (the end at the trunk, where a
    // squirrel arrives by climbing) sits a leap and not a step from ANOTHER ring is the route
    // the town is worth learning: walk out, judge it, and jump. The stairs and the ring the
    // limb is joined to stay the safe way round, so nothing here is ever the only way. Sites
    // that offer one are taken FIRST, up to three of them, and the rest of the limbs are laid
    // wherever the wood has room.
    const LEAP_NEAR = 2.5, LEAP_FAR = 5.0, LEAP_RISE = 3.5;
    const leapFrom = (tx, ty, h, skip) => {
      let best = null;
      for (let ty2 = ty - 6; ty2 <= ty + 6; ty2++) {
        for (let tx2 = tx - 6; tx2 <= tx + 6; tx2++) {
          if (tx2 === skip[0] && ty2 === skip[1]) continue;
          const hh = ringAt(tx2, ty2);
          if (hh < 0 || Math.abs(hh - h) > LEAP_RISE) continue;
          const dd = Math.hypot(tx2 - tx, ty2 - ty);
          if (dd < LEAP_NEAR || dd > LEAP_FAR) continue;
          if (!best || dd < best.d) best = { d: dd, tx: tx2, ty: ty2, h: hh };
        }
      }
      return best;
    };
    const tryBough = (s2, wantLeap) => {
      for (let n = 7; n >= 2; n--) {
        // THE LIMB TREE'S THICKNESS IS NOT FREE. A bough is ROOTED only when its butt cell
        // lies within BOUGH_ATTACH_MAX (3.0 units) of the BARK, and the bark is the bole
        // decor.js actually draws at that height — a tapered cylinder, so the higher the limb
        // the thinner the trunk is where it leaves. Painting the footprint out to the corner
        // rule puts the butt cell at `firstFree(r)` tiles, and that number steps up a whole
        // tile at r = 2.35: a 3.0-tile trunk holds its limb FOUR tiles out and cannot reach it,
        // while a 2.3-tile trunk holds it three tiles out and roots comfortably. So the limb
        // trees are the big-but-not-biggest ones, and the grove's true giants below carry no
        // limb (they are climbable all the same). Measured through boughLayout, every run this
        // lane authors comes back rooted.
        for (const r of (rnd() < 0.5 ? [2.3, 2.2, 2.25] : [2.25, 2.3, 2.2])) {
          const k0 = firstFree(r);                                  // the first cell outside the bark
          const cells = [];
          let bad = false;
          for (let i = 0; i < n; i++) {
            const tx = s2.rx + s2.dx * (n - i), ty = s2.ry + s2.dy * (n - i);
            if (!boughFree(tx, ty) || !boughClear(tx, ty)) { bad = true; break; }
            cells.push([tx, ty]);
          }
          if (bad) continue;
          const prof = boughProfile(n);
          const base = s2.hR - prof[n - 1];
          const hs = prof.map((p) => Math.round((base + p) * 100) / 100);
          if (Math.min(...hs) < 2.5) continue;
          // A limb joins the network ONCE, at its own contact cell. A second deck within a step
          // of any other cell of the run is a walkway this limb should have stayed clear of, and
          // it would put an unplanned seam into the step audit.
          let clash = false;
          cells.forEach(([tx, ty], i) => {
            for (const [ax, ay] of DIRS) {
              const hh = ringAt(tx + ax, ty + ay);
              if (hh < 0) continue;
              const dh = Math.abs(hh - hs[i]);
              if (dh < 1e-9) continue;                              // a join at the same height is a way on, not a seam
              if (dh <= STEP_MAX) clash = true;
            }
          });
          if (clash) continue;
          const leap = leapFrom(cells[0][0], cells[0][1], hs[0], [s2.rx, s2.ry]);
          if (wantLeap && !leap) continue;
          // …and it is TALL, for the same reason: the bole THINS with height, so a limb
          // leaving a short trunk high up leaves it near its thin end and floats there. The
          // trunk is sized off the limb rather than the other way round — at least two and a
          // half times the height the butt sits at — and a site that cannot be served inside
          // the contract's 26-unit ceiling is skipped rather than served badly. Measured
          // through public/js/world.js boughLayout, every run this lane authors comes back
          // rooted, with 2.1 to 2.9 units of the 3.0 allowance spent.
          const h = Math.min(26, Math.max(9, Math.round(Math.max(...hs) / 0.34 + rnd() * 2)));
          if (Math.max(...hs) > h * 0.42) continue;
          // The trunk stands DEAD ON the lane. Nudging it a tile sideways to find room was
          // tried and measured: it puts the butt cell 3.16 tiles from the axis instead of 3.00,
          // and boughLayout then reported gap 3.03 against BOUGH_ATTACH_MAX 3.0 — an unrooted
          // limb, drawn in plain bark with no taper and no tuft. A site the wood has no room
          // for is skipped instead.
          const t = plant(s2.rx + s2.dx * (n + k0), s2.ry + s2.dy * (n + k0), r, h, true, 1);
          if (!t) continue;
          cells.forEach(([tx, ty], i) => {
            deckCell(tx, ty, hs[i], BOUGH_STYLE_ID, `bough off ${t.tx},${t.ty}`);
            boughCells.add(key(tx, ty));
            markDeck(tx, ty);
          });
          boughs.push({ tree: t, from: [s2.rx, s2.ry], dir: [s2.dx, s2.dy], n, cells, hs, hR: s2.hR, host: s2.tree, leap });
          return true;
        }
      }
      return false;
    };
    const BOUGH_TARGET = 9, LEAP_TARGET = 3, PER_HOST = 3;
    const hostCount = new Map();
    const takeSite = (s2, wantLeap) => {
      if ((hostCount.get(s2.tree) || 0) >= PER_HOST) return;
      if (tryBough(s2, wantLeap)) hostCount.set(s2.tree, (hostCount.get(s2.tree) || 0) + 1);
    };
    for (const s2 of boughSites) { if (boughs.length >= LEAP_TARGET) break; takeSite(s2, true); }
    for (const s2 of boughSites) { if (boughs.length >= BOUGH_TARGET) break; takeSite(s2, false); }
    // ── THE REST OF THE WOOD ────────────────────────────────────────────────────────────
    // Darts, not a ring and not a grid: thrown into the gaps between and around the seven
    // functional trunks and taken in the order they land, BIGGEST FIRST so the thick trees get
    // the open ground while there is still open ground to have (taken in a single pass they lose
    // every gap to a sapling that got there first, and the wood comes out uniformly medium).
    // Height leans on thickness by half its span with a wide band of noise on top, because a
    // wood's thickest trees are usually its tallest and two independent draws read as a table.
    const TARGET = 26;
    for (const [rLo, rHi, cap] of [[2.6, 3.0, 11], [1.9, 2.5, 16], [1.35, 1.9, 21], [1.0, 1.5, TARGET]]) {
      for (let attempt = 0; attempt < 900 && canopyTrees.length < Math.min(cap, TARGET); attempt++) {
        const a = rnd() * Math.PI * 2;
        const rad = 11 + Math.sqrt(rnd()) * 29;
        const tx = Math.round(cx + Math.cos(a) * rad), ty = Math.round(cy + Math.sin(a) * rad);
        const r = Math.round((rLo + (rHi - rLo) * rnd()) * 20) / 20;
        const h = Math.min(26, Math.max(9, Math.round(9 + (r - 1) * 3.0 + rnd() ** 1.5 * 15)));
        plant(tx, ty, r, h, r >= 2.8);   // the wood's giants are climbable bark; a 1.2-tile sapling with a climb column on it is a pole
      }
    }
    d.pois.canopyTrees = canopyTrees.map((t) => ({ tx: t.tx, ty: t.ty, r: t.r, h: t.h }));

    if (typeof process !== 'undefined' && process.env && process.env.DREY_AUTHOR_CHECK) {
      const warnC = (m) => console.warn('[drey canopy] ' + m);
      const rs = canopyTrees.map((t) => t.r), hsAll = canopyTrees.map((t) => t.h);
      warnC(`canopy trees ${canopyTrees.length} (climbable bark ${canopyTrees.filter((t) => t.climb).length}), r ${Math.min(...rs).toFixed(2)}..${Math.max(...rs).toFixed(2)}, h ${Math.min(...hsAll)}..${Math.max(...hsAll)}, ${canopyTrees.reduce((a, t) => a + t.foot.length, 0)} footprint cells`);
      for (const b of boughs) warnC(`bough ${b.n} cells off the canopy trunk at ${b.tree.tx},${b.tree.ty} (r ${b.tree.r}) meeting ${b.host} at ${b.from} height ${b.hR}: ${b.hs.join('/')}${b.leap ? ` — LEAP from its trunk end to ${b.leap.tx},${b.leap.ty} at ${b.leap.h}, ${(b.leap.d * 2).toFixed(1)} units across and ${(b.leap.h - b.hs[0]).toFixed(1)} up` : ''}`);
      warnC(`boughs ${boughs.length}, ${boughCells.size} cells`);
    }
  }

  // --- 7D · THE DRESSING SAPLINGS, PLANTED BY THE LEVEL ---------------------------------
  // fix/tree-collision phase 3, and the same mechanism phase 2 used for the Meadow, the Glade,
  // the Bramblewood and the Warren. The Drey's forty-one dressing saplings were the last stand
  // of trees in the game whose positions lived inside the client: decor.js's scatter hashes
  // them out of the tile grid at render time, so making a tile solid did not ground such a tree,
  // it MOVED it. The level owns them now — props on tiles plantStands paints non-walkable in the
  // same breath, drawn by the same builder with the same colours and the same size range the
  // dressing row used, so the zone looks as it did and a squirrel can lean on a sapling instead
  // of standing in one.
  //
  // It runs LAST, after the canopy: plantStands re-asks the grid for every stand it takes, so
  // the wood above has already claimed its ground and a sapling can only land in what is left.
  // `clear` 4 is the Meadow's, and the simple-point test it runs on every candidate is what
  // makes it safe to block a tile at all.
  plantStands(d, mulberry32(0x5a91d0e7), { count: 41, kind: 'sapling', color: 0x4a3524, color2: 0x4e7c34, scale: [1.2, 2.2], clear: 4, tag: 'ds' });

  // --- 8. the author checks -------------------------------------------------------------
  // The per-cell guards above cost nothing and always record. The whole-grid ANCHORING SWEEP
  // is the check this revision exists for, and it is the one that cannot be satisfied by
  // accident: every bridge-layer cell that is not a stair tread and not a rope cell must lie
  // within Chebyshev 1 of the footprint or bark face of EXACTLY ONE tree. A future hand edit
  // that slides a walkway one tile off its trunk fails it by coordinate. Reporting and the
  // sweep run under DREY_AUTHOR_CHECK so the bake and the test suite pay nothing for them;
  // test/dreygeometry.mjs pins the same invariant on the baked file in CI.
  if (typeof process !== 'undefined' && process.env && process.env.DREY_AUTHOR_CHECK) {
    let platformCells = 0, orphan = 0, shared = 0;
    for (let ty = 0; ty < H; ty++) {
      for (let tx = 0; tx < W; tx++) {
        const k = key(tx, ty);
        if (d.bridges[ix(tx, ty)] < 0) continue;
        if (ropeCells.has(k) || rampCells.has(k) || boughCells.has(k)) continue;   // a limb is not a platform
        platformCells++;
        let owners = 0;
        for (const t of TREES) {
          let hugs = false;
          for (let dy = -1; dy <= 1 && !hugs; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nk = key(tx + dx, ty + dy);
              if (t.foot.has(nk) || t.face.has(nk)) { hugs = true; break; }
            }
          }
          if (hugs) owners++;
        }
        if (owners === 0) { orphan++; fail(`anchoring: orphan platform cell ${tx},${ty}`); }
        else if (owners > 1) { shared++; fail(`anchoring: platform cell ${tx},${ty} hugs ${owners} trunks`); }
      }
    }
    const violations = orphan + shared;
    const warn = (m) => console.warn('[drey author check] ' + m);
    for (const t of TREES) {
      const hs = [...t.ring].map((k) => d.bridges[ix(...k.split(',').map(Number))]).filter((v) => v >= 0);
      const arcs = platforms.filter((p) => p.tree === t.name).map((p) => `${p.label} ${p.cells}`).join(', ');
      warn(`${t.name}: ${t.footW}x${t.footH} footprint at (${t.cx},${t.cy}), face ${t.face.size}, ring ${hs.length} cells, heights ${[...new Set(hs)].sort((a, b) => a - b).join('/')} [${t.purpose}] arcs: ${arcs}`);
    }
    warn(`anchoring: ${platformCells} platform cells, ${violations} violations (${orphan} orphan, ${shared} shared), hugging share ${(100 * (platformCells - violations) / platformCells).toFixed(1)} percent`);
    for (const r of ropes) warn(`${r.name}: ${r.h0} to ${r.h1}, ${r.cells} cells, rise/tile ${r.risePerTile}, sag ${r.sag}, max step ${r.maxStep}`);
    warn(`trees ${TREES.length}, rope bridges ${ropes.length} (${ropes.filter((r) => r.layerChange).length} change layer, longest ${Math.max(...ropes.map((r) => r.cells))}, mean ${(ropes.reduce((a, r) => a + r.cells, 0) / ropes.length).toFixed(2)}, worst step ${Math.max(...ropes.map((r) => r.maxStep)).toFixed(3)} against STEP_MAX ${STEP_MAX}), huts ${huts.length}, plank runs ${stairs.length} plus the two spirals, grove props ${groveTrees.length}`);
    for (const m of authorFails) warn('FAIL: ' + m);
    warn(authorFails.length ? `${authorFails.length} AUTHOR FAILURES` : 'all author checks pass');
  }

  return d;
}

// ---------------------------------------------------------------------------
// Generator: roost (inside the Lookout Oak). The stargazers' hollow: see THE ROOMS INSIDE THE TREES below.
// ---------------------------------------------------------------------------
export function generateRoost() {
  const { d, P } = hollowTree({ name: 'look', at: 9, doors: [
    { deg: 45, h: 0, out: { tx: 38, ty: 53 }, label: 'Out to the round walk' },
    { deg: 257, h: 3, r: 9.2, stand: 6, out: { tx: 31, ty: 43 }, label: 'Out to the high perch' },
  ], ways: (P) => [
    { id: 'up1', k: 'stair', inside: true, p: P.round(7.6, 348, 293, 0.3, 2.9) },
    { id: 'door', k: 'deck', inside: true, hole: 4.6, arc: [228, 293], p: [P(0, 0, 3, 9.4)] },
    { id: 'up2', k: 'stair', inside: true, p: P.round(7.6, 229, 183, 3.2, 5.9) },
    { id: 'stars', k: 'deck', inside: true, hole: 4.4, arc: [122, 183], p: [P(0, 0, 6, 9.4)] },
    // a perch: a bough that grew inward, out over the hollow
    { id: 'perch', k: 'limb', bare: true, a: 'join', z: 'tip', p: [P(150, 5, 6, 1.4), P(140, 3, 6.2, 1.2), P(80, 1.6, 6.5, 1.1), P(20, 3.4, 7, 1.5)] },
  ] });
  d.pois.perch = P.tile(100, 7);
  d.props = [{ id: 'rmast', kind: 'lmPerch', ...d.pois.perch, elev: 0, rot: 0.6, scale: 1, color: 0x6f4c28, color2: 0xc4d8e8 }];   // the lookout's mast
  d.pois.telescope = { ...P.tile(150, 7), elev: 6 };
  d.pois.stations = { vista: { ...P.tile(150, 7), elev: 6 } };  // on the star ledge, at its great window
  return d;
}

// ---------------------------------------------------------------------------
// Generator: boughmarket — THE BOUGHMARKET (Second-Town Phase 1). The endgame
// artisan hub, a high-canopy market town branching off the Elderwood's Roothold
// (elderwood1). Full-service like the Drey, but for masters: the three master
// craft trainers (Master Forager/Tinkerer/Nutsmith — kind:'craft' + master:true
// stations), a bank branch, a master provisioner shop, a quest board, a vista
// periscope, and the Guildmaster who runs the Master's Introduction. Reached only
// once you've climbed to the Elderwood — and, since P13-2 WP-1, the town every
// player on the spine walks through: the Rootstair surfaces here out of the
// Sunless Root, and the Roothold gate is the way onward.
//
// The PLAZA stays deliberately FLAT (a single open disc at h=0, one solid central
// canopy trunk) so every NPC/station is trivially reachable and the zone passes
// checkZoneReachable without deck/ramp gymnastics — a robust, simple hub in the
// mold of generateDrey's plaza, minus the suspended woodwork. THE ROOTSTAIR DOES
// NOT BREAK THAT INVARIANT: it is carved into fresh map rows SOUTH of the disc
// (which is why H grew 60 → 70), and only its top two rows clip the disc's
// southern lip. Nothing that was flat was raised, and nothing a townsperson uses
// changed height. See the WP-1C block below for the step arithmetic.
// ---------------------------------------------------------------------------
export function generateBoughmarket() {
  // H is 70, not the plaza's 60: rows 54-68 are the Rootstair's ramp + sunken arrival
  // pit. Sinking the arrival BELOW the town (rather than raising the town above the
  // arrival) is what keeps the plaza a single flat disc.
  const W = 60, H = 70;
  const d = blank(W, H);
  const cx = 30, cy = 30;
  const PLAZA_R = 23;   // open market plaza radius
  const TRUNK_R = 3.5;  // the solid central canopy-tree trunk (walk around it)

  const setFloor = (tx, ty) => {
    if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1) { d.tiles[ty * W + tx] = 1; d.heights[ty * W + tx] = 0; }
  };
  // Carve the open plaza disc (ground, h=0), leaving the central trunk solid.
  for (let ty = 1; ty < H - 1; ty++) {
    for (let tx = 1; tx < W - 1; tx++) {
      const r = Math.hypot(tx - cx, ty - cy);
      if (r <= PLAZA_R && r > TRUNK_R) setFloor(tx, ty);
    }
  }

  // ── P13-2 WP-1C · THE ROOTSTAIR — the arrival, sunk BELOW the town ──────────────────
  // You surface out of the Sunless Root into a pit 4.5 units under the market floor and
  // WALK UP into the lantern light. Sinking the arrival (never raising the plaza) is the
  // whole trick: the flat-disc invariant above still holds for every tile a townsperson
  // stands on, so reachability stays trivially provable (HZ-Ramp).
  //
  // The arithmetic, because STEP_MAX (0.75) is the thing that breaks silently:
  //   plaza rim  ty 51, h  0.0   ← last flat tile (r = hypot(1,21) = 21.0 ≤ PLAZA_R)
  //   ramp       ty 52..60, h -0.5 … -4.5   ← 0.5 per tile, 9 tiles, every Δ = 0.5 ✓
  //   pit        ty 61..67, h -4.5          ← flush with the ramp foot, Δ = 0 ✓
  // Only ty 52-53 of the ramp clip the disc; their east/west plaza neighbours sit at h 0
  // against h -0.5 (Δ 0.5 ✓ — you can step off the rim onto the stair anywhere along it,
  // which is what makes the mouth read as a cut in the rim rather than a hole).
  const STAIR_X = [cx - 1, cx + 1];   // 3 tiles wide
  const RAMP_TY = [52, 60];           // 9 tiles, 0.5/tile
  const PIT_TY = [61, 67];
  const ARRIVE_H = -4.5;
  const setAt = (tx, ty, h) => {
    if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1) { d.tiles[ty * W + tx] = 1; d.heights[ty * W + tx] = h; }
  };
  for (let ty = RAMP_TY[0]; ty <= RAMP_TY[1]; ty++) {
    for (let tx = STAIR_X[0]; tx <= STAIR_X[1]; tx++) setAt(tx, ty, -0.5 * (ty - (RAMP_TY[0] - 1)));
  }
  for (let ty = PIT_TY[0]; ty <= PIT_TY[1]; ty++) {
    for (let tx = cx - 5; tx <= cx + 5; tx++) setAt(tx, ty, ARRIVE_H);
  }

  d.spawn = { tx: cx, ty: cy + 17 }; // arrive on the south plaza, by the Roothold gate

  // POIs — the whole town/NPC/craft/bank stack, placed on the open plaza (all r<PLAZA_R,
  // all r>TRUNK_R, so each sits on reachable ground clear of the trunk).
  d.pois.npcs = {
    guildmaster: { tx: cx, ty: cy - 9 },      // north — runs the Master's Introduction
    filbert: { tx: cx - 9, ty: cy + 1 },      // west — the bank branch
    wick: { tx: cx + 9, ty: cy + 1 },         // east — the master provisioner shop
    linden: { tx: cx - 13, ty: cy + 9 },      // canopy townsfolk (flavor)
    marrow: { tx: cx + 13, ty: cy + 9 },      // canopy townsfolk (flavor)
  };
  d.pois.stations = {
    mastertinker: { tx: cx - 6, ty: cy - 7 },   // the master crafting lofts (north)
    masternutsmith: { tx: cx + 6, ty: cy - 7 },
    masterforage: { tx: cx - 12, ty: cy - 3 },  // the master forager's stall (west)
    noticeboard: { tx: cx + 12, ty: cy + 5 },   // the quest board (east)
    vista: { tx: cx - 12, ty: cy + 5 },         // a periscope to survey the realm + fast-travel out
  };
  d.pois.trunk = { cx, cy, r: TRUNK_R + 1 }; // world.js hangs the central canopy tree here

  // A little market dressing (data the client may render; harmless verbatim pois otherwise).
  d.pois.market = {
    well: { tx: cx, ty: cy + 8 },
    // Two tiles wide each ('s'/'n' fronts run east from tx, 'e'/'w' fronts run south from ty), the street up from
    // the gate first, then a ring: a stall at the back of every trader and master, and four that only sell.
    stalls: [
      { tx: cx - 4, ty: cy + 10, awning: 1, face: 'e', goods: 'fruit', flag: true }, { tx: cx + 4, ty: cy + 10, awning: 0, face: 'w', goods: 'cloth', flag: true },
      { tx: cx - 4, ty: cy + 13, awning: 2, face: 'e', goods: 'pots', flag: 'street' }, { tx: cx + 4, ty: cy + 13, awning: 3, face: 'w', goods: 'bakes', flag: 'street' },
      { tx: cx - 11, ty: cy, awning: 4, face: 'e', goods: 'nuts', flag: true, rug: true }, { tx: cx + 11, ty: cy, awning: 1, face: 'w', goods: 'fruit', flag: true, rug: true },
      { tx: cx - 7, ty: cy - 9, awning: 2, face: 's', goods: 'lamps', flag: true }, { tx: cx + 6, ty: cy - 9, awning: 0, face: 's', goods: 'nuts', flag: true },
      { tx: cx - 1, ty: cy - 12, awning: 3, face: 's', goods: 'cloth', flag: true, rug: true }, { tx: cx - 15, ty: cy - 4, awning: 0, face: 'e', goods: 'fruit' },
      { tx: cx + 14, ty: cy - 5, awning: 5, face: 'w', goods: 'pots' }, { tx: cx - 16, ty: cy + 8, awning: 5, face: 'e', goods: 'lamps' },
      { tx: cx + 16, ty: cy + 8, awning: 2, face: 'w', goods: 'bakes' }, { tx: cx - 13, ty: cy - 11, awning: 1, face: 's', goods: 'pots' },
      { tx: cx + 12, ty: cy - 11, awning: 4, face: 's', goods: 'fruit' },
    ],
    benches: [{ tx: cx + 15, ty: cy }, { tx: cx, ty: cy + 13 }],
  };
  // A stall is solid: its two tiles keep their drawn floor and nobody walks on them (the Glade's tree-trunk rule).
  d.tileType = new Uint8Array(W * H);
  d.tileTypes = [{ id: 1, key: 'stall', label: '🛖 Market stall', walkable: false, heightDelta: 0, materialId: 0, hex: 0x5a4028 }];
  for (const s of d.pois.market.stalls) for (let k = 0; k < 2; k++) {
    const along = s.face === 's' || s.face === 'n';
    d.tileType[(s.ty + (along ? 0 : k)) * W + s.tx + (along ? k : 0)] = 1;
  }

  // ── THE TWO DOORS ───────────────────────────────────────────────────────────────────
  // P13-2 WP-1D. The Boughmarket stopped being a leaf: it has a way IN from below and a way
  // ON from above, and the labels have to say which is which. The Roothold used to be
  // "down" from here (the town hung sideways off its apron); after the reroute the market
  // is the low end of the climb and the Roothold is the first tier above it, so the arrow
  // flips. Getting this wrong is worse than a typo — the label is the only signage in the
  // room, and a town on a spine that mislabels its own exits sends players back downhill.
  // P13-2 WP-3D: this door used to open straight onto the Roothold. The Summit Hold is spliced
  // in between now, so the destination, the label and the POI name all move together — a market
  // that still signposts "the Roothold" one door before a town nobody mentioned is worse than a
  // typo, because the sign is the only wayfinding in the room.
  d.pois.rootway = { tx: cx, ty: cy + 20 };
  d.exits.push({
    tx: cx, ty: cy + 20, to: 'summithold', label: 'Out along the Rootway to the Summit Hold ↑',
    toTile: { tx: 35, ty: 53 }, toElev: 0,
  });
  d.pois.rootstair = { tx: cx, ty: 65 }; // the stair mouth at the bottom of the sunken pit
  d.exits.push({
    tx: cx, ty: 65, to: 'sunlessroot', label: 'Down the Rootstair to the Sunless Root ↓',
    elev: ARRIVE_H, toTile: { tx: 64, ty: 50 }, toElev: 0, // back into the Sunbeam Alcove
  });
  return d;
}

// ---------------------------------------------------------------------------
// Generator: summithold (P13-2 WP-3B — THE SUMMIT HOLD, town three)
//
// A town whose only service is a VIEW. Everything mechanical here is a copy of the
// Boughmarket's shipped template (seed-independent, flat-plaza, station/NPC POIs); the
// design work is restraint and one piece of geometry.
//
// THE TRUNK IS A WALL, NOT A DISC. Five zones hang a bole on `pois.trunk` (a cylinder you
// walk AROUND), and a cylinder — however large — reads as a pillar, because a pillar has a
// far side. The Summit Hold instead leaves the entire north band (`ty < WALL_TY`) UNCARVED,
// so the town's north edge IS bark, and publishes `pois.worldtree` — a bole whose CENTRE is
// off the map (cy -85, r 120) so its near surface passes through that edge and its curvature
// is subliminal. Phase 3's renderer reads that key; until then it rides as inert data on the
// verbatim `pois` deep clone (levelformat.js), which is why Phase 3 costs no PROTO bump.
//
// THE ROOTS ARE TERRAIN, NOT PROPS (HZ-RootTerrain — the plan's named top risk). Six buttress
// roots fan south out of that wall as walkable ridges, and the town sits BETWEEN them. Walking
// *in* the roots is a far stronger scale cue than looking at them, but a raised ridge in an
// open plaza is exactly how a zone strands a station: the plaza is h 0, a ridge crown is h 8,
// and 8 is eleven times STEP_MAX.
//
// The construction makes that impossible BY SHAPE rather than by a ramp bolted on afterwards:
// every root is its OWN ramp. Each descends exactly 0.5 per row (< STEP_MAX = 0.75) going
// south, from its crown against the bark to h 0 where it melts into the plaza — so the whole
// ridge is one continuous 4-connected walk from the plaza floor to the crown, and there is no
// tile on it that is not on that walk. Three consequences worth stating, because each is a way
// this could have gone wrong:
//   • Heights are exact multiples of 0.5 (crowns are, and the decrement is), so no rounding
//     ever produces a 0.76 step that fails silently on one row out of forty.
//   • Roots SLANT (they fan), and the band centre may shift a tile per row — but every root is
//     at least 3 tiles wide, so consecutive rows always share a column and the spine stays
//     4-CONNECTED. The reachability BFS is 4-neighbour; a diagonal-only spine would be a wall.
//   • The east/west flanks of a ridge ARE cliffs against the plaza, deliberately. You cannot
//     step off one (the strict BFS refuses drops), and you never need to: you came up the foot.
// The roots are spaced so no two bands overlap, so the `max` below never has to arbitrate a
// seam between two different heights. test/zones.js's per-seed sweep and the SUMMIT-HOLD block
// there run the real walker over all of this; do not hand-tune a crown without re-running it.
// ---------------------------------------------------------------------------
const SUMMIT_WALL_TY = 12; // rows 0..11 are never carved: that band IS the bark of the world tree

// Six buttress roots, fanning south out of the trunk wall. `x0` is the column of the crown
// (at SUMMIT_WALL_TY), `slope` the tiles of drift per row (the fan — outer roots splay hardest),
// `h` the crown height, `w` the half-width. A root reaches the plaza at ty = WALL_TY + 2*h.
const SUMMIT_ROOTS = [
  { x0: 8, slope: -0.55, h: 4.5, w: 1 },  // 0 — the far west root
  { x0: 18, slope: -0.35, h: 6.5, w: 2 }, // 1 — the BEACON root
  { x0: 28, slope: -0.12, h: 8.0, w: 2 }, // 2 — the tallest: its crown is the knothole up to the Roothold
  { x0: 42, slope: 0.12, h: 7.5, w: 2 },  // 3 — the VISTA root
  { x0: 52, slope: 0.35, h: 5.5, w: 2 },  // 4 — the NAMES WALL is carved into its flank
  { x0: 62, slope: 0.55, h: 3.0, w: 1 },  // 5 — the far east root
];
// The centre column of a root at a given row (the fan), and its height there. Exported shape
// is deliberately a pure function of (root, ty) so a POI and the terrain can never disagree
// about where a root IS — every station below is placed through it.
const summitRootAt = (rt, ty) => ({
  tx: Math.round(rt.x0 + rt.slope * (ty - SUMMIT_WALL_TY)),
  ty,
  h: rt.h - 0.5 * (ty - SUMMIT_WALL_TY),
});

export function generateSummitHold() {
  const W = 70, H = 56;
  const d = blank(W, H);
  d.floorStyle = new Uint8Array(W * H);

  // The plaza's outer boundary is an ellipse anchored ON the trunk wall, so the hold reads as a
  // wide hollow at the foot of the tree narrowing to the Rootway south — not as a rectangle.
  const inPlaza = (tx, ty) => ((tx - 35) / 34) ** 2 + ((ty - SUMMIT_WALL_TY) / 43) ** 2 <= 1;
  const set = (tx, ty, h, style) => {
    if (tx <= 0 || ty <= 0 || tx >= W - 1 || ty >= H - 1) return;
    const i = ty * W + tx;
    d.tiles[i] = 1; d.heights[i] = h; d.floorStyle[i] = style;
  };

  for (let ty = SUMMIT_WALL_TY; ty < H - 1; ty++) {
    for (let tx = 1; tx < W - 1; tx++) {
      // A root tile is carved unconditionally (a root may reach past the plaza's rim); plaza
      // floor only inside the ellipse. Roots never overlap, so max() never arbitrates a seam.
      let h = 0;
      for (const rt of SUMMIT_ROOTS) {
        const r = summitRootAt(rt, ty);
        if (r.h > 0 && Math.abs(tx - r.tx) <= rt.w && r.h > h) h = r.h;
      }
      if (h > 0) set(tx, ty, h, BARK_FLOOR);                    // living wood — you are standing ON the tree
      else if (inPlaza(tx, ty)) set(tx, ty, 0, MOSS_FLOOR);     // the swept hold floor between the roots
    }
  }

  d.spawn = { tx: 35, ty: 49 }; // the south apron, facing up the hold — the first frame is the trunk

  // ── THE VIEW, AND THE THREE THINGS WORTH CLIMBING FOR ────────────────────────────────
  // One station per root, never two on one crown: the Hold has three destinations, and a pile
  // of interactables on a single ridge would make it one.
  const knothole = summitRootAt(SUMMIT_ROOTS[2], SUMMIT_WALL_TY);   // h 8.0 — the tallest crown
  const vista = summitRootAt(SUMMIT_ROOTS[3], SUMMIT_WALL_TY + 1);  // h 7.0
  const beacon = summitRootAt(SUMMIT_ROOTS[1], SUMMIT_WALL_TY + 1); // h 6.0
  const names = summitRootAt(SUMMIT_ROOTS[4], SUMMIT_WALL_TY + 6);  // h 2.5 — low, where you walk past it

  d.pois.stations = {
    vista: { tx: vista.tx, ty: vista.ty },         // WP-3K: the periscope, on the second-highest root
    beacon: { tx: beacon.tx, ty: beacon.ty },      // WP-3H: the Answering Beacon — cold until you summit
    nameswall: { tx: names.tx, ty: names.ty },     // WP-3I: the lore anchor, carved into a buttress
    // THE HOLLOW (lane H, plan §5.3): the Hold's Hollow door, a knothole stump on the swept floor
    // by Old Mast's hearth (the fire is at 35,33). It is a service, not a destination, so it sits
    // at ground level where the town gathers rather than on a root crown; 3.6 tiles from Old Mast,
    // so standing at one is not standing at the other.
    hollowdoor: { tx: 30, ty: 32 },
  };
  // WP-3F: Old Mast relocates here from the Roothold's rest den and takes his bench with him.
  // He is the Last Warden of the High Boughs sitting at the foot of the boughs he remembers —
  // which is the whole reason to move him. The Outfitter keeps the east side of the hearth.
  d.pois.hearth = { tx: 35, ty: 33 };
  d.pois.npcs = {
    oldmast: { tx: 33, ty: 34 },
    outfitter: { tx: 46, ty: 36 },
  };
  d.pois.forage = [{ tx: 22, ty: 40 }, { tx: 35, ty: 43 }, { tx: 50, ty: 40 }];
  d.pois.knothole = { tx: knothole.tx, ty: knothole.ty }; // the door in the bark, at the top of root 2

  // WP-3B / WP-4 — THE WORLD TREE, shipped as inert data one phase early. Deliberately NOT
  // `pois.trunk`: five zones read that key and it carries no height, so overloading it would
  // rescale the Roothold and Spiral boles. The centre is OFF THE MAP (cy -85) with r 120, so the
  // surface the player sees is the near face of something too big to see around. poiPoints()
  // classifies a {cx,cy,r} node as an AREA anchor, so this never enters the walk check.
  d.pois.worldtree = { cx: 35, cy: -85, r: 120, top: 400, arc: 0.55 };

  d.props = [
    { id: 'shfire', kind: 'firepit', tx: 35, ty: 33, rot: 0, scale: 1.2 },
    { id: 'shbench', kind: 'slab', tx: 32, ty: 34, rot: 0, scale: 1.2 },   // Old Mast's bench, moved up from the Roothold
    { id: 'shbush', kind: 'bush', tx: 22, ty: 40, rot: 1, scale: 0.8 },     // the den bush came with him
    { id: 'sharch1', kind: 'rootarch', tx: 26, ty: 30, rot: 0, scale: 1.4 },
    { id: 'sharch2', kind: 'rootarch', tx: 45, ty: 29, rot: 1, scale: 1.4 },
    { id: 'shlamp1', kind: 'lanternpost', tx: 30, ty: 45, rot: 0, scale: 1 },
    { id: 'shlamp2', kind: 'lanternpost', tx: 40, ty: 45, rot: 0, scale: 1 },
    { id: 'shcairn', kind: 'cairn', tx: 50, ty: 44, rot: 0, scale: 1 },
  ];

  // ── THE TWO DOORS ───────────────────────────────────────────────────────────────────
  // DOWN the Rootway to the Boughmarket (the market is the low end of the climb since WP-1),
  // and UP through a knothole at the crown of the tallest root into the Roothold. The up-door
  // sits at h 8 against the bark, so arriving from above means walking DOWN a great root into
  // town — the deliberate mirror of the Rootstair's walk UP into the Boughmarket.
  d.pois.rootway = { tx: 35, ty: 53 };
  d.exits.push({
    tx: 35, ty: 53, to: 'boughmarket', label: 'Down the Rootway to the Boughmarket ⌂ ↓',
    elev: 0, toTile: { tx: 30, ty: 50 }, toElev: 0,
  });
  d.exits.push({
    tx: knothole.tx, ty: knothole.ty, to: 'elderwood1', label: 'Up through the knothole to the Roothold ↑',
    elev: knothole.h, toTile: { tx: 23, ty: 40 }, toElev: 0,
  });
  return d;
}

export const HOLLOW_R = 9;   // tiles
function hollowTree({ name, at, doors, ways }) {
  const W = 28, cx = 14, cy = 14, d = blank(W, W), P = polar(cx, cy);
  for (let ty = 1; ty < W - 1; ty++) for (let tx = 1; tx < W - 1; tx++) if (Math.hypot(tx - cx, ty - cy) <= HOLLOW_R + 0.1) { d.tiles[ty * W + tx] = 1; d.heights[ty * W + tx] = 0; }
  d.floorStyle = d.floorStyle || new Uint8Array(W * W);
  d.pois.wayFloor = 0;   // the floor of the hollow runs on under everything
  layWays(d, ways(P));
  d.pois.hollow = { cx, cy, r: HOLLOW_R, at, tree: name, doors: doors.map((q) => ({ deg: q.deg, h: q.h })) };
  d.exits = doors.map((q) => ({ ...P.tile(q.deg, q.r || HOLLOW_R), to: 'drey', label: q.label, elev: q.h, toTile: q.out, toElev: at + q.h }));
  d.spawn = P.tile(doors[0].deg, 6);
  return { d, P };
}

// Generator: oakheart (inside the Great Oak). The household's hollow: hearth and elder below, the First Acorn at the top.
export function generateOakHeart() {
  const { d, P } = hollowTree({ name: 'oak', at: 0, doors: [
    { deg: 90, h: 0, out: { tx: 52, ty: 59 }, label: 'Out to the lawn' },
    { deg: 309, h: 6, out: { tx: 56, ty: 47 }, label: 'Out to the middle walk' },
    { deg: 143, h: 12, out: { tx: 47, ty: 56 }, label: 'Out to the high walk' },
  ], ways: (P) => [
    { id: 'up1', k: 'stair', inside: true, p: P.round(7.6, 200, 297, 0.3, 5.9) },
    { id: 'middle', k: 'deck', inside: true, hole: 4.8, arc: [297, 368], p: [P(0, 0, 6, 9.4)] },
    // the heart of the old tree: the one bough that grew inward, from ledge to ledge over the hearth
    { id: 'heart', k: 'limb', bare: true, a: 'join', z: 'join', p: [P(322, 5.4, 6, 1.4), P(308, 4, 6.7, 1.15), P(272, 3.2, 7.6, 1.1), P(238, 4, 8.5, 1.15), P(224, 5.4, 9, 1.4)] },
    { id: 'shelf', k: 'deck', inside: true, hole: 4.8, arc: [202, 244], p: [P(0, 0, 9, 9.4)] },
    { id: 'up2', k: 'stair', inside: true, p: P.round(7.6, 203, 159, 9.2, 11.9) },
    { id: 'acorn', k: 'deck', inside: true, hole: 4.6, arc: [102, 159], p: [P(0, 0, 12, 9.4)] },
  ] });
  d.pois.hearth = P.tile(174, 7);
  d.pois.relic = { ...P.tile(116, 6.6), elev: 12 };
  d.pois.npcs = { oldburr: { tx: 11, ty: 15 } };   // the Elder of the Drey, between the hearth and the rug
  // The First Acorn crowns the top ledge: climb the whole tree to reach it.
  d.pois.stations = { relic: { ...P.tile(116, 6.6), elev: 12 }, vista: { ...P.tile(129, 7.9), elev: 12 } };
  const urn = (id, deg, r, rot, scale) => ({ id, kind: 'urnpair', ...P.tile(deg, r), rot, scale, color: 0xd9b98a, color2: 0x8a6a44 });
  // the hearth is where the level puts it (a search used to: it stood it in front of the door)
  d.props = [{ id: 'ohhearth', kind: 'lmHearthstone', ...d.pois.hearth, elev: 0, rot: 0.3, scale: 1, color: 0x7a6a52, color2: 0xff9a3c }, urn('ohurn1', 20, 8, 0.4, 1.55), urn('ohurn2', 60, 8, 2.1, 1.32)];
  return d;
}

// ---------------------------------------------------------------------------
// THE ELDERWOOD (W10-B) — a vertical ascension region climbing UP into the sky:
// the ascending, FINITE, AUTHORED mirror of the infinite Endless Depths. Phase 1
// MVP spine — Roothold (ext) → Underbough (int) → The Spiral (ext) + the
// Firstbranch Overlook postcard. Crown levels 4 (Crownreach) and 5 (the Sunthrone)
// arrive in a follow-up; this bundle ends the climb in a VIEW, not a locked door.
//
// Exterior tiers are ELEVATED-GROUND walkways (tiles=1 + heights) with TRUE VOID
// (tiles=0) off their edges — the same open-void geometry treeInterior's centre
// already is. A leap off the edge sinks into that void (groundBelow → null) and the
// fall-to-below routing catches you on the tier below (server owns the destination;
// see fallTargetOf + server/game.js handleFellThrough). No bridge layer is used on
// the exterior walkways, so the deck/ramp reachability invariants never apply and a
// fall reads as a real drop, not a walk-under gap. Climb columns are bark/vine
// tile-types painted up the trunk face (Wave-8 climbing — no new climb code).
// ---------------------------------------------------------------------------

// The two day-one climb tile-types stamped into a tier's OWN per-zone registry, so
// climbColumnAt/isClimbable resolve them exactly as they would for a hand-painted
// zone. Mirrors the editor copying a STARTER_TILE_TYPES entry into a zone's registry
// (leveledit.addTileType assigns a stable id) — done here in code for the baked tier.
const ELDERWOOD_BARK = 1; // registry id of the bark climb type in the generators below
const ELDERWOOD_VINE = 2;
function elderwoodClimbRegistry() {
  return [
    { id: ELDERWOOD_BARK, key: 'bark', label: '🌳 Tree bark', walkable: false, heightDelta: 0, materialId: 0, hex: 0x6b4a2b, climbable: true },
    { id: ELDERWOOD_VINE, key: 'vine', label: '🌿 Climbing vine', walkable: false, heightDelta: 0, materialId: 0, hex: 0x4c7a3a, climbable: true },
  ];
}
// A blank exterior tier: the tile-type registry + the per-cell arrays every generator
// below paints into. floorStyle carries the amber/honey accent on knothole passages.
function blankElderwood(W, H) {
  const d = blank(W, H);
  d.tileTypes = elderwoodClimbRegistry();
  d.tileType = new Uint8Array(W * H);
  d.floorStyle = new Uint8Array(W * H);
  return d;
}
const AMBER_FLOOR = 9; // floorStyle id for the waxy/honey-lit knothole passages (E8) — the honey-amber
                       // material (was 3, which is grey `stone` — a latent misnomer; corrected in the pass)
const BARK_FLOOR = 8;  // floorStyle id for the Elderwood's wooden buttress-root terraces + walkways
const MOSS_FLOOR = 5;  // floorStyle id for the Summit Hold's swept, mossy-stone hold floor between the roots

const polar = (cx, cy) => {
  const P = (deg, r, h, w) => [cx + r * Math.cos(deg * Math.PI / 180), cy + r * Math.sin(deg * Math.PI / 180), h, w];
  P.round = (r, a, b, h0, h1, w = 1.15) => { const n = Math.max(3, Math.ceil(Math.abs(b - a) / 11)); return Array.from({ length: n + 1 }, (_, i) => P(a + (b - a) * i / n, r, h0 + (h1 - h0) * i / n, w)); };
  P.tile = (deg, r) => ({ tx: Math.round(P(deg, r)[0]), ty: Math.round(P(deg, r)[1]) });
  return P;
};
// honey on the bark: the floors within R tiles of a place, at about its height
const amber = (d, q, R) => { for (let ty = 1; ty < d.H - 1; ty++) for (let tx = 1; tx < d.W - 1; tx++) { const i = ty * d.W + tx; if (d.tiles[i] && Math.hypot(tx - q[0], ty - q[1]) < R && Math.abs(d.heights[i] - q[2]) < 2.5) d.floorStyle[i] = AMBER_FLOOR; } };
const standAt = (d, q, h) => { const L = layersAt(d, q.tx, q.ty); return Math.round(L.reduce((a, b) => (Math.abs(b - h) < Math.abs(a - h) ? b : a), L[0] ?? 0) * 100) / 100; };

// One cell of bark to climb, between a low way and the edge of a higher one. Always a SHORTCUT: both ends can be walked to.
function barkClimb(d, tx, ty, low) { const i = ty * d.W + tx; d.tiles[i] = 1; d.bridges[i] = -1; d.heights[i] = low; d.floorStyle[i] = BARK_FLOOR; d.tileType[i] = ELDERWOOD_BARK; }
// --- Tier 1: Roothold (elderwood1) — exterior floor tier round the trunk base. ------
// The on-ramp deck from the Sunless Root: a broad ground apron encircling the great
// trunk, one raised bark-climb ledge for the weave, a knothole passage (E2) and a
// rest den (E6). A FLOOR tier — it carries no fellThrough, and its void edges are
// unreachable by walking (canMoveTo blocks stepping a body-corner over void, and with
// no fellThrough there is no leap-off), so a fall here always lands in-zone.
export function generateElderwood1(seed) {
  // THE ROOTHOLD: the foot of the great tree. The forest floor runs right round it, and its roots come down through the
  // floor like the ribs of a hall: walk up their backs, under their arches, and along the pegs from one to the next.
  const W = 46, H = 46, cx = 23, cy = 24, d = blankElderwood(W, H), P = polar(cx, cy);
  for (let ty = 1; ty < H - 1; ty++) for (let tx = 1; tx < W - 1; tx++) { const r = Math.hypot(tx - cx, ty - cy), a = Math.atan2(ty - cy, tx - cx); if (r > 5.6 && r < 18.6 + 0.9 * Math.sin(a * 5 + 1) + 0.6 * Math.sin(a * 9)) { d.tiles[ty * W + tx] = 1; d.floorStyle[ty * W + tx] = 0; } }
  const ways = [
    { id: 'rootS', k: 'limb', a: 'root', z: 'bole', p: [P(118, 17.6, 0, 1.3), P(120, 14, 1.2, 1.5), P(128, 10.6, 3, 1.6), P(142, 8, 4.5, 1.9)] },
    { id: 'rootE', k: 'limb', a: 'root', z: 'bole', p: [P(48, 17.8, 0, 1.3), P(40, 14.4, 1.4, 1.5), P(26, 11, 3.2, 1.6), P(10, 8.2, 4.5, 1.9)] },
    // two that arch right over the floor
    { id: 'archW', k: 'limb', a: 'root', z: 'bole', p: [P(214, 18, 0, 1.2), P(206, 16, 2.2, 1.2), P(196, 13.4, 4.4, 1.3), P(188, 10.4, 5.2, 1.4), P(182, 8.2, 4.7, 1.7)] },
    { id: 'archN', k: 'limb', a: 'root', z: 'bole', p: [P(318, 18, 0, 1.2), P(326, 15.8, 2.2, 1.2), P(334, 13.2, 4.4, 1.3), P(341, 10.4, 5.2, 1.4), P(346, 8.2, 4.7, 1.7)] },
    // pegs from root to root, and the shelf under the way in
    { id: 'pegsW', k: 'stair', p: [...P.round(7.9, 146, 240, 4.5, 4.5, 1.1)] },
    { id: 'pegsE', k: 'stair', p: [...P.round(7.9, 6, -58, 4.5, 4.5, 1.1)] },
    { id: 'shelf', k: 'limb', a: 'join', z: 'join', p: [P(246, 7.6, 4.5, 1.8), P(258, 7.6, 4.5, 2.2), P(270, 7.4, 4.5, 2.4), P(282, 7.6, 4.5, 2.2), P(296, 7.6, 4.5, 1.8)] },
  ];
  d.pois.trunk = { cx, cy, r: 5 }; d.pois.wayFloor = 0;   // the forest floor carries on under every root
  layWays(d, ways);
  barkClimb(d, 37, 18, 0); barkClimb(d, 8, 20, 0);   // up the side of a root, east and west
  amber(d, P(270, 7, 4.5), 1.9);
  d.pois.knothole1 = { tx: cx, ty: cy - 6 };
  d.spawn = { tx: cx, ty: cy + 15 };
  d.pois.boss = { tx: cx, ty: cy - 13 };   // the Coilmother keeps the open floor under the shelf
  d.exits = [
    { tx: cx, ty: cy + 16, to: 'summithold', label: 'Down to the Summit Hold ⌂ ↓', elev: 0, toTile: { tx: 28, ty: 12 }, toElev: 8 },
    { tx: cx, ty: cy - 6, to: 'elderwood2', label: 'Up into the Underbough ↑', elev: 4.5, bossGate: true },
  ];
  return d;
}

// --- Tier 2: Underbough (elderwood2) — the first knothole INTERIOR. -------------------
// Reuses treeInterior (the proven round wall-hugging spiral, same as the Heart of the
// Oak) — the "knothole you weave up." Amber knothole-shaft light. Carries NO
// fellThrough (an interior fall stays in-zone), AND is the catch tier for the Spiral's
// fall-through: its open ground floor is the wide, flat catch deck. E2 balcony pop-out:
// a windowed ledge jutting through the trunk wall off the first landing.
export function generateElderwood2(seed) {
  // THE UNDERBOUGH: inside the trunk. The heartwood has rotted out and left a hollow as tall as a church. Up it by the
  // pegs somebody drove into the wall, or along the old root that fell across it, from shelf to shelf, to a knothole
  // with daylight in it. The floor is the wide catch deck for a fall from the Spiral, so nothing stands on its middle.
  const W = 28, cx = 14, cy = 14, R = 12, L1 = 4, L2 = 7.04, d = blankElderwood(W, W), P = polar(cx, cy);
  for (let ty = 1; ty < W - 1; ty++) for (let tx = 1; tx < W - 1; tx++) if (Math.hypot(tx - cx, ty - cy) <= R) { d.tiles[ty * W + tx] = 1; d.floorStyle[ty * W + tx] = BARK_FLOOR; }
  const ways = [
    { id: 'pegs1', k: 'stair', inside: true, p: P.round(10.2, 38, -62, 0.4, L1) },
    { id: 'shelfN', k: 'limb', a: 'join', z: 'join', p: [P(-62, 10, L1, 1.5), P(-78, 9.4, L1, 2), P(-90, 9.2, L1, 2.2), P(-102, 9.4, L1, 2), P(-116, 10, L1, 1.5)] },
    { id: 'pegs2', k: 'stair', inside: true, p: P.round(10.2, -118, -164, L1, L2 - 0.2) },
    { id: 'shelfW', k: 'limb', a: 'join', z: 'join', p: [P(-162, 10, L2, 1.5), P(-172, 9.2, L2, 2.1), P(-184, 9.2, L2, 2.1), P(-196, 9.8, L2, 1.6)] },
    // the fallen root: the quick way, over the hall
    { id: 'root', k: 'limb', a: 'root', z: 'join', p: [P(112, 10.4, 0, 1.2), P(124, 7.8, 1.6, 1.15), P(148, 5.4, 3.5, 1.1), P(184, 3.9, 5.6, 1.1), P(200, 6.2, 7, 1.1), P(192, 8, L2, 1.3)] },
    // and a thick one that runs out over the floor from the first shelf, to a knot to look down from
    { id: 'gallery', k: 'limb', a: 'join', z: 'tip', knots: [0.4], p: [P(-84, 7.6, L1, 1.4), P(-70, 5.2, L1 + 0.5, 1.2), P(-34, 4.4, L1 + 1.4, 1.2), P(2, 5.6, L1 + 2.1, 1.9)] },
  ];
  d.pois.wayFloor = 0;   // the floor of the hollow carries on under everything
  layWays(d, ways);
  // a sill out through the wall, with the day in it
  for (let ty = 1; ty <= 3; ty++) for (let tx = cx - 1; tx <= cx + 1; tx++) { const i = ty * W + tx; d.tiles[i] = 1; d.heights[i] = L1; d.bridges[i] = -1; d.floorStyle[i] = AMBER_FLOOR; }
  const up = { tx: cx - 9, ty: cy };
  d.spawn = { tx: cx, ty: cy + 6 };
  // Sable the Trunkstalker keeps the open floor (sableRelatch, server/enemies.js)
  Object.assign(d.pois, { balcony1: { tx: cx, ty: 2 }, boss: { tx: cx + 4, ty: cy - 3 }, knothole1: { tx: cx, ty: cy + 8 } });
  d.exits = [
    { tx: cx, ty: cy + 9, to: 'elderwood1', label: 'Down to the Roothold ↓', toElev: 0, elev: 0 },
    { ...up, to: 'elderwood3', label: 'Up onto the Spiral ↑', elev: standAt(d, up, L2), bossGate: true },
  ];
  return d;
}

// --- Tier 3: The Spiral (elderwood3) — the signature EXTERIOR tier. -------------------
// An Archimedean ground walkway spiralling UP round the central trunk, TRUE VOID off
// every edge (a leap off drops you a tier — fellThrough → elderwood2). It climbs to the
// FIRSTBRANCH OVERLOOK (E1): a bright postcard platform where the trunk keeps rising
// impossibly past you, the sealed crown portal BESIDE it (not instead of it). 2 amber
// knothole passages (E2/E8) and a rest den (E6) pace the ascent; bark/vine climbs cut
// between windings.
export function generateElderwood3(seed) {
  const W = 76, H = 76, cx = 38, cy = 38, d = blankElderwood(W, H);
  const P = (deg, r, h, w) => [cx + r * Math.cos(deg * Math.PI / 180), cy + r * Math.sin(deg * Math.PI / 180), h, w];
  const round = (r, a, b, h0, h1, w, n = 7) => Array.from({ length: n + 1 }, (_, i) => P(a + (b - a) * i / n, r, h0 + (h1 - h0) * i / n, w));
  const ways = [
    // you come out of the knot hole onto the first great limb
    { id: 'landing', k: 'limb', a: 'join', z: 'join', p: [P(116, 15.5, 0, 3.2), P(128, 16.2, 0, 4), P(141, 16.4, 0, 4), P(152, 14.6, 0, 2.6)] },
    // THE TRUNK WAY: up the bark, behind the tree
    { id: 'stair1', k: 'stair', p: round(12.9, 155, 233, 0, 8, 1.15) },
    { id: 'fork', k: 'limb', a: 'bole', z: 'join', p: [P(236, 13.2, 8, 1.9), P(240, 17, 8.4, 2), P(246, 21, 9, 2.6), P(250, 24.5, 9.4, 3.4)] },
    // THE BRANCH WAY: out along a low limb and over the first rope bridge to the same fork
    { id: 'low', k: 'limb', a: 'join', z: 'tip', p: [P(147, 19, 0, 1.7), P(160, 24, 0.8, 1.5), P(178, 28, 2.4, 1.4), P(196, 29.5, 4, 1.5), P(208, 29.5, 4.9, 2.1)] },
    { id: 'sling', k: 'rope', sag: 0.5, p: [P(211, 29, 5, 0.9), P(231, 28, 7.6, 0.9), P(244, 26.6, 9.3, 0.9)] },
    // under the fork, a hollow burl to rest in
    { id: 'den', k: 'limb', a: 'join', z: 'join', p: [P(208, 28.5, 4.9, 1.4), P(222, 23, 5, 1.3), P(240, 20.5, 4.6, 1.4), P(256, 20.5, 4.3, 3), P(260, 20.5, 4.3, 3)] },
    // from the fork: outside, along the limb in the sun, or inside, through the knot hole
    { id: 'outer', k: 'limb', a: 'join', z: 'join', p: [P(252, 26, 9.5, 1.8), P(263, 30.5, 10.4, 1.5), P(279, 31.5, 11.4, 1.5), P(293, 29, 12.8, 1.5), P(303, 23.5, 14, 1.8), P(309, 19.5, 14.5, 2.4)] },
    { id: 'inner', k: 'limb', a: 'join', z: 'join', knots: [0.5], p: [P(253, 23, 9.5, 1.6), P(264, 19.4, 10.4, 1.4), P(280, 18, 12, 1.4), P(296, 17.6, 13.7, 1.5), P(306, 17.6, 14.5, 2)] },
    { id: 'crotch', k: 'limb', a: 'bole', z: 'join', p: [P(314, 13.2, 14.5, 2.2), P(313, 16.5, 14.5, 3.6), P(312.5, 18.6, 14.5, 3.4)] },
    // THE TRUNK WAY again, round the sunny side
    { id: 'stair2', k: 'stair', p: round(12.9, 322, 392, 14.5, 20, 1.15) },
    // or out along the lookout limb and back over the long bridge
    { id: 'lookout', k: 'limb', a: 'join', z: 'tip', p: [P(317, 20.5, 14.7, 1.8), P(322, 25, 16, 1.5), P(332, 30, 17.6, 1.5), P(343, 32, 18.6, 2.6)] },
    { id: 'long', k: 'rope', sag: 0.7, p: [P(346, 30.6, 18.7, 0.9), P(361, 28, 19.4, 0.9), P(375, 25, 20, 0.9), P(388, 22, 20, 0.9)] },
    // the Waxen Queen's court: the biggest crotch of all, honey running down the bark
    { id: 'court', k: 'limb', a: 'bole', z: 'join', p: [P(38, 13.4, 20, 3), P(40, 17.5, 20, 5), P(42, 21, 20, 4.6)] },
    { id: 'crown', k: 'limb', a: 'join', z: 'join', knots: [0.2], p: [P(50, 23, 20, 2), P(60, 26, 20.7, 1.6), P(72, 28.5, 21.8, 1.6), P(84, 30, 22.7, 2.2)] },
    { id: 'overlook', k: 'limb', a: 'join', z: 'tip', p: [P(85, 30, 22.8, 3), P(92, 30.5, 23, 4), P(99, 30.5, 23, 3.4)] },
  ];
  d.pois.trunk = { cx, cy, r: 11.5 };
  layWays(d, ways);
  barkClimb(d, 26, 19, 4.7); barkClimb(d, 38, 17, 4.3);   // from the low limb to the one over it
  const T = (deg, r) => ({ tx: Math.round(P(deg, r)[0]), ty: Math.round(P(deg, r)[1]) });
  for (const [deg, r, R] of [[280, 18, 2.2], [41, 19, 4.4]]) { const q = P(deg, r); for (let ty = 1; ty < H - 1; ty++) for (let tx = 1; tx < W - 1; tx++) if (d.tiles[ty * W + tx] && Math.hypot(tx - q[0], ty - q[1]) < R && d.heights[ty * W + tx] > 10) d.floorStyle[ty * W + tx] = AMBER_FLOOR; }
  d.spawn = { tx: 25, ty: 46 };
  Object.assign(d.pois, { den1: T(258, 20.5), forage: [T(259, 20.5), T(343, 32)], knothole1: T(280, 18), knothole2: T(41, 19), overlook: T(92, 30.5), lookout: T(343, 32), boss: T(41, 19) });
  const hAt = (q) => Math.round(d.heights[q.ty * W + q.tx] * 100) / 100, door = { tx: 28, ty: 48 }, up = T(97, 31);
  d.exits = [
    { ...door, to: 'elderwood2', label: 'Down into the Underbough ↩', elev: hAt(door) },
    { ...up, to: 'elderwood4', label: 'Up to Crownreach ↑', elev: hAt(up), bossGate: true },
  ];
  return d;
}

// --- Tier 4: Crownreach (elderwood4) — the storm-bare EXTERIOR crown. -----------------
// (E8) The trunk splits into thin, wind-scoured branches high in the open sky: two ROUTES
// (east/west arms) fork off the trunk hub and RECONVERGE at the north ascent platform —
// route choice as replayability inside one level (E8's branch-survives-as-route). Thorn
// racks (shrike trophies) line the arms; 2 amber knothole tunnels (E2) + a rest den (E6)
// pace the climb; bark/vine climbs cut between a lower arm and a raised lookout loop.
// TRUE VOID off every edge (a leap drops you a tier — fellThrough → elderwood3). Thornbeak
// the Impaler perches the hub; the ascent to the Sunthrone is bossGate-flagged (kill him to
// climb). A colossal bare bough (the Stonebough Crossing) reaches EAST off the crown toward
// the mountainside — the optional Stonebough Spur (E9), off the critical path.
export function generateElderwood4(seed) {
  // CROWNREACH: where the trunk ends and three great leaders go up from it. You come in on the lowest limb, climb to the
  // crotch where the shrike keeps his larder, and choose: round and round the east leader on pegs, or through the knot
  // hole and up the west one. Both come back together at the top of the third, where the way to the Sunthrone is.
  const W = 60, H = 60, cx = 30, cy = 31, d = blankElderwood(W, H), P = polar(cx, cy);
  const EAST = [45.5, 28], WEST = [14.5, 28], E = polar(...EAST), Q = polar(...WEST);
  const ways = [
    { id: 'landing', k: 'limb', a: 'tip', z: 'tip', p: [P(99, 24.4, 0, 3), P(90, 24, 0, 3.6), P(82, 23.6, 0, 3)] },
    // THE LIMB WAY up to the crotch, on the sunny side
    { id: 'sweep', k: 'limb', a: 'join', z: 'join', p: [P(81, 23, 0, 2), P(62, 22.5, 2.6, 1.6), P(42, 19.5, 5.6, 1.6), P(24, 14, 8.6, 1.6), P(20, 7, 10.8, 2)] },
    // THE TRUNK WAY, behind
    { id: 'heel', k: 'limb', a: 'join', z: 'join', p: [P(98, 22, 0, 1.6), P(106, 16, 0.6, 1.5), P(116, 10.4, 1.4, 1.8)] },
    { id: 'pegs', k: 'stair', p: P.round(9, 116, 222, 1.4, 10.2) },
    { id: 'hub', k: 'limb', a: 'join', z: 'join', p: [P(225, 3, 11, 5.2), P(225, 0.5, 11, 5.8), P(45, 2, 11, 5.4)] },
    { id: 'lip', k: 'limb', a: 'join', z: 'join', p: [P(222, 9.2, 10.2, 1.6), P(225, 6, 11, 2.4)] },
    // EAST: out to the leader and round it, nearly twice
    { id: 'armE', k: 'limb', a: 'join', z: 'join', p: [P(-6, 5, 11, 2), P(-10, 8.5, 11.8, 1.5), E(180, 4.6, 12.8, 1.5)] },
    { id: 'turnE', k: 'stair', p: E.round(4.4, 180, 345, 12.8, 19) },
    { id: 'nestE', k: 'limb', a: 'join', z: 'tip', p: [E(345, 4.4, 19, 1.6), E(342, 7, 19, 2.6), E(340, 9, 19.2, 2.2)] },
    { id: 'turnE2', k: 'stair', p: E.round(4.4, 352, 640, 19, 30.3) },
    { id: 'loop', k: 'limb', a: 'join', z: 'tip', p: [E(640, 4.6, 30.3, 1.6), E(646, 8, 30.5, 2), E(652, 12, 30.8, 2.6)] },
    { id: 'bridgeE', k: 'rope', sag: 0.5, p: [E(642, 7, 30.4, 0.95), [43.6, 16, 33, 0.95], [40.6, 13, 35.2, 0.95], [37.2, 11.7, 36.8, 0.95], [34.6, 11.1, 37, 0.95]] },
    // WEST: through the knot hole, once round, and up along the old limb
    { id: 'armW', k: 'limb', a: 'join', z: 'join', knots: [0.55], p: [P(186, 5, 11, 2), P(188, 8.5, 11.8, 1.5), Q(0, 4.6, 12.8, 1.5)] },
    { id: 'turnW', k: 'stair', p: Q.round(4.4, 0, -250, 12.8, 22.5) },
    { id: 'old', k: 'limb', a: 'join', z: 'join', p: [Q(-250, 4.6, 22.5, 1.6), [11, 34.5, 23.5, 1.8], [6.5, 31, 25, 1.5], [5, 24, 27.6, 1.5], [8, 17, 30.2, 1.6], [13, 12.5, 32.4, 2]] },
    { id: 'bridgeW', k: 'rope', sag: 0.5, p: [[14, 12, 32.5, 0.95], [18, 10.7, 34.6, 0.95], [22.4, 10.4, 36.7, 0.95], [25.6, 10.6, 37, 0.95]] },
    // THE TOP, and a hollow to rest in before the last climb
    { id: 'top', k: 'limb', a: 'join', z: 'join', p: [[26, 11, 37, 3.2], [30, 10, 37, 4.4], [34, 11, 37, 3.2]] },
    { id: 'den', k: 'limb', a: 'join', z: 'tip', p: [[27.5, 9, 37, 2], [24.5, 6.6, 37, 2.3]] },
    // the Stonebough: one limb reaches for the mountain
    { id: 'stone', k: 'limb', a: 'join', z: 'tip', p: [P(48, 5, 11, 2), P(40, 9.5, 12.4, 1.6), P(27, 16, 15.6, 1.6), P(14, 21, 18.6, 1.7), [54, 33, 20, 2.4]] },
    // a low limb under it all, with something on the end for whoever looks down
    { id: 'low', k: 'limb', a: 'join', z: 'tip', p: [P(103, 23.6, 0, 1.6), P(122, 24.5, 0.6, 1.4), P(142, 25, 1.8, 1.4), P(156, 24, 3, 2.4)] },
  ];
  d.pois.trunk = { cx, cy, r: 6.5, crown: true, top: 10.2 };
  d.pois.boles = [{ x: EAST[0], y: EAST[1], r: 2.5, h0: 4, h1: 41, from: [cx + 3, cy, -4] }, { x: WEST[0], y: WEST[1], r: 2.5, h0: 4, h1: 39, from: [cx - 3, cy, -4] }, { x: 30, y: 17.5, r: 2.4, h0: 6, h1: 50, from: [cx, cy - 4, -5] }];
  layWays(d, ways);
  amber(d, P(188, 8.5, 11.8), 2.2);
  const nest = E.tile(342, 7), low = P.tile(155, 24), den = { tx: 24, ty: 7 };
  Object.assign(d.pois, { knothole1: P.tile(-10, 9), knothole2: P.tile(188, 9), den1: den, forage: [den, low], lookout: E.tile(652, 12), nest, boss: { tx: cx, ty: cy } });
  d.spawn = { tx: 30, ty: 54 };
  d.exits = [
    { tx: 30, ty: 57, to: 'elderwood3', label: 'Down to the Spiral ↩', elev: 0 },
    { tx: 30, ty: 8, to: 'elderwood5', label: 'Up to the Sunthrone ↑', elev: 37, bossGate: true },
    { tx: 55, ty: 33, to: 'stonebough', label: 'Out along the Stonebough Crossing → L40+', elev: standAt(d, { tx: 55, ty: 33 }, 20) },
  ];
  return d;
}

// --- Tier 5: The Sunthrone (elderwood5) — the SUMMIT postcard. ------------------------
// (E8) The top of the world: a broad throne-deck above a cloud sea, in permanent dawn — the
// region's payoff view. Skyreaver the Redtail rules it as an ELITE (not a seal, per plan), so
// the postcard stays enterable the moment you top out. Her dive-sweeps + talon grab-and-drop
// route victims off the summit edge (fellThrough → elderwood4). A beacon brazier crowns the
// deck (the First Drey's 'light the beacon' flourish). TRUE VOID off every edge.
export function generateElderwood5(seed) {
  // THE SUNTHRONE: the last leader of the great tree, alone in the sky, and its broken top is the throne. Up it on pegs, or
  // out along the limbs and back over the rope: the two ways part and meet twice before the end.
  const W = 68, H = 68, cx = 34, cy = 34, d = blankElderwood(W, H), P = polar(cx, cy), R = 6.5;
  const ways = [
    { id: 'landing', k: 'limb', a: 'tip', z: 'join', p: [P(122, 28.5, 0, 2.6), P(134, 28.6, 0, 3.6), P(145, 27, 0, 2.8)] },
    { id: 'rise', k: 'limb', a: 'join', z: 'bole', p: [P(147, 25.6, 0.2, 2), P(160, 21.5, 3.2, 1.7), P(180, 17, 7, 1.7), P(200, 11.6, 10.8, 1.7), P(214, 7, 13, 1.9)] },
    { id: 'pegs1', k: 'stair', p: P.round(R, 216, 392, 13, 22.4) },
    { id: 'crotch', k: 'limb', a: 'bole', z: 'join', p: [P(38, 5.6, 22.5, 2.4), P(38, 8.6, 22.5, 2.9), P(38, 10, 22.5, 2.6)] },
    { id: 'pegs2', k: 'stair', p: P.round(R, 48, 322, 22.5, 38.2) },
    // the long way: out in the sun, through a knot hole, and home over the rope
    { id: 'sun', k: 'limb', a: 'join', z: 'join', knots: [0.62], p: [P(32, 11.5, 22.6, 1.9), P(18, 17.5, 24.6, 1.6), P(0, 22.5, 27, 1.5), P(-18, 24, 29.8, 1.5), P(-34, 23, 32.6, 2.2)] },
    { id: 'rope', k: 'rope', sag: 0.6, p: [P(-37, 21.6, 32.8, 0.95), P(-40, 17, 34.8, 0.95), P(-38, 12, 37.4, 0.95), P(-35, 10, 38.4, 0.95)] },
    { id: 'crotch2', k: 'limb', a: 'bole', z: 'join', p: [P(-34, 5.6, 38.5, 2.2), P(-34, 8.4, 38.5, 2.8)] },
    { id: 'pegs3', k: 'stair', p: P.round(R, 334, 560, 38.5, 51.4) },
    { id: 'last', k: 'limb', a: 'join', z: 'join', p: [P(200, R, 51.4, 1.4), P(218, 8, 52.6, 1.7), P(240, 8.2, 54, 1.7), P(262, 5.4, 55, 2)] },
    { id: 'throne', k: 'limb', a: 'join', z: 'join', p: [P(270, 1.2, 55, 5), P(90, 0.6, 55, 5.1)] },
    // to look out from, and to find things on
    { id: 'lookout', k: 'limb', a: 'join', z: 'tip', p: [P(150, 7.4, 28.4, 1.6), P(150, 12, 29.2, 1.4), P(146, 17.5, 30.8, 1.4), P(140, 21, 32, 2.4)] },
    { id: 'den', k: 'limb', a: 'join', z: 'tip', p: [P(118, 27.6, 0, 1.7), P(103, 27.4, 0.6, 1.5), P(88, 27, 1.6, 2.6)] },
  ];
  d.pois.trunk = { cx, cy, r: 5, crown: true, top: 54.4 };
  layWays(d, ways);
  const den = P.tile(88, 27), beacon = { tx: cx, ty: cy - 3 }, foot = P.tile(131, 29.6);
  Object.assign(d.pois, { beacon, boss: { tx: cx, ty: cy }, den1: { ...den, elev: standAt(d, den, 1.6) }, forage: [den, P.tile(140, 21)], lookout: P.tile(140, 21) });
  for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) if (Math.hypot(tx - beacon.tx, ty - beacon.ty) <= 2) { const i = ty * W + tx; if (d.tiles[i] && d.heights[i] > 50) d.floorStyle[i] = AMBER_FLOOR; }
  d.spawn = P.tile(138, 27.4);
  d.props = [{ id: 'ew5beacon', kind: 'slab', tx: beacon.tx, ty: beacon.ty, rot: 0, scale: 1.4 }];
  d.exits = [{ ...foot, to: 'elderwood4', label: 'Down to Crownreach ↩', elev: standAt(d, foot, 0) }];
  return d;
}

// ---------------------------------------------------------------------------
// THE STONEBOUGH SPUR (E9/E10) — the optional mountain wing off Crownreach, levels ★1-★2. A
// texture INVERSION: after four levels of living wood + hive-glow, the spur is MINERAL — granite,
// cold fog, wind-only. Three zones: the Stonebough Crossing (the bough into stone; a floor tier
// that catches both spur zones' falls), the Scarp (★1, the crag-climbing cliff — Longshadow +
// carrion condors), and the Aerie (★2, the bone-nest summit — Stormcrown, tuned above Skyreaver).
// ---------------------------------------------------------------------------

const CRAG = 1; // registry id of the crag climb type in the spur generators
function spurClimbRegistry() {
  return [{ id: CRAG, key: 'crag', label: '🪨 Crag', walkable: false, heightDelta: 0, materialId: 0, hex: 0x8a8790, climbable: true }];
}
function blankSpur(W, H) {
  const d = blank(W, H);
  d.tileTypes = spurClimbRegistry();
  d.tileType = new Uint8Array(W * H);
  d.floorStyle = new Uint8Array(W * H);
  return d;
}

// --- ★ The Stonebough Crossing (stonebough) — the bough into stone. -------------------
// One colossal bare bough spanning off Crownreach to the mountainside — the threshold from
// living wood into mineral. A FLOOR tier (no fellThrough — a fall here lands in-zone), and the
// authored CATCH deck both spur zones above route their falls to. Wind-scoured, treeless.
export function generateStonebough(seed) {
  const W = 54, H = 40, cy = 20;
  const d = blank(W, H); // a floor tier with no climbs — no climb registry needed
  const set = (tx, ty, h) => { if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1) { const i = ty * W + tx; d.tiles[i] = 1; d.heights[i] = h; } };
  const disc = (ccx, ccy, r, h) => { for (let ty = Math.floor(ccy - r); ty <= Math.ceil(ccy + r); ty++) for (let tx = Math.floor(ccx - r); tx <= Math.ceil(ccx + r); tx++) if (Math.hypot(tx - ccx, ty - ccy) <= r) set(tx, ty, h); };
  // The great bough: a broad walkway spanning east (the tree) to west (the mountain scarp foot).
  for (let tx = 4; tx <= W - 5; tx++) for (let w = -3; w <= 3; w++) set(tx, cy + w, 0);
  // A wide safe landing shelf at the west end — the CATCH deck for the Scarp/Aerie falls (flat,
  // findLandingSpot always resolves) — and the arrival deck at the east end (from Crownreach).
  disc(9, cy, 5, 0);      // west shelf (catch + the way up to the Scarp)
  disc(W - 9, cy, 4, 0);  // east arrival (from Crownreach)
  d.spawn = { tx: W - 9, ty: cy };
  d.pois.catch = { tx: 9, ty: cy };
  d.pois.npcs = { rowan: { tx: 16, ty: cy - 2 } };
  d.props = [{ id: 'sbcairn', kind: 'slab', tx: 9, ty: cy - 2, rot: 0, scale: 1.3 }]; // a stone cairn marking the crossing
  // exits: back EAST to Crownreach; UP (west) onto the Scarp.
  d.exits = [
    { tx: W - 6, ty: cy, to: 'elderwood4', label: 'Back along the bough to Crownreach ↩', elev: 0 },
    { tx: 5, ty: cy, to: 'scarp', label: 'Up the Scarp ↑', elev: 0 },
    // ACT IV: the Crossing's THIRD door, west and down into the Shade. The Crossing is where the
    // Spur already ends and where Rowan already stands, which is why Act IV hangs here rather than
    // opening a fourth unconnected region.
    //
    // WHY (11, cy+2) AND NOT THE CATCH DISC'S SOUTH LOBE, which is where it reads best on paper:
    // at (9, cy+4) test/zonedress.mjs measured the arrival ring 13/13 hidden WITH ITS CENTRE
    // BURIED, the worst grade that gate has. The gameplay camera looks in from +x/+z, and a void
    // tile that merely touches floor is meshed as a 2.9-unit wall cap, so a door on a disc's
    // camera-ward rim stands behind one. (11, cy+2) sits on the broad span instead, with floor
    // under the whole ring and floor all the way out along the camera ray: 2.8 tiles from the
    // catch tile, 6.3 from the Scarp door and 6.4 from Rowan, so no two prompts can fight either.
    //
    // STONEBOUGH IS BAKED, so this line alone ships NOTHING: generateZone returns
    // shared/levels/stonebough.json verbatim for a baked zone and skips exit wiring entirely. The
    // same exit record is added to that file by hand rather than by re-baking the zone, so every
    // other byte of the bake is untouched; test/zones.js's baked-versus-generator parity (exit
    // identity is (tx, ty, to)) is what proves the two agree.
    //
    // DEED-GATED on Stormcrown. Act IV opens where Act III ends, and the door says so rather than
    // trusting a level check. `quest: 'spur4'` is the chapter that asks for the kill; `flag:
    // 'mountainlord'` is the grandfather clause for a squirrel who felled Stormcrown before these
    // chapters existed, or who never took the quest. Deliberately a quest ID plus a flag rather
    // than a CHAPTER NUMBER: this very wave renumbered which act chapter 21 belongs to, and a
    // chapter-number gate is what that would have broken. The label stays honest in both states.
    { tx: 11, ty: cy + 2, to: 'shadegate', label: 'West off the bough, into the Shade ↓', elev: 0, deedGate: { quest: 'spur4', flag: 'mountainlord' } },
  ];
  return d;
}

// --- ★1 The Scarp (scarp) — the crag-climbing cliff level. ----------------------------
// (E9/E10) The most climbing-intensive zone in the game: a switchback cliff face rising in
// stepped stone shelves, CRAG climb columns cutting between them, treeless wind. Condors circle
// the Boneledge (a shelf of old kills) as carrion elites; Longshadow, the Ghost of the Scarp,
// stalks it and pounces from the ledges above. Falls route back to the Crossing (fellThrough).
export function generateScarp(seed) {
  // ── THE SWITCHBACK CLIFF, WHICH FINALLY HAS A CLIFF · 0 → 42 ──────────────────────────
  // The Scarp is authored, in its own header comment, as "the most climbing-intensive zone in
  // the game" — six CRAG columns cut between its switchbacks, and its shelves stack up a
  // mountainside. It shipped with an EMPTY `heights` array. Every shelf sat at h = 0, so the
  // switchbacks were a flat zig-zag corridor and not one crag column could resolve a mantle:
  // `climbColumnAt` takes a column's top from the tallest adjacent walkable layer, and on a
  // plane there is never one. Six climbs, all of them dead, none of them broken — the zone
  // simply had no vertical for them to be vertical against.
  //
  // Nothing here is a new idea. The shelves, their positions, the Boneledge, Longshadow's lair
  // and both exits are the shipped design; they are given the elevations the design always
  // described. That is why the plan calls this the cheapest epicness in the exercise.
  //
  // THE LADDER: 0 / 6 / 16 / 26 / 36 / 42, rim to rim, steepest step 0.50 against STEP_MAX 0.75.
  // The two short legs (shelf 1→2 and 5→6, 12 rim-to-rim steps) are what cap the first and last
  // risers at 6; the three long traverses carry 10 each.
  //
  // AND IT STAYS UNDER THE SUMMIT. Span 42 against the Sunthrone's 55, topping out at ▲ 96.54
  // against the summit's ▲ 125.39. The spur is tuned ABOVE the story summit in LEVEL (L41-43 vs
  // L40), which makes "let it be taller too" the natural thing to author by accident — and the
  // summit's finality is the region's currency. test/travelgates.mjs EW-4 pins both.
  //
  // ⚠ GENERATION CHANGE — re-bake (`npm run bake -- scarp`) or none of this ships. The up-exit's
  //   declared elev goes 0 → 42, which lifts the Aerie's baseY with it.
  const W = 48, H = 56, cx = 24;
  const d = blankSpur(W, H);
  const STONE = 3; // floorStyle 🪨 Stone — a raised cell with no material tag is drawn as PLANK
                   // DECKING (world.js's h > 0.4 fallback), so a slate cliff that climbs has to
                   // say it is slate or it comes out as sawn timber. See test/zonedress.mjs.
  const set = (tx, ty, h) => { if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1) { const i = ty * W + tx; d.tiles[i] = 1; d.heights[i] = h; d.floorStyle[i] = STONE; } };
  const disc = (ccx, ccy, r, h) => { for (let ty = Math.floor(ccy - r); ty <= Math.ceil(ccy + r); ty++) for (let tx = Math.floor(ccx - r); tx <= Math.ceil(ccx + r); tx++) if (Math.hypot(tx - ccx, ty - ccy) <= r) set(tx, ty, h); };
  const paint = (tx, ty) => { if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1) { const i = ty * W + tx; d.tileType[i] = CRAG; d.tiles[i] = 1; } };
  const box = (bx, by, w, h) => { for (let oy = -w; oy <= w; oy++) for (let ox = -w; ox <= w; ox++) set(bx + ox, by + oy, h); };
  const link = (x0, y0, x1, y1, w, h) => { let x = x0, y = y0, g = 0; box(x, y, w, h); while ((x !== x1 || y !== y1) && g++ < 400) { if (Math.abs(x1 - x) >= Math.abs(y1 - y)) x += Math.sign(x1 - x); else y += Math.sign(y1 - y); box(x, y, w, h); } };
  // `link`, ramped. Measured first so the interpolation is over the REAL step count of an
  // L-shaped walk rather than over its diagonal — sizing a grade off the diagonal is how a leg
  // comes out too steep to walk. w = 0 throughout: these are narrow stone ledges with void off
  // the outer edge, and a 3-wide stamp on a turning walk restamps cells from steps far apart and
  // manufactures illegal risers out of a legal grade.
  const rampLink = (x0, y0, x1, y1, w, h0, h1) => {
    const path = [];
    { let x = x0, y = y0, g = 0; path.push([x, y]); while ((x !== x1 || y !== y1) && g++ < 400) { if (Math.abs(x1 - x) >= Math.abs(y1 - y)) x += Math.sign(x1 - x); else y += Math.sign(y1 - y); path.push([x, y]); } }
    const n = path.length;
    path.forEach(([x, y], i) => box(x, y, w, n <= 1 ? h1 : h0 + (h1 - h0) * (i / (n - 1))));
    return path;
  };

  // Switchback shelves climbing the cliff south → north. The positions are the shipped ones;
  // the ELEVATIONS are what was always missing.
  const shelves = [
    [cx, H - 6], [cx + 12, H - 14], [cx - 12, H - 22], [cx + 12, H - 30], [cx - 12, H - 38], [cx, H - 46],
  ];
  const SH = [0, 6, 16, 26, 36, 42];
  const R = 4;
  for (let i = 0; i < shelves.length; i++) disc(shelves[i][0], shelves[i][1], R, SH[i]);
  // Legs run RIM TO RIM. A leg aimed at a shelf's CENTRE keeps climbing for R tiles after it
  // crosses the rim, which leaves the shelf's flat interior adjacent to ramp cells two or three
  // steps short of it — a 1-to-3 unit riser against STEP_MAX 0.75, i.e. a wall, and the whole
  // cliff above it stranded behind a green suite.
  const rimToward = (a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], m = Math.hypot(dx, dy) || 1;
    return [a[0] + Math.round(dx / m * R), a[1] + Math.round(dy / m * R)];
  };
  // THE TWO CRAG LEGS take the long way round on purpose (legs 1→2 and 3→4, the two long
  // west traverses). Instead of climbing straight onto their shelf they run out to a HOLD point
  // one cell below its southern rim at half the riser, then swing west and north and come back
  // onto the shelf from the far side. The single void cell between the hold and the rim is where
  // the crag goes — see the block below. Everything about the zone's shape is the shipped
  // design; this is the switchback DOING what a switchback does.
  const HOLD = { 1: [shelves[2][0], shelves[2][1] + 6], 3: [shelves[4][0], shelves[4][1] + 6] };
  const AROUND = {
    1: [[4, 40], [4, 34], [8, 34]],
    3: [[4, 24], [4, 18], [8, 18]],
  };
  for (let i = 0; i < shelves.length - 1; i++) {
    const a = rimToward(shelves[i], shelves[i + 1]);
    if (HOLD[i]) {
      const hold = HOLD[i];
      const mid = SH[i] + (SH[i + 1] - SH[i]) * 0.5;
      rampLink(a[0], a[1], hold[0], hold[1], 0, SH[i], mid);
      let prev = hold, h = mid;
      const legs = AROUND[i];
      for (let k = 0; k < legs.length; k++) {
        const nh = mid + (SH[i + 1] - mid) * ((k + 1) / legs.length);
        rampLink(prev[0], prev[1], legs[k][0], legs[k][1], 0, h, nh);
        prev = legs[k]; h = nh;
      }
      continue;
    }
    const b = rimToward(shelves[i + 1], shelves[i]);
    rampLink(a[0], a[1], b[0], b[1], 0, SH[i], SH[i + 1]);
  }
  d.spawn = { tx: shelves[0][0], ty: shelves[0][1] + 1 };

  // The Boneledge (E9/E10): a wide side shelf of old kills where the condors circle — a carrion
  // waypoint hung off the mid-cliff, dressed with bone props. Re-sited to the WEST of the third
  // shelf at that shelf's own height: it used to reach 22 tiles east from a flat shelf, which on
  // a cliff that now climbs would have crossed two legs at three different elevations.
  // NORTH-WEST of the third shelf rather than due west: due west is where leg 1→2's doubled-back
  // approach now comes in (it runs up x = 4 and turns east onto the shelf's west rim), and a flat
  // ledge laid over a climbing leg cuts the road.
  // …and five rows up rather than six: at −6 its northern rim stood directly under leg 3→4's
  // doubled-back approach, sixteen units below it — legal, since nothing can step a 16-unit
  // riser, but a ledge and a road touching at a cliff edge you cannot see is not geometry
  // anyone authored on purpose.
  const boneledge = [shelves[2][0] - 6, shelves[2][1] - 5];
  disc(boneledge[0], boneledge[1], 3, SH[2]);
  link(shelves[2][0] - 2, shelves[2][1] - 3, boneledge[0], boneledge[1], 1, SH[2]);
  d.pois.boneledge = { tx: boneledge[0], ty: boneledge[1] };
  d.props = [
    { id: 'scbone1', kind: 'slab', tx: boneledge[0], ty: boneledge[1], rot: 0, scale: 0.9 },
    { id: 'scbone2', kind: 'slab', tx: boneledge[0] + 1, ty: boneledge[1] - 1, rot: 1, scale: 0.7 },
  ];
  // CRAG CLIMBS — placed where the geometry actually affords one, rather than at coordinates
  // typed out beside a flat map. A crag is a void cell wedged between two walkable cells at
  // different heights: `climbColumnAt` takes its foot from the cell's own height and its top
  // from the tallest walkable layer beside it, so those two neighbours ARE the climb. Scanning
  // for them means the six columns can never again be dead the way they shipped — and it means
  // a re-tune of the ladder or the shelf positions moves the climbs with it instead of leaving
  // them behind.
  //
  // REDUNDANT BY CONSTRUCTION, which is what keeps this zone inside test/flows.js's
  // REDRESS_CLIMB_ZONES policy without an exception: every shelf is foot-linked by its ramp, so
  // a crag only ever saves a traverse and can never unlock a spot the walk cannot reach.
  // Deterministic: a fixed scan order, a fixed score, and a spacing rule — no seed is read.
  // Each site is the one void cell between a hold point and the shelf rim five units above it.
  // The column's FOOT is set to the hold's height and the shelf is its only tall neighbour, so
  // climbColumnAt resolves base → mantle and the climb lands you ON the shelf — cutting out the
  // eighteen-step swing round the far side. This is what the six shipped crag cells were always
  // meant to be; they could not be it on a plane, because a column's top comes from the tallest
  // walkable layer beside it and beside a flat shelf there is never one.
  //
  // VERIFIED, NOT ASSERTED. A scan of the finished level for void cells with two walkable
  // neighbours found a maximum height difference of 1.2 anywhere on the cliff — rim-to-rim legs
  // arrive at the height they are joining, so no natural site exists at all. The face a crag
  // climbs has to be authored, and authoring it is what the doubled-back legs above are for.
  for (const i of Object.keys(HOLD).map(Number)) {
    const hold = HOLD[i];
    const cx2 = hold[0], cy2 = hold[1] - 1;   // the single gap cell, rim +1
    set(cx2, cy2, SH[i] + (SH[i + 1] - SH[i]) * 0.5);
    paint(cx2, cy2);
  }

  // Longshadow, the Ghost of the Scarp (E10): he lairs the top switchback (he pounces DOWN the
  // narrow shelves — which are narrow AND above you now). The ascent to the Aerie is
  // bossGate-flagged on him.
  d.pois.boss = { tx: shelves[5][0], ty: shelves[5][1] };
  d.pois.den1 = { tx: shelves[0][0], ty: shelves[0][1] }; // a rest shelf at the foot
  d.pois.forage = [{ tx: shelves[0][0] - 1, ty: shelves[0][1] }];
  // exits: DOWN to the Crossing; UP (top shelf) into the Aerie (gated on Longshadow). Both
  // elevations are the ladder's own — the portal check is |p.elev − portal.elev| < 2, so the
  // up-exit's stale 0 would have been a door that never fires from a shelf 42 units up.
  d.exits = [
    { tx: shelves[0][0], ty: shelves[0][1] + 2, to: 'stonebough', label: 'Down to the Stonebough Crossing ↩', elev: SH[0] },
    { tx: shelves[5][0], ty: shelves[5][1] - 3, to: 'aerie', label: 'Up to the Aerie ↑', elev: SH[5], bossGate: true },
  ];
  return d;
}

// --- ★2 The Aerie (aerie) — the bone-nest summit. -------------------------------------
// (E9) A fortress of branches and bones at the mountain's crown. Stormcrown, the Golden Eagle —
// the mountain king even Skyreaver fears — rules it as the game's optional superboss (tuned ABOVE
// Skyreaver, L40+). Granite/cold-fog mineral palette; falls route to the Crossing (fellThrough).
export function generateAerie(seed) {
  const W = 46, H = 46, cx = 23, cy = 23;
  const d = blank(W, H); // the nest summit carries no climbs — no climb registry needed
  const set = (tx, ty, h) => { if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1) { const i = ty * W + tx; d.tiles[i] = 1; d.heights[i] = h; } };
  const disc = (ccx, ccy, r, h) => { for (let ty = Math.floor(ccy - r); ty <= Math.ceil(ccy + r); ty++) for (let tx = Math.floor(ccx - r); tx <= Math.ceil(ccx + r); tx++) if (Math.hypot(tx - ccx, ty - ccy) <= r) set(tx, ty, h); };
  const box = (bx, by, w, h) => { for (let oy = -w; oy <= w; oy++) for (let ox = -w; ox <= w; ox++) set(bx + ox, by + oy, h); };
  const link = (x0, y0, x1, y1, w, h) => { let x = x0, y = y0, g = 0; box(x, y, w, h); while ((x !== x1 || y !== y1) && g++ < 400) { if (Math.abs(x1 - x) >= Math.abs(y1 - y)) x += Math.sign(x1 - x); else y += Math.sign(y1 - y); box(x, y, w, h); } };
  // The nest: a broad bone-strewn summit disc, void off every edge (the talon-carry drops you off).
  disc(cx, cy, 10, 0);
  const spawnY = cy + 14;
  disc(cx, spawnY, 3, 0);
  link(cx, spawnY - 2, cx, cy + 9, 1, 0);
  d.spawn = { tx: cx, ty: spawnY };
  d.pois.boss = { tx: cx, ty: cy };
  d.props = [
    { id: 'aebone1', kind: 'slab', tx: cx - 4, ty: cy - 3, rot: 0, scale: 1.2 },
    { id: 'aebone2', kind: 'slab', tx: cx + 4, ty: cy - 3, rot: 1, scale: 1.2 },
    { id: 'aebush', kind: 'bush', tx: cx - 6, ty: cy + 5, rot: 0, scale: 0.7 },
  ];
  d.pois.forage = [{ tx: cx - 6, ty: cy + 5 }];
  d.pois.den1 = { tx: cx - 6, ty: cy + 5 };
  // exits: only DOWN to the Crossing (the summit is the top of the spur). W12-A / atlas F7:
  // the label says so out loud — this drop does NOT retrace the Scarp you climbed, so a
  // descent back through the Boneledge means Aerie → Crossing → Scarp (and Longshadow's
  // bossGate will have re-armed if he respawned). Honest signage, no new ledge.
  d.exits = [
    // ARRIVAL_YAW_AWAY. At (cx, spawnY + 2) the descent sat two tiles camera-ward of the wake
    // spot with a wall block on its near diagonal, and the blind critic's note on this frame
    // was "the beam ends in mid-air with no ring": the ring was drawn, whole, and buried
    // behind 2.9 u of rock. cx − 2 keeps it on the spawn's own ledge, two tiles out, with
    // open plateau between it and the lens. shared/levels/aerie.json carries the same tile.
    { tx: cx - 2, ty: spawnY, to: 'stonebough', label: 'Down the long way to the Crossing ↩ (skips the Scarp)', elev: 0 },
  ];
  return d;
}


// --- The Shade Gate (shadegate) — where the sun stops. -------------------------------------
// The leg's FLOOR tier and its catch deck in spirit: it carries no `fellThrough`, exactly as the
// Crossing does, because there is nothing under it to fall to. A long shelf running west off the
// Crossing into the mountain's shadow, with Flintmaw's broken apron at the far end.
export function generateShadegate(seed) {
  const W = 52, H = 40, cy = 20;
  const d = blank(W, H); // a floor tier with no climbs — no climb registry needed
  const set = (tx, ty, h) => { if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1) { const i = ty * W + tx; d.tiles[i] = 1; d.heights[i] = h; } };
  const disc = (ccx, ccy, r, h) => { for (let ty = Math.floor(ccy - r); ty <= Math.ceil(ccy + r); ty++) for (let tx = Math.floor(ccx - r); tx <= Math.ceil(ccx + r); tx++) if (Math.hypot(tx - ccx, ty - ccy) <= r) set(tx, ty, h); };
  // The shelf: a broad terrace running east (the Crossing) to west (the mountain's shadow).
  for (let tx = 5; tx <= W - 6; tx++) for (let w = -3; w <= 3; w++) set(tx, cy + w, 0);
  disc(W - 10, cy, 5, 0); // east arrival deck, from the Crossing's west shelf
  disc(12, cy, 8, 0);     // west apron: Flintmaw's ground, wide enough for a boss to circle
  d.spawn = { tx: W - 10, ty: cy };
  d.pois.boss = { tx: 12, ty: cy };
  d.props = [
    { id: 'sgmarker1', kind: 'slab', tx: W - 14, ty: cy - 2, rot: 0, scale: 1.2 },
    { id: 'sgmarker2', kind: 'slab', tx: 22, ty: cy + 2, rot: 1, scale: 1.1 },
    { id: 'sgbush', kind: 'bush', tx: 12, ty: cy + 6, rot: 0, scale: 0.7 },
  ];
  d.pois.forage = [{ tx: 12, ty: cy + 6 }, { tx: W - 13, ty: cy + 2 }];
  d.pois.den1 = { tx: 12, ty: cy + 6 };
  // exits: back EAST to the Crossing; WEST and in, through the gate into the Cold Marrow.
  d.exits = [
    { tx: W - 12, ty: cy + 2, to: 'stonebough', label: 'Back east to the Stonebough Crossing ↩', elev: 0 },
    { tx: 6, ty: cy, to: 'coldmarrow', label: 'In through the gate, into the Cold Marrow ↓', elev: 0 },
  ];
  return d;
}

// --- The Cold Marrow (coldmarrow) — inside the mountain, no sky. ----------------------------
// INTERIOR, which is the one structural fact that matters here: a fall inside a mountain lands in
// the same mountain, so this zone needs no `fellThrough` routing of its own. It IS, however, where
// the Watcher's Throne falls to, so its catch tile is pinned to a LAID DISC (the gallery floor at
// (cx, cy)) rather than to a rasteriser accident. test/travelgates.mjs EW-5 walks that.
export function generateColdmarrow(seed) {
  const W = 48, H = 48, cx = 24, cy = 24;
  const d = blank(W, H); // interior galleries, all one elevation — no climb registry needed
  const set = (tx, ty, h) => { if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1) { const i = ty * W + tx; d.tiles[i] = 1; d.heights[i] = h; } };
  const disc = (ccx, ccy, r, h) => { for (let ty = Math.floor(ccy - r); ty <= Math.ceil(ccy + r); ty++) for (let tx = Math.floor(ccx - r); tx <= Math.ceil(ccx + r); tx++) if (Math.hypot(tx - ccx, ty - ccy) <= r) set(tx, ty, h); };
  const hall = (x0, y0, x1, y1, w) => { for (let ty = Math.min(y0, y1) - w; ty <= Math.max(y0, y1) + w; ty++) for (let tx = Math.min(x0, x1) - w; tx <= Math.max(x0, x1) + w; tx++) set(tx, ty, 0); };
  // THE GREAT GALLERY, dead centre, and the catch disc for every fall out of the Throne above.
  // Laid at r 7 so the catch tile has six tiles of guaranteed floor around it in every direction:
  // findLandingSpot can never be pushed off a laid disc that wide, which is the whole reason the
  // plan asks for a disc rather than a coordinate that happens to rasterise walkable today.
  disc(cx, cy, 7, 0);
  disc(cx, 9, 4, 0);        // the entry chamber, under the Shade Gate
  disc(cx, H - 9, 4, 0);    // the deep chamber, where the Marrowmother sits
  disc(10, cy, 4, 0);       // a west side gallery (forage)
  hall(cx, 9, cx, cy, 2);   // entry → gallery
  hall(cx, cy, cx, H - 9, 2); // gallery → deep chamber
  hall(10, cy, cx, cy, 2);  // west gallery → gallery
  d.spawn = { tx: cx, ty: 9 };
  d.pois.catch = { tx: cx, ty: cy };
  d.pois.boss = { tx: cx, ty: H - 9 };
  d.props = [
    { id: 'cmpillar1', kind: 'post', tx: cx - 5, ty: cy - 4, rot: 0, scale: 1.4 },
    { id: 'cmpillar2', kind: 'post', tx: cx + 5, ty: cy - 4, rot: 0, scale: 1.4 },
    { id: 'cmbush', kind: 'bush', tx: 10, ty: cy, rot: 0, scale: 0.7 },
  ];
  d.pois.forage = [{ tx: 10, ty: cy }, { tx: cx - 4, ty: cy + 4 }];
  d.pois.den1 = { tx: 10, ty: cy };
  // exits: back UP to the Shade Gate; DOWN and through, out onto the Watcher's Throne.
  d.exits = [
    { tx: cx, ty: 6, to: 'shadegate', label: 'Back out to the Shade Gate ↑', elev: 0 },
    { tx: 9, ty: cy - 1, to: 'watchthrone', label: "Up the marrow stair to the Watcher's Throne ↑", elev: 0 },
  ];
  return d;
}

// --- The Watcher's Throne (watchthrone) — the capstone, under a starless sky. ---------------
// The top of Act IV and the end of the authored content at level 60. An exterior terrace with void
// off every edge, in the Aerie's mould: falls route back DOWN into the Cold Marrow's great gallery
// (`fellThrough`), which is a laid disc, so the catch always resolves on real floor.
export function generateWatchthrone(seed) {
  const W = 46, H = 46, cx = 23, cy = 21;
  const d = blank(W, H); // the throne terrace carries no climbs — no climb registry needed
  const set = (tx, ty, h) => { if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1) { const i = ty * W + tx; d.tiles[i] = 1; d.heights[i] = h; } };
  const disc = (ccx, ccy, r, h) => { for (let ty = Math.floor(ccy - r); ty <= Math.ceil(ccy + r); ty++) for (let tx = Math.floor(ccx - r); tx <= Math.ceil(ccx + r); tx++) if (Math.hypot(tx - ccx, ty - ccy) <= r) set(tx, ty, h); };
  const box = (bx, by, w, h) => { for (let oy = -w; oy <= w; oy++) for (let ox = -w; ox <= w; ox++) set(bx + ox, by + oy, h); };
  const link = (x0, y0, x1, y1, w, h) => { let x = x0, y = y0, g = 0; box(x, y, w, h); while ((x !== x1 || y !== y1) && g++ < 400) { if (Math.abs(x1 - x) >= Math.abs(y1 - y)) x += Math.sign(x1 - x); else y += Math.sign(y1 - y); box(x, y, w, h); } };
  // The throne terrace: a broad disc with nothing off its edges but the drop back into the marrow.
  disc(cx, cy, 11, 0);
  const spawnY = cy + 16;
  disc(cx, spawnY, 3, 0);         // the stair head, out of the Cold Marrow
  link(cx, spawnY - 2, cx, cy + 10, 1, 0);
  d.spawn = { tx: cx, ty: spawnY };
  d.pois.boss = { tx: cx, ty: cy };
  d.props = [
    { id: 'wtthrone', kind: 'slab', tx: cx, ty: cy - 5, rot: 0, scale: 1.6 },
    { id: 'wtward1', kind: 'post', tx: cx - 7, ty: cy + 2, rot: 0, scale: 1.3 },
    { id: 'wtward2', kind: 'post', tx: cx + 7, ty: cy + 2, rot: 0, scale: 1.3 },
    { id: 'wtbush', kind: 'bush', tx: cx - 7, ty: cy + 6, rot: 0, scale: 0.7 },
  ];
  d.pois.forage = [{ tx: cx - 7, ty: cy + 6 }];
  d.pois.den1 = { tx: cx - 7, ty: cy + 6 };
  // exits: only back DOWN to the Cold Marrow. The Throne is the top of the leg, so there is
  // nothing above it and the label says so rather than implying a further door.
  d.exits = [
    { tx: cx - 2, ty: spawnY, to: 'coldmarrow', label: 'Back down the marrow stair ↩', elev: 0 },
  ];
  return d;
}

// ---------------------------------------------------------------------------
// Zone table + entry point
// ---------------------------------------------------------------------------

export const ZONE_DEFS = {
  // P13-2 WP-1G — `town: true` is a NAME for a distinction the code already relies on and
  // could not express. `safe: true` is load-bearing (respawn eligibility, no-aggro bubbles,
  // periscope rules) and five zones carry it — but oakheart, roost and glade are a room, a
  // lookout and a sanctuary, not towns. Declaring the two real towns costs nothing today
  // (respawn.js keeps its safe-based BFS untouched; no new mechanism) and gives the hearth
  // invariant in test/respawn.mjs something to assert against besides a hardcoded list.
  drey: { name: 'The Great Drey', gen: 'drey', safe: true, town: true, level: [1, 99] },
  // TOWN TWO (Boughmarket): the endgame master-crafting hub. As of P13-2 WP-1 it is no
  // longer a side room off the Roothold — the Rootstair surfaces here out of the Sunless
  // Root and the Roothold gate leads on, so every player past Act II walks through it.
  boughmarket: { name: 'The Boughmarket', gen: 'boughmarket', safe: true, town: true, level: [33, 99] },
  // TOWN THREE (the Summit Hold, P13-2 WP-3A): the hold in the roots of the world tree, slotted
  // between the Boughmarket and the Elderwood climb. `town: true` is not decoration here — the
  // hearth invariant (test/respawn.mjs PART A3) asserts every unsafe zone wakes a fully-travelled
  // squirrel in a TOWN, and the Hold takes the whole Elderwood/Spur half of that duty off the
  // Boughmarket the moment this row lands. Band [33,99] like the market: display-only, and
  // W12-A/F9's closed-band rule filters on `!def.safe`, so an open ceiling is legal for a town.
  summithold: { name: 'The Summit Hold', gen: 'summithold', safe: true, town: true, level: [33, 99] },
  oakheart: { name: 'The Heart of the Oak', gen: 'oakheart', safe: true, level: [1, 99] },
  roost: { name: 'The Roost', gen: 'roost', safe: true, level: [1, 99] },
  meadow: { name: 'The Sunlit Meadow', gen: 'meadow', safe: false, level: [1, 5], boss: 'toadking', respawn: 'glade' },
  bramblewood: { name: 'The Bramblewood', gen: 'warren', safe: false, level: [4, 7], boss: 'bramblewarden', respawn: 'glade' },
  cellar: { name: 'The Mossy Cellar', gen: 'rooms', safe: false, level: [6, 9], boss: 'ratking' },
  warren: { name: 'The Tangled Warren', gen: 'warren', safe: false, level: [8, 11], boss: 'broodmother' },
  roots: { name: 'The Hollowed Roots', gen: 'roots', safe: false, level: [10, 14], boss: 'magpie' },
  // W12-A / atlas F9: the band was [12,99] — an open-ended ceiling no other FIELD zone
  // carries, which made a return-only L15 leaf read as endgame content in the periscope
  // survey (sorted by lvl[0], and captioned "Lv 12–99") and on the world map. Closed to
  // [12,16], between its neighbours roots [8,13] and hollowdeep [15,21]. Display only —
  // enemy levels come from POPULATIONS/ENEMY_TYPES, never from the zone band.
  // ZONE REORDER: floor 12 → 13 (the cascade). The CEILING deliberately stays 16 — W12-A/F9's
  // `lv[1] === 16` assertion, and its three companions, all pass unmodified. That is engineered,
  // not lucky: the ladder above was solved backwards from hollowdeep's fixed floor precisely so a
  // wave-12 change landed days ago would not have to be undone.
  canopy: { name: 'The High Canopy', gen: 'canopy', safe: false, level: [13, 16], boss: 'moonowl' },
  glade: { name: 'The Sunlit Glade', gen: 'glade', safe: true, level: [1, 99] },
  firsthollow: { name: 'The First Hollow', gen: 'firsthollow', safe: true, level: [1, 1], safeBubbleR: 10 }, // new-player tutorial nook; a 10-tile no-aggro bubble round the spawn (WP-7) walls the den + Burrnip's nook (~8 tiles out) off from the field mice — its edge lands at the runway elbow, where the corridor turns east into the field
  hollowdeep: { name: 'The Hollow Deep', gen: 'hollowdeep', safe: false, level: [15, 21], boss: 'gnarl' }, // Act II zone 1 — the descent begins (concentric chasm terraces — its own generator, no longer the warren cave)
  rotheart: { name: 'The Rotheart', gen: 'roots', safe: false, level: [21, 27], boss: 'heartofhollowing' }, // Act II zone 2
  sunlessroot: { name: 'The Sunless Root', gen: 'roots', safe: false, level: [27, 33], boss: 'heartrot' }, // Act II zone 3 — also the new Endless Depths entry (WP-4C)

  elderwood1: { name: 'The Roothold', gen: 'elderwood1', safe: false, level: [33, 35], shadowpass: true, boss: 'coilmother', baseY: 0 },
  elderwood2: { name: 'The Underbough', gen: 'elderwood2', safe: false, level: [34, 37], boss: 'sable', baseY: 4.5 },
  elderwood3: {
    name: 'The Spiral', gen: 'elderwood3', safe: false, level: [36, 39], shadowpass: true, boss: 'waxenqueen', baseY: 11.54,
    // Fall-to-below (Phase 2): a leap off the Spiral's void edge routes ONE tier down to
    // the Underbough's catch deck. The destination is author-time + server-owned — the
    // client NEVER names it (HZ-Vertical). voidY is the world-Y plane the faller must sink
    // past before the client claims a fall-out (below the walkway's h=0 foot).
    fellThrough: 'elderwood2', catchTile: { tx: 14, ty: 17 }, catchElev: 0, voidY: -6,
  },
  // Tier 4: Crownreach (E8) — storm-bare exterior crown, route choice, Thornbeak the Impaler.
  // A leap off routes ONE tier down to the Spiral's foot (server-owned; the client never names
  // it). shadowpass: over the open sky, so Skyreaver's shadow still sweeps it.
  elderwood4: {
    name: 'Crownreach', gen: 'elderwood4', safe: false, level: [38, 40], shadowpass: true, boss: 'thornbeak', baseY: 34.54,
    // ⚠ MOVED BY THE COLOSSAL PASS, AND AGAIN BY THE SPIRAL-SPACE PASS. It was { 35, 28 } (the
    // outer lip of the Spiral's first winding at R0 = 6), then { 37, 28 } (the Spiral's own spawn
    // at R0 = 9). It is a tile INSIDE a zone that keeps being rebuilt, and every rebuild reindexes
    // every tile in it — so this is not a coordinate that can be left alone, and a catch tile over
    // void is not a cosmetic bug, it is a player falling out of Crownreach and never landing.
    //
    // (28,48) is the Spiral's ARRIVAL LANDING FOOT at 76×76 — h ≈ 0.05, the bottom of the climb,
    // and the tile the return door hangs off (generateElderwood3's `foot`). It WAS also the
    // Spiral's spawn tile, and the pin used to be described as "pinned to the spawn"; the
    // spawn-ring pass stepped the spawn three tiles up the road (SPAWN_ALONG) and the catch
    // stayed here, deliberately. The foot is what the two justifications actually wanted:
    // semantically it is the bottom of the Spiral (a fall off the crown drops you back to walk
    // it again — the spawn is now part-way up), and structurally it is guaranteed floor at h ≈ 0
    // by the same scorer that picks it off the tiles the rasteriser really laid, AND it is
    // policed on every bake by the exit-elevation gate, because the return door sits on it.
    // (catchElev is a literal 0 and travel() honours it verbatim, so a catch tile that drifts up
    // the climbing landing would place a faller under the floor — another reason it stays at the
    // foot rather than following the spawn.) Verified by an actual drop-through on a live
    // server, not by reading coordinates: see the fall-invariant walk in test/travelgates.mjs.
    fellThrough: 'elderwood3', catchTile: { tx: 28, ty: 48 }, catchElev: 0, voidY: -6,
  },
  // Tier 5: The Sunthrone (E8) — the summit postcard. Skyreaver rules it as an ELITE (noSeal
  // on her type → engaging her never seals the deck, so the payoff view stays enterable). Her
  // talon grab-and-drop routes off the edge (fellThrough → Crownreach). `summit` marks the
  // first-arrival ritual (the Dawnstone + the `summited` flag; game.js onZoneEnter).
  elderwood5: {
    name: 'The Sunthrone', gen: 'elderwood5', safe: false, level: [40, 40], summit: true, boss: 'skyreaver', baseY: 71.05,
    // ⚠ A TILE IN ANOTHER ZONE, AND THAT ZONE JUST GREW 37 UNITS TALLER. It was {30,11} at
    // catchElev 0 — Crownreach's north ascent platform, which was flat when it was written and
    // now stands at h = 37. travel() honours catchElev VERBATIM on the trusted-arrival branch
    // (it skips canMoveTo, the spawn fallback and findLandingSpot), so leaving the 0 there would
    // place every faller off the Sunthrone thirty-seven units UNDER Crownreach's floor.
    //
    // {47,28} at 19 is the EAST ARM NODE: guaranteed floor (a laid disc, not a rasteriser
    // accident), and it is the tier's third beat — which is the plan's rule for where a fall
    // lands. "A fall costs a stretch of rhythm, not a tier": you lose the top half of the
    // Crownreach climb and the whole reconverge ramp, and you land on a landmark you recognise
    // (the thorn rack) rather than in the middle of a road. Policed on every bake by the
    // exit-elevation and ladder gates in test/travelgates.mjs, and verified by an actual
    // drop-through on a live server — see the fall walk there.
    fellThrough: 'elderwood4', catchTile: { tx: 52, ty: 26 }, catchElev: 19, voidY: -6,
  },
  // THE STONEBOUGH SPUR (E9/E10) — the optional mountain wing off Crownreach, tuned ABOVE
  // Skyreaver (L40+), off the critical story path. The Crossing is a mineral FLOOR tier (no
  // fellThrough — it's the catch deck both spur zones fall to). The Scarp + the Aerie carry
  // fellThrough → the Crossing (their falls route back down to it, same server-owned invariant).
  stonebough: { name: 'The Stonebough Crossing', gen: 'stonebough', safe: false, level: [40, 41], baseY: 54.54 },
  scarp: {
    name: 'The Scarp', gen: 'scarp', safe: false, level: [41, 43], stalk: true, boss: 'longshadow', baseY: 54.54,
    fellThrough: 'stonebough', catchTile: { tx: 9, ty: 20 }, catchElev: 0, voidY: -6,
  },
  aerie: {
    name: 'The Aerie', gen: 'aerie', safe: false, level: [43, 45], boss: 'stormcrown', baseY: 96.54,
    fellThrough: 'stonebough', catchTile: { tx: 9, ty: 20 }, catchElev: 0, voidY: -6,
  },
  // ACT IV — THE SHADE (act-scaling §3.2), levels 45 to 60, hung off the Crossing's WEST shelf.
  // NOT ONE OF THESE THREE CARRIES A `baseY`, and none joins ASCENT_TIERS or ASCENT_SPUR. That is
  // the whole structural decision, argued at the generators above: the Sunthrone is the crown of
  // the region full stop (see :3806-3809), EW-4 asserts it, and a fourth tier stacked over the
  // Aerie would collide with it. The Shade goes west instead, off the climb, with the altimeter
  // silent exactly as it is in the Depths. A baseY added here later would be a real regression,
  // not a missing field.
  //
  // Band widths are 5 to 6, which is the Act II trio's cadence and the widest the game already
  // ships; the Spur's two-level bands are two-level GEOMETRY (one deck, one cliff, one nest) and
  // do not stretch. The `level` field is display only, as everywhere else in this table.
  shadegate: { name: 'The Shade Gate', gen: 'shadegate', safe: false, level: [45, 50], boss: 'flintmaw' },
  // The Cold Marrow is INTERIOR, so a fall lands in zone and it needs no fellThrough of its own.
  coldmarrow: { name: 'The Cold Marrow', gen: 'coldmarrow', safe: false, level: [50, 55], boss: 'marrowmother' },
  // The Throne's falls route DOWN into the Cold Marrow's great gallery — a laid disc of radius 7,
  // so the catch tile has six tiles of guaranteed floor around it in every direction and
  // findLandingSpot cannot be pushed off it. EW-5 proves it with an actual drop on a live server.
  watchthrone: {
    name: "The Watcher's Throne", gen: 'watchthrone', safe: false, level: [55, 60], boss: 'graveclaw',
    fellThrough: 'coldmarrow', catchTile: { tx: 24, ty: 24 }, catchElev: 0, voidY: -6,
  },
};

// ── THE ASCENT LADDER ────────────────────────────────────────────────────────────────────
// The climb, in climb order, and the two functions everything that cares about altitude reads
// it through. Deliberately NOT derived from ZONE_EDGES: the spur hangs off Crownreach and the
// graph cannot say which of the three doors out of Crownreach is "up the tree", which is the
// whole distinction the ladder exists to make.
export const ASCENT_TIERS = ['elderwood1', 'elderwood2', 'elderwood3', 'elderwood4', 'elderwood5'];
export const ASCENT_SPUR = ['stonebough', 'scarp', 'aerie'];

// Where a player standing at local elevation `localY` in `zoneId` actually is on the tree.
// Returns null for every zone off the climb — the altimeter is a feature of the Elderwood,
// not a HUD element the Drey has to have an opinion about.
export function ascentAltitude(zoneId, localY) {
  const def = ZONE_DEFS[zoneId];
  if (!def || !Number.isFinite(def.baseY)) return null;
  return def.baseY + (Number.isFinite(localY) ? localY : 0);
}

// The top of the world: the highest point a player can stand on in the region, which is the
// Sunthrone's crown and nothing else (EW-4 asserts that no tier and no spur zone reaches
// higher). This is the altimeter's denominator — the number the climb is measured against —
// so it is a declared constant rather than a per-boot geometry scan: the client holds one
// zone and could never compute it, and a summit whose height is a moving target is not a
// summit. EW-4 re-derives it from the baked geometry every run.
export const ASCENT_SUMMIT_Y = 126.05;

export const ZONE_EDGES = {
  drey: ['meadow', 'oakheart', 'roost'], // D2/D3: the cellar edge is severed — the hatch is an EXIT, not an edge
  oakheart: ['drey'],
  roost: ['drey'],
  meadow: ['drey', 'bramblewood', 'glade'], // D2: the cellar edge goes; the glade edge STAYS (the sanctuary)
  bramblewood: ['meadow', 'cellar'],        // D2: the Bramblewood carries the descent now
  cellar: ['bramblewood', 'warren'],        // D2: reached through the brambles, not off the meadow or the town
  warren: ['cellar', 'roots'],
  roots: ['warren', 'canopy'],        // D4: the hollowdeep fork is gone — the road climbs first
  canopy: ['roots', 'hollowdeep'],    // D4: a through-route into Act II, not a return-only leaf
  glade: ['meadow'],
  firsthollow: ['drey'],
  hollowdeep: ['canopy', 'rotheart'], // D4: entered from the Canopy's far end
  rotheart: ['hollowdeep', 'sunlessroot'],
  // P13-2 WP-1F — THE SURFACING, IN THE GRAPH. Three rows, rewritten together, because
  // assertZoneEdgeSymmetry (server/respawn.js) fails loudly on a half-edit and a one-sided
  // reroute leaves respawn silently wrong in between. The spine used to descend for eight
  // zones and then, at one unmarked door, quietly become a climb; now it descends to the
  // bottom of the world, SURFACES into town two, and everything after that goes up. One
  // reversal, at the emotional low point, into the warmest room in the game.
  sunlessroot: ['rotheart', 'boughmarket'], // the Rootstair out of the Sunbeam Alcove; the Depths tail still hangs off here
  // THE ELDERWOOD ascent chain (finite, one road up in the MVP spine), now entered from the
  // Boughmarket rather than straight off the Sunless Root.
  // P13-2 WP-3D — THE SUMMIT HOLD IS SPLICED INTO THE SPINE. Three rows again, rewritten
  // together for the same reason WP-1F's three were: assertZoneEdgeSymmetry (server/respawn.js)
  // fails loudly on a half-edit, and a one-sided splice leaves respawn silently wrong in
  // between. The market↔Roothold edge is REPLACED, not supplemented — two roads from town two
  // to the climb would make the Hold optional, and a town nobody has to walk through is the
  // exact problem this plan opened by naming (it is what the Boughmarket used to be).
  elderwood1: ['summithold', 'elderwood2'],
  boughmarket: ['sunlessroot', 'summithold'], // town two: still a spine node — the Hold is the next stop up
  summithold: ['boughmarket', 'elderwood1'],  // town three: the last roof before the climb
  elderwood2: ['elderwood1', 'elderwood3'],
  elderwood3: ['elderwood2', 'elderwood4'], // the crown ascent opens once the Waxen Queen falls (E8)
  // THE CANOPY CROWN (E8, levels 4-5) + the Stonebough Spur branch (E9) off Crownreach.
  elderwood4: ['elderwood3', 'elderwood5', 'stonebough'],
  elderwood5: ['elderwood4'], // the summit — one road up, the top of the world
  // THE STONEBOUGH SPUR (E9/E10): the optional mountain wing off Crownreach.
  stonebough: ['elderwood4', 'scarp', 'shadegate'], // ACT IV: the Crossing grows a third door, west
  scarp: ['stonebough', 'aerie'],
  aerie: ['scarp'], // the spur summit — Stormcrown's nest
  // ACT IV — THE SHADE (act-scaling §3.2). A LINE running west and down off the Crossing, with no
  // branch and no shortcut: the Gate, the Marrow, the Throne. Both directions on every row, because
  // assertZoneEdgeSymmetry (server/respawn.js) fails loudly on a half-edit and a one-sided reroute
  // leaves respawn silently wrong in between.
  shadegate: ['stonebough', 'coldmarrow'],
  coldmarrow: ['shadegate', 'watchthrone'],
  watchthrone: ['coldmarrow'], // the capstone — nothing above it
};

// Hand-laid world-map coordinates (W8): a stylized "hand-drawn forest map" node
// layout, NOT an auto/force layout — the zone set is small and stable, so authored
// positions read far cleaner than any solver. Normalized [0..1] with y increasing
// DOWNWARD (deeper = lower on the map): the safe surface town sits up top, the
// adventure zones descend, and Act II sinks toward the bottom-right where the
// Endless Depths spiral tail hangs off its entry zone (sunlessroot). Every
// ZONE_DEFS entry MUST have a position here — test/flows.js asserts it, so a newly
// added zone that forgets its map dot fails the suite (that's the point). Depths
// landings are NOT listed (they're instanced/ephemeral — drawn as the spiral tail).
export const ZONE_MAP_POS = {
  firsthollow: [0.16, 0.09],
  oakheart:    [0.60, 0.09],
  roost:       [0.80, 0.14],
  drey:        [0.46, 0.21],
  glade:       [0.14, 0.29], // KEPT and nudged: aside and ABOVE the field, off the spine
  meadow:      [0.28, 0.36], // keeps meadow→glade short and meadow→bramblewood clearly downward
  bramblewood: [0.24, 0.50], // pulled onto the spine below the meadow
  cellar:      [0.48, 0.60], // THE BIG MOVE — it hangs off the Bramblewood now, not off the town
  warren:      [0.52, 0.66],
  roots:       [0.66, 0.70],
  canopy:      [0.56, 0.50], // up-and-left of the roots — the CLIMB — and a through-node now
  hollowdeep:  [0.74, 0.74], // D4: entered from the Canopy's far end, not from the Roots
  rotheart:    [0.83, 0.86],

  sunlessroot: [0.71, 0.95],
  // The Elderwood climbs UP off the Sunless Root — a RISING spiral tail (y decreasing =
  // higher on the map), the mirror of the Depths' descending tail rooted on the same node.
  elderwood1:  [0.60, 0.86],
  // P13-2 WP-1H: the Boughmarket is the hinge of the spine now — the Sunless Root surfaces
  // INTO it and the Roothold leads on FROM it — so its dot slides down-and-east toward the
  // zone it surfaces from. The one tolerated crossing (rotheart-sunlessroot ×
  // elderwood1-boughmarket) survives the move and no new one appears; test/flows.js counts.
  boughmarket: [0.80, 0.92],
  // P13-2 WP-3D: the Hold sits ON the market→Roothold line it replaces, so the spliced spine
  // draws as one continuous rising tail and no NEW crossing appears — the budget in
  // test/flows.js stays at the single pre-existing rotheart-sunlessroot × elderwood1-* one,
  // which now runs against elderwood1-summithold instead of elderwood1-boughmarket. Nudged a
  // touch above the straight line so the three dots read as a curve, not a collinear smear.
  summithold:  [0.70, 0.895],
  elderwood2:  [0.52, 0.78],
  elderwood3:  [0.45, 0.70],
  elderwood4:  [0.39, 0.62], // Crownreach — the storm-bare crown
  elderwood5:  [0.33, 0.54], // The Sunthrone — the summit, top of the rising tail
  // The Stonebough Spur branches WEST off Crownreach into the mountain (a separate stone tail).
  stonebough:  [0.28, 0.66], // the Crossing — the bough into stone
  scarp:       [0.19, 0.60], // ★1 the Scarp — the crag cliff
  aerie:       [0.11, 0.53], // ★2 the Aerie — Stormcrown's summit nest
  // ACT IV — THE SHADE. The empty SOUTH-WEST quadrant, which is the only free real estate left on
  // the map, and the one direction a tail off the Crossing [0.28, 0.66] crosses nothing: the
  // nearest edges are meadow [0.28, 0.36] -> bramblewood [0.24, 0.50] and bramblewood -> cellar
  // [0.48, 0.60], both north and east of these three dots. test/flows.js's crossing budget allows
  // at most the one known crossing and it is re-run against these coordinates, not trusted.
  shadegate:   [0.17, 0.74], // where the sun stops, west and below the Crossing
  coldmarrow:  [0.09, 0.81], // inside the mountain
  watchthrone: [0.04, 0.90], // the capstone, at the map's far corner
};
// The zone the Endless Depths descends from (WP-4C: relocated Canopy→Sunless Root).
// The world map draws the depths as a spiral tail rooted at this node.
export const DEPTHS_ENTRY_ZONE = 'sunlessroot';

// --- Endless Depths (P7): instanced procedural landings past the L15 frontier ---------------
// Landing ids are `depths:<N>` with an optional shard suffix `#<s>`. The shard NEVER reaches
// generation — every shard of landing N is byte-identical (HZ-A: the client regenerates locally
// from the id, so server-only generation would desync).
export function parseDepthsId(id) {
  const m = /^depths:(\d+)(?:#(\d+))?$/.exec(String(id));
  if (!m) return null;
  return { landing: Number(m[1]), shard: m[2] !== undefined ? Number(m[2]) : 0 };
}

// WP-4 / R5 — Endless Depths STRATA BANDING. Landings band every 5: band = floor((N-1)/5).
// Bands 0–4 are the five named strata; deeper landings (band ≥ 5) keep reading as "The Dark
// Below" (the dark is endless) and fall back to the cold default palette client-side. The
// band drives BOTH the on-screen strata NAME (via zoneDefOf below — the HUD zone banner, the
// "Return —" portal label, and any zone-name read inherit it for free) AND the banded paint
// /props in generateDepthsLanding. One band function, server + client identical (HZ-A).
export const DEPTHS_STRATA = ['Root Strata', 'Fungal Strata', 'Crystal Strata', 'Ember Strata', 'The Dark Below'];
export function depthsBand(N) { return Math.max(0, Math.floor((Number(N) - 1) / 5)); }
// Total for every N≥1: a landing past the last named band clamps to "The Dark Below".
export function depthsStrataName(N) { return DEPTHS_STRATA[Math.min(DEPTHS_STRATA.length - 1, depthsBand(N))]; }

// A zone def for any id — the static ZONE_DEFS entry, or a synthesized one for a depths landing
// or a climb bough. Server AND client naming both come from here. safe:false makes the existing
// death-to-Drey rule and the periscope's unsafe-zone gate work with NO new code (HZ-B).
export function zoneDefOf(zoneId) {
  // THE ENDLESS CLIMB, checked first only because it is cheaper to read that way; the two
  // parsers are mutually exclusive by regex. No `baseY` and no `summit` flag: a bough is NOT a
  // zone the ascent ladder can see (plan §2.3, and EW-6 in test/travelgates.mjs pins it), and
  // it must never re-fire elderwood5's one-time summit ritual.
  const cp = parseClimbId(zoneId);
  if (cp) {
    const B = cp.bough;
    // The DISPLAYED level and the FOUGHT level (server/climb.js's `scale.lv`) are the same
    // constant read twice rather than the same number typed twice — the Depths' standing hazard,
    // deleted by construction. See CLIMB_LEVEL_BASE.
    // The reach NAME rides in this one string, so "you fell out of The Cloudline · Bough 13" is
    // legible everywhere a zone name shows (HUD banner, the "Back to" label, the death line) with
    // no consumer change at all. Colon + middle dot, never an em dash (test/noemdash.mjs).
    return {
      name: `The Endless Climb: ${climbReachName(B)} · Bough ${B}`,
      safe: false,
      gen: 'climb',
      level: [CLIMB_LEVEL_BASE + B, CLIMB_LEVEL_BASE + 2 + B],
    };
  }
  const dp = parseDepthsId(zoneId);
  if (!dp) return ZONE_DEFS[zoneId];
  const N = dp.landing;
  // WP-4C / HZ-4-D: the Depths entry moved from the Canopy (L15) to the Sunless Root (L33) — this
  // offset MUST move in the same commit as game.js travel()'s gate-quest swap (main7 → main10), or
  // landing 1 stops reading as "the new frontier+1" and every displayed Depths level desyncs.
  // R5: the band NAME rides here, so "you died in Ember Strata · Landing 16" is legible everywhere
  // the zone name shows (HUD banner, Return label). Kept as one string so no consumer needs a change.
  return { name: `The Endless Depths: ${depthsStrataName(N)} · Landing ${N}`, safe: false, gen: 'depths', level: [33 + N, 35 + N] };
}

// Zone names carry a capitalised article ("The Sunless Root"). Mid-sentence in an exit
// label that reads wrong ("Back to The Sunless Root"), so drop the capital — the rest of
// the exit table already writes "Down to the Spiral", "Back to the Canopy".
function lowerArticle(name) { return String(name).replace(/^The /, 'the '); }

// A small (~34×44) landing, keyed on the CANONICAL landing id. Alternates a rooms floor and a
// warren cave for variety; both are inherently reachable (chained rooms / largest-region caves).
// Two exits: a return burrow near spawn → DEPTHS_ENTRY_ZONE (the surface you dived in by,
// currently the Sunless Root), and a descent hatch at the far POI → N+1.
// W12-A / atlas F3: the burrow used to hardcode `canopy` — a leftover from before WP-4C
// moved the entry off the Canopy. It surfaced divers five zones away from the hatch they
// came down. Both target AND label now derive from DEPTHS_ENTRY_ZONE, so the next entry
// relocation carries the return with it. Landings are NEVER baked (generateZone intercepts
// a `depths:` id before the BAKED lookup, and shared/levels holds no landing file), so this
// fix reaches production with no re-bake.
function generateDepthsLanding(N, worldSeed) {
  const seed = (worldSeed ^ hashStr('depths:' + N)) >>> 0;
  const d = (N % 2 === 0) ? generateRooms(seed, 34, 40) : generateWarren(seed, 32, 44);
  d.id = 'depths:' + N;
  const far = (d.pois && d.pois.boss) ? d.pois.boss : { tx: d.spawn.tx, ty: d.spawn.ty };
  // return burrow: first floor tile 2-6 steps from spawn (clear of the 1.6u arrival portal-lock)
  let burrow = { tx: d.spawn.tx, ty: d.spawn.ty };
  for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    let done = false;
    for (let k = 2; k <= 6 && !done; k++) {
      const tx = d.spawn.tx + ax * k; const ty = d.spawn.ty + ay * k;
      if (isFloor(d, tx, ty)) { burrow = { tx, ty }; done = true; }
    }
    if (done) break;
  }
  d.exits = [
    { tx: burrow.tx, ty: burrow.ty, to: DEPTHS_ENTRY_ZONE, label: `Back to ${lowerArticle(zoneDefOf(DEPTHS_ENTRY_ZONE).name)} ↑` },
    { tx: far.tx, ty: far.ty, to: 'depths:' + (N + 1), label: 'Descend deeper ↓' },
  ];
  raiseTerrain(d, mulberry32(seed ^ 0x7e11a9), TERRAIN.depths, isClimbable);   // before the paint: only bare floor is raised
  dressDepthsLanding(d, N, seed); // WP-4B — strata paint/props (deterministic in N, all-walkable)
  return d;
}

// The tile-type defs the banded strata paint. BOTH are WALKABLE — reachability is never
// severed by this decorator (nothing here writes a wall or a non-walkable cell), only look
// changes. glowmoss glows green out of the box (EMISSIVE_TILE_KEYS, WP-1); embervein carries
// emissive:true so the WP-1 glow mesh lights it — its glow COLOUR comes from the per-band
// ZONE_ART entry, so those cells read ember-orange, not green.
const STRATA_TILE = {
  glowmoss:  { key: 'glowmoss',  label: '🌟 Glow-moss',  walkable: true, heightDelta: 0, materialId: 0, hex: 0x6fd08a },
  embervein: { key: 'embervein', label: '🔥 Ember vein', walkable: true, heightDelta: 0, materialId: 0, hex: 0xd8642a, emissive: true },
};
function paintFloorStyle(d, tx, ty, styleId) {
  if (!d.floorStyle) d.floorStyle = new Uint8Array(d.W * d.H);
  d.floorStyle[ty * d.W + tx] = styleId;
}
function paintStrataType(d, tx, ty, def) {
  if (!d.tileType) d.tileType = new Uint8Array(d.W * d.H);
  if (!d.tileTypes) d.tileTypes = [];
  let e = d.tileTypes.find((t) => t.key === def.key);
  if (!e) { e = { id: d.tileTypes.length + 1, ...def }; d.tileTypes.push(e); }
  d.tileType[ty * d.W + tx] = e.id;
}

// WP-4B — vary a landing's PAINT + PROPS by strata band. Every channel is cosmetic
// (floorStyle), a WALKABLE tile-type (glowmoss/embervein), or a non-blocking prop, so the
// two-exit contract and checkZoneReachable hold BY CONSTRUCTION — this function cannot strand
// a tile. Deterministic in N: the RNG is seeded from the landing seed + band only (never the
// shard), so every shard of landing N paints byte-identically (HZ-A).
function dressDepthsLanding(d, N, seed) {
  const band = depthsBand(N);
  const rng = mulberry32((seed ^ hashStr('strata:' + band)) >>> 0);
  const W = d.W, H = d.H;
  const floors = [];
  for (let ty = 1; ty < H - 1; ty++) for (let tx = 1; tx < W - 1; tx++) if (isFloor(d, tx, ty)) floors.push([tx, ty]);
  if (!floors.length) return d;
  d.props = d.props || [];
  let pc = 0;
  const pick = () => floors[(rng() * floors.length) | 0];
  const nfrac = (p) => Math.floor(floors.length * p);
  const scatterStyle = (styleId, p) => { for (let i = 0; i < nfrac(p); i++) { const [tx, ty] = pick(); paintFloorStyle(d, tx, ty, styleId); } };
  const scatterType = (def, p) => { for (let i = 0; i < nfrac(p); i++) { const [tx, ty] = pick(); paintStrataType(d, tx, ty, def); } };
  const scatterProp = (n, kind, min, span, color) => { for (let i = 0; i < n; i++) { const [tx, ty] = pick(); d.props.push({ id: 'sd' + (pc++), kind, tx, ty, rot: rng() * 6.28, scale: min + rng() * span, color }); } };
  const seamType = (def, seams, total) => {
    const per = Math.max(1, Math.floor(total / seams));
    for (let s = 0; s < seams; s++) {
      let fx = 0, fy = 0;
      { const [sx, sy] = pick(); fx = sx; fy = sy; }
      let a = rng() * 6.28;
      for (let i = 0; i < per; i++) {
        const px = Math.round(fx), py = Math.round(fy);
        if (px > 0 && py > 0 && px < W - 1 && py < H - 1 && isFloor(d, px, py)) paintStrataType(d, px, py, def);
        a += (rng() - 0.5) * 0.8;                       // a vein wanders; it does not zig-zag
        fx += Math.cos(a); fy += Math.sin(a);
        if (fx < 1 || fy < 1 || fx > W - 2 || fy > H - 2) { const [nx, ny] = pick(); fx = nx; fy = ny; a = rng() * 6.28; }
      }
    }
  };
  const clumpType = (def, blobs, total) => {
    const per = Math.max(1, Math.floor(total / blobs));
    const r = Math.max(1, Math.round(Math.sqrt(per / 2.6)));
    for (let b = 0; b < blobs; b++) {
      const [cx, cy] = pick();
      let n = 0;
      for (let dy = -r; dy <= r && n < per; dy++) {
        for (let dx = -r; dx <= r && n < per; dx++) {
          if (dx * dx + dy * dy > r * r + 1) continue;
          const px = cx + dx, py = cy + dy;
          if (px < 1 || py < 1 || px >= W - 1 || py >= H - 1) continue;
          if (!isFloor(d, px, py)) continue;
          paintStrataType(d, px, py, def); n++;
        }
      }
    }
  };

  if (band === 0) {
    scatterStyle(2 /* dirt */, 0.20);
  } else if (band === 1) {
    scatterStyle(5 /* moss */, 0.24);
    clumpType(STRATA_TILE.glowmoss, 4, nfrac(0.12));
  } else if (band === 2) {
    scatterStyle(3 /* stone */, 0.30);
  } else if (band === 3) {
    scatterStyle(7 /* ash */, 0.34);
    seamType(STRATA_TILE.embervein, 2, nfrac(0.10));
  } else {
    scatterStyle(3 /* stone */, 0.08);
  }

  // R5 THRESHOLD LANDING — the first landing of a NEW band gets a band-gate ARCH at the
  // entry (spawn): two posts + a lintel plank — a doorframe you cross INTO the new stratum,
  // so the transition is an event, not a blend (the hard palette cut is automatic: the
  // palette pick reads the band). Built from the shipped primitive-prop vocabulary and
  // non-blocking, so reachability is untouched. Fires at every band boundary (6/11/16/21/…).
  if (N > 1 && depthsBand(N) !== depthsBand(N - 1)) {
    const GATE = [0x6a4a30, 0x7fd090, 0x9fb8e0, 0xc06038, 0x2a2e3a][Math.min(4, band)];
    const sx = d.spawn.tx, sy = d.spawn.ty;
    d.props.push({ id: 'sdgateL', kind: 'post', tx: sx - 1, ty: sy, color: GATE });
    d.props.push({ id: 'sdgateR', kind: 'post', tx: sx + 1, ty: sy, color: GATE });
    d.props.push({ id: 'sdgateT', kind: 'plank', tx: sx, ty: sy, color: GATE, elev: 2.7, scale: 2.2 });
  }
  return d;
}

// --- THE ENDLESS CLIMB (P-EC): instanced procedural BOUGHS above the Sunthrone ---------------
//
// The Endless Depths, mirrored upward. Everything in this block is a field-for-field twin of the
// `depths:` block directly above it, and it is written that way ON PURPOSE: two endless ladders
// whose parsers, banding or naming disagree would be two bug surfaces instead of one. Read the
// Depths block first and this one holds no surprises.
//
// ⚠ THE LOAD-BEARING DECISION, AND IT IS A DECISION, NOT AN OVERSIGHT (plan §2.3).
// A bough has NO `ZONE_DEFS` entry and therefore NO `baseY`. It is not on the ascent ladder:
//   · `ascentAltitude('climb:7', y)` hits its own `!def` branch and returns null, so the
//     altimeter blanks in the sky with no change to hud.js's arithmetic;
//   · `ASCENT_TIERS` / `ASCENT_SPUR` gain nothing, so test/travelgates.mjs EW-4 runs
//     byte-identically and the invariant it guards ("nothing stands above the Sunthrone")
//     stays literally true: the tree's measurable height still ends at the crown;
//   · EW-3, terrainholes, pondwater, patrolpaths, ambient, music and flows all iterate
//     `Object.keys(ZONE_DEFS)`, and a synthesized family never joins it, so the whole feature
//     costs those suites zero lines.
// The fiction that makes that honest: the Climb is not a taller part of the same tree, it is the
// cloud country ABOVE the crown, and it is counted in boughs the way the Depths are counted in
// landings rather than measured in the tree's own units. EW-6 in test/travelgates.mjs pins all
// of it, so the next worker who wants an altimeter reading up here trips a gate instead of
// quietly adding a baseY.
//
// The zone the Endless Climb ascends from: the Sunthrone's beacon. The Skyward Door is injected
// server-side at `elderwood5`'s existing `pois.beacon` rather than authored into the baked
// level, so shipping the sky costs no re-bake of the one zone EW-3/EW-4/EW-5 all pin (plan §2.2).
export const CLIMB_ENTRY_ZONE = 'elderwood5';

// THE ONE NUMBER, DECLARED ONCE. Bough mobs are CLIMB_LEVEL_BASE + N, one bough above the
// Aerie's 43-45 band, so bough 1 reads L46 and bough 15 reads L60 — the L45-to-L60 ladder the
// authored game does not have yet.
//
// This is the plan's one deliberate improvement on the Depths (§3.8). The Depths write `33 + N`
// TWICE — once in `zoneDefOf` for the DISPLAYED level and once in `depthsPopulation`'s
// `scale.lv` for the FOUGHT level (shared/dungeon.js:4063, server/depths.js:66-72) — and both
// of those sites carry a comment begging the next reader to move them together, because WP-4C
// had to and "landing 1 reads L34 and fights like L16" is what happens when one moves alone.
// Single-sourcing it deletes that hazard: `server/climb.js` IMPORTS this constant for its
// `scale.lv` and never types the number, test/climbscale.js asserts against the import, and the
// future move to 60 (when authored content reaches 60) is a one-line edit plus the
// `char.reentryClimb` waypoint migration instead of a two-places-or-desync trap.
// ACT IV MOVED IT FROM 45 TO 60, AND THIS IS THE EVENT THE PARAGRAPH ABOVE WAS WRITTEN FOR.
// The Climb was authored as "the level-45-to-60 ladder the authored game does not have yet", and
// that second half has now stopped being true: the Shade Gate, the Cold Marrow and the Watcher's
// Throne are that ladder, authored, with a chapter spine over them. Left at 45 the Climb would be
// a SECOND claim on the same fifteen levels, which is the exact thing the Climb plan's §3.8
// pre-authorized this move to prevent. At 60, bough 1 reads L61 and the Climb becomes the
// post-cap ladder, which is the role an endless family should have.
//
// It is one line because the constant is declared once and imported everywhere (server/climb.js
// for the FOUGHT level, zoneDefOf above for the DISPLAYED one), which is what this comment has
// been promising since the Climb shipped. The other half is the `char.reentryClimb` waypoint
// reset in server/persistence.js (climbV), on WP-4C's `char.reentry` precedent: the RECORD is
// left alone because it is the leaderboard's permanent history, and only the waypoint moves.
export const CLIMB_LEVEL_BASE = 60;

// Bough ids are `climb:<N>` with an optional shard suffix `#<s>`. The shard NEVER reaches
// generation — every shard of bough N is byte-identical (HZ-A: the client regenerates locally
// from the id, so server-only generation would desync). Exactly `parseDepthsId`'s shape, with one
// addition: a `startsWith` guard ahead of the regex, because this parser lands on two genuinely hot
// paths that `parseDepthsId` does not share. `fallTargetOf` is read per player per tick (the
// `canLeap` gate, server/game.js:2293) and twice more in every zonePayload, and `zoneDefOf` is read
// on every zone-name resolution. Every id that reaches either is, overwhelmingly, a static zone
// name, and the guard rejects those with a string compare instead of a regex exec plus a match
// object. Costs one line; keeps the feature's per-tick cost at zero rather than "probably fine".
export function parseClimbId(id) {
  const s = String(id);
  if (!s.startsWith('climb:')) return null;
  const m = /^climb:(\d+)(?:#(\d+))?$/.exec(s);
  if (!m) return null;
  return { bough: Number(m[1]), shard: m[2] !== undefined ? Number(m[2]) : 0 };
}

// THE FIVE REACHES, banded by the Depths' own band function: band = floor((N-1)/5). Bands 0-4
// are the five named reaches; higher boughs keep reading as "The Empty Above" (the sky is
// endless, exactly as "The Dark Below" is) and fall back to a guaranteed pale palette
// client-side. The band drives BOTH the on-screen reach NAME (via zoneDefOf below, so the HUD
// zone banner, the "Back to" portal label and any zone-name read inherit it for free) AND the
// banded paint/props in dressClimbBough. One band function, server + client identical (HZ-A).
// EXPORTED so the no-em-dash fence can walk it as a table rather than grep for it.
export const CLIMB_REACHES = ['Leafwake', 'The Windward', 'The Cloudline', 'The Frostbough', 'The Empty Above'];
export function climbBand(N) { return Math.max(0, Math.floor((Number(N) - 1) / 5)); }
// Total for every N>=1: a bough past the last named band clamps to "The Empty Above".
export function climbReachName(N) { return CLIMB_REACHES[Math.min(CLIMB_REACHES.length - 1, climbBand(N))]; }

const CLIMB_W = 48, CLIMB_H = 48;
const CLIMB_ROUND = 5.3, CLIMB_OUT = 12;   // tiles from the middle of the trunk: the pegs, and the forks
const CLIMB_SHELF_DROP = 5;                // the wind shelf hangs 5 below its fork: >= the glide takeoff's 4

function generateClimbBough(N, worldSeed) {
  const seed = (worldSeed ^ hashStr('climb:' + N)) >>> 0, rng = mulberry32(seed), W = CLIMB_W, H = CLIMB_H, cx = W / 2, cy = H / 2;
  const d = blankElderwood(W, H), P = polar(cx, cy), ways = [], nodes = []; d.id = 'climb:' + N;
  const turn = rng() < 0.5 ? 1 : -1, grade = () => 0.36 + rng() * 0.08, rad = Math.PI / 180;
  const way = (id, k, p, more) => ways.push({ id, k, a: 'join', z: 'join', p, ...more });
  let a = 35 + rng() * 20, h = 0;   // the way in is always on the near side, with the trunk before you
  const P1 = (off, r, y, w) => P(a + turn * off, r, y, w);
  // THE ARRIVAL LIMB
  const deck = P.tile(a, 17), leaf = P.tile(a, 20);   // (further out than anything overhead)
  way('deck', 'limb', [P1(0, 21.4, 0, 2.1), P1(0, 17.4, 0, 3.3), P1(0, 13, 0, 2.1), P1(0, 10.2, 0, 2)], { a: 'tip' });
  { const up = 5.6 * grade(); way('in0', 'limb', [P1(2, 10, 0, 1.8), P1(12, 7.7, up / 2, 1.4), P1(28, CLIMB_ROUND, up, 1.5)], { z: 'bole' }); a += turn * 28; h += up; }
  const K = 3 + ((rng() * 2) | 0), ropeAt = 1 + ((rng() * 2) | 0), shelves = [];
  for (let k = 1; k <= K; k++) {
    const shelf = k < K && k !== ropeAt;
    // a fork with a shelf looks straight out along the grid, so its ledge, gap and column all fall on whole tiles
    let sweep = 96 + rng() * 40; if (shelf) { const to = turn * (a + turn * 22); sweep = Math.ceil((to + 84) / 90) * 90 - to; }
    let up = CLIMB_ROUND * sweep * rad * grade(); way('pegs' + k, 'stair', P.round(CLIMB_ROUND, a, a + turn * sweep, h, h + up)); a += turn * sweep; h += up;
    up = 5.6 * grade(); way('out' + k, 'limb', [P1(0, CLIMB_ROUND, h, 1.5), P1(9, 7.8, h + up * 0.5, 1.35), P1(20, CLIMB_OUT - 2.2, h + up, 1.7)], { a: 'bole' }); a += turn * 22; h += up;
    const fork = (id) => { const q = P.tile(a, CLIMB_OUT), o = P(a, 1), y = Math.round(h * 100) / 100, ux = (o[0] - cx) * 0.7, uy = (o[1] - cy) * 0.7; h = y; way(id, 'limb', [[q.tx - ux, q.ty - uy, y, 2.9], [q.tx + ux, q.ty + uy, y, 2.9]], shelf || k === K ? {} : { z: 'tip' }); nodes.push({ ...q, h: y, a }); return nodes.at(-1); };
    let n = fork('fork' + k);
    if (shelf) shelves.push(n);
    if (k === K) break;
    if (k === ropeAt) { up = 8.6 * grade(); way('rope', 'rope', [P1(11, CLIMB_OUT, h, 0.95), P1(34, CLIMB_OUT - 0.9, h + up / 2, 0.95), P1(57, CLIMB_OUT, h + up, 0.95)], { sag: 0.5 }); a += turn * 68; h += up; n = fork('far'); }
    up = 5.6 * grade(); way('in' + k, 'limb', [P1(4, CLIMB_OUT - 2.2, h, 1.7), P1(16, 7.8, h + up * 0.5, 1.35), P1(30, CLIMB_ROUND, h + up, 1.5)], { z: 'bole', ...(k === ropeAt ? { knots: [0.42] } : {}) }); a += turn * 30; h += up;
  }

  // THE WIND SHELF, hung off a fork over the drop, CLIMB_SHELF_DROP below it. On FOOT by a limb that doubles back down to it;
  // by GLIDE off the lip on the fork's other side, with open air between; by CLIMB back up the one bark cell between them.
  d.pois.glide = []; d.pois.apron = [];
  const cols = [];
  shelves.forEach((n, i) => {
    const ox = n.tx - cx, oy = n.ty - cy, U = Math.abs(ox) >= Math.abs(oy) ? [Math.sign(ox), 0] : [0, Math.sign(oy)], V = [-U[1] * turn, U[0] * turn], low = Math.round((n.h - CLIMB_SHELF_DROP) * 100) / 100;
    const L = (u, v, y, w) => [n.tx + U[0] * u + V[0] * v, n.ty + U[1] * u + V[1] * v, y, w], T = (u, v) => ({ tx: n.tx + U[0] * u + V[0] * v, ty: n.ty + U[1] * u + V[1] * v });
    way('down' + i, 'limb', [L(0.8, 2.2, n.h, 1), L(1.4, 5.4, n.h - 1.2, 0.95), L(3.8, 7.4, n.h - 2.3, 0.95), L(6.6, 6.2, n.h - 3.4, 0.95), L(6.9, 3.4, n.h - 4.4, 0.95), L(5.6, 1.2, low, 1.1)]);
    way('shelf' + i, 'limb', [L(5, 0.6, low, 1.4), L(5, -0.3, low, 1.4)]);
    way('lip' + i, 'limb', [L(1.2, -2.4, n.h, 1.1), L(3, -3.7, n.h, 1), L(5, -4, n.h, 0.95)]);
    d.pois.glide.push(T(5, -4)); d.pois.apron.push(T(5, 0)); cols.push([T(3, 0), low]);
  });
  const top = nodes.at(-1);
  d.pois.boles = [{ x: cx, y: cy, r: 3.7, h0: -34, h1: Math.round(top.h) + 24, over: 14 }];
  layWays(d, ways);
  // the bark column, laid last so nothing covers it
  for (const [t, low] of cols) barkClimb(d, t.tx, t.ty, low);

  d.spawn = deck; d.pois.deck = { ...deck };
  d.pois.knothole = { tx: top.tx, ty: top.ty };
  if (d.pois.apron.length) d.pois.shelf = { ...d.pois.apron[0] };   // (a place by name, for a camera to be sent to)
  d.pois.boughs = nodes.map((n) => ({ tx: n.tx, ty: n.ty }));
  d.pois.forage = [P.tile(a, CLIMB_OUT + 1), { tx: nodes[0].tx, ty: nodes[0].ty }];
  // Both the target and the label of the way home come from CLIMB_ENTRY_ZONE, so moving the entry moves them.
  d.exits = [
    { ...leaf, to: CLIMB_ENTRY_ZONE, label: `Back to ${lowerArticle(zoneDefOf(CLIMB_ENTRY_ZONE).name)} ↓`, elev: 0 },
    { tx: top.tx, ty: top.ty, to: 'climb:' + (N + 1), label: 'Climb higher ↑', elev: standAt(d, top, top.h) },
  ];
  dressClimbBough(d, N, seed);   // banded paint + props, deterministic in N, every type walkable
  return d;
}

// The tile types the banded reaches paint. BOTH ARE WALKABLE, the same absolute constraint the
// Depths' strata paint carries (shared/dungeon.js:4109): nothing in the decorator may write a wall
// or a non-walkable cell, so reachability cannot be severed by dressing. Only the look changes.
const BOUGH_TILE = {
  leafdrift: { key: 'leafdrift', label: '🍃 Leaf drift', walkable: true, heightDelta: 0, materialId: 0, hex: 0x6f9a32 },
  rime:      { key: 'rime',      label: '🧊 Rime',        walkable: true, heightDelta: 0, materialId: 0, hex: 0xcfe2f0 },
};

// Vary a bough's PAINT and PROPS by reach band: leaves thin out, the wood goes pale, ice appears,
// and past band 4 there is bare wood and nothing else. Same shape as dressDepthsLanding, same
// guarantees: every channel is cosmetic (floorStyle), a WALKABLE tile type, or a non-blocking prop,
// so the two-exit contract and checkZoneReachable hold BY CONSTRUCTION. Deterministic in N: the RNG
// is seeded from the bough seed and the band only, never the shard, so every shard of bough N
// paints byte-identically (HZ-A).
function dressClimbBough(d, N, seed) {
  const band = climbBand(N);
  const rng = mulberry32((seed ^ hashStr('reach:' + band)) >>> 0);
  const W = d.W, H = d.H;
  const floors = [];
  for (let ty = 1; ty < H - 1; ty++) for (let tx = 1; tx < W - 1; tx++) if (isFloor(d, tx, ty) && !onSteps(d, tx, ty) && !isClimbable(d, tx, ty)) floors.push([tx, ty]);
  if (!floors.length) return d;
  d.props = d.props || [];
  let pc = 0;
  const pick = () => floors[(rng() * floors.length) | 0];
  const nfrac = (p) => Math.floor(floors.length * p);
  const scatterStyle = (styleId, p) => { for (let i = 0; i < nfrac(p); i++) { const [tx, ty] = pick(); paintFloorStyle(d, tx, ty, styleId); } };
  const scatterProp = (n, kind, min, span, color) => { for (let i = 0; i < n; i++) { const [tx, ty] = pick(); d.props.push({ id: 'cb' + (pc++), kind, tx, ty, rot: rng() * 6.28, scale: min + rng() * span, color }); } };
  const clumpType = (def, blobs, total) => {
    const per = Math.max(1, Math.floor(total / blobs));
    const r = Math.max(1, Math.round(Math.sqrt(per / 2.6)));
    for (let b = 0; b < blobs; b++) {
      const [ccx, ccy] = pick();
      let n = 0;
      for (let dy = -r; dy <= r && n < per; dy++) for (let dx = -r; dx <= r && n < per; dx++) {
        if (dx * dx + dy * dy > r * r + 1) continue;
        const px = ccx + dx, py = ccy + dy;
        if (px < 1 || py < 1 || px >= W - 1 || py >= H - 1) continue;
        if (!isFloor(d, px, py)) continue;
        paintStrataType(d, px, py, def); n++;
      }
    }
  };

  if (band === 0) {
    // LEAFWAKE — the last of the real tree. Leaves still thick, green light, mossy bark, and
    // enough undergrowth on the wide decks that the ground is still imaginable.
    scatterStyle(5 /* moss */, 0.26);
    clumpType(BOUGH_TILE.leafdrift, 4, nfrac(0.14));
    scatterProp(5, 'fern', 0.9, 0.7);
    scatterProp(3, 'vinehang', 1.0, 0.8);
  } else if (band === 1) {
    // THE WINDWARD — branches thinning, everything leaning one way. The moss gives out; what is
    // left is wind-combed leaf litter and the first dead twigs.
    scatterStyle(5 /* moss */, 0.10);
    clumpType(BOUGH_TILE.leafdrift, 2, nfrac(0.07));
    scatterProp(4, 'windstreamer', 1.1, 0.9);
    scatterProp(3, 'snag', 1.0, 0.9);
  } else if (band === 2) {
    // THE CLOUDLINE — into the cloud sea. Wet bark, short sightlines, the tree going pale: the
    // floor reads stone-grey rather than wood, which is the cut that sells the altitude.
    scatterStyle(3 /* stone */, 0.30);
    scatterProp(3, 'mosspatch', 0.8, 0.6);
    scatterProp(3, 'twignest', 0.9, 0.7);
  } else if (band === 3) {
    // THE FROSTBOUGH — above the weather. Ice on the wood, hard blue light, glare.
    scatterStyle(6 /* snow */, 0.34);
    clumpType(BOUGH_TILE.rime, 3, nfrac(0.12));
    scatterProp(3, 'cairn', 0.8, 0.6);
    scatterProp(2, 'featherdrift', 0.9, 0.7);
  } else {
    // THE EMPTY ABOVE — the endless one. Bare pale wood and nothing else: no horizon, no ground,
    // no top. Minimal on purpose, the mirror of The Dark Below's near-black sparseness.
    scatterStyle(6 /* snow */, 0.08);
    scatterProp(2, 'featherdrift', 0.8, 0.6);
  }

  // THRESHOLD BOUGH — the first bough of a NEW reach raises a band-gate arch at the arrival deck:
  // two posts and a lintel plank, a doorframe you climb THROUGH into the new reach, so the
  // transition is an event and not a blend (the hard palette cut is automatic, the palette pick
  // reads the band). Built from the shipped primitive-prop vocabulary, non-blocking, so
  // reachability is untouched. The Depths' R5 arch, mirrored. Fires at 6/11/16/21 and up.
  if (N > 1 && climbBand(N) !== climbBand(N - 1)) {
    const GATE = [0x6f9a32, 0x9aa886, 0xaebccb, 0xcfe2f0, 0xe6e9ec][Math.min(4, band)];
    const sx = d.spawn.tx, sy = d.spawn.ty;
    d.props.push({ id: 'cbgateL', kind: 'post', tx: sx - 1, ty: sy, color: GATE });
    d.props.push({ id: 'cbgateR', kind: 'post', tx: sx + 1, ty: sy, color: GATE });
    d.props.push({ id: 'cbgateT', kind: 'plank', tx: sx, ty: sy, color: GATE, elev: 2.7, scale: 2.2 });
  }
  return d;
}

function farExitFromSpawn(d, spawnTx, spawnTy, bossPoi) {
  let far = null; let farD = -1;
  for (let ty = 1; ty < d.H - 1; ty++) {
    for (let tx = 1; tx < d.W - 1; tx++) {
      if (!isFloor(d, tx, ty)) continue;
      if (bossPoi && Math.hypot(tx - bossPoi.tx, ty - bossPoi.ty) < 8) continue;
      const dist = Math.hypot(tx - spawnTx, ty - spawnTy);
      if (dist > farD) { farD = dist; far = { tx, ty }; }
    }
  }
  return far;
}

// W10-B Phase 2 (WP-2A) — the fall-to-below routing target for a zone, or null if the
// zone has no authored fall edge (interior + floor tiers). Reads ONLY the static
// ZONE_DEFS fields (fellThrough/catchTile/catchElev/voidY) — the client never supplies a
// destination, so a forged fall can at worst drop the sender ONE authored tier down,
// non-lethally (HZ-Vertical). Upward routing is structurally impossible: there is no
// field that names an UP target, and ascent happens only through the real portal.
export function fallTargetOf(zoneId) {
  // THE ENDLESS CLIMB — a synthesized fall edge, because a bough is an EXTERIOR with void off
  // every edge and `ZONE_DEFS` has no row to hang a `fellThrough` on. Without this branch a
  // faller in the sky sinks past voidY forever: the def-less id returns null, handleFellThrough
  // ignores the claim, and nothing catches them.
  //
  // A FALL COSTS A BOUGH, NEVER A LIFE. One bough down, always; from bough 1, out to the
  // Sunthrone you stepped off. That is the sky's stake and the exact mirror of a Depths landing
  // (an interior) having no stake at all.
  //
  // THE SECURITY POSTURE IS UNCHANGED, and it is worth saying out loud because this is the first
  // fall edge in the game that is computed rather than authored: there is still NO FIELD ANYWHERE
  // THAT NAMES AN UP TARGET. The destination is derived server-side from the id the player is
  // already standing in (handleFellThrough reads fallTargetOf(p.zone) and discards whatever the
  // client proposed), so the worst a forged `fellThrough` achieves is sending the sender one
  // bough DOWN, non-lethally — a legal, disadvantageous move (HZ-Vertical).
  //
  // `tile: null` ON PURPOSE. A catch tile is the one field that names a coordinate in ANOTHER
  // zone, which makes it the one field a re-bake can invalidate without touching the file it
  // lives in (the bug class EW-5 exists for, and the one that put fallers 37 units under
  // Crownreach's floor for weeks). Boughs are regenerated per instance so a coordinate into one
  // is meaningless anyway, and for elderwood5 a null tile makes travel() fall through to the
  // Sunthrone's own spawn — the arrival foot, which is baked, reachable, and moves with the level
  // instead of drifting from it.
  const cp = parseClimbId(zoneId);
  if (cp) {
    const B = cp.bough;
    return { to: B > 1 ? `climb:${B - 1}` : CLIMB_ENTRY_ZONE, tile: null, elev: 0, voidY: -6 };
  }
  const def = ZONE_DEFS[zoneId];
  if (!def || !def.fellThrough) return null;
  return { to: def.fellThrough, tile: def.catchTile || null, elev: def.catchElev ?? 0, voidY: def.voidY ?? -6 };
}

// THE CELLAR'S BRAMBLEWOOD DOOR (fix/world-notes). The walking route from the spawn to the boss
// (4-neighbour steps on floor), the rooms it passes in order, and the room TWO before the boss
// room (the one before is the antechamber; with a shorter route, the antechamber itself, never
// the spawn's room). The door is that room's wall-side tile farthest from the route, so it reads
// as a side passage; `wx, wy` is the wall it climbs into; the landing is two tiles out from it.
function brambleDoorOf(d) {
  const W = d.W, H = d.H;
  const floor = (x, y) => x >= 0 && y >= 0 && x < W && y < H && d.tiles[y * W + x] === 1;
  const prev = new Int32Array(W * H).fill(-1);
  const start = d.spawn.ty * W + d.spawn.tx;
  prev[start] = start;
  const q = [start];
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi], x = c % W, y = (c / W) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (!floor(nx, ny) || prev[ny * W + nx] >= 0) continue;
      prev[ny * W + nx] = c; q.push(ny * W + nx);
    }
  }
  const boss = d.pois.boss || { tx: d.pois.bossRoom.cx, ty: d.pois.bossRoom.cy };
  const path = [];
  for (let c = boss.ty * W + boss.tx; prev[c] >= 0 && c !== prev[c]; c = prev[c]) path.push(c);
  path.reverse();
  const roomAt = (x, y) => d.rooms.findIndex((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
  const seq = [];
  for (const c of path) { const ri = roomAt(c % W, (c / W) | 0); if (ri >= 0 && seq[seq.length - 1] !== ri) seq.push(ri); }
  const spawnRoom = roomAt(d.spawn.tx, d.spawn.ty);
  const bossRoom = seq.length ? seq[seq.length - 1] : -1;
  // In order of preference: two before the boss, then the antechamber, then further back along
  // the route (a short route), never the spawn's room or the boss's.
  const order = [seq.length - 3, seq.length - 2]; for (let k = seq.length - 4; k >= 0; k--) order.push(k);
  const cands = order.map((k) => seq[k]).filter((ri) => ri !== undefined && ri >= 0 && ri !== spawnRoom && ri !== bossRoom);
  const onPath = new Set(path);
  const pathPts = path.map((c) => [c % W, (c / W) | 0]);
  const away = (x, y) => Math.min(...pathPts.map(([px, py]) => Math.hypot(px - x, py - y)));
  const doorIn = (r) => {
    let b = null;
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      if (!floor(x, y) || onPath.has(y * W + x)) continue;
      for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
        // a wall behind it, open floor in front of it two deep (the landing), and floor either side
        if (floor(x + dx, y + dy) || !floor(x - dx, y - dy) || !floor(x - 2 * dx, y - 2 * dy)) continue;
        if (!floor(x + dy, y + dx) || !floor(x - dy, y - dx)) continue;
        const score = away(x, y);
        if (!b || score > b.score + 1e-9) b = { tx: x, ty: y, wx: dx, wy: dy, score };
      }
    }
    return b;
  };
  // The first of those whose door stands ten tiles or more from the way in; failing that, the
  // furthest.
  const way = (d.exits || []).find((e) => e.to === 'drey') || d.spawn; // the hatch, else the spawn
  const far = (b) => b && Math.max(Math.abs(b.tx - way.tx), Math.abs(b.ty - way.ty)) >= 10;
  const found = cands.map((ri) => doorIn(d.rooms[ri])).filter(Boolean);
  let best = found.find(far) || found.sort((a, b) => Math.hypot(b.tx - way.tx, b.ty - way.ty) - Math.hypot(a.tx - way.tx, a.ty - way.ty))[0] || null;
  if (!best) best = { tx: d.spawn.tx + 2, ty: d.spawn.ty + 2, wx: 0, wy: 0 }; // (no route: the old place)
  return { ...best, landTx: best.tx - 2 * best.wx, landTy: best.ty - 2 * best.wy };
}

export function generateZone(zoneId, worldSeed) {
  // Endless Climb bough — intercept before the ZONE_DEFS/static path AND before the BAKED lookup
  // (a climb id has no def and no level file; shared/levels holds no bough, and never will: boughs
  // are regenerated identically on both sides of the wire from the id alone, HZ-A).
  const climb = parseClimbId(zoneId);
  if (climb) return generateClimbBough(climb.bough, worldSeed);
  // Endless Depths landing — intercept before the ZONE_DEFS/static path (a depths id has no def).
  const depths = parseDepthsId(zoneId);
  if (depths) return generateDepthsLanding(depths.landing, worldSeed);

  const seed = (worldSeed ^ hashStr(zoneId)) >>> 0;
  const def = ZONE_DEFS[zoneId];
  // A baked level (committed file or live edit) replaces the generator entirely. Its
  // exits are already fully wired (baked AFTER generateZone ran), so we skip the
  // graph-wiring below and return the clone directly.
  if (BAKED.has(zoneId)) {
    const baked = cloneDungeon(BAKED.get(zoneId));
    baked.id = zoneId;
    baked.def = def;
    baked.seed = seed;
    return baked;
  }
  let d;
  if (def.gen === 'drey') d = generateDrey();
  else if (def.gen === 'boughmarket') d = generateBoughmarket();
  else if (def.gen === 'summithold') d = generateSummitHold();
  else if (def.gen === 'oakheart') d = generateOakHeart();
  else if (def.gen === 'roost') d = generateRoost();
  else if (def.gen === 'meadow') d = generateMeadow(seed);
  else if (def.gen === 'warren') d = generateWarren(seed, 76, 76, zoneId);
  else if (def.gen === 'hollowdeep') d = generateHollowDeep(seed);
  else if (def.gen === 'roots') d = generateRoots(seed);
  else if (def.gen === 'canopy') d = generateCanopy(seed);
  else if (def.gen === 'glade') d = generateGlade(seed);
  else if (def.gen === 'firsthollow') d = generateFirstHollow(seed);
  else if (def.gen === 'elderwood1') d = generateElderwood1(seed);
  else if (def.gen === 'elderwood2') d = generateElderwood2(seed);
  else if (def.gen === 'elderwood3') d = generateElderwood3(seed);
  else if (def.gen === 'elderwood4') d = generateElderwood4(seed);
  else if (def.gen === 'elderwood5') d = generateElderwood5(seed);
  else if (def.gen === 'stonebough') d = generateStonebough(seed);
  else if (def.gen === 'shadegate') d = generateShadegate(seed);
  else if (def.gen === 'coldmarrow') d = generateColdmarrow(seed);
  else if (def.gen === 'watchthrone') d = generateWatchthrone(seed);
  else if (def.gen === 'scarp') d = generateScarp(seed);
  else if (def.gen === 'aerie') d = generateAerie(seed);
  else d = generateRooms(seed);

  // W10-A WP-2: re-dress ONLY the Rotheart (a decorator wrapping generateRoots; base 'roots'
  // is untouched). Shared-gen change → rides the wave's ONE PROTO bump (assigned at funnel).
  if (zoneId === 'rotheart') dressRotheart(d);

  // A return-exit a few steps INTO the map from the spawn, on guaranteed floor. The
  // warren-cave entrance hugs the west wall, so the old spawn.tx-2 fell off the map
  // (tx=-1) and left the Bramblewood with no way out. Scan toward the interior.
  // DECLUTTER H1 — `dir` is which way along the spawn's row this looks FIRST. It defaults to
  // +1, which is what this helper has always done; the two callers whose ring the blind critic
  // could not find (the Rotheart's and the Sunless Root's return burrow — the same door, the
  // same generator, two tiles camera-ward of the wake spot) pass −1. The other two callers keep
  // +1 deliberately: the Warren spawns hard against the west map edge, so −1 finds nothing and
  // it falls through to the same tile either way, and the Hollow Deep is BAKED — its committed
  // exit tile already probes clear, and moving the generator out from under a baked file is a
  // re-bake, which this pass does not do.
  // ── ARRIVAL_YAW_AWAY ────────────────────────────────────────────────────────────────────
  // The gameplay camera's yaw is FIXED at π/4 with the camera standing at (+x, +z) — see
  // main.js's rig and scripts/artshots.mjs, which reproduces it. So "spawn + 2 tiles east" and
  // "spawn + 2 tiles south" are not neutral offsets: they put the door in the half of the map
  // BETWEEN the player and the lens, where any rock still standing there hides it. A wall block
  // is drawn 2.9 u tall and the gameplay pitch is 39.6°, so it hides 3.5 u — nearly two tiles —
  // of the ground behind it, which is exactly where the portal's ring lies. Five of the blind
  // critic's twenty-nine arrival frames were marked "no ring at all" and this is why. A door
  // placed on the AWAY side (−x, −y) has the open floor the player just walked over between it
  // and the camera, and its ring reads from the first frame.
  const exitNearSpawn = (to, label, dir = 1) => {
    for (let k = 2; k <= 6; k++) { const tx = d.spawn.tx + k * dir; if (isFloor(d, tx, d.spawn.ty)) return { tx, ty: d.spawn.ty, to, label }; }
    for (let k = 2; k <= 6; k++) { const tx = d.spawn.tx - k * dir; if (isFloor(d, tx, d.spawn.ty)) return { tx, ty: d.spawn.ty, to, label }; }
    return { tx: d.spawn.tx, ty: d.spawn.ty, to, label };
  };
  // W12-A / atlas F11 — ASYMMETRIC RETURNS. The Glade, Bramblewood and Cellar were all
  // entered through their own meadow gate but returned WITHOUT a toTile, so travel() fell
  // back to zone.spawnWorld — the meadow's WESTERN Drey gate, ~30 tiles across a 72×72 field
  // from the door you used. Every Elderwood/Oak door already carries an explicit toTile.
  // No toElev: the meadow is flat, so travel() derives the arrival layer from topHeightAt at
  // the gate tile (the correct default for a ground-level field).
  //
  // ZONE REORDER D2: THREE consumers become TWO. The Glade keeps gladeGate and the Bramblewood
  // keeps briarGate; the Cellar's row goes because the cellar↔meadow edge is severed outright,
  // not because the abstraction stopped being worth it. Do not "restore" the third row.
  const backToMeadow = (exit, gateKey) => ({ ...exit, toTile: { ...MEADOW_GATES[gateKey] } });
  // Wire exits per the zone graph.
  if (zoneId === 'meadow') {
    d.exits.push({ tx: d.spawn.tx - 2, ty: d.spawn.ty, to: 'drey', label: 'The Great Drey' });
    // D2: the eastern → cellar exit is RETIRED with its gate. The way down runs south now, and
    // the label says so — the seam convention W12-A/F10 enforces ("…, L21+", "…L33+").
    d.exits.push({ tx: d.pois.briarGate.tx, ty: d.pois.briarGate.ty, to: 'bramblewood', label: 'The Bramblewood, and the way down, L4+' });
    d.exits.push({ tx: d.pois.gladeGate.tx, ty: d.pois.gladeGate.ty, to: 'glade', label: 'The Sunlit Glade' });
  } else if (zoneId === 'glade') {
    d.exits.push(backToMeadow(exitNearSpawn('meadow', 'The Sunlit Meadow'), 'gladeGate'));
  } else if (zoneId === 'firsthollow') {
    // TUTORIAL ONBOARDING §2.8 — THE DOOR IS BOLTED, NOT INVISIBLE, and the reason is structural
    // rather than a design preference. The client REGENERATES this zone locally from id + seed and
    // draws every portal from `d.exits` — `welcome.zone` carries no `portals` key at all — so
    // per-character geometry is what this file already calls structurally impossible (HZ-A). A door
    // that is THERE for one player and NOT THERE for another cannot be expressed. What can be, and
    // already is for the Drey's cellar hatch below, is a door that is there for everyone and shut
    // for the player who has not earned it.
    //
    // `flagGate` names a top-level character boolean; server/zones.js carries it onto the portal
    // unchanged and game.js's portal tick refuses the walk with a throttled 🔒 toast, reading it as
    // an OWN property that is strictly `true` (so an authored `flagGate:'constructor'` still
    // refuses). The gate lives on the PORTAL, never on geometry a climb or a fall could beat.
    //
    // THE LABEL IS HONEST IN BOTH STATES — 'The Great Drey' is true bolted and true open, and the
    // refusal toast, not the label, is what says "locked". A visible-but-shut door is a promise;
    // a door that appears from nowhere is a trick.
    //
    // TWO DELIBERATE DEPARTURES from the cellar hatch's contract, named rather than inherited:
    //   1. This gates CONTENT — the whole game — and there is NO long way round, where the hatch
    //      only ever gated the LENGTH OF A WALK. So the flag's security posture is `leftHollow`'s,
    //      not `cellarFound`'s: it is granted ONLY by the reward rail of a beat the server verified
    //      itself (tutTrade's sell), never by arrival, never by a talk path, never by a client
    //      message. See server/persistence.js's QUEST_FLAGS and sanitizeChar note.
    //   2. `firsthollow: ['drey']` STAYS in ZONE_EDGES. That clause exists to keep a SECRET
    //      shortcut off the world map; this door is the opposite of a secret — it is the nook's
    //      only edge, and minimap.nextHopTo, respawn.js's BFS and worldmap.js all read that row.
    d.exits.push({ tx: d.pois.exit.tx, ty: d.pois.exit.ty, to: 'drey', label: 'The Great Drey', flagGate: 'tutorialDone' });
  } else if (zoneId === 'bramblewood') {
    d.exits.push(backToMeadow(exitNearSpawn('meadow', 'The Sunlit Meadow'), 'briarGate'));
    d.pois.cellarGate = { tx: d.pois.boss.tx - 4, ty: d.pois.boss.ty + 4 };
    // fix/world-notes: arrive at the cellar's Bramblewood door, deep in the cellar, not at its spawn
    // beside the hatch (the door moved; see the cellar branch). Resolved by name at travel time.
    d.exits.push({ tx: d.pois.cellarGate.tx, ty: d.pois.cellarGate.ty, to: 'cellar', label: 'The Mossy Cellar, L6+', toPoi: 'bramblewoodLanding' });
  } else if (zoneId === 'cellar') {
    // D3: the Drey door is the HATCH now — same tile, and the label is the only thing that
    // changed, because this direction is UNGATED. The hatch is bolted from the town side and
    // opens freely from below: a player walks the spine down, finds a ladder, pops out in town,
    // and learns the shortcut by using it.
    d.exits.push({ tx: d.spawn.tx - 2, ty: d.spawn.ty - 2, to: 'drey', label: 'Up the cellar hatch' });
    const door = brambleDoorOf(d);
    d.pois.bramblewoodDoor = { tx: door.tx, ty: door.ty, wx: door.wx, wy: door.wy };
    d.pois.bramblewoodLanding = { tx: door.landTx, ty: door.landTy };
    d.exits.push({ tx: door.tx, ty: door.ty, to: 'bramblewood', label: 'The Bramblewood' });
    if (d.pois.bossRoom) {
      const br = d.pois.bossRoom;
      d.exits.push({ tx: br.x + 1, ty: br.y + 1, to: 'warren', label: 'The Tangled Warren' });
    }
  } else if (zoneId === 'warren') {
    d.exits.push(exitNearSpawn('cellar', 'The Mossy Cellar')); // same west-edge entrance, keep on-map
    d.exits.push({ tx: d.pois.boss.tx - 4, ty: d.pois.boss.ty + 4, to: 'roots', label: 'The Hollowed Roots' });
  } else if (zoneId === 'roots') {
    // ARRIVAL_YAW_AWAY. Both frames the blind critic scored "no ring" in this generator family
    // (the Roots and the High Canopy) had their return burrow two tiles CAMERA-WARD of the
    // spawn (`ty + 2`), with the ring chamber's own rock standing between it and the lens.
    // exitNearSpawn(-1) walks WEST along the spawn's own row instead — the same away-side rule
    // the Rotheart and the Sunless Root now use, and it keeps the north corridor free for the
    // root gate, which is what the arrival frame is actually composed around.
    d.exits.push(exitNearSpawn('warren', 'The Tangled Warren', -1));
    // the climb to the Canopy starts in the northern chamber
    d.exits.push({ tx: Math.round(d.W / 2), ty: Math.round(d.H / 2) - 23, to: 'canopy', label: 'The High Canopy' });
    // ZONE REORDER D4: the cracked burrow beside the entrance that descended into the Hollow
    // Deep is RETIRED. It forked the road — one way up to a reward-rich dead end, one way
    // straight down into Act II — and it let a player cross the L15 frontier from a [10,14] zone
    // without ever climbing. The descent now starts at the far end of the Canopy (below), which
    // also turns atlas F10's unsigned 2-level cliff (roots → hollowdeep) into a 2-level overlap.
  } else if (zoneId === 'hollowdeep') {
    // ZONE REORDER D4: the return burrow points back UP at the Canopy now — the way you came in.
    // Its TILE is unchanged, so the baked hollowdeep.json needed only the `to`/`label` fields
    // edited (the parity test keys exit identity on tx/ty/to, and both sides moved together).
    d.exits.push(exitNearSpawn('canopy', 'The High Canopy'));
    // Act II continues: a second doorway near the Gnarl's lair — the SAME offset-from-lair
    // pattern 'warren' already uses for its own roots exit (proven safe: the lair sits
    // near the east map edge via findOpen(false), so the offset must point back toward
    // the interior, not further east off the map).
    d.exits.push({ tx: d.pois.boss.tx - 4, ty: d.pois.boss.ty + 4, to: 'rotheart', label: 'The Rotheart, deeper still, L21+' });
  } else if (zoneId === 'rotheart') {
    // Act II zone 2 (WP-4B): a second reskin of the roots generator — its own seed
    // (hashStr('rotheart') vs hashStr('roots')) gives it a distinct ring layout from the
    // zone it shares a generator with. Return burrow near spawn; the descent onward
    // reuses the exact north-chamber anchor 'roots' itself uses for its own Canopy climb
    // (same generator ⇒ same guaranteed chamber at ring[2]=23 due north of center).
    d.exits.push(exitNearSpawn('hollowdeep', 'The Hollow Deep', -1)); // ARRIVAL_YAW_AWAY
    d.exits.push({ tx: Math.round(d.W / 2), ty: Math.round(d.H / 2) - 23, to: 'sunlessroot', label: 'The Sunless Root, deeper still, L27+' });
  } else if (zoneId === 'sunlessroot') {
    dressSunlessRoot(d);
    d.exits.push(exitNearSpawn('rotheart', 'The Rotheart', -1)); // ARRIVAL_YAW_AWAY
    const far = farExitFromSpawn(d, d.spawn.tx, d.spawn.ty, d.pois.boss);
    d.exits.push(far
      ? { tx: far.tx, ty: far.ty, to: 'depths:1', label: 'The Endless Depths, L33+' }
      : exitNearSpawn('depths:1', 'The Endless Depths, L33+'));
    // P13-2 WP-1A — THE SURFACING. W10-B hung the ascent off a bare portal two tiles from the
    // return burrow: no elev, no toTile, no paint, no geometry — the single biggest directional
    // choice in the game (down forever, or up a finite climb) rendered indistinguishable from
    // the door you came in through. It moves HERE, into the Sunbeam Alcove: the one warm,
    // sand-painted, mote-lit, sapling-bearing dead end in the darkest zone in the game, forty
    // tiles and two moods away from the due-north Depths hatch. The fork is now legible as a
    // fork, and the door is the room the zone was already pointing at.
    //
    // It also re-targets: the climb opens into the BOUGHMARKET, not the Roothold, so town two
    // sits on the mandatory path (and the mastery unlock stops being a secret). You arrive in
    // the market's sunken arrival pit at h -4.5 and walk up the Rootstair into the lanterns.
    //
    // ORDER MATTERS: this push must stay below dressSunlessRoot(d) at the top of the branch —
    // pois.sunbeam does not exist until the decorator carves the alcove.
    d.exits.push({
      tx: d.pois.sunbeam.tx, ty: d.pois.sunbeam.ty, to: 'boughmarket',
      label: 'Up the Rootstair, climb toward the light ↑',
      elev: 0, toTile: { tx: 30, ty: 63 }, toElev: -4.5,
    });
  } else if (zoneId === 'canopy') {
    d.exits.push(exitNearSpawn('roots', 'The Hollowed Roots', -1)); // ARRIVAL_YAW_AWAY — see the Roots
    // ZONE REORDER D4 — THE ROAD INTO ACT II. The Hollow Deep entrance moves here from the
    // Roots, and it goes at the FAR end of the boughs, not back at the entrance.
    //
    // farExitFromSpawn is the same helper the Sunless Root's Depths hatch uses: the floor tile
    // furthest from spawn and >=8 tiles off the boss perch. generateCanopy puts d.spawn at the
    // southernmost branch tip and pois.boss at the central bough, so this lands on a northern
    // branch tip past the Moon-Owl's perch — geometrically "the end of the High Canopy", and it
    // walks you past her to get there.
    //
    // The Canopy stops being a reward-rich dead end (atlas F9) and becomes a through-route; its
    // 3×T5 chests become the last cache before Act II rather than a leaf's overpayment, which is
    // why they keep their tier.
    //
    // Keep the `|| exitNearSpawn` fallback — it matches the Sunless Root's exactly, and it is
    // what stops a hostile seed leaving Act II unreachable.
    const far = farExitFromSpawn(d, d.spawn.tx, d.spawn.ty, d.pois.boss);
    d.exits.push(far
      ? { tx: far.tx, ty: far.ty, to: 'hollowdeep', label: 'The Hollow Deep, deadly, L15+' }
      : exitNearSpawn('hollowdeep', 'The Hollow Deep, deadly, L15+'));
    // (P7 + WP-2C originally opened the Endless Depths entry here, at the Moon-Owl's perch.
    // WP-4C relocated it to the Sunless Root — see the sunlessroot branch above — and W12-A/F3
    // made the Depths return burrow derive from DEPTHS_ENTRY_ZONE, so no Depths edge touches
    // the Canopy any more. This exit is the Act II road, not the Depths tail returning.)
  }
  plantZoneOutposts(d, zoneId);
  const high = TERRACES[zoneId];
  if (high) {
    bestStorey(d, high.count + (high.bridges || 0) * 2, (c, k) => {
      if (high.groves) growGroves(c, mulberry32((seed ^ 0x2b77e5) + k * 7919), high.groves);
      if (high.trees) plantCrownTrees(c, mulberry32((seed ^ 0x5e77a1) + k * 7919), { seat: 7, size: 'oak', ring: 1, rim: false, doorView: 11, tag: 'tt', ...high.trees });
      return raiseTerraces(c, mulberry32((seed ^ 0x19c3d5) + k * 7919), high);
    }, high.pick);
  }
  // the lay of the land, last of all: it works round everything placed above and moves none of it
  // (where there are terraces they are the second storey, and no hill has a second tier to walk round the tree by)
  if (TERRAIN[zoneId]) raiseTerrain(d, mulberry32(seed ^ 0x7e11a9), high && d.pois.terraces ? { ...TERRAIN[zoneId], tall: 0 } : TERRAIN[zoneId], isClimbable);
  if (high) farHeaps(d);
  d.id = zoneId;
  d.def = def;
  d.seed = seed;
  return d;
}
