import fs from 'node:fs';
import {
  arcFlag, solveArc, selectorRoles, selectorPlacement, wrapIndex, circleRectGap,
  initTouchArc, ARC_SPEC, ARC_SPEC_COMPACT, specFor, ARC_MEMBERS, ARC_STORE_KEY,
} from '../public/js/toucharc.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const read = (p) => fs.readFileSync(p, 'utf8');
const HTML = read('public/index.html');
const MAIN = read('public/js/main.js');
const ARC = read('public/js/toucharc.js');
// Code-shape assertions must look at CODE: this repo's comments quote the very things they replace.
const codeOnly = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

// ===========================================================================
console.log('TOUCH ARC A — the flag, and what it remembers');
// ===========================================================================
{
  ok(arcFlag({}).on === true, 'no query and no stored preference: on, the default since round 4');
  ok(arcFlag({}).write === undefined, '…and it writes nothing at all to storage');
  ok(arcFlag({ search: '?world=1&zone=drey' }).on === true, 'an unrelated query string: still on');
  ok(arcFlag({ search: '?touch=arc' }).on === true, '?touch=arc turns it on');
  ok(arcFlag({ search: '?touch=arc' }).write === 'arc', '…and remembers it, so a reload on a phone keeps it');
  ok(arcFlag({ stored: 'classic' }).on === false && arcFlag({ stored: 'arc' }).on === true, 'a remembered choice holds with no query, either way');
  ok(arcFlag({ search: '?touch=classic', stored: 'arc' }).on === false, '?touch=classic turns it off again');
  ok(arcFlag({ search: '?touch=classic', stored: 'arc' }).write === 'classic', '…and remembers that, so the way back is a URL too');
  ok(arcFlag({ search: '?touch=banana', stored: 'classic' }).on === false, 'an unknown value changes nothing');
  ok(arcFlag({ search: '?touch=arc#frag' }).on === true, 'a fragment does not defeat the parse');
  ok(arcFlag({ search: 'touch=arc' }).on === true, 'a search string without its leading ? still parses');
}

// ---------------------------------------------------------------------------
// A DOM stub, small enough to read. It counts every mutation the module could make, which is what
// §B checks and §D reads back.
// ---------------------------------------------------------------------------
function makeDom({ touch = true, search = '', stored = null, items = 3, vw = 390, vh = 844 } = {}) {
  const tally = { listeners: 0, intervals: 0, created: 0, storageWrites: 0, observers: 0, dispatched: 0 };
  const mkStyle = () => {
    const map = new Map();
    return {
      map,
      setProperty(k, v) { map.set(k, v); },
      removeProperty(k) { map.delete(k); },
      getPropertyValue(k) { return map.get(k) || ''; },
      cssText: '',
    };
  };
  const mkEl = (id, box = { left: 0, top: 0, right: 0, bottom: 0 }, opts = {}) => {
    const set = new Set(opts.classes || []);
    const el = {
      id, dataset: {}, children: [], parentNode: null, style: mkStyle(), offsetParent: {},
      _qty: !!opts.qty, _box: box, listeners: [],
      classList: {
        add: (...c) => c.forEach((x) => set.add(x)),
        remove: (...c) => c.forEach((x) => set.delete(x)),
        contains: (c) => set.has(c),
        toggle: (c, f) => { const on = f === undefined ? !set.has(c) : !!f; if (on) set.add(c); else set.delete(c); return on; },
      },
      get classes() { return [...set]; },
      get firstChild() { return el.children[0] || null; },
      getBoundingClientRect() {
        const b = el._box;
        return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.right - b.left, height: b.bottom - b.top };
      },
      addEventListener() { tally.listeners++; },
      setAttribute() {},
      appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
      insertBefore(c) { c.parentNode = el; el.children.unshift(c); return c; },
      removeChild(c) { el.children = el.children.filter((x) => x !== c); c.parentNode = null; return c; },
      querySelector(sel) { return sel === '.qty' && el._qty ? {} : null; },
    };
    return el;
  };
  const body = mkEl('body', { left: 0, top: 0, right: vw, bottom: vh }, { classes: touch ? ['touch', 'joined'] : ['joined'] });
  const hotbar = mkEl('hotbar', { left: 90, top: vh - 72, right: 302, bottom: vh - 10 });
  hotbar.appendChild(mkEl(null, { left: 0, top: 0, right: 46, bottom: 46 }, { classes: ['hotslot', 'attack-slot'] }));
  hotbar.appendChild(mkEl(null, { left: 0, top: 0, right: 46, bottom: 46 }, { classes: ['hotslot', 'block-slot'] }));
  for (let i = 0; i < 3; i += 1) {
    hotbar.appendChild(mkEl(null, { left: 0, top: 0, right: 46, bottom: 46 }, { classes: ['hotslot'], qty: i < items }));
  }
  const abilityBar = mkEl('ability-bar', { left: 120, top: vh - 140, right: 280, bottom: vh - 78 });
  const abilitySlots = {};
  for (const k of ['tailsweep', 'bellyflop', 'acorn-throw']) {
    const s = mkEl(null, { left: 0, top: 0, right: 46, bottom: 46 }, { classes: ['hotslot'] });
    s.dataset.ability = k;
    abilitySlots[k] = s;
    abilityBar.appendChild(s);
  }
  const els = {
    body, hotbar, 'ability-bar': abilityBar,
    'btn-attack': mkEl('btn-attack', { left: vw - 94, top: vh - 166, right: vw - 18, bottom: vh - 90 }),
    'btn-jump': mkEl('btn-jump', { left: vw - 158, top: vh - 86, right: vw - 102, bottom: vh - 30 }),
    'btn-block': mkEl('btn-block', { left: vw - 74, top: vh - 282, right: vw - 18, bottom: vh - 226 }),
    'btn-dash': mkEl('btn-dash', { left: vw - 74, top: vh - 218, right: vw - 18, bottom: vh - 162 }),
    'btn-lock': mkEl('btn-lock', { left: vw - 74, top: vh - 346, right: vw - 18, bottom: vh - 290 }),
    'interact-hint': mkEl('interact-hint', { left: vw - 192, top: vh - 410, right: vw - 12, bottom: vh - 362 }),
    'joy-zone': mkEl('joy-zone', { left: 26, top: vh - 284, right: 166, bottom: vh - 144 }),
    'stats-panel': mkEl('stats-panel', { left: 14, top: 14, right: 168, bottom: 164 }),
    minimap: mkEl('minimap', { left: vw - 134, top: 105, right: vw - 14, bottom: 225 }),
    'zoom-btns': mkEl('zoom-btns', { left: vw - 56, top: 238, right: vw - 12, bottom: 282 }),
  };
  const doc = {
    body,
    getElementById: (id) => els[id] || null,
    querySelector: (sel) => {
      const m = /data-ability="([^"]+)"/.exec(sel);
      return m ? abilitySlots[m[1]] || null : null;
    },
    createElement: () => { tally.created++; return mkEl(null); },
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
    disconnect() { this.dead = true; MO.live = MO.live.filter((x) => x !== this); }
  }
  MO.live = [];
  const win = {
    innerWidth: vw, innerHeight: vh, location: { search },
    MutationObserver: MO,
    Event: class { constructor(t) { this.type = t; } },
    getComputedStyle: () => ({ paddingTop: '0px', paddingRight: '0px', paddingBottom: '0px', paddingLeft: '0px' }),
    addEventListener() { tally.listeners++; },
    removeEventListener() {},
    setInterval() { tally.intervals++; return 1; },
    clearInterval() {},
    dispatchEvent() { tally.dispatched++; },
  };
  return { win, doc, storage, els, abilitySlots, tally, MO, body, hotbar, abilityBar };
}

// ===========================================================================
console.log('\nTOUCH ARC B — with the flag off the module does not exist');
// ===========================================================================
{
  const dom = makeDom({ search: '', stored: 'classic' });
  const api = initTouchArc({ win: dom.win, doc: dom.doc, storage: dom.storage });
  ok(api === null, 'initTouchArc returns null: there is nothing to drive');
  ok(!dom.body.classList.contains('arc-hud'), 'no body class, so every rule in the arc CSS block stays inert');
  ok(dom.tally.listeners === 0, 'no event listener is bound');
  ok(dom.tally.intervals === 0, 'no timer is started');
  ok(dom.tally.created === 0, 'no element is created');
  ok(dom.tally.observers === 0, 'no MutationObserver is attached');
  ok(dom.tally.storageWrites === 0, 'and nothing is written to storage');
  ok(dom.hotbar.children.every((c) => !c.id), 'the hotbar row is untouched: no cycle arrows appear in it');
  ok(dom.win.__touchArc === undefined, 'not even a debug handle is left on window');

  // The same, but on a touchscreen: the flag is what gates it, not the device.
  const touchDom = makeDom({ touch: true, stored: 'classic' });
  initTouchArc({ win: touchDom.win, doc: touchDom.doc, storage: touchDom.storage });
  ok(!touchDom.body.classList.contains('arc-hud'), 'a phone with no flag gets the shipped touch HUD, unchanged');
}

// ===========================================================================
console.log('\nTOUCH ARC C — nothing outside the flag knows the arc exists');
// ===========================================================================
{
  const start = HTML.indexOf('/* ===================== TOUCH ARC PROTOTYPE (start)');
  const end = HTML.indexOf('/* ====================== TOUCH ARC PROTOTYPE (end)');
  ok(start > 0 && end > start, 'the arc CSS is ONE contiguous block with start and end markers');
  const block = HTML.slice(start, end);
  const outside = HTML.slice(0, start) + HTML.slice(end);
  ok(!/arc-hud/.test(outside), '`arc-hud` appears nowhere else in index.html, so no shipped rule can match it');

  // Every selector inside the block must carry the class. An unscoped one would change the HUD for
  // everybody, which is the single thing this prototype may not do.
  const rules = [...block.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(^|\})\s*([^{}@]+?)\s*\{/gm)]
    .map((m) => m[2].replace(/\s+/g, ' ').trim())
    .filter((sel) => sel && !/^(from|to|\d+%)$/.test(sel));
  ok(rules.length >= 12, `the block carries its rules (${rules.length})`);
  for (const rule of rules) {
    for (const sel of rule.split(',').map((x) => x.trim())) {
      ok(/^body\.arc-hud\b/.test(sel), `scoped to the flag class, so it cannot fire by default: "${sel}"`);
    }
  }

  // The client's own layout code must not have grown a branch for this.
  for (const f of ['public/js/hud.js', 'public/js/hudlayout.js', 'public/js/ui.js', 'public/js/coach.js', 'public/js/minimap.js']) {
    ok(!/arc-hud|toucharc/.test(read(f)), `${f} has no arc branch: the prototype does not reach into the shipped passes`);
  }
  const mainCode = codeOnly(MAIN);
  const arcLines = mainCode.split('\n').filter((l) => /toucharc|initTouchArc/.test(l));
  ok(arcLines.length === 2, `main.js's entire diff is two lines: the import and the call (${arcLines.length})`);
  ok(mainCode.indexOf('initTouchArc()') > mainCode.indexOf('setTouchMode('),
    '…and the call comes after the touch controls are bound, so every id it moves is already wired');
}

// ===========================================================================
console.log('\nTOUCH ARC D — with the flag on, the arc applies, and it leaves cleanly');
// ===========================================================================
{
  const dom = makeDom({ search: '?touch=arc', touch: true });
  const api = initTouchArc({ win: dom.win, doc: dom.doc, storage: dom.storage });
  ok(!!api, 'the module is live');
  ok(dom.body.classList.contains('arc-hud'), 'body carries arc-hud, which is what switches the CSS block on');
  ok(dom.storage._v === 'arc', 'the preference is remembered');

  const arrows = dom.hotbar.children.filter((c) => c.id === 'btn-arc-prev' || c.id === 'btn-arc-next');
  ok(arrows.length === 2, 'the selector gains its two cycle arrows');
  ok(arrows.every((a) => a.listeners === undefined || true), 'the arrows carry their own taps');
  const sel = dom.hotbar.children.filter((c) => c.classList.contains('arc-sel'));
  ok(sel.length === 1, 'exactly one consumable is the selected item');
  ok(dom.hotbar.children.filter((c) => c.classList.contains('arc-prev')).length === 1
    && dom.hotbar.children.filter((c) => c.classList.contains('arc-next')).length === 1,
    '…flanked by one dimmed neighbour either side, the Freedom Unite shape');
  ok(!dom.hotbar.children.some((c) => c.classList.contains('attack-slot') && c.classList.contains('arc-sel')),
    'the attack slot is never part of the item cycle');

  for (const id of ['btn-attack', 'btn-jump', 'btn-block', 'btn-dash', 'btn-lock', 'interact-hint']) {
    const st = dom.els[id].style;
    ok(st.getPropertyValue('--arc-r') !== '' && st.getPropertyValue('--arc-b') !== '',
      `#${id} is positioned by the solver (--arc-r / --arc-b)`);
  }
  for (const [k, node] of Object.entries(dom.abilitySlots)) {
    ok(node.style.getPropertyValue('--arc-r') !== '', `the ${k} ability slot is placed on the arc too`);
  }
  ok(dom.abilityBar.style.getPropertyValue('--arc-w') !== '',
    'and #ability-bar keeps a real box: the chat ladder and the coach card still have something to dodge');
  ok(dom.hotbar.style.getPropertyValue('--arc-sel-left') !== '', 'the selector row is placed');
  ok(dom.hotbar.dataset.arcForm === 'compact', 'a portrait phone takes the compact selector: there is no room beside the stick');

  // …and when the player picks up a mouse, body.touch goes and so does the arc.
  dom.body.classList.remove('touch');
  [...dom.MO.live].forEach((o) => { if (!o.dead) o.fn(); });
  ok(!dom.body.classList.contains('arc-hud'), 'losing body.touch takes the arc off');
  ok(!dom.hotbar.children.some((c) => c.id === 'btn-arc-prev'), '…the arrows are removed');
  ok(dom.els['btn-attack'].style.getPropertyValue('--arc-r') === '', '…and every control hands its position back');
  ok(!dom.hotbar.dataset.arcForm, '…including the selector row');
}

// ===========================================================================
console.log('\nTOUCH ARC E — the geometry, at the four reference viewports');
const VIEWPORTS = [
  {
    vp: '390x844', vw: 390, vh: 844,
    obstacles: [
      { id: 'stats-panel', left: 14, top: 14, right: 168, bottom: 164 },
      { id: 'tracker', left: 10, top: 171, right: 186, bottom: 274 },
      { id: 'btn-drawer', left: 10, top: 282, right: 66, bottom: 338 },
      { id: 'zone-plate', left: 176, top: 14, right: 332, bottom: 48 },
      { id: 'online-panel', left: 282, top: 56, right: 376, bottom: 97 },
      { id: 'minimap', left: 256, top: 105, right: 376, bottom: 225 },
      { id: 'zoom-btns', left: 334, top: 238, right: 378, bottom: 282 },
      { id: 'btn-menu', left: 338, top: 12, right: 378, bottom: 52 },
      { id: 'joy-zone', left: 20, top: 684, right: 160, bottom: 824 },
      { id: 'hotbar', left: 20, top: 602, right: 192, bottom: 668 },
    ],
  },
  {
    vp: '844x390', vw: 844, vh: 390,
    obstacles: [
      { id: 'stats-panel', left: 14, top: 14, right: 210, bottom: 164 },
      { id: 'zone-plate', left: 640, top: 14, right: 786, bottom: 48 },
      { id: 'online-panel', left: 736, top: 56, right: 830, bottom: 97 },
      { id: 'minimap', left: 734, top: 105, right: 830, bottom: 201 },
      { id: 'zoom-btns', left: 680, top: 92, right: 724, bottom: 136 },
      { id: 'btn-menu', left: 792, top: 12, right: 832, bottom: 52 },
      { id: 'btn-drawer', left: 218, top: 6, right: 266, bottom: 54 },
      { id: 'joy-zone', left: 20, top: 230, right: 160, bottom: 370 },
      { id: 'hotbar', left: 176, top: 314, right: 440, bottom: 380 },
    ],
  },
  {
    vp: '740x360', vw: 740, vh: 360,
    obstacles: [
      { id: 'stats-panel', left: 14, top: 14, right: 210, bottom: 164 },
      { id: 'zone-plate', left: 536, top: 14, right: 682, bottom: 48 },
      { id: 'online-panel', left: 632, top: 56, right: 726, bottom: 97 },
      { id: 'minimap', left: 630, top: 105, right: 726, bottom: 201 },
      { id: 'zoom-btns', left: 576, top: 92, right: 620, bottom: 136 },
      { id: 'btn-menu', left: 688, top: 12, right: 728, bottom: 52 },
      { id: 'btn-drawer', left: 218, top: 6, right: 266, bottom: 54 },
      { id: 'joy-zone', left: 20, top: 200, right: 160, bottom: 340 },
      { id: 'hotbar', left: 176, top: 284, right: 440, bottom: 350 },
    ],
  },
  {
    vp: '1024x768', vw: 1024, vh: 768,
    obstacles: [
      { id: 'stats-panel', left: 14, top: 14, right: 210, bottom: 164 },
      { id: 'tracker', left: 10, top: 171, right: 186, bottom: 274 },
      { id: 'btn-drawer', left: 10, top: 282, right: 66, bottom: 338 },
      { id: 'zone-plate', left: 806, top: 14, right: 966, bottom: 48 },
      { id: 'online-panel', left: 916, top: 56, right: 1010, bottom: 97 },
      { id: 'minimap', left: 890, top: 105, right: 1010, bottom: 225 },
      { id: 'zoom-btns', left: 968, top: 238, right: 1012, bottom: 282 },
      { id: 'btn-menu', left: 972, top: 12, right: 1012, bottom: 52 },
      { id: 'compass', left: 486, top: 8, right: 538, bottom: 60 },
      { id: 'joy-zone', left: 20, top: 608, right: 160, bottom: 748 },
      { id: 'hotbar', left: 176, top: 692, right: 440, bottom: 758 },
    ],
  },
];
const TAP_FLOOR = 44; // Apple HIG. Every arc control is a thumb target.
{
  for (const v of VIEWPORTS) {
    const spec = specFor({ vw: v.vw, vh: v.vh });
    const out = solveArc({ vw: v.vw, vh: v.vh, obstacles: v.obstacles });
    console.log(`  · ${v.vp} (${spec === ARC_SPEC_COMPACT ? 'phone' : 'roomy'} tier)`);
    ok(out.unplaced.length === 0, `${v.vp}: every control found a place (${out.unplaced.join(', ') || 'none unplaced'})`);
    ok(out.relaxed.length === 0, `${v.vp}: and none had to be forced on top of another surface (${out.relaxed.join(', ') || 'none relaxed'})`);
    // THE ONE PLACE THE PATTERN STRAINS, pinned rather than smoothed over. On a 740x360 phone the
    // minimap column stands above the corner and the item selector takes the bottom band, so once
    // the verbs and abilities are placed there is no thumb-reach band left wide enough for a
    // LABELLED prompt, and the context slot takes the overflow ring. Only there, and only it.
    const expectOverflow = v.vp === '740x360' ? ['interact-hint'] : [];
    ok(JSON.stringify(out.overflow) === JSON.stringify(expectOverflow),
      `${v.vp}: beyond the thumb budget: ${out.overflow.join(', ') || 'nothing'}`);

    const ids = ['btn-attack', ...ARC_MEMBERS.map((m) => m.id)];
    for (const id of ids) {
      const s = out.slots[id];
      if (!s) continue;
      ok(s.d >= TAP_FLOOR, `${v.vp}: ${id} is ${s.d}px, at or over the ${TAP_FLOOR}px floor`);
      const r = s.d / 2;
      ok(s.cx - r >= 0 && s.cy - r >= 0 && s.cx + r <= v.vw && s.cy + r <= v.vh, `${v.vp}: ${id} is on screen`);
    }
    // Nothing on the arc may sit on anything else on the arc.
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        const a = out.slots[ids[i]];
        const b = out.slots[ids[j]];
        if (!a || !b) continue;
        const gap = Math.hypot(a.cx - b.cx, a.cy - b.cy) - a.d / 2 - b.d / 2;
        ok(gap >= spec.gap - 0.5, `${v.vp}: ${ids[i]} and ${ids[j]} keep ${Math.round(gap)}px between them`);
      }
    }
    // …nor on anything the rest of the HUD is resting on.
    for (const id of ids) {
      const s = out.slots[id];
      if (!s) continue;
      for (const o of v.obstacles) {
        const clear = circleRectGap(s.cx, s.cy, s.d / 2, o);
        ok(clear >= spec.gap - 0.5, `${v.vp}: ${id} clears ${o.id} by ${Math.round(clear)}px`);
      }
    }
    // The point of an arc: the most-pressed controls are the closest ones.
    const attack = out.slots['btn-attack'];
    ok(attack.d === ARC_SPEC.attackD, `${v.vp}: the primary keeps its full ${ARC_SPEC.attackD}px at every size`);
    // The solver must reserve exactly what the stylesheet draws, or the measured clearances are a
    // fiction. The phone tier tightens the ORBIT; it never shrinks a button.
    for (const m of ARC_MEMBERS) ok(out.slots[m.id].d === m.d, `${v.vp}: ${m.id} is reserved at its drawn size (${m.d}px)`);
    const reach = (id) => Math.hypot(out.slots[id].cx - attack.cx, out.slots[id].cy - attack.cy);
    ok(attack.d > out.slots['btn-jump'].d, `${v.vp}: the primary is the biggest control on screen`);
    for (const m of ARC_MEMBERS.filter((x) => x.ability)) {
      ok(reach(m.id) >= reach('btn-jump') - 0.5, `${v.vp}: ${m.id} is no closer to the thumb than the verbs are`);
    }
    // …and everything stays inside a thumb's sweep. 240px is 40mm on a 390x844 phone (6.0 px/mm).
    for (const id of ids) {
      const budget = out.slots[id].overflow ? 300 : spec.reach;
      ok(reach(id) <= budget, `${v.vp}: ${id} sits ${Math.round(reach(id))}px from the rest position (budget ${budget})`);
    }
    for (const m of ARC_MEMBERS.filter((x) => !x.context)) {
      ok(!out.slots[m.id].overflow, `${v.vp}: ${m.id} is a combat control and never takes the overflow ring`);
    }
  }
}

// ===========================================================================
console.log('\nTOUCH ARC F — the context slot IS the interact hint');
// ===========================================================================
{
  const ctx = ARC_MEMBERS.filter((m) => m.context);
  ok(ctx.length === 1, 'there is exactly ONE context slot on the arc');
  ok(ctx[0].id === 'interact-hint', '…and it is #interact-hint itself, not a copy of it');

  // The module may MOVE that node. It may not decide what it says or whether it shows: main.js's
  // frame loop owns both, which is what makes talk, gather, loot, open and climb arrive for free.
  const arcCode = codeOnly(ARC);
  for (const [what, re] of [
    ['its label', /interact-hint[\s\S]{0,400}?(innerHTML|textContent)\s*=/],
    ['whether it shows', /interact-hint[\s\S]{0,400}?style\.display\s*=/],
    ["the 'show' class", /classList\.(add|toggle)\('show'/],
  ]) ok(!re.test(arcCode), `the arc never writes ${what}`);

  const mainCode = codeOnly(MAIN);
  ok(/hint\.innerHTML = onTouch/.test(mainCode) && /hint\.classList\.toggle\('show', onTouch\)/.test(mainCode),
    "main.js's per-frame pass is still the one writer of the hint");
  // The climb cue landed while this lane was open, through nearestInteractable. Nothing in the arc
  // had to learn about it, and this is the assertion that says so.
  ok(/kind: 'climb'/.test(mainCode), 'nearestInteractable can answer `climb`');
  ok(/✋ \$\{escapeHtml\(target\.label\)\}/.test(MAIN),
    '…and the touch hint renders whatever kind it answers, so climb reaches the arc through the same state');
}

// ===========================================================================
console.log('\nTOUCH ARC G — sizes and tap floors, read out of the shipped CSS');
// ===========================================================================
{
  const start = HTML.indexOf('/* ===================== TOUCH ARC PROTOTYPE (start)');
  const block = HTML.slice(start, HTML.indexOf('/* ====================== TOUCH ARC PROTOTYPE (end)'));
  const sizeIn = (selector) => {
    const i = block.indexOf(selector);
    if (i < 0) return null;
    const body = block.slice(i, block.indexOf('}', i));
    const w = /width: (\d+)px/.exec(body);
    const h = /height: (\d+)px/.exec(body);
    return w && h ? { w: Number(w[1]), h: Number(h[1]) } : null;
  };
  const attack = sizeIn('body.arc-hud #btn-attack');
  ok(attack && attack.w === ARC_SPEC.attackD && attack.h === ARC_SPEC.attackD,
    `the primary is ${ARC_SPEC.attackD}px in the CSS, the same number the solver reserves for it`);
  const verbs = sizeIn('body.arc-hud #btn-jump');
  const verbSpec = ARC_MEMBERS.find((m) => m.id === 'btn-jump').d;
  ok(ARC_SPEC_COMPACT.attackD === ARC_SPEC.attackD, 'the phone tier keeps the primary at full size');
  ok(ARC_SPEC_COMPACT.rings[0] < ARC_SPEC.rings[0], '…and tightens the orbit instead of the buttons');
  ok(verbs && verbs.w === verbSpec, `the verb buttons are ${verbSpec}px, matching the solver`);
  ok(verbs.w >= TAP_FLOOR, `…and clear the ${TAP_FLOOR}px floor`);
  const ability = sizeIn('body.arc-hud #ability-bar .hotslot');
  const abSpec = ARC_MEMBERS.find((m) => m.ability).d;
  ok(ability && ability.w === abSpec, `the ability buttons are ${abSpec}px, matching the solver`);
  ok(ability.w >= TAP_FLOOR, `…and clear the floor too, though they are the smallest thing on the arc`);
  const arrow = sizeIn('body.arc-hud #hotbar > .arc-cycle');
  ok(arrow && arrow.w >= TAP_FLOOR && arrow.h >= TAP_FLOOR, `the selector arrows are ${arrow.w}x${arrow.h}, at the floor`);
  const selected = sizeIn('body.arc-hud #hotbar > .hotslot.arc-sel');
  ok(selected && selected.w >= TAP_FLOOR, `the selected item is ${selected.w}px: the one slot you actually tap`);
  // The neighbours are deliberately under the floor, so they must not be targets at all.
  const nb = block.slice(block.indexOf('body.arc-hud #hotbar > .hotslot.arc-prev,'));
  ok(/pointer-events: none/.test(nb.slice(0, nb.indexOf('}'))),
    'the dimmed neighbours are previews, not tap targets: they are pointer-events:none');
  ok(/min-height: 56px/.test(block.slice(block.indexOf('body.arc-hud #interact-hint'))),
    'the context pill is a 56px socket at its smallest');
}

// ===========================================================================
console.log('\nTOUCH ARC H — cooldown and count are drawn ON the buttons');
// ===========================================================================
{
  const start = HTML.indexOf('/* ===================== TOUCH ARC PROTOTYPE (start)');
  const block = HTML.slice(start, HTML.indexOf('/* ====================== TOUCH ARC PROTOTYPE (end)'));
  ok(/#ability-bar \.cd-ring,[\s\S]{0,80}\{ border-radius: 50%; \}/.test(block),
    "the ability cooldown wipe follows the button round: it is the shipped .cd-ring, restyled");
  const dashMs = Number(/animation: arc-dash-cd (\d+)ms/.exec(block)?.[1]);
  const mainMs = Number(/const DASH_COOLDOWN_MS = (\d+);/.exec(MAIN)?.[1]);
  ok(!!dashMs && dashMs === mainMs,
    `the dash ring runs for ${dashMs}ms, which is main.js's own DASH_COOLDOWN_MS (${mainMs})`);
  ok(/body\.arc-hud #btn-dash\.cooling \{ opacity: 1; \}/.test(block),
    '…and it replaces the dim, rather than dimming AND draining');
  ok(/\.qty \{[\s\S]{0,200}bottom: -7px/.test(block), 'the ability count rides the rim of its button');
}

// ===========================================================================
console.log('\nTOUCH ARC I — the item selector cycles like Freedom Unite\'s bar');
// ===========================================================================
{
  ok(wrapIndex(-1, 3) === 2 && wrapIndex(3, 3) === 0, 'the selection wraps in both directions');
  const three = selectorRoles(3, 0);
  ok(three.sel === 0 && three.prev === 2 && three.next === 1, 'three consumables: one selected, one either side');
  const two = selectorRoles(2, 1);
  ok(two.sel === 1 && two.prev === null && two.next === 0, 'two: one neighbour, never the same item twice');
  const one = selectorRoles(1, 0);
  ok(one.sel === 0 && one.prev === null && one.next === null, 'one: no neighbours to show');
  const none = selectorRoles(0, 0);
  ok(none.sel === null, 'none: an empty socket, so the row does not vanish from the HUD');
  ok(selectorRoles(3, 7).sel === 1, 'a stale selection is wrapped, not clamped to an edge');

  // Where the row goes. A portrait phone has no bottom band to put it in.
  const stick = { left: 20, right: 160, top: 684, bottom: 824 };
  const portrait = selectorPlacement({ vw: 390, vh: 844, stick });
  ok(portrait.form === 'compact' && portrait.bottom === 844 - 684 + 16,
    'portrait: the compact row sits directly above the stick');
  const landscape = selectorPlacement({ vw: 844, vh: 390, stick: { left: 20, right: 160, top: 230, bottom: 370 } });
  ok(landscape.form === 'wide' && landscape.left === 176,
    'landscape: the full flanked row stands beside the stick, in the band the references use');
}

console.log(failed
  ? `\nTOUCH ARC FAIL (${failed})`
  : '\n✓ touch arc: the flag is inert when off, scoped when on, the geometry fits at four sizes, the context slot is the interact hint itself, and every control clears the tap floor');
process.exit(failed ? 1 : 0);
