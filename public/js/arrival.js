
// ---------------------------------------------------------------------------
// THE TIMELINE, in milliseconds, and the ONE place it is written down
// ---------------------------------------------------------------------------
// Beats are measured from the moment the act card is GONE (or, with no card, from the world
// being revealed plus CARD_GRACE_MS). Each is one group of surfaces landing together.
//   from   the direction a surface slides in FROM: a corner drops a few px, the bottom cluster
//          rises, the tracker eases in from the left edge it lives on.
export const BEATS = [
  { id: 'frame', at: 0, from: 'above',
    ids: ['stats-panel', 'zone-plate', 'btn-menu', 'compass', 'minimap', 'minimap-zoom',
      'minimap-legend', 'depths-hud', 'party-panel', 'zone-banner'] },
  // #touch-ui is the phone's whole thumb layer (the stick, the thumb column, the drawer handle and
  // the camera rail are all inside it), so on a phone the controls arrive with the hotbar.
  { id: 'bar', at: 300, from: 'below',
    ids: ['hotbar', 'ability-bar', 'emote-btn', 'interact-hint', 'touch-ui'] },
  { id: 'tracker', at: 650, from: 'left', ids: ['tracker'] },
  // THE COACH, last of the HUD and alone: the longest gap in the table sits in front of it, and
  // `tick` hands nothing else out on the frame it lands.
  { id: 'coach', at: 1250, from: 'below', ids: ['coach'] },
  // THE SHEET is not a surface this module holds: it is the coach's quest-received window
  // ("A JOB FOR YOU"), which main.js opens off `coach.wantsIntro()`. This beat is the moment
  // `allowsIntro()` turns true, so the coach "asks for it" a second after its own card is down.
  // It comes AFTER the coach, not before, because at the reference desktop size the sheet is
  // tall enough to cover the coach card entirely (measured, section 2 of the plan): opened
  // first, it would hide the one thing the coach just landed.
  { id: 'sheet', at: 2250, from: null, ids: [] },
];
// …and the tail: the things a first-minute player does not need to read before they move.
// #chat-dock is the phone HUD's stand-in for chat (phonehud.js), so it arrives where chat does.
export const TAIL = { ids: ['chat-panel', 'chat-dock', 'online-panel', 'guest-badge', 'guest-chip', 'toasts', 'install-chip'], stagger: 220 };
export const TAIL_MS = 3000;       // after the coach lands, if its first card is not done sooner
export const LAND_MS = 450;        // one landing: the fade and the slide
export const SLIDE_PX = 10;
export const WORLD_FADE_MS = 1000; // the black sheet lifting under the card
export const CARD_GRACE_MS = 1000; // world up and no card painted by now: begin the HUD anyway
export const CARD_MAX_MS = 6000;   // a card that never reports gone (a torn-down page): stop waiting
export const SKIP_MS = 120;        // the input skip: "at once", but not a hard pop
// THE CARD WAITS FOR THE WORLD, BUT NOT FOREVER. The measured answer to the brief's "world fades
// up under the card, or the card sits on black until the world is ready" (plan, section 2): the
// first reads far better, and it is what a GPU with parallel shader compile gets (the black
// lifts in well under a second). But on a slow machine the black is up to main.js's 4 s warm cap,
// and a black screen with NOTHING on it for four seconds reads as a hang. So the card waits at
// most CARD_WAIT_MS; past that it opens on the black and the world fades up under it when it can.
export const CARD_WAIT_MS = 900;
// Reduced motion keeps the ORDER and drops the travel: no slides, a quarter of the fade, the
// beats at half spacing, and a short world fade rather than none (a snap from black to a lit
// world is exactly the flash the preference exists to avoid).
export const REDUCED = { beatScale: 0.5, landMs: 160, worldFadeMs: 300, slide: 0, tailStagger: 80 };

// ---------------------------------------------------------------------------
// THE FIRST-SESSION PREDICATE
// ---------------------------------------------------------------------------
// `introGiven` is the coach's own per-character latch (the quest-received window has been shown
// to this character on this device). The quest half is what makes "first" mean FIRST rather than
// "first on this device": a character with any quest active, any done, or any chapter behind them
// has been here before, and gets today's arrival exactly. A brand-new squirrel's `welcome` carries
// none of the three, because the tutorial chain's first beat is accepted AFTER the welcome
// (server/game.js startTutorialChain runs last in joinWorld). A graduate is never first.
export function isFirstArrival({ tutorialDone = false, quests = null, introGiven = false } = {}) {
  if (tutorialDone || introGiven) return false;
  const q = quests || {};
  const active = Array.isArray(q.active) ? q.active.length : 0;
  const done = Array.isArray(q.done) ? q.done.length : Number(q.done) || 0;
  return active === 0 && done === 0 && !(Number(q.chapter) > 0);
}

// ---------------------------------------------------------------------------
// THE MACHINE, pure
// ---------------------------------------------------------------------------
// Phases, in order:
//   off     not a first arrival (or never begun). Every predicate answers "today's behaviour".
//   dark    arrived; the world is still behind the black sheet. The card waits.
//   await   the world is up; the card may paint. CARD_GRACE_MS with no card starts the beats.
//   card    the act card is on screen. Nothing lands.
//   beats   the HUD is landing, beat by beat; once the coach is down the TAIL waits on the
//           coach's first card being done, or TAIL_MS.
//   done    everything has landed.
//
// `tick(now)` returns the LANDINGS newly due: [{ id, ids, delay, ms, from, stagger }]. The DOM
// half turns each into attributes; the tests read them as data.
export function createArrival({ reduced = false } = {}) {
  const R = reduced ? REDUCED : null;
  const landMs = R ? R.landMs : LAND_MS;
  const beatAt = (b) => Math.round(b.at * (R ? R.beatScale : 1));
  const stagger = R ? R.tailStagger : TAIL.stagger;
  const slideOf = (from) => (R || !from ? null : from);

  let phase = 'off';
  let beganAt = null;      // the welcome
  let worldAt = null;      // the black sheet started lifting
  let cardAt = null;       // the card painted
  let cardSettled = false; // the card has painted, or the arrival stopped waiting for it
  let beatsAt = null;      // the clock the beats are measured from
  let coachAt = null;      // the coach beat landed
  let coachDone = false;   // the coach's first card is done
  const landed = new Set();
  let skipped = false;

  const tail = (fast) => {
    if (landed.has('tail')) return [];
    landed.add('tail');
    return [{ id: 'tail', ids: TAIL.ids.slice(), delay: 0, ms: fast ? SKIP_MS : landMs, from: null, stagger: fast ? 0 : stagger }];
  };
  const allLanded = () => BEATS.every((b) => landed.has(b.id)) && landed.has('tail');
  function startBeats(now) {
    phase = 'beats';
    beatsAt = now;
    cardSettled = true;
  }

  return {
    get phase() { return phase; },
    get skipped() { return skipped; },
    get worldFadeMs() { return R ? R.worldFadeMs : WORLD_FADE_MS; },
    landed: (id) => landed.has(id),

    /** `welcome`. `first` is isFirstArrival's answer; false leaves the machine off for good. */
    begin(now, first) {
      if (phase !== 'off' || !first) return false;
      phase = 'dark';
      beganAt = now;
      return true;
    },
    /** The black sheet is lifting (main.js loadZone's reveal). */
    worldReady(now) {
      if (worldAt !== null) return;
      worldAt = now;
      if (phase === 'dark') phase = 'await';
    },
    cardPainted(now) {
      if (cardAt !== null) return;
      cardAt = now;
      cardSettled = true;
      if (phase === 'await' || phase === 'dark') phase = 'card';
    },
    // A card that lifts before the world is up (the slowest machines) does not start the HUD on
    // the black: the beats wait for the world, in `tick`.
    cardGone(now) {
      if (phase !== 'card') return;
      if (worldAt !== null) startBeats(now);
      else phase = 'await';
    },
    /** The coach's first card is done (the live card moved on). Releases the tail early. */
    coachAdvanced(now) {
      if (phase !== 'beats' || coachAt === null) return [];
      coachDone = true;
      return this.tick(now);
    },
    /**
     * THE INPUT SKIP. Any key, click, tap or wheel. Before the coach has landed that is every
     * held surface at once, fast and still. After it only the sheet and the tail can be left, and
     * the tail keeps its ordinary stagger, since the player is already acting on the coach.
     */
    input(now) {
      if (phase === 'off' || phase === 'done') return [];
      const coachUp = coachAt !== null;
      if (!coachUp) skipped = true;
      cardSettled = true;
      const ids = [];
      for (const b of BEATS) if (!landed.has(b.id)) { landed.add(b.id); ids.push(...b.ids); }
      phase = 'done';
      const out = ids.length ? [{ id: 'skip', ids, delay: 0, ms: SKIP_MS, from: null, stagger: 0 }] : [];
      return out.concat(tail(!coachUp));
    },
    /** The clock. Returns the landings newly due. */
    tick(now) {
      if (phase === 'await' && worldAt !== null && (cardAt !== null || now - worldAt >= CARD_GRACE_MS)) startBeats(now);
      if (phase === 'card' && cardAt !== null && now - cardAt >= CARD_MAX_MS) startBeats(now);
      if (phase !== 'beats') return [];
      const out = [];
      for (const b of BEATS) {
        if (landed.has(b.id) || now - beatsAt < beatAt(b)) continue;
        landed.add(b.id);
        out.push({ id: b.id, ids: b.ids.slice(), delay: 0, ms: landMs, from: slideOf(b.from), stagger: 0 });
        // THE COACH LANDS ALONE: nothing else is handed out on the tick it lands on.
        if (b.id === 'coach') { coachAt = now; break; }
      }
      if (coachAt !== null && (coachDone || now - coachAt >= TAIL_MS)) out.push(...tail(false));
      if (allLanded()) phase = 'done';
      return out;
    },

    // ── what the rest of the client asks ──────────────────────────────────
    /** Is a first arrival in progress? */
    active() { return phase !== 'off' && phase !== 'done'; },
    /**
     * May the coach's quest-received sheet open? Always, unless an arrival is holding it: then
     * only once its beat has come, and never while the act card is on screen (a player who skips
     * during the card gets the HUD at once, but the sheet still waits for the card to lift).
     */
    allowsIntro(cardLive = false) {
      if (phase === 'off') return true;
      if (cardLive) return false;
      return landed.has('sheet');
    },
    /** Should the act card wait? Only while the world is still black, and only CARD_WAIT_MS. */
    holdsCard(now) { return phase === 'dark' && now - beganAt < CARD_WAIT_MS; },
    /**
     * Should the card ignore a lit coach card? While the arrival holds the coach OFF screen and
     * the card has not yet had its turn, the coach is not "a screen that needs the room"
     * (titlecard.js canShow); it is a card nobody can see yet. Once the card has painted or been
     * given up on, the card's own rule applies again unchanged.
     */
    holdsCoach() { return phase !== 'off' && !cardSettled; },
  };
}

// ---------------------------------------------------------------------------
// THE DOM HALF
// ---------------------------------------------------------------------------
const hasDom = () => typeof document !== 'undefined' && !!document.body;
const el = (id) => (hasDom() ? document.getElementById(id) : null);

// A DATA ATTRIBUTE, NOT A CLASS, and that is load-bearing: coach.js render() and others assign
// `className` wholesale, which would silently drop a held class and paint the coach under the act
// card. Nothing in the client writes `data-arr`. `transition: none` rides along for the length of
// the hold and the landing so a surface's own opacity transition (the zone banner's 0.8 s) can
// neither leak a held surface into view nor override the landing; `settle` hands it back.
const CSS = `
[data-arr] { transition: none !important; }
[data-arr="held"] { opacity: 0 !important; }
[data-arr="land"] { animation: arr-land var(--arr-ms, ${LAND_MS}ms) cubic-bezier(0.22, 0.8, 0.3, 1) var(--arr-delay, 0ms) backwards; }
@keyframes arr-land { from { opacity: 0; translate: var(--arr-dx, 0px) var(--arr-dy, 0px); } }
@media (prefers-reduced-motion: reduce) { @keyframes arr-land { from { opacity: 0; } } }
`;
let styled = false;
function ensureStyle() {
  if (styled || !hasDom()) return;
  styled = true;
  const s = document.createElement('style');
  s.id = 'arrival-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const reducedMotion = () => {
  try { return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};
const SLIDE = { above: [0, -1], below: [0, 1], left: [-1, 0] };

let machine = createArrival();
let hooks = { cardLive: () => false, coachKey: () => null, pumpCard: () => {}, zoneId: () => null, joined: () => true };
let raf = 0;
let lastCard = false;
let coachKey0 = null;
let zone0 = null;
let settleTimer = null;
let pumped = false;

/** main.js wires the three things this module reads and never imports (no cycles). */
export function init(h) { hooks = { ...hooks, ...h }; }

function allHeld() { return [...BEATS.flatMap((b) => b.ids), ...TAIL.ids]; }

function land(l) {
  l.ids.forEach((id, i) => {
    const n = el(id);
    if (!n) return;
    const [dx, dy] = SLIDE[l.from] || [0, 0];
    n.style.setProperty('--arr-ms', `${l.ms}ms`);
    n.style.setProperty('--arr-delay', `${l.delay + i * (l.stagger || 0)}ms`);
    n.style.setProperty('--arr-dx', `${dx * SLIDE_PX}px`);
    n.style.setProperty('--arr-dy', `${dy * SLIDE_PX}px`);
    n.removeAttribute('data-arr');
    void n.offsetWidth; // restart the animation if this surface is landing a second time
    n.setAttribute('data-arr', 'land');
  });
}

// Every landing is over: strip the classes and the custom properties so the surfaces are exactly
// as they were before this module touched them, and re-run every measured layout pass once (the
// same lever net.js setGuestBadge pulls), because a pass that ran mid-slide read a box 10 px off.
function settle() {
  for (const id of allHeld()) {
    const n = el(id);
    if (!n) continue;
    n.removeAttribute('data-arr');
    for (const p of ['--arr-ms', '--arr-delay', '--arr-dx', '--arr-dy']) n.style.removeProperty(p);
  }
  try { window.dispatchEvent(new Event('resize')); } catch { /* no window */ }
}

function apply(landings) {
  if (!landings.length) return;
  landings.forEach(land);
  if (machine.phase === 'done') {
    const longest = Math.max(...landings.map((l) => l.delay + l.ms + (l.ids.length - 1) * (l.stagger || 0)));
    clearTimeout(settleTimer);
    settleTimer = setTimeout(settle, longest + 50);
  }
}

function frame() {
  raf = 0;
  if (!machine.active()) return;
  const now = performance.now();
  // A zone change mid-arrival (only reachable by playing, which already skipped) or a page that
  // left the world (Leave game, a dropped socket): stop holding anything.
  if (hooks.zoneId() !== zone0 || !hooks.joined()) { finish(); return; }
  // The card's wait for the world has run out: paint it now rather than on the next 4 Hz poll.
  if (machine.phase === 'dark' && !machine.holdsCard(now) && !pumped) { pumped = true; hooks.pumpCard(); }
  const live = !!hooks.cardLive();
  if (live && !lastCard) machine.cardPainted(now);
  if (!live && lastCard) machine.cardGone(now);
  lastCard = live;
  if (machine.landed('coach') && !machine.landed('tail')) {
    const k = hooks.coachKey();
    if (coachKey0 === null) coachKey0 = k;
    else if (k !== coachKey0) apply(machine.coachAdvanced(now));
  }
  apply(machine.tick(now));
  if (machine.active()) raf = requestAnimationFrame(frame);
}

function onInput(e) {
  if (!machine.active()) return;
  // Modifier keys alone are not an answer (a player reaching for Shift-W has not pressed W yet).
  if (e.type === 'keydown' && ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
  apply(machine.input(performance.now()));
  unlisten();
  // The card was waiting for the world: it does not have to any more.
  hooks.pumpCard();
}
const INPUTS = ['keydown', 'pointerdown', 'touchstart', 'wheel'];
function listen() { for (const t of INPUTS) window.addEventListener(t, onInput, { capture: true, passive: true }); }
function unlisten() { for (const t of INPUTS) window.removeEventListener(t, onInput, { capture: true }); }

/**
 * `welcome`, after the HUD is switched on and before a frame can paint it. `first` is
 * isFirstArrival's answer. Returns whether an arrival began. A no-op, always, for anyone else.
 */
export function begin(first) {
  if (!hasDom()) return false;
  // A second welcome in one page (Leave game and back in, a reconnect): whatever an earlier
  // arrival still holds is handed back NOW, before this one decides anything, so a returning
  // join can never inherit a hidden HUD from the session before it.
  if (machine.phase !== 'off') {
    unlisten();
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    clearTimeout(settleTimer);
    settle();
  }
  machine = createArrival({ reduced: reducedMotion() });
  if (!machine.begin(performance.now(), first)) return false;
  ensureStyle();
  for (const id of allHeld()) el(id)?.setAttribute('data-arr', 'held');
  lastCard = false;
  pumped = false;
  coachKey0 = null;
  zone0 = hooks.zoneId();
  listen();
  if (!raf) raf = requestAnimationFrame(frame);
  return true;
}

/** Land everything now (leaving the world, a zone change). Idempotent. */
export function finish() {
  unlisten();
  if (machine.active()) apply(machine.input(performance.now()));
  if (raf) { cancelAnimationFrame(raf); raf = 0; }
}

/**
 * The black sheet is lifting (main.js loadZone). Returns the transition the sheet should lift
 * with: a slow fade under the card on a first arrival, and `fallback` (today's value) otherwise.
 */
export function worldReady(fallback) {
  if (!machine.active()) return fallback;
  machine.worldReady(performance.now());
  hooks.pumpCard();
  return `opacity ${machine.worldFadeMs}ms ease-out`;
}

export const active = () => machine.active();
export const allowsIntro = () => machine.allowsIntro(!!hooks.cardLive());
export const holdsCard = () => machine.holdsCard(performance.now());
export const holdsCoach = () => machine.holdsCoach();

// Test/debug seam, the same shape as coach.js's `state_`.
export const state_ = () => machine;
