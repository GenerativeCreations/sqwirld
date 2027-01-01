import * as THREE from 'three';
import { TILE, tileToWorld, worldToTile, topHeightAt, brickBasesAt, registerBakedLevel, STEP_MAX } from '/shared/dungeon.js';
import { deckLayersOf, addDeckLayer, removeDeckLayer, normalizeDeckStacks, buildDeckIndex, DECK_LAYER_GAP } from '/shared/decklayers.js'; // P12: stacked platforms
import {
  BRICK_LATTICE, BRICK_MAX, BRICK_K_MAX, SHAPE_UNITS, BRICK_ORIENTS, isOrientedShape,
  latticeIndex, latticeY,
  addBrick, removeBrick, retypeBrick, brickAt, brickCount, brickOccupied, brickRunTop, brickRunFrom,
  brickSupported, buildBrickIndex,
} from '/shared/bricks.js';
import { rampGeometry, RAMP_YAW, BOUGH_STYLE } from './world.js';
// The size meter (feat/editor-size-meter) and the Brick tool both grew out of levelformat.js in
// the same wave; the meter's four names ride the same import the brick lane left alone.
import { serializeDungeon, deserializeDungeon, savePayloadRefusal, SAVE_PAYLOAD_LIMIT, sizeMeterLevel, kb } from '/shared/levelformat.js';
import { checkZoneReachable, checkSaveGate } from '/shared/reachability.js';
import {
  fillDeck, clearDeckRect, selectDeck, moveDeck, raiseDeck, resizeDeck, removeDeckCells, layStair, layRamp, addSpan, laySwitchback, tierDown, clearStairCells, setBridgeStyle, setFloorStyle, setTileType, addTileType, updateTileType, pathDeck, pathCells, setTile, bumpHeight, rampArea, setSpawn,
  addExit, removeExitNear, setExitFields, exitAt, addProp, removePropById, movePropTo, rotateProp, scaleProp, setPropElev, nudgeProp,
  setEntity, removeEntity, rotateEntity, addSpawn, moveSpawn, removeSpawn, findSpawn, ensureDecor, removeDecorById, moveDecorTo, rotateDecor, moveTiles, brushTiles, floodFillTile, setHeightArea, smoothHeights, idx, inBounds,
  addLootAnchor, removeLootAnchorAt, moveLootAnchor, lootAnchorAt,
  // PARITY: the renderer's own POIs (huts, lantern strings, grove trees, trunk anchors), which
  // code could author and the editor could not touch — see shared/leveledit.js's POI section.
  poiHandles, movePoiHandle, removePoiHandle, addHut, setHutShape, addLanternString, nudgeLanternEnd,
  addCanopyTree, canopyTreePlan, reshapeCanopyTree, CANOPY_TREE_SIZES, CANOPY_TREE_H_MAX,
  addPoiPoint, setPoiMarker, setPoiArea, HUT_ROOFS, auditSlopes, lineCells,
} from '/shared/leveledit.js';
import { enemyName } from './hud.js';
import { escapeHtml } from './escape.js';
import { PROP_CATALOG, PROP_KINDS, buildProp } from './props.js';
import { extractDecor, DECOR_PLACEABLE } from './decor.js';
import { addDecor, applyDerivedDecorDiff, decorOnRegion } from '/shared/leveledit.js';
import { STRUCT_MATERIALS, FLOOR_MATERIALS, floorHex, materialHex } from '/shared/materials.js';
import { STARTER_TILE_TYPES, tileTypeHex } from '/shared/tiletypes.js';
import { BASES, builtinBaseIds, builtinBaseDef, isBuiltinBase, customStatCaps, CUSTOM_AFFIX_KEYS, CUSTOM_SPD_MIN, CUSTOM_SPD_MAX, BASE_SWING_SECS } from '/shared/items.js';
import { iconHtml } from '/shared/itemicon.js';

const ZONE_LIST = ['drey', 'oakheart', 'roost', 'meadow', 'bramblewood', 'cellar', 'warren', 'roots', 'canopy'];

// Gameplay entities the editor can place into dungeon.pois (the server spawns these by
// key). One per key per zone — placing again relocates it. The real NPC appears after
// you Play and re-enter the zone; in the editor they show as cyan/gold marker pins.
const ENTITY_KINDS = [
  { group: 'npcs', key: 'sprig', label: '🐿 Sprig' },
  { group: 'npcs', key: 'maple', label: '🐿 Maple' },
  { group: 'npcs', key: 'hazel', label: '🐿 Hazel' },
  { group: 'npcs', key: 'nibbles', label: '🐿 Nibbles' },
  { group: 'npcs', key: 'merchant', label: '🐿 Merchant' },
  { group: 'npcs', key: 'pip', label: '🐿 Pip' },
  { group: 'npcs', key: 'nutmeg', label: '🐿 Nutmeg' },
  { group: 'npcs', key: 'burr', label: '🐿 Old Burr' },
  { group: 'stations', key: 'tinker', label: '⚒ Tinker bench' },
  { group: 'stations', key: 'nutsmith', label: '⚒ Nutsmith' },
  { group: 'stations', key: 'mirror', label: '🪞 Preening Mirror' },
  { group: 'stations', key: 'noticeboard', label: '📋 Noticeboard' },
  { group: 'stations', key: 'vista', label: '🔭 Vista' },
  { group: 'stations', key: 'bell', label: '🔔 Founding Bell' },
  { group: 'stations', key: 'shrine', label: '⛩ Acorn Shrine' },
  // Spawn ANCHORS (dungeon.pois.spawns) — the editor authors where the server places an
  // enemy / forage node / chest, instead of it scattering at random. group:'spawns' routes
  // placement through addSpawn (id-based, multiple allowed) rather than setEntity. The live
  // thing appears after you Play; in the editor they show as red/green/gold marker pins.
  { group: 'spawns', sk: 'enemy', type: 'dummy', label: '⚔ Training dummy' },
  { group: 'spawns', sk: 'enemy', type: 'fieldmouse', label: '⚔ Field Mouse' },
  { group: 'spawns', sk: 'enemy', type: 'dungbeetle', label: '⚔ Dung Beetle' },
  { group: 'spawns', sk: 'enemy', type: 'rat', label: '⚔ Sewer Rat' },
  { group: 'spawns', sk: 'enemy', type: 'spider', label: '⚔ Cellar Spider' },
  { group: 'spawns', sk: 'enemy', type: 'thornling', label: '⚔ Thornling' },
  { group: 'spawns', sk: 'enemy', type: 'hornet', label: '⚔ Hornet' },
  { group: 'spawns', sk: 'enemy', type: 'rootling', label: '⚔ Rootling' },
  { group: 'spawns', sk: 'node', type: 'berrybush', label: '🫐 Berry Bush' },
  { group: 'spawns', sk: 'node', type: 'mushroom', label: '🍄 Toadstool Ring' },
  { group: 'spawns', sk: 'node', type: 'sapnode', label: '🩸 Weeping Sap' },
  { group: 'spawns', sk: 'chest', type: 'chest', label: '🧰 Treasure chest' },
];

const NODE_LABELS = { berrybush: 'Berry Bush', mushroom: 'Toadstool Ring', sapnode: 'Weeping Sap' };

// The layer filter — what a click / marquee is allowed to grab. 'all' = smart (object-first).
const LAYERS = [
  { id: 'all', label: 'All layers' },
  { id: 'terrain', label: 'Terrain' },
  { id: 'structures', label: 'Structures' },
  { id: 'objects', label: 'Objects' },
  { id: 'characters', label: 'Characters' },
  { id: 'markers', label: 'Markers' },
];
// `brick` maps to STRUCTURES: bricks ARE structures in the shipped taxonomy, and one entry
// here + one selKey case + one pickStack branch buys click-cycling, Alt-reach-through, marquee,
// Shift/Ctrl toggle, select-all, the layer filter, the hover chip and the inspector — all of it
// already written (W6-B).
// `poi` joins OBJECTS rather than markers: a hut and a lantern string are set-pieces you dress a
// town with, and an owner reaching for the Objects filter to tidy the village should get them.
const KIND_LAYER = { tile: 'terrain', struct: 'structures', brick: 'structures', prop: 'objects', decor: 'objects', poi: 'objects', entity: 'characters', mob: 'characters', mobenemy: 'characters', marker: 'markers', loot: 'markers' };

let ctx = null;          // live refs from main.js
let chrome = null;       // DOM root of the editor UI
const els = {};          // cached chrome elements

const state = {
  active: false,
  enabled: false,        // owner && server editor-enabled
  zones: [],             // [{id,name}] of all maps, for the picker
  devs: [],              // runtime-granted dev names, for the Devs dialog
  canGrant: false,
  canTp: false,          // TP-1 P2: may this client use 👁 Players (admin teleport)? Server-declared — the toolbar is p.isOwner-wide, the teleport is narrower
  who: null,             // last {t:'whoonline'} roster, or null before the first reply lands
  errors: 0,             // server errors since boot, surfaced in the Devs dialog (O2)
  tool: 'select',
  deckHeight: 3,
  stack: false,   // P12: the deck tool adds a level over what is there; the eraser takes only the level at the build height
  rise: 0.5,              // EDITOR E2E F29: most a stair / path climbs per cell
  brickShape: 'b',        // 'b' block · 's' slab (half a course) · 'r' ramp (a wedge)
  brickOrient: 'n',       // ramps only — the compass direction the slope RISES toward
  brickLift: 0,           // Q/E offset in LATTICE units from the slot the cursor resolves to
  deckStyle: 0,           // material id for newly drawn decks (0 = plank)
  floorStyle: 0,          // WP-A: floor material id painted by the Floor tool (0 = palette default)
  tileType: 0,            // WP-B: tile-type id painted by the Tile Type tool (0 = erase back to plain)
  pathWidth: 3,           // Path Bridge width in tiles (1..5), applied perpendicular to the run
  path: null,             // Path Bridge: waypoints [{tx,ty,h}] while drawing, else null
  brushSize: 1,          // terrain brush radius (0 = single tile)
  fill: false,           // bucket-fill mode for floor/wall
  heightMode: 'raise',   // height tool: 'raise' | 'flatten' | 'smooth'
  flattenH: 0,           // captured target height for flatten strokes
  dirty: false,
  sel: [],               // ARRAY of selection items (see selKey for shapes)
  layer: 'all',          // active layer filter
  placeKind: 'prop:tree', // 'prop:<kind>' (incl. primitives) or 'decor:<type>' (set-pieces)
  propColor: '#b9b2a4',   // color for placed primitives
  placeElev: 0,           // WP-D: ghost elevation offset above the surface under the cursor (Q/E)
  entityIdx: 0,
  poiHandles: [],        // PARITY: live poiHandles(d) list, rebuilt every afterEdit; index = pin id
  poiKind: 'huts',       // which renderer POI the POI tool places
  hutRoof: 'pitched',    // roof style for newly placed huts
  treeSize: 'oak',       // TREE WORLD V2: the big tree's size ('oak' 3 by 3 trunk, 'great' 5 by 5)
  treeCrowns: 2,         // …one crown of boughs or two
  treeH: null,           // …and its height (null: the size's own default)
  lanternA: null,        // POI tool: first end of a lantern string while its second is being aimed
  hover: null,           // {tx,ty}
  hoverStack: [],        // assets under the cursor (for the badge)
  drag: null,
  cycle: null,           // {tx,ty,i} — remembers the last single-click cell for cycling
  lastClick: { key: '', t: 0 }, // for double-click detection
  undo: [],
  redo: [],
};

// ============================================================================
// Selection-item helpers — one item shape per asset class.
//   {kind:'tile', tx,ty} · {kind:'struct', region:[{tx,ty,h}]} · {kind:'prop', id}
//   {kind:'decor', id} · {kind:'entity', group,key} · {kind:'marker', mt, tx?,ty?}
// ============================================================================
function selKey(it) {
  switch (it.kind) {
    case 'tile': return `tile:${it.tx},${it.ty}`;
    case 'struct': return `struct:${it.region[0].tx},${it.region[0].ty}`;
    case 'brick': return `brick:${it.i}:${it.k}`; // one brick, addressed exactly as it serializes
    case 'prop': return `prop:${it.id}`;
    case 'decor': return `decor:${it.id}`;
    case 'entity': return `entity:${it.group}/${it.key}`;
    case 'mob': return `mob:${it.id}`;                 // an authored spawn anchor (pois.spawns)
    case 'mobenemy': return `mobenemy:${it.enemyId}`;  // a live, not-yet-authored enemy
    case 'marker': return it.mt === 'spawn' ? 'marker:spawn' : `marker:exit:${it.tx},${it.ty}`;
    case 'loot': return `loot:${it.tx},${it.ty}`;     // an authored ground-loot anchor (pois.loot)
    // A renderer POI. Identity is its position in the pois tree — path, list index, and for a
    // lantern string WHICH END, because the two ends move independently.
    case 'poi': return `poi:${it.path}:${it.i == null ? '' : it.i}:${it.end || ''}`;
  }
  return '?';
}
const inSel = (it) => state.sel.some((s) => selKey(s) === selKey(it));
function layerAllows(it) { return state.layer === 'all' || KIND_LAYER[it.kind] === state.layer; }

// --- picking ---------------------------------------------------------------
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const pickPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const hitPt = new THREE.Vector3();
function setRay(clientX, clientY) {
  ndc.x = (clientX / window.innerWidth) * 2 - 1;
  ndc.y = -(clientY / window.innerHeight) * 2 + 1;
  ray.setFromCamera(ndc, ctx.camera);
}
function pickTile(clientX, clientY, planeY = 0) {
  setRay(clientX, clientY);
  pickPlane.constant = -planeY;
  if (!ray.ray.intersectPlane(pickPlane, hitPt)) return null;
  const { tx, ty } = worldToTile(hitPt.x, hitPt.z);
  const d = ctx.getDungeon();
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return null;
  return { tx, ty };
}
function pickMesh(clientX, clientY) {
  setRay(clientX, clientY);
  const targets = ctx.getPickTargets && ctx.getPickTargets();
  if (!targets) return null;
  const hits = ray.intersectObject(targets, true);
  if (!hits.length) return null;
  lastPickY = hits[0].point.y;
  const { tx, ty } = worldToTile(hits[0].point.x, hits[0].point.z);
  const d = ctx.getDungeon();
  if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) return null;
  return { tx, ty };
}
// The world height of the last surface pickMesh hit (0 when the ground plane answered instead).
let lastPickY = 0;
const pickSurface = (cx, cy) => { lastPickY = 0; return pickMesh(cx, cy) || pickTile(cx, cy, 0); };

// The layered picker: ALL assets under the cursor, ordered top→bottom (objects/characters/
// markers first, then the structure cell, then the bare tile), filtered by the active layer.
// EDITOR E2E (parity): a grove tree, a market piece or a great tree drawn FROM a village piece had
// two handles, the drawn piece (a decor record) and the piece's own pin. Pressing Move on the drawn
// tree moved only the drawing; the piece stayed put, and the next village-piece edit re-derived a
// second tree where the first had been. A click on a drawing that a village piece produces now
// picks the piece, so there is one thing to move and delete. Drawings with no piece behind them
// (set-pieces placed with the Prop tool, a hand-moved one) are still picked as decor.
const DERIVED_DECOR = { groveTree: 'groveTrees', marketWell: 'market.well', marketStall: 'market.stalls', marketBench: 'market.benches', greatTree: 'trunk' };
let derivedDecorMemo = null; // the on-the-fly list for an unfrozen map, rebuilt after each edit
function poiForDecor(d, decorId) {
  let list = d.decor;
  if (!list) {
    if (!derivedDecorMemo || derivedDecorMemo.d !== d) derivedDecorMemo = { d, list: extractDecor(d, ctx.getZoneId()) };
    list = derivedDecorMemo.list;
  }
  const r = list.find((x) => x.id === decorId);
  if (!r || !DERIVED_DECOR[r.type]) return null;
  const tx = Number.isFinite(r.tx) ? r.tx : r.cx, ty = Number.isFinite(r.ty) ? r.ty : r.cy;
  const paths = r.type === 'greatTree' ? ['trunk', 'trunk2'] : [DERIVED_DECOR[r.type]];
  return (state.poiHandles || []).find((h) => paths.includes(h.path) && h.tx === tx && h.ty === ty) || null;
}
function pickStack(clientX, clientY) {
  const d = ctx.getDungeon();
  const out = [];
  const seen = new Set();
  const add = (it) => { const k = selKey(it); if (!seen.has(k) && layerAllows(it)) { seen.add(k); out.push(it); } };
  setRay(clientX, clientY);
  const targets = [];
  const world = ctx.getPickTargets && ctx.getPickTargets();
  if (world) targets.push(world);
  if (entGroup) targets.push(entGroup);
  if (targets.length) {
    for (const h of ray.intersectObjects(targets, true)) {
      // BRICKS: an InstancedMesh hit resolves to ONE brick via instanceId → userData.brickRecs
      // (buildBrickMeshes builds that parallel array). Checked before the parent walk because a
      // brick carries its identity on the mesh itself, not on an ancestor group.
      const recs = h.object.userData && h.object.userData.brickRecs;
      if (recs && h.instanceId !== undefined && recs[h.instanceId]) {
        const r = recs[h.instanceId];
        add({ kind: 'brick', i: r.i, k: r.k });
        continue;
      }
      let o = h.object;
      while (o && o.userData.propId === undefined && o.userData.decorId === undefined && o.userData.entKey === undefined && o.userData.spawnId === undefined && o.userData.lootTx === undefined && o.userData.poiIdx === undefined) o = o.parent;
      if (!o) continue;
      if (o.userData.poiIdx !== undefined) { const hn = poiHandleAt(o.userData.poiIdx); if (hn) add({ kind: 'poi', path: hn.path, i: hn.i, end: hn.end, pkind: hn.kind }); }
      else if (o.userData.propId !== undefined) add({ kind: 'prop', id: o.userData.propId });
      else if (o.userData.decorId !== undefined) { const ph = poiForDecor(d, o.userData.decorId); add(ph ? { kind: 'poi', path: ph.path, i: ph.i, end: ph.end, pkind: ph.kind } : { kind: 'decor', id: o.userData.decorId }); }
      else if (o.userData.entKey !== undefined) add({ kind: 'entity', group: o.userData.entGroup, key: o.userData.entKey });
      else if (o.userData.spawnId !== undefined) add({ kind: 'mob', id: o.userData.spawnId });
      else if (o.userData.lootTx !== undefined) add({ kind: 'loot', tx: o.userData.lootTx, ty: o.userData.lootTy });
    }
  }
  // Live enemies (incl. the training dummy): the sim isn't frozen, so their meshes sit in the
  // scene. Raycast them and offer each as a {kind:'mobenemy'} pick — UNLESS an authored anchor
  // already sits on that tile (then the anchor pin, added above, is the thing to grab). Moving
  // a mobenemy AUTHORS its spawn (see moveSelectionBy), so "move an enemy" just works.
  if (layerAllows({ kind: 'mobenemy' }) && ctx.getEnemies) {
    const anchorAt = new Map(); // "tx,ty" → anchor id, so clicking an already-authored enemy grabs its anchor
    for (const s of (d.pois && d.pois.spawns) || []) if ((s.kind || 'enemy') === 'enemy') anchorAt.set(s.tx + ',' + s.ty, s.id);
    const groups = [];
    const byGroup = new Map();
    for (const en of ctx.getEnemies().values()) {
      if (!en || en.data.dead || !en.entity || !en.entity.group) continue;
      groups.push(en.entity.group);
      byGroup.set(en.entity.group, en);
    }
    if (groups.length) {
      for (const h of ray.intersectObjects(groups, true)) {
        let o = h.object;
        while (o && o.userData.enemyId === undefined) o = o.parent;
        if (!o) continue;
        const en = byGroup.get(o);
        if (!en) continue;
        const { tx, ty } = worldToTile(en.data.x, en.data.z);
        if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) continue;
        const anchorId = anchorAt.get(tx + ',' + ty);
        if (anchorId) add({ kind: 'mob', id: anchorId });                        // already authored → grab the anchor
        else add({ kind: 'mobenemy', enemyId: o.userData.enemyId, type: en.data.type, tx, ty }); // random → offer to author it
      }
    }
  }
  const t = pickSurface(clientX, clientY);
  if (t) {
    if (d.spawn && d.spawn.tx === t.tx && d.spawn.ty === t.ty) add({ kind: 'marker', mt: 'spawn', tx: t.tx, ty: t.ty });
    const ex = (d.exits || []).find((x) => x.tx === t.tx && x.ty === t.ty);
    if (ex) add({ kind: 'marker', mt: 'exit', tx: t.tx, ty: t.ty });
    if (lootAnchorAt(d, t.tx, t.ty)) add({ kind: 'loot', tx: t.tx, ty: t.ty }); // grab the loot anchor by its tile too, not only its pin
    if (d.bridges[idx(d, t.tx, t.ty)] >= 0) add({ kind: 'struct', region: selectDeck(d, t.tx, t.ty, 0.1, state.stack ? lastPickY : null) }); // ⧉: the level the pick hit
    add({ kind: 'tile', tx: t.tx, ty: t.ty });
  }
  return out;
}
// --- PARITY: the village set-pieces the POI tool can PLACE -------------------
// Everything here is a `pois` kind the client renders (decor.js extractDecor) and code has been
// authoring since the Treehouse Drey shipped. Kinds NOT in this list are still fully movable and
// deletable by their on-canvas handle; they are left off the CREATE list because inventing one
// from scratch is meaningless (pois.climbTrees is derived from the climbable tiles, not read) or
// because there is exactly one of it per zone and it already exists (the named door anchors).
const POI_PLACEABLE = [
  { id: 'huts', label: '🛖 Hut', hint: 'A dwelling on a platform. Its door faces whichever side of the pad is walkable.' },
  { id: 'lanternStrings', label: '🏮 Lantern string', hint: 'Two clicks: one per end. Q and E raise or lower a selected end.' },
  { id: 'groveTrees', label: '🌲 Grove tree', hint: 'One of the ring of trees around the plaza.' },
  { id: 'canopyTrees', label: '🌳 Big oak (climbable, with a crown)', hint: 'A whole oak in one click: a solid trunk you can climb, and a crown of walkable branches at one or two heights to walk out on, rest on and leap between. Pick its size, height and crowns, then click where the trunk stands.' },
  { id: 'market.stalls', label: '🛒 Market stall', hint: 'A stall on the market floor.' },
  { id: 'market.benches', label: '🪑 Market bench', hint: 'A bench on the market floor.' },
  { id: 'market.well', label: '⛲ Market well', hint: 'There is one per town: placing again moves it.' },
  { id: 'trunk', label: '🌳 Great tree anchor', hint: 'The footprint the great oak is drawn on. Area anchor, not a standing spot.' },
  { id: 'trunk2', label: '🌳 Second tree anchor', hint: 'The town’s second great tree, if it has one.' },
];
const POI_MARKER_KINDS = new Set(['market.well']);
const POI_AREA_KINDS = new Set(['trunk', 'trunk2']);
// EDITOR E2E F17: village pieces are drawn in the Great Drey and in maps made with ＋ New map. In
// any other shipped map a placed piece drew nothing but its handle, so it is refused there, saying why.
const villageDrawsHere = () => { const z = String(ctx.getZoneId() || ''); return z === 'drey' || z.startsWith('m-'); };
function placePoi(tx, ty) {
  if (!villageDrawsHere()) { ctx.toast('Village pieces are drawn only in the Great Drey and in maps made with ＋ New map. Use 🌳 Place an asset here instead.'); return; }
  const d = ctx.getDungeon();
  const kind = state.poiKind;
  // TREE WORLD V2: the big tree. Planned before the undo step, so a tree that cannot stand here
  // says why and leaves no empty step behind it.
  if (kind === 'canopyTrees') {
    const opts = treeOpts();
    const plan = canopyTreePlan(d, tx, ty, opts);
    if (plan.error) { ctx.toast(`🌳 No room for the tree here: ${plan.error}.`); return; }
    pushUndo();
    let res = null;
    syncDerivedDecor(() => { res = addCanopyTree(d, tx, ty, opts); });
    afterEdit();
    if (res && res.i != null) { state.sel = [{ kind: 'poi', path: 'canopyTrees', i: res.i, pkind: 'tree' }]; refreshSel(); }
    ctx.toast(`🌳 ${CANOPY_TREE_SIZES[plan.size].label} planted: ${plan.h} tall, ${plan.limbs.length} branches at ${plan.heights.join(' and ')}. Climb it, or move it with Move.`);
    return;
  }
  if (kind === 'lanternStrings') {
    if (!state.lanternA) { state.lanternA = { tx, ty }; ctx.toast(`🏮 First end at (${tx},${ty}). Click the other end, or press Esc to cancel.`); updateStatus(); return; }
    const a = state.lanternA;
    state.lanternA = null;
    if (a.tx === tx && a.ty === ty) { ctx.toast('A lantern string needs two different ends.'); return; }
    pushUndo();
    let i = 0;
    syncDerivedDecor(() => { i = addLanternString(d, a.tx, a.ty, tx, ty); });
    afterEdit();
    state.sel = [{ kind: 'poi', path: 'lanternStrings', i, end: 'b', pkind: 'lantern' }];
    refreshSel();
    ctx.toast('🏮 Lantern string hung. Q and E raise or lower the selected end.');
    return;
  }
  pushUndo();
  let sel = null;
  syncDerivedDecor(() => {
    if (POI_AREA_KINDS.has(kind)) { setPoiArea(d, kind, tx, ty); sel = { kind: 'poi', path: kind, pkind: 'area' }; }
    else if (POI_MARKER_KINDS.has(kind)) { setPoiMarker(d, kind, tx, ty); sel = { kind: 'poi', path: kind, pkind: 'marker' }; }
    else if (kind === 'huts') { const i = addHut(d, tx, ty, { roof: state.hutRoof }); sel = { kind: 'poi', path: 'huts', i, pkind: 'hut' }; }
    else { const i = addPoiPoint(d, kind, tx, ty); sel = { kind: 'poi', path: kind, i, pkind: 'point' }; }
  });
  afterEdit();
  if (sel) { state.sel = [sel]; refreshSel(); }
  const def = POI_PLACEABLE.find((p) => p.id === kind);
  ctx.toast(`${def ? def.label : kind} placed at (${tx},${ty}). Move to reposition, Del to remove.`);
}
// The big tree's options as the controls beside the POI picker hold them.
function treeOpts() {
  const S = CANOPY_TREE_SIZES[state.treeSize] || CANOPY_TREE_SIZES.oak;
  return { size: state.treeSize, crowns: state.treeCrowns, h: Number.isFinite(state.treeH) ? state.treeH : S.h };
}
// Reshape a placed tree (taller, shorter, size, crowns): one undo step, refused in words when the
// new tree would not fit, in which case the map is left exactly as it was.
function editTree(i, patch) {
  const d = ctx.getDungeon();
  pushUndo();
  let res = null;
  syncDerivedDecor(() => { res = reshapeCanopyTree(d, i, patch); });
  afterEdit();
  if (res && res.error) ctx.toast(`🌳 That tree would not fit: ${res.error}.`);
}
// The three POI edits that are not "move it" or "delete it": a hut's shape, a lantern end's
// height, an area anchor's radius. Each is one undo step and re-derives the drawn set-pieces.
function editHut(i, patch) {
  pushUndo();
  syncDerivedDecor(() => setHutShape(ctx.getDungeon(), i, patch));
  afterEdit();
}
function nudgeLantern(h, dh) {
  pushUndo();
  syncDerivedDecor(() => nudgeLanternEnd(ctx.getDungeon(), h.i, h.end, dh));
  afterEdit();
}
// Resize an area anchor WITHOUT moving it. The handle's tx/ty are the centre rounded to a tile
// for drawing; the record's cx/cy can be fractional (the Great Oak's are), so the live record is
// what gets written back, not the handle's rounded copy.
function resizePoiArea(h, dr) {
  const d = ctx.getDungeon();
  const live = poiRecord(d, h) || (d.pois && d.pois[h.path]) || {};
  const cx = Number.isFinite(live.cx) ? live.cx : h.tx;
  const cy = Number.isFinite(live.cy) ? live.cy : h.ty;
  pushUndo();
  syncDerivedDecor(() => setPoiArea(d, h.path, cx, cy, Math.max(0.5, (h.r || 3) + dr)));
  afterEdit();
}
let propCounter = 0;
const newPropId = () => 'p' + Date.now().toString(36) + (propCounter++);
// Place whatever the palette has selected: a prop/primitive (→ dungeon.props) or a
// set-piece (→ dungeon.decor). Primitives carry the chosen color.
function placeAsset(tx, ty) {
  const d = ctx.getDungeon();
  const [cls, kind] = state.placeKind.split(':');
  pushUndo();
  if (cls === 'decor') { freezeDecor(); addDecor(d, DECOR_PLACEABLE[kind].make(tx, ty)); }
  else if (cls === 'asset') {
    // WP-3: a named custom object → a {kind:'custom', assetId} prop record. Renders from the
    // client object store (buildProp → getAssetSpec). Cosmetic only, no collision.
    const p = { id: newPropId(), kind: 'custom', assetId: Number(kind), tx, ty, rot: 0, scale: 1 };
    addProp(d, p);
    if (state.placeElev) setPropElev(d, p.id, topHeightAt(d, tx, ty) + state.placeElev);
  } else {
    const p = { id: newPropId(), kind, tx, ty, rot: 0, scale: 1 };
    if (PROP_CATALOG[kind] && PROP_CATALOG[kind].category === 'primitive') p.color = state.propColor;
    addProp(d, p);
    if (state.placeElev) setPropElev(d, p.id, topHeightAt(d, tx, ty) + state.placeElev); // place at the depth you see (WP-D)
  }
  afterEdit();
}
// ============================================================================
// Smart-placement live ghost (WP-D). A translucent preview of the prop-to-place at
// the resolved surface height under the cursor (pickSurface → topHeightAt), offset by
// the Q/E placement elevation, so you place at the depth you see. Reuses the overlay
// group and WP-C's elevation resolver.
// ============================================================================
let ghostGroup = null;
let ghostKey = '';
function clearGhost() { if (ghostGroup) { overlay.remove(ghostGroup); ghostGroup = null; ghostKey = ''; } }
function updateGhost() {
  if (state.tool === 'brick') { clearGhost(); updateBrickGhost(); return; } // bricks preview a lattice slot, not a surface
  clearBrickGhost();
  if (!state.active || state.tool !== 'prop' || !state.hover) { clearGhost(); return; }
  const [cls, kind] = state.placeKind.split(':');
  if (cls !== 'prop' && cls !== 'asset') { clearGhost(); return; } // set-pieces fall back to the plain hover cursor
  // Rebuild only when the tile / kind / color / elevation changes (buildProp isn't free).
  const key = `${cls}:${kind}|${state.hover.tx},${state.hover.ty}|${state.propColor}|${state.placeElev}`;
  if (key === ghostKey) return;
  clearGhost();
  ghostKey = key;
  const gp = cls === 'asset'
    ? { id: '__ghost', kind: 'custom', assetId: Number(kind), tx: state.hover.tx, ty: state.hover.ty, rot: 0, scale: 1 }
    : { id: '__ghost', kind, tx: state.hover.tx, ty: state.hover.ty, rot: 0, scale: 1 };
  if (cls === 'prop' && PROP_CATALOG[kind] && PROP_CATALOG[kind].category === 'primitive') gp.color = state.propColor;
  const obj = buildProp(gp);
  if (!obj) return;
  const d = ctx.getDungeon();
  const w = tileToWorld(state.hover.tx, state.hover.ty);
  obj.position.set(w.x, topHeightAt(d, state.hover.tx, state.hover.ty) + state.placeElev, w.z);
  obj.traverse((o) => { if (o.isMesh && o.material) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.5; o.material.depthWrite = false; o.raycast = () => {}; } });
  ghostGroup = new THREE.Group();
  ghostGroup.renderOrder = 9995;
  ghostGroup.add(obj);
  overlay.add(ghostGroup);
}
// Shift the placement ghost up/down a step (Q/E while the Place tool is armed).
function adjustGhostElev(dh) {
  state.placeElev = Math.max(-8, Math.min(30, state.placeElev + dh));
  updateGhost();
  ctx.toast(state.placeElev ? `Place elevation: +${state.placeElev.toFixed(2)} above the surface (Q/E)` : 'Place elevation: on the surface');
}
// ============================================================================
// THE BRICK TOOL (P12-2 Phase 1) — face-targeted placement.
//
// This is the one genuinely new interaction in the bundle, and it is what separates "a brick
// builder" from "another tile painter": every other tool picks a tile on a horizontal plane at
// a chosen build height, whereas this one raycasts the brick meshes themselves and reads the
// FACE you hit. Click a top face → the brick goes on top. Click a side face → it goes in the
// neighbouring cell at the same course. Alt-click (and Del on a brick selection) removes the
// brick you actually hit, brick-precise rather than tile-precise.
//
// Everything below resolves support through shared/dungeon.js brickBasesAt — the same function
// layersAt substitutes against and buildBrickMeshes draws from — so the ghost cannot promise a
// brick the collision model would refuse.
// ============================================================================

// The slot the cursor points at: { i, k } in lattice coordinates, or null. `k` may come back
// null when the surface under the cursor is not ON the 0.375 lattice (nothing rests flush on
// it); brickSlotRefusal turns that into a legible message rather than a silent no-op.
const _nMat4 = new THREE.Matrix4();
const _nMat3 = new THREE.Matrix3();
const _nVec = new THREE.Vector3();
function faceNormalOf(hit) {
  if (!hit || !hit.face || !hit.face.normal) return null;
  _nVec.copy(hit.face.normal);
  if (hit.object.isInstancedMesh && hit.instanceId !== undefined) {
    hit.object.getMatrixAt(hit.instanceId, _nMat4);
    _nVec.applyMatrix3(_nMat3.getNormalMatrix(_nMat4)).normalize();
  }
  return _nVec;
}

function pickBrickFace(cx, cy) {
  const d = ctx.getDungeon();
  setRay(cx, cy);
  const world = ctx.getPickTargets && ctx.getPickTargets();
  const hit = world ? ray.intersectObject(world, true)[0] : null;
  if (hit) {
    const recs = hit.object.userData && hit.object.userData.brickRecs;
    if (recs && hit.instanceId !== undefined && recs[hit.instanceId]) {
      const rec = recs[hit.instanceId];
      // The face normal arrives in GEOMETRY space. For a block or a slab that is already the
      // world normal (those instances carry no rotation), but a ramp instance carries a yaw —
      // so the normal is pushed through the instance's own matrix before it is read as a
      // direction. Without this, clicking the east face of an east-facing ramp would build to
      // the north. A ramp's SLOPE has ny ≈ 0.707, so it reads as a top face and stacks, which is
      // what you want from clicking the surface you would walk up.
      const n = faceNormalOf(hit);
      if (!n || n.y > 0.5) return { i: rec.i, k: rec.k + SHAPE_UNITS[rec.s], hit: rec }; // top → stack
      if (n.y < -0.5) return { i: rec.i, k: null, hit: rec };                            // underside → nothing rests there
      const tx = (rec.i % d.W) + (n.x > 0.5 ? 1 : n.x < -0.5 ? -1 : 0);
      const ty = ((rec.i / d.W) | 0) + (n.z > 0.5 ? 1 : n.z < -0.5 ? -1 : 0);
      if (!inBounds(d, tx, ty)) return null;
      return { i: idx(d, tx, ty), k: rec.k, hit: rec }; // side → the neighbour at the same course
    }
    const { tx, ty } = worldToTile(hit.point.x, hit.point.z);
    if (!inBounds(d, tx, ty)) return null;
    return { i: idx(d, tx, ty), k: surfaceSlotK(d, tx, ty, hit.point.y), hit: null };
  }
  const t = pickTile(cx, cy, 0); // no geometry under the cursor — fall back to the ground plane
  if (!t) return null;
  return { i: idx(d, t.tx, t.ty), k: surfaceSlotK(d, t.tx, t.ty, 0), hit: null };
}

// The lattice slot resting on this cell's surface — the top of the run already standing there
// if there is one, else the surface itself. A cell with BOTH a ground surface and a deck above
// is disambiguated by the ray's own hit height, so clicking the ground under a walkway builds
// on the ground and clicking the walkway builds on the walkway.
function surfaceSlotK(d, tx, ty, yHint) {
  const bases = brickBasesAt(d, tx, ty);
  if (!bases.length) return null;
  let base = bases[0];
  if (bases.length > 1 && Number.isFinite(yHint)) {
    for (const b of bases) if (Math.abs(b - yHint) < Math.abs(base - yHint)) base = b;
  }
  const top = brickRunTop(d, tx, ty, base);
  return latticeIndex(top === undefined || top === null ? base : top);
}

// Why this slot can't take a brick, or null when it can. One function so the ghost tint, the
// click refusal and the status line can never disagree about what is legal.
function brickSlotRefusal(d, slot) {
  if (!slot) return 'Point at the ground or at a brick.';
  const { i, k } = slot;
  if (k === null) return 'That surface isn\'t on the brick lattice — nothing rests flush on it.';
  if (k < 0 || k > BRICK_K_MAX) return `Outside the brick build range (0–${(BRICK_K_MAX * BRICK_LATTICE).toFixed(1)} high).`;
  if (brickOccupied(d, i, k, state.brickShape)) return 'There\'s already a brick there.';
  const tx = i % d.W;
  const ty = (i / d.W) | 0;
  if (!brickSupported(d, tx, ty, k, brickBasesAt(d, tx, ty))) {
    return 'A brick needs floor, a platform, or another brick under it — no floating bricks.';
  }
  if (brickCount(d) >= BRICK_MAX) return `This map is at its ${BRICK_MAX}-brick cap.`;
  return null;
}

// The slot the tool would act on right now: the raw face pick, shifted by the Q/E lift.
function armedBrickSlot(cx, cy) {
  const slot = pickBrickFace(cx, cy);
  if (slot && slot.k !== null && state.brickLift) slot.k += state.brickLift;
  return slot;
}

// ── STROKES ─────────────────────────────────────────────────────────────────────────────────
// A brick drag is ONE op, not one op per brick. The stroke accumulates into a live `added` /
// `removed` ledger and commits a SINGLE delta on pointer-up; while it is running, each change
// re-meshes only the brick meshes (afterEdit's 'bricks' scope) and the reachability BFS is not
// run at all — a full BFS per brick is indefensible at 3,000 bricks, and the ribbon is advisory,
// so it runs once when you let go. Plan §6.4's gate, in one place: 100 bricks = 1 undo entry,
// 1 rebuild, 1 BFS.
//
// Three shapes of stroke, chosen by the modifier held when the drag STARTS (so it can't change
// mid-drag and leave half a rectangle behind):
//   free            paint every slot the cursor crosses
//   Shift  line     a straight run from the anchor to the cursor, rubber-banded
//   Ctrl/⌘ rect     a filled rectangle from the anchor to the cursor, rubber-banded
// The rubber-banded modes RE-DERIVE the target set on every move and remove the bricks the
// previous frame laid outside it, so dragging back shrinks the run instead of stranding it.
let stroke = null; // { erase, mode, i0, k, tiles: Map<cellIndex, rec>, removed: [] }

function strokeCommit() {
  if (!stroke) return;
  const added = [...stroke.tiles.values()];
  if (added.length || stroke.removed.length) {
    pushBrickDelta(added, stroke.removed);
    afterEdit(); // the ONE full pass: minimap, reachability ribbon, size meter
  }
  stroke = null;
}

// Lay one brick at `slot` into the running stroke, or say why not. Returns the record or null.
function strokeAdd(d, slot) {
  const why = brickSlotRefusal(d, slot);
  if (why) return null;
  const rec = addBrick(d, slot.i, slot.k, state.brickShape, state.deckStyle, state.brickOrient);
  if (rec) stroke.tiles.set(slot.i, rec);
  return rec;
}
// Pull one brick out of the world and into the stroke's removal ledger. A brick this same
// stroke ADDED is un-added instead of recorded as a removal, so a paint-then-backtrack drag
// commits a delta describing only what actually changed.
function strokeRemove(d, i, k) {
  const rec = brickAt(d, i, k);
  if (!rec) return false;
  const mine = stroke && stroke.tiles.get(i);
  const copy = { ...rec };
  removeBrick(d, i, k);
  if (mine && mine.k === k) stroke.tiles.delete(i);
  else if (stroke) stroke.removed.push(copy);
  return true;
}

// The cells a line / rect stroke covers, anchored at the press and dragged to `i1`.
function strokeCells(d, i0, i1, mode) {
  const x0 = i0 % d.W, y0 = (i0 / d.W) | 0;
  const x1 = i1 % d.W, y1 = (i1 / d.W) | 0;
  const out = [];
  if (mode === 'rect') {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) out.push(idx(d, x, y));
    }
    return out;
  }
  // A line is axis-locked to the longer run — bricks are tile-locked, and a Bresenham diagonal
  // through a grid of solid blocks reads as a staircase of gaps, not a wall.
  if (Math.abs(x1 - x0) >= Math.abs(y1 - y0)) {
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) out.push(idx(d, x, y0));
  } else {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) out.push(idx(d, x0, y));
  }
  return out;
}

// Rubber-band a line/rect stroke to the cursor: add what the new shape needs, take back what
// this stroke laid outside it.
function strokeBand(d, i1) {
  const want = new Set(strokeCells(d, stroke.i0, i1, stroke.mode));
  for (const [i, rec] of [...stroke.tiles]) {
    if (!want.has(i)) { removeBrick(d, i, rec.k); stroke.tiles.delete(i); }
  }
  for (const i of want) {
    if (stroke.tiles.has(i)) continue;
    // Each cell resolves its OWN slot at the anchor's lattice index, so a run laid across
    // uneven ground still refuses the cells that would float (brickSlotRefusal decides).
    strokeAdd(d, { i, k: stroke.k });
  }
}

function beginBrickStroke(e, cx, cy) {
  const d = ctx.getDungeon();
  const erase = !!e.altKey;
  const mode = e.shiftKey ? 'line' : (e.ctrlKey || e.metaKey) ? 'rect' : 'free';
  if (erase) {
    const slot = pickBrickFace(cx, cy);
    if (!slot || !slot.hit) { ctx.toast('Alt-click (or Alt-drag) bricks to remove them.'); return; }
    stroke = { erase: true, mode: 'free', i0: slot.hit.i, k: slot.hit.k, tiles: new Map(), removed: [] };
    strokeRemove(d, slot.hit.i, slot.hit.k);
    state.drag = { tool: 'brickstroke' };
    afterEdit(true, 'bricks');
    return;
  }
  const slot = armedBrickSlot(cx, cy);
  const why = brickSlotRefusal(d, slot);
  if (why) ctx.toast(why);
  // A refused FIRST cell still arms the stroke as long as the cursor resolved a real lattice
  // slot: a rectangle drag that happens to start on an occupied cell should fill the other
  // forty, not refuse the whole gesture. Each cell is judged on its own by brickSlotRefusal.
  if (!slot || slot.k === null) return;
  stroke = { erase: false, mode, i0: slot.i, k: slot.k, tiles: new Map(), removed: [] };
  strokeAdd(d, slot);
  state.drag = { tool: 'brickstroke' };
  afterEdit(true, 'bricks');
}

function continueBrickStroke(cx, cy) {
  if (!stroke) return;
  const d = ctx.getDungeon();
  if (stroke.erase) {
    const slot = pickBrickFace(cx, cy);
    if (slot && slot.hit && strokeRemove(d, slot.hit.i, slot.hit.k)) afterEdit(true, 'bricks');
    return;
  }
  if (stroke.mode === 'free') {
    // ONE brick per cell per stroke: without it, the slot the cursor resolves to walks up the
    // column the drag just laid and a wobble of the mouse builds a tower.
    const slot = armedBrickSlot(cx, cy);
    if (slot && slot.k !== null && !stroke.tiles.has(slot.i) && strokeAdd(d, slot)) afterEdit(true, 'bricks');
    return;
  }
  const t = pickTile(cx, cy, latticeY(stroke.k));
  if (!t || !inBounds(d, t.tx, t.ty)) return;
  const i1 = idx(d, t.tx, t.ty);
  if (i1 === stroke.last) return; // one rebuild per cell the cursor ENTERS, not per mousemove event
  stroke.last = i1;
  strokeBand(d, i1);
  afterEdit(true, 'bricks');
}

// --- delta undo for brick strokes -------------------------------------------
// snap() deep-clones the WHOLE document and 60 of those are kept, so folding 3,000 brick
// records into it would retain 180,000 objects. Brick ops therefore push a DELTA entry instead
// — `{kind:'bricks', added, removed}` — which undo()/redo() apply in reverse. Bricks are
// deliberately absent from snap()/restore() as a result: another tool's snapshot neither
// captures nor clobbers them, so this change cannot make any other tool's undo heavier or
// wrong. A brick op that lands between two snapshots still unwinds in the right order because
// every op — snapshot or delta — occupies one slot on the same stack.
function pushBrickDelta(added, removed) {
  state.undo.push({ kind: 'bricks', added: added.map((b) => ({ ...b })), removed: removed.map((b) => ({ ...b })) });
  if (state.undo.length > 60) state.undo.shift();
  state.redo.length = 0;
}
function applyBrickDelta(e, inverse) {
  const d = ctx.getDungeon();
  const add = inverse ? e.removed : e.added;
  const rem = inverse ? e.added : e.removed;
  for (const b of rem) removeBrick(d, b.i, b.k);   // removals first: a re-add may reuse the slot
  for (const b of add) addBrick(d, b.i, b.k, b.s, b.m);
}

// --- the brick ghost --------------------------------------------------------
// Reuses updateGhost's shipped pattern wholesale: a translucent preview at the resolved slot,
// rebuilt only when the slot / shape / material / validity changes. RED and click-refusing when
// the slot is illegal, so "why won't it go there" is answered before the click, not after.
let brickGhost = null;
let brickGhostKey = '';
function clearBrickGhost() {
  if (!brickGhost) return;
  overlay.remove(brickGhost);
  brickGhost.geometry.dispose();
  brickGhost.material.dispose();
  brickGhost = null;
  brickGhostKey = '';
}
function updateBrickGhost() {
  if (!state.active || state.tool !== 'brick' || state.mouseX === undefined) { clearBrickGhost(); return; }
  const d = ctx.getDungeon();
  const slot = armedBrickSlot(state.mouseX, state.mouseY);
  const bad = brickSlotRefusal(d, slot);
  if (!slot || slot.k === null) { clearBrickGhost(); return; }
  const key = `${slot.i}|${slot.k}|${state.brickShape}|${state.brickOrient}|${state.deckStyle}|${bad ? 1 : 0}`;
  if (key === brickGhostKey) return;
  clearBrickGhost();
  brickGhostKey = key;
  const units = SHAPE_UNITS[state.brickShape] * BRICK_LATTICE;
  // A ramp previews as the SAME wedge the render pass draws, from world.js's own geometry and
  // yaw table — so the ghost can never promise a shape the committed brick would not be. It is
  // shrunk by the same 0.98 the box ghost uses, via scale rather than a second geometry.
  const ramp = isOrientedShape(state.brickShape);
  const mesh = new THREE.Mesh(
    ramp ? rampGeometry() : new THREE.BoxGeometry(TILE * 0.98, units, TILE * 0.98),
    new THREE.MeshBasicMaterial({ color: bad ? 0xff5a5a : materialHex(state.deckStyle), transparent: true, opacity: bad ? 0.35 : 0.5, depthWrite: false }),
  );
  if (ramp) {
    mesh.scale.set(0.98, 0.98, 0.98);
    mesh.rotation.y = RAMP_YAW[state.brickOrient] ?? 0;
  }
  const w = tileToWorld(slot.i % d.W, (slot.i / d.W) | 0);
  mesh.position.set(w.x, latticeY(slot.k) + units / 2, w.z);
  mesh.raycast = () => {}; // never let the preview shadow the thing it previews
  mesh.renderOrder = 9995;
  overlay.add(mesh);
  brickGhost = mesh;
}
// Q/E shift the placement slot up/down ONE LATTICE UNIT (BRICK_LATTICE) rather than a whole step, so a
// course can be nudged onto a half-height surface. An unsupported result just turns the ghost
// red — the grounded rule is still the thing that decides.
function adjustBrickLift(dk) {
  state.brickLift = Math.max(-BRICK_K_MAX, Math.min(BRICK_K_MAX, state.brickLift + dk));
  brickGhostKey = '';
  updateBrickGhost();
  ctx.toast(state.brickLift ? `Brick slot: ${state.brickLift > 0 ? '+' : ''}${(state.brickLift * BRICK_LATTICE).toFixed(3)} from the surface (Q/E)` : 'Brick slot: on the surface');
}
// One brick, described the way the author thinks about it: what it is, what it's made of, where
// it sits and (for a ramp) which way it climbs. Read live from the document, so the hover chip,
// the stack menu and the inspector title are three views of the same record.
const SHAPE_LABEL = { b: '🧱 block', s: '▬ slab', r: '◺ ramp' };
function brickLabel(d, it) {
  const rec = brickAt(d, it.i, it.k);
  const where = `(${it.i % d.W}, ${(it.i / d.W) | 0}) @ ${latticeY(it.k).toFixed(3)}`;
  if (!rec) return `brick ${where}`;
  const mat = (STRUCT_MATERIALS.find((m) => m.id === rec.m) || {}).label || `material ${rec.m}`;
  return `${SHAPE_LABEL[rec.s] || rec.s}${rec.o ? ` ${rec.o.toUpperCase()}↑` : ''} · ${mat} · ${where}`;
}

// The shape + orientation pickers and `state` are kept in step from ONE place, so the toolbar,
// the ghost and the next placed brick can never disagree about what is armed.
function syncBrickCtl() {
  if (!els.brickshape) return;
  els.brickshape.value = state.brickShape;
  els.brickorient.value = state.brickOrient;
  els.brickorient.style.display = isOrientedShape(state.brickShape) ? '' : 'none';
}
function setBrickShape(s) {
  if (!SHAPE_UNITS[s]) return;
  state.brickShape = s;
  syncBrickCtl();
  brickGhostKey = '';
  updateBrickGhost();
}
// R rotates the armed ramp (and, with a ramp selection, the selected ramps) — the same verb the
// rest of the editor already binds to "turn the thing".
function rotateBrickOrient() {
  state.brickOrient = BRICK_ORIENTS[(BRICK_ORIENTS.indexOf(state.brickOrient) + 1) % BRICK_ORIENTS.length];
  syncBrickCtl();
  brickGhostKey = '';
  updateBrickGhost();
  ctx.toast(`Ramp rises ${state.brickOrient.toUpperCase()}`);
}

// --- column raise / lower ---------------------------------------------------
// The verb that makes a brick SELECTION editable in bulk: raise adds one brick on top of every
// selected brick's column, lower takes the topmost one off. It works on COLUMNS rather than on
// the selected records themselves because the grounded rule (shared/bricks.js) means a column is
// the only unit a brick can be added to or removed from without leaving a floater — "raise this
// brick" is not a thing the model can express, but "raise this column" is exactly one course.
// One delta for the whole op, however many columns are selected.
function raiseBrickColumns(dir) {
  const d = ctx.getDungeon();
  const cells = new Map(); // cellIndex -> the selected record that named it (for shape/material)
  for (const it of state.sel) if (it.kind === 'brick') { if (!cells.has(it.i)) cells.set(it.i, it); }
  if (!cells.size) return;
  const added = [], removed = [];
  let refused = 0;
  for (const [i, it] of cells) {
    const tx = i % d.W, ty = (i / d.W) | 0;
    for (const base of brickBasesAt(d, tx, ty)) {
      // THE run the selected brick belongs to. A walk-under deck cell carries two independent
      // runs (ground and deck — shared/dungeon.js brickBasesAt), and raising the wrong one is
      // the kind of quiet wrongness that only shows up three edits later.
      const run = brickRunFrom(d, tx, ty, base);
      if (!run.length || !run.some((b) => b.k === it.k)) continue;
      if (dir > 0) {
        const top = run[run.length - 1];
        const proto = brickAt(d, it.i, it.k) || top; // match what you selected, not what's on top
        const rec = addBrick(d, i, top.k + SHAPE_UNITS[top.s], proto.s, proto.m, proto.o);
        if (rec) added.push(rec); else refused++;
      } else {
        const top = run[run.length - 1];
        const copy = { ...top };
        if (removeBrick(d, i, top.k)) removed.push(copy); else refused++;
      }
      break; // one run per cell — the run the selected brick belongs to is the grounded one
    }
  }
  if (!added.length && !removed.length) { ctx.toast(refused ? 'No room to raise those columns.' : 'Nothing to change.'); return; }
  pushBrickDelta(added, removed);
  // A lower can strand the selection on a brick that no longer exists; drop those entries.
  state.sel = state.sel.filter((it) => it.kind !== 'brick' || brickAt(d, it.i, it.k));
  afterEdit();
  ctx.toast(dir > 0 ? `⬆ ${added.length} column${added.length === 1 ? '' : 's'} raised a course` : `⬇ ${removed.length} course${removed.length === 1 ? '' : 's'} removed`);
}

// Retype every selected brick — shape, material or orientation — in place. A refusal (growing a
// slab back into a block whose second unit is taken) leaves that brick alone and is counted, so
// the toast tells you it didn't all land instead of silently doing half the job.
function retypeSelectedBricks(patch) {
  const d = ctx.getDungeon();
  const added = [], removed = [];
  let refused = 0;
  for (const it of state.sel) {
    if (it.kind !== 'brick') continue;
    const before = brickAt(d, it.i, it.k);
    if (!before) continue;
    const copy = { ...before };
    const rec = retypeBrick(d, it.i, it.k, patch);
    if (!rec) { refused++; continue; }
    removed.push(copy);
    added.push({ ...rec });
  }
  if (!added.length) { ctx.toast(refused ? 'No room to change those bricks.' : 'Select a brick first.'); return; }
  pushBrickDelta(added, removed);
  afterEdit();
  if (refused) ctx.toast(`${added.length} changed, ${refused} refused (no room).`);
}

// --- Path Bridge (canopy walkway) — waypoint drawing, live ghost, one-op commit ----
// A multi-click tool (unlike the drag-based deck/span/stair): each click drops a waypoint, the
// path curves smoothly through them (pathCells / Catmull-Rom), Enter or re-clicking the last
// point commits, Esc cancels. The whole committed run is ONE pathDeck op — one undo step — of
// plain walk-under deck cells, so afterwards it selects / moves / nudges like any platform.
let pathPreviewGroup = null;
function clearPathPreview() { if (pathPreviewGroup) { overlay.remove(pathPreviewGroup); pathPreviewGroup = null; } }
function cancelPath() { if (!state.path) return; state.path = null; clearPathPreview(); }
// Committed waypoints + the live hover as a provisional endpoint (so the ghost shows the run
// you'd get by clicking here now, at the current build height).
function pathWaypoints() {
  const wps = state.path ? state.path.slice() : [];
  if (state.hover) wps.push({ tx: state.hover.tx, ty: state.hover.ty, h: state.deckHeight });
  return wps;
}
function updatePathPreview() {
  clearPathPreview();
  if (state.tool !== 'pathbridge') return;
  hoverQuad.visible = false; // the ghost band replaces the plain hover cursor
  const wps = pathWaypoints();
  if (!wps.length) return;
  const { cells } = pathCells(ctx.getDungeon(), wps, state.pathWidth);
  if (!cells.length) return;
  pathPreviewGroup = new THREE.Group();
  pathPreviewGroup.renderOrder = 9992;
  const geo = new THREE.PlaneGeometry(TILE * 0.92, TILE * 0.92);
  geo.rotateX(-Math.PI / 2);
  const inst = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: materialHex(state.deckStyle), transparent: true, opacity: 0.55, depthWrite: false, depthTest: false }), cells.length);
  const m = new THREE.Object3D();
  cells.forEach((c, i) => { const w = tileToWorld(c.tx, c.ty); m.position.set(w.x, (c.h || 0) + 0.08, w.z); m.updateMatrix(); inst.setMatrixAt(i, m.matrix); });
  pathPreviewGroup.add(inst);
  for (const wp of (state.path || [])) { const pin = makePin(0xffe080); const w = tileToWorld(wp.tx, wp.ty); pin.position.set(w.x, (wp.h || 0) + 2.2, w.z); pin.renderOrder = 9994; pathPreviewGroup.add(pin); }
  overlay.add(pathPreviewGroup);
}
// E/Q while the Path Bridge is armed: raise/lower the BUILD height. New waypoints record it,
// so raising it between clicks makes the next leg climb — that's how you draw a sloped bridge;
// leaving it fixed draws a level one. The ghost updates live.
function adjustPathHeight(dh) {
  setDeckHeight(state.deckHeight + dh);
  updatePathPreview();
  ctx.toast(`Build height ${state.deckHeight.toFixed(1)}${state.path && state.path.length ? ' — next waypoint climbs to here (slope)' : ''}.`);
}
function onPathDown(cx, cy) {
  const t = pickSurface(cx, cy);
  if (!t) return;
  if (!state.path) state.path = [];
  const last = state.path[state.path.length - 1];
  // Re-clicking the last waypoint (also where a double-click lands) commits the run.
  if (last && last.tx === t.tx && last.ty === t.ty) { commitPath(); return; }
  state.path.push({ tx: t.tx, ty: t.ty, h: state.deckHeight });
  state.hover = t;
  updatePathPreview();
  updateStatus();
  ctx.toast(state.path.length === 1
    ? '🌿 Waypoint 1 — click to extend, bend it around a tree; Enter / re-click the last point to build, Esc cancels.'
    : `🌿 Waypoint ${state.path.length} at height ${state.deckHeight.toFixed(1)}.`);
}
function commitPath() {
  const wps = state.path || [];
  if (wps.length < 2) { cancelPath(); ctx.toast('A path bridge needs at least 2 waypoints.'); return; }
  const d = ctx.getDungeon();
  pushUndo();
  const { cells, maxStep } = pathDeck(d, wps, state.deckStyle, state.pathWidth);
  state.path = null; clearPathPreview();
  if (!cells.length) { afterEdit(); return; }
  // Select the whole freshly-built run as one struct (built straight from the committed cells,
  // so a SLOPED run — whose heights vary beyond selectDeck's tolerance — is still grabbed whole).
  state.sel = [{ kind: 'struct', region: cells.map((c) => ({ tx: c.tx, ty: c.ty, h: c.h })) }];
  afterEdit();
  // STEP_MAX: match ramp/stair — interpolate, don't clamp; warn (never block) when too steep.
  // EDITOR E2E F29 / F23: against the chosen rise per step, not only the hard 0.75 limit.
  if (maxStep > state.rise + 1e-6) ctx.toast(`⚠ Walkway climbs ${maxStep.toFixed(2)} per step, more than your ${state.rise.toFixed(2)} limit${maxStep > 0.75 + 1e-6 ? ' and too steep to walk' : ''}: lengthen the run, add waypoints, or lower the slope.`);
  else ctx.toast(`🌿 Canopy walkway built — ${cells.length} tiles, ${state.pathWidth} wide.`);
  // Reachability nudge (W6-B): a bridge to nowhere warns but never blocks the edit. The save gate's
  // own question (tree world v2: climbs and jumps count), so the nudge never cries wolf at a limb.
  const res = checkSaveGate(d);
  if (!res.ok) ctx.toast(`▲ ${res.failures.length} spot(s) now unreachable — the walkway may not connect yet. (Editing still allowed.)`);
}
function freezeDecor() { ensureDecor(ctx.getDungeon(), extractDecor(ctx.getDungeon(), ctx.getZoneId())); }

// --- undo/redo (snapshot the whole document; cheap at these sizes) ----------
function snap() {
  const d = ctx.getDungeon();
  return {
    tiles: d.tiles.slice(), heights: d.heights.slice(), bridges: d.bridges.slice(),
    spawn: { ...d.spawn },
    exits: JSON.parse(JSON.stringify(d.exits || [])),
    props: JSON.parse(JSON.stringify(d.props || [])),
    pois: JSON.parse(JSON.stringify(d.pois || {})),
    decor: d.decor ? JSON.parse(JSON.stringify(d.decor)) : null,
    bridgeStyle: d.bridgeStyle ? d.bridgeStyle.slice() : null,
    floorStyle: d.floorStyle ? d.floorStyle.slice() : null,
    tileType: d.tileType ? d.tileType.slice() : null,
    tileTypes: d.tileTypes ? JSON.parse(JSON.stringify(d.tileTypes)) : null,
    decks2: d.decks2 ? d.decks2.map((r) => ({ i: r.i, h: r.h, s: r.s })) : null,
  };
}
function restore(s) {
  const d = ctx.getDungeon();
  d.tiles.set(s.tiles); d.heights.set(s.heights); d.bridges.set(s.bridges);
  d.spawn = { ...s.spawn };
  d.exits = JSON.parse(JSON.stringify(s.exits));
  d.props = JSON.parse(JSON.stringify(s.props));
  d.pois = JSON.parse(JSON.stringify(s.pois));
  if (s.decor) d.decor = JSON.parse(JSON.stringify(s.decor)); else delete d.decor;
  if (s.bridgeStyle) { if (!d.bridgeStyle) d.bridgeStyle = new Uint8Array(d.W * d.H); d.bridgeStyle.set(s.bridgeStyle); } else if (d.bridgeStyle) d.bridgeStyle.fill(0);
  if (s.floorStyle) { if (!d.floorStyle) d.floorStyle = new Uint8Array(d.W * d.H); d.floorStyle.set(s.floorStyle); } else if (d.floorStyle) d.floorStyle.fill(0);
  if (s.tileType) { if (!d.tileType) d.tileType = new Uint8Array(d.W * d.H); d.tileType.set(s.tileType); } else if (d.tileType) d.tileType.fill(0);
  if (s.tileTypes) d.tileTypes = JSON.parse(JSON.stringify(s.tileTypes)); else delete d.tileTypes;
  if (s.decks2) d.decks2 = s.decks2.map((r) => ({ ...r })); else delete d.decks2;
  buildDeckIndex(d);
}
function pushUndo() { state.undo.push(snap()); if (state.undo.length > 60) state.undo.shift(); state.redo.length = 0; }
// Both stacks hold EITHER a whole-document snapshot or a brick DELTA ({kind:'bricks'}); the
// entry says which, so the two kinds interleave in click order on one stack (see pushBrickDelta).
// EDITOR E2E F30: an undo used to happen in silence, so an undo that took out a platform far up a
// tree (or anywhere off screen) left nothing to notice it by; the tree-world builder saved a map
// missing its crown nest and found out only from the server's copy. Each undo and redo now says
// what it changed and where, read off the two whole-map snapshots either side of it.
function describeDiff(a, b) {
  const d = ctx.getDungeon();
  const parts = [];
  let first = -1;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const cells = (x, y, one, many) => {
    if (!x && !y) return;
    let n = 0;
    const len = Math.max(x ? x.length : 0, y ? y.length : 0);
    for (let i = 0; i < len; i++) if ((x ? x[i] : 0) !== (y ? y[i] : 0)) { n++; if (first < 0) first = i; }
    if (n) parts.push(plural(n, one, many));
  };
  cells(a.bridges, b.bridges, 'platform cell', 'platform cells');
  { // P12: the stacked platforms, counted by (cell, height)
    const ka = new Set((a.decks2 || []).map((r) => r.i + ':' + r.h)), kb2 = new Set((b.decks2 || []).map((r) => r.i + ':' + r.h));
    let n = 0; for (const k of ka) if (!kb2.has(k)) n++; for (const k of kb2) if (!ka.has(k)) n++;
    if (n) { parts.push(plural(n, 'upper platform', 'upper platforms')); if (first < 0) first = +[...ka, ...kb2].find((k) => !(ka.has(k) && kb2.has(k))).split(':')[0]; }
  }
  cells(a.tiles, b.tiles, 'ground tile', 'ground tiles');
  cells(a.heights, b.heights, 'ground height', 'ground heights');
  cells(a.tileType, b.tileType, 'tile type', 'tile types');
  cells(a.bridgeStyle, b.bridgeStyle, 'material', 'materials');
  const listDiff = (x, y, key) => {
    const mx = new Map((x || []).map((r, i) => [key(r, i), JSON.stringify(r)]));
    const my = new Map((y || []).map((r, i) => [key(r, i), JSON.stringify(r)]));
    let n = 0;
    for (const [k, v] of mx) if (my.get(k) !== v) n++;
    for (const k of my.keys()) if (!mx.has(k)) n++;
    return n;
  };
  const props = listDiff(a.props, b.props, (r, i) => r.id || i);
  if (props) parts.push(plural(props, 'prop', 'props'));
  const exits = listDiff(a.exits, b.exits, (r) => `${r.tx},${r.ty}`);
  if (exits) parts.push(plural(exits, 'door', 'doors'));
  const decor = listDiff(a.decor, b.decor, (r, i) => r.id || i);
  if (decor) parts.push(plural(decor, 'set-piece', 'set-pieces'));
  const pk = new Set([...Object.keys(a.pois || {}), ...Object.keys(b.pois || {})]);
  const poiKeys = [...pk].filter((k) => JSON.stringify((a.pois || {})[k]) !== JSON.stringify((b.pois || {})[k]));
  if (poiKeys.length) parts.push(poiKeys.map((k) => ({ npcs: 'NPCs', stations: 'stations', spawns: 'spawn anchors', loot: 'loot anchors' })[k] || k).join(', '));
  if (JSON.stringify(a.spawn) !== JSON.stringify(b.spawn)) parts.push('the spawn point');
  const where = first >= 0 && d ? ` around (${first % d.W}, ${Math.floor(first / d.W)})` : '';
  return parts.length ? parts.join(', ') + where : '';
}
function undo() {
  if (!state.undo.length) { ctx.toast('Nothing to undo.'); return; }
  const e = state.undo[state.undo.length - 1];
  if (e && e.kind === 'bricks') { state.undo.pop(); applyBrickDelta(e, true); state.redo.push(e); state.sel = []; afterEdit(true, 'bricks'); ctx.toast('↶ Undid a brick stroke.'); return; }
  const now = snap(); const was = state.undo.pop();
  state.redo.push(now); restore(was); state.sel = [];
  const what = describeDiff(now, was);
  afterEdit(!!what); // a map that differs from what was saved is unsaved, whichever way it got there
  ctx.toast(what ? `↶ Undid: ${what}.` : '↶ Undid a change that made no difference to the map.');
}
function redo() {
  if (!state.redo.length) { ctx.toast('Nothing to redo.'); return; }
  const e = state.redo[state.redo.length - 1];
  if (e && e.kind === 'bricks') { state.redo.pop(); applyBrickDelta(e, false); state.undo.push(e); state.sel = []; afterEdit(true, 'bricks'); ctx.toast('↷ Redid a brick stroke.'); return; }
  const now = snap(); const was = state.redo.pop();
  state.undo.push(now); restore(was); state.sel = [];
  const what = describeDiff(now, was);
  afterEdit(!!what);
  ctx.toast(what ? `↷ Redid: ${what}.` : '↷ Redid a change that made no difference to the map.');
}

// --- highlight overlay (lives on scene, survives re-mesh) -------------------
let overlay = null;
let hoverQuad = null;
let selGroup = null;     // rebuilt each refreshSel: pins + tile quads for the selection
let rectQuad = null;
let entGroup = null;
function buildOverlay() {
  overlay = new THREE.Group();
  overlay.renderOrder = 9990;
  const quadGeo = new THREE.PlaneGeometry(TILE, TILE);
  quadGeo.rotateX(-Math.PI / 2);
  hoverQuad = new THREE.Mesh(quadGeo, new THREE.MeshBasicMaterial({ color: 0x74af4c, transparent: true, opacity: 0.35, depthWrite: false, depthTest: false }));
  hoverQuad.renderOrder = 9991;
  hoverQuad.visible = false;
  rectQuad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffd860, transparent: true, opacity: 0.28, depthWrite: false, depthTest: false }));
  rectQuad.geometry.rotateX(-Math.PI / 2);
  rectQuad.renderOrder = 9991;
  rectQuad.visible = false;
  overlay.add(hoverQuad, rectQuad);
  ctx.scene.add(overlay);
}
// One silhouette per POI family, so "what am I about to grab" is legible before the tooltip:
// a house wedge for a hut, a small sphere for a lantern end, a cone for a tile point, a wide
// flat ring for an area anchor (a trunk's footprint), a thin post for a named marker.
// Built once and SHARED across every handle mesh. A town carries fifty-odd handles and the
// overlay is rebuilt on every committed edit, so minting geometry per pin per edit would leak a
// few hundred buffers a minute on a long session (three.js geometries are not GC-managed).
const POI_HANDLE_GEO = (() => {
  // EDITOR E2E (parity): an area anchor's ring was a 0.1-thick hoop with nothing in its middle, so
  // a click on the anchor (a new map's own pond, a tree anchor) went straight through to the ground.
  const ring = new THREE.TorusGeometry(0.8, 0.24, 6, 16); ring.rotateX(-Math.PI / 2);
  const g = {
    hut: new THREE.ConeGeometry(0.55, 0.8, 4),
    lantern: new THREE.SphereGeometry(0.3, 10, 8),
    point: new THREE.ConeGeometry(0.3, 0.9, 6),
    area: ring,
    marker: new THREE.CylinderGeometry(0.1, 0.1, 1.4, 6),
  };
  return g;
})();
const POI_HANDLE_COLOR = { hut: 0xe0925a, lantern: 0xffe07a, point: 0x8fd67a, area: 0xa77bd8, marker: 0xc8c8c8, tree: 0x7fe05a };
// TREE WORLD V2: a big tree's handle is a ring round its trunk at the foot. Its centre tile is bark
// inside a six-to-ten-unit bole, so a pin there would be buried in the wood; the ring sits just
// outside the bark where it can be seen and clicked from any side. One per tree, sized to it.
const treeRingCache = new Map();
function treeRingGeo(r) {
  const key = String(r);
  if (!treeRingCache.has(key)) { const g = new THREE.TorusGeometry((Number(r) || 1.3) * TILE + 0.7, 0.3, 6, 28); g.rotateX(-Math.PI / 2); treeRingCache.set(key, g); }
  return treeRingCache.get(key);
}
function poiHandleAt(i) { return (state.poiHandles || [])[i] || null; }
// The raw pois record a list-shaped handle points at (null for a named anchor, which has no list).
function poiRecord(d, h) {
  if (!d.pois || h.i == null) return null;
  const parts = String(h.path).split('.');
  let node = d.pois;
  for (const k of parts) { node = node && node[k]; if (!node) return null; }
  return Array.isArray(node) ? node[h.i] || null : null;
}
// Resolve a {kind:'poi'} selection item back to a live handle. The selection stores the ADDRESS
// (path / index / end), not the handle object, because a list splice invalidates objects.
function selToPoiHandle(it) {
  return (state.poiHandles || []).find((h) => h.path === it.path && h.i === it.i && (h.end || '') === (it.end || '')) || null;
}
function refreshEntityMarkers() {
  if (entGroup) { overlay.remove(entGroup); entGroup = null; }
  const d = ctx.getDungeon();
  const pois = d.pois || {};
  const entries = [
    ...Object.entries(pois.npcs || {}).map(([key, p]) => ({ key, group: 'npcs', p, color: 0x46d6e0 })),
    ...Object.entries(pois.stations || {}).map(([key, p]) => ({ key, group: 'stations', p, color: 0xffd060 })),
  ];
  // Spawn ANCHORS (pois.spawns): red = enemy, green = forage node, gold = chest. Carry a
  // spawnId so pickStack resolves a click straight to the authored {kind:'mob'} record.
  const SPAWN_COLOR = { enemy: 0xff5a5a, node: 0x7be86a, chest: 0xffcf5a };
  const spawns = (Array.isArray(pois.spawns) ? pois.spawns : []).map((s) => ({ s, color: SPAWN_COLOR[s.kind || 'enemy'] || 0xff5a5a }));
  // Authored loot anchors (pois.loot): a first-class selectable now — a gold octahedron pin per
  // anchor, raycastable so click/marquee/select-all can grab it (and Move/Delete act on it).
  const loots = (Array.isArray(pois.loot) ? pois.loot : []).filter((l) => l && Number.isFinite(l.tx) && Number.isFinite(l.ty));
  // PARITY — THE RENDERER'S POIs GET A HANDLE. A hut, a lantern string and a grove tree are
  // drawn from `pois`, but the village kinds are merged into shared geometry buckets for draw
  // calls (decor.js DECOR_MERGED), which throws away the per-object pick the editor relies on.
  // So the editor draws its OWN handle for every POI instead of trying to click the art: a pin
  // in the overlay, raycastable, carrying the handle it stands for. That is why these are
  // grabbable even though the thing they move is a single triangle in a merged mesh.
  state.poiHandles = poiHandles(d);
  if (!entries.length && !spawns.length && !loots.length && !state.poiHandles.length) return;
  entGroup = new THREE.Group();
  entGroup.renderOrder = 9992;
  state.poiHandles.forEach((hnd, i) => {
    if (!layerAllows({ kind: 'poi' })) return;
    if (!inBounds(d, hnd.tx, hnd.ty)) return;
    const w = tileToWorld(hnd.tx, hnd.ty);
    // A lantern end sits at its own authored world-Y (that is the number being aimed); every
    // other handle rides the surface under it.
    const y = hnd.kind === 'lantern' && Number.isFinite(hnd.h) ? hnd.h : topHeightAt(d, hnd.tx, hnd.ty);
    const geo = hnd.kind === 'tree' ? treeRingGeo(hnd.r) : (POI_HANDLE_GEO[hnd.kind] || POI_HANDLE_GEO.point);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: POI_HANDLE_COLOR[hnd.kind] || 0xb98cff, transparent: true, opacity: 0.8, depthWrite: false }));
    m.position.set(w.x, hnd.kind === 'tree' ? 0.35 : y + 0.8, w.z);
    m.userData.poiIdx = i;
    entGroup.add(m);
  });
  for (const { key, group, p, color } of entries) {
    const w = tileToWorld(p.tx, p.ty);
    const y = topHeightAt(d, p.tx, p.ty);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.3, 1.7, 8), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, depthWrite: false }));
    m.position.set(w.x, y + 0.85, w.z);
    m.userData.entKey = key;
    m.userData.entGroup = group;
    entGroup.add(m);
  }
  for (const { s, color } of spawns) {
    const w = tileToWorld(s.tx, s.ty);
    const y = topHeightAt(d, s.tx, s.ty);
    // a diamond pin (cone tip-up) so a spawn anchor reads apart from the round NPC/station pins
    const m = new THREE.Mesh(new THREE.ConeGeometry(0.34, 1.5, 4), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false }));
    m.position.set(w.x, y + 0.9, w.z);
    m.rotation.y = Math.PI / 4;
    m.userData.spawnId = s.id;
    entGroup.add(m);
  }
  for (const l of loots) {
    const w = tileToWorld(l.tx, l.ty);
    const y = topHeightAt(d, l.tx, l.ty);
    // a gold octahedron (a "loot gem") so a loot anchor reads apart from the cone/cylinder pins
    const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.36), new THREE.MeshBasicMaterial({ color: 0xffcf5a, transparent: true, opacity: 0.85, depthWrite: false }));
    m.position.set(w.x, y + 0.7, w.z);
    m.userData.lootTx = l.tx;
    m.userData.lootTy = l.ty;
    entGroup.add(m);
  }
  overlay.add(entGroup);
}
function decorWorldPos(r) {
  const d = ctx.getDungeon();
  if (r.cx !== undefined) { const w = tileToWorld(r.cx, r.cy); return { x: w.x, y: 2, z: w.z }; }
  if (r.tx !== undefined) { const w = tileToWorld(r.tx, r.ty); return { x: w.x, y: topHeightAt(d, r.tx, r.ty), z: w.z }; }
  return { x: r.x, y: 0, z: r.z };
}
// World position of a point-item (for the gold pin), or null for region items.
function itemWorldPos(it) {
  const d = ctx.getDungeon();
  if (it.kind === 'prop') { const p = (d.props || []).find((x) => x.id === it.id); if (p) { const w = tileToWorld(p.tx, p.ty); return { x: w.x, y: p.elev != null ? p.elev : topHeightAt(d, p.tx, p.ty), z: w.z }; } }
  else if (it.kind === 'entity') { const p = ((d.pois && d.pois[it.group]) || {})[it.key]; if (p) { const w = tileToWorld(p.tx, p.ty); return { x: w.x, y: topHeightAt(d, p.tx, p.ty), z: w.z }; } }
  else if (it.kind === 'mob') { const s = findSpawn(d, it.id); if (s) { const w = tileToWorld(s.tx, s.ty); return { x: w.x, y: topHeightAt(d, s.tx, s.ty), z: w.z }; } }
  else if (it.kind === 'mobenemy') { const w = tileToWorld(it.tx, it.ty); return { x: w.x, y: topHeightAt(d, it.tx, it.ty), z: w.z }; }
  // A brick pins at the TOP of its own record (not the column's), so selecting one brick out of
  // a stack visibly marks that brick — the whole point of a per-brick selection key.
  else if (it.kind === 'brick') { const rec = brickAt(d, it.i, it.k); if (rec) { const w = tileToWorld(it.i % d.W, (it.i / d.W) | 0); return { x: w.x, y: latticeY(rec.k + SHAPE_UNITS[rec.s]), z: w.z }; } }
  else if (it.kind === 'decor') { const r = (d.decor || []).find((x) => x.id === it.id); if (r) return decorWorldPos(r); }
  else if (it.kind === 'marker') { const w = tileToWorld(it.tx, it.ty); return { x: w.x, y: topHeightAt(d, it.tx, it.ty), z: w.z }; }
  else if (it.kind === 'loot') { const w = tileToWorld(it.tx, it.ty); return { x: w.x, y: topHeightAt(d, it.tx, it.ty), z: w.z }; }
  else if (it.kind === 'poi') {
    const h = selToPoiHandle(it);
    if (h && inBounds(d, h.tx, h.ty)) {
      const w = tileToWorld(h.tx, h.ty);
      return { x: w.x, y: h.kind === 'lantern' && Number.isFinite(h.h) ? h.h : topHeightAt(d, h.tx, h.ty), z: w.z };
    }
  }
  return null;
}
// Cells (for the green floor overlay) of a tile/struct item.
function itemCells(it) {
  if (it.kind === 'tile') { const d = ctx.getDungeon(); const i = idx(d, it.tx, it.ty); const h = d.bridges[i] >= 0 ? d.bridges[i] : d.heights[i]; return [{ tx: it.tx, ty: it.ty, h }]; }
  if (it.kind === 'struct') return it.region;
  return [];
}
function makePin(color) {
  return new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 6, 6), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthTest: false }));
}
// Render the whole selection: a gold pin + a bright PULSING ring per point-item (so "is it
// selected?" is never ambiguous — the dummy included), green tiles per region-item.
let pulseRings = []; // {mesh, baseOpacity} — animated by the pulse loop while the editor is active
function refreshSel() {
  if (selGroup) { overlay.remove(selGroup); selGroup = null; }
  pulseRings = [];
  if (!state.sel.length) { renderInspector(); return; }
  selGroup = new THREE.Group();
  selGroup.renderOrder = 9993;
  const cells = [];
  for (const it of state.sel) {
    const wp = itemWorldPos(it);
    if (wp) {
      const pin = makePin(0xffe080); pin.position.set(wp.x, wp.y + 2.6, wp.z); pin.renderOrder = 9994; selGroup.add(pin);
      const ring = makeSelRing(); ring.position.set(wp.x, wp.y + 0.12, wp.z); selGroup.add(ring); pulseRings.push({ mesh: ring, baseOpacity: 0.85 });
    }
    cells.push(...itemCells(it));
  }
  if (cells.length) {
    const geo = new THREE.PlaneGeometry(TILE * 0.92, TILE * 0.92);
    geo.rotateX(-Math.PI / 2);
    const inst = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0x9be86a, transparent: true, opacity: 0.4, depthWrite: false, depthTest: false }), cells.length);
    inst.renderOrder = 9992;
    const m = new THREE.Object3D();
    cells.forEach((c, i) => { const w = tileToWorld(c.tx, c.ty); m.position.set(w.x, (c.h || 0) + 0.06, w.z); m.updateMatrix(); inst.setMatrixAt(i, m.matrix); });
    selGroup.add(inst);
    pulseRings.push({ mesh: inst, baseOpacity: 0.4 }); // the tile wash pulses in sympathy with the rings
  }
  if (state.sel.length === 1 && state.sel[0].kind === 'struct') addResizeHandles(state.sel[0].region);
  overlay.add(selGroup);
  renderInspector();
}
// A flat cyan torus ring laid on the ground at a selected object's base — the pulse target.
function makeSelRing() {
  const geo = new THREE.TorusGeometry(0.95, 0.12, 8, 24);
  geo.rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x59f0ff, transparent: true, opacity: 0.85, depthWrite: false, depthTest: false }));
  ring.renderOrder = 9995;
  return ring;
}
// A steady heartbeat pulse (opacity + gentle scale) on the selection rings, so a selected
// object visibly "breathes". Runs while the editor is active; main.js renders every frame,
// so we only mutate — no render call of our own. Cheap: a handful of rings, one sin().
let pulseRAF = 0;
function pulseTick() {
  if (!state.active) { pulseRAF = 0; return; }
  const p = 0.5 + 0.5 * Math.sin(performance.now() / 320);
  for (const r of pulseRings) {
    if (r.mesh.material) r.mesh.material.opacity = r.baseOpacity * (0.45 + 0.55 * p);
    if (r.mesh.geometry && r.mesh.geometry.type === 'TorusGeometry') { const s = 1 + 0.12 * p; r.mesh.scale.set(s, 1, s); }
  }
  pulseRAF = requestAnimationFrame(pulseTick);
}
function startPulse() { if (!pulseRAF) pulseRAF = requestAnimationFrame(pulseTick); }
function stopPulse() { if (pulseRAF) cancelAnimationFrame(pulseRAF); pulseRAF = 0; }
// Cyan drag-handles at the 4 edges of a lone selected deck (grab + drag to resize by tiles).
function addResizeHandles(region) {
  let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity;
  const h = region[0].h || 0;
  for (const c of region) { lx = Math.min(lx, c.tx); hx = Math.max(hx, c.tx); ly = Math.min(ly, c.ty); hy = Math.max(hy, c.ty); }
  const mid = (a, b) => (a + b) / 2;
  const spots = [
    { edge: 'w', tx: lx, ty: mid(ly, hy), ox: -TILE * 0.6, oz: 0 },
    { edge: 'e', tx: hx, ty: mid(ly, hy), ox: TILE * 0.6, oz: 0 },
    { edge: 'n', tx: mid(lx, hx), ty: ly, ox: 0, oz: -TILE * 0.6 },
    { edge: 's', tx: mid(lx, hx), ty: hy, ox: 0, oz: TILE * 0.6 },
  ];
  const geo = new THREE.BoxGeometry(0.6, 0.6, 0.6);
  for (const s of spots) {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x49d6ff, depthTest: false }));
    const w = tileToWorld(s.tx, s.ty);
    m.position.set(w.x + s.ox, h + 0.4, w.z + s.oz);
    m.userData.resizeEdge = s.edge;
    m.renderOrder = 9996;
    selGroup.add(m);
  }
}
const buildPlaneTool = () => state.tool === 'deck' || state.tool === 'erase';
function updateHoverQuad() {
  if (!state.hover) { hoverQuad.visible = false; return; }
  const d = ctx.getDungeon();
  const i = idx(d, state.hover.tx, state.hover.ty);
  // the platform tools outline the cell at the height the platform will be drawn (EDITOR E2E M1)
  const y = buildPlaneTool() ? state.deckHeight : Math.max(0, d.bridges[i] >= 0 ? d.bridges[i] : d.heights[i]);
  const w = tileToWorld(state.hover.tx, state.hover.ty);
  hoverQuad.position.set(w.x, y + 0.07, w.z);
  // grow the hover cursor to the terrain-brush footprint so you see what you'll paint
  const terrain = state.tool === 'floor' || state.tool === 'wall' || state.tool === 'height' || state.tool === 'tiletype';
  const s = terrain && !(state.fill && state.tool !== 'height' && state.tool !== 'tiletype') ? (2 * state.brushSize + 1) : 1;
  hoverQuad.scale.set(s, 1, s);
  hoverQuad.visible = true;
}
function showRect(tx0, ty0, tx1, ty1, y) {
  const lx = Math.min(tx0, tx1), hx = Math.max(tx0, tx1);
  const ly = Math.min(ty0, ty1), hy = Math.max(ty0, ty1);
  const a = tileToWorld(lx, ly), b = tileToWorld(hx, hy);
  rectQuad.position.set((a.x + b.x) / 2, y + 0.05, (a.z + b.z) / 2);
  rectQuad.scale.set((hx - lx + 1) * TILE, 1, (hy - ly + 1) * TILE);
  rectQuad.visible = true;
}

// --- editing -----------------------------------------------------------------
// `scope` is a HINT about how little of the world the edit could possibly have changed. The
// default ('all') is the shipped behaviour: rebuild the whole zone, re-raster the minimap, re-run
// the reachability BFS, re-measure the save payload — correct for every tool, and affordable
// because those tools commit once per click.
//
// scope === 'bricks' is the brick stroke's path, and it is the difference between an editable
// brick builder and an unusable one (plan §6.4). A brick edit:
//   · CANNOT change the minimap raster   — the minimap draws floor/wall/height, and a brick
//     changes none of the three (P1 kept bricks off it deliberately). Skipped outright.
//   · CANNOT change anything but the brick meshes — so ctx.remeshBricks() replaces those
//     InstancedMeshes in place instead of rebuilding (and re-disposing) every geometry in the
//     zone. Measured on a 1000-brick meadow: ~430 ms → ~6 ms.
//   · CAN change reachability — but the ribbon is advisory, and a full BFS per brick in a
//     100-brick drag is 100 BFS runs of ~50 ms. It is deferred to the END of the stroke, which
//     is the moment the author is looking at it anyway. The save path re-validates server-side
//     regardless, so nothing unbeatable can be persisted by skipping it here.
//   · has its save cost measured by the ALREADY-DEBOUNCED size meter, so that stays.
function afterEdit(markDirty = true, scope = 'all') {
  derivedDecorMemo = null;
  // P12: every older tool edits a cell's FIRST platform; keep each stacked cell in normal form after
  // it (a cleared first platform promotes the one over it; one squeezed inside the gap is dropped).
  if (scope !== 'bricks') { const lost = normalizeDeckStacks(ctx.getDungeon()); if (lost > 0) ctx.toast(`${lost} upper platform(s) were too close to the one under them (under ${DECK_LAYER_GAP}) and were removed.`); }
  if (markDirty) { state.dirty = true; state.dirtyDungeon = ctx.getDungeon(); scheduleLocalDraft(); }
  const bricksOnly = scope === 'bricks' && ctx.remeshBricks;
  if (bricksOnly) ctx.remeshBricks(); else ctx.remesh();
  refreshEntityMarkers();
  refreshSel();
  updateHoverQuad();
  if (!bricksOnly) validate(); // deferred to stroke end — see above
  updateStatus();
  updateSizeMeter();
}
// THE RIBBON asks the SAVE GATE's question (tree world v2): can a ground squirrel cross this map,
// climbing and jumping as well as walking? The walker answers first and in a few milliseconds, and
// almost every map passes it. Only a map that needs a climb or a jump runs the honest walk, which
// simulates every leap off every lip and can take a few hundred milliseconds on a big tree map,
// so it waits until the edits have settled for a moment and says it is checking meanwhile.
let validateTimer = null;
function showReach(res, climbing) {
  els.reach.textContent = res.ok ? (climbing ? '● beatable (climb and jump)' : '● beatable') : `▲ ${res.failures.length} unreachable`;
  els.reach.className = 'ed-reach ' + (res.ok ? 'ok' : 'bad');
  els.reach.title = (res.ok
    ? `${res.pct}% of floor reachable from spawn` + (climbing && res.walkOnly ? ` (${res.walkOnly.pct}% on foot alone)` : '')
    : res.failures.slice(0, 6).map((f) => `${f.kind}: ${f.label}`).join('\n')) + '\nClick for the full zone check.';
}
function validate() {
  clearTimeout(validateTimer);
  const walk = checkZoneReachable(ctx.getDungeon());
  if (walk.ok) { showReach(walk, false); return; }
  els.reach.textContent = '… checking climbs and jumps';
  els.reach.className = 'ed-reach';
  validateTimer = setTimeout(() => { const d = ctx.getDungeon(); if (d) showReach(checkSaveGate(d, { full: true }), true); }, 350);
}

// The ONE place that builds a savezone message. doSave measures + sends the exact object this
// returns; the size meter below measures its own call to the exact same function — one shape,
// two call sites, nothing free to drift between what the meter reports and what doSave refuses.
function buildSaveMsg(d, zoneId, mode) {
  return { t: 'savezone', zone: zoneId, dungeon: serializeDungeon(d), mode };
}
// The single measuring function (point of the ask: not two that drift). Both doSave's
// pre-flight and updateSizeMeter below call this — never a second, independently-written
// JSON.stringify of "what a save costs".
function measureSaveBytes(d, zoneId, mode) {
  return JSON.stringify(buildSaveMsg(d, zoneId, mode)).length;
}

// SIZE METER — toolbar readout of current serialized savezone size vs SAVE_PAYLOAD_LIMIT, the
// exact number doSave's pre-flight refuses above. Recomputed on afterEdit(), i.e. once per
// COMMITTED edit, NOT per rendered frame: JSON.stringify-ing a whole level (same cost as the
// doSave pre-flight — see measureSaveBytes) on every frame would jank the editor for no reason,
// since nothing about the size changes between frames with no edit. afterEdit() can itself fire
// in rapid bursts (drag-paint strokes call it per cell), so the actual measurement is debounced
// — `immediate` skips the debounce for the rarer lifecycle calls (editor open, zone switch)
// where the owner should see a correct number right away, not one that's 150ms stale.
let sizeMeterTimer = null;
function updateSizeMeter(immediate = false) {
  if (!els.size) return;
  clearTimeout(sizeMeterTimer);
  const run = () => {
    const bytes = measureSaveBytes(ctx.getDungeon(), ctx.getZoneId(), 'save');
    const level = sizeMeterLevel(bytes); // 'normal' | 'warn' | 'hot' — shared/levelformat.js
    // "41.2 / 217.6 KB" — one unit suffix, not one per number; (n/1024).toFixed(1) matches
    // kb()'s own formatting (shared/levelformat.js) without repeating " KB" twice in a row.
    els.size.textContent = `💾 ${(bytes / 1024).toFixed(1)} / ${kb(SAVE_PAYLOAD_LIMIT)}`;
    els.size.className = 'ed-size ' + level;
    els.size.title = level === 'hot'
      ? 'Over the save limit — Save will be refused until this comes down (remove geometry, props or decor).'
      : level === 'warn'
        ? 'Approaching the save limit — keep an eye on it.'
        : 'Serialized zone size vs the save limit.';
  };
  if (immediate) { run(); return; }
  sizeMeterTimer = setTimeout(run, 150);
}

function tileInfo() {
  if (!state.hover) return '';
  const d = ctx.getDungeon();
  const { tx, ty } = state.hover;
  const i = idx(d, tx, ty);
  const bits = [d.tiles[i] ? 'floor' : 'wall'];
  if (d.heights[i]) bits.push('gnd ' + d.heights[i]);
  if (d.bridges[i] >= 0) { const L = deckLayersOf(d, i); bits.push((L.length > 1 ? 'platforms ' : 'platform ') + L.map((x) => +x.h.toFixed(2)).join(' / ')); }
  // The Height tool moves whichever layer the cell HAS (shared/leveledit.js bumpHeight), so the
  // readout says which one it is about to move. Without this the same click does two different
  // things and the only way to find out is to look at what moved.
  if (state.tool === 'height') bits.push(state.heightMode === 'raise' ? (d.bridges[i] >= 0 ? '↕ moves the PLATFORM here' : '↕ moves the GROUND here') : `↕ ${state.heightMode}`);
  if (state.tool === 'poi') bits.push(state.lanternA ? `🏮 end A at (${state.lanternA.tx}, ${state.lanternA.ty}), click the other end` : `${(POI_PLACEABLE.find((p) => p.id === state.poiKind) || {}).label || state.poiKind}`);
  if (state.tool === 'brick') bits.push(`${SHAPE_LABEL[state.brickShape]}${isOrientedShape(state.brickShape) ? ' ' + state.brickOrient.toUpperCase() + '↑' : ''} · ${brickCount(d)}/${BRICK_MAX}`); // the cap is a budget the author should see
  if (state.hoverStack.length > 1) bits.push('▤' + state.hoverStack.map(stackGlyph).join(''));
  return '  │  ' + bits.join(' · ');
}
const stackGlyph = (it) => ({ tile: '▢', struct: '▦', brick: '▪', prop: '🌳', decor: '🏯', poi: '🛖', entity: '👤', mob: '⚔', mobenemy: '⚔', marker: '⚑', loot: '🎁' })[it.kind] || '?';
// A POI handle in words: the kind it belongs to, plus which end for a lantern string. Falls back
// to the raw pois path, so a kind the vocabulary has never heard of still reads as something.
function poiLabel(h) {
  const named = POI_PLACEABLE.find((p) => p.id === h.path);
  const base = named ? named.label : h.path;
  if (h.kind === 'lantern') return `${base} ${h.i} · end ${String(h.end).toUpperCase()}`;
  if (h.kind === 'area') return `${base} · area anchor`;
  return h.i == null ? base : `${base} ${h.i}`;
}
// A legible label for a stack member (right-click menu + hover chip). Reads live data.
function stackLabel(it) {
  const d = ctx.getDungeon();
  switch (it.kind) {
    case 'tile': return `tile (${it.tx}, ${it.ty})`;
    case 'struct': return `platform · ${it.region.length} tile${it.region.length === 1 ? '' : 's'}`;
    case 'brick': return brickLabel(d, it);
    case 'prop': { const p = (d.props || []).find((x) => x.id === it.id); return p ? ((PROP_CATALOG[p.kind] && PROP_CATALOG[p.kind].label) || p.kind) : 'prop'; }
    case 'decor': { const r = (d.decor || []).find((x) => x.id === it.id); return r ? (r.type || 'set-piece') : 'set-piece'; }
    case 'entity': return it.key;
    case 'mob': { const s = findSpawn(d, it.id); if (!s) return 'spawn'; const nm = s.kind === 'node' ? ((NODE_LABELS[s.type]) || s.type) : s.kind === 'chest' ? 'chest' : enemyName(s.type); return `spawn · ${nm}`; }
    case 'mobenemy': return `${enemyName(it.type)} (random)`;
    case 'marker': return it.mt === 'spawn' ? 'spawn point' : 'portal';
    case 'loot': { const l = lootAnchorAt(d, it.tx, it.ty); const nm = l && ((BASES[l.item.b] && BASES[l.item.b].name) || l.item.b); return nm ? `loot · ${nm}` : 'loot anchor'; }
    case 'poi': { const h = selToPoiHandle(it); return h ? poiLabel(h) : 'village piece'; }
  }
  return it.kind;
}

// ============================================================================
// Depth-disambiguation UX (WP-B). The right-click menu, scroll-cycle and hover
// chip ALL index into the SAME pickStack() candidate array — pickStack stays the
// single source of truth so no affordance can ever grab a different asset (HZ-1).
// ============================================================================
let chipEl = null;
let menuEl = null;
// The active index into the current hover stack: the cycle pointer when it's on this
// cell (so click-cycle + scroll-cycle + the chip all agree), else the top (0).
function activeStackIndex(stack) {
  if (!stack.length) return 0;
  const cellKey = stack[stack.length - 1] ? selKey(stack[stack.length - 1]) : '';
  return (state.cycle && state.cycle.cell === cellKey) ? (state.cycle.i % stack.length) : 0;
}
// The floating chip: the ordered stack near the cursor, active member highlighted.
// Replaces the cramped status-bar glyph run for real legibility (G2).
function renderStackChip() {
  if (!chipEl) return;
  const stack = state.hoverStack;
  const show = state.active && !state.drag && (state.tool === 'select' || state.tool === 'move') && !menuOpen() && stack && stack.length >= 2;
  if (!show) { chipEl.style.display = 'none'; return; }
  const act = activeStackIndex(stack);
  chipEl.innerHTML = '';
  stack.forEach((it, i) => {
    const row = document.createElement('div'); row.className = 'ed-stk-row' + (i === act ? ' on' : '');
    row.innerHTML = `<span class="ed-stk-g">${stackGlyph(it)}</span><span>${escapeHtml(stackLabel(it))}</span>`;
    chipEl.appendChild(row);
  });
  const hint = document.createElement('div'); hint.className = 'ed-stk-hint'; hint.textContent = 'Alt+scroll to cycle · right-click to pick';
  chipEl.appendChild(hint);
  chipEl.style.display = 'block';
  const w = chipEl.offsetWidth, h = chipEl.offsetHeight;
  chipEl.style.left = Math.min(window.innerWidth - w - 8, (state.mouseX || 0) + 18) + 'px';
  chipEl.style.top = Math.max(8, Math.min(window.innerHeight - h - 8, (state.mouseY || 0) + 16)) + 'px';
}
// Scroll-to-cycle: step the active candidate up/down the stack and select it (Blender
// Alt-scroll). Selection-only, so it pushes NO undo. Shares state.cycle with click-cycle.
function scrollCycle(dir) {
  const stack = state.hoverStack;
  if (!stack || stack.length < 2) return;
  const cellKey = stack[stack.length - 1] ? selKey(stack[stack.length - 1]) : '';
  const cur = (state.cycle && state.cycle.cell === cellKey) ? state.cycle.i : 0;
  const i = ((cur + dir) % stack.length + stack.length) % stack.length;
  state.cycle = { cell: cellKey, i };
  setSingle(stack[i]);
  renderStackChip();
}
function onWheel(e) {
  if (!state.active) return;
  if (state.tool !== 'select' && state.tool !== 'move') return;
  if (e.target !== ctx.renderer.domElement) return;
  // GUARD (HZ-1): only steal the wheel from zoom when there's a real stack (≥2) to cycle.
  // EDITOR E2E F11: …and only with Alt held. The plain wheel cycled whenever anything stood under
  // the cursor, so in a built-up map you could not zoom where you were looking. Zoom is the wheel's
  // job everywhere; Alt+wheel (or right-click, or clicking again) walks the stack.
  if (!e.altKey) return;
  const stack = state.hoverStack;
  if (!stack || stack.length < 2) return;
  e.preventDefault(); e.stopPropagation();
  scrollCycle(e.deltaY > 0 ? 1 : -1);
}
// --- right-click stack menu (Photoshop "select layer under cursor") ---
function menuOpen() { return !!(menuEl && menuEl.style.display === 'block'); }
function hideStackMenu() { if (menuEl) menuEl.style.display = 'none'; }
function showStackMenu(clientX, clientY, stack) {
  if (!menuEl) return;
  menuEl.innerHTML = '';
  const head = document.createElement('div'); head.className = 'ed-stk-head'; head.textContent = 'Select under cursor';
  menuEl.appendChild(head);
  const cellKey = stack[stack.length - 1] ? selKey(stack[stack.length - 1]) : '';
  stack.forEach((it) => {
    const b = document.createElement('button');
    b.className = 'ed-stk-item' + (inSel(it) ? ' on' : '');
    b.innerHTML = `<span class="ed-stk-g">${stackGlyph(it)}</span><span>${escapeHtml(stackLabel(it))}</span>`;
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      setSingle(it); // pick exactly this member
      state.cycle = { cell: cellKey, i: stack.indexOf(it) }; // keep cycle in sync
      hideStackMenu();
      updateStatus();
    });
    menuEl.appendChild(b);
  });
  menuEl.style.display = 'block';
  const w = menuEl.offsetWidth, h = menuEl.offsetHeight;
  menuEl.style.left = Math.min(window.innerWidth - w - 6, clientX) + 'px';
  menuEl.style.top = Math.min(window.innerHeight - h - 6, clientY) + 'px';
  renderStackChip(); // chip hides while the menu is up
}
let rmb = null; // right-button press tracker — distinguishes a click from an orbit-drag
function onContextMenu(e) {
  if (!state.active) return;
  if (state.tool !== 'select' && state.tool !== 'move') return;
  if (e.target !== ctx.renderer.domElement) return;
  if (rmb && rmb.moved) return; // it was an orbit drag → no menu (let main.js suppress the browser one)
  const stack = pickStack(e.clientX, e.clientY);
  if (!stack.length) return;
  e.preventDefault(); e.stopPropagation();
  showStackMenu(e.clientX, e.clientY, stack);
}
function updateStatus() {
  const h = state.hover ? `(${state.hover.tx}, ${state.hover.ty})` : '—';
  const selTxt = state.sel.length ? ` ·▸ ${selSummary()}` : '';
  els.cursor.textContent = `tile ${h} · ${state.tool}${selTxt}${state.dirty ? ' · ●' : ''}${tileInfo()}`;
}
function selSummary() {
  if (!state.sel.length) return '';
  if (state.sel.length === 1) {
    const s = state.sel[0];
    if (s.kind === 'struct') return `platform[${s.region.length}]`;
    if (s.kind === 'entity') return s.key;
    if (s.kind === 'mob' || s.kind === 'mobenemy') return stackLabel(s);
    if (s.kind === 'marker') return s.mt;
    if (s.kind === 'loot') return stackLabel(s);
    return s.kind;
  }
  return `${state.sel.length} selected`;
}

// single-click, tile-by-tile op for the paint/spawn/portal tools
function clickOp(t, e) {
  const d = ctx.getDungeon();
  if (state.tool === 'floor') { pushUndo(); setTile(d, t.tx, t.ty, 1); afterEdit(); }
  else if (state.tool === 'wall') { pushUndo(); setTile(d, t.tx, t.ty, 0); afterEdit(); }
  else if (state.tool === 'height') { pushUndo(); bumpHeight(d, t.tx, t.ty, e && e.shiftKey ? -0.75 : 0.75); afterEdit(); }
  else if (state.tool === 'spawn') { pushUndo(); setSpawn(d, t.tx, t.ty); afterEdit(); }
  else if (state.tool === 'portal') {
    if ((d.exits || []).some((x) => Math.abs(x.tx - t.tx) <= 1 && Math.abs(x.ty - t.ty) <= 1)) {
      pushUndo(); removeExitNear(d, t.tx, t.ty); afterEdit(); ctx.toast('Portal removed (this side).');
      return;
    }
    openPortalDialog({ tx: t.tx, ty: t.ty }); // pick a destination → server links both ways
  }
}
// Choose a destination map for a two-way door, from the live map list (incl. custom maps).
function openPortalDialog(fromTile) {
  const here = ctx.getZoneId && ctx.getZoneId();
  const list = (state.zones || []).filter((z) => z.id !== here);
  if (!list.length) { ctx.toast('No other maps to link to — make one first (🗺 → ＋ New map).'); return; }
  openDialog('🚪 Link a two-way door to…', (body, close) => {
    const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
    hint.textContent = 'A door is placed on the tile you clicked, and a matching return door on the map you pick, a few steps from its spawn. Both maps are saved.' + (state.dirty ? ' This map has unsaved changes: they are saved first.' : '');
    body.appendChild(hint);
    // EDITOR E2E E10: the list is every map in the world (27 on a fresh one), so it gets a filter,
    // and custom maps (the ones you just made, which used to sit last, below the fold) come first.
    const filter = document.createElement('input'); filter.type = 'text'; filter.placeholder = 'Filter maps'; filter.className = 'ed-dlg-filter';
    body.appendChild(filter);
    const listEl = document.createElement('div'); listEl.className = 'ed-dlg-list';
    const custom = (z) => String(z.id).startsWith('m-');
    const ordered = [...list.filter(custom), ...list.filter((z) => !custom(z))];
    filter.addEventListener('input', () => {
      const q = filter.value.trim().toLowerCase();
      for (const row of listEl.children) row.style.display = !q || row.textContent.toLowerCase().includes(q) ? '' : 'none';
    });
    setTimeout(() => filter.focus(), 0);
    for (const z of ordered) {
      const b = document.createElement('button'); b.className = 'ed-btn ed-dlg-row';
      b.textContent = '🗺 ' + (z.name || z.id);
      b.addEventListener('click', () => {
        close();
        const link = { t: 'linkportal', fromTile, to: z.id };
        // EDITOR E2E: the server builds the door into ITS copy of this map and then reloads the
        // editor's view from it, so unsaved edits made before placing a door used to vanish with
        // no prompt. With edits pending, save first and link only once the server confirms
        // (onServerSaved), exactly as "Save, then switch" does for the map picker.
        if (state.dirty) { pendingLinkAfterSave = link; ctx.toast('Saving this map first, then linking the door.'); doSave('save'); }
        else ctx.netSend(link);
      });
      listEl.appendChild(b);
    }
    body.appendChild(listEl);
  });
}
function zoneLabel(id) {
  const known = (state.zones || []).find((z) => z.id === id);
  if (known && known.name) return known.name;
  return { drey: 'The Great Drey', oakheart: 'The Heart of the Oak', roost: 'The Roost', meadow: 'The Sunlit Meadow', bramblewood: 'The Bramblewood', cellar: 'The Mossy Cellar', warren: 'The Tangled Warren', roots: 'The Hollowed Roots', canopy: 'The High Canopy' }[id] || id;
}

// Apply the active terrain tool to the brush footprint at a tile. In fill mode, floor/wall
// flood the contiguous area instead. `stroke` is a per-drag Set so each cell is sculpted
// once across a drag (so Height doesn't keep bumping the same tile as you wiggle).
function paintTerrain(t, e, stroke) {
  const d = ctx.getDungeon();
  if ((state.tool === 'floor' || state.tool === 'wall') && state.fill) {
    const before = state.tool === 'floor' ? new Set(floodFillCells(d, t.tx, t.ty, 1)) : null;
    floodFillTile(d, t.tx, t.ty, state.tool === 'floor' ? 1 : 0);
    // WP-A: a floor bucket-fill also paints the chosen floor material onto every filled cell.
    if (before && before.size) setFloorStyle(d, [...before].map((k) => { const [tx, ty] = k.split(',').map(Number); return { tx, ty }; }), state.floorStyle);
    return;
  }
  const cells = brushTiles(d, t.tx, t.ty, state.brushSize, 'circle');
  // Height tool's flatten/smooth modes act on the whole footprint each step (no stroke dedup).
  if (state.tool === 'height' && state.heightMode === 'flatten') { setHeightArea(d, cells, state.flattenH); return; }
  if (state.tool === 'height' && state.heightMode === 'smooth') { smoothHeights(d, cells); return; }
  // WP-B: the Tile Type tool tags the brushed cells with the selected type (0 = erase back
  // to plain floor/wall). A non-zero type forces ground, so painting a moat onto walls works.
  if (state.tool === 'tiletype') {
    const tt = [];
    for (const c of cells) { const k = c.tx + ',' + c.ty; if (stroke) { if (stroke.has(k)) continue; stroke.add(k); } tt.push(c); }
    if (tt.length) setTileType(d, tt, state.tileType);
    return;
  }
  const painted = [];
  for (const c of cells) {
    const k = c.tx + ',' + c.ty;
    if (stroke) { if (stroke.has(k)) continue; stroke.add(k); }
    if (state.tool === 'floor') { setTile(d, c.tx, c.ty, 1); painted.push(c); }
    else if (state.tool === 'wall') setTile(d, c.tx, c.ty, 0);
    else if (state.tool === 'height') bumpHeight(d, c.tx, c.ty, e && e.shiftKey ? -0.75 : 0.75);
  }
  // WP-A: the Floor tool paints its material onto the cells it just turned to floor, so a
  // brush stroke lays colored ground in one pass (no-op for the default material on a clean zone).
  if (state.tool === 'floor' && painted.length) setFloorStyle(d, painted, state.floorStyle);
}
// The set of contiguous cells a floor bucket-fill from (tx,ty) WOULD flood (same walk as
// floodFillTile, read-only) — so the Floor tool can tag them with its material afterward.
function floodFillCells(d, tx, ty, value) {
  if (!inBounds(d, tx, ty)) return [];
  const from = d.tiles[idx(d, tx, ty)];
  const to = value ? 1 : 0;
  if (from === to) return [];
  const seen = new Set([tx + ',' + ty]);
  const stack = [[tx, ty]];
  const out = [];
  let n = 0;
  while (stack.length && n < 8000) {
    const [x, y] = stack.pop();
    if (d.tiles[idx(d, x, y)] !== from) continue;
    out.push(x + ',' + y); n++;
    for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + ax, ny = y + ay, kk = nx + ',' + ny;
      if (inBounds(d, nx, ny) && !seen.has(kk)) { seen.add(kk); stack.push([nx, ny]); }
    }
  }
  return out;
}

// ============================================================================
// Verbs on the current selection — dispatched by item kind. The inspector + the
// keyboard call these; each verb skips items it doesn't apply to.
// ============================================================================
const hasKind = (k) => state.sel.some((s) => s.kind === k);
function deleteSelection() {
  if (!state.sel.length) { ctx.toast('Nothing selected.'); return; }
  const d = ctx.getDungeon();
  // Bricks unwind through their own DELTA entry (snap()/restore() deliberately don't carry
  // them — see pushBrickDelta), so a brick-only delete pushes no whole-document snapshot at
  // all. A MIXED selection pushes both, in the order they're applied, so one undo per kind.
  if (state.sel.some((it) => it.kind !== 'brick')) pushUndo();
  const removedBricks = [];
  for (const it of state.sel) {
    if (it.kind !== 'brick') continue;
    const rec = brickAt(d, it.i, it.k);
    if (!rec) continue;
    removedBricks.push({ ...rec });
    removeBrick(d, it.i, it.k);
  }
  if (removedBricks.length) pushBrickDelta([], removedBricks);
  let frozen = false;
  for (const it of state.sel) {
    if (it.kind === 'brick') continue; // handled above
    if (it.kind === 'prop') removePropById(d, it.id);
    else if (it.kind === 'decor') { if (!frozen) { freezeDecor(); frozen = true; } const r = (d.decor || []).find((x) => x.id === it.id); if (r && r.type === 'stairRail') clearStairCells(d, r.ax, r.ay, r.bx, r.by); removeDecorById(d, it.id); }
    else if (it.kind === 'entity') removeEntity(d, it.group, it.key);
    else if (it.kind === 'mob') removeSpawn(d, it.id); // delete the anchor → that slot returns to the random population
    else if (it.kind === 'mobenemy') { /* a live, unanchored enemy has no authored record to delete — no-op */ }
    else if (it.kind === 'struct') { for (const r of decorOnRegion(d, it.region)) removeDecorById(d, r.id); removeDeckCells(d, it.region); } // reveal ground, never a phantom wall slab; its bridge towers / stair rail go with it
    else if (it.kind === 'tile') { const i = idx(d, it.tx, it.ty); d.tiles[i] = 0; d.heights[i] = 0; d.bridges[i] = -1; if (d.bridgeStyle) d.bridgeStyle[i] = 0; if (d.floorStyle) d.floorStyle[i] = 0; if (d.tileType) d.tileType[i] = 0; }
    else if (it.kind === 'marker') { if (it.mt === 'exit') removeExitNear(d, it.tx, it.ty, 0); }
    else if (it.kind === 'loot') removeLootAnchorAt(d, it.tx, it.ty); // remove the authored ground-loot anchor
    else if (it.kind === 'poi') { /* handled after the loop — deleting by index must go high to low */ }
  }
  // POI identity is a LIST INDEX, so removing two huts front-to-back would delete the first and
  // then the wrong second one. Descending index per list makes a multi-delete mean what it says.
  // …and a lantern string has TWO handles at the same index (one per end), so selecting both ends
  // and pressing Del must remove ONE string, not that string and its neighbour.
  const poiSeen = new Set();
  const poiKills = state.sel.filter((it) => it.kind === 'poi').map((it) => selToPoiHandle(it)).filter(Boolean)
    .filter((h) => { const k = h.path + ':' + h.i; if (poiSeen.has(k)) return false; poiSeen.add(k); return true; })
    .sort((a, b) => (a.path === b.path ? (b.i ?? -1) - (a.i ?? -1) : 0));
  if (poiKills.length) syncDerivedDecor(() => { for (const h of poiKills) removePoiHandle(d, h); });
  state.sel = [];
  afterEdit();
}
// POIs are the SOURCE the client's set-pieces are derived from (decor.js extractDecor), but the
// first decor edit FREEZES that derivation into dungeon.decor so the owner's hand-placed pieces
// survive. After a freeze, moving a hut in `pois` would change nothing on screen — the frozen
// copy is what renders. So: if the frozen decor is still exactly what the derivation produces
// (nobody has hand-edited a set-piece yet), re-derive it after the POI edit so the change is
// visible. If it has diverged, leave it alone and say so rather than throwing away their work.
let poiDecorWarned = false;
function syncDerivedDecor(apply) {
  const d = ctx.getDungeon();
  const before = extractDecor(d, ctx.getZoneId());
  const pristine = !d.decor || JSON.stringify(d.decor) === JSON.stringify(before);
  apply();
  if (!d.decor) return;
  const after = extractDecor(d, ctx.getZoneId());
  if (pristine) { d.decor = after; return; }
  // EDITOR E2E (the 09-20 audit's D4, which a new map hits on its first stair): once ANY set-piece
  // has been hand-placed (a stair's rail, a bridge's towers, a set-piece from the Prop tool) the
  // frozen decor no longer equals the derived list, and a village-piece edit used to change the
  // level and draw nothing ("the drawn ones will not move"). So a hut placed after the first stair
  // never appeared. Apply the DIFFERENCE instead: the derived records this edit removed come out of
  // the frozen list (matched by content, ignoring ids), the ones it added go in, and every
  // hand-placed or hand-edited record is left exactly as it was.
  const missedRemoval = applyDerivedDecorDiff(d, before, after);
  if (missedRemoval > 0 && !poiDecorWarned) {
    poiDecorWarned = true;
    ctx.toast('This map has hand-moved set-pieces, so one drawn piece may have stayed where it was: select it to move or delete it.');
  }
}
// Unified vertical nudge (WP-C, G3). Raise/lower the WHOLE selection by dh, dispatched per
// kind: struct→raiseDeck, tile→bumpHeight, prop→elev. A prop resting ON a selected surface
// (a selected struct cell or selected tile) rides that surface up/down and is NOT nudged
// again — so "raise a platform with its props" moves them as ONE coplanar unit, not double.
// One undo step. Selections with nothing raiseable push no undo.
function nudgeSelection(dh) {
  const surfaceCells = new Set();
  for (const it of state.sel) {
    if (it.kind === 'struct') for (const c of it.region) surfaceCells.add(c.tx + ',' + c.ty);
    else if (it.kind === 'tile') surfaceCells.add(it.tx + ',' + it.ty);
  }
  const d = ctx.getDungeon();
  const nudgeable = state.sel.some((it) => it.kind === 'struct' || it.kind === 'tile'
    || (it.kind === 'prop' && !surfaceCells.has(propCellKey(d, it.id))));
  if (!nudgeable) { ctx.toast('Select a platform, tile or prop to raise/lower it (Q / E).'); return; }
  pushUndo();
  for (const it of state.sel) {
    if (it.kind === 'struct') { raiseDeck(d, it.region, dh); it.region = it.region.map((c) => ({ ...c, h: Math.max(0, (c.h || 0) + dh) })); }
    else if (it.kind === 'tile') bumpHeight(d, it.tx, it.ty, dh);
    else if (it.kind === 'prop' && !surfaceCells.has(propCellKey(d, it.id))) nudgeProp(d, it.id, dh);
  }
  afterEdit();
}
function propCellKey(d, id) { const p = (d.props || []).find((x) => x.id === id); return p ? p.tx + ',' + p.ty : '?'; }
// Rotate every rotatable member of the selection by `da` radians, dispatched per kind:
// prop → rotateProp, decor set-piece → rotateDecor, NPC/station → rotateEntity (writes the
// authored facing the client render reads). Kinds with no orientation (tile · struct · loot ·
// marker/portal · raw spawn) are skipped gracefully — a portal in a mixed selection no longer
// blocks rotating the decor beside it (the old prop-only early-return did). One undo step,
// pushed only when something rotatable is present.
const ROTATABLE = new Set(['prop', 'decor', 'entity']);
function rotateSelection(da) {
  if (!state.sel.some((it) => ROTATABLE.has(it.kind))) return;
  const d = ctx.getDungeon();
  pushUndo();
  let frozen = false;
  for (const it of state.sel) {
    if (it.kind === 'prop') rotateProp(d, it.id, da);
    else if (it.kind === 'decor') { if (!frozen) { freezeDecor(); frozen = true; } rotateDecor(d, it.id, da); }
    else if (it.kind === 'entity') rotateEntity(d, it.group, it.key, da);
  }
  afterEdit();
}
function scaleSelection(f) {
  if (!hasKind('prop')) return;
  pushUndo();
  for (const it of state.sel) if (it.kind === 'prop') scaleProp(ctx.getDungeon(), it.id, f);
  afterEdit();
}
// Apply the active deck material to a painted rectangle (no-op for plank on a clean zone).
// P12: STACK MODE (the ⧉ toggle by the build height). The deck tool lays its rectangle as a NEW
// LEVEL: a cell that already has a platform keeps it and gets this one too, at the build height, if it
// is at least DECK_LAYER_GAP from every platform there (and the cell has room: three at most); a cell
// with none gets an ordinary platform. The eraser takes only the level nearest the build height
// (within 1.5) and leaves the others. Which level a click means is the build height: that is the
// height the hover quad already draws at, so what you see outlined is what you change.
function stackDeckRect(x0, y0, x1, y1) {
  const d = ctx.getDungeon();
  const lx = Math.min(x0, x1), hx = Math.max(x0, x1), ly = Math.min(y0, y1), hy = Math.max(y0, y1);
  let added = 0, refused = 0;
  for (let ty = ly; ty <= hy; ty++) for (let tx = lx; tx <= hx; tx++) {
    if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) continue;
    const i = ty * d.W + tx;
    if (d.bridges[i] < 0) { fillDeck(d, tx, ty, tx, ty, state.deckHeight); paintStyle(tx, ty, tx, ty); added++; continue; }
    if (addDeckLayer(d, i, state.deckHeight, state.deckStyle || 0) === null) refused++; else added++;
  }
  if (refused) ctx.toast(`${refused} cell(s) kept as they were: a level there would be within ${DECK_LAYER_GAP} of another, or the cell already has three.`);
  return added;
}
function unstackDeckRect(x0, y0, x1, y1) {
  const d = ctx.getDungeon();
  const lx = Math.min(x0, x1), hx = Math.max(x0, x1), ly = Math.min(y0, y1), hy = Math.max(y0, y1);
  const emptied = [];
  let n = 0;
  for (let ty = ly; ty <= hy; ty++) for (let tx = lx; tx <= hx; tx++) {
    if (tx < 0 || ty < 0 || tx >= d.W || ty >= d.H) continue;
    const i = ty * d.W + tx;
    if (!removeDeckLayer(d, i, state.deckHeight, 1.5)) continue;
    n++;
    if (d.bridges[i] < 0) emptied.push({ tx, ty });   // its only platform went: restore ground as the eraser does
  }
  if (emptied.length) removeDeckCells(d, emptied);
  if (!n) ctx.toast(`No platform within 1.5 of the build height (${state.deckHeight}) there.`);
  return n;
}
function paintStyle(x0, y0, x1, y1) {
  if (!state.deckStyle) return;
  const lx = Math.min(x0, x1), hx = Math.max(x0, x1), ly = Math.min(y0, y1), hy = Math.max(y0, y1);
  const cells = [];
  for (let ty = ly; ty <= hy; ty++) for (let tx = lx; tx <= hx; tx++) cells.push({ tx, ty });
  setBridgeStyle(ctx.getDungeon(), cells, state.deckStyle);
}
// The cells a stair/span between two tiles covers: the SAME 4-connected line layRamp lays
// (shared/leveledit.js lineCells), so a material painted along a stair lands on every plank.
function lineCellsFor(x0, y0, x1, y1) {
  return lineCells(x0, y0, x1, y1).map(([tx, ty]) => ({ tx, ty }));
}
// PARITY — pick a surface material by NAME. The only way to restyle an existing platform used
// to be the blind 🎨 cycle below: to tag a deck as rope you clicked through plank, stone, dirt
// and grate first, and a multi-select landed wherever the LAST deck's cycle ended. Code says
// `bridgeStyle: 4` and means it. This says the same thing in one click, and shows what the
// selection currently is so the answer to "what is this made of" is not "keep clicking".
function openMaterialDialog() {
  if (!hasKind('struct')) return;
  const d = ctx.getDungeon();
  const first = state.sel.find((it) => it.kind === 'struct');
  const cur = (first && d.bridgeStyle && d.bridgeStyle[idx(d, first.region[0].tx, first.region[0].ty)]) || 0;
  openDialog('🎨 Surface material', (body, close) => {
    const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
    hint.textContent = 'Applies to every selected platform. Rope and plank are the two the tree town is built from.';
    body.appendChild(hint);
    const list = document.createElement('div'); list.className = 'ed-dlg-list';
    for (const m of [...STRUCT_MATERIALS, BOUGH_PICK]) {
      const btn = document.createElement('button'); btn.className = 'ed-btn ed-dlg-row';
      btn.textContent = (m.id === cur ? '● ' : '○ ') + m.label;
      btn.title = m.id === cur ? 'What the selection is made of now' : `Retag the selection as ${m.label}`;
      btn.addEventListener('click', () => {
        pushUndo();
        for (const it of state.sel) if (it.kind === 'struct') setBridgeStyle(d, it.region, m.id);
        afterEdit();
        ctx.toast('Material set to ' + m.label);
        close();
      });
      list.appendChild(btn);
    }
    body.appendChild(list);
  });
}
// Every authored field of an existing door, in one form. Blank means "not set", which DELETES
// the key rather than writing a falsy one, so a plain door stays byte-identical to one authored
// before any of this was editable.
function openExitDialog(tx, ty) {
  const d = ctx.getDungeon();
  const ex = exitAt(d, tx, ty);
  if (!ex) return;
  openDialog('🚪 Door settings', (body, close) => {
    const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
    hint.textContent = `This door leads to ${ex.to}. Leave a box empty to leave that setting off.`;
    body.appendChild(hint);
    const fields = {};
    const row = (key, label, type, value, title) => {
      const f = document.createElement('label'); f.className = 'ed-tt-row'; f.title = title || '';
      const sp = document.createElement('span'); sp.textContent = label; f.appendChild(sp);
      const inp = document.createElement('input');
      inp.type = type; inp.className = 'ed-tt-input' + (type === 'number' ? ' ed-tt-num' : '');
      if (type === 'checkbox') inp.checked = !!value; else inp.value = value == null ? '' : String(value);
      if (type === 'number') inp.step = '0.75';
      f.appendChild(inp); body.appendChild(f);
      fields[key] = inp;
      return inp;
    };
    row('label', 'sign', 'text', ex.label, 'The words on the door sign.');
    row('elev', 'height', 'number', ex.elev, 'Which layer this door sits on. Empty means the ground.');
    row('toTx', 'lands tx', 'number', ex.toTile ? ex.toTile.tx : '', 'The exact tile you arrive on in the other map. Empty means the usual landing spot.');
    row('toTy', 'lands ty', 'number', ex.toTile ? ex.toTile.ty : '', 'The exact tile you arrive on in the other map. Empty means the usual landing spot.');
    row('toElev', 'lands at height', 'number', ex.toElev, 'Which layer you arrive on over there.');
    row('sealed', 'sealed', 'checkbox', ex.sealed, 'Refuse everyone, with the message below.');
    row('sealMsg', 'sealed message', 'text', ex.sealMsg, 'What a squirrel is told when the door refuses them.');
    row('bossGate', 'boss gate', 'checkbox', ex.bossGate, 'Refuse while this map\u2019s boss is still alive.');
    row('flagGate', 'needs flag', 'text', ex.flagGate, 'Refuse unless the squirrel carries this character flag, for example cellarFound.');
    const go = document.createElement('button'); go.className = 'ed-btn'; go.textContent = '✓ Apply';
    go.addEventListener('click', () => {
      pushUndo();
      const numOrNull = (v) => (v === '' ? null : Number(v));
      const tt = fields.toTx.value !== '' && fields.toTy.value !== '' ? { tx: Number(fields.toTx.value), ty: Number(fields.toTy.value) } : null;
      setExitFields(d, tx, ty, {
        label: fields.label.value,
        elev: numOrNull(fields.elev.value),
        toElev: numOrNull(fields.toElev.value),
        toTile: tt,
        sealed: fields.sealed.checked,
        sealMsg: fields.sealMsg.value,
        bossGate: fields.bossGate.checked,
        flagGate: fields.flagGate.value,
      });
      afterEdit();
      ctx.toast('🚪 Door settings applied. Save the zone to keep them.');
      close();
    });
    body.appendChild(go);
    const no = document.createElement('button'); no.className = 'ed-btn'; no.textContent = '↩ Cancel';
    no.addEventListener('click', close);
    body.appendChild(no);
  });
}
// Cycle the material of every selected deck (the inspector's 🎨 verb).
function cycleMaterial() {
  if (!hasKind('struct')) return;
  pushUndo();
  const d = ctx.getDungeon();
  let next = 0;
  for (const it of state.sel) if (it.kind === 'struct') {
    const cur = (d.bridgeStyle && d.bridgeStyle[idx(d, it.region[0].tx, it.region[0].ty)]) || 0;
    next = (cur + 1) % STRUCT_MATERIALS.length;
    setBridgeStyle(d, it.region, next);
  }
  afterEdit();
  ctx.toast('Material → ' + STRUCT_MATERIALS[next].label);
}
// Clone each selected deck one tier down (the inspector's ⤓ verb); selects the new tiers.
function tierSelection() {
  if (!hasKind('struct')) return;
  pushUndo();
  const d = ctx.getDungeon();
  const fresh = [];
  for (const it of state.sel) if (it.kind === 'struct') fresh.push({ kind: 'struct', region: tierDown(d, it.region) });
  if (fresh.length) state.sel = fresh;
  afterEdit();
  ctx.toast('⤓ Tier added below.');
}
// Grow/shrink each selected deck by a row/column on one edge ('e'=width, 's'=depth).
function resizeSelection(edge, grow) {
  if (!hasKind('struct')) return;
  pushUndo();
  const d = ctx.getDungeon();
  for (const it of state.sel) if (it.kind === 'struct') it.region = resizeDeck(d, it.region, edge, grow);
  afterEdit();
}
// Translate every selected item by a tile delta — vertical-aware (WP-C). Structs carry
// their per-cell height (moveDeck), so a platform+props group keeps its relative vertical
// offsets for free. `keepElev` (Alt held on drop) is the "float" rule: it pins each prop's
// current absolute height as elev before the move, so the prop stays at that height over the
// new tile instead of snapping to the destination surface (the default, today's behaviour).
// OVERLAP POLICY (HZ-2): tiles/structs OVERWRITE the destination (stamp) and vacate the source
// through moveDeck/moveTiles' phantom-safe flood-restore; cells that land off-map are dropped
// (inBounds guards) and reported; props/entities/decor/markers coexist and simply relocate.
// One undo step for the whole heterogeneous move.
function moveSelectionBy(dtx, dty, opts = {}) {
  if ((!dtx && !dty) || !state.sel.length) return;
  const keepElev = !!opts.keepElev;
  pushUndo();
  const d = ctx.getDungeon();
  let frozen = false;
  let dropped = 0; // grid cells that would land off-map (surfaced as a toast)
  const tileCells = [];
  const newMob = []; // live enemies promoted to authored anchors this move → re-point the selection
  const portalRelinks = []; // moved two-way doors → fix each paired far-side exit through the server
  for (const it of state.sel) {
    if (it.kind === 'prop') { const p = (d.props || []).find((x) => x.id === it.id); if (p) { if (keepElev) setPropElev(d, it.id, p.elev != null ? p.elev : topHeightAt(d, p.tx, p.ty)); movePropTo(d, it.id, p.tx + dtx, p.ty + dty); } }
    else if (it.kind === 'entity') { const p = ((d.pois && d.pois[it.group]) || {})[it.key]; if (p) setEntity(d, it.group, it.key, p.tx + dtx, p.ty + dty); }
    else if (it.kind === 'mob') { const s = findSpawn(d, it.id); if (s) moveSpawn(d, it.id, s.tx + dtx, s.ty + dty); }
    else if (it.kind === 'mobenemy') { const id = addSpawn(d, { kind: 'enemy', type: it.type, tx: it.tx + dtx, ty: it.ty + dty }); newMob.push({ old: it, id }); } // authoring a live enemy's spawn: promote it to an anchor at the destination
    else if (it.kind === 'decor') { if (!frozen) { freezeDecor(); frozen = true; } const r = (d.decor || []).find((x) => x.id === it.id); if (r) { const a = anchorOf(r); moveDecorTo(d, it.id, a.tx + dtx, a.ty + dty); } }
    else if (it.kind === 'struct') { for (const r of decorOnRegion(d, it.region)) { r.ax += dtx; r.ay += dty; r.bx += dtx; r.by += dty; } dropped += it.region.filter((c) => !inBounds(d, c.tx + dtx, c.ty + dty)).length; { const lost = moveDeck(d, it.region, dtx, dty, { stack: state.stack }); if (lost) ctx.toast(`${lost} cell(s) of that level could not go where a platform already stands within ${DECK_LAYER_GAP} of it.`); } it.region = it.region.filter((c) => inBounds(d, c.tx + dtx, c.ty + dty)).map((c) => ({ ...c, tx: c.tx + dtx, ty: c.ty + dty })); }
    else if (it.kind === 'marker' && it.mt === 'spawn') setSpawn(d, d.spawn.tx + dtx, d.spawn.ty + dty);
    else if (it.kind === 'marker' && it.mt === 'exit') { const ex = (d.exits || []).find((x) => x.tx === it.tx && x.ty === it.ty); if (ex) { const oldTile = { tx: ex.tx, ty: ex.ty }; ex.tx += dtx; ex.ty += dty; it.tx += dtx; it.ty += dty; if (ex.to) portalRelinks.push({ to: ex.to, oldTile, newTile: { tx: ex.tx, ty: ex.ty } }); } }
    else if (it.kind === 'loot') { moveLootAnchor(d, it.tx, it.ty, it.tx + dtx, it.ty + dty); it.tx += dtx; it.ty += dty; }
    else if (it.kind === 'poi') {
      const h = selToPoiHandle(it);
      let r = null;
      if (h) syncDerivedDecor(() => { r = movePoiHandle(d, h, h.tx + dtx, h.ty + dty); });
      if (r && r.error) ctx.toast(`🌳 The tree stays where it was: ${r.error}.`);
    }
    else if (it.kind === 'tile') tileCells.push({ tx: it.tx, ty: it.ty }); // region-stamp move (batched)
  }
  if (tileCells.length) {
    dropped += tileCells.filter((c) => !inBounds(d, c.tx + dtx, c.ty + dty)).length;
    moveTiles(d, tileCells, dtx, dty);
    state.sel = state.sel.filter((it) => it.kind !== 'tile' || inBounds(d, it.tx + dtx, it.ty + dty));
    for (const it of state.sel) if (it.kind === 'tile') { it.tx += dtx; it.ty += dty; }
  }
  // Swap each just-authored live enemy for its new anchor so the selection keeps following it.
  if (newMob.length) state.sel = state.sel.map((it) => { const m = newMob.find((n) => n.old === it); return m ? { kind: 'mob', id: m.id } : it; });
  afterEdit();
  // A moved two-way door: the local exit moved above, but its paired far-side exit (in the OTHER
  // zone) still points at the old tile. Push the far-side fix through the server (owner-gated).
  for (const r of portalRelinks) { ctx.netSend({ t: 'relinkportal', to: r.to, oldTile: r.oldTile, newTile: r.newTile }); }
  if (portalRelinks.length) ctx.toast('🚪 Portal moved — the return door on the far side was relinked.');
  if (dropped) ctx.toast(`${dropped} cell${dropped === 1 ? '' : 's'} moved off-map were dropped.`);
  // HZ-2 backstop: warn (non-blocking) if the move stranded reachability; the server gate is the hard stop.
  if (!checkSaveGate(d).ok) ctx.toast('⚠ This move left an unreachable area — fix before saving (see the ▲ warning).');
}

// The tile a selection item sits on (its reference point for click-to-place). Point-items
// use their own tile; a struct uses its first cell.
function itemTile(it) {
  const d = ctx.getDungeon();
  if (it.kind === 'tile') return { tx: it.tx, ty: it.ty };
  if (it.kind === 'struct') return it.region[0] ? { tx: it.region[0].tx, ty: it.region[0].ty } : null;
  if (it.kind === 'mobenemy') return { tx: it.tx, ty: it.ty };
  if (it.kind === 'marker') return { tx: it.tx, ty: it.ty };
  if (it.kind === 'loot') return { tx: it.tx, ty: it.ty };
  if (it.kind === 'prop') { const p = (d.props || []).find((x) => x.id === it.id); return p ? { tx: p.tx, ty: p.ty } : null; }
  if (it.kind === 'entity') { const p = ((d.pois && d.pois[it.group]) || {})[it.key]; return p ? { tx: p.tx, ty: p.ty } : null; }
  if (it.kind === 'mob') { const s = findSpawn(d, it.id); return s ? { tx: s.tx, ty: s.ty } : null; }
  if (it.kind === 'decor') { const r = (d.decor || []).find((x) => x.id === it.id); return r ? anchorOf(r) : null; }
  if (it.kind === 'poi') { const h = selToPoiHandle(it); return h ? { tx: h.tx, ty: h.ty } : null; }
  return null;
}
// The reference tile of the whole selection (first movable member) — the point that lands on
// the click-to-place destination.
function selectionAnchorTile() {
  for (const it of state.sel) if (it.kind !== 'tile' && it.kind !== 'struct') { const p = itemTile(it); if (p) return p; }
  for (const it of state.sel) { const p = itemTile(it); if (p) return p; }
  return null;
}
// Click-to-place: translate the selection so its reference tile lands on `dest` (one undo step,
// same moveSelectionBy path + overlap/reachability policy as a drag).
function clickPlaceMove(dest) {
  const a = selectionAnchorTile();
  if (!a) return false;
  if (a.tx === dest.tx && a.ty === dest.ty) return false;
  moveSelectionBy(dest.tx - a.tx, dest.ty - a.ty);
  ctx.toast('Moved here.');
  return true;
}

// --- clipboard: copy/paste props, set-pieces, deck regions + terrain stamps ----
let clipboard = null;
function copySelection() {
  if (!state.sel.length) return;
  const d = ctx.getDungeon();
  let lx = Infinity, ly = Infinity;
  const items = [];
  for (const it of state.sel) {
    if (it.kind === 'prop') { const p = (d.props || []).find((x) => x.id === it.id); if (p) { items.push({ kind: 'prop', data: { ...p } }); lx = Math.min(lx, p.tx); ly = Math.min(ly, p.ty); } }
    else if (it.kind === 'decor') { const r = (d.decor || []).find((x) => x.id === it.id); if (r) { const a = anchorOf(r); items.push({ kind: 'decor', data: { ...r } }); lx = Math.min(lx, a.tx); ly = Math.min(ly, a.ty); } }
    else if (it.kind === 'struct') { items.push({ kind: 'struct', cells: it.region.map((c) => ({ tx: c.tx, ty: c.ty, h: c.h, st: (deckLayersOf(d, idx(d, c.tx, c.ty)).find((L) => Math.abs(L.h - c.h) < 1e-6) || { s: d.bridgeStyle ? d.bridgeStyle[idx(d, c.tx, c.ty)] : 0 }).s })) }); for (const c of it.region) { lx = Math.min(lx, c.tx); ly = Math.min(ly, c.ty); } }
    else if (it.kind === 'tile') { const i = idx(d, it.tx, it.ty); items.push({ kind: 'tile', tx: it.tx, ty: it.ty, tile: d.tiles[i], h: d.heights[i], b: d.bridges[i], st: d.bridgeStyle ? d.bridgeStyle[i] : 0, fs: d.floorStyle ? d.floorStyle[i] : 0, tt: d.tileType ? d.tileType[i] : 0 }); lx = Math.min(lx, it.tx); ly = Math.min(ly, it.ty); }
    // A POI copies only when it lives in a LIST (a hut, a lantern string, a grove tree): a named
    // anchor like the great tree is one per zone, so a second copy of it would be meaningless.
    else if (it.kind === 'poi') { const h = selToPoiHandle(it); const rec = h && h.i != null ? poiRecord(d, h) : null; if (rec) { items.push({ kind: 'poi', path: h.path, data: JSON.parse(JSON.stringify(rec)) }); lx = Math.min(lx, h.tx); ly = Math.min(ly, h.ty); } }
  }
  if (!items.length) return;
  clipboard = { items, anchor: { tx: lx, ty: ly } };
  ctx.toast(`Copied ${items.length} (Cmd+V to paste at the cursor).`);
}
function pasteSelection() {
  if (!clipboard) { ctx.toast('Clipboard empty — Cmd+C to copy a selection first.'); return; }
  pasteClipboard(clipboard, 'Pasted');
}
// Stamp a clipboard-shaped payload ({items, anchor}) down at the cursor as ONE undo step.
// The session clipboard (Cmd+V) and every named stamp (the stamp library) both flow through
// here, so a stamp applies exactly like a paste. Anchored at the cursor tile (placeTile).
function pasteClipboard(cb, verb = 'Pasted') {
  if (!cb || !cb.items || !cb.items.length) { ctx.toast('Nothing to paste.'); return; }
  const t = placeTile();
  const dtx = t.tx - cb.anchor.tx, dty = t.ty - cb.anchor.ty;
  pushUndo();
  const d = ctx.getDungeon();
  const fresh = [];
  let frozen = false;
  for (const it of cb.items) {
    if (it.kind === 'prop') { const id = newPropId(); addProp(d, { ...it.data, id, tx: it.data.tx + dtx, ty: it.data.ty + dty }); fresh.push({ kind: 'prop', id }); }
    else if (it.kind === 'decor') { if (!frozen) { freezeDecor(); frozen = true; } const a = anchorOf(it.data); const rec = { ...it.data }; delete rec.id; const id = addDecor(d, rec); moveDecorTo(d, id, a.tx + dtx, a.ty + dty); fresh.push({ kind: 'decor', id }); }
    else if (it.kind === 'struct') { const region = []; for (const c of it.cells) { const nx = c.tx + dtx, ny = c.ty + dty; if (!inBounds(d, nx, ny)) continue; if (state.stack && deckLayersOf(d, idx(d, nx, ny)).length) { if (addDeckLayer(d, idx(d, nx, ny), c.h, c.st || 0) === null) continue; } else { d.tiles[idx(d, nx, ny)] = 1; d.bridges[idx(d, nx, ny)] = c.h; if (c.st) setBridgeStyle(d, [{ tx: nx, ty: ny }], c.st); } region.push({ tx: nx, ty: ny, h: c.h }); } if (region.length) fresh.push({ kind: 'struct', region }); } // ⧉: pasted as a new level over what is there
    else if (it.kind === 'tile') { const nx = it.tx + dtx, ny = it.ty + dty; if (inBounds(d, nx, ny)) { const j = idx(d, nx, ny); d.tiles[j] = it.tile; d.heights[j] = it.h; d.bridges[j] = it.b; if (it.st) setBridgeStyle(d, [{ tx: nx, ty: ny }], it.st); if (it.fs) setFloorStyle(d, [{ tx: nx, ty: ny }], it.fs); if (it.tt) setTileType(d, [{ tx: nx, ty: ny }], it.tt); fresh.push({ kind: 'tile', tx: nx, ty: ny }); } }
    else if (it.kind === 'poi') {
      const rec = it.data;
      syncDerivedDecor(() => {
        if (it.path === 'lanternStrings') { const i = addLanternString(d, rec.ax + dtx, rec.ay + dty, rec.bx + dtx, rec.by + dty, { ah: rec.ah, bh: rec.bh }); fresh.push({ kind: 'poi', path: it.path, i, end: 'a', pkind: 'lantern' }); }
        else if (it.path === 'huts') { const i = addHut(d, rec.tx + dtx, rec.ty + dty, rec); fresh.push({ kind: 'poi', path: it.path, i, pkind: 'hut' }); }
        else if (it.path === 'canopyTrees') {
          // A tree pastes as a TREE (bark, branches and all), re-grown at the new spot, not as a bare record.
          const res = addCanopyTree(d, rec.tx + dtx, rec.ty + dty, { size: rec.size || (rec.r > 2 ? 'great' : 'oak'), h: rec.h, crowns: rec.crowns || 2 });
          if (res.error) ctx.toast(`🌳 A tree was not pasted: ${res.error}.`);
          else fresh.push({ kind: 'poi', path: it.path, i: res.i, pkind: 'tree' });
        }
        else { const { tx, ty, ...extra } = rec; const i = addPoiPoint(d, it.path, tx + dtx, ty + dty, extra); fresh.push({ kind: 'poi', path: it.path, i, pkind: 'point' }); }
      });
    }
  }
  state.sel = fresh;
  afterEdit();
  ctx.toast(`${verb} ${fresh.length}.`);
}

// --- named stamp library: persisted, reusable region stamps (WP-D) -------------
// The session clipboard is one slot lost on reload. A "stamp" promotes a copied selection
// (props, platforms, terrain — the same {items, anchor} payload) into a named entry saved to
// localStorage, so a hand-built rock formation or grove survives reloads and travels across
// zones. Kept CLIENT-SIDE per the plan (no account/server round-trip). Applying a stamp goes
// through pasteClipboard → one undo step, identical to a paste.
const STAMP_KEY = 'sqwirld.editor.stamps';
const STAMP_MAX = 20;                    // sane cap; localStorage is small and shared
const STAMP_WARN_BYTES = 256 * 1024;     // ~256KB across all stamps → warn before the ~5MB quota bites
function loadStamps() {
  try { const raw = localStorage.getItem(STAMP_KEY); const a = raw ? JSON.parse(raw) : []; return Array.isArray(a) ? a : []; }
  catch { return []; }
}
function saveStamps(list) {
  try { localStorage.setItem(STAMP_KEY, JSON.stringify(list)); return true; }
  catch { ctx.toast('⚠ Could not save stamp — browser storage is full or unavailable.'); return false; }
}
function saveClipboardAsStamp(name) {
  if (!clipboard || !clipboard.items.length) { ctx.toast('Copy a selection first (Cmd+C), then save it as a stamp.'); return false; }
  const list = loadStamps();
  const clean = (name || '').trim().slice(0, 40) || `stamp ${list.length + 1}`;
  const at = list.findIndex((s) => s.name === clean);
  if (at < 0 && list.length >= STAMP_MAX) { ctx.toast(`⚠ Stamp library is full (${STAMP_MAX} max). Delete one first.`); return false; }
  const stamp = { name: clean, at: Date.now(), anchor: clipboard.anchor, items: clipboard.items };
  if (at >= 0) list[at] = stamp; else list.push(stamp); // same name → overwrite
  const bytes = JSON.stringify(list).length;
  if (!saveStamps(list)) return false;
  if (bytes > STAMP_WARN_BYTES) ctx.toast(`🏷 Saved "${clean}" — ⚠ library is large (${Math.round(bytes / 1024)}KB), consider pruning.`);
  else ctx.toast(`🏷 Saved stamp "${clean}" (${stamp.items.length} item${stamp.items.length === 1 ? '' : 's'}).`);
  return true;
}
function deleteStamp(name) {
  const list = loadStamps();
  const at = list.findIndex((s) => s.name === name);
  if (at >= 0) { list.splice(at, 1); saveStamps(list); }
}
function stampPreview(s) {
  const counts = {};
  for (const it of s.items) counts[it.kind] = (counts[it.kind] || 0) + 1;
  return Object.entries(counts).map(([k, n]) => `${n} ${k}${n === 1 ? '' : 's'}`).join(' · ') || 'empty';
}
function anchorOf(r) {
  const d = ctx.getDungeon();
  if (r.cx !== undefined) return { tx: r.cx, ty: r.cy };
  if (r.tx !== undefined) return { tx: r.tx, ty: r.ty };
  return worldToTile(r.x, r.z);
}

// --- pointer handlers (called by main.js for the left button) ---------------
function onDown(e) {
  const cx = e.clientX, cy = e.clientY;
  if (state.tool === 'select') return onSelectToolDown(e, cx, cy);
  if (state.tool === 'move') return onMoveToolDown(e, cx, cy);
  if (state.tool === 'prop') {
    const t = pickSurface(cx, cy);
    if (t) placeAsset(t.tx, t.ty);
    return;
  }
  if (state.tool === 'entity') {
    const t = pickSurface(cx, cy);
    if (t) {
      const ek = ENTITY_KINDS[state.entityIdx];
      pushUndo();
      if (ek.group === 'spawns') { // an enemy / node / chest SPAWN ANCHOR (id-based, multiple allowed)
        // TREE WORLD V2 (F32): the anchor keeps the layer the pick hit (lastPickY), so a chest
        // placed in the nest at the top of a tree spawns in the nest, not on the floor under it.
        const id = addSpawn(ctx.getDungeon(), { kind: ek.sk, type: ek.type, tx: t.tx, ty: t.ty, elev: lastPickY });
        afterEdit();
        state.sel = [{ kind: 'mob', id }]; refreshSel(); updateStatus();
        // EDITOR E2E M6: this said "spawns in-game on Play", but ▶ Play does not save and the
        // server only spawns what it has. It appears once the map is saved.
        ctx.toast(`${ek.label} spawn placed. It appears in the game once you 💾 Save. Move to reposition, Del to remove.`);
      } else {
        setEntity(ctx.getDungeon(), ek.group, ek.key, t.tx, t.ty);
        afterEdit();
        ctx.toast(`${ek.label} placed. It appears in the game once you 💾 Save (placing it again moves it: one per map).`);
      }
    }
    return;
  }
  // PARITY — place a renderer POI (village set-piece). A lantern string takes TWO clicks
  // because it has two ends; everything else lands on the tile you clicked.
  if (state.tool === 'poi') {
    const t = pickSurface(cx, cy);
    if (t) placePoi(t.tx, t.ty);
    return;
  }
  // WP-5B: place-as-loot — armed from the ⚔️ Items dialog, drops a pois.loot anchor at the clicked
  // tile (the server spawns it as persistent ground loot at boot). Save the zone to persist.
  if (state.tool === 'lootplace') {
    const t = pickSurface(cx, cy);
    if (t && armedLoot) { pushUndo(); addLootAnchor(ctx.getDungeon(), t.tx, t.ty, armedLoot); afterEdit(); ctx.toast(`🎁 Dropped ${(BASES[armedLoot.b] && BASES[armedLoot.b].name) || armedLoot.b} at (${t.tx},${t.ty}) — Save the zone to persist.`); }
    return;
  }
  // BRICKS: press lays one brick and ARMS a stroke; the drag paints (Shift = line, Ctrl/⌘ =
  // rect) and the whole run commits as ONE undo delta on release. Alt removes the brick you HIT
  // (not the one the tile happens to hold), which is why removal goes through the face pick too.
  if (state.tool === 'brick') { beginBrickStroke(e, cx, cy); return; }
  if (state.tool === 'pathbridge') { onPathDown(cx, cy); return; }
  if (state.tool === 'deck' || state.tool === 'erase') {
    const t = pickTile(cx, cy, state.deckHeight);
    if (t) state.drag = { tool: state.tool, tx0: t.tx, ty0: t.ty };
    return;
  }
  if (state.tool === 'stair' || state.tool === 'span' || state.tool === 'switchback' || state.tool === 'ramp') {
    const t = pickSurface(cx, cy);
    if (t) state.drag = { tool: state.tool, tx0: t.tx, ty0: t.ty };
    return;
  }
  if (state.tool === 'floor' || state.tool === 'wall' || state.tool === 'height' || state.tool === 'tiletype') {
    const t = pickSurface(cx, cy);
    if (t) {
      if (state.tool === 'height' && state.heightMode === 'flatten') { const dg = ctx.getDungeon(); state.flattenH = dg.heights[idx(dg, t.tx, t.ty)]; } // flatten to where you clicked
      // EDITOR E2E F10: the rest of the stroke picks on the height plane the press landed on. It
      // used to pick whatever surface was under the cursor, and painting walls to floor drops that
      // surface 3 units, so each stroke drifted a tile further along the camera ray.
      const planeY = lastPickY;
      pushUndo(); const stroke = new Set(); paintTerrain(t, e, stroke); afterEdit();
      state.drag = { tool: 'paint', stroke, shift: e.shiftKey, lastTile: t, planeY };
    }
    return;
  }
  const t = pickSurface(cx, cy);
  if (t) clickOp(t, e); // spawn / portal (single-click ops)
  updateStatus();
}
// Grab a resize handle on a lone selected deck? Available to Select and Move alike — the
// cyan edge grips are explicit, so they never get in the way of a plain click. Returns true
// when a handle was grabbed (and a resize drag armed).
function tryResizeHandle(cx, cy) {
  if (!(state.sel.length === 1 && state.sel[0].kind === 'struct' && selGroup)) return false;
  setRay(cx, cy);
  const hs = selGroup.children.filter((o) => o.userData.resizeEdge);
  const hit = hs.length ? ray.intersectObjects(hs, false)[0] : null;
  if (!hit) return false;
  pushUndo();
  state.drag = { tool: 'resizehandle', edge: hit.object.userData.resizeEdge, t0: pickTile(cx, cy, state.sel[0].region[0].h || 0), steps: 0, lastSteps: 0 };
  return true;
}
// Select tool press: only ever changes the selection — click grabs/cycles, drag marquees.
// It never moves anything, so you can click around freely. Switch to Move (2) to drag.
function onSelectToolDown(e, cx, cy) {
  if (tryResizeHandle(cx, cy)) return;
  const t = pickSurface(cx, cy);
  state.drag = { tool: 'selpending', cx, cy, tx0: t ? t.tx : 0, ty0: t ? t.ty : 0, stack: pickStack(cx, cy), base: state.sel.slice() };
}
// Move tool press: grab-and-drag. Pressing an asset that isn't in the current selection
// grabs it (single-select) so one press-drag moves it; pressing anything already selected
// moves the whole selection. Drag = move · click (no move) = pick/cycle · empty = marquee.
function onMoveToolDown(e, cx, cy) {
  if (tryResizeHandle(cx, cy)) return;
  const stack = pickStack(cx, cy);
  const top = stack[0];
  const t = pickSurface(cx, cy);
  const mod = e.shiftKey || e.ctrlKey || e.metaKey;
  // CLICK-TO-PLACE (§ scope): with a movable object-selection already held, pressing BARE
  // GROUND (nothing but a bare tile under the cursor — no object/platform) is a "move it here"
  // gesture, resolved on release. A drag from here still marquees; pressing an OBJECT instead
  // grabs it. Complements (doesn't replace) drag-to-move — both interactions ship.
  const groundOnly = !top || top.kind === 'tile';
  const movableSel = state.sel.some((s) => s.kind !== 'tile' && s.kind !== 'struct');
  if (groundOnly && movableSel && !mod && t) {
    state.drag = { tool: 'placepending', cx, cy, tx0: t.tx, ty0: t.ty, stack, base: state.sel.slice() };
    return;
  }
  if (!top) { // pressed empty ground with no movable selection — fall back to click-clear / marquee
    state.drag = { tool: 'selpending', cx, cy, tx0: t ? t.tx : 0, ty0: t ? t.ty : 0, stack, base: state.sel.slice() };
    return;
  }
  if (!inSel(top) && !mod) setSingle(top); // grab what you pressed, so the drag moves it
  // The drag resolves the cursor→tile against a horizontal plane at planeY. For a platform that's
  // the deck height; for a POINT object on a raised deck it must be the object's own surface
  // height (its render height), NOT the ground plane — otherwise the drop lands offset from the
  // cursor by the parallax of the elevation. Resolve planeY from the grabbed object's real height.
  const plane = state.sel.find((s) => s.kind === 'struct') || (top.kind === 'struct' ? top : null);
  let planeY = 0;
  if (plane) planeY = plane.region[0].h || 0;
  else { const wp = itemWorldPos(top); if (wp) planeY = wp.y; }
  // EDITOR E2E: the drag's START must be read on the same plane as the rest of the drag. It was read
  // off whatever surface the press hit (a tree's trunk, a lamp's head), and the drag then on the
  // object's base plane, so the difference between the two (the parallax of the hit height) was
  // added to every move: a tree dragged to (12, 12) landed on (10, 12).
  const t0 = pickTile(cx, cy, planeY) || t;
  state.drag = { tool: 'movesel', tx0: t0 ? t0.tx : 0, ty0: t0 ? t0.ty : 0, planeY, moved: false };
}
function onMove(e) {
  const cx = e.clientX, cy = e.clientY;
  state.mouseX = cx; state.mouseY = cy;
  if (state.tool === 'pathbridge') { state.hover = pickSurface(cx, cy); updatePathPreview(); updateStatus(); return; }
  const d = state.drag;
  if (d && d.tool === 'brickstroke') { continueBrickStroke(cx, cy); updateStatus(); return; }
  if (d && d.tool === 'movesel') {
    const t = pickTile(cx, cy, d.planeY);
    if (t) { d.curtx = t.tx; d.curty = t.ty; if (t.tx !== d.tx0 || t.ty !== d.ty0) d.moved = true; ghostMove(t.tx - d.tx0, t.ty - d.ty0); }
    return;
  }
  if (d && d.tool === 'paint') {
    const t = pickTile(cx, cy, d.planeY || 0);
    state.hover = t;
    if (t && (!d.lastTile || t.tx !== d.lastTile.tx || t.ty !== d.lastTile.ty)) {
      d.lastTile = t;
      paintTerrain(t, { shiftKey: d.shift }, d.stroke); // continue the same undo stroke
      afterEdit();
    }
    updateHoverQuad();
    updateStatus();
    return;
  }
  if (d && d.tool === 'resizehandle') {
    const sel = state.sel[0];
    if (!sel || sel.kind !== 'struct' || !d.t0) return;
    const t = pickTile(cx, cy, sel.region[0].h || 0);
    if (!t) return;
    const axis = (d.edge === 'e' || d.edge === 'w') ? (t.tx - d.t0.tx) : (t.ty - d.t0.ty);
    const want = (d.edge === 'e' || d.edge === 's') ? axis : -axis; // dragging outward grows
    let guard = 0;
    while (d.steps < want && guard++ < 64) { sel.region = resizeDeck(ctx.getDungeon(), sel.region, d.edge, true); d.steps++; }
    while (d.steps > want && guard++ < 64) { sel.region = resizeDeck(ctx.getDungeon(), sel.region, d.edge, false); d.steps--; }
    if (d.steps !== d.lastSteps) { d.lastSteps = d.steps; afterEdit(); }
    return;
  }
  if (d && (d.tool === 'selpending' || d.tool === 'placepending')) {
    if (Math.abs(cx - d.cx) > 6 || Math.abs(cy - d.cy) > 6) { d.tool = 'marquee'; } // a drag from a place-press becomes a marquee
  }
  if (d && d.tool === 'marquee') {
    const t = pickTile(cx, cy, 0);
    if (t && (t.tx !== d.curtx || t.ty !== d.curty)) {
      d.curtx = t.tx; d.curty = t.ty;
      showRect(d.tx0, d.ty0, t.tx, t.ty, 0);
      marqueeSelect(d.tx0, d.ty0, t.tx, t.ty, e.shiftKey, d.base, true); // live highlight as you drag
    }
    state.hover = t;
    updateStatus();
    return;
  }
  if (d && (d.tool === 'deck' || d.tool === 'erase')) {
    const t = pickTile(cx, cy, state.deckHeight);
    state.hover = t;
    if (t) showRect(d.tx0, d.ty0, t.tx, t.ty, state.deckHeight);
    updateStatus();
    return;
  }
  if (d && (d.tool === 'stair' || d.tool === 'span' || d.tool === 'switchback')) {
    const t = pickSurface(cx, cy);
    state.hover = t;
    if (t) showRect(d.tx0, d.ty0, t.tx, t.ty, 0);
    updateStatus();
    return;
  }
  if (d && d.tool === 'ramp') {
    const t = pickSurface(cx, cy);
    state.hover = t;
    if (t) showRect(d.tx0, d.ty0, t.tx, t.ty, state.deckHeight); // preview at the ramp's top height
    updateStatus();
    return;
  }
  // EDITOR E2E M1: the platform tools press and release at the BUILD height (pickTile at
  // state.deckHeight in onDown/onUp), so their hover must be read there too. It used to read the
  // ground, which at the default build height of 3 is a tile or two away along the camera ray:
  // the outline and the status bar said one tile and the platform started on another.
  state.hover = buildPlaneTool() ? pickTile(cx, cy, state.deckHeight) : pickSurface(cx, cy);
  state.hoverStack = (state.tool === 'move' || state.tool === 'select') ? pickStack(cx, cy) : [];
  updateHoverQuad();
  renderStackChip();
  updateGhost();
  updateStatus();
}
// translate the selection overlay live during a move-drag (preview only).
function ghostMove(dtx, dty) {
  if (!selGroup) return;
  const w0 = tileToWorld(0, 0), w1 = tileToWorld(dtx, dty);
  selGroup.position.set(w1.x - w0.x, 0, w1.z - w0.z);
}
function onUp(e) {
  rectQuad.visible = false;
  const d = state.drag;
  state.drag = null;
  if (!d) return;
  if (d.tool === 'brickstroke') { strokeCommit(); return; } // the one undo entry, the one BFS
  if (d.tool === 'movesel') {
    if (selGroup) selGroup.position.set(0, 0, 0);
    if (d.moved && d.curtx != null) moveSelectionBy(d.curtx - d.tx0, d.curty - d.ty0, { keepElev: e.altKey }); // Alt = float (preserve absolute height)
    else handleSelectClick(e, pickStack(e.clientX, e.clientY)); // tapped without moving → reselect/cycle
    return;
  }
  if (d.tool === 'selpending') { handleSelectClick(e, d.stack); return; }
  if (d.tool === 'placepending') { // click on bare ground with a movable selection → move it here (one undo step)
    const t = pickSurface(e.clientX, e.clientY); // resolve against the real surface (pickMesh), so a click onto a raised deck lands on the right tile — not the ground plane below it
    if (t) clickPlaceMove(t);
    return;
  }
  if (d.tool === 'marquee') { marqueeSelect(d.tx0, d.ty0, d.curtx, d.curty, e.shiftKey, d.base, false); return; }
  if (d.tool === 'deck' && state.stack) { const t = pickTile(e.clientX, e.clientY, state.deckHeight); if (t) { pushUndo(); stackDeckRect(d.tx0, d.ty0, t.tx, t.ty); afterEdit(); } }
  else if (d.tool === 'erase' && state.stack) { const t = pickTile(e.clientX, e.clientY, state.deckHeight); if (t) { pushUndo(); unstackDeckRect(d.tx0, d.ty0, t.tx, t.ty); afterEdit(); } }
  else if (d.tool === 'deck') { const t = pickTile(e.clientX, e.clientY, state.deckHeight); if (t) { pushUndo(); fillDeck(ctx.getDungeon(), d.tx0, d.ty0, t.tx, t.ty, state.deckHeight); paintStyle(d.tx0, d.ty0, t.tx, t.ty); afterEdit(); } }
  else if (d.tool === 'erase') { const t = pickTile(e.clientX, e.clientY, state.deckHeight); if (t) { pushUndo(); clearDeckRect(ctx.getDungeon(), d.tx0, d.ty0, t.tx, t.ty); afterEdit(); } }
  else if (d.tool === 'stair') { const t = pickSurface(e.clientX, e.clientY); if (t) { const dg = ctx.getDungeon(); const h0 = topHeightAt(dg, d.tx0, d.ty0), h1 = topHeightAt(dg, t.tx, t.ty);
    // EDITOR E2E F27: dragged from bare ground to bare ground at one height, this laid a flat plank
    // strip with no word. Between two platforms at one height a flat run is a real bridge, so only
    // the ground-to-ground case is refused, with what to do instead.
    if (Math.abs(h0 - h1) < 1e-6 && dg.bridges[idx(dg, d.tx0, d.ty0)] < 0 && dg.bridges[idx(dg, t.tx, t.ty)] < 0) { ctx.toast('A stair joins two heights: start the drag on a platform (or raised ground) and end it below.'); return; }
    // EDITOR E2E F29: each step rises at most state.rise. A drag too short for the height lengthens
    // the stair along the same direction instead of laying steps nobody can climb.
    const run = Math.abs(t.tx - d.tx0) + Math.abs(t.ty - d.ty0);
    const need = Math.ceil(Math.abs(h0 - h1) / state.rise - 1e-6);
    let ex = t.tx, ey = t.ty, lengthened = false;
    if (run > 0 && need > run) {
      const f = need / run;
      ex = Math.max(0, Math.min(dg.W - 1, Math.round(d.tx0 + (t.tx - d.tx0) * f)));
      ey = Math.max(0, Math.min(dg.H - 1, Math.round(d.ty0 + (t.ty - d.ty0) * f)));
      lengthened = true;
    }
    pushUndo(); layRamp(dg, d.tx0, d.ty0, ex, ey, h0, h1); if (state.deckStyle) setBridgeStyle(dg, lineCellsFor(d.tx0, d.ty0, ex, ey), state.deckStyle); freezeDecor(); addDecor(dg, { type: 'stairRail', ax: d.tx0, ay: d.ty0, bx: ex, by: ey, h0, h1 }); afterEdit();
    const steps = Math.abs(ex - d.tx0) + Math.abs(ey - d.ty0);
    const per = steps ? Math.abs(h0 - h1) / steps : 0;
    if (lengthened) ctx.toast(per <= state.rise + 1e-6 ? `🪜 Stair lengthened to ${steps + 1} cells so each step rises ${per.toFixed(2)} (limit ${state.rise.toFixed(2)}).` : `🪜 The map edge cut the stair short: each step rises ${per.toFixed(2)}. Start it further from the edge.`);
    else if (per > state.rise + 1e-6) ctx.toast(`🪜 Each step rises ${per.toFixed(2)}, more than the ${state.rise.toFixed(2)} limit.`);
  } }
  else if (d.tool === 'span') { const t = pickSurface(e.clientX, e.clientY); if (t && (t.tx !== d.tx0 || t.ty !== d.ty0)) { pushUndo(); freezeDecor(); addDecor(ctx.getDungeon(), addSpan(ctx.getDungeon(), d.tx0, d.ty0, t.tx, t.ty)); afterEdit(); ctx.toast('🌉 Suspension bridge spanned.'); } }
  else if (d.tool === 'switchback') { const t = pickSurface(e.clientX, e.clientY); if (t && (t.tx !== d.tx0 || t.ty !== d.ty0)) { pushUndo(); laySwitchback(ctx.getDungeon(), d.tx0, d.ty0, t.tx, t.ty); afterEdit(); ctx.toast('🧗 Switchback trail laid.'); } }
  else if (d.tool === 'ramp') { const t = pickSurface(e.clientX, e.clientY); if (t) applyRamp(d.tx0, d.ty0, t.tx, t.ty); }
}
// Complete an area-ramp drag: sculpt a filled rectangular slope rising from the drag-start
// edge (its current ground height = the low end) to the build height → (the high end), along
// whichever axis the drag was longer. STEEPNESS: a ground step bigger than STEP_MAX (0.75)
// isn't walkable, so we clamp the top height so the steepest per-tile rise is exactly 0.75
// and warn — laying a walkable grade instead of a wall the player can't climb. One undo step.
function applyRamp(tx0, ty0, tx1, ty1) {
  const d = ctx.getDungeon();
  const axis = Math.abs(tx1 - tx0) >= Math.abs(ty1 - ty0) ? 'x' : 'y';
  const lx = Math.min(tx0, tx1), hx = Math.max(tx0, tx1), ly = Math.min(ty0, ty1), hy = Math.max(ty0, ty1);
  const steps = axis === 'x' ? hx - lx : hy - ly;      // tiles of run along the ramp axis (0 = 1-wide)
  const h0 = topHeightAt(d, tx0, ty0);                 // low end = the surface you started the drag on
  let h1 = state.deckHeight, warned = false;           // high end = the build-height control
  const RISE = 0.75;                                   // STEP_MAX — max walkable rise between adjacent tiles
  if (steps <= 0) { if (h1 !== h0) { h1 = h0; warned = true; } }   // a 1-wide ramp can't slope
  else { const cap = steps * RISE; if (Math.abs(h1 - h0) > cap + 1e-6) { h1 = h0 + Math.sign(h1 - h0) * cap; warned = true; } }
  // Order the endpoints so the LOW end (h0) lands on the drag-start edge, whichever way it went.
  const startAtLow = axis === 'x' ? tx0 === lx : ty0 === ly;
  const ha = startAtLow ? h0 : h1, hb = startAtLow ? h1 : h0;
  pushUndo();
  rampArea(d, lx, ly, hx, hy, ha, hb, axis);
  afterEdit();
  ctx.toast(warned
    ? `⛰ Ramp laid — clamped to a walkable slope (≤${RISE}/tile, top ${h1.toFixed(1)}).`
    : `⛰ Ramp laid (${axis}-axis, ${h0.toFixed(1)} → ${h1.toFixed(1)}).`);
}
// Resolve a plain/modified click into a selection change (per §2a/§2b).
function handleSelectClick(e, stack) {
  const mod = e.ctrlKey || e.metaKey;
  if (e.altKey) { // reach the bare tile under everything
    const tile = stack.filter((s) => s.kind === 'tile' || s.kind === 'struct').pop();
    if (tile) setSingle(tile);
    finishClick(null);
    return;
  }
  if (!stack.length) { if (!e.shiftKey && !mod) { state.sel = []; refreshSel(); } finishClick(null); return; }
  // double-click on the same cell → expand to the whole structure (or keep the object)
  const cellKey = stack[stack.length - 1] ? selKey(stack[stack.length - 1]) : '';
  const now = performance.now();
  const dbl = cellKey && cellKey === state.lastClick.key && now - state.lastClick.t < 350;
  if (dbl) {
    const struct = stack.find((s) => s.kind === 'struct');
    if (struct) { setSingle(struct); finishClick(cellKey); return; }
  }
  // cycle when re-clicking the same cell
  let pick = stack[0];
  if (state.cycle && state.cycle.cell === cellKey && !e.shiftKey && !mod) {
    const i = (state.cycle.i + 1) % stack.length;
    pick = stack[i];
    state.cycle.i = i;
  } else {
    state.cycle = { cell: cellKey, i: 0 };
  }
  if (e.shiftKey || mod) { // Shift AND Ctrl/⌘ both TOGGLE — click a member again to unselect it (req 5)
    const k = selKey(pick); const at = state.sel.findIndex((s) => selKey(s) === k);
    if (at >= 0) state.sel.splice(at, 1); else state.sel.push(pick);
    refreshSel();
  } else setSingle(pick);
  finishClick(cellKey);
}
function setSingle(it) { state.sel = [it]; refreshSel(); }
function finishClick(cellKey) {
  if (cellKey) state.lastClick = { key: cellKey, t: performance.now() };
  updateStatus();
}
// Select everything in the rectangle. `base` is the pre-drag selection (so Shift adds to it
// rather than accumulating every frame); `silent` suppresses the toast for live drag updates.
function marqueeSelect(tx0, ty0, tx1, ty1, additive, base, silent) {
  if (tx1 == null) return;
  const lx = Math.min(tx0, tx1), hx = Math.max(tx0, tx1), ly = Math.min(ty0, ty1), hy = Math.max(ty0, ty1);
  const d = ctx.getDungeon();
  const found = [];
  const inRect = (tx, ty) => tx >= lx && tx <= hx && ty >= ly && ty <= hy;
  const want = (kind) => state.layer === 'all' || KIND_LAYER[kind] === state.layer;
  if (want('prop')) for (const p of d.props || []) if (inRect(p.tx, p.ty)) found.push({ kind: 'prop', id: p.id });
  if (want('decor')) for (const r of d.decor || []) { const a = anchorOf(r); if (inRect(a.tx, a.ty)) found.push({ kind: 'decor', id: r.id }); }
  if (want('entity')) for (const g of ['npcs', 'stations']) for (const [key, p] of Object.entries((d.pois && d.pois[g]) || {})) if (inRect(p.tx, p.ty)) found.push({ kind: 'entity', group: g, key });
  if (want('mob')) for (const s of (d.pois && d.pois.spawns) || []) if (inRect(s.tx, s.ty)) found.push({ kind: 'mob', id: s.id });
  if (want('loot')) for (const l of (d.pois && Array.isArray(d.pois.loot) ? d.pois.loot : [])) if (inRect(l.tx, l.ty)) found.push({ kind: 'loot', tx: l.tx, ty: l.ty });
  if (want('poi')) for (const h of state.poiHandles || []) if (inRect(h.tx, h.ty)) found.push({ kind: 'poi', path: h.path, i: h.i, end: h.end, pkind: h.kind });
  // Structures: grab the deck cells inside the rect as ONE struct region (per-cell height),
  // so a mixed marquee is truly heterogeneous and deck moves route through the phantom-safe
  // moveDeck. Deck cells are then excluded from the bare-tile pass to avoid moving them twice.
  const deckCells = new Set();
  if (want('struct')) {
    const region = [];
    for (let ty = Math.max(0, ly); ty <= Math.min(d.H - 1, hy); ty++) for (let tx = Math.max(0, lx); tx <= Math.min(d.W - 1, hx); tx++) {
      const i = idx(d, tx, ty);
      if (d.bridges[i] >= 0) { region.push({ tx, ty, h: d.bridges[i] }); deckCells.add(i); }
    }
    if (region.length) found.push({ kind: 'struct', region });
  }
  // Markers: spawn + any exits whose tile falls in the rect.
  if (want('marker')) {
    if (d.spawn && inRect(d.spawn.tx, d.spawn.ty)) found.push({ kind: 'marker', mt: 'spawn', tx: d.spawn.tx, ty: d.spawn.ty });
    for (const ex of d.exits || []) if (inRect(ex.tx, ex.ty)) found.push({ kind: 'marker', mt: 'exit', tx: ex.tx, ty: ex.ty });
  }
  // every remaining (non-deck) grid square in the rectangle — "drag to select the tiles"
  if (want('tile')) for (let ty = Math.max(0, ly); ty <= Math.min(d.H - 1, hy); ty++) for (let tx = Math.max(0, lx); tx <= Math.min(d.W - 1, hx); tx++) { if (!deckCells.has(idx(d, tx, ty))) found.push({ kind: 'tile', tx, ty }); }
  state.sel = additive && base ? base.slice() : [];
  for (const it of found) if (!inSel(it)) state.sel.push(it);
  refreshSel();
  updateStatus();
  if (!silent) {
    const nTiles = found.filter((f) => f.kind === 'tile').length;
    if (state.sel.length) ctx.toast(`Selected ${state.sel.length}${nTiles ? ` · ${nTiles} tiles` : ''} — drag to move them, or Del.`);
  }
}

// --- save / export / play ----------------------------------------------------
// THE SAVE GUARD.
//
// What this replaced: a flat refusal. `if (!res.ok) toast('Fix unreachable areas before saving')`
// and nothing else — no list of what was unreachable, no way through, and (the part that makes
// it dangerous rather than merely annoying) no way to save AT ALL while the zone was mid-surgery.
// Cut a stair to redraw it, and the hour of work behind it is unsaveable until the geometry is
// whole again; close the tab and it is gone. A guard that can only say no teaches owners to
// export-and-pray, which is the opposite of what it was for.
//
// What it does instead: NAMES the problems, and lets the owner decide. Two audits run:
//   • checkZoneReachable — spawn, exits and every POI point, plus floor coverage;
//   • auditSlopes — platform cells stranded more than STEP_MAX from any neighbouring surface,
//     i.e. ramp steps nobody can walk up (shared/leveledit.js says why it is defined that way).
// A clean zone saves with no dialog at all, exactly as before. Otherwise the two cases part
// company, because they are not the same conversation: a NOT-BEATABLE zone is refused by the
// server (server/leveledit.js handleSaveZone), so there is no honest "save anyway" to offer and
// the dialog's whole job is to say what is stranded and put the owner one click from it. Stranded
// platform cells are refused by nothing, so that one really is a warning with a way through.
// --- EDITOR E2E F12: a local backup of unsaved work ---------------------------------------------
// Everything since the last Save lived only in this tab's memory: a crashed, frozen or closed tab
// lost it (the tree-world builder lost a session that way). So every committed edit also writes a
// debounced copy of the map to this browser's storage, keyed by map, cleared by a successful save
// or an explicit discard, and offered back the next time the editor opens that map. It is a
// convenience, not the record: storage can be full, blocked or private, and then the editor says so
// once and carries on. The server is never involved.
const DRAFT_PREFIX = 'sqwirld.editor.draft.';
let draftTimer = null;
let draftWarned = false;
function scheduleLocalDraft() { clearTimeout(draftTimer); draftTimer = setTimeout(writeLocalDraft, 1500); }
function writeLocalDraft() {
  const d = ctx.getDungeon(), z = ctx.getZoneId();
  if (!state.dirty || !d || (d.id && d.id !== z)) return;
  try {
    localStorage.setItem(DRAFT_PREFIX + z, JSON.stringify({ zone: z, at: Date.now(), lv: ctx.getZoneLv ? ctx.getZoneLv() : 0, W: d.W, H: d.H, level: serializeDungeon(d) }));
  } catch {
    if (!draftWarned) { draftWarned = true; ctx.toast('This browser could not keep a backup of your unsaved changes (its storage is full or blocked). Save often.'); }
  }
}
function clearLocalDraft(z) {
  clearTimeout(draftTimer);
  try { localStorage.removeItem(DRAFT_PREFIX + z); } catch { /* storage blocked: nothing to clear */ }
}
function readLocalDraft(z) {
  try { const j = JSON.parse(localStorage.getItem(DRAFT_PREFIX + z) || 'null'); return j && j.zone === z && j.level ? j : null; } catch { return null; }
}
// Replace the live map's content with a whole level document (the backup), in place, so the
// renderer, the selection model and undo all keep pointing at the same dungeon object.
function applyLevel(level) {
  const live = ctx.getDungeon();
  const fresh = deserializeDungeon(level);
  for (const k of ['bridgeStyle', 'floorStyle', 'tileType', 'tileTypes', 'decor', 'bricks']) if (!(k in fresh)) delete live[k];
  for (const k of Object.keys(fresh)) if (k !== 'id' && k !== 'def' && k !== 'seed') live[k] = fresh[k];
  if (live.bricks) buildBrickIndex(live);
}
function agoText(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'less than a minute ago';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} hour${h === 1 ? '' : 's'} ago` : `${Math.round(h / 24)} days ago`;
}
function offerLocalDraft() {
  if (state.dirty) return; // the edits in memory are newer than any backup of them
  const z = ctx.getZoneId(), d = ctx.getDungeon();
  const dr = readLocalDraft(z);
  if (!dr || !d || dr.W !== d.W || dr.H !== d.H) return;
  if (JSON.stringify(dr.level) === JSON.stringify(serializeDungeon(d))) { clearLocalDraft(z); return; }
  const savedSince = ctx.getZoneLv && (ctx.getZoneLv() || 0) !== (dr.lv || 0);
  openDialog('♻ Unsaved changes found', (body, close) => {
    const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
    hint.textContent = `This browser kept changes to ${zoneLabel(z)} from ${agoText(Date.now() - dr.at)} that were never saved.`
      + (savedSince ? ' The map has been saved since then (by you or another builder): restoring puts back the map as it was in your backup, and saving it would replace those later changes.' : '');
    body.appendChild(hint);
    const yes = document.createElement('button'); yes.className = 'ed-btn ed-dlg-primary'; yes.textContent = '♻ Restore them';
    yes.title = 'Put the unsaved changes back on the map (one undo step). They are still unsaved until you 💾 Save.';
    yes.addEventListener('click', () => { close(); pushUndo(); applyLevel(dr.level); afterEdit(); ctx.toast('Restored. 💾 Save to keep them.'); });
    const no = document.createElement('button'); no.className = 'ed-btn'; no.textContent = '🗑 Discard them';
    no.title = 'Delete the backup and keep the map as it is.';
    no.addEventListener('click', () => { close(); clearLocalDraft(z); });
    body.appendChild(yes); body.appendChild(no);
  });
}
function doSave(mode) {
  const d = ctx.getDungeon();
  const res = checkSaveGate(d);
  const steep = auditSlopes(d);
  if (mode !== 'export' && (!res.ok || steep.length)) { confirmRiskySave(d, mode, res, steep); return; }
  sendSave(d, mode);
}
// The audit, in words, as a dialog body. Shared by the save guard and by clicking the
// reachability ribbon, so "what is wrong with my zone" has exactly one answer in one place.
function auditRows(body, res, steep) {
  const list = document.createElement('div'); list.className = 'ed-dlg-list';
  const row = (txt) => { const r = document.createElement('div'); r.className = 'ed-insp-note'; r.textContent = txt; list.appendChild(r); };
  if (!res.ok) {
    row(`${res.failures.length} reachability problem${res.failures.length === 1 ? '' : 's'}. ${res.pct}% of the floor is reachable from the spawn${res.moves && res.moves !== 'walk' ? ', walking, climbing and jumping' : ''}.`);
    for (const f of res.failures.slice(0, 8)) row(`   ${f.kind}: ${f.label}${f.tx != null ? ` at (${f.tx}, ${f.ty})` : ''}: ${f.msg}`);
    if (res.failures.length > 8) row(`   and ${res.failures.length - 8} more.`);
  }
  // TREE WORLD V2: what the climbs, jumps and glides add, beside what a walker alone reaches.
  if (res.walkOnly && res.byVerb) {
    const v = res.byVerb;
    if (res.onlyHonest > 0) row(`On foot alone a squirrel would reach ${res.walkOnly.pct}% of the floor${res.walkOnly.ok ? '' : ', and the map would be refused'}. Climbing opens ${v.climb} place${v.climb === 1 ? '' : 's'} (branches, ledges, tops) and jumping ${v.jump} more: ${res.onlyHonest} place${res.onlyHonest === 1 ? '' : 's'} no walker ever stands on.`);
    else row('A walker reaches everything here: no climb or jump is needed.');
  }
  if (res.tree && res.tree.byVerb) {
    const g = res.tree.byVerb.glide || 0;
    row(g > 0 ? `A tree squirrel's glide reaches ${g} more place${g === 1 ? '' : 's'} (a shortcut; the save never needs it).` : 'A tree squirrel\'s glide reaches nothing new here.');
  }
  if (steep.length) {
    row(`${steep.length} platform cell${steep.length === 1 ? '' : 's'} sit more than one step (${STEP_MAX}) from every neighbouring surface, so nobody can walk onto ${steep.length === 1 ? 'it' : 'them'}:`);
    for (const c of steep.slice(0, 6)) row(`   (${c.tx}, ${c.ty}) at height ${c.h.toFixed(2)}`);
    if (steep.length > 6) row(`   and ${steep.length - 6} more.`);
  }
  if (res.ok && !steep.length) row('Everything checks out: every exit, marker and village piece is reachable from the spawn, and no platform cell is stranded.');
  body.appendChild(list);
}
// Jump the free camera to a tile and select what is there, so a named failure is one click from
// being looked at instead of a coordinate to go hunting for.
function showProblem(tx, ty) {
  closeDialog();
  state.sel = [{ kind: 'tile', tx, ty }];
  refreshSel();
  updateStatus();
  ctx.toast(`Selected (${tx}, ${ty}). The problem is here.`);
}
// Open the audit on its own (the ▲ / ● ribbon is a button now, not a label).
function openAuditDialog() {
  const d = ctx.getDungeon();
  const res = checkSaveGate(d, { full: true });
  res.tree = checkZoneReachable(d, { moves: 'tree' });
  const steep = auditSlopes(d);
  openDialog(res.ok && !steep.length ? '● Zone check' : '▲ Zone check', (body) => {
    auditRows(body, res, steep);
    const first = (!res.ok && res.failures.find((f) => f.tx != null)) || (steep.length ? { tx: steep[0].tx, ty: steep[0].ty } : null);
    if (first) {
      const go = document.createElement('button'); go.className = 'ed-btn'; go.textContent = '⌖ Show me the first one';
      go.title = 'Select the tile the first problem sits on.';
      go.addEventListener('click', () => showProblem(first.tx, first.ty));
      body.appendChild(go);
    }
  });
}
// The save guard proper. Two different situations, and they are NOT the same conversation:
//   • Not beatable. The SERVER refuses this one (server/leveledit.js handleSaveZone), so there
//     is no honest "save anyway" to offer. The dialog's job is to say exactly what is stranded
//     and put the owner one click from it, which is what the old one-line toast never did.
//   • Stranded platform cells only. Nothing refuses this, so it really is a warning: the owner
//     may be mid-build, and "Save anyway" writes the draft rather than losing their work.
function confirmRiskySave(d, mode, res, steep) {
  if (!res.ok) {
    openDialog('▲ This zone is not beatable yet', (body) => {
      const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
      hint.textContent = 'The server refuses a zone players cannot cross, so this cannot be saved until it is fixed. Here is what is stranded.';
      body.appendChild(hint);
      auditRows(body, res, steep);
      const first = res.failures.find((f) => f.tx != null);
      if (first) {
        const go = document.createElement('button'); go.className = 'ed-btn'; go.textContent = '⌖ Show me the first one';
        go.title = 'Select the tile the first problem sits on.';
        go.addEventListener('click', () => showProblem(first.tx, first.ty));
        body.appendChild(go);
      }
      const no = document.createElement('button'); no.className = 'ed-btn'; no.textContent = '↩ Keep editing';
      no.addEventListener('click', closeDialog);
      body.appendChild(no);
    });
    return;
  }
  openDialog('⚠️ Save with stranded platform cells?', (body, close) => {
    const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
    hint.textContent = 'The zone is beatable, but some platform cells cannot be stepped onto. Saving is allowed so a half-built ramp never costs you the rest of your work.';
    body.appendChild(hint);
    auditRows(body, res, steep);
    const go = document.createElement('button'); go.className = 'ed-btn'; go.textContent = '💾 Save anyway';
    go.title = 'Write the zone as it stands.';
    go.addEventListener('click', () => { close(); sendSave(d, mode); });
    const look = document.createElement('button'); look.className = 'ed-btn'; look.textContent = '⌖ Show me the first one';
    look.title = 'Select the first stranded cell instead of saving.';
    look.addEventListener('click', () => showProblem(steep[0].tx, steep[0].ty));
    const no = document.createElement('button'); no.className = 'ed-btn'; no.textContent = '↩ Keep editing';
    no.addEventListener('click', close);
    body.appendChild(go); body.appendChild(look); body.appendChild(no);
  });
}
function sendSave(d, mode) {
  // EDITOR E2E C2: never save one map under another map's name. store.dungeon carries the id it
  // was generated for (shared/dungeon.js generateZone stamps d.id on both the baked and the
  // generator path), and when a zone failed to load that id is still the PREVIOUS map's while the
  // picker already names the new one. A save in that state used to overwrite the new map with the
  // old one's geometry and doors. The server refuses a size mismatch too (handleSaveZone).
  if (d.id && d.id !== ctx.getZoneId()) {
    pendingZoneAfterSave = null; pendingLinkAfterSave = null;
    ctx.toast(`Not saved: the editor is still showing ${zoneLabel(d.id)}, not ${zoneLabel(ctx.getZoneId())}. Reload the page, then open the map again.`);
    return;
  }
  const msg = buildSaveMsg(d, ctx.getZoneId(), mode);
  // PAYLOAD PRE-FLIGHT. An over-cap frame is dropped by the ws layer BEFORE handleSaveZone
  // runs — the socket closes with 1009 and no 'zonesaved' ever comes back, so the owner sees a
  // Save button that silently did nothing to a zone they may have spent an hour on. Raising
  // the cap alone only moves that cliff; measuring the frame here is what converts a silent
  // drop into a legible refusal. Applies to export too — it travels the same socket.
  const refusal = savePayloadRefusal(msg.zone, JSON.stringify(msg).length);
  if (refusal) { ctx.toast(refusal); return; }
  ctx.netSend(msg);
  ctx.toast(mode === 'export' ? 'Exporting…' : 'Saving…');
}
export function onServerSaved(msg) {
  if (!msg.ok) {
    if (pendingLinkAfterSave) ctx.toast('The door was not linked, because this map could not be saved first.');
    pendingZoneAfterSave = null; pendingLinkAfterSave = null; pendingPlayAfterSave = false;
    ctx.toast('Save rejected: ' + (msg.reason || 'unknown')); return;
  }
  state.dirty = false; state.dirtyDungeon = null;
  clearLocalDraft(msg.zone);
  if (pendingZoneAfterSave) { const z = pendingZoneAfterSave; pendingZoneAfterSave = null; ctx.netSend({ t: 'devzone', zone: z }); }
  if (pendingLinkAfterSave) { const l = pendingLinkAfterSave; pendingLinkAfterSave = null; ctx.netSend(l); }
  if (pendingPlayAfterSave) { pendingPlayAfterSave = false; exit(); }
  if (msg.json) registerBakedLevel(msg.zone, JSON.parse(msg.json));
  ctx.toast('✓ Saved ' + msg.zone);
  updateStatus();
}
export function onServerExport(msg) {
  const blob = new Blob([msg.json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${msg.zone}.json`;
  a.click();
  URL.revokeObjectURL(url);
  ctx.toast(`Exported ${msg.zone}.json — commit it to shared/levels/ to publish.`);
}

// --- AI-assisted design (§6) -------------------------------------------------
// A small, downscaled JPEG of the current view (stays well under the WS payload cap).
function captureShot() {
  try {
    ctx.renderer.render(ctx.scene, ctx.camera);
    const src = ctx.renderer.domElement;
    const w = 420, h = Math.max(1, Math.round(w * src.height / src.width));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(src, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.6);
  } catch { return ''; }
}
// A compact JSON description of the selection, for the request / improve context.
function selectionContext() {
  const d = ctx.getDungeon();
  return state.sel.map((it) => {
    if (it.kind === 'prop') return { kind: 'prop', ...(d.props || []).find((p) => p.id === it.id) };
    if (it.kind === 'decor') return { kind: 'decor', ...(d.decor || []).find((r) => r.id === it.id) };
    if (it.kind === 'entity') return { kind: 'entity', group: it.group, key: it.key };
    if (it.kind === 'mob') { const s = findSpawn(d, it.id); return { kind: 'spawn', ...(s || {}) }; }
    if (it.kind === 'mobenemy') return { kind: 'spawn', spawnKind: 'enemy', type: it.type, tx: it.tx, ty: it.ty, authored: false };
    if (it.kind === 'struct') return { kind: 'struct', cells: it.region.length, height: it.region[0] && it.region[0].h };
    if (it.kind === 'tile') return { kind: 'tile', tx: it.tx, ty: it.ty };
    return it;
  });
}
function placeTile() {
  if (state.hover) return state.hover;
  const it = state.sel.find((s) => s.kind === 'tile' || s.kind === 'struct');
  if (it) return it.kind === 'tile' ? { tx: it.tx, ty: it.ty } : { tx: it.region[0].tx, ty: it.region[0].ty };
  const d = ctx.getDungeon();
  return { tx: d.spawn.tx, ty: d.spawn.ty };
}
function placeSpecAsset(spec) {
  const t = placeTile();
  pushUndo();
  addProp(ctx.getDungeon(), { id: newPropId(), kind: 'custom', tx: t.tx, ty: t.ty, rot: 0, scale: 1, spec });
  afterEdit();
  ctx.toast('✨ AI asset placed — use Move to position it.');
}
function aiRequest(improve) {
  const what = window.prompt(improve ? 'Describe how your agent should redesign the selected asset:' : 'Describe the asset you want your agent to build:');
  if (!what) return;
  ctx.netSend({
    t: 'aireq', zone: ctx.getZoneId(), prompt: what, title: what.slice(0, 40),
    selection: selectionContext(), improve: !!improve, img: captureShot(),
    stamp: new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19),
  });
  ctx.toast('📤 Writing request to the dev loop…');
}
// Track A — ask the in-app LLM for a spec (falls back gracefully with no API key).
function aiGen() {
  const what = window.prompt('Describe an asset for the in-app AI to design:');
  if (!what) return;
  const improve = state.sel.length === 1 && state.sel[0].kind === 'prop';
  ctx.netSend({ t: 'aigen', zone: ctx.getZoneId(), prompt: what, selection: improve ? selectionContext()[0] : null, improve });
  ctx.toast('🤖 Asking the in-app AI…');
}
export function onServerAi(msg) {
  if (!msg.ok) { ctx.toast(msg.reason || 'AI request failed.'); return; }
  if (msg.mode === 'request') { ctx.toast('📤 Wrote ' + msg.file + ' — tell your agent: “do ' + msg.file + '”.'); return; }
  if (msg.mode === 'gen' && msg.spec) placeSpecAsset(msg.spec);
}

// --- chrome ------------------------------------------------------------------
const TOOLS = [
  { id: 'select', icon: '⇱', label: 'Select — click grabs the top asset, click again to cycle down, Alt-click for the tile under, double-click for the whole platform. Shift / Ctrl toggle a member (click again to unselect) · drag = marquee. Never moves anything; switch to Move (2) to drag, or Del to delete.' },
  { id: 'move', icon: '✥', label: 'Move — reposition anything two ways: DRAG an asset, or with something selected, CLICK a bare tile to send it there. A press grabs what it lands on; clicking another object selects it. Works on platforms, props, NPCs, portals, spawn anchors — even a live enemy (moving it authors its spawn).' },
  { id: 'deck', icon: '▦', label: 'Draw a platform / surface — drag a rectangle, or click a tile, at the build height →, in the chosen material → (a "deck" is just wood-plank).' },
  { id: 'brick', icon: '🧱', label: 'Brick — SOLID, stackable, collidable mass, one tile wide. Block = one step you can walk up · slab = half a step · ramp = a wedge that rises one step (R turns it). Two courses is a wall you can\'t climb. Click the ground to lay one, click a brick\'s TOP face to stack, click its SIDE to build sideways, Alt-click to remove. DRAG to paint a run · Shift-drag a straight line · Ctrl/⌘-drag to fill a rectangle · Alt-drag to erase — each drag is ONE undo. Bricks must rest on floor, a platform or another brick (no floating). Shape / material → .' },
  { id: 'erase', icon: '⌫', label: 'Erase / cut tiles from a platform — drag a rectangle or click a tile' },
  { id: 'stair', icon: '🪜', label: 'Stairs / ramp — drag from a high point to a low one; the steps interpolate so it stays walkable' },
  { id: 'span', icon: '🌉', label: 'Suspension bridge — drag between two points to span a gap with a rope-and-plank bridge (towers + cables)' },
  { id: 'pathbridge', icon: '🌿', label: 'Path bridge / canopy walkway — click to drop waypoints; the path curves smoothly through them (bend it around a tree). Enter or click the last point again to build; Esc cancels. Width →, build height ↕ (E/Q, per-waypoint for a slope), material → (🪢 rope = suspension look).' },
  { id: 'switchback', icon: '🧗', label: 'Switchback trail — drag from a low point to a high one for a zig-zag climbing ramp (mountainside path)' },
  { id: 'floor', icon: '🟩', label: 'Paint a floor tile' },
  { id: 'wall', icon: '⬛', label: 'Paint a wall tile' },
  { id: 'height', icon: '⬍', label: 'Raise a tile, Shift-click to lower. IT FOLLOWS THE TOP LAYER: on a bare tile it moves the ground, and on a platform cell it moves THAT CELL of the platform, which is how a sloped bridge or a hand-graded ramp is drawn one cell at a time. The status bar names which layer is under the cursor. Modes: raise, flatten (click sets the target height, then paint it flat) and smooth.' },
  { id: 'tiletype', icon: '🌊', label: 'Paint a custom tile type (water, mud, rubble, glow-moss…) — pick or author a type in the panel → then brush it on. A non-walkable type (water) blocks movement like a wall but still renders as ground; the reachability ribbon updates live.' },
  { id: 'ramp', icon: '⛰', label: 'Area ramp — drag a rectangle to sculpt a filled ground slope rising to the build height →, along the drag\'s longer axis. Unlike Stairs (a plank line), this grades the whole area; a too-steep slope is clamped to a walkable grade (≤0.75 rise/tile).' },
  { id: 'prop', icon: '🌳', label: 'Place an asset — props, primitives (draw custom shapes) or set-pieces (pick →). A translucent ghost previews it at the surface under the cursor; Q/E raise/lower the place height before you click. Use Move to reposition it.' },
  { id: 'entity', icon: '👤', label: 'Place an NPC / station, or a SPAWN ANCHOR (enemy · forage node · chest) that pins where the server spawns it (pick →). Use Move to reposition. Acorns and dropped loot stay random (transient — no anchor).' },
  { id: 'poi', icon: '🛖', label: 'Village pieces (huts, lantern strings, grove trees, market stalls, tree anchors). Pick one on the right, then click a tile. A lantern string takes two clicks, one per end. Every piece already in the map carries a coloured handle you can grab with Select or Move, and Del removes it.' },
  { id: 'spawn', icon: '⚑', label: 'Set the spawn point' },
  { id: 'portal', icon: '🚪', label: 'Place a portal (click an existing one to remove it)' },
];
// Digit hotkeys (by KeyboardEvent.code), keyed once here so the dispatch in onKey
// below and the cheatsheet's <kbd> labels in helpHTML can never drift apart again —
// that drift is exactly what silently dropped Spawn's key when the Select/Move
// split prepended 'select' and bumped everything else off Digit0. 1-9/0 covers ten
// tools; Spawn is the 11th, so it extends onto Backquote (the key before 1) — Minus
// was already taken (scale-down, below) so it can't double as an 11th tool slot.
// The digit row is FULL at eleven tools, so Brick takes a mnemonic letter (B) instead — the
// first tool to do so, which is why the label mapping below now strips 'Key' as well as 'Digit'.
const TOOL_KEYS = { Backquote: 'spawn', Digit1: 'select', Digit2: 'move', Digit3: 'deck', Digit4: 'erase', Digit5: 'stair', Digit6: 'floor', Digit7: 'wall', Digit8: 'height', Digit9: 'prop', Digit0: 'entity', KeyB: 'brick', KeyP: 'poi' };
const TOOL_KEY_LABEL = Object.fromEntries(Object.entries(TOOL_KEYS).map(([code, id]) => [id, code === 'Backquote' ? '`' : code.replace('Digit', '').replace('Key', '')]));

// WP-E — the unified creation palette. Select/Move stay top-level (they manipulate,
// not create); every "add a new X" tool lives behind one ＋ Create button, grouped so
// "add a structure / object / terrain / marker / character" is one consistent flow.
// Pure UI reorg: each entry just activates the existing tool via setTool (no new op).
const TOOL_BY_ID = Object.fromEntries(TOOLS.map((t) => [t.id, t]));
const MANIP_TOOL_IDS = ['select', 'move'];
const CREATE_GROUPS = [
  { label: 'Structures', tools: ['deck', 'brick', 'stair', 'span', 'pathbridge', 'switchback', 'erase'] },
  { label: 'Objects', tools: ['prop', 'poi'] },
  { label: 'Terrain', tools: ['floor', 'wall', 'height', 'tiletype', 'ramp'] },
  { label: 'Markers', tools: ['spawn', 'portal'] },
  { label: 'Characters', tools: ['entity'], actions: [
    { id: 'newnpc', icon: '✨', label: 'New custom NPC…', title: 'Author a custom townsfolk NPC — name, title, look, and an idle greeting line (WP-F). Hang a quest on them from 📜 Quests and they become a quest-giver. Shops and banks stay code-DEFINED, but they can hold authored quests too.' },
  ] },
  // EDITOR E2E E12: a whole new map is the biggest thing you can create, and it was reachable only
  // as the last entry of the map dropdown.
  { label: 'Maps', tools: [], actions: [
    { id: 'newmap', icon: '🗺', label: 'New map…', title: 'Make a brand-new map from a template and start editing it. Link it to the world with a 🚪 portal.' },
  ] },
];
const CREATE_TOOL_IDS = new Set(CREATE_GROUPS.flatMap((g) => g.tools));

function buildChrome() {
  chrome = document.createElement('div');
  chrome.id = 'editor-ui';
  chrome.style.display = 'none';
  chrome.innerHTML = `
    <div id="ed-toolbar" class="panel">
      <span class="ed-title">🛠 LEVEL EDITOR</span>
      <select id="ed-zone" class="ed-select" title="Map you're editing — pick another, or create a new one"></select>
      <button class="ed-btn ed-mini" id="ed-newmap" title="New map: make a brand-new map and start editing it">＋</button>
      <button class="ed-btn ed-mini" id="ed-mapset" title="Map settings: rename or delete a map made with New map">⚙</button>
      <span class="ed-sep"></span>
      <span id="ed-tools"></span>
      <span class="ed-sep"></span>
      <select id="ed-layer" class="ed-select" title="Layer filter — what clicks &amp; marquees can grab"></select>
      <span id="ed-deckh" class="ed-deckh" title="Height that new platforms / surfaces are drawn at">
        <span class="ed-deckh-lbl">build&nbsp;↕</span>
        <button class="ed-btn ed-mini" id="ed-h-dn" title="Lower the build height">−</button>
        <input type="number" id="ed-h" class="ed-h ed-hin" value="3" step="0.75" min="0" max="60" title="Build height: type a value (it snaps to the 0.75 step) or use − / +">
        <button class="ed-btn ed-mini" id="ed-h-up" title="Raise the build height">+</button>
        <button class="ed-btn ed-mini" id="ed-stack" title="Stack: draw the platform as a new level over any platform already there (at least 2.75 above or below it, three levels at most). With the eraser, take away only the level at the build height.">⧉</button>
      </span>
      <span id="ed-rise" class="ed-deckh" title="Rise per step: the most a stair or path climbs from one cell to the next. A stair dragged too short for it is lengthened along the drag." style="display:none">
        <span class="ed-deckh-lbl">step&nbsp;↕</span>
        <button class="ed-btn ed-mini" id="ed-rise-dn" title="Gentler steps">−</button>
        <span id="ed-rise-v" class="ed-h">0.50</span>
        <button class="ed-btn ed-mini" id="ed-rise-up" title="Steeper steps (at most 0.75, the steepest a squirrel walks)">+</button>
      </span>
      <select id="ed-deckmat" class="ed-select" title="Material for new platforms / structures" style="display:none"></select>
      <span id="ed-brickctl" class="ed-deckh" title="Brick shape — drag to paint a run, Shift-drag for a line, Ctrl/⌘-drag to fill a rectangle" style="display:none">
        <select id="ed-brickshape" class="ed-select" title="Shape: block (one step) · slab (half a step) · ramp (a wedge that rises one step)"></select>
        <select id="ed-brickorient" class="ed-select" title="Which way the ramp RISES (R rotates it)" style="display:none"></select>
      </span>
      <select id="ed-floormat" class="ed-select" title="Floor material — the color/look the Floor tool paints" style="display:none"></select>
      <span id="ed-brush" class="ed-deckh" title="Terrain brush — paint/sculpt many tiles at once" style="display:none">
        <span class="ed-deckh-lbl">brush</span>
        <button class="ed-btn ed-mini" id="ed-br-dn" title="Smaller brush">−</button>
        <span id="ed-br" class="ed-h" title="Brush width in tiles">3</span>
        <button class="ed-btn ed-mini" id="ed-br-up" title="Bigger brush">+</button>
        <button class="ed-btn ed-mini" id="ed-fill" title="Bucket fill — flood the contiguous area (Floor/Wall)">🪣</button>
        <button class="ed-btn ed-mini" id="ed-hmode" title="Height mode: raise/lower · flatten to a level · smooth" style="display:none">⬍ raise</button>
      </span>
      <span id="ed-pathw" class="ed-deckh" title="Path bridge width — tiles across, perpendicular to the run" style="display:none">
        <span class="ed-deckh-lbl">width</span>
        <button class="ed-btn ed-mini" id="ed-pw-dn" title="Narrower walkway">−</button>
        <span id="ed-pw" class="ed-h">3</span>
        <button class="ed-btn ed-mini" id="ed-pw-up" title="Wider walkway">+</button>
      </span>
      <select id="ed-propkind" class="ed-select" title="Asset to place — props, primitives or set-pieces" style="display:none"></select>
      <input type="color" id="ed-propcolor" class="ed-color" title="Color for placed primitives" value="#b9b2a4" style="display:none">
      <select id="ed-entkind" class="ed-select" title="NPC / station / spawn anchor to place" style="display:none"></select>
      <select id="ed-poikind" class="ed-select" title="Village piece to place. Each one already in the map carries a handle you can grab with Select or Move." style="display:none"></select>
      <select id="ed-hutroof" class="ed-select" title="Roof shape for new huts" style="display:none"></select>
      <span id="ed-treectl" class="ed-deckh" title="The big oak to plant: its size, its height and how many crowns of branches it grows" style="display:none">
        <select id="ed-treesize" class="ed-select" title="Trunk size"><option value="oak">Oak, 3 by 3 trunk</option><option value="great">Great oak, 5 by 5 trunk</option></select>
        <select id="ed-treecrowns" class="ed-select" title="Branches at one height or two"><option value="2">two crowns</option><option value="1">one crown</option></select>
        <span class="ed-deckh-lbl">tall</span>
        <input type="number" id="ed-treeh" class="ed-h ed-hin" value="15" step="1" min="9" max="26" title="How tall the tree is drawn, ground to the top of the leaves (9 to 26 for an oak, 14 to 26 for a great oak). Its branches grow at about a quarter and a third of that, never above 10.">
      </span>
      <span class="ed-sep"></span>
      <button class="ed-btn" id="ed-undo" title="Undo (Ctrl+Z)">⟲</button>
      <button class="ed-btn" id="ed-redo" title="Redo (Ctrl+Shift+Z)">⟳</button>
      <span class="ed-sep"></span>
      <button class="ed-btn" id="ed-resetcam" title="Reset / centre the camera (fly: WASD · orbit: drag · zoom: wheel)">⌖ View</button>
      <button class="ed-btn" id="ed-devs" title="Grant editor (dev) access to another player by name">👑 Devs</button>
      <button class="ed-btn" id="ed-players" title="Players — who is online right now, and teleport beside any of them" style="display:none">👁 Players</button>
      <button class="ed-btn" id="ed-palette" title="Palette — add / rename / recolor custom floor &amp; structure materials (shared across every map)">🎨 Palette</button>
      <button class="ed-btn" id="ed-objects" title="Objects — save the selected primitives as a named, reusable object; stamp saved objects like any prop (shared across every map)">🧩 Objects</button>
      <button class="ed-btn" id="ed-items" title="Items — create custom weapons / armor / charms, override built-ins, and upload PNG flavor icons (shared across every map)">⚔️ Items</button>
      <button class="ed-btn" id="ed-quests" title="Quests — write new quests and edit ANY existing one: multi-page flavor text, goal, prerequisites, rewards, and which NPC (quest-giver, townsfolk, shopkeeper or banker) or the noticeboard gives it (shared across every map)">📜 Quests</button>
      <button class="ed-btn" id="ed-ai" title="In-app AI: describe an asset and the LLM designs it (needs an API key on the server)">🤖 AI</button>
      <button class="ed-btn" id="ed-aireq" title="Export a request to the coding agent — bundles your description + a screenshot + the selection into docs/requests/ for your agent to build">📤 Request</button>
      <button class="ed-btn" id="ed-stamps" title="Stamp library — save a copied selection (Cmd+C) by name and reuse it across sessions & zones">🏷 Stamps</button>
      <button class="ed-btn ed-go" id="ed-save" title="Save (Ctrl+S): goes live for everyone on this server right away, and is kept through restarts. ⬇ Export is only for committing the map to git.">💾 Save</button>
      <button class="ed-btn" id="ed-export" title="Download JSON to commit to git">⬇ Export</button>
      <button class="ed-btn" id="ed-help" title="Editor controls cheatsheet (? key)">?</button>
      <button class="ed-btn" id="ed-play" title="Exit editor and play">▶ Play</button>
    </div>
    <div id="ed-create-palette" class="panel" style="display:none"></div>
    <div id="ed-help-panel" class="panel" style="display:none"></div>
    <div id="ed-dialog" class="panel ed-dialog" style="display:none"></div>
    <div id="ed-inspector" class="panel" style="display:none">
      <div id="ed-insp-title">Selection</div>
      <div id="ed-insp-verbs"></div>
    </div>
    <div id="ed-tiletype-panel" class="panel" style="display:none">
      <div class="ed-tt-head">🌊 Tile Types</div>
      <select id="ed-tt-list" class="ed-select" title="Which type the brush paints (or add / erase)"></select>
      <div id="ed-tt-editor" class="ed-tt-editor">
        <label class="ed-tt-row"><span>name</span><input type="text" id="ed-tt-label" maxlength="40" class="ed-tt-input"></label>
        <label class="ed-tt-row"><span>color</span><input type="color" id="ed-tt-color" class="ed-color"></label>
        <label class="ed-tt-row ed-tt-check"><input type="checkbox" id="ed-tt-walk"><span>walkable (off = blocks like a wall)</span></label>
        <label class="ed-tt-row ed-tt-check"><input type="checkbox" id="ed-tt-climb"><span>climbable (a wall face squirrels can scale)</span></label>
        <label class="ed-tt-row" id="ed-tt-toprow" title="How high the climb goes, in world units. Leave it empty for auto, which reaches the tallest deck or branch next to the column. Set a number to stop the climb somewhere the level does not say."><span>climb&nbsp;top</span><input type="number" id="ed-tt-top" step="0.75" min="0" max="120" placeholder="auto" class="ed-tt-input ed-tt-num"></label>
        <label class="ed-tt-row" id="ed-tt-trunkrow" title="How tall the trunk is drawn over its foot, apart from how high the climb goes. Leave it empty to draw the trunk as tall as its climb. A climber leaves at every branch the trunk passes, so a tall trunk with a low branch is fine."><span>drawn&nbsp;height</span><input type="number" id="ed-tt-trunk" step="1" min="0" max="60" placeholder="its climb" class="ed-tt-input ed-tt-num"></label>
        <label class="ed-tt-row"><span>rise&nbsp;↕</span><input type="number" id="ed-tt-delta" step="0.25" min="-2" max="2" class="ed-tt-input ed-tt-num"></label>
        <label class="ed-tt-row" title="Damage per second while a squirrel stands on this tile (0 = harmless). Capped so a carpet is escapable, never instakill."><span>damage&nbsp;/s</span><input type="number" id="ed-tt-damage" step="1" min="0" max="25" class="ed-tt-input ed-tt-num"></label>
        <label class="ed-tt-row" title="Move-speed multiplier on this tile (1 = normal, 0.5 = half speed). Below 1 slows; a stale client can't rubber-band after the protocol bump."><span>slow&nbsp;×</span><input type="number" id="ed-tt-slow" step="0.1" min="0.1" max="1" class="ed-tt-input ed-tt-num"></label>
      </div>
      <div class="ed-tt-hint">Brush the selected type onto the map. “— erase” paints back to plain floor.</div>
    </div>
    <div id="ed-status" class="panel">
      <span id="ed-cursor">tile —</span>
      <button id="ed-reach" class="ed-reach ok" title="Zone check. Click for the list of what is unreachable or stranded.">● beatable</button>
      <span id="ed-size" class="ed-size normal" title="Serialized zone size vs the save limit.">💾 —</span>
      <span class="ed-hint">Move = drag an asset, or click a bare tile to send the selection there · Shift / Ctrl toggle · drag empty = marquee · WASD fly · drag orbit · wheel zoom</span>
    </div>`;
  document.body.appendChild(chrome);
  els.tools = chrome.querySelector('#ed-tools');
  els.cursor = chrome.querySelector('#ed-cursor');
  els.reach = chrome.querySelector('#ed-reach');
  els.reach.addEventListener('click', openAuditDialog); // the ribbon is the way IN to the audit, not just a verdict
  els.size = chrome.querySelector('#ed-size');
  els.h = chrome.querySelector('#ed-h');
  // EDITOR E2E F19: the build height can be typed (12 was nine clicks from 3); it still snaps to the step.
  els.h.addEventListener('change', () => { const v = Number(els.h.value); setDeckHeight(Number.isFinite(v) ? v : state.deckHeight); });
  els.deckh = chrome.querySelector('#ed-deckh');
  els.deckmat = chrome.querySelector('#ed-deckmat');
  els.deckmat.addEventListener('change', () => { state.deckStyle = Number(els.deckmat.value); });
  els.floormat = chrome.querySelector('#ed-floormat');
  els.floormat.addEventListener('change', () => { state.floorStyle = Number(els.floormat.value); });
  // BRICK SHAPE + ORIENTATION. The orientation picker only exists for the one shape that has
  // one, so the toolbar never offers a control that does nothing (see shared/bricks.js on why
  // orientation is render + authoring only).
  els.brickctl = chrome.querySelector('#ed-brickctl');
  els.brickshape = chrome.querySelector('#ed-brickshape');
  els.brickorient = chrome.querySelector('#ed-brickorient');
  els.brickshape.innerHTML = [
    ['b', '🧱 block (1 step)'], ['s', '▬ slab (½ step)'], ['r', '◺ ramp (a wedge)'],
  ].map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  els.brickorient.innerHTML = [['n', '↑ rises N'], ['e', '→ rises E'], ['s', '↓ rises S'], ['w', '← rises W']]
    .map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  els.brickshape.addEventListener('change', () => { setBrickShape(els.brickshape.value); });
  els.brickorient.addEventListener('change', () => { state.brickOrient = els.brickorient.value; brickGhostKey = ''; updateBrickGhost(); });
  refreshPalettePickers(); // populate both material <select>s from the (built-in + custom) tables
  els.pathw = chrome.querySelector('#ed-pathw');
  els.rise = chrome.querySelector('#ed-rise');
  els.riseV = chrome.querySelector('#ed-rise-v');
  els.pw = chrome.querySelector('#ed-pw');
  els.brush = chrome.querySelector('#ed-brush');
  els.br = chrome.querySelector('#ed-br');
  els.fill = chrome.querySelector('#ed-fill');
  els.hmode = chrome.querySelector('#ed-hmode');
  els.zone = chrome.querySelector('#ed-zone');
  els.zone.addEventListener('change', onZonePick);
  populateZonePicker();
  els.layer = chrome.querySelector('#ed-layer');
  els.palette = chrome.querySelector('#ed-create-palette');
  els.help = chrome.querySelector('#ed-help-panel');
  els.dialog = chrome.querySelector('#ed-dialog');
  els.inspector = chrome.querySelector('#ed-inspector');
  els.inspTitle = chrome.querySelector('#ed-insp-title');
  els.inspVerbs = chrome.querySelector('#ed-insp-verbs');
  els.ttPanel = chrome.querySelector('#ed-tiletype-panel');
  els.ttList = chrome.querySelector('#ed-tt-list');
  els.ttEditor = chrome.querySelector('#ed-tt-editor');
  els.ttLabel = chrome.querySelector('#ed-tt-label');
  els.ttColor = chrome.querySelector('#ed-tt-color');
  els.ttWalk = chrome.querySelector('#ed-tt-walk');
  els.ttClimb = chrome.querySelector('#ed-tt-climb');
  els.ttDelta = chrome.querySelector('#ed-tt-delta');
  els.ttTop = chrome.querySelector('#ed-tt-top');
  els.ttTopRow = chrome.querySelector('#ed-tt-toprow');
  els.ttTrunk = chrome.querySelector('#ed-tt-trunk');
  els.ttTrunkRow = chrome.querySelector('#ed-tt-trunkrow');
  if (els.ttTrunk) els.ttTrunk.addEventListener('change', () => editSelectedTileType({ trunkH: els.ttTrunk.value === '' ? null : Number(els.ttTrunk.value) }));
  els.ttDamage = chrome.querySelector('#ed-tt-damage');
  els.ttSlow = chrome.querySelector('#ed-tt-slow');
  els.ttList.addEventListener('change', onTileTypePick);
  els.ttLabel.addEventListener('change', () => editSelectedTileType({ label: els.ttLabel.value }));
  els.ttColor.addEventListener('input', () => editSelectedTileType({ hex: parseInt(els.ttColor.value.slice(1), 16) }));
  els.ttWalk.addEventListener('change', () => editSelectedTileType({ walkable: els.ttWalk.checked }));
  els.ttClimb.addEventListener('change', () => editSelectedTileType({ climbable: els.ttClimb.checked, ...(els.ttClimb.checked ? {} : { climbTop: null }) }));
  // An EMPTY field clears climbTop back to auto (updateTileType deletes the key on a non-finite
  // value), so the sparse contract holds: a type the author never pinned is byte-identical to
  // one from before the field was editable at all.
  els.ttTop.addEventListener('change', () => editSelectedTileType({ climbTop: els.ttTop.value === '' ? null : Number(els.ttTop.value) }));
  els.ttDelta.addEventListener('change', () => editSelectedTileType({ heightDelta: Number(els.ttDelta.value) || 0 }));
  // WP-C — tile gameplay flags. Both clamp/sparse in updateTileType (0 dmg / 1× speed → the field
  // is deleted, keeping the sparse serialization contract), so a value that reads as "none" here
  // leaves the type byte-identical to a never-hazardous one.
  els.ttDamage.addEventListener('change', () => editSelectedTileType({ damage: Number(els.ttDamage.value) || 0 }));
  els.ttSlow.addEventListener('change', () => editSelectedTileType({ slowMult: Number(els.ttSlow.value) || 1 }));
  for (const l of LAYERS) { const o = document.createElement('option'); o.value = l.id; o.textContent = l.label; els.layer.appendChild(o); }
  els.layer.addEventListener('change', () => { state.layer = els.layer.value; updateStatus(); });
  els.propkind = chrome.querySelector('#ed-propkind');
  els.propcolor = chrome.querySelector('#ed-propcolor');
  const optGroup = (label, pairs) => { const og = document.createElement('optgroup'); og.label = label; for (const [val, txt] of pairs) { const o = document.createElement('option'); o.value = val; o.textContent = txt; og.appendChild(o); } els.propkind.appendChild(og); };
  optGroup('Props', PROP_KINDS.filter((k) => PROP_CATALOG[k].category === 'decor').map((k) => ['prop:' + k, PROP_CATALOG[k].label]));
  optGroup('Primitives (draw custom)', PROP_KINDS.filter((k) => PROP_CATALOG[k].category === 'primitive').map((k) => ['prop:' + k, PROP_CATALOG[k].label]));
  optGroup('Set-pieces', Object.entries(DECOR_PLACEABLE).map(([t, def]) => ['decor:' + t, def.label]));
  // WP-3: a dedicated optgroup the custom-object store fills/refills (refreshAssetPickers). Kept as
  // a stable node so a live `assetsupdated` can repopulate it without rebuilding the whole select.
  els.propobjGroup = document.createElement('optgroup');
  els.propobjGroup.label = 'Custom objects';
  els.propkind.appendChild(els.propobjGroup);
  refreshAssetPickers();
  els.propkind.value = state.placeKind;
  els.propkind.addEventListener('change', () => { state.placeKind = els.propkind.value; updatePaletteUI(); });
  els.propcolor.addEventListener('input', () => { state.propColor = els.propcolor.value; });
  els.entkind = chrome.querySelector('#ed-entkind');
  ENTITY_KINDS.forEach((e, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = e.label; els.entkind.appendChild(o); });
  els.entkind.addEventListener('change', () => { state.entityIdx = Number(els.entkind.value); });
  els.poikind = chrome.querySelector('#ed-poikind');
  for (const p of POI_PLACEABLE) { const o = document.createElement('option'); o.value = p.id; o.textContent = p.label; o.title = p.hint; els.poikind.appendChild(o); }
  els.poikind.value = state.poiKind;
  els.poikind.addEventListener('change', () => { state.poiKind = els.poikind.value; state.lanternA = null; updatePaletteUI(); updateStatus(); });
  els.treectl = chrome.querySelector('#ed-treectl');
  {
    const sz = chrome.querySelector('#ed-treesize'), cr = chrome.querySelector('#ed-treecrowns'), th = chrome.querySelector('#ed-treeh');
    const syncH = () => { th.value = String(Number.isFinite(state.treeH) ? state.treeH : CANOPY_TREE_SIZES[state.treeSize].h); };
    sz.value = state.treeSize; cr.value = String(state.treeCrowns); syncH();
    sz.addEventListener('change', () => { state.treeSize = sz.value === 'great' ? 'great' : 'oak'; state.treeH = null; syncH(); });
    cr.addEventListener('change', () => { state.treeCrowns = cr.value === '1' ? 1 : 2; });
    th.addEventListener('change', () => { const v = Math.round(Number(th.value)); state.treeH = Number.isFinite(v) ? Math.max(CANOPY_TREE_SIZES[state.treeSize].hMin, Math.min(CANOPY_TREE_H_MAX, v)) : null; syncH(); });
    // A typed height counts the moment it is typed: a field commits `change` only when it loses focus,
    // and the click that plants the tree lands on the map BEFORE the field has lost it, so the tree
    // came out at the old height. (Found planting The Gnarled Oaks by hand.) Out-of-range values wait
    // for `change` to clamp them.
    th.addEventListener('input', () => { const v = Math.round(Number(th.value)); if (Number.isFinite(v) && v >= CANOPY_TREE_SIZES[state.treeSize].hMin && v <= CANOPY_TREE_H_MAX) state.treeH = v; });
  }
  els.hutroof = chrome.querySelector('#ed-hutroof');
  for (const r of HUT_ROOFS) { const o = document.createElement('option'); o.value = r; o.textContent = { pitched: '⌂ pitched roof', domed: '◠ domed roof', flat: '▭ flat roof' }[r] || r; els.hutroof.appendChild(o); }
  els.hutroof.value = state.hutRoof;
  els.hutroof.addEventListener('change', () => { state.hutRoof = els.hutroof.value; });
  for (const id of MANIP_TOOL_IDS) {
    const t = TOOL_BY_ID[id];
    const b = document.createElement('button');
    b.className = 'ed-btn ed-tool';
    b.dataset.tool = t.id;
    b.textContent = t.icon;
    b.title = t.label;
    b.addEventListener('click', () => setTool(t.id));
    els.tools.appendChild(b);
  }
  els.create = document.createElement('button');
  els.create.className = 'ed-btn ed-create-btn';
  els.create.id = 'ed-create';
  els.create.textContent = '＋ Create';
  els.create.title = 'Create — add a structure, object, terrain, marker, or character (grouped in one palette)';
  els.create.addEventListener('click', toggleCreatePalette);
  els.tools.appendChild(els.create);
  buildCreatePalette();
  const on = (id, fn) => chrome.querySelector('#' + id).addEventListener('click', fn);
  on('ed-rise-dn', () => setRise(state.rise - 0.05));
  on('ed-rise-up', () => setRise(state.rise + 0.05));
  on('ed-h-dn', () => setDeckHeight(state.deckHeight - 0.75));
  on('ed-h-up', () => setDeckHeight(state.deckHeight + 0.75));
  on('ed-stack', () => {
    state.stack = !state.stack;
    const b = chrome.querySelector('#ed-stack'); if (b) { b.style.background = state.stack ? 'rgba(116, 175, 76, 0.8)' : ''; b.style.color = state.stack ? '#fff' : ''; }
    ctx.toast(state.stack ? '⧉ Stack on: platforms go in as a new level over what is there; the eraser takes only the level at the build height.' : '⧉ Stack off: platforms replace what is there.');
  });
  on('ed-pw-dn', () => setPathWidth(state.pathWidth - 1));
  on('ed-pw-up', () => setPathWidth(state.pathWidth + 1));
  on('ed-br-dn', () => setBrush(state.brushSize - 1));
  on('ed-br-up', () => setBrush(state.brushSize + 1));
  on('ed-fill', () => { state.fill = !state.fill; els.fill.classList.toggle('on', state.fill); });
  on('ed-hmode', cycleHeightMode);
  on('ed-undo', undo);
  on('ed-redo', redo);
  on('ed-resetcam', () => { if (ctx.resetCamera) ctx.resetCamera(); });
  on('ed-devs', openGrantDevDialog);
  on('ed-players', openWhoOnlineDialog); // TP-1 P2
  on('ed-palette', openPaletteDialog);
  on('ed-objects', openObjectsDialog);
  on('ed-items', openItemsDialog);
  on('ed-quests', openQuestsDialog); // P12-1
  on('ed-ai', () => aiGen());
  on('ed-aireq', () => aiRequest(false));
  on('ed-stamps', openStampsDialog);
  on('ed-save', () => doSave('save'));
  on('ed-export', () => doSave('export'));
  on('ed-help', toggleHelp);
  on('ed-newmap', openNewMapDialog);       // EDITOR E2E F5: New map beside the picker, not only at its bottom
  on('ed-mapset', openMapSettingsDialog);  // EDITOR E2E F3: rename / delete an editor-made map
  on('ed-play', () => requestExit());
  attachTips(chrome);
  setTool('select');
}

// Build the grouped ＋ Create palette (Structures · Objects · Terrain · Markers ·
// Characters). Each cell just activates the underlying tool via setTool — the tool's
// existing contextual controls (build height, material, prop/entity dropdowns) still
// appear in the toolbar exactly as before.
function buildCreatePalette() {
  if (!els.palette) return;
  els.palette.innerHTML = '';
  const grid = document.createElement('div');
  grid.className = 'ed-create-grid';
  for (const g of CREATE_GROUPS) {
    const col = document.createElement('div');
    col.className = 'ed-create-col';
    const h = document.createElement('h4'); h.textContent = g.label; col.appendChild(h);
    for (const id of g.tools) {
      const t = TOOL_BY_ID[id];
      const b = document.createElement('button');
      b.className = 'ed-btn ed-tool ed-create-item';
      b.dataset.tool = id;
      b.innerHTML = `<span class="ed-ci-ic">${t.icon}</span><span class="ed-ci-lbl">${shortLabel(t)}</span>`;
      b.title = t.label + (TOOL_KEY_LABEL[id] ? ` (${TOOL_KEY_LABEL[id]})` : '');
      // EDITOR E2E M2: picking a tool puts the palette away. It used to stay open "so you can keep
      // placing", but it covers most of the map, so the next click meant for the map picked a
      // different tool instead (Tile Types → a click to paint bark armed Path bridge). The tool
      // stays armed; ＋ Create or a number key switches again.
      b.addEventListener('click', () => { setTool(id); closeCreatePalette(); });
      col.appendChild(b);
    }
    // Action items (WP-F: "New custom NPC…") — open a dialog rather than arm a tool.
    for (const a of g.actions || []) {
      const b = document.createElement('button');
      b.className = 'ed-btn ed-create-item ed-create-action';
      b.dataset.action = a.id;
      b.innerHTML = `<span class="ed-ci-ic">${a.icon}</span><span class="ed-ci-lbl">${a.label}</span>`;
      b.title = a.title || a.label;
      b.addEventListener('click', () => { closeCreatePalette(); runCreateAction(a.id); });
      col.appendChild(b);
    }
    grid.appendChild(col);
  }
  els.palette.appendChild(grid);
}
function runCreateAction(id) {
  if (id === 'newnpc') openNewNpcDialog();
  if (id === 'newmap') openNewMapDialog();
}
// Reflect the active tool across every tool button (toolbar + palette) and light up
// the ＋ Create button whenever a creation tool is the active one.
function highlightTools(id) {
  for (const b of chrome.querySelectorAll('[data-tool]')) b.classList.toggle('on', b.dataset.tool === id);
  if (els.create) els.create.classList.toggle('on', CREATE_TOOL_IDS.has(id));
}
function createPaletteOpen() { return !!(els.palette && els.palette.style.display === 'block'); }
function openCreatePalette() { if (els.palette) { els.palette.style.display = 'block'; if (els.create) els.create.classList.add('open'); } }
function closeCreatePalette() { if (els.palette) { els.palette.style.display = 'none'; if (els.create) els.create.classList.remove('open'); } }
function toggleCreatePalette() { createPaletteOpen() ? closeCreatePalette() : openCreatePalette(); }

// The context inspector — verbs that apply to the current selection (replaces the
// old per-deck toolbar buttons; Unity/Godot-style selection-driven manipulation).
// Fix the right-rail overlap: #ed-inspector and #ed-tiletype-panel both anchor top-right, so
// when a selection is live AND the Tile-Type tool is armed they stack on the same coordinates.
// Dock the tile-type panel just BELOW the inspector when both show; otherwise it sits at the top.
function positionRightRail() {
  if (!els.ttPanel) return;
  const inspShown = els.inspector && els.inspector.style.display !== 'none';
  const ttShown = els.ttPanel.style.display !== 'none';
  if (inspShown && ttShown) {
    const r = els.inspector.getBoundingClientRect();
    els.ttPanel.style.top = (r.bottom + 8) + 'px';
  } else {
    els.ttPanel.style.top = '64px';
  }
}
function renderInspector() {
  if (!els.inspector) return;
  if (!state.sel.length) { els.inspector.style.display = 'none'; positionRightRail(); return; }
  els.inspector.style.display = 'block';
  els.inspTitle.textContent = '▸ ' + selSummary();
  els.inspVerbs.innerHTML = '';
  const verb = (label, title, fn) => { const b = document.createElement('button'); b.className = 'ed-btn'; b.textContent = label; b.title = title; b.dataset.tip = title; b.addEventListener('mouseenter', () => showTip(b)); b.addEventListener('mouseleave', hideTip); b.addEventListener('click', () => { hideTip(); fn(); }); els.inspVerbs.appendChild(b); };
  // Only the verbs that actually apply to the selected kind are shown; where an action is
  // intentionally blocked (a live enemy or the spawn point can't be deleted), a short "why"
  // note stands in for the missing button so the affordance isn't just silently absent.
  const single = state.sel.length === 1 ? state.sel[0] : null;
  const isSpawnMarker = !!single && single.kind === 'marker' && single.mt === 'spawn';
  const isLiveEnemy = !!single && single.kind === 'mobenemy';
  const note = (txt) => { const n = document.createElement('div'); n.className = 'ed-insp-note'; n.textContent = txt; els.inspVerbs.appendChild(n); };
  // A one-liner for spawn selections so the "move authors it" model reads at a glance.
  if (single && (single.kind === 'mob' || single.kind === 'mobenemy')) {
    note(isLiveEnemy
      ? 'Live enemy (random spawn) — drag it or click a tile to author its spawn point here.'
      : 'Spawn anchor — drag or click a tile to move it; Del returns this slot to the random population.');
  }
  // PARITY — a door is more than "which map". elev, toTile, toElev and the three gate flags are
  // what separate the Drey's "Up into the Oak" (an L2 door that lands on a named tile) from a
  // plain ground door, and the portal dialog asks for none of them. They are editable HERE, on a
  // door that already exists, which needs no wire change: the fields ride the whole-dungeon
  // savezone payload. (CREATING a two-way door with them still goes through the server's
  // linkportal, which is why that half is written up as a follow-up.)
  if (single && single.kind === 'marker' && single.mt === 'exit') {
    const ex = exitAt(ctx.getDungeon(), single.tx, single.ty);
    if (ex) {
      const gates = [ex.sealed ? 'sealed' : null, ex.bossGate ? 'boss gate' : null, ex.flagGate ? `needs ${ex.flagGate}` : null].filter(Boolean);
      note(`Door to ${ex.to}${ex.label ? ` (${ex.label})` : ''}${ex.elev != null ? ` at height ${ex.elev}` : ''}${ex.toTile ? `, arriving at (${ex.toTile.tx}, ${ex.toTile.ty})` : ''}${gates.length ? `. Gates: ${gates.join(', ')}` : ''}`);
      verb('🚪 door settings…', 'Height, where it lands in the other map, and the three gates that can refuse it', () => openExitDialog(single.tx, single.ty));
    }
  }
  if (single && single.kind === 'loot') note('Loot anchor — drag or click a tile to move it; Del removes it.');
  // PARITY — a village POI's own verbs. A hut has a footprint and a roof; a lantern end has a
  // height and nothing else. Both are moved and deleted through the ordinary Move / Del path,
  // so only the kind-specific shape controls live here.
  if (single && single.kind === 'poi') {
    const d = ctx.getDungeon();
    const h = selToPoiHandle(single);
    if (h && h.kind === 'hut') {
      const rec = ((d.pois && d.pois.huts) || [])[h.i] || {};
      note(`Hut ${h.i}: ${rec.w || 2} wide, lying ${rec.axis === 'z' ? 'north to south' : 'east to west'}, ${rec.roof || 'pitched'} roof. Drag or click a tile to move it.`);
      verb('↔ wider', 'Add a tile to the hut\u2019s footprint', () => editHut(h.i, { w: (rec.w || 2) + 1 }));
      verb('↔ narrower', 'Take a tile off the hut\u2019s footprint', () => editHut(h.i, { w: (rec.w || 2) - 1 }));
      verb('⟲ turn', 'Lie the hut the other way across its platform', () => editHut(h.i, { axis: rec.axis === 'z' ? 'x' : 'z' }));
      verb('⌂ roof', 'Cycle the roof shape (pitched, domed, flat)', () => editHut(h.i, { roof: HUT_ROOFS[(HUT_ROOFS.indexOf(rec.roof || 'pitched') + 1) % HUT_ROOFS.length] }));
    } else if (h && h.kind === 'tree') {
      const rec = ((d.pois && d.pois.canopyTrees) || [])[h.i] || {};
      const size = rec.size || (rec.r > 2 ? 'great' : 'oak');
      const S = CANOPY_TREE_SIZES[size] || CANOPY_TREE_SIZES.oak;
      const hs = [...new Set((rec.limbs || []).map((l) => l[5]))].sort((a, b) => a - b);
      note(`${S.label} (${S.trunk} trunk), ${rec.h} tall. ${(rec.limbs || []).length} branches at ${hs.join(' and ')}; the bark climbs to ${rec.climbTop}. Drag or click a tile to move it; its bark and branches move with it.`);
      verb('⬆ taller', 'One unit taller: the crown and its branches rise with it', () => editTree(h.i, { h: Math.min(CANOPY_TREE_H_MAX, (rec.h || S.h) + 1) }));
      verb('⬇ shorter', 'One unit shorter', () => editTree(h.i, { h: Math.max(S.hMin, (rec.h || S.h) - 1) }));
      verb(size === 'great' ? '🌳 make it an oak' : '🌳 make it a great oak', 'Switch between the oak (3 by 3 trunk) and the great oak (5 by 5)', () => editTree(h.i, { size: size === 'great' ? 'oak' : 'great', h: size === 'great' ? CANOPY_TREE_SIZES.oak.h : CANOPY_TREE_SIZES.great.h }));
      verb(rec.crowns === 1 ? '🌿 two crowns' : '🌿 one crown', 'Branches at one height, or at two (a low pair and a high pair)', () => editTree(h.i, { crowns: rec.crowns === 1 ? 2 : 1 }));
    } else if (h && h.kind === 'lantern') {
      note(`Lantern string ${h.i}, end ${String(h.end).toUpperCase()} at height ${(h.h || 0).toFixed(2)}. Drag or click a tile to move this end; the other end stays put.`);
      verb('⬆ higher', 'Raise this end of the string (E / PgUp)', () => nudgeLantern(h, 0.75));
      verb('⬇ lower', 'Lower this end of the string (Q / PgDn)', () => nudgeLantern(h, -0.75));
    } else if (h && h.kind === 'area') {
      const rec = h.r;
      note(`Area anchor "${h.path}", radius ${rec == null ? '?' : rec}. It is a footprint the art is drawn on, not a place to stand.`);
      verb('＋ bigger', 'Widen the anchor\u2019s radius', () => resizePoiArea(h, 0.5));
      verb('－ smaller', 'Narrow the anchor\u2019s radius', () => resizePoiArea(h, -0.5));
    } else if (h) {
      note(`${poiLabel(h)}. Drag or click a tile to move it; Del removes it.`);
    }
  }
  // Vertical nudge applies to any raiseable member (platform · tile · prop) — one unit (WP-C).
  if (state.sel.some((it) => it.kind === 'struct' || it.kind === 'tile' || it.kind === 'prop')) {
    verb('⬆ raise', 'Raise the whole selection a step (E / PgUp)', () => nudgeSelection(0.75));
    verb('⬇ lower', 'Lower the whole selection a step (Q / PgDn)', () => nudgeSelection(-0.75));
  }
  if (hasKind('struct')) {
    verb('↔ wider', 'Grow the platform one tile wider (east edge)', () => resizeSelection('e', true));
    verb('↔ narrower', 'Shrink the platform one tile (east edge)', () => resizeSelection('e', false));
    verb('↕ longer', 'Grow the platform one tile deeper (south edge)', () => resizeSelection('s', true));
    verb('↕ shorter', 'Shrink the platform one tile (south edge)', () => resizeSelection('s', false));
    verb('🎨 material…', 'Pick the surface material by name (plank, stone, dirt, grate, rope, pale). The current one is marked.', openMaterialDialog);
    verb('🎨 next', 'Step to the next surface material without opening the list', cycleMaterial);
    verb('⤓ tier', 'Clone this platform one tier lower + east, joined by a stair (build a descending cave / terrace)', tierSelection);
  }
  // BRICKS. The verbs a brick actually has: it cannot be nudged to an arbitrary height (the
  // grounded rule pins it to the lattice), so "raise" means ADD A COURSE to its column, and
  // retyping is a first-class edit rather than delete-and-replace.
  if (hasKind('brick')) {
    const d = ctx.getDungeon();
    const rec = single && single.kind === 'brick' ? brickAt(d, single.i, single.k) : null;
    if (rec) note(brickLabel(d, single));
    verb('⬆ raise column', 'Add a course on top of every selected brick\'s column (E / PgUp / ])', () => raiseBrickColumns(1));
    verb('⬇ lower column', 'Take the top course off every selected brick\'s column (Q / PgDn / [)', () => raiseBrickColumns(-1));
    for (const [s, label] of Object.entries(SHAPE_LABEL)) {
      verb(label, `Retype the selection to a ${label.replace(/^\S+\s/, '')} — refused where the shape would not fit`, () => { setBrickShape(s); retypeSelectedBricks({ s, o: state.brickOrient }); });
    }
    verb('⟲ rotate ramp', 'Turn the selected ramps a quarter (R) — orientation is which way the slope rises', () => { rotateBrickOrient(); retypeSelectedBricks({ o: state.brickOrient }); });
    verb('🎨 material', 'Cycle the brick material (plank · stone · dirt · grate · rope · pale)', () => {
      const cur = rec ? rec.m : state.deckStyle;
      const next = (cur + 1) % STRUCT_MATERIALS.length;
      retypeSelectedBricks({ m: next });
      ctx.toast('Material → ' + STRUCT_MATERIALS[next].label);
    });
  }
  // Rotate applies to any oriented member (prop · set-piece · NPC/station facing); scale is prop-only.
  if (state.sel.some((it) => ROTATABLE.has(it.kind))) verb('⟲ rotate', 'Rotate the selection (R): props, set-pieces, and NPC/station facing', () => rotateSelection(Math.PI / 8));
  if (hasKind('prop')) { verb('＋ bigger', 'Scale up (+)', () => scaleSelection(1.15)); verb('－ smaller', 'Scale down (-)', () => scaleSelection(1 / 1.15)); }
  if (single && (single.kind === 'prop' || single.kind === 'decor')) verb('✨ improve', 'Send this asset to the coding agent to redesign it', () => aiRequest(true));
  // Delete — hidden only when the WHOLE selection is intentionally undeletable (the spawn point,
  // or a live/random enemy), with a note saying why in its place.
  if (isSpawnMarker) note('The spawn point can’t be deleted — every map needs one. Move it instead.');
  else if (isLiveEnemy) note('A live/random enemy has no authored record to delete — drag it to author a spawn, or leave it random.');
  else verb('🗑 delete', 'Delete the selection (Del)', deleteSelection);
  verb('✕ clear', 'Clear the selection (Esc)', () => { state.sel = []; refreshSel(); updateStatus(); });
  positionRightRail();
}

let tipEl = null;
function showTip(el) {
  if (!tipEl || !el.dataset.tip) return;
  tipEl.textContent = el.dataset.tip;
  tipEl.style.display = 'block';
  const r = el.getBoundingClientRect();
  const w = tipEl.offsetWidth;
  tipEl.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, r.left + r.width / 2 - w / 2)) + 'px';
  tipEl.style.top = (r.bottom + 7) + 'px';
}
function hideTip() { if (tipEl) tipEl.style.display = 'none'; }
function attachTips(root) {
  if (!tipEl) { tipEl = document.createElement('div'); tipEl.id = 'ed-tip'; tipEl.style.display = 'none'; document.body.appendChild(tipEl); }
  for (const el of root.querySelectorAll('[title]')) {
    el.dataset.tip = el.getAttribute('title');
    el.removeAttribute('title');
    el.addEventListener('mouseenter', () => showTip(el));
    el.addEventListener('mouseleave', hideTip);
    el.addEventListener('click', hideTip);
  }
}

// --- controls cheatsheet (the editor is dense; this makes it learnable) -----
// EDITOR E2E E13: cut at the first "—", "(" OR sentence end. The Height tool's label has none of
// the first two, so its ＋ Create entry and help row were its whole 70-word tooltip.
const shortLabel = (t) => t.label.split(/[—(]|\. /)[0].trim();
function helpHTML() {
  const tools = TOOLS.map((t) => `<div><b>${t.icon}</b> ${shortLabel(t)}${TOOL_KEY_LABEL[t.id] ? ` <kbd>${TOOL_KEY_LABEL[t.id]}</kbd>` : ''}</div>`).join('');
  return `<div class="ed-help-grid">
    <div><h4>Tools (number keys)</h4><div style="opacity:.7;margin-bottom:4px">Select · Move on the bar; the rest live under <b>＋ Create</b> (grouped) — number keys still work</div>${tools}</div>
    <div><h4>Move / select</h4>
      <div>click — grab the top asset</div>
      <div>click again — cycle down the stack</div>
      <div>double-click — whole deck / group</div>
      <div>Alt-click — the bare tile underneath</div>
      <div>drag a selection — move it</div>
      <div>click a bare tile — send selection there</div>
      <div>click a live enemy — author its spawn</div>
      <div>drag empty — marquee (lights up live)</div>
      <div><kbd>Shift</kbd> / <kbd>Ctrl/⌘</kbd> toggle a member</div>
      <div><kbd>Ctrl/⌘+A</kbd> select all in layer</div>
    </div>
    <div><h4>Keys</h4>
      <div><kbd>Del</kbd> delete · <kbd>R</kbd> rotate</div>
      <div><kbd>Q</kbd> <kbd>E</kbd> lower / raise selection</div>
      <div><kbd>[</kbd> <kbd>]</kbd> lower / raise (alias)</div>
      <div>Alt-drag a move = float (keep height)</div>
      <div><kbd>+</kbd> <kbd>−</kbd> scale a prop</div>
      <div><kbd>Ctrl+Z</kbd> / <kbd>Y</kbd> undo / redo</div>
      <div><kbd>Ctrl+C</kbd> / <kbd>V</kbd> copy / paste</div>
      <div><kbd>Ctrl+S</kbd> save the zone</div>
      <div><kbd>?</kbd> this panel</div>
      <div><kbd>Esc</kbd> clear · close (▶ Play leaves)</div>
    </div>
    <div><h4>Terrain &amp; build</h4>
      <div>Floor / Wall / Height: brush, drag to paint</div>
      <div>🪣 fill: flood the contiguous area</div>
      <div>▦ Deck: drag a rectangle</div>
      <div>🪜 Stair / 🌉 Span: drag low to high</div>
      <div>🌿 Path bridge: click waypoints, Enter builds</div>
      <div>&nbsp;&nbsp;width →, E/Q build height (slope), Esc cancels</div>
      <div>pick a material before drawing</div>
      <div>⬍ Height on a PLATFORM cell moves the platform,</div>
      <div>&nbsp;&nbsp;so a sloped bridge is drawn cell by cell</div>
      <div>🌊 Tile Types: climbable bark, and climb top</div>
      <div>&nbsp;&nbsp;(empty = auto, a number pins where a climb ends)</div>
    </div>
    <div><h4>Village pieces <kbd>P</kbd></h4>
      <div>🛖 huts, 🏮 lantern strings, 🌲 grove trees,</div>
      <div>🛒 stalls, 🪑 benches, ⛲ well, 🌳 tree anchors</div>
      <div>pick one on the right, then click a tile</div>
      <div>🏮 takes two clicks, one per end</div>
      <div>every piece already placed has a coloured handle:</div>
      <div>&nbsp;&nbsp;grab it with Select or Move, <kbd>Del</kbd> removes it</div>
      <div><kbd>Q</kbd> <kbd>E</kbd> raise / lower a selected lantern end</div>
      <div>a selected hut can be widened, turned and re-roofed</div>
      <div>the layer filter hides every handle at once</div>
    </div>
    <div><h4>Before you save</h4>
      <div>● / ▲ ribbon: click it for the zone check</div>
      <div>it names every stranded exit, marker and piece</div>
      <div>and every platform cell nobody can step onto</div>
      <div>💾 size meter: how close the zone is to the cap</div>
      <div>🚪 select a door for its settings: height,</div>
      <div>&nbsp;&nbsp;where it lands, and the three gates</div>
    </div>
    <div><h4>Camera</h4>
      <div><kbd>WASD</kbd> fly · drag — orbit</div>
      <div>wheel — zoom · ⌖ View — recenter</div>
    </div>
    <div><h4>Maps</h4>
      <div>🗺 picker — switch / ＋ new map</div>
      <div>👑 Devs — grant editor access</div>
      <div>💾 Save: live for everyone on this server</div>
      <div>&nbsp;&nbsp;at once, kept through restarts</div>
      <div>⬇ Export: the file, to commit to git</div>
      <div>🤖 AI / 📤 Request — design assets</div>
    </div>
  </div>`;
}
function toggleHelp() {
  if (!els.help) return;
  const open = els.help.style.display === 'block';
  if (!open) els.help.innerHTML = helpHTML();
  els.help.style.display = open ? 'none' : 'block';
}

// --- map picker + dev grants ------------------------------------------------
function populateZonePicker() {
  if (!els.zone) return;
  els.zone.innerHTML = '';
  for (const z of state.zones) { const o = document.createElement('option'); o.value = z.id; o.textContent = '🗺 ' + (z.name || z.id); els.zone.appendChild(o); }
  const nw = document.createElement('option'); nw.value = '__new__'; nw.textContent = '＋ New map…'; els.zone.appendChild(nw);
  // NB: do NOT syncZonePicker() here — populate runs from buildChrome at module-init time,
  // when currentZoneId (via ctx.getZoneId) is still in its temporal dead zone. Callers sync
  // afterwards (enter/refresh/setZones), all of which run post-init.
}
function syncZonePicker() {
  if (!els.zone || !ctx || !ctx.getZoneId) return;
  try { els.zone.value = ctx.getZoneId(); } catch { /* init-time TDZ guard */ }
}
// DATA LOSS, CLOSED. Switching maps travels the player, which REPLACES the live dungeon and
// runs refresh() — and refresh() sets state.dirty = false and empties the undo stack. So an
// unsaved hour of work was thrown away by one click on a dropdown, with no prompt, no toast and
// nothing to undo back to: the client's copy was the only copy. The picker now asks first, and
// the dot in the status bar (` · ●`) is no longer the only warning an owner ever gets.
function onZonePick() {
  const v = els.zone.value;
  if (v === '__new__') { syncZonePicker(); openNewMapDialog(); return; } // reset the dropdown, then open the dialog
  if (!(v && ctx.getZoneId && v !== ctx.getZoneId())) return;
  const go = () => ctx.netSend({ t: 'devzone', zone: v });
  if (!state.dirty) { go(); return; }
  const from = ctx.getZoneId();
  syncZonePicker(); // put the dropdown back until they actually decide
  const name = (state.zones.find((z) => z.id === v) || {}).name || v;
  openDialog('⚠️ Leave unsaved edits behind?', (body, close) => {
    const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
    hint.textContent = `You have unsaved changes to ${from}. Opening ${name} reloads the map from the server, and those changes are gone: they are not on the server and undo will not reach them.`;
    body.appendChild(hint);
    const save = document.createElement('button'); save.className = 'ed-btn'; save.textContent = '💾 Save, then switch';
    save.title = 'Write this map first, then open the other one.';
    save.addEventListener('click', () => { close(); pendingZoneAfterSave = v; doSave('save'); });
    const drop = document.createElement('button'); drop.className = 'ed-btn'; drop.textContent = '🗑 Discard and switch';
    drop.title = 'Throw away the unsaved changes and open the other map.';
    drop.addEventListener('click', () => { close(); clearLocalDraft(from); els.zone.value = v; go(); });
    const no = document.createElement('button'); no.className = 'ed-btn'; no.textContent = '↩ Stay here';
    no.addEventListener('click', close);
    body.appendChild(save); body.appendChild(drop); body.appendChild(no);
  });
}
// Set when "Save, then switch" is chosen; consumed by onServerSaved so the switch happens only
// once the server has actually confirmed the write, never on an optimistic guess.
let pendingZoneAfterSave = null;
// The same pattern for linking a door with unsaved edits (openPortalDialog) and for ▶ Play's
// "Save and play" (exit): the follow-up runs only once the server has confirmed the write.
let pendingLinkAfterSave = null;
let pendingPlayAfterSave = false;
const NEW_MAP_TEMPLATES = [
  { id: 'pad', name: 'Blank pad', desc: 'An open floor to build from scratch.' },
  { id: 'room', name: 'Walled room', desc: 'A tighter enclosed chamber.' },
  { id: 'clearing', name: 'Clearing + pond', desc: 'Grass, a pond, a few trees.' },
];
// EDITOR E2E F4: every new map was 30 by 30 (22 by 22 of floor inside its wall border), with no
// way to make it bigger. The server's template builder always took a width and height.
const NEW_MAP_SIZES = [
  { n: 30, name: 'Small', desc: '30 by 30' },
  { n: 48, name: 'Medium', desc: '48 by 48' },
  { n: 64, name: 'Large', desc: '64 by 64' },
];
function openNewMapDialog() {
  let template = 'pad';
  let size = 30;
  openDialog('🗺 New map', (body, close) => {
    const field = document.createElement('div'); field.className = 'ed-dlg-field';
    field.innerHTML = '<label>Name</label>';
    const name = document.createElement('input'); name.type = 'text'; name.placeholder = 'e.g. The Old Cellar'; name.maxLength = 40;
    field.appendChild(name); body.appendChild(field);
    const tlabel = document.createElement('div'); tlabel.className = 'ed-dlg-label'; tlabel.textContent = 'Start from';
    body.appendChild(tlabel);
    const cards = document.createElement('div'); cards.className = 'ed-dlg-cards';
    const cardEls = [];
    for (const t of NEW_MAP_TEMPLATES) {
      const c = document.createElement('button'); c.className = 'ed-btn ed-dlg-card' + (t.id === template ? ' on' : '');
      c.innerHTML = `<b>${t.name}</b><span>${t.desc}</span>`;
      c.addEventListener('click', () => { template = t.id; cardEls.forEach((el, i) => el.classList.toggle('on', NEW_MAP_TEMPLATES[i].id === template)); });
      cards.appendChild(c); cardEls.push(c);
    }
    body.appendChild(cards);
    const slabel = document.createElement('div'); slabel.className = 'ed-dlg-label'; slabel.textContent = 'Size (tiles)';
    body.appendChild(slabel);
    const sizes = document.createElement('div'); sizes.className = 'ed-dlg-sizes';
    const sizeEls = [];
    for (const z of NEW_MAP_SIZES) {
      const c = document.createElement('button'); c.className = 'ed-btn ed-dlg-card' + (z.n === size ? ' on' : '');
      c.innerHTML = `<b>${z.name}</b><span>${z.desc}</span>`;
      c.addEventListener('click', () => { size = z.n; sizeEls.forEach((el, i) => el.classList.toggle('on', NEW_MAP_SIZES[i].n === size)); });
      sizes.appendChild(c); sizeEls.push(c);
    }
    body.appendChild(sizes);
    const create = document.createElement('button'); create.className = 'ed-btn ed-dlg-primary'; create.textContent = 'Create map';
    const go = () => { const n = name.value.trim(); if (!n) { name.focus(); return; } ctx.netSend({ t: 'newzone', name: n, template, size }); close(); };
    create.addEventListener('click', go);
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    body.appendChild(create);
  });
}
// EDITOR E2E F3 / M11: map settings. A map made with ＋ New map (id `m-…`) can be renamed and
// deleted; a shipped map is defined in code and says so. Delete asks twice and says what goes
// with the map (the doors into it) and where anyone inside ends up (the Great Drey).
function openMapSettingsDialog() {
  const id = ctx.getZoneId();
  const d = ctx.getDungeon();
  const name = zoneLabel(id);
  const custom = String(id).startsWith('m-');
  openDialog('⚙ Map settings', (body, close) => {
    const info = document.createElement('div'); info.className = 'ed-dlg-hint';
    info.textContent = `${name}: ${d.W} by ${d.H} tiles.` + (custom ? '' : ' This map is part of the game itself (it is defined in code), so it cannot be renamed or deleted here.');
    body.appendChild(info);
    if (!custom) return;
    const field = document.createElement('div'); field.className = 'ed-dlg-field';
    field.innerHTML = '<label>Name</label>';
    const inp = document.createElement('input'); inp.type = 'text'; inp.maxLength = 40; inp.value = name;
    field.appendChild(inp); body.appendChild(field);
    const ren = document.createElement('button'); ren.className = 'ed-btn ed-dlg-primary'; ren.textContent = '✏️ Rename';
    const doRename = () => { const n = inp.value.trim(); if (!n || n === name) { inp.focus(); return; } ctx.netSend({ t: 'renamezone', zone: id, name: n }); close(); };
    ren.addEventListener('click', doRename);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') doRename(); });
    body.appendChild(ren);
    const del = document.createElement('button'); del.className = 'ed-btn'; del.textContent = '🗑 Delete this map…';
    del.addEventListener('click', () => {
      body.innerHTML = '';
      const warn = document.createElement('div'); warn.className = 'ed-dlg-hint';
      warn.textContent = `Delete ${name}? Every door that leads into it from another map is removed too, and anyone standing in it is sent to the Great Drey. The server keeps its last version in the level history, but it is gone from the game.`;
      body.appendChild(warn);
      const yes = document.createElement('button'); yes.className = 'ed-btn'; yes.textContent = `🗑 Yes, delete ${name}`;
      yes.addEventListener('click', () => { close(); clearLocalDraft(id); ctx.netSend({ t: 'deletezone', zone: id }); });
      const no = document.createElement('button'); no.className = 'ed-btn ed-dlg-primary'; no.textContent = '↩ Keep it';
      no.addEventListener('click', close);
      body.appendChild(no); body.appendChild(yes);
    });
    body.appendChild(del);
  });
}
// WP-F — author a custom "townsfolk" NPC (name / title / look / idle line). Writes
// pois.npcs[<customKey>] = { tx, ty, custom: { name, title, look, idle, kind:'townsfolk' } }
// via setEntity (so it flows through a leveledit op and rides in the level JSON verbatim —
// no PROTO/format bump). The server re-sanitizes `custom` at spawn (townsfolk-only, HZ-5),
// so this dialog is UX, not the trust boundary. The NPC is placed at the current cursor/
// selection tile; use Move to reposition, exactly like AI-placed assets.
let customNpcSeq = 0;
const NPC_LOOK_FIELDS = [['fur', 11], ['belly', 3], ['eyes', 11], ['eyeShape', 5], ['eyes2', 12], ['ears', 3], ['tufts', 1], ['tail', 2], ['patch', 2]];
const NPC_HAT_OPTS = [['', 'None'], ['apron', 'Apron'], ['hood', 'Hood'], ['monocle', 'Monocle']];
function openNewNpcDialog() {
  openDialog('✨ New custom NPC (townsfolk)', (body, close) => {
    const mkField = (label, ph, max) => {
      const f = document.createElement('div'); f.className = 'ed-dlg-field';
      f.innerHTML = `<label>${label}</label>`;
      const i = document.createElement('input'); i.type = 'text'; i.placeholder = ph; i.maxLength = max;
      f.appendChild(i); body.appendChild(f); return i;
    };
    const nameI = mkField('Name', 'e.g. Rowan', 24);
    const titleI = mkField('Title (optional)', 'e.g. Baker', 24);
    const idleI = mkField('Idle line — what they greet players with', 'e.g. Fresh acorn bread, still warm!', 160);

    // LIVING DREY P2 — BARKS: lines this NPC says UNPROMPTED, in a bubble over its head, when a
    // player is close enough to read one. One per line. The SERVER is the authority on what
    // survives (server/npcs.js sanitizeCustomNpc: at most 8 lines, 120 chars each, markup
    // stripped, moderation-gated), so the trims here are a courtesy to the author, not a gate.
    const barkField = document.createElement('div'); barkField.className = 'ed-dlg-field';
    barkField.innerHTML = '<label>Barks — one per line, said unprompted (optional, max 8)</label>';
    const barksI = document.createElement('textarea');
    barksI.rows = 4;
    barksI.className = 'ed-dlg-area';
    barksI.placeholder = 'Mind the puddle, friend.\nThese shells would not fool my grandmother.';
    barkField.appendChild(barksI); body.appendChild(barkField);

    const lookLabel = document.createElement('div'); lookLabel.className = 'ed-dlg-label'; lookLabel.textContent = 'Look';
    body.appendChild(lookLabel);
    const look = { fur: 2, belly: 0, eyes: 0, eyeShape: 0, eyes2: 0, ears: 0, tufts: 0, tail: 0, patch: 0 };
    const grid = document.createElement('div'); grid.className = 'ed-npc-look';
    for (const [k, max] of NPC_LOOK_FIELDS) {
      const row = document.createElement('div'); row.className = 'ed-npc-row';
      const lbl = document.createElement('span'); lbl.className = 'ed-npc-lbl'; lbl.textContent = k;
      const dn = document.createElement('button'); dn.className = 'ed-btn ed-mini'; dn.textContent = '−'; dn.title = 'Lower ' + k;
      const val = document.createElement('span'); val.className = 'ed-h'; val.textContent = String(look[k]);
      const up = document.createElement('button'); up.className = 'ed-btn ed-mini'; up.textContent = '+'; up.title = 'Raise ' + k;
      const set = (n) => { look[k] = Math.max(0, Math.min(max, n)); val.textContent = String(look[k]); };
      dn.addEventListener('click', () => set(look[k] - 1));
      up.addEventListener('click', () => set(look[k] + 1));
      row.append(lbl, dn, val, up); grid.appendChild(row);
    }
    body.appendChild(grid);

    const hatField = document.createElement('div'); hatField.className = 'ed-dlg-field';
    hatField.innerHTML = '<label>Hat</label>';
    const hatSel = document.createElement('select'); hatSel.className = 'ed-select';
    for (const [v, t] of NPC_HAT_OPTS) { const o = document.createElement('option'); o.value = v; o.textContent = t; hatSel.appendChild(o); }
    hatField.appendChild(hatSel); body.appendChild(hatField);

    const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
    // P12-1: the second half of this line used to read "(Shops, banks and quest-givers stay
    // code-defined.)" and is no longer true of quest-givers. The gate itself has NOT moved —
    // sanitizeCustomNpc still forces kind:'townsfolk' — but hanging a quest on this NPC in
    // 📜 Quests makes zones.js escalate it to a quest-giver at spawn, and deleting the quest
    // de-escalates it again. P2: shops and banks remain code-only as NPC DEFINITIONS — you still
    // cannot author one here — but they can now hold authored quests, so the parenthetical no
    // longer says they are out of the quest editor's reach.
    hint.textContent = 'A townsfolk NPC greets players with its idle line. Hang a quest on them in 📜 Quests and they become a quest-giver too. (You can\'t author a shop or a bank here — but the code-defined ones can hold your quests.)';
    body.appendChild(hint);

    const place = document.createElement('button'); place.className = 'ed-btn ed-dlg-primary'; place.textContent = '✨ Place NPC';
    const go = () => {
      const name = nameI.value.trim();
      if (!name) { nameI.focus(); return; }
      const barks = barksI.value.split('\n').map((s) => s.trim().slice(0, 120)).filter(Boolean).slice(0, 8);
      const custom = {
        name,
        title: titleI.value.trim(),
        idle: idleI.value.trim(),
        kind: 'townsfolk',
        look: { ...look, ...(hatSel.value ? { hat: hatSel.value } : {}) },
        ...(barks.length ? { barks } : {}), // sparse — an NPC with nothing to mutter stores no key
      };
      placeCustomNpc(custom);
      close();
    };
    place.addEventListener('click', go);
    nameI.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    body.appendChild(place);
  });
}
function placeCustomNpc(custom) {
  const d = ctx.getDungeon();
  const t = placeTile();
  const base = (custom.name || 'npc').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12) || 'npc';
  const key = 'custom_' + base + '_' + (customNpcSeq++).toString(36);
  pushUndo();
  setEntity(d, 'npcs', key, t.tx, t.ty, custom);
  afterEdit();
  ctx.toast('✨ Custom NPC placed — use Move to position it, then Save.');
}
// The stamp library dialog: save the current copy as a named stamp, and list / preview /
// apply / delete saved stamps. Apply drops the stamp at the cursor (last-hovered tile) as
// one undo step, through the same paste path as Cmd+V.
function openStampsDialog() {
  openDialog('🏷 Stamp library', (body) => {
    const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
    hint.textContent = 'Reusable region stamps — a copied selection (props, platforms, terrain) saved by name to this browser. Apply drops it at the cursor as one undo step. Copy with Cmd+C first.';
    body.appendChild(hint);

    const saveRow = document.createElement('div'); saveRow.className = 'ed-dlg-field';
    saveRow.innerHTML = '<label>Save current copy as</label>';
    const nameI = document.createElement('input'); nameI.type = 'text'; nameI.maxLength = 40;
    nameI.placeholder = clipboard ? 'stamp name' : 'copy a selection first (Cmd+C)';
    nameI.disabled = !clipboard;
    const saveB = document.createElement('button'); saveB.className = 'ed-btn ed-dlg-primary'; saveB.textContent = '🏷 Save';
    saveB.disabled = !clipboard;
    const listEl = document.createElement('div'); listEl.className = 'ed-dlg-list';
    const doSave = () => { if (saveClipboardAsStamp(nameI.value)) { nameI.value = ''; renderStampList(listEl); } };
    saveB.addEventListener('click', doSave);
    nameI.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSave(); });
    saveRow.append(nameI, saveB); body.appendChild(saveRow);

    const listLabel = document.createElement('div'); listLabel.className = 'ed-dlg-label'; listLabel.textContent = 'Saved stamps';
    body.appendChild(listLabel);
    body.appendChild(listEl);
    renderStampList(listEl);
  });
}
function renderStampList(listEl) {
  listEl.innerHTML = '';
  const stamps = loadStamps();
  if (!stamps.length) { const e = document.createElement('div'); e.className = 'ed-dlg-hint'; e.textContent = 'No stamps saved yet.'; listEl.appendChild(e); return; }
  for (const s of stamps) {
    const row = document.createElement('div'); row.className = 'ed-dlg-rowflex';
    const label = document.createElement('span'); label.textContent = `🏷 ${s.name}`; label.title = stampPreview(s);
    const meta = document.createElement('span'); meta.className = 'ed-dlg-hint'; meta.style.margin = '0 auto 0 8px'; meta.textContent = stampPreview(s);
    const apply = document.createElement('button'); apply.className = 'ed-btn'; apply.textContent = 'Apply'; apply.title = 'Drop this stamp at the cursor (one undo step)';
    apply.addEventListener('click', () => { closeDialog(); pasteClipboard({ items: s.items, anchor: s.anchor }, `Stamped "${s.name}":`); });
    const del = document.createElement('button'); del.className = 'ed-btn ed-dlg-revoke'; del.textContent = 'Delete';
    del.addEventListener('click', () => { deleteStamp(s.name); renderStampList(listEl); });
    row.append(label, meta, apply, del); listEl.appendChild(row);
  }
}
function openGrantDevDialog() {
  openDialog('👑 Editor access (Devs)', (body) => {
    if (state.canGrant) {
      const field = document.createElement('div'); field.className = 'ed-dlg-field';
      field.innerHTML = '<label>Grant to player name</label>';
      const name = document.createElement('input'); name.type = 'text'; name.placeholder = 'exact sqwirl name'; name.maxLength = 16;
      const grant = document.createElement('button'); grant.className = 'ed-btn ed-dlg-primary'; grant.textContent = 'Grant';
      const go = () => { const n = name.value.trim(); if (!n) { name.focus(); return; } ctx.netSend({ t: 'grantdev', name: n, revoke: false }); name.value = ''; name.focus(); };
      grant.addEventListener('click', go);
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      field.appendChild(name); field.appendChild(grant); body.appendChild(field);
    } else {
      const note = document.createElement('div'); note.className = 'ed-dlg-hint';
      note.textContent = 'Only the world owner can grant or revoke editor access. This is the current roster.';
      body.appendChild(note);
    }
    const listLabel = document.createElement('div'); listLabel.className = 'ed-dlg-label'; listLabel.textContent = 'Current devs (granted at runtime)';
    body.appendChild(listLabel);
    const list = document.createElement('div'); list.className = 'ed-dlg-list'; list.id = 'ed-devs-list';
    renderDevRows(list); body.appendChild(list);
    if (state.errors > 0) { // O2: server errors since boot — nudge to check DATA_DIR/errors.log
      const e = document.createElement('div'); e.className = 'ed-dlg-hint';
      e.textContent = `⚠ ${state.errors} server error${state.errors === 1 ? '' : 's'} since boot — see DATA_DIR/errors.log`;
      body.appendChild(e);
    }
  });
}
function renderDevRows(list) {
  list.innerHTML = '';
  const devs = state.devs || [];
  if (!devs.length) { const e = document.createElement('div'); e.className = 'ed-dlg-hint'; e.textContent = 'No runtime-granted devs yet.'; list.appendChild(e); return; }
  for (const name of devs) {
    const row = document.createElement('div'); row.className = 'ed-dlg-rowflex';
    const label = document.createElement('span'); label.textContent = '🛠 ' + name;
    row.appendChild(label);
    if (state.canGrant) { // only owners/founder get Revoke buttons (C3)
      const rev = document.createElement('button'); rev.className = 'ed-btn ed-dlg-revoke'; rev.textContent = 'Revoke';
      rev.addEventListener('click', () => ctx.netSend({ t: 'grantdev', name, revoke: true }));
      row.appendChild(rev);
    }
    list.appendChild(row);
  }
}
const WHO_REFRESH_MS = 10000;
function openWhoOnlineDialog() {
  // Never open onto a roster from a previous session of this panel — the pending reply is the only
  // authority on who is online, and a stale list here is a teleport at the wrong person.
  state.who = null;
  openDialog('👁 Players — teleport beside a live sqwirl', (body) => {
    const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
    hint.textContent = 'You arrive BESIDE them, in whatever zone they are in — including a Depths landing. They are told you arrived, and every teleport is logged.';
    body.appendChild(hint);

    const field = document.createElement('div'); field.className = 'ed-dlg-field';
    field.innerHTML = '<label>Who is in the oak right now</label>';
    const sel = document.createElement('select'); sel.className = 'ed-select'; sel.id = 'ed-who-list';
    sel.title = 'Grouped by zone — your own zone first, then the surface A→Z, then Depths landings';
    const go = document.createElement('button'); go.className = 'ed-btn ed-dlg-primary'; go.textContent = 'Teleport';
    const again = document.createElement('button'); again.className = 'ed-btn'; again.textContent = '⟳'; again.title = 'Refresh the roster now';
    field.append(sel, go, again); body.appendChild(field);

    const auto = document.createElement('label'); auto.className = 'ed-dlg-hint';
    const box = document.createElement('input'); box.type = 'checkbox'; box.checked = true;
    auto.append(box, document.createTextNode(' refresh every 10s while this panel is open'));
    body.appendChild(auto);

    const ask = () => ctx.netSend({ t: 'whoonline' });
    again.addEventListener('click', ask);
    go.addEventListener('click', () => {
      const name = sel.value;
      if (!name) return;
      // The SAME core /tpto calls, reached through index.js's 'admintp' case — not a synthesised
      // chat command. Close first: the world is about to change out from under this panel.
      closeDialog();
      ctx.netSend({ t: 'admintp', name });
    });
    // Bounded by construction: the interval is created with the panel and claimed by the panel's
    // teardown, so no polling can outlive the dialog by a single tick.
    const timer = setInterval(() => { if (box.checked) ask(); }, WHO_REFRESH_MS);
    onDialogClose(() => clearInterval(timer));
    renderWhoRows(sel); // paints the "asking…" placeholder; the reply repaints it
    ask();              // lazy fetch on open — FETCH_TABS' discipline, nothing is pushed unsolicited
  });
}
const depthsParts = (id) => /^depths:(\d+)(?:#(\d+))?$/.exec(String(id)); // for ORDERING only — the LABEL is always the server's zoneName
const climbParts = (id) => /^climb:(\d+)(?:#(\d+))?$/.exec(String(id));   // …and its mirror, same rule: ORDERING only
function renderWhoRows(sel) {
  const keep = sel.value; // a 10s refresh must not yank the option the owner is hovering over
  sel.innerHTML = '';
  const one = (text, value = '') => { const o = document.createElement('option'); o.value = value; o.textContent = text; return o; };
  const rows = state.who;
  if (!rows) { sel.appendChild(one('Asking the server…')); return; }
  if (!rows.length) { sel.appendChild(one('No other sqwirls in the oak right now.')); return; }
  const here = ctx.getZoneId ? ctx.getZoneId() : null;
  const groups = new Map();
  for (const r of rows) {
    // Keyed on the RAW zone id, so `depths:7` and `depths:7#2` stay two groups — they are two live
    // worlds with two populations, and merging them would offer a teleport into the wrong one.
    let g = groups.get(r.zone);
    if (!g) { g = { zone: r.zone, label: String(r.zoneName || r.zone), rows: [] }; groups.set(r.zone, g); }
    g.rows.push(r);
  }
  const ordered = [...groups.values()].sort((a, b) => {
    if (a.zone === here) return -1;   // your own zone first — "who is near me" is the common case
    if (b.zone === here) return 1;
    // THE ORDER IS THE WORLD'S OWN, TOP TO BOTTOM: the Climb, then the surface, then the Depths.
    // That is what makes the list scannable at a glance without reading a single label, and it
    // is the only reason this function knows the two families exist — the label is always the
    // server's zoneName, which already carries the reach or the strata.
    const ca = climbParts(a.zone), cb = climbParts(b.zone);
    if (ca && !cb) return -1;         // the sky first…
    if (!ca && cb) return 1;
    if (ca && cb) return (Number(cb[1]) - Number(ca[1])) || (Number(ca[2] || 0) - Number(cb[2] || 0)); // …HIGHEST bough first, then shard
    const da = depthsParts(a.zone), db = depthsParts(b.zone);
    if (!da && db) return -1;         // then the surface…
    if (da && !db) return 1;
    if (da && db) return (Number(da[1]) - Number(db[1])) || (Number(da[2] || 0) - Number(db[2] || 0)); // …then Depths, by landing then shard
    return a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
  });
  for (const g of ordered) {
    const og = document.createElement('optgroup');
    og.label = g.label + (g.zone === here ? ' · you are here' : '');
    g.rows.sort((x, y) => String(x.name).localeCompare(String(y.name), undefined, { sensitivity: 'base' }));
    // TOP SQWIRL: `r.top` (present only on the holder) prints the 👑 the board and the nameplate
    // print, so the roster names the same #1 they do. Label only — the option VALUE stays the raw
    // NAME, because the server resolves a teleport by name and must never see the glyph.
    for (const r of g.rows) og.appendChild(one(`${r.top ? '\u{1F451} ' : ''}${r.name} · L${r.level}`, String(r.name))); // value = the raw NAME; the server resolves it, never an index into a list that may have moved
    sel.appendChild(og);
  }
  if (keep && [...sel.querySelectorAll('option')].some((o) => o.value === keep)) sel.value = keep;
}
function onWhoOnline(rows) {
  state.who = Array.isArray(rows) ? rows : [];
  const sel = els.dialog && els.dialog.querySelector('#ed-who-list');
  if (sel) renderWhoRows(sel); // live-refresh iff the panel is open — setDevs' shape
}

// --- WP-E: the global palette editor ---------------------------------------------------
// Add / rename / recolor / delete custom FLOOR and STRUCTURE materials, shared across every map
// (the built-in materials are a global vocabulary with no per-zone variance, so customs are too).
// Built-ins are read-only. Every mutation goes to the server (owner-gated, sanitized), which
// persists to DATA_DIR/materials.json and broadcasts `paletteupdated` — that broadcast (handled in
// net.js) re-merges the store over the built-ins and re-meshes, and onPaletteUpdated() below
// refreshes the pickers + this dialog. So the client never mutates the tables optimistically; the
// server's sanitized result is the single source of truth.
const hexStr = (n) => '#' + ((n >>> 0) & 0xffffff).toString(16).padStart(6, '0');

// Rebuild the two in-toolbar material <select>s from the (built-in + custom) tables, preserving the
// current selection where it still exists. Called at build time, on boot after the custom store
// loads, and on every `paletteupdated`.
// EDITOR E2E F21: the walkable BOUGH look (a round tapered bark limb with a leaf tuft, drawn with
// no deck slab and no support posts) has been in the engine since the treehouse work, but no picker
// offered it, and the palette allocator can never reach its id. It is a look, not a material, so it
// rides beside the materials rather than in their table.
const BOUGH_PICK = { id: BOUGH_STYLE, label: '🌿 Bough (a tree limb)', hint: 'A round bark limb with a leaf tuft at its outer end, no planks and no posts. It reads best as a line 2 to 7 cells long leaving a trunk.' };
function refreshPalettePickers() {
  const fill = (sel, list, keep) => {
    if (!sel) return;
    sel.innerHTML = '';
    for (const m of list) { const o = document.createElement('option'); o.value = String(m.id); o.textContent = m.label + (m.custom ? ' ✎' : ''); sel.appendChild(o); }
    if (list.some((m) => m.id === keep)) sel.value = String(keep);
  };
  fill(els.deckmat, [...STRUCT_MATERIALS, BOUGH_PICK], state.deckStyle);
  fill(els.floormat, FLOOR_MATERIALS, state.floorStyle);
}

function paletteAdd(table, labelInput, colorInput) {
  const label = labelInput.value.trim();
  if (!label) { labelInput.focus(); return; }
  ctx.netSend({ t: 'palette', action: 'add', table, label, hex: parseInt(colorInput.value.slice(1), 16) });
  labelInput.value = '';
}

function renderPaletteTable(container, table, list) {
  container.innerHTML = '';
  for (const m of list) {
    const row = document.createElement('div'); row.className = 'ed-dlg-rowflex';
    const sw = document.createElement('span'); sw.className = 'ed-pal-sw'; sw.style.background = hexStr(m.hex);
    row.appendChild(sw);
    if (m.custom) {
      const name = document.createElement('input'); name.type = 'text'; name.className = 'ed-tt-input'; name.value = m.label; name.maxLength = 40; name.style.flex = '1';
      name.addEventListener('change', () => { const v = name.value.trim(); if (v && v !== m.label) ctx.netSend({ t: 'palette', action: 'rename', table, id: m.id, label: v }); });
      const col = document.createElement('input'); col.type = 'color'; col.className = 'ed-color'; col.value = hexStr(m.hex);
      col.addEventListener('change', () => ctx.netSend({ t: 'palette', action: 'recolor', table, id: m.id, hex: parseInt(col.value.slice(1), 16) }));
      const del = document.createElement('button'); del.className = 'ed-btn ed-dlg-revoke'; del.textContent = 'Delete'; del.title = 'Delete this material (refused if any map still paints with it)';
      del.addEventListener('click', () => ctx.netSend({ t: 'palette', action: 'delete', table, id: m.id }));
      row.append(name, col, del);
    } else {
      const label = document.createElement('span'); label.style.flex = '1'; label.textContent = m.label;
      const lock = document.createElement('span'); lock.className = 'ed-dlg-hint'; lock.textContent = 'built-in';
      row.append(label, lock);
    }
    container.appendChild(row);
  }
}

function paletteSection(body, title, table, list) {
  const label = document.createElement('div'); label.className = 'ed-dlg-label'; label.textContent = title;
  body.appendChild(label);
  const listEl = document.createElement('div'); listEl.className = 'ed-dlg-list ed-pal-list'; listEl.dataset.table = table;
  renderPaletteTable(listEl, table, list);
  body.appendChild(listEl);
  const addRow = document.createElement('div'); addRow.className = 'ed-dlg-rowflex';
  const nameI = document.createElement('input'); nameI.type = 'text'; nameI.className = 'ed-tt-input'; nameI.placeholder = 'new material name'; nameI.maxLength = 40; nameI.style.flex = '1';
  const colI = document.createElement('input'); colI.type = 'color'; colI.className = 'ed-color'; colI.value = table === 'floor' ? '#4a7a34' : '#83796d';
  const addB = document.createElement('button'); addB.className = 'ed-btn ed-dlg-primary'; addB.textContent = '＋ Add';
  const go = () => paletteAdd(table, nameI, colI);
  addB.addEventListener('click', go);
  nameI.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  addRow.append(nameI, colI, addB);
  body.appendChild(addRow);
}

function openPaletteDialog() {
  openDialog('🎨 Palette — custom materials', (body) => {
    const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
    hint.textContent = 'Custom materials are shared across every map. Built-ins are read-only. A material can’t be deleted while any map still paints with it.';
    body.appendChild(hint);
    paletteSection(body, 'Floor materials (Floor tool)', 'floor', FLOOR_MATERIALS);
    paletteSection(body, 'Structure materials (decks / bridges)', 'struct', STRUCT_MATERIALS);
  });
}

// The owner's reply to an add/rename/recolor/delete — surface a refusal; the successful data update
// arrives (for everyone) via the `paletteupdated` broadcast, so nothing to apply here on success.
function onPaletteReply(msg) {
  if (msg && msg.ok === false && msg.reason) ctx.toast('🎨 ' + msg.reason);
}

// A global palette change landed (our own edit or another owner's). The store was already merged
// over the built-ins in net.js before this call; just refresh the pickers and live-refresh the
// Palette dialog if it's open.
function onPaletteUpdated() {
  refreshPalettePickers();
  if (dialogOpen()) {
    const floorList = els.dialog.querySelector('.ed-pal-list[data-table="floor"]');
    const structList = els.dialog.querySelector('.ed-pal-list[data-table="struct"]');
    if (floorList) renderPaletteTable(floorList, 'floor', FLOOR_MATERIALS);
    if (structList) renderPaletteTable(structList, 'struct', STRUCT_MATERIALS);
  }
}

// --- WP-3: the global custom-OBJECT store (the palette pattern, carrying assetspecs) ------------
// Author a composition of primitives → "Save selection as object" merges them into ONE assetspec,
// sent to the server (owner-gated, sanitized, name-moderated), which persists to DATA_DIR/assets.json
// and broadcasts `assetsupdated`. Saved objects appear as a stamp category in the Place picker; a
// placed stamp is a {kind:'custom', assetId} prop rendered by buildProp → getAssetSpec. The client
// never mutates optimistically — the server's sanitized store is the single source of truth.
let customAssets = []; // the live [{id,key,name,spec}] mirror (from the boot fetch + assetsupdated)

// Map each editor primitive (PROP_CATALOG 'primitive' kind) to its assetspec equivalent: the spec
// `size` + resting-height `y` that reproduce roughly the same shape buildSpecMesh draws. (The editor
// primitives and buildSpecMesh use slightly different size conventions; this bridges them so a saved
// object reads like the primitives you placed. Tweak after with Move/scale — it's an authoring aid.)
const PRIM_SPEC = {
  box: { size: [1.5, 1.5, 1.5], y: 0.75 },
  slab: { size: [2.6, 0.4, 2.6], y: 0.2 },
  post: { size: [0.52, 2.8, 0.52], y: 1.4 },
  plank: { size: [2.8, 0.28, 0.8], y: 0.14 },
  cylinder: { size: [1.7, 1.7, 1.7], y: 0.85 },
  sphere: { size: [1.9, 1.9, 1.9], y: 0.95 },
  cone: { size: [1.9, 1.9, 1.9], y: 0.95 },
  pyramid: { size: [1.77, 1.7, 1.77], y: 0.85 },
};

// Rebuild the "Custom objects" optgroup in the Place picker from the live store.
function refreshAssetPickers() {
  const og = els.propobjGroup;
  if (!og) return;
  og.innerHTML = '';
  if (!customAssets.length) {
    const o = document.createElement('option'); o.disabled = true; o.textContent = '(save a selection as an object)';
    og.appendChild(o);
    return;
  }
  for (const a of customAssets) {
    const o = document.createElement('option'); o.value = 'asset:' + a.id; o.textContent = '🧩 ' + a.name;
    og.appendChild(o);
  }
}

function setAssets(list) {
  customAssets = Array.isArray(list) ? list : [];
  refreshAssetPickers();
}

// Build one merged assetspec from the currently-selected primitive/custom props, anchored at the
// selection's min tile. Returns { parts } (name added at save time), or null if nothing usable.
function specFromSelection() {
  const d = ctx.getDungeon();
  const props = state.sel.filter((it) => it.kind === 'prop').map((it) => (d.props || []).find((p) => p.id === it.id)).filter(Boolean);
  if (!props.length) return null;
  const anchorTx = Math.min(...props.map((p) => p.tx));
  const anchorTy = Math.min(...props.map((p) => p.ty));
  const anchorY = topHeightAt(d, anchorTx, anchorTy);
  const parts = [];
  for (const p of props) {
    const dx = (p.tx - anchorTx) * TILE;
    const dz = (p.ty - anchorTy) * TILE;
    const surfaceY = (p.elev != null ? p.elev : topHeightAt(d, p.tx, p.ty)) - anchorY;
    const scale = p.scale || 1;
    const color = typeof p.color === 'string' ? p.color : '#b9b2a4';
    if (p.kind === 'custom' && p.spec && Array.isArray(p.spec.parts)) {
      // an inline-spec custom (AI/dev-loop asset) → fold its parts in, offset into place
      for (const sp of p.spec.parts) {
        const spos = sp.pos || [0, 0, 0];
        parts.push({ prim: sp.prim, pos: [dx + spos[0], surfaceY + spos[1], dz + spos[2]], size: sp.size, rot: sp.rot, color: sp.color });
      }
      continue;
    }
    const base = PRIM_SPEC[p.kind];
    if (!base) continue; // skip decor set-pieces / themed props (not a primitive we can encode)
    parts.push({
      prim: p.kind,
      pos: [dx, surfaceY + base.y * scale, dz],
      size: base.size.map((s) => s * scale),
      rot: [0, p.rot || 0, 0],
      color,
    });
  }
  return parts.length ? { parts } : null;
}

function saveSelectionAsObject() {
  const spec = specFromSelection();
  if (!spec) { ctx.toast('Select some primitives (or an AI asset) first, then Save as object.'); return; }
  const name = (window.prompt('Name this object:') || '').trim();
  if (!name) return;
  ctx.netSend({ t: 'assets', action: 'add', name, spec: { name, parts: spec.parts } });
  ctx.toast('🧩 Saving object…');
}

// The owner's reply to a save/rename/delete — surface a refusal; the data update arrives for
// everyone via the `assetsupdated` broadcast, so nothing to apply here on success.
function onAssetsReply(msg) {
  if (msg && msg.ok === false && msg.reason) ctx.toast('🧩 ' + msg.reason);
}

// A global object-store change landed (our own edit or another owner's). The store was already
// merged into the client render map (props.js) in net.js; refresh the picker + this dialog.
function onAssetsUpdated(list) {
  setAssets(list);
  if (dialogOpen()) {
    const objList = els.dialog.querySelector('.ed-obj-list');
    if (objList) renderObjectsTable(objList);
  }
}

function renderObjectsTable(container) {
  container.innerHTML = '';
  if (!customAssets.length) {
    const empty = document.createElement('div'); empty.className = 'ed-dlg-hint'; empty.textContent = 'No custom objects yet. Place some primitives, select them, and “Save selection as object”.';
    container.appendChild(empty);
    return;
  }
  for (const a of customAssets) {
    const row = document.createElement('div'); row.className = 'ed-dlg-rowflex';
    const name = document.createElement('input'); name.type = 'text'; name.className = 'ed-tt-input'; name.value = a.name; name.maxLength = 40; name.style.flex = '1';
    name.addEventListener('change', () => { const v = name.value.trim(); if (v && v !== a.name) ctx.netSend({ t: 'assets', action: 'rename', id: a.id, name: v }); });
    const count = document.createElement('span'); count.className = 'ed-dlg-hint'; count.textContent = `${(a.spec && a.spec.parts ? a.spec.parts.length : 0)} parts`;
    const del = document.createElement('button'); del.className = 'ed-btn ed-dlg-revoke'; del.textContent = 'Delete'; del.title = 'Delete this object (refused if any map still places it)';
    del.addEventListener('click', () => ctx.netSend({ t: 'assets', action: 'delete', id: a.id }));
    row.append(name, count, del);
    container.appendChild(row);
  }
}

function openObjectsDialog() {
  openDialog('🧩 Objects — custom named objects', (body) => {
    const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
    hint.textContent = 'Custom objects are shared across every map. Compose primitives, select them, and save them here as a reusable object — then place it from the Object picker like any prop. An object can’t be deleted while any map still places it.';
    body.appendChild(hint);
    const saveRow = document.createElement('div'); saveRow.className = 'ed-dlg-rowflex';
    const saveB = document.createElement('button'); saveB.className = 'ed-btn ed-dlg-primary'; saveB.textContent = '＋ Save selection as object';
    saveB.addEventListener('click', saveSelectionAsObject);
    saveRow.appendChild(saveB);
    body.appendChild(saveRow);
    const label = document.createElement('div'); label.className = 'ed-dlg-label'; label.textContent = 'Saved objects';
    body.appendChild(label);
    const listEl = document.createElement('div'); listEl.className = 'ed-dlg-list ed-obj-list';
    renderObjectsTable(listEl);
    body.appendChild(listEl);
  });
}

// --- WP-4: the global custom-ITEMS editor -------------------------------------------------------
// Create custom weapons/armor/charms, override built-in items, and upload PNG flavor icons — shared
// across every map, mirroring the Palette/Objects dialogs. Every mutation goes to the server
// (owner-gated, sanitized, STAT-CLAMPED), which persists to DATA_DIR/items.json, serves the icon
// under DATA_DIR/itemicons/, and broadcasts `itemsupdated`. The client never mutates optimistically —
// the server's sanitized store is the single source of truth (onItemsUpdated re-renders the list).
let customItems = []; // the live [{id,...def}] store mirror (boot fetch + itemsupdated)
let itemsSlot = 'weapon'; // the current slot filter
let armedLoot = null; // WP-5B: the item id armed for place-as-loot (set from the Items dialog)
const ITEM_SLOTS = ['weapon', 'head', 'body', 'charm'];
// The applyGear (actors.js) silhouettes a custom item may reuse for its worn 3D mesh. The SERVER
// allowlist (items-store.js) is authoritative; this is the UI menu (kept in sync by hand).
const ITEM_ARCHETYPES = {
  weapon: ['twigSword', 'thornDagger', 'acornMace', 'pineconeFlail', 'acornSling', 'twigBow', 'pineconeLobber', 'boomerang', 'moonpiercer', 'oakCrusher', 'rootpiercer', 'shadepiercer', 'amberFang', 'thistleBow', 'geodeMaul', 'emberThorn', 'duskBow'],
  head: ['leafCap', 'mossHood', 'oakenHelm', 'moonscaleHood', 'nutshellHelm', 'rootscaleHood', 'shadescaleHood', 'foxgloveHood', 'sunpetalHelm', 'emberHelm', 'knightHelm'],
  body: ['mossCloak', 'barkVest', 'oakenPlate', 'moonscaleMantle', 'nutshellPlate', 'rootscaleMantle', 'shadescaleMantle', 'rangerCoat', 'sunpetalPlate', 'emberPlate', 'knightPlate'],
  charm: [],
};

function setItems(list) { customItems = Array.isArray(list) ? list : []; }

// A short stat line for the list — reads the merged (override-aware) BASES def.
function itemStatSummary(id) {
  const b = BASES[id]; if (!b) return '';
  if (b.slot === 'weapon') return `dmg ${b.dmg} · spd ${b.spd} · T${b.tier} · DPS ${Math.round((b.dmg * b.spd) / BASE_SWING_SECS)}`;
  if (b.slot === 'head' || b.slot === 'body') return `hp ${b.hp || 0} · def ${b.def || 0} · T${b.tier}`;
  if (b.slot === 'charm') return `T${b.tier || 1}${b.fixedAffix ? ' · ' + b.fixedAffix : ''}`;
  return '';
}

function renderItemRows(container) {
  container.innerHTML = '';
  const storeIds = new Set(customItems.map((e) => e.id));
  const builtinIds = builtinBaseIds().filter((id) => builtinBaseDef(id).slot === itemsSlot);
  const newIds = customItems.filter((e) => e.slot === itemsSlot && !isBuiltinBase(e.id)).map((e) => e.id);
  for (const id of [...builtinIds, ...newIds]) {
    const b = BASES[id]; if (!b) continue;
    const isCustom = storeIds.has(id); // a store entry: a NEW item or an OVERRIDE shadow
    const row = document.createElement('div'); row.className = 'ed-dlg-rowflex';
    const ic = document.createElement('span'); ic.style.cssText = 'font-size:18px;width:22px;text-align:center'; ic.innerHTML = iconHtml({ b: id });
    const nm = document.createElement('span'); nm.style.flex = '1';
    const tag = isCustom ? (isBuiltinBase(id) ? 'override' : 'custom') : 'built-in';
    // SEC-XSS: `b.name` is whatever the author typed for this custom/override item.
    nm.innerHTML = `${escapeHtml(b.name)} <span class="ed-dlg-hint">${itemStatSummary(id)} · ${tag}</span>`;
    row.append(ic, nm);
    const place = document.createElement('button'); place.className = 'ed-btn'; place.textContent = '🎯 Place'; place.title = 'Drop this item into the current map as findable ground loot (click a tile after)';
    place.addEventListener('click', () => armLootPlacement(id));
    if (isCustom) {
      const edit = document.createElement('button'); edit.className = 'ed-btn'; edit.textContent = 'Edit';
      edit.addEventListener('click', () => openItemForm({ mode: 'edit', id, slot: b.slot, def: customItems.find((e) => e.id === id) || {} }));
      const del = document.createElement('button'); del.className = 'ed-btn ed-dlg-revoke'; del.textContent = 'Delete';
      del.title = isBuiltinBase(id) ? 'Remove the override — restores the built-in' : 'Delete this custom item (refused while any squirrel still holds it)';
      del.addEventListener('click', () => ctx.netSend({ t: 'items', action: 'delete', id }));
      row.append(edit, del, place);
    } else {
      const ovr = document.createElement('button'); ovr.className = 'ed-btn'; ovr.textContent = 'Override';
      ovr.addEventListener('click', () => openItemForm({ mode: 'override', id, slot: b.slot, def: { ...builtinBaseDef(id) } }));
      row.append(ovr, place);
    }
    container.appendChild(row);
  }
}

function renderItemsList(body) {
  body.innerHTML = '';
  const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
  hint.textContent = 'Custom items are shared across every map and clamped to their tier by the server. Override a built-in to retune/reskin it (deleting the override restores the original). Upload a PNG (≤256², ≤64KB) as the inventory flavor icon.';
  body.appendChild(hint);

  const filter = document.createElement('div'); filter.className = 'ed-dlg-rowflex';
  for (const s of ITEM_SLOTS) {
    const b = document.createElement('button'); b.className = 'ed-btn' + (s === itemsSlot ? ' ed-dlg-primary' : ''); b.textContent = s[0].toUpperCase() + s.slice(1);
    b.addEventListener('click', () => { itemsSlot = s; renderItemsList(body); });
    filter.appendChild(b);
  }
  body.appendChild(filter);

  const newRow = document.createElement('div'); newRow.className = 'ed-dlg-rowflex';
  const newB = document.createElement('button'); newB.className = 'ed-btn ed-dlg-primary'; newB.textContent = `＋ New ${itemsSlot}`;
  newB.addEventListener('click', () => openItemForm({ mode: 'create', slot: itemsSlot, def: { slot: itemsSlot, tier: 1, name: '' } }));
  newRow.appendChild(newB);
  body.appendChild(newRow);

  const listEl = document.createElement('div'); listEl.className = 'ed-dlg-list ed-items-list';
  renderItemRows(listEl);
  body.appendChild(listEl);
}

function openItemsDialog() { openDialog('⚔️ Items — custom items', (body) => renderItemsList(body)); }

// WP-5B: arm place-as-loot — the next editor tile-click drops a pois.loot anchor for this base id
// (the server spawns it as persistent ground loot at boot). Save the zone afterward to persist it.
function armLootPlacement(id) {
  armedLoot = { b: id, r: 0 };
  closeDialog();
  setTool('lootplace');
  ctx.toast(`🎯 Click a tile to drop “${(BASES[id] && BASES[id].name) || id}” as loot. Pick another tool to stop.`);
}

// The create/override/edit form for one item. Icon upload is offered only in EDIT mode (the item
// must already exist in the store so the server can attach the PNG to a known id).
function openItemForm({ mode, id, slot, def }) {
  const title = mode === 'create' ? `⚔️ New custom ${slot}` : mode === 'override' ? `⚔️ Override ${def.name || id}` : `⚔️ Edit ${def.name || id}`;
  let iconB64 = null;
  openDialog(title, (body) => {
    const mkField = (labelText, input) => {
      const wrap = document.createElement('div'); wrap.className = 'ed-dlg-rowflex';
      const l = document.createElement('span'); l.className = 'ed-dlg-label'; l.style.cssText = 'flex:0 0 96px'; l.textContent = labelText;
      wrap.append(l, input); body.appendChild(wrap); return input;
    };
    const nameI = document.createElement('input'); nameI.type = 'text'; nameI.className = 'ed-tt-input'; nameI.maxLength = 40; nameI.style.flex = '1'; nameI.value = def.name || '';
    mkField('Name', nameI);
    const tierI = document.createElement('input'); tierI.type = 'number'; tierI.min = '1'; tierI.max = '6'; tierI.className = 'ed-tt-input'; tierI.style.width = '64px'; tierI.value = String(def.tier || 1);
    mkField('Tier (1–6)', tierI);

    let dmgI, spdI, hpI, defI;
    if (slot === 'weapon') {
      dmgI = document.createElement('input'); dmgI.type = 'number'; dmgI.min = '1'; dmgI.className = 'ed-tt-input'; dmgI.style.width = '72px'; dmgI.value = String(def.dmg ?? 9);
      spdI = document.createElement('input'); spdI.type = 'number'; spdI.step = '0.05'; spdI.min = String(CUSTOM_SPD_MIN); spdI.max = String(CUSTOM_SPD_MAX); spdI.className = 'ed-tt-input'; spdI.style.width = '72px'; spdI.value = String(def.spd ?? 1.0);
      mkField('Damage', dmgI); mkField('Speed', spdI);
    } else if (slot === 'head' || slot === 'body') {
      hpI = document.createElement('input'); hpI.type = 'number'; hpI.min = '0'; hpI.className = 'ed-tt-input'; hpI.style.width = '72px'; hpI.value = String(def.hp ?? 10);
      defI = document.createElement('input'); defI.type = 'number'; defI.min = '0'; defI.className = 'ed-tt-input'; defI.style.width = '72px'; defI.value = String(def.def ?? 2);
      mkField('HP', hpI); mkField('Defense', defI);
    }

    const affixSel = document.createElement('select'); affixSel.className = 'ed-tt-input';
    for (const [val, label] of [['', '(none)'], ...CUSTOM_AFFIX_KEYS.map((k) => [k, k])]) { const o = document.createElement('option'); o.value = val; o.textContent = label; affixSel.appendChild(o); }
    affixSel.value = def.fixedAffix || '';
    mkField('Fixed affix', affixSel);

    let archSel = null;
    if (ITEM_ARCHETYPES[slot] && ITEM_ARCHETYPES[slot].length) {
      archSel = document.createElement('select'); archSel.className = 'ed-tt-input';
      for (const a of ITEM_ARCHETYPES[slot]) { const o = document.createElement('option'); o.value = a; o.textContent = (BASES[a] && BASES[a].name) || a; archSel.appendChild(o); }
      archSel.value = def.archetype || ITEM_ARCHETYPES[slot][0];
      mkField('3D look', archSel);
    }
    const emojiI = document.createElement('input'); emojiI.type = 'text'; emojiI.className = 'ed-tt-input'; emojiI.style.width = '72px'; emojiI.maxLength = 8; emojiI.value = def.fallbackEmoji || '';
    mkField('Icon emoji', emojiI);

    const boundsEl = document.createElement('div'); boundsEl.className = 'ed-dlg-hint'; body.appendChild(boundsEl);
    const updateBounds = () => {
      const t = Math.max(1, Math.min(6, parseInt(tierI.value, 10) || 1));
      const caps = customStatCaps(slot, t);
      if (slot === 'weapon') { const spd = Math.min(CUSTOM_SPD_MAX, Math.max(CUSTOM_SPD_MIN, parseFloat(spdI.value) || 1)); boundsEl.textContent = `Tier cap: DPS ≤ ${caps.dpsMax.toFixed(1)} → at speed ${spd.toFixed(2)}, damage ≤ ${Math.floor((caps.dpsMax * BASE_SWING_SECS) / spd)}. The server clamps over-cap values.`; }
      else if (slot === 'head' || slot === 'body') boundsEl.textContent = `Tier cap: HP ≤ ${caps.hpMax} · Defense ≤ ${caps.defMax}. The server clamps over-cap values.`;
      else boundsEl.textContent = 'Charms are affix-only; the fixed affix cannot be “all”.';
    };
    tierI.addEventListener('input', updateBounds);
    if (spdI) spdI.addEventListener('input', updateBounds);
    updateBounds();

    if (mode === 'edit') {
      const upLabel = document.createElement('div'); upLabel.className = 'ed-dlg-label'; upLabel.textContent = 'Flavor icon (PNG ≤256², ≤64KB)';
      body.appendChild(upLabel);
      const upRow = document.createElement('div'); upRow.className = 'ed-dlg-rowflex';
      const file = document.createElement('input'); file.type = 'file'; file.accept = 'image/png';
      const preview = document.createElement('span'); preview.style.cssText = 'width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;font-size:18px'; preview.innerHTML = iconHtml({ b: id });
      const confirm = document.createElement('button'); confirm.className = 'ed-btn ed-dlg-primary'; confirm.textContent = 'Upload icon'; confirm.disabled = true;
      file.addEventListener('change', async () => {
        iconB64 = null; confirm.disabled = true;
        const f = file.files && file.files[0]; if (!f) return;
        const buf = await f.arrayBuffer();
        const chk = clientPngCheck(buf);
        if (!chk.ok) { ctx.toast('🖼 ' + chk.reason); return; }
        iconB64 = abToBase64(buf);
        preview.innerHTML = `<img src="data:image/png;base64,${iconB64}" style="width:26px;height:26px;object-fit:contain" alt="">`;
        confirm.disabled = false;
      });
      confirm.addEventListener('click', () => { if (iconB64) { ctx.netSend({ t: 'items', action: 'icon', id, png: iconB64 }); ctx.toast('🖼 Uploading icon…'); } });
      upRow.append(file, preview, confirm);
      body.appendChild(upRow);
    } else {
      const note = document.createElement('div'); note.className = 'ed-dlg-hint'; note.textContent = 'Save first, then reopen this item (Edit) to upload a flavor icon.';
      body.appendChild(note);
    }

    const actions = document.createElement('div'); actions.className = 'ed-dlg-rowflex'; actions.style.marginTop = '8px';
    const save = document.createElement('button'); save.className = 'ed-btn ed-dlg-primary'; save.textContent = mode === 'create' ? 'Create' : mode === 'override' ? 'Create override' : 'Save';
    save.addEventListener('click', () => {
      const outDef = { slot, name: nameI.value.trim(), tier: parseInt(tierI.value, 10) || 1 };
      if (slot === 'weapon') { outDef.dmg = parseInt(dmgI.value, 10) || 1; outDef.spd = parseFloat(spdI.value) || 1; }
      else if (slot === 'head' || slot === 'body') { outDef.hp = parseInt(hpI.value, 10) || 0; outDef.def = parseInt(defI.value, 10) || 0; }
      if (affixSel.value) outDef.fixedAffix = affixSel.value;
      if (archSel && archSel.value) outDef.archetype = archSel.value;
      if (emojiI.value.trim()) outDef.fallbackEmoji = emojiI.value.trim();
      if (!outDef.name) { ctx.toast('Give the item a name.'); nameI.focus(); return; }
      if (mode === 'create') ctx.netSend({ t: 'items', action: 'create', def: outDef });
      else if (mode === 'override') ctx.netSend({ t: 'items', action: 'override', id, def: outDef });
      else ctx.netSend({ t: 'items', action: 'update', id, def: outDef });
      ctx.toast('⚔️ Saving item…');
      openItemsDialog(); // back to the list; the server broadcast refreshes it
    });
    const back = document.createElement('button'); back.className = 'ed-btn'; back.textContent = '← Back'; back.addEventListener('click', openItemsDialog);
    actions.append(save, back);
    body.appendChild(actions);
  });
}

// --- P12-1: the in-game QUEST editor ------------------------------------------------------------
// A direct sibling of the ⚔️ Items dialog above, and deliberately so: same store mirror, same
// server-is-truth discipline (nothing is ever mutated optimistically), same live-bounds hints
// telling the author what the server will clamp before they hit Save.
//
// What is different is that this is an OVERRIDE editor. It lists EVERY quest in the game — the
// code-defined ones and the authored ones together — because the owner's ask was that any of them
// be editable and assignable to any NPC. A code quest with a store entry shadowing it is tagged
// `override` and gets a Revert button that restores the original for everyone.
//
// The refusals this UI can hit are NOT client-side policy: the server refuses them and says why
// (the chapter spine, the drill word budgets, an unspawnable target, an ineligible giver).
// Everything here — the live word counter, the reward-band line, the warnings — is ADVICE, so the
// author sees the refusal coming instead of discovering it on Save.
let customQuests = [];   // the sanitized store mirror ([{id,…def}]) from the server
let questCatalog = null; // the authoring catalogue (code defs + live target lists), fetched with the list
let questFilter = 'all'; // list filter: all | authored | override | board | <giver key>

function setQuests(list) { customQuests = Array.isArray(list) ? list : []; }
const questEntry = (id) => customQuests.find((e) => e.id === id);
const codeQuest = (id) => (questCatalog?.code || []).find((c) => c.id === id);
const wordCount = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;

// Every quest the editor can show: the code catalogue with any override folded over it, then the
// authored ones — so the story spine reads in order and new content lands at the end.
function allQuestRows() {
  const rows = [];
  for (const c of questCatalog?.code || []) {
    const e = questEntry(c.id);
    rows.push({ id: c.id, cls: c.cls, base: c, def: e || c, overridden: !!e });
  }
  for (const e of customQuests) {
    if (codeQuest(e.id)) continue;
    rows.push({ id: e.id, cls: 'authored', base: null, def: e, overridden: false });
  }
  return rows;
}

function questTargetLabel(def) {
  const g = def.goal || {};
  if (g.kind === 'kill') return `kill ${g.n ?? 1}× ${(questCatalog?.enemies || []).find((e) => e.id === g.type)?.name || g.type}`;
  if (g.kind === 'gather') return `gather ${g.n ?? 1}× ${(questCatalog?.bases || []).find((b) => b.id === g.base)?.name || g.base}`;
  if (g.kind === 'deliver') return `deliver to ${g.npc}`;
  if (g.kind === 'deliverzone') return `carry to ${(questCatalog?.zones || []).find((z) => z.id === g.zone)?.name || g.zone}`;
  if (g.kind === 'drill') return `drill: ${g.sig}`;
  return `talk to ${g.npc}`;
}

function renderQuestRows(container) {
  container.innerHTML = '';
  const held = questCatalog?.held || {};
  const rows = allQuestRows();
  const titleOf = (qid) => rows.find((x) => x.id === qid)?.def.name || qid; // P2 — name a prerequisite
  for (const r of rows) {
    if (questFilter === 'authored' && r.cls !== 'authored') continue;
    if (questFilter === 'override' && !r.overridden) continue;
    if (questFilter === 'board' && r.def.giver) continue;
    if (!['all', 'authored', 'override', 'board'].includes(questFilter) && r.def.giver !== questFilter) continue;
    const row = document.createElement('div'); row.className = 'ed-dlg-rowflex';
    const nm = document.createElement('span'); nm.style.flex = '1';
    const tags = [
      r.cls, r.overridden ? 'override' : null, r.def.disabled ? 'disabled' : null,
      r.def.beats?.length > 1 ? `${r.def.beats.length} pages` : null,        // P2 — dialog beats
      r.def.requires?.length ? `🔒 after ${r.def.requires.map(titleOf).join(', ')}` : null, // P2 — prerequisites
    ].filter(Boolean).join(' · ');
    const home = r.def.giver ? `@${r.def.giver}` : '@board';
    const holders = held[r.id] ? ` · held by ${held[r.id]}` : '';
    // SEC-XSS: every one of these is (or can become) author-typed text.
    nm.innerHTML = `${escapeHtml(r.def.name)} <span class="ed-dlg-hint">Lv${r.def.lvl ?? 1} · ${escapeHtml(questTargetLabel(r.def))} · ${escapeHtml(home)} · ${escapeHtml(tags)}${escapeHtml(holders)}</span>`;
    row.append(nm);
    const edit = document.createElement('button'); edit.className = 'ed-btn'; edit.textContent = 'Edit';
    edit.addEventListener('click', () => openQuestForm({ id: r.id, cls: r.cls, base: r.base, def: r.def }));
    row.append(edit);
    if (r.cls === 'authored') {
      const dis = document.createElement('button'); dis.className = 'ed-btn'; dis.textContent = r.def.disabled ? 'Enable' : 'Disable';
      dis.title = 'Stop offering this quest without deleting it — anyone already carrying it can still finish.';
      dis.addEventListener('click', () => ctx.netSend({ t: 'quests', action: 'disable', id: r.id, on: !r.def.disabled }));
      const del = document.createElement('button'); del.className = 'ed-btn ed-dlg-revoke'; del.textContent = 'Delete';
      del.title = 'Delete this authored quest (refused while any squirrel is still carrying it)';
      del.addEventListener('click', () => ctx.netSend({ t: 'quests', action: 'delete', id: r.id }));
      row.append(dis, del);
    } else if (r.overridden) {
      const rev = document.createElement('button'); rev.className = 'ed-btn ed-dlg-revoke'; rev.textContent = 'Revert';
      rev.title = 'Drop the override and restore the code-defined original for everyone';
      rev.addEventListener('click', () => ctx.netSend({ t: 'quests', action: 'delete', id: r.id }));
      row.append(rev);
    }
    container.appendChild(row);
  }
}

function renderQuestsList(body) {
  body.innerHTML = '';
  const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
  hint.textContent = 'Every quest in the game, code-defined and authored alike. Edit any of them and hang them on any quest-giver, any townsfolk, or the noticeboard — the server sanitizes, clamps rewards to the level band, and broadcasts the change live, so you can press ~ and play it immediately. Chapters keep their place in the story and drills keep their word budget; the server says so if you cross one.';
  body.appendChild(hint);
  if (!questCatalog) {
    const load = document.createElement('div'); load.className = 'ed-dlg-hint'; load.textContent = 'Loading quests…';
    load.classList.add('ed-quests-list');
    body.appendChild(load);
    ctx.netSend({ t: 'quests', action: 'list' });
    return;
  }

  const filter = document.createElement('div'); filter.className = 'ed-dlg-rowflex';
  const givers = [...new Set(allQuestRows().map((r) => r.def.giver).filter(Boolean))].sort();
  for (const [val, label] of [['all', 'All'], ['authored', 'Authored'], ['override', 'Overridden'], ['board', 'Noticeboard'], ...givers.map((g) => [g, g])]) {
    const b = document.createElement('button'); b.className = 'ed-btn' + (val === questFilter ? ' ed-dlg-primary' : ''); b.textContent = label;
    b.addEventListener('click', () => { questFilter = val; renderQuestsList(body); });
    filter.appendChild(b);
  }
  body.appendChild(filter);

  const newRow = document.createElement('div'); newRow.className = 'ed-dlg-rowflex';
  const newB = document.createElement('button'); newB.className = 'ed-btn ed-dlg-primary'; newB.textContent = '＋ New quest';
  newB.addEventListener('click', () => openQuestForm({ id: null, cls: 'authored', base: null, def: { name: '', text: '', lvl: 1, goal: { kind: 'kill', type: '', n: 5 }, rewards: {} } }));
  const count = document.createElement('span'); count.className = 'ed-dlg-hint';
  count.textContent = `${customQuests.length} / ${questCatalog.max} store entries`;
  newRow.append(newB, count);
  body.appendChild(newRow);

  const listEl = document.createElement('div'); listEl.className = 'ed-dlg-list ed-quests-list';
  renderQuestRows(listEl);
  body.appendChild(listEl);
}

function openQuestsDialog() { openDialog('📜 Quests — write, retune and reassign', (body) => renderQuestsList(body)); }

// The create / override / edit form for one quest. `base` is the code def when this row is a code
// quest, so the form can say up front what the invariants pin and what Revert would restore.
function openQuestForm({ id, cls, base, def }) {
  const title = !id ? '📜 New quest' : `📜 Edit ${def.name} (${cls})`;
  openDialog(title, (body) => {
    const mkField = (labelText, input) => {
      const wrap = document.createElement('div'); wrap.className = 'ed-dlg-rowflex';
      const l = document.createElement('span'); l.className = 'ed-dlg-label'; l.style.cssText = 'flex:0 0 110px'; l.textContent = labelText;
      wrap.append(l, input); body.appendChild(wrap); return wrap;
    };
    const locked = document.createElement('div'); locked.className = 'ed-dlg-hint';
    // ACT III FOLD — name the chapter's ACTUAL giver. The spine runs through four acts and several
    // givers now (Old Burr holds 1-12, Old Mast 13-17), so a hint that says "its Old Burr turn-in"
    // over one of the Warden's chapters is simply false, and the author would go looking for a bug
    // that is not there. Resolved from the catalogue's own giver list so the editor and the server
    // are quoting the same NPC; falls back to the raw key if the NPC is not currently placed.
    if (cls === 'chapter') {
      const gk = base.giver || 'oldburr';
      const gname = (questCatalog?.givers || []).find((g) => g.key === gk)?.name || gk;
      locked.textContent = `⛓ Chapter ${base.chapter} of the main story. Its text, level, goal and rewards are yours; its place in the story and its ${gname} turn-in are not, so the server refuses a giver change here.`;
    }
    else if (cls === 'drill') locked.textContent = `⛓ A command-school drill. Its signal, giver and relay are wired to the drill lane; its text is held to ${questCatalog.drillWords} words.`;
    else if (cls === 'nook') locked.textContent = '⛓ On the mandatory onboarding path. Its text may only get shorter than the shipped copy — the 128-word budget is a fence, not a target.';
    if (locked.textContent) body.appendChild(locked);

    const nameI = document.createElement('input'); nameI.type = 'text'; nameI.className = 'ed-tt-input'; nameI.maxLength = 48; nameI.style.flex = '1'; nameI.value = def.name || '';
    mkField('Name', nameI);
    // P2 — DIALOG BEATS live in this one field rather than a repeater: a line containing only
    // `---` starts a new page. One textarea means writing a multi-page offer is writing prose with
    // a page break in it, which is how the author already thinks about it, and it degrades to the
    // shipped single-page behaviour the moment they don't type a separator.
    const BEAT_SEP = /^\s*---\s*$/m;
    const joinBeats = (d) => (Array.isArray(d.beats) && d.beats.length > 1 ? d.beats.join('\n---\n') : (d.text || ''));
    const splitBeats = (s) => String(s || '').split(/^\s*---\s*$/m).map((t) => t.trim()).filter(Boolean);
    const textI = document.createElement('textarea'); textI.className = 'ed-tt-input'; textI.rows = 4; textI.style.flex = '1'; textI.value = joinBeats(def);
    // maxLength is PER PAGE server-side (600), so the box can't carry the browser's single cap.
    textI.maxLength = 600 * (questCatalog.beatsMax || 1);
    mkField('Flavor text', textI);
    const lvlI = document.createElement('input'); lvlI.type = 'number'; lvlI.min = '1'; lvlI.max = '99'; lvlI.className = 'ed-tt-input'; lvlI.style.width = '72px'; lvlI.value = String(def.lvl ?? 1);
    mkField('Level (Lv+)', lvlI);

    const goal = { ...(def.goal || {}) };
    const kindSel = document.createElement('select'); kindSel.className = 'ed-tt-input';
    for (const k of ['kill', 'gather', 'deliver', 'deliverzone', 'talk']) { const o = document.createElement('option'); o.value = k; o.textContent = k; kindSel.appendChild(o); }
    kindSel.value = goal.kind === 'drill' ? 'kill' : (goal.kind || 'kill');
    kindSel.disabled = cls === 'drill';
    mkField('Type', kindSel);
    const targetSel = document.createElement('select'); targetSel.className = 'ed-tt-input'; targetSel.style.flex = '1';
    targetSel.disabled = cls === 'drill';
    mkField('Target', targetSel);
    const nI = document.createElement('input'); nI.type = 'number'; nI.min = '1'; nI.max = '99'; nI.className = 'ed-tt-input'; nI.style.width = '72px'; nI.value = String(goal.n ?? 1);
    const nRow = mkField('Count', nI);

    // Targets come from LIVE SERVER DATA, never a free-text field: an enemy that actually spawns,
    // a base that is actually obtainable, an NPC that is actually placed, a zone that exists. The
    // server refuses the rest anyway — this is what stops the author authoring one by accident.
    const fillTargets = () => {
      const k = kindSel.value;
      const opts = k === 'kill' ? questCatalog.enemies.map((e) => [e.id, e.name + (e.boss ? ' (boss)' : '')])
        : k === 'gather' ? questCatalog.bases.map((b) => [b.id, b.name])
        : k === 'deliver' ? questCatalog.deliverTargets.map((n) => [n.key, `${n.name} — ${n.kind} (${n.zone})`])
        : k === 'deliverzone' ? questCatalog.zones.map((z) => [z.id, z.name + (z.level ? ` (Lv${z.level[0]}+)` : '')])
        : questCatalog.talkTargets.map((n) => [n.key, `${n.name} (${n.zone})`]);
      targetSel.innerHTML = '';
      for (const [v, t] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = t; targetSel.appendChild(o); }
      const cur = goal.type || goal.base || goal.npc || goal.zone;
      if (cur && opts.some(([v]) => v === cur)) targetSel.value = cur;
      nRow.style.display = (k === 'kill' || k === 'gather') ? '' : 'none';
    };
    fillTargets();

    // HOME — the noticeboard, or any eligible giver. This is the owner's "assign any quest to any
    // NPC" control; the list mirrors the server's eligibility rules: quest-givers, townsfolk (the
    // latter escalated by the store on save), and — since P2 — SHOPKEEPERS AND BANKERS, whose
    // windows grew the same offer/turn-in block the dialog has. The mercenary captain is still out:
    // that window is one hiring decision and a quest offer inside it reads as a second one.
    const giverSel = document.createElement('select'); giverSel.className = 'ed-tt-input'; giverSel.style.flex = '1';
    { const o = document.createElement('option'); o.value = ''; o.textContent = '📌 Noticeboard (no giver)'; giverSel.appendChild(o); }
    for (const g of questCatalog.givers) { const o = document.createElement('option'); o.value = g.key; o.textContent = `${g.name} — ${g.kind}${g.custom ? ' (custom)' : ''} (${g.zone})`; giverSel.appendChild(o); }
    if (def.giver && !questCatalog.givers.some((g) => g.key === def.giver)) { const o = document.createElement('option'); o.value = def.giver; o.textContent = `${def.giver} (not placed)`; giverSel.appendChild(o); }
    giverSel.value = def.giver || '';
    giverSel.disabled = cls === 'chapter' || cls === 'drill';
    mkField('Given by', giverSel);

    // P2 — PREREQUISITES. A multi-select over every quest in the game except this one. The server
    // refuses a cycle, a missing id and a disabled prerequisite, so this list is convenience; what
    // it buys is that the author picks from real quests instead of typing an id.
    const reqSel = document.createElement('select'); reqSel.className = 'ed-tt-input'; reqSel.style.flex = '1';
    reqSel.multiple = true; reqSel.size = 4;
    for (const r of allQuestRows()) {
      if (r.id === id) continue;
      const o = document.createElement('option'); o.value = r.id;
      o.textContent = `${r.def.name} (${r.id}${r.def.disabled ? ', disabled' : ''})`;
      o.selected = (def.requires || []).includes(r.id);
      reqSel.appendChild(o);
    }
    reqSel.disabled = cls === 'chapter' || cls === 'drill';
    if (!reqSel.disabled) mkField('Requires first', reqSel);

    const rw = def.rewards || {};
    const xpI = document.createElement('input'); xpI.type = 'number'; xpI.min = '0'; xpI.className = 'ed-tt-input'; xpI.style.width = '96px'; xpI.value = String(rw.xp ?? 0);
    const acI = document.createElement('input'); acI.type = 'number'; acI.min = '0'; acI.className = 'ed-tt-input'; acI.style.width = '96px'; acI.value = String(rw.acorns ?? 0);
    mkField('Reward XP', xpI); mkField('Reward acorns', acI);
    const itemSel = document.createElement('select'); itemSel.className = 'ed-tt-input'; itemSel.style.flex = '1';
    { const o = document.createElement('option'); o.value = ''; o.textContent = '(no item)'; itemSel.appendChild(o); }
    for (const b of questCatalog.bases) { const o = document.createElement('option'); o.value = b.id; o.textContent = b.name; itemSel.appendChild(o); }
    itemSel.value = rw.item?.b || '';
    const gtI = document.createElement('input'); gtI.type = 'number'; gtI.min = '0'; gtI.max = '6'; gtI.className = 'ed-tt-input'; gtI.style.width = '72px'; gtI.value = String(rw.gearTier ?? 0);
    if (cls !== 'drill') { mkField('Reward item', itemSel); mkField('Gear tier (0–6)', gtI); }

    const repI = document.createElement('input'); repI.type = 'checkbox'; repI.checked = !!def.repeatable;
    if (cls === 'authored') mkField('Repeatable', repI);

    // LIVE HINTS — the item form's updateBounds, applied to prose and to the reward band.
    const hints = document.createElement('div'); hints.className = 'ed-dlg-hint'; body.appendChild(hints);
    const updateHints = () => {
      const lvl = Math.max(1, Math.min(99, parseInt(lvlI.value, 10) || 1));
      const lines = [];
      // The band is DERIVED server-side from the shipped chapter curve. The client names the
      // nearest chapter at this level rather than duplicating the maths — one source, no drift.
      const near = (questCatalog.code || []).filter((c) => c.cls === 'chapter' && c.lvl <= lvl).pop();
      if (near) lines.push(`At Lv${lvl} the reward band comes off the chapter curve (nearest: "${near.name}" pays ${near.rewards.xp || 0} XP / ${near.rewards.acorns || 0} acorns). The server clamps anything past 1.5× it.`);
      const w = wordCount(textI.value.replace(BEAT_SEP, ' '));
      const pages = splitBeats(textI.value);
      if (cls === 'drill') lines.push(`Text: ${w} / ${questCatalog.drillWords} words — over budget is REFUSED (test/questschool.mjs pins it). A drill is one page; separators are ignored.`);
      else if (cls === 'nook' && base) lines.push(`Text: ${w} words — must stay at or under ${base.textWords} (the shipped copy, counted across ALL pages). Shorter is always allowed.`);
      else lines.push(`Text: ${w} words across ${pages.length || 1} page${pages.length === 1 ? '' : 's'} — put "---" on its own line to start a new one (max ${questCatalog.beatsMax || 4}, 600 characters each). Players click Next through the pages, then Accept.`);
      if (pages.length > (questCatalog.beatsMax || 4)) lines.push(`⚠ ${pages.length} pages — the server keeps the first ${questCatalog.beatsMax || 4} and drops the rest.`);
      const reqCount = [...reqSel.selectedOptions].length;
      if (reqCount > (questCatalog.requiresMax || 4)) lines.push(`⚠ ${reqCount} prerequisites — the server keeps the first ${questCatalog.requiresMax || 4}.`);
      else if (reqCount) lines.push(`🔒 Locked until ${reqCount} other quest${reqCount === 1 ? ' is' : 's are'} finished. The server refuses a loop and names it.`);
      if (giverSel.value === 'burrnip') lines.push('⚠ Burrnip\'s nook is ONE-WAY — a player who has left the First Hollow can never come back for this.');
      if (['burrnip', 'sprig', 'oldburr'].includes(giverSel.value)) lines.push('⚠ This giver runs a command-school lane; their optional drills wait until this quest is finished.');
      hints.innerHTML = lines.map((l) => escapeHtml(l)).join('<br>');
    };
    for (const el2 of [lvlI, textI, xpI, acI]) el2.addEventListener('input', updateHints);
    giverSel.addEventListener('change', updateHints);
    reqSel.addEventListener('change', updateHints);
    kindSel.addEventListener('change', () => { fillTargets(); updateHints(); });
    updateHints();

    const actions = document.createElement('div'); actions.className = 'ed-dlg-rowflex';
    const save = document.createElement('button'); save.className = 'ed-btn ed-dlg-primary'; save.textContent = '💾 Save quest';
    save.addEventListener('click', () => {
      const k = kindSel.value;
      const outGoal = k === 'kill' ? { kind: k, type: targetSel.value, n: parseInt(nI.value, 10) || 1 }
        : k === 'gather' ? { kind: k, base: targetSel.value, n: parseInt(nI.value, 10) || 1 }
        : k === 'deliverzone' ? { kind: k, zone: targetSel.value }
        : { kind: k, npc: targetSel.value };
      const pages = splitBeats(textI.value);
      const outDef = {
        // `text` and `beats` are sent together and the SERVER decides: it forces text = beats[0],
        // so the two can never disagree even if this client's split is wrong.
        name: nameI.value, text: pages[0] ?? textI.value, beats: pages,
        requires: reqSel.disabled ? undefined : [...reqSel.selectedOptions].map((o) => o.value),
        lvl: parseInt(lvlI.value, 10) || 1,
        goal: cls === 'drill' ? (def.goal || outGoal) : outGoal,
        giver: giverSel.value || undefined,
        rewards: {
          xp: parseInt(xpI.value, 10) || 0, acorns: parseInt(acI.value, 10) || 0,
          ...(itemSel.value && cls !== 'drill' ? { item: { b: itemSel.value } } : {}),
          ...(cls !== 'drill' && (parseInt(gtI.value, 10) || 0) ? { gearTier: parseInt(gtI.value, 10) } : {}),
        },
        repeatable: cls === 'authored' ? repI.checked : undefined,
        order: def.order ?? 0,
      };
      ctx.netSend({ t: 'quests', action: 'save', id: id || undefined, def: outDef });
      ctx.toast('📜 Saving quest…');
      openQuestsDialog(); // back to the list; the server reply/broadcast refreshes it
    });
    const back = document.createElement('button'); back.className = 'ed-btn'; back.textContent = '← Back'; back.addEventListener('click', openQuestsDialog);
    actions.append(save, back);
    body.appendChild(actions);
  });
}

// The reply to a list/save/disable/delete. A refusal is surfaced VERBATIM — the server's reasons
// are written to be read by the author (they name the invariant and, where relevant, the numbers).
function onQuestsReply(msg) {
  if (!msg) return;
  if (msg.catalog) questCatalog = msg.catalog;
  if (Array.isArray(msg.quests)) setQuests(msg.quests);
  if (msg.ok === false && msg.reason) { ctx.toast('📜 ' + msg.reason); return; }
  for (const w of msg.warnings || []) ctx.toast('📜 ' + w);
  if (msg.reverted) ctx.toast('📜 Override reverted — the code-defined original is back.');
  const listEl = dialogOpen() && els.dialog.querySelector('.ed-quests-list');
  if (listEl) renderQuestsList(els.dialog.querySelector('.ed-dlg-body'));
}

// Another dev's edit landed (or our own broadcast came back). Refresh the mirror, and re-ask for
// the catalogue if the list is open: holder counts and escalated givers can both have moved.
function onQuestsUpdated(list) {
  setQuests(list);
  if (dialogOpen() && els.dialog.querySelector('.ed-quests-list')) ctx.netSend({ t: 'quests', action: 'list' });
}

// The owner's reply to a create/override/update/delete/icon edit — surface a refusal; the data
// update arrives for everyone via `itemsupdated`, so nothing to apply here on success.
function onItemsReply(msg) { if (msg && msg.ok === false && msg.reason) ctx.toast('⚔️ ' + msg.reason); }

// A global item-store change landed (our own edit or another owner's). net.js already re-merged the
// store over BASES; refresh the store mirror + the Items list if it's open (never yank an open form).
function onItemsUpdated(list) {
  if (Array.isArray(list)) setItems(list);
  if (dialogOpen()) { const listEl = els.dialog.querySelector('.ed-items-list'); if (listEl) renderItemRows(listEl); }
}

// Lightweight CLIENT PNG pre-check (UX only — server/pngvalidate.js is the real gate): magic bytes +
// IHDR dims + size, so the owner gets instant feedback before a doomed upload.
function clientPngCheck(buf) {
  const b = new Uint8Array(buf);
  if (b.length > 64 * 1024) return { ok: false, reason: 'Icon too large — keep it under 64KB.' };
  if (b.length < 33) return { ok: false, reason: 'Not a valid PNG.' };
  const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (b[i] !== SIG[i]) return { ok: false, reason: 'Only PNG images are allowed.' };
  const dv = new DataView(buf);
  if (dv.getUint32(8) !== 13 || String.fromCharCode(b[12], b[13], b[14], b[15]) !== 'IHDR') return { ok: false, reason: 'Malformed PNG.' };
  const w = dv.getUint32(16), h = dv.getUint32(20);
  if (w <= 0 || h <= 0 || w > 256 || h > 256) return { ok: false, reason: 'Icon must be 256×256 pixels or smaller.' };
  return { ok: true, width: w, height: h };
}
function abToBase64(buf) {
  const bytes = new Uint8Array(buf); let bin = ''; const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(bin);
}

// --- shared modal dialog (replaces window.prompt for the owner-facing flows) ---
// A dialog body may claim ONE teardown callback (onDialogClose) for anything that outlives the
// DOM it built — today only the 👁 Players auto-refresh interval. It fires on every way a dialog
// goes away: the ✕, Esc, and openDialog replacing the body wholesale (which is not a close call at
// all, and is exactly how a timer would otherwise be orphaned pointing at a detached element).
let dialogCleanup = null;
function runDialogCleanup() {
  const fn = dialogCleanup; dialogCleanup = null;
  if (fn) { try { fn(); } catch (e) { console.error('dialog cleanup failed:', e); } }
}
function onDialogClose(fn) { dialogCleanup = fn; }
function openDialog(title, buildBody) {
  const d = els.dialog;
  if (!d) return;
  runDialogCleanup(); // before buildBody — which may claim the next one
  d.innerHTML = '';
  const head = document.createElement('div'); head.className = 'ed-dlg-head';
  const h = document.createElement('span'); h.textContent = title; head.appendChild(h);
  const x = document.createElement('button'); x.className = 'ed-btn ed-dlg-x'; x.textContent = '✕'; x.title = 'Close (Esc)';
  x.addEventListener('click', closeDialog); head.appendChild(x);
  d.appendChild(head);
  const body = document.createElement('div'); body.className = 'ed-dlg-body';
  buildBody(body, closeDialog);
  d.appendChild(body);
  d.style.display = 'block';
  const inp = d.querySelector('input'); if (inp) setTimeout(() => inp.focus(), 30);
}
function closeDialog() { runDialogCleanup(); if (els.dialog) { els.dialog.style.display = 'none'; els.dialog.innerHTML = ''; } }
function dialogOpen() { return !!(els.dialog && els.dialog.style.display !== 'none'); }

function setTool(id) {
  state.tool = id;
  state.cycle = null;
  state.hoverStack = [];
  state.placeElev = 0; // reset the placement ghost height when switching tools
  state.brickLift = 0;
  cancelPath(); // drop any half-drawn path bridge when leaving the tool
  hideStackMenu(); renderStackChip(); // depth affordances are Select/Move-only
  clearGhost();
  clearBrickGhost();
  if (els.propkind) els.propkind.style.display = id === 'prop' ? '' : 'none';
  if (els.entkind) els.entkind.style.display = id === 'entity' ? '' : 'none';
  if (els.poikind) els.poikind.style.display = id === 'poi' ? '' : 'none';
  if (els.hutroof) els.hutroof.style.display = (id === 'poi' && state.poiKind === 'huts') ? '' : 'none';
  if (els.treectl) els.treectl.style.display = (id === 'poi' && state.poiKind === 'canopyTrees') ? '' : 'none';
  if (id !== 'poi') state.lanternA = null; // a half-hung lantern string does not survive a tool change
  if (els.deckh) els.deckh.style.display = (id === 'deck' || id === 'erase' || id === 'ramp' || id === 'pathbridge') ? '' : 'none'; // §3: contextual (ramp/pathbridge use build ↕ as their top height)
  if (els.deckmat) els.deckmat.style.display = (id === 'deck' || id === 'brick' || id === 'stair' || id === 'span' || id === 'pathbridge') ? '' : 'none'; // bricks are structures: same material vocabulary
  if (els.floormat) els.floormat.style.display = id === 'floor' ? '' : 'none'; // WP-A: floor material picker
  if (els.brickctl) { els.brickctl.style.display = id === 'brick' ? '' : 'none'; syncBrickCtl(); }
  if (els.pathw) els.pathw.style.display = id === 'pathbridge' ? '' : 'none';
  if (els.rise) els.rise.style.display = (id === 'stair' || id === 'pathbridge') ? '' : 'none';
  if (els.brush) {
    const terrain = id === 'floor' || id === 'wall' || id === 'height' || id === 'tiletype';
    els.brush.style.display = terrain ? '' : 'none';
    if (els.fill) els.fill.style.display = (id === 'floor' || id === 'wall') ? '' : 'none'; // height / tiletype don't flood
    if (els.hmode) els.hmode.style.display = id === 'height' ? '' : 'none';
  }
  if (els.ttPanel) { // WP-B: the tile-type registry panel rides with its tool
    els.ttPanel.style.display = id === 'tiletype' ? '' : 'none';
    if (id === 'tiletype') rebuildTileTypePanel();
    positionRightRail(); // keep it docked below the inspector (never stacked on it)
  }
  updatePaletteUI();
  highlightTools(id);
  // Picking a manipulation tool tucks the Create palette away; creation tools leave it
  // open so you can keep placing and switch types (the ＋ Create button toggles it).
  if (MANIP_TOOL_IDS.includes(id)) closeCreatePalette();
  updateStatus();
}
// --- WP-B: the Tile Type registry panel ------------------------------------------------
// A compact in-toolbar list: pick a type to paint, add a starter or a blank one, and edit
// the selected type's name / color / walkable / rise inline. Every registry mutation is one
// undo step and re-meshes (a walkable-toggle or recolor shows live, and the reachability
// ribbon re-evaluates against the new walkability — HZ-2).
function rebuildTileTypePanel() {
  if (!els.ttList) return;
  const d = ctx.getDungeon && ctx.getDungeon();
  const types = (d && d.tileTypes) || [];
  const have = new Set(types.map((t) => t.key));
  els.ttList.innerHTML = '';
  const opt = (val, txt) => { const o = document.createElement('option'); o.value = val; o.textContent = txt; els.ttList.appendChild(o); };
  opt('0', '— erase (plain floor)');
  for (const t of types) opt(String(t.id), `${t.label}${t.walkable === false ? ' ⛔' : ''}${t.climbable ? ' 🧗' : ''}${t.damage ? ` 💥${t.damage}/s` : ''}${t.slowMult ? ` 🐌×${t.slowMult}` : ''}`); // WP-C: tag hazard flags beside walk/climb
  const missing = STARTER_TILE_TYPES.filter((s) => !have.has(s.key));
  if (missing.length) { const og = document.createElement('optgroup'); og.label = 'Add a starter'; for (const s of missing) { const o = document.createElement('option'); o.value = 'starter:' + s.key; o.textContent = s.label + ' ＋'; og.appendChild(o); } els.ttList.appendChild(og); }
  opt('new', '＋ New blank type…');
  els.ttList.value = state.tileType ? String(state.tileType) : '0';
  syncTileTypeEditor();
}
function selectedTileTypeDef() {
  const d = ctx.getDungeon && ctx.getDungeon();
  return state.tileType && d && d.tileTypes ? d.tileTypes.find((t) => t.id === state.tileType) : null;
}
function syncTileTypeEditor() {
  const def = selectedTileTypeDef();
  if (!els.ttEditor) return;
  els.ttEditor.style.display = def ? '' : 'none';
  if (!def) return;
  els.ttLabel.value = def.label;
  els.ttColor.value = '#' + (tileTypeHex(def, floorHex) >>> 0).toString(16).padStart(6, '0').slice(-6);
  els.ttWalk.checked = def.walkable !== false;
  els.ttClimb.checked = !!def.climbable;
  // PARITY — climbTop. The registry has carried it since climbing shipped and only code could
  // write it; an empty field means ABSENT (auto-resolve), not zero, which is why it reads back
  // as '' rather than '0' and why the row hides for a type that cannot be climbed at all.
  if (els.ttTop) {
    els.ttTop.value = Number.isFinite(def.climbTop) ? String(def.climbTop) : '';
    if (els.ttTopRow) els.ttTopRow.style.display = def.climbable ? '' : 'none';
  }
  if (els.ttTrunk) {
    els.ttTrunk.value = Number.isFinite(def.trunkH) ? String(def.trunkH) : '';
    if (els.ttTrunkRow) els.ttTrunkRow.style.display = def.climbable ? '' : 'none';
  }
  els.ttDelta.value = String(def.heightDelta || 0);
  els.ttDamage.value = String(def.damage || 0);   // WP-C: absent → 0 (harmless)
  els.ttSlow.value = String(def.slowMult || 1);    // WP-C: absent → 1 (normal speed)
}
function onTileTypePick() {
  const v = els.ttList.value;
  if (v === '0') { state.tileType = 0; syncTileTypeEditor(); updateStatus(); return; }
  if (v === 'new') { pushUndo(); state.tileType = addTileType(ctx.getDungeon(), { label: 'New type', hex: 0x8a7f6a }); afterEdit(); rebuildTileTypePanel(); return; }
  if (v.startsWith('starter:')) {
    const s = STARTER_TILE_TYPES.find((x) => x.key === v.slice(8));
    if (s) { pushUndo(); state.tileType = addTileType(ctx.getDungeon(), s); afterEdit(); rebuildTileTypePanel(); ctx.toast(`Added ${s.label} to this zone's palette.`); }
    return;
  }
  state.tileType = Number(v) || 0;
  syncTileTypeEditor();
  updateStatus();
}
function editSelectedTileType(patch) {
  if (!state.tileType) return;
  pushUndo();
  updateTileType(ctx.getDungeon(), state.tileType, patch);
  afterEdit(); // re-mesh: recolor / walkable / rise show live and the reachability ribbon re-checks
  rebuildTileTypePanel();
}
// Brush radius cap raised 6 to 12 (WP-D). Measured on the largest zone (drey, now 104 by 104 =
// 10816 tiles after the Treehouse Drey relayout, 84 by 84 = 7056 when this was measured):
// the paint loop stays sub-millisecond even at radius 16 (861 cells), and the cost
// that actually gates an edit — the full-zone re-mesh (~4–8 ms) and the whole-zone undo
// snapshot — are both brush-INDEPENDENT, so a bigger brush adds no measurable frame cost.
// 12 (a 25×25 footprint) is the usability ceiling for maps this size, not a perf one.
const BRUSH_MAX = 12;
function setBrush(n) {
  state.brushSize = Math.max(0, Math.min(BRUSH_MAX, n | 0));
  // EDITOR E2E F16: the stored value is a radius (0 = one tile), and "1" painted a 3-wide patch;
  // the readout now shows the width the brush actually paints.
  if (els.br) els.br.textContent = String(2 * state.brushSize + 1);
  updateStatus();
}
function setPathWidth(n) {
  state.pathWidth = Math.max(1, Math.min(5, n | 0));
  if (els.pw) els.pw.textContent = String(state.pathWidth);
  if (state.tool === 'pathbridge' && state.path) updatePathPreview(); // live-rewiden the ghost
  updateStatus();
}
function cycleHeightMode() {
  const modes = ['raise', 'flatten', 'smooth'];
  state.heightMode = modes[(modes.indexOf(state.heightMode) + 1) % modes.length];
  if (els.hmode) els.hmode.textContent = { raise: '⬍ raise', flatten: '▬ flatten', smooth: '∿ smooth' }[state.heightMode];
  ctx.toast(`Height mode: ${state.heightMode}${state.heightMode === 'raise' ? ' (Shift = lower)' : ''}`);
  updateStatus();
}
// Show the color swatch only when a primitive kind is armed on the Place tool.
function updatePaletteUI() {
  if (!els.propcolor) return;
  const [cls, kind] = state.placeKind.split(':');
  const isPrim = state.tool === 'prop' && cls === 'prop' && PROP_CATALOG[kind] && PROP_CATALOG[kind].category === 'primitive';
  els.propcolor.style.display = isPrim ? '' : 'none';
  if (els.hutroof) els.hutroof.style.display = (state.tool === 'poi' && state.poiKind === 'huts') ? '' : 'none';
  if (els.treectl) els.treectl.style.display = (state.tool === 'poi' && state.poiKind === 'canopyTrees') ? '' : 'none';
}
// EDITOR E2E F29: the rise per step for stairs and path bridges. 0.5 is the town's own convention
// (the Drey's stairs). It was capped at 0.6 while the client slipped under 0.75 treads (tree-world
// F28); with that fixed (main.js standLayerH, test/stairwalk.mjs) the cap is the engine's own step,
// STEP_MAX, so a stair the editor lays is exactly as steep as the walker allows and no steeper.
const RISE_MIN = 0.25, RISE_MAX = STEP_MAX;
function setRise(r) {
  state.rise = Math.max(RISE_MIN, Math.min(RISE_MAX, Math.round(r * 20) / 20));
  if (els.riseV) els.riseV.textContent = state.rise.toFixed(2);
}
function setDeckHeight(h) {
  state.deckHeight = Math.max(0, Math.round(h / 0.75) * 0.75);
  els.h.value = String(+state.deckHeight.toFixed(2));
  updateStatus();
}

// --- keyboard (active only in edit mode) ------------------------------------
function onKey(e) {
  if (!state.active) return;
  // While a dialog is open, only Esc closes it — every other key goes to its inputs
  // (so you can type a map name containing '?' etc. without triggering hotkeys).
  if (dialogOpen()) {
    if (e.key === 'Escape') { closeDialog(); e.stopPropagation(); }
    return;
  }
  // EDITOR E2E F25: a key typed into a field (chat, a tile-type name, the colour box) is text, not a
  // hotkey: '1' typed into the chat used to switch tools, and W (camera fly) typed into the field.
  const tg = e.target;
  // (Text fields only: a focused dropdown, checkbox or colour box keeps the hotkeys, so picking a
  // prop kind and then pressing 3 still arms the platform tool.)
  if (tg && (tg.tagName === 'TEXTAREA' || tg.isContentEditable || (tg.tagName === 'INPUT' && /^(text|number|search|email|url|tel)$/i.test(tg.type || 'text')))) {
    if (e.key === 'Escape') { tg.blur(); e.stopPropagation(); }
    return;
  }
  if (e.key === '?') { toggleHelp(); e.stopPropagation(); return; }
  // Path Bridge draw mode owns Enter (commit) and Esc (cancel this path first).
  if (state.tool === 'pathbridge' && state.path) {
    if (e.key === 'Enter') { commitPath(); e.stopPropagation(); e.preventDefault(); return; }
    if (e.key === 'Escape') { cancelPath(); ctx.toast('Path bridge cancelled.'); e.stopPropagation(); return; }
  }
  if (e.key === 'Escape') {
    if (state.lanternA) { state.lanternA = null; updateStatus(); ctx.toast('Lantern string cancelled.'); e.stopPropagation(); return; }
    if (createPaletteOpen()) { closeCreatePalette(); e.stopPropagation(); return; }
    if (els.help && els.help.style.display === 'block') { els.help.style.display = 'none'; e.stopPropagation(); return; }
    if (state.sel.length) { state.sel = []; refreshSel(); updateStatus(); e.stopPropagation(); return; }
    // EDITOR E2E F6: Esc with nothing left to clear used to LEAVE the editor, a surprise reported by
    // both builders (one was closing a dropdown). Leaving is ▶ Play or 🛠.
    ctx.toast('Nothing to clear. ▶ Play (or 🛠) leaves the editor.');
    e.stopPropagation(); e.preventDefault(); return;
  }
  // EDITOR E2E F25: Enter belongs to the editor while it is open (the path bridge uses it above).
  // It used to fall through to the game, open the chat and focus it, and the next WASD typed there.
  if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); return; }
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.code === 'KeyZ') { e.shiftKey ? redo() : undo(); e.stopPropagation(); e.preventDefault(); return; }
  if (mod && e.code === 'KeyY') { redo(); e.stopPropagation(); e.preventDefault(); return; }
  // Save had no key at all: it was a button in a toolbar row that also holds Export, AI and Play,
  // and the only prompt to press it was a dot in the status bar. Ctrl/Cmd+S is what every hand
  // reaches for; preventDefault stops the browser's own Save Page dialog taking the keystroke.
  if (mod && e.code === 'KeyS') { doSave('save'); e.stopPropagation(); e.preventDefault(); return; }
  if (mod && e.code === 'KeyA') { selectAll(); e.stopPropagation(); e.preventDefault(); return; }
  if (mod && e.code === 'KeyC') { copySelection(); e.stopPropagation(); e.preventDefault(); return; }
  if (mod && e.code === 'KeyV') { pasteSelection(); e.stopPropagation(); e.preventDefault(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { deleteSelection(); e.stopPropagation(); return; }
  // Vertical nudge of the whole selection (WP-C): Q/E and PgDn/PgUp lower/raise a step; [ ]
  // are legacy aliases. Q/E only fire when something is selected, so an empty selection lets
  // them fall through to main.js's camera spin.
  // A brick SELECTION takes Q/E as column raise/lower: nudgeSelection moves platforms, tiles and
  // props by an absolute height, which a brick — pinned to the lattice by the grounded rule —
  // cannot do. Adding or removing a course is the same gesture's meaning for a column.
  const lanternSel = state.sel.length === 1 && state.sel[0].kind === 'poi' && selToPoiHandle(state.sel[0]);
  if ((e.code === 'KeyE' || e.key === 'PageUp' || e.code === 'KeyQ' || e.key === 'PageDown') && lanternSel && lanternSel.kind === 'lantern') {
    nudgeLantern(lanternSel, (e.code === 'KeyE' || e.key === 'PageUp') ? 0.75 : -0.75);
    e.stopPropagation(); e.preventDefault(); return;
  }
  if (e.code === 'KeyE' || e.key === 'PageUp') { if (state.tool === 'pathbridge') { adjustPathHeight(0.75); e.stopPropagation(); e.preventDefault(); return; } if (state.tool === 'brick') { adjustBrickLift(1); e.stopPropagation(); e.preventDefault(); return; } if (state.tool === 'prop') { adjustGhostElev(0.75); e.stopPropagation(); e.preventDefault(); return; } if (hasKind('brick')) { raiseBrickColumns(1); e.stopPropagation(); e.preventDefault(); return; } if (state.sel.length) { nudgeSelection(0.75); e.stopPropagation(); e.preventDefault(); return; } }
  if (e.code === 'KeyQ' || e.key === 'PageDown') { if (state.tool === 'pathbridge') { adjustPathHeight(-0.75); e.stopPropagation(); e.preventDefault(); return; } if (state.tool === 'brick') { adjustBrickLift(-1); e.stopPropagation(); e.preventDefault(); return; } if (state.tool === 'prop') { adjustGhostElev(-0.75); e.stopPropagation(); e.preventDefault(); return; } if (hasKind('brick')) { raiseBrickColumns(-1); e.stopPropagation(); e.preventDefault(); return; } if (state.sel.length) { nudgeSelection(-0.75); e.stopPropagation(); e.preventDefault(); return; } }
  if (e.key === ']') { if (hasKind('brick')) { raiseBrickColumns(1); e.stopPropagation(); return; } nudgeSelection(0.75); e.stopPropagation(); return; }
  if (e.key === '[') { if (hasKind('brick')) { raiseBrickColumns(-1); e.stopPropagation(); return; } nudgeSelection(-0.75); e.stopPropagation(); return; }
  if (e.code === 'KeyR') {
    if (state.tool === 'brick' && isOrientedShape(state.brickShape)) { rotateBrickOrient(); e.stopPropagation(); return; }
    if (hasKind('brick')) { rotateBrickOrient(); retypeSelectedBricks({ o: state.brickOrient }); e.stopPropagation(); return; }
    rotateSelection(Math.PI / 8); e.stopPropagation(); return;
  }
  if (e.key === '+' || e.key === '=') { scaleSelection(1.15); e.stopPropagation(); return; }
  if (e.key === '-' || e.key === '_') { scaleSelection(1 / 1.15); e.stopPropagation(); return; }
  // WASD intentionally fall through (uncaught) so main.js flies the camera with them.
  if (TOOL_KEYS[e.code]) { setTool(TOOL_KEYS[e.code]); e.stopPropagation(); }
}
function selectAll() {
  const d = ctx.getDungeon();
  const want = (k) => state.layer === 'all' || KIND_LAYER[k] === state.layer;
  const all = [];
  if (want('prop')) for (const p of d.props || []) all.push({ kind: 'prop', id: p.id });
  if (want('decor')) for (const r of d.decor || []) all.push({ kind: 'decor', id: r.id });
  if (want('entity')) for (const g of ['npcs', 'stations']) for (const key of Object.keys((d.pois && d.pois[g]) || {})) all.push({ kind: 'entity', group: g, key });
  if (want('mob')) for (const s of (d.pois && d.pois.spawns) || []) all.push({ kind: 'mob', id: s.id });
  if (want('loot')) for (const l of (d.pois && Array.isArray(d.pois.loot) ? d.pois.loot : [])) all.push({ kind: 'loot', tx: l.tx, ty: l.ty });
  if (want('poi')) for (const h of state.poiHandles || []) all.push({ kind: 'poi', path: h.path, i: h.i, end: h.end, pkind: h.kind });
  state.sel = all;
  refreshSel();
  updateStatus();
  ctx.toast(`Selected ${all.length} ${state.layer === 'all' ? 'objects' : state.layer}.`);
}

// --- lifecycle ---------------------------------------------------------------
function enter() {
  if (!state.enabled || state.active) return;
  state.active = true;
  state.undo.length = 0; state.redo.length = 0;
  // EDITOR E2E F22: re-entering the editor used to clear the unsaved marker although nothing was
  // saved, and the map-switch guard reads that flag, so the next switch dropped the edits without
  // a prompt. The flag now belongs to the dungeon object it was set on: same object (nothing has
  // reloaded the map since you left) means the edits are still unsaved.
  state.sel = []; state.dirty = !!state.dirtyDungeon && state.dirtyDungeon === ctx.getDungeon(); state.cycle = null;
  document.body.classList.add('editing');
  chrome.style.display = 'block';
  if (ctx.resumeCamera) ctx.resumeCamera(); else if (ctx.resetCamera) ctx.resetCamera();
  refreshEntityMarkers();
  refreshSel();
  startPulse();
  validate();
  syncZonePicker();
  updateStatus();
  updateSizeMeter(true); // immediate — the owner opening the editor shouldn't see a stale "—"
  ctx.toast('🛠 Editor ON — Move grabs/cycles assets · Shift/Ctrl toggle · WASD fly');
  offerLocalDraft();
  // HZ-EditGod: tell the server a real editor session is open — server-owned p.editing gates
  // enemy target acquisition + damagePlayer (owner-gated server-side too, in handleEditMode;
  // this send is additive and harmless for anyone whose 🛠 access got revoked mid-session).
  ctx.netSend?.({ t: 'editmode', on: true });
}
// Re-sync the editor to a freshly-loaded map (after a picker switch / new-map create).
function refresh() {
  if (!state.active) return;
  state.sel = []; state.undo.length = 0; state.redo.length = 0; state.cycle = null; state.dirty = false; state.dirtyDungeon = null;
  state.tileType = 0; // WP-B: a type id is per-zone; drop the paint selection on a zone switch
  if (state.tool === 'tiletype') rebuildTileTypePanel();
  refreshEntityMarkers();
  refreshSel();
  if (ctx.resetCamera) ctx.resetCamera();
  validate();
  syncZonePicker();
  updateStatus();
  updateSizeMeter(true); // immediate — a zone switch must show THAT zone's size, not the old one for 150ms
  offerLocalDraft();
  // HZ-EditGod: the server clears p.editing on EVERY travel() (any zone change), including the
  // editor's own zone-picker switch that lands us here — re-affirm it now that we're back and
  // still actively editing, so a picker-driven map switch doesn't silently drop the invuln flag.
  ctx.netSend?.({ t: 'editmode', on: true });
}
// EDITOR E2E M6: leaving the editor with unsaved changes. ▶ Play does not save, and those edits
// exist only in this browser: the server and every other player still have the saved map, so
// walking on unsaved geometry rubber-bands and unsaved NPCs and mobs never appear. The old exit
// toast said the edits "stay live until you reload", which reads as the opposite. Ask instead,
// the same three-way question the map picker asks (K2).
function requestExit() {
  if (!state.active) return;
  if (!state.dirty) { exit(); return; }
  openDialog('▶ Play with unsaved changes?', (body, close) => {
    const hint = document.createElement('div'); hint.className = 'ed-dlg-hint';
    hint.textContent = 'Your changes are only on your screen until you save. The server and every other player still have the saved map, so new NPCs and mobs will not appear, and walking on new ground may snap you back.';
    body.appendChild(hint);
    const save = document.createElement('button'); save.className = 'ed-btn ed-dlg-primary'; save.textContent = '💾 Save, then play';
    save.title = 'Save this map, then leave the editor once the server confirms.';
    save.addEventListener('click', () => { close(); pendingPlayAfterSave = true; doSave('save'); });
    const play = document.createElement('button'); play.className = 'ed-btn'; play.textContent = '▶ Play without saving';
    play.title = 'Leave the editor; the changes stay on your screen only, until you reload.';
    play.addEventListener('click', () => { close(); exit(); });
    const no = document.createElement('button'); no.className = 'ed-btn'; no.textContent = '↩ Keep editing';
    no.addEventListener('click', close);
    body.appendChild(save); body.appendChild(play); body.appendChild(no);
  });
}
function exit() {
  if (!state.active) return;
  state.active = false;
  document.body.classList.remove('editing');
  chrome.style.display = 'none';
  hoverQuad.visible = false; rectQuad.visible = false;
  strokeCommit(); // a brick drag interrupted by ▶ Play still lands as its one undo entry
  state.sel = []; state.drag = null; state.hoverStack = []; refreshSel();
  stopPulse();
  hideStackMenu(); renderStackChip(); clearGhost(); cancelPath();
  if (entGroup) { overlay.remove(entGroup); entGroup = null; }
  if (ctx.onExitEditor) ctx.onExitEditor(); // restore normal gameplay input
  if (state.dirty) ctx.toast('Unsaved changes are on your screen only. Open the editor and 💾 Save to keep them.');
  ctx.netSend?.({ t: 'editmode', on: false }); // HZ-EditGod: drop the server-side invuln/untargetable flag
}

export const editor = {
  get active() { return state.active; },
  get enabled() { return state.enabled; },
  // Is a press currently ARMED to an editor tool? onDown sets state.drag for every tool that
  // resolves on movement — marquee and selpending (Select), movesel/placepending (Move), the
  // deck/stair/span/ramp rubber-bands, the paint stroke, the resize grips — and clears it on
  // pointerup. main.js's touch look-drag reads this to stand down: a touch fires pointer events
  // AND touch events, so the same finger was feeding editor.onMove and the camera orbit at once
  // (plan §3.2 — the guard was on the tap-PICK, never on the drag). Tools that resolve on the
  // press alone (prop, entity, brick, loot) arm nothing, so the camera drag stays usable in the
  // editor everywhere it isn't competing with an edit.
  get dragging() { return !!state.drag; },
  init(context) {
    ctx = context;
    buildChrome();
    buildOverlay();
    const enterBtn = document.getElementById('ed-enter');
    if (enterBtn) enterBtn.addEventListener('click', () => editor.toggle());
    window.addEventListener('keydown', onKey, true);
    ctx.renderer.domElement.addEventListener('pointerdown', (e) => { if (state.active && e.button === 0) onDown(e); });
    window.addEventListener('pointermove', (e) => { if (state.active) onMove(e); });
    window.addEventListener('pointerup', (e) => { if (state.active && e.button === 0) onUp(e); });
    // WP-B depth-disambiguation surfaces (created once; owned by the editor overlay).
    chipEl = document.createElement('div'); chipEl.id = 'ed-stack-chip'; document.body.appendChild(chipEl);
    menuEl = document.createElement('div'); menuEl.id = 'ed-stack-menu'; document.body.appendChild(menuEl);
    // Scroll-to-cycle: capture-phase + non-passive so we can pre-empt main.js's wheel-zoom
    // when (and ONLY when) a real stack is under the cursor.
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    // Right-click stack menu, and a right-button press tracker to tell a click from an orbit-drag.
    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('pointerdown', (e) => { if (e.button === 2) rmb = { x: e.clientX, y: e.clientY, moved: false }; if (menuOpen() && (!menuEl.contains(e.target))) hideStackMenu(); }, true);
    window.addEventListener('pointermove', (e) => { if (rmb && (Math.abs(e.clientX - rmb.x) > 5 || Math.abs(e.clientY - rmb.y) > 5)) rmb.moved = true; }, true);
  },
  // Takes the whole editor-capability object ({owner,enabled,zones,devs,canGrant,canTp,errors}) —
  // from welcome.editor or an editorgrant message — so fields can grow without churning args.
  setAccess(access) {
    const a = access || {};
    state.enabled = !!(a.owner && a.enabled);
    state.canGrant = !!a.canGrant;
    // TP-1 P2: absent on a stale server → false → the 👁 button never renders and this client never
    // speaks {t:'whoonline'}/{t:'admintp'} at all. That self-gating is why P2 needs no PROTO bump.
    state.canTp = !!a.canTp;
    state.errors = a.errors || 0;
    const btn = document.getElementById('ed-enter');
    if (btn) btn.style.display = state.enabled ? 'flex' : 'none';
    const tp = document.getElementById('ed-players');
    if (tp) tp.style.display = state.canTp ? '' : 'none';
    if (a.zones) { state.zones = a.zones; populateZonePicker(); syncZonePicker(); }
    if (a.devs) state.devs = a.devs;
  },
  setZones(zones) { state.zones = Array.isArray(zones) ? zones : []; populateZonePicker(); syncZonePicker(); },
  setDevs(devs) {
    state.devs = Array.isArray(devs) ? devs : [];
    const list = els.dialog && els.dialog.querySelector('#ed-devs-list');
    if (list) renderDevRows(list); // live-refresh the Devs dialog if it's open
  },
  refresh,
  toggle() { state.active ? requestExit() : enter(); },
  onServerSaved, onServerExport, onServerAi,
  onPaletteReply, onPaletteUpdated, refreshPalettePickers,
  onAssetsReply, onAssetsUpdated, refreshAssetPickers, setAssets,
  onItemsReply, onItemsUpdated, setItems, // WP-4: custom-items editor
  onQuestsReply, onQuestsUpdated, setQuests, // P12-1: the in-game quest editor
  onWhoOnline, // TP-1 P2: the {t:'whoonline'} roster reply behind 👁 Players
};
