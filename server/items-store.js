// WP-1/2/3 — the in-game custom-ITEM store: WP-E's global material store (server/palette.js) and
// the custom-OBJECT store (server/assets.js), generalised one more axis to hold item DEFS. Same
// spine as both precedents — ONE owner-gated store at DATA_DIR/items.json (volume-is-truth), served
// over HTTP (/shared/items-custom.json) for load-at-boot, merged OVER the hardcoded built-in BASES
// on BOTH sides (applyCustomItems), broadcast (`itemsupdated`) on every owner edit, with a safe
// unknown-id fallback so a stale client degrades instead of desyncing.
//
// Two things make items different from the three cosmetic precedents, and both live here:
//   1. Items are COMBAT-AFFECTING → sanitizeItemDef is a BOUNDED STAT CLAMP (WP-2), not just a
//      shape-sanitizer: per-slot/per-tier caps from shared/items.js customStatCaps (DPS_LADDER /
//      built-in-representative ±15%) so a custom piece can never exceed its tier envelope, even for
//      the owner. Leaderboard exclusion (char.usedCustom) is the honest containment on top.
//   2. Items are PERSISTED onto the character record → cleanItem (persistence.js) DROPS an unknown
//      base, so loadItems() MUST run BEFORE persistence.load() (HZ-Persist, wired in index.js), and
//      deleting a custom-NEW def while a player still holds it re-arms that drop → referencedBy
//      scans inventories/stashes/equips and refuses the delete.
//
// PROTO-FREE (the WP-E argument): combat is server-authoritative (recompute→gearTotals on the
// server), items are not client-regenerated, and the wire shape is unchanged — a custom item is
// just a new string in the already-carried `b` field of {b,r,s,q}. So custom items ride the live
// `itemsupdated` broadcast + boot fetch as additive DATA and PROTO stays 17.
import {
  applyCustomItems, isBuiltinBase, builtinBaseDef,
  customStatCaps, BASE_SWING_SECS, CUSTOM_SPD_MIN, CUSTOM_SPD_MAX, CUSTOM_AFFIX_KEYS, TOP_TIER,
} from '../shared/items.js';
import { S, send, broadcastAll } from './state.js';
import { loadCustomItems, saveCustomItems, allCharacters, saveItemIcon, deleteItemIcon } from './persistence.js';
import { contentEtag } from './httpassets.js';
import { checkName } from './namefilter.js';
import { EDITOR_ENABLED } from './game.js';
import { validateIconPng } from './pngvalidate.js';

const MAX_CUSTOM_ITEMS = 64;   // cap the store + the wire payload (mirrors MAX_CUSTOM_PER_TABLE)
const NAME_MAX = 40;
const SLOTS = ['weapon', 'head', 'body', 'charm']; // equippable slots only (v1 — consumables/materials read-only)

// The applyGear (public/js/actors.js) archetype branches a custom item may reuse for its 3D worn
// mesh — no new geometry authored for v1 (HZ-3D-scope). Charm has no branch switch (it renders a
// rarity-tinted gem), so a custom charm needs no archetype. An archetype not in this allowlist is
// dropped → applyGear falls through to its else-branch silhouette (safe).
const ARCHETYPES = {
  weapon: ['twigSword', 'thornDagger', 'acornMace', 'pineconeFlail', 'acornSling', 'twigBow', 'pineconeLobber', 'boomerang', 'moonpiercer', 'oakCrusher', 'rootpiercer', 'shadepiercer', 'amberFang', 'thistleBow', 'geodeMaul', 'emberThorn', 'duskBow'],
  head: ['leafCap', 'mossHood', 'oakenHelm', 'moonscaleHood', 'nutshellHelm', 'rootscaleHood', 'shadescaleHood', 'foxgloveHood', 'sunpetalHelm', 'emberHelm', 'knightHelm'],
  body: ['mossCloak', 'barkVest', 'oakenPlate', 'moonscaleMantle', 'nutshellPlate', 'rootscaleMantle', 'shadescaleMantle', 'rangerCoat', 'sunpetalPlate', 'emberPlate', 'knightPlate'],
  charm: [],
};

// Per-owner icon-upload rate gate (HZ-PNG): one upload per this window. Bounds a compromised-session
// or runaway uploader on top of the owner gate + the 64-item store cap.
const ICON_UPLOAD_MIN_INTERVAL_MS = 1500;
const lastIconUploadAt = new Map(); // player id -> ms

// The live, sanitized store — [{ id, slot, name, tier, dmg?, spd?, hp?, def?, fixedAffix?,
// archetype?, iconV?, fallbackEmoji? }]. Loaded once at boot; the single source of truth (clients
// never mutate optimistically — every edit round-trips through here).
let store = [];

const clampInt = (v, lo, hi) => { const n = Math.floor(Number(v)); return !Number.isFinite(n) ? lo : n < lo ? lo : n > hi ? hi : n; };

// SEC-XSS (defense in depth, layer 2 of 3): a custom item's name is rendered by the client in the
// tooltip, the shop row, the Larder, the interact hint and the editor list. Those sinks now escape
// (public/js/escape.js), and the CSP no longer allows inline script — but the name should never
// have been able to CARRY markup in the first place. This filter used to drop control characters
// only, so `< > " &` all sailed through; the profanity filter is no help either (namefilter.js's
// normalize() keeps a-z only, so `<img src=x onerror=…>` normalizes to `imgsrcxonerror` and reads
// clean). Strip the three characters that can open a tag or break out of an attribute. Apostrophes,
// ampersands and ordinary punctuation are LEFT ALONE — they can't form markup on their own (an
// `&lt;` entity decodes to text, never a tag) and names like "Rowan's Acorn" must stay usable.
const stripMarkup = (s) => s.replace(/[<>"]/g, '');

function sanitizeName(name, fallback) {
  const s = stripMarkup(Array.from(String(name == null ? '' : name))
    .filter((ch) => { const c = ch.codePointAt(0); return c >= 32 && c !== 127; })
    .join('')).replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  return s || fallback;
}

// A single-grapheme fallback emoji shown where the PNG icon would render (WP-3E). Restricted to
// NON-ASCII code points (emoji only) so the field can never carry an HTML metacharacter into the
// inventory render — defense in depth on top of render-time escaping. Empty → no fallback.
function sanitizeEmoji(raw) {
  const pts = Array.from(String(raw == null ? '' : raw)).filter((ch) => ch.codePointAt(0) > 0x7f).slice(0, 4);
  return pts.join('') || undefined;
}

// Clean + BOUND one item def into a canonical, balance-safe def (WITHOUT the id). `forceSlot` pins
// the slot on an OVERRIDE (a shadow can't change a built-in's slot); `prevIconV` carries the
// server-managed icon version + fallback across a stat edit (the icon is set only by the 'icon'
// action). This is the trust boundary — it CLAMPS, it doesn't advise (WP-2).
function sanitizeItemDef(rawDef, id, { forceSlot, prev } = {}) {
  const raw = rawDef && typeof rawDef === 'object' ? rawDef : {};
  const slot = forceSlot || (SLOTS.includes(raw.slot) ? raw.slot : 'weapon');
  const tier = clampInt(raw.tier, 1, TOP_TIER); // tracks the live top rung (shared/items.js), never a literal
  const def = { slot, name: sanitizeName(raw.name, `Custom ${id}`), tier };
  const caps = customStatCaps(slot, tier);

  if (slot === 'weapon') {
    let spd = Number(raw.spd);
    if (!Number.isFinite(spd)) spd = 1.0;
    spd = Math.min(caps.spdMax ?? CUSTOM_SPD_MAX, Math.max(caps.spdMin ?? CUSTOM_SPD_MIN, spd));
    spd = Math.round(spd * 100) / 100;
    const dmgCeiling = Math.max(1, Math.floor((caps.dpsMax * BASE_SWING_SECS) / spd)); // DPS clamp → dmg ceiling
    let dmg = Math.floor(Number(raw.dmg));
    if (!Number.isFinite(dmg) || dmg < 1) dmg = 1;
    def.dmg = Math.min(dmg, dmgCeiling);
    def.spd = spd;
  } else if (slot === 'head' || slot === 'body') {
    def.hp = Math.min(caps.hpMax, Math.max(0, clampInt(raw.hp, 0, caps.hpMax)));
    def.def = Math.min(caps.defMax, Math.max(0, clampInt(raw.def, 0, caps.defMax)));
  }

  // WP-2: fixedAffix from the allowlist only — 'all' is BANNED on custom (its built-in high-tier
  // niche), so a T1 custom can't smuggle a triple-affix. Others roll from rarity like any gear.
  if (typeof raw.fixedAffix === 'string' && raw.fixedAffix !== 'all' && CUSTOM_AFFIX_KEYS.includes(raw.fixedAffix)) {
    def.fixedAffix = raw.fixedAffix;
  }
  // 3D worn mesh: reuse a built-in archetype for this slot (else applyGear falls through — safe).
  if (typeof raw.archetype === 'string' && ARCHETYPES[slot]?.includes(raw.archetype)) def.archetype = raw.archetype;
  // Icon: server-managed. iconV/fallbackEmoji carry across a stat edit; the 'icon' action bumps iconV.
  const iconV = clampInt(prev?.iconV ?? raw.iconV, 0, 1_000_000_000);
  if (iconV > 0) def.iconV = iconV;
  const emoji = sanitizeEmoji(raw.fallbackEmoji ?? prev?.fallbackEmoji);
  if (emoji) def.fallbackEmoji = emoji;
  return def;
}

// Re-sanitize an entire on-disk store into canonical, bounded entries. Drops malformed / duplicate
// ids; re-clamps every def; caps the store. An OVERRIDE (id === a built-in) is pinned to the
// built-in's slot; a NEW id keeps its own slot.
function sanitizeStore(raw) {
  const clean = [];
  const seen = new Set();
  for (const e of Array.isArray(raw) ? raw : []) {
    if (!e || typeof e.id !== 'string' || !e.id || seen.has(e.id)) continue;
    seen.add(e.id);
    const forceSlot = isBuiltinBase(e.id) ? builtinBaseDef(e.id).slot : undefined;
    clean.push({ id: e.id, ...sanitizeItemDef(e, e.id, { forceSlot, prev: e }) });
    if (clean.length >= MAX_CUSTOM_ITEMS) break;
  }
  return clean;
}

// Lowest free NEW custom id (custom-<n>), skipping built-in keys + existing store ids. Fills gaps.
function allocId() {
  const used = new Set(store.map((e) => e.id));
  let n = 1;
  while (used.has(`custom-${n}`) || isBuiltinBase(`custom-${n}`)) n++;
  return `custom-${n}`;
}

export function getCustomItems() {
  return store;
}

// PERF-2: the served form of the store, memoized + content-ETag'd. See palette.js's
// getCustomMaterialsJson for the full rationale — GET /shared/items-custom.json used to
// JSON.stringify the whole store on every unauthenticated request. Invalidated at boot
// (loadItems) and after every owner edit (persistAndBroadcast), nowhere else.
let jsonMemo = null;
function invalidateJson() { jsonMemo = null; }
export function getCustomItemsJson() {
  if (!jsonMemo) {
    const json = JSON.stringify(store);
    jsonMemo = { json, etag: contentEtag(json) };
  }
  return jsonMemo;
}

// Load + sanitize the on-disk store and merge it over the built-in BASES in this process. Called
// once from index.js at boot — CRITICALLY BEFORE persistence.load() (HZ-Persist), so any custom base
// a character holds is already in BASES before the first cleanItem/sanitizeChar runs.
export function loadItems() {
  store = sanitizeStore(loadCustomItems());
  invalidateJson();
  applyCustomItems(store);
  const n = store.length;
  if (n) console.log(`   Loaded ${n} custom item${n === 1 ? '' : 's'}`);
}

function persistAndBroadcast() {
  saveCustomItems(store);
  invalidateJson(); // PERF-2: the served JSON is memoized — this is the ONE event that can stale it
  applyCustomItems(store); // keep this process's BASES merge in lockstep with the store
  broadcastAll({ t: 'itemsupdated', items: store }); // live clients re-merge + refresh inventory/hotbar
}

// Is a custom-NEW base id currently held by ANY character (live or offline)? Scans every character's
// inventory, stash, and equipped slots — the item analog of palette's zone scan. Returns the holder's
// name, or null. Only NEW ids need this guard (deleting an OVERRIDE just restores the built-in, which
// every holder still resolves); a NEW id vanishing from BASES would re-arm cleanItem's silent drop.
function referencedBy(id) {
  for (const c of allCharacters()) {
    if (!c) continue;
    for (const arr of [c.inv, c.stash, c.hollowBack]) { // THE HOLLOW: the back shelf holds items too
      if (Array.isArray(arr)) for (const it of arr) if (it && it.b === id) return c.name || 'a squirrel';
    }
    if (c.equip && typeof c.equip === 'object') {
      for (const slot of SLOTS) if (c.equip[slot] && c.equip[slot].b === id) return c.name || 'a squirrel';
    }
  }
  return null;
}

function reply(sock, ok, reason) {
  send(sock, { t: 'items', ok, reason: reason || undefined, items: store });
}

// Owner-gated create / override / update / delete / icon for a custom item. The sanitized store is
// the single source of truth (clients never mutate optimistically). Returns after replying to the
// owner + broadcasting on success.
export function handleItemEdit(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !p.isOwner) { reply(sock, false, 'Not authorized to edit items.'); return; }
  const action = String(msg.action || '');

  if (action === 'icon') { handleIconUpload(p, sock, msg); return; }

  if (action === 'create') {
    if (store.length >= MAX_CUSTOM_ITEMS) { reply(sock, false, `Reached the ${MAX_CUSTOM_ITEMS}-item limit.`); return; }
    const nameCheck = checkName((msg.def && msg.def.name) || '');
    if (!nameCheck.ok) { reply(sock, false, nameCheck.reason || 'Please pick a friendlier name.'); return; }
    const id = allocId();
    store.push({ id, ...sanitizeItemDef(msg.def, id) });
    store.sort((a, b) => a.id.localeCompare(b.id));
    persistAndBroadcast();
    reply(sock, true);
    return;
  }

  if (action === 'override') {
    // Shadow a built-in id with a custom def (seeded from the built-in, edited by the owner). The
    // slot is pinned to the built-in's — an override can't change what slot the id equips into.
    const id = String(msg.id || '');
    if (!isBuiltinBase(id)) { reply(sock, false, 'Override targets a built-in item id.'); return; }
    if (!SLOTS.includes(builtinBaseDef(id).slot)) { reply(sock, false, 'Only weapons, head, body and charms can be overridden.'); return; }
    if (!store.some((e) => e.id === id) && store.length >= MAX_CUSTOM_ITEMS) { reply(sock, false, `Reached the ${MAX_CUSTOM_ITEMS}-item limit.`); return; }
    const nameCheck = checkName((msg.def && msg.def.name) || builtinBaseDef(id).name);
    if (!nameCheck.ok) { reply(sock, false, nameCheck.reason || 'Please pick a friendlier name.'); return; }
    const prev = store.find((e) => e.id === id);
    const clean = sanitizeItemDef(msg.def || builtinBaseDef(id), id, { forceSlot: builtinBaseDef(id).slot, prev });
    store = store.filter((e) => e.id !== id).concat([{ id, ...clean }]);
    store.sort((a, b) => a.id.localeCompare(b.id));
    persistAndBroadcast();
    reply(sock, true);
    return;
  }

  // update / delete target an existing custom store entry.
  const id = String(msg.id || '');
  const entry = store.find((e) => e.id === id);
  if (!entry) { reply(sock, false, 'No such custom item.'); return; }

  if (action === 'update') {
    const nameCheck = checkName((msg.def && msg.def.name) || entry.name);
    if (!nameCheck.ok) { reply(sock, false, nameCheck.reason || 'Please pick a friendlier name.'); return; }
    const forceSlot = isBuiltinBase(id) ? builtinBaseDef(id).slot : undefined;
    const clean = sanitizeItemDef(msg.def || entry, id, { forceSlot, prev: entry });
    store = store.map((e) => (e.id === id ? { id, ...clean } : e));
    persistAndBroadcast();
    reply(sock, true);
    return;
  }

  if (action === 'delete') {
    // A NEW id vanishing from BASES re-arms cleanItem's silent drop for every holder → refuse while
    // held. An OVERRIDE just restores the built-in (every holder still resolves), so it deletes freely.
    if (!isBuiltinBase(id)) {
      const held = referencedBy(id);
      if (held) { reply(sock, false, `Can't delete — ${held} is still carrying it. It must be removed from every inventory first.`); return; }
    }
    store = store.filter((e) => e.id !== id);
    deleteItemIcon(id); // drop the served PNG too (no-op if none)
    persistAndBroadcast();
    reply(sock, true);
    return;
  }

  reply(sock, false, 'Unknown item action.');
}

// WP-3: owner-gated PNG flavor-icon upload. Trust BYTES, never Content-Type/filename. The def must
// already exist (create the item first, then give it an icon). base64 → Buffer → validateIconPng
// (64KB cap → magic bytes → IHDR ≤256² → chunk-strip + no-bytes-after-IEND → SVG banned) → store the
// STRIPPED bytes as a served file (never base64-in-JSON) → bump iconV for cache-busting.
function handleIconUpload(p, sock, msg) {
  const now = Date.now();
  if (now - (lastIconUploadAt.get(p.id) || 0) < ICON_UPLOAD_MIN_INTERVAL_MS) { reply(sock, false, 'Slow down — one icon at a time.'); return; }

  const id = String(msg.id || '');
  const entry = store.find((e) => e.id === id);
  if (!entry) { reply(sock, false, 'Create the item first, then add its icon.'); return; }

  let buf = null;
  try { buf = Buffer.from(String(msg.png || ''), 'base64'); } catch { buf = null; }
  const result = validateIconPng(buf);
  if (!result.ok) { reply(sock, false, result.reason || 'That PNG was rejected.'); return; }

  if (!saveItemIcon(id, result.bytes)) { reply(sock, false, 'Could not store that icon.'); return; }
  lastIconUploadAt.set(p.id, now);
  entry.iconV = (Number(entry.iconV) || 0) + 1; // cache-bust: /shared/itemicons/<id>.png?v=<iconV>
  persistAndBroadcast();
  reply(sock, true);
}

// Exposed for tests: the sanitizer / clamp / id allocation / reference scan without a live socket.
export const _internal = {
  sanitizeStore, sanitizeItemDef, sanitizeEmoji, sanitizeName, allocId, referencedBy,
  ARCHETYPES, MAX_CUSTOM_ITEMS, _setStore: (s) => { store = s; invalidateJson(); },
};
