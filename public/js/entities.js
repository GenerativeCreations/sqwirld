// WP-4A: turns server messages into three.js meshes — every spawnX/removeX function.
// Reads/writes `store`'s entity registries (state.js). Needs the live THREE `scene`
// main.js owns to add/remove meshes — injected via init(ctx), the same
// dependency-injection shape editor.js/fx.js already use.
//
// Deviates from the plan's idealized "entities.js imports {state} only" graph in one
// place: spawnEnemy needs a name label, which the plan assigns to hud.js. Rather than
// duplicate enemyName's lookup table here, entities.js imports that one named export
// from hud.js — hud.js has no dependency back on entities.js, so this stays a
// one-directional edge (no cycle), just not the exact edge the plan's summary diagram
// drew. (This file used to import `tutorialTip` for the same reason; the two marker
// tips it fired retired with the rest of the tip system — TUTORIAL ONBOARDING §2.6.)
import * as THREE from 'three';
import { portalLight, portalLeaves, PORTAL_FX } from './portalfx.js';
import {
  createSquirrel, applyGear, applyNpcProps, createEnemy, resize, createNodeMesh, poseBush, bushHostFrom,
  createLootMarker, createAcornGeometry, acornMaterial, acornGoldMaterial,
  createNameTag, createQuestMarker, disposeActor } from './actors.js';
import { store, entityY, deckY, playout, anchorY } from './state.js';
import { enemyName } from './hud.js';
import { tileToWorld, worldToTile } from '/shared/dungeon.js';
import { WARDEN_SIZE } from '/shared/bosssize.js';
import { chestParts } from './propkit.js';
import { buildStation } from './stations.js';
import { guestLabel } from '/shared/guestnames.js'; // GUEST PLAY: the 🍃 leaf that replaced the "Guest " name prefix

let ctx = null; // { scene }

// GUEST PLAY: the ONE definition of a remote player's nameplate text, exported because net.js
// rebuilds the same plate twice more (on a look change, and on a level-up) and three copies of
// this template is exactly how a guest ends up marked on spawn and unmarked after they level.
// `d` is the player snapshot / store.remotePlayers entry `data`, so `d.guest` is the server's own
// flag (game.js sends `guest: p.guest || undefined`) rather than anything parsed out of the name.
export const remoteTagText = (d) => `${guestLabel(d.name, d.guest)} · ${d.level}`;

// Which way a STATIC NPC should turn. A squirrel model's front is +z (nose/eyes at
// +z, tail at -z) and rotation.y follows the player convention rotation.y =
// atan2(dx, dz) — so rot 0 faces +z, and moving toward (dx,dz) faces that way.
// DEFAULT: turn to face the zone's spawn — the town centre and the point every
// player arrives at — so townsfolk read naturally (facing the plaza / the
// approaching player) instead of showing their backs. The old hardcoded Math.PI
// (face -z) pointed every NPC at the backdrop regardless of where they stood, so
// the default camera only ever saw their backs. AUTHORABLE: an explicit numeric
// `rot` on the NPC's poi (radians, same atan2(dx,dz) convention) overrides this,
// letting a level pin any single NPC's facing. Patrol NPCs ignore this — they turn
// toward their walk direction each frame (main.js), exactly like a moving player.
export function npcFacing(n, dungeon = store.dungeon) {
  const poi = dungeon && dungeon.pois && dungeon.pois.npcs && dungeon.pois.npcs[n.key];
  if (poi && Number.isFinite(poi.rot)) return poi.rot; // authored per-NPC override
  if (dungeon && dungeon.spawn) {
    const c = tileToWorld(dungeon.spawn.tx, dungeon.spawn.ty);
    const dx = c.x - n.x, dz = c.z - n.z;
    if (dx * dx + dz * dz > 1e-4) return Math.atan2(dx, dz); // face the town centre
  }
  return Math.PI; // fallback: no dungeon yet — old behaviour (face -z)
}

export function init(context) {
  ctx = context;
}

export function spawnRemotePlayer(p) {
  if (p.id === store.myId || store.remotePlayers.has(p.id)) return;
  const sq = createSquirrel(p.look || {});
  applyGear(sq, p.eq || {});
  const tag = createNameTag(remoteTagText(p), '#f0d8a0');
  tag.sprite.position.y = 1.7;
  sq.group.add(tag.sprite);
  sq.group.position.set(p.x, p.elev ?? entityY(p.x, p.z), p.z);
  sq.group.rotation.y = p.rot;
  sq.group.visible = !p.dead;
  sq.group.userData.playerId = p.id; // for click-to-trade picking
  ctx.scene.add(sq.group);
  store.remotePlayers.set(p.id, {
    data: { ...p },
    entity: sq,
    tag,
    buffer: [{ t: playout.estNow(performance.now()), x: p.x, z: p.z, rot: p.rot, moving: false, e: p.elev || 0 }], // seed stamped into the snapshot time domain
    animT: Math.random() * 10,
    attackAnimT: 1,
    abilityAnimT: 1, abilityKind: null, // WP-5B: remote ability pose — net.js's 'ability' event sets these
    // #18: remote emote pose — net.js's 'emote' event sets these. X-12: seeded from publicPlayer so
    // a LATE JOINER sees an in-progress sit/sleep (and which nap) instead of a standing sleeper.
    emoteKind: p.emote || null, emoteT: p.emote ? 1 : 0, emoteV: p.emoteV || 0,
  });
  tag.redraw(Math.max(0, p.hp) / p.maxHp);
}

export function removeRemotePlayer(id) {
  const rp = store.remotePlayers.get(id);
  if (!rp) return;
  ctx.scene.remove(rp.entity.group); disposeActor(rp.entity.group);
  store.remotePlayers.delete(id);
}

// #43: a hired sqwarrior companion. Renders as a squirrel with gear (createSquirrel + applyGear),
// same as a remote player — it rides its own registry/channel, not the enemy meshes. The nameplate
// carries a crossed-swords mark so it reads as "an ally you hired", gold-ally colored.
export function spawnCompanion(c) {
  if (store.companions.has(c.id)) return;
  const sq = createSquirrel(c.look || {});
  applyGear(sq, c.eq || {});
  const tag = createNameTag(`⚔ ${c.name}`, '#ffd27a');
  tag.sprite.position.y = 1.7;
  sq.group.add(tag.sprite);
  sq.group.position.set(c.x, c.elev ?? entityY(c.x, c.z), c.z);
  sq.group.rotation.y = c.rot || 0;
  ctx.scene.add(sq.group);
  store.companions.set(c.id, {
    data: { ...c },
    entity: sq,
    tag,
    buffer: [{ t: playout.estNow(performance.now()), x: c.x, z: c.z, rot: c.rot || 0, moving: false, e: c.elev || 0 }], // seed stamped into the snapshot time domain
    animT: Math.random() * 10,
    attackAnimT: 1,
  });
  tag.redraw(Math.max(0, c.hp) / c.maxHp);
}

export function removeCompanion(id) {
  const cc = store.companions.get(id);
  if (!cc) return;
  ctx.scene.remove(cc.entity.group); disposeActor(cc.entity.group);
  store.companions.delete(id);
}

export function spawnEnemy(e) {
  if (store.enemies.has(e.id)) return;
  const made = createEnemy(e.type);
  if (e.elite && !e.boss && e.type !== 'condor') resize(made, WARDEN_SIZE);   // (a condor is a giant as it is)
  // WP-2B (#12): Depths Wardens are elites — a gold nameplate carrying the
  // server's own name (fallback to the generic type label). createNameTag's
  // health-bar styling is baked into its redraw (no per-call bar params), so
  // per plan we mark the elite with a leading star instead of a fatter bar —
  // non-elite nameplates are untouched (same color/args as before).
  const tag = e.elite
    ? createNameTag(`★ ${e.name || enemyName(e.type)}`, '#ffd24a')
    : createNameTag(enemyName(e.type), e.boss ? '#ffd9a0' : '#ffe9c4');
  const big = made.size || 1;
  tag.sprite.position.y = e.boss ? Math.max(2.6, 1.5 * big + (made.flying ? 1.4 : 0)) : 1.25 * big;
  const box = made.rig && made.body?.geometry; // a tall body lifts its own plate clear of its head
  if (box) { if (!box.boundingBox) box.computeBoundingBox(); const top = box.boundingBox.max.y * big; if (!made.flying) tag.sprite.position.y = Math.max(tag.sprite.position.y, top + 0.2); }
  tag.sprite.scale.set(e.boss ? 4 : 2.1, e.boss ? 0.95 : 0.55, 1); // a boss's name is read across the arena
  made.group.add(tag.sprite);
  made.group.position.set(e.x, entityY(e.x, e.z), e.z);
  made.group.visible = !e.dead && !e.burrowed; // P6a-fix: a burrowed gloom-crawler is hidden
  made.group.userData.enemyId = e.id; // for hover raycasting
  ctx.scene.add(made.group);
  store.enemies.set(e.id, { data: { ...e }, entity: made, tag, animT: Math.random() * 10, targetX: e.x, targetZ: e.z });
  tag.redraw(Math.max(0, e.hp) / e.maxHp);
}

export function addQuestMarker(group, y, symbol = '!', color = '#ffd23d') {
  const mark = createQuestMarker(symbol, color);
  mark.position.set(0, y, 0);
  group.add(mark);
  return mark;
}

// Apply the per-NPC quest-marker states from the server (avail/active/ready) to
// the NPCs in the current zone: gold ! = a job to take, grey ? = active but not
// ready, gold ? = ready to turn in, nothing = no marker. Updates live on accept,
// turn-in, progress, zone change and relogin (driven by the 'quests' message).
// WP-3A (HZ-2): also mirrored into `latestQuestMarkers` so the minimap's gold
// !/? layer reads the SAME server state as these in-world markers — no
// duplicate marker logic, just a second renderer for the same data.
export function applyQuestMarkers(markers = {}) {
  store.latestQuestMarkers = markers;
  for (const [id, rec] of store.npcs) {
    const st = markers[id];
    if (rec.questMark) { rec.entity.group.remove(rec.questMark); rec.questMark = null; }
    if (!st) continue;
    // RETIRED (TUTORIAL ONBOARDING §2.6): the `quest` and `turnin` tips that explained these two
    // glyphs. The markers themselves are NOT retired — they are correct, single-source, and
    // mirrored by the minimap off this same data. What is gone is the pair of cards that read the
    // glyph out loud: beat 2's coach card says "Talk to Burrnip" with the ✋/F control drawn IN
    // it, at the exact moment the gold ? is over his head, so the glyph is taught by coincidence
    // rather than by a second surface talking over the first (§1.1's collision 5, four surfaces
    // on one Accept).
    const symbol = st === 'avail' ? '!' : '?';
    const color = st === 'active' ? '#b9b4c6' : '#ffd23d'; // grey for in-progress, gold otherwise
    const y = rec.data.npcKind === 'board' ? 2.5 : 2.72;   // clear of the name under it
    rec.questMark = addQuestMarker(rec.entity.group, y, symbol, color);
  }
}

export function spawnNpc(n) {
  const sq = createSquirrel(n.look || {});
  applyNpcProps(sq, n.look || {});
  if (n.eq) applyGear(sq, n.eq); // worn gear (e.g. the Drey Watch's nutshell helm + plate)
  const tag = createNameTag(n.name, '#a0d8f0', n.title || (n.kind === 'station' ? '⚙' : ''));
  tag.sprite.position.y = 1.8;
  sq.group.add(tag.sprite);
  // A patrol NPC (#3) walks the ground plaza — sit it on the ground (entityY) and set up
  // interpolation toward server positions, exactly like an enemy / remote player. A static
  // NPC stands on the top layer (deckY) facing the plaza as before.
  const patrol = !!n.patrol;
  // Lane O: on the layer the server named when it named one (a stacked deck over the NPC's own is not
  // where it stands); the top layer as before when it did not. Off a stack the two are the same height.
  const y = patrol ? entityY(n.x, n.z) : n.elev > 0 ? anchorY(n.x, n.z, n.elev) : deckY(n.x, n.z);
  sq.group.position.set(n.x, y, n.z);
  sq.group.rotation.y = npcFacing(n); // #83: face the town centre; npcFacing honors an authored poi.rot
                                      // as the override — which is exactly what the editor's rotate-NPC
                                      // writes (poi.rot), so a single facing source serves both.
  sq.group.userData.npcId = n.id; // click/tap-to-interact picking
  ctx.scene.add(sq.group);
  const rec = { data: n, entity: sq, tag, patrol, targetX: n.x, targetZ: n.z, animT: Math.random() * 10 };
  // marker is set by applyQuestMarkers (server-driven state), not created statically
  store.npcs.set(n.id, rec);
}

export function spawnStationMesh(n) {
  // stations are objects, not squirrels (stations.js draws them)
  const group = buildStation(n.key);
  const tag = createNameTag(n.name, '#a0d8f0', '');
  tag.sprite.position.y = 2.1;
  tag.sprite.scale.set(2.2, 0.55, 1);
  tag.redraw(null);
  group.add(tag.sprite);
  group.position.set(n.x, n.elev > 0 ? anchorY(n.x, n.z, n.elev) : deckY(n.x, n.z), n.z); // its own layer (Lane O), as an NPC
  if (Number.isFinite(n.rot)) group.rotation.y = n.rot; // editor-authored facing
  group.userData.npcId = n.id; // click/tap-to-interact picking
  ctx.scene.add(group);
  const rec = { data: n, entity: { group, body: null, tail: null }, tag };
  // marker is set by applyQuestMarkers (server-driven state)
  store.npcs.set(n.id, rec);
}

export function spawnLoot(l) {
  if (store.loots.has(l.id)) return;
  const marker = createLootMarker(l.item.r || 0);
  marker.position.set(l.x, l.elev ?? entityY(l.x, l.z), l.z); // sits on its layer
  ctx.scene.add(marker);
  store.loots.set(l.id, { data: l, marker });
}

// The decor bush (props.js) standing on a berry node's tile, as balls in the node's own frame, or
// null (actors.js bushHostFrom does the arithmetic, and test/forage.mjs holds it to buildProp's own).
function bushHost(n) {
  if (n.type !== 'berrybush' || !store.dungeon || !Array.isArray(store.dungeon.props)) return null;
  const t = worldToTile(n.x, n.z);
  const prop = store.dungeon.props.find((p) => p.kind === 'bush' && p.tx === t.tx && p.ty === t.ty);
  return prop ? bushHostFrom(prop, n.x, n.z, tileToWorld(t.tx, t.ty)) : null;
}

export function spawnNode(n) {
  const mesh = createNodeMesh(n.type, bushHost(n), n.id);
  mesh.position.set(n.x, anchorY(n.x, n.z, n.elev), n.z); // tree world v2 (F32): on its layer
  const rec = { data: n, mesh };
  setNodeActive(rec, n.active, true);
  ctx.scene.add(mesh);
  store.nodes.set(n.id, rec);
}

// A node going spent or coming back (spawnNode, and net.js's `node` event). A BERRY BUSH stays
// standing and only its berries come and go (actors.js poseBush, posed every frame by tickNodes);
// every other node keeps the old rule and hides whole. `instant` skips the rustle / swell, for a
// node that is simply drawn in the state it is already in (a zone load).
export function setNodeActive(rec, active, instant = false) {
  if (!rec || !rec.mesh) return;
  if (!rec.mesh.userData.forage) { rec.mesh.visible = !!active; return; }
  rec.mesh.visible = true;
  const was = rec.bush ? rec.bush.ripe : null;
  if (was === !!active && !instant) return;
  rec.bush = {
    ripe: !!active,
    since: instant ? -1e9 : performance.now(),
    grew: !instant && !!active,
    phase: rec.bush ? rec.bush.phase : (rec.data.id % 17) * 0.37,
  };
  poseBush(rec.mesh, rec.bush, performance.now());
}
// Per frame, from main.js's animate loop beside the loot bob: pose every berry bush in view. Cheap:
// a handful of scalar writes per bush, and only for bushes the camera can see.
export function tickNodes(nowMs) {
  for (const rec of store.nodes.values()) {
    if (!rec.bush || !rec.mesh.visible) continue;
    poseBush(rec.mesh, rec.bush, nowMs);
  }
}

// --- X-3: SIZE = TIER ------------------------------------------------------------------
// A chest's server tier (the same number that picks its loot table, server/loot.js rollChest)
// is the ONLY input to how it looks. Four grades, so the silhouette alone tells a player
// whether a box across the room is worth the detour:
//
//   grade 0  "cache"  tier 1     ×0.72  bare crate, dulled iron band, no latch plate
//   grade 1  "chest"  tier 2-3   ×1.00  today's chest, unchanged (the baseline everyone knows)
//   grade 2  "trove"  tier 4     ×1.30  dark wood, bright banding, corner braces + a lid strap
//   grade 3  "hoard"  tier 5+    ×1.62  gold banding, rivets, a rich lid crest + a faint glow
//
// Same mapping on the surface and in the Depths — a meadow T1 really is a small box, and the
// every-5th-landing T5 milestone cache really is the biggest thing on the floor.
const CHEST_GRADE_SCALE = [0.72, 1, 1.3, 1.62];

// One shared soft-halo texture for every hoard in the world (built on first use, then reused).
let chestGlowTex = null;
function chestGlowTexture() {
  if (chestGlowTex) return chestGlowTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g2 = c.getContext('2d');
  const grad = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g2.fillStyle = grad;
  g2.fillRect(0, 0, 64, 64);
  chestGlowTex = new THREE.CanvasTexture(c);
  return chestGlowTex;
}

// An unknown/missing tier (an old server, or a payload that predates the tier field) lands on
// grade 1 — i.e. exactly today's chest. Degrade, never crash.
export function chestGrade(tier) {
  const t = Number(tier);
  if (!Number.isFinite(t) || t < 1) return 1; // covers undefined/null/NaN/''/garbage alike
  if (t <= 1) return 0;
  if (t <= 3) return 1;
  if (t <= 4) return 2;
  return 3;
}

export function createChestMesh(tier) {
  const grade = chestGrade(tier);
  const g = new THREE.Group();
  // Wood darkens and banding brightens with grade; the shapes are propkit.js's. THE CACHE READS AS A BOX WITH A
  // LID (ONBOARDING P2, 2.3): the first chest a new player sees has dull bands and no lock, so its lid is cut from
  // lighter wood. The ladder is cache, chest (bands and a lock), trove (corner irons), hoard (rivets, a red stone).
  const { box, lid } = chestParts(grade, grade >= 2 ? 0x5a3c24 : 0x7a4c2a, grade >= 3 ? 0xf0c040 : grade === 2 ? 0xd09a30 : grade === 1 ? 0xb98a34 : 0x8a7a5c, grade === 0 ? 0x9a6a44 : grade >= 2 ? 0x5a3c24 : 0x7a4c2a);
  g.add(box);
  const lidPivot = new THREE.Group(); // hinge at the back-top edge
  lidPivot.position.set(0, 0.43, -0.25);
  lidPivot.add(lid);
  g.add(lidPivot);
  g.userData.lid = lidPivot; // setChestOpen swings this — every grade keeps a working hinge

  if (grade >= 3) {
    // HOARD glow: a soft warm halo so a hoard reads as "treasure" even in a dark landing. Uses the
    // sprite + radial-gradient CanvasTexture idiom already in actors.js (nameplates/markers) rather
    // than a light — no extra dynamic light on mobile — and rather than a plain additive sphere,
    // which renders as a hard-edged disc. Additive + depthWrite off so it never occludes anything.
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: chestGlowTexture(), color: 0xffd870, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.set(1.5, 1.5, 1);
    glow.position.y = 0.3;
    g.add(glow);
  }

  // Scale LAST, off the group origin — the chest is modelled sitting on y=0, so scaling keeps it
  // planted on the floor and leaves the lid hinge correct. Interaction range is world-space
  // (main.js nearestInteractable) and is untouched by this.
  g.scale.setScalar(CHEST_GRADE_SCALE[grade]);
  return g;
}

export function setChestOpen(mesh, open) {
  if (mesh.userData.lid) mesh.userData.lid.rotation.x = open ? -1.4 : 0;
}

export function spawnChest(c) {
  const mesh = createChestMesh(c.tier);
  mesh.position.set(c.x, anchorY(c.x, c.z, c.elev), c.z); // tree world v2 (F32): on the layer the server put it on
  setChestOpen(mesh, !c.active);
  ctx.scene.add(mesh);
  store.chests.set(c.id, { data: c, mesh });
}

// WP-2E: a temp return portal (Greater Return Scroll) — a distinct cyan beam+ring so it reads as
// "different" from the static green/purple zone-exit portals (world.js buildZoneMeshes). Purely
// visual: the server already ran the traversal by the time any client hears about it.
export function spawnTempPortal(t) {
  if (store.tempPortals.has(t.id)) return;
  const y = entityY(t.x, t.z);
  const group = new THREE.Group();
  const color = 0x40c8ff;
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1.1, 0.1, 8, 26),
    new THREE.MeshBasicMaterial({ color }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(t.x, y + 0.1, t.z);
  const beam = portalLight(color, { foot: 0.85, top: 1.25 });
  beam.position.set(t.x, y + PORTAL_FX.height / 2 + 0.05, t.z);
  const leaves = portalLeaves(color);
  leaves.position.set(t.x, y, t.z);
  group.add(ring, beam, leaves);
  const tag = createNameTag(t.label || 'Return Portal', '#8ee8ff', '');
  tag.redraw(null); // no HP bar under a portal sign
  tag.sprite.position.set(t.x, y + 3.4, t.z);
  group.add(tag.sprite);
  ctx.scene.add(group);
  store.tempPortals.set(t.id, { data: t, group, ring, beam, tag });
}

export function removeTempPortal(id) {
  const tp = store.tempPortals.get(id);
  if (!tp) return;
  ctx.scene.remove(tp.group);
  store.tempPortals.delete(id);
}

let acornStates = [];
export function setupAcorns(list) {
  acornStates = list.map((a) => ({ ...a }));
  store.acornIndex.clear();
  const dummy = new THREE.Object3D();
  for (const golden of [false, true]) {
    const subset = acornStates.filter((a) => !!a.golden === golden);
    if (!subset.length) {
      store.acornMeshes[golden ? 'golden' : 'normal'] = null;
      continue;
    }
    const mesh = new THREE.InstancedMesh(createAcornGeometry(golden), golden ? acornGoldMaterial : acornMaterial, subset.length);
    subset.forEach((a, i) => {
      // baseY + phase are cached once here (and refreshed on respawn in setAcornActive)
      // so the per-frame bob/spin tick (#33/HZ-7) is pure arithmetic — no entityY() or
      // per-acorn allocation inside animate().
      const baseY = entityY(a.x, a.z) + 0.05;
      const entry = { mesh, i, a, baseY, phase: a.id };
      store.acornIndex.set(a.id, entry);
      dummy.position.set(a.x, baseY, a.z);
      dummy.scale.setScalar(a.active ? 1 : 0.0001);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    ctx.scene.add(mesh);
    store.acornMeshes[golden ? 'golden' : 'normal'] = mesh;
  }
}

const acornDummy = new THREE.Object3D();
export function setAcornActive(id, active, x, z) {
  const entry = store.acornIndex.get(id);
  if (!entry) return;
  entry.a.active = active;
  if (x !== undefined) { // roaming respawn: acorns come back somewhere new
    entry.a.x = x;
    entry.a.z = z;
    entry.baseY = entityY(x, z) + 0.05; // refresh the cached ground height for the new spot
  }
  acornDummy.position.set(entry.a.x, entry.baseY, entry.a.z);
  acornDummy.scale.setScalar(active ? 1 : 0.0001);
  acornDummy.updateMatrix();
  entry.mesh.setMatrixAt(entry.i, acornDummy.matrix);
  entry.mesh.instanceMatrix.needsUpdate = true;
}

export function reviveEnemy(en, x, z, hp) {
  en.data.dead = false;
  en.data.hp = hp;
  en.dying = 0; if (en._fling) { en.entity.group.rotation.x = en._fling.rx; en.entity.group.rotation.z = en._fling.rz; en._fling = null; }
  en.entity.group.visible = true;
  en.entity.group.scale.setScalar(1);
  en.entity.group.position.set(x, entityY(x, z), z);
  en.targetX = x;
  en.targetZ = z;
  en.tag.redraw(Math.max(0, hp) / en.data.maxHp);
}
