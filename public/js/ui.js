// All DOM UI: windows (inventory, quests, professions, ranks, NPC, trade),
// hotbar, tooltips, toasts, quest tracker, customizer. main.js provides `ctx`
// with net send + game state accessors.

import { BASES, isLarderMaterial, RARITIES, AFFIXES, itemStats, itemName, itemPrice, gearCapNotes } from '/shared/items.js';
import { SETS, SET_SLOTS, setOf } from '/shared/sets.js';
import { hotbarSlots, HOTBAR_CONSUMABLES } from '/shared/hotbar.js'; // one hotbar rule, shared with the Hollow's Empty your cheeks
import { ICONS, iconHtml } from '/shared/itemicon.js';
import { buildLookPicker } from './lookpicker.js';
import { createStage } from './lookstage.js';
import { EYE_STYLES } from '/shared/facegeom.js';
import * as keybinds from './keybinds.js';
import { escapeHtml } from './escape.js';
import { countNoun, pluralNoun } from './plural.js';
import { jobFacts } from './questguide.js'; // where a job is and what it pays, for the noticeboard
import { goalLine, MAT_FROM } from './goalwords.js'; // what a quest's number counts: "Field Mouse 0/2"
import * as install from './install.js'; // X-4: the quiet "Add to home screen" settings row
// state.js is a LEAF (it imports only /shared/), so this opens no cycle — and it has to be an
// import rather than another `ctx` field: `ctx.state` is charState, and the tracker's ready state
// needs the ENTITY registry (store.npcs) to turn a giver key into a name. See giverName below.
import { store } from './state.js';
// SAVE THIS SQWIRL: the claim form's password gate is the CREATOR's gate. loginflow.js is the
// DOM-free module that owns both the number and the wording (test/loginflow.mjs pins them), so the
// window quotes passwordError() rather than restating an 8 that could drift out of step with the
// title screen. It is a leaf (it imports nothing), so this opens no cycle.
import { passwordError } from './loginflow.js';
// THE HOLLOW (lane H): the window's copy, pins and header rule. A leaf (it imports nothing), so no cycle.
import { SHOP_COPY, sellPriceWith, sellable, keepPick, pickActions, tilePrice } from './shop.js';
import { HOLLOW_COPY, hollowHeader, hollowSubtitle, emptyLabel, usedSlots, loadPins, savePins, slotsToEmpty, hollowMove } from './hollow.js';
// CRAFT UI: the one source for the three craft accent hexes. Importing it here rather than
// restating the values keeps the Larder's dots, the harvest ring (actors.js) and the
// stylesheet's --craft-* tokens on the same colour. It is a leaf (it imports nothing) and
// touches no DOM at import time, so this opens no cycle and stays node-test safe.
import { CRAFT_ACCENT, applyCraftAccents } from './craftpalette.js';
// TOASTS CLEAR THE PLAYER: the stack's dock is decided in hudlayout.js (toastDock), which imports
// nothing and touches no DOM at import time, so this opens no cycle and stays node-test safe.
import { CRAFT_SCENE } from './craftart.js';
import { toastDock, TOAST_FLOOR, TOAST_AVOID, ALL_SURFACES } from './hudlayout.js';

// The stylesheet declares no --craft-* values of its own; they are set here, at boot, from
// CRAFT_ACCENT. A guarded no-op under node, where there is no document to style.
applyCraftAccents();

const el = (id) => document.getElementById(id);

// SEC-XSS: iconHtml()'s <img> used to carry an inline `onerror=` to swap a missing custom-item PNG
// for its emoji fallback. Inline event handlers are dead under the hardened CSP (script-src no
// longer allows 'unsafe-inline', and a nonce can't whitelist an attribute handler), so the fallback
// is wired here instead as ONE delegated listener. `error` doesn't bubble — hence capture phase.
// data-fb is server-sanitized (non-ASCII code points only) or a built-in ICONS entry, so assigning
// it as markup is the same trust level as before.
if (typeof document !== 'undefined') {
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t.tagName === 'IMG' && t.classList.contains('item-icon-img') && t.dataset.fb) {
      t.outerHTML = t.dataset.fb;
    }
  }, true);
}

export { ICONS }; // re-exported for any external importer (the table now lives in shared/itemicon.js)

let ctx = null;
let selectedSlot = -1;
let tradeSelection = new Set();
let sellSel = new Set();      // slots checked for multi-sell (near a vendor)
let showBuyback = false;       // buy-back list panel toggle in the pack

// DOUBLE-CLICK TO EQUIP (owner, playing the prologue: "Double click item to equip"). It is the
// gesture every inventory in the genre answers to, and beat 5 of the tutorial is the one place a
// player is TOLD to wear something, so the beat and the reflex should agree.
//
// WHY A TAP COUNTER RATHER THAN A `dblclick` LISTENER, and this is the whole reason there is any
// state here: `dblclick` is a mouse event. A phone does not send one (the browser spends the
// second tap on zoom), so a `dblclick` binding would have shipped the gesture to half the players
// and called it done. Counting two activations of the SAME slot inside one window catches a real
// double-click and a double-tap with one rule, because both arrive as two `click`s.
//
// It is NOT a second equip path. The second tap calls `equipSlot`, the same function the Equip
// button calls, so the wire frame, the selection reset and the refusal for a non-equippable item
// are the button's and there is exactly one of each.
const DOUBLE_TAP_MS = 400;
const EQUIP_SLOTS = ['weapon', 'head', 'body', 'charm'];
let lastTapSlot = -1;
let lastTapAt = 0;

// The one equip path. Returns false when the slot holds nothing wearable, which is what lets the
// double-tap fall through to a plain select for a berry or a pile of fibre.
function equipSlot(i) {
  const item = ctx.state.inv[i];
  if (!item || !EQUIP_SLOTS.includes(BASES[item.b]?.slot)) return false;
  ctx.send({ t: 'equip', i });
  selectedSlot = -1;
  return true;
}

export function initUI(c) {
  ctx = c;
  for (const id of ['win-inventory', 'win-quests', 'win-profs', 'win-ranks', 'win-npc', 'win-trade', 'win-specs', 'win-bestiary']) {
    el(id).addEventListener('mouseleave', hideTip);
  }
  // Unified panel: rail entries switch tabs; the frame ✕ closes the panel.
  for (const b of el('char-rail').querySelectorAll('.char-tab')) {
    b.addEventListener('click', () => openPanelTab(b.dataset.tab, TAB_RENDER[b.dataset.tab]));
  }
  el('char-close').addEventListener('click', closePanel);
  document.addEventListener('mousemove', (e) => {
    tipPointer = { x: e.clientX, y: e.clientY }; // remembered even while no card is up: see placeTipFor
    if (el('item-tip').style.display === 'block') placeTipAtPointer();
  });
  // Tap-to-inspect's dismiss half (see bindItemTip). A tap on ANOTHER inspectable is left
  // alone — that element's own handler re-anchors the card — so this only ever closes a
  // card the player has finished with. Bubble phase, passive, and it never preventDefaults:
  // whatever was tapped keeps working exactly as it did.
  document.addEventListener('touchstart', (e) => {
    if (el('item-tip').style.display !== 'block') return;
    if (e.target?.closest?.('[data-tiptap]')) return;
    hideTip();
  }, { passive: true });
}

// A TOAST ARRIVES HELD and is shown by layoutToasts below, which is where the stack is docked clear
// of your own squirrel (hudlayout.js toastDock). Held means out of the stack's flow, invisible and
// not animating (index.html `.toast-held`), but still measurable, so the dock can ask whether it
// fits before it is shown. Nearly always it is shown on the spot, in this same call.
//
// WHEN THERE IS NO ROOM (a level-up at the dummy fires three at once, and a landscape phone has room
// for one toast clear of the squirrel, not four) it waits, and its 3.6 s starts when it is SHOWN. A
// queue that only ever drained at 3.6 s a toast fell a long way behind the game, though: measured on
// an 844x390 phone, "Quest accepted: Bonk the Dummy" came up after the dummy was bonked and "⭐ Level
// 2!" six seconds after the level. So a toast with another WAITING behind it gives way early, once it
// has been up TOAST_MIN_MS, with a short fade (`.toast-out`); with nothing waiting it keeps its full
// time, so nothing changes for a toast that never had company. The cap of five counts the held ones
// too, so a burst still drops its oldest exactly as it always did.
export const TOAST_MS = 3600;      // a toast's life once shown (index.html toastfade is 3.5 s)
export const TOAST_MIN_MS = 2000;  // how long a toast is up, at least, before one waiting behind it may take its place
const TOAST_OUT_MS = 250;          // index.html toastout
const toastLife = new WeakMap();   // toast -> { at: when it was shown, timer }
export function toast(msg, cls = '') {
  const div = document.createElement('div');
  div.className = cls ? `toast ${cls} toast-held` : 'toast toast-held';
  div.textContent = msg;
  el('toasts').appendChild(div);
  while (el('toasts').children.length > 5) el('toasts').firstChild.remove();
  layoutToasts(true);
}
function showToast(t) {
  t.classList.remove('toast-held');
  toastLife.set(t, { at: performance.now(), timer: setTimeout(() => { t.remove(); layoutToasts(true); }, TOAST_MS) });
}
function retireToast(t) {
  const life = toastLife.get(t);
  if (life) clearTimeout(life.timer);
  t.classList.add('toast-out');
  setTimeout(() => { t.remove(); layoutToasts(true); }, TOAST_OUT_MS);
}

// ── THE TOAST STACK'S DOCK ───────────────────────────────────────────────────
// Measuring and assignment only; the decision is hudlayout.js toastDock. Runs on every toast in and
// out, and from main.js's frame loop while any toast is up, because the squirrel's box moves with
// the zoom (store.meScreen, measured there). The frame-loop call is cheap when nothing moved: it
// re-decides only when the toasts, the squirrel's box, the coach card's top or the viewport changed,
// or every TOAST_REFRESH_MS anyway, which is what catches a surface that moved on its own (a chat
// panel lifting). It writes only what changed.
const TOAST_REFRESH_MS = 250;
let toastMode = null;  // the rung the stack is on, so a tie keeps it there (toastDock `prev`)
let toastKey = '';     // the inputs last decided on
let toastAt = 0;       // when
let toastOut = '';     // the box last written
// A box with no size is not on screen (display:none, here or above). Deliberately NOT the
// `offsetParent` test the docked passes use: #tutorial-tip is position:fixed, whose offsetParent is
// always null, and the LEVEL UP banner has to count while it is dark (its slot is reserved).
const rectOrNull = (n) => {
  if (!n) return null;
  const r = n.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
};
export function layoutToasts(force = false) {
  const box = typeof document !== 'undefined' ? el('toasts') : null;
  if (!box) return;
  const kids = box.children;
  if (!kids.length) {
    if (toastMode !== null) { toastMode = null; toastKey = ''; }
    return;
  }
  const vw = window.innerWidth, vh = window.innerHeight;
  const me = store.meScreen;
  const coachTop = parseFloat(document.body.style.getPropertyValue('--coach-top')) || 0;
  const home = Math.max(TOAST_FLOOR, coachTop);
  const now = performance.now();
  const key = `${kids.length}/${vw}x${vh}/${home}/${me ? `${me.left | 0},${me.top | 0},${me.right | 0},${me.bottom | 0}` : '-'}`;
  if (!force && key === toastKey && now - toastAt < TOAST_REFRESH_MS) return;
  toastKey = key; toastAt = now;
  const items = [];
  let shown = 0;
  for (const t of kids) {
    items.push({ w: t.offsetWidth, h: t.offsetHeight });
    if (!t.classList.contains('toast-held')) shown = items.length; // shown ones are always the oldest
  }
  const obstacles = [...ALL_SURFACES, ...TOAST_AVOID].map((id) => rectOrNull(el(id))).filter(Boolean);
  const d = toastDock({ vw, vh, items, shown, home, player: me, obstacles, prev: toastMode });
  toastMode = d.mode;
  // The band stays full width (index.html) and is SHIFTED, never narrowed: a toast is never squeezed
  // into a box cut to the last measurement, so what was measured is what is drawn.
  const out = `${d.bottom}/${d.dx}/${d.align}/${d.mode}`;
  if (out !== toastOut) {
    toastOut = out;
    box.style.bottom = `${d.bottom}px`;
    box.style.transform = d.dx ? `translateX(${d.dx}px)` : '';
    box.dataset.dock = d.mode;
    box.dataset.align = d.align;
  }
  for (let i = 0; i < d.count && i < kids.length; i++) if (kids[i].classList.contains('toast-held')) showToast(kids[i]);
  // Someone is waiting: the oldest toast still up gives way once it has had TOAST_MIN_MS, and if it
  // has not had it yet, the pass comes back at that moment. (The frame loop's refresh would catch it
  // within TOAST_REFRESH_MS; the timer makes it on time, and covers the screens where the frame loop
  // does not call this.) One at a time: a toast already fading out is the room on its way.
  if (d.count < kids.length && !box.querySelector('.toast-out')) {
    const oldest = [...kids].find((t) => !t.classList.contains('toast-held'));
    const life = oldest && toastLife.get(oldest);
    if (life) {
      const left = TOAST_MIN_MS - (now - life.at);
      if (left <= 0) retireToast(oldest);
      else if (!life.recheck) life.recheck = setTimeout(() => { life.recheck = 0; layoutToasts(true); }, left + 16);
    }
  }
}

export function setBlockHtml(item, equip) {
  const setId = item ? setOf(item.b) : null;
  const def = setId ? SETS[setId] : null;
  if (!def) return '';
  const total = SET_SLOTS.length;
  // Count DISTINCT base ids, exactly as setBonuses does, so an override that moved a piece into a
  // second slot can never make one item count twice.
  const worn = new Set();
  for (const slot of SET_SLOTS) {
    const b = equip?.[slot]?.b;
    if (b && setOf(b) === setId) worn.add(b);
  }
  const count = worn.size;
  let html = `<div class="setblk"><div class="sname">${escapeHtml(def.name)}`
    + ` <span class="scount">${escapeHtml(count)}/${escapeHtml(total)}</span></div>`;
  for (const slot of SET_SLOTS) {
    const b = def.pieces[slot];
    if (!b) continue;
    html += `<div class="spiece${worn.has(b) ? ' is-on' : ''}">${escapeHtml(BASES[b]?.name || b)}</div>`;
  }
  // Two lines, always both shown: 2/4 grants the set's first signature affix, 4/4 adds the second
  // (no 3-piece step — plan §3.1). The one you have earned is lit; the one ahead of you is dim,
  // which is the whole point of showing it.
  def.bonus.forEach((key, i) => {
    const a = AFFIXES[key];
    if (!a) return;
    const need = (i + 1) * 2;
    html += `<div class="sbon${count >= need ? ' is-on' : ''}">`
      + `<span class="sreq">${escapeHtml(need)}/${escapeHtml(total)}</span> ${escapeHtml(a.fmt(a.perTier * def.tier))}</div>`;
  });
  return `${html}</div>`;
}

// BGS-2 — one progress row per set the player owns ANY piece of, for the character panel, so a
// player can check a chase without hovering four items.
//
// WHAT IS COUNTED, AND THE ONE THING THAT IS NOT. `worn` comes off the four equipped slots and
// `held` off those plus the pack. The BANK STASH is deliberately absent: it is not in client
// state at all — it arrives only inside the bank window's own message (renderBank) and is never
// cached — so counting it would mean caching a snapshot from the bank render path, which is
// outside this brief's files. The row says "found", not "owned", for exactly that reason.
export function setProgress(equip, inv) {
  const held = new Map(); // setId → Set of base ids anywhere
  const worn = new Map(); // setId → Set of base ids equipped
  const note = (map, b) => {
    const setId = b ? setOf(b) : null;
    if (!setId) return;
    if (!map.has(setId)) map.set(setId, new Set());
    map.get(setId).add(b);
  };
  for (const slot of SET_SLOTS) {
    const b = equip?.[slot]?.b;
    note(worn, b);
    note(held, b);
  }
  for (const it of inv || []) note(held, it?.b);
  const rows = [];
  for (const [setId, bases] of held) {
    const def = SETS[setId];
    if (!def) continue;
    const w = worn.get(setId)?.size || 0;
    const bonuses = def.bonus.map((key, i) => {
      const a = AFFIXES[key];
      return a ? { need: (i + 1) * 2, active: w >= (i + 1) * 2, label: a.fmt(a.perTier * def.tier) } : null;
    }).filter(Boolean);
    rows.push({ setId, name: def.name, tier: def.tier, worn: w, held: bases.size, total: SET_SLOTS.length, bonuses });
  }
  // Deepest set first: that is the one a player is chasing.
  rows.sort((a, b) => b.tier - a.tier || a.name.localeCompare(b.name));
  return rows;
}

const larderSellPrice = (item) => Math.max(1, Math.round(itemPrice({ b: item.b, q: 1 }) * 0.25)) * (item.q || 1);
function showTip(item, extra = '') {
  const tip = el('item-tip');
  const stats = itemStats(item);
  if (!stats) return;
  const r = RARITIES[item.r || 0];
  const base = BASES[item.b];
  // SEC-XSS: itemName() resolves through BASES, which the item editor merges author-authored custom
  // defs into — escape it (and every other interpolated string) before it reaches tip.innerHTML.
  let html = `<div class="tname" style="color:${r.color}">${escapeHtml(itemName(item))}</div>`;
  const slotNames = { weapon: 'Weapon', head: 'Head', body: 'Body', charm: 'Tail Charm', consumable: 'Consumable', material: 'Material' };
  html += `<div style="color:#8a7aa8;font-size:11px">${r.name !== 'Common' && base.slot !== 'consumable' && base.slot !== 'material' ? r.name + ' ' : ''}${slotNames[base.slot] || base.slot}</div>`;
  if (stats.dmgMin) {
    html += `<div><b>${stats.dmgMin} – ${stats.dmgMax}</b> Damage · Speed ${stats.swingSecs.toFixed(2)}s</div>`;
    html += `<div style="color:#c8b888">(${stats.dps.toFixed(1)} damage per second)</div>`;
  }
  if (stats.armor) html += `<div>🛡 <b>${stats.armor}</b> Armor</div>`;
  if (stats.hp) html += `<div>❤ +${stats.hp} HP</div>`;
  for (const a of stats.affixes) html += `<div class="aff">${escapeHtml(a.label)}</div>`;
  // GEAR_TOTAL_CAPS: when wearing this would run a capped total past its cap, say so on the item.
  for (const note of gearCapNotes(item, ctx?.state?.equip)) html += `<div class="aff" style="color:#c9b083">${escapeHtml(note)}</div>`;
  html += setBlockHtml(item, ctx?.state?.equip);
  // WP-5F: situational weapon niche. `wbase.vs` (shared/items.js — the map and its damage
  // multiplier are server-owned) flags a damage-category / enemy-type this weapon is extra
  // good against; surface it as one flavor line so an old weapon keeps a reason to exist.
  // The labels below are display-only; the actual bonus is applied server-side in damageEnemy.
  if (base.vs && typeof base.vs === 'object') {
    const VS_NICHE = {
      slam: 'Splinters shells', shell: 'Splinters shells', shells: 'Splinters shells', dungbeetle: 'Splinters shells',
      aoe: 'Scatters swarms', swarm: 'Scatters swarms', spiderling: 'Scatters swarms', broodspider: 'Scatters swarms',
      ranged: 'Picks fliers from the air', flying: 'Picks fliers from the air', bat: 'Picks fliers from the air',
      melee: 'Bites deep up close', armor: 'Punches through armor', warden: 'Punches through armor',
    };
    const niches = [...new Set(Object.keys(base.vs).map((k) => VS_NICHE[k] || `Bonus vs ${k}`))];
    if (niches.length) html += `<div class="aff">🎯 ${escapeHtml(niches.join(' · '))}</div>`;
  }
  // compare against what's currently equipped in the same slot
  const equipped = ctx?.state?.equip?.[stats.slot];
  if (equipped && !(equipped.b === item.b && equipped.s === item.s && equipped.r === item.r)) {
    const es = itemStats(equipped);
    if (es?.dmgMin) html += `<div style="color:#7a7290;font-size:11px;margin-top:3px">Equipped: ${es.dmgMin}–${es.dmgMax} dmg (${es.dps.toFixed(1)} DPS)</div>`;
    else if (es?.armor || es?.hp) html += `<div style="color:#7a7290;font-size:11px;margin-top:3px">Equipped: ${es.armor || 0} Armor, +${es.hp || 0} HP</div>`;
  }
  if (base.heal) html += `<div class="use">Restores ${base.heal} HP</div>`;
  if (base.hot) html += `<div class="use">Restores ${base.hot} HP over ${base.hotSecs}s</div>`;
  if (base.fullHeal) html += `<div class="use">Fully restores HP (${base.cooldown}s cooldown)</div>`;
  if (base.buff === 'regen') html += `<div class="use">+25% regen for ${base.buffSecs}s</div>`;
  if (base.buff === 'light') html += `<div class="use">Carries a warm light for ${Math.round(base.buffSecs / 60)} min</div>`;
  if (base.buff === 'dmg') html += `<div class="use">+10% damage for ${base.buffSecs}s, then a little sting</div>`;
  if (base.slot === 'material') html += `<div class="use">Crafting material</div>`;
  const sells = item.larder ? larderSellPrice(item) : sellPrice(item);
  if (sellable(item)) html += `<div style="color:#8a7a58">Sells for ${sells} 🌰</div>`;
  if (extra) html += `<div class="use">${escapeHtml(extra)}</div>`;
  tip.innerHTML = html;
  tip.style.display = 'block';
}
function hideTip() {
  clearTimeout(tipTapTimer);
  el('item-tip').style.display = 'none';
}

// ---------------------------------------------------------------------------
// TAP TO INSPECT (mobile parity — the audit's #1 gap)
//
// Item tooltips were `mouseenter`-only, so a phone player could not read an item's stats
// ANYWHERE: not in the bag, the bank, a shop, the trade window or the hotbar. Every equip,
// buy and sell decision was blind. (Worse than absent, actually: a tap does emit compat
// mouse events on most mobile browsers, so the card sometimes appeared — at whatever
// position the last `mousemove` left it, with no `mouseleave` ever coming to take it down.)
//
// ONE pattern, applied at every item surface, copied from the one tap tooltip in the client
// that already works: the minimap's player-marker card (minimap.js). Its three properties are
// what make it usable, and all three are reproduced here:
//   1. anchored to the ELEMENT, not the finger — a fingertip covers the very slot you tapped;
//   2. an auto-hide timer, because there is no `mouseleave` on a touchscreen;
//   3. a tap-away dismiss, so it never sticks.
// It deliberately does NOT preventDefault: the slot's own click (equip / select / withdraw /
// buy) must still land. Inspecting and acting are the same tap — you see the stats AND get
// the action row, which is strictly better than desktop's hover-then-click.
//
// Every inspectable carries data-tiptap so the tap-away listener can tell "tapped another
// item" (that element re-anchors the card itself) from "tapped away" (hide it).
// ---------------------------------------------------------------------------
const TIP_TOUCH_MS = 5000; // reading stats takes longer than reading the minimap's one-line name card
let tipTapTimer = 0;

let tipPointer = null;
function placeTipAtPointer() {
  const tip = el('item-tip');
  tip.style.left = Math.min(window.innerWidth - 260, tipPointer.x + 14) + 'px';
  tip.style.top = Math.min(window.innerHeight - 160, tipPointer.y + 10) + 'px';
}
function placeTipFor(elm) {
  const r = elm.getBoundingClientRect();
  const on = tipPointer && tipPointer.x >= r.left - 2 && tipPointer.x <= r.right + 2 && tipPointer.y >= r.top - 2 && tipPointer.y <= r.bottom + 2;
  if (on) placeTipAtPointer(); else anchorTipTo(r);
}

// Park the card beside `rect` and inside the viewport. Prefers the right of the slot, flips
// left when that would overflow, and clamps vertically — the same reasoning minimap.js's
// showMarkerTip uses, but measured off an element box rather than a pointer position.
function anchorTipTo(rect) {
  const tip = el('item-tip');
  const w = tip.offsetWidth || 240;
  const h = tip.offsetHeight || 160;
  let left = rect.right + 10;
  if (left + w > window.innerWidth - 8) left = rect.left - w - 10;
  if (left < 8) left = Math.max(8, Math.min(window.innerWidth - w - 8, rect.left));
  tip.style.left = Math.round(left) + 'px';
  tip.style.top = Math.round(Math.max(8, Math.min(window.innerHeight - h - 8, rect.top - 6))) + 'px';
}

// Bind BOTH tooltip paths to one element. `getItem` is a function so a re-rendered slot
// never shows a stale item, and so callers that only have the item at bind time can pass
// `() => item` without ceremony.
export function bindItemTip(elm, getItem, extraTip = '') {
  elm.dataset.tiptap = '1';
  elm.addEventListener('mouseenter', () => { const it = getItem(); if (it) { showTip(it, extraTip); placeTipFor(elm); } });
  elm.addEventListener('mouseleave', hideTip);
  elm.addEventListener('touchstart', () => {
    const it = getItem();
    if (!it) return;
    showTip(it, extraTip);
    anchorTipTo(elm.getBoundingClientRect());
    clearTimeout(tipTapTimer);
    tipTapTimer = setTimeout(hideTip, TIP_TOUCH_MS);
  }, { passive: true });
}

// The same pattern for surfaces whose tooltip is plain TEXT rather than an item — the ability
// row's "Lv 6+ · 8s cooldown · costs 12 stamina" line, which shipped as a `title` attribute and
// is therefore invisible on a phone (there is no hover to reveal it). Keeps the `title` for
// desktop mouse users; adds the tap path on top.
export function bindTextTip(elm, getText) {
  elm.dataset.tiptap = '1';
  elm.addEventListener('touchstart', () => {
    const text = getText();
    if (!text) return;
    const tip = el('item-tip');
    tip.innerHTML = `<div class="use">${escapeHtml(text)}</div>`;
    tip.style.display = 'block';
    anchorTipTo(elm.getBoundingClientRect());
    clearTimeout(tipTapTimer);
    tipTapTimer = setTimeout(hideTip, TIP_TOUCH_MS);
  }, { passive: true });
}

function slotDiv(item, onclick, extraTip = '') {
  const div = document.createElement('div');
  div.className = 'inv-slot';
  if (item) {
    div.innerHTML = iconHtml(item); // WP-3: emoji/SVG for built-ins, served <img> for a custom PNG (emoji fallback)
    div.style.borderColor = RARITIES[item.r || 0].color + '88';
    if ((item.q || 1) > 1) {
      const q = document.createElement('span');
      q.className = 'qty';
      q.textContent = item.q;
      div.appendChild(q);
    }
    bindItemTip(div, () => item, extraTip);
  }
  if (onclick) div.addEventListener('click', onclick);
  return div;
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------
// win-npc / win-trade are STANDALONE contextual dialogs (mutually exclusive with the
// panel). Every other menu is a tab hosted inside #char-panel — see PANEL_TABS.
// SAVE THIS SQWIRL: win-claim joins them, and being in this list is what buys it three behaviours
// it must not have to re-implement — Escape closes it (main.js routes Escape to closeAll),
// anyWindowOpen() counts it so the squirrel does not walk while a password is being typed, and
// opening a shop or a trade puts it away instead of leaving a form floating over a counter.
const CONTEXT_WINDOWS = ['win-npc', 'win-trade', 'win-claim'];

// ---------------------------------------------------------------------------
// Unified Character Panel — one framed window, a tab per player menu.
// The eight win-* divs are re-hosted inside #char-body (index.html) with IDs
// unchanged; openPanelTab drives their inline display so exactly one is
// display:block at a time. That single invariant keeps anyWindowOpen() honest
// AND keeps net.js's live-refresh hooks (guarded by win-X.style.display==='block')
// working with ZERO changes — the whole low-risk premise of the re-host.
// ---------------------------------------------------------------------------
const PANEL_TABS = ['win-inventory', 'win-larder', 'win-specs', 'win-quests', 'win-profs', 'win-bestiary', 'win-ranks', 'win-worldmap', 'win-menu'];
// Bestiary & Leaderboard have no local content until a server response arrives, so a
// bare open renders a placeholder and (WP-2A) fires an onOpen fetch — unlike the other
// six their toggleWindow() path is idempotent-open (never toggle-close), because the
// ONLY caller is the fetch response (showRanks/showBestiary); the hotkey close is
// handled in main.js. See TAB_ONOPEN.
const FETCH_TABS = new Set(['win-ranks', 'win-bestiary']);

// Per-tab default render (used by rail clicks / arrow-cycle / ☰ last-tab). renderRanks
// and renderBestiary take server data but default to an empty placeholder with no args.
const TAB_RENDER = {
  'win-inventory': renderInventory,
  'win-larder': renderLarder,
  'win-specs': renderSpecs,
  'win-quests': renderQuests,
  'win-profs': renderProfs,
  // Fetch tabs render a "Fetching…" placeholder on cold open; the server response re-renders
  // the real data (net.js → showRanks/showBestiary → toggleWindow → openPanelTab).
  'win-bestiary': () => renderFetching('win-bestiary', 'BESTIARY', 'Opening the bestiary…'),
  'win-ranks': () => renderFetching('win-ranks', 'TOP SQWIRLS', 'Fetching the leaderboard…'),
  'win-worldmap': () => {},   // registered by worldmap.init() → registerTabRender
  'win-menu': renderMenu,
};
// Fetch-on-activate hooks (WP-2A): ENTERING Bestiary/Leaderboard fires the same request the
// hotkey used to send, so a rail click / arrow-cycle / ☰ cold-open populates them too — not
// just the hotkey path. openPanelTab fires these only on genuine entry (see `entering`).
const TAB_ONOPEN = {
  'win-bestiary': () => ctx.send({ t: 'bestiary' }),
  'win-ranks': () => ctx.send({ t: 'leaderboard' }),
};

let activeTab = null;          // the id of the visible tab, or null when the panel is closed
let lastTab = 'win-menu';      // ☰ reopens here ("resume where I was"); Settings on first open

const panelEl = () => el('char-panel');
export const isPanelOpen = () => panelEl().style.display === 'block';
export const isTabActive = (id) => isPanelOpen() && activeTab === id;

// Let worldmap.js (which imports ui.js — avoid the reverse circular import) supply its
// canvas builder as the Map tab's render.
export function registerTabRender(id, fn) { TAB_RENDER[id] = fn; }

function highlightRail(id) {
  for (const b of el('char-rail').querySelectorAll('.char-tab')) {
    b.classList.toggle('on', b.dataset.tab === id);
  }
}

// Loading placeholder for the fetch tabs (Bestiary / Leaderboard) until the server responds.
function renderFetching(winId, title, note) {
  const w = el(winId);
  w.innerHTML = windowHeader(title, note, winId);
  const d = document.createElement('div');
  d.style.cssText = 'color:#c9b083;font-size:13px;padding:14px 2px';
  d.textContent = 'Fetching…';
  w.appendChild(d);
}

// Toggle a FETCH_TAB (Bestiary / Leaderboard) from a hotkey/touch opener: same key closes
// when active, else open to the placeholder and let openPanelTab's onOpen fire the request.
// (The old hotkey `netSend` path opened via the response; routing through openPanelTab keeps
// the fetch single and gives true same-key-toggle.)
export function toggleFetchTab(id) {
  if (isTabActive(id)) closePanel();
  else openPanelTab(id, TAB_RENDER[id]);
}

// Open (or switch to) a panel tab. Renders into the re-hosted win-* div, shows it, hides
// every sibling tab, shows the frame. Idempotent — re-calling for the active tab just
// re-renders (the fetch-response path relies on this).
export function openPanelTab(id, render) {
  if (!PANEL_TABS.includes(id)) return;
  const entering = activeTab !== id; // vs. a re-render of the already-active tab (fetch response)
  cancelRebind();                 // HZ-KeyboardTrap: leaving/re-rendering Settings drops any armed rebind
  closeAll(id);                   // hide npc/trade (+ cancel trade); does NOT closePanel (id is a tab)
  panelEl().style.display = 'block';
  for (const t of PANEL_TABS) if (t !== id) el(t).style.display = 'none';
  (render || TAB_RENDER[id] || (() => {}))();
  el(id).style.display = 'block'; // inline block — the net.js live-refresh invariant
  activeTab = id;
  lastTab = id;
  highlightRail(id);
  // Fetch-on-activate (Bestiary / Leaderboard) — only when actually ENTERING the tab, so the
  // server response (which re-renders the already-active tab via toggleWindow→openPanelTab)
  // does NOT re-fire the request into an infinite fetch loop.
  if (entering) TAB_ONOPEN[id]?.();
  hideTip();
}

// Close the whole panel: hide the frame + every hosted tab body (so no win-X reads as
// block → anyWindowOpen false, net.js guards silent), and drop any armed key-rebind.
export function closePanel() {
  panelEl().style.display = 'none';
  for (const t of PANEL_TABS) el(t).style.display = 'none';
  activeTab = null;
  cancelRebind();                 // HZ-KeyboardTrap / C10: closing Settings must not leak a capture
  leaveConfirm = false;           // an unanswered "Leave now?" does not survive the panel closing
  hideTip();
}

// ☰ opener: resume the last-viewed tab (Settings on first open).
export function openLastTab() {
  if (isPanelOpen()) { closePanel(); return; }
  openPanelTab(lastTab, TAB_RENDER[lastTab]);
}

// Tab / Shift+Tab / ← → while the panel is open (main.js gates on !typing + no rebind).
export function cycleTab(dir) {
  if (!isPanelOpen() || !activeTab) return;
  const i = PANEL_TABS.indexOf(activeTab);
  if (i < 0) return;
  const next = PANEL_TABS[(i + dir + PANEL_TABS.length) % PANEL_TABS.length];
  openPanelTab(next, TAB_RENDER[next]);
}

// closeAll(except): the panel-aware sweep. Hides the standalone contextual dialogs, and
// if the surviving `except` is NOT a panel tab, also closes the panel — so the 13
// NPC/trade sites (which call closeAll('win-npc'|'win-trade')) close the panel for free
// (HZ-ContextExclusion), while openPanelTab(tab) leaves the panel up.
//
// NULL-GUARDED per element, here and in anyWindowOpen below. CONTEXT_WINDOWS grew a third entry
// (win-claim) and this list is the one place that turns an id into a live node — a client served
// an OLDER index.html by a stale service worker or a cached tab has no such div, and a throw on
// this path would take out the close sweep and, worse, the per-frame anyWindowOpen() gate. Same
// discipline as net.js's optional-element lookups.
export function closeAll(except) {
  for (const id of CONTEXT_WINDOWS) {
    const w = id === except ? null : el(id);
    if (w) w.style.display = 'none';
  }
  if (!PANEL_TABS.includes(except)) closePanel();
  hideTip();
  if (except !== 'win-trade' && ctx.state.inTrade) {
    ctx.send({ t: 'trade', a: 'cancel' });
    ctx.state.inTrade = false;
  }
}

// YOU LEFT, OR YOU FELL: the shop, the board or the swap you had open belongs to somebody who is no longer in
// front of you. It used to stay up through death and through a portal, over "You respawn back in town". Your own
// pack, the save form and the quest you were just handed are yours, so they stay.
export function closeTalk() {
  const w = el('win-npc');
  if (w && !w.classList.contains('is-receipt')) w.style.display = 'none';
  const t = el('win-trade');
  if (t) t.style.display = 'none';
  hideTip();
  if (ctx.state.inTrade) {
    ctx.send({ t: 'trade', a: 'cancel' });
    ctx.state.inTrade = false;
  }
}

// True whenever any menu surface is up — read by ~14 movement/ability/interact gates in
// main.js. The open panel counts (HZ-AnyWindowOpen), so the player can't walk through it.
export function anyWindowOpen() {
  return isPanelOpen() || CONTEXT_WINDOWS.some((id) => el(id)?.style.display === 'block');
}

// The zero-diff-for-callers seam: every existing toggleWindow(win-X, renderX) caller
// transparently drives the panel. Panel tabs toggle open/close/switch; the two FETCH_TABS
// only ever reach here via their server response, so they open/re-render idempotently
// (their hotkey close lives in main.js). Contextual dialogs keep verbatim behavior.
export function toggleWindow(id, render) {
  if (PANEL_TABS.includes(id)) {
    if (!FETCH_TABS.has(id) && isTabActive(id)) closePanel();
    else openPanelTab(id, render);
    return;
  }
  const w = el(id);
  if (w.style.display === 'block') {
    w.style.display = 'none';
    hideTip();
  } else {
    closeAll(id);
    render();
    w.style.display = 'block';
  }
}

// SEC-XSS: EVERY caller passes plain text (several interpolate a custom NPC's name/title, a
// profession name, or a trade partner's player name), so the escape lives here — one choke point
// covering all 22 call sites. If a future header ever genuinely needs markup, build it as nodes
// rather than un-escaping this.
// X-4: the ✕ carries the word "Close" alongside it. The label is inert markup on desktop
// (index.html hides .cx-label) and becomes a 44px labeled pill under body.touch — so one
// edit here re-shapes the close affordance of all 22 window headers at once, which is the
// point: a player who has learned "Close" on the pack must find the same button on the
// shop, the bank and the noticeboard, or the browser's own ✕ wins the ambiguity again.
function windowHeader(title, subtitle, winId) {
  return `<button class="close-x" type="button" aria-label="Close" data-close="${escapeHtml(winId)}"><span class="cx-label">Close</span><span class="cx-x" aria-hidden="true">✕</span></button><h3>${escapeHtml(title)}</h3><div class="subtitle">${escapeHtml(subtitle)}</div>`;
}

// #win-npc is a SHARED tenement (the shop, the bank, the mirror and eleven other tenants render
// into it), so "close the quest-received card" cannot be "hide #win-npc" — by the time the player
// takes their first step it may be showing something else entirely. The latch says whether the
// card is still the one on screen; every other render into the window clears it.
let questGivenUp = false;
export function closeQuestGiven() {
  if (!questGivenUp) return false;
  questGivenUp = false;
  el('win-npc').style.display = 'none';
  return true;
}

// PAPER: which material #win-npc is wearing this render.
//
// The window is a SHARED tenement — the shop, the bank, the mirror, the almanac, the merc
// captain, the shrine, the noticeboard and every NPC dialog all render into the same div —
// and a class set by one of them survives into the next one's render, because every render
// only ever replaces innerHTML. So the material is chosen HERE, at the single point where
// the window is fetched, and cleared on every render that does not ask for it. That is the
// whole reason this helper exists rather than a classList.add() at two call sites.
//
//   npcWin()          dark glass, exactly as before — the default for eleven tenants
//   npcWin('scroll')  the quest dialog: the WINDOW is the scroll (rolled ends, one sheet)
//   npcWin('receipt') the scroll cut worn by "A JOB FOR YOU" (renderQuestGiven): the same sheet,
//                     plus the one material that changes what the window DOES as well as how it
//                     looks. It is the only tenant the player did not ask for, so its sheet is
//                     pointer-events:none and only its buttons take a tap (index.html, "the
//                     receipt"). That is exactly why it is chosen HERE with the rest: a
//                     pass-through class left on the window would hand the next tenant, a shop
//                     or Burrnip's own dialog, a window nobody can click.
//   npcWin('board')   the noticeboard: the window is the board's own torn sheet
//
// See index.html "THE WINDOW IS THE PAPER" for what each cut draws.
//   npcWin('craft:tinker' | 'craft:nutsmith')
//                     the two benches: the WINDOW is the workbench slate / the anvil face
//                     (see "THE THREE CRAFTS" in index.html). Same shared-tenement rule as
//                     the paper cuts, which is exactly why it is chosen here: a craft
//                     material left on the window would follow the player to the shop.
function npcWin(cut) {
  const w = el('win-npc');
  // …and the same single point clears the quest-received latch (see closeQuestGiven): whoever
  // fetches this window next OWNS it, so the card can never be "closed" out from under a shop.
  questGivenUp = false;
  shopShown = null; // …and the shop's refresh (renderShop sets it again after this call)
  shopPick = null;
  const craft = typeof cut === 'string' && cut.startsWith('craft:') ? cut.slice(6) : null;
  // The receipt IS the scroll cut; `is-receipt` only adds what the sheet does about pointers.
  const receipt = cut === 'receipt';
  const paper = receipt ? 'scroll' : (cut === 'shop' ? null : cut); // the shop wears the pack's own dark, not paper
  w.classList.toggle('is-parchment', !!paper && !craft);
  w.classList.toggle('is-scrollcut', paper === 'scroll');
  w.classList.toggle('is-boardcut', paper === 'board');
  w.classList.toggle('is-receipt', receipt);
  w.classList.toggle('craft-win', !!craft);
  // THE HOLLOW wears the Larder's shelf tokens (data-craft="larder") under its OWN class, never
  // craft-win: refreshCraft redraws whatever craft-win window is up on every inventory settle,
  // and a Hollow wearing that class would be repainted as the last bench the player opened.
  w.classList.toggle('hollow-win', cut === 'hollow');
  w.classList.toggle('shop-win', cut === 'shop'); // the bag-shaped shop (renderShop): its own width and phone stack
  if (craft) w.dataset.craft = craft; else if (cut === 'hollow') w.dataset.craft = 'larder'; else delete w.dataset.craft;
  return w;
}

function wireClose(w) {
  w.querySelector('.close-x')?.addEventListener('click', () => {
    w.style.display = 'none';
    hideTip();
    if (w.id === 'win-trade' && ctx.state.inTrade) {
      ctx.send({ t: 'trade', a: 'cancel' });
      ctx.state.inTrade = false;
    }
  });
}

// ---- Inventory / character ----
export function renderInventory() {
  const w = el('win-inventory');
  const { inv, equip } = ctx.state;
  w.innerHTML = windowHeader('YOUR PACK', 'Tap an item to read it, twice to wear it. Twirl your sqwirl to see every side.', 'win-inventory');

  // YOU, in what you are wearing, with a labelled hook for each piece either side
  const doll = document.createElement('div');
  doll.className = 'equip-row doll';
  const pic = document.createElement('canvas');
  pic.className = 'doll-me';
  pic.setAttribute('role', 'img');
  pic.setAttribute('aria-label', 'Your sqwirl, wearing its gear');
  for (const slot of ['weapon', 'head', 'body', 'charm']) {
    const hook = document.createElement('div');
    hook.className = `doll-slot at-${slot}`;
    const d = slotDiv(equip[slot], () => { ctx.send({ t: 'unequip', slot }); }, 'Take it off');
    if (!equip[slot]) d.insertAdjacentHTML('beforeend', `<svg class="ghost" aria-hidden="true"><use href="#i-${slot}"/></svg>`);
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = slot;
    hook.append(d, label);
    doll.appendChild(hook);
  }
  doll.appendChild(pic);
  w.appendChild(doll);
  ctx.portraitMe?.(pic);

  // gear stat summary
  const statsBlock = document.createElement('div');
  statsBlock.id = 'stats-block';
  statsBlock.innerHTML = ctx.gearSummaryHtml();
  w.appendChild(statsBlock);

  // grid
  const grid = document.createElement('div');
  grid.className = 'inv-grid';
  grid.style.marginTop = '10px';
  const nearShop = ctx.state.nearShop;
  inv.forEach((item, i) => {
    const d = slotDiv(item, () => {
      // Second activation of the same slot inside the window: wear it. See DOUBLE_TAP_MS above.
      const now = Date.now();
      if (item && lastTapSlot === i && now - lastTapAt < DOUBLE_TAP_MS) {
        lastTapSlot = -1; lastTapAt = 0;
        if (equipSlot(i)) return; // the server's `inv`/`stats` reply re-renders the pack
      }
      lastTapSlot = item ? i : -1;
      lastTapAt = now;
      selectedSlot = i; renderInventory();
    });
    if (i === selectedSlot && item) d.style.borderColor = '#fff';
    // A WEARABLE piece says so, for the coach's "Wear the new piece" card (coach.js tutWear), which
    // lit `.inv-slot.is-new` (nothing ever drew that class) and then fell back to the first
    // `.inv-slot` in the window: the weapon slot of the equip row, where a click takes OFF what you
    // wear. The pack grid never holds equipped gear, so a new player's only wearable here is the
    // charm the mice beat paid out.
    if (item && EQUIP_SLOTS.includes(BASES[item.b]?.slot)) d.dataset.equip = BASES[item.b].slot;
    // near a vendor: a corner ✓ to batch-sell several items at once (no parcels)
    if (nearShop && item && item.b !== 'parcel') {
      d.style.position = 'relative';
      const cb = document.createElement('div');
      cb.className = 'sell-check' + (sellSel.has(i) ? ' on' : '');
      cb.textContent = sellSel.has(i) ? '✓' : '';
      cb.title = 'Mark to sell';
      cb.addEventListener('click', (e) => { e.stopPropagation(); if (sellSel.has(i)) sellSel.delete(i); else sellSel.add(i); renderInventory(); });
      d.appendChild(cb);
      if (sellSel.has(i)) d.style.borderColor = '#e0b84c';
    }
    grid.appendChild(d);
  });
  w.appendChild(grid);

  const actions = document.createElement('div');
  actions.style.cssText = 'margin-top:10px;display:flex;gap:6px;flex-wrap:wrap';
  const mkBtn = (label, fn, gold = false) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.className = gold ? 'optbtn sel' : 'optbtn';
    b.addEventListener('click', fn);
    actions.appendChild(b);
    return b;
  };
  // batch-sell + buy-back (near a vendor)
  if (nearShop) {
    for (const i of [...sellSel]) if (!inv[i]) sellSel.delete(i); // drop checks for emptied slots
    if (sellSel.size) {
      const total = [...sellSel].reduce((s, i) => s + Math.max(1, Math.round(itemPrice(inv[i]) * 0.25)), 0);
      mkBtn(`💰 Sell ${sellSel.size} (${total} 🌰)`, () => { ctx.send({ t: 'sellmany', idx: [...sellSel] }); sellSel.clear(); selectedSlot = -1; }, true);
      mkBtn('Clear', () => { sellSel.clear(); renderInventory(); });
    }
    if ((ctx.state.buyback || []).length) mkBtn(`↩ Buy back (${ctx.state.buyback.length})`, () => { showBuyback = !showBuyback; renderInventory(); });
  }
  // single-item actions
  const sel = inv[selectedSlot];
  if (sel) {
    const base = BASES[sel.b];
    if (EQUIP_SLOTS.includes(base.slot)) {
      // `inv-equip`: once the piece is selected, this is the control the coach's wear card lights.
      mkBtn('Equip', () => { equipSlot(selectedSlot); }, true).classList.add('inv-equip');
      if (ctx.state.profs.picked?.includes('nutsmith')) mkBtn('Salvage', () => { ctx.send({ t: 'salvage', i: selectedSlot }); selectedSlot = -1; });
    }
    if (base.slot === 'consumable') mkBtn('Use', () => { ctx.send({ t: 'useitem', i: selectedSlot }); selectedSlot = -1; }, true);
    if (nearShop && sel.b !== 'parcel') mkBtn(`Sell (${Math.max(1, Math.round(itemPrice(sel) * 0.25))} 🌰)`, () => { ctx.send({ t: 'sell', i: selectedSlot }); selectedSlot = -1; });
    if (ctx.state.nearBank) mkBtn('Deposit', () => { ctx.send({ t: 'stash', a: 'dep', i: selectedSlot }); selectedSlot = -1; });
    mkBtn('Drop', () => { ctx.send({ t: 'dropitem', i: selectedSlot }); selectedSlot = -1; });
  } else if (!nearShop || !sellSel.size) {
    const hint = document.createElement('span');
    hint.className = 'inv-empty-note';
    hint.textContent = nearShop ? 'Select an item, or ✓ several to sell.' : (ctx.state.inv || []).some(Boolean) ? 'Select an item to read about it.' : 'Your pack is empty. What you find and what you buy lands here.';
    actions.appendChild(hint);
  }
  w.appendChild(actions);

  // buy-back panel — repurchase what you've sold this session (like a mini trade window)
  if (nearShop && showBuyback) {
    const bb = ctx.state.buyback || [];
    const panel = document.createElement('div');
    panel.style.cssText = 'margin-top:10px;border-top:1px solid var(--ui-border);padding-top:8px';
    panel.innerHTML = '<div style="font-size:12px;color:var(--accent);letter-spacing:1px;margin-bottom:6px">SOLD, BUY BACK</div>';
    if (!bb.length) panel.innerHTML += '<div style="color:#b59c72;font-size:12px">Nothing sold recently.</div>';
    else bb.forEach((entry, i) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:4px';
      const ic = document.createElement('div'); ic.className = 'inv-slot'; ic.style.cssText = 'width:30px;height:30px;min-width:30px;font-size:17px'; ic.innerHTML = iconHtml(entry.item);
      const nm = document.createElement('span'); nm.style.cssText = 'flex:1;font-size:12px;color:var(--ink)'; nm.textContent = BASES[entry.item.b]?.name || entry.item.b;
      const buy = document.createElement('button'); buy.className = 'optbtn'; buy.textContent = `Buy back (${entry.price} 🌰)`;
      buy.addEventListener('click', () => ctx.send({ t: 'buyback', idx: i }));
      row.append(ic, nm, buy); panel.appendChild(row);
    });
    w.appendChild(panel);
  }
  wireClose(w);
}

// ═══════════════════════════════════════════════════════════════════════════
// THE THREE CRAFTS — one set of parts, three materials
// ═══════════════════════════════════════════════════════════════════════════
//
// PR #117 settled the rule this block extends: THE WINDOW IS THE MATERIAL. A quest is
// paper, so the quest window is the sheet. A craft is a workspace, so each craft window
// is the surface the craft is worked on (a basket, a workbench slate, an anvil face) and
// the Larder is the shelf all three reach into.
//
// The visual half lives in index.html ("THE THREE CRAFTS"); everything here is the same
// craft-neutral component in three windows, reading its colour out of the --cw-* tokens
// the `data-craft` attribute sets. So a recipe row at the Tinker Bench and a recipe row
// at the Anvil are literally one function, and a fourth craft would be one token block
// plus one entry in CRAFTS.

const CRAFTS = {
  forage: {
    name: 'Foraging',
    blurb: 'Gather berry bushes, toadstools and sap in the dungeons.',
    // The materials this trade has to hand. Foraging's are what it BRINGS IN; the two
    // benches' are what their recipes SPEND (server/professions.js RECIPES).
    mats: ['redBerry', 'brambleBerry', 'emberBerry', 'moonBerry', 'toadstoolNibble', 'sapGlob', 'spruceSap', 'fiber'],
  },
  tinker: {
    name: 'Tinkering',
    blurb: 'Craft tail charms at the Tinker Bench in the Drey lofts.',
    mats: ['fiber', 'shinyButton', 'sapGlob'],
  },
  nutsmith: {
    name: 'Nutsmithing',
    blurb: 'Forge weapons and armor at the Anvil, and break gear back down into scrap.',
    mats: ['scrap', 'sapGlob', 'shinyButton', 'fiber'],
  },
};

// Each craft's mark, drawn inline so the upgrade adds no image and no font. Static
// strings, assigned as markup exactly the way ICONS' inline slingshot SVG is.
const CRAFT_MARK = {
  forage: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10h16l-1.6 9.2a2 2 0 0 1-2 1.8H7.6a2 2 0 0 1-2-1.8Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M7 10 8.6 20M12 10v10M17 10 15.4 20M4.7 14h14.6M5.4 17.4h13.2" stroke="currentColor" stroke-width="1.1" opacity="0.75"/><path d="M8 10a4 4 0 0 1 8 0" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
  tinker: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.4l1.5 1.9 2.3-.7.5 2.4 2.4.5-.7 2.3 1.9 1.5-1.9 1.5.7 2.3-2.4.5-.5 2.4-2.3-.7L12 20.6l-1.5-1.9-2.3.7-.5-2.4-2.4-.5.7-2.3L4.1 12.6 6 11.1l-.7-2.3 2.4-.5.5-2.4 2.3.7Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="12" cy="12" r="3.1" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
  nutsmith: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h9.4c1.5 2.4 3.6 3.4 6.6 3.1V9.2c1.2.2 2 .6 2 .6V7.4c-1.6-.7-3.4-1-5.4-1H3Z" fill="currentColor" opacity="0.9"/><path d="M10.4 12.1c-.6 2.6-2 4.3-4.2 5.1h11.6c-2.2-.8-3.6-2.5-4.2-5.1Z" fill="currentColor" opacity="0.9"/><path d="M4.6 17.2h14.8v2.2H4.6Z" fill="currentColor"/></svg>',
  larder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6v2.1l1.6 2.2c.5.7.8 1.6.8 2.5V19a2 2 0 0 1-2 2H8.6a2 2 0 0 1-2-2v-9.2c0-.9.3-1.8.8-2.5L9 5.1Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M6.6 12.4h10.8" stroke="currentColor" stroke-width="1.6"/><path d="M8.2 3h7.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  // THE HOLLOW: a trunk with a knothole in it (lane H). Same inline-SVG rule as the three crafts.
  hollow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V9c0-3.6 2.7-6 6-6s6 2.4 6 6v12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M3.5 21h17" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><ellipse cx="12" cy="12.6" rx="2.5" ry="3.3" fill="currentColor"/><path d="M8.6 6.6c.9-.8 2-1.2 3.4-1.2" fill="none" stroke="currentColor" stroke-width="1.1" opacity="0.6"/></svg>',
};

const larderHave = (b) => (ctx.state.larder || {})[b] || 0;
const myAcorns = () => (ctx.acorns ? ctx.acorns() : 0);
const matName = (b) => BASES[b]?.name || b;

// The craft's mark, as a node ready to sit at the head of a window title.
function craftMark(craft) {
  const s = document.createElement('span');
  s.className = 'cw-mark';
  s.innerHTML = CRAFT_MARK[craft] || '';
  return s;
}

// Put the mark inside a windowHeader()'d <h3>. The header stays the one escaping choke
// point; the mark is a static constant and never carries player data.
function markHeader(w, craft) {
  w.querySelector('h3')?.prepend(craftMark(craft));
}

// ONE needs list. Every recipe row and the "from the Larder" strip render the same chips,
// so "do I have this" is answered identically wherever the question is asked.
function needsChips(recipe) {
  const frag = document.createDocumentFragment();
  for (const [m, q] of Object.entries(recipe.mats || {})) {
    const have = larderHave(m);
    const chip = document.createElement('span');
    chip.className = 'cr-need' + (have >= q ? '' : ' is-short');
    chip.innerHTML = `<span class="cr-n">${have}/${q}</span> ${escapeHtml(matName(m))}`;
    frag.appendChild(chip);
  }
  if (recipe.acorns) {
    const have = myAcorns();
    const chip = document.createElement('span');
    chip.className = 'cr-need' + (have >= recipe.acorns ? '' : ' is-short');
    chip.innerHTML = `<span class="cr-n">${have}/${recipe.acorns}</span> 🌰`;
    frag.appendChild(chip);
  }
  return frag;
}

// Why the Craft button is dark, in the player's own words. Returns '' when the work can
// be done. The server stays the authority on every one of these; this only says out loud
// what it would answer, before the click is spent.
function craftBlocker(recipe, msg) {
  const prof = CRAFTS[msg.prof]?.name || msg.prof;
  if (!msg.known) return `You have not taken up ${prof} yet.`;
  if (recipe.master && !msg.mastered) return "This one needs a Master's Introduction from the Boughmarket.";
  if ((msg.level || 0) < recipe.lv) return `${prof} level ${recipe.lv} opens this one. You are level ${msg.level || 0}.`;
  // Both halves of this line count: material names are singular in shared/items.js, so the
  // shortage read "3 more Silk Fiber", and the acorn half read "1 more acorns".
  const short = Object.entries(recipe.mats || {})
    .filter(([m, q]) => larderHave(m) < q)
    .map(([m, q]) => { const n = q - larderHave(m); return `${n} more ${pluralNoun(n, matName(m))}`; });
  if (recipe.acorns && myAcorns() < recipe.acorns) {
    const n = recipe.acorns - myAcorns();
    short.push(`${n} more ${pluralNoun(n, 'acorn')}`);
  }
  if (short.length) return `The Larder is short: ${short.join(', ')}.`;
  return '';
}

// The result, previewed at a size you can read across the room. A fixed item shows its own
// icon; a random result shows the family it rolls from. (PR #121's CX-ART-4 charm
// silhouettes are not on main as this branches, so a charm previews as the loot
// octahedron's glyph, which is the shape the world already uses for a dropped item.)
function resultIcon(recipe) {
  const d = document.createElement('div');
  d.className = 'cr-icon';
  const res = recipe.result;
  if (res && res.b) {
    d.innerHTML = iconHtml({ b: res.b, r: res.r || 0 });
    if (RARITIES[res.r || 0]) d.style.borderColor = RARITIES[res.r || 0].color + '99';
    bindItemTip(d, () => ({ b: res.b, r: res.r || 0 }));
  } else if (res && res.random === 'charm') {
    d.textContent = '🔶';
  } else if (res && res.random === 'weapon') {
    d.textContent = '⚔️';
  } else if (res && res.pouch) {
    d.textContent = '🎒';
  } else {
    d.textContent = '❔';
  }
  return d;
}

// THE recipe row. Icon, name, needs list, and a Craft button that goes dark with its
// reason written underneath it. `onPick` makes the row selectable, which is what drives
// the "from the Larder" strip above the list.
function craftRow(recipe, msg, { selected = false, onPick = null, onCraft = null } = {}) {
  const row = document.createElement('div');
  row.className = 'craft-row' + (onPick ? ' is-pick' : '') + (selected ? ' on' : '');
  row.dataset.recipe = recipe.id;
  row.appendChild(resultIcon(recipe));

  const main = document.createElement('div');
  main.className = 'cr-main';
  const nm = document.createElement('div');
  nm.className = 'cr-name';
  // SEC-XSS: r.name can resolve to an author-authored custom (or override) item name.
  nm.innerHTML = `${escapeHtml(recipe.name)} <span class="cr-lv">lv ${recipe.lv}</span>`;
  main.appendChild(nm);
  const needs = document.createElement('div');
  needs.className = 'cr-needs';
  needs.appendChild(needsChips(recipe));
  main.appendChild(needs);

  const why = craftBlocker(recipe, msg);
  if (why) {
    const reason = document.createElement('div');
    reason.className = 'cr-why';
    reason.textContent = why;
    main.appendChild(reason);
  }
  row.appendChild(main);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'craft-go';
  btn.textContent = 'Craft';
  btn.disabled = !!why;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    // The forge flash: one short ember bloom on the row that was just worked. Purely a
    // confirmation of the press; the server's toast is still what says it worked. The
    // reflow read restarts the animation when the same row is worked twice running.
    row.classList.remove('is-hot');
    void row.offsetWidth;
    row.classList.add('is-hot');
    onCraft?.(recipe);
  });
  // Focusing the Craft button picks the row too, so tabbing down the list moves the Larder
  // strip with the keyboard exactly as a click moves it with a mouse. Safe only because repick
  // swaps the strip in place and never re-renders this button out from under the focus.
  if (onPick) btn.addEventListener('focus', () => onPick(recipe));
  row.appendChild(btn);
  if (onPick) row.addEventListener('click', () => onPick(recipe));
  return row;
}

// "FROM THE LARDER" — the strip that makes the shelf visible inside a craft window. It
// names the picked recipe and lists what you hold of what it needs, so the Larder stops
// being a place you have to leave and go check.
function larderStrip(recipe) {
  const strip = document.createElement('div');
  strip.className = 'craft-larder';
  const t = document.createElement('span');
  t.className = 'cl-title';
  t.innerHTML = `From the Larder, for <b>${escapeHtml(recipe.name)}</b>`;
  strip.appendChild(t);
  strip.appendChild(needsChips(recipe));
  return strip;
}

// ---- The Larder (bags wave, Phase A) ----
// A counter-based material ledger. slot:'material' reagents route here on pickup (server addItem)
// instead of eating bag slots; craft/salvage draw from it.
//
// THE SHELF. The old panel was one alphabetical list, which is the single order that hides the
// only thing a crafter wants out of it: WHO SPENDS THIS. So the stock stands on three shelves,
// each labelled in the accent of the craft that reaches for it, and a material stands on
// exactly ONE shelf, because a count shown twice is a count nobody trusts. The two benches
// share a stock (fiber, sap and buttons are spent by both), so that shelf's label carries both
// their colours rather than the rows being duplicated under each.
const LARDER_SHELVES = [
  { id: 'bench', title: 'Bench and anvil stock', crafts: ['tinker', 'nutsmith'], bases: ['fiber', 'sapGlob', 'shinyButton'] },
  { id: 'anvil', title: 'The anvil', crafts: ['nutsmith'], bases: ['scrap'] },
  // The catch-all, deliberately last and deliberately unlisted: everything foraged that no
  // recipe spends (every berry, the toadstool, the spruce sap) plus any material a later wave
  // adds. A new base can never fall off the shelf.
  { id: 'basket', title: 'The forage basket', crafts: ['forage'], bases: null },
];

export function renderLarder() {
  const w = el('win-larder');
  w.className = 'window panel craft-win';
  w.dataset.craft = 'larder';
  w.innerHTML = windowHeader('THE LARDER', 'Your crafting materials, kept as counts. They never fill your pack. Crafting and salvage draw straight from here.', 'win-larder');
  markHeader(w, 'larder');
  larderShelves(w);
  wireClose(w);
}

// The Larder's shelves, drawn into `w`. ONE renderer for the two places the ledger is shown: the
// Larder panel tab above, and the Hollow's Larder tab (THE HOLLOW, lane H), which is the same
// ledger shown where it lives in the fiction and is deliberately not a second implementation that
// could drift from this one. Reads the live ledger and the live vendor flag every time.
function larderShelves(w) {
  const larder = ctx.state.larder || {};
  const nearShop = ctx.state.nearShop;
  const held = Object.entries(larder)
    .filter(([b, n]) => BASES[b] && n > 0)
    .sort((a, b) => BASES[a[0]].name.localeCompare(BASES[b[0]].name));
  if (!held.length) {
    const empty = document.createElement('div');
    empty.className = 'cw-empty';
    empty.textContent = 'No materials yet. Forage nodes and break gear down to stock the shelves.';
    w.appendChild(empty);
    // the bare shelves themselves: one jar waiting for each thing the Larder keeps, with its name on the shelf edge
    const bare = document.createElement('div');
    bare.className = 'bare-shelves';
    const keeps = Object.keys(BASES).filter(isLarderMaterial), per = Math.ceil(keeps.length / Math.ceil(keeps.length / 5));
    const jar = (b, k) => `<figure><svg aria-hidden="true" viewBox="0 0 40 52" style="height:${[148, 128, 160, 136][k % 4]}px"><path d="M11 9h18v5c5 2 7 6 7 11v20q0 5-5 5H9q-5 0-5-5V25c0-5 2-9 7-11z" class="glass"/><path d="M10 3h20v7H10z" class="lid"/><path d="M9 27q0-6 4-9" class="shine"/></svg><i aria-hidden="true">${iconHtml({ b })}</i><figcaption>${escapeHtml(BASES[b].name)}<small>${escapeHtml(MAT_FROM[b]?.words || '')}</small></figcaption></figure>`;
    for (let n = 0; n < keeps.length; n += per) bare.innerHTML += `<div class="bare-shelf">${keeps.slice(n, n + per).map((b, k) => jar(b, k + n)).join('')}</div>`;
    w.appendChild(bare);
    return;
  }

  const claimed = new Set();
  for (const shelf of LARDER_SHELVES) {
    const rows = held.filter(([b]) => (shelf.bases ? shelf.bases.includes(b) : !claimed.has(b)));
    for (const [b] of rows) claimed.add(b);
    if (!rows.length) continue;

    const sec = document.createElement('div');
    sec.className = 'lard-shelf';
    const label = document.createElement('div');
    label.className = 'lard-label' + (shelf.crafts.length > 1 ? ' is-two' : '');
    label.style.setProperty('--sh-a', CRAFT_ACCENT[shelf.crafts[0]]);
    label.style.setProperty('--sh-b', CRAFT_ACCENT[shelf.crafts[shelf.crafts.length - 1]]);
    const dots = shelf.crafts.map((c) => `<span class="ls-dot" style="--d:${CRAFT_ACCENT[c]}"></span>`).join('');
    label.innerHTML = `<span class="ls-dots">${dots}</span><span>${escapeHtml(shelf.title)}</span>`;
    sec.appendChild(label);

    for (const [b, n] of rows) {
      const row = document.createElement('div');
      row.className = 'lard-row';
      const jar = document.createElement('div');
      jar.className = 'lard-jar';
      jar.innerHTML = iconHtml({ b });
      bindItemTip(jar, () => ({ b, q: n, larder: true })); // larder: true = priced the way the Larder sells (showTip)
      // SEC-XSS: BASES[b].name can be an author-authored custom/override item name, so escape it.
      // Written out rather than through matName() because test/xss.mjs pins this exact
      // expression as the Larder row's sink, and a pin that names a wrapper is a weaker pin.
      const nm = document.createElement('span');
      nm.className = 'lard-name';
      nm.innerHTML = `${escapeHtml(BASES[b].name)} <span class="lard-q">×${n}</span>`;
      row.append(jar, nm);
      if (nearShop) {
        const total = Math.max(1, Math.round(itemPrice({ b, q: 1 }) * 0.25)) * n;
        const sell = document.createElement('button');
        sell.type = 'button';
        sell.className = 'craft-go is-quiet';
        sell.textContent = `Sell all (${total} 🌰)`;
        sell.addEventListener('click', () => ctx.send({ t: 'selllarder', b, q: n }));
        row.appendChild(sell);
      }
      sec.appendChild(row);
    }
    w.appendChild(sec);
  }
}

export function renderSpecs() {
  const w = el('win-specs');
  const s = ctx.specsData();
  const num = (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : 'n/a');
  w.innerHTML = windowHeader('CHARACTER SPECS', 'Counted with the gear you wear', 'win-specs');

  // each section is its own slip of paper; `sec` closes the last one and opens the next
  let open = false;
  const sec = (title) => { const h = `${open ? '</section>' : ''}<section class="stat-slip"><h4>${title}</h4>`; open = true; return h; };
  const row = (label, value, hint = '') => `<div class="stat-row"><span class="k">${label}${hint ? `<small>${hint}</small>` : ''}</span><b>${value}</b></div>`;

  const o = s.offense;
  const wtag = o.ranged ? ' <span style="color:#3f7a22;font-size:11px">· ranged</span>' : o.aoe ? ' <span style="color:#3f7a22;font-size:11px">· sweep</span>' : '';
  const big = (icon, value, name, note) => `<div class="stat-big"><svg aria-hidden="true"><use href="#i-${icon}"/></svg><b>${value}</b><span>${name}</span><small>${note}</small></div>`;
  let html = `<div class="stat-bigs">${big('weapon', num(o.effDps, 0), 'damage a second', `${o.dmgMin} to ${o.dmgMax} a hit`)}`
    + `${big('heart', Math.round(s.defense.maxHp), 'health', `${s.defense.armor} armor`)}${big('paw', num(s.mobility.walkSpeed), 'speed', `${num(s.mobility.sprintSpeed)} sprinting`)}</div><div class="stat-slips">`;
  html += sec('Offense');
  html += row('Weapon', `${o.weaponName}${wtag}`);
  const apNote = o.weaponMin ? `weapon ${o.weaponMin}–${o.weaponMax} + ${o.attackPower} power` : `fists + ${o.attackPower} power`;
  html += row('Damage / hit', `${o.dmgMin}–${o.dmgMax}`, apNote);
  html += row('Attack speed', `${num(o.spd, 2)}× · ${num(o.swingSecs, 2)}s / swing`);
  html += row('Damage a second', `${num(o.effDps, 0)}`, `${num(o.dps, 0)} before critical hits`);
  html += row('Crit', `${num(o.critChance * 100)}%`, `×${num(o.critMult, 2)} damage`);
  // abilities — same roll as a basic hit; a matching weapon niche boosts one of them
  for (const a of o.abilities) {
    const cd = `${(a.cdMs / 1000).toFixed(a.cdMs % 1000 ? 1 : 0)}s cooldown`;
    if (a.unlocked) {
      const nicheTag = a.niche ? ` <span style="color:#8a5a00;font-size:11px">×${num(a.niche, 2)} ${a.category}</span>` : '';
      html += row(a.name, `${a.dmgMin}–${a.dmgMax}${nicheTag}`, cd);
    } else {
      html += row(`<span class="dim">${a.name}</span>`, `<span class="dim">at Lv ${a.minLevel}</span>`, cd);
    }
  }
  html += `<div class="stat-note">Combo: every 3rd melee swing in the window lands +${Math.round((o.comboBonus - 1) * 100)}%.</div>`;

  const d = s.defense;
  html += sec('Defense');
  html += row('Health', `${Math.round(d.hp)} / ${d.maxHp}`);
  html += row('Armor', `${d.armor}`, `${Math.round(d.mitigation * 100)}% reduction vs Lv ${d.attackerLevel}`);
  html += row('Block', `−${Math.round(d.blockReduction * 100)}%`, 'held, before armor');
  if (d.regen) html += row('Regen', `+${num(d.regen)} HP/s`);
  if (d.lifesteal) html += row('Lifesteal', `+${Math.round(d.lifesteal * 100)}%`);

  const m = s.mobility;
  html += sec('Mobility');
  // GEAR_TOTAL_CAPS (shared/items.js): the sheet shows the capped total and says so in plain words.
  const mv = m.moveSpeedBonus ? ` <span style="color:#3f7a22;font-size:11px">+${Math.round(m.moveSpeedBonus * 100)}%${m.moveSpeedCapped ? ' (capped)' : ''}</span>` : '';
  html += row('Move speed', `${num(m.walkSpeed)}${mv}`, `${num(m.sprintSpeed)} sprinting`);
  html += row('Stamina', `${Math.round(m.stamina ?? m.maxStamina)} / ${m.maxStamina}`);
  html += row('Burrow Dash', m.dashUnlocked ? 'unlocked' : 'locked', m.dashUnlocked ? `${(m.dashCooldownMs / 1000).toFixed(0)}s cooldown` : 'Act II reward');

  const p = s.progression;
  html += sec('Progress');
  html += row('Level', `${p.level}`);
  if (p.xpNeeded) html += row('XP', `${p.xp} / ${p.xpNeeded}`, `${Math.max(0, p.xpNeeded - p.xp)} to next`);
  html += row('Acorns', `🌰 ${p.acorns}`);
  if (p.deepest > 0) html += row('Deepest landing', `🕳️ ${p.deepest}`);
  // The Endless Climb's mirror of the row above, and rendered only when the server sends it:
  // `highest` is absent for every character who has never climbed, and an `undefined > 0` is
  // false, so a client running against a server that predates the field simply shows nothing.
  if (p.highest > 0) html += row('Highest bough', `☁️ ${p.highest}`);
  if (p.summited) html += row('First Drey', '🌅 Climbed the whole Eldertree'); // W10-B/E8: the ascending mirror of Deepest (E5)
  if (p.mountainlord) html += row('Mountainlord', '🦅 Felled Stormcrown'); // W10-B/E9: the Stonebough Spur superboss
  // THE TREE LOOK (the tree-look lane): the form rides your own look (look.form, server-set from your
  // unlocks), which this client already holds, so the line needs no stats field of its own
  if (ctx.state.myLook && ctx.state.myLook.form === 'tree') html += row('Tree squirrel', '🌳 Answered the tree calling');
  if (p.xpBonus) html += row('XP bonus', `+${Math.round(p.xpBonus * 100)}%${p.xpBonusCapped ? ' (capped)' : ''}`);
  if (p.findRadius) html += row('Pickup radius', `+${num(p.findRadius)}`);

  // BGS-2: gear-set progress (plan §4.2). One row per set the player owns any piece of, so the
  // chase is legible here instead of only in four separate tooltips. `worn` is what actually pays
  // the bonus; `found` counts the pack too. setProgress() is the pure half, unit-tested in
  // test/setstip.mjs. Every string here is author-capable (a custom base can rename a set piece,
  // and the affix label is composed from the table), so all of it goes through escapeHtml.
  const setRows = setProgress(ctx?.state?.equip, ctx?.state?.inv);
  if (setRows.length) {
    html += sec('Gear sets');
    for (const g of setRows) {
      const live = g.bonuses.filter((b) => b.active);
      const tag = live.length
        ? ` <span style="color:var(--set-accent);font-size:11px">${escapeHtml(live.map((b) => b.label).join(' · '))}</span>`
        : '';
      html += row(
        `<span style="color:var(--set-accent)">${escapeHtml(g.name)}</span>`,
        `${escapeHtml(g.worn)}/${escapeHtml(g.total)} worn${tag}`,
        g.held > g.worn ? `${escapeHtml(g.held)}/${escapeHtml(g.total)} found` : '',
      );
    }
  }

  const body = document.createElement('div');
  body.className = 'stat-sheet';
  html += '</section></div>';
  body.innerHTML = html;
  w.appendChild(body);
  wireClose(w);
}

// ---- Quests ----
export function renderQuests() {
  const w = el('win-quests');
  const q = ctx.state.quests;
  // PAPER: the journal TAB is the paper — the panel body is a torn sheet with the chapter
  // heading written on it, and the pages lie on it. It never wears the dark glass, so the
  // class is unconditional here (unlike #win-npc, which is shared with eleven other tenants
  // and therefore has to be told on every render — see npcWin).
  w.classList.add('is-parchment');
  // ACT III FOLD — the subtitle names the ACT rather than hard-coding "The Hollowing", because the
  // spine now runs through four of them and the first act's name stopped being the story's name.
  // `act` is an optional additive field on the quests frame (server/quests.js publicQuests, resolved
  // from shared/acts.js), so a frame from a server that predates it still renders: the fallback is
  // Act I's name, which is where a player with no act on their frame is standing. The `|| 21` twin
  // is the chapter-count fallback (was `|| 8`) and is dead the moment any server frame arrives.
  w.innerHTML = windowHeader('QUEST JOURNAL', `Chapter ${q.chapter}/${q.chapters || 21} · ${q.act || 'The Hollowing'} · ${countNoun(q.done, 'quest')} completed`, 'win-quests');
  if (!q.active.length) {
    // …which is also why this line can no longer be inked with the dark-panel --ink-soft.
    w.innerHTML += '<div class="quest-empty">No active quests. Sprig by the burrow can point you to Old Burr in the Heart of the Oak, and the noticeboard always needs paws.</div>';
  }
  // PAPER: the journal is a SHELF OF PAGES, not a stack of strips. The old row was a
  // 591 × 81px band (aspect 7.3 : 1) whose text column could hold 72 characters — the
  // shape the owner called "too horizontal", with an Abandon button on its right
  // shoulder. The shelf is ONE CENTRED COLUMN of 27rem leaves (see the stylesheet for
  // why two-up cannot work in a 594px body), which holds the column to ~52 characters
  // and lets the dark frame either side of it read as the desk the page lies on.
  const shelf = document.createElement('div');
  shelf.className = 'quest-shelf';
  w.appendChild(shelf);
  // The tracked quest the stall hint is about, if any (see renderTracker): its page says what the
  // Abandon beside it is for, and is the one scrolled into view.
  const stalledId = ctx.quests?.stalledId ? ctx.quests.stalledId() : null;
  let stalledRow = null;
  for (const quest of q.active) {
    const row = document.createElement('div');
    row.className = 'quest-leaf is-page' + (quest.id === stalledId ? ' is-stalled' : '');
    if (quest.id === stalledId) stalledRow = row;
    const kind = quest.kind || quest.goal?.kind;
    const where = kind === 'gather' ? 'turn in at source' : '';
    // ONBOARDING P1 §5c: questText picks the touch-vocabulary twin when the server shipped one
    // (tutReturn's equip instruction) — the journal is where a player re-reads that instruction
    // after the dialog is closed, so it has to be right here too, not just in the dialog.
    //
    // The level moved out of the title and into the page's foot: same words, but the
    // heading is now one line of display type over the scribe's rule instead of a title
    // with a green parenthetical hanging off it.
    row.innerHTML = `<div class="rname">${escapeHtml(quest.name)}</div><div class="rsub">${escapeHtml(questText(quest) || '')}</div>
      <div class="quest-prog">${escapeHtml(goalLine(quest, goalNames()))}${where ? ` · ${escapeHtml(where)}` : ''}</div>`;
    const foot = document.createElement('div');
    foot.className = 'leaf-foot';
    const lvl = document.createElement('span');
    lvl.className = 'leaf-lvl';
    lvl.textContent = quest.lvl ? `Lv ${quest.lvl}+` : '';
    const ab = document.createElement('button');
    ab.textContent = 'Abandon';
    ab.title = 'Drop this quest (delivery quests surrender their parcel)';
    ab.addEventListener('click', () => ctx.send({ t: 'qabandon', id: quest.id }));
    foot.append(lvl, ab);
    if (quest.id === stalledId) {
      const why = document.createElement('div');
      why.className = 'leaf-stall';
      why.textContent = 'Stuck? Abandon it here, then take it again where you found it.';
      row.appendChild(why);
    }
    row.appendChild(foot);
    shelf.appendChild(row);
  }
  wireClose(w);
  stalledRow?.scrollIntoView?.({ block: 'nearest' });
}

// #8 (WP-3B): the tracker is now a compact, collapsible, click-to-track list —
// distinct from the full journal (`win-quests`, `J`). Progress mirrors what the
// journal already shows: `quest.n`/`quest.need` come straight from the server's
// `publicQuests` and are live for EVERY kind including gather (questProgress()
// increments `st.n` on gather same as kill — server/quests.js) — so no separate
// client-side counting is needed here, we just render the same numbers.
// ── THE TRACKER'S READY STATE ────────────────────────────────────────────────
// Owner, live, on the camera beat: "look around 1/1 part of quest unclear how to complete".
//
// He was right and the tracker was the layer that failed him. tutLook's goal is MET the instant
// you turn the camera — the row says 1/1 — but the beat is turned in AT BURRNIP by proximity,
// and nothing on screen said so. A counter that has stopped counting and a quest that has not
// finished is a contradiction, and a player reads a contradiction as a bug in the game.
//
// So a row whose count is met stops showing the count and shows the ERRAND instead: `✓ Talk to
// Burrnip`. Three things have to be true for that, and all three come off the wire already:
//   · the goal is met — `n >= need`, the same comparison server/quests.js's questReady makes;
//   · it is not `auto` — an auto beat turns in on the spot, so the client never sees this state
//     for one (the server's autoTurnIn fires inside the same questProgress call that met the
//     count, and only THEN syncs). Nothing here needs to know about `auto`, which is why the
//     server needs no new field: the state is simply unreachable for those beats;
//   · somebody is holding the other end. `giver` rides on publicQuests already; a quest with no
//     giver is a board job, and the board is where it goes back to.
//
// THE NAME, NOT THE KEY. `giver` is a flat key ('burrnip'), and the display name lives on the
// NPC record the client already holds — the same key→record lookup minimap.js's findNpcByKey
// does. It is re-done here rather than imported because minimap.js imports THIS module: ui.js
// stays upstream of it, and state.js is a leaf both can read. Correct-or-omit, as everywhere
// else in this codebase: an NPC who is not in this zone has no name we can trust, so the row
// says `✓ Ready to hand in` rather than inventing one.
const goalNames = () => ({ enemy: ctx.enemyName, zone: ctx.zoneName, item: (b) => BASES[b]?.name });
const GIVER_HOME = { noticeboard: 'the noticeboard' };
function giverName(key) {
  if (!key) return null;
  if (GIVER_HOME[key]) return GIVER_HOME[key];
  for (const rec of store.npcs.values()) if (rec?.data?.key === key) return rec.data.name;
  return null;
}
export function readyLine(quest) {
  if (!quest) return null;
  const need = Number(quest.need ?? 1);
  if (!((Number(quest.n) || 0) >= need)) return null;
  const who = giverName(quest.giver);
  return who ? `✓ Talk to ${who}` : '✓ Ready to hand in';
}

// THE ROW COUNT IS NOT A STYLE, so crossing the compact breakpoint has to re-RENDER rather than
// re-lay-out. hud.js's applyViewportTier fires `sqw:hudtier` on the edge (not on every resize),
// and this is the listener. Guarded on `ctx` because the tier can flip on the title screen, long
// before ui.init() has handed this module the quest state.
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('sqw:hudtier', () => { if (ctx?.state?.quests) renderTracker(); });
}
// A static string, deliberately: nothing server-supplied reaches it (test/xss.mjs scans the row).
const TRACKER_STALL_LINE = '<div class="tq-stall"><span>Stuck? You can abandon it and take it again.</span>'
  + '<button type="button">Open journal</button></div>';
export function renderTracker() {
  const t = el('tracker');
  const q = ctx.state.quests;
  if (!q.active.length) {
    t.style.display = 'none';
    return;
  }
  t.style.display = 'block';
  const collapsed = localStorage.getItem('sqwTracker') === 'collapsed';
  const trackedId = ctx.quests?.trackedId ? ctx.quests.trackedId() : null;
  // THE STALL HINT outside the tutorial (coach.js / stall.js): 60 s of focused play with no progress
  // on the tracked quest grows its row a quiet line pointing at the retry the game already has, the
  // journal's Abandon. It never abandons anything itself: a quest is only ever dropped by the
  // player's own click on that page.
  const stalledId = ctx.quests?.stalledId ? ctx.quests.stalledId() : null;
  let html = `<div class="t-head" id="t-toggle"><span class="t-arrow">${collapsed ? '▸' : '▾'}</span><span class="t-title">QUESTS</span></div>`;
  if (!collapsed) {
    const one = document.body.classList.contains('touch')
      || document.body.classList.contains('compact-hud');
    const rows = one
      ? [...q.active].sort((a, b) => (b.id === trackedId ? 1 : 0) - (a.id === trackedId ? 1 : 0)).slice(0, 1)
      : q.active.slice(0, 3);
    html += rows.map((quest) => {
      const kind = quest.kind || quest.goal?.kind;
      // THE READY STATE. Owner, live: "look around 1/1 part of quest unclear how to complete."
      // A met counter that still needs carrying somewhere reads as a bug, not as a step — see
      // readyLine above for why the row has to change WORDS rather than just go green.
      const ready = kind === 'deliver' ? null : readyLine(quest);
      const prog = ready || goalLine(quest, goalNames());
      // `tracked` carries the row's WHOLE class suffix, and that is deliberate rather than
      // stylistic: test/xss.mjs scans this template and exempts exactly one binding by name,
      // because it is the one that is code-authored (' tracked' / ' is-ready') and can never be
      // server data. A second raw hole here would have to argue for its own exemption.
      const tracked = (quest.id === trackedId ? ' tracked' : '') + (ready ? ' is-ready' : '');
      // SEC-XSS: the tracker was the one quest sink still interpolating raw. The journal
      // (renderQuests), the dialog (renderDialog) and the enemy tooltip (hud.js) all escape
      // the same `name`; this row did not, and it interpolated `quest.id` straight into a
      // QUOTED ATTRIBUTE besides — a breakout position, not just a content one. Latent only
      // while every quest name is code-authored; live the day a name becomes data (the
      // quest-editor plan's §6). escapeHtml covers both positions, and the browser decodes
      // the entities back out of the attribute, so `row.dataset.id` below still reads the
      // original id.
      return `<div class="tq${tracked}" data-id="${escapeHtml(quest.id)}"><div class="tqn">${escapeHtml(quest.name)}</div><div class="tqp">${escapeHtml(prog)}</div></div>` + (quest.id === stalledId ? TRACKER_STALL_LINE : '');
    }).join('');
  }
  t.innerHTML = html;
  el('t-toggle').addEventListener('click', () => {
    localStorage.setItem('sqwTracker', collapsed ? 'expanded' : 'collapsed');
    renderTracker();
  });
  t.querySelector('.tq-stall button')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!isTabActive('win-quests')) toggleWindow('win-quests', renderQuests);
  });
  if (!collapsed && ctx.quests?.onTrack) {
    for (const row of t.querySelectorAll('.tq')) {
      row.addEventListener('click', () => ctx.quests.onTrack(row.dataset.id)); // callback re-renders (+ recomputes the WP-3A locator)
    }
  }
}

// ---- Professions ----
// THE CRAFT HALL. Three plain list rows used to carry the three trades, which made them
// read as three settings rather than three crafts. Each is now a CARD WEARING ITS OWN
// MATERIAL — Foraging is the basket, Tinkering the workbench slate, Nutsmithing the anvil
// face — the same three materials their windows wear, so the tab that hands you a trade
// and the window you work it in are recognisably the same thing.
//
// Foraging's card is also the ONE place Foraging gets a window of its own: it has no
// bench to stand at, so the basket is where its harvest is laid out (the spread below).
export function renderProfs() {
  const w = el('win-profs');
  const p = ctx.state.profs;
  w.className = 'window panel';
  delete w.dataset.craft;
  w.innerHTML = windowHeader('PROFESSIONS', `Pick two trades (${p.picked?.length || 0}/2 chosen)`, 'win-profs');
  for (const key of ['forage', 'tinker', 'nutsmith']) {
    const def = CRAFTS[key];
    const card = document.createElement('div');
    card.className = 'craft-card';
    card.dataset.craft = key;
    const known = p.picked?.includes(key);
    const lv = p.levels?.[key];

    const head = document.createElement('div');
    head.className = 'cc-head';
    head.appendChild(craftMark(key));
    const nm = document.createElement('div');
    nm.className = 'cc-name';
    nm.innerHTML = `${escapeHtml(def.name)}${known ? ` <span class="cc-lv">Lv ${lv?.lv || 1}${lv?.next ? ` · ${lv.into}/${lv.next} xp` : ' · max'}</span>` : ''}`;
    head.appendChild(nm);
    card.appendChild(head);
    const scene = document.createElement('div');
    scene.className = 'cc-scene';
    scene.innerHTML = CRAFT_SCENE[key];
    card.appendChild(scene);

    const sub = document.createElement('div');
    sub.className = 'cc-sub';
    sub.textContent = def.blurb;
    card.appendChild(sub);
    if (!known) { // before you choose: a look at what the trade handles
      const takes = document.createElement('div');
      takes.className = 'cc-takes';
      takes.innerHTML = `<span>${key === 'forage' ? 'You gather' : 'You work with'}</span>${def.mats.filter((b) => BASES[b]).map((b) => `<b class="cc-mat"><i aria-hidden="true">${iconHtml({ b })}</i>${escapeHtml(matName(b))}</b>`).join('')}`;
      card.appendChild(takes);
    }

    if (known && lv?.next) {
      const bar = document.createElement('div');
      bar.className = 'cc-bar';
      const fill = document.createElement('i');
      fill.style.width = `${Math.max(2, Math.min(100, Math.round((lv.into / lv.next) * 100)))}%`;
      bar.appendChild(fill);
      card.appendChild(bar);
    }

    // THE SPREAD: this craft's stock, laid out rather than listed. On the basket it is the
    // forager's haul on the cloth; on the two benches it is the stock those recipes spend.
    // Drawn from the same Larder ledger the craft windows read, so the three surfaces can
    // never disagree about what you hold.
    if (known) {
      const held = def.mats.filter((b) => BASES[b] && larderHave(b) > 0);
      const spread = document.createElement('div');
      spread.className = 'cc-spread';
      if (held.length) {
        for (const b of held) {
          const chip = document.createElement('span');
          chip.className = 'cc-chip';
          chip.innerHTML = `<span class="cc-ico">${iconHtml({ b })}</span>${escapeHtml(matName(b))} <span class="cc-q">×${larderHave(b)}</span>`;
          bindItemTip(chip, () => ({ b, q: larderHave(b), larder: true }));
          spread.appendChild(chip);
        }
      } else {
        const none = document.createElement('span');
        none.className = 'cw-empty';
        none.style.marginTop = '0';
        none.textContent = key === 'forage' ? 'Nothing gathered yet.' : 'No stock for this bench yet.';
        spread.appendChild(none);
      }
      card.appendChild(spread);
    }

    const canSwap = !!p.swap && p.swap !== key;
    const full = (p.picked?.length || 0) >= 2;
    if (!known && (!full || canSwap)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'craft-go';
      btn.textContent = full ? 'Trade for this' : 'Learn';
      btn.addEventListener('click', () => ctx.send({ t: 'profpick', prof: key }));
      card.appendChild(btn);
    }
    w.appendChild(card);
  }
  wireClose(w);
}

// ---- Leaderboard ----
export function renderRanks(rows = []) {
  const w = el('win-ranks');
  w.innerHTML = windowHeader('TOP SQWIRLS', 'The mightiest hoarders of the realm', 'win-ranks');
  // The first three stand on sawn stumps, the rest on slips of paper under them. With nobody there the stumps wait.
  // SEC-XSS: `r.name` is a PLAYER name. Safe today only because the join-time regex rejects markup, so it is escaped here
  // too, and this page can't become the sink if that regex ever loosens.
  // TOP SQWIRL: `r.top` is the server's own answer (game.js topSqwirlName), present on exactly one row, so the crown and the
  // title are never derived from the row INDEX: a tie is settled by a rule the index cannot see, and rank 1 and the crown
  // must never disagree.
  const me = store.me?.name;
  const deeds = (r) => [`<span class="rk-chip"><svg aria-hidden="true"><use href="#i-sword"/></svg>${countNoun(r.kills, 'kill')}</span>`, `<span class="rk-chip"><svg aria-hidden="true"><use href="#i-acorn"/></svg>${Number(r.acorns) || 0}</span>`,
    r.deepest ? `<span class="rk-chip">Depths ${Number(r.deepest)}</span>` : '', r.highest ? `<span class="rk-chip">Climb ${Number(r.highest)}</span>` : '', r.summited ? '<span class="rk-chip is-deed">Summited</span>' : '', r.mountainlord ? '<span class="rk-chip is-deed">Mountainlord</span>' : ''].join('');
  const crown = '<svg class="rk-crown" viewBox="0 0 32 22" aria-hidden="true"><path d="M3 19 1.6 5.5l7.6 5.4L16 1.8l6.8 9.1 7.6-5.4L29 19Z" fill="#ffcf3f" stroke="#7a4a10" stroke-width="1.8" stroke-linejoin="round"/><circle cx="16" cy="14.6" r="2.2" fill="#d8432c"/></svg>';
  const on = (r) => (r.online ? '<i class="rk-on" title="Online now"></i>' : '');
  const pod = document.createElement('div');
  pod.className = 'rk-podium' + (rows.length ? '' : ' is-bare');
  pod.innerHTML = [1, 0, 2].map((i) => {
    const r = rows[i];
    return `<div class="rk-step at-${i + 1}${r && r.name === me ? ' is-me' : ''}"><div class="rk-who">${r ? `${r.top ? `<span title="Top Sqwirl">${crown}</span>` + '<span class="rk-title">Top Sqwirl</span>' : ''}<b>${on(r)}${escapeHtml(r.name)}</b><span>Level ${Number(r.level) || 1}</span>` : '<b class="rk-free">Unclaimed</b>'}</div>${r?.look ? `<canvas class="rk-pic" data-at="${i}"></canvas>` : ''}<div class="rk-stump"><span>${i + 1}</span></div>${r ? `<div class="rk-chips">${deeds(r)}</div>` : ''}</div>`;
  }).join('');
  w.appendChild(pod);
  for (const c of pod.querySelectorAll('.rk-pic')) { const i = +c.dataset.at, r = rows[i]; if (!ctx.portraitChampion?.(c, r.look, r.eq, [0, 0.5, -0.5][i])) c.remove(); } // the two beside look in at the winner
  rows.slice(3).forEach((r, k) => {
    const row = document.createElement('div');
    row.className = 'rk-row' + (r.name === me ? ' is-me' : '');
    row.innerHTML = `<span class="rk-n">${k + 4}</span><div class="rk-main"><b>${on(r)}${escapeHtml(r.name)}${r.top ? ' <span class="rk-title">Top Sqwirl</span>' : ''}</b><div class="rk-chips">${deeds(r)}</div></div><span class="rk-lv">Lv ${Number(r.level) || 1}</span>`;
    w.appendChild(row);
  });
  if (!rows.length) { const p = document.createElement('p'); p.className = 'beast-rest'; p.textContent = 'Places go by level, then by XP.'; w.appendChild(p); }
  wireClose(w);
}

// ---- Bestiary (#10) ----
// A "seen enemies" journal. The server (game.handleBestiary → enemies.bestiaryFor)
// delivers a catalog of only the types you've KILLED, revealed progressively by kill
// count, plus how many remain undiscovered. This function only formats — every fact
// (name/level/weakness/stats) is server-authoritative, sourced from ENEMY_TYPES.
// Opened via net.js on the {t:'bestiary'} response, toggled like the leaderboard.
export function showBestiary(msg) {
  toggleWindow('win-bestiary', () => renderBestiary(msg));
}

// A level-banded swatch colour so each creature reads at a glance (bosses gold).
function bestiarySwatch(lv, boss) {
  if (boss) return '#e0b84c';
  if (lv <= 3) return '#74af4c';
  if (lv <= 7) return '#4caf9a';
  if (lv <= 13) return '#5a8ad0';
  if (lv <= 21) return '#9a6ad0';
  return '#d0604c';
}

// Whose shadows fill the pages still to come: ordinary creatures, in about the order you meet them. No boss is among them.
const SHADES = 'fieldmouse dungbeetle rat thornling spider spiderling broodspider bat rootling thornbeast hornet shrike rotgrub gloomcrawler'.split(' ');
export function renderBestiary(msg = { total: 0, discovered: 0, entries: [], reveal: { NAME: 1, HINT: 5, STATS: 20 } }) {
  const w = el('win-bestiary');
  const rev = msg.reveal || { NAME: 1, HINT: 5, STATS: 20 };
  const total = msg.total || 0;
  const discovered = msg.discovered || (msg.entries ? msg.entries.length : 0);
  w.innerHTML = windowHeader('BESTIARY', 'Every creature you have felled.', 'win-bestiary');

  const body = document.createElement('div');
  body.className = 'beast-book';
  let html = `<div class="beast-count"><i style="width:${total ? Math.round((discovered / total) * 100) : 0}%"></i><span>${discovered} of ${total} found</span></div><div class="beast-grid">`;
  for (const e of msg.entries || []) {
    const initial = (e.name || '?').replace(/^(the\s+)/i, '').trim().charAt(0).toUpperCase() || '?';
    const more = !e.hint ? `Fell ${Math.max(0, (rev.HINT || 5) - e.count)} more to learn its weakness`
      : !e.stats ? `Fell ${Math.max(0, (rev.STATS || 20) - e.count)} more for its numbers` : '';
    const st = e.stats;
    html += `<article class="beast${e.boss ? ' is-boss' : ''}" style="--band:${bestiarySwatch(e.lv, e.boss)}">
      <div class="beast-pic"><canvas data-beast="${escapeHtml(e.type)}"></canvas><span class="initial">${escapeHtml(initial)}</span><em>Lv ${escapeHtml(e.lv)}</em></div>
      <div class="beast-name">${escapeHtml(e.name)}</div><div class="beast-tally">${escapeHtml(e.count)} felled</div>
      ${e.hint ? `<div class="beast-hint">${escapeHtml(e.hint)}</div>` : ''}${st ? `<div class="beast-stats"><span><b>${escapeHtml(st.hp)}</b> health</span><span><b>${escapeHtml(st.dmg)}</b> damage</span><span><b>${escapeHtml(st.speed)}</b> speed</span><span><b>${escapeHtml(st.xp)}</b> xp</span></div>` : ''}${more ? `<div class="beast-more">${more}</div>` : ''}</article>`;
  }
  // Undiscovered kinds: a few shadowed cards and one count. Never named, so nothing is spoiled.
  const unknown = Math.max(0, total - discovered);
  const shown = Math.min(unknown, Math.max(4, 12 - discovered)); // enough to fill the page: an album with places to fill
  const met = new Set((msg.entries || []).map((e) => e.type)), shades = SHADES.filter((t) => !met.has(t));
  for (let i = 0; i < shown; i++) html += `<article class="beast is-unknown"><div class="beast-pic">${shades[i] ? `<canvas data-beast="${shades[i]}"></canvas>` : ''}<svg class="initial" aria-hidden="true"><use href="#i-paw"/></svg></div><div class="beast-name">?</div></article>`;
  html += '</div>';
  body.innerHTML = html;
  w.appendChild(body);
  // the pictures come one a frame, so a full book never stalls the page it opens on
  const todo = [...body.querySelectorAll('canvas[data-beast]')];
  const next = () => {
    const c = todo.shift();
    if (!c || !c.isConnected) return;
    if (ctx.portraitBeast?.(c, c.dataset.beast)) c.parentElement.classList.add('has-pic');
    if (todo.length) requestAnimationFrame(next);
  };
  if (todo.length && typeof requestAnimationFrame === 'function') requestAnimationFrame(next);
  wireClose(w);
}

// ---- NPC windows (shop / dialog / bank / craft / mirror / board) ----
// Append a non-interactive note as a real DOM node. NEVER use `innerHTML +=`
// after attaching button listeners — it re-parses the window and silently
// destroys every event listener (this was the dead-Deliver-button bug).
// `ink` draws the note as the NPC speaking rather than as the client instructing: faint, italic,
// the same ink the window's idle line is set in. Used by the per-NPC shop `note` (§2.5).
//
// It is a CLASS carrying no colour of its own, and that is the point. The first cut wrote
// `opacity: 0.78` inline over `.subtitle`, which measures 3.25 : 1 on the shop window's dark
// glass — under the 4.5 : 1 floor the paper pass holds every ink to, and an opacity multiplier
// composites against whatever ground it lands on, so it can never be measured once and trusted.
// The paper pass's own margin-note idiom is what this borrows instead: italic, set apart, in the
// GROUND'S established soft ink. That resolves per material with no second value to keep in
// step — #93805d (4.45 : 1) on the dark glass a shop counter keeps, and --paper-ink-soft if the
// window is ever wearing a sheet (index.html already inks `.is-parchment .subtitle` for both).
function appendNote(w, text, ink = false) {
  const d = document.createElement('div');
  d.className = ink ? 'subtitle note-ink' : 'subtitle';
  d.style.marginTop = '8px';
  d.textContent = text;
  w.appendChild(d);
}

// THE TURN-IN KEEPS THE CONVERSATION GOING (fix/small-batch-0927, fix 2). A Turn in or Deliver
// click closes the window as it always did; when the same NPC's next quest is waiting, the server
// answers with that NPC's window again (server/game.js handleTurnIn), so the offer is on screen with
// no second F. This latch is the client's half: it remembers WHICH window the player just turned a
// quest in at, and the render that reopens it puts focus on the offer's button, so the Accept is
// ready for Enter and Space as well as a click. Only for that window and only for a few seconds,
// so a window the player did not just act in never takes focus away from anything (the chat box).
let turnedInAt = null;   // { key, at } of the last Turn in / Deliver click
const TURNIN_REOPEN_MS = 5000;
function noteTurnIn(key) { turnedInAt = { key, at: performance.now() }; }
function focusOfferAfterTurnIn(btn, key) {
  const t = turnedInAt;
  turnedInAt = null;
  if (!btn || btn.disabled || !t || t.key !== key || performance.now() - t.at > TURNIN_REOPEN_MS) return;
  btn.focus({ preventScroll: true });   // preventScroll: see renderQuestGiven, it is load-bearing on a short screen
}

// Delivery turn-in rows — the "second interaction mode" that layers onto any
// NPC a quest parcel is addressed to (shop, bank, or dialog).
function appendDeliveries(w, deliveries, npcKey) {
  for (const qid of deliveries || []) {
    const row = document.createElement('div');
    row.className = 'list-row';
    row.innerHTML = '<div class="grow rname">📦 You have a parcel for me!</div>';
    const btn = document.createElement('button');
    btn.className = 'gold';
    btn.textContent = 'Deliver';
    btn.addEventListener('click', () => {
      ctx.send({ t: 'qturnin', id: qid, where: npcKey });
      noteTurnIn(npcKey);   // fix 2: the server may reopen this NPC's window at their next offer
      w.style.display = 'none';
    });
    row.appendChild(btn);
    w.appendChild(row);
  }
}

// ---- Main menu (Settings / Controls / Character) ----
let menuTab = 'settings';
// C10: the armed keydown listener during a key rebind (null = none). Tracked so it can
// always be cancelled — the old boolean `rebinding` flag left an abandoned rebind (click a
// control, then close the menu without pressing a key) attached to `window` forever, so the
// next keystroke anywhere (e.g. in chat) got captured and bound.
let activeRebind = null;
function cancelRebind() { if (activeRebind) { window.removeEventListener('keydown', activeRebind, true); activeRebind = null; } }

// ---------------------------------------------------------------------------
// LEAVING THE GAME
// ---------------------------------------------------------------------------
// The owner's report, playing as a guest through "Jump in and play": "missing controls to exit
// the game now (at least in just play mode); where are those buttons supposed to be?"
//
// They were three steps in and behind the wrong word. ☰ (or Esc) opens the panel, its ⚙ tab is
// this menu, the menu's Character tab is the third click, and the LAST button on that tab said
// "Log out". A guest has no account to log out OF, so the one sentence that meant "get me out of
// here" was the one sentence they had no reason to read. So:
//
//   · the exit is a top-level entry ON the menu, above the three tab bodies, so it is on screen
//     the moment the menu is open whichever tab the player left it on — one click after ☰;
//   · #acct-logout keeps its id (main.js's account card and the tests both name it) and wears the
//     same words, so the two entries can never disagree about what the button does;
//   · BOTH run through leaveGame, and ctx.account.logout() is called from exactly one place in
//     this file. There is no second way out to drift from the first.
let leaveConfirm = false;   // guest only: the confirm card, rendered in place of the menu tabs

// The one exit. Everything that leaves the world calls this; nothing re-implements it.
function leaveNow() { ctx.account.logout(); }

function leaveGame() {
  // A saved sqwirl auto-saves every few seconds AND on the way out, so there is nothing to warn a
  // real account about: leaving is immediate, the way a quit button should be. A guest is the
  // opposite case — the session is the only copy — so they get one short confirm, and the way out
  // of it is the openClaim() the guest badge and the Character tab already offer rather than a
  // second save flow written next to this one.
  if (ctx.account.guest()) { leaveConfirm = true; renderMenu(); return; }
  leaveNow();
}

// The confirm wears the menu's own furniture (a note plus the three .menu-btn cuts the Character
// tab already uses) rather than a new window: it is a menu decision, it is reached from the menu,
// and Escape still closes the whole panel out from under it because it never leaves the panel.
function renderLeaveConfirm(body) {
  body.innerHTML = `
    <div class="menu-note">🍃 Leave now? Your guest sqwirl is not saved.</div>
    <button class="menu-btn" id="leave-claim">🍃 Save this sqwirl</button>
    <button class="menu-btn danger" id="leave-yes">Leave anyway</button>
    <button class="menu-btn ghost" id="leave-no">↩ Keep playing</button>`;
  body.querySelector('#leave-claim').addEventListener('click', () => { leaveConfirm = false; closePanel(); openClaim(); });
  body.querySelector('#leave-yes').addEventListener('click', leaveNow);
  body.querySelector('#leave-no').addEventListener('click', () => { leaveConfirm = false; renderMenu(); });
}

export function renderMenu() {
  const w = el('win-menu');
  const header = windowHeader('MENU', '', 'win-menu');
  // The confirm REPLACES the tabs rather than stacking over them: a question with two answers
  // should not share a screen with a brightness slider the player could wander off into.
  if (leaveConfirm) {
    w.innerHTML = header + '<div id="menu-body"></div>';
    wireClose(w);
    renderLeaveConfirm(w.querySelector('#menu-body'));
    return;
  }
  const tabs = [['settings', 'Settings'], ['controls', 'Controls'], ['account', 'Character']];
  let html = header;
  html += '<div class="menu-tabs">' + tabs.map(([k, label]) =>
    `<button class="menu-tab${k === menuTab ? ' on' : ''}" data-tab="${k}">${label}</button>`).join('') + '</div>';
  html += '<button class="menu-btn danger menu-leave" id="menu-leave">🚪 Leave game</button>';
  html += '<div id="menu-body"></div>';
  w.innerHTML = html;
  wireClose(w);
  w.querySelectorAll('.menu-tab').forEach((b) => b.addEventListener('click', () => { menuTab = b.dataset.tab; renderMenu(); }));
  w.querySelector('#menu-leave').addEventListener('click', leaveGame);
  const body = w.querySelector('#menu-body');
  if (menuTab === 'controls') renderControlsTab(body);
  else if (menuTab === 'account') renderAccountTab(body);
  else renderSettingsTab(body);
}

function renderSettingsTab(body) {
  const s = ctx.settings;
  const bright = s.getBrightness();
  // X-9: the band comes from world.js (BRIGHTNESS_MIN/MAX) rather than being restated here,
  // so the slider can never offer a value setBrightness would silently clamp away.
  const bRange = s.getBrightnessRange();
  const audio = s.getAudio();
  // four slips of paper, like the Specs page: picture, sound, your sqwirl and the town, the view
  const slide = (id, val, name, now, lo, hi, at) => `
    <div class="set-row">
      <label>${name} <span class="set-val" id="${val}">${now}</span></label>
      <input type="range" id="${id}" min="${lo}" max="${hi}" step="0.05" value="${at}" aria-label="${name}">
    </div>`;
  const asPct = (v) => Math.round(v * 100) + '%';
  body.innerHTML = `<div class="stat-slips set-slips">
    <section class="stat-slip"><h4>Sound</h4>
    ${slide('set-vol-master', 'vol-master-val', 'Everything', audio.muted ? 'Muted' : asPct(audio.masterVol), 0, 1, audio.masterVol)}
    ${slide('set-vol-music', 'vol-music-val', 'Music', asPct(audio.musicVol), 0, 1, audio.musicVol)}
    ${slide('set-vol-ambience', 'vol-ambience-val', 'Wind and woods', asPct(audio.ambienceVol), 0, 1, audio.ambienceVol)}
    ${slide('set-vol-sfx', 'vol-sfx-val', 'Effects', asPct(audio.sfxVol), 0, 1, audio.sfxVol)}
    <label class="set-check"><input type="checkbox" id="set-mute" ${audio.muted ? 'checked' : ''}> Mute all sound</label>
    <label class="set-check"><input type="checkbox" id="set-ambient" ${audio.ambient ? 'checked' : ''}> Ambient town sounds</label>
    </section>
    <section class="stat-slip"><h4>Picture</h4>
    ${slide('set-bright', 'bright-val', 'Brightness', asPct(bright), bRange[0], bRange[1], bright)}
    <div class="menu-note">100% is how each place is meant to look. Turn it up if you play in bright light.</div>
    </section>
    <section class="stat-slip"><h4>Town and sqwirl</h4>
    <label class="set-check"><input type="checkbox" id="set-chatter" ${s.getAmbientChatter() ? 'checked' : ''}> Ambient chatter</label>
    <div class="menu-note">Townsfolk mutter as they go about the Drey. Their words pop up over their heads and stay out of the chat.</div>
    <label class="set-check"><input type="checkbox" id="set-cheekcargo" ${ctx.state.cheekCargo ? 'checked' : ''}> Show your haul (cheeks, or an acorn in your teeth)</label>
    <div class="menu-note">${ctx.state.myLook && ctx.state.myLook.form === 'tree' ? 'A tree squirrel carries an acorn in its teeth once its pack is nearly full.' : 'Your cheeks fill up as your pack does.'} This is what others see on you. It is saved to this sqwirl.</div>
    </section>
    <section class="stat-slip"><h4>View and help</h4>
    ${document.body.classList.contains('phone-hud') && s.getFollowCam ? `<label class="set-check"><input type="checkbox" id="set-follow-cam" ${s.getFollowCam() ? 'checked' : ''}> Chase camera</label>
    <div class="menu-note">The view drops in behind your squirrel instead of looking down at the map.</div>` : ''}
    <label class="set-check"><input type="checkbox" id="set-cam-rail" ${s.getCamRail() ? 'checked' : ''}> Show the spin buttons</label>
    <div class="menu-note">Two buttons under the zoom that turn the view. You can also swipe the world to turn it.</div>
    <label class="set-check"><input type="checkbox" id="set-pitch-assist" ${s.getPitchAssist() ? 'checked' : ''}> Ease the camera back after a tilt</label>
    <label class="set-check"><input type="checkbox" id="set-invert-y" ${s.getInvertY() ? 'checked' : ''}> Invert up/down when tilting</label>
    <div class="menu-note">Swiping down looks down toward your squirrel instead of up. The <b>tilt</b> keys stay as they are.</div>
    <label class="set-check"><input type="checkbox" id="set-show-hints" ${ctx.hints.enabled() ? 'checked' : ''}> Controls reference (?)</label>
    <div class="menu-note">A card in the corner that lists every control.</div>
    </section></div>
    <div class="menu-note">Everything here is saved on this device, unless it says otherwise.</div>`;
  const bEl = body.querySelector('#set-bright');
  bEl.addEventListener('input', () => {
    const v = s.setBrightness(parseFloat(bEl.value));
    body.querySelector('#bright-val').textContent = Math.round(v * 100) + '%';
  });
  const pct = (v) => Math.round(v * 100) + '%';
  const masterEl = body.querySelector('#set-vol-master');
  masterEl.addEventListener('input', () => {
    const v = s.setMasterVolume(parseFloat(masterEl.value));
    body.querySelector('#vol-master-val').textContent = v === 0 ? 'Muted' : pct(v);
    body.querySelector('#set-mute').checked = v === 0; // dragging up from 0 unmutes
  });
  const musicEl = body.querySelector('#set-vol-music');
  musicEl.addEventListener('input', () => {
    body.querySelector('#vol-music-val').textContent = pct(s.setMusicVolume(parseFloat(musicEl.value)));
  });
  const ambEl = body.querySelector('#set-vol-ambience');
  ambEl.addEventListener('input', () => {
    body.querySelector('#vol-ambience-val').textContent = pct(s.setAmbienceVolume(parseFloat(ambEl.value)));
  });
  const sfxEl = body.querySelector('#set-vol-sfx');
  sfxEl.addEventListener('input', () => {
    body.querySelector('#vol-sfx-val').textContent = pct(s.setSfxVolume(parseFloat(sfxEl.value)));
  });
  body.querySelector('#set-mute').addEventListener('change', (e) => {
    const muted = s.setMute(e.target.checked);
    e.target.checked = muted;
    body.querySelector('#vol-master-val').textContent = muted ? 'Muted' : pct(s.getAudio().masterVol);
  });
  body.querySelector('#set-ambient').addEventListener('change', (e) => {
    e.target.checked = s.setAmbient(e.target.checked);
  });
  // LIVING DREY P2 — ambient NPC chatter. Same two-way shape as the checkboxes below: the
  // rendered `checked` comes from the live pref and the setter's return is written back, so the
  // box can never show a state fx.js disagrees with.
  body.querySelector('#set-chatter').addEventListener('change', (e) => {
    e.target.checked = s.setAmbientChatter(e.target.checked);
  });
  // CHEEK CARGO: unlike every setting above it, this one is PER-CHARACTER and lives on the server
  // (it changes what other players see), so it goes over the wire instead of into localStorage. The
  // box is left showing the click optimistically and then corrected by the server's 'cheekcargo'
  // echo (net.js), which re-renders this tab — so a toggle that was dropped or hit the handler's
  // cooldown snaps back rather than lying.
  body.querySelector('#set-cheekcargo').addEventListener('change', (e) => {
    ctx.send({ t: 'cheekcargo', on: e.target.checked ? 1 : 0 });
  });
  // CONTROLS TOGGLE: a real two-way checkbox. #31 shipped this as a one-way "Show controls
  // hints" BUTTON — the card could be brought back from here but never sent away, so the menu
  // only ever knew half the state. It now reads and writes the same hud.setControlsHint the
  // card's ✕ and the `?` hotkey use, and takes its checked value from the live pref on every
  // render (this tab re-renders each time the panel opens), so it can't show a stale answer.
  // Pitch auto-reset. Same two-way shape as the controls-helper checkbox below it: the
  // rendered `checked` comes from the live pref (this tab re-renders on every panel open), and
  // the setter's return value is written back, so the box can never show a state main.js
  // disagrees with.
  body.querySelector('#set-cam-rail').addEventListener('change', (e) => {
    e.target.checked = s.setCamRail(e.target.checked);
  });
  // PHONE HUD only (the row is rendered only under body.phone-hud): the 🎥 button's switch.
  body.querySelector('#set-follow-cam')?.addEventListener('change', (e) => {
    e.target.checked = s.setFollowCam(e.target.checked);
  });
  body.querySelector('#set-pitch-assist').addEventListener('change', (e) => {
    e.target.checked = s.setPitchAssist(e.target.checked);
  });
  body.querySelector('#set-invert-y').addEventListener('change', (e) => {
    e.target.checked = s.setInvertY(e.target.checked);
  });
  body.querySelector('#set-show-hints').addEventListener('change', (e) => {
    e.target.checked = ctx.hints.set(e.target.checked);
  });
  renderInstallRow(body);
}

// X-4 · "Add to home screen" — the whole install surface on mobile now that the floating chip
// is gone. Deliberately a row you only meet if you go looking, at the bottom of Settings: the
// owner's decision was no chip, no overlay, no nag, and a menu row is the quietest shape that
// still keeps installing reachable. Appended (not baked into the innerHTML above) so that the
// availability check runs at render time — the browser may only fire beforeinstallprompt
// minutes into the session, and the tab re-renders every time the panel is opened.
function renderInstallRow(body) {
  // Absent, not disabled: a greyed row that can never be tapped just teaches players the menu
  // lies to them. installAvailable() is false when we're already standalone (nothing to
  // install) or when the browser gives us no prompt to drive at all (iOS Safari, iOS in-app
  // browsers, Firefox — see install.js).
  if (!install.installAvailable()) return;
  const btn = document.createElement('button');
  btn.className = 'menu-btn ghost';
  btn.id = 'set-install';
  btn.type = 'button';
  btn.textContent = '📲 Add to home screen';
  const note = document.createElement('div');
  note.className = 'menu-note';
  // Says what it buys you in the player's own terms — and names the browser bar on purpose,
  // because losing that bar is what stops a stray tap on the browser's ✕ from ending a session.
  note.textContent = 'Full screen, no browser bar. The game gets the whole screen, and there\'s no browser ✕ sitting next to the game\'s own buttons.';
  body.appendChild(btn);
  body.appendChild(note);
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    const outcome = await install.promptInstall();
    if (outcome === 'accepted') toast('Added to your home screen 🌰');
    // The event is single-use either way, so re-render: the row disappears until the browser
    // decides to offer another one, rather than sitting there as a button that does nothing.
    renderSettingsTab(body);
  });
}

function renderControlsTab(body) {
  cancelRebind(); // a fresh render (incl. close/reopen) abandons any pending rebind
  let html = '<div class="keybind-list">';
  for (const [action, label] of keybinds.ACTIONS) {
    html += `<div class="keybind-row"><span class="kb-label">${label}</span>` +
      `<button class="kb-key" data-action="${action}">${keybinds.keyName(keybinds.BIND[action])}</button></div>`;
  }
  html += '</div>';
  // The dash needs a sentence now that a shipped default is deliberately empty (attack). Without
  // one, an Attack row reading "—" looks like a bug rather than a choice — and the note is also
  // the only place that tells a player the row is theirs to fill if they want a letter for it.
  html += '<div class="menu-note">Click a control, then press the new key. Esc cancels. Arrow keys always move too. A row reading <b>None</b> has no key set: attack is <b>1</b> or left-click, and this row is a spare if you want a key of your own.</div>';
  html += '<button class="menu-btn ghost" id="kb-reset">Reset to defaults</button>';
  body.innerHTML = html;
  body.querySelectorAll('.kb-key').forEach((btn) => btn.addEventListener('click', () => startRebind(btn, body)));
  body.querySelector('#kb-reset').addEventListener('click', () => { keybinds.resetBinds(); renderControlsTab(body); });
}

function startRebind(btn, body) {
  cancelRebind(); // abandon any prior/in-progress rebind before arming a new one
  const action = btn.dataset.action;
  btn.textContent = 'press a key…';
  btn.classList.add('listening');
  const onKey = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    cancelRebind();
    if (e.code !== 'Escape') keybinds.setBind(action, e.code);
    renderControlsTab(body);
  };
  activeRebind = onKey;
  window.addEventListener('keydown', onKey, true);
}

function renderAccountTab(body) {
  const a = ctx.account;
  // SAVE THIS SQWIRL: a guest's Character tab says something different, because for a guest every
  // sentence on this card was previously a lie by omission. "Auto-saves every few seconds" is not
  // true of them, "💾 Save now" is a button net.js drops on the floor, and the last button was a way
  // to destroy an hour of play with no warning. So the guest branch replaces the note with the truth
  // and the first button with the one that changes it, and keeps the exit last where it always was.
  // LEAVING THE GAME later gave that exit its real name and a confirm of its own (see leaveGame),
  // which is why the warning no longer has to carry the whole job on its own.
  const guest = ctx.account.guest();
  body.innerHTML = `
    <div class="acct-card">
      <div class="acct-name">${escapeHtml(a.name())}</div>
      <div class="acct-sub">Level ${a.level()} · ${escapeHtml(a.zone())}</div>
    </div>
    ${guest
      ? `<div class="menu-note">🍃 You are playing as a guest. Nothing is kept when you leave.</div>
    <button class="menu-btn" id="acct-claim">🍃 Save this sqwirl</button>`
      : `<div class="menu-note">Your sqwirl saves itself every few seconds and when you leave.</div>
    <button class="menu-btn" id="acct-save">💾 Save now</button>`}
    <button class="menu-btn ghost" id="acct-resume">↩ Back to game</button>
    <button class="menu-btn danger" id="acct-logout">🚪 Leave game</button>`;
  body.querySelector('#acct-save')?.addEventListener('click', () => ctx.account.save());
  body.querySelector('#acct-claim')?.addEventListener('click', () => { closePanel(); openClaim(); });
  body.querySelector('#acct-resume').addEventListener('click', () => { closePanel(); }); // win-menu is now a panel tab — exit the whole panel
  // LEAVING THE GAME: same words and the same road as the menu's own #menu-leave entry (see
  // leaveGame). The id is unchanged on purpose — this is the button main.js's account card and
  // the existing tests know by name, and only what it SAYS and where it goes needed fixing.
  body.querySelector('#acct-logout').addEventListener('click', leaveGame);
}

// ---------------------------------------------------------------------------
// SAVE THIS SQWIRL — the claim window (#win-claim)
// ---------------------------------------------------------------------------
//
// The owner's ask: "a 'save this sqwirl' button to the game, that prompts you to add a password
// and then saves it to the permanent server? maybe it also gives you an option to change your
// name as well?" So: three fields, one button, and nothing else on the sheet.
//
// WHERE THE COPY COMES FROM. Every validation message here is the CREATOR's message, quoted
// rather than rewritten:
//   · the password floor is `passwordError('new', pass)` out of loginflow.js, which is the same
//     call title.js's startGame makes and the same string server/persistence.js CLAIM_PASS_REASON
//     carries. Three surfaces, one sentence, pinned by test/claimguest.mjs.
//   · the name floor is the creator's own "Enter your sqwirl name (2-16 characters)." (title.js).
//   · the confirm mismatch is the reset form's "The two passwords don't match." (title.js
//     submitReset). Confirm is CLIENT-ONLY, exactly as it is there: the server only ever receives
//     one password, so there is nothing for it to compare.
// Anything the client cannot know (a taken name, a look-alike, a banned one) comes back as the
// server's own `reason` and is printed on the same line, so a refusal always lands in one place.
//
// WHY THE NAME FIELD IS OPTIONAL, and prefilled. The guest is wearing a minted name they did not
// choose ("MossyAcorn"), and the moment they decide to keep this sqwirl is exactly the moment
// that name starts to matter. Prefilled with the current one means "keep it" is the default and
// costs zero taps; clearing it and typing is the rename. An UNCHANGED field sends no `name` at
// all (net.js drops it), so the server takes its own record's name and the client and server
// cannot disagree about what "unchanged" meant.
let claimBusy = false;
let claimTimer = 0;

function claimError(text) {
  const e = el('win-claim').querySelector('.claim-error');
  if (e) e.textContent = text || '';
}

// Reset the in-flight latch and re-enable the button. Called on every path out of a submit —
// the reply, the timeout, and closing the window — so the form can never be left dead.
function claimIdle() {
  claimBusy = false;
  clearTimeout(claimTimer);
  claimTimer = 0;
  const go = el('win-claim').querySelector('.claim-go');
  if (go) { go.disabled = false; go.textContent = 'Save this sqwirl'; }
}

export function openClaim() {
  // A real account has nothing to claim. Guarded here as well as on the server because the two
  // entry points (the badge, the menu) are only ever SHOWN to a guest, and a window that can be
  // reached by a stale listener should refuse rather than post a frame the server will reject.
  if (!ctx.account.guest()) return;
  const w = el('win-claim');
  w.innerHTML = windowHeader('SAVE THIS SQWIRL', 'Saving keeps your sqwirl, your gear and your quests.', 'win-claim') + `
    <div class="claim-field">
      <label for="claim-name">Name</label>
      <input id="claim-name" type="text" maxlength="16" autocomplete="off" autocapitalize="words" spellcheck="false">
      <div class="claim-hint">Keep the name you have, or pick a new one. 2 to 16 characters.</div>
    </div>
    <div class="claim-field">
      <label for="claim-pass">Password</label>
      <input id="claim-pass" type="password" maxlength="64" autocomplete="new-password">
    </div>
    <div class="claim-field">
      <label for="claim-pass2">Repeat password</label>
      <input id="claim-pass2" type="password" maxlength="64" autocomplete="new-password">
    </div>
    <div class="claim-error" aria-live="polite"></div>
    <button class="claim-go" id="claim-go" type="button">Save this sqwirl</button>`;
  // .value rather than a value= attribute: the name is the server's, but it reaches innerHTML
  // nowhere, which is the test/xss.mjs discipline applied by construction rather than by escaping.
  const nameEl = w.querySelector('#claim-name');
  nameEl.value = ctx.account.name();
  nameEl.dataset.was = nameEl.value;
  wireClose(w);
  w.querySelector('.close-x')?.addEventListener('click', claimIdle);
  w.querySelector('#claim-go').addEventListener('click', submitClaim);
  for (const id of ['claim-name', 'claim-pass', 'claim-pass2']) {
    w.querySelector('#' + id).addEventListener('keydown', (e) => { if (e.key === 'Enter') submitClaim(); });
  }
  claimIdle();
  claimError('');
  closeAll('win-claim');
  w.style.display = 'block';
  // Not focused on touch: a phone keyboard springing up over a window the player has not read yet
  // hides the note that explains what the button does. Same reasoning title.js gives for the
  // guest door not focusing a field.
  if (!document.body.classList.contains('touch')) setTimeout(() => w.querySelector('#claim-pass')?.focus(), 30);
}

function submitClaim() {
  if (claimBusy) return;
  const w = el('win-claim');
  const name = w.querySelector('#claim-name').value.trim();
  const was = w.querySelector('#claim-name').dataset.was || '';
  const pass = w.querySelector('#claim-pass').value;
  const pass2 = w.querySelector('#claim-pass2').value;
  if (name.length < 2) { claimError('Enter your sqwirl name (2-16 characters).'); return; }
  const passErr = passwordError('new', pass);
  if (passErr) { claimError(passErr); return; }
  if (pass !== pass2) { claimError('The two passwords don\'t match.'); return; }
  claimError('');
  claimBusy = true;
  const go = w.querySelector('.claim-go');
  go.disabled = true;
  go.textContent = 'Saving…';
  // An unchanged name is sent as no name at all — see the header. net.js owns the frame, and the
  // password is handed straight to it and never stored anywhere else on this side (HZ-A's client
  // mirror: nothing in this file logs, caches or re-reads it).
  ctx.claim(name === was ? null : name, pass);
  // An OLD SERVER never answers: its message switch has no default clause, so {t:'claim'} is
  // dropped in silence. That silence has to become a sentence rather than a spinner, and 10s is
  // long enough that a real scrypt behind a slow link is never mistaken for it.
  claimTimer = setTimeout(() => {
    claimIdle();
    claimError('No answer from the world. Try again in a moment.');
  }, 10000);
}

// The server's reply, routed here by net.js. net.js owns what a success means for the DEVICE
// (the saved-character record, the guest latch, the badge); this owns what it means for the
// WINDOW, which is that there is no longer a window.
export function onClaimed(msg) {
  if (!claimBusy && !msg.ok) return; // a refusal for a form the player already closed
  claimIdle();
  if (msg.ok) {
    el('win-claim').style.display = 'none';
    toast('Saved. Your sqwirl is yours now.');
    return;
  }
  if (el('win-claim').style.display !== 'block') { toast(msg.reason || 'That did not save. Try again.'); return; }
  claimError(msg.reason || 'That did not save. Try again.');
}

let shopShown = null; // the `shop` frame on screen in #win-npc, or null (npcWin clears it)
let shopPick = null; // { side: 'buy', idx } | { side: 'sell', i, b } | null; npcWin clears it with shopShown
const sellPrice = sellPriceWith(itemPrice);
function shopTile(item, side, price, picked, onPick) {
  const d = slotDiv(item, item ? onPick : null);
  d.className = side === 'buy' ? 'inv-slot shop-buy' : 'inv-slot shop-sell';
  if (!item) { d.classList.add('is-empty'); return d; }
  d.dataset.base = item.b;
  if (picked) d.classList.add('is-picked');
  if (price !== null) {
    const tag = document.createElement('span');
    tag.className = 'shop-price';
    tag.textContent = `${price}🌰`;
    d.appendChild(tag);
  } else {
    d.classList.add('is-nosale');
  }
  return d;
}
function drawShopBody(body, msg) {
  const inv = ctx.state.inv || [];
  const stock = msg.stock || [];
  shopPick = keepPick(shopPick, inv, stock);
  const repick = (p) => { shopPick = p; drawShopBody(body, msg); };
  const same = (p) => !!shopPick && shopPick.side === p.side && (p.side === 'buy' ? shopPick.idx === p.idx : shopPick.i === p.i);
  body.innerHTML = '';
  const panes = document.createElement('div');
  panes.className = 'shop-panes';

  const sp = document.createElement('section');
  sp.className = 'shop-pane is-stock';
  const sh = document.createElement('h4');
  sh.textContent = SHOP_COPY.stock;
  const sg = document.createElement('div');
  sg.className = 'inv-grid';
  stock.forEach((entry, idx) => {
    const p = { side: 'buy', idx };
    sg.appendChild(shopTile(entry.item, 'buy', tilePrice('buy', entry.item, entry, itemPrice), same(p), () => repick(p)));
  });
  sp.append(sh, sg);

  // The pack pane keeps the name `.shop-sell-box`: the coach's "no berry to sell" variant (lack)
  // reads "this pane is on screen without a Red Berry tile in it".
  const pp = document.createElement('section');
  pp.className = 'shop-pane is-pack shop-sell-box';
  const ph = document.createElement('h4');
  ph.textContent = `${SHOP_COPY.pack} · ${usedSlots(inv)} of ${inv.length}`;
  const pg = document.createElement('div');
  pg.className = 'inv-grid';
  inv.forEach((item, i) => {
    const p = item ? { side: 'sell', i, b: item.b } : null;
    pg.appendChild(shopTile(item, 'sell', item ? tilePrice('sell', item, null, itemPrice) : null, p && same(p), () => repick(p)));
  });
  pp.append(ph, pg);
  if (!inv.some(sellable)) {
    const empty = document.createElement('div');
    empty.className = 'shop-note shop-sell-empty';
    empty.textContent = SHOP_COPY.emptyPack;
    pp.appendChild(empty);
  }
  panes.append(sp, pp);
  body.appendChild(panes);

  // THE PICKED THING: its icon and name (in its rarity's colour), then its buttons.
  const pick = document.createElement('div');
  pick.className = 'shop-pick' + (shopPick ? '' : ' is-none');
  const item = shopPick ? (shopPick.side === 'buy' ? stock[shopPick.idx].item : inv[shopPick.i]) : null;
  if (!item) {
    const none = document.createElement('div');
    none.className = 'shop-note';
    none.textContent = document.body.classList.contains('touch') ? SHOP_COPY.pickNoneTouch : SHOP_COPY.pickNone;
    pick.appendChild(none);
  } else {
    const icon = document.createElement('div');
    icon.className = 'shop-pick-icon';
    icon.innerHTML = iconHtml(item);
    bindItemTip(icon, () => item);
    const name = document.createElement('div');
    name.className = 'shop-pick-name';
    const q = item.q || 1;
    name.textContent = `${itemName(item)}${shopPick.side === 'sell' && q > 1 ? ` x${q}` : ''}`;
    name.style.color = RARITIES[item.r || 0].color;
    const acts = document.createElement('div');
    acts.className = 'shop-pick-acts';
    const buttons = pickActions(shopPick, { inv, stock, npcId: msg.npcId, acorns: store.me.acorns, price: itemPrice });
    for (const a of buttons) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = { 'shop-buy-go': 'gold shop-buy-go', 'shop-sell-go': 'shop-sell-go', 'shop-sell-all': 'shop-sell-all' }[a.cls] || '';
      b.dataset.base = item.b;
      b.textContent = a.label;
      b.disabled = !!a.disabled;
      b.addEventListener('click', () => { ctx.send(a.msg); selectedSlot = -1; });
      acts.appendChild(b);
    }
    if (!buttons.length) {
      const why = document.createElement('div');
      why.className = 'shop-note';
      why.textContent = SHOP_COPY.noSale;
      acts.appendChild(why);
    }
    pick.append(icon, name, acts);
  }
  body.appendChild(pick);
}
// net.js calls this on every `inv` settle. Only the shop body is redrawn, and only while the shop
// it belongs to is the window on screen.
export function refreshShop() {
  const w = el('win-npc');
  if (!shopShown || !w || w.style.display !== 'block') return;
  const body = w.querySelector('.shop-body');
  if (body) drawShopBody(body, shopShown);
}

export function renderShop(msg) {
  const w = npcWin('shop');
  w.innerHTML = windowHeader(`${msg.name.toUpperCase()}: ${msg.title}`, '', 'win-npc');
  w.innerHTML += `<div class="npc-idle">"${escapeHtml(msg.idle)}"</div>`;
  // WP-3: the tiles route built-in emoji + custom PNG through iconHtml (slotDiv). SEC-XSS: item
  // names are not static (the item editor names a custom item anything), so the panel sets text.
  shopPick = null; // a fresh window opens on nothing picked; refreshShop keeps the pick across sales
  const body = document.createElement('div');
  body.className = 'shop-body';
  drawShopBody(body, msg);
  w.appendChild(body);
  // P12-1 P2 — a shopkeeper can hold a quest now. Placed ABOVE the deliveries and the note so the
  // offer reads as the shopkeeper speaking, not as a footnote under their stock list.
  const offerBtn = appendQuestRows(w, msg);
  appendDeliveries(w, msg.deliveries, msg.key);
  // TUTORIAL ONBOARDING §2.5 — a shopkeeper's own second line. `note` is an ADDITIVE optional
  // field on the `shop` frame (undefined for every vendor but Tansy, and JSON.stringify drops
  // undefined). Where one IS authored it is the keeper SPEAKING, so it is drawn in her voice, in
  // faint ink.
  if (msg.note) appendNote(w, `"${msg.note}"`, true);
  wireClose(w);
  closeAll('win-npc');
  w.style.display = 'block';
  shopShown = msg; // AFTER npcWin (which clears it), so refreshShop knows the window is this shop
  focusOfferAfterTurnIn(offerBtn, msg.key);
}

// ONBOARDING P1 §5c — a quest's text in the vocabulary of the device reading it.
//
// `tutReturn`'s copy is not flavour: quests.js's own header records that this codebase has no
// 'equipItem' quest kind, so that text IS the entire equip tutorial — and it said "press I to
// open your pack and click it onto your tail", which is wrong on every phone, on the player's
// FIRST equip. The server can't know the device, so (exactly as it already does for the greeter's
// `controls`) it ships both and the client picks. `textTouch` is absent on every other quest, so
// this falls straight through to `text` for all of them and needs no PROTO bump.
//
// Same `body.touch` signal the controls line above uses, for the same reason: it tracks the LAST
// INPUT DEVICE USED, and a quest text is read at the moment the player is about to act on it.
function questText(q) {
  return (q.textTouch && document.body.classList.contains('touch')) ? q.textTouch : q.text;
}

// P12-1 P2 — THE OFFER + TURN-IN BLOCK, shared by the dialog, the SHOP and the BANK windows
// (PROTO 26 (A)). One function for the same reason the server has one questWindow(): the three
// panels now render the same server-computed pair, and three copies of this would drift the first
// time one of them grew a field.
//
// DIALOG BEATS (PROTO 26 (B)): when `offer.beats` is present it is prose the player pages through
// before the Accept button appears. `text` is always beats[0] server-side, so the no-beats path
// below is exactly what shipped and a client that ignored `beats` entirely would still work.
//
// PAPER (presentation only — every branch, message and send() below is untouched):
// The rows are the SAME plain leaf everywhere now, and the WINDOW decides the material —
// which is why the `scroll` parameter this function used to take is gone, along with the
// `is-offer` cut it selected. In the dialog, npcWin('scroll') has already made #win-npc
// itself the sheet, with the turned dowels on the window, so the stylesheet strips this row
// back to bare text written straight onto it: no stock of its own, no torn edge, no shadow,
// no second pair of dowels. A scroll inside a scroll was the defect. At a shop counter or a
// bank window the same row is still a plain leaf on dark glass — a shopkeeper handing you a
// job across their stock list is not unrolling anything, and those windows keep their chrome.
function appendQuestRows(w, msg) {
  const offer = msg.offer;
  let offerBtn = null;   // returned, so a window reopened after a turn-in can focus it (fix 2)
  if (offer) {
    const row = document.createElement('div');
    row.className = 'quest-leaf';
    // The `.leaf-sheet` wrapper that used to sit here was the part the old is-offer cut
    // animated between its two dowels. The WINDOW unrolls now, so body and foot go straight
    // into the row — the wrapper had no remaining style and no remaining job.
    const foot = document.createElement('div');
    foot.className = 'leaf-foot';
    const body = document.createElement('div');
    body.className = 'grow';
    const btn = document.createElement('button');
    const pages = (Array.isArray(offer.beats) && offer.beats.length > 1) ? offer.beats : [questText(offer)];
    let page = 0;
    const draw = () => {
      const counter = pages.length > 1 ? ` <span class="quest-prog">${page + 1}/${pages.length}</span>` : '';
      body.innerHTML = `<div class="rname">⭐ ${escapeHtml(offer.name)}${counter}</div>`
        + `<div class="rsub">${escapeHtml(pages[page])}</div>`
        // The lock sentence is server-written and names what the quest is waiting on. Rendered on
        // every page so it is never one click out of sight.
        + (offer.locked ? `<div class="rsub">🔒 ${escapeHtml(offer.locked)}</div>` : '');
      const last = page >= pages.length - 1;
      btn.textContent = last ? 'Accept' : 'Next →';
      // `q-accept` on every page (Next, then Accept): the offer's own button, which is what the
      // coach's "Take the job" card lights (coach.js look-accept). Without it that card fell back
      // to the window's FIRST button, which is the Close in the header.
      btn.className = last && !offer.locked ? 'gold q-accept' : 'q-accept';
      // A locked quest still shows all its pages — the player should be able to read what they are
      // working towards — but the last button is dead, and the server refuses the click regardless.
      btn.disabled = !!(last && offer.locked);
      btn.title = last && offer.locked ? offer.locked : '';
    };
    btn.addEventListener('click', () => {
      if (page < pages.length - 1) { page++; draw(); return; }
      ctx.send({ t: 'qaccept', id: offer.id });
      w.style.display = 'none';
    });
    draw();
    foot.appendChild(btn);
    row.append(body, foot);
    w.appendChild(row);
    offerBtn = btn;
  }
  for (const turnin of msg.turnins || []) {
    const row = document.createElement('div');
    row.className = turnin.ready ? 'quest-leaf is-done' : 'quest-leaf';
    row.innerHTML = `<div class="rname">${escapeHtml(turnin.name)}</div><div class="quest-prog">${turnin.n}/${turnin.need}</div>`;
    const foot = document.createElement('div');
    foot.className = 'leaf-foot';
    // The wax seal is the reward for a met goal — it stamps once, on the render that
    // first shows the quest as ready, and it is the ONLY thing that stamps.
    if (turnin.ready) {
      const seal = document.createElement('span');
      seal.className = 'quest-seal';
      seal.setAttribute('aria-hidden', 'true');
      foot.appendChild(seal);
    }
    const btn = document.createElement('button');
    btn.textContent = 'Turn in';
    btn.disabled = !turnin.ready;
    // `where` is the NPC actually standing here, not the hardcoded 'oldburr' this used to send.
    // The server ignores `where` entirely for a quest with a giver (proximity is authoritative) and
    // requires 'oldburr' for a chapter — and a chapter row is only ever drawn at Old Burr, so
    // msg.key IS 'oldburr' in that case. Sending the real key is what lets a shop or a bank take a
    // turn-in at all, and it removes a constant that was only ever right by coincidence.
    btn.addEventListener('click', () => {
      ctx.send({ t: 'qturnin', id: turnin.id, where: msg.key || 'oldburr' });
      noteTurnIn(msg.key || 'oldburr');   // fix 2: the server may reopen this NPC's window at their next offer
      w.style.display = 'none';
    });
    foot.appendChild(btn);
    row.appendChild(foot);
    w.appendChild(row);
  }
  return offerBtn;
}

export function renderQuestGiven(quest, onClose) {
  const w = npcWin('receipt');
  w.innerHTML = windowHeader('A JOB FOR YOU', '', 'win-npc');
  // SEC-XSS: `name`/`text` come off the `quests` frame, and quest names become DATA the day the
  // quest editor ships (the same reason renderTracker escapes them) — escaped in both positions.
  w.innerHTML += `<div class="npc-idle">"${escapeHtml(questText(quest) || '')}"</div>`;
  const row = document.createElement('div');
  row.className = 'quest-leaf';
  const body = document.createElement('div');
  body.className = 'grow';
  body.innerHTML = `<div class="rname">⭐ ${escapeHtml(quest.name || '')}</div>`
    + '<div class="rsub">Added to your quests.</div>';
  const foot = document.createElement('div');
  foot.className = 'leaf-foot';
  const btn = document.createElement('button');
  btn.className = 'gold';
  btn.textContent = 'Got it';
  btn.addEventListener('click', () => { w.style.display = 'none'; onClose?.(); });
  foot.appendChild(btn);
  row.append(body, foot);
  w.appendChild(row);
  wireClose(w);
  // NOT closeAll(): the coach's own card is deliberately visible UNDER this window (the card in
  // play may be a row inside a window — see coachPoll's note), and this is the one place where
  // that matters most. The player reads the quest and the lit, blinking W is already sitting
  // under it; pressing W closes this and completes that card in one motion.
  w.style.display = 'block';
  // preventScroll, and it is load-bearing on a short screen. A bare focus() scrolls the button
  // into view "nearest", which parked it under the scroll cut's own sticky bottom dowel (a real
  // tap on it then landed on paper and did nothing), took the Close pill up under the top dowel,
  // and left the offset on this SHARED window for the next tenant: Burrnip's look-talk dialog
  // opened 26px down with its Turn in already buried. Nothing needs scrolling into view here:
  // the sheet is sized to its content (index.html, "short screens").
  btn.focus({ preventScroll: true });
  questGivenUp = true;
}
export function renderDialog(msg) {
  // PAPER: a dialog carrying quest business (an offer, a turn-in, or a parcel to hand over)
  // IS the scroll — the window itself becomes the sheet, the NPC's name and greeting are
  // written on it, and the offer follows underneath with no second sheet in between. A
  // dialog with nothing but flavour keeps the dark glass: there is no paperwork to be on.
  const quest = !!msg.closed || !!msg.offer || !!(msg.turnins || []).length || !!(msg.deliveries || []).length;
  const w = npcWin(quest ? 'scroll' : null);
  w.innerHTML = windowHeader(`${msg.name.toUpperCase()}: ${msg.title}`, '', 'win-npc');
  // A CHAPTER JUST CLOSED (server handleTurnIn): the sash, stamped, over the giver's own words about it.
  if (msg.closed) {
    w.innerHTML += `<div class="chapter-sash"><span class="quest-seal" aria-hidden="true"></span><span class="grow"><span class="cs-num">Chapter ${Number(msg.closed.chapter) || ''} complete</span><span class="cs-name">${escapeHtml(msg.closed.name || '')}</span></span></div>`;
  }
  w.innerHTML += `<div class="npc-idle">"${escapeHtml(msg.idle)}"</div>`;
  // RETIRED (TUTORIAL ONBOARDING §2.6): the greeter's `dialog.controls` line — a SECOND controls
  // summary, in a second vocabulary, rendered under a nine-line reference card that was itself
  // rendered under nothing anyone asked for (§1.1's collisions 1 and 3). The server stopped
  // sending the field with the greeter it belonged to; this branch is deleted rather than left
  // dark, so nothing can quietly start speaking here again. The coach owns controls now, and it
  // stays visible UNDER this window precisely because the card in play may be a row inside it.
  if (msg.key === 'oldburr' && ctx.state.quests?.chapter >= 25) {   // the ending (finale.js): his to give, as often as you ask
    const leaf = document.createElement('div'); leaf.className = 'quest-leaf';
    const foot = document.createElement('div'); foot.className = 'leaf-foot';
    const go = document.createElement('button'); go.className = 'gold'; go.textContent = 'Go out to the fire';
    go.addEventListener('click', () => { w.style.display = 'none'; ctx.askForEnding?.(); toast('Step out of the Oak, into the Drey.'); });
    foot.appendChild(go); leaf.appendChild(foot); w.appendChild(leaf);
  }
  const offerBtn = appendQuestRows(w, msg); // written straight onto the window, which IS the scroll
  appendDeliveries(w, msg.deliveries, msg.key);
  if (!msg.offer && !(msg.turnins || []).length && !(msg.deliveries || []).length) {
    if (msg.closed) {
      const leaf = document.createElement('div'); leaf.className = 'quest-leaf';
      const foot = document.createElement('div'); foot.className = 'leaf-foot';
      const go = document.createElement('button'); go.className = 'gold'; go.textContent = 'Go on';
      go.addEventListener('click', () => { w.style.display = 'none'; });
      foot.appendChild(go); leaf.appendChild(foot); w.appendChild(leaf);
    } else if (msg.key === 'oldburr') appendNote(w, '"Go on, young one. The Oak watches over you."');   // Burr's own words: they used to come out of everybody
  }
  wireClose(w);
  // W-C: `auto` marks a dialog the SERVER opened (the tutorial nook's welcome) rather than one
  // the player clicked for. A player-initiated dialog sweeps the other panels shut as it always
  // has; an auto one never does, so it can't stomp something the player already had open. It
  // stays a plain closable window either way — X, or Escape (main.js → closeAll).
  if (!msg.auto) closeAll('win-npc');
  w.style.display = 'block';
  focusOfferAfterTurnIn(offerBtn, msg.key);
}

// #43: the Sqwarrior Captain — hire a mercenary companion for acorns (or dismiss the one you have).
export function renderMerc(msg) {
  const w = npcWin();
  w.innerHTML = windowHeader(`${msg.name.toUpperCase()}: ${msg.title}`, `You have ${msg.acorns} 🌰`, 'win-npc');
  w.innerHTML += `<div class="npc-idle">"${escapeHtml(msg.idle)}"</div>`;
  if (msg.hired) {
    appendNote(w, 'A sqwarrior already fights at your side.');
    const row = document.createElement('div');
    row.className = 'list-row';
    row.innerHTML = '<div class="grow"><div class="rname">Dismiss your sqwarrior</div><div class="rsub">Send them back to the Captain.</div></div>';
    const btn = document.createElement('button');
    btn.textContent = 'Dismiss';
    btn.addEventListener('click', () => { ctx.send({ t: 'dismiss' }); });
    row.appendChild(btn);
    w.appendChild(row);
  } else if (msg.partyBlocked) {
    appendNote(w, "Your band is too large. Sqwarriors only aid a party of 2 or fewer.");
  } else {
    for (const tier of msg.tiers || []) {
      const row = document.createElement('div');
      row.className = 'list-row';
      row.innerHTML = `<div class="grow"><div class="rname">⚔ ${escapeHtml(tier.name)} <span style="color:#8a7aa8;font-size:11px">${escapeHtml(tier.title)}</span></div><div class="rsub">Tier ${tier.gearTier} gear · scales to your level · ${tier.cost} 🌰</div></div>`;
      const btn = document.createElement('button');
      btn.className = 'gold';
      btn.textContent = `Hire (${tier.cost} 🌰)`;
      btn.disabled = msg.acorns < tier.cost;
      btn.addEventListener('click', () => { ctx.send({ t: 'hire', tier: tier.id }); });
      row.appendChild(btn);
      w.appendChild(row);
    }
  }
  wireClose(w);
  closeAll('win-npc');
  w.style.display = 'block';
}

const HOLLOW_HOLD_MS = 450;   // a press this long on a slot takes just one off a stack
const HOLLOW_HOLD_SLOP = 12;  // px of drift that still counts as holding still (TAP_SLOP's number)
let hollowMsg = null;         // the payload being drawn; an update merges into the opening's
let hollowHead = HOLLOW_COPY.title;
let hollowTab = 'hoard';
let hollowPinMode = false;
let hollowPins = new Set();
let hollowPinsFor = null;     // whose pins are loaded (a claim or a relog changes the name)
let hollowNoClickUntil = 0;   // the click that trails a long-press must not move a second time

const hollowStorage = () => { try { return window.localStorage; } catch { return null; } };

export function isHollowOpen() {
  const w = el('win-npc');
  return !!w && w.style.display === 'block' && w.classList.contains('hollow-win');
}

// net.js calls this for every {t:'bank'} frame (the name stays renderBank: it is the stash's seam).
export function renderBank(msg) {
  if (msg.upd) {
    hollowMsg = { ...(hollowMsg || {}), ...msg }; // keeps the opening's quest rows and deliveries
    if (isHollowOpen()) drawHollow(false);
    return;
  }
  hollowMsg = msg;
  hollowTab = 'hoard';
  hollowPinMode = false;
  hollowHead = HOLLOW_COPY.title;
  drawHollow(true);
}

// net.js calls this on every `inv`: the pack half of the window is drawn from live pack state.
export function refreshHollow() {
  if (hollowMsg && isHollowOpen()) drawHollow(false);
}

function drawHollow(open) {
  const msg = hollowMsg;
  const w = npcWin('hollow');
  const keepScroll = open ? 0 : w.scrollTop;
  hideTip();
  const me = store.me?.name || '';
  if (hollowPinsFor !== me) { hollowPins = loadPins(hollowStorage(), me, 64); hollowPinsFor = me; }
  const touch = document.body.classList.contains('touch');
  hollowHead = hollowHeader(msg, hollowHead);
  w.innerHTML = windowHeader(hollowHead, hollowSubtitle(hollowTab, touch), 'win-npc');
  markHeader(w, 'hollow');
  if (msg.idle) {
    const idle = document.createElement('div');
    idle.className = 'npc-idle';
    idle.textContent = `"${msg.idle}"`;
    w.appendChild(idle);
  }

  const tabs = document.createElement('div');
  tabs.className = 'hollow-nav';
  tabs.setAttribute('role', 'tablist');
  for (const [id, label] of [['hoard', HOLLOW_COPY.tabHoard], ['larder', HOLLOW_COPY.tabLarder], ['caches', HOLLOW_COPY.tabCaches]]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'hollow-navtab' + (hollowTab === id ? ' on' : '');
    b.dataset.tab = id;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(hollowTab === id));
    b.textContent = label;
    b.addEventListener('click', () => { if (hollowTab !== id) { hollowTab = id; hollowPinMode = false; drawHollow(false); } });
    tabs.appendChild(b);
  }
  w.appendChild(tabs);

  const body = document.createElement('div');
  body.className = 'hollow-body';
  if (hollowTab === 'larder') {
    larderShelves(body);
  } else if (hollowTab === 'caches') {
    drawHollowCaches(body, msg);
  } else {
    drawHollowHoard(body, msg, touch);
  }
  w.appendChild(body);

  // A keeper can still hold a quest (P12-1 P2); the door never does. `offerBtn` is main's fix 2
  // (THE TURN-IN KEEPS THE CONVERSATION GOING): a keeper reopened by the server after a turn-in puts
  // focus on the next offer's Accept. Only on an OPEN: a move's redraw must never pull focus.
  const offerBtn = appendQuestRows(w, msg);
  appendDeliveries(w, msg.deliveries, msg.key);
  wireClose(w);
  if (open) closeAll('win-npc');
  w.style.display = 'block';
  if (open) focusOfferAfterTurnIn(offerBtn, msg.key);
  if (!open) w.scrollTop = keepScroll;
}

// A click or a tap moves the whole thing; shift-click or a long-press takes just one off a stack.
// The long-press fires on a timer so the player feels it land without lifting, and the click that
// follows the lift is swallowed so one press is never two moves.
function bindHollowMove(div, move) {
  let timer = null;
  let x0 = 0;
  let y0 = 0;
  const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
  div.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    x0 = e.clientX; y0 = e.clientY;
    cancel();
    timer = setTimeout(() => { timer = null; hollowNoClickUntil = performance.now() + 700; move(true); }, HOLLOW_HOLD_MS);
  });
  div.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - x0, e.clientY - y0) > HOLLOW_HOLD_SLOP) cancel(); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) div.addEventListener(ev, cancel);
  div.addEventListener('click', (e) => { if (performance.now() >= hollowNoClickUntil) move(!!e.shiftKey); });
  div.addEventListener('contextmenu', (e) => e.preventDefault()); // a long-press is ours, not the browser's menu
}

// One slot of either grid. `a` is the wire action; hollowMove (public/js/hollow.js) turns the
// gesture into the message, so the rule is tested without a DOM.
function hollowSlot(item, i, a) {
  const d = slotDiv(item, null);
  if (item) {
    bindHollowMove(d, (single) => {
      const stack = (BASES[item.b]?.stack || 1) > 1 && (item.q || 1) > 1;
      ctx.send(hollowMove(a, i, { single, stack }));
    });
  }
  return d;
}

const HOLLOW_PIN_SVG = '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="4.4" r="3" fill="currentColor"/><path d="M6 7.4V11.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';

function drawHollowHoard(body, msg, touch) {
  const inv = ctx.state.inv || [];
  const stash = msg.stash || [];
  const onBar = hotbarSlots(inv); // what the hotbar shows, in its order (keys 3, 4, 5)
  const panes = document.createElement('div');
  panes.className = 'hollow-panes' + (hollowPinMode ? ' is-pinning' : '');

  // ── the pack, with its two buttons right under it (on a phone they sit beside the thumb) ──
  const pack = document.createElement('section');
  pack.className = 'hollow-pane is-pack';
  const ph = document.createElement('h4');
  ph.textContent = `${HOLLOW_COPY.pack} · ${usedSlots(inv)} of ${inv.length}`;
  pack.appendChild(ph);
  const pg = document.createElement('div');
  pg.className = 'inv-grid';
  inv.forEach((item, i) => {
    const pinned = hollowPins.has(i);
    let d;
    if (hollowPinMode) {
      d = slotDiv(item, () => {
        if (hollowPins.has(i)) hollowPins.delete(i); else hollowPins.add(i);
        savePins(hollowStorage(), store.me?.name || '', hollowPins);
        drawHollow(false);
      });
      d.classList.add('is-pin-target');
    } else {
      d = hollowSlot(item, i, 'dep');
    }
    if (item) d.dataset.filled = '1'; // the coach's Hollow card lights a filled pack tile when Empty your cheeks has nothing to move
    if (pinned) {
      d.classList.add('is-pinned');
      const pin = document.createElement('span');
      pin.className = 'hollow-pin';
      pin.innerHTML = HOLLOW_PIN_SVG;
      d.appendChild(pin);
    }
    // On the hotbar: its own key in the corner, so it is plain why the button leaves it be. (A
    // touch layout that hides the bar's digits restyles this badge from its own CSS block.)
    const bar = onBar.indexOf(i);
    if (bar >= 0) {
      const key = document.createElement('span');
      key.className = 'hollow-barkey';
      key.textContent = keybinds.keyName(keybinds.HOTBAR_CONSUMABLE_KEYS[bar]);
      key.title = HOLLOW_COPY.hotbarTip;
      d.appendChild(key);
    }
    pg.appendChild(d);
  });
  pack.appendChild(pg);

  const acts = document.createElement('div');
  acts.className = 'hollow-actions';
  const toMove = slotsToEmpty(inv, hollowPins, onBar);
  const empty = document.createElement('button');
  empty.type = 'button';
  empty.className = 'craft-go hollow-empty';
  empty.textContent = emptyLabel(msg.treeForm);
  empty.disabled = hollowPinMode || !toMove.length;
  empty.addEventListener('click', () => {
    const now = ctx.state.inv || [];
    const idx = slotsToEmpty(now, hollowPins, hotbarSlots(now));
    if (idx.length) ctx.send({ t: 'stash', a: 'many', idx });
  });
  const pinsBtn = document.createElement('button');
  pinsBtn.type = 'button';
  pinsBtn.className = 'craft-go hollow-pins' + (hollowPinMode ? '' : ' is-quiet'); // lit while the mode is on
  pinsBtn.textContent = hollowPinMode ? HOLLOW_COPY.pinsDone : HOLLOW_COPY.pins;
  pinsBtn.setAttribute('aria-pressed', String(hollowPinMode));
  pinsBtn.addEventListener('click', () => { hollowPinMode = !hollowPinMode; drawHollow(false); });
  const note = document.createElement('span');
  note.className = 'hollow-note';
  note.textContent = hollowPinMode ? (touch ? HOLLOW_COPY.pinHintTouch : HOLLOW_COPY.pinHint) : HOLLOW_COPY.pinNote;
  acts.append(empty, pinsBtn, note);
  pack.appendChild(acts);
  panes.appendChild(pack);

  // ── the Hollow ──
  const hollow = document.createElement('section');
  hollow.className = 'hollow-pane is-hoard';
  const hh = document.createElement('h4');
  hh.textContent = `${HOLLOW_COPY.hoard} · ${usedSlots(stash)} of ${stash.length}`;
  hollow.appendChild(hh);
  const hg = document.createElement('div');
  hg.className = 'inv-grid';
  stash.forEach((item, i) => hg.appendChild(hollowSlot(item, i, 'wd')));
  hollow.appendChild(hg);
  panes.appendChild(hollow);
  body.appendChild(panes);
}

function drawHollowCaches(body, msg) {
  const empty = document.createElement('div');
  empty.className = 'hollow-caches';
  const t = document.createElement('div');
  t.className = 'hollow-caches-title';
  t.textContent = HOLLOW_COPY.cachesTitle;
  const n = document.createElement('div');
  n.className = 'hollow-note';
  n.textContent = HOLLOW_COPY.cachesNote;
  empty.append(t, n);
  body.appendChild(empty);
  const back = Array.isArray(msg.back) ? msg.back : [];
  if (!back.length) return;
  // The back shelf: withdraw only, one Take per entry. Empty (and hidden) until caching lands.
  const sec = document.createElement('div');
  sec.className = 'lard-shelf hollow-back';
  const label = document.createElement('div');
  label.className = 'lard-label';
  label.textContent = HOLLOW_COPY.backTitle;
  const note = document.createElement('div');
  note.className = 'hollow-note';
  note.textContent = HOLLOW_COPY.backNote;
  sec.append(label, note);
  back.forEach((item, i) => {
    if (!item) return;
    const row = document.createElement('div');
    row.className = 'lard-row';
    const jar = document.createElement('div');
    jar.className = 'lard-jar';
    jar.innerHTML = iconHtml(item);
    bindItemTip(jar, () => item);
    const nm = document.createElement('span');
    nm.className = 'lard-name';
    nm.textContent = `${itemName(item)}${(item.q || 1) > 1 ? ` ×${item.q}` : ''}`;
    const take = document.createElement('button');
    take.type = 'button';
    take.className = 'craft-go is-quiet';
    take.textContent = HOLLOW_COPY.take;
    take.addEventListener('click', () => ctx.send({ t: 'stash', a: 'back', i }));
    row.append(jar, nm, take);
    sec.appendChild(row);
  });
  body.appendChild(sec);
}

// The last craft payload this window drew, so an inventory settle can redraw the have/need
// counts without another round trip. Crafting SPENDS the Larder, so a bench that never
// refreshed was a bench whose chips lied from the first craft onward.
let lastCraftMsg = null;
// Which recipe the "from the Larder" strip is following, per bench. Survives a redraw so a
// craft does not throw the player back to the top of the list.
const craftPick = { tinker: null, nutsmith: null };

// Redraw the open bench off the last payload (net.js calls this on every `inv`). A no-op
// unless a craft window is actually on screen.
export function refreshCraft() {
  if (!lastCraftMsg) return;
  const w = el('win-npc');
  if (w.style.display !== 'block' || !w.classList.contains('craft-win')) return;
  // The payload's `level` was true when the window opened, and crafting moves it. The 'prof'
  // frame is the authority on where it is now, so take it from there when it is available and
  // fall back to what the bench said otherwise (an older/absent frame changes nothing).
  const live = ctx.state.profs?.levels?.[lastCraftMsg.prof]?.lv;
  if (Number.isFinite(live)) lastCraftMsg.level = live;
  renderCraft(lastCraftMsg, { reopen: true });
}

export function renderCraft(msg, { reopen = false } = {}) {
  lastCraftMsg = msg;
  const w = npcWin(`craft:${msg.prof === 'tinker' ? 'tinker' : 'nutsmith'}`);
  const isTinker = msg.prof === 'tinker';
  const profName = isTinker ? 'TINKER BENCH' : 'NUTSMITH ANVIL';
  const sub = msg.known
    ? `${CRAFTS[msg.prof]?.name || msg.prof} level ${msg.level}`
    : `You have not taken up this trade yet. The professions tab hands it out.`;
  w.innerHTML = windowHeader(profName, sub, 'win-npc');
  markHeader(w, isTinker ? 'tinker' : 'nutsmith');

  const recipes = msg.recipes || [];
  // The picked recipe drives the Larder strip. Default to the first one you could actually
  // make, so the strip opens on work you can do rather than on the tutorial recipe.
  let picked = recipes.find((r) => r.id === craftPick[msg.prof])
    || recipes.find((r) => !craftBlocker(r, msg))
    || recipes[0]
    || null;
  craftPick[msg.prof] = picked?.id || null;
  const stripHost = document.createElement('div');
  w.appendChild(stripHost);
  const drawStrip = (r) => { stripHost.replaceChildren(); if (r) stripHost.appendChild(larderStrip(r)); };
  drawStrip(picked);

  // Re-picking swaps THE STRIP ALONE rather than re-rendering the window. Two reasons, and the
  // second is the load-bearing one: a re-render would replace the very button the player is on,
  // so a focused Craft button would lose focus mid-interaction. Swapping in place is what makes
  // it safe to drive the pick off FOCUS as well as off the row's click, and that focus hook is
  // the whole keyboard path for the strip. Without it, tabbing down the list left the strip
  // stuck on whatever a mouse last chose, because a click on a row is pointer-only.
  const repick = (r) => {
    if (craftPick[msg.prof] === r.id) return;
    craftPick[msg.prof] = r.id;
    picked = r;
    drawStrip(r);
    for (const row of w.querySelectorAll('.craft-row')) row.classList.toggle('on', row.dataset.recipe === r.id);
  };
  const fire = (r) => ctx.send({ t: 'craft', prof: msg.prof, recipe: r.id });
  const listOf = (host) => {
    for (const r of recipes) {
      host.appendChild(craftRow(r, msg, { selected: picked?.id === r.id, onPick: repick, onCraft: fire }));
    }
  };

  if (isTinker) {
    // The bench is one wall of drawers, so the recipes are one column of them.
    const sec = document.createElement('div');
    sec.className = 'cw-sec';
    sec.textContent = 'The drawers';
    w.appendChild(sec);
    listOf(w);
  } else {
    // THE ANVIL, TWO DIRECTIONS. Nutsmithing is the one trade that runs both ways, and the
    // window used to show only one of them plus a line of copy pointing at the pack. Break
    // down on the left, forge on the right, and both are live here.
    const cols = document.createElement('div');
    cols.className = 'craft-cols';
    const left = document.createElement('div');
    const right = document.createElement('div');
    cols.append(left, right);

    const lsec = document.createElement('div');
    lsec.className = 'cw-sec';
    lsec.textContent = 'Break down';
    left.appendChild(lsec);
    const breakables = [];
    (ctx.state.inv || []).forEach((item, i) => {
      if (item && ['weapon', 'head', 'body', 'charm'].includes(BASES[item.b]?.slot)) breakables.push({ item, i });
    });
    if (!msg.known) {
      const note = document.createElement('div');
      note.className = 'cw-note';
      note.textContent = 'Nutsmiths break gear back down into scrap. This trade is not yours yet.';
      left.appendChild(note);
    } else if (!breakables.length) {
      const note = document.createElement('div');
      note.className = 'cw-empty';
      note.textContent = 'Nothing in your pack to break down. Spare weapons, helms, bodies and charms all yield scrap.';
      left.appendChild(note);
    } else {
      for (const { item, i } of breakables) {
        const row = document.createElement('div');
        row.className = 'craft-row is-salvage';
        const ic = document.createElement('div');
        ic.className = 'cr-icon';
        ic.innerHTML = iconHtml(item);
        ic.style.borderColor = RARITIES[item.r || 0].color + '99';
        bindItemTip(ic, () => item);
        const main = document.createElement('div');
        main.className = 'cr-main';
        const nm = document.createElement('div');
        nm.className = 'cr-name';
        nm.textContent = itemName(item);
        main.appendChild(nm);
        const chip = document.createElement('div');
        chip.className = 'cr-needs';
        chip.innerHTML = `<span class="cr-need"><span class="cr-n">+${SALVAGE_SCRAP[item.r || 0]}</span> ${escapeHtml(matName('scrap'))}</span>`;
        main.appendChild(chip);
        row.append(ic, main);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'craft-go';
        btn.textContent = 'Break down';
        btn.addEventListener('click', () => ctx.send({ t: 'salvage', i }));
        row.appendChild(btn);
        left.appendChild(row);
      }
    }

    const rsec = document.createElement('div');
    rsec.className = 'cw-sec';
    rsec.textContent = 'Forge';
    right.appendChild(rsec);
    listOf(right);
    w.appendChild(cols);
  }

  wireClose(w);
  if (!reopen) closeAll('win-npc');
  w.style.display = 'block';
}

// Mirrors server/professions.js SALVAGE_SCRAP (by rarity). Client-side preview only; the
// server is still the one that pays out, exactly as it is for every needs chip above.
const SALVAGE_SCRAP = [3, 6, 12, 24, 50];

// The mirror's stage is made once and kept: a new one each visit would leave the last one's graphics state behind.
let mirror = null;
function openMirrorStage(w) {
  const canvas = document.createElement('canvas'), m = { canvas, picker: null };
  m.stage = createStage(canvas, { onPart: (p) => m.picker?.show(p), wheelZoom: () => false, visible: () => canvas.isConnected && w.style.display !== 'none' });
  return m;
}
export function renderMirror(msg) {
  const w = npcWin();
  w.innerHTML = windowHeader('PREENING MIRROR', '', 'win-npc');
  // The creator's own maker, stage and all (lookstage.js + lookpicker.js), with the price on its button.
  mirror = mirror || openMirrorStage(w);
  const { canvas, stage } = mirror, maker = document.createElement('div'), side = document.createElement('div'), pick = document.createElement('div');
  maker.className = 'maker'; maker.id = 'mirror-maker'; side.className = 'mk-stage'; pick.id = 'mirror-customizer';
  const tools = document.createElement('div');
  tools.className = 'mk-tools';
  for (const [face, name, by] of [['⟲', 'Turn left', -0.7], ['⟳', 'Turn right', 0.7]]) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'mk-tool'; b.textContent = face; b.title = name; b.setAttribute('aria-label', name);
    b.addEventListener('click', () => stage.turn(by));
    tools.appendChild(b);
  }
  side.append(canvas, tools); maker.append(side, pick); w.appendChild(maker);
  const look = { ...ctx.state.myLook };
  stage.focus('whole'); stage.setLook(look);
  mirror.picker = buildCustomizer(pick, look, () => stage.setLook(look, true), (part) => stage.focus(part), stage.tryOn);
  const btn = document.createElement('button');
  btn.className = 'mk-go';
  btn.textContent = `Preen! (${msg.cost} 🌰)`;
  btn.addEventListener('click', () => {
    ctx.send({ t: 'setlook', look });
    w.style.display = 'none';
  });
  w.appendChild(btn);
  wireClose(w);
  closeAll('win-npc');
  w.style.display = 'block';
  stage.start();
}

function jobFactsHtml(q) {
  const f = jobFacts(q, store.me ? store.me.level : 60);
  return (f.place ? `<span class="job-where">${escapeHtml(f.place)}${f.levels ? ` <b class="${f.hard ? 'is-hard' : ''}">${escapeHtml(f.levels)}</b>` : ''}</span>` : '')
    + (f.pay ? `<span class="job-pay">${escapeHtml(f.pay)}</span>` : '');
}

export function renderBoard(msg) {
  // PAPER: the WINDOW is the board's own sheet — deckle-torn, oak at its top edge — and the
  // notices are pinned onto it as lighter sheets. No dark frame around the paper.
  const w = npcWin('board');
  w.innerHTML = windowHeader('NOTICEBOARD', 'Odd jobs for honest sqwirls', 'win-npc');
  // PAPER: the board is a wall of PINNED NOTICES — each job its own small sheet with a
  // brass tack through the top, tilted a half degree off true, laid out two-up on a
  // desktop and one-up on a phone. The old row was the worst offender of the six
  // surfaces at 562 × 49px (aspect 11.5 : 1); a notice hugs its copy and lands nearer
  // 2.3 : 1 for a two-line posting, and closer to square as the posting runs longer.
  let shelf = null;
  const addSection = (label) => {
    const s = document.createElement('div');
    s.className = 'list-section';
    s.textContent = label;
    w.appendChild(s);
    shelf = document.createElement('div');
    shelf.className = 'quest-shelf is-board';
    w.appendChild(shelf);
  };

  // Jobs you can still take. Ones you've already accepted are hidden here —
  // they appear under "Your jobs" below, so a quest never shows up twice. Side
  // jobs are repeatable, so a finished one re-appears here next time.
  const offers = msg.quests.filter((q) => !q.taken);
  if (offers.length) {
    addSection('Available');
    for (const q of offers) {
      const row = document.createElement('div');
      row.className = 'quest-leaf is-notice';
      // P2: `locked` is the server's own `requires` sentence — shown rather than the posting being
      // hidden, so a player can see the chain exists and what opens it.
      row.innerHTML = `<div class="rname">${escapeHtml(q.name)}</div><div class="rsub">${escapeHtml(q.text)}</div>`
        + (q.locked ? `<div class="rsub">🔒 ${escapeHtml(q.locked)}</div>` : '');
      const foot = document.createElement('div');
      foot.className = 'leaf-foot job-foot';
      foot.innerHTML = `<div class="job-facts">${jobFactsHtml(q)}</div>`;
      const btn = document.createElement('button');
      btn.textContent = 'Accept';
      btn.className = 'job-accept'; // the tutorial's last card lights it (coach.js board-take)
      // grey out when the journal is full — you literally can't take more
      btn.disabled = !!msg.journalFull || !!q.locked;
      if (msg.journalFull) btn.title = 'Your journal is full (8 quests).';
      else if (q.locked) btn.title = q.locked;
      btn.addEventListener('click', () => {
        // don't close — the server re-sends the board so the job moves to "Your
        // jobs" (or a toast says why it couldn't be taken). No more "clicked
        // Accept, nothing happened".
        ctx.send({ t: 'qaccept', id: q.id });
      });
      foot.appendChild(btn);
      row.appendChild(foot);
      shelf.appendChild(row);
    }
  }

  // Quests you're carrying. The "Turn in" button is disabled (locked/grey)
  // until the goal is met, then lights up gold to claim the reward.
  const turnins = msg.turnins || [];
  if (turnins.length) {
    addSection('Your jobs');
    for (const turnin of turnins) {
      const row = document.createElement('div');
      row.className = turnin.ready ? 'quest-leaf is-notice is-done' : 'quest-leaf is-notice';
      row.innerHTML = `<div class="rname">${turnin.ready ? '✔ ' : ''}${escapeHtml(turnin.name)}</div><div class="quest-prog">${turnin.n}/${turnin.need}${turnin.ready ? ', ready to turn in' : ''}</div>`;
      const foot = document.createElement('div');
      foot.className = 'leaf-foot job-foot';
      foot.innerHTML = `<div class="job-facts">${jobFactsHtml(turnin)}</div>`;
      if (turnin.ready) {
        const seal = document.createElement('span');
        seal.className = 'quest-seal';
        seal.setAttribute('aria-hidden', 'true');
        foot.appendChild(seal);
      }
      const btn = document.createElement('button');
      btn.className = 'gold';
      btn.textContent = 'Turn in';
      btn.disabled = !turnin.ready;
      btn.addEventListener('click', () => {
        ctx.send({ t: 'qturnin', id: turnin.id, where: 'board' });
        w.style.display = 'none';
      });
      foot.appendChild(btn);
      row.appendChild(foot);
      shelf.appendChild(row);
    }
  }

  if (!offers.length && !turnins.length) {
    const note = document.createElement('div');
    note.className = 'menu-note';
    note.textContent = 'The board is quiet for now. Check back soon.';
    w.appendChild(note);
  }

  wireClose(w);
  closeAll('win-npc');
  w.style.display = 'block';
}

// ---- Crown: the Vista (survey of the five zones) ----
export function renderVista(msg) {
  const w = npcWin();
  w.innerHTML = windowHeader('THE VISTA', 'The five zones, seen from on high', 'win-npc');
  for (const z of msg.zones) {
    const row = document.createElement('div');
    row.className = 'list-row';
    const today = z.id === msg.daily ? ' <span style="color:#e8b84b">★ today</span>' : '';
    const lvl = z.lvl ? `Lv ${z.lvl[0]}–${z.lvl[1]}` : '';
    // SEC-XSS: `z.name` is the (author-editable) custom MAP name and `z.rumor` its blurb.
    row.innerHTML = `<div class="grow"><div class="rname">${escapeHtml(z.name)}${today}</div><div class="rsub">${escapeHtml(z.rumor)}</div></div><div class="quest-prog">${escapeHtml(lvl)}</div>`;
    w.appendChild(row);
  }
  wireClose(w);
  closeAll('win-npc');
  w.style.display = 'block';
}

// ---- Crown: the Drey Almanac (dungeon of the day + daily acorns) ----
export function renderLookout(msg) {
  const w = npcWin();
  w.innerHTML = windowHeader('THE DREY ALMANAC', "Today's tidings from the Crown", 'win-npc');
  const dod = document.createElement('div');
  dod.className = 'list-row';
  // SEC-XSS: dungeonName is a ZONE name — author-editable in the level editor.
  dod.innerHTML = `<div class="grow"><div class="rname">Dungeon of the Day <span style="color:#e8b84b">★</span></div><div class="rsub">${escapeHtml(msg.dungeonName)}: fortune favours sqwirls who delve there today.</div></div>`;
  w.appendChild(dod);
  const claim = document.createElement('div');
  claim.className = 'list-row';
  claim.innerHTML = msg.claimed
    ? `<div class="grow"><div class="rname">Daily acorns</div><div class="rsub">+${msg.reward} 🌰 claimed, plus a day's blessing (+10% damage). Back at dawn.</div></div>`
    : `<div class="grow"><div class="rname">Daily acorns</div><div class="rsub">Already gathered today. Fresh tidings at dawn.</div></div>`;
  w.appendChild(claim);
  if (msg.claimed) toast(`+${msg.reward} 🌰, a day's blessing!`);
  wireClose(w);
  closeAll('win-npc');
  w.style.display = 'block';
}

// ---- The Great Oak: carve a mark (player text — built with textContent, never innerHTML) ----
export function renderCarve(msg) {
  const w = npcWin();
  w.innerHTML = windowHeader('CARVE A MARK', 'Leave a few words in the Oak', 'win-npc');
  const recent = (msg.carvings || []).slice().reverse();
  if (recent.length) {
    const sec = document.createElement('div');
    sec.className = 'list-section';
    sec.textContent = 'Marks in the bark';
    w.appendChild(sec);
  }
  for (const c of recent) {
    const row = document.createElement('div');
    row.className = 'list-row';
    const grow = document.createElement('div');
    grow.className = 'grow';
    const name = document.createElement('div');
    name.className = 'rname';
    name.textContent = `“${c.text}”`;
    const sub = document.createElement('div');
    sub.className = 'rsub';
    sub.textContent = `by ${c.by}`;
    grow.append(name, sub);
    row.appendChild(grow);
    w.appendChild(row);
  }
  const form = document.createElement('div');
  form.className = 'list-row';
  const input = document.createElement('input');
  input.id = 'carve-input';
  input.maxLength = 40;
  input.placeholder = 'Your mark…';
  input.style.cssText = 'flex:1;background:#0f0a18;border:1px solid #3a2f4a;border-radius:6px;color:#fff;padding:5px 8px;font-family:inherit;font-size:12.5px';
  const btn = document.createElement('button');
  btn.className = 'gold';
  btn.textContent = `Carve (${msg.cost} 🌰)`;
  const submit = () => {
    const text = input.value.trim();
    if (text.length < 2) { input.focus(); return; }
    ctx.send({ t: 'carveDo', text });
    w.style.display = 'none';
  };
  btn.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') submit(); });
  form.append(input, btn);
  w.appendChild(form);
  wireClose(w);
  closeAll('win-npc');
  w.style.display = 'block';
  input.focus();
}

// ---- The First Acorn: founding lore relic in the Heart of the Oak ----
export function renderRelic(msg) {
  const w = npcWin();
  w.innerHTML = windowHeader('THE FIRST ACORN', '', 'win-npc');
  const lore = document.createElement('div');
  lore.className = 'npc-idle';
  lore.textContent = 'From this acorn the Great Oak grew, and around it the first sqwirls built the Drey. Touch it and remember the long winters they weathered so you could climb these boughs.';
  w.appendChild(lore);
  if (msg.reward > 0) {
    const r = document.createElement('div');
    r.className = 'list-row';
    r.innerHTML = `<div class="grow"><div class="rname">A founder's gift</div><div class="rsub">The Oak remembers your first visit: +${msg.reward} 🌰.</div></div>`;
    w.appendChild(r);
    toast(`The First Acorn blesses you: +${msg.reward} 🌰`);
  }
  wireClose(w);
  closeAll('win-npc');
  w.style.display = 'block';
}

// ---- The Acorn Shrine: communal acorn-sink toward a daily world goal ----
export function renderShrine(msg) {
  const w = npcWin();
  w.innerHTML = windowHeader('THE ACORN SHRINE', "Offer acorns toward the day's town goal", 'win-npc');
  const pct = Math.min(100, Math.round((msg.progress / msg.goal) * 100));
  const bar = document.createElement('div');
  bar.className = 'list-row';
  bar.innerHTML = `<div class="grow"><div class="rname">Today's offering <span id="shrine-prog-text" class="quest-prog">${msg.progress} / ${msg.goal} 🌰</span></div>`
    + `<div style="height:10px;background:#1a1422;border-radius:6px;overflow:hidden;margin-top:6px"><div id="shrine-fill" style="height:100%;width:${pct}%;background:#b5832b;transition:width .3s"></div></div></div>`;
  w.appendChild(bar);
  if (msg.blessMs > 0) {
    const bless = document.createElement('div');
    bless.className = 'menu-note';
    bless.style.color = '#e8b84b';
    bless.textContent = `✨ The Drey is blessed: +10% damage for ${Math.ceil(msg.blessMs / 60000)} more min.`;
    w.appendChild(bless);
  }
  if (msg.top && msg.top.length) {
    const sec = document.createElement('div');
    sec.className = 'list-section';
    sec.textContent = 'Most generous today';
    w.appendChild(sec);
    for (const d of msg.top) {
      const row = document.createElement('div');
      row.className = 'list-row';
      const grow = document.createElement('div');
      grow.className = 'grow';
      const name = document.createElement('div');
      name.className = 'rname';
      name.textContent = d.name; // player text — textContent, never innerHTML
      grow.appendChild(name);
      const amt = document.createElement('div');
      amt.className = 'quest-prog';
      amt.textContent = `${d.amt} 🌰`;
      row.append(grow, amt);
      w.appendChild(row);
    }
  }
  const form = document.createElement('div');
  form.className = 'list-row';
  const label = document.createElement('div');
  label.className = 'grow';
  const t1 = document.createElement('div');
  t1.className = 'rname';
  t1.textContent = 'Make an offering';
  const t2 = document.createElement('div');
  t2.className = 'rsub';
  t2.textContent = `You've given ${msg.yours} 🌰 today.`;
  label.append(t1, t2);
  form.appendChild(label);
  for (const amt of [10, 50, 200]) {
    const btn = document.createElement('button');
    btn.className = 'gold';
    btn.textContent = `${amt} 🌰`;
    btn.style.marginLeft = '6px';
    btn.addEventListener('click', () => ctx.send({ t: 'shrineDo', amt }));
    form.appendChild(btn);
  }
  w.appendChild(form);
  wireClose(w);
  closeAll('win-npc');
  w.style.display = 'block';
}

// Live progress for anyone with the shrine panel open when others donate.
export function updateShrineProgress(progress, goal) {
  const fill = document.getElementById('shrine-fill');
  if (!fill) return; // panel not open
  fill.style.width = Math.min(100, Math.round((progress / goal) * 100)) + '%';
  const txt = document.getElementById('shrine-prog-text');
  if (txt) txt.textContent = `${progress} / ${goal} 🌰`;
}

// ---- Trade ----
export function renderTrade(state) {
  const w = el('win-trade');
  ctx.state.inTrade = true;
  w.innerHTML = windowHeader(`TRADING WITH ${state.partner.toUpperCase()}`, 'Select pack items below, set acorns, then Confirm. Any change resets confirmations.', 'win-trade');

  const cols = document.createElement('div');
  cols.id = 'trade-cols';
  const mineDiv = document.createElement('div');
  mineDiv.innerHTML = `<h4>YOUR OFFER ${state.myOffer.confirmed ? '<span class="confirmed">✔ confirmed</span>' : ''}</h4>`;
  const mineBox = document.createElement('div');
  mineBox.className = 'offer-box';
  for (const i of state.myOffer.items) {
    const item = ctx.state.inv[i];
    if (item) mineBox.appendChild(slotDiv(item));
  }
  mineBox.innerHTML += `<div>🌰 ${state.myOffer.acorns}</div>`;
  mineDiv.appendChild(mineBox);

  const theirDiv = document.createElement('div');
  theirDiv.innerHTML = `<h4>THEIR OFFER ${state.theirOffer.confirmed ? '<span class="confirmed">✔ confirmed</span>' : ''}</h4>`;
  const theirBox = document.createElement('div');
  theirBox.className = 'offer-box';
  for (const item of state.theirOffer.items) {
    if (item) theirBox.appendChild(slotDiv(item));
  }
  theirBox.innerHTML += `<div>🌰 ${state.theirOffer.acorns}</div>`;
  theirDiv.appendChild(theirBox);
  cols.append(mineDiv, theirDiv);
  w.appendChild(cols);

  // my inventory for picking
  const grid = document.createElement('div');
  grid.className = 'inv-grid';
  grid.style.marginTop = '10px';
  ctx.state.inv.forEach((item, i) => {
    const d = slotDiv(item, item ? () => {
      if (tradeSelection.has(i)) tradeSelection.delete(i);
      else if (tradeSelection.size < 8) tradeSelection.add(i);
      sendOffer();
    } : null);
    if (tradeSelection.has(i)) d.classList.add('sel-trade');
    grid.appendChild(d);
  });
  w.appendChild(grid);

  const controls = document.createElement('div');
  controls.style.cssText = 'display:flex;gap:8px;margin-top:10px;align-items:center';
  controls.innerHTML = '🌰 <input id="trade-acorns" type="number" min="0" value="' + (state.myOffer.acorns || 0) + '" />';
  const confirmBtn = document.createElement('button');
  confirmBtn.className = 'optbtn sel';
  confirmBtn.textContent = 'Confirm';
  confirmBtn.addEventListener('click', () => ctx.send({ t: 'trade', a: 'confirm' }));
  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'optbtn';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => {
    ctx.send({ t: 'trade', a: 'cancel' });
    w.style.display = 'none';
    ctx.state.inTrade = false;
  });
  controls.append(confirmBtn, cancelBtn);
  w.appendChild(controls);
  el('trade-acorns').addEventListener('change', sendOffer);

  function sendOffer() {
    ctx.send({ t: 'trade', a: 'offer', items: [...tradeSelection], acorns: Number(el('trade-acorns')?.value || 0) });
  }

  wireClose(w);
  closeAll('win-trade');
  w.style.display = 'block';
}

export function closeTrade() {
  el('win-trade').style.display = 'none';
  ctx.state.inTrade = false;
  tradeSelection = new Set();
}

// ---- Hotbar ----
//
// PANEL SLOT ACTIVATION (W11-E1 mobile fix). Every panel slot — attack, consumable, ability —
// activates on POINTERUP, not on `click`. Reasons, in order of how much they bit us:
//
//  1. On touch a `click` is a *synthesized* event that the browser only emits if nothing
//     cancelled the preceding touch sequence. The touch HUD is full of `preventDefault()`
//     (the joystick's touchstart/touchmove, the look-drag, every .tbtn), so a tap that grazes
//     any of them loses its click and the slot silently does nothing — the reported bug.
//  2. Pointer events are one path for mouse AND touch, so desktop and mobile activate through
//     exactly the same code — no "works on my machine" divergence between the two.
//  3. setPointerCapture keeps the gesture even if the finger drifts off the 46px slot, and the
//     movement threshold below still rejects a real drag, so a scroll/look gesture that merely
//     STARTED on a slot does not fire it.
//
// No `click` listener is registered anywhere on a slot, so a synthesized click that does arrive
// is a harmless no-op rather than a double activation.
const TAP_SLOP = 12; // px of finger drift still counted as a tap, not a drag

// PRESS-AND-HOLD, for the one panel slot whose verb is a hold rather than a tap: BLOCK, slot 2.
// Same pointer discipline as bindSlotTap — one path for mouse and pen, setPointerCapture so a
// cursor that drifts off the 46px slot still delivers the release — with one deliberate
// difference: there is no TAP_SLOP test, because a pointer dragged off a raised guard is still
// a raised guard until the button comes up.
//
// EVERY exit releases (pointerup, pointercancel, a lost capture, and main.js's blur/visibility
// handlers), because the one failure this must never have is a guard stuck up forever after the
// browser ate an event — the same rule the touch 🛡️ follows with touchend AND touchcancel.
export function bindSlotHold(elm, onDown, onUp) {
  let id = null;
  elm.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return; // right/middle mouse never holds a slot
    id = e.pointerId;
    try { elm.setPointerCapture(e.pointerId); } catch { /* capture unsupported — the up still lands */ }
    e.preventDefault(); // no text selection or drag-image while a guard is up
    onDown();
  });
  const release = (e) => {
    if (id === null || (e && e.pointerId !== id)) return;
    id = null;
    try { if (e) elm.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    onUp();
  };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) elm.addEventListener(ev, release);
}

export function bindSlotTap(elm, fn) {
  let id = null;
  let x0 = 0;
  let y0 = 0;
  elm.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return; // right/middle mouse never activates a slot
    id = e.pointerId; x0 = e.clientX; y0 = e.clientY;
    try { elm.setPointerCapture(e.pointerId); } catch { /* capture unsupported — the up still lands */ }
  });
  const end = (e) => {
    if (e.pointerId !== id) return;
    const tapped = Math.hypot(e.clientX - x0, e.clientY - y0) <= TAP_SLOP;
    id = null;
    try { elm.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    if (tapped) fn(e);
  };
  elm.addEventListener('pointerup', end);
  elm.addEventListener('pointercancel', () => { id = null; });
}

let attackSlotEl = null;
let attackRingEl = null;
let blockSlotEl = null;

export function renderHotbar() {
  const bar = el('hotbar');
  bar.innerHTML = '';
  const atk = document.createElement('div');
  atk.className = 'hotslot attack-slot';
  const atkKey = keybinds.keyName(keybinds.HOTBAR_ATTACK_KEY);
  atk.innerHTML = `<span class="key">${atkKey}</span><span class="ab-icon"><svg class="ico" aria-hidden="true"><use href="#i-sword"/></svg></span><div class="cd-ring"></div>`;
  // The spare rebindable Attack action has NO default key any more (keybinds.js DEFAULTS), so
  // naming it unconditionally printed "(or —)" into the tooltip. It is mentioned only when a
  // player has actually bound one — which is the only case in which it is worth mentioning.
  const spare = keybinds.BIND.attack ? `, or ${keybinds.keyName(keybinds.BIND.attack)}` : '';
  atk.title = `Attack: press ${atkKey}${spare}, or left-click. `
    + 'Swings at whatever you are aimed at, else the nearest enemy in range.';
  bindSlotTap(atk, () => ctx.attack());
  bar.appendChild(atk);
  attackSlotEl = atk;
  attackRingEl = atk.querySelector('.cd-ring');
  // SLOT 2 — BLOCK. Styled like the attack slot because it is the same class of thing: a verb on
  // a fixed digit, not an item you can drag. HOLD to raise the guard, exactly like the key and
  // the touch 🛡️; the slot lights while it is actually up.
  //
  // DESKTOP LAYOUTS ONLY — index.html's `body.touch #hotbar .block-slot` rule hides it on touch,
  // where 🛡️ #btn-block is already block's home and a fifth 46px slot would sit on ⚔️ below
  // 358px wide (the measurement is on that rule). It is rendered rather than skipped so a hybrid
  // 2-in-1 flipping between mouse and touch mid-session gets the right answer with no re-render;
  // the key `2` never depends on this element at all.
  const blk = document.createElement('div');
  blk.className = 'hotslot block-slot';
  const blkKey = keybinds.keyName(keybinds.HOTBAR_BLOCK_KEY);
  blk.innerHTML = `<span class="key">${blkKey}</span><span class="ab-icon"><svg class="ico" aria-hidden="true"><use href="#i-shield"/></svg></span>`;
  // Same conditional the attack slot uses for its spare: B is the DEFAULT block bind, but a
  // player can clear or move it, and naming a key nobody has would be a lie.
  const spareBlock = keybinds.BIND.block ? `, or ${keybinds.keyName(keybinds.BIND.block)}` : '';
  blk.title = `Block: hold ${blkKey}${spareBlock}, or hold this slot. `
    + 'Cuts the damage of an ordinary hit while the guard is up; a boss telegraph pierces it.';
  bindSlotHold(blk, () => ctx.setBlockHeld(true), () => ctx.setBlockHeld(false));
  bar.appendChild(blk);
  blockSlotEl = blk;
  // The first three consumables in the pack, by the ONE rule "Empty your cheeks" also reads
  // (shared/hotbar.js), so the Hollow never tucks away what the bar is showing.
  const consumables = hotbarSlots(ctx.state.inv).map((i) => ({ item: ctx.state.inv[i], i }));
  for (let k = 0; k < HOTBAR_CONSUMABLES; k++) {
    const slot = document.createElement('div');
    slot.className = 'hotslot';
    slot.innerHTML = `<span class="key">${keybinds.keyName(keybinds.HOTBAR_CONSUMABLE_KEYS[k])}</span>`;
    const c = consumables[k];
    if (c) {
      slot.innerHTML += iconHtml(c.item);
      slot.innerHTML += `<span class="qty">${c.item.q || 1}</span>`;
      bindSlotTap(slot, () => ctx.send({ t: 'useitem', i: c.i }));
      bindItemTip(slot, () => c.item);
    }
    bar.appendChild(slot);
  }
  ctx.state.hotbarMap = consumables.map((c) => c.i);
}

// Per-frame cooldown mirror for the attack slot. main.js owns the swing timer (lastAttackAt +
// the gear-speed-scaled 450ms gate) exactly as it owns the ability cooldowns behind
// #ability-bar's rings, and pushes it here each frame. `frac` is 1 = just swung → 0 = ready;
// drawn with the same conic wipe the ability slots use, so the two read as one system.
export function setAttackCooldown(frac) {
  if (!attackRingEl) return;
  const deg = Math.max(0, Math.min(1, frac || 0)) * 360;
  attackRingEl.style.setProperty('--cd', deg.toFixed(0) + 'deg');
  attackSlotEl.classList.toggle('cooling', deg > 0);
}

// Guard lamp for the block slot. main.js owns the ONE `store.me.blocking` expression and pushes
// it here each frame, exactly as it pushes the swing cooldown above, so the slot, the touch 🛡️
// button and the tuck pose can never disagree about whether the guard is up.
export function setBlockSlotOn(on) {
  blockSlotEl?.classList.toggle('on', !!on);
}

// ---- Buffs ----
export function renderBuffs(buffs) {
  const row = el('buff-row');
  const NAMES = { regen: '🧴 regen', dmg: '🍄 +dmg', light: '🔥 torch' };
  row.innerHTML = (buffs || []).map((b) => `<span class="buff-chip">${NAMES[b.k] || b.k} ${Math.ceil(b.ms / 1000)}s</span>`).join('');
}

// ---------------------------------------------------------------------------
// Customizer (title screen + mirror)
// ---------------------------------------------------------------------------
// The exact option lists the creator's pickers offer, exported so nothing has to re-declare
// them. title.js's 🎲 Randomize rolls through THESE arrays (and actors.js's *_COLORS for the
// swatch rows), so a new ear/tail/patch style is reachable by the dice the moment it is added
// here — no second hardcoded count to drift out of sync. #49's lockstep note applies to the
// server-side clamps in persistence.sanitizeLook / npcs.sanitizeCustomNpc, not to this file.
export const EARS_OPTIONS = ['round', 'perky', 'tall', 'wide'];
// 0..5 — mirrors TAIL_STYLES in actors.js and the sanitizeLook/sanitizeCustomNpc clamps
// (the tufted-tail rebuild added 'curved'). Randomize and the pickers both read THIS array,
// so a new style added here reaches both automatically.
export const TUFT_OPTIONS = ['off', 'on'];   // ear tufts, on any ear shape
export const TAIL_OPTIONS = ['classic', 'bushy', 'skinny', 'fluffy', 'plume', 'curved'];
// "PATCH" with none/left/right said nothing about WHAT is patched — it's the cheek/face patch
// (actors.js places it at patchX/patchY/patchZ on the head). Shared with the in-game mirror.
export const PATCH_OPTIONS = ['none', 'left', 'right'];
export const EYE_OPTIONS = EYE_STYLES.map((e) => e.id);

// The picker itself is lookpicker.js: one part at a time, each shape a picture of your own sqwirl wearing it.
// CHEEK CARGO: there is deliberately NO cheeks slider, here or at the Preening Mirror. Cheeks come from how full your
// pack is, server-side, so a slider would be a control that does nothing. The on/off switch is in Settings.
export const buildCustomizer = (container, look, onChange, onPart, onTry) =>
  buildLookPicker(container, look, { ears: EARS_OPTIONS, tufts: TUFT_OPTIONS, tail: TAIL_OPTIONS, patch: PATCH_OPTIONS, eyeShape: EYE_OPTIONS }, { onChange, onPart, onTry });
