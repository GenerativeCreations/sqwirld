
import { store } from './state.js';
import * as coach from './coach.js';
import * as arrival from './arrival.js';
import { ACTS, actByNumber, actForChapter, reachedChapter, roman } from '/shared/acts.js';

export const CHAPTER_CARDS = false;

export const TIMING = {
  fadeIn: 400,    // the veil and the words arrive
  grow: 1200,     // the oak draws itself: trunk, then branches, then leaves
  hold: 1200,     // "stays on screen for a second"
  fadeOut: 600,   // and lifts off
};
export const TOTAL_MS = TIMING.fadeIn + TIMING.grow + TIMING.hold + TIMING.fadeOut; // 3400

// ---------------------------------------------------------------------------
// THE PURE HALF — no DOM, no storage, no clock. test/titlecard.mjs drives all of it.
// ---------------------------------------------------------------------------

/**
 * MAY A CARD BE PAINTED RIGHT NOW? A pure predicate over the four things that make a title card
 * wrong rather than merely early. Everything it says no to is TEMPORARY: the caller keeps the
 * card pending and asks again on the next poll, so a player who crosses into Act II with the
 * death screen up gets the card when they respawn rather than never.
 *
 *   live        a card is already on screen. One at a time, always.
 *   titleScreen the title/creator screen is up. The card would paint under it (z 18 vs 50) and
 *               would burn itself on a screen nobody can see it from.
 *   joined      not in the world yet. Same reason.
 *   dead        the death overlay is the moment; a title card over it is a joke at the player's
 *               expense.
 *   coachCard   a tutorial coach card is lit. The coach teaches ONE thing at a time and the card
 *               that is lit completes on a real action - a full-screen animation over the top of
 *               it is exactly the nine-surfaces-in-a-minute problem coach.js was built to end.
 */
export function canShow(env) {
  if (!env) return false;
  if (env.live) return false;
  if (env.titleScreen) return false;
  if (!env.joined) return false;
  if (env.dead) return false;
  if (env.coachCard) return false;
  return true;
}

/**
 * THE GATE. Turns a stream of quest syncs into at most one card per act per character.
 *
 * `io.seen(name, n)` / `io.latch(name, n)` are the persistence seam - localStorage in the game,
 * a Set in the tests. The latch is written at DECISION time, not at paint time, so a card that
 * is waiting out a death or a coach beat cannot be queued twice by the syncs that arrive while
 * it waits. The cost of that choice is stated plainly: a reload between the decision and the
 * paint loses that one card. That is the right trade - a card the player never sees is a missed
 * flourish, a card that fires twice is a bug they report.
 */
export function createActGate(io) {
  let pending = null;
  return {
    /**
     * PRIME - called once, on `welcome`, and the reason a returning veteran is not ambushed by
     * an ACT II card the first time they log in after this ships.
     *
     * Latches every act the character is already PAST, using a strictly-less test:
     * `firstChapter < reachedChapter`. The strictness is the whole trick and it buys two cases
     * at once:
     *   · a brand-new character reads chapter 0, so reachedChapter is 1, so NOTHING is latched
     *     (act 1's firstChapter is 1, which is not < 1) and the ACT I card plays as they walk
     *     out into the world for the first time;
     *   · a character who logs in having just completed chapter 9 reads reachedChapter 10, act 2
     *     is not latched, and they get the Act II card at the top of the session they are about
     *     to spend descending. They have crossed the boundary and never saw the card; showing it
     *     once is the correct reading of "when you enter a new act".
     * Everything strictly behind them is marked seen and silently skipped.
     */
    prime(charName, quests) {
      if (!charName) return;
      const reached = reachedChapter(quests);
      for (const a of ACTS) if (a.firstChapter < reached) io.latch(charName, a.n);
    },
    /** A quest sync. Returns the act newly queued, or null. */
    sync(charName, quests) {
      if (!charName) return null;
      const act = actForChapter(reachedChapter(quests));
      if (!act) return null;
      if (io.seen(charName, act.n)) return null;
      // HELD, not latched: an act whose curtain has not fallen yet (THE TREE CALLING holds Act II
      // until it is done, see `heldAct` below). Nothing is written, so a later sync can queue it.
      if (io.held && io.held(act)) return null;
      io.latch(charName, act.n);
      pending = act;
      return act;
    },
    /** Queue a card unconditionally (the debug query, and the story worker's own `show`). */
    queue(act) { if (act) pending = act; return pending; },
    /** Hand the queued card over if the world is ready for it. Returns the act, or null. */
    take(env) {
      if (!pending) return null;
      if (!canShow(env)) return null;
      const a = pending;
      pending = null;
      return a;
    },
    pending() { return pending; },
  };
}

/**
 * THE DEBUG QUERY - `?titlecard=2` previews act 2 once. Pure: hand it `location.search`, get an
 * ACTS row or null. Same contract as looklink.js's `lookFromSearch`: a missing, duplicated,
 * empty or nonsense value is the no-parameter path, never a throw.
 */
export function actFromSearch(search) {
  let raw = null;
  try { raw = new URLSearchParams(search || '').get('titlecard'); } catch { return null; }
  if (raw === null) return null;
  return actByNumber(raw);
}

/** The one-shot latch's storage key. Exported so a test can assert its shape rather than guess. */
export function latchKey(charName, act) { return `sqAct_${charName}_${act}`; }

// ---------------------------------------------------------------------------
// THE DOM HALF
// ---------------------------------------------------------------------------

const hasDom = () => typeof document !== 'undefined' && !!document.body;

const TREE_CALLING_ACT = 2;
const treeCardOwed = () => treePending || !!store.me?.treeCardPending || liveVariant === 'tree';
function heldAct(act) {
  if (!act || act.n !== TREE_CALLING_ACT) return false;
  return !store.me?.treeForm || treeCardOwed();
}
let lastSync = null; // the last {name, quests} a sync saw, so a held act can be re-offered
const gate = createActGate({
  seen: (name, n) => {
    try { return !!localStorage.getItem(latchKey(name, n)); } catch { return false; }
  },
  latch: (name, n) => {
    try { localStorage.setItem(latchKey(name, n), '1'); } catch { /* private mode: shows again next session, which is the kind way round */ }
  },
  held: heldAct,
});

let live = null;      // the live element, or null
let liveTimer = null;
let liveVariant = null; // 'tree' while the Tree Calling's card is the one on screen

// ---------------------------------------------------------------------------
// THE STYLES
// ---------------------------------------------------------------------------
// Not a single duration is typed in here. Every one is interpolated out of TIMING above, which
// is why the keyframes and the JS teardown timer cannot drift: re-time the card by editing that
// table and the veil's own percentage stops move with it. (A keyframe SELECTOR cannot be a
// custom property - `var(--x) { ... }` is not valid CSS - so the stops have to be baked at
// build time like this rather than written onto the element. The per-stroke stagger is the one
// thing that does ride inline vars, because it differs per path.)
const PCT = (ms) => `${((ms / TOTAL_MS) * 100).toFixed(3)}%`;
const CSS = `
#titlecard {
  position: fixed; inset: 0; z-index: 18;
  pointer-events: none;
  display: flex; align-items: flex-start; justify-content: center; padding-top: max(9vh, 64px);
  opacity: 0;
  /* (2026-12-24: the card hangs in the upper third on a shade of its own and the world stays lit under
     it. It used to dim the whole frame to near black, so a chapter opened by hiding its first view.) */
  background:
    radial-gradient(ellipse 74% 40% at 50% 20%, rgba(14, 9, 5, 0.74) 0%, rgba(12, 8, 4, 0.50) 55%, transparent 100%),
    linear-gradient(180deg, rgba(8, 5, 2, 0.34), rgba(8, 5, 2, 0.10) 60%, rgba(8, 5, 2, 0.22));
  animation: tc-veil ${TOTAL_MS}ms linear both;
}
#titlecard * { pointer-events: none; }
@keyframes tc-veil {
  0% { opacity: 0 }
  ${PCT(TIMING.fadeIn)} { opacity: 1 }
  ${PCT(TIMING.fadeIn + TIMING.grow + TIMING.hold)} { opacity: 1 }
  100% { opacity: 0 }
}
#titlecard .tc-group {
  display: flex; align-items: center;
  gap: clamp(12px, 3.2vmin, 30px);
  padding: 0 5vw; max-width: 100%;
}
#titlecard .tc-tree {
  flex: none; display: block; overflow: visible;
  width: clamp(64px, 14.5vmin, 128px); height: clamp(86px, 19.5vmin, 172px);
}
#titlecard .tc-words { min-width: 0; }
#titlecard .tc-act {
  font-family: var(--font-display, 'Lilita One', 'Trebuchet MS', sans-serif);
  font-size: clamp(30px, 8.4vmin, 72px);
  line-height: 1.02; letter-spacing: 0.055em;
  color: var(--title-gold, #e8b23e);
  text-shadow: 0 2px 0 rgba(64, 38, 8, 0.55), 0 0 26px rgba(232, 178, 62, 0.30);
  white-space: nowrap;
  opacity: 0;
  animation: tc-word ${TIMING.fadeIn}ms ease-out ${Math.round(TIMING.fadeIn * 0.35)}ms both;
}
#titlecard .tc-name {
  margin-top: clamp(3px, 0.9vmin, 9px);
  font-family: var(--font-body, 'Fredoka', 'Trebuchet MS', sans-serif);
  font-weight: 500;
  font-size: clamp(12.5px, 2.9vmin, 25px);
  letter-spacing: 0.13em; line-height: 1.25;
  /* THE PAPER COLOUR, and the one place the brief's words had to be read rather than obeyed.
     --paper-ink (#2f2317) is the game's paper BODY ink: 11.8 : 1 against a cream sheet and
     effectively invisible on a dark vignette. The card wears the SHEET's own colour instead,
     --paper (#e5dcc6), which is the same stock the tracker and the quest journal are printed on
     and lands around 13 : 1 here. Same family, readable side up. */
  color: var(--paper, #e5dcc6);
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.7);
  opacity: 0;
  animation: tc-word ${TIMING.fadeIn}ms ease-out ${Math.round(TIMING.fadeIn * 1.4)}ms both;
}
@keyframes tc-word {
  from { opacity: 0; transform: translateY(0.42em) }
  to   { opacity: 1; transform: translateY(0) }
}
/* THE OAK. Each stroke is drawn by unrolling a normalized dash (pathLength="1" on every path,
   so one dasharray serves every length), staggered up the tree so the trunk rises before the
   branches unfold. The leaves pop last. */
#titlecard .tc-draw {
  fill: none; stroke-linecap: round; stroke-linejoin: round;
  stroke-dasharray: 1; stroke-dashoffset: 1;
  animation: tc-draw var(--tc-span) ease-out var(--tc-at) both;
}
@keyframes tc-draw { to { stroke-dashoffset: 0 } }
#titlecard .tc-leaf {
  transform-box: fill-box; transform-origin: 50% 50%;
  opacity: 0; transform: scale(0.1);
  animation: tc-leaf var(--tc-span) cubic-bezier(0.2, 1.5, 0.4, 1) var(--tc-at) both;
}
@keyframes tc-leaf {
  from { opacity: 0; transform: scale(0.1) }
  60%  { opacity: 1; transform: scale(1.14) }
  to   { opacity: 1; transform: scale(1) }
}
/* THE CHAPTER VARIANT — same card, quieter: a sprig instead of an oak, and type a third down. */
#titlecard.is-chapter .tc-tree { width: clamp(34px, 7vmin, 62px); height: clamp(46px, 9.5vmin, 84px); }
#titlecard.is-chapter .tc-act { font-size: clamp(21px, 5.4vmin, 44px); }
#titlecard.is-chapter .tc-name { font-size: clamp(11.5px, 2.4vmin, 19px); }
/* THE TREE CALLING's card: the act card's oak and veil, with a three-word title where an act has
   a numeral, so the type steps down a size and may wrap on a narrow phone rather than run off it. */
#titlecard.is-tree .tc-act { font-size: clamp(26px, 6.6vmin, 58px); white-space: normal; }
#titlecard.is-chapter { background:
  radial-gradient(ellipse 62% 32% at 50% 18%, rgba(14, 9, 5, 0.66) 0%, rgba(12, 8, 4, 0.42) 55%, transparent 100%); }
/* REDUCED MOTION — and the identical rules under .tc-still, which is how the shot harness and a
   test can force the same rendering without lying to the browser about the user's preference.
   The GROWTH stops; the fade does not. A card that appeared with no transition at all would be a
   flash, which is the thing the preference exists to prevent. */
@media (prefers-reduced-motion: reduce) {
  #titlecard .tc-draw { animation: none; stroke-dashoffset: 0 }
  #titlecard .tc-leaf { animation: none; opacity: 1; transform: none }
  #titlecard .tc-act, #titlecard .tc-name { animation: none; opacity: 1; transform: none }
}
#titlecard.tc-still .tc-draw { animation: none; stroke-dashoffset: 0 }
#titlecard.tc-still .tc-leaf { animation: none; opacity: 1; transform: none }
#titlecard.tc-still .tc-act, #titlecard.tc-still .tc-name { animation: none; opacity: 1; transform: none }
/* A SHORT LANDSCAPE PHONE (844 x 390 and friends) is the tightest box this card has to sit in.
   vmin already shrinks everything against the 390px side; this only tightens the gap so the oak
   and the numeral stay one group rather than drifting to opposite edges. */
@media (max-height: 460px) { #titlecard .tc-group { gap: clamp(10px, 2.4vmin, 18px) } }
`;

let styled = false;
function ensureStyle() {
  if (styled || !hasDom()) return;
  styled = true;
  const s = document.createElement('style');
  s.id = 'titlecard-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

// A drawn stroke: `at` and `span` are FRACTIONS of the growth window, so re-timing the whole
// card is one number in TIMING and the tree keeps its internal rhythm.
function stroke(d, width, colour, at, span) {
  const start = Math.round(TIMING.fadeIn * 0.5 + TIMING.grow * at);
  const dur = Math.round(TIMING.grow * span);
  return `<path class="tc-draw" d="${d}" pathLength="1" stroke="${colour}" stroke-width="${width}"`
    + ` style="--tc-at:${start}ms;--tc-span:${dur}ms" />`;
}
function leaf(cx, cy, rx, ry, rot, colour, at) {
  const start = Math.round(TIMING.fadeIn * 0.5 + TIMING.grow * at);
  const dur = Math.round(TIMING.grow * 0.22);
  return `<ellipse class="tc-leaf" cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${colour}"`
    + ` transform="rotate(${rot} ${cx} ${cy})" style="--tc-at:${start}ms;--tc-span:${dur}ms" />`;
}

const BARK = '#c9a25a';   // a muted gold bark, so the oak belongs to the same palette as the numeral
const LEAF = '#74af4c';   // --accent, the game's leaf green
const LEAF2 = '#9ccc63';  // its lighter twin, so the canopy is not one flat colour

// THE OAK — a trunk that rises, four branches that unfold outward-and-up in alternating pairs,
// a crown, and six leaves that pop last. Everything is timed as a fraction of the growth window.
function oakSvg() {
  return `<svg class="tc-tree" viewBox="0 0 120 168" aria-hidden="true">`
    + stroke('M60 166 C 61 140 57 122 59 102 C 61 84 58 68 60 44', 7.0, BARK, 0.00, 0.42)
    + stroke('M59 106 C 47 101 38 93 32 80', 4.6, BARK, 0.30, 0.30)
    + stroke('M60 92 C 73 88 82 79 88 66', 4.6, BARK, 0.40, 0.30)
    + stroke('M60 74 C 49 70 42 62 38 50', 4.0, BARK, 0.52, 0.28)
    + stroke('M60 62 C 70 58 77 49 80 38', 4.0, BARK, 0.60, 0.28)
    + stroke('M60 44 C 57 37 58 31 61 24', 3.4, BARK, 0.68, 0.24)
    + leaf(27, 75, 12.5, 8.4, -22, LEAF, 0.60)
    + leaf(93, 61, 12.5, 8.4, 22, LEAF2, 0.65)
    + leaf(33, 45, 11.5, 7.8, -30, LEAF2, 0.70)
    + leaf(85, 33, 11.5, 7.8, 28, LEAF, 0.74)
    + leaf(61, 18, 12.5, 8.4, 5, LEAF, 0.78)
    + leaf(45, 28, 10.5, 7.0, -12, LEAF2, 0.82)
    + leaf(75, 48, 10.5, 7.0, 16, LEAF2, 0.86)
    + leaf(44, 58, 10.0, 6.6, -18, LEAF, 0.90)
    + `</svg>`;
}

// THE SPRIG — the chapter card's quieter mark. One stem, two leaves, no canopy.
function sprigSvg() {
  return `<svg class="tc-tree" viewBox="0 0 70 120" aria-hidden="true">`
    + stroke('M35 118 C 36 96 33 78 35 56 C 36 44 34 36 35 24', 5.0, BARK, 0.00, 0.55)
    + stroke('M35 72 C 27 68 22 62 19 52', 3.6, BARK, 0.42, 0.30)
    + stroke('M35 54 C 44 50 49 43 51 33', 3.6, BARK, 0.56, 0.30)
    + leaf(15, 47, 9.5, 6.2, -30, LEAF, 0.70)
    + leaf(55, 28, 9.5, 6.2, 28, LEAF2, 0.78)
    + leaf(35, 18, 9.0, 6.0, 4, LEAF, 0.86)
    + `</svg>`;
}

// The only two strings the card prints. Both are built from a numeral and a table row, so there
// is no authored sentence here for test/noemdash to police beyond the act names in shared/acts.js.
function paint({ label, name, chapter, variant }) {
  if (!hasDom()) return;
  ensureStyle();
  dismiss();
  const el = document.createElement('div');
  el.id = 'titlecard';
  if (chapter) el.className = 'is-chapter';
  else if (variant) el.className = `is-${variant}`;
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<div class="tc-group">${chapter ? sprigSvg() : oakSvg()}`
    + `<div class="tc-words"><div class="tc-act"></div><div class="tc-name"></div></div></div>`;
  // textContent, never innerHTML, for the two player-visible strings. The act name is authored
  // data today, but `showChapter(n, name)` takes a name from a caller, and a quest title can be
  // owner-authored (server/quests-store.js) - so the card is XSS-inert by construction, the same
  // rule test/xss.mjs holds the rest of the client to.
  el.querySelector('.tc-act').textContent = label;
  el.querySelector('.tc-name').textContent = name || '';
  document.body.appendChild(el);
  live = el;
  liveVariant = variant || null;
  liveTimer = setTimeout(dismiss, TOTAL_MS + 120); // +120ms: outlast the animation, never race it
}

/** Tear the card down early (a new card, a zone change, a test). Idempotent. */
export function dismiss() {
  if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
  if (live) { live.remove(); live = null; }
  liveVariant = null;
}

/** Is a card on screen? Read by the guard, and by the shot harness. */
export function isLive() { return !!live; }

// The live world, as `canShow` wants it. The one place this module looks at global state.
function env() {
  const ts = hasDom() ? document.getElementById('title-screen') : null;
  let coachCard = false;
  // coach.js is READ here and nowhere written: `state_` is its own documented test/debug seam
  // (the live machine), and `card()` is the same question coach.field asks before it shows one.
  try { coachCard = !!coach.state_?.card?.(); } catch { /* coach not initialized yet */ }
  // FIRST LOAD (arrival.js): on a brand-new squirrel's arrival the coach card is held OFF screen
  // until this card has had its turn, so it is not yet "a screen that needs the room". Everyone
  // else, and this same arrival once the card has painted, reads the coach exactly as before.
  if (arrival.holdsCoach()) coachCard = false;
  return {
    live: !!live,
    titleScreen: !!ts && ts.style.display !== 'none',
    joined: !!store.joined,
    dead: !!store.me?.dead,
    coachCard,
  };
}

// ---------------------------------------------------------------------------
// THE PUBLIC SURFACE
// ---------------------------------------------------------------------------

/**
 * Show an act card. Takes an act NUMBER (2) or an ACTS row. The story worker's hook: it bypasses
 * the once-per-character latch on purpose, because an explicit call is an explicit intent - the
 * latch exists to stop the automatic trigger repeating itself, not to veto a scripted beat.
 * The card is QUEUED, not painted, so `canShow`'s rules still apply: it will not paint over the
 * title screen, a death, or a live coach card.
 */
export function show(act) {
  const a = typeof act === 'object' && act ? act : actByNumber(act);
  if (!a) return false;
  gate.queue(a);
  tick();
  return true;
}

export function showChapter(n, name) {
  if (!CHAPTER_CARDS) return false;
  const numeral = roman(n);
  if (!numeral) return false;
  // Painted immediately rather than queued, and the difference from `show` is deliberate: a
  // chapter card is a small flourish tied to a moment, so if the moment is not paintable (the
  // title screen, a death, a lit coach card) the right answer is to skip it, not to save it up
  // and fire it minutes later attached to nothing.
  if (!canShow(env())) return false;
  paint({ label: `CHAPTER ${numeral}`, name, chapter: true });
  return true;
}

export const TREE_CARD = { label: 'THE TREE CALLING', name: 'You are a tree squirrel.' };
let treePending = false;
export function showTreeCalling() {
  treePending = true;
  tick();
  return true;
}

/**
 * `welcome` - the character has landed. Primes the latch (see createActGate.prime) and then
 * evaluates the same sync every later `{t:'quests'}` frame gets, which is what puts the ACT I
 * card in front of a brand-new squirrel.
 */
export function onWelcome(charName, quests) {
  if (!charName) return;
  lastSync = { name: charName, quests };
  gate.prime(charName, quests);
  gate.sync(charName, quests);
  tick();
}

// Is the act the last sync reached one this character has not seen, and was it being held? Cheap:
// one table lookup and one storage read, and only ever asked while nothing else is pending.
function heldActWaiting() {
  const act = actForChapter(reachedChapter(lastSync.quests));
  if (!act || act.n !== TREE_CALLING_ACT) return false;
  try { return !localStorage.getItem(latchKey(lastSync.name, act.n)); } catch { return false; }
}

/** A `{t:'quests'}` sync. The whole automatic trigger, and it costs one integer compare. */
export function onQuestSync(quests) {
  const name = store.me?.name;
  if (!name) return;
  lastSync = { name, quests };
  gate.sync(name, quests);
  tick();
}

/**
 * THE DEBUG QUERY. `?titlecard=2` previews act 2 once, then STRIPS itself from the address bar
 * exactly the way title.js strips `?look=` and `?door=`: replaceState (Back gains no phantom
 * step), guarded (a file:// open or an opaque origin throws here and must not take boot down),
 * and stripped so a refresh - or a re-share of what is now in the address bar - does not re-fire
 * an animation nobody asked for. Client only; nothing about it reaches the server.
 */
export function readDebugQuery(search) {
  if (!hasDom()) return null;
  const a = actFromSearch(search === undefined ? location.search : search);
  if (!a) return null;
  try {
    const url = new URL(location.href);
    url.searchParams.delete('titlecard');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch { /* no history API - the preview still plays */ }
  gate.queue(a);
  return a;
}

/**
 * THE PUMP. Called off main.js's existing 4 Hz coach poll - not the frame loop, because a card
 * that arrives 250 ms late is indistinguishable from one that arrives on time, and this is not
 * work worth doing sixty times a second. Paints a pending card the moment the world is ready
 * for it; does nothing at all, ever, if nothing is pending.
 */
export function tick() {
  // THE TREE CALLING: Act II was held behind the calling's card; once that card has come and gone,
  // offer the last sync again so Act II follows it. One property read when nothing is held.
  if (lastSync && !live && !gate.pending() && !treeCardOwed() && heldActWaiting()) gate.sync(lastSync.name, lastSync.quests);
  if (!gate.pending() && !treePending) return;
  // FIRST LOAD: the ACT I card waits for the world to come up under it rather than opening on the
  // arrival's black sheet. arrival.js pumps this again the moment the sheet starts to lift.
  if (arrival.holdsCard()) return;
  // THE TREE CALLING's card goes first when both are owed: it is the moment the player just had.
  if (treePending) {
    if (!canShow(env())) return;
    treePending = false;
    paint({ label: TREE_CARD.label, name: TREE_CARD.name, chapter: false, variant: 'tree' });
    return;
  }
  const a = gate.take(env());
  if (!a) return;
  paint({ label: `ACT ${roman(a.n)}`, name: a.name, chapter: false });
}

// Test/debug seam, the same shape coach.js's `state_` is: the live gate, so a test can drive the
// real machine rather than a copy of it that could drift.
export const gate_ = gate;
