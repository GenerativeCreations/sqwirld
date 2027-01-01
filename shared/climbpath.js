import {
  TILE, STEP_MAX, tileToWorld, worldToTile, isClimbable, climbColumnAt, mantleTargetAt, tileTypeAt,
  layersAt, heightAt, hasFloorGeometry, zoneDefOf, findLandingSpot, resolveHeight, bodyFits, hasEscape,
  climbExitsUp, climbExitDown, layerKey, groundBelow,
} from './dungeon.js';
import { canopyCrownGeom, BOUGH_STYLE_ID } from './canopytree.js';
import { deckLayersOf } from './decklayers.js';

export const CLIMB_STANDOFF = 0.45;     // the body's centre from the bark: canMoveTo's body radius
// World units a second round the trunk: half as fast again as the climb's 2.4 up it, at the climb's
// own drain a second. A squirrel spirals a trunk at a scamper, and it is what lets a level-1 bar of
// 100 take a new player all the way round the First Hollow's tree from its foot (15.5 u, 86 of it);
// at the up pace that one lap would cost 129 and nobody starting out could finish it.
export const CLIMB_SIDE_SPEED = 3.6;
export const CLIMB_SUBSTEP = 0.1;       // the largest piece a move round the trunk is checked in
export const CLIMB_BODY_R = 0.35;       // how far the body reaches either side of its centre
export const CLIMB_BODY_H = 0.9;        // and how tall it is, feet to ears
export const CLIMB_DECK_THICK = 0.5;    // a deck or a branch is drawn this thick under its surface
export const LIP_HANG = 0.6;
export const BRANCH_BODY_H = 1.05;      // a branch overhead is met by the ears and the reaching paws, not by the 0.9 a deck is
export const BRANCH_FLANK = 0.5;        // how far to the side of a branch's flank it can still be climbed onto from
export const BRANCH_LEAD = 1.0;         // how far below it a climber starts to swing round to its side
export const LIP_TOL = 0.3;             // and "at the lip" is this close to that height
export const PULL_LIFT = 0.45;          // how far over the lip the pull-up carries the body
export const PULL_SPEED_MAX = 6.5;      // the pull-up's fastest moment, world units a second (a walk is 7)
export const PULL_MIN_S = 0.45;         // and its shortest duration
export const LAND_INSET = 0.5;          // a pull-up lands this far inside the platform's edge (a hair past the body's 0.45)

// ---------------------------------------------------------------------------------------------
// THE TRUNK: one 8-connected cluster of climbable cells, and the bark the client draws for it
// ---------------------------------------------------------------------------------------------
// decor.js's numbers, restated (see the header): the trunk carries on CLIMB_TRUNK_ABOVE over its
// climb (a root column further), a line's stems lean in STEM_MEET of the way by the top, and each
// body tapers to TAPER of its foot radius.
const TRUNK_ABOVE = 6.5, ROOTED_ABOVE = 9;
const STEM_R = 0.54, STEM_MEET = 0.6;
const WILD_TAPER = 0.74, VILLAGE_TAPER = 0.78, SPUR_TAPER = 0.72;
const SHELL_INSET = 0.04;
const ROOTED_GENS = new Set(['roots']);
const PROP_TREE_KINDS = new Set(['tree', 'pine', 'sapling', 'snag']);
const CANOPY_R_MIN = 1.0, CANOPY_R_MAX = 3.0, CANOPY_H_MIN = 9, CANOPY_H_MAX = 26;
const CANOPY_CLEAR = 3.8, CANOPY_FLAT_MIN = 0.40, CANOPY_TILT_MAX = 0.075, CANOPY_STREAM = 4100;
const TRUNK_CELL_CAP = 900;

// decor.js dhash, restated bit for bit (the canopy tree's lean and taper come off it).
function dhash(tx, ty, stream) {
  let x = (Math.imul(tx + 0x9e37, 374761393) ^ Math.imul(ty + 0x85eb, 668265263) ^ Math.imul(stream + 1, 2246822519)) | 0;
  x = Math.imul(x ^ (x >>> 15), 2654435761) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177) | 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// A drawn bole: a tapered cylinder standing at (x, z) on y0 whose axis leans (lx, lz) per unit of
// height, radius r0 at y0 and r1 at y1. decor.js boughAnchors/barkAt's own shape.
function bole(x, z, y0, y1, r0, r1, lx = 0, lz = 0) { return { k: 'c', x, z, y0, y1: Math.max(y0 + 1, y1), r0, r1, lx, lz }; }
// decor.js canopyTreeShape, the bole half of it.
function canopyBole(t, ground) {
  // (feat/trees-into-crown: the crown's numbers live in shared/canopytree.js canopyCrownGeom now,
  // the one restatement of decor.js canopyTreeShape that the generators also plant from.)
  const w = tileToWorld(t.tx, t.ty);
  const g = canopyCrownGeom(t);
  const lean = Math.tan(g.tilt);
  return bole(w.x, w.z, ground, ground + g.boleLen * Math.cos(g.tilt), g.rr, g.rr * g.taper, lean * Math.cos(g.dir), lean * Math.sin(g.dir));
}

function cellBox(tx, ty, inset) {
  const c = tileToWorld(tx, ty), h = TILE / 2 - inset;
  return { k: 'b', x0: c.x - h, z0: c.z - h, x1: c.x + h, z1: c.z + h };
}

// The trunk a climbable cell belongs to, or null. `zoneId` picks the Drey's village body and the
// root caverns' taller root column exactly as decor.js does; without it the wild body is assumed
// (the save check runs on editor maps, which have no zone of their own).
export function climbTrunkAt(d, tx, ty, zoneId = null) {
  if (!d || !isClimbable(d, tx, ty)) return null;
  const memo = d.__climbMemo;   // the save check's throwaway view only (shared/reachability.js)
  const i0 = ty * d.W + tx;
  if (memo && memo.trunks.has(i0)) return memo.trunks.get(i0);
  const set = new Set([i0]);
  const cells = [[tx, ty]];
  const stack = [[tx, ty]];
  while (stack.length && cells.length < TRUNK_CELL_CAP) {
    const [ux, uy] = stack.pop();
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = ux + dx, ny = uy + dy;
      if (nx < 0 || ny < 0 || nx >= d.W || ny >= d.H) continue;
      const i = ny * d.W + nx;
      if (set.has(i) || !isClimbable(d, nx, ny)) continue;
      set.add(i); cells.push([nx, ny]); stack.push([nx, ny]);
    }
  }
  const t = buildTrunk(d, cells, set, zoneId);
  if (memo) for (const i of set) memo.trunks.set(i, t);
  return t;
}

function buildTrunk(d, cells, set, zoneId) {
  let sx = 0, sy = 0;
  for (const [x, y] of cells) { sx += x; sy += y; }
  const cx = sx / cells.length, cy = sy / cells.length;
  let cheb = 0, top = -Infinity, ground = Infinity, drawn = -Infinity;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const votes = new Map();
  for (const [x, y] of cells) {
    cheb = Math.max(cheb, Math.abs(x - cx), Math.abs(y - cy));
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    const col = climbColumnAt(d, x, y);
    const t = tileTypeAt(d, x, y);
    const key = (t && t.key) || 'bark';
    votes.set(key, (votes.get(key) || 0) + 1);
    if (!col) continue;
    top = Math.max(top, col.top);
    ground = Math.min(ground, col.base);
    if (t && Number.isFinite(t.trunkH)) drawn = Math.max(drawn, col.base + t.trunkH);
  }
  if (!Number.isFinite(ground)) ground = 0;
  if (!Number.isFinite(top)) top = ground + 3;
  const r = cheb + 0.5;
  const h = Math.max(top, drawn);
  const trunk = { cells, set, W: d.W, cx, cy, ground, top, kind: 'wild', parts: null };
  const pois = d.pois || {};
  const c = tileToWorld(cx, cy);
  // 1. a great trunk's own bark ring: the great bole (decor.js greatTree; world.js's buttressed bole
  //    is drawn on the same disc, a little wider and not quite round)
  const great = [pois.trunk, pois.trunk2].find((a) => a && Math.hypot(cx - a.cx, cy - a.cy) <= (a.r || 0) + 2);
  const wide = great && (pois.crowns || []).find((k) => k.x === great.cx && k.y === great.cy);   // (a trunk its decks are cut to: world.js draws it at `r`, hardly slimmer at the top)
  if (wide) { const w = tileToWorld(wide.x, wide.y), rr = wide.r * TILE; trunk.kind = 'great'; trunk.parts = [bole(w.x, w.z, -0.5, 29.5, rr * 0.975, rr * 0.95)]; return trunk; }
  if (great) {
    const w = tileToWorld(great.cx, great.cy);
    const rr = (great.r || 1) * TILE;
    trunk.kind = 'great'; trunk.parts = [bole(w.x, w.z, -0.5, 29.5, rr, rr * 0.8)];
    return trunk;
  }
  // 1b. a village tree in the ways (ways.js `bole` with a crown): round, and slimmer toward its leaves
  const own = (pois.boles || []).find((b) => b.crown && Math.hypot(cx - b.x, cy - b.y) <= 1);
  if (own) {
    const w = tileToWorld(own.x, own.y), rr = own.r * TILE;
    trunk.kind = 'village'; trunk.parts = [bole(w.x, w.z, own.h0, own.h1, rr, rr * 0.88)];
    return trunk;
  }
  // 2. canopy trees (decor.js canopyCovers, widened to every tree whose footprint reaches a cell:
  //    two canopy trees whose bark touches are one cluster and two boles)
  const canopy = (pois.canopyTrees || []).filter((t) => {
    const tr = clamp(Number(t.r) || CANOPY_R_MIN, CANOPY_R_MIN, CANOPY_R_MAX);
    if (Math.hypot(cx - t.tx, cy - t.ty) <= tr + 1) return true;
    return cells.some(([x, y]) => Math.hypot(x - t.tx, y - t.ty) <= tr + 0.5);
  });
  if (canopy.length) { trunk.kind = 'canopy'; trunk.parts = canopy.map((t) => canopyBole(t, 0)); return trunk; }
  // 3. a generator prop tree stands on the bark: the climb cue's bark shell is the drawn face
  const props = d.props || [];
  if (props.some((p) => PROP_TREE_KINDS.has(p.kind) && set.has(p.ty * d.W + p.tx))) {
    trunk.kind = 'shell'; trunk.parts = cells.map(([x, y]) => cellBox(x, y, SHELL_INSET));
    return trunk;
  }
  // 4. crag: the spur's drums
  let kind = 'bark', best = -1;
  for (const [key, n] of votes) if (n > best) { best = n; kind = key; }
  const spanX = x1 - x0 + 1, spanY = y1 - y0 + 1;
  const line = cells.length > 1 && cells.length <= 4 && Math.min(spanX, spanY) === 1;
  // A round body must actually stand on its cells: a footprint whose bounding box holds walkable
  // ground (an L of bark, a long bark wall) is climbed as the cells it is, a WALL.
  let fits = true;
  for (let y = y0; y <= y1 && fits; y++) for (let x = x0; x <= x1 && fits; x++) {
    if (!set.has(y * d.W + x) && layersAt(d, x, y).length) fits = false;
  }
  const village = zoneId === 'drey';
  if (!village && kind === 'crag' && fits) {
    const rr = Math.max(0.5, r) * TILE * 0.96;
    trunk.kind = 'spur'; trunk.parts = [bole(c.x, c.z, ground, Math.max(ground + 1, h), rr, rr * SPUR_TAPER)];
    return trunk;
  }
  let rooted = false;
  try { const def = zoneId ? zoneDefOf(zoneId) : null; rooted = !!(def && ROOTED_GENS.has(def.gen)); } catch { rooted = false; }
  const above = h + (rooted ? ROOTED_ABOVE : TRUNK_ABOVE);
  if (!village && line) {
    // 5. a one-wide line of two to four cells: one stem per cell, leaning in (decor.js wildClimbLayout)
    const rr = STEM_R * TILE;
    trunk.kind = 'line';
    trunk.parts = cells.map(([x, y]) => {
      const f = tileToWorld(x, y);
      const k = STEM_MEET / Math.max(1, above - ground);
      return bole(f.x, f.z, ground, above, rr, rr * WILD_TAPER, (c.x - f.x) * k, (c.z - f.z) * k);
    });
    return trunk;
  }
  if (fits) {
    // 6. one centred bole on a compact footprint (the village body in the Drey)
    const rr = Math.max(0.5, r) * TILE;
    trunk.kind = village ? 'village' : 'wild';
    trunk.parts = [bole(c.x, c.z, ground, above, rr, rr * (village ? VILLAGE_TAPER : WILD_TAPER))];
    return trunk;
  }
  // 7. a bark wall: the cells themselves
  trunk.kind = 'wall'; trunk.parts = cells.map(([x, y]) => cellBox(x, y, 0));
  return trunk;
}

export function trunkHasCell(trunk, tx, ty) { return trunk.set.has(ty * trunk.W + tx); }
// The column of one of a trunk's cells, kept on the trunk: a trunk is built fresh for every server
// tick (an edit can change the bark between two), so this only saves the repeats inside one step,
// and the save check's per-run trunks keep theirs for the whole check.
function colOf(d, trunk, tx, ty) {
  const i = ty * trunk.W + tx;
  const cols = trunk.cols || (trunk.cols = new Map());
  if (!cols.has(i)) cols.set(i, climbColumnAt(d, tx, ty));
  return cols.get(i);
}

// ---------------------------------------------------------------------------------------------
// THE BARK'S DISTANCE FIELD at one height
// ---------------------------------------------------------------------------------------------
// One part's signed distance at (x, z, y), with the outward unit normal of its nearest point.
function partDist(p, x, z, y, out) {
  if (p.k === 'c') {
    const dy = clamp(y - p.y0, 0, p.y1 - p.y0);
    const cx = p.x + p.lx * dy, cz = p.z + p.lz * dy;
    const r = p.r0 + (p.r1 - p.r0) * (dy / (p.y1 - p.y0));
    const ox = x - cx, oz = z - cz;
    const L = Math.hypot(ox, oz);
    out.d = L - r;
    if (L > 1e-9) { out.nx = ox / L; out.nz = oz / L; } else { out.nx = 1; out.nz = 0; }
    return out;
  }
  // an axis-aligned box
  const qx = Math.max(p.x0 - x, 0, x - p.x1), qz = Math.max(p.z0 - z, 0, z - p.z1);
  if (qx > 0 || qz > 0) {
    const L = Math.hypot(qx, qz);
    out.d = L;
    out.nx = (x < p.x0 ? -qx : x > p.x1 ? qx : 0) / L;
    out.nz = (z < p.z0 ? -qz : z > p.z1 ? qz : 0) / L;
    return out;
  }
  const dl = x - p.x0, dr = p.x1 - x, dn = z - p.z0, ds = p.z1 - z;
  const m = Math.min(dl, dr, dn, ds);
  out.d = -m;
  if (m === dl) { out.nx = -1; out.nz = 0; } else if (m === dr) { out.nx = 1; out.nz = 0; } else if (m === dn) { out.nx = 0; out.nz = -1; } else { out.nx = 0; out.nz = 1; }
  return out;
}
const tmp = { d: 0, nx: 0, nz: 0 };
// The trunk's signed distance at (x, z, y): negative inside the bark. { d, nx, nz, part }.
export function barkDist(trunk, x, z, y) {
  let best = null;
  for (let i = 0; i < trunk.parts.length; i++) {
    partDist(trunk.parts[i], x, z, y, tmp);
    if (!best || tmp.d < best.d) best = { d: tmp.d, nx: tmp.nx, nz: tmp.nz, part: i };
  }
  return best;
}
// Every part's distance, nearest first (the corner rule in climbStepAround asks for the second).
function barkDists(trunk, x, z, y) {
  const out = [];
  for (let i = 0; i < trunk.parts.length; i++) { partDist(trunk.parts[i], x, z, y, tmp); out.push({ d: tmp.d, nx: tmp.nx, nz: tmp.nz, part: i }); }
  out.sort((a, b) => a.d - b.d);
  return out;
}

// Put (x, z) on the path at height y: CLIMB_STANDOFF out from the nearest bark, along its normal.
export function climbSettle(trunk, x, z, y) {
  let px = x, pz = z;
  for (let k = 0; k < 8; k++) {
    const b = barkDist(trunk, px, pz, y);
    const err = CLIMB_STANDOFF - b.d;
    if (Math.abs(err) < 1e-7) break;
    px += b.nx * err; pz += b.nz * err;
  }
  const b = barkDist(trunk, px, pz, y);
  return { x: px, z: pz, rot: Math.atan2(-b.nx, -b.nz), nx: b.nx, nz: b.nz };
}

// THE CLIMBER ON THE GRID. The path hugs the drawn bark, and a drawn trunk is round and tapers, so a
// climber high on a thick tree, or at a corner of a square footprint, hangs over the footprint's own
// cells. Every question the level's tiles answer (which cell it holds, which tile it hangs in front
// of, which branch is over it, which platform is beside it) is asked from its ANCHOR: the climber's
// spot stepped straight out from the bark until it is clear of the trunk's cells. On a face, where
// the path already runs outside the footprint, the anchor is the climber's own spot.
export function climbAnchor(trunk, x, z, y) {
  const b = barkDist(trunk, x, z, y);
  const c = climbClearOf(trunk, x, z, b.nx, b.nz, 0, 4);
  const t = worldToTile(c.x, c.z);
  return { x: c.x, z: c.z, tx: t.tx, ty: t.ty, nx: b.nx, nz: b.nz };
}

// The trunk cell a climber at (x, z) is holding, among those whose column covers its height: the
// one it already holds (`prefer`) for as long as that is within CELL_STICK of the nearest to its
// anchor, else the nearest. Sticky on purpose: a trunk's cells can top out at different heights (the
// Great Oak's bark tops at 3, 6 and 12 round its rings), and a climber standing still between two of
// them must not have its climb change under it. Null when no cell covers the height.
const CELL_STICK = 1.0;
export function climbCellAt(d, trunk, x, z, elev, prefer = null) {
  const a = climbAnchor(trunk, x, z, elev);
  let best = null, bestD = Infinity, preferD = Infinity;
  for (const [tx, ty] of trunk.cells) {
    const col = colOf(d, trunk, tx, ty);
    if (!col || elev > col.top + 1e-6 || elev < col.base - STEP_MAX) continue;
    const c = tileToWorld(tx, ty), h = TILE / 2;
    const qx = Math.max(c.x - h - a.x, 0, a.x - c.x - h), qz = Math.max(c.z - h - a.z, 0, a.z - c.z - h);
    const dd = Math.hypot(qx, qz);
    if (prefer && prefer.tx === tx && prefer.ty === ty) preferD = dd;
    if (dd < bestD) { bestD = dd; best = { tx, ty }; }
  }
  if (prefer && preferD <= bestD + CELL_STICK) return { tx: prefer.tx, ty: prefer.ty };
  return best;
}

// Where a latch puts the body: on the path at the latch height, holding the nearest cell whose
// column covers it (the latched cell when nothing nearer does). { x, z, rot, tx, ty }.
export function climbHold(d, trunk, x, z, elev, prefer) {
  const s = climbSettle(trunk, x, z, elev);
  const cell = climbCellAt(d, trunk, s.x, s.z, elev, prefer) || prefer;
  return { x: s.x, z: s.z, rot: s.rot, tx: cell.tx, ty: cell.ty };
}

// ---------------------------------------------------------------------------------------------
// WHAT IS IN THE WAY
// ---------------------------------------------------------------------------------------------
// Does tile (tx, ty) put something solid across a body whose feet are at e? A wall or the void, any
// cell with no surface (another trunk, a solid trunk core, a sill), ground that rises more than a
// step over the feet, or a deck whose slab crosses the body. Open water is not solid.
export function climbCellBlocks(d, tx, ty, e, own = null) {
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return true;
  const L = layersAt(d, tx, ty);
  if (!L.length) {
    const def = tileTypeAt(d, tx, ty);
    if (def && def.key === 'water' && hasFloorGeometry(d, tx, ty)) return heightAt(d, tx, ty) > e + STEP_MAX;
    return true;
  }
  const floor = hasFloorGeometry(d, tx, ty);
  let lo = Infinity;
  for (const h of L) lo = Math.min(lo, h);
  for (const h of L) {
    if (h <= e + STEP_MAX) continue;                       // at or under the feet
    if (own && own.some((b) => b.tx === tx && b.ty === ty && Math.abs(b.h - h) < 1e-3)) continue;
    if (floor && h === lo) return true;                    // raised ground: solid all the way down
    if (h - CLIMB_DECK_THICK < e + CLIMB_BODY_H) return true; // a deck's slab across the body
  }
  return false;
}
// Does a climber's body fit at (x, z) with its feet at e? The body is sampled across its width and
// out behind it; a sample inside the bark, or over a cell of its own trunk, is the trunk it holds.
const BODY_SAMPLES = [[0, 0], [1, 0], [-1, 0], [0, 1], [0.85, 0.85], [-0.85, 0.85]];
// Its own branches are not asked here: they are round, and branchesOf knows where they really are.
export function climbBodyClear(d, trunk, x, z, e) {
  const b = barkDist(trunk, x, z, e);
  const nx = b.nx, nz = b.nz, tx = -nz, tz = nx;
  for (const [a, o] of BODY_SAMPLES) {
    const wx = x + (tx * a + nx * o) * CLIMB_BODY_R, wz = z + (tz * a + nz * o) * CLIMB_BODY_R;
    if (barkDist(trunk, wx, wz, e).d < 0.05) continue;
    const c = worldToTile(wx, wz);
    if (trunkHasCell(trunk, c.tx, c.ty)) continue;
    if (climbCellBlocks(d, c.tx, c.ty, e, branchesOf(d, trunk))) return false;
  }
  return true;
}

// Where a body letting go of the trunk stands clear of it. The path hugs the DRAWN bark, which is
// round inside a square footprint, so at a corner of a big trunk the climber's body overlaps the
// footprint's cells (bark is not walkable) and a let-go, a dismount hop or a wall-jump kick walked
// from there would be refused at its first step. Walk out along the bark's outward normal (nx, nz)
// until no corner of a `r`-wide body is over a cell of this trunk; at most `max`.
export function climbClearOf(trunk, x, z, nx, nz, r = 0.45, max = 2.5) {
  const inTrunk = r === 0 ? (px, pz) => { const c = worldToTile(px, pz); return trunkHasCell(trunk, c.tx, c.ty); } : (px, pz) => {
    for (const [ox, oz] of [[-r, -r], [r, -r], [-r, r], [r, r]]) {
      const c = worldToTile(px + ox, pz + oz);
      if (trunkHasCell(trunk, c.tx, c.ty)) return true;
    }
    return false;
  };
  for (let s = 0; s <= max + 1e-9; s += 0.05) {
    const px = x + nx * s, pz = z + nz * s;
    if (!inTrunk(px, pz)) return { x: px, z: pz, out: s };
  }
  return { x, z, out: 0 };
}

// ---------------------------------------------------------------------------------------------
// THE TRUNK'S OWN BRANCHES, as solid as they are drawn
// ---------------------------------------------------------------------------------------------
// world.js boughLayout draws a branch as a round limb from the bark out through its first cell's middle, its top at the
// height you stand on and its radius a share of the trunk's. The climb used to know only its top: up stopped with the feet
// 0.6 under it, which is INSIDE a limb 1.2 to 2.1 thick, and the pull-up then went straight up through the wood.
// Now each one is a solid: { tx, ty, h, r, x0, z0, x1, z1 } (its foot on the bark, its first cell's middle).
//   - under one, UP swings round the trunk to its nearer side, rises beside it, and goes over onto it (climbAdvance);
//   - beside one at hand height, going round toward it climbs onto it too; lower down it is simply in the way;
//   - to go on past it, climb further round the trunk, or grab the trunk again from on top of it.
// A deck of planks is not a branch: the page opens a knothole in one as you come up through it (sightline.js).
const BRANCH_R_OF_BOLE = 0.27, BRANCH_R_MIN = 0.62, BRANCH_R_MAX = 1.05, BRANCH_TAPER = 0.88, BRANCH_SLOPE_MAX = 0.5;   // world.js BOUGH_R_OF_BOLE, its clamps, BOUGH_TAPER, BOUGH_SLOPE_MAX
export function branchesOf(d, trunk) {
  if (trunk.branches) return trunk.branches;
  const out = [], seen = new Set();
  if (d.bridgeStyle) for (const [cx, cy] of trunk.cells) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const tx = cx + dx, ty = cy + dy, i = ty * d.W + tx;
    if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H || seen.has(i) || trunk.set.has(i)) continue;
    seen.add(i);
    for (const l of deckLayersOf(d, i)) {
      if (l.s !== BOUGH_STYLE_ID || l.h <= trunk.ground + STEP_MAX) continue;
      const c = tileToWorld(tx, ty), b = barkDist(trunk, c.x, c.z, l.h), p = trunk.parts[b.part];
      const bark = p.k === 'c' ? p.r0 + (p.r1 - p.r0) * (clamp(l.h - p.y0, 0, p.y1 - p.y0) / (p.y1 - p.y0)) : 0;
      // a branch that rises on its way out leaves the bark lower than you stand on it, by the slope to its next cell
      let next = null;
      for (let ay = -1; ay <= 1; ay++) for (let ax = -1; ax <= 1; ax++) {
        const nx = tx + ax, ny = ty + ay, w = tileToWorld(nx, ny);
        if ((!ax && !ay) || nx < 0 || ny < 0 || nx >= d.W || ny >= d.H || (w.x - c.x) * b.nx + (w.z - c.z) * b.nz < 0.5) continue;
        for (const m of deckLayersOf(d, ny * d.W + nx)) if (m.s === BOUGH_STYLE_ID && Math.abs(m.h - l.h) <= 1.01 && (next === null || m.h > next)) next = m.h;
      }
      const dip = next !== null && next > l.h ? Math.min(BRANCH_SLOPE_MAX, next - l.h) * Math.max(0.7, b.d) / TILE : 0;
      out.push({ tx, ty, h: l.h, dip, r: clamp(bark * BRANCH_R_OF_BOLE, BRANCH_R_MIN, BRANCH_R_MAX), x0: c.x - b.nx * b.d, z0: c.z - b.nz * b.d, x1: c.x, z1: c.z, nx: b.nx, nz: b.nz });
    }
  }
  return (trunk.branches = out);
}
// How far (x, z) is from the side of a branch: negative over or under the wood.
function branchSide(b, x, z) {
  const ex = b.x1 - b.x0, ez = b.z1 - b.z0, L2 = ex * ex + ez * ez;
  const t = L2 > 1e-9 ? clamp(((x - b.x0) * ex + (z - b.z0) * ez) / L2, 0, 1) : 0;
  return Math.hypot(x - b.x0 - ex * t, z - b.z0 - ez * t) - b.r;
}
const branchUnder = (b) => b.h - b.dip - 2 * b.r / BRANCH_TAPER - BRANCH_BODY_H;                  // the highest the feet go beneath it
const branchMeets = (b, x, z, e) => b.h > e + 1e-6 && e > branchUnder(b) + 1e-6 && branchSide(b, x, z) < CLIMB_BODY_R - 1e-6;
// Does a climber's body at (x, z), feet at e, stand in the wood of one of the trunk's branches? The branch, or null.
export function climbInBranch(d, trunk, x, z, e) {
  for (const b of branchesOf(d, trunk)) if (branchMeets(b, x, z, e)) return b;
  return null;
}
// Which way round (1 left, -1 right) a climber under `b` gets out to its side with a clear climb up beside it: the nearer
// side when both will do, 0 when neither will (walls or other branches hard against it).
function branchWayOut(d, trunk, b, st) {
  if (!b.open) {
    b.open = {};
    const e = Math.max(trunk.ground, branchUnder(b)), mid = climbSettle(trunk, b.x0 + b.nx * CLIMB_STANDOFF, b.z0 + b.nz * CLIMB_STANDOFF, e);
    const cell = climbCellAt(d, trunk, mid.x, mid.z, e) || { tx: st.tx, ty: st.ty };
    for (const side of [1, -1]) {
      let c = { x: mid.x, z: mid.z, elev: e, tx: cell.tx, ty: cell.ty }, ok = false;
      for (let k = 0; k < 40 && !ok; k++) {
        const r = climbStepAround(d, trunk, c, side, CLIMB_SUBSTEP);
        if (r.blocked || r.moved < 1e-6) break;
        c = { ...c, x: r.x, z: r.z, tx: r.tx, ty: r.ty };
        if (branchSide(b, c.x, c.z) < CLIMB_BODY_R) continue;
        const up = climbSettle(trunk, c.x, c.z, b.h - LIP_HANG), hold = climbCellAt(d, trunk, up.x, up.z, b.h - LIP_HANG, c);
        ok = !!hold && !branchesOf(d, trunk).some((o) => o !== b && o.h > e + 1e-6 && branchUnder(o) < b.h - LIP_HANG && branchSide(o, up.x, up.z) < CLIMB_BODY_R);
        if (!ok) break;
      }
      b.open[side] = ok;
    }
  }
  const near = (st.x - b.x0) * -b.nz + (st.z - b.z0) * b.nx >= 0 ? 1 : -1;
  return b.open[near] ? near : b.open[-near] ? -near : 0;
}

// ---------------------------------------------------------------------------------------------
// ROUND THE TRUNK
// ---------------------------------------------------------------------------------------------
// Move a latched climber `dist` along the path, to its own left (side +1) or right (side -1),
// facing the bark the whole way. st = { x, z, elev, tx, ty }. Stops at the first CLIMB_SUBSTEP
// piece the body would not fit, or that would carry it off the climbable span of the cell it would
// be holding. With `lipTop` set (the climber is at the lip of a top at that height), a piece that
// carries the climber's centre over a platform level with the top stops there and says so: that is
// "pushing toward the platform", and the caller pulls the climber up onto it. Only a platform BESIDE
// a face counts (orthogonal to a trunk cell): one off a corner (the First Hollow's perch) is behind
// a climber going round, never toward it, and the anchor only grazes it at the exact corner, which
// made it a coin toss; that one is the lip's own exit, reached by jump or a fresh up.
// Returns { x, z, rot, tx, ty, moved, blocked, onto } (onto = { tx, ty, elev } or null).
export function climbStepAround(d, trunk, st, side, dist, { lipTop = null } = {}) {
  let x = st.x, z = st.z, rot = st.rot, cell = { tx: st.tx, ty: st.ty };
  const e = st.elev;
  let moved = 0, blocked = false, onto = null;
  const n = Math.max(1, Math.ceil(dist / CLIMB_SUBSTEP - 1e-9));
  const dd = dist / n;
  for (let i = 0; i < n; i++) {
    let next = null;
    const ds = barkDists(trunk, x, z, e);
    // the nearest bark's tangent first; at an inside corner (two parts equally near) that one can
    // only push back into the corner, so the other's is tried too and the better step taken
    for (let k = 0; k < ds.length && k < 3; k++) {
      if (k > 0 && ds[k].d > ds[0].d + 0.05) break;
      const tx = -ds[k].nz * side, tz = ds[k].nx * side;
      const s = climbSettle(trunk, x + tx * dd, z + tz * dd, e);
      const prog = Math.hypot(s.x - x, s.z - z);
      if (!next || prog > next.prog) next = { ...s, prog };
      if (prog >= dd * 0.5) break;
    }
    if (!next || next.prog < dd * 0.2) { blocked = true; break; }   // pinched: nowhere further to go
    const c2 = climbCellAt(d, trunk, next.x, next.z, e, cell);
    if (!c2) { blocked = true; break; }                               // off the climbable span
    if (!climbBodyClear(d, trunk, next.x, next.z, e)) { blocked = true; break; }
    // into the side of a branch: at hand height that is climbing onto it, lower down it is in the way (a body already
    // against one may always move off it)
    const wood = climbInBranch(d, trunk, next.x, next.z, e);
    if (wood && branchSide(wood, next.x, next.z) < branchSide(wood, x, z)) {
      if (e >= wood.h - LIP_HANG - LIP_TOL) { const a = climbAnchor(trunk, x, z, e); onto = { tx: wood.tx, ty: wood.ty, elev: wood.h, ax: a.x, az: a.z }; } else blocked = true;
      break;
    }
    x = next.x; z = next.z; rot = next.rot; cell = c2; moved += next.prog;
    if (lipTop !== null) {
      const me = climbAnchor(trunk, x, z, e);
      if (!trunkHasCell(trunk, me.tx, me.ty) && besideFace(trunk, me.tx, me.ty)) {
        const L = platformLayer(d, me.tx, me.ty, lipTop);
        if (L !== null) { onto = { tx: me.tx, ty: me.ty, elev: L, ax: me.x, az: me.z }; break; }
      }
    }
  }
  return { x, z, rot, tx: cell.tx, ty: cell.ty, moved, blocked, onto };
}

// Is (tx, ty) against one of the trunk's faces (orthogonal to one of its cells), not only a corner?
function besideFace(trunk, tx, ty) {
  const has = (x, y) => x >= 0 && x < trunk.W && trunkHasCell(trunk, x, y);
  return has(tx + 1, ty) || has(tx - 1, ty) || has(tx, ty + 1) || has(tx, ty - 1);
}

// A standable layer of (tx, ty) level with a top (within a step), the one nearest it, or null.
function platformLayer(d, tx, ty, top) {
  if (isClimbable(d, tx, ty)) return null;
  let h = null;
  for (const L of layersAt(d, tx, ty)) if (Math.abs(L - top) <= STEP_MAX && (h === null || Math.abs(L - top) < Math.abs(h - top))) h = L;
  return h;
}

// ---------------------------------------------------------------------------------------------
// UP AND DOWN: the ceiling, the lip, and what is over it
// ---------------------------------------------------------------------------------------------
// Does the column at (tx, ty) top out onto anything (diagonals included: tickClimb's old rule)?
export function columnTopsOut(d, tx, ty, col = climbColumnAt(d, tx, ty)) {
  return !!(col && (col.mantle || mantleTargetAt(d, tx, ty, col.top)));
}

// How high the feet may climb from where the climber is. st = { x, z, elev, tx, ty, from } (from is
// where the hands went on). A branch over the climber's own tile cannot be climbed through: the
// climb stops LIP_HANG under it. A top with somewhere to step off stops LIP_HANG under it too; a
// top with nothing (a free-standing trunk) lets the feet go all the way up. A branch counts only as
// v44's limb exits count it: more than a step over the column's foot and over where the hands went
// on, below the top (shared/dungeon.js climbLimbs). One of the trunk's own round branches is solid
// (branchesOf): beneath it the climb stops with the body under the wood ('under', with `way`, which
// way round to its side); beside it, it stops at its lip. Returns { at, kind: 'top'|'limb'|'under'|'end', limb, tile, way }.
export function climbCeiling(d, trunk, st) {
  const col = colOf(d, trunk, st.tx, st.ty);
  if (!col) return { at: st.elev, kind: 'end', limb: null };
  const topsOut = columnTopsOut(d, st.tx, st.ty, col);
  let at = topsOut ? col.top - LIP_HANG : col.top, kind = topsOut ? 'top' : 'end', limb = null, tile = null, way = 0;
  const me = climbAnchor(trunk, st.x, st.z, st.elev);
  if (!trunkHasCell(trunk, me.tx, me.ty)) {
    const lo = Math.max(col.base, Number.isFinite(st.from) ? st.from : col.base) + STEP_MAX;
    for (const L of layersAt(d, me.tx, me.ty)) {
      if (L <= lo + 1e-6 || L >= col.top - 1e-3 || L <= st.elev + 1e-6) continue;
      if (branchesOf(d, trunk).some((b) => b.tx === me.tx && b.ty === me.ty && Math.abs(b.h - L) < 1e-3)) continue;
      if (L - LIP_HANG < at) { at = L - LIP_HANG; kind = 'limb'; limb = L; tile = { tx: me.tx, ty: me.ty }; }
    }
  }
  for (const b of branchesOf(d, trunk)) {
    if (b.h <= st.elev + 1e-6 || b.h > col.top + STEP_MAX) continue;
    const off = branchSide(b, st.x, st.z);
    if (off > CLIMB_BODY_R + BRANCH_FLANK) continue;
    const under = off < CLIMB_BODY_R ? branchWayOut(d, trunk, b, st) : 0;
    // (hemmed in on both sides, the old way up is kept: nobody is left stuck beneath a branch)
    const stop = under ? branchUnder(b) : b.h - LIP_HANG;
    if (stop < at || (stop <= at && kind === 'top')) { at = stop; kind = under ? 'under' : 'limb'; limb = b.h; tile = { tx: b.tx, ty: b.ty }; way = under; }
  }
  return { at, kind, limb, tile, way };
}

// Where a pull-up onto layer L of tile (tx, ty) lands, coming from (x, z): the nearest point of the
// tile, LAND_INSET inside its edge, when the body stands there with a way off; else the tile's
// centre and the landing rescue, exactly the spot the old snap used (and the save check reads).
export function climbLandingOn(d, tx, ty, L, x, z) {
  // (a branch is round: on it you land on its back, not on its shoulder)
  const c = tileToWorld(tx, ty), h = deckLayersOf(d, ty * d.W + tx).some((l) => l.s === BOUGH_STYLE_ID && Math.abs(l.h - L) < 1e-3) ? 0.2 : TILE / 2 - LAND_INSET;
  const lx = clamp(x, c.x - h, c.x + h), lz = clamp(z, c.z - h, c.z + h);
  const rh = resolveHeight(d, lx, lz, L);
  if (rh !== null && Math.abs(rh - L) <= 1e-6 && bodyFits(d, lx, lz, L) && hasEscape(d, lx, lz, L)) return { x: lx, z: lz, elev: L };
  let ox = c.x, oz = c.z, oe = L;
  const rescue = findLandingSpot(d, ox, oz, oe);
  if (rescue) { ox = rescue.x; oz = rescue.z; oe = resolveHeight(d, ox, oz, oe) ?? oe; }
  return { x: ox, z: oz, elev: oe };
}

// What the climber pulls itself onto from the lip it is at, or null when it is not at one. Over a
// branch on its own tile, that branch; at a top, the platform level with the top nearest the
// climber, among the tiles round the cell it holds (diagonals too): after circling, the one on its
// side. Returns the landing { x, z, elev } plus { kind, tx, ty }.
export function climbLipExit(d, trunk, st) {
  const ceil = climbCeiling(d, trunk, st);
  if (ceil.kind === 'end' || ceil.kind === 'under' || st.elev < ceil.at - LIP_TOL) return null;
  const me = climbAnchor(trunk, st.x, st.z, st.elev);
  if (ceil.kind === 'limb') return { ...climbLandingOn(d, ceil.tile.tx, ceil.tile.ty, ceil.limb, me.x, me.z), kind: 'limb', ...ceil.tile };
  const col = climbColumnAt(d, st.tx, st.ty);
  let best = null;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const nx = st.tx + dx, ny = st.ty + dy;
    const L = platformLayer(d, nx, ny, col.top);
    if (L === null) continue;
    const c = tileToWorld(nx, ny), hh = TILE / 2 - LAND_INSET;
    const dist = Math.hypot(me.x - clamp(me.x, c.x - hh, c.x + hh), me.z - clamp(me.z, c.z - hh, c.z + hh));
    if (!best || dist < best.dist - 1e-9) best = { tx: nx, ty: ny, L, dist };
  }
  if (!best) return null;
  return { ...climbLandingOn(d, best.tx, best.ty, best.L, me.x, me.z), kind: 'top', tx: best.tx, ty: best.ty };
}

// The branch beside the hands a jump steps onto, landed as a pull-up from where the climber is, or
// null. v44's rule (shared/dungeon.js climbExitsUp: a branch round the held cell, more than a step over
// the foot and over where the hands went on, within CLIMB_SIDE_REACH of the climber's height), and now
// also BESIDE the climber: its tile within SIDE_STEP_REACH of the climber's anchor. A one-cell trunk's
// cell has all eight tiles round it, so v44 offered a branch on the far side of the trunk from the
// near one, through the bark; a climber can go round to it now, so it is the branch on its side.
const SIDE_HEIGHT_REACH = 0.5;   // shared/dungeon.js CLIMB_SIDE_REACH
const SIDE_STEP_REACH = 2.0;     // how far the branch's tile may be from the climber's spot: a tile
export function climbSideStep(d, st, trunk = climbTrunkAt(d, st.tx, st.ty)) {
  const col = climbColumnAt(d, st.tx, st.ty);
  if (!col || !trunk) return null;
  const from = Number.isFinite(st.from) ? st.from : col.base;
  const a = climbAnchor(trunk, st.x, st.z, st.elev);
  let best = null;
  for (const e of climbExitsUp(d, st.tx, st.ty, col, a.x, a.z, from)) {
    if (e.top) continue;
    const gap = Math.abs(e.at - st.elev);
    if (gap > SIDE_HEIGHT_REACH) continue;
    const c = worldToTile(e.x, e.z), w = tileToWorld(c.tx, c.ty), h = TILE / 2;
    const reach = Math.hypot(Math.max(w.x - h - a.x, 0, a.x - w.x - h), Math.max(w.z - h - a.z, 0, a.z - w.z - h));
    if (reach > SIDE_STEP_REACH) continue;
    if (!best || gap < best.gap - 1e-9 || (Math.abs(gap - best.gap) <= 1e-9 && reach < best.reach)) best = { e, c, gap, reach };
  }
  if (!best) return null;
  return { ...climbLandingOn(d, best.c.tx, best.c.ty, best.e.elev, a.x, a.z), kind: 'side', tx: best.c.tx, ty: best.c.ty };
}

// Does this cell of the trunk, from this height, climb higher or top out onto something?
function climbLeadsOn(d, trunk, tx, ty, elev) {
  const col = colOf(d, trunk, tx, ty);
  if (!col || elev > col.top + 1e-6 || elev < col.base - STEP_MAX) return false;
  return col.top > elev + 0.25 || columnTopsOut(d, tx, ty, col);
}
// Which way round (1 left, -1 right, 0 nowhere) a climber at a dead end reaches a face that climbs
// higher, or that tops out at its height, the shorter way about the trunk's middle.
export function climbWayOn(d, trunk, st) {
  const m = tileToWorld(trunk.cx, trunk.cy);
  const here = Math.atan2(st.z - m.z, st.x - m.x);
  let best = 0, bestA = Infinity;
  for (const [tx, ty] of trunk.cells) {
    if (tx === st.tx && ty === st.ty) continue;
    if (!climbLeadsOn(d, trunk, tx, ty, st.elev)) continue;
    if (trunkHasCell(trunk, tx + 1, ty) && trunkHasCell(trunk, tx - 1, ty) && trunkHasCell(trunk, tx, ty + 1) && trunkHasCell(trunk, tx, ty - 1)) continue;
    const c = tileToWorld(tx, ty);
    let a = Math.atan2(c.z - m.z, c.x - m.x) - here;
    a = Math.atan2(Math.sin(a), Math.cos(a));
    if (Math.abs(a) < Math.abs(bestA)) { bestA = a; best = a >= 0 ? 1 : -1; }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// ONE STEP OF A LATCHED CLIMB: the server's tick and the client's prediction are this function
// ---------------------------------------------------------------------------------------------
// Move a latched climber by `dir` ('up' | 'down' | 'left' | 'right' | anything else = hang) for
// `dt` seconds, at `speed` up and down (the server's CLIMB_SPEED) and `sideSpeed` round. st = { x, z, rot, elev, tx, ty, from }. Returns the new state and, when the step
// ends somewhere the climb cannot simply carry on, why:
//   land  { x, z, elev }  sliding down reached a branch under the climber's own tile (step onto it)
//   foot  true            sliding down reached the column's foot (step off)
//   onto  { x, z, elev }  at a top's lip, going round carried the climber over the platform
// UP stops at the ceiling (the lip); nothing in here ever takes the climber off the bark by itself:
// each of those is the caller's to act on (server/game.js tickClimb), and the client only stops.
export function climbAdvance(d, trunk, st, dir, dt, speed = 3.2, sideSpeed = CLIMB_SIDE_SPEED) {
  const out = { x: st.x, z: st.z, rot: st.rot, elev: st.elev, tx: st.tx, ty: st.ty, from: st.from, land: null, foot: false, onto: null };
  const col = climbColumnAt(d, st.tx, st.ty);
  if (!col) return out;
  const vertical = (elev) => {
    const s = climbSettle(trunk, out.x, out.z, elev);
    out.elev = elev; out.x = s.x; out.z = s.z; out.rot = s.rot;
    const cell = climbCellAt(d, trunk, out.x, out.z, elev, { tx: out.tx, ty: out.ty });
    if (cell) { out.tx = cell.tx; out.ty = cell.ty; }
  };
  if (dir === 'up') {
    const ceil = climbCeiling(d, trunk, st);
    const ne = Math.max(st.elev, Math.min(ceil.at, st.elev + speed * dt));
    // ROUND THE BRANCH. Close under one, up is a slant: round the trunk toward its side as well as up, so the climber
    // spirals past the wood and comes up beside it, and never stops with its nose against it.
    if (ceil.kind === 'under' && st.elev >= ceil.at - BRANCH_LEAD) {
      const r = climbStepAround(d, trunk, st, ceil.way, sideSpeed * dt * (ne > st.elev ? 0.75 : 1));
      out.x = r.x; out.z = r.z; out.rot = r.rot; out.tx = r.tx; out.ty = r.ty;
      if (r.onto) { out.onto = climbLandingOn(d, r.onto.tx, r.onto.ty, r.onto.elev, r.onto.ax, r.onto.az); return out; }
      if (ne > st.elev) vertical(st.elev + (ne - st.elev) * 0.65);
    } else if (ne !== st.elev) vertical(ne);
    else if (ceil.kind === 'end') {
      // UP FINDS THE WAY. This face stops here with nothing to step onto, but the trunk goes on:
      // scamper round toward the nearest face that climbs higher or tops out onto something.
      // The held cell is sticky (CELL_STICK), so once the climber is squarely in front of the better
      // one it takes hold of it outright; steering alone would swing past it and back for ever.
      const near = climbCellAt(d, trunk, st.x, st.z, st.elev);
      const side = climbWayOn(d, trunk, st);
      if (near && (near.tx !== st.tx || near.ty !== st.ty) && climbLeadsOn(d, trunk, near.tx, near.ty, st.elev)) {
        out.tx = near.tx; out.ty = near.ty;
        vertical(Math.min(climbCeiling(d, trunk, { ...st, tx: near.tx, ty: near.ty }).at, st.elev + speed * dt));
      } else if (side) {
        const r = climbStepAround(d, trunk, st, side, sideSpeed * dt, { lipTop: col.top });
        out.x = r.x; out.z = r.z; out.rot = r.rot; out.tx = r.tx; out.ty = r.ty;
        if (r.onto) out.onto = climbLandingOn(d, r.onto.tx, r.onto.ty, r.onto.elev, r.onto.ax, r.onto.az);
      }
    }
  } else if (dir === 'down') {
    const ne = Math.max(col.base, st.elev - speed * dt);
    const a = climbAnchor(trunk, st.x, st.z, st.elev);
    const land = climbExitDown(d, col, a.x, a.z, st.elev, ne);   // v44's rule: feet first onto it
    if (land) {
      vertical(Math.max(ne, land.elev));
      out.land = climbLandingOn(d, a.tx, a.ty, land.elev, a.x, a.z);
      return out;
    }
    // …and down onto a branch the body would slide into, though its middle is over the next tile
    for (const b of branchesOf(d, trunk)) if (b.h <= st.elev + 1e-6 && b.h > ne + 1e-6 && branchSide(b, st.x, st.z) < CLIMB_BODY_R) {
      out.land = climbLandingOn(d, b.tx, b.ty, b.h, a.x, a.z);
      return out;
    }
    vertical(ne);
    if (ne <= col.base + 1e-3) out.foot = true;
  } else if (dir === 'left' || dir === 'right') {
    const ceil = climbCeiling(d, trunk, st);
    const lipTop = ceil.kind === 'top' && st.elev >= ceil.at - LIP_TOL ? col.top : null;
    const r = climbStepAround(d, trunk, st, dir === 'left' ? 1 : -1, sideSpeed * dt, { lipTop });
    out.x = r.x; out.z = r.z; out.rot = r.rot; out.tx = r.tx; out.ty = r.ty;
    if (r.onto) out.onto = climbLandingOn(d, r.onto.tx, r.onto.ty, r.onto.elev, r.onto.ax, r.onto.az);
  }
  return out;
}
export function limbAt(d, x, z, elev) {
  const t = worldToTile(x, z), P = d.pois || {};
  for (const tree of P.canopyTrees || []) for (const l of tree.limbs || []) for (let s = 0; s < l[4]; s++) {
    if (l[0] + l[2] * s !== t.tx || l[1] + l[3] * s !== t.ty || Math.abs(l[5] - elev) > STEP_MAX * 2) continue;
    const ex = l[0] + l[2] * (l[4] - 1), ey = l[1] + l[3] * (l[4] - 1);
    return { tree, l, up: (P.terraces || []).some((q) => q.tip[0] === ex && q.tip[1] === ey) };
  }
  return null;
}
export const ROUND_DT = 0.05, ROUND_MAX = 90, ROUND_SPEED = 6.6;   // (a scamper: twice as fast as going round by hand)
export function climbRoundTo(d, trunk, x, z, elev, fx, fz) {
  if (!trunk) return null;
  const level = branchesOf(d, trunk).filter((b) => Math.abs(b.h - elev) <= STEP_MAX);
  let here = null;
  for (const b of level) { const s = branchSide(b, x, z); if (s < 0.6 && (!here || s < here.s)) here = { b, s }; }
  if (!here || level.length < 2) return null;
  const h = here.b, e = Math.max(trunk.ground, h.h - LIP_HANG);
  const mid = climbSettle(trunk, h.x0 + h.nx * CLIMB_STANDOFF, h.z0 + h.nz * CLIMB_STANDOFF, e), cell = climbCellAt(d, trunk, mid.x, mid.z, e);
  if (!cell) return null;
  let best = null;
  for (const side of [1, -1]) {
    // off this branch and clear of its tile, so the first step round does not climb straight back onto it
    let c = { x: mid.x, z: mid.z, rot: mid.rot, elev: e, tx: cell.tx, ty: cell.ty }, start = null;
    for (let k = 0; k < 60 && !start; k++) {
      const r = climbStepAround(d, trunk, c, side, CLIMB_SUBSTEP);
      if (r.blocked || r.onto || r.moved < 1e-6) break;
      c = { ...c, x: r.x, z: r.z, rot: r.rot, tx: r.tx, ty: r.ty };
      const a = climbAnchor(trunk, c.x, c.z, e);
      if (branchSide(h, c.x, c.z) >= CLIMB_BODY_R && (a.tx !== h.tx || a.ty !== h.ty)) start = { ...c };
    }
    if (!start) continue;
    for (let k = 0; k < ROUND_MAX; k++) {
      const r = climbAdvance(d, trunk, c, side > 0 ? 'left' : 'right', ROUND_DT, 3.2, ROUND_SPEED);
      if (r.onto) {
        const far = Math.hypot(r.onto.x - h.x1, r.onto.z - h.z1) > TILE * 0.9;
        if (far) { const m = tileToWorld(trunk.cx, trunk.cy), L = Math.hypot(r.onto.x - m.x, r.onto.z - m.z) || 1; let to = ((r.onto.x - m.x) * fx + (r.onto.z - m.z) * fz) / L; if (limbAt(d, r.onto.x, r.onto.z, r.onto.elev)?.up) to += 4; if (!best || to > best.along + 0.1 || (to > best.along - 0.1 && k < best.k)) best = { side: side > 0 ? 'left' : 'right', start, to: r.onto, along: to, k }; }
        break;
      }
      if (Math.hypot(r.x - c.x, r.z - c.z) < 1e-4) break;
      c = { ...c, x: r.x, z: r.z, rot: r.rot, tx: r.tx, ty: r.ty };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// THE PULL-UP: one path, played by both sides
// ---------------------------------------------------------------------------------------------
// From the lip up over the edge, across, and down onto the platform: a cubic whose first handle
// stands straight over the climber and whose second stands straight over the landing, PULL_LIFT
// above the higher of the two, walked at a smoothstep pace whose fastest moment is PULL_SPEED_MAX.
// Both ends are plain numbers on the wire (the server rounds them before it starts), so the client
// builds the identical path.
const PULL_TABLE = 32;
// `round`: the hop from a branch to the bark beside it (climbRoundTo). No heave over a lip: a short flat spring, at a scamper's pace.
const ROUND_HOP_S = 0.2;
export function climbPullPath(from, to, round = false) {
  if (round) {
    const at = (k, up) => [from.x + (to.x - from.x) * k, from.elev + (to.elev - from.elev) * k + up, from.z + (to.z - from.z) * k];
    return pathOf(from, to, [at(0, 0), at(1 / 3, 0.18), at(2 / 3, 0.18), at(1, 0)], (L) => Math.max(ROUND_HOP_S, L / (ROUND_SPEED * 1.6)));
  }
  const top = Math.max(from.elev, to.elev) + PULL_LIFT;
  return pathOf(from, to, [[from.x, from.elev, from.z], [from.x, top, from.z], [to.x, top, to.z], [to.x, to.elev, to.z]], (L) => Math.max(PULL_MIN_S, (1.5 * L) / PULL_SPEED_MAX));
}
function pathOf(from, to, P, time) {
  const lens = [0];
  let prev = bez(P, 0), L = 0;
  for (let i = 1; i <= PULL_TABLE; i++) {
    const q = bez(P, i / PULL_TABLE);
    L += Math.hypot(q[0] - prev[0], q[1] - prev[1], q[2] - prev[2]);
    lens.push(L);
    prev = q;
  }
  return { from, to, P, lens, L, T: time(L) };
}
function bez(P, u) {
  const a = (1 - u) ** 3, b = 3 * u * (1 - u) ** 2, c = 3 * u * u * (1 - u), e = u ** 3;
  return [0, 1, 2].map((k) => a * P[0][k] + b * P[1][k] + c * P[2][k] + e * P[3][k]);
}
// Where the body is `t` seconds into the pull: { x, z, elev, done }.
export function climbPullAt(path, t) {
  const u = clamp(t / path.T, 0, 1);
  if (u >= 1) return { x: path.to.x, z: path.to.z, elev: path.to.elev, done: true };
  const s = path.L * (u * u * (3 - 2 * u));
  let i = 1;
  while (i < path.lens.length - 1 && path.lens[i] < s) i++;
  const a = path.lens[i - 1], b = path.lens[i];
  const f = b > a ? (s - a) / (b - a) : 0;
  const q = bez(path.P, (i - 1 + f) / PULL_TABLE);
  return { x: q[0], z: q[2], elev: q[1], done: false };
}

// ---------------------------------------------------------------------------------------------
// THE REACH, for the save check (shared/honestmoves.js climbEdges)
// ---------------------------------------------------------------------------------------------
// Every place a climb latched at (cx, cy) by a squirrel standing at (x, z), its hands going on at e0,
// can step off onto inside a stamina budget, by the moves the server makes, TICK FOR TICK: the latch
// (climbHold, rounded as the server rounds it), then server ticks of climbAdvance straight up to a
// height, then server ticks of climbAdvance round the trunk at it, then off by the rule at the spot
// reached (jump at the lip over it, jump at a branch beside the hands, or the pull that pushing onto a
// platform at a top starts by itself). Because every step is the server's own step function at the
// server's own tick, the save check and the game cannot disagree about a climb it lists
// (test/honestreach.mjs replays every one). Climbing up, round and up again is not tried, so this
// can only under-count.
//
// Stamina is billed per tick, as tickClimb bills it (`tickCost`), and the last little rise of a
// pull-up is billed as climbing though the game does not charge for it: honest, not generous (it is
// what keeps a 10.5 u climb in one go beyond a level-1 bar, as it always was).
// Returns [{ tx, ty, h, at, cost, kind, own, top, round, plan }]; `plan` is how to play it:
// { up: ticks of up, side: 1 left / -1 right / 0, round: ticks of it, then: 'jump' | 'pull' }.
const REACH_ROUND_MAX = 600;
export function climbReach(d, cx, cy, x, z, e0, { budget, tickCost = 1, tickDt = 0.1, speed = 3.2, zoneId = null } = {}) {
  const trunk = climbTrunkAt(d, cx, cy, zoneId);
  if (!trunk) return [];
  const r2 = (v) => Math.round(v * 100) / 100;
  const hold = climbHold(d, trunk, x, z, e0, { tx: cx, ty: cy });
  const st0 = { x: r2(hold.x), z: r2(hold.z), rot: hold.rot, elev: e0, tx: hold.tx, ty: hold.ty, from: e0 };
  const out = new Map();
  const take = (ex, cost, plan, at) => {
    if (!ex) return;
    const full = cost + Math.max(0, ex.elev - at) / (speed * tickDt) * tickCost;   // the pull's rise, billed as climbing
    if (full > budget + 1e-9) return;
    const t = worldToTile(ex.x, ex.z);
    const k = `${t.tx},${t.ty},${layerKey(ex.elev)}`;
    const prev = out.get(k);
    if (prev && prev.cost <= full) return;
    out.set(k, { tx: t.tx, ty: t.ty, h: ex.elev, at: Math.max(at, ex.elev), cost: full, kind: ex.kind, own: ex.kind === 'limb', top: ex.kind === 'top', round: plan.round > 0, plan });
  };
  const exitsHere = (st, cost, plan) => {
    const lip = climbLipExit(d, trunk, st);
    if (lip) take(lip, cost, { ...plan, then: 'jump' }, st.elev);
    const side = climbSideStep(d, st, trunk);
    if (side) take(side, cost, { ...plan, then: 'jump' }, st.elev);
  };
  // Straight up from the latch, tick by tick, noting each height a branch beside the hands or the
  // lip is reached at: those are the heights worth going round at (and the latch height itself).
  const stops = [{ st: st0, ticks: 0 }];
  let cur = st0;
  for (let k = 1; (k * tickCost) <= budget + 1e-9; k++) {
    const r = climbAdvance(d, trunk, cur, 'up', tickDt, speed);
    if (r.elev <= cur.elev + 1e-9 && Math.hypot(r.x - cur.x, r.z - cur.z) < 1e-6) break;   // at the ceiling: the lip (going round a branch is still going up)
    cur = { x: r.x, z: r.z, rot: r.rot, elev: r.elev, tx: r.tx, ty: r.ty, from: e0 };
    stops.push({ st: cur, ticks: k });
  }
  // The heights round the trunk something could be stepped onto from: every branch level a step
  // over the latch (a side step within half a unit of it, or the lip under it). A stop within reach of
  // one is a height worth going round at; so are the latch height and the top of the climb.
  const marks = new Set();
  for (const [tx, ty] of trunk.cells) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    for (const L of layersAt(d, tx + dx, ty + dy)) if (L > e0 + STEP_MAX) marks.add(L);
  }
  const levels = new Set([0, stops.length - 1]);
  for (const L of marks) {
    let best = -1, bestG = Infinity;
    for (let i = 1; i < stops.length; i++) {
      const e = stops[i].st.elev;
      const g = Math.min(Math.abs(L - e), Math.abs(L - LIP_HANG - e));
      if (g < bestG) { bestG = g; best = i; }
    }
    if (best > 0 && bestG <= 0.5) levels.add(best);
  }
  for (const i of levels) {
    const { st, ticks } = stops[i];
    const base = ticks * tickCost;
    exitsHere(st, base, { up: ticks, side: 0, round: 0 });
    for (const side of [1, -1]) {
      let c = st;
      for (let k = 1; k <= REACH_ROUND_MAX; k++) {
        const cost = base + k * tickCost;
        if (cost > budget + 1e-9) break;
        const r = climbAdvance(d, trunk, c, side > 0 ? 'left' : 'right', tickDt, speed);
        const plan = { up: ticks, side, round: k };
        if (r.onto) { take({ ...r.onto, kind: 'top' }, cost, { ...plan, then: 'pull' }, c.elev); break; }
        if (Math.hypot(r.x - c.x, r.z - c.z) < 1e-6) break;             // blocked
        c = { x: r.x, z: r.z, rot: r.rot, elev: c.elev, tx: r.tx, ty: r.ty, from: e0 };
        exitsHere(c, cost, plan);
        if (k > 4 && Math.hypot(c.x - st.x, c.z - st.z) < CLIMB_SIDE_SPEED * tickDt * 0.6) break;   // all the way round
      }
    }
  }
  return [...out.values()];
}

// Every tile and layer a climb on this trunk could ever step off onto, by any rule: the platforms
// level with a top and every branch round it. A superset of climbReach's answer with no budget and
// no blocking, for an audit that has to be sure (test/flows.js's sequence-break check).
export function climbExitCandidates(d, trunk) {
  if (trunk.cands) return trunk.cands;
  const out = new Map();
  for (const [tx, ty] of trunk.cells) {
    const col = climbColumnAt(d, tx, ty);
    if (!col) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = tx + dx, ny = ty + dy;
      if (isClimbable(d, nx, ny)) continue;
      for (const L of layersAt(d, nx, ny)) {
        const isTop = Math.abs(L - col.top) <= STEP_MAX;
        const isLimb = L > col.base + STEP_MAX && L < col.top - 1e-3;
        if (isTop || isLimb) out.set(`${nx},${ny},${layerKey(L)}`, { tx: nx, ty: ny, h: L });
      }
    }
  }
  return (trunk.cands = [...out.values()]);
}

// ---------------------------------------------------------------------------------------------
// HOLDING STILL IS FREE. It used to cost 20 a second anywhere above the first step, so stopping to
// look for the way on, or reaching an edge, slid the climber back to the ground. A climber with no
// direction held keeps its grip for nothing, at any height; it gains no travel by it, because no
// movement is free and nothing refills on the bark. Server tickClimb and the client's stamina
// prediction (main.js) both ask this, so they agree.
export function climbHangIsFree(d, st, dir) {
  return !dir;
}
