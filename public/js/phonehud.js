import { ALL_SURFACES, playerBox } from './hudlayout.js';
import { frustumHalf } from './camassist.js';

// ---------------------------------------------------------------------------
// The flag
// ---------------------------------------------------------------------------
export const PHONE_QUERY_KEY = 'phonehud';
export const PHONE_STORE_KEY = 'sqwPhoneHud';

export function phoneHudFlag({ search = '', stored = null } = {}) {
  let v = null;
  try { v = new URLSearchParams(String(search).split('#')[0]).get(PHONE_QUERY_KEY); } catch { v = null; }
  if (v === 'new') return { on: true, write: 'new' };
  if (v === 'old') return { on: false, write: 'old' };
  return { on: stored !== 'old', write: undefined };
}

// ---------------------------------------------------------------------------
// Quick phrases: the words, and the face each one wears on its button. The TEXT is what is sent,
// as a plain local chat line, so everyone nearby sees it the usual way (log and bubble).
// ---------------------------------------------------------------------------
export const QUICK_PHRASES = Object.freeze([
  { text: 'hi!', icon: '👋' },
  { text: 'thanks!', icon: '💛' },
  { text: 'follow me!', icon: '👣' },
  { text: 'help!', icon: '🆘' },
]);

// ---------------------------------------------------------------------------
// Which lines interrupt a CLOSED chat
// ---------------------------------------------------------------------------
// A line either earns the preview AND a tick on the unread count, or it earns neither. One rule,
// so the dot never counts something the player was never shown, and never shows something it
// does not count.
//
//   · a player's line (local, or /g global) from SOMEONE ELSE: yes. That is what chat is for.
//   · your own line: no. You just typed it, and it bubbles over your own head.
//   · a whisper TO you: yes, always. It is addressed to you and nobody else will repeat it.
//     A whisper you SENT: no, same reason as your own line.
//   · a system line: only the kind that costs you something to miss and that nothing else on
//     screen says. Those are warnings (⚠️: logged in elsewhere, out of date, a server notice), a
//     dropped connection ("Disconnected. Reconnecting..."), and time-limited world events (✨ golden
//     acorns, the shrine's blessing, 🔔 the Founding Bell's buff). Everything else stays in the log:
//     a level-up already has its banner and toast, a quest its toast, a boss's yell is flavour for
//     a fight you are already in (and a preview mid-fight is a distraction), and "X scurried into
//     the world" / "X left the world" would make the dot meaningless in a busy town.
export const SYS_PREVIEW = /^(⚠|✨|\u{1F514}|Disconnected)/u;
export function chatLineFate(line) {
  const none = { preview: false, unread: false };
  if (!line || !line.kind) return none;
  if (line.kind === 'whisper') return line.dir === 'out' ? none : { preview: true, unread: true };
  if (line.kind === 'sys') {
    const urgent = SYS_PREVIEW.test(String(line.text || ''));
    return { preview: urgent, unread: urgent };
  }
  if (line.self) return none;
  return { preview: true, unread: true };
}

// The preview's one line. Mirrors how the log itself prints each kind, so the preview and the line
// it opens onto read as the same message.
export function previewText(line) {
  if (!line) return '';
  const who = line.label || line.name || '';
  if (line.kind === 'sys') return String(line.text || '');
  // A whisper's preview is marked by its ink and a 🤫 rather than the log's "From «name»:" (the log
  // has room for the words; a one-line preview spends it on the message).
  if (line.kind === 'whisper') return `🤫 ${who}: ${line.text || ''}`;
  return `${line.kind === 'global' ? '[G] ' : ''}${who}: ${line.text || ''}`;
}

// ---------------------------------------------------------------------------
// Where the preview goes. Pure geometry over viewport rects.
// ---------------------------------------------------------------------------
// FIRST CHOICE: level with the dock, running right from it, so it reads as coming out of the 💬.
// As wide as the free run allows (measured against every HUD surface whose band it would cross),
// capped so a long line stays a glance rather than a banner. SECOND CHOICE, when that run is too
// short to hold a readable line: directly under the dock, the same width rule. Neither: null, and
// the line only ticks the unread count (it is still in the log, and still bubbles).
// minW 150 is about 20 characters of the preview's 13px type: a name and the start of the line,
// which is what a glance needs (the whole line is one tap away). maxW 300 keeps it a line, not a
// banner.
export const PEEK = Object.freeze({ h: 44, gap: 8, minW: 150, maxW: 300, edge: 8 });
// The player's own squirrel (hudlayout.js playerBox) is one more obstacle for the preview: its
// head and nameplate are the one part of the world a preview must never sit on.
export function peekBox({ dock, vw, vh, obstacles = [], spec = PEEK }) {
  if (!dock || !(dock.right > dock.left)) return null;
  const live = obstacles.filter((o) => o && o.right > o.left && o.bottom > o.top);
  const tryBand = (left, top) => {
    const bottom = top + spec.h;
    if (top < spec.edge || bottom > vh - spec.edge) return null;
    let limit = vw - spec.edge;
    for (const o of live) {
      const g = Number.isFinite(o.pad) ? o.pad : spec.gap; // an obstacle may carry its own clearance
      if (o.bottom + g <= top || o.top - g >= bottom) continue; // not in this band
      if (o.right + g <= left) continue;                        // wholly behind the start
      if (o.left - g <= left) return null;                      // sits on the start itself
      limit = Math.min(limit, o.left - g);
    }
    const width = Math.min(spec.maxW, limit - left);
    return width >= spec.minW ? { left, top, width: Math.floor(width), h: spec.h } : null;
  };
  return tryBand(dock.right + spec.gap, dock.top)
    || tryBand(dock.left, dock.bottom + spec.gap);
}

// A horizontal swipe on the item selector: +1 (next) for a swipe to the LEFT, the way a carousel
// pulls the next card in from the right; -1 for a swipe right; 0 for a tap or a mostly vertical
// drag. The threshold is a thumb's deliberate flick, well past the slot's own tap slop.
export const SWIPE_MIN = 28;
export function swipeStep({ dx, dy, min = SWIPE_MIN }) {
  if (!(Math.abs(dx) >= min) || Math.abs(dx) < 1.5 * Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

// Speech bubbles big enough to read on a phone. fx.js sizes a bubble in WORLD units, tuned on a
// desktop frame where its 24px canvas type prints at ~17 screen px; a phone's frame fits more world
// into fewer pixels (the portrait frustum floor, camassist.js MIN_ASPECT), and the same words print
// at ~7px. The factor below brings them to `targetPx` at the resting zoom (they still grow and
// shrink with a pinch, like the world they hang in). The numbers are MIRRORS, pinned against
// their sources by test/phonehud.mjs: main.js VIEW_SIZE and PLAY_ZOOM, fx.js's 24px type at
// 0.0115 world units per canvas px.
export const BUBBLE = Object.freeze({ viewSize: 13, playZoom: 2, textWorld: 24 * 0.0115, targetPx: 13, max: 2.2 });
export function bubbleScaleFor({ vw, vh, spec = BUBBLE }) {
  if (!(vw > 0 && vh > 0)) return 1;
  const { halfH } = frustumHalf(vw, vh, spec.viewSize);
  const pxPerUnit = vh / ((2 * halfH) / spec.playZoom);
  const k = spec.targetPx / (spec.textWorld * pxPerUnit);
  return Math.max(1, Math.min(spec.max, k));
}

// The sheet closes when its header is dragged down past this, or flicked down quickly.
export const SHEET_DISMISS = Object.freeze({ drag: 60, flick: 0.6 /* px per ms */ });
// Below this much height above the keyboard, the sheet drops its phrase row (they are on the 😊
// too) so the log keeps a few readable lines: a landscape phone with the keyboard up.
export const TIGHT_UNDER = 300;

// ---------------------------------------------------------------------------
// The DOM half. Everything below runs only with the flag on.
// ---------------------------------------------------------------------------
// What the preview must not sit on: every registered resting surface (hudlayout.js is the one
// registry), plus the pieces that are not in a layout role but are still on screen.
const PEEK_OBSTACLES = [...new Set([...ALL_SURFACES, 'compass', 'compass-dest', 'btn-menu',
  'minimap-legend', 'interact-hint', 'party-panel', 'btn-block', 'btn-lock', 'btn-dash'])]
  .filter((id) => id !== 'chat-dock');

export function initPhoneHud({
  win = typeof window !== 'undefined' ? window : null, doc, storage,
  send = null, bubble = null, bubbleScale = null, myId = null,
} = {}) {
  const d = doc || (typeof document !== 'undefined' ? document : null);
  if (!win || !d || !d.body) return null;
  let store = storage;
  if (store === undefined) { try { store = win.localStorage; } catch { store = null; } }
  let stored = null;
  try { stored = store ? store.getItem(PHONE_STORE_KEY) : null; } catch { stored = null; }
  const flag = phoneHudFlag({ search: (win.location && win.location.search) || '', stored });
  try {
    if (flag.write) store?.setItem(PHONE_STORE_KEY, flag.write);
  } catch { /* private mode: the flag still holds for this session */ }
  // THE INERT PATH: no listener, no class, no element, no style, no timer.
  if (!flag.on) return null;

  const body = d.body;
  const el = (id) => d.getElementById(id);
  const state = {
    on: false, built: false, sheet: false, unread: 0,
    peekTimer: 0, fadeTimer: 0, timer: 0, sig: '',
    refocus: false, escClose: false, kbOverride: null, drag: null, bubbleK: 1,
    emoteHome: null, chipHome: null, observers: [],
  };

  const mk = (tag, props = {}, text = '') => {
    const n = d.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('aria-') || k === 'role' || k === 'type' || k === 'title') n.setAttribute(k, v);
      else n[k] = v;
    }
    if (text) n.textContent = text;
    return n;
  };
  const rectOf = (node) => {
    if (!node || !node.offsetParent) return null;
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
  };

  // ── building (once, on the first entry) ─────────────────────────────────────
  let dock = null; let chatBtn = null; let countEl = null; let peek = null; let peekText = null;
  let scrim = null; let head = null; let quick = null; let sendBtn = null; let say = null;
  function build() {
    if (state.built) return;
    state.built = true;
    const hud = el('hud') || body;
    // The dock: 💬 (with its count) and, while the flag is on, the 😊 moved in beside it.
    // Every element made here carries `hidden`: the PHONE HUD block's `body.phone-hud` rules are
    // what show them, so the moment the class goes (a mouse picked up, the flag cleared) the
    // browser's own [hidden] rule takes them away again with no cleanup pass to forget.
    // The dock itself is in the markup (empty and hidden, so the arrival sequence and the layout
    // registry can name it); an older page without it gets one made here.
    dock = el('chat-dock') || mk('div', { id: 'chat-dock', hidden: true });
    dock.hidden = true;
    chatBtn = mk('button', { id: 'btn-chat', type: 'button', class: 'tbtn', title: 'Chat', 'aria-label': 'Open chat' }, '💬');
    countEl = mk('span', { class: 'ph-count', 'aria-hidden': 'true' });
    chatBtn.appendChild(countEl);
    dock.appendChild(chatBtn);
    if (!dock.parentNode) hud.appendChild(dock);
    chatBtn.addEventListener('click', () => openSheet());

    // The preview: a 44px tap row (the whole row opens the sheet) holding the visible pill.
    peek = mk('button', { id: 'chat-peek', type: 'button', 'aria-label': 'Open chat', hidden: true });
    peekText = mk('span', { class: 'ph-peek-pill' });
    peek.appendChild(peekText);
    hud.appendChild(peek);
    peek.addEventListener('click', () => openSheet());

    // The sheet's own parts, added INTO #chat-panel so the log and the input they frame are the
    // same nodes the game already writes and reads.
    const panel = el('chat-panel');
    const inputRow = el('chat-inputrow');
    scrim = mk('div', { id: 'chat-scrim', 'aria-hidden': 'true', hidden: true });
    hud.appendChild(scrim);
    scrim.addEventListener('click', () => closeSheet());
    // A tap outside the sheet closes it and does nothing else: main.js turns any touch that does
    // not start on a control into a camera look-drag (and a short one into a tap-pick) from a
    // window-level listener, so the scrim keeps its touches from ever reaching that listener.
    scrim.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    head = mk('div', { id: 'chat-sheet-head', hidden: true });
    head.appendChild(mk('span', { class: 'ph-grab', 'aria-hidden': 'true' }));
    head.appendChild(mk('span', { class: 'ph-title' }, 'Chat'));
    const x = mk('button', { id: 'chat-sheet-x', type: 'button', title: 'Close chat', 'aria-label': 'Close chat' }, '✕');
    head.appendChild(x);
    x.addEventListener('click', () => closeSheet());
    if (panel) panel.insertBefore(head, panel.firstChild);
    bindSwipeDown();
    quick = mk('div', { id: 'chat-quick', hidden: true });
    for (const p of QUICK_PHRASES) quick.appendChild(phraseButton(p, false));
    if (panel && inputRow) panel.insertBefore(quick, inputRow);
    sendBtn = mk('button', { id: 'chat-send', type: 'button', title: 'Send', 'aria-label': 'Send', hidden: true }, '➤');
    // Keep the focus (and the soft keyboard) on the input: a tap on Send must not blur it first.
    // pointerdown's default is what fires the compat mousedown that moves focus; cancelling it
    // keeps the focus where it is and still lets the click through. NOT touchstart: cancelling
    // that cancels the click itself.
    for (const t of ['pointerdown', 'mousedown']) {
      sendBtn.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); });
    }
    sendBtn.addEventListener('click', submit);
    if (inputRow) inputRow.appendChild(sendBtn);

    // Quick phrases on the emote palette, first, under their own header.
    say = mk('div', { id: 'emote-say', hidden: true });
    say.appendChild(mk('div', { class: 'em-section' }, 'Say'));
    for (const p of QUICK_PHRASES) say.appendChild(phraseButton(p, true));

    const input = el('chat-input');
    if (input) {
      // Any path that focuses the input (the player menu's Whisper prefill does) opens the sheet
      // around it, so a prefilled line is never typed into an input nobody can see.
      input.addEventListener('focus', () => { if (state.on && !state.sheet) openSheet({ focus: false }); });
    }
    // Enter sends through main.js's one handler; these two listeners bracket it. Capture runs
    // BEFORE it (note what is about to happen), bubble runs AFTER it (main.js has sent and blurred;
    // put the focus back so the keyboard stays up for the next line, or close on Escape).
    win.addEventListener('keydown', (e) => {
      if (!state.on || !state.sheet) return;
      const inInput = d.activeElement === el('chat-input');
      if (e.key === 'Enter' && inInput) state.refocus = !!el('chat-input').value.trim();
      if (e.key === 'Escape' && inInput) state.escClose = true;
      // Escape with the keyboard already down: the sheet is what it closes, not a menu opening
      // behind it (main.js's Escape opens the menu when nothing else claims the key).
      if (e.key === 'Escape' && !inInput) { closeSheet(); e.stopPropagation(); }
    }, true);
    win.addEventListener('keydown', (e) => {
      if (!state.on || !state.sheet) return;
      if (e.key === 'Escape' && state.escClose) { state.escClose = false; closeSheet(); return; }
      if (e.key === 'Enter' && state.refocus) {
        state.refocus = false;
        const input = el('chat-input');
        if (input) { input.style.display = 'block'; input.focus(); }
        scrollLogToEnd();
      }
    });
    win.addEventListener('sqw:chatline', (e) => onLine(e && e.detail));
    if (win.visualViewport) {
      win.visualViewport.addEventListener('resize', trackKeyboard);
      win.visualViewport.addEventListener('scroll', trackKeyboard);
    }
    bindSelectorSwipe();
  }

  function phraseButton(p, inPalette) {
    const b = mk('button', { type: 'button', class: 'ph-phrase', title: p.text });
    b.dataset.say = p.text;
    b.appendChild(mk('span', { class: 'ph-ico', 'aria-hidden': 'true' }, p.icon));
    b.appendChild(mk('span', { class: inPalette ? 'em-label' : 'ph-txt' }, p.text));
    if (!inPalette) {
      for (const t of ['pointerdown', 'mousedown']) b.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); });
    }
    b.addEventListener('click', () => {
      if (typeof send === 'function') send({ t: 'chat', text: p.text, scope: 'local' });
      if (inPalette) closePalette();
    });
    return b;
  }

  // ── the sheet ───────────────────────────────────────────────────────────────
  function scrollLogToEnd() { const log = el('chat-log'); if (log) log.scrollTop = log.scrollHeight; }
  function openSheet({ focus = true } = {}) {
    const input = el('chat-input');
    if (!state.sheet) {
      state.sheet = true;
      body.classList.add('ph-sheet');
      state.unread = 0;
      renderCount();
      hidePeek(true);
      closePalette();
      trackKeyboard();
    }
    if (input) {
      input.style.display = 'block';
      if (focus) input.focus();
    }
    scrollLogToEnd();
  }
  function closeSheet() {
    if (!state.sheet) return;
    state.sheet = false;
    resetDrag();
    body.classList.remove('ph-sheet');
    const input = el('chat-input');
    // What main.js's setChatOpen(false) does, minus clearing the line: a half-typed message (or an
    // armed whisper) survives closing the sheet and is there when it opens again.
    if (input) { input.blur(); input.style.display = 'none'; }
    const x = el('chat-close');
    if (x) x.style.display = 'none';
    body.style.removeProperty('--ph-kb');
    body.classList.remove('ph-tight');
  }
  function submit() {
    const input = el('chat-input');
    if (!input) return;
    if (d.activeElement !== input) input.focus();
    // The one send path: main.js's Enter handler reads the line, runs every slash command and the
    // armed-whisper rule, sends, and clears. The bracketing listeners above keep the sheet open.
    input.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
  }
  // The soft keyboard: the sheet sits on top of it. visualViewport is the only honest measure
  // (the layout viewport does not shrink for it on iOS, nor on Chrome's default resize mode).
  function trackKeyboard() {
    if (!state.sheet) return;
    let kb = 0;
    if (state.kbOverride !== null) kb = state.kbOverride;
    else if (win.visualViewport) {
      const vv = win.visualViewport;
      kb = Math.max(0, Math.round(win.innerHeight - vv.height - vv.offsetTop));
    }
    const was = body.style.getPropertyValue('--ph-kb');
    body.style.setProperty('--ph-kb', `${kb}px`);
    // A short screen with the keyboard up has no room for the phrase row and a readable log both.
    body.classList.toggle('ph-tight', win.innerHeight - kb < TIGHT_UNDER);
    // The keyboard arrives AFTER the sheet opens (it follows the focus), and it shrinks the log
    // under its scroll position; keep the newest line in view as it does.
    if (was !== `${kb}px`) scrollLogToEnd();
  }
  // Swipe down on the header to dismiss. The sheet follows the finger, and snaps back if the drag
  // was short and slow.
  function bindSwipeDown() {
    const panel = el('chat-panel');
    if (!head || !panel) return;
    head.addEventListener('pointerdown', (e) => {
      if (!state.sheet || (e.target && e.target.id === 'chat-sheet-x')) return;
      state.drag = { id: e.pointerId, y0: e.clientY, t0: e.timeStamp || 0, dy: 0 };
      try { head.setPointerCapture(e.pointerId); } catch { /* the up still lands */ }
      panel.style.transition = 'none';
    });
    head.addEventListener('pointermove', (e) => {
      if (!state.drag || e.pointerId !== state.drag.id) return;
      state.drag.dy = Math.max(0, e.clientY - state.drag.y0);
      panel.style.transform = `translateY(${state.drag.dy}px)`;
    });
    const end = (e) => {
      if (!state.drag || e.pointerId !== state.drag.id) return;
      const { dy, t0 } = state.drag;
      const dt = Math.max(1, (e.timeStamp || 0) - t0);
      if (dy >= SHEET_DISMISS.drag || (dy > 16 && dy / dt >= SHEET_DISMISS.flick)) closeSheet();
      else resetDrag();
    };
    head.addEventListener('pointerup', end);
    head.addEventListener('pointercancel', () => resetDrag());
  }
  function resetDrag() {
    state.drag = null;
    const panel = el('chat-panel');
    if (panel) { panel.style.removeProperty('transform'); panel.style.removeProperty('transition'); }
  }

  // ── lines as they arrive ───────────────────────────────────────────────────
  function renderCount() {
    if (!countEl) return;
    const n = state.unread;
    countEl.textContent = n > 9 ? '9+' : n > 0 ? String(n) : '';
    chatBtn.classList.toggle('has-unread', n > 0);
    chatBtn.setAttribute('aria-label', n > 0 ? `Open chat, ${n} new` : 'Open chat');
  }
  function onLine(line) {
    if (!line || !state.on) return;
    // Whispers bubble too, on the only two clients that ever receive one (the sender's and the
    // recipient's). A bubble is drawn on THIS screen, so it shows nothing the log beside it does
    // not, and the dashed rim is the comic-strip whisper: it never reads as something said aloud.
    if (line.kind === 'whisper' && typeof bubble === 'function') {
      const speaker = line.dir === 'out' ? (typeof myId === 'function' ? myId() : null) : line.id;
      if (speaker !== null && speaker !== undefined) bubble(speaker, line.text || '', { whisper: true });
    }
    if (state.sheet) return;
    const fate = chatLineFate(line);
    if (fate.unread) { state.unread += 1; renderCount(); }
    if (fate.preview) showPeek(line);
  }
  const PEEK_MS = 4200;
  const PEEK_FADE_MS = 700;
  function showPeek(line) {
    if (!peek) return;
    // Built from text nodes only: the line is player-authored (test/xss.mjs's rule for the log).
    peekText.textContent = '';
    const full = previewText(line);
    const cut = line.kind === 'sys' ? -1 : full.indexOf(': ');
    if (cut > 0) {
      peekText.appendChild(mk('span', { class: 'ph-who' }, full.slice(0, cut + 1)));
      peekText.appendChild(d.createTextNode(full.slice(cut + 1)));
    } else peekText.textContent = full;
    peekText.className = `ph-peek-pill ph-${line.kind === 'whisper' ? 'whisper' : line.kind === 'sys' ? 'sys' : 'say'}`;
    peek.classList.remove('fading');
    peek.classList.add('show');
    place();
    clearTimeout(state.peekTimer);
    clearTimeout(state.fadeTimer);
    state.peekTimer = win.setTimeout(() => {
      peek.classList.add('fading');
      state.fadeTimer = win.setTimeout(() => hidePeek(true), PEEK_FADE_MS);
    }, PEEK_MS);
  }
  function hidePeek(now) {
    if (!peek) return;
    clearTimeout(state.peekTimer);
    clearTimeout(state.fadeTimer);
    if (now) peek.classList.remove('show', 'fading');
  }

  // ── the emote button and palette ───────────────────────────────────────────
  function closePalette() {
    const pal = el('emote-palette');
    if (pal) pal.classList.remove('open');
    for (const id of ['emote-btn', 'btn-emote']) el(id)?.classList.remove('on');
  }
  function adoptEmote() {
    const b = el('btn-emote');
    if (!b || b.parentNode === dock) return;
    state.emoteHome = { parent: b.parentNode, next: b.nextSibling };
    dock.appendChild(b);
  }
  function returnEmote() {
    const b = el('btn-emote');
    const home = state.emoteHome;
    if (!b || !home || !home.parent) return;
    if (home.next && home.next.parentNode === home.parent) home.parent.insertBefore(b, home.next);
    else home.parent.appendChild(b);
    state.emoteHome = null;
  }
  function mountPhrases(on) {
    const pal = el('emote-palette');
    if (!pal || !say) return;
    if (on && say.parentNode !== pal) pal.insertBefore(say, pal.firstChild);
    if (!on && say.parentNode) say.parentNode.removeChild(say);
  }

  // ── the guest chip ──────────────────────────────────────────────────────────
  // The card never shows here; the chip stands in for it from the first frame. net.js still owns
  // WHETHER this is a guest session (it shows the card or the chip); this only mirrors "the card
  // would be showing" onto the chip, so there is no second opinion about guest-ness.
  function adoptChip() {
    const chip = el('guest-chip');
    const row = el('acorn-row');
    if (!chip || !row || chip.parentNode === row) return;
    state.chipHome = { parent: chip.parentNode, next: chip.nextSibling };
    row.appendChild(chip);
  }
  function returnChip() {
    const chip = el('guest-chip');
    const home = state.chipHome;
    if (!chip || !home || !home.parent) return;
    if (home.next && home.next.parentNode === home.parent) home.parent.insertBefore(chip, home.next);
    else home.parent.appendChild(chip);
    state.chipHome = null;
  }
  function syncGuest() {
    const badge = el('guest-badge');
    const chip = el('guest-chip');
    if (!chip || !state.on) return; // a late observer callback after leave() must not re-mark it
    chip.classList.toggle('ph-guest', !!badge && badge.style.display === 'block');
  }

  // ── the arc's item selector: swipe to cycle ────────────────────────────────
  function bindSelectorSwipe() {
    const bar = el('hotbar');
    if (!bar) return;
    let start = null;
    bar.addEventListener('pointerdown', (e) => {
      if (!state.on || !bar.dataset.arcForm) return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    bar.addEventListener('pointerup', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const step = swipeStep({ dx: e.clientX - start.x, dy: e.clientY - start.y });
      start = null;
      if (step && win.__touchArc && typeof win.__touchArc.cycle === 'function') win.__touchArc.cycle(step);
    });
    bar.addEventListener('pointercancel', () => { start = null; });
  }

  // ── layout: the preview's measured slot, and the palette under the dock ─────
  // Written only when the value changes: this runs four times a second.
  const setStyle = (node, prop, value) => {
    if (!node) return;
    if (value === null) { if (node.style.getPropertyValue(prop)) node.style.removeProperty(prop); return; }
    if (node.style.getPropertyValue(prop) !== value) node.style.setProperty(prop, value);
  };
  function place() {
    if (!state.on) return;
    const vw0 = win.innerWidth;
    // The legend's "?" is a 44px target now; keep that box INSIDE the minimap's bottom-left corner
    // (its 22px circle was half outside it), so the bigger box lands on nothing beside the map.
    // minimap.js still owns its `top` (it reads the button's height, so the box stays level).
    const mm = rectOf(el('minimap'));
    setStyle(el('minimap-legend'), 'right', mm ? `${Math.round(vw0 - mm.left - 44)}px` : null);
    if (typeof bubbleScale === 'function') {
      const k = Math.round(bubbleScaleFor({ vw: vw0, vh: win.innerHeight }) * 100) / 100;
      if (k !== state.bubbleK) { state.bubbleK = k; bubbleScale(k); }
    }
    const dockBox = rectOf(dock);
    const pal = el('emote-palette');
    if (dockBox && pal) {
      setStyle(body, '--ph-pal-top', `${Math.round(dockBox.bottom + 8)}px`);
      setStyle(body, '--ph-pal-left', `${Math.round(dockBox.left)}px`);
    }
    if (!peek || !peek.classList.contains('show')) return;
    const vw = win.innerWidth; const vh = win.innerHeight;
    const obstacles = PEEK_OBSTACLES.map((id) => rectOf(el(id))).filter(Boolean);
    // The squirrel's box already has its margin built in (hudlayout.js playerBox), and the
    // preview's 44px box is taller than the 30px pill drawn in it, so no extra clearance here.
    obstacles.push({ ...playerBox({ vw, vh }), pad: 0 });
    const box = peekBox({ dock: dockBox, vw, vh, obstacles });
    if (!box) { peek.classList.add('no-room'); return; }
    peek.classList.remove('no-room');
    const sig = `${box.left},${box.top},${box.width}`;
    if (sig === state.sig) return;
    state.sig = sig;
    peek.style.left = `${box.left}px`;
    peek.style.top = `${box.top}px`;
    peek.style.maxWidth = `${box.width}px`;
  }
  // Two facts the stylesheet cannot see for itself: which touch layout is on (the arc's own class
  // may not be named outside its block), and whether a teaching card is up (coach.js writes its
  // display inline). toggle() with a force is a no-op when nothing changed, so this costs nothing.
  function syncModes() {
    const arc = body.classList.contains('arc-hud');
    body.classList.toggle('ph-classic', !arc);
    const coach = el('coach');
    const coachUp = !!coach && coach.style.display !== 'none' && !!coach.offsetParent;
    body.classList.toggle('ph-pill-tuck', !arc && coachUp);
  }
  function tick() { syncModes(); place(); syncGuest(); }

  // The desktop placeholder lists five slash commands; on a phone it is one line of 16px type in a
  // 280px box, so the sheet asks the one thing it is for. Every command still works as typed.
  const PHONE_PLACEHOLDER = 'Say something…';
  function swapPlaceholder(on) {
    const input = el('chat-input');
    if (!input) return;
    if (on && input.dataset.phPlaceholder === undefined) {
      input.dataset.phPlaceholder = input.getAttribute('placeholder') || '';
      input.setAttribute('placeholder', PHONE_PLACEHOLDER);
    } else if (!on && input.dataset.phPlaceholder !== undefined) {
      input.setAttribute('placeholder', input.dataset.phPlaceholder);
      delete input.dataset.phPlaceholder;
    }
  }

  function enter() {
    build();
    body.classList.add('phone-hud');
    swapPlaceholder(true);
    syncModes();
    adoptEmote();
    adoptChip();
    mountPhrases(true);
    syncGuest();
    const badge = el('guest-badge');
    if (badge && win.MutationObserver) {
      const mo = new win.MutationObserver(syncGuest);
      mo.observe(badge, { attributes: true, attributeFilter: ['style'] });
      state.observers.push(mo);
    }
    const chip = el('guest-chip');
    if (chip && !chip.dataset.phLabel) {
      chip.dataset.phLabel = chip.getAttribute('aria-label') || '';
      chip.setAttribute('aria-label', 'Save this sqwirl');
    }
    win.addEventListener('resize', tick);
    state.timer = win.setInterval(tick, 250);
    // Every measured pass (hud.js, minimap.js, coach.js, the arc) re-derives on resize, and the
    // arrangement under them just changed: the drawer handle left, the dock arrived.
    win.dispatchEvent(new win.Event('resize'));
  }
  function leave() {
    closeSheet();
    hidePeek(true);
    body.classList.remove('phone-hud', 'ph-classic', 'ph-pill-tuck');
    swapPlaceholder(false);
    returnEmote();
    returnChip();
    mountPhrases(false);
    closePalette();
    for (const mo of state.observers) mo.disconnect();
    state.observers = [];
    const chip = el('guest-chip');
    if (chip) {
      chip.classList.remove('ph-guest');
      if (chip.dataset.phLabel !== undefined) {
        if (chip.dataset.phLabel) chip.setAttribute('aria-label', chip.dataset.phLabel);
        else chip.removeAttribute('aria-label');
        delete chip.dataset.phLabel;
      }
    }
    win.removeEventListener('resize', tick);
    if (state.timer) { win.clearInterval(state.timer); state.timer = 0; }
    for (const p of ['--ph-pal-top', '--ph-pal-left', '--ph-kb']) body.style.removeProperty(p);
    el('minimap-legend')?.style.removeProperty('right');
    if (typeof bubbleScale === 'function') bubbleScale(1);
    state.bubbleK = 1;
    state.sig = '';
    win.dispatchEvent(new win.Event('resize'));
  }

  // A TOUCH arrangement, so it follows body.touch (main.js sets it from the last input device
  // actually used), exactly as the arc does.
  const sync = () => {
    const want = body.classList.contains('touch');
    if (want === state.on) return;
    state.on = want;
    if (want) enter(); else leave();
  };
  if (win.MutationObserver) {
    new win.MutationObserver(sync).observe(body, { attributes: true, attributeFilter: ['class'] });
  }
  sync();

  const api = {
    get on() { return state.on; },
    get sheetOpen() { return state.sheet; },
    get unread() { return state.unread; },
    openSheet, closeSheet, place,
    // For the capture harness and the live sweep: show a preview exactly as an arriving line would.
    preview: (line) => onLine(line),
    // Headless Chrome has no soft keyboard; the stills stand one in at this height.
    setKeyboardInset: (px) => { state.kbOverride = px === null ? null : Math.max(0, Number(px) || 0); trackKeyboard(); },
  };
  win.__phoneHud = api;
  return api;
}
