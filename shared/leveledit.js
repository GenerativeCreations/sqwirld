// Pure, headless edit operations on a `dungeon` document. No THREE, no DOM — so they
// run in Node (tests, server validation) and the browser (the editor UI). The editor
// wraps these in undo/redo commands and re-meshes after; the server validates the
// result with checkZoneReachable before saving.
//
// Decks are the hero: a walk-under wooden platform is tiles[i]=1 (ground preserved,
// walkable beneath) + bridges[i]=height (walkable on top). A carved plank/ramp is
// tiles[i]=0 + bridges[i]=height (top only). These ops keep that model intact.
import { TILE, tileToWorld, topHeightAt, STEP_MAX, layersAt, heightAt } from './dungeon.js';
import { TILE_DAMAGE_MAX, TILE_SLOW_MIN } from './tiletypes.js';
import { canopyFootprint, canopyTreePlan, BOUGH_STYLE_ID } from './canopytree.js';
import { deckLayersOf, writeDeckLayers, addDeckLayer, removeDeckLayer } from './decklayers.js'; // P12
import { TOP_TIER } from './items.js';

// WP-C — sanitize the two hazard flags to their safe ranges, returning `undefined` for a
// default value (0 damage / 1× speed) so the caller can keep the sparse serialization contract
// (a default flag is simply not written — climbable precedent). A non-finite / hostile value
// clamps into range rather than poisoning collision or the damage tick.
function sanitizeDamage(v) {
  if (!Number.isFinite(v) || v <= 0) return undefined;
  return Math.min(TILE_DAMAGE_MAX, v);
}
function sanitizeSlow(v) {
  if (!Number.isFinite(v) || v >= 1) return undefined; // 1 (or faster) = no slow → sparse
  return Math.max(TILE_SLOW_MIN, v);
}

// W12-D — the AUTHORED CHEST TIER, sanitized. Tier is the one authored number that reaches
// ARITHMETIC rather than a lookup: server/loot.js rollChest computes `10 + t * 12 + …`, so a
// non-numeric tier makes `t` NaN, makes `acorns` NaN, and game.js's `p.char.acorns += acorns`
// then writes a PERMANENTLY NaN balance into the character store — it never recovers, and
// every later compare/display reads NaN. The old guards were `spec.tier != null` (addSpawn,
// below) and `a.tier || …` (zones.js), and both pass 'six', {} and true straight through.
//
// The rule: honor a tier THE GAME ACTUALLY HAS; anything else returns null, and null means
// "inherit the zone/depth tier" at both call sites. Out of range is a REJECT, not a clamp — 0
// keeps inheriting exactly as `a.tier || …` did, and an authored 99 inherits rather than being
// silently promoted to the T6 ceiling. In-range fractions ROUND (a UI slider realistically
// emits 3.0000001); what must never survive is the fraction itself, because
// CHEST_RARITY_WEIGHTS[1.5] is undefined and breaks the roll just as thoroughly as NaN does.
// ACT IV / T7: this was a hardcoded 6 and it is the SEVENTH clamp in the "highest tier that exists"
// family, one the T7 brief's own list of six missed. Left at 6 it fails test/chesttier.mjs outright
// (MAX_CHEST_TIER must equal CHEST_RARITY_WEIGHTS' row count), and had that assertion not existed it
// would have shipped the softer version of the same bug: an author typing tier 7 into the editor
// gets `null` (inherit) rather than a T7 chest, silently. It now tracks TOP_TIER, which is derived
// from DPS_LADDER, because CHEST_RARITY_WEIGHTS carries exactly one row per gear tier by
// construction — and shared/ may read shared/items.js, where it may not read server/loot.js.
export const MAX_CHEST_TIER = TOP_TIER; // == server/loot.js CHEST_RARITY_WEIGHTS.length (asserted in test/chesttier.mjs)
export function sanitizeTier(v) {
  const n = typeof v === 'number' ? v
    : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN); // '' / null / {} / true / [] → NaN
  if (!Number.isFinite(n)) return null;
  const t = Math.round(n);
  return t >= 1 && t <= MAX_CHEST_TIER ? t : null;
}

export const idx = (d, tx, ty) => ty * d.W + tx;
export const inBounds = (d, tx, ty) => tx >= 0 && ty >= 0 && tx < d.W && ty < d.H;

// --- low-level cell ops -----------------------------------------------------
export function setTile(d, tx, ty, v) {
  if (inBounds(d, tx, ty)) d.tiles[idx(d, tx, ty)] = v ? 1 : 0;
}
export function setHeight(d, tx, ty, h) {
  if (inBounds(d, tx, ty)) d.heights[idx(d, tx, ty)] = h;
}
// Raise/lower a single tile by delta — bumps the deck layer if there is one, else the
// ground height. Clamped to >= 0. The per-tile height tool's verb.
export function bumpHeight(d, tx, ty, delta) {
  if (!inBounds(d, tx, ty)) return;
  const i = idx(d, tx, ty);
  if (d.bridges[i] >= 0) d.bridges[i] = Math.max(0, d.bridges[i] + delta);
  else d.heights[i] = Math.max(0, d.heights[i] + delta);
}
export function setBridge(d, tx, ty, h) {
  if (inBounds(d, tx, ty)) d.bridges[idx(d, tx, ty)] = h; // h>=0 to set, -1 to clear
}
export function clearBridge(d, tx, ty) { setBridge(d, tx, ty, -1); }

// Remove the plank layer from a set of cells for a DECK-REMOVAL verb (delete selection,
// erase rect, shrink handle): the structure leaves; the terrain must never turn into a
// phantom wall. Clearing a bridge over a floorless cell (tiles==0) leaves a cell the
// renderer draws as a full-height wall slab wherever it touches floor. So after clearing
// bridges + material tags, restore ground (tiles=1, heights=0) on exactly the removed
// cells that connect to pre-existing floor (8-way, through the removed set) — every cell
// that could render as a slab gets floor, while a deck segment overhanging the map hedge,
// connected to nothing walkable, stays void instead of opening a hole in the border.
// moveDeck routes its source-vacate through here too; only a bare clearBridge stays
// layer-exact.
export function removeDeckCells(d, cells) {
  const removed = new Set();
  for (const c of cells) if (inBounds(d, c.tx, c.ty)) removed.add(idx(d, c.tx, c.ty));
  // Seed the flood from removed cells that 8-touch floor OUTSIDE the removed set,
  // before any mutation — order-independent.
  const queue = [];
  const toFloor = new Set();
  const touchesOutsideFloor = (tx, ty) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = tx + dx, ny = ty + dy;
      if (!inBounds(d, nx, ny) || (dx === 0 && dy === 0)) continue;
      const j = idx(d, nx, ny);
      if (!removed.has(j) && d.tiles[j] === 1) return true;
    }
    return false;
  };
  for (const c of cells) {
    if (!inBounds(d, c.tx, c.ty)) continue;
    const i = idx(d, c.tx, c.ty);
    d.bridges[i] = -1;
    if (d.bridgeStyle) d.bridgeStyle[i] = 0; // a material tag without a plank is stale
    if (d.tiles[i] === 1) { toFloor.add(i); queue.push(c); } // already ground — floods onward
    else if (touchesOutsideFloor(c.tx, c.ty)) { toFloor.add(i); queue.push(c); }
  }
  while (queue.length) {
    const { tx, ty } = queue.pop();
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = tx + dx, ny = ty + dy;
      if (!inBounds(d, nx, ny)) continue;
      const j = idx(d, nx, ny);
      if (removed.has(j) && !toFloor.has(j)) { toFloor.add(j); queue.push({ tx: nx, ty: ny }); }
    }
  }
  for (const i of toFloor) {
    if (d.tiles[i] !== 1) { d.tiles[i] = 1; d.heights[i] = 0; } // restored ground is flat + walkable
  }
}
// Single-cell convenience for the same verb.
export function removeDeckCell(d, tx, ty) { removeDeckCells(d, [{ tx, ty }]); }

// In-bounds tiles under a brush of `size` (0 = single tile, 1 = 3×3, …). shape 'square'
// or 'circle' (a rounded blob). The terrain tools paint/sculpt every tile this returns.
export function brushTiles(d, cx, cy, size = 0, shape = 'square') {
  const out = [];
  const r = Math.max(0, size | 0);
  const lim = r * r + r; // generous radius² so circles look round, not pointy
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (shape === 'circle' && dx * dx + dy * dy > lim) continue;
    if (inBounds(d, cx + dx, cy + dy)) out.push({ tx: cx + dx, ty: cy + dy });
  }
  return out;
}

// Flatten ground cells to a target height (skips deck cells). The Height tool's flatten mode.
export function setHeightArea(d, cells, h) {
  const v = Math.max(0, h);
  for (const c of cells) if (inBounds(d, c.tx, c.ty) && d.bridges[idx(d, c.tx, c.ty)] < 0) d.heights[idx(d, c.tx, c.ty)] = v;
}
// One pass of erosion: set each ground cell to the average of itself + its 4-neighbours,
// snapped to quarter-steps. The Height tool's smooth mode (repeat to soften terrain).
export function smoothHeights(d, cells) {
  for (const c of cells) {
    if (!inBounds(d, c.tx, c.ty) || d.bridges[idx(d, c.tx, c.ty)] >= 0) continue;
    let sum = d.heights[idx(d, c.tx, c.ty)], n = 1;
    for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = c.tx + ax, ny = c.ty + ay;
      if (inBounds(d, nx, ny)) { sum += d.heights[idx(d, nx, ny)]; n++; }
    }
    d.heights[idx(d, c.tx, c.ty)] = Math.max(0, Math.round((sum / n) / 0.25) * 0.25);
  }
}

// Sculpt a FILLED rectangular ground slope (WP-D). Every ground cell in the rectangle
// [x0..x1]×[y0..y1] gets a height linearly interpolated from h0 to h1 along `axis` — 'x'
// grades west→east (h0 at the low-x edge, h1 at the high-x edge), 'y' grades north→south —
// held constant across the perpendicular axis. Unlike the point-to-point stair/switchback
// tools (which lay a 1-tile plank LINE on the bridge layer), this shapes the GROUND across
// a whole area: a hillside, a graded bank, a sunken basin.
//
// Every touched cell is set to floor (tiles=1) with its bridge cleared, so a ramp is always
// a single walkable ground surface and never a floorless-plankless phantom-slab cell (HZ-4)
// — safe to clear the bridge because tiles=1 is set in the same pass. Heights clamp to >=0.
// Out-of-bounds cells are skipped (the rect clamps to the grid). A 1-wide run along the axis
// (x0===x1 for 'x', y0===y1 for 'y') lays a flat pad at h0 — no divide-by-zero.
//
// This primitive lays EXACTLY the slope it's told to; keeping the per-tile rise within
// STEP_MAX (so the ramp stays walkable) is the caller's job (the editor clamps + warns),
// which keeps the op's output predictable and testable.
export function rampArea(d, x0, y0, x1, y1, h0, h1, axis = 'x') {
  const lx = Math.min(x0, x1), hx = Math.max(x0, x1), ly = Math.min(y0, y1), hy = Math.max(y0, y1);
  const along = axis === 'y' ? (hy - ly) : (hx - lx); // tiles of run along the ramp axis (0 = 1-wide → flat)
  const out = [];
  for (let ty = ly; ty <= hy; ty++) {
    for (let tx = lx; tx <= hx; tx++) {
      if (!inBounds(d, tx, ty)) continue;
      const t = along <= 0 ? 0 : ((axis === 'y' ? ty - ly : tx - lx) / along);
      const i = idx(d, tx, ty);
      d.tiles[i] = 1;                               // walkable ground, always
      d.heights[i] = Math.max(0, h0 + (h1 - h0) * t);
      d.bridges[i] = -1;                            // a ground slope is a single surface (tiles=1 → no phantom slab)
      if (d.bridgeStyle) d.bridgeStyle[i] = 0;      // stale plank material would be orphaned
      out.push({ tx, ty });
    }
  }
  return out;
}

// Flood-fill the contiguous run of same-type tiles touching (tx,ty) to floor(1)/wall(0).
// Returns how many cells changed. Bounded so a fill can't run away on a huge map.
export function floodFillTile(d, tx, ty, value, max = 8000) {
  if (!inBounds(d, tx, ty)) return 0;
  const from = d.tiles[idx(d, tx, ty)];
  const to = value ? 1 : 0;
  if (from === to) return 0;
  const seen = new Set([tx + ',' + ty]);
  const stack = [[tx, ty]];
  let n = 0;
  while (stack.length && n < max) {
    const [x, y] = stack.pop();
    if (d.tiles[idx(d, x, y)] !== from) continue;
    d.tiles[idx(d, x, y)] = to; n++;
    for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + ax, ny = y + ay, k = nx + ',' + ny;
      if (inBounds(d, nx, ny) && !seen.has(k)) { seen.add(k); stack.push([nx, ny]); }
    }
  }
  return n;
}

// --- spawn + exits ----------------------------------------------------------
export function setSpawn(d, tx, ty) {
  if (inBounds(d, tx, ty)) d.spawn = { tx, ty };
}
// The exit whitelist is deliberate — an editor-authored exit must not be able to smuggle
// arbitrary keys into a committed level file. But a whitelist that forgets a field is a
// SILENT data loss, and the three GATE fields are the expensive ones to forget: re-author a
// gated door through the editor's exit tool and the door quietly opens for everybody.
//   sealed / sealMsg — the authored refusal (Elderwood summit tease; game.js portal tick)
//   bossGate         — refuses while this zone's def.boss lives (the four Elderwood ascents)
//   flagGate         — refuses unless char[<name>] is set (the Drey's cellar hatch, ZONE REORDER)
// serializeDungeon deep-clones exits wholesale, so the FILE format was never the narrow part;
// this function was, for both gate kinds that already shipped. flagGate NAMES a character
// field, so a non-string value can never match one — normalized away rather than persisted.
export function addExit(d, exit) {
  d.exits = d.exits || [];
  d.exits.push({
    tx: exit.tx, ty: exit.ty, to: exit.to, label: exit.label,
    ...(exit.elev != null ? { elev: exit.elev } : {}),
    ...(exit.toTile ? { toTile: exit.toTile } : {}),
    ...(exit.toElev != null ? { toElev: exit.toElev } : {}),
    ...(exit.sealed ? { sealed: true } : {}),
    ...(exit.sealMsg ? { sealMsg: String(exit.sealMsg) } : {}),
    ...(exit.bossGate ? { bossGate: true } : {}),
    ...(typeof exit.flagGate === 'string' && exit.flagGate ? { flagGate: exit.flagGate } : {}),
  });
  return d.exits.length - 1;
}
// PARITY — retune an EXISTING door. addExit's whitelist is the create path and only the portal
// dialog reaches it, so every field beyond "which map" was code-only: four of the Great Drey's
// six exits carry `elev`, `toTile`, `toElev` or a gate, and an exit re-authored in the editor
// lost all of it. This is the edit path, with the SAME whitelist and the same reasons:
//   elev / toElev  — which layer the door sits on and which layer you arrive on (a door on an
//                    L2 deck is not the same door as one on the ground beneath it);
//   toTile         — the exact tile you land on in the target map;
//   sealed+sealMsg — the authored refusal;
//   bossGate       — refuses while this zone's boss lives;
//   flagGate       — refuses unless char[<name>] is set (the Drey's cellar hatch).
// A field set to null/'' is DELETED rather than written falsy, so a door that carries no gates
// serializes byte-identically to one authored before any of this existed. `to` and the tile are
// NOT settable here: moving a door is the Move tool's job (it relinks the far side through the
// server) and repointing it is a new door.
export function setExitFields(d, tx, ty, patch = {}) {
  const ex = (d.exits || []).find((e) => e.tx === tx && e.ty === ty);
  if (!ex) return null;
  const num = (key, v) => { if (v === null || v === '' || v === undefined) delete ex[key]; else if (Number.isFinite(+v)) ex[key] = +v; };
  if ('elev' in patch) num('elev', patch.elev);
  if ('toElev' in patch) num('toElev', patch.toElev);
  if ('label' in patch) { const t = String(patch.label || '').slice(0, 60); if (t) ex.label = t; else delete ex.label; }
  if ('toTile' in patch) {
    const t = patch.toTile;
    if (t && Number.isFinite(+t.tx) && Number.isFinite(+t.ty)) ex.toTile = { tx: +t.tx, ty: +t.ty };
    else delete ex.toTile;
  }
  if ('sealed' in patch) { if (patch.sealed) ex.sealed = true; else delete ex.sealed; }
  if ('sealMsg' in patch) { const t = String(patch.sealMsg || '').slice(0, 160); if (t) ex.sealMsg = t; else delete ex.sealMsg; }
  if ('bossGate' in patch) { if (patch.bossGate) ex.bossGate = true; else delete ex.bossGate; }
  if ('flagGate' in patch) { const t = String(patch.flagGate || '').trim().slice(0, 40); if (t) ex.flagGate = t; else delete ex.flagGate; }
  return ex;
}
export function exitAt(d, tx, ty) {
  return (d.exits || []).find((e) => e.tx === tx && e.ty === ty) || null;
}
export function removeExitNear(d, tx, ty, r = 1) {
  d.exits = (d.exits || []).filter((e) => Math.abs(e.tx - tx) > r || Math.abs(e.ty - ty) > r);
}

// --- deck (bridge-layer) ops — the deck tool's verbs -----------------------
const rectBounds = (x0, y0, x1, y1) => ({ lx: Math.min(x0, x1), ly: Math.min(y0, y1), hx: Math.max(x0, x1), hy: Math.max(y0, y1) });

// Lay a walk-under wooden deck over a rectangle: floor beneath + a plank layer on top.
export function fillDeck(d, x0, y0, x1, y1, height, { walkUnder = true } = {}) {
  const { lx, ly, hx, hy } = rectBounds(x0, y0, x1, y1);
  for (let ty = ly; ty <= hy; ty++) {
    for (let tx = lx; tx <= hx; tx++) {
      if (!inBounds(d, tx, ty)) continue;
      if (walkUnder) d.tiles[idx(d, tx, ty)] = 1; // ground you can pass under
      d.bridges[idx(d, tx, ty)] = height;
    }
  }
}
// Remove the plank layer over a rectangle. Ground beneath is kept — or restored where the
// deck was the only walkable layer, so the erase tool never leaves phantom wall slabs.
export function clearDeckRect(d, x0, y0, x1, y1) {
  const { lx, ly, hx, hy } = rectBounds(x0, y0, x1, y1);
  const cells = [];
  for (let ty = ly; ty <= hy; ty++) {
    for (let tx = lx; tx <= hx; tx++) cells.push({ tx, ty });
  }
  removeDeckCells(d, cells);
}

// Flood-fill the contiguous deck region (bridge tiles at ~the same height) touching
// (tx,ty). Returns [{tx,ty,h}] — the editor uses this to "grab a whole deck".
// `atH` (feat/stacked-render): on a tile with stacked platforms, grab the LEVEL nearest that height
// (the editor passes the height its pick hit) and flood along that level; every tile's platform within
// `tol` of it counts. Without it, exactly as before: the first platform.
export function selectDeck(d, tx, ty, tol = 0.1, atH = null) {
  if (!inBounds(d, tx, ty) || d.bridges[idx(d, tx, ty)] < 0) return [];
  if (atH !== null && Number.isFinite(atH) && d.decks2 && d.decks2.length) return selectDeckLevel(d, tx, ty, tol, atH);
  const h0 = d.bridges[idx(d, tx, ty)];
  const seen = new Set();
  const out = [];
  const stack = [[tx, ty]];
  seen.add(tx + ',' + ty);
  while (stack.length) {
    const [cx, cy] = stack.pop();
    const b = d.bridges[idx(d, cx, cy)];
    if (b < 0 || Math.abs(b - h0) > tol) continue;
    out.push({ tx: cx, ty: cy, h: b });
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      const k = nx + ',' + ny;
      if (inBounds(d, nx, ny) && !seen.has(k)) { seen.add(k); stack.push([nx, ny]); }
    }
  }
  return out;
}

function selectDeckLevel(d, tx, ty, tol, atH) {
  const near = (x, y, h) => { let b = null; for (const L of deckLayersOf(d, idx(d, x, y))) if (Math.abs(L.h - h) <= tol && (!b || Math.abs(L.h - h) < Math.abs(b.h - h))) b = L; return b; };
  let start = null;
  for (const L of deckLayersOf(d, idx(d, tx, ty))) if (!start || Math.abs(L.h - atH) < Math.abs(start.h - atH)) start = L;
  const h0 = start.h;
  const seen = new Set([tx + ',' + ty]);
  const out = [];
  const stack = [[tx, ty]];
  while (stack.length) {
    const [cx, cy] = stack.pop();
    const L = near(cx, cy, h0);
    if (!L) continue;
    out.push({ tx: cx, ty: cy, h: L.h });
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy, k = nx + ',' + ny;
      if (inBounds(d, nx, ny) && !seen.has(k)) { seen.add(k); stack.push([nx, ny]); }
    }
  }
  return out;
}

// Translate a selected deck region by (dtx,dty): lift its planks (and material tags), lay
// them down at the offset (carrying the walk-under floor). Vacated cells keep their ground
// — or get it restored where the deck was the ONLY walkable layer (an elevated-only ramp:
// tiles==0 under the plank), which used to leave floorless cells the renderer draws as
// phantom wall slabs at the old spot. Same removeDeckCells vacate as erase/shrink/delete.
// `stack` (feat/stacked-render, the editor's ⧉): lift only the selected LEVEL of each tile (a tile
// keeps its other platforms) and lay it down as a new level wherever the target already has a
// platform (refused inside the gap: those cells are counted and returned). Without it, exactly as before.
export function moveDeck(d, region, dtx, dty, { stack = false } = {}) {
  if (!dtx && !dty) return 0;
  if (stack) return moveDeckLevel(d, region, dtx, dty);
  const cells = region.map((c) => { const i = idx(d, c.tx, c.ty); return { tx: c.tx, ty: c.ty, h: d.bridges[i], st: d.bridgeStyle ? d.bridgeStyle[i] : 0 }; });
  removeDeckCells(d, cells); // one batch — ground-restore floods the vacated region evenly
  for (const c of cells) {
    const nx = c.tx + dtx;
    const ny = c.ty + dty;
    if (!inBounds(d, nx, ny)) continue;
    const j = idx(d, nx, ny);
    d.tiles[j] = 1;
    d.bridges[j] = c.h;
    if (d.bridgeStyle) d.bridgeStyle[j] = c.st; // the material moves with the deck
  }
}

function moveDeckLevel(d, region, dtx, dty) {
  const cells = region.map((c) => {
    const i = idx(d, c.tx, c.ty);
    const L = deckLayersOf(d, i).find((x) => Math.abs(x.h - c.h) < 1e-6) || { h: c.h, s: 0 };
    return { tx: c.tx, ty: c.ty, h: L.h, st: L.s };
  });
  const emptied = [];
  for (const c of cells) {
    const i = idx(d, c.tx, c.ty);
    if (deckLayersOf(d, i).length > 1) removeDeckLayer(d, i, c.h, 1e-3);
    else emptied.push(c);
  }
  if (emptied.length) removeDeckCells(d, emptied);
  let refused = 0;
  for (const c of cells) {
    const nx = c.tx + dtx, ny = c.ty + dty;
    if (!inBounds(d, nx, ny)) continue;
    const j = idx(d, nx, ny);
    if (!deckLayersOf(d, j).length) { d.tiles[j] = 1; writeDeckLayers(d, j, [{ h: c.h, s: c.st }]); }
    else if (addDeckLayer(d, j, c.h, c.st) === null) refused++;
  }
  return refused;
}

// Translate a set of terrain cells (tiles + heights + bridges + deck material + floor
// material) by a delta, clearing the vacated sources — a "region stamp" move. Snapshots all
// source data first so overlapping source/dest is safe. Returns the new cell coords. The
// floor material (fs) rides along so a painted-floor patch keeps its look when moved.
export function moveTiles(d, cells, dtx, dty) {
  if (!dtx && !dty) return cells;
  const snap = cells.map((c) => { const i = idx(d, c.tx, c.ty); return { tx: c.tx, ty: c.ty, tile: d.tiles[i], h: d.heights[i], b: d.bridges[i], st: d.bridgeStyle ? d.bridgeStyle[i] : 0, fs: d.floorStyle ? d.floorStyle[i] : 0, tt: d.tileType ? d.tileType[i] : 0 }; });
  for (const s of snap) { const i = idx(d, s.tx, s.ty); d.tiles[i] = 0; d.heights[i] = 0; d.bridges[i] = -1; if (d.bridgeStyle) d.bridgeStyle[i] = 0; if (d.floorStyle) d.floorStyle[i] = 0; if (d.tileType) d.tileType[i] = 0; }
  const out = [];
  for (const s of snap) {
    const nx = s.tx + dtx, ny = s.ty + dty;
    if (!inBounds(d, nx, ny)) continue;
    const j = idx(d, nx, ny);
    d.tiles[j] = s.tile; d.heights[j] = s.h; d.bridges[j] = s.b;
    if (s.st && !d.bridgeStyle) d.bridgeStyle = new Uint8Array(d.W * d.H);
    if (d.bridgeStyle) d.bridgeStyle[j] = s.st;
    if (s.fs && !d.floorStyle) d.floorStyle = new Uint8Array(d.W * d.H);
    if (d.floorStyle) d.floorStyle[j] = s.fs;
    // WP-B: a moved typed tile carries its type (and the type forced ground, so s.tile is 1).
    if (s.tt && !d.tileType) d.tileType = new Uint8Array(d.W * d.H);
    if (d.tileType) d.tileType[j] = s.tt;
    out.push({ tx: nx, ty: ny });
  }
  return out;
}

// Set the per-cell structure material (0 = plank) for a set of cells, lazily allocating
// dungeon.bridgeStyle. Cells = [{tx,ty}] (a deck region or a painted rect).
export function setBridgeStyle(d, cells, styleId) {
  if (!styleId && !d.bridgeStyle) return; // setting plank on a never-styled zone is a no-op
  if (!d.bridgeStyle) d.bridgeStyle = new Uint8Array(d.W * d.H);
  for (const c of cells) if (inBounds(d, c.tx, c.ty)) d.bridgeStyle[idx(d, c.tx, c.ty)] = styleId & 255;
}

// WP-A — set the per-cell GROUND-floor material (0 = default/palette color) for a set of
// cells, lazily allocating dungeon.floorStyle. The exact mirror of setBridgeStyle, but for
// the floor band instead of the bridge layer. Cosmetic only — floorStyle never affects
// walkability, so painting it needs no reachability re-check. Cells = [{tx,ty}].
export function setFloorStyle(d, cells, styleId) {
  if (!styleId && !d.floorStyle) return; // setting default on a never-styled zone is a no-op
  if (!d.floorStyle) d.floorStyle = new Uint8Array(d.W * d.H);
  for (const c of cells) if (inBounds(d, c.tx, c.ty)) d.floorStyle[idx(d, c.tx, c.ty)] = styleId & 255;
}

// --- WP-B: custom tile TYPES (the level's per-zone registry + per-cell tags) -----------
// Add an author-defined tile type to the zone's registry, returning its stable id (>=1;
// max-existing+1, so ids never collide or shift under a rename/recolor). The def carries
// visual + walkability only for this first cut — {key,label,walkable,heightDelta,materialId,
// hex} — no gameplay flags (that is WP-C). Sanitized to safe defaults so a malformed def
// can't poison collision.
export function addTileType(d, def = {}) {
  d.tileTypes = d.tileTypes || [];
  let id = 1;
  for (const t of d.tileTypes) if (t.id >= id) id = t.id + 1;
  const rec = {
    id,
    key: def.key || ('t' + id),
    label: def.label || ('Type ' + id),
    walkable: def.walkable !== false,
    heightDelta: Number.isFinite(def.heightDelta) ? def.heightDelta : 0,
    materialId: (def.materialId | 0) || 0,
    hex: def.hex != null ? (def.hex | 0) : 0x888888,
  };
  // Locomotion Phase 1: climb fields are SPARSE — only written when set, so a non-climbable
  // type serializes byte-identically to a pre-climb registry (the registry rides levelformat's
  // verbatim clone, so these need no serializer change and no LEVEL_FORMAT bump).
  if (def.climbable) rec.climbable = true;
  if (Number.isFinite(def.climbTop)) rec.climbTop = def.climbTop;
  if (Number.isFinite(def.trunkH) && def.trunkH > 0) rec.trunkH = Math.min(60, def.trunkH); // tree world v2 F15: drawn height, sparse
  // WP-C: gameplay-flag fields are SPARSE too — written only when non-default (clamped to their
  // safe ranges), so a plain/pre-WP-C type serializes byte-identically.
  const dmg = sanitizeDamage(def.damage);
  if (dmg !== undefined) rec.damage = dmg;
  const slow = sanitizeSlow(def.slowMult);
  if (slow !== undefined) rec.slowMult = slow;
  d.tileTypes.push(rec);
  return id;
}
// Patch an existing tile type (rename / recolor / toggle walkable / retune heightDelta).
// Only the provided fields change; id/key stay fixed. Editing `walkable` re-decides
// collision for every cell already painted with this type — callers re-check reachability.
export function updateTileType(d, id, patch = {}) {
  const t = (d.tileTypes || []).find((x) => x.id === id);
  if (!t) return;
  if (patch.label != null) t.label = String(patch.label).slice(0, 40);
  if (patch.walkable != null) t.walkable = !!patch.walkable;
  if (patch.heightDelta != null && Number.isFinite(patch.heightDelta)) t.heightDelta = patch.heightDelta;
  if (patch.materialId != null) t.materialId = patch.materialId | 0;
  if (patch.hex != null) t.hex = patch.hex | 0;
  // Locomotion Phase 1: toggling climb off DELETES the key (keeps the sparse contract — the
  // registry stays byte-identical to a never-climbable type), rather than storing climbable:false.
  if (patch.climbable != null) { if (patch.climbable) t.climbable = true; else delete t.climbable; }
  // Use !== undefined (not != null) so an explicit climbTop:null CLEARS back to auto.
  if (patch.climbTop !== undefined) { if (Number.isFinite(patch.climbTop)) t.climbTop = patch.climbTop; else delete t.climbTop; }
  // TREE WORLD V2 (F15): the trunk's DRAWN height, apart from its climb. Sparse the same way.
  if (patch.trunkH !== undefined) { if (Number.isFinite(patch.trunkH) && patch.trunkH > 0) t.trunkH = Math.min(60, patch.trunkH); else delete t.trunkH; }
  // WP-C: same sparse discipline — a default value DELETES the key so the type stays byte-
  // identical to a never-hazardous one, rather than storing damage:0 / slowMult:1.
  if (patch.damage !== undefined) { const dmg = sanitizeDamage(patch.damage); if (dmg !== undefined) t.damage = dmg; else delete t.damage; }
  if (patch.slowMult !== undefined) { const slow = sanitizeSlow(patch.slowMult); if (slow !== undefined) t.slowMult = slow; else delete t.slowMult; }
}
// Tag a set of cells with a tile type id (0 = clear back to plain floor/wall), lazily
// allocating dungeon.tileType. A non-zero type ALSO forces ground (tiles=1) on the cell —
// a typed terrain cell needs floor geometry to render and to be collided against; painting
// water onto a wall makes water, not an invisible tag on a wall. Clearing (id 0) leaves the
// geometry alone (the cell stays whatever floor/wall it was). Cells = [{tx,ty}].
export function setTileType(d, cells, typeId) {
  if (!typeId && !d.tileType) return; // clearing on a never-typed zone is a no-op
  if (!d.tileType) d.tileType = new Uint8Array(d.W * d.H);
  for (const c of cells) if (inBounds(d, c.tx, c.ty)) {
    const i = idx(d, c.tx, c.ty);
    d.tileType[i] = typeId & 255;
    if (typeId) d.tiles[i] = 1;
  }
}

// Raise/lower a whole deck region by dh (clamped to >= 0).
export function raiseDeck(d, region, dh) {
  for (const c of region) {
    const i = idx(d, c.tx, c.ty);
    if (d.bridges[i] >= 0) d.bridges[i] = Math.max(0, d.bridges[i] + dh);
  }
}

// Grow/shrink a deck region by one row/column on one edge ('n'|'s'|'e'|'w'). Grow lays
// new plank cells at the region's height; shrink clears the outer row/col. Returns the new
// region (flood-filled). A shrink that would erase the platform is refused (returns as-is).
export function resizeDeck(d, region, edge, grow) {
  if (!region.length) return region;
  const h = region[0].h;
  let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity;
  for (const c of region) { lx = Math.min(lx, c.tx); hx = Math.max(hx, c.tx); ly = Math.min(ly, c.ty); hy = Math.max(hy, c.ty); }
  const w = hx - lx + 1, ht = hy - ly + 1;
  const vert = edge === 'e' || edge === 'w';
  if (!grow && ((vert && w <= 1) || (!vert && ht <= 1))) return region; // can't shrink past 1
  const set = (tx, ty) => { if (inBounds(d, tx, ty)) { d.tiles[idx(d, tx, ty)] = 1; d.bridges[idx(d, tx, ty)] = h; } };
  const gone = []; // shrink clears the whole edge as ONE batch so ground-restore floods it evenly
  if (vert) {
    const x = edge === 'e' ? (grow ? hx + 1 : hx) : (grow ? lx - 1 : lx);
    for (let ty = ly; ty <= hy; ty++) grow ? set(x, ty) : gone.push({ tx: x, ty });
  } else {
    const y = edge === 's' ? (grow ? hy + 1 : hy) : (grow ? ly - 1 : ly);
    for (let tx = lx; tx <= hx; tx++) grow ? set(tx, y) : gone.push({ tx, ty: y });
  }
  if (gone.length) removeDeckCells(d, gone);
  // re-flood from a cell guaranteed to remain (the side opposite the changed edge)
  const seedX = edge === 'e' ? lx : edge === 'w' ? hx : Math.floor((lx + hx) / 2);
  const seedY = edge === 's' ? ly : edge === 'n' ? hy : Math.floor((ly + hy) / 2);
  return selectDeck(d, seedX, seedY);
}

export function layRamp(d, ax, ay, bx, by, h0, h1) {
  const cells = lineCells(ax, ay, bx, by);
  const n = cells.length;
  cells.forEach(([tx, ty], i) => {
    if (!inBounds(d, tx, ty)) return;
    const h = n <= 1 ? h0 : h0 + (h1 - h0) * (i / (n - 1));
    d.bridges[idx(d, tx, ty)] = Math.max(0, h);
  });
  return cells;
}
// A stair/ramp between two surfaces — heights taken from each endpoint's top surface.
export function layStair(d, ax, ay, bx, by) {
  return layRamp(d, ax, ay, bx, by, topHeightAt(d, ax, ay), topHeightAt(d, bx, by)).length;
}

// Clear the plank cells along a stair's line (used when deleting a stair object whole).
export function clearStairCells(d, ax, ay, bx, by) {
  for (const [tx, ty] of lineCells(ax, ay, bx, by)) if (inBounds(d, tx, ty)) d.bridges[idx(d, tx, ty)] = -1;
}

// A suspension SPAN: a flat rope-and-plank walkway between two anchors, plus a 'spanBridge'
// decor record carrying the towers + cables + hangers visual. Returns the record (the editor
// freezes decor, then addDecor()s it). The walkway cells are normal bridges (walk/select/erase).
export function addSpan(d, ax, ay, bx, by, height) {
  const h = height != null ? height : Math.max(topHeightAt(d, ax, ay), topHeightAt(d, bx, by));
  layRamp(d, ax, ay, bx, by, h, h); // flat walkway
  setBridgeStyle(d, lineCells(ax, ay, bx, by).map(([tx, ty]) => ({ tx, ty })), 4); // rope & plank
  return { type: 'spanBridge', ax, ay, bx, by, h };
}

// --- path bridge (canopy walkway) — the Path Bridge tool's one verb ---------
// Smooth a polyline of WAYPOINTS into a curved, widened, optionally-sloped deck. The whole
// result is normal walk-under deck cells (tiles=1 + bridge + material), so — unlike addSpan,
// which pins a companion towers/cables decor record — a path bridge is pure geometry that
// moves, nudges, resizes and round-trips byte-stable exactly like any other platform.
//
// waypoints: [{tx,ty,h?}] in tile coords. The centreline is a Catmull-Rom spline through them
// so a path bent around a tree reads as a curve, not a zig-zag. A straight 2-point run collapses
// to the very same Bresenham line the old Span laid (spline tangents are constant → the samples
// sit on the segment → the rounded/joined cells are the Bresenham line), so there's no regression.
// Heights interpolate by arc-length between the waypoints' h (a uniform run = every waypoint at
// the same h; a sloped run = differing h). width (1..5) stamps perpendicular to the local tangent,
// mitred at corners via a union (Map-dedup) so curves leave no holes and no double-stamp.
// Out-of-bounds cells are skipped (clamped). Returns { cells:[{tx,ty,h}], maxStep } — maxStep is
// the steepest rise between 4-adjacent result cells, so the caller can WARN (not block) when a
// run climbs faster than STEP_MAX, matching layRamp/stair which interpolate and let reachability
// catch an un-walkable slope.
function crEval(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  const cx1 = -p0.x + p2.x, cx2 = 2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x, cx3 = -p0.x + 3 * p1.x - 3 * p2.x + p3.x;
  const cy1 = -p0.y + p2.y, cy2 = 2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y, cy3 = -p0.y + 3 * p1.y - 3 * p2.y + p3.y;
  const x = 0.5 * (2 * p1.x + cx1 * t + cx2 * t2 + cx3 * t3);
  const y = 0.5 * (2 * p1.y + cy1 * t + cy2 * t2 + cy3 * t3);
  let dx = 0.5 * (cx1 + 2 * cx2 * t + 3 * cx3 * t2);
  let dy = 0.5 * (cy1 + 2 * cy2 * t + 3 * cy3 * t2);
  const m = Math.hypot(dx, dy) || 1;
  return { x, y, tan: { x: dx / m, y: dy / m } };
}
// Dense samples of the spline through P (>=1 pts), each with a unit tangent, plus wpIdx: the
// sample index each waypoint lands on (Catmull-Rom passes through its control points exactly).
function catmullRomSpline(P) {
  const n = P.length;
  if (n === 1) return { samples: [{ x: P[0].x, y: P[0].y, tan: { x: 1, y: 0 } }], wpIdx: [0] };
  const pt = (i) => i < 0 ? { x: 2 * P[0].x - P[1].x, y: 2 * P[0].y - P[1].y }
    : i >= n ? { x: 2 * P[n - 1].x - P[n - 2].x, y: 2 * P[n - 1].y - P[n - 2].y }
      : P[i];
  const samples = [], wpIdx = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = pt(i - 1), p1 = pt(i), p2 = pt(i + 1), p3 = pt(i + 2);
    const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
    const steps = Math.max(2, Math.min(80, Math.ceil(segLen * 3)));
    for (let j = 0; j <= steps; j++) {
      if (i > 0 && j === 0) continue; // seam already added by the previous segment
      const s = crEval(p0, p1, p2, p3, j / steps);
      if (j === 0) wpIdx.push(samples.length);   // waypoint i (only on segment 0)
      samples.push(s);
      if (j === steps) wpIdx.push(samples.length - 1); // waypoint i+1
    }
  }
  return { samples, wpIdx };
}
// Pure: the deck cells a path bridge WOULD lay (no mutation) — shared by the op and the
// editor's live ghost preview. `d` is used only for its bounds (W,H).
export function pathCells(d, waypoints, width = 1) {
  const pts = (waypoints || []).filter((p) => p && Number.isFinite(p.tx) && Number.isFinite(p.ty));
  if (!pts.length) return { cells: [], maxStep: 0 };
  const w = Math.max(1, Math.min(5, Math.round(width)));
  const half = Math.floor((w - 1) / 2);
  const { samples, wpIdx } = catmullRomSpline(pts.map((p) => ({ x: p.tx, y: p.ty })));
  // cumulative arc length per sample
  let acc = 0; samples[0].s = 0;
  for (let i = 1; i < samples.length; i++) { acc += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y); samples[i].s = acc; }
  const wArc = wpIdx.map((i) => samples[i].s);
  const heights = pts.map((p) => (Number.isFinite(p.h) ? Math.max(0, p.h) : 0));
  const heightAtS = (sv) => {
    if (pts.length === 1) return heights[0];
    for (let i = 1; i < wArc.length; i++) {
      if (sv <= wArc[i] || i === wArc.length - 1) {
        const span = wArc[i] - wArc[i - 1];
        const t = span <= 0 ? 0 : Math.max(0, Math.min(1, (sv - wArc[i - 1]) / span));
        return heights[i - 1] + (heights[i] - heights[i - 1]) * t;
      }
    }
    return heights[heights.length - 1];
  };
  const cellMap = new Map(); // idx -> {tx,ty,h}; first write wins (order-stable along the path)
  const put = (tx, ty, h) => { if (inBounds(d, tx, ty)) { const i = idx(d, tx, ty); if (!cellMap.has(i)) cellMap.set(i, { tx, ty, h }); } };
  let prevC = null;
  for (const p of samples) {
    const h = heightAtS(p.s);
    const px = -p.tan.y, py = p.tan.x; // unit perpendicular
    for (let k = 0; k < w; k++) { const off = k - half; put(Math.round(p.x + px * off), Math.round(p.y + py * off), h); }
    const cx = Math.round(p.x), cy = Math.round(p.y);
    // 4-connect the centreline (game movement is 4-neighbour, so an 8-connected Bresenham
    // diagonal would leave a non-walkable gap): step orthogonally toward the next sample cell.
    if (prevC) { let x = prevC[0], y = prevC[1]; let guard = 0; while ((x !== cx || y !== cy) && guard++ < 256) { if (Math.abs(cx - x) >= Math.abs(cy - y)) x += Math.sign(cx - x); else y += Math.sign(cy - y); put(x, y, h); } }
    prevC = [cx, cy];
  }
  // Pin each waypoint's own cell to its EXACT requested height (overwriting the arc-interpolated
  // value a passing sample may have written first) — so the bridge's ends meet the surface/deck
  // they were aimed at, not a fraction below it.
  pts.forEach((p, i) => { const tx = Math.round(p.tx), ty = Math.round(p.ty); if (inBounds(d, tx, ty)) { const c = cellMap.get(idx(d, tx, ty)); if (c) c.h = heights[i]; } });
  const cells = [...cellMap.values()];
  // steepest 4-adjacent rise across the result (for the STEP_MAX warning)
  let maxStep = 0;
  for (const c of cells) {
    for (const [ax, ay] of [[1, 0], [0, 1]]) { const j = cellMap.get(idx(d, c.tx + ax, c.ty + ay)); if (j) maxStep = Math.max(maxStep, Math.abs(j.h - c.h)); }
  }
  return { cells, maxStep };
}
// Apply pathCells to the document as ONE op: lay walk-under floor + plank + material on every
// cell. Phantom-slab-safe by construction (every plank cell also gets tiles=1). Returns the
// same { cells, maxStep } so the editor can select the region and warn on steep slopes.
export function pathDeck(d, waypoints, styleId = 0, width = 1) {
  const res = pathCells(d, waypoints, width);
  for (const c of res.cells) { const i = idx(d, c.tx, c.ty); d.tiles[i] = 1; d.bridges[i] = c.h; }
  if (styleId) setBridgeStyle(d, res.cells, styleId);
  return res;
}

// A SWITCHBACK trail: a zig-zag ramp climbing from A to B (a mountainside path). Splits the
// run into alternating legs offset perpendicular to the main direction, each a sloped ramp.
export function laySwitchback(d, ax, ay, bx, by) {
  const ha = topHeightAt(d, ax, ay);
  const hb = topHeightAt(d, bx, by);
  const dist = Math.abs(bx - ax) + Math.abs(by - ay);
  const legs = Math.max(2, Math.min(6, Math.round(dist / 4)));
  const horiz = Math.abs(bx - ax) >= Math.abs(by - ay);
  const pts = [];
  for (let i = 0; i <= legs; i++) {
    const t = i / legs;
    let x = Math.round(ax + (bx - ax) * t);
    let y = Math.round(ay + (by - ay) * t);
    if (i > 0 && i < legs) { const off = (i % 2 ? 1 : -1) * 2; if (horiz) y += off; else x += off; }
    pts.push([x, y]);
  }
  for (let i = 0; i < legs; i++) layRamp(d, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], ha + (hb - ha) * (i / legs), ha + (hb - ha) * ((i + 1) / legs));
  return legs;
}

// Clone a selected deck one TIER lower + to the east, joined by a stair — repeat to carve a
// descending cave / terraced hillside. Returns the new tier's region.
export function tierDown(d, region, step = 3) {
  if (!region.length) return region;
  const h = region[0].h;
  let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity;
  for (const c of region) { lx = Math.min(lx, c.tx); hx = Math.max(hx, c.tx); ly = Math.min(ly, c.ty); hy = Math.max(hy, c.ty); }
  const w = hx - lx + 1;
  const nh = Math.max(0, h - step);
  const ox = hx + 2; // a 1-tile gap to the east
  fillDeck(d, ox, ly, ox + w - 1, hy, nh);
  if (d.bridgeStyle) {
    const cells = [];
    for (let ty = ly; ty <= hy; ty++) for (let tx = ox; tx < ox + w; tx++) cells.push({ tx, ty });
    setBridgeStyle(d, cells, d.bridgeStyle[idx(d, lx, ly)] || 0);
  }
  const my = Math.floor((ly + hy) / 2);
  layRamp(d, hx, my, ox, my, h, nh); // connecting stair across the gap
  return selectDeck(d, ox, ly);
}
// Bresenham line of tile coords between two cells (inclusive). Coords are rounded to ints
// up front, and the loop is capped, so a bad caller can never hang the main thread.
// EDITOR E2E M3: a 4-CONNECTED line. This was plain Bresenham, which steps x and y in the same
// iteration on a diagonal, so a stair, span or switchback leg drawn at an angle was a chain of
// cells that touch only at their corners. Movement and the reachability BFS are 4-neighbour, so
// that chain is a row of islands: a suspension bridge drawn from one platform to another on a
// diagonal said "spanned" and could not be walked (the zone check flagged the far platform). Where
// Bresenham would step both axes, this steps x, records the elbow cell, then steps y. An axis-
// aligned line is unchanged, cell for cell; a diagonal one gains its elbows (dx + dy + 1 cells),
// which also makes a diagonal stair's rise per cell gentler, never steeper.
export function lineCells(x0, y0, x1, y1) {
  x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
  const out = [];
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx - dy, x = x0, y = y0;
  const cap = dx + dy + 2;
  for (let k = 0; k <= cap; k++) {
    out.push([x, y]);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    const stepX = e2 > -dy, stepY = e2 < dx;
    if (stepX && stepY) { err -= dy; x += sx; out.push([x, y]); err += dx; y += sy; }
    else if (stepX) { err -= dy; x += sx; }
    else { err += dx; y += sy; }
  }
  return out;
}

// --- props (additive decor placed by the editor) ---------------------------
export function addProp(d, prop) {
  d.props = d.props || [];
  d.props.push(prop);
  return prop.id;
}
export function removePropById(d, id) {
  d.props = (d.props || []).filter((p) => p.id !== id);
}
export function movePropTo(d, id, tx, ty) {
  const p = (d.props || []).find((q) => q.id === id);
  if (p) { p.tx = tx; p.ty = ty; }
}
export function rotateProp(d, id, drot) {
  const p = (d.props || []).find((q) => q.id === id);
  if (p) p.rot = (p.rot || 0) + drot;
}
export function scaleProp(d, id, factor) {
  const p = (d.props || []).find((q) => q.id === id);
  if (p) p.scale = Math.max(0.2, Math.min(5, (p.scale || 1) * factor));
}
// Optional vertical elevation for a prop (WP-C). By default a prop rests on the surface
// at its tile (topHeightAt); an explicit elev floats/sinks it. Stored ONLY when it differs
// from the surface, so surface-resting props stay sparse in the JSON (HZ-6). Pass elev=null
// (or a value equal to the surface) to clear it. Verbatim-serialized — no format bump.
export function setPropElev(d, id, elev) {
  const p = (d.props || []).find((q) => q.id === id);
  if (!p) return;
  if (elev == null) { delete p.elev; return; }
  const v = Math.max(0, elev);
  if (Math.abs(v - topHeightAt(d, p.tx, p.ty)) < 1e-6) delete p.elev; // equals the surface → sparse
  else p.elev = v;
}
// Raise/lower a prop by dh from its current render height (elev, or the surface if unset),
// clamped to >= 0. Snapping back onto the surface drops elev. The Q/E-nudge verb for props.
export function nudgeProp(d, id, dh) {
  const p = (d.props || []).find((q) => q.id === id);
  if (!p) return;
  const base = p.elev != null ? p.elev : topHeightAt(d, p.tx, p.ty);
  setPropElev(d, id, base + dh);
}

// --- gameplay entities (NPCs / stations) placed in dungeon.pois ------------
// The server spawns one entity per pois.npcs[key] / pois.stations[key], so a key is
// unique within a zone — placing again just relocates it.
// `custom` (WP-F): an author-defined townsfolk NPC's def blob. Pass it to set/attach it;
// omit it on a relocate and any existing `custom` on the entry is PRESERVED (so moving a
// custom NPC keeps its name/idle/look). The server sanitizes `custom` at spawn time.
export function setEntity(d, group, key, tx, ty, custom) {
  d.pois = d.pois || {};
  d.pois[group] = d.pois[group] || {};
  const prev = d.pois[group][key];
  const rec = { tx, ty };
  const c = custom !== undefined ? custom : (prev && prev.custom);
  if (c) rec.custom = c;
  // Preserve an authored facing across a relocate (like `custom`) — moving an NPC keeps the
  // way it's turned (editor-correctness: entity `rot`, the atan2(dx,dz)-convention radians the
  // client render reads for NPC facing). Sparse: only carried when previously set.
  if (prev && Number.isFinite(prev.rot)) rec.rot = prev.rot;
  d.pois[group][key] = rec;
}
export function removeEntity(d, group, key) {
  if (d.pois && d.pois[group]) delete d.pois[group][key];
}
// Editor-correctness: rotate a placed NPC/station by `drot` radians. Writes an authored `rot`
// onto the entity's poi record (the numeric facing the client render reads — atan2(dx,dz)
// convention). NPCs default to facing south (Math.PI, matching spawnNpc's default) so the first
// nudge turns from the pose you see; stations default to 0. Sparse: absent until first rotated.
export function rotateEntity(d, group, key, drot) {
  const rec = d.pois && d.pois[group] && d.pois[group][key];
  if (!rec) return;
  const base = Number.isFinite(rec.rot) ? rec.rot : (group === 'npcs' ? Math.PI : 0);
  rec.rot = base + drot;
}

// WP-5B — authored LOOT anchors: a tile-keyed LIST (unlike the key-keyed npcs/stations, since you
// can place many drops of the same item), each { tx, ty, item:{b,r} }. buildOneZone (server) spawns
// each as persistent ground loot at boot. Rides in dungeon.pois.loot, which the level format clones
// verbatim — no LEVEL_FORMAT bump. Placing on an occupied tile replaces that tile's anchor.
export function addLootAnchor(d, tx, ty, item) {
  d.pois = d.pois || {};
  d.pois.loot = Array.isArray(d.pois.loot) ? d.pois.loot.filter((l) => !(l.tx === tx && l.ty === ty)) : [];
  d.pois.loot.push({ tx, ty, item: { b: String(item.b), r: Math.max(0, item.r | 0) } });
}
export function removeLootAnchorAt(d, tx, ty) {
  if (d.pois && Array.isArray(d.pois.loot)) d.pois.loot = d.pois.loot.filter((l) => !(l.tx === tx && l.ty === ty));
}
// The loot anchor sitting on a tile, or null. The editor's pick/select pipeline uses this
// to resolve a click on a tile to its {kind:'loot'} selectable.
export function lootAnchorAt(d, tx, ty) {
  if (!(d.pois && Array.isArray(d.pois.loot))) return null;
  return d.pois.loot.find((l) => l.tx === tx && l.ty === ty) || null;
}
// Relocate a loot anchor from (tx,ty) to (ntx,nty): rebuild it at the new tile carrying its
// item, dropping any anchor already sitting at the destination (addLootAnchor's replace rule).
// The editor's move verb for a {kind:'loot'} selection.
export function moveLootAnchor(d, tx, ty, ntx, nty) {
  const l = lootAnchorAt(d, tx, ty);
  if (!l) return;
  const item = { b: l.item.b, r: l.item.r };
  addLootAnchor(d, ntx, nty, item);                       // filters the dest, then lays the anchor there
  if (!(tx === ntx && ty === nty)) removeLootAnchorAt(d, tx, ty); // vacate the source unless it's a self-move
}

// --- authored spawn ANCHORS (dungeon.pois.spawns) --------------------------
// A spawn anchor pins a gameplay thing the server used to place at random (or hardcode)
// to an author-chosen tile: `{ id, kind, type, tx, ty }`. kind ∈ 'enemy' | 'node' | 'chest'
// (default 'enemy'), so "move an enemy" = author its spawn (the training dummy is just
// kind:'enemy', type:'dummy'). buildOneZone (server/zones.js) consumes anchors FIRST and
// scatters only the remainder — the pinned-forage precedent (pois.forage) generalized.
// Anchors are OPTIONAL: a zone with none behaves exactly as before (byte-compatible), and
// deleting an anchor returns that slot to the random population. Rides in the level JSON
// verbatim (pois is cloned wholesale by levelformat) — no format bump.
let spawnSeq = 0;
const newSpawnId = () => 'sp' + (Date.now().toString(36)) + (spawnSeq++).toString(36);
// TREE WORLD V2 (step 5; tree-world F32, editor-e2e P11): AN ANCHOR KEEPS ITS LAYER. An anchor kept
// only a tile, and the server put every chest and node on the tile's GROUND height, so the chest a
// creator put in the nest at the top of the tree spawned on the forest floor under it. The anchor
// now carries `elev`, the walkable layer it was placed on, exactly as a prop carries one. It is
// SPARSE: written only when that layer is not the tile's own ground height (what the server used
// before), so every anchor on the ground, including every shipped one, is byte-identical.
// The layer of (tx, ty) nearest world height `y` (the surface the editor's pick hit), or null.
export function anchorLayer(d, tx, ty, y) {
  let best = null;
  for (const L of layersAt(d, tx, ty)) if (best === null || Math.abs(L - y) < Math.abs(best - y)) best = L;
  return best;
}
function setAnchorElev(d, rec, layer) {
  if (Number.isFinite(layer) && Math.abs(layer - heightAt(d, rec.tx, rec.ty)) > 1e-6) rec.elev = layer;
  else delete rec.elev;
}
export function addSpawn(d, spec = {}, id) {
  d.pois = d.pois || {};
  d.pois.spawns = d.pois.spawns || [];
  const rec = {
    id: id || spec.id || newSpawnId(),
    kind: spec.kind || 'enemy',
    type: spec.type,
    tx: spec.tx, ty: spec.ty,
  };
  if (Number.isFinite(spec.elev)) setAnchorElev(d, rec, anchorLayer(d, rec.tx, rec.ty, spec.elev));
  // Chests carry a loot tier. W12-D: junk (a typed-in 'six', a hostile {}) DROPS the key
  // entirely rather than storing it, so the anchor stays sparse and inherits the zone tier.
  if (spec.tier != null) {
    const tier = sanitizeTier(spec.tier);
    if (tier != null) rec.tier = tier;
  }
  d.pois.spawns.push(rec);
  return rec.id;
}
// A moved anchor lands on the layer of its new tile nearest the one it had (or nearest `y`, the
// surface the drop was aimed at, when the caller knows it): dragged from one limb to the next it
// stays up in the tree, dragged out over open ground it comes down to it.
export function moveSpawn(d, id, tx, ty, y) {
  const s = ((d.pois && d.pois.spawns) || []).find((x) => x.id === id);
  if (!s) return;
  const ref = Number.isFinite(y) ? y : (Number.isFinite(s.elev) ? s.elev : heightAt(d, s.tx, s.ty));
  s.tx = tx; s.ty = ty;
  setAnchorElev(d, s, anchorLayer(d, tx, ty, ref));
}
export function removeSpawn(d, id) {
  if (d.pois && d.pois.spawns) {
    d.pois.spawns = d.pois.spawns.filter((s) => s.id !== id);
    if (!d.pois.spawns.length) delete d.pois.spawns; // stay sparse — an empty list serializes no key
  }
}
export function findSpawn(d, id) {
  return ((d.pois && d.pois.spawns) || []).find((x) => x.id === id) || null;
}

// --- authored decor (the migrated set-pieces in dungeon.decor) -------------
// Decor is computed on the fly until the owner first edits it; ensureDecor "freezes"
// the current computed list into dungeon.decor so edits have something to persist.
export function ensureDecor(d, computed) {
  if (!d.decor) d.decor = computed.map((r) => ({ ...r }));
  return d.decor;
}
let decorSeq = 0;
// Append a new decor record (the editor freezes dungeon.decor first). Assigns a unique
// 'dp…' id (distinct from extractDecor's 'd0…' so placed pieces never clash with authored).
// EDITOR E2E (D4): bring a FROZEN decor list in line with an edit to the records it derives from,
// without touching anything hand-placed. `before`/`after` are extractDecor's output either side of
// the edit. Records the edit removed leave d.decor (matched by content, ids ignored); records it
// added are appended with fresh ids. Returns how many removals found nothing to remove (a derived
// piece the owner had already hand-moved), so the caller can say so.
export function applyDerivedDecorDiff(d, before, after) {
  const key = (r) => { const { id: _id, ...rest } = r; return JSON.stringify(rest); };
  const beforeKeys = new Set(before.map(key)), afterKeys = new Set(after.map(key));
  const gone = new Set([...beforeKeys].filter((k) => !afterKeys.has(k)));
  d.decor = d.decor || [];
  const n0 = d.decor.length;
  d.decor = d.decor.filter((r) => !gone.has(key(r)));
  const missed = gone.size - (n0 - d.decor.length);
  for (const r of after) if (!beforeKeys.has(key(r))) { const { id: _id, ...rest } = r; addDecor(d, rest); }
  return missed;
}
// EDITOR E2E: a suspension bridge's towers and cables (a 'spanBridge' record) and a stair's rail (a
// 'stairRail' record) belong to the walkway they were laid with. Moving or deleting that walkway as a
// platform used to leave them standing where it had been. These are the records whose BOTH ends sit
// on cells of a region, i.e. the ones that travel with it.
export function decorOnRegion(d, region) {
  const inR = new Set(region.map((c) => c.tx + ',' + c.ty));
  return (d.decor || []).filter((r) => (r.type === 'spanBridge' || r.type === 'stairRail')
    && inR.has(r.ax + ',' + r.ay) && inR.has(r.bx + ',' + r.by));
}
export function addDecor(d, record) {
  d.decor = d.decor || [];
  const id = record.id || ('dp' + (decorSeq++).toString(36) + d.decor.length);
  d.decor.push({ ...record, id });
  return id;
}
export function removeDecorById(d, id) {
  d.decor = (d.decor || []).filter((r) => r.id !== id);
}
// Editor-correctness: rotate an authored set-piece (market stall, framing tree, door…) by
// `drot` radians about its own anchor. Writes a sparse `rot` the renderer applies around the
// piece's anchor point (world.js decor pass). Absent until first rotated → unrotated pieces
// stay byte-identical.
export function rotateDecor(d, id, drot) {
  const r = (d.decor || []).find((x) => x.id === id);
  if (r) r.rot = (Number.isFinite(r.rot) ? r.rot : 0) + drot;
}
export function moveDecorTo(d, id, tx, ty) {
  const r = (d.decor || []).find((x) => x.id === id);
  if (!r) return;
  if (r.cx !== undefined) { r.cx = tx; r.cy = ty; }        // trunk-anchored (great tree, door)
  else if (r.tx !== undefined) { r.tx = tx; r.ty = ty; }   // tile-addressed (grove, market)
  else { const w = tileToWorld(tx, ty); r.x = w.x; r.z = w.z; } // world-positioned (framing, bush)
}

// --- THE RENDERER'S POIs (dungeon.pois) ------------------------------------
//
// WHY THESE OPS EXIST. `pois` is the half of a level that only CODE could author. A generator
// writes pois.huts, pois.lanternStrings, pois.groveTrees and the trunk anchors, the client turns
// them into set-pieces (public/js/decor.js extractDecor), and the editor had no verb for any of
// them: the village kinds are merged into shared geometry buckets for draw-call reasons and
// therefore "give up the per-record pick the editor uses" (decor.js DECOR_MERGED). So a human in
// the editor could not place, move or delete a single hut or lantern string in the Treehouse Drey
// that code had just authored. That is the parity gap these close.
//
// THEY EDIT `pois`, NOT `decor`. decor is DERIVED (extractDecor) until the owner freezes it;
// pois is the authored source. Editing the source is what makes a hut move for every consumer —
// the renderer, reachability's poiPoints walk, and any future one — instead of only for the
// frozen copy. `pois` rides levelformat.js's verbatim clone, so none of this moves the format
// version: a zone that never used these tools serializes byte-identically.
//
// IDENTITY IS THE LIST INDEX, deliberately. These are anonymous positional records in the
// committed files (a hut has no id, and inventing one would change every level's bytes), so a
// handle is `{path, i}` and every caller re-reads the list after a mutation — the same contract
// pois.loot already lives under, where identity is the tile.

// Walk a dotted path ('market.stalls') to the ARRAY it names, creating it when `make` is set.
function poiList(d, path, make = false) {
  if (!d.pois) { if (!make) return null; d.pois = {}; }
  const parts = String(path).split('.');
  let node = d.pois;
  for (let k = 0; k < parts.length - 1; k++) {
    if (!node[parts[k]]) { if (!make) return null; node[parts[k]] = {}; }
    node = node[parts[k]];
    if (typeof node !== 'object' || Array.isArray(node)) return null;
  }
  const leaf = parts[parts.length - 1];
  if (!Array.isArray(node[leaf])) { if (!make) return null; node[leaf] = []; }
  return node[leaf];
}

// --- huts (pois.huts) -------------------------------------------------------
// `{tx,ty,w,axis,h,roof}` — a dwelling on a platform. `w` is its width in tiles, `axis` which way
// it lies ('x' | 'z'), `h` the platform height it sits on, `roof` the silhouette. The door face is
// NOT authored: decor.js derives it from which side of the pad is walkable at the hut's height.
export const HUT_ROOFS = ['pitched', 'domed', 'flat'];
export function addHut(d, tx, ty, opts = {}) {
  const list = poiList(d, 'huts', true);
  const rec = {
    tx, ty,
    w: Number.isFinite(opts.w) ? Math.max(1, Math.min(6, Math.round(opts.w))) : 2,
    axis: opts.axis === 'z' ? 'z' : 'x',
    h: Number.isFinite(opts.h) ? opts.h : topHeightAt(d, tx, ty),
    roof: HUT_ROOFS.includes(opts.roof) ? opts.roof : 'pitched',
  };
  if (Number.isFinite(opts.d)) rec.d = opts.d; // optional authored depth (sparse: absent = default)
  list.push(rec);
  return list.length - 1;
}
export function moveHut(d, i, tx, ty) {
  const h = (poiList(d, 'huts') || [])[i];
  if (!h) return;
  h.tx = tx; h.ty = ty;
  h.h = topHeightAt(d, tx, ty); // a hut follows the platform it lands on
}
export function setHutShape(d, i, patch = {}) {
  const h = (poiList(d, 'huts') || [])[i];
  if (!h) return;
  if (Number.isFinite(patch.w)) h.w = Math.max(1, Math.min(6, Math.round(patch.w)));
  if (patch.axis === 'x' || patch.axis === 'z') h.axis = patch.axis;
  if (HUT_ROOFS.includes(patch.roof)) h.roof = patch.roof;
  if (Number.isFinite(patch.h)) h.h = patch.h;
}
export function removeHut(d, i) {
  const list = poiList(d, 'huts');
  if (list && list[i]) list.splice(i, 1);
}

// --- lantern strings (pois.lanternStrings) ----------------------------------
// `{ax,ay,ah,bx,by,bh}` — a catenary of lights slung between two points, each with its own
// world-Y. Both heights are optional in the format (decor.js falls back to the nearest climbable
// trunk's top plus five) but the editor always writes them, because a string whose height the
// author cannot see is a string they cannot aim.
export function addLanternString(d, ax, ay, bx, by, opts = {}) {
  const list = poiList(d, 'lanternStrings', true);
  const lift = (tx, ty) => topHeightAt(d, tx, ty) + 5;
  list.push({
    ax, ay, bx, by,
    ah: Number.isFinite(opts.ah) ? opts.ah : lift(ax, ay),
    bh: Number.isFinite(opts.bh) ? opts.bh : lift(bx, by),
  });
  return list.length - 1;
}
// Move ONE end ('a' | 'b'). The other end stays put, which is the whole point of a two-ended
// handle: a string is aimed by dragging its ends, not by dragging the string.
export function moveLanternEnd(d, i, which, tx, ty) {
  const s = (poiList(d, 'lanternStrings') || [])[i];
  if (!s) return;
  if (which === 'b') { s.bx = tx; s.by = ty; s.bh = topHeightAt(d, tx, ty) + 5; }
  else { s.ax = tx; s.ay = ty; s.ah = topHeightAt(d, tx, ty) + 5; }
}
export function nudgeLanternEnd(d, i, which, dh) {
  const s = (poiList(d, 'lanternStrings') || [])[i];
  if (!s) return;
  const key = which === 'b' ? 'bh' : 'ah';
  s[key] = Math.max(0, (Number.isFinite(s[key]) ? s[key] : 0) + dh);
}
export function removeLanternString(d, i) {
  const list = poiList(d, 'lanternStrings');
  if (list && list[i]) list.splice(i, 1);
}

// --- generic point lists (groveTrees, market.stalls, market.benches, …) ------
// Every remaining renderer POI that is "a thing standing on a tile" is the same shape, so it gets
// one op rather than one op per kind — the same reason reachability.js walks the tree instead of
// hand-listing it. `extra` carries the kind's own optional fields (a stall's awning).
export function addPoiPoint(d, path, tx, ty, extra = {}) {
  const list = poiList(d, path, true);
  list.push({ tx, ty, ...extra });
  return list.length - 1;
}
export function movePoiPoint(d, path, i, tx, ty) {
  const p = (poiList(d, path) || [])[i];
  if (p) { p.tx = tx; p.ty = ty; }
}
export function removePoiPoint(d, path, i) {
  const list = poiList(d, path);
  if (list && list[i]) list.splice(i, 1);
}

// --- single-point anchors (pois.oakdoor, pois.market.well, …) ---------------
// Not a list: one named point. Placing again relocates it, exactly like setEntity.
export function setPoiMarker(d, path, tx, ty) {
  d.pois = d.pois || {};
  const parts = String(path).split('.');
  let node = d.pois;
  for (let k = 0; k < parts.length - 1; k++) { node[parts[k]] = node[parts[k]] || {}; node = node[parts[k]]; }
  const leaf = parts[parts.length - 1];
  const prev = node[leaf];
  node[leaf] = { ...(prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {}), tx, ty };
}
export function removePoiMarker(d, path) {
  if (!d.pois) return;
  const parts = String(path).split('.');
  let node = d.pois;
  for (let k = 0; k < parts.length - 1; k++) { node = node[parts[k]]; if (!node) return; }
  delete node[parts[parts.length - 1]];
}
// An AREA anchor (pois.trunk, pois.trunk2): a centre + a radius, never a stand-here point.
export function setPoiArea(d, path, cx, cy, r) {
  d.pois = d.pois || {};
  const parts = String(path).split('.');
  let node = d.pois;
  for (let k = 0; k < parts.length - 1; k++) { node[parts[k]] = node[parts[k]] || {}; node = node[parts[k]]; }
  const leaf = parts[parts.length - 1];
  const prev = node[leaf];
  node[leaf] = { ...(prev && typeof prev === 'object' ? prev : {}), cx, cy, r: Number.isFinite(r) ? r : ((prev && prev.r) || 3) };
}

// --- THE BIG TREE (pois.canopyTrees + its bark + its crown) -------------------------------
// Tree world v2, step 3 (tree-world F18, editor-e2e P9). The only big oak a creator could place was
// the Drey's Great Oak set-piece: render-only, one size, no collision, no climb, no branches. The
// engine already had every part of a real one, scattered: `pois.canopyTrees` draws a thick leaning
// bole with decorative limbs and a crown (public/js/decor.js canopyTreeShape), the BARK tile type
// makes ground solid AND climbable, and a run of bridge cells wearing bridgeStyle 255 is a walkable
// round bough rooted in the nearest trunk (public/js/world.js boughLayout). generateDrey puts the
// three together by hand. This is that, as ONE editor piece:
//
//   · the FOOTPRINT is painted by generateDrey's corner rule (a cell is bark when its nearest corner
//     lies within r + 0.15 tiles of the axis), so no squirrel stands inside the drawn bole;
//   · the BARK is a climbable tile type whose climbTop is the crown's highest limb, so the whole
//     trunk climbs to the crown and (step 4) leaves at every limb on the way;
//   · the CROWN is four walkable boughs, one off each face, at one or two heights, each a straight run that
//     leaves the bark, lifts half a unit, then falls half a unit a tile (generateDrey's arch), long
//     enough to walk out on, rest at the tip and leap from.
//
// TWO SIZES, NOT A SLIDER, and the reason is the limb, not the trunk. A bough draws rooted (tapered,
// with a tuft, buried in the bark) only when its first cell sits within BOUGH_ATTACH_MAX (3 u) of
// the bole at its height, and the first free cell outside a corner-rule footprint jumps a whole tile
// at r = 1.35 and again at r = 2.35. Radii just under each jump (1.3: a 3 by 3 trunk; 2.3: a 5 by 5)
// root every limb at every crown height this piece grows (test/bigtree.mjs measures it through
// boughLayout); the radii between float their limbs in the air.
//
// IDENTITY. The record is the list entry, like every pois list: `{tx, ty, r, h, crowns, climbTop,
// bark, limbs}` where `limbs` is `[x, y, dx, dy, n, H]` per bough (its first cell, its heading, its
// length, its first cell's height). decor.js reads tx/ty/r/h and ignores the rest; reachability's
// poiPoints sees a radius and reports it as an area anchor. The record says exactly which cells it
// owns, so removing or moving the tree takes back its bark and its boughs and nothing else.
// `crown` is where the boughs go, as fractions of the height (one crown; two crowns, low and high),
// and `hMin` the shortest the size may be drawn. Both are measured, not guessed: boughLayout's root
// gap was swept over every height and forty positions per size (the bole's lean and taper come off
// a hash of the tile), and these are the fractions at which the worst gap stays under 3.0 with room
// to spare (2.9 at worst). A tree shorter than its hMin is a bole too squat to hold a limb anywhere
// but at the kerb.
// The planner itself (sizes, footprint, crown heights, bough runs) lives in shared/canopytree.js
// since feat/trees-into-crown, so the zone generators can plant the same tree without a module
// cycle; it is re-exported here under the names the editor and its tests have always used.
export { CANOPY_TREE_SIZES, CANOPY_TREE_H_MIN, CANOPY_TREE_H_MAX, CROWN_TOP_MAX, canopyFootprint, canopyCrownHeights, canopyTreePlan } from './canopytree.js';
// The bark type a tree climbs on: one per climb top, shared by every tree that tops out there, so a
// wood of same-height oaks adds one entry to the palette, not one per tree.
function barkTypeFor(d, climbTop) {
  const t = (d.tileTypes || []).find((x) => x.key === 'bark' && x.climbable && x.climbTop === climbTop && x.oak === 1);
  if (t) return t.id;
  const id = addTileType(d, { key: 'bark', label: `🌳 Oak bark, climbs to ${climbTop}`, walkable: false, hex: 0x4a3520, climbable: true, climbTop });
  const rec = d.tileTypes.find((x) => x.id === id);
  rec.oak = 1;                                                 // sparse marker: this type belongs to the tree tool
  return id;
}
function paintTree(d, plan) {
  const bark = barkTypeFor(d, plan.climbTop);
  setTileType(d, plan.foot.map(([tx, ty]) => ({ tx, ty })), bark);
  if (!d.bridgeStyle) d.bridgeStyle = new Uint8Array(d.W * d.H);
  for (const l of plan.limbs) for (const [x, y, hh] of l.cells) { const i = idx(d, x, y); d.bridges[i] = hh; d.bridgeStyle[i] = BOUGH_STYLE_ID; }
  return { tx: plan.tx, ty: plan.ty, r: plan.r, h: plan.h, size: plan.size, crowns: plan.crowns, climbTop: plan.climbTop, bark,
    limbs: plan.limbs.map((l) => [l.x, l.y, l.dx, l.dy, l.n, l.H]) };
}
// The cells a placed tree owns, read back from its record.
function treeCells(rec) {
  const foot = canopyFootprint(rec.tx, rec.ty, rec.r);
  const limbs = (rec.limbs || []).map(([x, y, dx, dy, n]) => { const c = []; for (let i = 0; i < n; i++) c.push([x + dx * i, y + dy * i]); return c; });
  return { foot, limbs };
}
function unpaintTree(d, rec) {
  const { foot, limbs } = treeCells(rec);
  if (d.tileType) for (const [x, y] of foot) if (inBounds(d, x, y) && d.tileType[idx(d, x, y)] === rec.bark) d.tileType[idx(d, x, y)] = 0;
  for (const cells of limbs) for (const [x, y] of cells) {
    if (!inBounds(d, x, y)) continue;
    const i = idx(d, x, y);
    if (d.bridgeStyle && d.bridgeStyle[i] === BOUGH_STYLE_ID) { d.bridges[i] = -1; d.bridgeStyle[i] = 0; }
  }
  // A tree-tool bark type nothing is painted with any more leaves the palette with it.
  if (d.tileTypes && d.tileType) {
    const t = d.tileTypes.find((x) => x.id === rec.bark);
    if (t && t.oak === 1 && !d.tileType.some((v) => v === rec.bark)) d.tileTypes = d.tileTypes.filter((x) => x !== t);
  }
}
const ownCells = (rec) => { const { foot, limbs } = treeCells(rec); return new Set([...foot, ...limbs.flat()].map(([x, y]) => x + ',' + y)); };
export function addCanopyTree(d, tx, ty, opts = {}) {
  const plan = canopyTreePlan(d, tx, ty, opts);
  if (plan.error) return { error: plan.error };
  const list = poiList(d, 'canopyTrees', true);
  list.push(paintTree(d, plan));
  return { i: list.length - 1, plan };
}
export function removeCanopyTree(d, i) {
  const list = poiList(d, 'canopyTrees');
  if (!list || !list[i]) return;
  unpaintTree(d, list[i]);
  list.splice(i, 1);
}
// Move or reshape: the tree's own cells count as free, the new tree is planned, and only if it fits
// is the old one taken back and the new one painted. A refusal leaves the map exactly as it was.
export function reshapeCanopyTree(d, i, patch = {}) {
  const list = poiList(d, 'canopyTrees');
  const rec = list && list[i];
  if (!rec) return { error: 'no such tree' };
  const tx = Number.isFinite(patch.tx) ? patch.tx : rec.tx, ty = Number.isFinite(patch.ty) ? patch.ty : rec.ty;
  const opts = { size: patch.size || rec.size || (rec.r > 2 ? 'great' : 'oak'), h: Number.isFinite(patch.h) ? patch.h : rec.h, crowns: patch.crowns || rec.crowns || 2 };
  const plan = canopyTreePlan(d, tx, ty, opts, ownCells(rec));
  if (plan.error) return { error: plan.error };
  unpaintTree(d, rec);
  list[i] = paintTree(d, plan);
  return { i, plan };
}
export function moveCanopyTree(d, i, tx, ty) { return reshapeCanopyTree(d, i, { tx, ty }); }

// --- the handle list the editor draws ---------------------------------------
// Every POI a human can grab, as `{path, i, end, kind, tx, ty, label}`. Walks the tree the way
// reachability.js's poiPoints does (so a kind nobody has thought of yet still gets a handle) with
// three refinements the editor needs and the validator does not:
//   • a lantern string yields TWO handles, one per end, because that is how it is aimed;
//   • an area anchor (cx/cy/r) yields a handle at its centre, so the Great Oak can be moved;
//   • npcs / stations / spawns / loot are SKIPPED — they already have their own pins and their
//     own selection kinds, and two handles on one thing is worse than none.
const POI_SKIP = new Set(['npcs', 'stations', 'spawns', 'loot']);
const POI_HANDLE_DEPTH = 6;
const POI_MAX_HANDLES = 512;
export function poiHandles(d) {
  const out = [];
  const walk = (node, path, depth) => {
    if (!node || typeof node !== 'object' || depth > POI_HANDLE_DEPTH || out.length >= POI_MAX_HANDLES) return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const rec = node[i];
        if (!rec || typeof rec !== 'object') continue;
        if (path === 'lanternStrings' && Number.isFinite(rec.ax) && Number.isFinite(rec.bx)) {
          out.push({ path, i, end: 'a', kind: 'lantern', tx: rec.ax, ty: rec.ay, h: rec.ah, label: `lantern ${i} end A` });
          out.push({ path, i, end: 'b', kind: 'lantern', tx: rec.bx, ty: rec.by, h: rec.bh, label: `lantern ${i} end B` });
          continue;
        }
        if (path === 'canopyTrees' && Number.isFinite(rec.tx) && Number.isFinite(rec.ty)) {
          out.push({ path, i, kind: 'tree', tx: rec.tx, ty: rec.ty, r: rec.r, label: `tree ${i}` });
          continue;
        }
        if (Number.isFinite(rec.tx) && Number.isFinite(rec.ty)) {
          out.push({ path, i, kind: path === 'huts' ? 'hut' : 'point', tx: rec.tx, ty: rec.ty, label: `${path}[${i}]` });
          continue;
        }
        if (Number.isFinite(rec.cx) && Number.isFinite(rec.cy)) {
          out.push({ path, i, kind: 'area', tx: Math.round(rec.cx), ty: Math.round(rec.cy), r: rec.r, label: `${path}[${i}]` });
        }
      }
      return;
    }
    if (Number.isFinite(node.tx) && Number.isFinite(node.ty) && !Number.isFinite(node.r)) {
      out.push({ path, kind: 'marker', tx: node.tx, ty: node.ty, label: path });
      return;
    }
    if (Number.isFinite(node.cx) && Number.isFinite(node.cy)) {
      out.push({ path, kind: 'area', tx: Math.round(node.cx), ty: Math.round(node.cy), r: node.r, label: path });
      return;
    }
    for (const k of Object.keys(node)) {
      if (depth === 0 && POI_SKIP.has(k)) continue;
      walk(node[k], path ? `${path}.${k}` : k, depth + 1);
    }
  };
  walk(d.pois || {}, '', 0);
  return out;
}
// Relocate whatever a handle points at. One verb for the Move tool, so it never has to know
// which of the five shapes it is dragging.
export function movePoiHandle(d, handle, tx, ty) {
  if (!handle) return;
  if (handle.kind === 'lantern') { moveLanternEnd(d, handle.i, handle.end, tx, ty); return; }
  if (handle.kind === 'hut') { moveHut(d, handle.i, tx, ty); return; }
  if (handle.kind === 'tree') { return moveCanopyTree(d, handle.i, tx, ty); }
  if (handle.kind === 'point') { movePoiPoint(d, handle.path, handle.i, tx, ty); return; }
  if (handle.kind === 'marker') { setPoiMarker(d, handle.path, tx, ty); return; }
  if (handle.kind === 'area') {
    const list = poiList(d, handle.path);
    if (list && handle.i != null && list[handle.i]) { list[handle.i].cx = tx; list[handle.i].cy = ty; return; }
    setPoiArea(d, handle.path, tx, ty, handle.r);
  }
}
export function removePoiHandle(d, handle) {
  if (!handle) return;
  if (handle.kind === 'lantern') { removeLanternString(d, handle.i); return; }
  if (handle.kind === 'hut') { removeHut(d, handle.i); return; }
  if (handle.kind === 'tree') { removeCanopyTree(d, handle.i); return; }
  if (handle.kind === 'marker') { removePoiMarker(d, handle.path); return; }
  if (handle.i != null) { removePoiPoint(d, handle.path, handle.i); return; }
  removePoiMarker(d, handle.path);
}

// --- THE SLOPE AUDIT (the save guard's second half) --------------------------
// A STRANDED PLATFORM CELL: a bridge cell with no 4-neighbour walkable layer within STEP_MAX of
// its own top. That is exactly "a ramp step you cannot walk up" — the failure a hand-drawn ramp
// or a lowered deck run makes, and the one the reachability ribbon reports only as a percentage.
//
// WHY NOT "any adjacent pair more than STEP_MAX apart": that fires on every legitimate piece of
// shipped geometry where two decks at different tiers are neighbours in plan view (the Great Drey
// has six such pairs, the Hollow Deep six more), and a guard that cries wolf on committed content
// is a guard owners learn to click through. Stranding is zero across all fifteen shipped levels,
// so a non-zero count is always news.
export function auditSlopes(d, limit = 40) {
  const bad = [];
  // P12: every platform of a cell, the stacked ones too (a zone with none reads exactly as before)
  const tops = (tx, ty) => {
    const i = idx(d, tx, ty);
    const out = [];
    if (d.tiles[i]) out.push(d.heights[i]);
    for (const L of deckLayersOf(d, i)) out.push(L.h);
    return out;
  };
  for (let ty = 0; ty < d.H && bad.length < limit; ty++) {
    for (let tx = 0; tx < d.W && bad.length < limit; tx++) {
      const i = idx(d, tx, ty);
      if (d.bridges[i] < 0) continue;
      for (const { h } of deckLayersOf(d, i)) {
        let linked = false;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = tx + dx, ny = ty + dy;
          if (!inBounds(d, nx, ny)) continue;
          for (const nh of tops(nx, ny)) if (Math.abs(nh - h) <= STEP_MAX + 1e-6) { linked = true; break; }
          if (linked) break;
        }
        if (!linked && bad.length < limit) bad.push({ tx, ty, h });
      }
    }
  }
  return bad;
}

// World <-> tile helpers re-exported so the editor needs only this module.
export const tileSize = TILE;
