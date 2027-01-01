// W8: the World Map window (#9/#22). A stylized "hand-drawn forest map" of the zone
// graph — hand-laid node positions (shared/dungeon.js ZONE_MAP_POS), the ZONE_EDGES
// connections drawn as trails, and the Endless Depths as a descending spiral tail off
// its entry zone. It layers your own progress and party onto that map:
//   • your current zone      — a pulsing "you are here" dot (minimap self-green)
//   • visited vs unvisited    — visited zones are inked in; unknown ones stay faint '?'
//   • party members' zones    — a dot in each member's signature colour (cross-zone too,
//                               since server/party.js already broadcasts every member's zone)
//   • tracked-quest target    — the SAME gold glyph vocabulary the minimap uses (WP-3A),
//                               via minimap.trackedQuestTargetZone() (import, don't duplicate)
//
// Follows the WP-4A init(ctx) + self-contained-module shape (like minimap.js). The window
// itself rides ui.js's toggleWindow/closeAll machinery (registered in ui.js WINDOWS), so it
// is mutually exclusive with the other windows and closes on Esc for free. Clicking a zone
// does nothing yet — fast travel is a deliberate FUTURE hook (see onCanvasClick).
import { ZONE_DEFS, ZONE_EDGES, ZONE_MAP_POS, DEPTHS_ENTRY_ZONE, CLIMB_ENTRY_ZONE } from '/shared/dungeon.js';
import { store } from './state.js';
import { partyRoster } from './hud.js';
import * as ui from './ui.js';
import { trackedQuestTargetZone, trackedQuestReady } from './minimap.js';
import { turninPulse, drawQuestGlyph } from './leafcompass.js';
import { paintSheet, paintZone, paintCloud, paintYou, labelSide } from './mapart.js'; // the drawing: parchment, washes, one emblem a zone

const el = (id) => document.getElementById(id);
const WIN_ID = 'win-worldmap';
const CSS_W = 760, CSS_H = 1000; // the sheet's own units, portrait: the world descends. Shown at whatever width fits, and scrolled
const PAD = 66; // inset so edge nodes + labels aren't clipped
const INK = '#4a3018', FONT = "'Fredoka', 'Trebuchet MS', sans-serif";

const questPulse = {}; // the tracked-quest ?'s pulse, filled in place each frame (no allocation)
// prefers-reduced-motion, read at use time off one cached MediaQueryList (minimap.js's idiom).
let motionQuery = null;
const reducedMotion = () => {
  try {
    if (!motionQuery && typeof matchMedia === 'function') motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
    return !!(motionQuery && motionQuery.matches);
  } catch { return false; }
};
let cctx = null;      // 2D context of the live canvas (rebuilt each open)
let sheet = null;     // the parts that do not move, painted once per open (and again when a zone is discovered)
let sheetKey = '';
let centred = false;  // scrolled to where you are, once per open
let rafId = 0;        // active animation-frame handle while the window is open

export function init() {
  // The standalone 🗺️ toolbar button is gone — the Map is now a tab in the unified
  // Character Panel. Register build() as that tab's render so a rail click / arrow-cycle
  // (which don't go through toggle()) still builds the canvas. The keydown dispatch for
  // the 'worldmap' hotkey lives in main.js and calls toggle() below.
  ui.registerTabRender(WIN_ID, build);
}

// Toggle the Map tab through ui.js's panel-aware toggleWindow — N opens the panel to Map,
// same key closes, a different tab's key switches (obeys the same closeAll/Esc rules).
export function toggle() {
  ui.toggleWindow(WIN_ID, build);
}

// Build the window chrome + canvas fresh on open, then kick the redraw loop. Rebuilding on
// each open is cheap (the map is fully redrawn every frame anyway) and mirrors how the other
// windows re-render their innerHTML from scratch in toggleWindow.
function build() {
  const w = el(WIN_ID);
  w.innerHTML =
    `<button class="close-x" data-close="${WIN_ID}">✕</button>` +
    `<h3>WORLD MAP</h3>` +
    `<div class="subtitle">The realm you've wandered, and where your party roams.</div>` +
    `<div id="wm-scroll"><canvas id="wm-canvas" width="${CSS_W}" height="${CSS_H}"></canvas></div>` +
    `<div id="wm-legend"><span><i style="background:#5fae3f"></i>you</span><span><i style="background:#a8502e"></i>trail you know</span>` +
    `<span><i style="background:#d8cdb4"></i>unknown</span><span><i style="background:#f0b429"></i>quest</span>` +
    `<span><i style="background:conic-gradient(#e8785a 0 33%,#6fae3c 0 66%,#8a6fd0 0);border-color:#4a3018"></i>party</span></div>`;
  const canvas = el('wm-canvas');
  // Crisp on hi-dpi: back the canvas at devicePixelRatio, draw in CSS-pixel coords.
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = CSS_W * dpr;
  canvas.height = CSS_H * dpr;
  cctx = canvas.getContext('2d');
  cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  canvas.addEventListener('click', onCanvasClick);
  sheet = null;
  centred = false;
  // Close handling — mirror ui.js's wireClose (not exported) for this self-built window.
  w.querySelector('.close-x')?.addEventListener('click', () => { w.style.display = 'none'; });
  // Schedule the loop via rAF rather than calling it inline: ui.toggleWindow() only flips
  // display→block AFTER this render() returns, so an inline first frame would see 'none' and
  // bail instantly. By the next animation frame the window is shown and the loop runs.
  if (rafId) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(loop);
}

function loop() {
  // Stop cleanly whenever the window is no longer showing — closeAll()/Esc/another window
  // opening all just flip display, and the next frame tears the loop down (no leak).
  if (!cctx || el(WIN_ID).style.display !== 'block') { rafId = 0; return; }
  draw();
  rafId = requestAnimationFrame(loop);
}

// Normalized [0..1] map coord → CSS pixel, inset by PAD.
function toPx(pos) {
  return [PAD + pos[0] * (CSS_W - PAD * 2), PAD + pos[1] * (CSS_H - PAD * 2)];
}

function isVisited(id) {
  return id === store.currentZoneId || (store.visited && store.visited.includes(id));
}

// A stable per-sqwirl "signature" colour: a deterministic hue off the member id, so a given
// party member is always the same colour on the map. Anchored to a warm, saturated band so
// the dots read as bright acorn-family markers over the parchment (WP-E colour identity).
function signatureColor(id) {
  let h = 2166136261;
  const s = String(id);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  const hue = (h >>> 0) % 360;
  return `hsl(${hue}, 68%, 58%)`;
}

// Everything that holds still: the parchment, a wash of each known zone's own colour, the trails, the
// emblems and the names.
function paintStill() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cv = document.createElement('canvas');
  cv.width = CSS_W * dpr; cv.height = CSS_H * dpr;
  const c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const zones = Object.keys(ZONE_DEFS).filter((id) => ZONE_MAP_POS[id]).map((id) => {
    const [x, y] = toPx(ZONE_MAP_POS[id]);
    return { id, x, y, known: isVisited(id), name: ZONE_DEFS[id].name.replace(/^The /, '') };
  });
  paintSheet(c, CSS_W, CSS_H, zones);

  // --- trails between connected zones (draw each undirected edge once)
  c.lineCap = 'round';
  const drawn = new Set();
  for (const a of Object.keys(ZONE_EDGES)) {
    const pa = ZONE_MAP_POS[a];
    if (!pa) continue;
    for (const b of ZONE_EDGES[a]) {
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (drawn.has(key)) continue;
      drawn.add(key);
      const pb = ZONE_MAP_POS[b];
      if (!pb) continue;
      const [ax, ay] = toPx(pa), [bx, by] = toPx(pb);
      // a trail is inked once BOTH ends are known, a faint dotted guess while it leads into the unknown
      const known = isVisited(a) && isVisited(b);
      c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by);
      if (known) { c.setLineDash([]); c.lineWidth = 9; c.strokeStyle = 'rgba(255,244,214,0.75)'; c.stroke(); }
      c.setLineDash(known ? [11, 8] : [1, 11]);
      c.lineWidth = known ? 4 : 3.5;
      c.strokeStyle = known ? '#a8502e' : 'rgba(92,66,36,0.42)';
      c.stroke();
    }
  }
  c.setLineDash([]);
  drawTail(c, depthsSpiralPoint, DEPTHS_ENTRY_ZONE, '#6b4a94', 'the depths', 1);
  drawTail(c, climbSpiralPoint, CLIMB_ENTRY_ZONE, '#b0762a', 'the climb', -1);

  for (const z of zones) if (!z.known) paintCloud(c, z.x, z.y, z.id);
  for (const z of zones) if (z.known) paintZone(c, z.id, z.x, z.y);
  for (const z of zones) {
    if (!z.known) continue;
    // label: the real name once discovered; a cloud says the rest
    const side = labelSide(z.id);
    c.font = `600 17px ${FONT}`;
    c.textAlign = side === 'l' ? 'right' : side === 'r' ? 'left' : 'center';
    c.textBaseline = side === 'b' ? 'top' : 'middle';
    const lx = z.x + (side === 'l' ? -30 : side === 'r' ? 30 : 0), ly = z.y + (side === 'b' ? 27 : 2);
    c.lineJoin = 'round'; c.lineWidth = 5; c.strokeStyle = 'rgba(250,238,206,0.92)';
    c.strokeText(z.name, lx, ly);
    c.fillStyle = INK;
    c.fillText(z.name, lx, ly);
  }
  return cv;
}

function draw() {
  const c = cctx;
  const now = performance.now();
  const key = `${store.currentZoneId}|${(store.visited || []).join()}|${window.devicePixelRatio}|${!!document.fonts?.check?.(`600 17px ${FONT}`)}`;
  if (!sheet || key !== sheetKey) { sheet = paintStill(); sheetKey = key; }
  c.clearRect(0, 0, CSS_W, CSS_H);
  c.drawImage(sheet, 0, 0, CSS_W, CSS_H);

  // tracked-quest target: a steady gold ring + the ? glyph, only once the zone is discovered. The ? beats
  // with the MINIMAP'S turn-in pulse (leafcompass.js), so the two maps speak one language; under
  // prefers-reduced-motion it holds a still halo like the minimap's.
  const questZone = trackedQuestTargetZone();
  if (questZone && ZONE_MAP_POS[questZone] && isVisited(questZone)) {
    const [x, y] = toPx(ZONE_MAP_POS[questZone]);
    c.beginPath(); c.arc(x, y, 29, 0, Math.PI * 2);
    c.lineWidth = 4; c.strokeStyle = '#f0b429'; c.stroke();
    const strong = trackedQuestReady();
    drawQuestGlyph(c, '?', x + 25, y - 23, 24, turninPulse(now, reducedMotion(), strong, questPulse), strong);
  }

  // "you are here": a pulsing halo in the minimap's self-green, and your own face on a pin
  const here = ZONE_MAP_POS[store.currentZoneId] ? toPx(ZONE_MAP_POS[store.currentZoneId])
    : String(store.currentZoneId).startsWith('depths:') ? depthsSpiralPoint(0.7)
      : String(store.currentZoneId).startsWith('climb:') ? climbSpiralPoint(0.7) : null;
  if (here) {
    const beat = reducedMotion() ? 0.5 : Math.abs(Math.sin(now / 420));
    c.beginPath(); c.arc(here[0], here[1], 27 + 5 * beat, 0, Math.PI * 2);
    c.lineWidth = 4; c.strokeStyle = `rgba(63,150,52,${0.95 - 0.4 * beat})`; c.stroke();
    paintYou(c, here[0], here[1] - 24 - (reducedMotion() ? 0 : 4 * beat));
    if (!centred) {
      const box = el('wm-scroll'), cv = el('wm-canvas'), k = cv.clientWidth / CSS_W;
      if (k > 0) { box.scrollLeft = here[0] * k - box.clientWidth / 2; box.scrollTop = here[1] * k - box.clientHeight / 2; centred = true; }
    }
  }

  // --- party dots (cross-zone): each other member as a signature-coloured pip on their zone
  drawPartyDots();
}

// The two endless tails, one drawing in two directions: an inked spiral that thickens as it goes, and
// its name at the loose end (`dir` 1 hangs below, -1 stands above).
function drawTail(c, point, rootId, ink, name, dir) {
  if (!ZONE_MAP_POS[rootId]) return;
  const [rx, ry] = toPx(ZONE_MAP_POS[rootId]);
  c.strokeStyle = ink; c.globalAlpha = 0.75;
  let [px, py] = [rx, ry];
  for (let i = 0; i <= 60; i++) {
    const [x, y] = point(i / 60);
    c.lineWidth = 2 + (i / 60) * 3;
    c.beginPath(); c.moveTo(px, py); c.lineTo(x, y); c.stroke();
    px = x; py = y;
  }
  c.globalAlpha = 1;
  c.font = `600 15px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.lineWidth = 4; c.strokeStyle = 'rgba(250,238,206,0.9)'; c.fillStyle = ink;
  const label = `${name} ${dir > 0 ? '↓' : '↑'}`;
  c.strokeText(label, px, py + dir * 16); c.fillText(label, px, py + dir * 16);
}

// The Endless Depths spiral: rooted at the entry zone (WP-4C: Sunless Root), winding down
// and out into the open bottom of the map — a stylized "it goes deeper than any map shows".
function depthsSpiralPoint(t) {
  const root = ZONE_MAP_POS[DEPTHS_ENTRY_ZONE];
  const [rx, ry] = toPx(root);
  const cx = rx - 74, cy = ry + 4;        // spiral centre, left of the entry node: the sheet ends just below it
  const ang = t * Math.PI * 5.2;          // ~2.6 turns
  const rad = 6 + t * 38;                  // growing radius
  return [cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad * 0.72];
}

// The Endless Climb's tail: rooted at the Sunthrone (CLIMB_ENTRY_ZONE), winding UP and out
// into the open air above the crown — drawDepthsSpiral's mirror in every parameter it has.
//
// It winds the OTHER WAY (`-t`, against the Depths' `+t`) and sits up-and-RIGHT of its root
// against the Depths' down-and-left, so the two tails read as one gesture reflected rather than
// as two of the same drawing; and its radius grows to 30 rather than 40, because the map is
// crowded above the crown in a way it is not below the Sunless Root. Both numbers were solved
// against the live node set rather than picked: this placement keeps 34 px clear of the nearest
// node over the whole curve, against the Depths tail's own 36.9 — i.e. the tail is as legible
// as the one it mirrors, and it crosses nothing.
function climbSpiralPoint(t) {
  const root = ZONE_MAP_POS[CLIMB_ENTRY_ZONE];
  const [rx, ry] = toPx(root);
  const cx = rx + 62, cy = ry - 44;       // spiral centre, up-right of the entry node
  const ang = -t * Math.PI * 5.2;         // ~2.6 turns, wound the opposite way to the Depths'
  const rad = 6 + t * 30;                 // growing radius
  return [cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad * 0.72];
}

function drawPartyDots() {
  const c = cctx;
  const members = partyRoster.members || [];
  if (members.length <= 1) return;
  // group members by the node they should sit on, so multiple members in one zone fan out
  // around it instead of stacking on the exact same pixel.
  const byZone = new Map();
  for (const m of members) {
    if (m.id === store.myId) continue; // your own position is the green "you are here" halo
    const key = String(m.zone || '');
    let anchor;
    if (ZONE_MAP_POS[key]) anchor = toPx(ZONE_MAP_POS[key]);
    else if (key.startsWith('depths:')) anchor = depthsSpiralPoint(0.85); // somewhere down the spiral
    else if (key.startsWith('climb:')) anchor = climbSpiralPoint(0.85);   // …and somewhere up the other one
    else continue; // unknown zone with no map dot — skip rather than guess
    if (!byZone.has(key)) byZone.set(key, { anchor, list: [] });
    byZone.get(key).list.push(m);
  }
  for (const { anchor, list } of byZone.values()) {
    const [ax, ay] = anchor;
    list.forEach((m, i) => {
      // fan multiple dots on a small circle up-right of the node
      const ang = -Math.PI / 4 + (i * (Math.PI * 2)) / Math.max(1, list.length);
      const ox = list.length > 1 ? Math.cos(ang) * 27 : 21;
      const oy = list.length > 1 ? Math.sin(ang) * 27 : 21;
      const x = ax + ox, y = ay + oy;
      c.beginPath();
      c.arc(x, y, 10, 0, Math.PI * 2);
      c.fillStyle = signatureColor(m.id);
      c.fill();
      c.lineWidth = 1.5;
      c.strokeStyle = 'rgba(10,8,6,0.9)';
      c.stroke();
      // member initial for quick identification
      c.font = `600 13px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = 'rgba(10,8,6,0.95)';
      c.fillText((m.name || '?').charAt(0).toUpperCase(), x, y + 0.5);
    });
  }
}

// FUTURE: fast travel. Clicking a discovered zone could warp there (the periscope already
// has the server-side visited-gated travel path) — deliberately inert for now.
function onCanvasClick() { /* no-op — fast travel is a later-bucket follow-up */ }
