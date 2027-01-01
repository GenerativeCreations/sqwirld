// Character persistence: name + passphrase accounts stored as one JSON file
// with atomic writes. On Railway, mount a volume and set DATA_DIR to its path
// (e.g. /data) so squirrels survive deploys.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { BASES, maxStack, isBuiltinBase, isLarderMaterial, clampBagSlots, BAG_SLOTS_DEFAULT, TOP_TIER } from '../shared/items.js'; // B1: validate loaded item data
import { hollowLength, HOLLOW_SLOTS_BASE, HOLLOW_BACK_CEIL } from '../shared/hollow.js'; // THE HOLLOW: the stash's size rule (never truncates what is stored)
import { mintGuestName } from '../shared/guestnames.js'; // GUEST PLAY: the word lists + "FirstSecond[N]" rule, shared with the client
import { CHEEK_REST } from '../shared/cheekcargo.js'; // the resting cheeks: an absent `cheeks` field defaults to it
import { tuftsOf } from '../shared/facegeom.js';
import { TREEFORM_UNLOCK, deriveLookForm } from './treeform.js'; // THE TREE CALLING: the unlock key and the ONE writer of look.form (a leaf; no cycle)
import { checkName } from './namefilter.js'; // SAVE THIS SQWIRL: claimGuest runs the SAME moderation + reserved-prefix gate a registration runs (namefilter.js imports nothing, so there is no cycle)
import { invalidateLiveLevelIdsCache } from './livelevels.js'; // level-draft writers below must
// bust livelevels.js's per-request id cache — it has no TTL, so this is the only thing that does.
import { OFFICIAL_WORLD } from './world.js';

const scryptAsync = promisify(crypto.scrypt);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// DATA_DIR wins; otherwise auto-use Railway's attached-volume mount path (Railway
// injects RAILWAY_VOLUME_MOUNT_PATH automatically), else local ./data for dev.
export const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'characters.json');

const characters = new Map(); // lowercase name -> record
let dirty = false;
// Names currently mid-create (lowercased). A create RESERVES its key here synchronously —
// before the first await — so two concurrent creates for the same fresh name can't both pass
// the existence check, both hash, and both write, silently clobbering the first (M2/A5).
const creating = new Set();

// Are we on a hosting platform but writing to the ephemeral container FS? That data is WIPED on
// every redeploy — the #1 way to lose live characters. Detection is deliberately identical to the
// A4 fail-fast condition below and to /healthz's `ephemeral` flag, so all three agree exactly.
function platformStatus() {
  const onPlatform = process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID
    || process.env.RENDER || process.env.FLY_APP_NAME;
  const persistent = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH;
  return { onPlatform: !!onPlatform, persistent: !!persistent };
}
export function isEphemeral() {
  const { onPlatform, persistent } = platformStatus();
  return onPlatform && !persistent;
}

// Loud warning + fail-fast if we're on a platform with no persistent volume (M5/A4). A single
// volume-detached deploy would otherwise run silently on throwaway disk and wipe everyone on the
// next redeploy. Local dev (onPlatform false) and the test suite (DATA_DIR set) never trip this.
function warnIfEphemeral() {
  const { onPlatform, persistent } = platformStatus();
  if (onPlatform && !persistent) {
    console.warn('   ⚠️  No persistent volume detected on a hosting platform — character data');
    console.warn('       lives on the ephemeral container filesystem and will be WIPED on the');
    console.warn('       next deploy. Fix: attach a Railway Volume to this service (it auto-sets');
    console.warn('       RAILWAY_VOLUME_MOUNT_PATH), or set DATA_DIR to a mounted path.');
    // Fail fast so a misconfigured deploy is visible instead of silently destructive. The escape
    // hatch is explicit: ALLOW_EPHEMERAL=1 (e.g. a deliberate throwaway scratch shard).
    if (process.env.ALLOW_EPHEMERAL !== '1') {
      console.error('   ✖ Refusing to start on an ephemeral volume — set ALLOW_EPHEMERAL=1 to override.');
      process.exit(1);
    }
    console.warn('   (ALLOW_EPHEMERAL=1 set — starting anyway; character data is NOT durable.)');
  } else {
    console.log(`   Character store: ${DATA_DIR}${persistent ? ' (persistent)' : ' (local dev)'}`);
  }
}

// A8 (pairs with A4): prove DATA_DIR is actually writable at boot. The non-root Docker USER can
// lose write access to a root-owned volume mount — character-data death that otherwise surfaces
// only at the first 20s save. Also catches a read-only mount or a full disk. Fail fast on the
// same terms as the A4 ephemeral guard (unless ALLOW_EPHEMERAL=1).
function probeWritable() {
  const probe = path.join(DATA_DIR, '.probe');
  try {
    fs.writeFileSync(probe, String(Date.now()));
    fs.unlinkSync(probe);
  } catch (err) {
    console.error(`   ✖ DATA_DIR is not writable: ${DATA_DIR}`);
    console.error(`     ${err.message}`);
    console.error('     Likely: a volume mounted root-owned while the process runs as non-root,');
    console.error('     a read-only mount, or a full disk. Fix the mount/permissions.');
    if (process.env.ALLOW_EPHEMERAL !== '1') {
      console.error('   ✖ Refusing to start with an unwritable DATA_DIR — set ALLOW_EPHEMERAL=1 to override.');
      process.exit(1);
    }
    console.warn('   (ALLOW_EPHEMERAL=1 set — continuing, but every save will fail.)');
  }
}

export function load() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  probeWritable(); // A8: catch an unwritable volume at boot, not at the first save
  warnIfEphemeral();
  // Prefer the live file; if it's missing or corrupt, fall back to the last
  // good backup so a bad write never wipes everyone.
  for (const src of [FILE, FILE + '.bak']) {
    try {
      const raw = JSON.parse(fs.readFileSync(src, 'utf8'));
      // B1: validate on load — and 1D: validate the SAVE HALF ONLY. This is the boundary being
      // exercised for real rather than merely declared: sanitizeChar clamps, defaults and prunes
      // gameplay fields, and if it needed a credential to do so the split would be a fiction.
      // It does not. Every record on every boot goes through split → sanitize → merge, so the
      // partition cannot rot silently.
      for (const rec of raw) {
        const { credentials, save } = splitRecord(rec);
        characters.set(rec.name.toLowerCase(), mergeRecord(credentials, sanitizeChar(save)));
      }
      console.log(`   Loaded ${characters.size} squirrels from ${src}`);
      return;
    } catch { /* try the next source */ }
  }
  console.log(`   Fresh world — no character file yet (${FILE})`);
}

// B2 (M3): durably write `text` to `file`. renameSync is atomic, but without fsync the tmp file's
// data blocks and the directory entry can still be unflushed after a power loss — leaving a
// truncated file the .bak fallback then can't cover if it's unflushed too. So: fsync the tmp fd
// BEFORE the rename, keep a .bak of the prior good file, rename, then fsync the directory so the
// rename itself is durable. The dir fsync is best-effort (unsupported on some platforms/FS).
function atomicWrite(file, text, keepBak = true) {
  const tmp = file + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd); // flush the tmp data blocks before we swap it in
  } finally {
    fs.closeSync(fd);
  }
  if (keepBak && fs.existsSync(file)) {
    try { fs.copyFileSync(file, file + '.bak'); } catch { /* best-effort backup */ }
  }
  fs.renameSync(tmp, file);
  try {
    const dfd = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); } // make the rename durable
  } catch { /* directory fsync unsupported here — best-effort */ }
}

// ---------------------------------------------------------------------------
// PERF-3: the character flush, sync + async
// ---------------------------------------------------------------------------
//
// THE PROBLEM. saveAll() stringifies + fsyncs + .bak-copies the WHOLE store, and index.js's 20 s
// loop marks the store dirty whenever ANYONE is online — so the entire cost is paid every 20 s,
// forever, and it grows with the number of accounts EVER created (the map is never pruned).
// Measured as the largest EVENT-LOOP GAP (what the 20 Hz tick actually feels), local NVMe, real
// record shape — a Railway network volume is 2-5× worse because the fsync costs far more there:
//   accounts    store     sync stall  →  async stall
//    1,000      1.1 MB      ~16 ms    →    ~4 ms
//    5,000      5.7 MB      ~33 ms    →   ~19 ms
//   20,000     23.0 MB     ~110 ms    →   ~64 ms
// At 5k accounts — one successful newsletter — that is a 100 %+ tick-budget overrun every 20 s
// (1-2 dropped ticks and a visible hitch) turned into a fraction of one tick.
//
// THE FIX. saveAllAsync() moves the expensive half — the tmp write and its fsync, which is what
// actually dominates on a network volume — onto the libuv threadpool. Everything the durability
// guarantee depends on is preserved:
//   • still tmp → fsync → .bak → rename → dir fsync, in that exact order;
//   • still "re-mark dirty on failure", so a failed write is retried, never dropped;
//   • the COMMIT (the supersede check, the rename and the dir fsync) runs in ONE uninterrupted
//     SYNCHRONOUS block. That is what makes overlap safe rather than merely unlikely: JS is
//     single-threaded, so no timer, no SIGTERM handler and no other save can run between the check
//     and the rename. A rename dispatched to the threadpool COULD have raced a concurrent
//     renameSync from the shutdown path and landed stale data on top of fresh; this cannot.
//
// What is NOT fixed here: JSON.stringify is synchronous and IS the entire residual stall (~64 ms of
// the 20k figure). Removing it needs a per-record on-disk format, which would simultaneously break
// load(), exportAll(), dailyBackup() and scripts/restore-export.mjs — deliberately out of scope for
// a hardening pass. Account pruning is likewise NOT done: evicting by lastSeen means deleting real
// players' data, which is a product decision, not a perf one.

// Monotonic write counter for characters.json. Bumped by the SYNC saveAll() (the shutdown/manual
// path) so an async save that was already in flight can detect it has been superseded and stand
// down instead of committing older bytes over newer ones.
let saveSeq = 0;
let asyncSaveRunning = false; // write-in-flight guard: at most one async save at a time
const ASYNC_TMP = FILE + '.atmp'; // a DISTINCT tmp path from atomicWrite's `${file}.tmp`, so the
// sync and async writers can never share (and clobber) a temp file even when they overlap.

// The synchronous flush. Unchanged semantics — this is what the SIGTERM handler in index.js calls
// (it must complete before process.exit fires inside the grace window) and what game.js's manual
// /save uses. Kept sync deliberately: a shutdown flush that returns a promise nobody awaits is a
// data-loss bug waiting to happen.
export function saveAll() {
  if (!dirty) return;
  dirty = false;
  saveSeq++; // supersede any async save currently in flight
  try {
    atomicWrite(FILE, JSON.stringify([...characters.values()]));
  } catch (err) {
    dirty = true; // failed — retry on the next flush rather than dropping the data
    console.error(`   ⚠️  Failed to save characters: ${err.message}`);
  }
}

// The non-blocking flush used by index.js's 20 s autosave loop. Returns a promise so tests can
// await it; callers in the game loop deliberately do not.
export async function saveAllAsync() {
  if (!dirty) return false;
  // Write-in-flight guard. Returning with `dirty` LEFT SET is the point: the next 20 s tick simply
  // tries again, so a slow volume degrades into fewer, later saves rather than a pile-up of
  // overlapping writers.
  if (asyncSaveRunning) return false;
  asyncSaveRunning = true;
  dirty = false;
  const mySeq = saveSeq;
  // Snapshot synchronously: this string is a point-in-time image of the store, so any mutation
  // that lands while we're writing re-marks dirty and rides the NEXT flush. Nothing can tear.
  const text = JSON.stringify([...characters.values()]);
  try {
    // (1) tmp file: write + fsync the data blocks before it is swapped in. Async — this is the
    //     part that used to stall the tick, and on a network volume the fsync dominates it.
    const fh = await fs.promises.open(ASYNC_TMP, 'w');
    try {
      await fh.writeFile(text);
      await fh.sync();
    } finally {
      await fh.close();
    }
    // (2) keep a .bak of the prior good file (best-effort, exactly like the sync path).
    try { await fs.promises.copyFile(FILE, FILE + '.bak'); } catch { /* no prior file yet */ }
    // (3) COMMIT — one synchronous, uninterruptible block. If a sync saveAll() ran at any point
    //     since (1) began, its bytes are newer than ours: drop the tmp and leave `dirty` alone
    //     (that write already covered this data, or set dirty itself on failure).
    if (saveSeq !== mySeq) {
      try { fs.unlinkSync(ASYNC_TMP); } catch { /* already gone */ }
      return false;
    }
    fs.renameSync(ASYNC_TMP, FILE);
    try {
      const dfd = fs.openSync(path.dirname(FILE), 'r');
      try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); } // make the rename durable
    } catch { /* directory fsync unsupported here — best-effort */ }
    return true;
  } catch (err) {
    dirty = true; // failed — retry on the next flush rather than dropping the data
    console.error(`   ⚠️  Failed to save characters: ${err.message}`);
    try { fs.unlinkSync(ASYNC_TMP); } catch { /* nothing to clean */ }
    return false;
  } finally {
    asyncSaveRunning = false;
  }
}

export function markDirty() {
  dirty = true;
}

// Test/ops introspection for the save path (test/persistsave.mjs's durability + overlap checks).
export function saveState() {
  return { dirty, saveSeq, asyncSaveRunning };
}

// ---------------------------------------------------------------------------
// World state (non-character): player carvings on the Great Oak + the Acorn
// Shrine's world-goal progress. One small JSON file with the same atomic-write
// + .bak safety as characters.json.
// ---------------------------------------------------------------------------
const WORLD_FILE = path.join(DATA_DIR, 'drey.json');
const MAX_CARVINGS = 24;
let world = { carvings: [], shrine: null };
let worldDirty = false;

export function loadWorld() {
  for (const src of [WORLD_FILE, WORLD_FILE + '.bak']) {
    try {
      const raw = JSON.parse(fs.readFileSync(src, 'utf8'));
      world = { carvings: [], shrine: null, ...raw };
      console.log(`   Loaded world state from ${src} (${world.carvings.length} carvings)`);
      return;
    } catch { /* try the next source */ }
  }
}

export function getWorld() {
  return world;
}

export function markWorldDirty() {
  worldDirty = true;
}

export function saveWorld() {
  if (!worldDirty) return;
  worldDirty = false;
  try {
    atomicWrite(WORLD_FILE, JSON.stringify(world)); // B2: fsync-durable
  } catch (err) {
    worldDirty = true;
    console.error(`   ⚠️  Failed to save world state: ${err.message}`);
  }
}

// WP-E: global custom-materials store. One small JSON file ({floor:[],struct:[]}) with the same
// atomic-write + .bak safety as the world state. It is the volume-is-truth source (like level
// drafts) for the owner's palette additions; the built-in materials stay hardcoded in
// shared/materials.js and this file is merged OVER them at load on both server and client.
const MATERIALS_FILE = path.join(DATA_DIR, 'materials.json');

export function loadCustomMaterials() {
  for (const src of [MATERIALS_FILE, MATERIALS_FILE + '.bak']) {
    try {
      const raw = JSON.parse(fs.readFileSync(src, 'utf8'));
      return { floor: Array.isArray(raw.floor) ? raw.floor : [], struct: Array.isArray(raw.struct) ? raw.struct : [] };
    } catch { /* try the next source, else return empty */ }
  }
  return { floor: [], struct: [] };
}

export function saveCustomMaterials(store) {
  const text = JSON.stringify({ floor: store.floor || [], struct: store.struct || [] });
  atomicWrite(MATERIALS_FILE, text); // B2: fsync-durable, same tmp->rename + .bak pattern
}

// WP-3: global custom-OBJECT store — the custom-materials twin, carrying assetspec payloads
// instead of hex colors. One small JSON file ([{id,key,name,spec}]) with the same atomic-write +
// .bak safety. Volume-is-truth for the owner's saved objects; merged into the live object store on
// both server and client and broadcast on edit. Named objects are cosmetic props (buildSpecMesh),
// so — like materials — a stale client lacking a just-added id degrades to nothing rendered, never a
// collision disagreement.
const ASSETS_FILE = path.join(DATA_DIR, 'assets.json');

export function loadCustomAssets() {
  for (const src of [ASSETS_FILE, ASSETS_FILE + '.bak']) {
    try {
      const raw = JSON.parse(fs.readFileSync(src, 'utf8'));
      if (Array.isArray(raw)) return raw;
      if (raw && Array.isArray(raw.assets)) return raw.assets; // tolerate an {assets:[…]} wrapper
    } catch { /* try the next source, else return empty */ }
  }
  return [];
}

export function saveCustomAssets(list) {
  const text = JSON.stringify({ assets: Array.isArray(list) ? list : [] });
  atomicWrite(ASSETS_FILE, text); // B2: fsync-durable, same tmp->rename + .bak pattern
}

// WP-1: global custom-ITEM store — the custom-materials/assets twin, carrying item DEFS ({id,slot,
// name,tier,dmg/spd/hp/def,archetype,iconV,…}) merged OVER the built-in BASES on both sides. One
// small JSON file with the same atomic-write + .bak safety. Volume-is-truth for the owner's authored
// items; loaded at boot BEFORE characters (HZ-Persist — cleanItem drops an unknown base) and
// broadcast on edit. A stale client lacking a just-added id degrades to ❓ + a fallback mesh.
const ITEMS_FILE = path.join(DATA_DIR, 'items.json');

export function loadCustomItems() {
  for (const src of [ITEMS_FILE, ITEMS_FILE + '.bak']) {
    try {
      const raw = JSON.parse(fs.readFileSync(src, 'utf8'));
      if (Array.isArray(raw)) return raw;
      if (raw && Array.isArray(raw.items)) return raw.items; // the {items:[…]} wrapper we write
    } catch { /* try the next source, else return empty */ }
  }
  return [];
}

export function saveCustomItems(list) {
  const text = JSON.stringify({ items: Array.isArray(list) ? list : [] });
  atomicWrite(ITEMS_FILE, text); // B2: fsync-durable, same tmp->rename + .bak pattern
}

// P12-1: the custom-QUEST store — the items-store twin, carrying quest DEFS (authored quests AND
// overrides of code-defined ones, resolved store-over-code by quests.js questDef). Same atomic-write
// + .bak safety, loaded at boot BEFORE characters (a character record can carry an active custom
// quest id). Its one shape difference from every sibling: a `tombstones` array of retired `cq-<n>`
// NUMBERS. Quest ids are recorded in `char.quests.done` forever, so a recycled id would read as
// "already completed" to every veteran — see server/quests-store.js's header §2. The tombstones ride
// the same file because they are only meaningful next to the ids they retire.
const QUESTS_FILE = path.join(DATA_DIR, 'customquests.json');

export function loadCustomQuests() {
  for (const src of [QUESTS_FILE, QUESTS_FILE + '.bak']) {
    try {
      const raw = JSON.parse(fs.readFileSync(src, 'utf8'));
      if (Array.isArray(raw)) return { quests: raw, tombstones: [] };
      if (raw && Array.isArray(raw.quests)) return { quests: raw.quests, tombstones: Array.isArray(raw.tombstones) ? raw.tombstones : [] };
    } catch { /* try the next source, else return empty */ }
  }
  return { quests: [], tombstones: [] };
}

export function saveCustomQuests(list, tombstones) {
  const text = JSON.stringify({ quests: Array.isArray(list) ? list : [], tombstones: Array.isArray(tombstones) ? tombstones : [] });
  atomicWrite(QUESTS_FILE, text); // B2: fsync-durable, same tmp->rename + .bak pattern
}

// WP-3: the served PNG flavor-icon store. Icons are INERT raster bytes (validated + chunk-stripped by
// server/pngvalidate.js before they reach here), stored one file per item id under
// DATA_DIR/itemicons/ and served same-origin (/shared/itemicons/<id>.png). Kept OUT of items.json
// (which is re-broadcast on every edit) so the live wire never carries ~88KB×N of base64 — the item
// def references the PNG by id + an `iconV` cache-buster, exactly the tModLoader/Minecraft data↔
// texture split. The id passed here is an already-sanitized store key, but iconPath still refuses
// anything that isn't the plain id shape so an odd/traversal id can never escape the icons dir.
const ICONS_DIR = path.join(DATA_DIR, 'itemicons');
const ICON_ID_RE = /^[A-Za-z0-9_-]{1,64}$/; // custom-<n> / built-in ids — no dots, slashes, separators

function iconPath(id) {
  if (typeof id !== 'string' || !ICON_ID_RE.test(id)) return null;
  const p = path.join(ICONS_DIR, `${id}.png`);
  if (path.dirname(p) !== ICONS_DIR) return null; // defense-in-depth: never escape the icons dir
  return p;
}

// Write validated PNG bytes for `id` (Buffer variant of atomicWrite). Returns true on success.
export function saveItemIcon(id, buf) {
  const p = iconPath(id);
  if (!p || !Buffer.isBuffer(buf)) return false;
  fs.mkdirSync(ICONS_DIR, { recursive: true });
  const tmp = p + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, buf); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, p);
  return true;
}

export function deleteItemIcon(id) {
  const p = iconPath(id);
  if (!p) return;
  try { fs.unlinkSync(p); } catch { /* already gone */ }
}

// Resolve + read an icon for the served route. Returns the Buffer, or null for a bad id / missing
// file — path-sanitized (ICON_ID_RE + dirname check) so a hostile id can't read outside the dir.
export function readItemIcon(id) {
  const p = iconPath(id);
  if (!p) return null;
  try { return fs.readFileSync(p); } catch { return null; }
}

// PERF-1: the same sanitized resolution WITHOUT reading the file, so the HTTP route can hand the
// path to httpassets.serveAsset (async read + memoized body + a 304 on the repeat visit) instead of
// doing a synchronous readFileSync on the tick's thread for every icon request. Returns null for a
// bad id — the caller 404s, exactly as it did when readItemIcon returned null.
export function itemIconPath(id) {
  return iconPath(id);
}

// Level-editor drafts: written by the owner from the in-game editor to the volume so
// the edit persists + previews live. The committed shared/levels/<zone>.json (via git)
// remains the canonical, CI-tested source; this is the staging draft. Same atomic
// tmp->rename + .bak pattern as the world save.
const LEVELS_DRAFT_DIR = path.join(DATA_DIR, 'levels');

// LP3: history + rollback. Every draft write snapshots the file it's ABOUT to replace into
// history/<zone>/ before overwriting, then prunes to the newest 20 non-pinned snapshots —
// pinned ones (filename carries `__pin-<label>`) are exempt (the /levelpin checkpoint
// discipline). This lives inside saveLevel/deleteLevelDraft so every caller (save, restore,
// revert, new-map, link-portal) gets history capture for free, with no special-casing.
const LEVEL_HISTORY_KEEP = 20;
const LEVEL_PIN_KEEP = 12; // pruneLevelHistory (below) exempts __pin- files entirely, so without
                            // an independent cap here the pinned set would grow unbounded.
let levelHistorySeq = 0; // monotonic per-process tiebreaker: guarantees unique, orderable
                          // filenames even when two snapshots land in the same clock ms.
function levelHistoryDir(zoneId) { return path.join(LEVELS_DRAFT_DIR, 'history', zoneId); }
function safeToken(s) { return String(s || 'unknown').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'unknown'; }
// Pin labels keep hyphens (the plan's own examples are "pre-rework", "known-good") — only the
// editor-name token needs underscore-only sanitizing since it's split back out on '_'.
function safeLabelToken(s) { return String(s || 'pin').replace(/[^a-zA-Z0-9-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'pin'; }

function snapshotDraftToHistory(zoneId) {
  const file = path.join(LEVELS_DRAFT_DIR, `${zoneId}.json`);
  if (!fs.existsSync(file)) return; // nothing live yet — first save has no "current" to keep
  const dir = levelHistoryDir(zoneId);
  fs.mkdirSync(dir, { recursive: true });
  let by = 'unknown';
  try { by = JSON.parse(fs.readFileSync(file, 'utf8'))._meta?.by; } catch { /* keep default */ }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const seq = String(++levelHistorySeq).padStart(6, '0');
  try { fs.copyFileSync(file, path.join(dir, `${stamp}_${seq}_${safeToken(by)}.json`)); } catch { /* best-effort */ }
  pruneLevelHistory(zoneId);
}

function pruneLevelHistory(zoneId) {
  const dir = levelHistoryDir(zoneId);
  let files;
  try { files = fs.readdirSync(dir); } catch { return; }
  const plain = files.filter((f) => f.endsWith('.json') && !f.includes('__pin-')).sort(); // oldest first
  for (let i = 0; i < plain.length - LEVEL_HISTORY_KEEP; i++) {
    try { fs.unlinkSync(path.join(dir, plain[i])); } catch { /* best-effort */ }
  }
}

export function saveLevel(zoneId, levelText) {
  fs.mkdirSync(LEVELS_DRAFT_DIR, { recursive: true });
  snapshotDraftToHistory(zoneId);
  const file = path.join(LEVELS_DRAFT_DIR, `${zoneId}.json`);
  atomicWrite(file, levelText); // B2: fsync-durable, same tmp->rename + .bak pattern
  invalidateLiveLevelIdsCache(); // the draft set on disk just changed
}

// /levelrevert's primitive: snapshot the outgoing draft (same as any other write), then
// remove the draft entirely so the volume-first resolution (LP1) falls back to committed.
export function deleteLevelDraft(zoneId) {
  snapshotDraftToHistory(zoneId);
  const file = path.join(LEVELS_DRAFT_DIR, `${zoneId}.json`);
  for (const f of [file, file + '.bak', file + '.tmp']) {
    try { fs.unlinkSync(f); } catch { /* already gone / never existed */ }
  }
  invalidateLiveLevelIdsCache(); // the draft set on disk just changed
}

// /levelpin: copy the CURRENT live draft into history as a labeled checkpoint that survives
// the rolling-20 prune (Roblox's "save with notes" vs. autosave distinction, researched into
// the plan). Requires a live draft to exist — pin after at least one save.
export function pinLevel(zoneId, label, by) {
  const file = path.join(LEVELS_DRAFT_DIR, `${zoneId}.json`);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch { return { ok: false, reason: 'No live draft to pin yet. Save at least once first.' }; }
  const dir = levelHistoryDir(zoneId);
  fs.mkdirSync(dir, { recursive: true });
  const pinCount = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && f.includes('__pin-')).length;
  if (pinCount >= LEVEL_PIN_KEEP) {
    return { ok: false, reason: `Pin limit reached (${LEVEL_PIN_KEEP}). Remove a pin or reuse a label first.` };
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const seq = String(++levelHistorySeq).padStart(6, '0');
  const dest = path.join(dir, `${stamp}_${seq}_${safeToken(by)}__pin-${safeLabelToken(label)}.json`);
  try { fs.writeFileSync(dest, text); } catch (err) { return { ok: false, reason: `Pin failed: ${err.message}` }; }
  return { ok: true, file: path.basename(dest) };
}

// `<stamp>_<seq>_<by>[__pin-<label>].json` → { at, by, pinned, label }. `by` may itself
// contain sanitized underscores (spaces collapsed), so it's everything after the seq token.
function parseHistoryFilename(f) {
  const base = f.slice(0, -5); // strip .json
  const pinAt = base.indexOf('__pin-');
  const pinned = pinAt !== -1;
  const core = pinned ? base.slice(0, pinAt) : base;
  const label = pinned ? base.slice(pinAt + 6) : null;
  const parts = core.split('_');
  const stamp = parts[0] || '';
  const by = parts.length > 2 ? parts.slice(2).join('_') : 'unknown';
  const at = stamp.replace(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, '$1T$2:$3:$4.$5Z');
  return { file: f, at, by, pinned, label };
}

// Newest-first, 1-indexed (so /levelrestore <zone> <n> matches what /levelhistory prints).
export function listLevelHistory(zoneId) {
  const dir = levelHistoryDir(zoneId);
  let files;
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); }
  catch { return []; }
  files.sort().reverse(); // fixed-width stamp+seq prefix → lexicographic sort is chronological
  return files.map((f, i) => ({ index: i + 1, ...parseHistoryFilename(f) }));
}

export function levelHistoryEntry(zoneId, n) {
  return listLevelHistory(zoneId).find((e) => e.index === n) || null;
}

export function readLevelHistoryFile(zoneId, fileName) {
  try { return fs.readFileSync(path.join(levelHistoryDir(zoneId), fileName), 'utf8'); }
  catch { return null; }
}

// --- editor devs (multi-owner) + custom maps ---------------------------------
// devs.json: extra account names (beyond OWNER_NAME/OWNER_NAMES) allowed to edit.
const DEVS_FILE = path.join(DATA_DIR, 'devs.json');
export function loadDevs() {
  try { const a = JSON.parse(fs.readFileSync(DEVS_FILE, 'utf8')); return Array.isArray(a) ? a : []; } catch { return []; }
}
export function saveDevs(arr) {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(DEVS_FILE, JSON.stringify(arr, null, 2)); } catch { /* best-effort */ }
}
const FOUNDER_FILE = path.join(DATA_DIR, 'founder.json');
export function loadFounder() {
  try {
    const o = JSON.parse(fs.readFileSync(FOUNDER_FILE, 'utf8'));
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    if (!('founder' in o)) return null;
    return { founder: typeof o.founder === 'string' ? o.founder.toLowerCase() : null };
  } catch { return null; } // absent/corrupt → "not recorded yet", so game.js runs its migration
}
export function saveFounder(rec) {
  const founder = rec && typeof rec.founder === 'string' ? rec.founder.toLowerCase() : null;
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FOUNDER_FILE, JSON.stringify({ founder }, null, 2)); } catch { /* best-effort */ }
}
// bans.json (A7): moderation blocklist — { names: [lowercased], ips: [] }. Same shape/atomicity
// discipline as devs.json; a missing or corrupt file loads as an empty blocklist (fail-open on
// read is safe — the worst case is a ban not enforced, never a legit player locked out by junk).
const BANS_FILE = path.join(DATA_DIR, 'bans.json');
export function loadBans() {
  try {
    const b = JSON.parse(fs.readFileSync(BANS_FILE, 'utf8'));
    return { names: Array.isArray(b.names) ? b.names : [], ips: Array.isArray(b.ips) ? b.ips : [] };
  } catch { return { names: [], ips: [] }; }
}
export function saveBans(obj) {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(BANS_FILE, JSON.stringify({ names: obj.names || [], ips: obj.ips || [] }, null, 2)); } catch { /* best-effort */ }
}
// customzones.json: maps created in-editor [{id,name}], rebuilt into ZONE_DEFS at boot.
const CUSTOM_ZONES_FILE = path.join(DATA_DIR, 'customzones.json');
export function loadCustomZones() {
  try { const a = JSON.parse(fs.readFileSync(CUSTOM_ZONES_FILE, 'utf8')); return Array.isArray(a) ? a : []; } catch { return []; }
}
// In-memory cache of the same data — index.js reads this on EVERY HTTP request (to detect
// custom-zone level ids), so it must never touch disk once warm. Populated at boot (index.js
// calls this instead of loadCustomZones there) and self-heals lazily if ever called first; kept
// in sync by addCustomZone below, the sole mutation path — no TTL needed.
let customZonesCache = null;
export function getCustomZonesCached() {
  if (customZonesCache === null) customZonesCache = loadCustomZones();
  return customZonesCache;
}
export function addCustomZone(id, name) {
  const list = loadCustomZones().filter((z) => z.id !== id);
  list.push({ id, name });
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(CUSTOM_ZONES_FILE, JSON.stringify(list, null, 2)); } catch { /* best-effort */ }
  customZonesCache = list; // keep the cache in sync — this is the sole mutation path
  invalidateLiveLevelIdsCache(); // a new custom zone can add a new level id too
}

// EDITOR E2E F3: rename and remove an editor-made map in the manifest (the same write path as above).
function writeCustomZones(list) {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(CUSTOM_ZONES_FILE, JSON.stringify(list, null, 2)); } catch { /* best-effort */ }
  customZonesCache = list;
  invalidateLiveLevelIdsCache();
}
export function renameCustomZone(id, name) {
  writeCustomZones(loadCustomZones().map((z) => (z.id === id ? { id, name } : z)));
}
export function removeCustomZone(id) {
  writeCustomZones(loadCustomZones().filter((z) => z.id !== id));
}

// Append a carving, weathering away the oldest once the wall is full.
export function addCarving(by, text) {
  world.carvings.push({ by, text, at: Date.now() });
  while (world.carvings.length > MAX_CARVINGS) world.carvings.shift();
  worldDirty = true;
  return world.carvings;
}

// B5b (M7): versioned scrypt params so cost can rise WITHOUT locking out existing accounts.
// v1 = the legacy default (what every pre-B5b record used) — explicit here so we can reproduce a
// legacy hash to verify it (the derived key depends only on N/r/p/salt/keylen, not maxmem). v2 =
// a moderate ~4× bump (~150 ms, ~32 MiB). maxmem is MANDATORY for N ≥ 2^15 — Node's default 32 MiB
// is exceeded at v2 and scrypt would THROW 'Invalid scrypt params'. NOT N=2^17: it needs ~128 MiB
// and ~250-300 ms, which would WORSEN the H2 flood rather than help (AD-2).
const PARAMS = {
  1: { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024, saltBytes: 12 }, // legacy default
  2: { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024, saltBytes: 16 },
};
const CURRENT_PV = 2;

// Async scrypt so a login/create never blocks the event loop (which would stall
// the whole server's tick + every other player for the duration of the hash).
async function hashPass(pass, salt, pv = CURRENT_PV) {
  const { N, r, p, maxmem } = PARAMS[pv] || PARAMS[1];
  return (await scryptAsync(pass, salt, 32, { N, r, p, maxmem })).toString('hex');
}

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

// ---------------------------------------------------------------------------
// PHASE 1D — THE CREDENTIAL BOUNDARY
//
// A SQWIRLD character record is ONE JSON blob holding two unrelated things: an account (who you
// are, how you prove it) and a game save (what you own, where you stand). Shared login across
// official worlds means moving the first half to a central store and leaving the second per-world
// — and the difference between that being a week's work and a quarter's is entirely whether the
// code KNOWS which half it is touching before the day it has to move one of them.
//
// So this is a boundary, not a migration. The record stays one object in memory and one object in
// `characters.json` — nothing about the on-disk shape changes, no caller outside this module can
// tell the difference, and `p.char` is exactly what it always was. What changes is that every
// account-side read and write now goes through a named function, and the field list lives in one
// place instead of being spelled out at each of the nine sites that touch it.
//
// The partition is TOTAL and is asserted as such (test/persistsave.mjs): every key of every
// record belongs to exactly one half, so `mergeRecord(...splitRecord(rec))` reproduces the record
// exactly. That totality is the property shared login actually needs — it is what says the two
// halves CAN live in two stores.
//
// `name` is the one field on BOTH sides, and deliberately so: it is the account's identity (the
// login key, the thing a central store would index) and also the save's display name. A split
// that forced it to one side would either give the game save no name or give the account no way
// to be looked up.
// ---------------------------------------------------------------------------

// The account half. Anything not in this set is game save, by definition — a new gameplay field
// needs no thought here, which is the point. Two of these are secrets that must never leave the
// process (resumeHash, resetCodeHash — see exportAll); the rest are the login credential proper.
export const CREDENTIAL_FIELDS = Object.freeze([
  'name',                 // ALSO a save field — the account key and the display name are one string
  'salt', 'passHash', 'pv',
  'resumeHash',           // one-click "return to game" (hash only, never the token)
  'resetCodeHash', 'resetCodeExpiresAt', // owner-issued passphrase reset
]);
const CREDENTIAL_SET = new Set(CREDENTIAL_FIELDS);

// The subset of the account half that is a LIVE SECRET — rotated at every welcome, or minted per
// reset — and must never leave the process. Declared here, beside the field list it is a subset
// of, rather than being spelled out inline at the export site: when the credential half moves to
// a central store, "what may be exported" is part of the contract that moves with it.
// passHash + salt are deliberately NOT in this list: a restore needs them for login continuity.
export const CREDENTIAL_SECRETS = Object.freeze(['resumeHash', 'resetCodeHash']);

// Partition a merged record. Both halves are plain objects; `name` is copied to both.
export function splitRecord(rec) {
  const credentials = {};
  const save = {};
  for (const k of Object.keys(rec)) (CREDENTIAL_SET.has(k) ? credentials : save)[k] = rec[k];
  if ('name' in rec) save.name = rec.name;
  return { credentials, save };
}

// Reassemble. Credentials spread FIRST so a merged record keeps the key order a freshly created
// one has (name, salt, passHash, pv, …) — JSON.stringify is order-sensitive and characters.json
// gets read by humans.
//
// The trailing re-apply of `name` looks redundant today, because both halves carry the same string
// and nothing inside one process can make them disagree. It is here for the day they CAN: under
// shared login the credential half is authoritative and the save half is a per-world copy, so a
// stale or tampered name on a save must never be able to rename the account it merges into. One
// line now, versus a class of bug later that would present as identity theft.
export function mergeRecord(credentials, save) {
  return { ...credentials, ...save, ...('name' in credentials ? { name: credentials.name } : {}) };
}

// Read the account half of a live record. Callers that verify a passphrase go through this rather
// than reaching for `rec.passHash`, so the day the credential lives elsewhere there is one
// function to change instead of a grep.
function credentialsOf(rec) {
  return splitRecord(rec).credentials;
}

// Write the account half. `undefined` DELETES — the reset path has to remove resetCodeHash,
// resetCodeExpiresAt and resumeHash, and expressing that as part of the same patch is what keeps
// "a reset is one atomic credential change" true at the call site instead of five statements that
// a future edit can separate. Marks the store dirty, because every credential write must persist.
function writeCredentials(rec, patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (!CREDENTIAL_SET.has(k)) throw new Error(`writeCredentials: "${k}" is not a credential field`);
    if (v === undefined) delete rec[k];
    else rec[k] = v;
  }
  dirty = true;
  return rec;
}

// "Return to game": a rotating resume token lets the client rejoin with one
// click without storing the passphrase. Only the hash is persisted.
export function issueResumeToken(char) {
  const token = crypto.randomBytes(18).toString('hex');
  writeCredentials(char, { resumeHash: sha256(token) }); // 1D: account-half write
  return token;
}

export function authenticateResume(name, token) {
  const char = characters.get(String(name).toLowerCase());
  const cred = char ? credentialsOf(char) : null; // 1D: the check reads the account half only
  if (!cred || !cred.resumeHash || !token) {
    return { ok: false, reason: 'Your session expired. Log in with your password.' };
  }
  const given = sha256(String(token));
  if (given.length !== cred.resumeHash.length ||
      !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(cred.resumeHash))) {
    return { ok: false, reason: 'Your session expired. Log in with your password.' };
  }
  return { ok: true, char: sanitizeChar(migrateChar(char)), created: false }; // B1: validate the resumed record
}

// ---------------------------------------------------------------------------
// Passphrase reset (owner-issued, single-use, time-limited). The owner is the identity check
// (they know every player out-of-band); the code is just the pipe. Everything below mirrors the
// resumeToken pattern above — only the SHA-256 hash is ever persisted, the plaintext code is
// handed to the caller once and never stored or logged (HZ-A).
// ---------------------------------------------------------------------------

// The new-passphrase minimum — extracted from index.js's join handler so the create-account and
// reset paths share ONE source of truth. A reset is a brand-new credential, held to the same 8-char
// floor as a new account, never the grandfathered 3-char login minimum (HZ-E).
export const MIN_NEW_PASS = 8;
export const RESET_CODE_TTL_MS = 30 * 60_000; // 30 minutes

// Mint a reset code for `name`: a 6-char uppercase-hex code (same shape/rationale as issueClaimCode
// — typeable over chat), store only its SHA-256 hash + a 30-min expiry on the record, and return
// the plaintext ONCE to the caller (game.js's /resetpass handler). Re-issuing OVERWRITES any prior
// unused code (HZ-C: only one active code per account, so a "didn't get it, resend" can't leave two
// valid codes live). Returns null if the name doesn't exist. HZ-A: the returned plaintext must never
// be persisted or re-logged.
// SEC-1 layer 2: an INDEPENDENT owner-target guard, deliberately duplicated here rather than
// imported from game.js (which imports this module — a cycle) so the two layers can't be defeated
// by one bad edit. Everything it needs is on disk or in env, so it stays authoritative even if a
// future caller forgets the command-level gate: OWNER_NAMES/OWNER_NAME is the same env contract
// game.js parses, devs.json is the runtime-granted roster this module already owns, and
// founder.json is the explicit founder record (see saveFounder above).
const OWNER_NAMES_ENV = new Set((process.env.OWNER_NAMES || process.env.OWNER_NAME || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
// Anyone with editor/dev authority — env owners ∪ granted devs. These accounts must never be
// reset-targetable by a peer, because seizing one seizes the world.
function isPrivilegedAccount(name) {
  const n = String(name || '').toLowerCase();
  if (!n) return false;
  if (OWNER_NAMES_ENV.has(n)) return true;
  return loadDevs().some((d) => String(d).toLowerCase() === n);
}
// Who MAY reset a privileged account: env owners ∪ the recorded founder (game.js's isGrantOwner,
// recomputed from the same sources). Narrower than isPrivilegedAccount by design.
function isGrantAuthority(name) {
  const n = String(name || '').toLowerCase();
  if (!n) return false;
  if (OWNER_NAMES_ENV.has(n)) return true;
  const rec = loadFounder();
  return !!(rec && rec.founder && rec.founder === n);
}

export function issueResetCode(name, issuer) {
  const char = characters.get(String(name).toLowerCase());
  if (!char) return null;
  // SEC-1: a granted dev must NOT be able to mint a reset code for an owner (or another dev) —
  // consuming it rewrites their passHash and clears resumeHash, i.e. a full account takeover of
  // whoever holds the keys. Only an env owner / the founder may reset a privileged account.
  if (isPrivilegedAccount(char.name) && !isGrantAuthority(issuer)) return null;
  const code = crypto.randomBytes(3).toString('hex').toUpperCase(); // 6 hex chars
  const expiresAt = Date.now() + RESET_CODE_TTL_MS;
  writeCredentials(char, { resetCodeHash: sha256(code), resetCodeExpiresAt: expiresAt }); // 1D
  return { code, expiresAt };
}

// Consume a reset code (async — hashing is off-thread, same non-blocking discipline as
// authenticate). Verifies name + code + expiry constant-time (timingSafeEqual, same as verifyPass),
// then re-hashes the new passphrase at CURRENT_PV with a FRESH salt — never the old salt/pv (HZ-E:
// a reset is a new credential, not a migration). On success: clears the code (single-use, HZ-C) and
// resumeHash (kills auto-login on every device, HZ-D — forces a real re-login even if the old
// passphrase or a stale resume token had been compromised). Returns { ok:true, char } (the live
// record, so the caller can identity-match a connected session) or { ok:false, reason }.
export async function consumeResetCode(name, code, newPass) {
  const fail = { ok: false, reason: 'Invalid or expired reset code.' };
  const char = characters.get(String(name).toLowerCase());
  const cred = char ? credentialsOf(char) : null; // 1D: verify against the account half
  if (!cred || !cred.resetCodeHash || !cred.resetCodeExpiresAt) return fail;
  if (Date.now() >= cred.resetCodeExpiresAt) return fail;
  const given = sha256(String(code || ''));
  if (given.length !== cred.resetCodeHash.length ||
      !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(cred.resetCodeHash))) {
    return fail;
  }
  // Reached only with a VALID code, so a distinct too-short reason here leaks nothing about the
  // account (the client already guards this; server-side is the backstop). The index.js WS handler
  // collapses every failure to the flat wire reason regardless.
  if (String(newPass || '').length < MIN_NEW_PASS) {
    return { ok: false, reason: `Pick a password (${MIN_NEW_PASS}+ characters).` };
  }
  const salt = crypto.randomBytes(PARAMS[CURRENT_PV].saltBytes).toString('hex'); // fresh salt (HZ-E)
  // 1D: ONE atomic credential write. A reset is not four independent edits that happen to sit
  // together — it is a single new credential, and the three deletions are part of it (undefined
  // means delete). Expressing it as one patch is what stops a future edit separating them.
  writeCredentials(char, {
    passHash: await hashPass(newPass, salt, CURRENT_PV),
    salt,
    pv: CURRENT_PV,
    resetCodeHash: undefined,       // single-use (HZ-C)
    resetCodeExpiresAt: undefined,
    resumeHash: undefined,          // kill "return to game" auto-login everywhere (HZ-D)
  });
  return { ok: true, char };
}

export const DEFAULT_LOOK = { fur: 2, belly: 0, eyes: 0, eyeShape: 0, eyes2: 0, ears: 0, tufts: 0, tail: 0, patch: 0, chonk: 5, cheeks: CHEEK_REST };

export function sanitizeLook(look) {
  // def is the value for an absent/garbage field — 0 for the palette/style fields,
  // 5 (midpoint) for the chonk slider so it neutralizes by default, the resting cheeks for cheeks.
  const clamp = (v, max, def = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? (Math.min(max, Math.max(0, n)) | 0) : def;
  };
  return {
    fur: clamp(look?.fur, 17), // #49: 18 swatches (0..17) — mirrors FUR_COLORS.length in public/js/actors.js; grow both in lockstep

    belly: clamp(look?.belly, 3),
    eyes: clamp(look?.eyes, 11),        // EYE_COLORS in public/js/actors.js (0..3 are the old four, so old saves keep theirs)
    eyeShape: clamp(look?.eyeShape, 5), // EYE_STYLES in shared/facegeom.js; a look from before it is 0, the button eye
    eyes2: clamp(look?.eyes2, 12),      // the other eye: 0 = the same colour, else a colour's number + 1
    ears: clamp(look?.ears, 3),
    tufts: tuftsOf({ ears: clamp(look?.ears, 3), tufts: look?.tufts }), // ear tufts, on any shape; a look from before them keeps what it was drawn with
    tail: clamp(look?.tail, 5), // 6 styles (0..5) — 0 classic · 1 bushy · 2 skinny · 3 fluffy · 4 plume · 5 curved; mirrors TAIL_STYLES in public/js/actors.js. Out-of-range clamps to a valid style (an old/edited value degrades safely) — appearance is data carried on the EXISTING wire shape, so no PROTO bump, exactly as when 3/4 were added.
    patch: clamp(look?.patch, 2),
    chonk: clamp(look?.chonk, 10, 5),  // W6-C: body slider, 0 slim .. 10 chonky, 5 = neutral
    // CHEEK CARGO: no longer a slider — DERIVED from pack fullness and rewritten server-side
    // (server/loot.js refreshCheekCargo). It still passes through here because it is a persisted
    // look field like any other, and the clamp still has to hold: a hand-edited or forged value
    // must land in 0..10 for the geometry, and the first cargo refresh overwrites it regardless.
    cheeks: clamp(look?.cheeks, 10, CHEEK_REST),
  };
}

// B1 (M1): re-validate a character record on load/auth so a hand-edited, restored, or merged
// characters.json can't inject arbitrary items/acorns into authoritative play. Migration-safe:
// it only CLAMPS out-of-range values and DROPS invalid items — a valid record passes through
// with its values intact, and unknown-but-harmless fields (visited, muted, pv, …) are untouched.
const SAFE_MAX = 1_000_000_000; // generous non-negative integer ceiling for acorns/xp (corruption guard, not a gameplay cap)
const clampInt = (v, lo, hi) => { const n = Math.floor(Number(v) || 0); return n < lo ? lo : n > hi ? hi : n; };

// Bestiary (#10): `char.bestiary` is a per-enemy-type kill tally { type: count }, incremented in
// the same kill-credit path that awards XP/quest credit (server/game.js damageEnemy → creditBestiary).
// Same bounded-map discipline as `unlocks`/`muted` below: a generous per-type count ceiling and a
// roster-type cap so a hand-edited/corrupt record can't inject unbounded junk. The roster is ~30
// enemy types today — MAX_TYPES is deliberately loose headroom, not a gameplay limit.
export const BESTIARY_COUNT_CAP = 1_000_000; // display tally ceiling (corruption guard, not a cap you can reach in play)
const BESTIARY_MAX_TYPES = 200;
export function creditBestiary(char, type) {
  if (!char || typeof type !== 'string') return;
  if (!char.bestiary || typeof char.bestiary !== 'object' || Array.isArray(char.bestiary)) char.bestiary = {};
  // Respect the type cap: a brand-new type is only added while under the ceiling (an existing
  // type always increments). In practice the roster never approaches MAX_TYPES; this only bites a
  // corrupt map that already blew past it.
  if (char.bestiary[type] === undefined && Object.keys(char.bestiary).length >= BESTIARY_MAX_TYPES) return;
  char.bestiary[type] = Math.min((char.bestiary[type] || 0) + 1, BESTIARY_COUNT_CAP);
  dirty = true;
}

// Sanitize one inventory/stash slot value → a valid item (mutated in place) or null.
function cleanItem(it) {
  if (!it || typeof it !== 'object' || !BASES[it.b]) return null; // empty / unknown base → drop
  it.r = clampInt(it.r, 0, 4); // rarity index (RARITIES has 5 entries)
  const max = maxStack(it.b);
  if (max > 1) it.q = clampInt(it.q, 1, max);         // stackable → clamp qty
  else if (it.q !== undefined && it.q !== 1) it.q = 1; // stray qty on non-stackable gear → normalize
  return it;
}
// CHEEKS: `size` lets the bag (inv) resize to the character's bagSlots. A shrink (size < src.length)
// can only drop trailing slots — in practice size === bagSlots >= 20 and the stored inv already
// matches, so no live item is ever truncated (a forged low bagSlots is clamped up to 20 by
// clampBagSlots before this runs, and slots 20+ only exist once bagSlots was > 20).
// THE HOLLOW: the stash no longer rides the default. Its size comes from shared/hollow.js
// hollowLength, which is never below what is stored, so this function can never shrink it.
function toSlots(arr, size = 20) {
  const src = Array.isArray(arr) ? arr : [];
  const out = new Array(size).fill(null);
  for (let i = 0; i < size; i++) out[i] = cleanItem(src[i]);
  return out;
}

// LARDER: the material ledger's count ceiling — a corruption guard, not a gameplay cap (you can hold
// as many reagents as you like in normal play). Mirrors BESTIARY_COUNT_CAP's discipline.
const LARDER_COUNT_CAP = 1_000_000;
// Rebuild char.larder as a clean {baseId:count} map AND run the one-time material migration: sweep any
// slot:'material' reagent stacks still sitting in inv/stash (a pre-wave save, or gear returned to an
// old bag) into the ledger. Idempotent — after the first load no materials remain in inv/stash, so a
// re-run is a no-op. Drops unknown/non-material keys and counts <= 0; clamps to the cap.
function sanitizeLarder(c) {
  const raw = (c.larder && typeof c.larder === 'object' && !Array.isArray(c.larder)) ? c.larder : {};
  const out = {};
  for (const [b, v] of Object.entries(raw)) {
    if (!isLarderMaterial(b)) continue;              // unknown/non-material (or parcel) → drop
    const n = clampInt(v, 0, LARDER_COUNT_CAP);
    if (n > 0) out[b] = n;                            // drop zero/negative
  }
  for (const arr of [c.inv, c.stash, c.hollowBack]) { // migration sweep (arrays are already cleanItem'd)
    if (!Array.isArray(arr)) continue;
    for (let i = 0; i < arr.length; i++) {
      const it = arr[i];
      if (it && isLarderMaterial(it.b)) {
        out[it.b] = Math.min(LARDER_COUNT_CAP, (out[it.b] || 0) + (it.q || 1));
        arr[i] = null;
      }
    }
  }
  c.larder = out;
}

// ---------------------------------------------------------------------------
// QUEST HARDENING — `c.quests` was the one branch of the character record sanitizeChar
// never looked at, and it is the branch that carries a QUEST DEFINITION.
//
// THE CHAIN. server/quests.js acceptQuest does `if (!def.chapter) st.def = def` — every
// non-chapter quest (board jobs, the giver chains, the drills) snapshots its whole
// definition, rewards included, onto the character and into characters.json. turnInQuest
// then replays that snapshot's rewards into the balance: `char.acorns += r.acorns`.
//
// THE HARM is the NaN-acorn bug's exact shape (W12-D, test/chesttier.mjs): a non-numeric
// number reaching arithmetic. `char.acorns` goes NaN, JSON round-trips it as null, and the
// NEXT load runs clampInt — `Math.floor(Number(v) || 0)` — which turns NaN into 0. The
// player's entire hoard is deleted, silently, with no error anywhere. `gearTier` is worse
// in kind: rollGear loops `for (let t = 1; t <= maxTier; t++)`, so a tier of Infinity is a
// hang, not a bad drop.
//
// Nothing in the shipped game authors a hostile def — every id resolves to code-authored
// data. A hand-edited volume, a restored/merged backup, or a snapshot that predates a
// tightened clamp is already enough, and an in-game quest editor would make authored defs
// routine. This is the LOAD layer; quests.js grantRewards is the AWARD layer, and that comment
// says why having only one of them is what produced the chest-tier bug. (A third, store-write
// layer arrives with the editor if it is ever built — these two do not depend on it.)
const QUEST_ACTIVE_CAP = 8;            // == the journal cap acceptQuest enforces (quests.js)
const QUEST_ID_MAX = 64;
const QUEST_PROGRESS_MAX = 99_999;     // st.n corruption ceiling; real goals top out around 12
const QUEST_NAME_MAX = 64;
const QUEST_TEXT_MAX = 600;
const QUEST_LINE_MAX = 160;            // pointer/pointerAt one-liners
const QUEST_GOAL_N_MAX = 9_999;
// `done` is append-only and UNCAPPED today: turnInQuest pushes unconditionally, including
// for REPEATABLE noticeboard jobs whose ids are `side<nid()>` — freshly minted every boot.
// A long-lived character therefore grows `done` without bound across restarts. 500 is
// deliberately generous: the entire code-authored roster (12 chapters + 4 tutorial beats +
// 5 Elderwood + 1 mastery + 9 drills + seekElder ≈ 32 ids) is ~15x under it, so the cap can
// only ever be reached by board churn, which is exactly what it should be trimming.
const QUEST_DONE_CAP = 500;
// Corruption ceilings, NOT balance caps — the biggest reward the game authors is the last
// Elderwood beat's 14,000 xp / 4,200 acorns, so these sit ~7x and ~24x clear of real content
// and can only ever bite a forged number. (Per-level reward BANDS are a quest-editor concern;
// this layer's only job is to guarantee a finite, non-absurd integer reaches the balance.)
export const QUEST_XP_MAX = 100_000;
export const QUEST_ACORN_MAX = 100_000;
// EIGHTH MEMBER OF THE "HIGHEST TIER THAT EXISTS" FAMILY, and the one the T7 wave could not have
// found when it moved the other seven: nothing authored a gearTier above 6 until Act IV's chapters
// did, so a hardcoded 6 here was indistinguishable from a correct ceiling. It is not a validation
// bound, it is a statement about the loot table, and left at 6 it silently trimmed chapters 22-25's
// `gearTier: 7` down to 6 with no error anywhere: the clamp is the LAST thing between an authored
// reward and the roll, so a wrong value here pays the wrong tier and says nothing. Reads TOP_TIER
// (shared/items.js), which is derived from DPS_LADDER, so it can never again mean "six" by accident.
export const QUEST_GEAR_TIER_MAX = TOP_TIER;  // == loot.js GEAR_BY_TIER's top tier (asserted in test/quests-sanitize.mjs)
// The persistent unlocks that exist. An unlock is a CAPABILITY, not a number — 'mastery'
// lifts every profession cap to 30 and 'burrowdash' grants a movement ability — so this is an
// allowlist, never a clamp. Anything else is dropped.
// THE TREE CALLING adds 'treeform' (the tree squirrel: the glide, the Hollow's +10, look.form),
// granted by Old Burr's third beat (quests.js treeLeap) and by the treeV migration below.
export const QUEST_UNLOCKS = ['burrowdash', 'mastery', TREEFORM_UNLOCK];
// TUTORIAL ONBOARDING §2.9 — the reward keys that may latch a TOP-LEVEL char boolean. Same shape
// and same reasoning as QUEST_UNLOCKS above: a flag is a capability, not a number, so this is an
// allowlist and never a clamp — an unrecognised one is dropped, never written.
//
// A FLAG rather than an `unlocks` entry because the only reader is a portal's `flagGate`, which
// reads a top-level own-property strict `true` on the character (game.js's portal tick), and the
// whole point of the design is ZERO new gate code. Keep this list small: every name in it is a
// field a quest reward is allowed to create on a character record.
//   tutorialDone — the ten-beat First Hollow chain is finished. Granted ONLY by tutTrade's reward
//                  rail, off a server-verified sell; it is what unbolts the nook's exit portal.
export const QUEST_FLAGS = ['tutorialDone'];

// migrateChar's tutorialV v1 reads these two. `TUTORIAL_ZONE_ID` is duplicated from game.js's
// TUTORIAL_ZONE rather than imported because persistence.js is deliberately free of game.js (the
// dependency runs the other way, and the save layer has to load in a test with no world booted).
// It is a zone id in shared/dungeon.js's ZONE_DEFS, not a policy — if the nook is ever renamed,
// this string and the migration that reads it are historical either way.
const TUTORIAL_ZONE_ID = 'firsthollow';
// The two chain beats the ten-beat rewrite retired (§2.6): `tutGreet`, whose whole job was the
// auto-opening greeter dialog that no longer exists, and `tutReturn`, which WAS the equip
// tutorial in 45 words and is now beat 5 on a lit key. Neither has a def any more.
const RETIRED_TUTORIAL_QUESTS = ['tutGreet', 'tutReturn'];
const DUMMY_BEAT = 'tutDummy';
const BEATS_PAST_THE_DUMMY = ['tutHunt', 'tutGuard', 'tutWear', 'tutHop', 'tutClimb', 'tutWave', 'tutForage', 'tutTrade'];
const FOLDED_ELDERWOOD_CHAPTERS = { legsBoughs: 13, darkWindings: 14, honeyedRoad: 15, larderThorns: 16, firstDrey: 17 };
const TREE_GRANDFATHER_CHAPTER = 9;
const TREE_CALLING_BEATS = ['treeOwl', 'treeLook', 'treeLeap'];
// Inlined for the same reason sanitizeChar's profs.auto check inlines it: persistence.js is
// imported BY professions.js (through quests.js), so importing PROFS back would close a cycle.
const QUEST_PROFS = ['forage', 'tinker', 'nutsmith'];
// TUTORIAL ONBOARDING §2.10: `coach` joins the goal kinds — the ONE client-reported kind, kept
// separate from `drill` precisely so the exception is visible in the data (see quests.js
// COACH_STEPS). A persisted active entry naming it is a real, runnable goal and must survive load.
const QUEST_GOAL_KINDS = ['talk', 'kill', 'gather', 'deliver', 'deliverzone', 'drill', 'coach'];

const cleanStr = (v, max) => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : undefined);

// Clamp a reward block to something that can only ever be BORING. Shared by the load path
// below and by quests.js grantRewards, so the two can't drift. Returns a FRESH object holding
// only fields that survived — never mutates its input, because a live `st.def` is often a
// REFERENCE to the shared MAIN_QUESTS/TUTORIAL_QUESTS object and clamping in place would
// rewrite the game's own content.
export function clampQuestRewards(raw) {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const out = {};
  const xp = clampInt(r.xp, 0, QUEST_XP_MAX);
  if (xp > 0) out.xp = xp;
  const acorns = clampInt(r.acorns, 0, QUEST_ACORN_MAX);
  if (acorns > 0) out.acorns = acorns;
  // DROP, don't floor: clampInt(NaN) is 0, and a garbage tier must mean "no gear", not "tier 1".
  const gearTier = clampInt(r.gearTier, 0, QUEST_GEAR_TIER_MAX);
  if (gearTier > 0) out.gearTier = gearTier;
  if (QUEST_UNLOCKS.includes(r.unlock)) out.unlock = r.unlock;
  if (QUEST_FLAGS.includes(r.flag)) out.flag = r.flag;
  if (QUEST_PROFS.includes(r.prof)) out.prof = r.prof;
  // cleanItem is the same rail inv/stash/equip ride: unknown base → dropped, rarity 0..4,
  // qty clamped to the base's stack. Copied first (see the no-mutation note above).
  if (r.item && typeof r.item === 'object' && !Array.isArray(r.item)) {
    const it = cleanItem({ ...r.item });
    if (it) out.item = it;
  }
  return out;
}

// Rebuild one persisted `st.def` snapshot as a fresh, whitelisted, clamped object — or null
// if it can't be made into a usable quest, in which case the caller drops the whole entry.
// Losing one in-flight quest is strictly better than replaying a poisoned reward.
export function sanitizeQuestDef(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  const name = cleanStr(raw.name, QUEST_NAME_MAX);
  if (!name) return null;                       // an unnamed quest crashes the journal on render
  out.name = name;
  const id = cleanStr(raw.id, QUEST_ID_MAX);
  if (id) out.id = id;
  for (const [k, max] of [['text', QUEST_TEXT_MAX], ['textTouch', QUEST_TEXT_MAX], ['textRelay', QUEST_TEXT_MAX], ['textRelayTouch', QUEST_TEXT_MAX], ['pointer', QUEST_LINE_MAX]]) {
    const s = cleanStr(raw[k], max);
    if (s) out[k] = s;
  }
  if (raw.pointerAt && typeof raw.pointerAt === 'object' && !Array.isArray(raw.pointerAt)) {
    const at = {};
    for (const [k, v] of Object.entries(raw.pointerAt)) {
      const s = cleanStr(v, QUEST_LINE_MAX);
      if (typeof k === 'string' && k.length <= QUEST_ID_MAX && s) at[k] = s;
    }
    if (Object.keys(at).length) out.pointerAt = at;
  }
  const giver = cleanStr(raw.giver, QUEST_ID_MAX);
  if (giver) out.giver = giver;
  const relay = cleanStr(raw.relay, QUEST_ID_MAX);
  if (relay) out.relay = relay;
  if (raw.lvl !== undefined) out.lvl = clampInt(raw.lvl, 1, 99);
  if (raw.repeatable) out.repeatable = true;
  if (raw.drill) out.drill = true;
  // `chapter` is DELIBERATELY not whitelisted. acceptQuest only ever snapshots a def that has
  // no chapter, so a snapshot carrying one is forged by definition — and turnInQuest would
  // honour it by writing `char.chapter = def.chapter`, rewriting the player's story position.
  // A real chapter quest is unaffected: questDef(id) resolves it and st.def is never read.

  // The goal: board jobs are FLAT (`{kind, type, n, …}` on the def itself), everything else
  // nests under `goal`. Preserve whichever shape came in — goalOf/questReady read `def.goal || def`.
  const rawGoal = (raw.goal && typeof raw.goal === 'object' && !Array.isArray(raw.goal)) ? raw.goal : raw;
  if (!QUEST_GOAL_KINDS.includes(rawGoal.kind)) return null;  // no runnable goal → not a quest
  const goal = { kind: rawGoal.kind };
  for (const k of ['type', 'base', 'npc', 'zone', 'sig']) {
    const s = cleanStr(rawGoal[k], QUEST_ID_MAX);
    if (s) goal[k] = s;
  }
  // Only emit `n` when the source had one: every read site is `goal.n ?? 1`, so inventing a
  // count would change the default for the deliver/talk goals that legitimately carry none.
  if (rawGoal.n !== undefined) goal.n = clampInt(rawGoal.n, 1, QUEST_GOAL_N_MAX);
  if (rawGoal === raw) Object.assign(out, goal);              // flat board shape, preserved
  else out.goal = goal;
  // Rewards ride EITHER nested under `rewards` or flat on the def. turnInQuest reads
  // `def.rewards || def`, so preserve exactly whichever shape the snapshot used.
  if (raw.rewards && typeof raw.rewards === 'object' && !Array.isArray(raw.rewards)) out.rewards = clampQuestRewards(raw.rewards);
  else Object.assign(out, clampQuestRewards(raw));
  return out;
}

// server/quests.js registers its own questDef here (see the bottom of that file). It is a
// REGISTRATION rather than an import because quests.js already imports persistence.js for
// markDirty — importing back would close a cycle for one lookup, which is the same call this
// file's profs.auto comment makes.
let questDefResolver = null;
export function setQuestDefResolver(fn) {
  questDefResolver = typeof fn === 'function' ? fn : null;
}

function sanitizeQuests(c) {
  const q = (c.quests && typeof c.quests === 'object' && !Array.isArray(c.quests)) ? c.quests : {};
  const rawActive = (q.active && typeof q.active === 'object' && !Array.isArray(q.active)) ? q.active : {};
  const active = {};
  let kept = 0;
  for (const [id, raw] of Object.entries(rawActive)) {
    if (kept >= QUEST_ACTIVE_CAP) break;           // the journal holds 8; a forged 40 is trimmed
    if (typeof id !== 'string' || id.length === 0 || id.length > QUEST_ID_MAX) continue;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const st = { n: clampInt(raw.n, 0, QUEST_PROGRESS_MAX) };
    if (raw.def !== undefined) {
      const def = sanitizeQuestDef(raw.def);
      if (!def) continue;                          // poisoned snapshot → drop the whole entry
      st.def = def;                                // a FRESH object: never the shared code def
    } else if (questDefResolver && !questDefResolver(id)) {
      // No snapshot and no code def — an id that leads nowhere. Every read site is
      // `questDef(id) || st.def`, so this entry can only ever render as an un-abandonable blank.
      // Guarded on the resolver being wired: dropping a live chapter quest because quests.js
      // hadn't registered yet would be the very data loss this function exists to prevent.
      continue;
    }
    active[id] = st;
    kept++;
  }
  let done = [...new Set((Array.isArray(q.done) ? q.done : [])
    .filter((id) => typeof id === 'string' && id.length > 0 && id.length <= QUEST_ID_MAX))];
  if (done.length > QUEST_DONE_CAP) {
    // Trim board jobs FIRST, oldest first. `side<nid()>` ids are the only thing that can grow
    // this list without bound, and they are pure ballast: acceptQuest's `done` check is skipped
    // for repeatable quests, so a board id in here gates nothing. Dropping a NON-repeatable id
    // would re-open a completed chain beat and let its reward be earned twice, so that trim is
    // the last resort and only runs for a record already 500 deep in one-shot quests.
    let over = done.length - QUEST_DONE_CAP;
    const trimmed = [];
    for (const id of done) {
      if (over > 0 && /^side\d+$/.test(id)) { over--; continue; }
      trimmed.push(id);
    }
    done = trimmed.length > QUEST_DONE_CAP ? trimmed.slice(trimmed.length - QUEST_DONE_CAP) : trimmed;
  }
  c.quests = { active, done };
}

export function sanitizeChar(c) {
  if (!c || typeof c !== 'object') return c;
  // W6-C: re-validate the persisted look on load, same B1 discipline as the rest of
  // the record — a hand-edited chonk/cheeks is clamped to range, absent fields default
  // (chonk to the midpoint, cheeks to the resting cheeks), and the round-trip is stable. Skipped when there's no look at all
  // (leaves it for createSquirrel's own defaulting rather than inventing one here).
  if (c.look && typeof c.look === 'object') c.look = sanitizeLook(c.look);
  c.acorns = clampInt(c.acorns, 0, SAFE_MAX);
  c.xp = clampInt(c.xp, 0, SAFE_MAX);
  c.level = clampInt(c.level, 1, 99);
  // CHEEKS: clamp bagSlots (20..36) first, then size the inv array to it.
  c.bagSlots = clampBagSlots(c.bagSlots);
  c.inv = toSlots(c.inv, c.bagSlots);
  // THE HOLLOW (plan §5.5, the single most important line in the feature): the stash is sized to
  // max(stored length, hollowSlots(char)) and NEVER truncated. It used to be `toSlots(c.stash)`,
  // whose default of 20 would have deleted slots 20 to 29 of a grown Hollow on the next load.
  // hollowSlots reads c.unlocks, which is sanitised further down; a garbage value there reads as
  // 20, and 20 can only ever ADD empty slots here, never remove one.
  c.stash = toSlots(c.stash, hollowLength(c.stash, c));
  // THE HOLLOW's back shelf (plan §5.4): withdraw-only overflow for items that roll home from
  // caches, so it is empty (and the field ABSENT) until the caching lane lands. Kept compact (no
  // holes), each entry cleaned on the same rail as every other slot, and bounded only by a
  // corruption ceiling far above the 12 the design allows, so the sanitiser is never what drops
  // an item that a future cap change legitimately put there.
  if (Array.isArray(c.hollowBack)) {
    const back = c.hollowBack.map(cleanItem).filter(Boolean).slice(0, HOLLOW_BACK_CEIL);
    if (back.length) c.hollowBack = back; else delete c.hollowBack;
  } else {
    delete c.hollowBack;
  }
  // LARDER: clean the material ledger + sweep any in-bag materials into it (one-time, idempotent).
  sanitizeLarder(c);
  if (c.hollowBack) { // the sweep may have emptied a back-shelf slot: keep the shelf compact
    c.hollowBack = c.hollowBack.filter(Boolean);
    if (!c.hollowBack.length) delete c.hollowBack;
  }
  if (!c.equip || typeof c.equip !== 'object') c.equip = {};
  for (const slot of ['weapon', 'head', 'body', 'charm']) {
    const it = cleanItem(c.equip[slot]);
    c.equip[slot] = (it && BASES[it.b].slot === slot) ? it : null; // must be equippable into THIS slot
  }
  // WP-2 leaderboard exclusion (LEAD DECISION): flag (stickily) any character that holds/equips a
  // NEW custom base — custom:true AND NOT a built-in id (isBuiltinBase false). An OVERRIDE of a
  // built-in carries custom:true too but keeps its built-in id (isBuiltinBase true), so it is a TUNED
  // built-in, NOT un-CI-vetted new content, and does NOT exclude. The boot merge (HZ-Persist) has
  // already run by the time load() sanitizes here, so BASES carries the custom flag. Sticky: set here
  // and never cleared, so a record that ever touched a NEW custom can't launder itself by dropping it.
  // A boolean that's simply absent for the clean-roster majority.
  if (!c.usedCustom) {
    const hasCustom = (it) => !!(it && BASES[it.b]?.custom && !isBuiltinBase(it.b));
    if (c.inv.some(hasCustom) || c.stash.some(hasCustom) || (c.hollowBack || []).some(hasCustom) || ['weapon', 'head', 'body', 'charm'].some((s) => hasCustom(c.equip[s]))) c.usedCustom = true;
  }
  // CHEEK CARGO: `hideCargo` is the per-character opt-out of the cargo-driven cheeks (⚙ Settings,
  // WoW "show helm" model). Stored INVERTED on purpose — the shipping default is ON (cheeks show
  // cargo), so the field is simply ABSENT for the vast majority, exactly like `usedCustom` above,
  // and "missing → ON" falls out of the data rather than needing a migration or a default constant.
  // Normalized to strict-true-or-absent so a hand-edited or corrupt record ("yes", 1, {}, null,
  // NaN) can't leave a truthy non-boolean in a persisted field, and so the round-trip is stable.
  // The worst a forged value can do is opt that one character out of a cosmetic — the cheek VALUE
  // itself is never trusted from the record, it is re-derived from the pack on join.
  if (c.hideCargo) c.hideCargo = true;
  else delete c.hideCargo;
  // W-C (tutorial onboarding): per-character latches on the exact `hideCargo`/`usedCustom`
  // discipline — strict-true-or-absent, so they're simply MISSING for every record that hasn't
  // tripped them, a hand-edited or corrupt value ("yes", 1, {}, NaN) can't leave a truthy
  // non-boolean in a persisted field, and the JSON round-trip is stable.
  //   leftHollow — this character has walked out of the First Hollow; every route back is
  //                refused from then on (game.js hollowClosedTo). Sticky by design: it is never
  //                cleared, and the worst a forged `true` does is close a tutorial pen to its own
  //                owner, while a forged `false`/absent is re-latched by the next placement out
  //                of the nook (and by joinWorld's visited-list backfill).
  //   greeted    — the nook's auto-opening welcome has fired for this character. Sticky so a
  //                reload/reconnect never re-fires it; a forged clear costs one extra greeting.
  //   cellarFound — ZONE REORDER D3: this character has stood in the Mossy Cellar, which is what
  //                opens the Drey's bolted cellar hatch (portal.flagGate, game.js's portal tick).
  //                The security posture is DELIBERATELY relaxed relative to leftHollow, and the
  //                difference is the point: leftHollow guards access to a PLACE, so a forgery
  //                matters; cellarFound guards only the LENGTH OF A WALK to a place the
  //                character can already reach through the Bramblewood. The worst a forged
  //                `true` does is hand its own owner a walk they had already earned by a longer
  //                road; a forged clear costs one trip through the brambles and is re-latched by
  //                the next placement into the cellar (and by joinWorld's backfill). NOTHING
  //                BEHIND THE HATCH IS UNREACHABLE WITHOUT IT — that invariant is what makes the
  //                relaxed posture correct, and any future edit must preserve it.
  //   surfaced   — P13-2 WP-2B: this character has climbed the Rootstair out of the Sunless
  //                Root into the Boughmarket. It gates ONE TOAST and nothing else — no door,
  //                no reward, no quest state — so it is the most relaxed of the three: the
  //                worst a forged `true` does is deny its own owner a sentence, and a forged
  //                clear hands them the sentence a second time. Kept on the same strict-true
  //                discipline anyway, because "sticky flags are strict-true or absent" is
  //                easier to keep correct than a per-flag judgement call.
  //   tutorialDone — TUTORIAL ONBOARDING §2.8: this character has finished Burrnip's ten-beat
  //                chain, which is what the nook's exit portal reads as its `flagGate`. Its
  //                security posture is leftHollow's, NOT cellarFound's, and the difference is
  //                stated rather than assumed: the cellar hatch gates only the LENGTH OF A WALK to
  //                a place the character can already reach the long way round, while THIS door
  //                gates CONTENT — the entire game — and there is no long way round. So the flag
  //                is granted only by the reward rail of a beat whose goal the server verified
  //                itself (tutTrade's sell), never by arrival, never by a talk path, and never by
  //                a client message. A forged `true` hands a cheat its own skip of a six-minute
  //                tutorial; a forged clear costs one tutorial. Both acceptable, both stated.
  //                Backfilled at join for every character carrying `leftHollow` (game.js
  //                joinWorld) — a graduate from before the flag existed is a veteran by
  //                construction, since the nook is one-way and they can never re-enter it.
  if (c.leftHollow) c.leftHollow = true;
  else delete c.leftHollow;
  if (c.greeted) c.greeted = true;
  else delete c.greeted;
  if (c.tutorialDone) c.tutorialDone = true;
  else delete c.tutorialDone;
  if (c.cellarFound) c.cellarFound = true;
  else delete c.cellarFound;
  if (c.surfaced) c.surfaced = true;
  else delete c.surfaced;
  // cozy treehouses: `perches`, the zones whose glide perch this character has found (game.js
  // handleInteract kind 'flight'). A list of zone ids, kept as strings, once each, capped. A forged
  // entry for a zone with no perch lands nobody anywhere (perchLanding finds no station there), and
  // a forged perch in a zone that has one saves a walk up one tree: both stated, both acceptable.
  if (Array.isArray(c.perches)) {
    const keep = [...new Set(c.perches.filter((z) => typeof z === 'string' && z.length > 0 && z.length <= 40))].slice(0, 32);
    if (keep.length) c.perches = keep; else delete c.perches;
  } else delete c.perches;
  // THE DREY PLAYGROUND: `caches`, the acorn caches this character has found, each with the day it
  // was found (game.js kind 'cache'). Keys are '<zone>:<cache id>', values a date string; anything
  // else is dropped, and the map is capped. A forged entry can only make a cache EMPTY for a day.
  if (c.caches && typeof c.caches === 'object' && !Array.isArray(c.caches)) {
    const keep = {};
    for (const [k, v] of Object.entries(c.caches).slice(0, 64)) {
      if (typeof k === 'string' && k.length <= 72 && typeof v === 'string' && v.length <= 16) keep[k] = v;
    }
    if (Object.keys(keep).length) c.caches = keep; else delete c.caches;
  } else delete c.caches;
  // ONBOARDING P1 (§9): the three new funnel latches, on that same strict-true-or-absent
  // discipline. They exist ONLY to stop a reconnect, a re-kill or a second pack-insert from
  // double-counting a milestone already counted — nothing gameplay-facing reads them, so the
  // worst a forged value can do is drop or duplicate one row of best-effort telemetry.
  //   f2Kill — this character has killed a non-training enemy (the two-minute hook)
  //   f3Gear — a slot-bearing item has entered this character's pack, by any route
  //   f4Lv2  — this character has reached level 2
  // (§9 calls them f2At/f3At/f4At; they latch a FACT, not a timestamp — the elapsed time is
  // summed into the daily counter's msSum at fire time, the only form the rollup can read.)
  for (const f of ['f2Kill', 'f3Gear', 'f4Lv2']) {
    if (c[f]) c[f] = true;
    else delete c[f];
  }
  if (c.profs && typeof c.profs === 'object' && !['forage', 'tinker', 'nutsmith'].includes(c.profs.auto)) {
    delete c.profs.auto;
  }
  // QUEST HARDENING: bound the journal, clamp every persisted `st.def` snapshot, and dedupe +
  // cap `done`. Same discipline as the `larder`/`unlocks`/`bestiary` rows — see sanitizeQuests
  // above for why this one is the branch that could delete a player's acorns.
  sanitizeQuests(c);
  // A7 interplay: keep the mute list (never drop it) but clamp to ≤50 lowercased strings.
  if (Array.isArray(c.muted)) c.muted = c.muted.filter((n) => typeof n === 'string').slice(0, 50).map((n) => n.toLowerCase());
  // WP-4D: char.unlocks is a flat array of short persistent-unlock keys (e.g. 'burrowdash',
  // granted by main10's turn-in — see quests.js turnInQuest). Same shape/discipline as
  // `muted` above: preserved (never dropped wholesale), bounded to short strings, deduped,
  // and capped so a corrupted/hand-edited record can't inject unbounded junk.
  if (Array.isArray(c.unlocks)) {
    c.unlocks = [...new Set(c.unlocks.filter((u) => typeof u === 'string' && u.length > 0 && u.length <= 40))].slice(0, 50);
  } else if (c.unlocks !== undefined) {
    c.unlocks = []; // present but garbage-shaped → reset rather than drop the field
  }
  // THE TREE CALLING: `look.form` is DERIVED from the unlock, never trusted from the record.
  // sanitizeLook (the first line of this function) already dropped whatever was stored, and this
  // puts back 'tree' for a tree squirrel and nothing for anyone else, AFTER unlocks is clean.
  deriveLookForm(c);
  // `treeAt` (when the calling happened, for a Specs line) is a finite positive timestamp or absent.
  if (c.treeAt !== undefined && !(Number.isFinite(c.treeAt) && c.treeAt > 0)) delete c.treeAt;
  // #10: bestiary kill tally { type: count }. Same discipline as `unlocks`: keys clamped to short
  // strings, values to non-negative ints ≤ cap, zero/undiscovered entries dropped, and the whole
  // map capped. An UNKNOWN enemy type from an old save (an enemy since renamed/removed) is kept
  // harmlessly — the bestiary window simply skips types it has no catalog entry for, never crashing.
  if (c.bestiary && typeof c.bestiary === 'object' && !Array.isArray(c.bestiary)) {
    const out = {};
    let n = 0;
    for (const [k, v] of Object.entries(c.bestiary)) {
      if (typeof k !== 'string' || k.length === 0 || k.length > 40 || n >= BESTIARY_MAX_TYPES) continue;
      const cnt = clampInt(v, 0, BESTIARY_COUNT_CAP);
      if (cnt > 0) { out[k] = cnt; n++; } // drop 0/undiscovered so the map only holds real kills
    }
    c.bestiary = out;
  } else if (c.bestiary !== undefined) {
    c.bestiary = {}; // present but garbage-shaped → reset rather than drop
  }
  // --- THE ENDLESS CLIMB's three persisted fields (plan §3.7) ---------------------------------
  //
  // `highest`      the highest bough reached, monotone max, the leaderboard's permanent record.
  // `dailyClimb`   the UTC date of the last First Light blessing, so it fires once per day.
  // `reentryClimb` a ONE-SHOT re-entry override, consumed (deleted) by game.js travel() on first
  //                use. It exists for exactly one future event: the day CLIMB_LEVEL_BASE moves to
  //                60 when authored content reaches 60 (§3.8), which is WP-4C's 15-to-33 move with
  //                `char.reentry` as the precedent. Nothing writes it today, and that is correct:
  //                the field is sanitized BEFORE a migration needs it so the migration is a one
  //                liner when it comes, rather than a migration plus a hardening pass.
  //
  // ALL THREE ARE NORMALIZED-OR-ABSENT, the `hideCargo`/`usedCustom` discipline, so a record that
  // has never climbed is byte-identical to what it was before this feature existed and the JSON
  // round-trip is stable. A hand-edited or corrupt value ('yes', {}, NaN, -3, 1e30) cannot leave
  // junk in a persisted field.
  //
  // WHY THE CAP. `highest` feeds two things: the leaderboard row, and the re-entry waypoint
  // max(1, highest - 5), which becomes a `climb:<N>` zone id. A forged 1e30 would mint an id whose
  // mobs carry an absurd level and whose name string is nonsense, for one cheat's own leaderboard
  // row. CLIMB_RECORD_MAX is "a number no honest climber will ever approach" and nothing else; it
  // bounds the id, the displayed level and the waypoint in one stroke.
  //
  // NOTE, recorded rather than quietly fixed: the Depths' own `deepest` / `dailyDive` / `reentry`
  // carry NO clamp here today. That is the Depths' to change, not this feature's (brief 2 owns the
  // climb fields), and it is flagged in this worker's report.
  const CLIMB_RECORD_MAX = 100000;
  if (c.highest !== undefined) {
    const h = clampInt(c.highest, 0, CLIMB_RECORD_MAX);
    if (h > 0) c.highest = h;
    else delete c.highest; // 0 and absent are the same thing to every reader (`char.highest || 0`)
  }
  if (c.dailyClimb !== undefined) {
    // The exact shape new Date().toISOString().slice(0, 10) produces, and nothing else: the field is
    // only ever compared for equality against that, so a junk value would simply re-bless every
    // login until it happened to match. Dropped instead, which costs one extra blessing once.
    const ok = typeof c.dailyClimb === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.dailyClimb);
    if (!ok) delete c.dailyClimb;
  }
  if (c.reentryClimb !== undefined) {
    // Checked for finiteness BEFORE clamping, unlike the two above: clampInt turns junk into its LOW
    // bound (`Math.floor(Number('yes') || 0)` is 0, which clamps to 1), and a one-shot override that
    // silently becomes "start at bough 1" is a migration nobody asked for firing on a corrupt
    // record. Junk drops the field, which is the no-op.
    const raw = Number(c.reentryClimb);
    if (Number.isFinite(raw) && raw >= 1) c.reentryClimb = clampInt(raw, 1, CLIMB_RECORD_MAX);
    else delete c.reentryClimb;
  }
  return c;
}

export function migrateChar(char) {
  if (!char) return char;
  if (!char.quests) char.quests = { active: {}, done: [] };
  if (typeof char.chapter !== 'number') char.chapter = 0;
  if ((char.questV | 0) < 1) {
    if (char.chapter >= 1) char.chapter += 2;
    char.questV = 1;
    dirty = true;
  }
  if ((char.questV | 0) < 2) {
    const done = Array.isArray(char.quests?.done) ? char.quests.done : [];
    for (const [id, ch] of Object.entries(FOLDED_ELDERWOOD_CHAPTERS)) {
      if (done.includes(id)) char.chapter = Math.max(char.chapter, ch);
    }
    char.questV = 2;
    dirty = true;
  }
  if ((char.depthsV | 0) < 1) {
    if ((char.deepest || 0) > 0) char.reentry = 1;
    char.depthsV = 1;
    dirty = true;
  }
  // climbV v1 (ACT IV): CLIMB_LEVEL_BASE moved 45 -> 60 in the same wave the Watcher's Throne
  // landed, exactly as the Endless Climb plan's §3.8 pre-authorized. This is WP-4C's 15-to-33 move
  // line for line, with `char.reentry` as the precedent and `char.reentryClimb` as the field that
  // was sanitized into existence ahead of time for precisely this day.
  //
  // A climber with `highest` > 0 earned it against the OLD, easier curve (bough N was L45+N and is
  // now L60+N). `highest` itself is LEFT ALONE — it is the leaderboard's permanent record of how
  // high they got, not a claim about difficulty — but their re-entry waypoint is reset to bough 1
  // via the one-shot `char.reentryClimb`, which game.js's summit-entrance branch prefers over the
  // usual max(1, highest - 5), consumes on first use, and toasts once in the same step. Without
  // this a climber with `highest` 40 would re-enter at bough 35 and land on mobs fifteen levels
  // harder than the ones they left. A climber with `highest` 0 never climbed, so there is nothing
  // to reset and nothing is written.
  if ((char.climbV | 0) < 1) {
    if ((char.highest || 0) > 0) char.reentryClimb = 1;
    char.climbV = 1;
    dirty = true;
  }
  if ((char.tutorialV | 0) < 1) {
    const visited = Array.isArray(char.visited) ? char.visited : [];
    if (char.leftHollow === true || visited.some((z) => typeof z === 'string' && z !== TUTORIAL_ZONE_ID)) {
      char.tutorialDone = true;
    }
    // The two retired chain ids. In `done` they are left alone — a done list is a historical
    // record, sanitizeQuests already caps and dedupes it, and quests.js simply never looks an
    // unknown id up. In `active` they are DELETED: an active entry for a def that no longer
    // exists is a tracker row with no name, no goal and no way to finish, and it would sit in
    // front of the new chain forever. (sanitizeQuests cannot do this for us — it validates
    // shape, not membership, precisely so an unknown-but-future id is never dropped.)
    if (char.quests && char.quests.active && typeof char.quests.active === 'object') {
      for (const id of RETIRED_TUTORIAL_QUESTS) delete char.quests.active[id];
    }
    char.tutorialV = 1;
    dirty = true;
  }
  if ((char.tutorialV | 0) < 2) {
    // Shape-tolerant on purpose: this runs BEFORE sanitizeChar, so `quests` can still be junk from
    // a hostile or damaged record. A record whose done list is not a list is left to sanitizeQuests.
    const q = char.quests && typeof char.quests === 'object' ? char.quests : {};
    const active = q.active && typeof q.active === 'object' ? q.active : {};
    const done = Array.isArray(q.done) ? q.done : null;
    const past = char.tutorialDone === true || char.leftHollow === true || (char.chapter | 0) > 0
      || BEATS_PAST_THE_DUMMY.some((id) => active[id] || (done && done.includes(id)));
    if (past && done && !active[DUMMY_BEAT] && !done.includes(DUMMY_BEAT)) done.push(DUMMY_BEAT);
    char.tutorialV = 2;
    dirty = true;
  }
  if ((char.tutorialV | 0) < 3) {
    const q = char.quests && typeof char.quests === 'object' ? char.quests : {};
    const done = Array.isArray(q.done) ? q.done : null;
    if (done && done.includes('tutTrade')) {
      for (const id of ['tutChest', 'tutStash']) if (!done.includes(id)) done.push(id);
    }
    char.tutorialV = 3;
    dirty = true;
  }
  if ((char.tutorialV | 0) < 4) {
    const q = char.quests && typeof char.quests === 'object' ? char.quests : {};
    const active = q.active && typeof q.active === 'object' ? q.active : {};
    const done = Array.isArray(q.done) ? q.done : null;
    const visited = Array.isArray(char.visited) ? char.visited : [];
    const past = char.leftHollow === true || (char.chapter | 0) > 0 || !!active.meadow1
      || visited.some((z) => typeof z === 'string' && z !== TUTORIAL_ZONE_ID);
    if (past && done && !active.tutBoard && !done.includes('tutBoard')) done.push('tutBoard');
    char.tutorialV = 4;
    dirty = true;
  }
  if ((char.treeV | 0) < 1) {
    if (char.chapter >= TREE_GRANDFATHER_CHAPTER) {
      if (!Array.isArray(char.unlocks)) char.unlocks = [];
      if (!char.unlocks.includes(TREEFORM_UNLOCK)) char.unlocks.push(TREEFORM_UNLOCK);
      const done = Array.isArray(char.quests.done) ? char.quests.done : (char.quests.done = []);
      for (const id of TREE_CALLING_BEATS) {
        if (char.quests.active && typeof char.quests.active === 'object') delete char.quests.active[id];
        if (!done.includes(id)) done.push(id);
      }
      if (!char.treeAt) char.treeAt = Date.now();
    }
    if (char.quests.active && typeof char.quests.active === 'object' && char.quests.active.tutClimb) {
      char.quests.active.tutClimb = { n: 0 };
    }
    char.treeV = 1;
    dirty = true;
  }
  return char;
}

export function getCharacter(name) {
  return characters.get(name.toLowerCase());
}

export const nameKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Would registering `name` as a NEW account impersonate someone? True when its visual key matches
// an existing character or a configured OWNER_NAMES entry. Two deliberate carve-outs:
//   • an EXACT existing account is not a collision — that's a login, handled by authenticate;
//   • claiming a configured owner name EXACTLY is the intended bootstrap (the operator sets
//     OWNER_NAMES then creates that character), so only LOOK-ALIKES of it are refused.
export function nameCollision(name) {
  const lower = String(name || '').toLowerCase();
  const key = nameKey(lower);
  if (!key) return false;
  if (characters.has(lower)) return false;
  for (const owner of OWNER_NAMES_ENV) {
    if (owner === lower) continue;
    if (nameKey(owner) === key) return true;
  }
  for (const c of characters.values()) if (nameKey(c.name) === key) return true;
  return false;
}

export function allCharacters() {
  return characters.values();
}
export function characterCount() {
  return characters.size;
}

// O4: free space on the volume the character store lives on. probeWritable() only ever ran at boot,
// so a filling disk stayed invisible until a save actually failed — by which point the failure IS
// the alert. node:fs.statfs (core since 18.15/19.6) gives this with no dependency, so /healthz can
// carry it and an uptime monitor can page on `pctFree` long before a write dies with ENOSPC.
//
// Memoized for DISK_STAT_TTL_MS because /healthz is public and unauthenticated: without the memo it
// would be a statfs amplifier, which is exactly the class of free-work endpoint PERF-2 is closing.
// Returns null (never throws) on a platform/FS where statfs is unsupported — an absent field is a
// better outcome than a health endpoint that 500s.
const DISK_STAT_TTL_MS = 15_000;
let diskMemo = null;
let diskMemoAt = 0;
export async function diskStats() {
  const now = Date.now();
  if (diskMemoAt && now - diskMemoAt < DISK_STAT_TTL_MS) return diskMemo;
  diskMemoAt = now; // set BEFORE the await so overlapping /healthz hits don't stack statfs calls
  try {
    const st = await fs.promises.statfs(DATA_DIR);
    const total = st.blocks * st.bsize;
    const free = st.bavail * st.bsize; // bavail = available to a NON-root process (what we actually get)
    diskMemo = {
      freeMb: Math.round(free / (1024 * 1024)),
      totalMb: Math.round(total / (1024 * 1024)),
      pctFree: total > 0 ? Math.round((free / total) * 1000) / 10 : 0,
    };
  } catch {
    diskMemo = null; // unsupported here — report nothing rather than guess
  }
  return diskMemo;
}

// Verify a passphrase against an existing record (constant-time so a wrong passphrase can't be
// timed out char-by-char). Shared by the normal existing-name path and the A5 re-check below.
async function verifyPass(rec, pass) {
  const cred = credentialsOf(rec); // 1D: the whole verification reads the account half only
  const pv = cred.pv || 1; // legacy records carry no pv → verify with v1 (the old default params)
  const given = await hashPass(pass, cred.salt, pv);
  const a = Buffer.from(given);
  const b = Buffer.from(cred.passHash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: AUTH_FAIL_REASON };
  }
  // B5b lazy migration: on a SUCCESSFUL login with a legacy pv, transparently re-hash to the
  // current stronger params + a fresh 16-byte salt and persist. Nobody is ever locked out — an
  // account upgrades the next time it logs in.
  if (pv < CURRENT_PV) {
    const salt = crypto.randomBytes(PARAMS[CURRENT_PV].saltBytes).toString('hex');
    writeCredentials(rec, { salt, passHash: await hashPass(pass, salt, CURRENT_PV), pv: CURRENT_PV }); // 1D
  }
  return { ok: true, char: sanitizeChar(migrateChar(rec)), created: false }; // B1: validate before it re-enters play
}

// SEC-5: ONE flat failure reason shared by "this name exists and the passphrase is wrong" and
// "this name is free but the passphrase is under the new-account floor". The old copy ("A sqwirl
// by that name exists — and that passphrase is wrong.") was a plain-language account-existence
// oracle, and the pre-auth 8-vs-3 length split let an attacker read the same bit for FREE (no
// scrypt, nothing created). Identical text on both branches closes both. It still tells the only
// two audiences the only things they can act on: returning sqwirls that the passphrase missed,
// new ones that the floor is 8.
export const AUTH_FAIL_REASON = "That password doesn't work for that name. New sqwirls need 8+ characters.";

// THE SAVE HALF OF A BRAND-NEW CHARACTER — the one definition, shared by the account create branch
// in authenticate() below and by makeGuestCharacter(). Extracted rather than copied because the
// guest feature's central promise is "a guest plays the REAL first hour": same spawn (the tutorial
// nook), same empty bag, same chapter 0, same migration versions. A second literal would drift the
// first time a field is added here, and the drift would be silent — a guest quietly starting in a
// different zone, or missing a save-version stamp, with nothing to catch it.
//
// It carries NO credentials. mergeRecord() is what marries this to a salt/passHash for a real
// account; a guest simply never gets that half, which is the structural reason a guest record can
// never be mistaken for a loginnable one.
function freshSave(name, look) {
  return {
    name,
    look: sanitizeLook(look),
    level: 1,
    xp: 0,
    acorns: 0,
    kills: 0,
    deaths: 0,
    inv: new Array(BAG_SLOTS_DEFAULT).fill(null),
    equip: { weapon: null, head: null, body: null, charm: null },
    stash: new Array(HOLLOW_SLOTS_BASE).fill(null), // THE HOLLOW: 20 for everyone; +10 at the tree calling (derived, see shared/hollow.js)
    larder: {},                    // CHEEKS/LARDER: material ledger {baseId:count} — reagents live here, not in the bag
    bagSlots: BAG_SLOTS_DEFAULT,   // CHEEKS: bag size, grown by the Cheek Pouch upgrade (20..36)
    profs: { picked: [], xp: { forage: 0, tinker: 0, nutsmith: 0 } },
    quests: { active: {}, done: [] },
    chapter: 0, // index of next main quest to offer
    questV: 2,  // save-migration version (see migrateChar); new chars start current
    depthsV: 1, // save-migration version for the Depths rescale (see migrateChar); new chars start current
    climbV: 1,  // save-migration version for the Climb's 45->60 rebase (see migrateChar); new chars start current
    tutorialV: 4, // save-migration version for the bolted nook door (v1), the dummy beat (v2) and the chest + Hollow beats (v3) (see migrateChar); new chars start current — and start WITHOUT the flag, which is the point
    treeV: 1,     // save-migration version for THE TREE CALLING (see migrateChar); new chars start current, as ground squirrels
    zone: 'firsthollow', // new squirrels wake in the tutorial nook, then graduate to the Drey

    x: 0,
    z: 0,
    createdAt: Date.now(),
    lastSeen: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// GUEST PLAY — a character that exists only in memory, for the length of one socket
// ---------------------------------------------------------------------------
//
// "Add the option to play with no login, with a disappearing character name that doesn't get
// added to the server." The guarantee is structural, not a policy the save path has to remember:
//
//   characters.json is `JSON.stringify([...characters.values()])`, on EVERY flush path
//   (saveAll, saveAllAsync, exportAll, dailyBackup). A guest is never put in `characters`.
//   Therefore no flush, no backup and no export can contain one — there is no code path to audit,
//   because the record is not in the collection those paths iterate.
//
// That is why makeGuestCharacter lives HERE, in the module that owns the store, rather than in
// index.js: the promise is about this map, and the one function that must never touch it belongs
// beside it where a reviewer reads both at once.
//
// ── THE NAME ────────────────────────────────────────────────────────────────────────────────
// Generated server-side, NEVER chosen. That half has not changed and is the load-bearing half:
// the guest join branch in index.js does not read msg.name at all (pinned by test/guest.mjs), so
// no anonymous stranger can wear an existing player's name no matter what they send.
//
// WHAT CHANGED (owner, verbatim): "as far as the guest names go, lets make them random based on
// words that would fit sqwirl world with a pattern like 'FirstWord'+'SecondWord'+'Number [if
// necessary to make sure no duplicate]'." So the shape is "MossyAcorn", not "Guest Hazel47" —
// two words out of shared/guestnames.js, CamelCase, and a number ONLY on a collision.
//
// The old "Guest " prefix was carrying three jobs at once, and dropping it moves exactly one:
//   1. THE MARKER a human reads. MOVED, to the 🍃 leaf (shared/guestnames.js GUEST_MARK), drawn
//      from the `guest` flag the player snapshot already ships (game.js `guest: p.guest ||
//      undefined`) — the nameplate, the chat line and the join/leave line all render it.
//   2. "NOBODY CAN GUEST AS A REAL PLAYER." UNCHANGED, and it never depended on the prefix: the
//      minter refuses any name a stored character holds (or a look-alike of one, via
//      nameCollision), and a guest supplies no name, so a live registered name can never be
//      minted in the first place.
//   3. "NOBODY CAN REGISTER THE NAME A GUEST IS USING." DELIBERATELY DROPPED — see below.
//
// ── THE DECISION: REGISTRATION WINS ─────────────────────────────────────────────────────────
// A real player MAY register "MossyAcorn" while a guest is online holding it. Registration wins;
// the guest keeps their session name for the rest of that socket, and nothing about them persists
// anyway. The alternative — refusing a registration because some anonymous session is holding the
// name right now — is worse in every direction:
//   · it is a squatting tool. Guest joins are free and nameless, so anyone could cycle guest
//     sessions and lock real players out of names they cannot even see are held.
//   · the pool is FINITE (3600 bases). Reserving live guest names would make a chunk of the
//     nicest names in the game unregisterable at random, and unpredictably.
//   · a guest record is not in `characters` — there is nothing durable to defend. The account is
//     the durable, accountable thing; the guest session is not.
// The impersonation this opens is bounded and one-shot: for the overlap of ONE session, two
// squirrels read "MossyAcorn", and the guest's is the one wearing the leaf on every surface. And
// it cannot recur — a LATER guest never receives a registered name, because the minter's `free`
// oracle below checks the store, so once "MossyAcorn" is an account the guest pool has lost it.
//
// The 'guest' RESERVED prefix in server/namefilter.js is left in place and still does real work:
// it keeps the fallback names (below) un-registerable and stops anyone calling themselves "Guest".

// Kept for the FALLBACK names only (below), and for anything that still wants to recognise one.
// It is no longer how a guest is identified — the `guest` flag is. Nothing should route on a name.
export const GUEST_PREFIX = 'Guest';

// Does this name sit in the reserved fallback namespace? Case- and punctuation-insensitive, the
// same nameKey discipline the rest of this file uses. NOT a guest test: the ordinary minted name
// ("MossyAcorn") is not in this namespace by design, and callers that want to know whether a
// PLAYER is a guest must read char.guest / p.guest, which is authoritative and unspoofable.
export function isGuestName(name) {
  return nameKey(name).startsWith(GUEST_PREFIX.toLowerCase());
}

// Mint a name no live player and no stored account is using. `taken` is the caller's view of who
// is ONLINE (index.js passes the live player names); the store half is checked here.
//
// `free` is the whole collision rule, in one predicate, and it is deliberately the SAME one the
// old scheme used:
//   · not held by anybody online (guests included — that is what `taken` carries);
//   · not a stored account's name, case-insensitively (`characters` is keyed lowercase, which is
//     the same normalisation authenticate() and checkName's caller use);
//   · not a LOOK-ALIKE of a stored account or a configured owner (nameCollision → nameKey, which
//     strips case, spacing and punctuation) — so a guest cannot be handed "Mossy Acorn" against a
//     registered "MossyAcorn" either.
export function makeGuestName(taken = new Set()) {
  const lower = new Set([...taken].map((n) => String(n).toLowerCase()));
  const free = (n) => !lower.has(n.toLowerCase()) && !characters.has(n.toLowerCase()) && !nameCollision(n);
  const minted = mintGuestName(free);
  if (minted) return minted;
  // FALLBACK, unchanged from the old scheme and reached only if 3600 bases x 98 suffixes are all
  // spoken for — which is ~350,000 names, orders past MAX_PLAYERS. It exists so the loop
  // terminates with an answer rather than a refused join. "Guest " (6) + 4 digits = 10 chars.
  for (let i = 0; i < 200; i++) {
    const n = `${GUEST_PREFIX} ${1000 + Math.floor(Math.random() * 9000)}`;
    if (free(n)) return n;
  }
  return '';
}

export function makeGuestCharacter(look, taken = new Set()) {
  const name = makeGuestName(taken);
  if (!name) return null; // the namespace is saturated — the caller refuses the join
  const char = freshSave(name, look);
  char.guest = true;
  return char;
}

// Returns { ok, char } or { ok:false, reason }  (async — hashing is off-thread).
// opts.minNew (index.js passes MIN_NEW_PASS): the minimum length for a BRAND-NEW account. It is
// enforced INSIDE the create branch, AFTER the scrypt hash, so the caller's pre-auth surface is
// byte-identical for an existing and an unknown name (SEC-5). Callers that omit it (the test
// suite's in-process spawns) keep the old no-floor behaviour.
export async function authenticate(name, pass, look, opts = {}) {
  const key = name.toLowerCase();
  const existing = characters.get(key);
  if (existing) return verifyPass(existing, pass);
  // New-name create. Reserve the key SYNCHRONOUSLY (before the first await) so a concurrent
  // create for the same fresh name is turned away instead of racing us into a double-write:
  // both would otherwise see `undefined`, both hash, and the second `characters.set` would
  // clobber the first with a different salt/hash (M2/A5).
  if (creating.has(key)) return { ok: false, reason: 'That name is being claimed. Try again in a moment.' };
  creating.add(key);
  try {
    const salt = crypto.randomBytes(PARAMS[CURRENT_PV].saltBytes).toString('hex'); // B5b: v2 = 16-byte salt
    const passHash = await hashPass(pass, salt, CURRENT_PV);
    // Re-check after the await: if a create somehow landed while we were hashing, it WON —
    // treat this as a login against that record (same pass → in, wrong pass → rejected),
    // never a clobber. Belt-and-suspenders alongside the synchronous reservation above.
    const won = characters.get(key);
    if (won) return verifyPass(won, pass);
    // SEC-5: the new-account length floor lands HERE — after the hash, so a too-short probe costs
    // the attacker exactly one scrypt (same as a wrong-passphrase probe) and returns exactly the
    // same text. Nothing is written, so a refused attempt still creates no account.
    if (opts.minNew && String(pass || '').length < opts.minNew) return { ok: false, reason: AUTH_FAIL_REASON };
    // 1D: a new record is assembled FROM ITS TWO HALVES rather than typed out as one literal, so
    // the shape of "what an account is" and "what a save is" is visible at the one place both are
    // born. mergeRecord puts the credentials first, which is the key order every existing
    // characters.json already has.
    const credentials = {
      name,
      salt,
      passHash,
      pv: CURRENT_PV, // B5b: scrypt param-version — new accounts are created at v2
    };
    const save = freshSave(name, look);
    const char = mergeRecord(credentials, save);
    const founder = characters.size === 0 && !OFFICIAL_WORLD;
    if (characters.size === 0 && OFFICIAL_WORLD) {
      console.log(`[editor] OFFICIAL_WORLD=1 — founder auto-grant refused for "${name}" (first character on an empty store); configure OWNER_NAMES instead`);
    }
    characters.set(key, char);
    dirty = true;
    return { ok: true, char, created: true, founder };
  } finally {
    creating.delete(key);
  }
}

// ---------------------------------------------------------------------------
// SAVE THIS SQWIRL — a guest becomes an account, in place, mid-session
// ---------------------------------------------------------------------------
//
// The owner, verbatim: "lets say you choose jump in and play and you play for a really long
// session, and you actually do want to save your character. what do you think about the idea of
// adding a 'save this sqwirl' button to the game, that prompts you to add a password and then
// saves it to the permanent server? maybe it also gives you an option to change your name as
// well?"
//
// GUEST PLAY's promise was always "nothing is kept", and that promise is kept here too: nothing
// is kept UNTIL THE PLAYER ASKS. This is the ask. It is the exact inverse of makeGuestCharacter
// (which builds a record and deliberately keeps it out of `characters`) and it is deliberately
// its neighbour in this file, so the one map that decides what is durable has both of its doors
// on the same screen.
//
// WHY IT IS NOT `authenticate()`. authenticate's create branch builds a BRAND-NEW save from
// freshSave() — level 1, empty bag, chapter 0, standing in the tutorial nook. That is precisely
// what a claiming guest must not get: the whole point is the hour they already played. So the
// SAVE half is the live record, untouched, and only the ACCOUNT half is minted. That is the 1D
// credential boundary doing real work rather than decorative work: `writeCredentials` adds the
// salt/hash/pv to a record that already exists, and nothing else in the record is rewritten.
//
// WHAT IT REFUSES, and why each rule is here rather than at the caller:
//   · NOT A GUEST — the first and flattest gate. A real account sending {t:'claim'} would
//     otherwise re-hash its own password from an unauthenticated-shaped frame.
//   · NAME SHAPE — 2..16, and only the characters index.js's normalizeName leaves behind.
//     Normalisation itself is the CALLER's job (index.js normalizes with the same function the
//     register path uses); this is the assertion that it happened, so claimGuest is safe to call
//     from a test or a future caller without a second copy of the transformation.
//   · checkName — the identical moderation + reserved-prefix gate a registration runs. A guest
//     must not be able to reach a name a registration could not.
//   · A CONFIGURED OWNER NAME — refused OUTRIGHT, and this is the one rule that is STRICTER than
//     registration. nameCollision deliberately allows the EXACT owner name through (that is the
//     operator's intended bootstrap: set OWNER_NAMES, then create that character). A guest is an
//     anonymous stranger who presented no credential to get here, so handing them the one name
//     the world grants editor powers to would be HZ-FOUNDER-LAND-GRAB through the side door. The
//     runtime flag is belt-and-braces on the same point: game.js's claimedGuest never recomputes
//     p.isOwner, so even a name that slipped through would not open the editor this session.
//   · TAKEN, and LOOK-ALIKE — case-insensitively against `characters`, then nameCollision. In
//     that order, because nameCollision reports an EXACT existing account as "not a collision"
//     (for it, that is a login). This is also why an UNCHANGED name is checked too: the guest
//     name minter documents that registration wins, so "MossyAcorn" may have become somebody's
//     real account while this guest was playing.
//   · A SHORT PASSWORD — MIN_NEW_PASS, the same floor a new account and a passphrase reset are
//     held to. This IS a brand-new credential; the grandfathered 3-char login minimum has
//     nothing to say about it.
//
// THE RACE, handled exactly as authenticate's create branch handles it: the lowercased key is
// reserved in `creating` BEFORE the first await, and re-checked AFTER the hash, so two claims of
// the same fresh name cannot both land and clobber one another's salt.
//
// HZ-A: the password is never logged, never persisted in plain form, and never returned.

// The refusal texts. Player-readable sentences, no em dashes (test/noemdash.mjs), and exported so
// the client and the test suite quote the ONE string rather than a lookalike of it.
export const CLAIM_NOT_GUEST_REASON = 'Only a guest sqwirl can be saved this way. Yours is already saved.';
export const CLAIM_NAME_SHAPE_REASON = 'Pick a name, 2 to 16 characters.';
export const CLAIM_NAME_RESERVED_REASON = 'That name is reserved. Pick another.';
export const CLAIM_NAME_TAKEN_REASON = 'A sqwirl already has that name. Pick another.';
export const CLAIM_NAME_CLOSE_REASON = 'That name is too close to another sqwirl’s. Pick a different one.';
// Byte-identical to public/js/loginflow.js passwordError('new', …) — the message the creator
// shows. test/claimguest.mjs imports both and asserts they are the same string, so the floor a
// player reads at the title screen and the floor they read in the Save window cannot drift.
export const CLAIM_PASS_REASON = `Pick a password. A new sqwirl needs ${MIN_NEW_PASS} characters or more.`;

// The characters normalizeName (server/index.js) can leave behind, at its own 2..16 bounds.
const CLAIM_NAME_SHAPE = /^[\w \-'!.]{2,16}$/;

// Returns { ok:true, name } or { ok:false, reason }. Async — hashing is off-thread.
export async function claimGuest(char, { name, pass } = {}) {
  if (!char || char.guest !== true) return { ok: false, reason: CLAIM_NOT_GUEST_REASON };
  const asked = typeof name === 'string' ? name.trim() : '';
  const wanted = asked || String(char.name || '');
  if (!CLAIM_NAME_SHAPE.test(wanted) || /\s\s/.test(wanted)) return { ok: false, reason: CLAIM_NAME_SHAPE_REASON };
  const moderation = checkName(wanted);
  if (!moderation.ok) return { ok: false, reason: moderation.reason };
  const key = wanted.toLowerCase();
  if (OWNER_NAMES_ENV.has(key)) return { ok: false, reason: CLAIM_NAME_RESERVED_REASON };
  if (characters.has(key)) return { ok: false, reason: CLAIM_NAME_TAKEN_REASON };
  if (nameCollision(wanted)) return { ok: false, reason: CLAIM_NAME_CLOSE_REASON };
  const pw = String(pass || '');
  if (pw.length < MIN_NEW_PASS) return { ok: false, reason: CLAIM_PASS_REASON };
  if (creating.has(key)) return { ok: false, reason: CLAIM_NAME_TAKEN_REASON };
  creating.add(key);
  try {
    const salt = crypto.randomBytes(PARAMS[CURRENT_PV].saltBytes).toString('hex');
    const passHash = await hashPass(pw, salt, CURRENT_PV);
    // Re-check both facts after the await. A registration may have taken the name while we were
    // hashing (it wins, exactly as the guest-name minter's comment says it does), and a second
    // concurrent claim on the same character may have already converted it.
    if (characters.has(key)) return { ok: false, reason: CLAIM_NAME_TAKEN_REASON };
    if (char.guest !== true) return { ok: false, reason: CLAIM_NOT_GUEST_REASON };
    // The SAVE half is untouched apart from the two fields that are now false/new: the hour of
    // play, the bag, the quests and the position are the same object they were a millisecond ago,
    // which is the entire feature.
    char.guest = false;
    char.lastSeen = Date.now();
    // 1D: the account half is written through the boundary, `name` included — it is the one field
    // on both sides, and this is the moment it becomes a login key rather than a display string.
    writeCredentials(char, { name: wanted, salt, passHash, pv: CURRENT_PV }); // also marks dirty
    characters.set(key, char);
    dirty = true;
    return { ok: true, name: wanted };
  } finally {
    creating.delete(key);
  }
}

// ---------------------------------------------------------------------------
// Ops: offsite-able backup (O1) + durable error log (O2)
// ---------------------------------------------------------------------------

// O1: on each new day (from maybeDailyReset) snapshot characters.json →
// backups/characters-YYYY-MM-DD.json and keep the last 7. Guards against a corrupt
// save silently overwriting the only good copy, and gives the pull-based /admin/export
// something to fall back to. Only on a persistent volume — the local-dev store is
// throwaway, so this also keeps the test/dev tree clean.
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const BACKUP_KEEP = 7;
export function dailyBackup(now) {
  if (!(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH)) return; // dev/test: skip
  try {
    if (!fs.existsSync(FILE)) return;
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const day = new Date(now).toISOString().slice(0, 10);
    const dest = path.join(BACKUP_DIR, `characters-${day}.json`);
    if (!fs.existsSync(dest)) fs.copyFileSync(FILE, dest);
    const old = fs.readdirSync(BACKUP_DIR)
      .filter((f) => /^characters-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    for (const f of old.slice(0, Math.max(0, old.length - BACKUP_KEEP))) {
      try { fs.unlinkSync(path.join(BACKUP_DIR, f)); } catch { /* best-effort */ }
    }
  } catch (e) { console.error('dailyBackup failed:', e?.message || e); }
}

// O1: the pull-based export payload — everything a fresh volume would need to be restored,
// served by GET /admin/export (token-gated in index.js). No third-party creds live on the
// server; the offsite copy is made by a client curl-ing this endpoint on a schedule.
export function exportAll() {
  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const levels = {};
  try {
    for (const f of fs.readdirSync(LEVELS_DRAFT_DIR)) {
      if (f.endsWith('.json') && !f.endsWith('.bak')) levels[f.replace(/\.json$/, '')] = readJson(path.join(LEVELS_DRAFT_DIR, f));
    }
  } catch { /* no levels dir yet */ }
  // A2/H1/HZ-A: strip resumeHash AND resetCodeHash — both are live credential-adjacent secrets
  // (rotated at every welcome / minted per reset) with no business in the offsite export, and not
  // needed to restore an account (a restored player logs in with their passphrase). passHash + salt
  // ARE kept: restore needs them for login continuity. resetCodeExpiresAt (just a timestamp) is
  // harmless and left alone. Shallow-copy, never mutate the store.
  const rawChars = readJson(FILE);
  // 1D: the strip list is CREDENTIAL_SECRETS, declared beside the credential-field list, so
  // adding a rotating secret to a record cannot quietly start exporting it.
  const characters = Array.isArray(rawChars)
    ? rawChars.map((c) => { const out = { ...c }; for (const k of CREDENTIAL_SECRETS) delete out[k]; return out; })
    : rawChars;
  // Export-gap fix: the custom-content stores + uploaded item icons were added in later waves and
  // live ONLY on the volume, so the offsite backup missed them entirely. Include them here so a
  // restore rebuilds a consistent volume. The three custom JSON stores are read RAW (their exact
  // on-disk wrapper shape — {items:[…]} / {floor,struct} / {assets:[…]}) so restore can write them
  // back verbatim to the SAME filenames the boot loaders read (loadCustomItems/Materials/Assets).
  // Custom NPCs are NOT a separate store — the level editor embeds them in level-draft POIs
  // (pois.npcs[key].custom), so they already ride along inside `levels` above.
  const items = readJson(ITEMS_FILE);
  const materials = readJson(MATERIALS_FILE);
  const assets = readJson(ASSETS_FILE);
  // Uploaded flavor icons are binary PNGs (one file per item id under DATA_DIR/itemicons/). JSON
  // can't hold binary, so each is base64-encoded into an { "<id>": "<base64>" } map. Empty/missing
  // dir → {}. Only well-formed `<id>.png` names are read (the same id shape iconPath() enforces).
  const itemicons = {};
  try {
    for (const f of fs.readdirSync(ICONS_DIR)) {
      if (!f.endsWith('.png')) continue;
      const id = f.replace(/\.png$/, '');
      if (!ICON_ID_RE.test(id)) continue;
      try { itemicons[id] = fs.readFileSync(path.join(ICONS_DIR, f)).toString('base64'); } catch { /* skip unreadable icon */ }
    }
  } catch { /* no itemicons dir yet */ }
  let metrics = [];
  try {
    metrics = fs.readFileSync(METRICS_FILE, 'utf8').split('\n').filter(Boolean).slice(-90)
      .map((l) => { try { return JSON.parse(l); } catch { return { raw: l }; } });
  } catch { /* no metrics file yet — telemetry is never load-bearing */ }
  return { exportedAt: new Date().toISOString(), characters, devs: readJson(DEVS_FILE), founder: readJson(FOUNDER_FILE), levels, items, materials, assets, itemicons, metrics };
}

// O2: durable error visibility. Append to DATA_DIR/errors.log (rotate at 1 MB → errors.log.1)
// and count since boot; index.js routes its catch + process handlers here and game.js surfaces
// the count in the owner's editor HUD, so prod errors aren't buried in the platform log alone.
const ERR_FILE = path.join(DATA_DIR, 'errors.log');
const ERR_ROTATE_BYTES = 1024 * 1024;
const ERR_MAX_PER_SEC = 5; // B4 (M6): cap synchronous disk writes on the error hot path
let bootErrorCount = 0;
let errWindowStart = 0;
let errWindowCount = 0;
export function errorCount() { return bootErrorCount; }
export function logError(label, err) {
  bootErrorCount++;
  // B4 (M6): a tight error loop (one bad client's repeated handler throw, a recurring
  // unhandledRejection) must not spin synchronous appendFileSync calls and stall the event loop
  // for everyone. Keep counting, but above ~5/sec skip the file write — the console still has it
  // (recordError already console.error'd), and the count still surfaces in the owner's HUD.
  const now = Date.now();
  if (now - errWindowStart > 1000) { errWindowStart = now; errWindowCount = 0; }
  if (++errWindowCount > ERR_MAX_PER_SEC) {
    if (errWindowCount === ERR_MAX_PER_SEC + 1) console.error(`   ⚠️  logError rate cap hit (>${ERR_MAX_PER_SEC}/s) — coalescing to console-only until the storm passes.`);
    return;
  }
  const line = `${new Date().toISOString()} ${label}: ${err?.stack || err?.message || err}\n`;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    try { if (fs.statSync(ERR_FILE).size > ERR_ROTATE_BYTES) fs.renameSync(ERR_FILE, ERR_FILE + '.1'); } catch { /* no file yet */ }
    fs.appendFileSync(ERR_FILE, line);
  } catch { /* best-effort — the console still has it */ }
}

// P7-7: append one JSON line of daily telemetry to metrics.jsonl. Best-effort (same spirit as
// logError) — a telemetry write must never break the daily rollover. No external service.
const METRICS_FILE = path.join(DATA_DIR, 'metrics.jsonl');
export function appendMetrics(obj) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(METRICS_FILE, JSON.stringify(obj) + '\n');
  } catch { /* best-effort — telemetry is never load-bearing */ }
}
