// THE PHONE HUD PASS: chat out of the way, one menu, less clutter, behind `?phonehud=new`.
//
// The owner, on his phone: chat "super ugly", the item selector "weirdly shaped", "two hamburger
// menus", "the UI still feels a bit cluttered". He chose the chat pattern: hidden behind a small
// speech-bubble button with an unread dot; new lines over the speaker's head AND as a one-line
// preview that fades. public/js/phonehud.js is that pass; this file holds what it must guarantee.
//
//   §A the flag, pure: ?phonehud=new turns it on and remembers, ?phonehud=old forgets.
//   §B INERT when off: against a DOM stub it adds no class, element, listener, timer or storage
//      write, and the PHONE HUD CSS block cannot match (every selector carries body.phone-hud).
//   §C with the flag on AND body.touch it applies: the dock is built, the 😊 and the Save chip move
//      in, the placeholder changes; and it hands every one of those back when touch goes.
//   §D which lines interrupt a closed chat (preview + unread), and what the preview says.
//   §E the preview's slot: beside the 💬, else under it, else nowhere; never on the squirrel.
//   §F the item selector's swipe, and the sheet's swipe-down threshold.
//   §G readable speech bubbles on a phone, with the mirrored constants pinned to their sources.
//   §H the teaching card on a phone (hudlayout.js phoneCoachDock): off the pill, the chrome and
//      the squirrel, in that order of preference.
//   §I the stylesheet: the one menu, one zoom pair, the chip, 44px targets, the sheet.
//   §J the seams outside the module: fx.js's line signal and whisper bubble, net.js's whisper id,
//      the registry and the live sweep, main.js's two calls, no wire change.
//
// Run: node test/phonehud.mjs
import fs from 'node:fs';
import {
  phoneHudFlag, chatLineFate, previewText, peekBox, swipeStep, bubbleScaleFor, initPhoneHud,
  QUICK_PHRASES, PEEK, BUBBLE, SHEET_DISMISS, PHONE_STORE_KEY, SYS_PREVIEW,
} from '../public/js/phonehud.js';
import { phoneCoachDock, playerBox, HUD_SURFACES, ALL_SURFACES } from '../public/js/hudlayout.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const read = (p) => fs.readFileSync(p, 'utf8');
const HTML = read('public/index.html');
const MAIN = read('public/js/main.js');
const PH = read('public/js/phonehud.js');
const FX = read('public/js/fx.js');
const NET = read('public/js/net.js');
const codeOnly = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

// ===========================================================================
console.log('PHONE HUD A — the flag');
// ===========================================================================
{
  ok(phoneHudFlag({}).on === true && phoneHudFlag({}).write === undefined, 'no query, nothing stored: on, and nothing is written');
  ok(phoneHudFlag({ search: '?phonehud=new' }).on === true, '?phonehud=new turns it on');
  ok(phoneHudFlag({ search: '?phonehud=new' }).write === 'new', '…and remembers it, so the owner\'s phone keeps it across reloads');
  ok(phoneHudFlag({ stored: 'old' }).on === false && phoneHudFlag({ stored: 'new' }).on === true, 'a remembered choice holds with no query, either way');
  ok(phoneHudFlag({ search: '?phonehud=old', stored: 'new' }).on === false, '?phonehud=old turns it off');
  ok(phoneHudFlag({ search: '?phonehud=old', stored: 'new' }).write === 'old', '…and remembers that');
  ok(phoneHudFlag({ search: '?touch=arc&phonehud=new' }).on === true, 'it composes with the arc\'s own flag on one URL');
  ok(phoneHudFlag({ search: '?phonehud=yes', stored: 'old' }).on === false, 'an unknown value changes nothing');
  ok(phoneHudFlag({ search: '?phonehud=new#x' }).on === true, 'a fragment does not defeat the parse');
}

// ---------------------------------------------------------------------------
// A DOM stub, small enough to read, that counts every mutation the module could make.
// ---------------------------------------------------------------------------
function makeDom({ touch = true, search = '', stored = null, arc = false, guest = true } = {}) {
  const tally = { listeners: 0, intervals: 0, created: 0, storageWrites: 0, observers: 0 };
  const byId = new Map();
  class Style {
    constructor() { this.map = new Map(); this.display = ''; this.transform = ''; this.transition = ''; }
    setProperty(k, v) { this.map.set(k, v); }
    removeProperty(k) { this.map.delete(k); if (k in this) this[k] = ''; }
    getPropertyValue(k) { return this.map.get(k) || ''; }
  }
  class El {
    constructor(tag, id = '') {
      this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.style = new Style();
      this.dataset = {}; this.attrs = new Map(); this._cls = new Set(); this.hidden = false; this.value = '';
      this.textContent = ''; this.scrollTop = 0; this.scrollHeight = 100; this.offsetParent = {};
      this._box = { left: 0, top: 0, right: 40, bottom: 40 };
      if (id) this.id = id;
      const self = this;
      this.classList = {
        add: (...c) => c.forEach((x) => self._cls.add(x)), remove: (...c) => c.forEach((x) => self._cls.delete(x)),
        contains: (c) => self._cls.has(c),
        toggle: (c, f) => { const on = f === undefined ? !self._cls.has(c) : !!f; if (on) self._cls.add(c); else self._cls.delete(c); return on; },
      };
    }
    set id(v) { this._id = v; byId.set(v, this); }
    get id() { return this._id || ''; }
    set className(v) { this._cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
    get className() { return [...this._cls].join(' '); }
    get firstChild() { return this.children[0] || null; }
    get nextSibling() { const p = this.parentNode; if (!p) return null; const i = p.children.indexOf(this); return p.children[i + 1] || null; }
    appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; }
    insertBefore(c, ref) {
      if (c.parentNode) c.parentNode.removeChild(c);
      c.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1;
      if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c;
    }
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
    contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    removeAttribute(k) { this.attrs.delete(k); }
    addEventListener() { tally.listeners++; }
    removeEventListener() {}
    getBoundingClientRect() { const b = this._box; return { ...b, width: b.right - b.left, height: b.bottom - b.top }; }
    focus() { doc.activeElement = this; }
    blur() { if (doc.activeElement === this) doc.activeElement = null; }
    dispatchEvent() { return true; }
    setPointerCapture() {}
  }
  const mk = (id, tag = 'div') => new El(tag, id);
  const body = mk('', 'body');
  body.classList.add(...(touch ? ['touch', 'joined'] : ['joined']));
  if (arc) body.classList.add('arc-hud');
  const hud = body.appendChild(mk('hud'));
  for (const id of ['stats-panel', 'tracker', 'zone-plate', 'minimap', 'minimap-legend', 'coach', 'hotbar', 'guest-badge']) hud.appendChild(mk(id));
  byId.get('coach').style.display = 'none';
  const stats = byId.get('stats-panel');
  const acorn = stats.appendChild(mk('acorn-row'));
  const chip = hud.appendChild(mk('guest-chip', 'button'));
  const chipNext = hud.appendChild(mk('after-chip'));
  if (guest) byId.get('guest-badge').style.display = 'block';
  const panel = hud.appendChild(mk('chat-panel'));
  panel.appendChild(mk('chat-log'));
  const inputRow = panel.appendChild(mk('chat-inputrow'));
  const input = inputRow.appendChild(mk('chat-input', 'input'));
  input.setAttribute('placeholder', 'Chat · /g global · /w Name msg');
  inputRow.appendChild(mk('chat-close', 'button'));
  const touchUi = hud.appendChild(mk('touch-ui'));
  const menu = touchUi.appendChild(mk('touch-menu'));
  menu.appendChild(mk('before-emote', 'button'));
  const emote = menu.appendChild(mk('btn-emote', 'button'));
  menu.appendChild(mk('after-emote', 'button'));
  hud.appendChild(mk('emote-palette'));
  const doc = {
    body, activeElement: null,
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => { tally.created++; return new El(tag); },
    createTextNode: (t) => { const n = new El('#text'); n.textContent = t; return n; },
  };
  const storage = {
    _v: stored,
    getItem: () => storage._v,
    setItem: (_k, v) => { tally.storageWrites++; storage._v = v; },
    removeItem: () => { tally.storageWrites++; storage._v = null; },
  };
  class MO {
    constructor(fn) { tally.observers++; this.fn = fn; MO.live.push(this); }
    observe() {}
    disconnect() { MO.live = MO.live.filter((x) => x !== this); }
  }
  MO.live = [];
  const calls = { bubbleScale: [] };
  const win = {
    innerWidth: 390, innerHeight: 844, location: { search },
    MutationObserver: MO,
    Event: class { constructor(t) { this.type = t; } },
    KeyboardEvent: class { constructor(t, o) { this.type = t; Object.assign(this, o); } },
    addEventListener() { tally.listeners++; },
    removeEventListener() {},
    setInterval() { tally.intervals++; return 1; },
    clearInterval() {},
    setTimeout() { return 1; },
    dispatchEvent() {},
  };
  return { win, doc, storage, tally, MO, body, byId, chip, chipNext, acorn, emote, menu, input, calls };
}
const flushMO = (dom) => [...dom.MO.live].forEach((o) => o.fn());

// ===========================================================================
console.log('\nPHONE HUD B — with the flag off, the module does not exist');
// ===========================================================================
{
  const dom = makeDom({ search: '', stored: 'old' });
  const api = initPhoneHud({ win: dom.win, doc: dom.doc, storage: dom.storage });
  ok(api === null, 'initPhoneHud returns null: there is nothing to drive');
  ok(!dom.body.classList.contains('phone-hud'), 'no body class, so every rule in the PHONE HUD block stays inert');
  ok(dom.tally.listeners === 0 && dom.tally.intervals === 0 && dom.tally.observers === 0,
    'no listener, no timer, no observer');
  ok(dom.tally.created === 0, 'no element is created');
  ok(dom.tally.storageWrites === 0, 'nothing is written to storage');
  ok(dom.emote.parentNode === dom.menu && dom.chip.parentNode !== dom.acorn, 'the 😊 and the guest chip stay where the shipped HUD has them');
  ok(dom.win.__phoneHud === undefined, 'not even a debug handle is left on window');

  const start = HTML.indexOf('/* ========================= PHONE HUD (start)');
  const end = HTML.indexOf('/* ========================== PHONE HUD (end)');
  ok(start > 0 && end > start, 'the phone HUD CSS is ONE contiguous block with start and end markers');
  const block = HTML.slice(start, end);
  ok(!/phone-hud/.test(HTML.slice(0, start) + HTML.slice(end)), '`phone-hud` appears nowhere else in index.html');
  const rules = [...block.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(^|\}|\{)\s*([^{}@]+?)\s*\{/gm)]
    .map((m) => m[2].replace(/\s+/g, ' ').trim())
    .filter((sel) => sel && !/^(from|to|\d+%)$/.test(sel) && !/^[\d%\s,]+$/.test(sel));
  ok(rules.length >= 40, `the block carries its rules (${rules.length})`);
  const unscoped = [];
  for (const rule of rules) for (const sel of rule.split(',').map((x) => x.trim())) if (!/^body\.phone-hud\b/.test(sel)) unscoped.push(sel);
  ok(unscoped.length === 0, `every selector is scoped to body.phone-hud (${unscoped.join(' | ') || 'all scoped'})`);
  // The one class that switches the block on is set in exactly one file.
  for (const f of fs.readdirSync('public/js').filter((x) => x.endsWith('.js') && x !== 'phonehud.js')) {
    ok(!/classList\.(add|toggle)\(\s*'phone-hud'/.test(read(`public/js/${f}`)), `${f} never sets body.phone-hud`);
  }
}

// ===========================================================================
console.log('\nPHONE HUD C — with the flag on and body.touch, it applies, and it leaves cleanly');
// ===========================================================================
{
  const dom = makeDom({ search: '?phonehud=new', touch: true });
  const scales = [];
  const api = initPhoneHud({ win: dom.win, doc: dom.doc, storage: dom.storage, send: () => {}, bubbleScale: (k) => scales.push(k) });
  ok(!!api && api.on, 'the module is live');
  ok(dom.body.classList.contains('phone-hud'), 'body carries phone-hud');
  ok(dom.storage._v === 'new', 'the choice is remembered');
  const dock = dom.byId.get('chat-dock');
  ok(!!dock && dock.hidden === true, 'the dock exists, and carries `hidden`: only the scoped CSS shows it');
  ok(dom.byId.get('btn-chat')?.parentNode === dock, 'the 💬 is in the dock');
  ok(dom.emote.parentNode === dock, 'the 😊 moved into the dock, the same node with its listeners');
  ok(dom.chip.parentNode === dom.acorn, 'the Save chip moved onto the stats panel\'s acorn row');
  ok(dom.chip.classList.contains('ph-guest'), '…and shows from the first frame for a guest (the card never does)');
  ok(dom.input.getAttribute('placeholder') === 'Say something…', 'the sheet asks the one thing it is for');
  ok(dom.body.classList.contains('ph-classic'), 'without the arc, the classic-layout rules are selected');
  api.place();
  ok(scales.length === 1 && scales[0] > 1.5, `speech bubbles are scaled up for a phone frame (${scales[0]})`);
  const peek = dom.byId.get('chat-peek');
  const head = dom.byId.get('chat-sheet-head');
  ok(!!peek && !!head && !!dom.byId.get('chat-send') && !!dom.byId.get('chat-quick'), 'the preview and the sheet\'s parts exist');
  ok(head.parentNode === dom.byId.get('chat-panel'), 'the sheet IS #chat-panel: its header is added inside it');

  api.openSheet();
  ok(api.sheetOpen && dom.body.classList.contains('ph-sheet'), 'the sheet opens');
  ok(dom.doc.activeElement === dom.input, '…with the input focused, so a phone raises its keyboard');
  api.setKeyboardInset(300);
  ok(dom.body.style.getPropertyValue('--ph-kb') === '300px', 'the sheet stands on the keyboard\'s measured height');
  dom.input.value = 'half a thought';
  api.closeSheet();
  ok(!api.sheetOpen && !dom.body.classList.contains('ph-sheet'), 'the sheet closes');
  ok(dom.input.value === 'half a thought', '…and a half-typed line survives closing it');

  // Lines arriving while the sheet is closed.
  api.preview({ kind: 'local', name: 'Hazel', label: 'Hazel', text: 'hi' });
  ok(api.unread === 1 && peek.classList.contains('show'), 'a line from someone else ticks the count and shows the preview');
  api.preview({ kind: 'local', name: 'Me', label: 'Me', text: 'mine', self: true });
  ok(api.unread === 1, 'your own line does not');
  api.openSheet();
  ok(api.unread === 0 && !peek.classList.contains('show'), 'opening the sheet reads them: count cleared, preview gone');
  api.preview({ kind: 'local', name: 'Hazel', label: 'Hazel', text: 'again' });
  ok(api.unread === 0, 'a line that arrives with the sheet open is simply in the log');
  api.closeSheet();

  // …and when a mouse is picked up, body.touch goes and so does the phone HUD.
  dom.body.classList.remove('touch');
  flushMO(dom);
  ok(!dom.body.classList.contains('phone-hud') && !dom.body.classList.contains('ph-classic'), 'losing body.touch takes the phone HUD off');
  ok(dom.emote.parentNode === dom.menu && dom.emote.nextSibling === dom.byId.get('after-emote'),
    'the 😊 goes back to exactly where it was in the drawer');
  ok(dom.chip.parentNode === dom.byId.get('hud') && dom.chip.nextSibling === dom.chipNext, '…and the Save chip to its own slot');
  ok(!dom.chip.classList.contains('ph-guest'), '…showing only when the shipped HUD would show it');
  ok(dom.input.getAttribute('placeholder') === 'Chat · /g global · /w Name msg', 'the placeholder is handed back');
  ok(scales[scales.length - 1] === 1, 'speech bubbles go back to their desktop size');
  ok(dom.byId.get('chat-dock').hidden === true, 'the built elements stay `hidden`, so nothing is left showing');
}

// ===========================================================================
console.log('\nPHONE HUD D — which lines interrupt a closed chat, and what the preview says');
// ===========================================================================
{
  const fate = (line) => chatLineFate(line);
  const both = (f) => f.preview && f.unread;
  const none = (f) => !f.preview && !f.unread;
  ok(both(fate({ kind: 'local', name: 'A', text: 'hi' })), 'someone else\'s local line: preview and count');
  ok(both(fate({ kind: 'global', name: 'A', text: 'hi' })), 'someone else\'s /g line: preview and count');
  ok(none(fate({ kind: 'local', name: 'Me', text: 'hi', self: true })), 'your own line: neither');
  ok(both(fate({ kind: 'whisper', dir: 'in', name: 'A', text: 'psst' })), 'a whisper TO you: always');
  ok(none(fate({ kind: 'whisper', dir: 'out', name: 'A', text: 'psst' })), 'a whisper you sent: neither');
  for (const t of ['⚠️ Your game is out of date.', 'Disconnected. Reconnecting (attempt 2)...', '✨ Golden acorns have been spotted, worth 5x!', '🔔 Bram rings the Founding Bell.']) {
    ok(both(fate({ kind: 'sys', text: t })), `a system line worth an interruption: "${t.slice(0, 34)}"`);
  }
  for (const t of ['You reached level 5!', 'Hazel scurried into the world', 'Hazel left the world', 'The Rat King squeals for his court!', 'Welcome to SQWIRLD. The Drey is safe; the depths are not.']) {
    ok(none(fate({ kind: 'sys', text: t })), `…and one that is not: "${t.slice(0, 34)}"`);
  }
  ok(SYS_PREVIEW.test('⚠️ x') && !SYS_PREVIEW.test('Level up'), 'the system rule is one pattern, named');
  ok(previewText({ kind: 'local', label: '🍃 Hazel', text: 'hi' }) === '🍃 Hazel: hi', 'a line reads as the log prints it');
  ok(previewText({ kind: 'global', label: 'Hazel', text: 'hi' }) === '[G] Hazel: hi', '…a global one keeps its [G]');
  ok(previewText({ kind: 'whisper', dir: 'in', label: 'Hazel', text: 'psst' }) === '🤫 Hazel: psst', '…a whisper wears a 🤫 (and the whisper ink)');
  ok(previewText({ kind: 'sys', text: '⚠️ x' }) === '⚠️ x', '…a system line is just its text');
  ok(!/innerHTML/.test(codeOnly(PH)), 'the preview is built from text nodes only: a player\'s line never reaches an HTML sink');
}

// ===========================================================================
console.log('\nPHONE HUD E — the preview\'s slot');
// ===========================================================================
{
  const dock = { left: 10, right: 104, top: 302, bottom: 346 };
  const beside = peekBox({ dock, vw: 390, vh: 844, obstacles: [] });
  ok(beside && beside.left === 112 && beside.top === 302 && beside.width === 390 - PEEK.edge - 112,
    `nothing in the way: level with the dock, running right to the screen edge (${JSON.stringify(beside)})`);
  ok(beside.width <= PEEK.maxW, '…capped, so a long line stays a glance and never a banner');
  const chipInBand = { left: 296, right: 380, top: 290, bottom: 334 };
  const narrowed = peekBox({ dock, vw: 390, vh: 844, obstacles: [chipInBand] });
  ok(narrowed && narrowed.width === 296 - 8 - 112, 'a surface in the band narrows it to that surface\'s edge, less the gap');
  const tooNarrow = { left: 200, right: 380, top: 300, bottom: 340 };
  const under = peekBox({ dock, vw: 390, vh: 844, obstacles: [tooNarrow] });
  ok(under && under.top === dock.bottom + PEEK.gap && under.left === dock.left, 'too narrow beside the dock: it takes the row under it');
  const player = { ...playerBox({ vw: 390, vh: 844 }), pad: 0 };
  const blocked = peekBox({ dock, vw: 390, vh: 844, obstacles: [tooNarrow, { left: 0, right: 390, top: 350, bottom: 420 }] });
  ok(blocked === null, 'no room in either place: no preview at all (the line still counts, and is in the log)');
  ok(peekBox({ dock, vw: 390, vh: 844, obstacles: [{ left: 0, right: 100, top: 300, bottom: 350 }] }) !== null,
    'a surface wholly behind the start (the dock\'s own column) does not block it');
  const withPlayer = peekBox({ dock, vw: 390, vh: 844, obstacles: [player] });
  ok(withPlayer && withPlayer.top === 302, 'the squirrel under the band does not block the band above it');
  const lowDock = { left: 10, right: 104, top: 360, bottom: 404 };
  const nearHead = peekBox({ dock: lowDock, vw: 390, vh: 844, obstacles: [player] });
  ok(nearHead === null || nearHead.left + nearHead.width <= player.left, 'but a band ACROSS the squirrel\'s head stops short of it');
  ok(/obstacles\.push\(\{ \.\.\.playerBox\(\{ vw, vh \}\), pad: 0 \}\)/.test(PH), 'the live pass hands the squirrel to it');
}

// ===========================================================================
console.log('\nPHONE HUD F — the selector\'s swipe, the sheet\'s swipe');
// ===========================================================================
{
  ok(swipeStep({ dx: -40, dy: 4 }) === 1, 'a swipe LEFT pulls in the next item');
  ok(swipeStep({ dx: 40, dy: 4 }) === -1, 'a swipe right goes back');
  ok(swipeStep({ dx: 6, dy: 1 }) === 0, 'a tap is not a swipe (the slot\'s own tap uses the item)');
  ok(swipeStep({ dx: 40, dy: 40 }) === 0, 'a diagonal drag is not a swipe');
  ok(/cycle: \(dir\) =>/.test(read('public/js/toucharc.js')), 'the arc exposes the one-step cycle the swipe calls');
  ok(SHEET_DISMISS.drag >= 40 && SHEET_DISMISS.drag <= 100, `the sheet closes past a ${SHEET_DISMISS.drag}px drag down`);
}

// ===========================================================================
console.log('\nPHONE HUD G — speech bubbles a phone can read');
// ===========================================================================
{
  const portrait = bubbleScaleFor({ vw: 390, vh: 844 });
  const landscape = bubbleScaleFor({ vw: 740, vh: 360 });
  const desktop = bubbleScaleFor({ vw: 1280, vh: 800 });
  ok(portrait > 1.6 && portrait <= BUBBLE.max, `portrait 390x844: x${portrait.toFixed(2)} (the words were ~7px)`);
  ok(landscape > 1.4 && landscape < portrait, `landscape 740x360: x${landscape.toFixed(2)}`);
  ok(desktop === 1, 'a desktop frame keeps the size it was tuned at');
  // The mirrors, pinned to their sources.
  ok(new RegExp(`const VIEW_SIZE = ${BUBBLE.viewSize};`).test(MAIN), `main.js VIEW_SIZE is still ${BUBBLE.viewSize}`);
  ok(new RegExp(`const PLAY_ZOOM = ${BUBBLE.playZoom}(\\.0)?;`).test(MAIN), `main.js PLAY_ZOOM is still ${BUBBLE.playZoom}`);
  ok(/const fontPx = 24,/.test(FX) && /const wp = 0\.0115;/.test(FX) && Math.abs(BUBBLE.textWorld - 24 * 0.0115) < 1e-9,
    'fx.js still draws 24px type at 0.0115 world units per canvas px');
  ok(/if \(bubbleScale !== 1\) sprite\.scale\.multiplyScalar\(bubbleScale\);/.test(FX), 'fx.js applies the factor, and only when it is not 1');
}

// ===========================================================================
console.log('\nPHONE HUD H — the teaching card on a phone');
// ===========================================================================
{
  const vh = 844;
  const card = { left: 80, right: 310 };
  const player = playerBox({ vw: 390, vh });
  const pill = { left: 121, right: 305, top: 543, bottom: 599 };
  // the arc at 390x844: today's dock lands on the pill; above the pill still clears the squirrel.
  const arc = phoneCoachDock({ vh, cardH: 70, bottomA: 844 - 591, bottomPill: 844 - 543 + 18, chromeBottom: 366, player, pill, card });
  ok(arc.mode === "A'", `a pill under the card: the card docks above it (${arc.mode}, bottom ${arc.bottom})`);
  ok(vh - arc.bottom <= pill.top - 18 && vh - arc.bottom - 70 >= player.bottom, '…clear of the pill AND of the squirrel');
  // nothing in the way: today's dock.
  const plain = phoneCoachDock({ vh, cardH: 70, bottomA: 844 - 700, bottomPill: NaN, chromeBottom: 366, player, pill: null, card });
  ok(plain.mode === 'A' && plain.bottom === 144, 'no pill in its column: exactly today\'s dock');
  // landscape: no room under the squirrel, so the top band.
  const lp = playerBox({ vw: 740, vh: 360 });
  const land = phoneCoachDock({ vh: 360, cardH: 57, bottomA: 360 - 59, bottomPill: NaN, chromeBottom: 52, player: lp,
    pill: null, card: { left: 252, right: 488 }, chrome: [{ left: 218, right: 312, top: 8, bottom: 52 }] });
  ok(land.mode === 'B', `landscape: the card docks under the top band (${land.mode})`);
  const top = 360 - land.bottom - 57;
  ok(top >= 52 && top + 57 <= lp.top, '…below the chat button and above the squirrel');
  // nowhere clean: the one that covers no HUD element.
  const cramped = phoneCoachDock({ vh, cardH: 70, bottomA: 844 - 482, bottomPill: 844 - 442 + 18, chromeBottom: 366,
    player, pill: { left: 198, right: 378, top: 442, bottom: 490 }, card });
  ok(/^A'/.test(cramped.mode) && vh - cramped.bottom <= 442 - 18, 'nowhere clean: above the pill anyway (it covers no control)');
  const COACH = read('public/js/coach.js');
  ok(/if \(document\.body\.classList\.contains\('phone-hud'\)\) bottom = phoneDock\(own, h, bottom\);/.test(COACH),
    'coach.js takes this path only under the phone HUD');
  ok(/contextObstacles = body\.classList\.contains\('phone-hud'\) \? \[\]/.test(read('public/js/toucharc.js')),
    '…and under it the arc stops dodging the card, so the two never chase each other');
}

// ===========================================================================
console.log('\nPHONE HUD I — the stylesheet');
// ===========================================================================
{
  const start = HTML.indexOf('/* ========================= PHONE HUD (start)');
  const block = HTML.slice(start, HTML.indexOf('/* ========================== PHONE HUD (end)'));
  const rule = (sel) => { const i = block.indexOf(`${sel} {`); return i < 0 ? '' : block.slice(i, block.indexOf('}', i)); };
  ok(/display: none !important/.test(rule('body.phone-hud #btn-drawer, body.phone-hud #touch-menu')), 'ONE menu: the drawer\'s ☰ and its fan-out are gone');
  ok(/width: 44px; height: 44px/.test(rule('body.phone-hud #btn-menu')), '…and the ☰ that remains is a 44px target');
  ok(/display: none !important/.test(rule('body.phone-hud #minimap-zoom, body.phone-hud #btn-followcam')), 'ONE zoom pair: the minimap\'s tiny +/- and the 🎥 go');
  ok(/Chase camera/.test(read('public/js/ui.js')) && /setFollowCam/.test(MAIN), '…and chase camera becomes a Settings switch, the same toggle');
  ok(/width: 44px; height: 44px/.test(rule('body.phone-hud #minimap-legend-btn')), 'the legend\'s "?" is a 44px target');
  ok(/display: none !important/.test(rule('body.phone-hud #guest-badge')), 'the guest card never shows');
  ok(/content: 'Save'/.test(rule('body.phone-hud #guest-chip::after')), '…the chip says "Save"');
  ok(/height: 44px/.test(rule('body.phone-hud #acorn-row #guest-chip')), '…on a 44px target');
  ok(/width: 44px; height: 44px/.test(rule('body.phone-hud #chat-dock .tbtn')), 'the 💬 and 😊 are 44px');
  ok(/width: 44px; height: 44px/.test(rule('body.phone-hud #chat-sheet-x')), 'the sheet\'s ✕ is 44px');
  ok(/min-height: 44px/.test(rule('body.phone-hud #chat-quick .ph-phrase')), 'each quick phrase is 44px tall');
  ok(/min-height: 44px/.test(rule('body.phone-hud.ph-sheet #chat-send')), 'Send is 44px tall');
  ok(/font-size: 16px/.test(rule('body.phone-hud.ph-sheet #chat-input')), 'the input is 16px type, which no phone zooms into');
  ok(/bottom: var\(--ph-kb, 0px\) !important/.test(rule('body.phone-hud.ph-sheet #chat-panel')), 'the sheet stands on the keyboard');
  ok(/visibility: hidden !important/.test(block.slice(block.indexOf('body.phone-hud.ph-sheet #touch-ui,'))),
    'the controls hide while the sheet is up: you cannot move and type at once');
  ok(/display: none !important/.test(rule('body.phone-hud #hotbar[data-arc-form]:not(:has(.qty))')), 'the arc\'s selector is gone when there is nothing to select');
  ok(/width: 56px; height: 56px; border-radius: 50%/.test(rule('body.phone-hud #hotbar[data-arc-form] > .hotslot.arc-sel')),
    '…and otherwise one round 56px button, the arc\'s own size');
  ok(/display: none/.test(rule('body.phone-hud #hotbar[data-arc-form] > .arc-cycle')), '…with no arrows: a swipe cycles it');
  ok(QUICK_PHRASES.map((p) => p.text).join('|') === 'hi!|thanks!|follow me!|help!', 'the quick phrases are the four the brief names');
}

// ===========================================================================
console.log('\nPHONE HUD J — the seams outside the module');
// ===========================================================================
{
  ok(/announceLine\(\{\s*kind: system \? 'sys'/.test(FX), 'fx.addChat signals each line after it is in the log');
  ok(/announceLine\(\{ kind: 'whisper'/.test(FX), '…and fx.addWhisper each whisper, with the other party\'s id');
  ok(/if \(whisper\) c\.setLineDash\(\[7, 5\]\);/.test(FX) && /const whisper = !!\(opts && opts\.whisper\);/.test(FX),
    'the dashed whisper balloon is drawn only when asked for');
  ok(/fx\.addWhisper\([^)]*Number\.isFinite\(msg\.id\) \? msg\.id : null\)/.test(NET), 'net.js passes the whisper frame\'s id through');
  ok(HUD_SURFACES.upperLeft.includes('chat-dock') && ALL_SURFACES.includes('chat-dock'), 'the dock is a registered upper-left surface');
  const SWEEP = read('scripts/hud-overlap-sweep.js');
  ok(/'chat-dock', 'chat-peek', 'minimap-legend'/.test(SWEEP), 'the live overlap sweep measures the dock, the preview and the legend');
  ok(/const phone = document\.body\.classList\.contains\('phone-hud'\);/.test(SWEEP), '…and, under the phone HUD, holds EVERY tap target to 44px');
  const mainCode = codeOnly(MAIN);
  const lines = mainCode.split('\n').filter((l) => /phonehud|initPhoneHud/.test(l));
  ok(lines.length === 2, `main.js's phone HUD diff is the import and the call (${lines.length})`);
  ok(mainCode.indexOf('initPhoneHud(') > mainCode.indexOf('initTouchArc()'), '…after the arc, so both layouts are already bound');
  // No wire change: the only frame the module sends is the chat line typing it would send.
  const sends = [...codeOnly(PH).matchAll(/\{ t: '([a-z]+)'/g)].map((m) => m[1]);
  ok(sends.length > 0 && sends.every((t) => t === 'chat'), `the module sends only {t:'chat'} (${[...new Set(sends)].join(', ')})`);
  ok(!/proto/i.test(PH.replace(/protocol/gi, '')) || !/PROTO\s*=/.test(PH), 'and touches no PROTO');
  // No em dashes in anything the player reads from this module.
  const shown = [...QUICK_PHRASES.map((p) => p.text), previewText({ kind: 'whisper', label: 'x', text: 'y' }),
    ...[...PH.matchAll(/(?:title|aria-label)['"]?: ['"]([^'"]+)['"]/g)].map((m) => m[1]), 'Say something…', 'Chat'];
  ok(shown.every((t) => !t.includes('—')), 'no em dash in any string the module puts on screen');
}

console.log(failed
  ? `\nPHONE HUD FAIL (${failed})`
  : '\n✓ phone HUD: inert when off, scoped when on, the chat sheet and its preview, one menu, readable bubbles, and a card that stays off the pill and the squirrel');
process.exit(failed ? 1 : 0);
