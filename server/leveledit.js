// Owner-gated level saving for the in-game editor. Validates the edited dungeon is
// still beatable BEFORE persisting (the live mirror of the CI reachability gate),
// writes a draft to the volume, re-registers it, and rebuilds the live zone so server
// collision matches the new geometry. 'export' mode just returns the canonical JSON
// for the owner to commit to git (the real publish path to production).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZONE_DEFS, registerBakedLevel, findLandingSpot, resolveHeight, bodyFits, hasEscape } from '../shared/dungeon.js';
import { deserializeDungeon, serializeDungeon, stringifyLevel, MAX_LEVEL_CELLS } from '../shared/levelformat.js';
import { checkSaveGate } from '../shared/reachability.js';
import { addExit, idx, inBounds } from '../shared/leveledit.js';
import { S, send, broadcastZone, bumpLevelVersion, seedLevelVersion } from './state.js';
import {
  DATA_DIR, saveLevel, addCustomZone, renameCustomZone, removeCustomZone, deleteLevelDraft, pinLevel,
  listLevelHistory, levelHistoryEntry, readLevelHistoryFile, getCustomZonesCached,
} from './persistence.js';
import { buildOneZone, blockedPatrolsOf } from './zones.js';
import { onOwnerPlaced } from './companions.js';
import { EDITOR_ENABLED, travel, zoneListPayload, publicPlayer } from './game.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// SEC: ZONE_DEFS is a plain object, so a bare `ZONE_DEFS[zoneId]` truthiness test accepts every
// Object.prototype member — 'constructor', '__proto__', 'toString', 'valueOf' all read as
// "known zone". That let a crafted savezone/levelrestore write a junk zone file named after a
// prototype key (and, in handleSaveZone, read `.gen` off Object.prototype's constructor).
// Own-property only, everywhere a zone id arrives from the wire.
const knownZone = (zoneId) => Object.prototype.hasOwnProperty.call(ZONE_DEFS, zoneId);

// Cap the custom-zone store the way every other custom store is capped (MAX_CUSTOM_ITEMS=64,
// MAX_CUSTOM_PER_TABLE=64, MAX_CUSTOM_ASSETS=64). handleNewZone had NO cap at all, and each zone
// costs a level draft plus up to 32 history snapshots on the volume — an owner-authenticated but
// scripted/compromised client could fill the disk and the zone map without bound.
const MAX_CUSTOM_ZONES = 64;
const COMMITTED_LEVELS_DIR = path.join(HERE, '..', 'shared', 'levels'); // the git-reviewed source /levelrevert falls back to
const LEVELS_DRAFT_DIR = path.join(DATA_DIR, 'levels');

// Rebuild a single zone from the (now re-registered) geometry, keeping its occupants.
function rebuildZone(zoneId) {
  const old = S.zones.get(zoneId);
  const fresh = buildOneZone(zoneId, S.worldSeed);
  if (old) { fresh.players = old.players; fresh.bossLock = 0; }
  S.zones.set(zoneId, fresh);
  return fresh;
}

// --- The occupant sweep -----------------------------------------------------
// A live geometry edit could ENTOMB whoever was standing there. rebuildZone carries over the
// set of player IDS and nothing else: no `p.elev =` anywhere in server/game.js is a
// geometry-change handler (they are all travel, movement, dash, fall, climb, /unstick or
// respawn) and there is no per-tick re-resolve of a player's footing. So the server left a
// player exactly where they were while the tile under them turned solid.
//
// The CLIENT already rescues itself on 'zoneupdated' (public/js/net.js — findLandingSpot then
// teleport), which made it worse rather than better: the client moved and the server did not,
// so the client's next {t:'m'} was validated against the STALE server-side p.x/p.z, usually
// exceeded maxDist and got truncated (rubber-band, server/game.js handleMove), and where the
// stale position sat inside solid, canMoveTo refused every direction — a wedge escapable only
// via /unstick (3-minute cooldown) or death. checkZoneReachable does not help: it validates
// the ZONE, not its OCCUPANTS.
//
// Fix: run the SAME findLandingSpot the client runs, on the freshly rebuilt dungeon, and write
// the result server-side. Two properties make that correct rather than a patch:
//   1. findLandingSpot is deterministic in (d, x, z, refH) and is explicitly the function
//      client and server converge on (shared/dungeon.js) — running it on both sides means they
//      AGREE instead of racing. Do not "improve" one side's inputs without the other.
//   2. it only ever settles you level or DOWN, never lifts you up a ledge, so a sweep can never
//      launch a player on top of the geometry that just appeared.
// The reposition rides /unstick's existing shape (write x/z/elev, onOwnerPlaced, re-use the
// 'respawn' event to snap every viewer) — no new wire message, so no new PROTO surface. And the
// 'respawn' event is authoritative on the receiving client too, which is what keeps the two
// sides converged whichever order the client processes it and 'zoneupdated' in.
//
// Skipped deliberately:
//   · dead players — the client's 'respawn' handler clears `dead` and hides the death overlay,
//     so sweeping a corpse would resurrect it on screen. Their respawn re-resolves footing.
//   · climbing players — a latch is owned by tickClimb, which already handles exactly this case
//     ("the column was edited away — safe drop", server/game.js). Two handlers writing one
//     player's position is how a latch desyncs.
// LAST RESORT: if the spiral finds nothing AND the player genuinely cannot stand where they are,
// they are entombed with no reachable footing — fall back to the zone spawn, which is precisely
// what /unstick does for this situation, minus the cooldown they should not have to pay for
// someone else's edit.
function sweepOccupants(zone) {
  const moved = [];
  for (const pid of zone.players) {
    const p = S.players.get(pid);
    if (!p || p.zone !== zone.id || p.dead || p.climbing) continue;
    const d = zone.dungeon;
    const spot = findLandingSpot(d, p.x, p.z, p.elev);
    if (spot) {
      p.x = spot.x;
      p.z = spot.z;
      p.elev = resolveHeight(d, p.x, p.z, p.elev) ?? p.elev;
    } else if (!bodyFits(d, p.x, p.z, p.elev) || !hasEscape(d, p.x, p.z, p.elev)) {
      p.x = zone.spawnWorld.x;
      p.z = zone.spawnWorld.z;
      p.elev = resolveHeight(d, p.x, p.z, 0) ?? 0;
    } else {
      continue; // standing fine — no write, no broadcast
    }
    onOwnerPlaced(p); // a same-zone reposition skips placeInZone, so the sqwarrior needs the hook directly
    broadcastZone(zone.id, { t: 'ev', k: 'respawn', p: publicPlayer(p) });
    send(S.sockets.get(p.id), { t: 'toast', msg: '🏗️ The ground moved under you. Hopped to steadier footing.' });
    moved.push(p);
  }
  return moved;
}

// LP3: reseed each zone's in-memory level-version counter (state.js) from its persisted
// draft's `_meta.lv`, so a restart can't make a stale client's cached version look current.
// Called once from index.js right after loadBakedLevels.
export function seedLevelVersions() {
  let files;
  try { files = fs.readdirSync(LEVELS_DRAFT_DIR); } catch { return; }
  for (const f of files) {
    if (!f.endsWith('.json')) continue; // skips the history/ dir too (no .json suffix on a dir)
    const zoneId = f.replace(/\.json$/, '');
    try {
      const lv = JSON.parse(fs.readFileSync(path.join(LEVELS_DRAFT_DIR, f), 'utf8'))?._meta?.lv;
      seedLevelVersion(zoneId, lv);
    } catch { /* unreadable draft — leave at 0, next save re-stamps it */ }
  }
}

// The one choke-point every zone-geometry write goes through: bump the version, stamp
// _meta, persist (which itself snapshots the outgoing draft to history first), re-register
// the baked source, rebuild the live zone, and (LP2) broadcast the update to occupants so
// every connected client re-meshes in place instead of drifting until their next refresh.
// Used by save, restore, and revert alike so they all get identical behavior for free.
function commitLevel(zoneId, canonicalObj, by) {
  const lv = bumpLevelVersion(zoneId);
  const withMeta = { ...canonicalObj, _meta: { savedAt: new Date().toISOString(), by, lv } };
  saveLevel(zoneId, stringifyLevel(withMeta));
  registerBakedLevel(zoneId, withMeta);
  const zone = rebuildZone(zoneId);
  // Re-place anyone the new geometry entombed BEFORE announcing the update, so the
  // authoritative position is already on the wire when clients start their own rescue.
  const moved = sweepOccupants(zone);
  broadcastZone(zoneId, { t: 'zoneupdated', zone: zoneId, lv });
  return { lv, zone, moved };
}

function readCommittedLevel(zoneId) {
  try { return JSON.parse(fs.readFileSync(path.join(COMMITTED_LEVELS_DIR, `${zoneId}.json`), 'utf8')); }
  catch { return null; }
}
function currentDraftMeta(zoneId) {
  try { return JSON.parse(fs.readFileSync(path.join(LEVELS_DRAFT_DIR, `${zoneId}.json`), 'utf8'))._meta || null; }
  catch { return null; }
}
function liveCanonical(zoneId) {
  const zone = S.zones.get(zoneId);
  if (!zone) return null;
  return { id: zoneId, gen: (ZONE_DEFS[zoneId] && ZONE_DEFS[zoneId].gen) || 'custom', ...serializeDungeon(zone.dungeon) };
}
// Crude line-diff + a few structural counts — "enough at our scale" per the plan (CoreProtect/
// SL both just show a coarse before/after, not a full geometry diff viewer).
function deltaSummary(liveObj, otherObj) {
  const { _meta: _lm, ...liveClean } = liveObj || {};
  const { _meta: _om, ...otherClean } = otherObj || {};
  const liveLines = stringifyLevel(liveClean).split('\n');
  const otherLines = stringifyLevel(otherClean).split('\n');
  let changed = 0;
  const max = Math.max(liveLines.length, otherLines.length);
  for (let i = 0; i < max; i++) if (liveLines[i] !== otherLines[i]) changed++;
  return {
    changed,
    exitDelta: (otherClean.exits?.length || 0) - (liveClean.exits?.length || 0),
    propDelta: (otherClean.props?.length || 0) - (liveClean.props?.length || 0),
    spawnChanged: JSON.stringify(otherClean.spawn) !== JSON.stringify(liveClean.spawn),
  };
}
function fmtDelta(n) { return `${n >= 0 ? '+' : ''}${n}`; }

function sendToast(sock, msg) { send(sock, { t: 'toast', msg }); }
function sendSys(sock, text) { send(sock, { t: 'chat', id: 0, name: '', text }); }

// Re-validate reachability on anything about to go live via restore/revert — the same
// guardrail handleSaveZone applies on a fresh edit (HZ-LP1: never let a bad state ship,
// even one that's just being brought BACK).
function reachabilityFailureReason(obj) {
  try {
    const check = checkSaveGate(deserializeDungeon(obj));
    if (check.ok) return null;
    return `Not beatable — ${check.failures.slice(0, 4).map((f) => `${f.kind}:${f.label}`).join(', ')}`;
  } catch {
    return 'Malformed level data.';
  }
}

// zoneId -> { kind: 'restore'|'revert', n, expiresAt, stagedBy } — two-step confirm staging
// (Roblox's restore-never-auto-publishes model, researched into the plan). Global per zone,
// not per-player: any owner can confirm what another owner staged, matching a review step.
const pendingLevelActions = new Map();
const LEVEL_ACTION_STAGE_MS = 60000;

// --- /levelhistory <zone> ----------------------------------------------------
function cmdLevelHistory(p, sock, zoneId) {
  if (!knownZone(zoneId)) { sendToast(sock, 'Unknown zone.'); return; }
  const list = listLevelHistory(zoneId);
  if (!list.length) { sendToast(sock, `No saved history yet for "${zoneId}".`); return; }
  sendSys(sock, `📜 History for ${zoneId} (newest first, ${list.length} snapshot${list.length === 1 ? '' : 's'}):`);
  for (const e of list.slice(0, 20)) {
    sendSys(sock, `  #${e.index}  ${e.at}  by ${e.by}${e.pinned ? `  📌 ${e.label}` : ''}`);
  }
}

// --- /levelpin <zone> [label] -------------------------------------------------
function cmdLevelPin(p, sock, zoneId, labelParts) {
  if (!knownZone(zoneId)) { sendToast(sock, 'Unknown zone.'); return; }
  const label = labelParts.join(' ').trim() || new Date().toISOString().slice(0, 10);
  const result = pinLevel(zoneId, label, p.char.name);
  if (!result.ok) { sendToast(sock, result.reason); return; }
  sendToast(sock, `📌 Pinned "${zoneId}" as "${label}" — exempt from the rolling 20-save prune.`);
}

// --- /levelrestore <zone> <n|confirm> ----------------------------------------
function cmdLevelRestore(p, sock, zoneId, arg) {
  if (!knownZone(zoneId)) { sendToast(sock, 'Unknown zone.'); return; }
  if (!arg) { sendToast(sock, 'Usage: /levelrestore <zone> <n>   (list snapshots with /levelhistory <zone>)'); return; }

  if (arg.toLowerCase() === 'confirm') {
    const staged = pendingLevelActions.get(zoneId);
    if (!staged || staged.kind !== 'restore' || Date.now() > staged.expiresAt) {
      sendToast(sock, 'No pending restore to confirm (or it expired after 60s) — run /levelrestore <zone> <n> again.');
      return;
    }
    pendingLevelActions.delete(zoneId);
    // LP3 fix: resolve by the STAGED FILE, never by re-resolving staged.n against the current
    // history list — see the staging comment above for why re-resolving by index is unsafe.
    const raw = readLevelHistoryFile(zoneId, staged.file);
    let snapshotObj;
    try { snapshotObj = raw && JSON.parse(raw); } catch { snapshotObj = null; }
    if (!snapshotObj) { sendToast(sock, 'Could not read that snapshot.'); return; }
    const badReason = reachabilityFailureReason(snapshotObj);
    if (badReason) { sendToast(sock, `Restore refused — the snapshot fails the live reachability check: ${badReason}`); return; }
    const { lv } = commitLevel(zoneId, snapshotObj, p.char.name);
    sendToast(sock, `⏪ Restored "${zoneId}" to snapshot #${staged.n} (${staged.at} by ${staged.by}) — now live as v${lv}. The version it replaced was snapshotted too, so this is itself undoable.`);
    return;
  }

  const n = Number(arg);
  if (!Number.isInteger(n) || n < 1) { sendToast(sock, 'Give a snapshot number from /levelhistory <zone>.'); return; }
  const entry = levelHistoryEntry(zoneId, n);
  if (!entry) { sendToast(sock, `No snapshot #${n} for "${zoneId}" — check /levelhistory <zone>.`); return; }
  const raw = readLevelHistoryFile(zoneId, entry.file);
  let snapshotObj;
  try { snapshotObj = raw && JSON.parse(raw); } catch { snapshotObj = null; }
  if (!snapshotObj) { sendToast(sock, 'Could not read that snapshot.'); return; }
  const live = liveCanonical(zoneId);
  const delta = deltaSummary(live, snapshotObj);
  const meta = currentDraftMeta(zoneId);
  const newerCount = n - 1;
  // LP3 fix: stage the resolved FILE (+ its at/by), not just the index n — n is only meaningful
  // against THIS instant's history list, and a save during the 60s staging window shifts every
  // later index by one (history is newest-first, so the new save becomes #1). Confirm must
  // restore what was actually PREVIEWED here, not whatever index n happens to point at later.
  pendingLevelActions.set(zoneId, { kind: 'restore', n, file: entry.file, at: entry.at, by: entry.by, expiresAt: Date.now() + LEVEL_ACTION_STAGE_MS, stagedBy: p.char.name });
  sendSys(sock, `⚠️ Preview: restoring "${zoneId}" to snapshot #${n} (${entry.at} by ${entry.by}) discards ${newerCount} save(s) since — newest by ${meta?.by || 'unknown'} at ${meta?.savedAt || 'unknown'}.`);
  sendSys(sock, `   Delta vs live: ~${delta.changed} line(s) differ, exits ${fmtDelta(delta.exitDelta)}, props ${fmtDelta(delta.propDelta)}${delta.spawnChanged ? ', spawn moved' : ''}.`);
  sendToast(sock, `Run  /levelrestore ${zoneId} confirm  within 60s to apply (this itself is undoable).`);
}

// --- /levelrevert <zone|confirm> ----------------------------------------------
function cmdLevelRevert(p, sock, zoneId, arg) {
  if (!knownZone(zoneId)) { sendToast(sock, 'Unknown zone.'); return; }

  if ((arg || '').toLowerCase() === 'confirm') {
    const staged = pendingLevelActions.get(zoneId);
    if (!staged || staged.kind !== 'revert' || Date.now() > staged.expiresAt) {
      sendToast(sock, 'No pending revert to confirm (or it expired after 60s) — run /levelrevert <zone> again.');
      return;
    }
    pendingLevelActions.delete(zoneId);
    const committed = readCommittedLevel(zoneId);
    if (!committed) { sendToast(sock, `"${zoneId}" has no committed file to revert to.`); return; }
    const badReason = reachabilityFailureReason(committed);
    if (badReason) { sendToast(sock, `Revert refused — the committed file fails the live reachability check: ${badReason}`); return; }
    const lv = bumpLevelVersion(zoneId);
    deleteLevelDraft(zoneId); // snapshots the outgoing draft to history, then removes it
    registerBakedLevel(zoneId, committed);
    rebuildZone(zoneId);
    broadcastZone(zoneId, { t: 'zoneupdated', zone: zoneId, lv }); // LP2: live occupants re-mesh in place
    sendToast(sock, `🗑 Reverted "${zoneId}" to the committed (git) version — now live as v${lv}. The prior draft was snapshotted to history first.`);
    return;
  }

  const draftFile = path.join(LEVELS_DRAFT_DIR, `${zoneId}.json`);
  if (!fs.existsSync(draftFile)) { sendToast(sock, `"${zoneId}" has no live draft — it's already the committed version.`); return; }
  const committed = readCommittedLevel(zoneId);
  if (!committed) { sendToast(sock, `"${zoneId}" has no committed file (it's a custom map) — use /levelrestore instead.`); return; }
  const live = liveCanonical(zoneId);
  const delta = deltaSummary(live, committed);
  const meta = currentDraftMeta(zoneId);
  pendingLevelActions.set(zoneId, { kind: 'revert', expiresAt: Date.now() + LEVEL_ACTION_STAGE_MS, stagedBy: p.char.name });
  sendSys(sock, `⚠️ Preview: reverting "${zoneId}" to the committed (git) version — discards the live draft (last saved by ${meta?.by || 'unknown'} at ${meta?.savedAt || 'unknown'}).`);
  sendSys(sock, `   Delta vs live: ~${delta.changed} line(s) differ, exits ${fmtDelta(delta.exitDelta)}, props ${fmtDelta(delta.propDelta)}${delta.spawnChanged ? ', spawn moved' : ''}.`);
  sendToast(sock, `Run  /levelrevert ${zoneId} confirm  within 60s to apply (this itself is undoable — the draft is snapshotted first).`);
}

// Dispatches /levelhistory, /levelpin, /levelrestore, /levelrevert — the same owner gate as
// the editor + moderation commands. Returns true if the text was one of these (consumed),
// so index.js's chat handler won't broadcast it. Checked BEFORE game.handleChatCommand.
export function handleLevelChatCommand(p, text) {
  const parts = text.trim().split(/\s+/);
  const cmd = parts[0].toLowerCase();
  if (cmd !== '/levelhistory' && cmd !== '/levelpin' && cmd !== '/levelrestore' && cmd !== '/levelrevert') return false;
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !p.isOwner) { sendToast(sock, 'Only owners can use level history commands.'); return true; }
  const zoneId = String(parts[1] || '');
  if (!zoneId) { sendToast(sock, `Usage: ${cmd} <zone> ...`); return true; }
  if (cmd === '/levelhistory') cmdLevelHistory(p, sock, zoneId);
  else if (cmd === '/levelpin') cmdLevelPin(p, sock, zoneId, parts.slice(2));
  else if (cmd === '/levelrestore') cmdLevelRestore(p, sock, zoneId, parts[2]);
  else if (cmd === '/levelrevert') cmdLevelRevert(p, sock, zoneId, parts[2]);
  return true;
}

export function handleSaveZone(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !p.isOwner) { send(sock, { t: 'zonesaved', ok: false, reason: 'Not authorized to edit.' }); return; }

  const zoneId = String(msg.zone || '');
  if (!knownZone(zoneId)) { send(sock, { t: 'zonesaved', ok: false, reason: 'Unknown zone.' }); return; }

  let d;
  let canonicalObj;
  try {
    // SEC: the dimension gate now lives at the TOP of deserializeDungeon (shared/levelformat.js),
    // BEFORE it reserves — and `.fill(-1)`-writes — ~9 bytes/cell of typed arrays. Checking it
    // here, AFTER the call, was too late to matter: a 200-byte {"W":200000,"H":10000} committed the
    // process to ~18 GB, which under our container memory limit is an OOM kill (uncatchable — this
    // very try/catch never ran, and every connected player went down with the process). Kept as a
    // redundant assert so the intent stays visible at the call site.
    d = deserializeDungeon(msg.dungeon);
    if (!d.W || !d.H || d.W * d.H > MAX_LEVEL_CELLS) throw new Error('bad dimensions');
    canonicalObj = { id: zoneId, gen: ZONE_DEFS[zoneId].gen, ...serializeDungeon(d) };
  } catch {
    send(sock, { t: 'zonesaved', ok: false, reason: 'Malformed level data.' });
    return;
  }

  // EDITOR E2E C2: A SAVE MUST BELONG TO THE MAP IT NAMES. The editor saves whatever dungeon it
  // is holding under whatever zone id the client says it is in, and those two can disagree: when a
  // zone failed to load on the client (＋ New map did, every time, before the C1 fix), the picker
  // named the new map while the editor still held the one it came from, and a Save wrote the old
  // map's geometry, doors and all, over the new one with a green "✓ Saved". Nothing in the editor
  // can change a map's dimensions (no op in shared/leveledit.js writes W or H), so a size that
  // differs from the live zone is proof the save is for a different map. Refused for export too:
  // an export of the wrong map is a wrong file someone may commit. A future map-resize tool must
  // go through its own message rather than relax this. (The client refuses first, by dungeon id,
  // in editor.js sendSave; this is the server half, which also covers a same-size wrong map only
  // as far as the size goes.)
  const live = S.zones.get(zoneId);
  if (live && live.dungeon && (live.dungeon.W !== d.W || live.dungeon.H !== d.H)) {
    const name = (live.def && live.def.name) || zoneId;
    send(sock, { t: 'zonesaved', ok: false, reason: `This is not ${name}: the editor is showing a different map (${d.W}×${d.H}; ${name} is ${live.dungeon.W}×${live.dungeon.H}). Nothing was saved. Reload the page, then open ${name} again.` });
    return;
  }

  // The guardrail: never persist a zone the player can't traverse. TREE WORLD V2: "traverse" is a
  // ground squirrel's honest walking, climbing and jumping (shared/reachability.js checkSaveGate),
  // so a limb reached only by climbing the trunk saves; nothing a squirrel cannot reach does.
  const check = checkSaveGate(d);
  if (!check.ok) {
    const why = check.failures.slice(0, 4).map((f) => `${f.kind}:${f.label}`).join(', ');
    send(sock, { t: 'zonesaved', ok: false, reason: `Not beatable — ${why}`, failures: check.failures });
    return;
  }

  // Export: hand back the canonical JSON to commit to git; do not touch the live zone.
  // EDITOR E2E M10: an editor-made map's file carries its name, so a committed copy can define the
  // map on a deploy whose volume has never heard of it (server/levels.js committedCustomZones).
  if (msg.mode === 'export') {
    const exportObj = canonicalObj.gen === 'custom' && ZONE_DEFS[zoneId].name ? { id: zoneId, gen: 'custom', name: ZONE_DEFS[zoneId].name, ...serializeDungeon(d) } : canonicalObj;
    send(sock, { t: 'zoneexport', zone: zoneId, json: stringifyLevel(exportObj) });
    return;
  }

  // Save: persist a draft to the volume (history-snapshotting the outgoing version, bumping
  // the level version, and stamping _meta — LP3's commitLevel), re-register, and rebuild.
  let result;
  try {
    result = commitLevel(zoneId, canonicalObj, p.char.name);
  } catch (err) {
    send(sock, { t: 'zonesaved', ok: false, reason: `Save failed: ${err.message}` });
    return;
  }
  const swept = result.moved.length ? `, re-placed ${result.moved.length} occupant${result.moved.length === 1 ? '' : 's'}` : '';
  console.log(`[leveledit] ${p.char.name} saved zone ${zoneId} v${result.lv} (${check.pct}% reachable${swept})`);
  send(sock, { t: 'zonesaved', ok: true, zone: zoneId, json: stringifyLevel(canonicalObj) });

  const blocked = blockedPatrolsOf(result.zone);
  if (blocked.length) {
    sendToast(sock, `⚠ ${blocked.length} patrol loop${blocked.length === 1 ? '' : 's'} no longer clear: ${blocked.map((b) => b.key).join(', ')}`);
    for (const b of blocked) sendSys(sock, `· patrol '${b.key}' — ${b.why}`);
  }
}

// --- dev map picker: teleport the editor to any existing map (owner-only) ---
export function handleDevZone(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !p.isOwner) { send(sock, { t: 'toast', msg: 'Not authorized.' }); return; }
  const zid = String(msg.zone || '');
  if (!S.zones.has(zid)) { send(sock, { t: 'toast', msg: 'No such map.' }); return; }
  if (zid === p.zone) return;
  travel(p, zid); // arrive at the map's spawn; client re-renders the new zone
  send(sock, { t: 'toast', msg: `Now editing ${(S.zones.get(zid).def && S.zones.get(zid).def.name) || zid}.` });
}

// A starter map from a template — all beatable, spawn in the middle, wall border.
//   pad      — open floor pad (default)
//   room     — a tighter walled room
//   clearing — outdoor field with a pond + a few trees
const NEW_MAP_SIZES = [30, 48, 64];
function templateDungeon(template, W = 30, H = 30) {
  const tiles = new Uint8Array(W * H); // 0 = wall
  const d = { W, H, tiles, heights: new Float32Array(W * H), bridges: new Float32Array(W * H).fill(-1), rooms: [], spawn: { tx: W >> 1, ty: H >> 1 }, exits: [], pois: {}, props: [] };
  const fill = (m) => { for (let ty = m; ty < H - m; ty++) for (let tx = m; tx < W - m; tx++) tiles[ty * W + tx] = 1; };
  if (template === 'room') {
    fill(6);
  } else if (template === 'clearing') {
    fill(3);
    const cx = Math.round(W * 0.66), cy = Math.round(H * 0.33);
    for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) if (Math.hypot(tx - cx, ty - cy) < 4) tiles[ty * W + tx] = 0;
    d.pois.pond = { tx: cx, ty: cy, r: 4.5 };
    let pc = 0;
    for (const [ax, ay] of [[6, 6], [W - 7, 7], [7, H - 7], [W - 8, H - 8], [W >> 1, 6]]) if (tiles[ay * W + ax] === 1) d.props.push({ id: 't' + (pc++), kind: 'tree', tx: ax, ty: ay, rot: 0, scale: 1 });
  } else {
    fill(4); // 'pad'
  }
  return d;
}
function uniqueZoneId(name) {
  let base = 'm-' + String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 22);
  if (base === 'm-') base = 'm-map';
  let id = base, n = 2;
  while (ZONE_DEFS[id] || S.zones.has(id)) id = `${base}-${n++}`;
  return id;
}
// SEC: a custom zone NAME was only trimmed + length-capped, never escaped — and it travels to the
// Vista window's innerHTML sink on the client. This is the INPUT side of that fix (the client sink
// is hardened separately): drop control characters and strip the markup metacharacters outright,
// so nothing that could open a tag or an entity is ever stored, persisted to customzones.json, or
// re-broadcast in the zone list. Mirrors sanitizeName/sanitizeLabel in assets.js/palette.js
// (control-char filter + whitespace collapse + cap), with the markup strip added.
const ZONE_NAME_MAX = 40;
function sanitizeZoneName(name) {
  const s = Array.from(String(name == null ? '' : name))
    .filter((ch) => { const c = ch.codePointAt(0); return c >= 32 && c !== 127; })
    .join('')
    .replace(/[<>&"'`\\]/g, '')   // markup/attribute metacharacters — never stored, so never rendered
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, ZONE_NAME_MAX);
  return s || 'New Map';
}

// --- create a brand-new map (owner-only): register it live + persist + edit it ---
export function handleNewZone(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !p.isOwner) { send(sock, { t: 'toast', msg: 'Not authorized.' }); return; }
  // SEC: bound the store like every other custom store (see MAX_CUSTOM_ZONES above). Counted off
  // the persisted manifest — the same list that is replayed into ZONE_DEFS at boot — so the cap
  // survives a restart instead of resetting with the process.
  if (getCustomZonesCached().length >= MAX_CUSTOM_ZONES) {
    send(sock, { t: 'toast', msg: `Reached the ${MAX_CUSTOM_ZONES}-map limit — delete a custom map before creating another.` });
    return;
  }
  const name = sanitizeZoneName(msg.name);
  const id = uniqueZoneId(name);
  // EDITOR E2E F4: the size the creator picked (an optional `size` on newzone; an older client
  // sends none and gets the old 30). Only the offered sizes are accepted, never a raw number.
  const size = NEW_MAP_SIZES.includes(Number(msg.size)) ? Number(msg.size) : 30;
  const dungeon = templateDungeon(String(msg.template || 'pad'), size, size);
  const canonical = { id, gen: 'custom', ...serializeDungeon(dungeon) };
  ZONE_DEFS[id] = { id, name, safe: true, gen: 'custom' };   // make it loadable + travelable
  addCustomZone(id, name);                                   // manifest → rebuilt at next boot
  // EDITOR E2E C1: through commitLevel, like every other geometry write. This used to register,
  // build and persist by hand, which skipped the level-version bump: the new map went out at
  // lv 0, the client (which learned its level list from index.json at page load and has never
  // heard of this id) saw "nothing newer than what I have", fetched nothing, and generateZone
  // threw on `ZONE_DEFS[id].gen` for an id it has no definition for, leaving the editor holding
  // the previous map under the new map's name (C2, refused in handleSaveZone above). commitLevel
  // stamps _meta, persists, registers, builds the live zone and bumps lv to 1, so the travel
  // below carries lv 1 and the client's 'zone' handler fetches the level before it builds.
  commitLevel(id, canonical, p.char.name);
  travel(p, id);                                             // drop the owner in to edit it
  send(sock, { t: 'zonelist', zones: zoneListPayload() });   // refresh the picker
  send(sock, { t: 'toast', msg: `🗺 Created "${name}" — now editing it.` });
}

// --- link two maps with a bidirectional door (owner-only) -------------------
// Re-serialize a (live, mutated) zone's dungeon and commit it.
//
// EDITOR E2E C3/C4: this used to register + save + rebuild by hand, skipping commitLevel. That
// skipped three things at once: the level-version bump, the _meta stamp, and the 'zoneupdated'
// broadcast. Without the bump, the owner's own client (travelled back into the map right after a
// link) saw no newer version, rebuilt the map from its stale copy, and showed no door; a Save of
// that stale copy then deleted the door from the server, leaving the far side's return door
// pointing at nothing. Without _meta, history and the boot warning read "saved unknown time by
// unknown". Without the broadcast, players standing in either map never saw the door appear.
// commitLevel is the one choke point every other geometry write already goes through.
function persistZone(zoneId, by) {
  const d = S.zones.get(zoneId).dungeon;
  const canonical = { id: zoneId, gen: (ZONE_DEFS[zoneId] && ZONE_DEFS[zoneId].gen) || 'custom', ...serializeDungeon(d) };
  commitLevel(zoneId, canonical, by);
}
const isDoorAt = (d, tx, ty) => (d.exits || []).some((e) => e.tx === tx && e.ty === ty);
const isPlainFloor = (d, tx, ty) => inBounds(d, tx, ty) && d.tiles[idx(d, tx, ty)] === 1 && !isDoorAt(d, tx, ty);
// EDITOR E2E M7: WHERE A LINKED DOOR LANDS YOU. Every hand-authored exit in shared/levels points
// its toTile one tile BESIDE the far door, never onto it (checked across all committed levels: 0
// of 6 land on a door). The link dialog pointed toTile AT the far door, so every arrival stood on
// a door back and was carried out again the moment portalLockUntil (2.5 s) ran out, and a player
// walking away from the spawn crossed the stack of return doors beside it. The landing is now a
// free floor neighbour of the door, preferring the one nearest the map's spawn (into the map).
function landingBeside(d, door) {
  const near = [];
  for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const tx = door.tx + dx, ty = door.ty + dy;
    if (isPlainFloor(d, tx, ty)) near.push({ tx, ty, dist: Math.abs(tx - d.spawn.tx) + Math.abs(ty - d.spawn.ty) + (dx && dy ? 0.5 : 0) });
  }
  if (!near.length) return { tx: door.tx, ty: door.ty };
  near.sort((a, b) => a.dist - b.dist);
  return { tx: near[0].tx, ty: near[0].ty };
}
// EDITOR E2E M7: WHERE THE RETURN DOOR GOES. It used to be the free floor tile nearest the far
// map's spawn, i.e. touching it, and every further link added another one beside the last, so a
// map linked three times had three doors in a row next to its spawn. Now: the generators' own rule
// for a return exit (shared/dungeon.js exitNearSpawn, ARRIVAL_YAW_AWAY): two to six tiles from the
// spawn, the away side (−x, −y) first so the open floor sits between the door and the camera, on
// plain floor with a free tile beside it to land on, and never touching another door.
function returnDoorTile(d) {
  const { tx: sx, ty: sy } = d.spawn;
  const ok = (tx, ty) => isPlainFloor(d, tx, ty)
    && !(tx === sx && ty === sy)
    && !(d.exits || []).some((e) => Math.max(Math.abs(e.tx - tx), Math.abs(e.ty - ty)) <= 1)
    && [[0, 1], [1, 0], [0, -1], [-1, 0]].some(([dx, dy]) => isPlainFloor(d, tx + dx, ty + dy));
  for (let k = 2; k <= 6; k++) {
    for (const [dx, dy] of [[-1, 0], [0, -1], [1, 0], [0, 1]]) {
      const tx = sx + dx * k, ty = sy + dy * k;
      if (ok(tx, ty)) return { tx, ty };
    }
  }
  for (let r = 2; r < 14; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      if (ok(sx + dx, sy + dy)) return { tx: sx + dx, ty: sy + dy };
    }
  }
  for (let r = 1; r < 14; r++) { // a cramped map: any plain floor that is not the spawn
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      if (isPlainFloor(d, sx + dx, sy + dy)) return { tx: sx + dx, ty: sy + dy };
    }
  }
  return { tx: sx, ty: sy };
}
// The far door paired with a near door: an exit back to `from` whose landing is at or beside the
// near door's tile (both the old on-the-door and the new beside-the-door convention pair this way).
function pairedFarDoors(farD, from, nearTile) {
  return (farD.exits || []).filter((e) => e.to === from && e.toTile
    && Math.max(Math.abs(e.toTile.tx - nearTile.tx), Math.abs(e.toTile.ty - nearTile.ty)) <= 1);
}
export function handleLinkPortal(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !p.isOwner) { send(sock, { t: 'toast', msg: 'Not authorized.' }); return; }
  const from = p.zone;
  const to = String(msg.to || '');
  const ft = msg.fromTile || {};
  if (!S.zones.has(to) || to === from) { send(sock, { t: 'toast', msg: 'Pick a different map to link to.' }); return; }
  const fromD = S.zones.get(from).dungeon;
  const toD = S.zones.get(to).dungeon;
  if (!inBounds(fromD, ft.tx, ft.ty)) { send(sock, { t: 'toast', msg: 'Click a tile to place the door.' }); return; }
  const nameOf = (z) => (S.zones.get(z).def && S.zones.get(z).def.name) || z;
  // EDITOR E2E M7: re-linking a door replaces its old pairing instead of stacking a second return
  // door. If a door already stands on this tile, the door it was paired with in ITS target map goes
  // too (that map is committed below, whether or not it is the new target).
  const touched = new Set();
  for (const old of (fromD.exits || []).filter((e) => e.tx === ft.tx && e.ty === ft.ty)) {
    const oz = S.zones.get(old.to);
    if (!oz || old.to === from) continue;
    const gone = pairedFarDoors(oz.dungeon, from, ft);
    if (gone.length) { oz.dungeon.exits = oz.dungeon.exits.filter((e) => !gone.includes(e)); touched.add(old.to); }
  }
  fromD.exits = (fromD.exits || []).filter((e) => !(e.tx === ft.tx && e.ty === ft.ty));
  fromD.tiles[idx(fromD, ft.tx, ft.ty)] = 1; // a door must stand on floor
  const ret = returnDoorTile(toD);
  toD.exits = (toD.exits || []).filter((e) => !(e.tx === ret.tx && e.ty === ret.ty));
  const nearDoor = { tx: ft.tx, ty: ft.ty };
  addExit(toD, { tx: ret.tx, ty: ret.ty, to: from, label: nameOf(from), toTile: landingBeside(fromD, nearDoor) });
  addExit(fromD, { tx: ft.tx, ty: ft.ty, to, label: nameOf(to), toTile: landingBeside(toD, ret) });
  touched.add(to);
  persistZone(from, p.char.name);
  for (const z of touched) persistZone(z, p.char.name);
  travel(p, from); // reload the editor's view with the new door in place (lv is bumped, so it refetches)
  send(sock, { t: 'toast', msg: `🚪 Door linked: here ↔ ${nameOf(to)}. Its return door is ${Math.abs(ret.tx - toD.spawn.tx) + Math.abs(ret.ty - toD.spawn.ty)} tiles from that map's spawn, at (${ret.tx}, ${ret.ty}). Both maps are saved.` });
}
// Editor-correctness: a moved local door breaks the two-way link — the paired far-side exit's
// `toTile` still points at the door's OLD tile. The editor moved the door in its own live
// dungeon (persists on Save); this fixes the FAR side, in the other zone, immediately — the
// same server-owned relink the link dialog performs, but preserving the existing return door.
// Owner-gated, and a no-op unless a matching far exit is found (so a stale/hostile call is inert).
export function handleRelinkPortal(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !p.isOwner) { send(sock, { t: 'toast', msg: 'Not authorized.' }); return; }
  const from = p.zone;
  const to = String(msg.to || '');
  const oldTile = msg.oldTile || {};
  const newTile = msg.newTile || {};
  if (!S.zones.has(to)) return;
  if (!Number.isFinite(newTile.tx) || !Number.isFinite(newTile.ty)) return;
  const toD = S.zones.get(to).dungeon;
  const exits = toD.exits || [];
  // Prefer the exit whose return pointer matches the door's OLD tile exactly; else, if there's a
  // single door back to `from`, relink that one (a portal authored without a toTile pointer).
  // (pairedFarDoors also matches a landing BESIDE the old tile, the convention links use now.)
  let far = pairedFarDoors(toD, from, oldTile)[0];
  if (!far) { const backs = exits.filter((e) => e.to === from); if (backs.length === 1) far = backs[0]; }
  if (!far) return;
  far.toTile = S.zones.has(from) ? landingBeside(S.zones.get(from).dungeon, newTile) : { tx: newTile.tx, ty: newTile.ty };
  persistZone(to, p.char.name);
}

// --- EDITOR E2E F3 / M11: rename and delete an editor-made map (owner-only) ---------------------
// The 64-map cap's refusal told owners to "delete a custom map before creating another", and there
// was no way to. Only maps made with ＋ New map qualify: a shipped zone is defined in code and is
// never renamed or deleted from the editor.
const isCustomZone = (id) => getCustomZonesCached().some((z) => z.id === id) && S.zones.has(id);
function sendZoneListToOwners() {
  const zones = zoneListPayload();
  for (const pl of S.players.values()) if (pl.isOwner) send(S.sockets.get(pl.id), { t: 'zonelist', zones });
}
export function handleRenameZone(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !p.isOwner) { send(sock, { t: 'toast', msg: 'Not authorized.' }); return; }
  const id = String(msg.zone || '');
  if (!isCustomZone(id)) { send(sock, { t: 'toast', msg: 'Only maps made with ＋ New map can be renamed.' }); return; }
  const name = sanitizeZoneName(msg.name);
  const old = ZONE_DEFS[id].name;
  ZONE_DEFS[id].name = name;
  const zone = S.zones.get(id);
  if (zone.def && zone.def !== ZONE_DEFS[id]) zone.def.name = name;
  renameCustomZone(id, name);
  // the doors that lead here carry the map's name as their sign: keep them honest
  let doors = 0;
  for (const [zid, z] of S.zones) {
    let n = 0;
    for (const e of (z.dungeon && z.dungeon.exits) || []) if (e.to === id && e.label === old) { e.label = name; n++; }
    if (n) { doors += n; persistZone(zid, p.char.name); }
  }
  sendZoneListToOwners();
  send(sock, { t: 'toast', msg: `✏️ Renamed "${old}" to "${name}"${doors ? `, and ${doors} door sign${doors === 1 ? '' : 's'} with it` : ''}.` });
}
export function handleDeleteZone(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !p.isOwner) { send(sock, { t: 'toast', msg: 'Not authorized.' }); return; }
  const id = String(msg.zone || '');
  if (!isCustomZone(id)) { send(sock, { t: 'toast', msg: 'Only maps made with ＋ New map can be deleted.' }); return; }
  const name = ZONE_DEFS[id].name || id;
  const zone = S.zones.get(id);
  // anyone standing in it (the owner included) goes to the Great Drey first
  for (const pid of [...zone.players]) {
    const pl = S.players.get(pid);
    if (!pl) continue;
    travel(pl, 'drey');
    send(S.sockets.get(pid), { t: 'toast', msg: `🗺 "${name}" was removed, so you are back in the Great Drey.` });
  }
  // every door that led into it, in every other map, goes too (a door to nowhere strands a player)
  let doors = 0;
  for (const [zid, z] of S.zones) {
    if (zid === id || !z.dungeon) continue;
    const before = (z.dungeon.exits || []).length;
    z.dungeon.exits = (z.dungeon.exits || []).filter((e) => e.to !== id);
    if (z.dungeon.exits.length !== before) { doors += before - z.dungeon.exits.length; persistZone(zid, p.char.name); }
  }
  S.zones.delete(id);
  delete ZONE_DEFS[id];
  deleteLevelDraft(id);   // snapshots the last version into level history first, so it is recoverable by hand
  removeCustomZone(id);
  sendZoneListToOwners();
  console.log(`[leveledit] ${p.char.name} deleted custom map ${id} (${doors} door(s) removed)`);
  send(sock, { t: 'toast', msg: `🗑 Deleted "${name}"${doors ? ` and the ${doors} door${doors === 1 ? '' : 's'} that led to it` : ''}. Its last version is kept in the level history on the server.` });
}

// Test seam, mirroring the `_internal` export palette.js / items-store.js / assets.js already use.
export const _internal = { MAX_CUSTOM_ZONES, sanitizeZoneName, knownZone, NEW_MAP_SIZES };
