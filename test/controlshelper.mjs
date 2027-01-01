
import fs from 'node:fs';
import * as keybinds from '../public/js/keybinds.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const html = fs.readFileSync('public/index.html', 'utf8');
const hud = fs.readFileSync('public/js/hud.js', 'utf8');
const main = fs.readFileSync('public/js/main.js', 'utf8');
const uijs = fs.readFileSync('public/js/ui.js', 'utf8');

// ---------------------------------------------------------------------------
// CSS helpers. Only the DESKTOP scope matters here (#controls-hint is
// `display:none` on body.touch), so rules are read from the top-level stylesheet —
// anything nested inside an @media block or prefixed with `body.` is skipped.
// ---------------------------------------------------------------------------
function desktopRule(selector) {
  // Match `<selector> { ... }` where the selector stands ALONE — not `body.touch #x`,
  // not a descendant like `#controls-hint b`, and not a rule nested inside an @media
  // block (those have one unclosed brace in front of them, so brace-count tells them
  // apart from a top-level rule with no extra parsing).
  const re = new RegExp(`(^|[\\n{}])\\s*${selector.replace(/\./g, '\\.')}\\s*\\{([^{}]*)\\}`, 'g');
  let best = null;
  let m;
  while ((m = re.exec(html))) {
    const before = html.slice(0, m.index + m[1].length); // include the `}` the match consumed
    const opens = (before.match(/\{/g) || []).length;
    const closes = (before.match(/\}/g) || []).length;
    if (opens === closes) best = m[2];
  }
  return best;
}

const decl = (body, prop) => {
  if (!body) return null;
  const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(body);
  return m ? m[1].trim() : null;
};

// Evaluate a CSS length that may use px, vw, calc(), min(), max(). Enough for the
// bounded-width expression this card is required to carry.
function px(expr, vw) {
  if (expr == null) return null;
  const js = expr
    .replace(/calc\(/g, '(')
    .replace(/min\(/g, 'Math.min(')
    .replace(/max\(/g, 'Math.max(')
    .replace(/(-?[\d.]+)vw/g, (_, n) => `(${n} * ${vw} / 100)`)
    .replace(/(-?[\d.]+)px/g, '$1');
  try { return Function(`"use strict"; return (${js});`)(); } catch { return NaN; }
}

// ===========================================================================
// 1 · LAYOUT — the card can never reach the centred hotbar cluster
// ===========================================================================
console.log('CONTROLS HELPER 1 — the card is bounded clear of the centred hotbar cluster');
{
  const hint = desktopRule('#controls-hint');
  const hotbar = desktopRule('#hotbar');
  const abil = desktopRule('#ability-bar');
  const emote = desktopRule('#emote-btn');
  const slot = desktopRule('.hotslot');

  ok(!!hint && !!hotbar && !!abil && !!emote && !!slot, 'the desktop rules for the card and the hotbar cluster are all readable');

  // Derive the cluster from the SAME numbers the stylesheet ships, so the bound below
  // tracks the real bar instead of a copy of it frozen in this file.
  const slotW = px(decl(slot, 'width'), 1280);
  const slotH = px(decl(slot, 'height'), 1280);
  const gap = px(decl(hotbar, 'gap'), 1280);
  const pad = px(decl(hotbar, 'padding'), 1280);
  // renderHotbar(): 1 attack slot + 1 BLOCK slot + 3 consumable slots, inside a .panel (1px border
  // a side). The block slot joined the row this wave, which is what moved every number below —
  // they are re-derived from the shipped CSS here rather than re-typed, so the next slot moves them
  // again on its own. (On TOUCH the row is still four wide: the slot is display:none there, for the
  // 320x568 reason recorded on that rule and pinned in test/mobileparity.mjs §D2.)
  const panelBorder = 2 * Number(/border:\s*([\d.]+)px/.exec(desktopRule('.panel') || '')?.[1] ?? 1);
  const hotbarW = 5 * slotW + 4 * gap + 2 * pad + panelBorder;
  const emoteLeft = decl(emote, 'left');           // calc(50% + 116px)
  const emoteOff = Number(/([\d.]+)px/.exec(emoteLeft.split('+')[1] || '')?.[1] ?? NaN);
  const emoteW = px(decl(emote, 'width'), 1280);
  ok(hotbarW === 270, `the hotbar row measures ${hotbarW}px from the shipped slot/gap/padding values (was 218 at four slots)`);

  // Cluster half-extents about the viewport centre.
  const clusterLeftOfCentre = hotbarW / 2;              // 135
  const clusterRightOfCentre = emoteOff + emoteW;       // 143 + 46 = 189
  ok(clusterRightOfCentre === 189, `the emote button puts the cluster's right edge ${clusterRightOfCentre}px right of centre`);
  // The re-fit is the W11-E1 move one slot further out: the button is parked a HUD gap clear of the
  // row's half-width, so it cannot cover the last slot's corner the way it did at 116 (19x8px,
  // measured on the live client before the fix).
  ok(emoteOff === clusterLeftOfCentre + 8, `#emote-btn sits one 8px HUD gap clear of the row's half-width (${emoteOff} = ${clusterLeftOfCentre} + 8)`);

  const maxWidth = decl(hint, 'max-width');
  ok(!!maxWidth,
    'the card DECLARES a max-width — without one its width is content-driven (489px as shipped) '
    + 'and nothing in the stylesheet stops it reaching the centred bar');

  const right = px(decl(hint, 'right'), 1280) ?? 0;
  const bottom = px(decl(hint, 'bottom'), 1280);

  for (const [W, H] of [[1280, 800], [1024, 640], [900, 600]]) {
    const w = px(maxWidth, W);
    const cardLeft = Number.isFinite(w) ? W - right - w : -Infinity;
    const clusterRight = W / 2 + clusterRightOfCentre;
    ok(cardLeft >= clusterRight,
      `${W}x${H}: the card's leftmost possible edge (${Math.round(cardLeft)}) stays right of the `
      + `cluster's right edge (${Math.round(clusterRight)})`);
  }

  // The card must stay BOTTOM-anchored, on the HUD's shared corner inset. Lifting it clear
  // of the bar stack looks like a second, independent guarantee and is actually a new bug:
  // the top-right stack is measured at runtime (minimap.js layoutTopRight) and in the
  // Endless Depths a full affix strip pushes #minimap down to y 228..428 — a card at
  // bottom:150px overlaps it by 96px at 1024x640 (measured). The bottom corner is the one
  // region on screen that nothing else can be pushed into, so the card lives there and the
  // WIDTH bound above is what keeps it off the bar.
  ok(bottom === px(decl(hotbar, 'bottom'), 1280),
    `the card is bottom-anchored on the same ${bottom}px corner inset as the hotbar and chat — `
    + 'not floated up into the runtime-positioned top-right stack');
  ok(!/\btop\s*:/.test(hint), 'and it is not top-anchored (which would put it under the minimap stack)');

  // …and it must still not have wandered into the left column where chat lives.
  const chat = desktopRule('#chat-panel');
  const chatRight = px(decl(chat, 'left'), 1024) + px(decl(chat, 'width'), 1024);
  ok(1024 - right - px(maxWidth, 1024) >= chatRight,
    `1024px: the card clears the chat panel's right edge (${chatRight}px)`);
}

console.log('CONTROLS HELPER 1b — the card is a narrow column, not a banner');
{
  const card = html.slice(html.indexOf('<div id="controls-hint"'), html.indexOf('<div id="zone-banner">'));
  const copy = card.replace(/<!--[\s\S]*?-->/g, '').replace(/<button[\s\S]*?<\/button>/g, '');
  // MOBILE PARITY: the card now carries TWO blocks — .ch-keys (desktop) and .ch-touch (the
  // same reference in the vocabulary a phone has), swapped by body.touch. A block boundary is
  // as real a line break as a <br>, so split on both; without that the last keyboard line and
  // the first touch line read as one 76-char run and this assertion fires on a card that is
  // actually fine. The width budget below now covers BOTH copies, which is the point.
  const lines = copy.split(/<br\s*\/?>|<\/?div[^>]*>/i)
    .map((s) => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  ok(lines.length >= 6, `the copy is broken into ${lines.length} lines (was 4 run-on rows)`);
  ok(/class="ch-keys"/.test(card) && /class="ch-touch"/.test(card),
    'both vocabularies ship — a touch player had no controls reference at all before this');

  const longest = lines.reduce((a, b) => (b.length > a.length ? b : a), '');
  ok(longest.length <= 46, `the longest line is ${longest.length} chars — short enough to stay one line in the column ("${longest}")`);

  // The fixed term of the max-width is the card's shape budget. 489px was the banner.
  const cap = px(decl(desktopRule('#controls-hint'), 'max-width'), 100000); // huge vw ⇒ the fixed term wins
  ok(cap <= 320, `the card can never render wider than ${cap}px — a third narrower than the 489px banner`);
}

// ===========================================================================
// 2 · THE HOTKEY — a real, unused, rebindable binding
// ===========================================================================
console.log('CONTROLS HELPER 2 — the toggle has a hotkey, and the key is genuinely free');
{
  const code = keybinds.BIND.helper;
  ok(!!code, 'keybinds.js binds a `helper` action (so it is rebindable like every other control)');
  ok(keybinds.ACTIONS.some(([a]) => a === 'helper'), '…and it is listed in the Controls tab');

  if (code) {
    const clashes = Object.entries(keybinds.BIND).filter(([a, c]) => a !== 'helper' && c === code);
    ok(clashes.length === 0, `no other bound action claims ${code}` + (clashes.length ? ` (clash: ${clashes.map(([a]) => a).join(', ')})` : ''));
    ok(keybinds.hotbarActionFor(code) === null, `${code} is not one of the fixed hotbar digits`);

    // The hardcoded, NON-rebindable codes main.js compares directly (KeyP party invite,
    // KeyC follow-cam) plus the two keys handled before the keybind lookup.
    const hardcoded = new Set([...main.matchAll(/e\.code === '([A-Za-z0-9]+)'/g)].map((m) => m[1]));
    hardcoded.delete('Tab'); // panel-tab cycling, gated on ui.isPanelOpen()
    ok(!hardcoded.has(code), `${code} is not one of main.js's hardcoded keys (${[...hardcoded].join(', ')})`);
    ok(!['Enter', 'Escape'].includes(code), `${code} is not Enter/Escape (chat + menu, handled above the keybind lookup)`);

    // Discoverability: the card names its own key, and the key name renders as a glyph a
    // player can actually find on the keyboard.
    ok(keybinds.keyName(code) === '?', `keyName(${code}) reads as "?" rather than the raw code`);
  }
}

// ===========================================================================
// 3 · THE GUARD — the hotkey must not fire while a text field has focus
// ===========================================================================
console.log('CONTROLS HELPER 3 — the hotkey is guarded against typing, like every other bind');
{
  ok(/function typingInUI\(\)[\s\S]*?tagName === 'INPUT'[\s\S]*?tagName === 'TEXTAREA'/.test(main),
    'main.js still defines typingInUI() over INPUT/TEXTAREA focus');

  const handler = main.slice(main.indexOf("window.addEventListener('keydown'"));
  const guardAt = handler.indexOf('if (typingInUI()) return;');
  const branchAt = handler.indexOf("action === 'helper'");
  ok(guardAt > 0, 'the keydown handler still bails out early when a text field has focus');
  ok(branchAt > 0, 'the keydown handler has a `helper` branch');
  ok(guardAt > 0 && branchAt > guardAt,
    'the helper branch sits BELOW that guard — so `?` typed into the chat input types a "?" '
    + 'instead of flashing the card');

  // It must route through the rebindable table, not a raw e.code compare, or a rebind
  // in the Controls tab would silently do nothing.
  const branch = handler.slice(branchAt, handler.indexOf('} else', branchAt));
  ok(/toggleControlsHint\(\)/.test(branch), 'the branch calls hud.toggleControlsHint() — the shared code path');
}

// ===========================================================================
// 4 · THE STATE — one function behind the ✕, the hotkey and the checkbox
//
// hud.js reaches for `document`, `localStorage` and live DOM nodes at import time, so
// (as test/tiptouch.mjs does for the tip resolver) the visibility block is lifted OUT of
// the shipped source and run against stubs. That keeps the assertions honest about which
// code ships without pulling in a DOM library this repo does not depend on.
// ===========================================================================
console.log('CONTROLS HELPER 4 — ✕, hotkey and settings checkbox share one state');
{
  const START = '// ── controls-helper visibility';
  const END = '// ── end controls-helper visibility';
  const a = hud.indexOf(START); const b = hud.indexOf(END);
  ok(a >= 0 && b > a, 'hud.js carries a delimited controls-helper visibility block');

  const makeApi = () => {
    const src = hud.slice(a, b).replace(/\bexport /g, '');
    const store = new Map();
    const nodes = { 'controls-hint': { style: {} }, 'set-show-hints': { checked: null } };
    const localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
    const el = (id) => nodes[id] ?? null;
    const api = Function('localStorage', 'el', `${src}
      return { controlsHintOn, setControlsHint, toggleControlsHint, hideControlsHint, HINT_KEY, SHOW_KEY };`)(localStorage, el);
    return { api, store, nodes, localStorage, el };
  };

  if (a >= 0 && b > a) {
    let ctx;
    try { ctx = makeApi(); } catch (e) { ok(false, `the block runs standalone (${e.message})`); }
    if (ctx) {
      const { api, store, nodes } = ctx;
      ok(api.HINT_KEY === 'sqwHideControlsHint',
        'the pref keeps its existing localStorage key — players who already dismissed the card stay dismissed');

      ok(api.controlsHintOn() === false, 'a brand-new client (empty storage) starts with the card HIDDEN — it is reference, not onboarding');
      ok(api.SHOW_KEY === 'sqwShowControlsHint', 'the opt-in lives under its own key, so the existing dismissal key keeps its meaning');
      // …and turning it on from that clean state actually works: the two keys can never disagree
      // because setControlsHint writes BOTH on every call.
      api.setControlsHint(true);
      ok(api.controlsHintOn() === true, '…and the ? key / the checkbox can still turn it on from clean storage');
      ok(store.get('sqwShowControlsHint') === '1' && store.has('sqwHideControlsHint') === false,
        '…writing both keys, so a half-written pref can never leave the state ambiguous');
      api.setControlsHint(false);

      // The ✕ path.
      api.hideControlsHint();
      ok(api.controlsHintOn() === false, 'the ✕ path turns it off');
      ok(nodes['controls-hint'].style.display === 'none', '…and actually hides the element');
      ok(store.get('sqwHideControlsHint') === '1', '…and writes the pref');
      ok(nodes['set-show-hints'].checked === false,
        '…and pushes the new state into the settings checkbox, so an open Esc menu cannot go stale');

      // Reload with the same storage: still hidden.
      const src2 = hud.slice(a, b).replace(/\bexport /g, '');
      const node2 = { style: {} };
      const api2 = Function('localStorage', 'el', `${src2}
        return { controlsHintOn, setControlsHint, toggleControlsHint };`)(
        { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
        () => node2);
      ok(api2.controlsHintOn() === false, 'the choice survives a reload');

      // The hotkey path, on the SAME state.
      ok(api2.toggleControlsHint() === true, 'the hotkey toggles it back ON from the reloaded (off) state');
      ok(store.has('sqwHideControlsHint') === false, '…and clears the pref, so the next reload shows it');
      ok(api2.toggleControlsHint() === false, 'the hotkey toggles it off again — it is a toggle, not a one-way switch');

      // The settings path, on the SAME state.
      ok(api.setControlsHint(true) === true, 'the settings checkbox drives the same setter');
      ok(api.controlsHintOn() === true, '…and the three paths read one state');
    }

    // Structural: every entry point is defined in terms of the one setter. A future
    // hand-rolled `el(...).style.display = 'none'` somewhere else is what this catches.
    const block = hud.slice(a, b);
    for (const fn of ['hideControlsHint', 'toggleControlsHint']) {
      const body = new RegExp(`function ${fn}\\([^)]*\\)\\s*\\{([^}]*)\\}`).exec(block)?.[1] ?? '';
      ok(/setControlsHint\(/.test(body), `${fn}() delegates to setControlsHint() rather than touching the DOM itself`);
    }
    const outside = hud.slice(0, a) + hud.slice(b);
    ok(!/controls-hint'\)\.style\.display/.test(outside),
      'nothing outside the block pokes #controls-hint\'s display directly');
    ok(/el\('hint-x'\)\.addEventListener\('click', hideControlsHint\)/.test(hud),
      'the card\'s own ✕ goes through the shared setter too');
    ok(/^setControlsHint\(controlsHintOn\(\)\);/m.test(hud),
      'the stored pref is applied at boot through the same setter (not a bare display= at import time)');
  }
}

// ===========================================================================
// 5 · THE SETTINGS ROW — a real checkbox, matching the tab's existing pattern
// ===========================================================================
console.log('CONTROLS HELPER 5 — the Esc menu offers a two-way toggle, wired to the same state');
{
  const tab = uijs.slice(uijs.indexOf('function renderSettingsTab'), uijs.indexOf('function renderInstallRow'));
  ok(/<label class="set-check"><input type="checkbox" id="set-show-hints"/.test(tab),
    'Settings renders #set-show-hints as a .set-check checkbox — the same shape as Mute / Ambient / Cheek cargo');
  ok(/id="set-show-hints" \$\{ctx\.hints\.enabled\(\) \? 'checked' : ''\}/.test(tab),
    '…its checked state is read from the live pref on every render');
  ok(/#set-show-hints'\)\.addEventListener\('change'/.test(tab),
    '…and it listens on `change` (a checkbox), not `click` (the old one-way button)');
  ok(/ctx\.hints\.set\(/.test(tab), '…routing through ctx.hints.set — the shared setter');
  ok(!/menu-btn ghost" id="set-show-hints"/.test(tab), 'the old one-way "Show controls hints" button is gone');

  const hints = main.slice(main.indexOf('  hints: {'), main.indexOf('  account: {'));
  ok(/enabled:/.test(hints) && /set:/.test(hints),
    'main.js\'s ctx.hints exposes both a reader and a setter (it used to expose only show())');
}

// ===========================================================================
// 6 · DISCOVERABILITY — the card names the key that hides it
// ===========================================================================
console.log('CONTROLS HELPER 6 — the card tells you how to dismiss it');
{
  const card = html.slice(html.indexOf('<div id="controls-hint"'), html.indexOf('<div id="zone-banner">'));
  ok(/<b>\?<\/b>/.test(card), 'the card lists the ? key in its own copy');
  ok(/hide this|hide these|show\/hide/i.test(card), '…and says what it does');
}

console.log(failed ? `\n${failed} FAILED` : '\nOK — controls helper');
process.exit(failed ? 1 : 0);
