
export const DECK_LAYER_GAP = 2.75;
export const DECK_EXTRA_MAX = 2;
export const DECK_H_MAX = 64;          // a crafted 1e9 can never reach the band arithmetic
export const DECKS2_MAX = 20000;       // per-zone ceiling on extra records, enforced before indexing

// "<i>:<h>:<s>" with the shortest exact float for h, like bridges' "<i>:<h>".
export function encodeDeck2(r) { return r.i + ':' + r.h + ':' + (r.s | 0); }
export function decodeDeck2(line) {
  if (typeof line !== 'string') return null;
  const p = line.split(':');
  if (p.length !== 3) return null;
  const i = +p[0], h = +p[1], s = +p[2];
  if (!Number.isInteger(i) || !Number.isFinite(h) || !Number.isInteger(s)) return null;
  return { i, h, s };
}
export const compareDecks2 = (a, b) => (a.i - b.i) || (a.h - b.h);

// Load-time rail (shared/levelformat.js deserializeDungeon calls it, after `bridges` is decoded). Junk
// is DROPPED, never repaired (the bricks precedent): a record off the grid, a non-finite or
// out-of-range height, a style outside a byte, an extra on a cell with no first platform, one closer
// than the gap to the platform under it, or past the per-cell cap.
export function sanitizeDecks2(list, W, H, bridges) {
  if (!Array.isArray(list)) return [];
  const cells = W * H;
  const recs = [];
  for (const line of list.slice(0, DECKS2_MAX)) {      // SEC: the cap is a slice, not a post-hoc trim
    const r = decodeDeck2(line);
    if (!r || r.i < 0 || r.i >= cells || r.h < 0 || r.h > DECK_H_MAX || r.s < 0 || r.s > 255) continue;
    if (!(bridges[r.i] >= 0)) continue;
    recs.push(r);
  }
  recs.sort(compareDecks2);
  const out = [];
  let cell = -1, below = 0, n = 0;
  for (const r of recs) {
    if (r.i !== cell) { cell = r.i; below = bridges[r.i]; n = 0; }
    if (n >= DECK_EXTRA_MAX || r.h < below + DECK_LAYER_GAP - 1e-6) continue;
    out.push(r); below = r.h; n++;
  }
  return out;
}

// The derived, never-serialized index layersAt reads. Rebuilt whenever decks2 changes (the writers
// below do it; a hand edit of d.decks2 must call it). Non-enumerable, like the brick index, so a JSON
// clone of the dungeon never carries it.
export function buildDeckIndex(d) {
  const list = d.decks2 || [];
  if (!list.length) { Object.defineProperty(d, '_deckIx', { value: null, writable: true, enumerable: false, configurable: true }); return null; }
  const head = new Int32Array(d.W * d.H).fill(-1);
  const hs = new Float32Array(list.length), ss = new Uint8Array(list.length), cs = new Int32Array(list.length);
  list.forEach((r, j) => { if (head[r.i] < 0) head[r.i] = j; hs[j] = r.h; ss[j] = r.s; cs[j] = r.i; });
  const ix = { head, hs, ss, cs, n: list.length };
  Object.defineProperty(d, '_deckIx', { value: ix, writable: true, enumerable: false, configurable: true });
  return ix;
}
// The index, building it on first use (a dungeon made by hand, or cloned, has none yet).
export function deckIndex(d) {
  if (d._deckIx === undefined) return buildDeckIndex(d);
  return d._deckIx;
}

// Does cell i carry any extra platform? The cheap test a renderer or the editor branches on.
export function hasExtraDecks(d, i) {
  const ix = d.decks2 && d.decks2.length ? deckIndex(d) : null;
  return !!(ix && ix.head[i] >= 0);
}

// Every platform of cell i, lowest first, as [{ h, s, layer }] (layer 0 = bridges). Empty when none.
// Allocates: for the renderer, the editor and the checks, never the movement hot path (layersAt
// walks the index itself).
export function deckLayersOf(d, i) {
  const out = [];
  if (!d.bridges || !(d.bridges[i] >= 0)) return out;
  out.push({ h: d.bridges[i], s: (d.bridgeStyle && d.bridgeStyle[i]) || 0, layer: 0 });
  const ix = d.decks2 && d.decks2.length ? deckIndex(d) : null;
  if (ix) for (let j = ix.head[i]; j >= 0 && j < ix.n && ix.cs[j] === i; j++) out.push({ h: ix.hs[j], s: ix.ss[j], layer: out.length });
  return out;
}

// Every (cell, platform) of the zone as [tx, ty, h, s, layer], cells in index order and each cell's
// platforms lowest first. The renderer's deck pass and the checks iterate this instead of bridges.
export function allDeckLayers(d) {
  const out = [];
  const ix = d.decks2 && d.decks2.length ? deckIndex(d) : null;
  for (let i = 0; i < d.W * d.H; i++) {
    if (!(d.bridges[i] >= 0)) continue;
    const tx = i % d.W, ty = (i / d.W) | 0;
    out.push([tx, ty, d.bridges[i], (d.bridgeStyle && d.bridgeStyle[i]) || 0, 0]);
    if (ix) { let L = 1; for (let j = ix.head[i]; j >= 0 && j < ix.n && ix.cs[j] === i; j++) out.push([tx, ty, ix.hs[j], ix.ss[j], L++]); }
  }
  return out;
}

// THE ONE WRITER. Replace cell i's platforms with `layers` ([{ h, s }], any order; [] erases them
// all), in normal form. Returns the platforms it kept (lowest first). Rebuilds the index.
export function writeDeckLayers(d, i, layers) {
  const sorted = (layers || []).filter((L) => L && Number.isFinite(L.h) && L.h >= 0 && L.h <= DECK_H_MAX).slice().sort((a, b) => a.h - b.h);
  const kept = [];
  for (const L of sorted) {
    if (kept.length && L.h < kept[kept.length - 1].h + DECK_LAYER_GAP - 1e-6) continue;
    if (kept.length >= 1 + DECK_EXTRA_MAX) break;
    kept.push({ h: L.h, s: (L.s | 0) & 255 });
  }
  const others = (d.decks2 || []).filter((r) => r.i !== i);
  if (kept.length) {
    d.bridges[i] = kept[0].h;
    if (kept[0].s || d.bridgeStyle) { if (!d.bridgeStyle) d.bridgeStyle = new Uint8Array(d.W * d.H); d.bridgeStyle[i] = kept[0].s; }
  } else {
    d.bridges[i] = -1;
    if (d.bridgeStyle) d.bridgeStyle[i] = 0;
  }
  for (const L of kept.slice(1)) others.push({ i, h: L.h, s: L.s });
  others.sort(compareDecks2);
  if (others.length) d.decks2 = others; else delete d.decks2;
  buildDeckIndex(d);
  return kept;
}

// Add one platform to cell i at height h (style s), keeping what is there. Refused (returns null)
// when it would sit within the gap of an existing platform or the cell is full; otherwise returns
// the layer index it landed at.
export function addDeckLayer(d, i, h, s = 0) {
  const cur = deckLayersOf(d, i);
  if (cur.length >= 1 + DECK_EXTRA_MAX) return null;
  if (cur.some((L) => Math.abs(L.h - h) < DECK_LAYER_GAP - 1e-6)) return null;
  const kept = writeDeckLayers(d, i, [...cur, { h, s }]);
  const at = kept.findIndex((L) => Math.abs(L.h - h) < 1e-6);
  return at >= 0 ? at : null;
}

// Remove the platform of cell i nearest height h (within `tol`); returns the removed { h, s } or null.
export function removeDeckLayer(d, i, h, tol = 0.5) {
  const cur = deckLayersOf(d, i);
  let best = -1;
  cur.forEach((L, k) => { if (Math.abs(L.h - h) <= tol && (best < 0 || Math.abs(L.h - h) < Math.abs(cur[best].h - h))) best = k; });
  if (best < 0) return null;
  const gone = cur[best];
  writeDeckLayers(d, i, cur.filter((_, k) => k !== best));
  return { h: gone.h, s: gone.s };
}

// Drop every extra platform (used by tools that rewrite a cell's deck wholesale, e.g. a resize).
export function clearDecks2(d) { delete d.decks2; buildDeckIndex(d); }

// THE EDITOR'S SAFETY NET. Every editing op written before stacked platforms acts on a cell's FIRST
// platform (bridges) and may clear it or move it next to one stacked over it. Run after any edit:
// for each cell that has extras, rewrite its platforms in normal form, so a cleared first platform
// promotes the one above it and one moved inside the gap of another drops the higher one (never the
// first, which the op just put there on purpose). Returns how many stacked platforms were dropped.
// Touches only cells with extras: a zone with none returns at once.
export function normalizeDeckStacks(d) {
  if (!d.decks2 || !d.decks2.length) return 0;
  let dropped = 0;
  const cells = [...new Set(d.decks2.map((r) => r.i))];
  for (const i of cells) {
    const extras = (d.decks2 || []).filter((r) => r.i === i).map((r) => ({ h: r.h, s: r.s }));
    const first = d.bridges[i] >= 0 ? [{ h: d.bridges[i], s: (d.bridgeStyle && d.bridgeStyle[i]) || 0 }] : [];
    // the first platform wins a clash: it is the one the editing op just wrote
    const kept = first.slice();
    for (const L of extras.sort((a, b) => a.h - b.h)) if (kept.every((K) => Math.abs(K.h - L.h) >= DECK_LAYER_GAP - 1e-6)) kept.push(L);
    const wrote = writeDeckLayers(d, i, kept);
    dropped += first.length + extras.length - wrote.length;
  }
  return dropped;
}
