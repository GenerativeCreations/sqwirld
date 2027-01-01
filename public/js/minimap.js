// WP-4A: the minimap + compass + quest-objective locator (WP-3A/3B's newest code,
// already fairly self-contained). Reads `store`/`charState` only for game data;
// needs the camera's live yaw (for the north-up facing indicator / compass dial) and
// the shared `questBeacon` THREE mesh (the in-world waypoint main.js owns) — both
// injected via init(ctx), the same shape editor.js's init(ctx) already established.
import { TILE } from '/shared/dungeon.js';
import { objectiveBlink } from './coach.js';
import { editor } from './editor.js';
import * as ui from './ui.js';
import { store, charState as state, entityY } from './state.js';
import {
  questObjective, resolveObjective, routeTo, nextHop, worldHeading, objectiveZone,
  zonesOfType, doorOpen, NPC_HOMES, GIVER_RELAY, compassLine, compassText,
} from './questguide.js';
import {
  createLeafMotion, stepLeafMotion, needsRedraw, markDrawn, drawCompass as paintCompass, compassPresence,
  turninPulse, drawQuestGlyph, drawEdgeLeaf, pickCompassSlot,
} from './leafcompass.js';
// The creature names the caption uses are the name tags' own (hud.js enemyName, which entities.js
// also reads). hud.js imports this module too; the name is only read at run time, never while either
// module is still loading, so the cycle is harmless.
import { enemyName } from './hud.js';

const el = (id) => document.getElementById(id);

// prefers-reduced-motion, read at USE time from one cached MediaQueryList (the idiom title.js,
// titlefx.js and topsqwirl.js already use). The objective marker blinks; under `reduce` it holds.
let motionQuery = null;
const reducedMotion = () => {
  try {
    if (!motionQuery && typeof matchMedia === 'function') motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
    return !!(motionQuery && motionQuery.matches);
  } catch { return false; }
};

let ctx = null; // { getCamYaw, camBasis, questBeacon, partyIds }

export function init(context) {
  ctx = context;
}

// ---------------------------------------------------------------------------
// Minimap canvas setup + zoom/legend chrome
// ---------------------------------------------------------------------------
const minimapCtx = el('minimap').getContext('2d');
const compassCtx = el('compass').getContext('2d');
const compassEl = el('compass');
const compassDestEl = el('compass-dest'); // the destination caption under the leaf compass
let minimapZoom = 1; // 1 = whole zone; higher zooms the minimap in on the player
const setMinimapZoom = (z) => {
  minimapZoom = Math.max(1, Math.min(4, z));
  hideMarkerTip(); // the map slid under the pointer — whatever the tip was naming has moved
};
// scroll the minimap to zoom it (don't let the wheel also zoom the world camera)
el('minimap').addEventListener('wheel', (e) => {
  setMinimapZoom(minimapZoom - Math.sign(e.deltaY) * 0.5);
  e.preventDefault();
  e.stopPropagation();
}, { passive: false });
el('mm-zoom-in').addEventListener('click', () => setMinimapZoom(minimapZoom + 0.5));
el('mm-zoom-out').addEventListener('click', () => setMinimapZoom(minimapZoom - 0.5));
// #15 minimap legend — a collapsible key for the gold quest glyphs/dots (WP-3A),
// persisted collapsed/open per browser like the other one-time UI toggles here.
const MINIMAP_LEGEND_KEY = 'sqwMinimapLegend';
const minimapLegendPanel = el('minimap-legend-panel');
export function setMinimapLegendOpen(open) {
  minimapLegendPanel.classList.toggle('open', open);
  localStorage.setItem(MINIMAP_LEGEND_KEY, open ? '1' : '0');
}
setMinimapLegendOpen(localStorage.getItem(MINIMAP_LEGEND_KEY) === '1');
el('minimap-legend-btn').addEventListener('click', () => setMinimapLegendOpen(!minimapLegendPanel.classList.contains('open')));

// ---------------------------------------------------------------------------
// X-5: player markers + their hover/tap name tooltip
//
// The old marker vocabulary was all squares: a 2px red square per enemy, a 3px blue
// one per NPC, a 3px GOLD one per other player. At 120px (touch) a 3px gold pip in a
// field of red pips is genuinely easy to miss, and it carried no identity at all.
//
// The rule now: PLAYERS ARE DIAMONDS, everything else stays a square. Shape (not
// colour alone) is what survives at 3-5px and through colour-blindness, so a sqwirl
// never reads as an enemy no matter how many red dots surround it. Colours keep the
// EXISTING vocabulary the legend already teaches — gold = another sqwirl, bright green
// = you — and a party member is the same gold diamond ringed in the party green, which
// is the minimap echo of the green pip that already floats over party members in the
// world (main.js _partyMarkerMat 0x74af4c). No new legend UI: the existing #15 legend
// panel's swatches just become diamonds and gain the one party row.
// ---------------------------------------------------------------------------
const MARKER_GOLD = '#f0c860';   // another sqwirl (unchanged colour, new shape/size)
const MARKER_SELF = '#60e860';   // you (unchanged)
const MARKER_PARTY_RING = '#74af4c'; // matches the in-world party pip
const MARKER_OUTLINE = 'rgba(10,8,16,0.9)'; // same dark keyline the gold quest glyphs use

// Last frame's player markers in CANVAS pixel coordinates. drawMinimap runs EVERY frame,
// so this is a pool: records are mutated in place and the array is only ever grown to the
// high-water mark, never rebuilt (the same no-allocation-per-frame discipline as
// questObjectiveCache above — a `{...}` literal per player per frame would be 300+ short-
// lived objects a second in a busy zone). `playerMarkerN` is how many of them are live.
const playerMarkers = [];
let playerMarkerN = 0;
function pushMarker(x, y, r, name, level, self, party) {
  const m = playerMarkers[playerMarkerN] || (playerMarkers[playerMarkerN] = {
    x: 0, y: 0, r: 0, name: '', level: 0, self: false, party: false,
  });
  m.x = x; m.y = y; m.r = r; m.name = name; m.level = level; m.self = self; m.party = party;
  playerMarkerN++;
}

// Pure hit-test, exported so it can be driven from plain Node (test/minimapmarkers.mjs).
// `pad` grows the grab radius for a fingertip WITHOUT growing the drawn marker, so a
// tap doesn't need pixel precision on a 120px map. Nearest centre wins when two
// markers overlap, so a crowd resolves to the one you actually aimed at. `count` is
// explicit because the array behind it is a pool whose tail is stale.
export const MARKER_PAD_MOUSE = 4;
export const MARKER_PAD_TOUCH = 10;
export function pickMarkerAt(markers, cx, cy, touch, count = markers.length) {
  const pad = touch ? MARKER_PAD_TOUCH : MARKER_PAD_MOUSE;
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < count; i++) {
    const m = markers[i];
    const reach = m.r + pad;
    const d = (cx - m.x) ** 2 + (cy - m.y) ** 2;
    if (d <= reach * reach && d < bestD) { bestD = d; best = m; }
  }
  return best;
}

function drawDiamond(c, x, y, r, fill, outline, lineWidth) {
  c.beginPath();
  c.moveTo(x, y - r);
  c.lineTo(x + r, y);
  c.lineTo(x, y + r);
  c.lineTo(x - r, y);
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  c.lineWidth = lineWidth;
  c.strokeStyle = outline;
  c.stroke();
}

// Client-side pointer → canvas coordinates. The backing store is kept equal to the CSS
// size (syncMinimapCanvas) but the ratio is applied anyway, so a fractional layout width
// can never quietly offset the hit-test from what was drawn.
function canvasPoint(clientX, clientY) {
  const mm = el('minimap');
  const rect = mm.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return {
    x: (clientX - rect.left) * (mm.width / rect.width),
    y: (clientY - rect.top) * (mm.height / rect.height),
  };
}

// The tooltip is the EXISTING #enemy-tip idiom (same CSS rule, same .etip-* classes,
// same pointer-events:none) under its own id, so the world-hover handler in main.js —
// which hides #enemy-tip whenever the pointer is over UI, and #minimap IS ui — can't
// fight this one. Built with textContent, never innerHTML: player names are
// user-supplied and this is the one place they'd otherwise reach the DOM raw.
let mapTipTimer = 0;
function showMarkerTip(m, clientX, clientY) {
  const tip = el('map-tip');
  if (!tip) return;
  // Any new card cancels the previous card's auto-hide: tap one sqwirl, then a second
  // one 1s later, and without this the FIRST tap's timer closes the SECOND card early.
  clearTimeout(mapTipTimer);
  tip.textContent = '';
  const nameEl = document.createElement('div');
  nameEl.className = 'etip-name';
  nameEl.textContent = m.self ? `${m.name || 'You'} (you)` : (m.name || 'Sqwirl');
  tip.appendChild(nameEl);
  const sub = [];
  if (m.level) sub.push(`Level ${m.level}`);
  if (m.party) sub.push('party');
  if (sub.length) {
    const subEl = document.createElement('div');
    subEl.className = 'etip-sub';
    subEl.textContent = sub.join(' · ');
    tip.appendChild(subEl);
  }
  tip.style.display = 'block';
  // The minimap lives at the top-RIGHT edge, so open leftward off the pointer by
  // default (opening right would run the card off-screen) and only fall back to the
  // right side if there genuinely isn't room to the left.
  const w = tip.offsetWidth;
  let left = clientX - w - 14;
  if (left < 8) left = Math.max(8, Math.min(window.innerWidth - w - 8, clientX + 14));
  tip.style.left = left + 'px';
  tip.style.top = Math.max(8, clientY - 12) + 'px';
}
function hideMarkerTip() {
  clearTimeout(mapTipTimer);
  const tip = el('map-tip');
  if (tip) tip.style.display = 'none';
}

// Desktop hover. Touch pointers are handled by the tap path below (a touch also emits
// pointermove, and letting it through here would leave a tooltip stuck under a finger
// that has already lifted).
el('minimap').addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return;
  const p = canvasPoint(e.clientX, e.clientY);
  const m = p && pickMarkerAt(playerMarkers, p.x, p.y, false, playerMarkerN);
  if (m) showMarkerTip(m, e.clientX, e.clientY);
  else hideMarkerTip();
});
// The pointer left the map → no more hover card. TOUCH IS EXEMPT, and this is not a
// nicety: a touch pointer is destroyed the moment the finger lifts, and the browser
// fires pointerleave as part of that teardown. Without the guard, every tap's card was
// killed on touchend — it appeared only while the finger was held down, never for the
// 1.5s the spec asks for, and a normal quick tap showed a flicker or nothing at all.
// (Caught live, not in review: a screenshot taken between touchstart and touchend looks
// perfectly correct. scratchpad/wave115/x5/verify.mjs is the regression that found it.)
el('minimap').addEventListener('pointerleave', (e) => {
  if (e.pointerType === 'touch') return;
  hideMarkerTip();
});

// Touch: tap a marker → the same card for ~1.5s.
//
// TAP-THROUGH. #minimap is already listed in BOTH of main.js's world-input exclusions —
// UI_SELECTOR (desktop mouse orbit / world click) and LOOK_EXCLUDE (the touch look-drag
// whose touchend runs handleWorldPick, i.e. the tap that walks you at / swings at / talks
// to whatever is under the finger) — so a tap here never reached the world even before
// this listener existed. That is load-bearing and easy to break silently, so
// test/minimapmarkers.mjs pins both selectors, and this handler adds its own two belts:
// stopPropagation keeps the tap out of main.js's window-level touchstart listeners
// (which are bubble-phase), and preventDefault suppresses the browser's synthetic
// mouse-compat events for the tap. Both fire only when a marker was actually hit, so a
// tap on empty map is left exactly as it was.
el('minimap').addEventListener('touchstart', (e) => {
  const t = e.changedTouches[0];
  if (!t) return;
  const p = canvasPoint(t.clientX, t.clientY);
  const m = p && pickMarkerAt(playerMarkers, p.x, p.y, true, playerMarkerN);
  if (!m) return;
  showMarkerTip(m, t.clientX, t.clientY);
  mapTipTimer = setTimeout(hideMarkerTip, 1500);
  e.stopPropagation();
  if (e.cancelable) e.preventDefault();
}, { passive: false });

// #29: the minimap's CSS size changes (desktop 200 / touch 120, plus the
// max-width:900px breakpoint) but a <canvas> keeps drawing at its width/height
// *attributes* regardless of CSS size — if those drift out of sync the browser
// just stretches the low-res backing store, which reads as blur. Keep the
// backing store matched to whatever size it's actually being displayed at.
// Called on boot (after the HUD is shown — it's display:none, hence 0×0, before
// join), on window resize (covers the width-based breakpoint), and whenever
// touch mode flips (covers the pointer:coarse breakpoint on hybrid devices).
export function layoutTopRight() {
  // One measured top-right stack: zone plate → depths HUD (when visible) → online panel →
  // minimap. Heights vary with UI scale, breakpoint, and depths chips, so measure — never
  // hand-tune pixel offsets (the overlap class of bug ends here). CSS tops = no-JS fallback.
  const plate = el('zone-plate');
  let y = plate ? plate.offsetTop + plate.offsetHeight + 8 : 60;
  const dh = el('depths-hud');
  if (dh && document.body.classList.contains('in-depths')) {
    dh.style.top = y + 'px';
    y += dh.offsetHeight + 8;
  }
  const panel = el('online-panel');
  if (panel) { panel.style.top = y + 'px'; y += panel.offsetHeight + 8; }
  const mm = el('minimap');
  if (mm) mm.style.top = y + 'px';
  const mz = el('minimap-zoom');
  if (mz) mz.style.top = (y + 4) + 'px';
  // #15 minimap legend button — rides the same measured stack, pinned to the
  // minimap's bottom-left corner (4px inset, mirroring #minimap-zoom's inset off
  // the top-right corner above). The legend panel opens off #minimap-legend-panel's
  // own bottom:0/right:26 CSS, so moving the button wrapper carries the panel too.
  const legend = el('minimap-legend');
  if (legend && mm) {
    const btn = el('minimap-legend-btn');
    const btnH = btn ? btn.offsetHeight : 22;
    legend.style.top = (mm.offsetTop + mm.offsetHeight - btnH - 4) + 'px';
  }
  const gz = el('zoom-btns');
  const railBottom = gz && gz.offsetHeight > 0 ? gz.offsetTop + gz.offsetHeight : 0;
  const gchip = el('guest-chip');
  if (gchip && gchip.offsetHeight > 0 && mm && mm.offsetHeight > 0) {
    gchip.style.top = (Math.max(mm.offsetTop + mm.offsetHeight, railBottom) + 8) + 'px';
  }
  const chip = el('install-chip');
  if (chip && !window.matchMedia?.('(pointer: coarse)').matches && mm && mm.offsetHeight > 0) {
    let chipY = mm.offsetTop + mm.offsetHeight;
    if (railBottom) chipY = Math.max(chipY, railBottom);
    // …and below the guest chip when a guest session has one, or the install prompt lands on it.
    if (gchip && gchip.offsetHeight > 0) chipY = Math.max(chipY, gchip.offsetTop + gchip.offsetHeight);
    chip.style.top = (chipY + 10) + 'px';
  }
  layoutCompass();
}

const COMPASS_OBSTACLES = ['stats-panel', 'zone-plate', 'btn-menu', 'online-panel', 'minimap-zoom', 'minimap-legend',
  'depths-hud', 'zoom-btns', 'guest-badge', 'guest-chip', 'install-chip', 'tracker', 'coach', 'btn-drawer', 'chat-dock',
  'chat-panel', 'party-panel', 'interact-hint', 'btn-interact', 'btn-attack', 'btn-jump', 'btn-lock',
  'btn-block', 'btn-dash', 'hotbar', 'ability-bar', 'joy-zone', 'boss-bar'];
// (Not #touch-menu: the open drawer is a brief overlay that covers the whole middle, compass and
// all, and treating it as an obstacle would only make the compass hop away and back.)
const PHONE_DIAL = 50, PHONE_BOX_W = 100, PHONE_BOX_H = PHONE_DIAL + 30; // the leaf, and room for a two-line caption under it
let compassSlot = null;
export function layoutCompass() {
  if (!compassEl) return;
  const touch = document.body.classList.contains('touch');
  if (!touch) {
    if (compassSlot !== null) {
      compassSlot = null;
      compassEl.classList.remove('no-slot', 'phone-slot');
      for (const e of [compassEl, compassDestEl]) if (e) { e.style.removeProperty('left'); e.style.removeProperty('top'); }
    }
    syncCompassCanvas();
    return;
  }
  compassEl.classList.add('phone-slot');
  const mmEl = el('minimap');
  const mm = mmEl && mmEl.offsetParent ? mmEl.getBoundingClientRect() : null;
  if (!mm || !mm.width) {
    // Pre-join, the HUD is not laid out yet: stand down rather than show at the desktop's
    // top-centre spot on a phone for a frame. The first measured pass places it.
    compassSlot = 0;
    compassEl.classList.add('no-slot');
    return;
  }
  const obstacles = [mm];
  for (const id of COMPASS_OBSTACLES) {
    const e = el(id);
    if (!e || !e.offsetParent) continue;
    const r = e.getBoundingClientRect();
    if (r.width && r.height) obstacles.push(r);
  }
  // The right-hand column under the minimap: the CONTIGUOUS run of boxes sharing its span (the
  // camera rail, the guest chip), not everything further down it (the coach card, the thumbs).
  let stackBottom = mm.top + mm.height;
  for (let grew = true; grew;) {
    grew = false;
    for (const r of obstacles) {
      const b = r.top + r.height;
      if (b > stackBottom && r.top >= mm.top && r.top <= stackBottom + 16
        && r.left < mm.left + mm.width && r.left + r.width > mm.left) { stackBottom = b; grew = true; }
    }
  }
  const plate = el('zone-plate');
  const plateBottom = plate && plate.offsetParent ? plate.getBoundingClientRect().bottom : 0;
  const slot = pickCompassSlot({
    vw: window.innerWidth, vh: window.innerHeight, w: PHONE_BOX_W, h: PHONE_BOX_H,
    mm, stackBottom, upperTop: plateBottom ? plateBottom + 8 : 0, obstacles, gap: 6,
  });
  compassSlot = slot ? slot.slot : 0;
  compassEl.classList.toggle('no-slot', !slot);
  if (slot) {
    compassEl.style.left = Math.round(slot.x + (PHONE_BOX_W - PHONE_DIAL) / 2) + 'px';
    compassEl.style.top = Math.round(slot.y) + 'px';
    if (compassDestEl) {
      compassDestEl.style.left = Math.round(slot.x + PHONE_BOX_W / 2) + 'px';
      compassDestEl.style.top = Math.round(slot.y + PHONE_DIAL + 1) + 'px';
    }
  }
  syncCompassCanvas();
}
export function compassSlotIndex() { return compassSlot; }
export function syncMinimapCanvas() {
  const mm = el('minimap');
  const size = Math.round(mm.getBoundingClientRect().width);
  if (size && mm.width !== size) { mm.width = size; mm.height = size; }
  // A touch-mode flip moves the compass between the top band and its phone slot; the HUD passes
  // that answer to the same flip settle on their own triggers, so measure a frame later.
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(layoutCompass);
}

// ---------------------------------------------------------------------------
// Quest goal targeting: what should flash red on the minimap right now?
//
// Every active quest's objective, from the SAME resolver the tracked quest's gold layer and the
// leaf compass use (questguide.js). This used to carry its own zone tables and its own guess at
// where a quest turns in (`id.startsWith('main')`, which sent chapters 1-2 and every giver chapter
// to the noticeboard); now there is one answer. Refilled at the locator's ~2 Hz cadence into four
// reused Sets rather than rebuilt on every flash-on frame.
// ---------------------------------------------------------------------------

// The first step toward `targetZone` from here (null when you are already there or cannot get
// there). Kept under its old name: it is part of this module's surface.
export function nextHopTo(targetZone) {
  return nextHop(store.currentZoneId, targetZone, exitZones());
}
// The zones this zone's own OPEN doors lead to (a bolted door you hold no key for is not a way
// out), so routing works from somewhere ZONE_EDGES does not list (an Endless Depths landing, a temp
// portal) and never aims at a padlock.
function exitZones() {
  const ex = store.dungeon && store.dungeon.exits;
  if (!ex || !ex.length) return null;
  const s = [];
  for (const e of ex) if (e.to && doorOpen(e, store.me) && !s.includes(e.to)) s.push(e.to);
  return s;
}

function invCount(base) {
  let n = 0;
  for (const s of state.inv) if (s && s.b === base) n += s.q || 1;
  return n;
}

const questTargets = { types: new Set(), nodes: new Set(), npcs: new Set(), portals: new Set() };
const pulseStrong = {};
const pulseGentle = {};
const redObj = {};
export function computeQuestTargets() {
  const out = questTargets;
  out.types.clear(); out.nodes.clear(); out.npcs.clear(); out.portals.clear();
  const here = store.currentZoneId;
  const toward = (zones) => { const r = zones && routeTo(here, zones, exitZones()); if (r && r.hop) out.portals.add(r.hop); };
  for (const q of state.quests.active || []) {
    const o = questObjective(q, invCount, redObj);
    if (o.want === 'mobs') {
      if (o.zones.includes(here)) out.types.add(o.type);
      else toward(o.zones);
    } else if (o.want === 'nodes') {
      let hereToo = false;
      for (const type of o.types) if (zonesOfType(type).includes(here)) { out.types.add(type); hereToo = true; }
      for (const node of o.nodes) if (store.nodeTypesInZone.has(node)) { out.nodes.add(node); hereToo = true; }
      if (!hereToo) toward(o.zones);
    } else if (o.want === 'npc') {
      // A TURN-IN standing in this zone gets no red square: its gold ? already pulses for it, and a
      // 350 ms red blink around the same NPC is exactly the "annoying" the owner asked us to avoid.
      if (findNpcByKey(o.npc)) { if (o.stage !== 'turnin') out.npcs.add(o.npc); continue; }
      let homes = NPC_HOMES[o.npc];
      if (homes && GIVER_RELAY[o.npc] && !routeTo(here, homes, exitZones())) {
        const relay = GIVER_RELAY[o.npc];
        if (findNpcByKey(relay)) { if (o.stage !== 'turnin') out.npcs.add(relay); continue; }
        homes = NPC_HOMES[relay];
      }
      toward(homes);
    } else if (o.want === 'zone') {
      if (!o.zones.includes(here)) toward(o.zones);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// WP-3A: tracked-quest objective locator — the minimap's GOLD layer (#6/#7/#15).
// Distinct from computeQuestTargets() above (which flashes RED for EVERY active
// quest at once, per-frame); this one drives the blinking gold dots + edge arrow
// for the ONE quest the player has chosen to track. Recomputed at ~2Hz by the
// animate loop (questLocatorAccum, main.js), never per frame (HZ-1).
// ---------------------------------------------------------------------------

// Module-level setter for WP-3B (click-to-track in the tracker UI) to call —
// writes store.trackedQuestId so main.js's ui.initUI wiring can read it too.
export function setTrackedQuest(id) { store.trackedQuestId = id; }

// Resolve the tracked quest: the chosen id if it's still active, else the
// FIRST active quest (self-healing when nothing was tracked yet, or the
// tracked one was turned in/abandoned and dropped out of state.quests.active).
export function currentTrackedQuest() {
  const list = state.quests.active || [];
  if (!list.length) { store.trackedQuestId = null; return null; }
  if (!list.some((q) => q.id === store.trackedQuestId)) store.trackedQuestId = list[0].id;
  return list.find((q) => q.id === store.trackedQuestId) || null;
}

// W8 (world map): the FINAL destination zone of the currently-tracked quest, so the World Map
// can mark it with the SAME gold vocabulary the minimap uses (WP-3A). It is the zone the guide's
// own objective is in (questguide.js objectiveZone), so the map's ring, the minimap's gold layer
// and the leaf compass always agree: the tracked quest's turn-in zone once its goal is met (Old
// Burr's Oak for chapters 1-12, Old Mast's Hold and Rowan's Crossing for theirs, the board for a
// board job), otherwise the nearest zone that has what the goal wants. Returns a ZONE_DEFS id, or
// null for a stage that is a control lesson with no place.
export function trackedQuestTargetZone() {
  const q = currentTrackedQuest();
  return q ? objectiveZone(q, invCount, store.currentZoneId) : null;
}

// Is the tracked quest's next step handing it in? (The World Map's ring beats harder for it.)
export function trackedQuestReady() {
  return guide.gold;
}

// Find a zone NPC by its data key (e.g. 'oldburr', 'maple') — goal.npc is a
// key, not the server npc id used elsewhere (npcs is keyed by id).
export function findNpcByKey(key) {
  for (const rec of store.npcs.values()) if (rec.data.key === key) return rec;
  return null;
}

// Reused array — recomputeQuestObjectiveTargets() clears and refills it in
// place rather than ever allocating a new array, so the draw pass (every
// frame) and the locator (every ~500ms) share one stable reference.
const questObjectiveCache = [];

// Rebuild questObjectiveCache for the CURRENT tracked quest's goal, from the one resolver
// (questguide.js resolveObjective) the compass and the World Map also read:
//  - a field of targets in this zone (live mobs of the kill type, the forage nodes or mobs that
//    give a gather goal's material, the NPC a talk/deliver goal names): up to 8, nearest first;
//  - an objective in ANOTHER zone, whatever its kind: the exit that is the next hop toward it
//    (a kill quest two zones away used to put nothing at all on the map or in the world);
//  - a TURN-IN: nothing here. Its NPC already wears the pulsing gold ? on the map and a ? over
//    its head in the world, so a second gold marker on top of it would only argue with it. The
//    compass still points at it (`guide`), and the ? pulses harder for it (drawMinimap).
// THE COACH'S OWN OBJECTIVE — the place the live tutorial card is about (coach.js `at`), handed
// over by main.js on the 4 Hz poll. It OUTRANKS the tracked quest's objectives while it is set,
// and deliberately: during the tutorial the tracked quest IS the beat, its goal is a drill the
// locator cannot resolve to a position at all (kind 'drill'), and the card's place is the only
// answer to "where". Setting it recomputes at once so the beacon moves with the card rather than
// up to half a second later.
let coachTarget = null;
export function setCoachTarget(p) {
  if ((!p && !coachTarget) || (p && coachTarget && p.x === coachTarget.x && p.z === coachTarget.z)) return;
  coachTarget = p ? { x: p.x, z: p.z } : null;
  recomputeQuestObjectiveTargets();
}
export function coachObjective() { return coachTarget; }

// The waypoint beacon's LIVE pose, or null while it is hidden. Read by the proof harness
// (scripts/climb-clarity-proof.mjs) so a driver can walk to the thing a player can SEE, rather
// than recompute a position of its own and prove nothing about the beacon.
export function beaconPose() {
  const b = ctx && ctx.questBeacon;
  return b && b.visible ? { x: b.position.x, y: b.position.y, z: b.position.z } : null;
}

// The tracked quest's live answer, refreshed with the cache: what the compass points at when the
// coach has no place of its own. Mutated in place (one object for the life of the page).
//   mode   'here' | 'exit' | 'none'     x, z   the point (the nearest target, or the exit)
//   gold   the next step is a turn-in     npc    the NPC the objective names (the turn-in's)
//   dest   the zone at the far end of the route, for the compass caption (exit mode only)
const guide = { mode: 'none', x: 0, z: 0, gold: false, npc: null, dest: null, reason: 'nothing' };
const guideObj = {};
const guideRes = { points: [] };
const guideView = {
  zone: null, exits: null, flags: store.me, tile: TILE, meX: 0, meZ: 0,
  eachNpc(cb) { for (const n of store.npcs.values()) { const p = n.entity.group.position; cb(n.data.key, p.x, p.z, n.data.npcKind); } },
  eachEnemy(cb) { for (const en of store.enemies.values()) { if (en.data.dead || en.data.burrowed) continue; const p = en.entity.group.position; cb(en.data.type, p.x, p.z); } },
  eachNode(cb) { for (const n of store.nodes.values()) if (n.data.active) cb(n.data.type, n.data.x, n.data.z); },
};
function refreshGuide() {
  guide.mode = 'none'; guide.gold = false; guide.npc = null; guide.dest = null; guide.reason = 'nothing';
  const q = currentTrackedQuest();
  if (!q || !store.dungeon) return;
  guideView.zone = store.currentZoneId;
  guideView.exits = store.dungeon.exits;
  guideView.flags = store.me;
  guideView.meX = store.me.x; guideView.meZ = store.me.z;
  questObjective(q, invCount, guideObj);
  resolveObjective(guideObj, guideView, guideRes);
  guide.gold = guideObj.stage === 'turnin';
  guide.npc = guideRes.npc; // the NPC really aimed at: Sprig, when Burrnip's drill is relayed to him
  guide.reason = guideRes.reason;
  if (guideRes.mode === 'none') return;
  guide.mode = guideRes.mode; guide.x = guideRes.x; guide.z = guideRes.z;
  guide.dest = guideRes.mode === 'exit' ? guideRes.destZone : null;
}

// IN A FIGHT: you just took a hit, or something wounded is within reach (a mob with hp missing is
// one somebody is fighting). The compass dims while it is true, and for three seconds after, so it
// does not flicker between swings. A mouse grazing at full health nearby is NOT a fight: that is
// usually the objective itself, and dimming the leaf the moment it is in sight would be backwards.
// Read at the locator's 2 Hz, never per frame.
const FIGHT_R2 = 9 * 9;
let fightUntil = 0;
let lastHp = -1;
function refreshFight() {
  const now = performance.now();
  const hp = store.me.hp;
  if (lastHp >= 0 && hp < lastHp && !store.me.dead) fightUntil = now + 3000;
  lastHp = hp;
  for (const en of store.enemies.values()) {
    const d = en.data;
    if (d.dead || d.burrowed || d.type === 'dummy' || !(d.hp < d.maxHp)) continue;
    const p = en.entity.group.position;
    if ((p.x - store.me.x) ** 2 + (p.z - store.me.z) ** 2 < FIGHT_R2) { fightUntil = now + 3000; break; }
  }
}

let relayoutTick = 0;
export function recomputeQuestObjectiveTargets() {
  questObjectiveCache.length = 0;
  // The phone slot is re-measured about once a second: the guest badge collapsing, the tracker
  // growing a line, a party panel opening all move the obstacles without a resize.
  if ((++relayoutTick & 1) === 0 && document.body.classList.contains('touch')) layoutCompass();
  computeQuestTargets();
  refreshGuide();
  refreshCaption();
  refreshFight();
  if (coachTarget) {
    // One point, so the beacon (updateQuestBeacon) and the edge arrow both follow the card.
    questObjectiveCache.push({ x: coachTarget.x, z: coachTarget.z });
    return updateQuestBeacon();
  }
  if (guide.mode !== 'none' && !(guide.gold && guide.mode === 'here')) {
    for (let i = 0; i < guideRes.n; i++) questObjectiveCache.push({ x: guideRes.points[i].x, z: guideRes.points[i].z });
  }
  updateQuestBeacon();
}

// #13 (WP-3B): position the ONE reused waypoint mesh over the nearest entry in
// questObjectiveCache (already zone-scoped by recomputeQuestObjectiveTargets
// above, so "nearest cached point" is always "nearest in-zone objective").
// Called only from recomputeQuestObjectiveTargets — same ~2Hz cadence, never
// per frame (HZ-1) — so the small nearest-of-<=8 scan here is cheap.
export function updateQuestBeacon() {
  if (editor.active || ui.anyWindowOpen() || !questObjectiveCache.length) {
    ctx.questBeacon.visible = false;
    return;
  }
  let nearest = questObjectiveCache[0];
  let bestD = (nearest.x - store.me.x) ** 2 + (nearest.z - store.me.z) ** 2;
  for (let i = 1; i < questObjectiveCache.length; i++) {
    const p = questObjectiveCache[i];
    const d = (p.x - store.me.x) ** 2 + (p.z - store.me.z) ** 2;
    if (d < bestD) { bestD = d; nearest = p; }
  }
  ctx.questBeacon.position.set(nearest.x, entityY(nearest.x, nearest.z) + 3, nearest.z);
  ctx.questBeacon.visible = true;
}

const motion = createLeafMotion();
const motionIn = { has: false, bearing: 0, near: false, combat: false, gold: false, reduced: false, squash: 1 };
let compassCss = 0;       // the canvas's CSS size, from the last layout (0 = hidden)
let compassDpr = 1;
let lastCompassAt = 0;
let nearLatch = false;    // settle hysteresis: in at 3 tiles, out at 4
let compassDraws = 0;     // repaints since load (the proof harness reads it to measure idle cost)
const NEAR_IN = 3 * TILE, NEAR_OUT = 4 * TILE;

// THE CAPTION. Three spans built once (the gold verb, the name, the distance), each written only
// when its own words change; its opacity follows the leaf's.
// Made on first use, not at import (tests import this module against a stub document).
let capVerb = null, capName = null, capWhere = null;
function captionSpans() {
  if (capVerb) return true;
  if (!compassDestEl || typeof document.createElement !== 'function') return false;
  capVerb = document.createElement('span'); capVerb.className = 'cc-verb';
  capName = document.createElement('span'); capName.className = 'cc-name';
  capWhere = document.createElement('span'); capWhere.className = 'cc-where';
  compassDestEl.append(capVerb, capName, capWhere);
  return true;
}
const capLine = {};
let capText = '';
let capShown = '';
let capAlpha = -1;
const lineInfo = { mode: 'none', gold: false, npc: null, wk: null, wid: null, dest: null, dist: 0, name: null };
lineInfo.name = (wk, wid) => {
  if (wk === 'mob') return enemyName(wid);
  if (wk === 'npc') { const rec = findNpcByKey(wid); return rec && rec.data.name && wid !== 'noticeboard' ? rec.data.name : null; }
  return null;
};
// Refreshed with the guide (2 Hz): the words for what the leaf points at now.
function refreshCaption() {
  if (coachTarget || guide.mode === 'none' || !captionSpans()) { capText = ''; return; }
  lineInfo.mode = guide.mode; lineInfo.gold = guide.gold; lineInfo.npc = guide.npc;
  lineInfo.wk = guideRes.wk; lineInfo.wid = guideRes.wid; lineInfo.dest = guide.dest;
  lineInfo.dist = Math.hypot(guide.x - store.me.x, guide.z - store.me.z);
  const l = compassLine(lineInfo, capLine);
  const text = compassText(l);
  if (text === capText) return;
  capText = text;
  if (capVerb.textContent !== l.verb) capVerb.textContent = l.verb;
  const name = l.verb && l.name ? ` ${l.name}` : l.name;
  if (capName.textContent !== name) capName.textContent = name;
  if (capWhere.textContent !== l.where) capWhere.textContent = l.where;
  capWhere.classList.toggle('cc-alone', !l.verb && !l.name);
}

// Match the backing store to the CSS size and the screen's pixel ratio (a 68 px canvas drawn at
// 68 px on a 2x screen is the blur #29 fixed for the minimap). Called from layoutTopRight.
function syncCompassCanvas() {
  if (!compassEl) return;
  const size = compassEl.offsetParent ? Math.round(compassEl.getBoundingClientRect().width) : 0;
  const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  compassCss = size;
  compassDpr = dpr;
  const px = Math.round(size * dpr);
  if (size && compassEl.width !== px) { compassEl.width = px; compassEl.height = px; motion.drawnAng = NaN; }
}

export function drawCompass() {
  const now = performance.now();
  const dt = lastCompassAt ? (now - lastCompassAt) / 1000 : 0;
  lastCompassAt = now;
  const camYaw = ctx.getCamYaw();
  // What to point at: the tracked quest's objective, unless the coach's card has the floor.
  const has = !coachTarget && guide.mode !== 'none' && !editor.active && !store.me.dead;
  const dx = guide.x - store.me.x, dz = guide.z - store.me.z;
  const d2 = dx * dx + dz * dz;
  nearLatch = has && (nearLatch ? d2 < NEAR_OUT * NEAR_OUT : d2 < NEAR_IN * NEAR_IN);
  motionIn.has = has;
  motionIn.bearing = has ? worldHeading(dx, dz) : motion.ang;
  motionIn.near = nearLatch;
  motionIn.combat = now < fightUntil;
  motionIn.gold = has && guide.gold;
  motionIn.reduced = reducedMotion();
  // sin(pitch): how much the ground is foreshortened into the screen (leafcompass.js projectAngle)
  motionIn.squash = ctx.getCamPitch ? Math.max(0.2, Math.sin(ctx.getCamPitch())) : 1;
  stepLeafMotion(motion, motionIn, dt);
  // The caption: its words change at 2 Hz (refreshCaption); here only the fade, in 5% steps.
  if (compassDestEl) {
    if (has && capText && capText !== capShown) capShown = capText;
    const a = compassCss && capShown ? Math.round(compassPresence(motion) * 20) / 20 : 0;
    if (a !== capAlpha) { compassDestEl.style.opacity = String(a); capAlpha = a; }
  }
  if (!compassCss || !needsRedraw(motion, camYaw)) return;
  compassCtx.setTransform(compassDpr, 0, 0, compassDpr, 0, 0);
  paintCompass(compassCtx, compassCss, camYaw, motion);
  markDrawn(motion, camYaw);
  compassDraws++;
}

// Test/proof seam: what the compass is showing (the stills harness and the console read it).
export function compassState() {
  return {
    has: motion.has, heading: motion.ang, screen: motion.drawnAng, alpha: motion.alpha,
    settle: motion.settle, combat: motion.combat, tone: motion.tone, line: capAlpha > 0 ? capShown : '',
    guide: { ...guide }, coach: coachTarget ? { ...coachTarget } : null, size: compassCss, draws: compassDraws,
  };
}

export function drawMinimap() {
  playerMarkerN = 0; // cleared even on the early return — a stale hit-test is worse than none
  if (!store.minimapBase || !store.dungeon) return;
  const size = el('minimap').width;
  minimapCtx.clearRect(0, 0, size, size);
  // zoom: Z=1 shows the whole zone; higher zooms in, centred on the player and
  // clamped to the map edges. Everything draws in world*scale space under one
  // translate so the base image + all markers stay aligned.
  const Z = minimapZoom;
  const sx = size / (store.dungeon.W * 2) * Z;
  const sz = size / (store.dungeon.H * 2) * Z;
  const mapW = store.dungeon.W * 2 * sx, mapH = store.dungeon.H * 2 * sz;
  let ox = size / 2 - store.me.x * sx, oz = size / 2 - store.me.z * sz;
  ox = Math.min(0, Math.max(size - mapW, ox));
  oz = Math.min(0, Math.max(size - mapH, oz));
  minimapCtx.save();
  minimapCtx.translate(ox, oz);
  minimapCtx.imageSmoothingQuality = 'high';
  minimapCtx.drawImage(store.minimapBase, 0, 0, mapW, mapH);
  minimapCtx.fillStyle = '#e05050';
  for (const en of store.enemies.values()) {
    if (en.data.dead) continue;
    minimapCtx.fillRect(en.entity.group.position.x * sx - 1, en.entity.group.position.z * sz - 1, 2, 2);
  }
  minimapCtx.fillStyle = '#60c0f0';
  for (const n of store.npcs.values()) {
    minimapCtx.fillRect(n.entity.group.position.x * sx - 1.5, n.entity.group.position.z * sz - 1.5, 3, 3);
  }
  // X-5: player diamonds. Scaled off the canvas so a 120px touch map and a 200px
  // desktop map read the same — ~4.6px half-diagonal at 120, 5.2 at 200, against the
  // 1.5px pip these replaced. Recorded into playerMarkers in the SAME translated space
  // the base image and every other marker use (+ox/+oz bakes the pan/zoom offset in, so
  // the hit-test is literally "where the diamond was painted", at any zoom).
  const pR = Math.max(3.8, Math.min(5.2, size / 26));
  const partyIds = ctx.partyIds;
  for (const rp of store.remotePlayers.values()) {
    if (rp.data.dead) continue;
    const px = rp.entity.group.position.x * sx;
    const pz = rp.entity.group.position.z * sz;
    const inParty = !!partyIds?.has(rp.data.id);
    drawDiamond(minimapCtx, px, pz, pR, MARKER_GOLD, inParty ? MARKER_PARTY_RING : MARKER_OUTLINE, inParty ? 2 : 1.5);
    pushMarker(px + ox, pz + oz, pR, rp.data.name, rp.data.level, false, inParty);
  }
  const selfR = pR + 1.2; // you stay the biggest thing on your own map
  const meX = store.me.x * sx;
  const meZ = store.me.z * sz;
  drawDiamond(minimapCtx, meX, meZ, selfR, MARKER_SELF, MARKER_OUTLINE, 1.5);
  pushMarker(meX + ox, meZ + oz, selfR, store.me.name, store.me.level, true, false);
  minimapCtx.lineWidth = 1;
  // camera facing indicator (map stays north-up while the camera spins)
  const { f } = ctx.camBasis();
  minimapCtx.strokeStyle = '#60e860';
  minimapCtx.beginPath();
  minimapCtx.moveTo(store.me.x * sx, store.me.z * sz);
  minimapCtx.lineTo(store.me.x * sx + f.x * 9, store.me.z * sz + f.z * 9);
  minimapCtx.stroke();

  // quest goals: flashing red markers over targets, sources, turn-ins, and
  // the portal that leads toward an objective in another zone
  const flashOn = Math.floor(performance.now() / 350) % 2 === 0;
  if (flashOn) {
  const targets = questTargets; // refilled at the locator's 2 Hz (recomputeQuestObjectiveTargets)
  minimapCtx.fillStyle = '#ff2424';
  for (const en of store.enemies.values()) {
    if (en.data.dead || !targets.types.has(en.data.type)) continue;
    minimapCtx.fillRect(en.entity.group.position.x * sx - 2.5, en.entity.group.position.z * sz - 2.5, 5, 5);
  }
  for (const n of store.nodes.values()) {
    if (!n.data.active || !targets.nodes.has(n.data.type)) continue;
    minimapCtx.fillRect(n.data.x * sx - 2.5, n.data.z * sz - 2.5, 5, 5);
  }
  minimapCtx.strokeStyle = '#ff2424';
  minimapCtx.lineWidth = 2;
  for (const n of store.npcs.values()) {
    if (!targets.npcs.has(n.data.key)) continue;
    minimapCtx.strokeRect(n.entity.group.position.x * sx - 4, n.entity.group.position.z * sz - 4, 8, 8);
  }
  for (const exit of store.dungeon.exits) {
    if (!targets.portals.has(exit.to)) continue;
    const ex = (exit.tx + 0.5) * 2;
    const ez = (exit.ty + 0.5) * 2;
    minimapCtx.strokeRect(ex * sx - 4, ez * sz - 4, 8, 8);
    minimapCtx.fillRect(ex * sx - 2, ez * sz - 2, 4, 4);
  }
  minimapCtx.lineWidth = 1;
  }

  // WP-3A (#6/#7/#15): gold quest layer, drawn ON TOP of the entity dots above.
  // NPC glyphs mirror the SAME per-NPC marker states the in-world !/? markers
  // use (latestQuestMarkers, set by applyQuestMarkers — HZ-2, no new server
  // logic). The blinking dots are the tracked quest's cached objective
  // positions (questObjectiveCache, refilled ~2x/sec — HZ-1, not here).
  const glyphSize = Math.max(9, Math.min(12, size / 18));
  minimapCtx.font = `bold ${glyphSize}px 'Trebuchet MS', sans-serif`;
  minimapCtx.textAlign = 'center';
  minimapCtx.textBaseline = 'middle';
  const reduce = reducedMotion();
  const tnow = performance.now();
  turninPulse(tnow, reduce, true, pulseStrong);
  turninPulse(tnow, reduce, false, pulseGentle);
  const trackedNpc = guide.gold ? guide.npc : null;
  for (const [id, n] of store.npcs) {
    const st = store.latestQuestMarkers[id];
    // 'avail' → gold !, 'ready' → gold ?. 'active' (grey, in-progress, not
    // ready) gets no minimap glyph — the in-world grey ? marker over that NPC
    // already covers it, and the tracked-quest blinking dots (below) are the
    // "where do I go right now" answer for whichever quest is tracked.
    if (st !== 'avail' && st !== 'ready') continue;
    const gx = n.entity.group.position.x * sx;
    const gz = n.entity.group.position.z * sz - 5; // sit just above the NPC's blue dot
    if (st === 'avail') { drawQuestGlyph(minimapCtx, '!', gx, gz, glyphSize, null, false); continue; }
    const strong = n.data.key === trackedNpc;
    drawQuestGlyph(minimapCtx, '?', gx, gz, glyphSize, strong ? pulseStrong : pulseGentle, strong);
  }
  minimapCtx.lineWidth = 2;
  minimapCtx.strokeStyle = 'rgba(10,8,16,0.9)';
  // THE BOLTED DOOR, on the map (TUTORIAL ONBOARDING §2.8). The nook's exit is not a secret —
  // it is that zone's ONLY edge, so it stays on the minimap and in ZONE_EDGES — but a door you
  // can see and cannot open has to SAY so, or the player walks 5 tiles for a refusal toast. The
  // rule is the generic one world.js's portal build uses: ANY exit whose authored `flagGate`
  // names a flag this character does not hold. Drawn in the LIVE glyph pass, never baked into
  // buildMinimapBase's static canvas, so the 🔒 clears the instant `stats.tutorialDone` flips
  // without a zone rebuild. A server that authors no `flagGate` never reaches the body.
  for (const exit of store.dungeon.exits) {
    if (!exit.flagGate || store.me[exit.flagGate] === true) continue;
    const gx = (exit.tx + 0.5) * TILE * sx;
    const gz = (exit.ty + 0.5) * TILE * sz - 5;
    minimapCtx.strokeText('🔒', gx, gz);
    minimapCtx.fillStyle = '#c080ff'; // the exit's own colour in buildMinimapBase
    minimapCtx.fillText('🔒', gx, gz);
  }
  if (coachTarget) {
    // THE TUTORIAL'S OBJECTIVE MARKER. Owner, live: "The tutorial could use blinking, more obvious
    // icons on the minimap explaining where to go to do things." So it is not the 3 px gold pip the
    // tracked-quest layer uses: a ringed dot four times its area that BLINKS on and off (a fade at
    // 3 px reads as ambience), holding steady instead under prefers-reduced-motion.
    const on = objectiveBlink(performance.now(), reducedMotion());
    const r = Math.max(4.5, Math.min(7, size / 22));
    minimapCtx.globalAlpha = on ? 1 : 0.25;
    minimapCtx.beginPath();
    minimapCtx.arc(coachTarget.x * sx, coachTarget.z * sz, r, 0, Math.PI * 2);
    minimapCtx.strokeStyle = 'rgba(10,8,16,0.9)';
    minimapCtx.lineWidth = 2.5;
    minimapCtx.stroke();
    minimapCtx.strokeStyle = '#ffd23d';
    minimapCtx.lineWidth = 1.5;
    minimapCtx.stroke();
    minimapCtx.beginPath();
    minimapCtx.arc(coachTarget.x * sx, coachTarget.z * sz, r * 0.42, 0, Math.PI * 2);
    minimapCtx.fillStyle = '#ffd23d';
    minimapCtx.fill();
    minimapCtx.globalAlpha = 1;
    minimapCtx.lineWidth = 1;
  } else if (questObjectiveCache.length) {
    minimapCtx.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin((performance.now() / 1000) * 3));
    minimapCtx.fillStyle = '#ffd23d';
    for (const p of questObjectiveCache) {
      minimapCtx.beginPath();
      minimapCtx.arc(p.x * sx, p.z * sz, 3, 0, Math.PI * 2);
      minimapCtx.fill();
    }
    minimapCtx.globalAlpha = 1;
  }
  minimapCtx.restore();

  // Edge arrow lives OUTSIDE the translate — it's pinned to the minimap frame,
  // not the scrolled map, so it needs plain 0..size canvas coordinates.
  drawQuestEdgeArrow(size, sx, sz, ox, oz);
}

// WP-3A: one gold marker at the minimap's edge, pointing toward the nearest
// tracked-quest objective, but ONLY when every objective is off-screen (out
// of the current zoom viewport). No allocation here — questObjectiveCache is
// only rebuilt at ~2Hz elsewhere (HZ-1); this just reads primitives off it
// every frame and draws, same as the rest of drawMinimap.
// It is the compass's own arrowhead leaf, small, and it keeps the compass's ONE colour rule
// (feat/compass-clarity): green while it sends you to do the thing, gold while it sends you to hand
// it in. (It used to be gold always while the compass leaf was green for the same objective: the
// same leaf in two colour codes.) A turn-in (which puts no dot in the cache: its NPC wears the
// pulsing ?) still gets the edge leaf when that NPC is off the zoomed map.
export function drawQuestEdgeArrow(size, sx, sz, ox, oz) {
  const cache = questObjectiveCache;
  const useGuide = !cache.length && guide.mode === 'here' && guide.gold;
  if (!cache.length && !useGuide) return;
  let nearestX = 0, nearestY = 0, nearestD = Infinity, found = false;
  const n = useGuide ? 1 : cache.length;
  for (let i = 0; i < n; i++) {
    const px = useGuide ? guide.x : cache[i].x, pz = useGuide ? guide.z : cache[i].z;
    const sxp = px * sx + ox, szp = pz * sz + oz; // same translate the draw pass used
    if (sxp >= 0 && sxp <= size && szp >= 0 && szp <= size) return; // at least one target on-screen — no arrow needed
    const d = (px - store.me.x) ** 2 + (pz - store.me.z) ** 2;
    if (d < nearestD) { nearestD = d; nearestX = sxp; nearestY = szp; found = true; }
  }
  if (!found) return;
  const margin = 12;
  const half = size / 2 - margin;
  const dx = nearestX - size / 2, dy = nearestY - size / 2;
  if (dx === 0 && dy === 0) return;
  const t = Math.min(dx !== 0 ? half / Math.abs(dx) : Infinity, dy !== 0 ? half / Math.abs(dy) : Infinity);
  const ax = size / 2 + dx * t, ay = size / 2 + dy * t;
  const ang = Math.atan2(dx, -dy); // map is north-up (see the facing-line comment above) — no camera-yaw correction needed
  drawEdgeLeaf(minimapCtx, ax, ay, ang, Math.max(13, Math.min(17, size / 12)), !coachTarget && guide.gold ? 1 : 0);
}
