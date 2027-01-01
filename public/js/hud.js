import * as THREE from 'three';
import * as ui from './ui.js';
import { escapeHtml } from './escape.js';
import { store, charState as state } from './state.js';
import { layoutTopRight } from './minimap.js';
import { ascentAltitude, ASCENT_SUMMIT_Y, parseClimbId } from '/shared/dungeon.js';
import { chatBand, toastBottom, topBand, tipDock, unionRect, compactTier, HUD_GAP, HUD_SURFACES } from './hudlayout.js';
// ONE-DIRECTIONAL: hud.js → coach.js, never back. coach.js imports state/keybinds/escape only,
// so the teaching channel can be driven headlessly by test/coach.mjs and the artshot harness.
import * as coach from './coach.js';

const el = (id) => document.getElementById(id);
// Measured box of a VISIBLE element, or null. The layout passes below all derive from real
// boxes rather than fixed offsets, and this is the one place that decides what "visible" means.
const rect = (id) => { const n = el(id); return n && n.offsetParent ? n.getBoundingClientRect() : null; };

export function enemyName(type) {
  return {
    // --- regular mobs — Title Case, in ENEMY_TYPES order ---
    dummy: 'Training Dummy', fieldmouse: 'Field Mouse', dungbeetle: 'Dung Beetle',
    rat: 'Sewer Rat', spider: 'Cellar Spider', spiderling: 'Spiderling',
    broodspider: 'Brood Spider', bat: 'Dusk Bat', rootling: 'Rootling',
    thornbeast: 'Thornbeast', hornet: 'Hornet', shrike: 'Shrike',
    thornling: 'Thornling', rotgrub: 'Rotgrub', gloomcrawler: 'Gloom-crawler',
    hollowed: 'Hollowed', blightspawn: 'Blight-spawn', blightling: 'Blightling',
    gravecap: 'Gravecap', rootwyrm: 'Rootwyrm',
    coilrun: 'Coilrun', peckwarden: 'Peckwarden', waxborn: 'Waxborn',
    condor: 'Condor', // an ELITE, not boss:true (the Warden convention) → Title Case, not caps
    // --- bosses — ALL CAPS ---
    toadking: 'OLD WARTHOPPER', bramblewarden: 'THE BRAMBLE WARDEN', ratking: 'THE RAT KING',
    broodmother: 'THE BROODMOTHER', magpie: 'THE MAGPIE', moonowl: 'THE MOONOWL',
    gnarl: 'THE GNARL', heartofhollowing: 'HEART OF THE HOLLOWING', heartrot: 'THE HEARTROT',
    coilmother: 'THE COILMOTHER', sable: 'SABLE THE TRUNKSTALKER', waxenqueen: 'THE WAXEN QUEEN',
    thornbeak: 'THORNBEAK THE IMPALER', skyreaver: 'SKYREAVER, THE REDTAIL',
    longshadow: 'LONGSHADOW, THE GHOST OF THE SCARP', stormcrown: 'STORMCROWN, THE GOLDEN EAGLE',
    // ACT IV — THE SHADE. Mobs verbatim off the server name, bosses UPPER-CASED, which is the
    // convention test/enemynames.js asserts key for key against ENEMY_TYPES.
    stonewing: 'Stonewing', marrowgrub: 'Marrowgrub', palewatch: 'Palewatch',
    flintmaw: 'FLINTMAW', marrowmother: 'THE MARROWMOTHER', graveclaw: 'GRAVECLAW',
  }[type] || type;
}

// Pocket Torch: a warm point light follows you while the 'light' buff is up
let torchLight = null;
export function updateTorchLight(buffs) {
  const lit = (buffs || []).some((b) => b.k === 'light');
  if (lit && !torchLight && store.me.entity) {
    torchLight = new THREE.PointLight(0xffb050, 2.2, 14, 1.4);
    torchLight.position.set(0, 1.6, 0.3);
    store.me.entity.group.add(torchLight);
  } else if (!lit && torchLight) {
    torchLight.parent?.remove(torchLight);
    torchLight = null;
  }
}
// main.js's loadZone re-parents the existing torch light onto the freshly-rebuilt
// player entity after a zone swap ("survives zone swaps") — needs read access to the
// live reference, which a bare module-level `let` can't give an importer directly.
export function getTorchLight() { return torchLight; }

// ── THE TIP SYSTEM IS RETIRED; THIS IS ITS SHIM ─────────────────────────────────────────
//
// What used to live here: 27 one-shot contextual tips on an 11 s auto-hide, a 15 s anti-stacking
// gap, a dialog-vs-tip referee (`deferTutorialTip`) whose only job was to keep two helper
// surfaces from talking at once, and a `sqTut_<id>` latch per tip. Sixteen of those tips
// duplicated a step the coach now teaches with a lit control; the eleven survivors are FIELD
// CARDS in coach.js's own table, rendered in the coach's dock.
//
// `tutorialTip(id, text)` stays exported — as a thin shim into `coach.field` — precisely so the
// call sites that have not moved yet keep working unchanged while their owner retires them.
// net.js and entities.js are through: the seven duplicated lessons there are gone and the four
// survivors call `coach.field` by name. The three that remain on the shim are this file's own
// `heal` and `boss` and title.js's `periscope`. It is deleted the day the last caller goes.
//
// THE {keys, touch} SEAM MOVED WITH THE COPY, to coach.js: the card table has to resolve it, and
// hud.js importing coach.js while coach.js imported hud.js would be exactly the cycle this
// file's header rules out. Re-exported here so nothing that already imported it has to change.
export { pickVariant } from './coach.js';

export function tutorialTip(id, text) { coach.field(id, text); }
// The tip element is gone from the teaching path, so there is nothing to hide — kept as a no-op
// so a caller that still hides "the tip" is not a crash while its file's owner retires the call.
export function hideTutorialTip() { coach.dismissField(); }
// (`deferTutorialTip` — the dialog-vs-tip referee — is DELETED, not stubbed: its last caller,
// net.js's `case 'dialog'`, retired with the greeter that opened one. The coach deliberately
// stays visible UNDER an open window, because the card in play may be INSIDE that window
// — Accept, the pack's item row, Tansy's Sell row — so there is nothing left to defer.)

// ── controls-helper visibility ───────────────────────────────────────────────────────────
const HINT_KEY = 'sqwHideControlsHint';
const SHOW_KEY = 'sqwShowControlsHint';

// SUPPRESSION — the second input to what is DRAWN, and deliberately not a fourth affordance.
//
// THE BUG THAT BOUGHT IT (owner, first login, live: "this is bad. Two windows load on top of
// each other"). Below 860px the card stops being a bottom-right corner note and becomes a
// CENTRED overlay at `top:50%; left:50%` on z-index 45 (index.html, the shared
// `body.touch, body.narrow-vp` rule) — which is the exact box `.window` occupies
// (`top:50%; left:50%`, z-index 20). At the time the server auto-opened Burrnip's greeting on a
// brand-new character and the card's own default was SHOWN, so the first thing a new player saw
// on a laptop-narrow window was the reference card printed over the greeting it was supposed to
// support. Nothing was broken in either feature; they simply had no idea the other existed.
//
// BOTH of those premises are now retired by the tutorial: the greeter dialog is gone (the chain's
// first beat is accepted silently in joinWorld) and the default above is HIDDEN. THE MECHANISM
// STAYS ANYWAY, and is still load-bearing — the card is opt-in reference, and a player who has
// turned it on still opens windows the coach itself teaches them to open: Burrnip's walk-up
// dialog, the pack, Tansy's shop, the journal. On a narrow viewport every one of those lands in
// the same centred box, so an opted-in card would collide with each in turn. The collision was
// never really "card vs greeter"; it was "card vs any window", and that is what this fixes.
//
// THE RULE: what is drawn = the player's PREF and no window on screen. Suppression never touches
// the pref, so the card comes back by itself the moment the window closes, exactly as the player
// left it — a player who dismissed it stays dismissed, and one who never did is not asked to
// re-enable anything. That is why this is a separate flag rather than a call to
// setControlsHint(false): auto-hiding through the setter would silently spend the player's own
// choice on a transient collision, and the Settings checkbox would flip itself under their thumb.
//
// The single writer is main.js's frame loop (`hud.suppressControlsHint(ui.anyWindowOpen())`,
// above the `store.joined` guard so it also covers the pre-join and dead states). A poll rather
// than a hook at each of the ~20 places a window opens, because ui.anyWindowOpen() is ALREADY the
// one true answer to "is a menu surface up" — the same predicate ~14 movement/ability gates in
// main.js read — and hooking each opener is how the two features drifted apart in the first
// place. It costs one boolean compare a frame (repaint only on a real change, below).
let hintBlocked = false;
export function controlsHintOn() { return !localStorage.getItem(HINT_KEY) && !!localStorage.getItem(SHOW_KEY); }
// The ONE place the card's display and the Settings checkbox are written.
function paintControlsHint() {
  const on = controlsHintOn();
  const card = el('controls-hint');
  if (card) card.style.display = (on && !hintBlocked) ? '' : 'none';
  // Keep an OPEN Settings tab honest: `?` still fires while the Esc menu is up, and a
  // checkbox left showing the old value would be a second source of truth that lies.
  // It tracks the PREF, not what is drawn — the box is up because a window is open, and it
  // must not read as "off" just because that window is hiding the card behind it.
  const box = el('set-show-hints');
  if (box) box.checked = on;
}
export function setControlsHint(on) {
  on = !!on;
  try {
    if (on) { localStorage.removeItem(HINT_KEY); localStorage.setItem(SHOW_KEY, '1'); }
    else { localStorage.setItem(HINT_KEY, '1'); localStorage.removeItem(SHOW_KEY); }
  } catch { /* private mode / quota — the toggle still works this session, it just won't persist */ }
  paintControlsHint();
  return on;
}
// Called every frame with ui.anyWindowOpen(). Cheap on the no-change path, which is every frame
// but the two that matter.
export function suppressControlsHint(blocked) {
  blocked = !!blocked;
  if (blocked === hintBlocked) return hintBlocked;
  hintBlocked = blocked;
  paintControlsHint();
  return hintBlocked;
}
export function controlsHintBlocked() { return hintBlocked; }
export function toggleControlsHint() { return setControlsHint(!controlsHintOn()); }
export function hideControlsHint() { return setControlsHint(false); }
// ── end controls-helper visibility ───────────────────────────────────────────────────────
setControlsHint(controlsHintOn()); // apply the stored pref at boot
el('hint-x').addEventListener('click', hideControlsHint);

// THE TREE CALLING: the controls card's glide line ("hold in the air to glide", index.html
// `.ch-tree`) is true only for a tree squirrel, so it is shown only to one. Toggled off the stats
// frame that carries the flag; a no-op when the card is not in the page (tests, the title screen).
function showTreeLines(on) {
  if (typeof document === 'undefined') return;
  for (const n of document.querySelectorAll('.ch-tree')) n.hidden = !on;
}

export function updateStatsUI(s) {
  if (s.hp !== undefined) { store.me.hp = s.hp; store.me.maxHp = s.maxHp; }
  // WP-5A: per-level max stamina rides the existing 'stats' message; main.js's stamina
  // prediction + bar read state.maxStamina instead of a hardcoded 100.
  if (s.maxStamina !== undefined) state.maxStamina = s.maxStamina;
  // The Endless Climb's thin-air regen multiplier. game.js sendStats omits it when it is 1 (every
  // zone but a thin-air bough), and every stats frame is a full one, so absent means 1.
  state.staminaRegen = Number.isFinite(s.staminaRegen) ? s.staminaRegen : 1;
  if (store.me.maxHp && store.me.hp > 0 && store.me.hp / store.me.maxHp < 0.3) tutorialTip('heal', { // ONBOARDING P1 §5b row 7
    keys: '❤️ Low health! Press 3–5 to eat a berry from your hotbar.', // keys 1 and 2 are the attack and block slots
    touch: '❤️ Low health! Tap a berry slot on your hotbar to eat.',
  });
  if (s.level !== undefined) store.me.level = s.level;
  if (s.buffs) updateTorchLight(s.buffs);
  el('hud-level').textContent = `Lv ${store.me.level}`;
  el('hp-fill').style.width = `${(store.me.hp / store.me.maxHp) * 100}%`;
  el('hp-text').textContent = `${Math.round(store.me.hp)} / ${store.me.maxHp}`;
  if (s.xp !== undefined) {
    store.me.xp = s.xp; store.me.xpNext = s.next; // #36: mirror for the Character Specs sheet
    el('xp-fill').style.width = `${Math.min(100, (s.xp / s.next) * 100)}%`;
    el('xp-text').textContent = `${s.xp} / ${s.next} XP`;
  }
  if (s.acorns !== undefined) { store.me.acorns = s.acorns; el('acorn-count').textContent = s.acorns; }
  // W11-E1: the ⚔️ counter is gone from #acorn-row (owner: "take the kill count out of the stat
  // bar at the top; still count it"), so there is no #kill-count element to write — printing it
  // here would now throw on null. Counting is entirely server-side and untouched: `s.kills` still
  // arrives on every `stats` message and still feeds the Leaderboard rows, kill-quest goals and
  // bestiary reveals. Mirrored onto store.me so a future panel can show it without a wire change.
  if (s.kills !== undefined) store.me.kills = s.kills;
  if (s.buffs) {
    // Live countdown: convert the server's remaining-ms into absolute expiries and
    // re-render every second (the chip used to freeze at whatever seconds value the
    // last stats message happened to carry).
    activeBuffs = s.buffs.map((b) => ({ k: b.k, until: Date.now() + b.ms }));
    ui.renderBuffs(s.buffs);
  }
  if (store.me.tag) store.me.tag.redraw(Math.max(0, store.me.hp) / store.me.maxHp);
  // WP-2B (#12): dareStacks/diveBonus ride the same 'stats' message.
  if (s.dareStacks !== undefined) store.depthsState.dareStacks = s.dareStacks;
  if (s.diveBonus !== undefined) store.depthsState.diveBonus = s.diveBonus;
  if (s.deepest !== undefined) store.depthsState.deepest = s.deepest; // persisted record (server-sent)
  if (s.dareStacks !== undefined || s.diveBonus !== undefined || s.deepest !== undefined) updateDepthsHud();
  if (s.summited !== undefined) store.me.summited = s.summited; // W10-B/E8: the Elderwood summit flag (Specs line)
  if (s.mountainlord !== undefined) store.me.mountainlord = s.mountainlord; // W10-B/E9: the spur superboss flag (Specs line)
  if (s.burrowDash !== undefined) store.me.burrowDash = s.burrowDash; // WP-4F: main10's turn-in unlock
  // THE TREE CALLING: `treeForm` is ABSENT for a ground squirrel (the server's `|| undefined`
  // idiom), so on a FULL frame (sendStats and the welcome's stats, both of which always carry
  // `level`) absence means false. net.js also calls this with `{}` to redraw after a snapshot moves
  // the HP, and that must not read as "not a tree squirrel" (it would fold a tree squirrel's wings,
  // and the next full frame would replay the transformation), so only a full frame decides.
  if (s.level !== undefined) {
    store.me.treeForm = !!s.treeForm;
    showTreeLines(store.me.treeForm);
  }
  if (s.tutorialDone !== undefined) store.me.tutorialDone = !!s.tutorialDone;
}
const ALT_ID = 'altimeter';
export function updateAltimeter() {
  if (typeof document === 'undefined') return;      // the headless test shim has no DOM
  const panel = el('stats-panel');
  if (!panel) return;
  const alt = ascentAltitude(store.currentZoneId, store.me.y);
  // Asked BEFORE the null check, not after: `alt` is null in the sky and null in the Drey, and
  // only the id can tell those two apart.
  const climb = parseClimbId(store.currentZoneId);
  let node = el(ALT_ID);
  if (alt === null && !climb) { if (node) node.style.display = 'none'; return; }   // every zone off the climb
  if (!node) {
    node = document.createElement('div');
    node.id = ALT_ID;
    node.style.cssText = 'font-size:11px;letter-spacing:0.02em;opacity:0.85;margin-top:2px;white-space:nowrap';
    panel.appendChild(node);
  }
  node.style.display = '';
  if (climb) {
    // The bough count, with no denominator: the Climb is endless, so there is nothing to be a
    // fraction OF. The shard never shows — every shard of bough N is the same bough.
    node.textContent = `\u2601 Bough ${climb.bough}`;
    node.title = 'Boughs climbed above the Sunthrone. The sky is not measured in the tree\'s units';
    return;
  }
  // Rounded, and to the SUMMIT rather than to this tier's own top: the denominator is what makes
  // the numerator mean something ("a third of the way up the world tree", not "37 of something").
  node.textContent = `\u25B2 ${Math.round(alt)} / ${Math.round(ASCENT_SUMMIT_Y)}`;
  node.title = 'How high you are in the Eldertree. The summit beacon is the top';
}
setInterval(updateAltimeter, 200);

let activeBuffs = [];
setInterval(() => {
  if (!activeBuffs.length) return;
  const now = Date.now();
  activeBuffs = activeBuffs.filter((b) => b.until > now);
  ui.renderBuffs(activeBuffs.map((b) => ({ k: b.k, ms: b.until - now })));
}, 1000);

// ---------------------------------------------------------------------------
// Endless Depths HUD cluster (WP-2B, #12) — landing/deepest readout, affix +
// Daily Dive chips, and the Dare button. `deepest` for the SELF player is not
// sent over the wire anywhere (only `char.deepest` on OTHER players' ranks
// rows, via ui.renderRanks) — welcome/stats/zonePayload all omit it for you.
// Simplest correct source per the plan: track the best `landing` seen this
// session client-side. Resets on reload, which is fine — it's a live "how
// deep have I been today" readout, not the persisted lifetime record (that
// still shows correctly in the 🏆 ranks panel via char.deepest).
// depthsState lives at store.depthsState (state.js) — same object shape as before.
export function updateDepthsHud() {
  const inDepths = store.depthsState.landing != null;
  document.body.classList.toggle('in-depths', inDepths);
  if (inDepths) {
    el('depths-landing').textContent = `Landing ${store.depthsState.landing} · deepest ${Math.max(store.depthsState.deepest, store.depthsState.deepestSession)}`;
    const chips = el('depths-chips');
    chips.innerHTML = '';
    for (const label of store.depthsState.affix || []) {
      const chip = document.createElement('span');
      chip.className = 'depths-chip';
      chip.textContent = `☠️ ${label}`;
      chips.appendChild(chip);
    }
    if (store.depthsState.diveBonus > 1) {
      const chip = document.createElement('span');
      chip.className = 'depths-chip dive';
      chip.textContent = '🌙 +25% loot';
      chips.appendChild(chip);
    }
    const btn = el('depths-dare-btn');
    btn.disabled = !store.depthsState.wardenDown;
    btn.title = store.depthsState.wardenDown ? '' : "Fell this landing's Warden first";
    btn.textContent = store.depthsState.dareStacks > 0 ? `☠️ Dare ×${store.depthsState.dareStacks}` : '☠️ Dare';
  }
  layoutTopRight();
}

const TOUCH_MENU_GAP = 8;
// Landscape phones move the shortcut grid OUT of the left column and into the top strip beside
// the stats panel (index.html's landscape block owns its position). Same query string as that
// block — kept in sync by hand, same duplication precedent as title.js's PLAY_ZOOM. Guarded for
// the headless test shim (`globalThis.window = {}` has no matchMedia).
//
// THE `pointer: coarse` TERM WAS A BUG, and it is worth spelling out because it produced the
// worst kind of layout failure — one that only appears on a subset of devices, and only after
// a rotation. The rest of the touch HUD keys off `body.touch` (the LAST INPUT DEVICE USED);
// this one query keyed off `pointer: coarse` (the PRIMARY POINTER). Those answer different
// questions, and when they disagree the touch HUD renders with body.touch's blessing while
// the landscape ARRANGEMENT stays switched off — so the portrait column's `bottom: 78/162/
// 226/290` values run against a ~375px-tall viewport and 🛡️/🎯 climb straight into the
// minimap, with ⚔️ landing on 🎥. They disagree on any touch-capable laptop used by touch in
// a short window, and in the Browser pane at ≥768px wide (its touch emulation is width-gated,
// which is also why this survived a 667px landscape check).
//
// Dropping the term makes the two signals ONE signal: every rule inside the block is
// `body.touch`-scoped, so the selector carries the touch test and the query carries only the
// geometry. Kept byte-identical to index.html's @media condition — test/mobileparity.mjs
// asserts that, so the hand-sync this file's older comment relied on is now enforced.
const LANDSCAPE_PHONE_QUERY = '(orientation: landscape) and (max-height: 500px)';
const LANDSCAPE_PHONE_MQ = (typeof window !== 'undefined' && window.matchMedia)
  ? window.matchMedia(LANDSCAPE_PHONE_QUERY)
  : null;
export function layoutTouchLeft() {
  // THE TIER DECIDES SIZES, SO IT RUNS BEFORE ANYTHING MEASURES. applyViewportTier toggles
  // `tiny-vp`, which CHANGES the stats panel's width — so a pass that measures first and lets
  // the tier settle afterwards reads a stale box. That is not hypothetical: arriving at
  // 600x400 FROM 600x250, this pass measured the compacted 148px panel, parked the landscape
  // strip at x170, and then the tier released the panel back to 196px — leaving the ☰ handle
  // and chat sitting 40px inside it. Resize listeners fire in registration order, which is a
  // terrible thing to depend on, so every measuring pass re-asserts the tier itself. It is one
  // idempotent classList.toggle; calling it three times a resize costs nothing.
  applyViewportTier();
  const panel = el('stats-panel');
  const menu = el('touch-menu');
  if (!panel || !menu) return;
  // MEASURE WITH ONE RULER. This column advanced on `offsetTop + offsetHeight` while every
  // other pass — and the overlap sweep that judges them all — reads getBoundingClientRect().
  // Those disagree: offsetHeight is a rounded integer of the layout box, the rect carries the
  // fractional truth. On a 320px phone the stats panel measures 139 one way and 144 the other,
  // so the 8px gap this pass thought it was leaving was really 3px — and at a different UI
  // scale that goes negative and the ☰ handle lands ON the panel. That is the 52x3 overlap the
  // sweep reported: a measurement bug, not a spacing bug, so the fix is one ruler rather than
  // a bigger constant.
  const panelBox = panel.getBoundingClientRect();
  if (!panelBox.height) return; // pre-join the HUD is display:none — leave the CSS fallback alone
  let y = Math.round(panelBox.bottom) + TOUCH_MENU_GAP;
  // THE GUEST BADGE TAKES THE SLOT DIRECTLY UNDER THE PLATE — in compact only.
  //
  // Above the compact breakpoint it is a centred pill in the top-centre strip and this pass must
  // not touch it (moving it would be a change to the 1280x800 layout). In compact the stylesheet
  // has already left-aligned it into this column, and a column member whose `top` is a constant
  // is the exact defect this measured stack exists to remove: the plate's height changes with the
  // UI scale, with a buff landing, and with the breakpoint. So it is stacked, and the tracker
  // below it moves for it — which is what makes "never over the bars" a property of the layout
  // rather than of a number that happened to fit.
  //
  // Conditional like every other member: a non-guest session has no badge at all, and the slot
  // collapses rather than leaving a hole.
  const badge = el('guest-badge');
  const badgeBox = compactOn && badge && badge.offsetParent
    && getComputedStyle(badge).display !== 'none' ? badge.getBoundingClientRect() : null;
  if (badgeBox && badgeBox.height) {
    badge.style.top = `${y}px`;
    y += Math.round(badgeBox.height) + TOUCH_MENU_GAP;
  } else if (badge) {
    badge.style.removeProperty('top'); // hand the centred pill back to the stylesheet
  }
  const party = el('party-panel');
  const partyBox = party && party.style.display !== 'none' ? party.getBoundingClientRect() : null;
  if (partyBox && partyBox.height) {
    party.style.top = `${y}px`;
    y += Math.round(partyBox.height) + TOUCH_MENU_GAP;
  }
  if (LANDSCAPE_PHONE_MQ?.matches && document.body.classList.contains('touch')) {
    for (const id of ['touch-menu', 'btn-drawer', 'tracker', 'chat-dock']) el(id)?.style.removeProperty('top');
    // THE TOP STRIP STARTS WHERE THE STATS PANEL ENDS — measured, not assumed. The landscape
    // rules hardcoded `left: 216px` for the ☰ handle and the chat panel, which was fitted to a
    // stats panel ~206px wide. But that width is itself breakpoint-dependent (252px on the
    // desktop branch, narrower once the max-width:900px / pointer:coarse rule bites), so at
    // 932x430 the panel reaches x266 and both landed ON TOP of it. Same defect class as the
    // overlap this whole pass is fixing: a fixed offset standing in for a box that moves.
    const sp = panel.getBoundingClientRect();
    const stripX = Math.round(sp.right) + TOUCH_MENU_GAP;
    // #chat-dock is the phone HUD's (phonehud.js, behind ?phonehud=new): its 💬 takes the ☰
    // handle's corner of the strip, the handle being hidden there. Absent otherwise, and a no-op.
    for (const id of ['btn-drawer', 'chat-panel', 'chat-dock']) el(id)?.style.setProperty('left', `${stripX}px`);
    return;
  }
  // …and portrait hands `left` back to the stylesheet, or a rotate would strand both elements
  // out in the middle of the screen where the landscape strip used to be.
  for (const id of ['btn-drawer', 'chat-panel', 'chat-dock']) el(id)?.style.removeProperty('left');
  // MOBILE PARITY: the quest tracker joins the column between the party panel and the shortcut
  // grid. It was display:none on touch, which left a phone player with no visible objectives
  // at all. Conditional like the party panel (renderTracker hides it when nothing is active),
  // so it collapses its slot rather than leaving a hole — the same rule layoutTouchRight uses.
  const tracker = el('tracker');
  const trackerBox = tracker && tracker.style.display !== 'none' ? tracker.getBoundingClientRect() : null;
  if (trackerBox && trackerBox.height) {
    tracker.style.top = `${y}px`;
    y += Math.round(trackerBox.height) + TOUCH_MENU_GAP; // same one ruler as above
  }
  // THE COACH IS NO LONGER IN THIS COLUMN. It used to take the slot directly under the tracker
  // right here; as of the "coach front-and-centre" pass it is a centred LOWER-MIDDLE prompt that
  // docks itself off the bottom cluster (coach.js `dock()`), because an instruction a new player
  // has to go looking for in a corner is not an instruction — the owner's words on the shipped
  // spawn screen. Nothing replaces the slot: the ☰ handle simply moves up, which is what this
  // measured stack already does with any absent member.
  // DECLUTTER: the column's last member at rest is the ☰ handle — the ten panel buttons that
  // used to be parked here permanently now live in the drawer it opens. The drawer, when open,
  // fans out directly below the handle so the thing you tapped is still under your thumb.
  const handle = el('btn-drawer');
  const handleBox = handle ? handle.getBoundingClientRect() : null;
  if (handleBox && handleBox.height) {
    handle.style.top = `${y}px`;
    y += Math.round(handleBox.height) + TOUCH_MENU_GAP; // same one ruler as above
  }
  // THE PHONE HUD'S CHAT DOCK (phonehud.js, behind ?phonehud=new) takes the same slot: the flag
  // hides the ☰ handle above (one menu), and the 💬 / 😊 pair is this column's last member instead.
  // Conditional like every member here: without the flag the dock does not exist, or is
  // display:none, and this is a no-op.
  const dock = el('chat-dock');
  const dockBox = dock && dock.offsetParent ? dock.getBoundingClientRect() : null;
  if (dockBox && dockBox.height) {
    dock.style.top = `${y}px`;
    y += Math.round(dockBox.height) + TOUCH_MENU_GAP;
  }
  menu.style.top = `${y}px`;
}
if (typeof ResizeObserver === 'function' && el('stats-panel')) {
  const ro = new ResizeObserver(layoutTouchLeft);
  ro.observe(el('stats-panel'));
  // The party panel grows a row per member; the cluster below it has to follow.
  if (el('party-panel')) ro.observe(el('party-panel'));
  // …and so does the guest badge, which is 0x0 until the server confirms a guest welcome and
  // then grows a second row at boot for a device with a saved sqwirl. Neither is a resize.
  if (el('guest-badge')) ro.observe(el('guest-badge'));
  // …and so does the tracker, which grows and shrinks as quests are taken and turned in.
  if (el('tracker')) ro.observe(el('tracker'));
  // (the coach used to be observed here too — it left this column; coach.js owns its own dock.)
}
// Guarded: test/npcfacing.mjs (and friends) import this module graph headless with a
// bare `globalThis.window = {}` shim, so there is no addEventListener to hang this on.
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', layoutTouchLeft);

// X-6: the right-thumb COLUMN is now a measured stack too, for the same reason the left
// one is — it has grown a third occupant and none of the members are unconditional.
// Bottom to top: ⚔️ #btn-attack (fixed, W-F's landed anchor and never moved by this) →
// 🕳️ #btn-dash (hidden until the Act II unlock) → 🎯 #btn-lock (X-6) → the [✋ …]
// #interact-hint pill (only near something interactable). Static CSS `bottom`s can't
// express that: with dash still locked, a hardcoded 🎯 at 226 would float with a 56px
// hole under it, and once dash unlocks a hardcoded pill would land on top of whatever
// took its old slot. So each visible member is parked directly above the previous one's
// measured top edge and hidden members collapse their slot.
//
// Measured via getBoundingClientRect → "distance from the viewport bottom", which folds
// the safe-area insets in for free (the CSS `bottom` values in index.html are calc()s
// with env() and are the pre-JS fallback only; an inline px value overrides them).
const TOUCH_RIGHT_GAP = 8;
// 🛡️ #btn-block joins the stack above 🎯 (mobile parity for the held block key). It is
// unconditional — unlike 🕳️ dash it never hides — so it can take any slot; above 🎯 keeps
// the two held combat verbs adjacent to the ⚔️ anchor. The measured stack means adding it
// costs no hand-tuned pixel: every member above it moves up by its height + the gap.
const TOUCH_RIGHT_STACK = ['btn-dash', 'btn-lock', 'btn-block', 'interact-hint'];
export function layoutTouchRight() {
  if (!document.body.classList.contains('touch')) return;
  // THIS COLUMN'S CEILING IS THE TOP-RIGHT STACK, so that stack has to be settled before we
  // measure it. layoutTopBand owns the camera rail's position, and its resize listener is
  // registered AFTER this one — so on a resize the ceiling was computed from the rail's old
  // box and then the rail moved underneath it. Arriving at 320x568 from landscape, that put
  // 🛡️ 5px into the rail. Same lesson as the viewport tier: depend on an explicit call, never
  // on listener registration order. layoutTopBand is idempotent, so calling it here is free.
  layoutTopBand();
  // Landscape phones do NOT have this column: index.html's landscape block lays ⚔️ ⤴️ 🎯 🕳️
  // out as one bottom ROW and parks the [✋ …] pill in the band above it. Those are stylesheet
  // rules, so the inline `bottom`s written below would beat them — and did, before this guard:
  // 🕳️ floated mid-screen, and the pill and 🎯 both landed on top of the shrunken minimap.
  // Clear the inline values instead and hand the cluster to the CSS (same handoff
  // layoutTouchLeft() does for #touch-menu; the resize listener re-runs both across a rotate).
  // Nothing needs collapsing there: 🕳️ — the one member that hides — is the row's OUTERMOST
  // slot, so a locked Burrow Dash just ends the row early instead of leaving a hole.
  if (LANDSCAPE_PHONE_MQ?.matches) {
    for (const id of TOUCH_RIGHT_STACK) {
      el(id)?.style.removeProperty('bottom');
      el(id)?.style.removeProperty('right'); // the wrap below may have written one
    }
    return;
  }
  const anchor = el('btn-attack');
  if (!anchor) return;
  const r = anchor.getBoundingClientRect();
  if (!r.height) return; // pre-join / hidden HUD — leave the CSS fallback alone
  const ceiling = touchRightCeiling();
  // The column's own right inset, read off the anchor rather than re-deriving the env()
  // calc()s — whatever the safe area did to ⚔️ is what a wrapped column should inherit.
  const baseRight = Math.max(0, Math.round(window.innerWidth - r.right));
  const pitch = r.width + TOUCH_RIGHT_GAP; // ⚔️ is the widest member, so this can't overlap
  const yStart = window.innerHeight - r.top + TOUCH_RIGHT_GAP;
  let y = yStart;
  let col = 0;
  for (const id of TOUCH_RIGHT_STACK) {
    const node = el(id);
    if (!node || !node.offsetHeight) continue; // display:none — its slot closes up
    // WRAP rather than climb — but only INTO ROOM THAT EXISTS. The inboard column has to
    // clear the centred hotbar cluster as well as the minimap; wrapping blind put 🛡️ straight
    // on the ability row at 320px wide (found by the live size sweep, not by eye). When there
    // is nowhere to wrap to, keep stacking: a slightly tall column under the minimap is a
    // lesser evil than a button printed on the bar you are trying to read.
    // `y > yStart` also guards the degenerate case — a ceiling lower than a single button
    // places one member and accepts the squeeze rather than looping forever.
    if (y + node.offsetHeight > ceiling && y > yStart && wrapFits(col + 1, node, baseRight, pitch)) {
      col += 1;
      y = yStart;
    }
    node.style.bottom = `${y}px`;
    // col 0 hands `right` back to the stylesheet, which is where the env() inset lives.
    if (col) node.style.right = `${baseRight + col * pitch}px`;
    else node.style.removeProperty('right');
    y += node.offsetHeight + TOUCH_RIGHT_GAP;
  }
}

// THE CENTRED CLUSTER YIELDS TO THE THUMB BUTTONS — and it has to do so in EVERY
// orientation, which is why this is its own function rather than a tail of the bottom-band
// pass: that pass returns early in landscape (chat lives in the top strip there), and the
// early return was skipping the nudge entirely. At 500x280 that left the hotbar sitting on
// the stats panel with an empty transform — the size sweep's residual, traced to control
// flow rather than geometry.
export function layoutCentreBars() {
  applyViewportTier(); // sizes before measurements — see layoutTouchLeft's header
  const vw = window.innerWidth;
  // THE CENTRED CLUSTER YIELDS TO THE THUMB BUTTONS. Priority runs thumb buttons > hotbar >
  // chat > toast: ⚔️/🛡️/🎯 are the primary combat controls and are anchored to the screen edge,
  // so the hotbar is what moves. It was centred with a hardcoded `-16px` nudge — a fixed offset
  // standing in for a measured box, the same defect as everywhere else in this pass — and at
  // 320px wide the centred row ran 24px under ⚔️. Nudge is now derived: shift left by exactly
  // the overlap, and no further (so a roomy screen keeps the bar dead-centre).
  const thumbs = HUD_SURFACES.thumbCluster.map(rect).filter(Boolean);
  for (const id of HUD_SURFACES.centredBars) {
    const bar = el(id);
    if (!bar || !bar.offsetParent) continue;
    bar.style.removeProperty('transform'); // hand back, then measure — idempotence
    const b = bar.getBoundingClientRect();
    // ONLY buttons on this bar's OWN ROW constrain it. Taking the leftmost thumb button
    // outright used ⤴️ jump — which sits a row BELOW the hotbar and never touches it — and
    // shoved the bar 42px off the left edge of a 320px screen. The sweep's offscreen check
    // caught that immediately, which is the argument for having it.
    // BOTH SIDES. The bar is centred, so it can be squeezed from the right (thumb buttons) or
    // the left (the stats panel, once a ~280px-tall viewport lifts the bar stack into the top
    // row). Only obstacles that share this bar's ROW count — see below.
    const row = thumbs.filter((t) => t.top < b.bottom && b.top < t.bottom);
    const leftObstacle = HUD_SURFACES.upperLeft.map(rect).filter(Boolean)
      .filter((t) => t.top < b.bottom && b.top < t.bottom);
    const pushRight = leftObstacle.length
      ? Math.max(0, Math.max(...leftObstacle.map((t) => t.right)) + HUD_GAP - b.left) : 0;
    const limit = row.length ? Math.min(...row.map((t) => t.left)) : Infinity;
    if (!Number.isFinite(limit) && pushRight === 0) continue;
    if (pushRight > 0) {
      // Room on the right is whatever the thumb column is not using. If both sides squeeze at
      // once there is no honest answer in a nudge — take the side that leaves the bar on
      // screen and let the sweep record the residue rather than pretending it is solved.
      const headroom = Number.isFinite(limit) ? Math.max(0, limit - HUD_GAP - b.right) : Infinity;
      const move = Math.min(pushRight, headroom);
      if (move > 0) { bar.style.transform = `translateX(calc(-50% + ${Math.round(move)}px))`; continue; }
    }
    if (!Number.isFinite(limit)) continue;
    // Derive the shift from the bar's UN-NUDGED centre, not from its measured box. The inline
    // transform REPLACES the stylesheet's `translateX(calc(-50% - 16px))` rather than composing
    // with it, so measuring the already-nudged box and writing the delta silently threw the
    // CSS nudge away and left 8px of overlap. Geometry from centre is immune to that.
    const centreRight = vw / 2 + b.width / 2;
    // …and never solve an overlap by pushing the bar off the OTHER edge: a bar half off screen
    // is not an improvement. Travel stops when its left edge reaches 0.
    const shift = Math.min(Math.max(0, centreRight - (limit - HUD_GAP)), Math.max(0, vw / 2 - b.width / 2));
    if (shift > 0) bar.style.transform = `translateX(calc(-50% - ${Math.round(shift)}px))`;
  }
  layoutEmoteButton();
}

function layoutEmoteButton() {
  const btn = el('emote-btn');
  if (!btn) return;
  btn.style.removeProperty('left');
  if (!compactOn || !btn.offsetParent) return;
  const row = rect('ability-bar') || rect('hotbar');
  if (!row) return;
  const w = btn.getBoundingClientRect().width;
  // Clamped to the viewport, for the same reason layoutCentreBars clamps its nudge: solving a
  // gap by pushing a control off the right-hand edge is not an improvement.
  const left = Math.min(Math.round(row.right) + HUD_GAP, Math.round(window.innerWidth - w - HUD_GAP));
  btn.style.left = `${left}px`;
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', layoutCentreBars);

// ── THE BOTTOM BAND: chat vs the centred cluster vs the toast ────────────────
// Owner screenshot from the embedded in-app panel (~600x250): the chat log printed straight
// over the hotbar, the consumable row and the emote button. Chat is authored bottom-LEFT at a
// fixed width; the hotbar is authored bottom-CENTRE. On any viewport narrow enough for the
// centred cluster to reach back past chat's right edge they occupy the same pixels — they
// miss each other by ~170px at 1280 and overlap by ~170px at 600. Nothing was watching.
//
// Same defect class as the landscape column climbing into the minimap (a fixed offset
// standing in for a box that moves), so the same cure: measure the cluster, derive chat from
// it. The DECISION is pure geometry in hudlayout.js so CI can sweep it across viewport sizes;
// everything here is measuring and assignment.
//
// Idempotence matters more than usual — this runs on every resize, so it must first HAND BACK
// what it wrote last pass and re-read the stylesheet's answer for the CURRENT breakpoint, or
// each run would compound on the previous one's output.
const BOTTOM_BAND = HUD_SURFACES.bottomCentre; // registry — see hudlayout.js
export function layoutBottomBand() {
  applyViewportTier(); // sizes before measurements — see layoutTouchLeft's header
  const chat = el('chat-panel');
  const log = el('chat-log');
  if (!chat || !log) return;
  // Landscape phones move chat into the TOP strip, where there is no cluster to collide with
  // and the stylesheet owns its box — the same handoff every other landscape branch makes.
  layoutCentreBars(); // must run in BOTH orientations — see its header
  for (const p of ['width', 'bottom']) chat.style.removeProperty(p);
  log.style.removeProperty('display');
  log.style.removeProperty('max-height');
  // LANDSCAPE: chat lives in the TOP strip, so it has no horizontal quarrel with the centred
  // cluster and the stylesheet owns its box — but it still grows DOWNWARD, and on a ~280px-tall
  // embedded panel it grew straight into the ability row. Same ladder, applied vertically:
  // clamp the log to the space above the cluster, and drop it entirely below two lines rather
  // than ship a one-line slot. The input is never touched.
  if (LANDSCAPE_PHONE_MQ?.matches) {
    const cl = unionRect(HUD_SURFACES.bottomCentre.map(rect));
    if (cl) {
      const room = cl.top - HUD_GAP - chat.getBoundingClientRect().top
        - (el('chat-inputrow')?.offsetHeight ?? 0);
      const TWO_LINES = 34;
      if (room < TWO_LINES) log.style.display = 'none';
      else if (room < log.offsetHeight) log.style.maxHeight = `${Math.round(room)}px`;
    }
    return;
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const r = chat.getBoundingClientRect();
  if (!r.height) return; // pre-join the HUD is display:none — leave the CSS fallback alone
  const inputRow = el('chat-inputrow');

  // …UNIONED WITH THE VIRTUAL STICK. Chat is authored bottom-LEFT and so is the joystick, so on
  // a phone the welcome/chat italics printed straight through the stick's circle — the one
  // control a player's thumb is already resting on. The stick joins the obstacle union rather
  // than the cluster's OTHER roles: layoutCentreBars must not start nudging the hotbar for it,
  // and the wrap check must not think the thumb column has to clear it. Because the stick's left
  // edge is at the screen edge, `beside` collapses and the ladder lifts chat ABOVE it, which is
  // the correct answer here — there is no "narrow" rung available against a bottom-left obstacle.
  const cluster = unionRect([...BOTTOM_BAND, ...HUD_SURFACES.thumbStick].map(rect));
  // Lifting must not trade the cluster overlap for a stats-panel one.
  const upperLeft = unionRect(HUD_SURFACES.upperLeft.map(rect));
  const overhead = HUD_SURFACES.lowerCentre.map(rect).filter(Boolean);

  const d = chatBand({
    vw,
    vh,
    chatLeft: Math.round(r.left),
    cssBottom: Math.round(vh - r.bottom),
    prefW: Math.round(r.width),
    logH: log.offsetHeight,
    inputRowH: inputRow ? inputRow.offsetHeight : 0,
    cluster,
    overhead,
    topLimit: Math.round(upperLeft ? upperLeft.bottom : 0) + HUD_GAP,
  });

  chat.style.width = `${Math.round(d.width)}px`;
  chat.style.bottom = `${Math.round(d.bottom)}px`;
  // The LOG is what gets dropped, never the input: an input you cannot see is a trap, a log
  // you cannot see is just quiet. Documented floor — see hudlayout.js's ladder.
  log.style.display = d.showLog ? '' : 'none';
}

const TIP_DOCK_MAX_FRAC = 0.34; // past a third of the way down, a "dock" is the float it replaced
export function layoutTutorialTip() {
  const tip = el('tutorial-tip');
  if (!tip || !tip.offsetHeight) return;
  tip.style.removeProperty('top'); // hand back last pass's output before measuring — idempotence
  const vh = window.innerHeight;
  // Everything that can occupy the top of the screen, from the registry rather than a literal.
  // upperLeft's tracker is included deliberately: a card over the live objective is the same
  // mistake one row down.
  const obstacles = [...HUD_SURFACES.upperLeft, ...HUD_SURFACES.topRight, 'compass'].map(rect).filter(Boolean);
  tip.style.top = `${Math.round(tipDock({
    obstacles,
    card: tip.getBoundingClientRect(),
    maxTop: Math.round(vh * TIP_DOCK_MAX_FRAC),
  }))}px`;
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', layoutTutorialTip);
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', layoutBottomBand);
// The cluster changes shape without a resize — the ability row reveals at a level gate, the
// hotbar re-renders when consumables change, the emote button hides on touch. Watch the boxes
// rather than hoping every caller remembers to re-run this.
//
// THE COACH CARD IS WATCHED FOR THE SAME REASON AND IT MOVES MORE THAN ANY OF THEM: it appears at
// spawn, changes height on every beat of the tutorial as its copy changes, grows a hint line when
// a player is stuck, and hides outright when the tutorial ends, none of which is a resize. It is
// the ceiling of chat's lift now, so an unwatched card means a stale lift for the whole of a new
// player's first six minutes, which is exactly the session where it matters.
if (typeof ResizeObserver === 'function') {
  const bandRo = new ResizeObserver(() => layoutBottomBand());
  for (const id of [...BOTTOM_BAND, ...HUD_SURFACES.lowerCentre]) if (el(id)) bandRo.observe(el(id));
}

// ── THE TOP BAND: stats panel · compass · zone plate ─────────────────────────
// Third instance of the same defect, and the size sweep found it rather than an eye did:
// #stats-panel is LEFT-anchored, #zone-plate is RIGHT-anchored and grows leftward, #compass is
// CENTRED, and none of them knows the others exist. At 375px wide all three land in the same
// 60px of the top row. The plate yields first (it is text — shrinking costs an ellipsis); the
// compass yields last and completely, because it is pointer-events:none decor. Decision in
// hudlayout.js; this is measuring and assignment.
// THE HEIGHT FLOOR. Below this, no amount of nudging helps: a ~250px-tall embedded panel
// cannot hold the stats panel, the minimap, the ability row, the bar stack AND the thumb
// cluster, and moving them only trades which pair overlaps. So the last rung of the ladder is
// to DROP things, in the owner's priority order — combat controls and the hotbar stay, the two
// biggest non-essential blocks go. The minimap is a navigation aid and it is what collides
// with ⚔️; the ability row is already hidden until a level gate for new players. 300px is
// chosen just under the shortest landscape phone this codebase caters for (330), so no real
// phone ever enters this tier — only embedded panels do.
const TINY_VIEWPORT_H = 300;
// ── THE NARROW TIER, and the strip it replaces ───────────────────────────────
// The desktop controls card is bottom-RIGHT with `max-width: min(288px, calc(50vw - 217px))`.
// The 217 is the centred bottom cluster's right half-extent plus the gap — a correct bound with
// a catastrophic failure mode, because it is subtractive: below 860px it drops under the card's
// readable floor, and below 380px it goes NEGATIVE, which clamps to zero and collapses the box
// to min-content. Found live at 375x812 in desktop mode (a narrow desktop window, an iPad in
// split view with a mouse, or simply a synthetic click flipping the last-input-device heuristic
// off touch): the card rendered as an unusable ~100px vertical strip down the right edge, one
// word per line, over the menu button, the minimap and the world.
//
// 914 is DERIVED, not picked: it is the width at which the corner slot can still hold 240px of
// card, which after the card's 39px of horizontal padding is ~26 characters at 11px — the same
// readability floor hudlayout.js's CHAT_MIN_W expresses for the chat log (~24 chars at 12.5px).
// It moves WITH the bound it is derived from: 2 x (240 + 190) = 860 while the cluster's right
// edge was 50% + 162, and 2 x (240 + 217) = 914 now that the block slot has widened the hotbar
// row by one 46px slot and pushed #emote-btn out to 50% + 143 (see index.html). Re-derive it
// again if that offset ever moves; do not leave it at a number a previous row width implied.
// Below it the corner is not narrow, it is gone, so the card stops trying to live there and
// takes the CENTRED OVERLAY the touch card already uses — one geometry, two ways to qualify for
// it (see index.html's shared `body.touch, body.narrow-vp` rule). Nothing at or above 860px
// moves by a pixel; test/controlshelper.mjs's corner sweep runs at 1280/1024/900, and its 900 row
// is now belt-and-braces (a 900px window is inside the narrow tier, so the real card there is the
// centred overlay) — the static desktop rules still have to clear the cluster, so it still checks.
//
// A body class rather than a CSS media query on purpose: this is the tier idiom the file already
// uses for `tiny-vp`, it keeps the threshold a named constant next to its reasoning, and it
// re-derives through the same pass every measuring function already calls before it measures.
const NARROW_VIEWPORT_W = 914;
let compactOn = false;
export function compactActive() { return compactOn; }
export function applyViewportTier() {
  // Guarded for the headless test shim, which imports this module graph with a bare
  // `globalThis.window = {}` and no document at all — the same reason every layout listener
  // in this file is guarded. This one runs at MODULE LOAD, so it is the one that actually
  // took the suite down when it was not.
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) return;
  document.body.classList.toggle('tiny-vp', window.innerHeight < TINY_VIEWPORT_H);
  document.body.classList.toggle('narrow-vp', window.innerWidth < NARROW_VIEWPORT_W);
  const next = compactTier({
    vw: window.innerWidth,
    vh: window.innerHeight,
    touch: document.body.classList.contains('touch'),
    active: compactOn,
  });
  if (next === compactOn && document.body.classList.contains('compact-hud') === next) return;
  compactOn = next;
  document.body.classList.toggle('compact-hud', next);
  // ONE SURFACE IS NOT A SIZE, IT IS A COUNT — the tracker shows three objectives on desktop and
  // one in compact, which is a re-render and not a restyle. An event rather than a direct call
  // because ui.js already imports this module graph the other way round; the listener lives in
  // ui.js next to renderTracker, where the count is decided.
  window.dispatchEvent(new CustomEvent('sqw:hudtier', { detail: { compact: next } }));
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', applyViewportTier);
applyViewportTier();

export function layoutTopBand() {
  applyViewportTier(); // the tier decides what exists before anything measures it
  const stats = el('stats-panel');
  const plate = el('zone-plate');
  if (!stats || !plate || !stats.offsetHeight || !plate.offsetHeight) return;
  const compass = document.body.classList.contains('touch') ? null : el('compass');
  if (!compass) el('compass')?.style.removeProperty('display');
  // Hand back last pass's output before measuring, or the plate would ratchet narrower on
  // every resize — the same idempotence rule the bottom band follows.
  plate.style.removeProperty('max-width');
  if (compass) compass.style.removeProperty('display');

  const pr = plate.getBoundingClientRect();
  const d = topBand({
    vw: window.innerWidth,
    statsRight: Math.round(stats.getBoundingClientRect().right),
    plateRight: Math.round(pr.right),
    plateW: Math.round(pr.width),
    // A compass already hidden by the stylesheet (landscape) reports 0 and stays hidden.
    compassW: compass && compass.offsetParent ? Math.round(compass.getBoundingClientRect().width) : 0,
  });
  // PIN IT ONLY WHEN IT IS ACTUALLY SQUEEZED. Writing the measured width back as an inline
  // max-width whenever there is room looks harmless and is not: it makes the plate UNABLE TO GROW.
  // The plate's text changes on every zone entry, and the ResizeObserver above exists precisely to
  // catch that — but an element capped at the old text's width never changes size, so the observer
  // never fires and the cap never lifts. Measured at 800x600: the plate entered the world as "The
  // Great Drey", was pinned to 120px, and then spent the rest of the session rendering "The First
  // Holl…" with 38px of spare room beside it. A constraint that has nothing to constrain is handed
  // back to the stylesheet instead, which is the same idempotence rule every pass here follows.
  if (d.plateWidth < Math.round(pr.width)) plate.style.maxWidth = `${Math.round(d.plateWidth)}px`;
  else plate.style.removeProperty('max-width');
  if (compass && compass.offsetParent !== null) compass.style.display = d.showCompass ? '' : 'none';

  // The camera rail (🎥, plus the opt-in zoom/spin controls) is the last thing in the top-right
  // corner still parked on a static `top` — layoutTopRight measures the plate → depths → online
  // → minimap stack but has never owned the rail. At 932x430 the online panel grew past it and
  // they overlapped by 21x18. Park it under whatever it actually shares a column with.
  const rail = el('zoom-btns');
  if (rail && rail.offsetParent) {
    // …and the column above it has to be SETTLED before we read it. minimap.js's
    // layoutTopRight owns the plate → depths → online → minimap stack and has its own resize
    // listener; on a wide desktop it runs after this one, so the rail's floor was computed
    // from the minimap's old top and then the minimap moved down onto it (42x7 at 1280x800).
    // Third time this lane has been bitten by listener registration order — the rule is now
    // explicit everywhere: a pass that DEPENDS on another pass CALLS it, never hopes for it.
    layoutTopRight();
    rail.style.removeProperty('top'); // hand back first — idempotence, same as everywhere else
    const rr = rail.getBoundingClientRect();
    // ONLY WHAT IS ABOVE IT IN THE STACK. The registry lists this column top to bottom, and
    // #guest-chip is listed AFTER the rail because it parks UNDER it (minimap.js layoutTopRight).
    // Taking every other member as a floor made the two chase each other: the rail dropped under
    // the chip, the chip dropped under the rail, and a phone that had dismissed the guest card
    // watched its zoom buttons and its Save chip walk off the bottom of the screen (measured at
    // 390x844: y2038, then y3838 six seconds later).
    const order = HUD_SURFACES.topRight;
    const above = order.slice(0, order.indexOf('zoom-btns')).map(rect).filter(Boolean)
      .filter((t) => t.left < rr.right && rr.left < t.right); // …only what shares its column
    if (above.length) {
      const floor = Math.max(...above.map((t) => t.bottom)) + HUD_GAP;
      if (rr.top < floor) rail.style.top = `${Math.round(floor)}px`;
    }
  }
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', layoutTopBand);
// THE WEBFONT IS A RESIZE NOBODY FIRES. #zone-plate is `white-space: nowrap` + `text-overflow:
// ellipsis` and shrink-to-fit, so its width is a function of the FONT its text is drawn in — and
// at boot that is the Trebuchet fallback, which is narrower than Lilita One. layoutTopBand runs,
// measures the fallback's shrink-to-fit width, and pins it as an inline max-width; the display
// font then loads, the text gets wider, and the plate ellipsises inside a box measured for a font
// it is no longer using. Visible in compact ("The First Holl…") because the plate is small enough
// there for the difference to matter. One re-run when the fonts settle, which is the event that
// actually changed the layout. Guarded for the headless shim and for browsers without the API.
if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => layoutTopBand()).catch(() => { /* fonts never settled — keep the measured fallback */ });
}
// The stats panel changes width with the UI-scale lever and the breakpoints, and the plate's
// text changes on every zone entry — watch both rather than relying on a resize.
if (typeof ResizeObserver === 'function') {
  const topRo = new ResizeObserver(() => layoutTopBand());
  for (const id of ['stats-panel', 'zone-plate']) if (el(id)) topRo.observe(el(id));
}

// Is there room for column `col` of the right-thumb stack? The inboard columns march toward
// screen centre, where the hotbar cluster lives, so "there is no room above" does not by
// itself mean "there is room beside".
function wrapFits(col, node, baseRight, pitch) {
  const vw = window.innerWidth;
  const left = vw - (baseRight + col * pitch) - node.offsetWidth;
  const cluster = unionRect(HUD_SURFACES.bottomCentre.map(rect));
  if (left < 0) return false;
  return !cluster || left >= cluster.right + TOUCH_RIGHT_GAP;
}

// THE CEILING — the durable half of the landscape overlap fix.
//
// This column stacks UPWARD from ⚔️ and, until now, had nothing above it to stop at: it did
// not know the minimap existed. That is why a gap in the landscape gate did not produce a
// slightly-too-tall column, it produced 🛡️ and 🎯 rendered ON TOP OF the minimap. The gate is
// fixed above, but "the only thing preventing an overlap is a media query matching" is not a
// property worth keeping, so the column now measures what is actually in its way.
//
// Whatever occupies the top-right and hangs lowest — the minimap, or the camera rail parked
// under it when the player has opted back into it — sets the floor. On a portrait phone the
// ceiling is never reached and not one pixel moves; this only bites in the short-viewport
// cases that used to break.
function touchRightCeiling() {
  let lowest = 0;
  for (const b of HUD_SURFACES.topRight.map(rect)) {
    if (b) lowest = Math.max(lowest, b.bottom);
  }
  // Expressed as a distance from the viewport BOTTOM, because that is the coordinate the
  // stack is built in. No top-right occupant (pre-join) ⇒ no ceiling.
  return lowest ? window.innerHeight - lowest - TOUCH_RIGHT_GAP : Infinity;
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', layoutTouchRight);

// The camera rail (#zoom-btns) went from a 40px-tall row to a ~194px-tall vertical
// column, and layoutTopRight() parks the PWA install chip below whichever of the
// minimap / rail reaches further down. That measurement only re-ran on join, resize
// and zone change, so between load and join the chip's static CSS fallback sat right
// on top of the new rail and swallowed taps meant for the rotate strip. Reflow the
// right stack whenever the rail's own box changes instead.
if (typeof ResizeObserver === 'function' && el('zoom-btns')) {
  new ResizeObserver(() => { if (el('zoom-btns').offsetHeight) layoutTopRight(); }).observe(el('zoom-btns'));
}

let bannerT = 0;
export function showZoneBanner(name, lvl) {
  const b = el('zone-banner');
  const range = lvl && lvl[1] < 99 ? `Level ${lvl[0]}–${lvl[1]}` : lvl && lvl[0] > 1 ? `Level ${lvl[0]} and up` : '';
  b.textContent = name;
  if (range) { const s = document.createElement('small'); s.textContent = range; b.append(s); }
  b.style.opacity = '1';
  document.body.classList.add('arriving');
  clearTimeout(bannerT);
  bannerT = setTimeout(() => { b.style.opacity = '0'; bannerT = setTimeout(() => document.body.classList.remove('arriving'), 650); }, 2600);
  el('zone-label').textContent = name;
  el('zone-plate').textContent = name; // persistent top-right plate — always says where you are
}

export function eqSummaryFromEquip(equip) {
  const out = {};
  for (const slot of ['weapon', 'head', 'body', 'charm']) {
    if (equip[slot]) out[slot[0]] = [equip[slot].b, equip[slot].r || 0, equip[slot].s || 0];
  }
  return out;
}

export function showRanks(rows) {
  ui.toggleWindow('win-ranks', () => ui.renderRanks(rows));
}

export function updateBossBar() {
  // zone-wide banner: an engaged boss shows from anywhere in the zone (GDD 3.4);
  // an idle one appears once you get close
  let boss = null;
  for (const en of store.enemies.values()) {
    if (en.data.boss && !en.data.dead) {
      const d = Math.hypot(en.entity.group.position.x - store.me.x, en.entity.group.position.z - store.me.z);
      if (en.data.hp < en.data.maxHp || d < 18) boss = en;
    }
  }
  if (boss) {
    tutorialTip('boss', '👑 A boss! Watch for the red telegraph rings on the ground and step out of them.');
    el('boss-bar').style.display = 'block';
    el('boss-name').textContent = enemyName(boss.data.type);
    el('boss-fill').style.width = `${Math.max(0, (boss.data.hp / boss.data.maxHp) * 100)}%`;
    el('boss-text').textContent = `${Math.max(0, boss.data.hp)} / ${boss.data.maxHp}`;
  } else {
    el('boss-bar').style.display = 'none';
  }
}

export function showEnemyTip(id, mx, my) {
  const en = store.enemies.get(id);
  const tip = el('enemy-tip');
  if (!en || en.data.dead) { tip.style.display = 'none'; return; }
  const d = en.data;
  let html = `<div class="etip-name">${escapeHtml(enemyName(d.type))}${d.boss ? ' 👑' : ''}</div>`;
  html += `<div class="etip-sub">Level ${d.lv || '?'} · ${Math.max(0, Math.round(d.hp))} / ${d.maxHp} HP</div>`;
  for (const q of state.quests.active || []) {
    const kind = q.goal?.kind || q.kind;
    const gtype = q.goal?.type || q.type;
    if (kind === 'kill' && gtype === d.type) {
      const need = q.need ?? q.goal?.n ?? '?';
      html += `<div class="etip-quest">⚔ ${escapeHtml(q.name || 'Quest')}: ${q.n || 0}/${need}</div>`;
    }
  }
  tip.innerHTML = html;
  tip.style.display = 'block';
  tip.style.left = Math.min(window.innerWidth - 210, mx + 16) + 'px';
  tip.style.top = Math.max(8, my - 12) + 'px';
}
// A SIGNPOST'S CARD (fix/world-notes). Owner: "you should be able to mouse over them and see the
// locations they are pointing to." `names` comes from shared/dungeon.js signpostNames (the
// level's own doors, ZONE_DEFS' own words); hover shows it on desktop, a tap on touch.
let signTipTimer = null;
export function showSignTip(names, mx, my) {
  const tip = el('sign-tip');
  if (!tip || !names || !names.length) { hideSignTip(); return; }
  clearTimeout(signTipTimer); signTipTimer = null;
  tip.innerHTML = `<div class="etip-name">🪧 Signpost</div>` + names.map((n) => `<div class="etip-sub">➜ ${escapeHtml(n)}</div>`).join('');
  tip.style.display = 'block';
  tip.style.left = Math.min(window.innerWidth - 210, mx + 16) + 'px';
  tip.style.top = Math.max(8, my - 12) + 'px';
}
export function showSignTipTimed(names, mx, my, ms = 3500) {
  showSignTip(names, mx, my);
  signTipTimer = setTimeout(hideSignTip, ms);
}
export function hideSignTip() {
  clearTimeout(signTipTimer); signTipTimer = null;
  const tip = el('sign-tip');
  if (tip) tip.style.display = 'none';
}
export function hideEnemyTip() {
  const tip = el('enemy-tip');
  if (tip) tip.style.display = 'none';
}

// Party invite — a click-to-accept card instead of typing /party accept. The
// accept/decline buttons themselves send a network message, so main.js wires them
// (calling netSend + hud.hidePartyInvite()) rather than this module owning them —
// keeps hud.js net-ignorant per the WP-4A plan's import graph.
let partyInviteTimer = null;
export function showPartyInvite(from) {
  // SEC-XSS: `from` is another PLAYER's name, arriving unsolicited — escape it (the join-time
  // name regex is the only other thing keeping markup out of this string).
  el('pi-text').innerHTML = `🐿️ <b>${escapeHtml(from)}</b> invited you to a party.<br><span style="font-size:12px;color:#cdb78f">You'll share nearby kill XP + quest credit.</span>`;
  el('party-invite').style.display = 'block';
  clearTimeout(partyInviteTimer);
  partyInviteTimer = setTimeout(hidePartyInvite, 20000); // invites quietly lapse
}
export function hidePartyInvite() { el('party-invite').style.display = 'none'; clearTimeout(partyInviteTimer); }

export const partyIds = new Set(); // other members of my party (for 3D markers) — read by main.js's animate() loop
// W8: the last party 'state' roster, kept so the World Map can plot each member's
// CURRENT zone (members carry `zone`, already broadcast by server/party.js
// pushPartyState). Empty when solo. Read-only for consumers — only set here.
export const partyRoster = { members: [], leaderId: 0 };
export function renderPartyPanel(members, leaderId) {
  partyIds.clear();
  partyRoster.members = members || [];
  partyRoster.leaderId = leaderId || 0;
  const panel = el('party-panel');
  const tracker = el('tracker');
  if (!members || members.length <= 1) {
    panel.style.display = 'none';
    tracker.style.top = ''; // restore the tracker to its default slot
    layoutTouchLeft(); // the party slot just vanished — close the gap in the touch column
    return;
  }
  let html = '<div class="party-title">PARTY</div>';
  for (const m of members) {
    if (m.id !== store.myId) partyIds.add(m.id);
    const pct = Math.max(0, Math.round((m.hp / Math.max(1, m.maxHp)) * 100));
    const lead = m.id === leaderId ? '★ ' : '';
    const you = m.id === store.myId ? ' (you)' : '';
    // SEC-XSS: party member PLAYER names.
    html += `<div class="party-member"><div class="pm-name">${lead}${escapeHtml(m.name)}${you} <span class="pm-lv">Lv ${m.level}</span></div>`;
    html += `<div class="pm-bar"><div class="pm-fill" style="width:${pct}%"></div></div></div>`;
  }
  panel.innerHTML = html;
  panel.style.display = 'block';
  // On touch the whole left column is one measured stack (layoutTouchLeft) — the party
  // panel gets its own slot between the stats panel and the shortcut cluster, and the
  // quest tracker is hidden there anyway (body.touch #tracker { display:none }).
  if (document.body.classList.contains('touch')) { layoutTouchLeft(); return; }
  // Desktop, unchanged: dock it right under your own stats panel, and nudge the quest
  // tracker below it.
  const stats = el('stats-panel');
  const top = stats.offsetTop + stats.offsetHeight + 10;
  panel.style.top = top + 'px';
  const trackerTop = top + panel.offsetHeight + 10;
  tracker.style.top = trackerTop + 'px';
  // The coach used to ride down with the tracker here. It is a centred lower-middle prompt now
  // (coach.js `dock()`), so a party joining no longer moves it at all — which is the point: the
  // instruction should not jump around the screen because someone invited you to a party.
}
