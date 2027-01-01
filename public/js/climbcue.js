import * as THREE from 'three';
import { TILE, STEP_MAX, worldToTile, tileToWorld, climbColumnAt, mantleTargetAt, tileTypeAt, isClimbable, layersAt } from '/shared/dungeon.js';
import { climbTrunkAt, barkDist } from '/shared/climbpath.js';
import { BIND, keyName } from './keybinds.js';
import { climbShellCells } from './decor.js';

// ---------------------------------------------------------------------------
// WHICH FACE (pure)
// ---------------------------------------------------------------------------

// How far away a climbable face is still worth naming, in tiles. The latch itself reaches about a
// tile (the server's TILE + CLIMB_LATCH_REACH from the column's centre); the extra room is what
// lets a prompt appear BEFORE you are pressed against the bark, which is the whole point of a cue.
export const CUE_RANGE_TILES = 3;

// Within one trunk, a cell that TOPS OUT is preferred over the nearest cell when it is no more than
// this much further away (world units: one tile).
export const TOPS_OUT_BIAS = TILE;

export function facePoint(x, z, tx, ty, d = null) {
  const c = tileToWorld(tx, ty);
  const h = TILE / 2;
  const box = { x: Math.max(c.x - h, Math.min(x, c.x + h)), z: Math.max(c.z - h, Math.min(z, c.z + h)) };
  if (!d) return box;
  let best = null; let bd = Infinity;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (isClimbable(d, tx + dx, ty + dz)) continue;
    const p = dx ? { x: c.x + dx * h, z: box.z } : { x: box.x, z: c.z + dz * h };
    const dd = Math.hypot(p.x - x, p.z - z);
    if (dd < bd) { bd = dd; best = p; }
  }
  return best ?? box; // a cell buried inside a trunk has no face; nearestClimbFace skips it
}
export function faceDistance(x, z, tx, ty, d = null) {
  const p = facePoint(x, z, tx, ty, d);
  return Math.hypot(p.x - x, p.z - z);
}
// A cell with at least one side that is not more bark: something a body can be pressed against.
function hasFace(d, tx, ty) {
  return !isClimbable(d, tx + 1, ty) || !isClimbable(d, tx - 1, ty) || !isClimbable(d, tx, ty + 1) || !isClimbable(d, tx, ty - 1);
}

// ---------------------------------------------------------------------------
// WHERE A LATCHED BODY STANDS (pure) — the climb's own "my head is inside the wall"
// ---------------------------------------------------------------------------
// OWNER, LIVE: "your head goes through the wall". Two separate reasons, both fixed here because
// both are answers to one question — where is the bark face, relative to a latched squirrel:
//
//   1. THE POSE PUSHED INTO IT. main.js's climb branch set body.position.z = +0.12, and body-local
//      +Z is FORWARD, i.e. straight into the trunk. On top of a torso whose own half-depth is
//      0.378 x bodyW (up to 0.47 on a chonky squirrel) against a contact distance of 0.45, the
//      front half of the animal was inside the bark before the pose did anything at all.
//
//   2. THE FACING WAS AT THE COLUMN'S CENTRE, NOT AT ITS FACE. The server sets p.rot to
//      atan2(cx - px, cz - pz), which points at the cell's MIDDLE. That is right for choosing a
//      cell and wrong for standing on one: on a DIAGONAL latch (the First Hollow's trunk is
//      grabbed diagonally from the deck) it turns the squirrel 45 degrees off the surface, so it
//      hugged a corner instead of a wall and half of it went through the bark beside it.
//
// This function answers both, PURELY, so the test measures the same numbers the renderer draws. It
// walks the server's own latchClimb candidate order — the faced tile, then the four neighbours —
// and the first climbable one is the wall being held (latchClimb's other filters are the SERVER's
// business; by the time a client is drawing a latched squirrel the server has already chosen).
//
// Returns { tx, ty, faceX, faceZ, nx, nz, yaw, gap, slope, lift } or null:
//   nx/nz  the unit normal of that face pointing AWAY from the trunk;
//   yaw    the heading that squares the body to the surface (looking along -n, into the wall);
//   gap    how far that bark is from the body's own spot, which the climb pose lies up against (armpose.js applyBark: it
//          knows how deep its own belly is, so a chonky sqwirl lies further off than a slim one);
//   slope  how fast the bark falls away up the trunk (a taper), or comes out (a flare);
//   lift   how far up the trunk it is.
//
// It is a VISUAL correction only. Nothing here touches store.me.x/z or goes on the wire: the
// server owns the latched position and this moves the mesh inside it.
// fix/climbing: THE FACE IS THE DRAWN BARK. A climber now goes round the trunk on a path round the
// bark the client draws (shared/climbpath.js), so the face it holds is the nearest point of that
// bark at its own height, not the nearest side of a square cell: round a round trunk the normal
// turns with the climber, and the gap is measured to the bark it is actually against. `y` is the
// climber's height (the trunk tapers); `zoneId` picks the Drey's village body as decor.js does.
export function climbStandoff(d, x, z, rot, y, zoneId = null) {
  if (!d) return null;
  const here = worldToTile(x, z);
  const fx = here.tx + Math.round(Math.sin(rot || 0));
  const fy = here.ty + Math.round(Math.cos(rot || 0));
  const cands = [[fx, fy], [here.tx + 1, here.ty], [here.tx - 1, here.ty], [here.tx, here.ty + 1], [here.tx, here.ty - 1],
    [here.tx + 1, here.ty + 1], [here.tx + 1, here.ty - 1], [here.tx - 1, here.ty + 1], [here.tx - 1, here.ty - 1], [here.tx, here.ty]];
  for (const [cx, cy] of cands) {
    if (!isClimbable(d, cx, cy)) continue;
    const trunk = climbTrunkAt(d, cx, cy, zoneId);
    if (!trunk) continue;
    const col = climbColumnAt(d, cx, cy);
    const b = barkDist(trunk, x, z, Number.isFinite(y) ? y : (col ? col.base : 0));
    const nx = b.nx, nz = b.nz, len = b.d;
    // the bark beside its feet and beside its nose: a trunk flares at the foot and tapers up, and the body lies along it
    const y0 = Number.isFinite(y) ? y : (col ? col.base : 0), lo = barkDist(trunk, x, z, y0 + 0.1).d, hi = barkDist(trunk, x, z, y0 + 1.14).d;
    const slope = Math.max(-0.4, Math.min(0.4, (hi - lo) / 1.04)), mid = (lo + hi) / 2;
    return { tx: cx, ty: cy, faceX: x - nx * len, faceZ: z - nz * len, nx, nz, yaw: Math.atan2(-nx, -nz), gap: mid, slope, lift: Number.isFinite(y) && col ? Math.max(0, y - col.base) : 0 };
  }
  return null;
}

// The 8-connected climbable cells joined to (tx, ty), bounded to a box around it: one trunk. Keys
// are "tx,ty". Bounded so a great trunk's disc costs at most the box, whatever the level authors.
function trunkCells(d, tx, ty, box) {
  const key = (x, y) => x + ',' + y;
  const out = new Set([key(tx, ty)]);
  const stack = [[tx, ty]];
  while (stack.length) {
    const [ux, uy] = stack.pop();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = ux + dx, ny = uy + dy;
        if (Math.abs(nx - tx) > box || Math.abs(ny - ty) > box) continue;
        const k = key(nx, ny);
        if (out.has(k) || !isClimbable(d, nx, ny)) continue;
        out.add(k);
        stack.push([nx, ny]);
      }
    }
  }
  return out;
}

// Whether two climbable cells are one trunk: joined through climbable cells, within `box` tiles of
// the first. main.js asks this before a walk-in borrows the F command's aim, so a squirrel pushed
// into one tree of a chimney never grabs the other.
export function sameTrunk(d, a, b, box = 8) {
  if (!a || !b || !isClimbable(d, a.tx, a.ty) || !isClimbable(d, b.tx, b.ty)) return false;
  return trunkCells(d, a.tx, a.ty, box).has(b.tx + ',' + b.ty);
}

// The climbable face a squirrel standing at (x, z) with its feet at feetH should be pointed at,
// within `rangeTiles`, or null. Returns
//   { tx, ty, col, dist, topsOut, aimX, aimZ, faceX, faceZ }
// where (faceX, faceZ) is the nearest point of the column's square (where the prompt stands) and
// `dist` the distance to it. (aimX, aimZ) is what main.js hands climbLatchTargetAt: the GRID step to
// the column when it is one of the eight tiles around the squirrel's own, so the helper's first
// candidate, and the server's faced tile once main.js turns the squirrel along it, is exactly this
// cell; otherwise the unit direction to the column's centre (a trunk still a few paces off).
//
// A column is a candidate when there is something to climb from here: its top must clear the feet
// by more than a step. That is latchClimb's own headroom rule and it is the ONLY rule the cue
// repeats, deliberately: the cue must name exactly what the latch can grab. An earlier version also
// skipped a column whose foot stood above the feet, which read well ("a trunk starting on the deck
// overhead is not one you are standing at") and was wrong, because the server latches those and
// lifts you to the foot (p.elev = max(feet, col.base)). On the Elderwood's terraces that left three
// ledges where F worked and nothing on screen said so, which is the whole defect this module exists
// to remove. test/climbcue.mjs sweeps every shipped zone for that disagreement.
// DOES THIS COLUMN ACTUALLY TOP OUT? Not "does it advertise a mantle" — the two used to be the
// same question and the difference is what stranded players on the First Hollow's trunk. A column
// tops out when a climber reaching its top can step off it, which is exactly what the server asks
// at the lip (server/game.js tickClimb → shared/dungeon.js mantleTargetAt, diagonals included).
// The cue, the F command's refusal and the server therefore all answer it the same way.
export function topsOutAt(d, tx, ty, col) {
  if (!col) return false;
  return !!(col.mantle || mantleTargetAt(d, tx, ty, col.top));
}

export function nearestClimbFace(d, x, z, feetH, rangeTiles = CUE_RANGE_TILES) {
  if (!d || !d.tileTypes || !d.tileType) return null; // no registry, no climbable cell anywhere
  const here = worldToTile(x, z);
  const r = Math.ceil(rangeTiles);
  const reach = rangeTiles * TILE;
  const cands = [];
  for (let ty = here.ty - r; ty <= here.ty + r; ty++) {
    for (let tx = here.tx - r; tx <= here.tx + r; tx++) {
      if (tx === here.tx && ty === here.ty) continue; // our own tile is never the column
      const col = climbColumnAt(d, tx, ty);           // bounds-checked; null unless climbable
      if (!col) continue;
      if (col.top <= feetH + STEP_MAX) continue;        // nothing meaningfully above
      if (col.base > feetH + STEP_MAX) continue;        // its foot is out of reach above (server latchClimb)
      if (!hasFace(d, tx, ty)) continue;                 // buried inside its trunk
      const dist = faceDistance(x, z, tx, ty, d);
      if (dist > reach) continue;
      cands.push({ tx, ty, col, dist });
    }
  }
  if (!cands.length) return null;
  let nearest = cands[0];
  for (const c of cands) if (c.dist < nearest.dist) nearest = c;
  let pick = nearest;
  if (!topsOutAt(d, nearest.tx, nearest.ty, nearest.col)) {
    const trunk = trunkCells(d, nearest.tx, nearest.ty, r * 2 + 2);
    let top = null;
    for (const c of cands) {
      if (!topsOutAt(d, c.tx, c.ty, c.col) || !trunk.has(c.tx + ',' + c.ty)) continue;
      if (!top || c.dist < top.dist) top = c;
    }
    if (top && top.dist <= nearest.dist + TOPS_OUT_BIAS) pick = top;
  }
  const gx = pick.tx - here.tx, gy = pick.ty - here.ty;
  let aimX = gx, aimZ = gy;
  if (Math.max(Math.abs(gx), Math.abs(gy)) > 1) {
    const c = tileToWorld(pick.tx, pick.ty);
    const len = Math.hypot(c.x - x, c.z - z) || 1;
    aimX = (c.x - x) / len; aimZ = (c.z - z) / len;
  }
  const f = facePoint(x, z, pick.tx, pick.ty, d);
  return { tx: pick.tx, ty: pick.ty, col: pick.col, dist: pick.dist, topsOut: topsOutAt(d, pick.tx, pick.ty, pick.col), aimX, aimZ, faceX: f.x, faceZ: f.z };
}

// ---------------------------------------------------------------------------
// MOTION (pure): the one number every animated part of the cue reads
// ---------------------------------------------------------------------------

// prefers-reduced-motion, read at USE time (the OS setting can change while the game is open), from
// one cached MediaQueryList so the per-frame read is a property access, not a new query.
let motionQuery = null;
export function prefersReducedMotion() {
  try {
    if (!motionQuery && typeof matchMedia === 'function') motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
    return !!(motionQuery && motionQuery.matches);
  } catch { return false; }
}

export const CUE_PULSE_HZ = 0.8;   // one slow breath a little over a second long
export const CUE_STATIC = 0.85;    // the reduced-motion level: bright, and still

// The breathing level, 0.4 to 1, of the rim on the trunk you are near. Under reduced motion it is a
// CONSTANT, not a slower wave: "reduce" means the thing does not move, so the cue says the same
// thing by being bright rather than by pulsing.
export function cuePulse(tSec, reduced) {
  if (reduced) return CUE_STATIC;
  return 0.7 + 0.3 * Math.sin(tSec * Math.PI * 2 * CUE_PULSE_HZ);
}

// ---------------------------------------------------------------------------
// THE COLUMNS (pure): every climbable cell, its body and where it can be climbed from
// ---------------------------------------------------------------------------

// Every climbable cell with its column and its four sides. For each side that is not another
// climbable cell:
//   lo      where the visible face starts: the neighbour's LOWEST surface, or the column's own
//           foot when the neighbour is lower or has no floor. A side whose neighbour's lowest
//           surface already reaches the column top is flush against it (the First Hollow's perch
//           stands against its trunk's west face) and is left out: bark over that cliff would
//           only z-fight it.
//   stands  every surface on that side a squirrel could climb this column FROM: a layer at least
//           a step below the top and not more than a step under the foot. That is where the rims
//           go, deck levels included, so a trunk that carries three decks is marked on each.
export function climbColumns(d) {
  const out = [];
  if (!d || !d.tileTypes || !d.tileType) return out;
  for (let ty = 0; ty < d.H; ty++) {
    for (let tx = 0; tx < d.W; tx++) {
      const col = climbColumnAt(d, tx, ty);
      if (!col) continue;
      const def = tileTypeAt(d, tx, ty);
      const sides = [];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = tx + dx, ny = ty + dy;
        if (isClimbable(d, nx, ny)) continue;
        const layers = layersAt(d, nx, ny);
        const low = layers.length ? Math.min(...layers) : -Infinity;
        if (low >= col.top - 0.25) continue;
        const lo = Math.max(col.base, low);
        const stands = layers.filter((h) => col.top > h + STEP_MAX && h >= col.base - STEP_MAX);
        sides.push({ dx, dy, lo, stands });
      }
      out.push({ tx, ty, col, hex: def && Number.isFinite(def.hex) ? def.hex : 0x6b4a2b, sides });
    }
  }
  return out;
}

// 8-connected clusters of climbable cells: one trunk is one cluster, whatever its footprint.
// Returns a Map from "tx,ty" to a cluster index, and the count.
export function climbClusters(columns) {
  const key = (x, y) => x + ',' + y;
  const at = new Map(columns.map((c) => [key(c.tx, c.ty), c]));
  const id = new Map();
  let n = 0;
  for (const c of columns) {
    if (id.has(key(c.tx, c.ty))) continue;
    const stack = [c];
    id.set(key(c.tx, c.ty), n);
    while (stack.length) {
      const u = stack.pop();
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const k = key(u.tx + dx, u.ty + dy);
          if (!at.has(k) || id.has(k)) continue;
          id.set(k, n);
          stack.push(at.get(k));
        }
      }
    }
    n++;
  }
  return { id, count: n };
}

// ---------------------------------------------------------------------------
// THE SCENE HALF
// ---------------------------------------------------------------------------
const SHELL_INSET = 0.04;      // bark sits a hair inside the collision square: no z-fight with a neighbour's cliff
const SCRATCH_OUT = 0.015;     // scratches a hair proud of the bark they score
const RIM_W = 1.15;            // how far out from the face the shavings lie, in world units
const CHIPS = 9;               // how many to a side of a cell
const RIM_Y = 0.045;           // …and its lift off the surface it lies on
const RIM_COLOR = 0xe8b878;    // fresh wood, the inside of the bark
export const RIM_REST = 0.62;  // how bright every rim is, always
export const RIM_NEAR = 1.0;   // how bright the rim of the trunk you are near gets at the top of a breath
const SCRATCH_COLOR = 0xf6e2b8;

// Merge flat quads into one BufferGeometry. `quads` is an array of four [x,y,z] corners each,
// wound so the normal faces out; `normals` the matching unit normal.
function quadsGeometry(quads, normals) {
  const pos = new Float32Array(quads.length * 18);
  const nor = new Float32Array(quads.length * 18);
  for (let i = 0; i < quads.length; i++) {
    const [a, b, c, dd] = quads[i];
    const n = normals[i];
    const tri = [a, b, c, a, c, dd];
    for (let k = 0; k < 6; k++) {
      pos.set(tri[k], i * 18 + k * 3);
      nor.set(n, i * 18 + k * 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}

// The four corners of the side of cell (tx,ty) facing (dx,dy), from y0 to y1. The face is held
// SHELL_INSET inside the cell along its normal, and along its own width at each end where the trunk
// does NOT continue (`cutA` at the lower coordinate, `cutB` at the higher). That is what makes the
// shell watertight: where two bark cells meet, both faces run flush to the shared edge and join;
// where a face ends at a corner, both faces that meet there are pulled in by the same amount, so
// there is no hairline slit to see the hollow interior through. Wound counter-clockwise from
// outside.
function sideQuad(tx, ty, dx, dy, y0, y1, cutA, cutB) {
  const c = tileToWorld(tx, ty);
  const h = TILE / 2;
  if (dx !== 0) {
    const x = c.x + dx * (h - SHELL_INSET);
    const za = c.z - h + cutA, zb = c.z + h - cutB;
    return dx > 0
      ? [[x, y0, zb], [x, y0, za], [x, y1, za], [x, y1, zb]]
      : [[x, y0, za], [x, y0, zb], [x, y1, zb], [x, y1, za]];
  }
  const z = c.z + dy * (h - SHELL_INSET);
  const xa = c.x - h + cutA, xb = c.x + h - cutB;
  return dy > 0
    ? [[xa, y0, z], [xb, y0, z], [xb, y1, z], [xa, y1, z]]
    : [[xb, y0, z], [xa, y0, z], [xa, y1, z], [xb, y1, z]];
}

function shavings(b, tx, ty, dx, dy, y) {
  const c = tileToWorld(tx, ty), h = TILE / 2;
  const rnd = (k) => { const v = Math.sin(tx * 127.1 + ty * 311.7 + (dx * 3 + dy) * 74.7 + y * 19.19 + k * 53.3) * 43758.5453; return v - Math.floor(v); };
  for (let i = 0; i < CHIPS; i++) {
    if (rnd(i + 110) < 0.45 * Math.sin((tx * 1.7 + ty * 2.3 + dx) * 1.3) + 0.2) continue;   // heaps and bare patches, not a border
    const along = (rnd(i) * 2 - 1) * (h + 0.1), out = h + 0.04 + RIM_W * rnd(i + 20) ** 1.8;
    const x = c.x + (dx ? dx * out : along), z = c.z + (dy ? dy * out : along);
    const a = rnd(i + 40) * Math.PI * 2, len = 0.06 + 0.12 * rnd(i + 60) ** 2, wid = 0.028 + 0.03 * rnd(i + 80), curl = 0.02 + 0.05 * rnd(i + 90);
    const ux = Math.cos(a), uz = -Math.sin(a), vx = -uz, vz = ux;
    const at = (s, t, up) => [x + ux * len * s + vx * wid * t, y + up, z + uz * len * s + vz * wid * t];
    // two leaves of one curl: flat on the ground at the middle, lifted at the tips
    b.quads.push([at(0, 1, 0), at(1, 0.35, curl), at(1, -0.35, curl), at(0, -1, 0)], [at(-1, 0.35, curl), at(0, 1, 0), at(0, -1, 0), at(-1, -0.35, curl)]);
    b.normals.push([0, 1, 0], [0, 1, 0]);
  }
}

// Build the cue for a zone: a THREE.Group holding the bark shells and scratches (only on the cells
// decor.js climbShellCells names, see the header) and one rim mesh per trunk (everywhere), or null
// when the zone has nothing climbable. The group carries `userData.rims` (one material per trunk)
// and `userData.cluster` (cell to trunk) for the per-frame breathing.
export function buildClimbCue(d, zoneId) {
  const columns = climbColumns(d);
  if (!columns.length) return null;
  const group = new THREE.Group();
  group.name = 'climbCue';
  const { id: clusterOf, count } = climbClusters(columns);

  const shellAt = climbShellCells(d, zoneId);
  if (shellAt.size) {
    // THE SHELL, one mesh per colour: the visible sides, plus the cap.
    const byHex = new Map();
    const scratch = [];
    for (const c of columns) {
      if (!shellAt.has(c.tx + ',' + c.ty)) continue;
      const entry = byHex.get(c.hex) || { quads: [], normals: [] };
      byHex.set(c.hex, entry);
      // Along a face, the trunk continues where the cell's LATERAL neighbour is climbable too.
      const cut = (ax, ay) => (isClimbable(d, c.tx + ax, c.ty + ay) ? 0 : SHELL_INSET);
      for (const s of c.sides) {
        const span = c.col.top - s.lo;
        if (span < 0.05) continue;
        const lat = s.dx !== 0 ? [[0, -1], [0, 1]] : [[-1, 0], [1, 0]];
        entry.quads.push(sideQuad(c.tx, c.ty, s.dx, s.dy, s.lo, c.col.top, cut(...lat[0]), cut(...lat[1])));
        entry.normals.push([s.dx, 0, s.dy]);
        // CLAW SCRATCHES: three parallel strokes, raked to one side, at one or two heights on every
        // visible side tall enough to carry them. The colour of fresh wood under bark, so they read
        // on bark, on vine and on crag alike.
        if (span < 0.9) continue;
        const bands = span >= 2.2 ? [0.38, 0.74] : [0.55];
        for (const f of bands) scratch.push({ c, s, y: s.lo + span * f });
      }
      // …and the cap, pulled in on each edge the trunk does not continue over, so the caps of two
      // neighbouring cells meet as one lid.
      const cw = tileToWorld(c.tx, c.ty);
      const h = TILE / 2;
      const y = c.col.top;
      const xa = cw.x - h + cut(-1, 0), xb = cw.x + h - cut(1, 0);
      const za = cw.z - h + cut(0, -1), zb = cw.z + h - cut(0, 1);
      entry.quads.push([[xa, y, zb], [xb, y, zb], [xb, y, za], [xa, y, za]]);
      entry.normals.push([0, 1, 0]);
    }
    for (const [hex, entry] of byHex) {
      const mesh = new THREE.Mesh(quadsGeometry(entry.quads, entry.normals),
        new THREE.MeshStandardMaterial({ color: hex, roughness: 0.95, metalness: 0 }));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = 'climbCueShell';
      group.add(mesh);
    }
    if (scratch.length) {
      // Three strokes of UNEVEN length, raked off the vertical and dropping as they go, at a little
      // over half strength: an animal's claws dragged down bark, rather than three even tally marks
      // scored with a ruler (which is what an evenly spaced, full-strength set looked like).
      const STROKES = 3;
      const LEN = [0.46, 0.62, 0.5];
      const geo = new THREE.PlaneGeometry(0.06, 1);
      const mat = new THREE.MeshBasicMaterial({ color: SCRATCH_COLOR, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
      const inst = new THREE.InstancedMesh(geo, mat, scratch.length * STROKES);
      inst.name = 'climbCueScratches';
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      const scale = new THREE.Vector3(1, 1, 1);
      const p = new THREE.Vector3();
      let i = 0;
      for (const { c, s, y } of scratch) {
        const cw = tileToWorld(c.tx, c.ty);
        const h = TILE / 2 - SHELL_INSET + SCRATCH_OUT; // proud of the face they score
        const yaw = Math.atan2(s.dx, s.dy);          // a plane faces +z; turn it to the side's normal
        const ax = s.dy !== 0 ? 1 : 0, az = s.dx !== 0 ? 1 : 0; // along the face, to space the strokes
        for (let k = 0; k < STROKES; k++) {
          const along = (k - 1) * 0.19;
          p.set(cw.x + s.dx * h + ax * along, y - k * 0.06, cw.z + s.dy * h + az * along);
          e.set(0, yaw, 0.42, 'YXZ');
          q.setFromEuler(e);
          scale.set(1, LEN[k], 1);
          m.compose(p, q, scale);
          inst.setMatrixAt(i++, m);
        }
      }
      inst.instanceMatrix.needsUpdate = true;
      group.add(inst);
    }
  }

  // THE RIMS, one mesh (and one material) per trunk, so the one you are near can breathe alone.
  const buckets = Array.from({ length: count }, () => ({ quads: [], normals: [] }));
  for (const c of columns) {
    const b = buckets[clusterOf.get(c.tx + ',' + c.ty)];
    for (const s of c.sides) {
      for (const h of s.stands) {
        shavings(b, c.tx, c.ty, s.dx, s.dy, h + RIM_Y);
      }
    }
  }
  const rims = [];
  for (let k = 0; k < count; k++) {
    const mat = new THREE.MeshBasicMaterial({ color: RIM_COLOR, transparent: true, opacity: RIM_REST, depthWrite: false, side: THREE.DoubleSide });
    rims.push(mat);
    if (!buckets[k].quads.length) continue;
    const mesh = new THREE.Mesh(quadsGeometry(buckets[k].quads, buckets[k].normals), mat);
    mesh.name = 'climbCueRim';
    mesh.renderOrder = 2;
    group.add(mesh);
  }
  group.userData.rims = rims;
  group.userData.cluster = clusterOf;
  return group;
}

// ---------------------------------------------------------------------------
// LIVE STATE: what main.js drives
// ---------------------------------------------------------------------------
let cueGroup = null;
let liveFace = null;   // where the prompt stands ({tx, ty, col, faceX, faceZ}), or null
let liveReady = false; // …and whether Interact would climb right now (main.js nearestInteractable)
// fix/climbing: THE LIP. A latched climber at the lip of a top or a branch gets the prompt for the move
// that takes it over (jump, or the touch ⤴️ button), standing on the platform it will land on. Null
// when the climber is at no lip.
let liveLip = null;

function disposeGroup(g) {
  g.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) m.dispose();
  });
}

// Zone entry and every remesh: drop the last zone's cue, build this one's. `scene` null just drops
// it (logged out). Safe on a zone with nothing climbable: it leaves nothing behind.
export function attachClimbCue(scene, d, zoneId) {
  if (cueGroup) {
    if (cueGroup.parent) cueGroup.parent.remove(cueGroup);
    disposeGroup(cueGroup);
    cueGroup = null;
  }
  liveFace = null;
  liveReady = false;
  liveLip = null;
  if (!scene || !d) return null;
  const g = buildClimbCue(d, zoneId);
  if (g) { scene.add(g); cueGroup = g; }
  return g;
}

// The 4 Hz proximity poll hands over where the prompt stands and whether it is lit.
export function setClimbFace(face, ready) {
  liveFace = face || null;
  liveReady = !!(face && ready);
}
// main.js hands over the lip the climber is at ({ x, elev, z } of the landing), or null.
export function setClimbLip(lip) {
  liveLip = lip && Number.isFinite(lip.x) ? { x: lip.x, y: lip.elev, z: lip.z } : null;
}
// Read back, for the proof harness and the tests: what the prompt is showing right now.
export function climbCueState() {
  return {
    face: liveFace ? { tx: liveFace.tx, ty: liveFace.ty, x: liveFace.faceX, z: liveFace.faceZ } : null,
    ready: liveReady,
    lip: liveLip ? { ...liveLip } : null,
    shown: !!(promptEl && promptEl.style.display !== 'none'),
    label: promptEl ? `${promptEl.firstChild.textContent} ${promptEl.lastChild.textContent}` : null,
  };
}

// ---- the world prompt (DOM) ----
const PROMPT_CSS = `
#climb-prompt {
  position: fixed; left: 0; top: 0; z-index: 13; pointer-events: none; display: none;
  align-items: center; gap: 7px; padding: 4px 11px 4px 5px; border-radius: 999px;
  background: rgba(28, 20, 12, 0.9); border: 1.5px solid rgba(240, 184, 64, 0.45);
  color: #f3e3bd; font: 700 calc(14px * var(--ui-scale, 1.1)) 'Trebuchet MS', system-ui, sans-serif;
  letter-spacing: .02em; white-space: nowrap; opacity: .72; box-shadow: 0 4px 14px rgba(0, 0, 0, .45);
  will-change: transform;
}
#climb-prompt::after {
  content: ''; position: absolute; left: 50%; bottom: -7px; margin-left: -6px;
  border-left: 6px solid transparent; border-right: 6px solid transparent; border-top: 7px solid rgba(28, 20, 12, 0.9);
}
#climb-prompt .cp-key {
  display: inline-flex; align-items: center; justify-content: center; min-width: 24px; height: 24px; padding: 0 5px;
  border-radius: 5px; border: 1px solid #3a2a14; border-bottom-width: 3px; background: #6f5733; color: #f4e4c0; line-height: 1;
}
#climb-prompt.is-ready { opacity: 1; border-color: #f0b840; color: #ffe8b0; }
#climb-prompt.is-ready .cp-key { background: #c2861f; color: #2b1a06; border-color: #7a5312; animation: climbCueBlink .9s ease-in-out infinite; }
@keyframes climbCueBlink {
  0%, 45% { background: #c2861f; transform: scale(1); }
  55%, 100% { background: #ffe3a3; transform: scale(1.08); }
}
@media (prefers-reduced-motion: reduce) {
  #climb-prompt.is-ready .cp-key { animation: none; background: #ffd27a; }
}
`;
export const PROMPT_STYLE = PROMPT_CSS; // read by test/climbcue.mjs for the reduced-motion rule
let promptEl = null;
let promptKey = '';
let promptPos = '';
function ensurePrompt() {
  if (promptEl || typeof document === 'undefined' || !document.body) return promptEl;
  if (!document.getElementById('climb-cue-style')) {
    const st = document.createElement('style');
    st.id = 'climb-cue-style';
    st.textContent = PROMPT_CSS;
    document.head.appendChild(st);
  }
  promptEl = document.createElement('div');
  promptEl.id = 'climb-prompt';
  // The coach card and the interact hint carry the words for a screen reader; this is the
  // picture of the same instruction, standing where the thing is.
  promptEl.setAttribute('aria-hidden', 'true');
  const k = document.createElement('span');
  k.className = 'cp-key';
  const l = document.createElement('span');
  l.className = 'cp-label';
  l.textContent = 'Climb';
  promptEl.append(k, l);
  document.body.appendChild(promptEl);
  return promptEl;
}

// The key a player presses, as they would name it: the Interact bind on a keyboard, the ✋ pill's
// own glyph on touch (the pill is the control there, and it says "✋ Climb" too).
export function promptKeyLabel(touch) {
  return touch ? '✋' : keyName(BIND.interact);
}
// …and at a lip, the jump key (the ⤴️ button on touch): the move that pulls you over.
export function lipKeyLabel(touch) {
  return touch ? '⤴️' : keyName(BIND.jump);
}
export const LIP_LABEL = 'Climb up';

// Where on the face the prompt stands: at the face point, a little over head height, never above
// the column's own top (a short stump keeps its prompt on the stump).
export function promptAnchorY(col) {
  return Math.min(col.top, col.base + 2.4);
}

export function hideClimbCue() {
  if (promptEl && promptEl.style.display !== 'none') promptEl.style.display = 'none';
}

// Every frame: breathe the near rim, stand the prompt on its face. `hidden` is main.js's own
// "not now" (a window open, the editor, dead, already on a wall or gliding). `lipHidden` is the same
// question for the lip prompt, which shows WHILE on a wall. Returns the rim level it set on the near
// trunk (for the tests), or -1 when no trunk is near.
const tmpV = new THREE.Vector3();
export function tickClimbCue(camera, canvas, tSec, hidden, lipHidden = true) {
  const reduced = prefersReducedMotion();
  let nearLevel = -1;
  if (cueGroup) {
    const rims = cueGroup.userData.rims;
    const near = liveFace && !hidden ? cueGroup.userData.cluster.get(liveFace.tx + ',' + liveFace.ty) : -1;
    for (let k = 0; k < rims.length; k++) {
      const want = k === near ? RIM_REST + (RIM_NEAR - RIM_REST) * cuePulse(tSec, reduced) : RIM_REST;
      if (k === near) nearLevel = want;
      if (rims[k].opacity !== want) rims[k].opacity = want;
    }
  }
  const lip = liveLip && !lipHidden ? liveLip : null;
  const el = (liveFace && !hidden) || lip ? ensurePrompt() : promptEl;
  if (!el) return nearLevel;
  if ((!lip && (!liveFace || hidden)) || !camera || !canvas) { hideClimbCue(); return nearLevel; }
  if (lip) tmpV.set(lip.x, lip.y + 0.9, lip.z).project(camera);
  else tmpV.set(liveFace.faceX, promptAnchorY(liveFace.col), liveFace.faceZ).project(camera);
  if (tmpV.z > 1 || tmpV.x < -1.2 || tmpV.x > 1.2 || tmpV.y < -1.2 || tmpV.y > 1.2) { hideClimbCue(); return nearLevel; }
  const r = canvas.getBoundingClientRect();
  const x = Math.round(r.left + (tmpV.x + 1) / 2 * r.width);
  const y = Math.round(r.top + (1 - tmpV.y) / 2 * r.height - 10);
  const touch = document.body.classList.contains('touch');
  const label = lip ? lipKeyLabel(touch) : promptKeyLabel(touch);
  if (label !== promptKey) { el.firstChild.textContent = label; promptKey = label; }
  const words = lip ? LIP_LABEL : 'Climb';
  if (el.lastChild.textContent !== words) el.lastChild.textContent = words;
  const ready = lip ? true : liveReady;
  if (el.classList.contains('is-ready') !== ready) el.classList.toggle('is-ready', ready);
  const pos = `translate3d(${x}px, ${y}px, 0) translate(-50%, -100%)`;
  if (pos !== promptPos) { el.style.transform = pos; promptPos = pos; }
  if (el.style.display !== 'flex') el.style.display = 'flex';
  return nearLevel;
}
