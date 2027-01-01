// WP-3 — the in-game custom-OBJECT store: WP-E's global material store, generalised to hold NAMED,
// reusable `assetspec`s. It is the material-store pattern carrying spec payloads instead of hex
// colors, and it combines the two shipped precedents:
//   - shared/assetspec.js — the declarative {name,parts:[{prim,pos,size,rot,color}]} format the
//     engine renders DETERMINISTICALLY (props.js buildSpecMesh) on client + server. DATA, never
//     model-authored JS: safe for an LLM (or a player) to emit.
//   - WP-E's palette.js — ONE global store at DATA_DIR/assets.json (volume-is-truth), served over
//     HTTP (/shared/assets-custom.json) for load-at-boot, merged into the client's object store, and
//     broadcast (`assetsupdated`) on every owner edit so live clients get the new stamp + re-mesh
//     placed instances in place.
//
// PROTO-FREE (the WP-E argument): a named object is a COSMETIC prop (buildSpecMesh) — it never
// affects walkability or generation (props layer on the resolved dungeon). A stale client lacking a
// just-added assetId renders NOTHING at that prop (buildProp's forward-compat null), a safe visual
// degradation, not a collision disagreement. Only additive DATA rides the live channel.
//
// SECURITY (HZ-Custom, from the W6-B custom-NPC precedent): every stored spec passes
// sanitizeAssetSpec (clamps 120 parts / size / coord / color — always a safe spec, never throws);
// the store is OWNER-GATED like the palette; names run the namefilter moderation gate (a stamp name
// is player-visible text). No spec ever becomes executable, and NO behavioural field comes from
// input — a stamp is cosmetic only (no collision, no walkability, no interaction).
import { sanitizeAssetSpec } from '../shared/assetspec.js';
import { S, send, broadcastAll } from './state.js';
import { loadCustomAssets, saveCustomAssets } from './persistence.js';
import { contentEtag } from './httpassets.js';
import { checkName } from './namefilter.js';
import { EDITOR_ENABLED } from './game.js';

const MAX_CUSTOM_ASSETS = 64; // cap the store + the wire payload (mirrors MAX_CUSTOM_PER_TABLE)
const NAME_MAX = 40;

// The live, sanitized store — [{ id, key, name, spec }]. Loaded once at boot.
let store = [];

function sanitizeName(name, fallback) {
  const s = Array.from(String(name == null ? '' : name))
    .filter((ch) => { const c = ch.codePointAt(0); return c >= 32 && c !== 127; })
    .join('').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  return s || fallback;
}
function slug(name, id) {
  const base = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  return base ? `${base}-${id}` : `object-${id}`;
}

// Re-sanitize an entire on-disk store into canonical entries. Drops anything malformed or with a
// duplicate/negative id; every spec is re-passed through sanitizeAssetSpec; caps the store.
function sanitizeStore(raw) {
  const clean = [];
  const seen = new Set();
  for (const a of Array.isArray(raw) ? raw : []) {
    if (!a || typeof a.id !== 'number' || !Number.isInteger(a.id) || a.id < 0 || seen.has(a.id)) continue;
    seen.add(a.id);
    const id = a.id;
    clean.push({ id, key: (typeof a.key === 'string' && a.key) || slug(a.name, id), name: sanitizeName(a.name, `Object ${id}`), spec: sanitizeAssetSpec(a.spec) });
    if (clean.length >= MAX_CUSTOM_ASSETS) break;
  }
  clean.sort((x, y) => x.id - y.id);
  return clean;
}

// Lowest free id (fills gaps left by deletions first).
function allocId() {
  const used = new Set(store.map((a) => a.id));
  let id = 0;
  while (used.has(id)) id++;
  return id;
}

export function getCustomAssets() {
  return store;
}

// PERF-2: the served form of the store, memoized + content-ETag'd. See palette.js's
// getCustomMaterialsJson for the full rationale — GET /shared/assets-custom.json used to
// JSON.stringify the whole store on every unauthenticated request. Invalidated at boot
// (loadAssets) and after every owner edit (persistAndBroadcast), nowhere else.
let jsonMemo = null;
function invalidateJson() { jsonMemo = null; }
export function getCustomAssetsJson() {
  if (!jsonMemo) {
    const json = JSON.stringify(store);
    jsonMemo = { json, etag: contentEtag(json) };
  }
  return jsonMemo;
}

// Load + sanitize the on-disk store. Called once from index.js at boot.
export function loadAssets() {
  store = sanitizeStore(loadCustomAssets());
  invalidateJson();
  const n = store.length;
  if (n) console.log(`   Loaded ${n} custom object${n === 1 ? '' : 's'}`);
}

function persistAndBroadcast() {
  saveCustomAssets(store);
  invalidateJson(); // PERF-2: the served JSON is memoized — this is the ONE event that can stale it
  broadcastAll({ t: 'assetsupdated', assets: store }); // live clients merge + re-mesh placed stamps
}

// Is a custom object id referenced by any currently-loaded zone's placed props? Scans every live
// dungeon's props for a stamp record {kind:'custom', assetId:id} (the reference-check before delete,
// mirroring palette.js referencedBy). Returns the zone's display name, or null.
function referencedBy(id) {
  for (const zone of S.zones.values()) {
    const d = zone && zone.dungeon;
    if (!d || !Array.isArray(d.props)) continue;
    for (const p of d.props) if (p && p.kind === 'custom' && p.assetId === id) return zone.def?.name || zone.id || 'a map';
  }
  return null;
}

function reply(sock, ok, reason) {
  send(sock, { t: 'assets', ok, reason: reason || undefined, assets: store });
}

// Owner-gated save / rename / delete for a named custom object. Every spec passes sanitizeAssetSpec;
// every name passes the moderation gate. Returns after replying to the owner + broadcasting on
// success (the sanitized store is the single source of truth — clients never mutate optimistically).
export function handleAssetEdit(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !p.isOwner) { reply(sock, false, 'Not authorized to edit objects.'); return; }
  const action = String(msg.action || '');

  if (action === 'add') {
    if (store.length >= MAX_CUSTOM_ASSETS) { reply(sock, false, `Reached the ${MAX_CUSTOM_ASSETS}-object limit.`); return; }
    const nameCheck = checkName(msg.name || '');
    if (!nameCheck.ok) { reply(sock, false, nameCheck.reason || 'Please pick a friendlier name.'); return; }
    const id = allocId();
    store.push({ id, key: slug(msg.name, id), name: sanitizeName(msg.name, `Object ${id}`), spec: sanitizeAssetSpec(msg.spec) });
    store.sort((a, b) => a.id - b.id);
    persistAndBroadcast();
    reply(sock, true);
    return;
  }

  // rename / delete target an existing id.
  const id = Number(msg.id);
  if (!Number.isInteger(id) || id < 0) { reply(sock, false, 'No such object.'); return; }
  const entry = store.find((a) => a.id === id);
  if (!entry) { reply(sock, false, 'No such object.'); return; }

  if (action === 'rename') {
    const nameCheck = checkName(msg.name || '');
    if (!nameCheck.ok) { reply(sock, false, nameCheck.reason || 'Please pick a friendlier name.'); return; }
    entry.name = sanitizeName(msg.name, entry.name);
    entry.key = slug(entry.name, id);
  } else if (action === 'delete') {
    const used = referencedBy(id);
    if (used) { reply(sock, false, `Can't delete — still placed in "${used}". Remove those objects first.`); return; }
    store = store.filter((a) => a.id !== id);
  } else {
    reply(sock, false, 'Unknown object action.');
    return;
  }
  persistAndBroadcast();
  reply(sock, true);
}

// Exposed for tests: sanitize + id allocation + reference scan without a live socket.
export const _internal = { sanitizeStore, sanitizeName, allocId, referencedBy, MAX_CUSTOM_ASSETS, _setStore: (s) => { store = s; invalidateJson(); } };
