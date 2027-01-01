
// World Y per lattice index. Quarter-ish granularity is already the terrain idiom
// (smoothHeights snaps to quarter-steps; the tile-type heightDelta input steps by 0.25).
export const BRICK_LATTICE = 0.375;
// One block. This IS shared/dungeon.js's STEP_MAX — the number that makes the whole system
// legible without the author ever learning a rule (test/bricks.js asserts they stay equal).
export const BRICK_H = 0.75;
// Per-zone hard ceiling, enforced in deserializeDungeon BEFORE the index is built — same
// family as MAX_LEVEL_CELLS. Derivation (plan §6.2/§6.6): 3000 boxes = 36k triangles against
// the Drey's measured 58,488 terrain / ~75,700 total, and ~39 KB of savezone payload.
export const BRICK_MAX = 3000;
// Highest legal lattice index (~64 world units of build height). Bounds `k` so a crafted
// 1e9 can never make the column walk or the render band arithmetic run away.
export const BRICK_K_MAX = 170;

// Lattice units each shape occupies — the ONE table every other reader derives from (the run
// walk, occupancy, the sanitizer's overlap pass, the renderer's instance height). A shape that
// is not in here does not exist as far as this build is concerned, which is what "fail closed"
// means in practice: adding a char here without a render branch is the mistake the header warns
// against, and test/bricks.js pins the set at exactly these three.
export const SHAPE_UNITS = { b: 2, s: 1, r: 2 };
export const isBrickShape = (s) => Object.prototype.hasOwnProperty.call(SHAPE_UNITS, s);
// Ramps — and ONLY ramps — carry an orientation. Keeping the predicate here (rather than
// spelling `s === 'r'` at each of the five call sites) is what lets a future oriented shape
// arrive in one edit instead of five.
export const isOrientedShape = (s) => s === 'r';
export const BRICK_ORIENTS = ['n', 'e', 's', 'w'];
export const isBrickOrient = (o) => o === 'n' || o === 'e' || o === 's' || o === 'w';
// The orientation a ramp gets when the record does not name a legal one. Defaulting rather than
// dropping the whole record is deliberate: orientation is cosmetic (see the header), so a ramp
// with a garbled suffix still collides correctly, and dropping it would silently open a hole in
// a wall. Every OTHER sanitizer failure is still a drop, because every other field is load-bearing.
export const DEFAULT_ORIENT = 'n';
// The orientation to store for shape `s` — undefined for the unoriented shapes, so a block's
// record stays exactly the 4-key object P1 serialized and the round-trip stays byte-stable.
export const normalizeOrient = (s, o) => (isOrientedShape(s) ? (isBrickOrient(o) ? o : DEFAULT_ORIENT) : undefined);

// The lattice index of a world Y, or null when the surface is not ON the lattice (nothing can
// rest flush on it). Integer-valued by construction, so "a brick is on the lattice" is
// structural rather than something a sanitizer has to enforce against 0.7500000001.
export function latticeIndex(y) {
  if (!Number.isFinite(y)) return null;
  const k = Math.round(y / BRICK_LATTICE);
  if (Math.abs(k * BRICK_LATTICE - y) > 1e-6) return null;
  return k;
}
export const latticeY = (k) => k * BRICK_LATTICE;

// --- the derived column index -------------------------------------------------------------
// d.bricks is the serialized truth: a flat array of { i, k, s, m } records. d._brickCols is a
// DERIVED, never-serialized Map<cellIndex, Map<latticeIndex, record>> — what layersAt actually
// reads, so the hot path is one Map.get plus a short upward walk instead of a linear scan of
// an unindexed array on every movement sub-step and every BFS state.
//
// Defined NON-ENUMERABLE so no JSON.stringify / spread / structured copy of a dungeon can ever
// carry a stale index across a boundary the rebuild does not cross.
export function buildBrickIndex(d) {
  const cols = new Map();
  for (const b of d.bricks || []) {
    let col = cols.get(b.i);
    if (!col) { col = new Map(); cols.set(b.i, col); }
    col.set(b.k, b);
  }
  Object.defineProperty(d, '_brickCols', { value: cols, writable: true, enumerable: false, configurable: true });
  return cols;
}
function colsOf(d) {
  if (!d._brickCols) buildBrickIndex(d);
  return d._brickCols;
}
export function brickCount(d) { return (d.bricks || []).length; }

// The cell's brick column (Map<k, record>) or null. Bounds-checked like bridgeAt.
export function brickColumnAt(d, tx, ty) {
  if (!d.bricks || !d.bricks.length) return null; // the fast path every un-bricked zone takes
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return null;
  const col = colsOf(d).get(ty * d.W + tx);
  return col && col.size ? col : null;
}

// THE COLLISION HINGE. The top world-Y of the contiguous brick run RESTING ON `baseY` in this
// cell, or:
//   undefined — no run is based here, so the caller keeps the surface it already had
//   null      — reserved for P3: the run's top carries a walkable:false tile-type tag, so the
//               layer is SUPPRESSED entirely and the column is a pure obstacle at any height.
//               P1 never returns it; layersAt already handles it so P3 needs no new branch.
// Allocation-free (scalars only), matching the rest of the collision core's style.
export function brickRunTop(d, tx, ty, baseY) {
  const col = brickColumnAt(d, tx, ty);
  if (!col) return undefined;
  let k = latticeIndex(baseY);
  if (k === null) return undefined; // an off-lattice surface can host nothing flush
  let rec = col.get(k);
  if (!rec) return undefined;
  for (;;) {
    const next = k + SHAPE_UNITS[rec.s];
    const up = col.get(next);
    if (!up) return latticeY(next);
    k = next;
    rec = up;
  }
}

// The RECORDS of that run, bottom-up (empty array when there is none). The renderer draws
// exactly this, from exactly the same bases layersAt resolves against — so render and
// collision agree BY CONSTRUCTION rather than by two implementations staying in step. A brick
// the collision model does not see is a brick nobody draws (the W-G lesson, applied forward).
export function brickRunFrom(d, tx, ty, baseY) {
  const out = [];
  const col = brickColumnAt(d, tx, ty);
  if (!col) return out;
  let k = latticeIndex(baseY);
  if (k === null) return out;
  for (;;) {
    const rec = col.get(k);
    if (!rec) return out;
    out.push(rec);
    k += SHAPE_UNITS[rec.s];
  }
}

// Is lattice index `k` a legal base for a NEW brick in this cell, given the cell's own
// supporting surfaces? `surfaces` is the list of base world-Ys the caller resolved from the
// collision model (the ground surface and/or the deck top — see layersAt); passing them in
// rather than reading them here is what keeps this module free of a dungeon.js import cycle.
export function brickSupported(d, tx, ty, k, surfaces) {
  for (const s of surfaces || []) {
    if (!Number.isFinite(s) || s < 0) continue;
    const k0 = latticeIndex(s);
    if (k0 === null) continue;
    if (k === k0) return true;                        // flush on the surface itself
    const top = brickRunTop(d, tx, ty, s);
    if (top !== undefined && top !== null && latticeIndex(top) === k) return true; // on the run's top
  }
  return false;
}

// Does a SUPPORTED brick fill this cell at all? The predicate the buildZoneMeshes wall-
// classification audit is written against (plan §5, the HZ-4 fourth axis): a cell that draws
// bricks must never also draw a 3.2-tall wall block. In P1 the two are disjoint by
// construction — a brick needs an isFloor surface or a bridge under it, and the wall branch
// fires only where there is NEITHER — and test/bricks.js pins that as an invariant so a P3
// cantilever cannot quietly break it.
export function brickFillsCell(d, tx, ty, surfaces) {
  for (const s of surfaces || []) {
    if (brickRunFrom(d, tx, ty, s).length) return true;
  }
  return false;
}

// Would a brick of shape `s` based at lattice index `k` intrude on the units an existing brick
// in this cell already owns — in EITHER direction (a 2-unit block at k owns k and k+1, so it
// blocks a new brick at k+1 and is blocked by one at k-1)? Exported so the editor can say
// "there's already a brick there" without duplicating the shape arithmetic.
export function brickOccupied(d, i, k, s = 'b') {
  const col = colsOf(d).get(i);
  if (!col) return false;
  const units = SHAPE_UNITS[s] || 1;
  for (let u = 0; u < units; u++) if (col.has(k + u)) return true;
  for (const [ek, er] of col) if (ek < k && ek + SHAPE_UNITS[er.s] > k) return true;
  return false;
}

// --- edit ops ------------------------------------------------------------------------------
// Structural checks only (cap · bounds · lattice · occupancy). The GROUNDED rule is the
// caller's, via brickSupported, because only the caller knows the cell's surfaces.
// Returns the record on success, null on refusal — never throws.
export function addBrick(d, i, k, s = 'b', m = 0, o = undefined) {
  if (!Number.isInteger(i) || i < 0 || i >= d.W * d.H) return null;
  if (!Number.isInteger(k) || k < 0 || k > BRICK_K_MAX) return null;
  if (!isBrickShape(s)) return null;
  if (!d.bricks) d.bricks = [];
  if (d.bricks.length >= BRICK_MAX) return null;
  if (brickOccupied(d, i, k, s)) return null;
  const cols = colsOf(d);
  let col = cols.get(i);
  const orient = normalizeOrient(s, o);
  const rec = orient === undefined ? { i, k, s, m: m | 0 } : { i, k, s, m: m | 0, o: orient };
  d.bricks.push(rec);
  if (!col) { col = new Map(); cols.set(i, col); }
  col.set(k, rec);
  return rec;
}

export function removeBrick(d, i, k) {
  const cols = colsOf(d);
  const col = cols.get(i);
  if (!col || !col.has(k)) return false;
  col.delete(k);
  if (!col.size) cols.delete(i);
  const at = (d.bricks || []).findIndex((b) => b.i === i && b.k === k);
  if (at >= 0) d.bricks.splice(at, 1);
  if (d.bricks && !d.bricks.length) delete d.bricks; // stay sparse: no bricks → no `bricks` key
  return true;
}

export function brickAt(d, i, k) {
  const col = colsOf(d).get(i);
  return (col && col.get(k)) || null;
}

// Change an existing brick's shape / material / orientation in place, or refuse and leave the
// document EXACTLY as it was. Retyping is not a field poke because it can change the record's
// FOOTPRINT: growing a slab back into a block claims a second lattice unit, which the brick
// above may already own. Remove-then-add is therefore the honest implementation — it reuses
// addBrick's one occupancy rule instead of writing a second one that could disagree — and the
// rollback is what keeps a refused retype from leaving a hole where a brick used to be.
export function retypeBrick(d, i, k, { s, m, o } = {}) {
  const cur = brickAt(d, i, k);
  if (!cur) return null;
  const prev = { ...cur };
  removeBrick(d, i, k);
  const rec = addBrick(d, i, k, s === undefined ? prev.s : s, m === undefined ? prev.m : m, o === undefined ? prev.o : o);
  if (rec) return rec;
  addBrick(d, prev.i, prev.k, prev.s, prev.m, prev.o);
  return null;
}

// --- the on-disk line ------------------------------------------------------------------------
//   "<i>:<k>:<shape><mat>[<orient>][:<typeId>]"
// Everything after <mat> is OPTIONAL and POSITIONAL, reserved now so P2's ramp orientation and
// P3's tile-type tag append to the same record with no second format bump. See the contract in
// shared/levelformat.js's LEVEL_FORMAT_VERSION comment.
// An UNORIENTED shape emits no suffix, so every line a P1 build ever wrote re-encodes to the
// same bytes a P2 build writes — which is what makes "a P1-authored file round-trips
// byte-identically through P2 code" (plan §P2 gate 5) true by construction rather than by test.
export function encodeBrick(b) {
  const o = normalizeOrient(b.s, b.o);
  return `${b.i}:${b.k}:${b.s}${b.m | 0}${o === undefined ? '' : o}`;
}
// Parse one line into a raw record, or null if it is not even shaped like one. Range/registry
// policy lives in levelformat.js's sanitizeBricks — this only decodes.
export function decodeBrick(str) {
  if (typeof str !== 'string') return null;
  const parts = str.split(':');
  if (parts.length < 3) return null;
  const i = Number(parts[0]);
  const k = Number(parts[1]);
  const body = parts[2];
  if (!body) return null;
  const s = body[0];
  // "<mat><orient?>" — the orientation is the FIRST reserved positional field, so it is matched
  // here rather than split on a delimiter (the ':' delimiter belongs to P3's typeId).
  const tail = /^(\d+)([a-z])?$/.exec(body.slice(1));
  if (!tail) return null;
  const rec = { i, k, s, m: Number(tail[1]) };
  if (tail[2] !== undefined) rec.o = tail[2]; // legality is the sanitizer's call, not the decoder's
  return rec;
}
// Canonical order: by cell index, then by lattice index. Deterministic, so
// serialize → deserialize → serialize is byte-stable regardless of authoring order.
export const compareBricks = (a, b) => (a.i - b.i) || (a.k - b.k);
