// WP-4A: the title screen (name/password form, character customizer + live preview)
// and the Vista periscope (fast-travel zone browser) — the last of the seven WP-4A
// extractions, with no downstream dependents (nothing in the split modules calls back
// into title.js). Imports `net` directly (not via ctx) per the WP-4A plan's stated
// graph ("title.js imports {state, net}") to send the periscope's travel request and
// kick off the WebSocket connection on Play.
//
// Needs the live THREE `camera` (startIntroZoom zooms it), injected via init(ctx), the
// same DI shape every other split module uses.
import * as THREE from 'three';
import { generateZone, tileToWorld, TILE, registerBakedLevel } from '/shared/dungeon.js';
import { buildZoneMeshes, applyPalette, setupLighting, isTouchDevice } from './world.js';
import { FUR_COLORS, BELLY_COLORS, EYE_COLORS } from './actors.js';
import { EYE_STYLES } from '/shared/facegeom.js';
import { createStage } from './lookstage.js';
import * as ui from './ui.js';
import { store } from './state.js';
import * as hud from './hud.js';
import * as net from './net.js';
import { chooseArrival, doorFromSearch, hasSavedCharacter, passwordError } from './loginflow.js';
import { escapeHtml } from './escape.js';
import { lookFromSearch, randomLook as randomLookFrom, randomEyes } from './looklink.js';
import * as worlds from './worlds.js';

const el = (id) => document.getElementById(id);

let ctx = null; // { camera }

export function init(context) {
  ctx = context;
}

// Mirrors main.js's own PLAY_ZOOM (camera setup, top of file) — kept in sync by hand,
// same duplication precedent as net.js's JUMP_V.
const PLAY_ZOOM = 2.0;

// Intro flourish: on the first join of a page session, sweep from a wide establishing
// shot into the resting play zoom so you swoop down onto your squirrel. One-time; any
// manual zoom cancels it (main.js's wheel/pinch handlers clear store.introZoom).
const INTRO_FROM = 0.7; // wide establishing zoom the swoop starts from (whole nook in view)
export function startIntroZoom() {
  store.introZoom = { from: INTRO_FROM, to: isTouchDevice() ? PLAY_ZOOM : 2.35, t0: performance.now(), dur: 1600 };
  ctx.camera.zoom = INTRO_FROM;
  ctx.camera.updateProjectionMatrix();
}

// ---------------------------------------------------------------------------
// The Vista: a magic periscope. Each zone is its own instance, so we can't see
// them from the Crown — instead we generate the zone client-side and fly a
// bird's-eye camera around it (the same spin as the old vista sweep). Pick a
// zone, or "View All" to cycle them on a timer.
// ---------------------------------------------------------------------------
let periscope = null;
function disposeObj3D(o) {
  o.traverse((c) => {
    if (c.geometry) c.geometry.dispose();
    const m = c.material;
    if (m) (Array.isArray(m) ? m : [m]).forEach((mm) => mm.dispose());
  });
}
export function openPeriscope(zones, daily, visited = [], current = '') {
  closePeriscope();
  hud.tutorialTip('periscope', '🔭 Pick a zone you\'ve visited, then Travel to fast-warp there.');
  if (!document.getElementById('peri-style')) {
    const st = document.createElement('style');
    st.id = 'peri-style';
    st.textContent = `
      #periscope{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;background:rgba(8,5,2,.82);backdrop-filter:blur(3px)}
      #periscope .peri-frame{background:rgba(22,15,8,.96);border:2px solid var(--accent,#74af4c);border-radius:16px;padding:14px;max-width:94vw;max-height:92vh;overflow-y:auto;box-shadow:0 18px 60px rgba(0,0,0,.6)}
      #periscope .peri-title{font-weight:bold;letter-spacing:.06em;margin-bottom:8px;color:var(--ink,#f3e7cf)}
      #periscope .peri-title span{font-weight:normal;opacity:.6;font-size:12px}
      #periscope .peri-canvas{display:block;width:min(720px,90vw);height:auto;aspect-ratio:12/7;border-radius:10px;background:#0a0d0a}
      #periscope .peri-caption{margin:8px 2px;min-height:1.4em;color:var(--ink-mute,#cdb78f);font-size:13px}
      #periscope .peri-tabs{display:flex;flex-wrap:wrap;gap:6px;max-height:150px;overflow-y:auto;padding-right:2px}
      #periscope .peri-tab{padding:6px 11px;border-radius:9px;cursor:pointer;font-size:12.5px;background:rgba(243,231,207,.08);border:1.5px solid rgba(243,231,207,.2);color:var(--ink,#f3e7cf)}
      #periscope .peri-tab:hover{border-color:var(--accent,#74af4c);color:var(--accent,#74af4c)}
      #periscope .peri-tab.on{background:color-mix(in oklab,var(--accent,#74af4c) 24%,transparent);border-color:var(--accent,#74af4c)}
      #periscope .peri-close{margin-left:auto;color:var(--rust,#c2632f);border-color:rgba(194,99,47,.5)}
      #periscope .peri-travel{display:block;width:100%;margin:2px 0 10px;padding:9px 12px;border-radius:10px;cursor:pointer;font-size:13.5px;font-weight:bold;background:color-mix(in oklab,var(--accent,#74af4c) 22%,transparent);border:1.5px solid var(--accent,#74af4c);color:var(--ink,#f3e7cf)}
      #periscope .peri-travel:hover{background:color-mix(in oklab,var(--accent,#74af4c) 36%,transparent)}
      #periscope .peri-travel.confirm{background:color-mix(in oklab,var(--rust,#c2632f) 36%,transparent);border-color:var(--rust,#c2632f)}`;
    document.head.appendChild(st);
  }
  const overlay = document.createElement('div');
  overlay.id = 'periscope';
  overlay.innerHTML = '<div class="peri-frame"><div class="peri-title">🔭 THE VISTA: <span>a periscope across the realm</span></div><canvas class="peri-canvas" width="720" height="420"></canvas><div class="peri-caption"></div><button class="peri-travel" style="display:none"></button><div class="peri-tabs"></div></div>';
  document.body.appendChild(overlay);
  const canvas = overlay.querySelector('.peri-canvas');
  const tabs = overlay.querySelector('.peri-tabs');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setSize(720, 420, false);
  const scene = new THREE.Scene();
  const lights = setupLighting(scene);
  periscope = {
    renderer, scene, lights, overlay, canvas, tabs,
    caption: overlay.querySelector('.peri-caption'),
    travelBtn: overlay.querySelector('.peri-travel'),
    cam: new THREE.PerspectiveCamera(52, 720 / 420, 0.5, 800),
    zones, daily, visited, current, shownZone: null,
    group: null, t: 0, raf: 0, cycleTimer: 0,
    center: { x: 0, z: 0 }, radius: 60, buttons: [],
  };
  // Fast-travel (#10): a two-step Travel button for any zone you've already
  // visited — first click arms it, second click warps you there.
  periscope.travelBtn.onclick = () => {
    const z = periscope.shownZone;
    if (!z) return;
    if (periscope.travelBtn.dataset.confirm === '1') {
      net.netSend({ t: 'peritravel', zone: z.id });
      closePeriscope();
    } else {
      periscope.travelBtn.dataset.confirm = '1';
      periscope.travelBtn.textContent = `✓ Confirm: travel to ${z.name}`;
      periscope.travelBtn.classList.add('confirm');
    }
  };
  const mkTab = (label, on, fn) => {
    const b = document.createElement('button');
    b.className = 'peri-tab' + (on ? ' on' : '');
    b.textContent = label;
    b.onclick = fn;
    tabs.appendChild(b);
    return b;
  };
  const allBtn = mkTab('▶ View All', false, () => startPeriCycle(allBtn));
  zones.forEach((z, i) => {
    const b = mkTab(z.name + (z.id === daily ? ' ★' : ''), i === 0, () => {
      stopPeriCycle();
      periscope.buttons.forEach((bb) => bb.classList.remove('on'));
      b.classList.add('on');
      showPeriZone(z);
    });
    periscope.buttons.push(b);
  });
  periscope.allBtn = allBtn;
  mkTab('✕ Close', false, closePeriscope).classList.add('peri-close');
  showPeriZone(zones[0]);
  loopPeriscope();
}
function showPeriZone(z) {
  if (!periscope) return;
  const { scene } = periscope;
  if (periscope.group) { scene.remove(periscope.group); disposeObj3D(periscope.group); }
  const d = generateZone(z.id, store.worldSeed);
  const built = buildZoneMeshes(d, z.id, scene);
  applyPalette(scene, periscope.lights, built.palette);
  // magic periscope: drop the in-game fog + brighten so the whole layout reads
  // from above (a dungeon's short fog would otherwise leave it pitch black).
  scene.fog = null;
  scene.background = new THREE.Color(0x243240);
  // …and the zone's sky ramp goes with the fog: the periscope shows one flat neutral behind
  // every zone so the LAYOUT reads, not that zone's own weather.
  periscope.lights.backdrop.visible = false;
  periscope.lights.hemi.intensity = 1.7;
  periscope.lights.dir.intensity = 1.5;
  periscope.group = built.group;
  const sp = tileToWorld(d.spawn.tx, d.spawn.ty); // anchor on the spawn (always in a room)
  periscope.center = { x: sp.x, z: sp.z };
  periscope.radius = Math.max(34, Math.min(60, Math.max(d.W, d.H) * TILE * 0.34));
  periscope.t = 0;
  periscope.caption.textContent = `${z.name}${z.lvl ? ` · Lv ${z.lvl[0]}–${z.lvl[1]}` : ''}: ${z.rumor}`;
  // travel button: offered only for places you've been and aren't already in
  periscope.shownZone = z;
  const tb = periscope.travelBtn;
  tb.dataset.confirm = '0';
  tb.classList.remove('confirm');
  if (periscope.visited.includes(z.id) && z.id !== periscope.current) {
    tb.style.display = 'block';
    tb.textContent = `🌀 Travel to ${z.name}`;
  } else {
    tb.style.display = 'none';
  }
}
function loopPeriscope() {
  if (!periscope) return;
  periscope.raf = requestAnimationFrame(loopPeriscope);
  periscope.t += 0.0045;
  const { cam, center, radius, t, renderer, scene } = periscope;
  cam.position.set(center.x + Math.cos(t) * radius, radius * 0.72, center.z + Math.sin(t) * radius);
  cam.lookAt(center.x, 1, center.z);
  renderer.render(scene, cam);
}
function startPeriCycle(allBtn) {
  if (!periscope) return;
  periscope.buttons.forEach((bb) => bb.classList.remove('on'));
  allBtn.classList.add('on');
  let i = 0;
  showPeriZone(periscope.zones[i]);
  clearInterval(periscope.cycleTimer);
  periscope.cycleTimer = setInterval(() => {
    if (!periscope) return;
    i = (i + 1) % periscope.zones.length;
    showPeriZone(periscope.zones[i]);
  }, 5000);
}
function stopPeriCycle() {
  if (periscope && periscope.cycleTimer) { clearInterval(periscope.cycleTimer); periscope.cycleTimer = 0; }
  if (periscope) periscope.allBtn?.classList.remove('on');
}
function closePeriscope() {
  if (!periscope) return;
  cancelAnimationFrame(periscope.raf);
  clearInterval(periscope.cycleTimer);
  if (periscope.group) disposeObj3D(periscope.group);
  periscope.renderer.dispose();
  periscope.overlay.remove();
  periscope = null;
}

// ---------------------------------------------------------------------------
// Title screen
// ---------------------------------------------------------------------------
const nameInput = el('name-input');
const passInput = el('pass-input');
nameInput.value = localStorage.getItem(net.idKey('squirrelName')) || '';
// savedLook = the look cached for this browser's recent squirrel (shown read-only in
// Load mode). titleLook = an editable working copy the New-mode customizer mutates.
let savedLook = null;
try { savedLook = JSON.parse(localStorage.getItem(net.idKey('squirrelLook'))) || null; } catch { savedLook = null; }

// THE PICKERS' OWN RANGES, in one place. Every count is READ FROM THE PICKER'S SOURCE rather
// than hardcoded — the swatch rows from actors.js's *_COLORS, the option rows from ui.js's
// *_OPTIONS (which buildCustomizer itself renders) — so widening a picker widens the dice AND
// the ?look= clamp for free, with no second table to keep in sync.
const SLIDER_STEPS = 11; // ui.js addSliderRow: min 0, max 10, step 1 — the body-shape sliders
const LOOK_RANGES = {
  fur: FUR_COLORS.length,
  belly: BELLY_COLORS.length,
  eyes: EYE_COLORS.length,
  eyeShape: EYE_STYLES.length,
  eyes2: EYE_COLORS.length + 1, // 0 is "the same"
  ears: ui.EARS_OPTIONS.length,
  tufts: ui.TUFT_OPTIONS.length,
  tail: ui.TAIL_OPTIONS.length,
  patch: ui.PATCH_OPTIONS.length,
  chonk: SLIDER_STEPS,
  cheeks: SLIDER_STEPS,
};

// THE randomizer — one roll, three callers: the first-visit starting look below, the 🎲
// Randomize button in the creator, and the guest door. Deliberately not duplicated: a second
// roll would drift from the pickers the first time a fur colour or tail style is added. The body
// lives in looklink.js (DOM-free, so test/titlelook.mjs can assert its distribution from node);
// this wrapper is what binds it to the pickers above. Its two deliberate exceptions travelled
// with it — chonk stays modest (3..7 of the slider's 0..10) and cheeks is pinned to 0, the
// empty-pack value — and are documented at the function itself.
const randomLook = () => randomLookFrom(LOOK_RANGES);

// ---------------------------------------------------------------------------
// ?look= — a sqwirl designed on the landing site, arriving on the Play link
// ---------------------------------------------------------------------------
// sqwirld.com's designer puts `?look=<9-char token>` on every link into the game. Reading it is
// what makes that designer more than a toy: the visitor spent a minute building a squirrel, and
// they should walk through the door as THAT squirrel rather than as a fresh random roll.
//
// Three things happen here, and the order matters:
//
//   1. DECODE + CLAMP against LOOK_RANGES (looklink.js does both). A malformed, truncated,
//      hand-edited or wrong-version token yields null and every line below no-ops — the screen
//      behaves exactly as it did before this parameter existed. It cannot throw.
//   2. SEED. It becomes the creator's starting titleLook (the 🎲 still re-rolls over it) and the
//      guest look for Just Play. It does NOT touch `savedLook` — read above, before this — so
//      Load mode still previews the character this device actually logged into, and it does not
//      touch `squirrelLooks`, the per-name Load cache. A link can SUGGEST a look; it can never
//      overwrite a saved squirrel, and it never reaches the server in a new shape (the join
//      payload's `look` object is unchanged, so there is no PROTO change behind this).
//   3. STRIP the parameter with history.replaceState, so a refresh — or a re-share of whatever
//      is now in the address bar — doesn't silently re-apply a look the player has since edited
//      away. replaceState rather than pushState, so Back doesn't gain a phantom step; guarded,
//      because a file:// open or a locked-down browser throws here and must not take the title
//      screen down with it.
//
// `?door=` rides in on the same links and is read here for the same reasons, one line later: it
// is the same untrusted query string, it wants the same strip, and reading both in one place is
// what keeps the two parameters from growing two different notions of "the URL we arrived on".
// The DECISION it feeds is in loginflow.js (chooseArrival), beside chooseBootMode; all that
// happens here is the read and the strip. Stripping matters more for `door` than for `look`: a
// re-fired `door=guest` on a reload would not merely re-apply a look, it would open a socket the
// player did not ask for, on a screen they were deliberately looking at.
const linkLook = lookFromSearch(location.search, LOOK_RANGES);
const linkDoor = doorFromSearch(location.search);
if (linkLook || linkDoor) {
  try {
    const url = new URL(location.href);
    url.searchParams.delete('look');
    url.searchParams.delete('door');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch { /* no history API, or an opaque origin — the look still applies */ }
}

let titleLook = linkLook ? { ...linkLook } : savedLook ? { ...savedLook } : null;
// randomize the starting look so a crowd of first-timers isn't identical.
if (!titleLook) titleLook = randomLook();
// Remember an arrival look in the SAME slot the creator's own edits write to (onLookChange,
// below) — not a second store. A visitor who arrives from the site, wanders off and comes back
// finds their design waiting in the customizer, exactly as if they had built it here.
if (linkLook) {
  try { localStorage.setItem(net.idKey('squirrelLook'), JSON.stringify(titleLook)); } catch { /* private mode / blocked storage */ }
}
// Live character-creation preview: your sqwirl on its stage (lookstage.js), beside the pickers. It sleeps while the title screen is hidden. The wheel zooms it
// only when the title screen has nowhere to scroll: over a form taller than the window, the wheel scrolls the form.
const stage = createStage(el('squirrel-preview'), {
  visible: () => el('title-screen').style.display !== 'none',
  wheelZoom: () => titleScreen.scrollHeight - titleScreen.clientHeight <= 4,
  onPart: (p) => { if (titleScreen.classList.contains('is-making') && !el('creator').classList.contains('is-load')) picker.show(p); },
});
export const rebuildPreview = (look = titleLook, cheer = false) => stage.setLook(look, cheer);
export const startPreview = () => stage.start();
el('turn-left').addEventListener('click', () => stage.turn(-0.7));
el('turn-right').addEventListener('click', () => stage.turn(0.7));

// UNDO: every look you had since the page opened, so the dice can never lose one you liked. A slide of the chonk is one step.
const past = [];
let before = { ...titleLook }, lastKey = '';
const onLookChange = (key = '') => {
  if (key !== 'chonk' || lastKey !== 'chonk') past.push(before);
  if (past.length > 60) past.shift();
  before = { ...titleLook }; lastKey = key;
  keepLook();
};
const keepLook = () => {
  localStorage.setItem(net.idKey('squirrelLook'), JSON.stringify(titleLook)); // Stage 1/1F: per-world
  el('undo-look').disabled = !past.length;
  rebuildPreview(titleLook, true);
};
const picker = ui.buildCustomizer(el('customizer'), titleLook, onLookChange, (part) => stage.focus(part), stage.tryOn);
el('undo-look').addEventListener('click', () => {
  const was = past.pop();
  if (!was) return;
  for (const k of Object.keys(titleLook)) if (!(k in was)) delete titleLook[k];
  Object.assign(titleLook, was); before = { ...titleLook }; lastKey = '';
  picker.sync(); keepLook();
});

// 🎲 Randomize — re-roll every look field the pickers offer, through randomLook() (the SAME
// roll that seeds a first-timer), then repaint. A real <button>, so Enter/Space and a screen
// reader get it for free and a tap is a plain click (no synthetic touch handling to go wrong);
// index.html gives it touch-action:manipulation so a phone doesn't sit on the 300ms tap delay.
//
// titleLook is MUTATED IN PLACE, never reassigned: buildCustomizer closes over the object it was
// handed, so swapping in a fresh one would leave every swatch and the chonk slider editing an
// orphan. picker.sync() is what moves the chosen rings and the slider thumb onto the
// new values; onLookChange persists it and rebuilds the live 3D preview in the same tick.
el('randomize-look').addEventListener('click', () => {
  Object.assign(titleLook, randomLook());
  Object.assign(titleLook, randomEyes(LOOK_RANGES));
  picker.sync();
  onLookChange();
});

rebuildPreview();
startPreview();

// The title screen has two modes. "New" shows the editable customizer; "Load" hides
// it and shows your saved squirrel read-only (the server keeps the account's stored
// look for returning squirrels, so Load just needs the password). Name + password
// is still the whole login under the hood.
const savedName = localStorage.getItem(net.idKey('squirrelName')) || ''; // Stage 1/1F: this world's saved squirrel
let titleMode = 'select';

// Load-screen look preview (device-local, per-name). `squirrelLooks` is a { "<name>": look }
// map that net.js writes on every server-confirmed 'welcome', so it holds a look for each
// character THIS device has actually logged into. On the Load screen we read it to preview
// whichever saved character the typed name matches. Deliberately no server name-lookup: that
// would confirm whether an arbitrary name exists (an account-enumeration oracle, see login
// hardening #79) and leak other players' looks. Preview is cosmetic only — the password
// still gates the real load, and a since-deleted character still fails to load gracefully.
let knownLooks = {};
try { knownLooks = JSON.parse(localStorage.getItem(net.idKey('squirrelLooks'))) || {}; } catch { knownLooks = {}; } // Stage 1/1F: per-world
const previewCaption = el('preview-caption');
function setPreviewCaption(text) { if (previewCaption) previewCaption.textContent = text || ''; }

// Render the look for a typed name into the sqwirl viewer. Hit (device knows the name) →
// that character's look, no caption. Miss → keep the viewer populated with the last-known
// look but flag "new to this device", so the absence reads clearly instead of silently
// showing the wrong avatar. Only meaningful in Load mode.
function previewLookForName(name) {
  const n = (name || '').trim();
  if (n && Object.prototype.hasOwnProperty.call(knownLooks, n)) {
    rebuildPreview(knownLooks[n]);
    setPreviewCaption('');
    return;
  }
  rebuildPreview(savedLook || titleLook); // last-known look as a neutral fallback
  setPreviewCaption(n.length >= 2 ? '✨ New to this device. Preview appears after first log-in' : '');
}

// Debounced so a fast typist doesn't rebuild the 3D preview on every keystroke.
let namePreviewTimer = null;
nameInput.addEventListener('input', () => {
  if (titleMode !== 'load') return; // only the Load screen previews by typed name
  clearTimeout(namePreviewTimer);
  namePreviewTimer = setTimeout(() => previewLookForName(nameInput.value), 160);
});

// Touch vs pointer. Evaluated per call, never cached, so a hybrid/convertible answers for how it
// is being used right now rather than how it booted.
const isTouch = () => !!window.matchMedia?.('(pointer: coarse)').matches;

// Autofocus is a DESKTOP-only courtesy. On a phone, focusing an input on arrival throws the
// on-screen keyboard up before the player has looked at anything, which halves the visual
// viewport and parks them on the name/password fields — the other half of the "can't reach the
// customization fields" report (the preview's touch-action was the first). Coarse pointer ⇒ let
// them tap the field when they actually want to type.
const focusSoon = (input) => { if (!isTouch()) setTimeout(() => input.focus({ preventScroll: true }), 30); };

// ---------------------------------------------------------------------------
// "There is more below" — the edge fade, and the guided touch creation flow.
// ---------------------------------------------------------------------------
const titleScreen = el('title-screen');
const REDUCED_MOTION = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Paint the bottom fade only while the panel actually has somewhere left to go. The 12px slack
// keeps sub-pixel rounding at the very end from leaving a permanent fade on (which would read as
// "there is always more" and teach the player to ignore it).
function refreshScrollCue() {
  const more = titleScreen.scrollHeight - titleScreen.clientHeight - titleScreen.scrollTop > 12;
  titleScreen.classList.toggle('has-more', more);
}
titleScreen.addEventListener('scroll', refreshScrollCue, { passive: true });
window.addEventListener('resize', refreshScrollCue);
// The on-screen keyboard changes the VISUAL viewport without firing a window resize on iOS —
// without this the cue would go stale exactly when the fold moves most.
window.visualViewport?.addEventListener('resize', refreshScrollCue);

// Step 1 → Step 2. The look pickers are scrolled to, rather than the panel being re-flowed into
// literal pages, so nothing is ever hidden from a player who just wants to scroll normally, and
// scrolling back up to fix a typo'd name is free (and costs no look edits — titleLook is
// untouched by this).
function goToCustomizer() {
  // Drop the keyboard FIRST. An open OSK resizes the visual viewport mid-animation, which would
  // fight the smooth scroll and land us somewhere arbitrary; blurring settles the viewport.
  document.activeElement?.blur?.();
  setTimeout(() => {
    // Park the maker at the top: the sqwirl on its stage, and the pickers under it.
    const target = el('maker');
    const top = target.getBoundingClientRect().top - titleScreen.getBoundingClientRect().top + titleScreen.scrollTop;
    titleScreen.scrollTo({ top: Math.max(0, top - 8), behavior: REDUCED_MOTION() ? 'auto' : 'smooth' });
  }, 120);
}

// The name plate on the stage: the name as it is typed.
// The continue affordance appears only once BOTH fields would actually pass — same floors the
// server enforces for a brand-new sqwirl (2-char name, MIN_NEW_PASS = 8). Offering it earlier
// would walk the player away from a field they still have to come back and fix.
const plate = () => { el('stage-name').textContent = nameInput.value.trim() || (titleMode === 'new' ? 'Your sqwirl' : ''); };
function refreshGuidedStep() {
  const btn = el('to-customizer');
  const ready = titleMode === 'new' && isTouch()
    && nameInput.value.trim().length >= 2 && passInput.value.length >= 8;
  // Explicitly 'block', never '': the stylesheet's own rule for this button is `display:none`
  // (it must be hidden before any script runs), so clearing the inline style would re-hide it.
  btn.style.display = ready ? 'block' : 'none';
}

const wantsSkipTutorial = () => titleMode === 'new' && !!el('skip-tut')?.checked;

export function setMode(mode) {
  titleMode = mode;
  const isSelect = mode === 'select';
  const isReset = mode === 'reset';
  el('mode-select').style.display = isSelect ? 'flex' : 'none';
  // The "Lost your password?" link lives on the chooser AND on the Load form. It used to be
  // chooser-only, which put it exactly where a returning player ISN'T: someone who just failed to
  // log in is standing in `load`, and had to press "↩ Switch sqwirl" to find the reset link at the
  // one moment they need it.
  el('lost-pass').style.display = (isSelect || mode === 'load') ? 'block' : 'none';
  // the login form and the reset form are mutually exclusive; neither shows on the chooser
  el('creator').style.display = (isSelect || isReset) ? 'none' : 'flex';
  el('reset-form').style.display = isReset ? 'flex' : 'none';
  // The landing stat row and hint line were cut in the copy pass (two of the three stats were
  // false — 100+/zone vs a 150-player WORLD cap, "5 adventure zones" vs 23 in ZONE_DEFS — and the
  // hint repeated the line under the wordmark, itself gone since). Both lookups stay, null-guarded like the .hint one always was, so this
  // keeps working whether or not those elements exist. No mode logic changed.
  const stats = el('title-stats');
  if (stats) stats.style.display = isSelect ? 'flex' : 'none';
  const hint = document.querySelector('#title-screen .hint');
  if (hint) hint.style.display = isSelect ? 'block' : 'none';
  el('conn-status').textContent = '';
  // GUEST PLAY: the creator's quiet second door, shown in 'new' ONLY. On the chooser the full
  // "Just Play" card is already on screen; on 'load' a returning player has a real sqwirl and does
  // not want to be offered a disposable one; on 'reset' the creator is hidden entirely. Explicitly
  // 'block' rather than '' for the same reason #to-customizer is: the stylesheet's own rule for
  // this element is display:none, so clearing the inline style would silently re-hide it.
  el('guest-link').style.display = mode === 'new' ? 'block' : 'none';
  el('or-make').style.display = mode === 'new' ? 'flex' : 'none';
  el('creator').classList.toggle('is-load', mode === 'load');
  titleScreen.classList.toggle('is-making', mode === 'new' || mode === 'load');
  // Look first, name last, wherever there is a mouse; on touch the name comes first (the guided two-step). The page order
  // itself moves, so the Tab key and a screen reader follow what the eye sees.
  if (mode === 'new' && !isTouch()) el('or-make').after(el('maker')); else el('to-customizer').after(el('maker'));
  el('skip-tut-row').style.display = mode === 'new' ? 'flex' : 'none'; // a choice about a NEW sqwirl, so the create form only
  setPreviewCaption(''); // the preview caption is a Load-mode affordance; clear it elsewhere
  if (mode === 'new') {
    el('customizer').style.display = '';   // editable look
    for (const id of ['randomize-look', 'undo-look']) el(id).style.display = ''; // the dice only make sense beside an editable look
    // PASSWORD RULE, per flow — the two flows really do differ, so the line does too.
    // Creating: persistence.MIN_NEW_PASS = 8 is the floor, enforced inside authenticate() via
    // opts.minNew (server/index.js passes it on the join). Under 8 comes back as the FLAT
    // AUTH_FAIL_REASON, which reads like a wrong password — hence naming the rule up front.
    el('pass-note').textContent = '8+ characters. There\'s no email reset: write it down.';
    nameInput.value = '';                  // a new squirrel needs a fresh name
    rebuildPreview(titleLook);
    // On touch the creator is a guided two-step, and this button is the END of it — so it is
    // labelled as the thing that closes the look step. It is the SAME create-and-enter action
    // either way; only the wording changes, and only on touch.
    el('play-btn').textContent = isTouch() ? '🔒 Lock in look' : '🌰 Create sqwirl & enter';
    focusSoon(nameInput);
  } else if (mode === 'load') {
    el('customizer').style.display = 'none'; // view-only — no look editing
    for (const id of ['randomize-look', 'undo-look']) el(id).style.display = 'none';
    // Loading states NO requirement, because the server imposes none: the only gate is index.js's
    // LOGIN_MIN_PASS = 3 pre-auth floor, deliberately the legacy minimum so a grandfathered
    // short-password account still logs in (SEC-5). Printing "8+" here would be a lie to exactly
    // the players it would lock out, and "type the password you already have" is noise on a
    // password field. The one thing a locked-out returning player needs — a way back in — is the
    // "Lost your password?" link, which setMode shows on this form for that reason.
    el('pass-note').textContent = '';
    nameInput.value = savedName;
    previewLookForName(savedName);           // preview the prefilled name's device-known look
    el('play-btn').textContent = '🌰 Enter SQWIRLD';
    focusSoon(passInput);
  } else if (mode === 'reset') {
    // Prefill the name from whatever the login form last held (or this device's saved squirrel) —
    // the common case is a returning player who just failed to log in.
    el('reset-error').textContent = '';
    el('reset-status').textContent = '';
    el('reset-code').value = '';
    el('reset-pass').value = '';
    el('reset-pass2').value = '';
    el('reset-name').value = nameInput.value.trim() || savedName || '';
    focusSoon(el('reset-name'));
  }
  // Every mode switch changes the panel's height, so both cues have to be recomputed. rAF so the
  // new layout has actually been laid out before we measure it.
  refreshGuidedStep(); plate();
  titleScreen.scrollTop = 0; // a new mode starts at the top of its own flow, never mid-scroll
  requestAnimationFrame(refreshScrollCue);
}

// Fetch any committed/edited level files and register them so generateZone returns
// the baked geometry instead of the procedural generator. Kicked off at load so it's
// ready by the time the player clicks Play; with no files this is a quick 404 no-op.
export async function preloadLevels() {
  try {
    const res = await fetch('/shared/levels/index.json', { cache: 'no-cache' });
    if (!res.ok) return;
    const ids = await res.json();
    await Promise.all(ids.map(async (id) => {
      try {
        const r = await fetch(`/shared/levels/${id}.json`, { cache: 'no-cache' });
        if (!r.ok) return;
        const json = await r.json();
        registerBakedLevel(id, json);
        // LP2: seed the version cache from the draft's _meta.lv (committed-only files have no
        // _meta, so they stay at the default 0 — matching a never-edited zone's server-side lv).
        if (typeof json._meta?.lv === 'number') store.knownLevelLv.set(id, json._meta.lv);
      } catch {}
    }));
  } catch {}
}
export const levelsReady = preloadLevels();

export async function startGame() {
  el('join-error').textContent = ''; // clear any inline error from a prior attempt
  const name = nameInput.value.trim();
  const pass = passInput.value;
  if (name.length < 2) {
    el('conn-status').className = 'err';
    el('conn-status').textContent = 'Pick a name (2-16 characters).';
    return;
  }
  // ONBOARDING P1 §11.1: the GATE is now per-flow, not just the message — New enforces the
  // server's real new-account floor of 8 before opening a socket, Load keeps the shared pre-auth
  // floor of 3 so grandfathered short passwords can still log in (SEC-5). Both the numbers and
  // the wording live in loginflow.js, where test/loginflow.mjs pins them.
  const passErr = passwordError(titleMode, pass);
  if (passErr) {
    el('conn-status').className = 'err';
    el('conn-status').textContent = passErr;
    return;
  }
  // Do NOT persist the name here — a submit is only an *attempt*. The name is saved
  // ONLY after the server confirms a valid character (net.js 'welcome'), so an
  // abandoned or failed join can never leave a stale "saved squirrel" that funnels a
  // brand-new player into Load mode on their next visit (#24 follow-up).
  el('conn-status').className = ''; // neutral: progress, not a failure
  el('conn-status').textContent = 'Connecting…';
  // ONBOARDING P1 §11.2 — THE DOUBLE-TAP GUARD.
  //
  // `submitOnEnter` has always read `el('play-btn').disabled`, but NOTHING EVER SET IT. So a
  // double-tap on 🔒 Lock in look called startGame() twice and opened two sockets. The server
  // treats the second join as a duplicate login and closes the FIRST socket with code 4001 — and
  // that socket's onclose handler re-shows the title screen and hides the HUD, bouncing the
  // player out of a session that had just succeeded. On a laggy phone (where the button gives no
  // feedback for a full round trip, and a second tap is the natural thing to do) this is a silent
  // first-session killer, and it is invisible in every metric we have.
  //
  // Two independent halves, deliberately, because either alone leaves a hole:
  //   1. HERE: disable the button for the duration of the attempt, so the second tap never
  //      happens. net.js re-enables it on every path that hands the player back the title screen
  //      (setConnStatus is the chokepoint all of them pass through) and on a successful join.
  //   2. In net.js: a STALE-SOCKET guard in onclose, so that even if two sockets do get opened —
  //      by a path this guard doesn't cover, a rebound Enter key, a scripted client — the
  //      superseded socket's close can no longer stomp the live session's UI. That is the actual
  //      4001 cascade, and killing it there is what makes the failure mode unreachable rather
  //      than merely unlikely.
  el('play-btn').disabled = true;
  // New sends the customized look; Load sends the cached one. The server ignores the
  // sent look for an existing account, so this only ever seeds a brand-new squirrel.
  const look = titleMode === 'load' ? (savedLook || titleLook) : titleLook;
  await levelsReady; // baked zones must be registered before the welcome's loadZone
  net.setSkipTutorial(wantsSkipTutorial()); // the create screen's checkbox; the server honours it for a NEW sqwirl only
  net.startConnection({ name, pass, look }); // net.js keeps creds in memory for auto-reconnect
}

el('play-btn').addEventListener('click', startGame);
export function submitOnEnter(e) {
  if (e.key !== 'Enter' || el('play-btn').disabled) return;
  // Guided touch creation: Enter/Go on a step-1 field advances to the look pickers instead of
  // creating immediately — the player has not seen step 2 yet, and the phone keyboard's "Go" key
  // is exactly where an accidental instant-create would come from. Only when step 1 is complete;
  // otherwise fall through to startGame so its inline validation still tells them what is wrong.
  if (titleMode === 'new' && isTouch() && el('to-customizer').style.display !== 'none') {
    goToCustomizer();
    return;
  }
  startGame();
}
nameInput.addEventListener('keydown', submitOnEnter);
passInput.addEventListener('keydown', submitOnEnter);
// Step-1 completeness is re-evaluated on every keystroke in either field.
nameInput.addEventListener('input', refreshGuidedStep);
passInput.addEventListener('input', refreshGuidedStep);
nameInput.addEventListener('input', plate);
el('to-customizer').addEventListener('click', goToCustomizer);
el('mode-new').addEventListener('click', () => setMode('new'));
el('mode-load').addEventListener('click', () => { if (hasSavedCharacter(savedName)) setMode('load'); });
el('mode-back').addEventListener('click', () => setMode('select'));

// ---------------------------------------------------------------------------
// GUEST PLAY — "Just Play"
// ---------------------------------------------------------------------------
// The whole flow, and the point is how little of it there is: no name, no password, no form, no
// second screen. One click and a socket.
//
// THE LOOK comes from randomLook() — the SAME function the 🎲 Randomize button and a first-timer's
// starting look already call. That was the explicit requirement and it is also the only sane way
// to do it: a second roll would drift from the pickers the first time a fur colour or tail style
// is added, and a guest would slowly start looking like a different species of squirrel from
// everyone else. One randomizer, three callers.
//
// UNLESS the visitor arrived with one. A `?look=` link means they have already designed a sqwirl
// on the landing site, and Just Play is the door most of them will take — rolling dice at that
// point would throw away the only thing they have made and is exactly the disappointment the
// parameter exists to prevent. `linkLook` is the ARRIVAL look, deliberately not `titleLook`: this
// door still owes nothing to the creator's working copy, so someone who arrived from the site,
// fiddled in the customizer and then bailed to Just Play gets the sqwirl they came in as, and
// finds their fiddling intact when they come back. A fresh copy per attempt, so nothing
// downstream can mutate the one the customizer was seeded from.
//
// It does NOT touch titleLook, the customizer or localStorage. A player who was halfway through
// designing a sqwirl, changed their mind and clicked Just Play must find their work exactly where
// they left it if they come back — and a guest's look is not this device's saved look.
//
// The startGame() ceremony (name/password validation, the guided touch step, the saved-name write)
// is all skipped rather than made conditional, because none of it has a meaning here — but the two
// things that are NOT ceremony are kept: `levelsReady`, so the welcome's zone renders baked
// geometry like any other join, and the double-tap guard on #play-btn's sibling path. This button
// disables ITSELF for the attempt; net.js's setConnStatus re-enables #play-btn on every path back
// to the title screen, and this one is re-enabled beside it.
async function startGuestGame() {
  const btn = el('mode-guest');
  if (btn.disabled) return; // ONBOARDING P1 §11.2 discipline: one attempt, one socket
  btn.disabled = true;
  el('join-error').textContent = '';
  el('conn-status').className = '';
  el('conn-status').textContent = 'Connecting…';
  await levelsReady; // baked zones must be registered before the welcome's loadZone
  // No `name`, no `pass` — net.js sends `{t:'join', guest:true, look}` and the server mints both
  // the name and the character. Sending empty strings instead would be a real join attempt at a
  // 0-character name, which is a different (and failing) code path on the server.
  net.setSkipTutorial(wantsSkipTutorial()); // a guest is a new sqwirl too
  net.startConnection({ guest: true, look: linkLook ? { ...linkLook } : randomLook() });
}
el('mode-guest').addEventListener('click', startGuestGame);
el('guest-link').addEventListener('click', startGuestGame); // the creator's second door — same flow, same guard
// Re-enable on the way back. net.js owns #play-btn's re-enable through setConnStatus; this button
// is not in that chokepoint, so it re-arms on the one event that always precedes a retry — the
// title screen becoming visible again. A plain interval would do it too and would be worse: this
// fires exactly when it matters and costs nothing in between.
new MutationObserver(() => {
  if (titleScreen.style.display !== 'none') el('mode-guest').disabled = false;
}).observe(titleScreen, { attributes: true, attributeFilter: ['style'] });

// ---------------------------------------------------------------------------
// WP-7: "Lost your password?" — a locked-out player redeems an owner-issued reset code (name +
// code + a new password) over a one-shot pre-auth socket, then logs in normally with the new one.
// Confirm-password is a CLIENT-ONLY equality check (the server only ever receives one newPass),
// same spirit as startGame()'s own length pre-checks. HZ-A (client mirror): never log the code or
// either password — nothing here touches console.
let resetBusy = false;
function submitReset() {
  if (resetBusy) return;
  const name = el('reset-name').value.trim();
  const code = el('reset-code').value.trim();
  const pass = el('reset-pass').value;
  const pass2 = el('reset-pass2').value;
  const err = el('reset-error');
  const status = el('reset-status');
  err.textContent = '';
  status.textContent = '';
  if (name.length < 2) { err.textContent = 'Enter your sqwirl name (2-16 characters).'; return; }
  // "an owner" → "the world owner": only isGrantOwner can issue a code (game.js /resetpass).
  if (!code) { err.textContent = 'Enter the reset code the world owner gave you.'; return; }
  if (pass.length < 8) { err.textContent = 'Pick a new password, 8 characters or more.'; return; }
  if (pass !== pass2) { err.textContent = 'The two passwords don\'t match.'; return; }
  resetBusy = true;
  status.textContent = 'Resetting…';
  net.startReset({ name, code, newPass: pass }, {
    onOk: () => {
      resetBusy = false;
      // Land the player on the Load form, name prefilled, so the next click logs them in with the
      // password they just set — reset and session-creation stay separate (no auto-join).
      // Stage 1/1F: the reset landed on THIS world (net.startReset shares connect()'s target),
      // so the prefilled name is saved under this world's key.
      localStorage.setItem(net.idKey('squirrelName'), name);
      setMode('load');
      nameInput.value = name;
      // A SUCCESS message — it used to render in error-orange like everything else on this line.
      el('conn-status').className = 'ok';
      el('conn-status').textContent = 'Password updated. Log in with your new one.';
      setTimeout(() => passInput.focus(), 30);
    },
    onFail: (reason) => {
      resetBusy = false;
      status.textContent = '';
      err.textContent = reason || 'Reset failed. Try again.';
    },
  });
}
el('lost-pass').addEventListener('click', () => setMode('reset'));
el('reset-back').addEventListener('click', () => setMode(hasSavedCharacter(savedName) ? 'load' : 'select'));
el('reset-submit').addEventListener('click', submitReset);
for (const id of ['reset-name', 'reset-code', 'reset-pass', 'reset-pass2']) {
  el(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') submitReset(); });
}

// Default chooser: a returning squirrel sees Load highlighted (with their name);
// a first-timer gets New highlighted and Load disabled (nothing saved on this device).
if (hasSavedCharacter(savedName)) {
  el('mode-load').classList.add('primary');
  el('mode-load-sub').textContent = `Continue as “${savedName}”`;
} else {
  el('mode-new').classList.add('primary');
  el('mode-load').disabled = true;
  el('mode-load-sub').textContent = 'No saved sqwirl on this device';
}
// Skip the select step: land straight in the mode that matches this device's saved
// state (#24). A brand-new player (no server-confirmed saved squirrel) ALWAYS lands
// in creation; only a confirmed returning squirrel defaults to Load. The chooser
// stays reachable via mode-back for switching squirrels.
//
// …and, since the landing site grew two doors, in the mode that matches WHICH DOOR they came
// through. chooseArrival() folds `?door=` into that same single decision rather than adding a
// second boot path beside it, so there is still exactly one expression in this file that decides
// what a visitor sees first — with no door it is chooseBootMode(savedName) and nothing has
// changed. `guest` is the only thing here that may open a socket unasked, and it is false unless
// the visitor pressed "Jump in and play" — which now means straight into the world whether or not
// this device has a saved squirrel (see chooseArrival: a guest session writes nothing, so there
// was never anything for the old chooser detour to protect). The returning player is told about
// their saved squirrel by the badge line below, in-world, while they are already playing.
const arrival = chooseArrival(linkDoor, savedName);
setMode(arrival.mode);
// The auto-start goes through startGuestGame() itself — not a copy of it — so every guard it
// owns applies to the door for free: the one-attempt #mode-guest disable, `await levelsReady` so
// the welcome renders baked geometry, the `?look=` arrival look, and net.js's own re-enable on
// the way back. A second implementation here would be a second set of those guards to forget.
if (arrival.guest) startGuestGame();

// THE RETURNING PLAYER'S LINE — the other half of "door=guest always plays".
//
// Removing the chooser detour removed a screen that, for all its cost, did say one true and
// useful thing to a returning player: "you have a squirrel here". So that sentence is moved to
// where it belongs — INTO the guest session, on the badge that is already telling them this
// session is not being saved. It is the same subject (what is and isn't yours here), one
// element, no extra HUD furniture, and they read it while playing instead of instead of playing.
//
// WHY THE BADGE AND NOT THE JOIN TOAST. The toast is the SERVER's (game.js, on welcome), and the
// server cannot know this: the saved name lives in this device's localStorage and has never been
// sent anywhere. Only the client can say it. The badge is also the right shape — it persists for
// the whole session, so a player who was mid-jump when the toast faded can still find it, and a
// toast is gone in seconds.
//
// Written HERE, at boot, off the same `savedName` chooseArrival was handed, rather than in
// net.js's setGuestBadge: it is a fact about this DEVICE, known before any socket exists, and
// putting it here keeps net.js's badge toggle a pure show/hide with no localStorage read of its
// own. The badge is display:none until the server confirms a guest welcome, so a returning
// player who does NOT go guest never sees it.
//
// escapeHtml because the name reaches innerHTML. It came from localStorage, which is only ever
// written from a server-confirmed 'welcome' — but "the name is safe" is exactly the assumption
// test/xss.mjs exists to stop anyone making, and a devtools-edited key costs nothing to defuse.
if (hasSavedCharacter(savedName)) {
  const badge = el('guest-badge');
  if (badge) {
    const line = document.createElement('span');
    line.className = 'gb-saved';
    line.innerHTML = `You have a saved sqwirl, ${escapeHtml(savedName)}. Load it from the title screen any time.`;
    // SAVE THIS SQWIRL: the badge now ends with its own "Save this sqwirl" button, and a button
    // is the last thing on a card, never the middle. Inserted BEFORE it (falling back to append
    // on an older index.html that has no button), so the pill still reads
    // warning → reassurance → action top to bottom.
    badge.insertBefore(line, badge.querySelector('.gb-save'));
  }
}
localStorage.removeItem('squirrelResume'); // retire the old "return to game" token flow

worlds.bootWorlds();
