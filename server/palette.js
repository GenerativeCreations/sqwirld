// WP-E — the in-game palette editor's server half. Custom materials are a GLOBAL visual
// vocabulary (shared across every zone, like the hardcoded built-ins), NOT per-zone data — so
// they live in ONE server-held store (DATA_DIR/materials.json, volume-is-truth like level drafts)
// rather than embedded in every level document. The store is:
//   - served over HTTP (/shared/materials-custom.json, livelevels-style) for load-at-boot, and
//   - merged OVER the built-ins via applyCustomMaterials() on BOTH sides so an id → color the same
//     way on server (collision/CI) and client (renderer/editor), and
//   - broadcast (paletteupdated) on every owner edit so live clients re-merge + re-mesh in place.
//
// Materials are COSMETIC ONLY (per-instance color, zero draw calls — the bridgeStyle trick). They
// never affect walkability, so — unlike WP-B tile types — this needs NO PROTO bump: a stale client
// that lacks a just-added id degrades to a safe fallback color (materialHex/floorHex), never a
// collision disagreement. Only additive DATA rides the live channel, exactly like painting more of
// an already-shipped tile.
import { STRUCT_BUILTIN_COUNT, FLOOR_BUILTIN_COUNT, applyCustomMaterials } from '../shared/materials.js';
import { S, send, broadcastAll } from './state.js';
import { loadCustomMaterials, saveCustomMaterials } from './persistence.js';
import { contentEtag } from './httpassets.js';
import { EDITOR_ENABLED } from './game.js';

const MAX_CUSTOM_PER_TABLE = 64; // cap per table (floor / struct) — bounds the store + the wire payload
const LABEL_MAX = 40;
const TABLES = { floor: FLOOR_BUILTIN_COUNT, struct: STRUCT_BUILTIN_COUNT };

// The live, sanitized store — { floor: [{id,key,label,hex}], struct: [...] }. Loaded once at boot.
let store = { floor: [], struct: [] };

function sanitizeLabel(label, fallback) {
  // Drop control chars, collapse whitespace runs, trim, cap length — keep spaces, hyphens and
  // emoji (built-ins are labelled "🪨 Stone", "🌿 Grass", etc.).
  const s = Array.from(String(label == null ? '' : label))
    .filter((ch) => { const c = ch.codePointAt(0); return c >= 32 && c !== 127; })
    .join('').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX);
  return s || fallback;
}
function sanitizeHex(hex) {
  let n;
  if (typeof hex === 'number') n = hex | 0;
  else { const m = String(hex || '').trim().replace(/^#/, ''); n = parseInt(m, 16); }
  if (!Number.isFinite(n)) n = 0x888888;
  return ((n % 0x1000000) + 0x1000000) % 0x1000000; // clamp into 0x000000..0xFFFFFF
}
function slug(label, id) {
  const base = String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  return base ? `${base}-${id}` : `custom-${id}`;
}

// Re-sanitize an entire on-disk store into canonical entries with ids at/above the built-in range.
// Drops anything malformed or below the built-in floor (never overwrites a built-in); caps each table.
function sanitizeStore(raw) {
  const clean = { floor: [], struct: [] };
  for (const table of ['floor', 'struct']) {
    const min = TABLES[table];
    const seen = new Set();
    for (const m of Array.isArray(raw?.[table]) ? raw[table] : []) {
      if (!m || typeof m.id !== 'number' || !Number.isInteger(m.id) || m.id < min || seen.has(m.id)) continue;
      seen.add(m.id);
      const id = m.id;
      clean[table].push({ id, key: (typeof m.key === 'string' && m.key) || slug(m.label, id), label: sanitizeLabel(m.label, `Material ${id}`), hex: sanitizeHex(m.hex) });
      if (clean[table].length >= MAX_CUSTOM_PER_TABLE) break;
    }
    clean[table].sort((a, b) => a.id - b.id);
  }
  return clean;
}

// Lowest free id at/above the built-in range for a table (fills gaps left by deletions first).
function allocId(table) {
  const min = TABLES[table];
  const used = new Set(store[table].map((m) => m.id));
  let id = min;
  while (used.has(id)) id++;
  return id;
}

export function getCustomMaterials() {
  return store;
}

// PERF-2: GET /shared/materials-custom.json used to run a full JSON.stringify(store) on EVERY
// request — an unauthenticated, unthrottled CPU amplifier that scales with the store's size. The
// serialized form + its content ETag are memoized here and invalidated on exactly the events that
// already change the store: loadPalette() at boot and persistAndBroadcast() after every owner edit
// (the same call that tells live clients to re-merge). Returns a STABLE OBJECT while valid, so a
// test can prove memoization by identity — a re-stringify would hand back a different object.
let jsonMemo = null;
function invalidateJson() { jsonMemo = null; }
export function getCustomMaterialsJson() {
  if (!jsonMemo) {
    const json = JSON.stringify(store);
    jsonMemo = { json, etag: contentEtag(json) };
  }
  return jsonMemo;
}

// Load + sanitize the on-disk store and merge it over the built-ins in this process. Called once
// from index.js at boot, BEFORE zones build, so any server-side id→color lookup is consistent.
export function loadPalette() {
  store = sanitizeStore(loadCustomMaterials());
  invalidateJson();
  applyCustomMaterials(store);
  const n = store.floor.length + store.struct.length;
  if (n) console.log(`   Loaded ${n} custom material${n === 1 ? '' : 's'} (${store.floor.length} floor, ${store.struct.length} struct)`);
}

function persistAndBroadcast() {
  saveCustomMaterials(store);
  invalidateJson(); // PERF-2: the served JSON is memoized — this is the ONE event that can stale it
  applyCustomMaterials(store); // keep this process's shared arrays in lockstep with the store
  broadcastAll({ t: 'paletteupdated', materials: store }); // live clients re-merge + re-mesh in place
}

// Is a custom material id referenced by any currently-loaded zone? Scans every live dungeon's
// per-cell style arrays (bridgeStyle for struct, floorStyle for floor) AND any tile-type registry
// entry that borrows a floor materialId. Loaded zones = every baked/custom/procedural zone built
// into S.zones at boot, so this covers the committed + draft + custom set; a zone never loaded this
// process (none, in practice — buildZones loads them all) is the documented gap.
function referencedBy(table, id) {
  for (const zone of S.zones.values()) {
    const d = zone && zone.dungeon;
    if (!d) continue;
    if (table === 'struct') {
      if (d.bridgeStyle) for (let i = 0; i < d.bridgeStyle.length; i++) if (d.bridgeStyle[i] === id) return zone.def?.name || zone.id || 'a map';
    } else {
      if (d.floorStyle) for (let i = 0; i < d.floorStyle.length; i++) if (d.floorStyle[i] === id) return zone.def?.name || zone.id || 'a map';
      if (Array.isArray(d.tileTypes)) for (const t of d.tileTypes) if (t && t.materialId === id) return zone.def?.name || zone.id || 'a map';
    }
  }
  return null;
}

function reply(sock, ok, reason) {
  send(sock, { t: 'palette', ok, reason: reason || undefined, materials: store });
}

// Owner-gated add / rename / recolor / delete for a custom material. Built-ins (id < built-in
// count) are read-only and refused. Returns after replying to the owner + broadcasting on success.
export function handlePaletteEdit(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !p.isOwner) { reply(sock, false, 'Not authorized to edit the palette.'); return; }

  const table = msg.table === 'struct' ? 'struct' : msg.table === 'floor' ? 'floor' : null;
  if (!table) { reply(sock, false, 'Pick a floor or structure material.'); return; }
  const action = String(msg.action || '');
  const list = store[table];

  if (action === 'add') {
    if (list.length >= MAX_CUSTOM_PER_TABLE) { reply(sock, false, `Reached the ${MAX_CUSTOM_PER_TABLE}-custom limit for ${table} materials.`); return; }
    const id = allocId(table);
    list.push({ id, key: slug(msg.label, id), label: sanitizeLabel(msg.label, `Material ${id}`), hex: sanitizeHex(msg.hex) });
    list.sort((a, b) => a.id - b.id);
    persistAndBroadcast();
    reply(sock, true);
    return;
  }

  // rename / recolor / delete all target an existing CUSTOM id.
  const id = Number(msg.id);
  if (!Number.isInteger(id) || id < TABLES[table]) { reply(sock, false, 'Built-in materials are read-only.'); return; }
  const entry = list.find((m) => m.id === id);
  if (!entry) { reply(sock, false, 'No such custom material.'); return; }

  if (action === 'rename') {
    entry.label = sanitizeLabel(msg.label, entry.label);
    entry.key = slug(entry.label, id);
  } else if (action === 'recolor') {
    entry.hex = sanitizeHex(msg.hex);
  } else if (action === 'delete') {
    const used = referencedBy(table, id);
    if (used) { reply(sock, false, `Can't delete — still painted in "${used}". Repaint those tiles first.`); return; }
    store[table] = list.filter((m) => m.id !== id);
  } else {
    reply(sock, false, 'Unknown palette action.');
    return;
  }
  persistAndBroadcast();
  reply(sock, true);
}

// Exposed for tests: sanitize + id allocation + reference scan without a live socket.
export const _internal = { sanitizeStore, sanitizeHex, sanitizeLabel, allocId, referencedBy, MAX_CUSTOM_PER_TABLE, _setStore: (s) => { store = s; invalidateJson(); } };
