
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeHtml } from '../public/js/escape.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const HTML = read('public/index.html');
const UI = read('public/js/ui.js');

// ── the stylesheet, as rules ────────────────────────────────────────────────
// Comments out, then every INNERMOST `selector { declarations }`. A rule inside an @media reads
// with its own selector (the media's `{` closes the previous selector run), which is what makes
// this good enough to answer "can any rule anywhere reach a window".
const STYLE = [...HTML.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
const CSS = STYLE.replace(/\/\*[\s\S]*?\*\//g, '');
const RULES = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map((m) => ({ sel: m[1].trim(), body: m[2].trim() }))
  .filter((r) => r.sel && !r.sel.startsWith('@'));

// Split on a separator only at depth 0, so a comma or a space inside :has()/:not()/[attr] is safe.
function splitTop(s, sep) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (depth === 0 && sep.test(ch)) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
const selectorsOf = (sel) => splitTop(sel, /,/);
// The SUBJECT is the last compound: the element the rule actually styles. `.window h3` styles an
// h3, not a window, and must not be read as a rule about windows.
const subjectOf = (selector) => {
  const flat = selector.replace(/\s*([>+~])\s*/g, ' ');
  const parts = splitTop(flat, /\s/);
  return parts[parts.length - 1] || '';
};
const outsideParens = (compound) => compound.replace(/\([^()]*\)/g, '()');
const declsOf = (body) => body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
  const i = d.indexOf(':');
  const prop = d.slice(0, i).trim().toLowerCase();
  const value = d.slice(i + 1).trim();
  return { prop, value, important: /!\s*important/i.test(value), plain: value.replace(/!\s*important/i, '').trim() };
});
// a, b, c: ids, then classes/attributes/pseudo-classes, then types/pseudo-elements.
function specificity(selector) {
  const s = selector.replace(/::[\w-]+/g, ' ::pe ');
  const a = (s.match(/#[\w-]+/g) || []).length;
  const b = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) || []).length;
  const c = (s.match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) || []).length + (s.match(/::pe/g) || []).length;
  return [a, b, c];
}
const beats = (x, y) => (x[0] !== y[0] ? x[0] > y[0] : x[1] !== y[1] ? x[1] > y[1] : x[2] > y[2]);
// The balanced body of every `@media <query> { … }`, so a rule can be shown to be INSIDE one.
function mediaBlocks(query) {
  const out = []; let i = 0;
  const needle = `@media ${query}`;
  while ((i = CSS.indexOf(needle, i)) >= 0) {
    const open = CSS.indexOf('{', i);
    let depth = 0; let j = open;
    for (; j < CSS.length; j++) {
      if (CSS[j] === '{') depth++;
      else if (CSS[j] === '}') { depth--; if (depth === 0) break; }
    }
    out.push(CSS.slice(open + 1, j));
    i = j + 1;
  }
  return out.join('\n');
}

// ===========================================================================
console.log('\nWINDOW-HIT 1 — the windows, and the one state that closes them');
// ===========================================================================
// Every window in the markup, by id, and the class each one carries. `.window.panel` is the shape
// the report named; #win-claim is the one window with no `.panel` glass (it wears its own paper),
// and it is held to the same rule because "closed" is decided by `.window`, not by `.panel`.
const WINDOW_IDS = [...HTML.matchAll(/id="([\w-]+)"[^>]*class="([^"]*)"/g)]
  .filter((m) => /\bwindow\b/.test(m[2]))
  .map((m) => m[1]);
ok(WINDOW_IDS.length >= 12, `the markup has ${WINDOW_IDS.length} .window elements`);
for (const id of ['win-npc', 'win-trade', 'win-claim', 'char-panel', 'win-inventory', 'win-quests']) {
  ok(WINDOW_IDS.includes(id), `#${id} is one of them`);
}
ok(/id="win-npc" class="window panel"/.test(HTML), '#win-npc is the `.window.panel` the report measured');

// A window must BOOT closed. The base rule is the only thing standing between a fresh page and a
// sheet of paper over the world, so nothing may ship an inline display on a window either.
for (const id of WINDOW_IDS) {
  const tag = new RegExp(`<div id="${id}"[^>]*>`).exec(HTML)?.[0] || '';
  ok(!/style="[^"]*display/.test(tag), `#${id} carries no inline display in the markup`);
}
const base = RULES.find((r) => r.sel === '.window');
ok(!!base, 'the stylesheet has a plain `.window` rule');
ok(!!base && declsOf(base.body).some((d) => d.prop === 'display' && d.plain === 'none'),
  '…and it is `display: none`: a window that was never opened generates no box, so nothing can hit it');

// Now the cascade. A closed window is inline `display: none`, and an author rule can only beat an
// inline declaration by being !important (or by an animation, checked below). So: no rule that can
// reach a window may set display to anything but none, none may set it !important, and none may
// fake a closed state with visibility/opacity, which would keep the box AND keep it hit-testable.
const windowRules = RULES.filter((r) => selectorsOf(r.sel).some((sel) => {
  const subject = outsideParens(subjectOf(sel));
  if (/::/.test(subject)) return false; // a pseudo-element is generated content, not the window
  return /(^|[^\w-])\.window(?![\w-])/.test(subject) || WINDOW_IDS.some((id) => new RegExp(`#${id}(?![\\w-])`).test(subject));
}));
ok(windowRules.length > 5, `${windowRules.length} rules in the stylesheet style a window itself`);
const offenders = [];
for (const r of windowRules) {
  for (const d of declsOf(r.body)) {
    if (d.prop === 'display' && d.plain !== 'none') offenders.push(`${r.sel} { display: ${d.plain} }`);
    if (d.prop === 'display' && d.important) offenders.push(`${r.sel} { display … !important }`);
    if (d.prop === 'visibility') offenders.push(`${r.sel} { visibility: ${d.plain} }`);
    if (d.prop === 'opacity' && Number(d.plain) === 0) offenders.push(`${r.sel} { opacity: 0 }`);
    if (d.prop === 'content-visibility') offenders.push(`${r.sel} { content-visibility: ${d.plain} }`);
  }
}
ok(offenders.length === 0, `no rule gives a window a box back or fakes a closed state${offenders.length ? `: ${offenders.join(', ')}` : ''}`);

// Animations are the other origin that outranks an inline declaration, and `display` IS animatable
// (discretely) in a modern engine, so a keyframe that set it would un-close a closed window.
const KEYFRAMES = [...CSS.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g)];
ok(KEYFRAMES.length > 0, `${KEYFRAMES.length} @keyframes blocks read`);
const animOffenders = KEYFRAMES.filter(([, , body]) => /(^|[;{\s])(display|visibility|content-visibility)\s*:/.test(body)).map((m) => m[1]);
ok(animOffenders.length === 0, `no @keyframes animates display/visibility${animOffenders.length ? `: ${animOffenders.join(', ')}` : ''}`);

// ===========================================================================
console.log('\nWINDOW-HIT 2 — every close path in the shipped ui.js ends at inline display:none');
// ===========================================================================
// Lift the real functions. If any of these ever stops being a top-level `function NAME(…) {` ending
// at a closing brace in column 0, the lift throws and this suite says so loudly.
function liftFn(name) {
  const re = new RegExp(`^(?:export )?function ${name}\\(`, 'm');
  const m = re.exec(UI);
  if (!m) throw new Error(`ui.js: function ${name}() not found (this test needs the shipped source)`);
  const end = UI.indexOf('\n}\n', m.index);
  if (end < 0) throw new Error(`ui.js: function ${name}() has no closing brace in column 0`);
  return UI.slice(m.index, end + 2).replace(/^export /, '');
}
function liftLine(name) {
  const re = new RegExp(`^(?:export )?(?:const|let) ${name} = [^\\n]*`, 'm');
  const m = re.exec(UI);
  if (!m) throw new Error(`ui.js: top-level \`${name}\` not found`);
  return m[0].replace(/^export /, '');
}
const LIFTED_LINES = ['CONTEXT_WINDOWS', 'PANEL_TABS', 'FETCH_TABS', 'activeTab', 'lastTab', 'panelEl', 'isPanelOpen', 'isTabActive', 'questGivenUp'];
const LIFTED_FNS = ['highlightRail', 'openPanelTab', 'closePanel', 'closeAll', 'closeTalk', 'anyWindowOpen', 'toggleWindow',
  'windowHeader', 'closeQuestGiven', 'npcWin', 'wireClose', 'questText', 'renderQuestGiven'];

// A DOM stub with exactly the surface those functions touch.
function node(id = '') {
  const cls = new Set();
  const on = {};
  const n = {
    id, style: { display: '' }, dataset: {}, children: [], scrollTop: 0, focusedWith: 'never',
    _html: '', _closeX: null,
    get innerHTML() { return n._html; },
    set innerHTML(v) { n._html = String(v); n._closeX = null; n.children.length = 0; },
    textContent: '',
    classList: {
      toggle(c, force) { const v = force === undefined ? !cls.has(c) : !!force; if (v) cls.add(c); else cls.delete(c); return v; },
      add(...cs) { for (const c of cs) cls.add(c); },
      remove(...cs) { for (const c of cs) cls.delete(c); },
      contains: (c) => cls.has(c),
      get length() { return cls.size; },
    },
    get className() { return [...cls].join(' '); },
    set className(v) { cls.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) cls.add(c); },
    append(...k) { n.children.push(...k); },
    appendChild(k) { n.children.push(k); return k; },
    addEventListener(t, fn) { (on[t] ||= []).push(fn); },
    fire(t) { for (const fn of on[t] || []) fn({ preventDefault() {}, stopPropagation() {} }); },
    focus(opts) { n.focusedWith = opts === undefined ? 'no options' : opts; },
    querySelector(sel) { return sel === '.close-x' ? (n._closeX ||= node()) : null; },
    querySelectorAll() { return []; },
  };
  return n;
}
function harness() {
  const nodes = {};
  for (const id of [...WINDOW_IDS, 'char-rail', 'char-close', 'item-tip']) nodes[id] = node(id);
  const created = [];
  const doc = {
    body: node('body'),
    createElement() { const n = node(); created.push(n); return n; },
    getElementById: (id) => nodes[id] || null,
  };
  const el = (id) => doc.getElementById(id);
  const ctx = { state: { inTrade: false }, send() {} };
  const src = [...LIFTED_LINES.map(liftLine), ...LIFTED_FNS.map(liftFn)].join('\n\n');
  const api = new Function('el', 'document', 'ctx', 'hideTip', 'cancelRebind', 'TAB_RENDER', 'TAB_ONOPEN', 'escapeHtml',
    `${src}\nreturn { openPanelTab, closePanel, closeAll, closeTalk, anyWindowOpen, toggleWindow, closeQuestGiven, npcWin, wireClose, renderQuestGiven, PANEL_TABS, CONTEXT_WINDOWS };`,
  )(el, doc, ctx, () => {}, () => {}, {}, {}, escapeHtml);
  return { api, nodes, created, doc };
}

{
  const { api, nodes } = harness();
  const closedNow = () => WINDOW_IDS.filter((id) => nodes[id].style.display === 'block');
  ok(!api.anyWindowOpen(), 'a fresh client has no window open (every inline display is untouched)');

  for (const id of api.CONTEXT_WINDOWS) {
    api.toggleWindow(id, () => {});
    ok(nodes[id].style.display === 'block', `${id} opens to inline display:block`);
    ok(api.anyWindowOpen(), `…and anyWindowOpen() sees it (the gate ~14 actions read)`);
    api.toggleWindow(id, () => {});
    ok(nodes[id].style.display === 'none', `…and the same call closes it to inline display:none`);
  }
  ok(closedNow().length === 0, 'nothing is left open after the contextual windows close');

  for (const tab of api.PANEL_TABS) {
    api.openPanelTab(tab, () => {});
    ok(nodes['char-panel'].style.display === 'block' && nodes[tab].style.display === 'block',
      `${tab} opens inside the character panel`);
    const strays = api.PANEL_TABS.filter((t) => t !== tab && nodes[t].style.display === 'block');
    ok(strays.length === 0, `…and every other tab is display:none (${strays.join(', ') || 'none open'})`);
  }
  api.closePanel();
  ok(nodes['char-panel'].style.display === 'none' && api.PANEL_TABS.every((t) => nodes[t].style.display === 'none'),
    'closePanel() closes the frame and every hosted tab');
  ok(!api.anyWindowOpen(), '…and anyWindowOpen() goes false');

  // closeAll(): the sweep Escape, every NPC site and every panel tab lean on.
  api.toggleWindow('win-npc', () => {});
  api.closeAll();
  ok(nodes['win-npc'].style.display === 'none', 'closeAll() closes a contextual window');
  api.openPanelTab('win-inventory', () => {});
  api.closeAll();
  ok(nodes['char-panel'].style.display === 'none' && nodes['win-inventory'].style.display === 'none',
    'closeAll() closes the panel and its tab too');
  ok(closedNow().length === 0 && !api.anyWindowOpen(), 'after the sweep every window is inline display:none');
}

{
  // The two paths that close the RECEIPT: its own Got it, and closeQuestGiven() from the first
  // movement input (main.js coachWatchMove). Both end at display:none, and the latch means the
  // second one cannot close a window the player opened for themselves later.
  const { api, nodes, created } = harness();
  let closedCalls = 0;
  api.renderQuestGiven({ id: 'tutMove', name: 'Paws Under You', text: 'Up you get, fluffball.' }, () => { closedCalls++; });
  ok(nodes['win-npc'].style.display === 'block', 'the receipt opens #win-npc');
  const gotIt = created.find((n) => n.textContent === 'Got it');
  ok(!!gotIt, 'it draws a Got it button');
  gotIt.fire('click');
  ok(nodes['win-npc'].style.display === 'none', 'Got it closes it to inline display:none');
  ok(closedCalls === 1, '…and tells the coach it was dismissed');

  api.renderQuestGiven({ id: 'tutMove', name: 'Paws Under You', text: 'Up you get, fluffball.' }, () => {});
  ok(api.closeQuestGiven() === true && nodes['win-npc'].style.display === 'none',
    'the first movement input closes it through closeQuestGiven()');
  ok(api.closeQuestGiven() === false, '…and the latch is spent, so it can never shut a window opened later');

  // Leaving or falling (closeTalk, called by net.js on a zone change and on your own death) keeps the receipt…
  api.renderQuestGiven({ id: 'tutMove', name: 'Paws Under You', text: 'Up you get, fluffball.' }, () => {});
  api.closeTalk();
  ok(nodes['win-npc'].style.display === 'block', 'the quest you were just handed survives a walk through a door');
  api.npcWin('board'); nodes['win-npc'].style.display = 'block'; nodes['win-trade'].style.display = 'block';
  api.closeTalk();
  ok(nodes['win-npc'].style.display === 'none' && nodes['win-trade'].style.display === 'none', 'the board and a swap close when you travel or die');
  {
    const net = fs.readFileSync(new URL('../public/js/net.js', import.meta.url), 'utf8');
    ok(/case 'zone': \{\s*const z = msg\.zone;\s*ui\.closeTalk\(\);/.test(net) && /store\.me\.dead = true;\s*ui\.closeTalk\(\);/.test(net), 'and net.js asks for it at both moments');
  }

  // The ✕ on the header, wired by wireClose.
  api.renderQuestGiven({ id: 'tutMove', name: 'Paws Under You', text: 'Up you get, fluffball.' }, () => {});
  nodes['win-npc'].querySelector('.close-x').fire('click');
  ok(nodes['win-npc'].style.display === 'none', 'the header ✕ closes it to inline display:none');
}

// ===========================================================================
console.log('\nWINDOW-HIT 3 — the receipt is the one open window the world can be reached through');
// ===========================================================================
{
  const passThrough = RULES.filter((r) => /#win-npc\.is-receipt\s*$/.test(r.sel));
  const pe = passThrough.flatMap((r) => declsOf(r.body)).find((d) => d.prop === 'pointer-events');
  ok(!!pe && pe.plain === 'none',
    'the receipt sheet is pointer-events:none, so a drag or a pinch that starts on it reaches the world');
  const btn = RULES.find((r) => /#win-npc\.is-receipt\b[^,]*button/.test(r.sel));
  const btnPe = btn && declsOf(btn.body).find((d) => d.prop === 'pointer-events');
  ok(!!btnPe && btnPe.plain === 'auto', '…and its own buttons still take their taps');

  // #hud > * hands every HUD child pointer-events:auto, so the receipt rule has to out-rank it.
  // Written as a class on the id it belongs to, this is (1,1,0) against (1,0,0). A bare
  // `.is-receipt` would lose, silently, and the sheet would go back to eating the world.
  const hudKids = RULES.find((r) => r.sel === '#hud > *');
  ok(!!hudKids && beats(specificity('#win-npc.is-receipt'), specificity('#hud > *')),
    '…and it out-specifies `#hud > * { pointer-events: auto }`, which is what makes it stick');

  // No OTHER window may do this: a shop, a bank and the tutorial's own look-talk dialog are
  // windows the player opened, and they are supposed to take the clicks that land on them.
  const others = [];
  for (const r of windowRules) {
    for (const d of declsOf(r.body)) {
      if (d.prop === 'pointer-events' && d.plain === 'none' && !/is-receipt/.test(r.sel)) others.push(r.sel);
    }
  }
  ok(others.length === 0, `no other window is pass-through${others.length ? `: ${others.join(', ')}` : ''}`);
}

{
  // The class is chosen at npcWin(), the ONE point every tenant fetches this window through, so a
  // pass-through sheet can never be inherited by the next tenant. That is the same shared-tenement
  // rule the materials follow, and here it decides whether a window can be clicked at all.
  const { api, nodes, created } = harness();
  nodes.__created = created;
  const w = nodes['win-npc'];
  api.renderQuestGiven({ id: 'tutMove', name: 'Paws Under You', text: 'Up you get.' }, () => {});
  ok(w.classList.contains('is-receipt'), 'renderQuestGiven wears the receipt class');
  ok(w.classList.contains('is-parchment') && w.classList.contains('is-scrollcut'),
    '…on top of the scroll cut, so it still unrolls and still reads as the tutorial paper');
  const gotIt = nodes.__created.find((n) => n.textContent === 'Got it');
  ok(!!gotIt && gotIt.focusedWith && gotIt.focusedWith.preventScroll === true,
    'the Got it button takes focus WITHOUT scrolling the sheet (a scrolled sheet parks its dowels on its own exits)');

  api.npcWin('scroll'); // what renderDialog asks for: Burrnip's look-talk dialog with quest business
  ok(!w.classList.contains('is-receipt') && w.classList.contains('is-scrollcut'),
    'the look-talk dialog is a scroll cut but NOT a receipt, so it takes its own taps');
  api.renderQuestGiven({ id: 'tutMove', name: 'Paws Under You', text: 'Up you get.' }, () => {});
  api.npcWin();
  ok(!w.classList.contains('is-receipt') && !w.classList.contains('is-parchment'),
    'a plain tenant (the shop, the bank, the mirror) clears it too');
  api.renderQuestGiven({ id: 'tutMove', name: 'Paws Under You', text: 'Up you get.' }, () => {});
  api.npcWin('board');
  ok(!w.classList.contains('is-receipt') && w.classList.contains('is-boardcut'), 'so does the noticeboard');
  api.renderQuestGiven({ id: 'tutMove', name: 'Paws Under You', text: 'Up you get.' }, () => {});
  api.npcWin('craft:tinker');
  ok(!w.classList.contains('is-receipt') && w.classList.contains('craft-win'), 'and so does a craft bench');
}

ok(/const w = npcWin\('receipt'\);/.test(UI.slice(UI.indexOf('export function renderQuestGiven'))),
  'renderQuestGiven is the only caller that asks for the receipt material');
{
  const dialog = UI.slice(UI.indexOf('export function renderDialog'), UI.indexOf('export function renderDialog') + 1200);
  ok(/npcWin\(quest \? 'scroll' : null\)/.test(dialog),
    'renderDialog (the look-talk beat) still asks for the plain scroll cut, so the talk beat is untouched');
}
{
  const unroll = RULES.find((r) => /#win-npc\.is-parchment\.is-scrollcut$/.test(r.sel) && /animation:/.test(r.body));
  ok(!!unroll && /paper-window-unroll/.test(unroll.body),
    'the open animation still rides the scroll cut, which the receipt wears: the unroll is not broken by the fix');
}

// ===========================================================================
console.log('\nWINDOW-HIT 4 — a short screen does not scroll a quest sheet under its own dowels');
// ===========================================================================
{
  const short = mediaBlocks('(max-height: 500px)');
  ok(short.length > 0, 'the stylesheet has a (max-height: 500px) block');
  const shortRules = [...short.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2].trim() }));
  const cap = shortRules.find((r) => /#win-npc\.is-parchment\.is-scrollcut$/.test(r.sel));
  const maxH = cap && declsOf(cap.body).find((d) => d.prop === 'max-height');
  ok(!!maxH, 'below 500px of height the quest sheet gets its own max-height');
  ok(!!maxH && /100%/.test(maxH.plain),
    '…measured as a percentage of #hud (fixed, inset 0) rather than vh, so an iOS toolbar cannot push its foot off screen');
  ok(!!maxH && beats(specificity('#win-npc.is-parchment.is-scrollcut'), specificity('.window')),
    '…and it out-ranks `.window`\'s 68vh cap');
  // …and only there: a tall screen keeps the 68vh/76vh cap exactly as it shipped.
  const unconditional = RULES.filter((r) => /#win-npc\.is-parchment\.is-scrollcut$/.test(r.sel)
    && declsOf(r.body).some((d) => d.prop === 'max-height') && !short.includes(r.body));
  ok(unconditional.length === 0, 'and nothing raises the cap on a tall screen');
}

console.log(failed ? `\nWINDOW-HIT FAIL (${failed})` : '\n✓ window hit-testing holds');
process.exit(failed ? 1 : 0);
