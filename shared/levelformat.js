// Canonical, diff-friendly serialization for a zone `dungeon` document. Runs in both
// Node (server + bake script + CI) and the browser (the editor). A baked level is the
// editable source of truth once it exists; generators become its starting point.
//
// Design goals:
//  - small + git-diffable: editing one tile/height touches one line, not a 7000-cell blob
//  - byte-stable: serialize(d) and serialize(deserialize(serialize(d))) are identical
//  - exact round-trip: no rounding — JSON emits each Float32's shortest exact repr
//
// Encodings:
//  - tiles  (0/1): one run-length string per row, counts alternating from 0
//                  ("3,4,3" = 3 walls, 4 floors, 3 walls; "0,84" = a full floor row)
//  - heights (mostly 0): sparse "index:value" strings, only non-zero cells
//  - bridges (default -1): sparse "index:value" strings, only suspended (>=0) cells
//  - bricks (absent by default): sparse "<i>:<k>:<shape><mat>" lines, one solid block per line,
//                  sorted by (cell, lattice index) — see LEVEL_FORMAT_VERSION's suffix contract
//  - rooms/spawn/exits/pois/props: verbatim (deep-cloned), insertion order preserved
//
// id/def/seed are intentionally NOT serialized — the loader re-tags them from the
// zone id + ZONE_DEFS at load time, so the file stays content-only and stable.
import { TILE_DAMAGE_MAX, TILE_SLOW_MIN } from './tiletypes.js';
import {
  BRICK_MAX, BRICK_K_MAX, SHAPE_UNITS, isBrickShape, isOrientedShape, isBrickOrient, DEFAULT_ORIENT,
  decodeBrick, encodeBrick, compareBricks, buildBrickIndex,
} from './bricks.js';
import { sanitizeDecks2, encodeDeck2, compareDecks2, buildDeckIndex } from './decklayers.js';

// Bumped 1 -> 2 for the editor terrain power-up bundle (WP-A floorStyle + WP-B tileType/
// tileTypes). Once-per-bundle discipline: every new field below is optional/sparse and
// defaulted on load, so an old format:1 file loads and renders identically — the version
// number is a signal, not a gate.
//
// Bumped 2 -> 3 for the editor-correctness wave: authored `rot` on decor set-pieces and on
// gameplay entities (NPC/station facing), so those objects are rotatable in the editor like
// props already were. Both fields ride the verbatim pois/decor clone (no serializer change)
// and are sparse — an object never rotated carries no `rot`, so a format:2 file loads and
// renders byte-identically. Facing is sanitized on the safe spawn path (Number.isFinite guard
// in server/zones.js, alongside sanitizeCustomNpc), so a hostile value can never reach render.
//
// Bumped 3 -> 4 for THE BRICK BUNDLE (`dungeon.bricks`, P12-2 Phase 1). Unlike every addition
// since version 1, this one is NOT cosmetic and does NOT ride a verbatim clone: it is a new
// top-level serializer key that CHANGES COLLISION (shared/dungeon.js layersAt substitutes a
// brick run's top for the surface it rests on). A reader that does not know the key drops the
// bricks silently and then walks through walls the writer considers solid — precisely the
// gameplay-visible divergence the version exists to signal. Strictly stronger than the 1 -> 2
// case (floorStyle/tileType), so this is not a judgement call.
//
// ONE BUMP, NOT THREE — the reserved-positional-suffix contract. A brick line is
//   "<i>:<k>:<shape><mat>[<orient>][:<typeId>]"
// and EVERY field after <mat> is optional and positional: P2's ramp orientation (n|e|s|w) and
// P3's tileTypes gameplay tag append to the same record and are ABSENT on a plain block. So a
// P1-authored file is byte-identical after P3 ships and needs no further bump. A zone with no
// bricks emits no `bricks` key at all, so every shipped format:3 file loads, renders and bakes
// byte-identically — the version number stays a signal, not a gate.
//
// Bumped 4 -> 5 for MORE THAN ONE PLATFORM PER TILE (feat/platform-layers, P12): the optional
// top-level `decks2` key, "<i>:<h>:<style>" per extra platform over a cell's first one (bridges),
// sorted by (cell, height). Like the bricks it CHANGES COLLISION (layersAt walks it), so a reader
// that does not know it would walk through a platform the writer holds as solid: the version is a
// signal that matters, and the PROTO note goes with it. A zone with no stacked platform emits no
// `decks2` key, so every format:4 file loads identically; the committed levels were rewritten at 5
// through this very serializer (scripts/level-format-migrate.mjs), which changes only the number.
export const LEVEL_FORMAT_VERSION = 5;

const clone = (x) => JSON.parse(JSON.stringify(x));

// --- SEC: load-time rails ----------------------------------------------------
// deserializeDungeon is the ONE gate every level document passes through — the savezone
// handler, /levelrestore, /levelrevert and the boot loader (registerBakedLevel) all call it.
// Both guards below therefore live HERE rather than in any one caller, so a hostile document
// is neutralized no matter which door it arrives at, INCLUDING a hostile draft already sitting
// on the live volume (it is re-sanitized at the next boot).

// Hard ceiling on the grid the decoder is willing to allocate. The typed arrays below cost
// 9 bytes/cell (1 Uint8 + 2 Float32) and the bridges array is then `.fill(-1)`-ed, so every one
// of those bytes is actually TOUCHED. On unvalidated W/H from the wire a ~200-byte message
// ("W":200000,"H":10000) therefore commits the process to reserving and writing ~18 GB. Under the
// container memory limit we deploy to that is an OOM KILL of the whole server — not catchable at
// all, so handleSaveZone's try/catch never gets a turn and every connected player is dropped;
// where the allocator does refuse instead, it does so only after a multi-second stall. Either way
// the check has to happen BEFORE a single byte is reserved, which is why it lives here rather than
// in any one caller. 200000 cells (≈1.8 MB of grid) mirrors the ceiling handleSaveZone already
// enforced after the fact; the largest shipped level is 7056 cells.
export const MAX_LEVEL_CELLS = 200000;

// --- The savezone payload cliff ---------------------------------------------
// The WS server sets maxPayload, and an over-cap frame is dropped by the ws layer BEFORE any
// handler runs: the socket is closed with 1009 and NO 'zonesaved' reply is ever sent. To the
// owner that is a Save button that silently does nothing — the worst shape a failure can take
// on an action whose whole point is not losing work.
//
// The old ceiling was 96 KB, and its comment sized it against "the Drey is ~12 KB". That
// estimate is 4x stale: measured compact savezone frames today are drey 10,854 B (11.0%),
// elderwood1 16,382 B (16.7%) and hollowdeep 50,951 B, 51.8% of the cap, unedited. A few
// thousand more heights entries in one zone reaches the cliff. (The Drey's number moved
// 7,574 -> 10,854 with the Treehouse Drey relayout: a 104 by 104 grid with 333 bridge cells,
// 147 tileType entries and 51 bridgeStyle entries, still 5 percent of the current 256 KB cap.)
//
// Raised to 256 KB. The payload cap was never the DoS primitive here: the real rate defence is
// the 50 msg/s token bucket + the per-IP connection cap, and the real DECODE bound is
// MAX_LEVEL_CELLS above, which is checked before a byte is allocated regardless of how big the
// frame was. It IS still security-adjacent — it raises the bytes one connection can make the
// server buffer per frame — so it lives here as ONE named constant that both the server's
// WebSocketServer and the client's pre-flight read, instead of two magic numbers free to drift.
//
// And the raise alone would only MOVE the cliff. savePayloadRefusal is the other half: the
// editor measures the frame it is about to send and refuses out loud below the cap, turning a
// silent drop into a legible message. That closes the bug for every zone, at any cap.
export const WS_MAX_PAYLOAD = 256 * 1024;
// Refuse at 85% rather than at the cap: the client measures the JSON it is about to send, but
// the frame the server counts carries protocol overhead the client cannot see, and a refusal
// that only fires AFTER the transport already dropped the frame is worth nothing.
export const SAVE_PAYLOAD_LIMIT = Math.floor(WS_MAX_PAYLOAD * 0.85);

// KB, one decimal — every save-size number shown to an owner (the refusal message, the
// toolbar's ongoing size meter) goes through this so they can never disagree on rounding.
// The caps here are KB-scale (a few hundred KB), not MB — deliberately no MB switching, one
// less UI state to keep consistent for a range that never needs it.
export const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

// null = send it. Otherwise the message to show the owner INSTEAD of sending — naming the zone,
// the measured size and the ceiling, because "save failed" without a number says nothing about
// how much has to come out.
export function savePayloadRefusal(zoneId, bytes) {
  if (!(bytes > SAVE_PAYLOAD_LIMIT)) return null;
  return `⚠️ ${zoneId} is too large to save — ${kb(bytes)} against a ${kb(SAVE_PAYLOAD_LIMIT)} limit `
    + `(the connection drops anything over ${kb(WS_MAX_PAYLOAD)}). Remove some geometry, props or decor and save again.`;
}

// --- The ongoing size meter (toolbar) ---------------------------------------
// The pre-flight above only speaks up at Save time. An owner who wants to know how much
// headroom they have LEFT, mid-session, needs the same measurement on an ongoing basis — so
// the meter's thresholds are stated directly in terms of the pre-flight's own numbers, not a
// second guess at them. SAVE_PAYLOAD_WARN gives a heads-up at 70% of the WS ceiling; `hot`'s
// boundary is deliberately SAVE_PAYLOAD_LIMIT itself (bytes > SAVE_PAYLOAD_LIMIT), the EXACT
// condition savePayloadRefusal refuses on — the meter must never read "you're fine" for a save
// that would be refused right now.
export const SAVE_PAYLOAD_WARN = Math.floor(WS_MAX_PAYLOAD * 0.70);

// 'normal' | 'warn' | 'hot' classification of `bytes` for a savezone message. `hot`'s boundary
// matches savePayloadRefusal's exactly (see above) by construction, not by coincidence.
export function sizeMeterLevel(bytes) {
  if (bytes > SAVE_PAYLOAD_LIMIT) return 'hot';
  if (bytes > SAVE_PAYLOAD_WARN) return 'warn';
  return 'normal';
}

function assertDims(W, H) {
  if (!Number.isInteger(W) || !Number.isInteger(H)) throw new Error('bad level dimensions: W/H must be integers');
  if (W <= 0 || H <= 0) throw new Error('bad level dimensions: W/H must be positive');
  if (W * H > MAX_LEVEL_CELLS) throw new Error(`bad level dimensions: ${W}x${H} exceeds ${MAX_LEVEL_CELLS} cells`);
}

// HZ-Grief, server side. shared/tiletypes.js documents the anti-grief contract (damage clamped
// to [0, TILE_DAMAGE_MAX], slowMult to [TILE_SLOW_MIN, 1]) but the only code that applied it was
// addTileType (shared/leveledit.js) — a CLIENT-side authoring helper the SAVE path never calls.
// A crafted `tileTypes` therefore rode verbatim through deserialize → serialize → disk, so:
//   - `damage: 1e9` became an instakill carpet (the env damage tick pierces block AND armor), and
//   - `slowMult: 50` made the server's OWN anti-teleport clamp 50x looser on those cells
//     (handleMove derives maxDist from speed * slowMult), i.e. a server-blessed speed hack.
// Re-running the same sanitizers on LOAD closes both. Entries are clamped IN PLACE (the array is
// already this function's private deep clone) so a well-formed registry keeps its exact key order
// and every field we don't police — the round-trip stays byte-stable and the on-disk SHAPE is
// unchanged, which is why LEVEL_FORMAT_VERSION does not move.
function sanitizeTileTypes(list) {
  const out = [];
  for (const t of Array.isArray(list) ? list : []) {
    if (!t || typeof t !== 'object' || Array.isArray(t)) continue; // a junk entry is dropped, not repaired
    if (!Number.isInteger(t.id) || t.id < 1 || t.id > 255) continue; // ids index a Uint8Array cell; 0 = plain
    // walkable/heightDelta gate COLLISION — a non-finite delta poisons every step check that
    // reads this cell's surface. Same defaults addTileType applies.
    t.walkable = t.walkable !== false;
    if (!Number.isFinite(t.heightDelta)) t.heightDelta = 0;
    // climbTop is optional+sparse: a non-finite value is dropped so climbColumnAt falls back to
    // its auto-resolve instead of latching onto NaN.
    if ('climbTop' in t && !Number.isFinite(t.climbTop)) delete t.climbTop;
    // trunkH (tree world v2, F15): how tall a climbable type's trunk is DRAWN, sparse like climbTop.
    // Render-only, but still a number the renderer sizes geometry from, so a junk value is dropped
    // and a huge one clamped rather than drawn.
    if ('trunkH' in t) { if (!Number.isFinite(t.trunkH) || t.trunkH <= 0) delete t.trunkH; else t.trunkH = Math.min(60, t.trunkH); }
    // The two hazard flags, clamped to the ranges tiletypes.js documents. Sparse contract kept:
    // a default value is DELETED rather than written, exactly as addTileType leaves it absent.
    if ('damage' in t) {
      if (!Number.isFinite(t.damage) || t.damage <= 0) delete t.damage;
      else t.damage = Math.min(TILE_DAMAGE_MAX, t.damage);
    }
    if ('slowMult' in t) {
      if (!Number.isFinite(t.slowMult) || t.slowMult >= 1) delete t.slowMult;
      else t.slowMult = Math.max(TILE_SLOW_MIN, t.slowMult);
    }
    out.push(t);
  }
  return out;
}

// SEC/BRICKS: the same load-time clamping sanitizeTileTypes gets, for the same reason — bricks
// are a COLLISION-BEARING field arriving from the wire, and this is the one gate every document
// passes through. Rejected records are DROPPED, never repaired (the sanitizeTileTypes idiom):
// a half-understood brick is a brick the client and server could resolve differently.
//
//  - BRICK_MAX is enforced FIRST, before anything is built, so a 100,000-record payload costs
//    a length check rather than 100,000 allocations + a Map of columns (the MAX_LEVEL_CELLS
//    family of ceiling — a hard, documented bound on what the decoder will commit to).
//  - `i` must be an integer cell index inside the grid; `k` a non-negative integer <= BRICK_K_MAX
//    (a crafted 1e9 would otherwise walk the run loop and the render band arithmetic).
//  - `shape` must be one the CURRENT build actually implements (see shared/bricks.js's header on
//    why the decoder fails closed on a shape it cannot collide or draw). P2 implements all three
//    — block, slab, ramp — so all three are now accepted HERE, in the same change that gave
//    layersAt and the renderer a branch for them. That ordering is the whole rule.
//  - `orient` (the first reserved positional field) is only meaningful on a ramp: it is DROPPED
//    on any other shape, so the sparse contract holds and a block's line stays 4 fields wide.
//    An illegal or missing orientation on a ramp DEFAULTS rather than dropping the record —
//    orientation is cosmetic (shared/bricks.js's header), and dropping the brick would punch a
//    hole in a wall over a purely visual field. Every load-bearing field still drops.
//  - `mat` is coerced with |0; an unknown id already degrades safely through materialHex's
//    FALLBACK_STRUCT_HEX, so it needs no registry check.
//  - Duplicate (i,k) → last wins, and the result is re-sorted, so serialize → deserialize →
//    serialize is byte-stable regardless of the order the records arrived in.
function sanitizeBricks(list, W, H) {
  const out = [];
  if (!Array.isArray(list)) return out;
  const cells = W * H;
  const seen = new Map(); // "i:k" -> index in out, for last-wins de-duplication
  for (const line of list.slice(0, BRICK_MAX)) { // SEC: the cap is a slice, not a post-hoc trim
    const b = decodeBrick(line);
    if (!b) continue;
    if (!Number.isInteger(b.i) || b.i < 0 || b.i >= cells) continue;
    if (!Number.isInteger(b.k) || b.k < 0 || b.k > BRICK_K_MAX) continue;
    if (!isBrickShape(b.s)) continue;
    b.m = b.m | 0;
    if (isOrientedShape(b.s)) b.o = isBrickOrient(b.o) ? b.o : DEFAULT_ORIENT;
    else if (b.o !== undefined) delete b.o;
    const key = b.i + ':' + b.k;
    const at = seen.get(key);
    if (at !== undefined) { out[at] = b; continue; }
    seen.set(key, out.length);
    out.push(b);
  }
  out.sort(compareBricks);
  // OVERLAP: a 2-unit block at k owns k AND k+1, so a second record at k+1 intrudes on it. The
  // run walk would step straight over that record — it would neither collide nor render — so
  // it is dead weight that still eats a cap slot and still round-trips. Drop the intruder and
  // keep the lower brick, which is the one the run below it already rests on.
  const kept = [];
  let lastCell = -1;
  let lastEnd = 0;
  for (const b of out) {
    if (b.i === lastCell && b.k < lastEnd) continue;
    kept.push(b);
    lastCell = b.i;
    lastEnd = b.k + (SHAPE_UNITS[b.s] || 1);
  }
  return kept;
}

// Alternating run-lengths starting with the count of 0s (which may be 0). Sum === W.
function encodeRow(tiles, off, W) {
  const out = [];
  let expect = 0;
  let i = 0;
  while (i < W) {
    let len = 0;
    while (i < W && tiles[off + i] === expect) { len++; i++; }
    out.push(len);
    expect ^= 1;
  }
  return out.join(',');
}

function decodeRow(str, tiles, off) {
  if (!str) return;
  let i = 0;
  let val = 0;
  for (const part of str.split(',')) {
    const len = +part;
    for (let k = 0; k < len; k++) tiles[off + i++] = val;
    val ^= 1;
  }
}

export function serializeDungeon(d) {
  const W = d.W;
  const H = d.H;
  const tiles = [];
  for (let ty = 0; ty < H; ty++) tiles.push(encodeRow(d.tiles, ty * W, W));
  const heights = [];
  const bridges = [];
  for (let i = 0; i < W * H; i++) {
    if (d.heights[i] !== 0) heights.push(i + ':' + d.heights[i]);
    if (d.bridges[i] >= 0) bridges.push(i + ':' + d.bridges[i]);
  }
  const obj = {
    format: LEVEL_FORMAT_VERSION,
    W,
    H,
    spawn: { tx: d.spawn.tx, ty: d.spawn.ty },
    tiles,
    heights,
    bridges,
    rooms: clone(d.rooms || []),
    exits: clone(d.exits || []),
    pois: clone(d.pois || {}),
    props: clone(d.props || []),
  };
  // Optional per-cell structure material (0 = plank). Emitted ONLY when non-default cells
  // exist, so zones that never set a material serialize byte-identically to before.
  if (d.bridgeStyle) {
    const bridgeStyle = [];
    for (let i = 0; i < W * H; i++) if (d.bridgeStyle[i]) bridgeStyle.push(i + ':' + d.bridgeStyle[i]);
    if (bridgeStyle.length) obj.bridgeStyle = bridgeStyle;
  }
  // Optional per-cell GROUND-floor material (WP-A; 0 = palette floor). Same sparse contract
  // as bridgeStyle — emitted only when non-default cells exist, so unstyled zones are
  // byte-identical to before.
  if (d.floorStyle) {
    const floorStyle = [];
    for (let i = 0; i < W * H; i++) if (d.floorStyle[i]) floorStyle.push(i + ':' + d.floorStyle[i]);
    if (floorStyle.length) obj.floorStyle = floorStyle;
  }
  // Optional per-cell tile TYPE (WP-B; 0 = plain floor/wall) + the zone's author-defined
  // tileTypes registry. Same sparse/optional contract: tileType emits only tagged cells;
  // the registry rides verbatim (deep-cloned) and only when the zone actually has one. A
  // zone that never used the Tile Type tool serializes exactly as a format:1 file did.
  if (d.tileType) {
    const tileType = [];
    for (let i = 0; i < W * H; i++) if (d.tileType[i]) tileType.push(i + ':' + d.tileType[i]);
    if (tileType.length) obj.tileType = tileType;
  }
  if (d.tileTypes && d.tileTypes.length) obj.tileTypes = clone(d.tileTypes);
  // BRICKS (P12-2): one brick per line, sorted by (cell, lattice) so the file is deterministic
  // and editing one brick touches one line. Emitted ONLY when the zone actually has bricks —
  // the same only-if-non-empty contract bridgeStyle/floorStyle/tileType keep — so every shipped
  // zone bakes byte-identically and a format:3 file is still exactly what it was. Sorted here
  // rather than trusting insertion order: the editor appends in click order, and the round-trip
  // has to be byte-stable regardless. Emitted AFTER the tileTypes registry because P3's optional
  // `:typeId` suffix references it, so a reader meets the registry before the references.
  if (d.bricks && d.bricks.length) {
    obj.bricks = d.bricks.slice().sort(compareBricks).map(encodeBrick);
  }
  // P12: the stacked platforms, sorted so the file is byte-stable whatever order they were added in.
  // Emitted only when the zone has one, the same only-if-non-empty contract as every key above.
  if (d.decks2 && d.decks2.length) {
    obj.decks2 = d.decks2.slice().sort(compareDecks2).map(encodeDeck2);
  }
  // Authored decor is computed on the fly by default (so unedited zones carry no decor
  // and stay tiny). Persist it ONLY once the owner has edited it, so an empty array
  // means "no decor" while absent means "compute it".
  if (d.decor) obj.decor = clone(d.decor);
  return obj;
}

export function deserializeDungeon(json) {
  if (!json || typeof json !== 'object') throw new Error('bad level document');
  const W = json.W;
  const H = json.H;
  assertDims(W, H); // SEC: BEFORE any allocation — see MAX_LEVEL_CELLS above
  const tiles = new Uint8Array(W * H);
  for (let ty = 0; ty < H; ty++) decodeRow((json.tiles || [])[ty], tiles, ty * W);
  const heights = new Float32Array(W * H);
  for (const s of json.heights || []) {
    const c = s.indexOf(':');
    heights[+s.slice(0, c)] = +s.slice(c + 1);
  }
  const bridges = new Float32Array(W * H).fill(-1);
  for (const s of json.bridges || []) {
    const c = s.indexOf(':');
    bridges[+s.slice(0, c)] = +s.slice(c + 1);
  }
  const out = {
    W,
    H,
    tiles,
    heights,
    bridges,
    rooms: clone(json.rooms || []),
    spawn: { tx: json.spawn.tx, ty: json.spawn.ty },
    exits: clone(json.exits || []),
    pois: clone(json.pois || {}),
    props: clone(json.props || []),
  };
  if (json.bridgeStyle) {
    out.bridgeStyle = new Uint8Array(W * H);
    for (const s of json.bridgeStyle) { const c = s.indexOf(':'); out.bridgeStyle[+s.slice(0, c)] = +s.slice(c + 1); }
  }
  if (json.floorStyle) {
    out.floorStyle = new Uint8Array(W * H);
    for (const s of json.floorStyle) { const c = s.indexOf(':'); out.floorStyle[+s.slice(0, c)] = +s.slice(c + 1); }
  }
  if (json.tileType) {
    out.tileType = new Uint8Array(W * H);
    for (const s of json.tileType) { const c = s.indexOf(':'); out.tileType[+s.slice(0, c)] = +s.slice(c + 1); }
  }
  if (json.tileTypes) out.tileTypes = sanitizeTileTypes(clone(json.tileTypes)); // SEC/HZ-Grief: clamp on load
  if (json.decor) out.decor = clone(json.decor); // present only when edited
  if (json.decks2) {
    // SEC + the normal form: capped, clamped, gap-checked against the decoded bridges, junk dropped.
    const decks2 = sanitizeDecks2(json.decks2, W, H, bridges);
    if (decks2.length) out.decks2 = decks2;   // all-junk leaves no key (the bricks precedent)
  }
  buildDeckIndex(out);
  if (json.bricks) {
    const bricks = sanitizeBricks(json.bricks, W, H); // SEC: capped + clamped + de-duped on load
    // Sparse contract: an all-junk `bricks` array leaves NO key, so a hostile document cannot
    // make an un-bricked zone start serializing an empty one.
    if (bricks.length) {
      out.bricks = bricks;
      buildBrickIndex(out); // the derived column index layersAt reads — never serialized
    }
  }
  return out;
}

// Canonical on-disk string (pretty, trailing newline) — used by the bake script and
// the savezone handler so committed files diff cleanly.
export function stringifyLevel(obj) {
  return JSON.stringify(obj, null, 2) + '\n';
}
