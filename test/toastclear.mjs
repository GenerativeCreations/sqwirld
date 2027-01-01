
import fs from 'node:fs';
import {
  selfBox, toastDock, intersects, playerBox, TOAST_FLOOR, TOAST_GAP, TOAST_EDGE, TOAST_AVOID, TOAST_MODES,
  ALL_SURFACES, HUD_GAP,
} from '../public/js/hudlayout.js';
import { tagScaleFor, PITCH_DEFAULT, MIN_ASPECT } from '../public/js/camassist.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const read = (p) => fs.readFileSync(p, 'utf8');
const codeOnly = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const R = (left, top, right, bottom) => ({ left, top, right, bottom });
const area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
  * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

// The live camera, as main.js builds it (VIEW_SIZE 13, the MIN_ASPECT floor, resting zoom 2.0, the
// designed pitch), handed to selfBox exactly as measureSelfScreen hands it.
const VIEW_SIZE = 13, PLAY_ZOOM = 2.0;
const selfAt = (vw, vh, zoom, pitch = PITCH_DEFAULT) => {
  const aspect = vw / vh;
  const halfH = VIEW_SIZE * Math.max(1, MIN_ASPECT / aspect);
  const f = tagScaleFor(zoom, PLAY_ZOOM, (2 * halfH * aspect) / zoom);
  return selfBox({
    vw, vh, ppu: (vh * zoom) / (2 * halfH), sinPitch: Math.sin(pitch), lift: 1.0, // main.js LENS_LIFT
    crest: 2.1, poolR: 0.95, tagY: 1.7, tagW: 2.6 * f, tagH: 0.65 * f,
  });
};
const round = (r) => R(Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom));
const near = (a, b, d = 2) => ['left', 'top', 'right', 'bottom'].every((k) => Math.abs(a[k] - b[k]) <= d);

// The burst, as the real client measured it (index.html .toast / .toast-quest at 13px): the Accept's
// toast first, then the level, the turn-in and the next Accept, oldest first.
const BURST = [
  { text: 'Quest accepted: Bonk the Dummy', w: 251, h: 29 },
  { text: '⭐ Level 2!', w: 108, h: 44 },
  { text: '✅ Quest complete: Bonk the Dummy!', w: 278, h: 44 },
  { text: 'Quest accepted: Bonk the Mice', w: 232, h: 29 },
];
const stackH = (items) => items.reduce((s, t) => s + t.h, 0) + Math.max(0, items.length - 1) * TOAST_GAP;
const stackW = (items) => Math.max(...items.map((t) => t.w));

// The HUD at the dummy, measured in the live client at the resting zoom (a fresh guest, the guest
// card still up), with the coach card where it stood when the hit landed ("Up the runway east").
const SCENES = {
  desktop: {
    vw: 1280, vh: 720, coach: R(440, 523, 840, 574),
    rects: {
      hotbar: R(505, 644, 775, 706), 'ability-bar': R(557, 590, 723, 652), 'emote-btn': R(783, 606, 829, 652),
      'stats-panel': R(14, 14, 266, 170), 'guest-badge': R(489, 88, 791, 150), tracker: R(14, 177, 246, 269),
      'zone-plate': R(1000, 12, 1216, 52), 'online-panel': R(1146, 60, 1266, 110), minimap: R(1066, 118, 1266, 318),
      'chat-panel': R(14, 626, 364, 706), compass: R(611, 12, 669, 70), 'btn-menu': R(1228, 12, 1268, 52),
      'minimap-legend': R(1070, 292, 1092, 315), 'levelup-banner': R(540, 173, 740, 214),
    },
    measured: R(568, 289, 712, 433), // store.meScreen at the resting zoom
    before: { self: R(589, 283, 691, 384), stackFoot: 505, overlap: 4080 }, // the proof's own camera
  },
  portrait: {
    vw: 390, vh: 844, coach: R(65, 499, 325, 544),
    rects: {
      hotbar: R(76, 686, 288, 748), 'btn-attack': R(296, 690, 372, 766), 'btn-jump': R(232, 758, 288, 814),
      'btn-lock': R(316, 626, 372, 682), 'btn-block': R(316, 562, 372, 618), 'stats-panel': R(14, 14, 168, 184),
      'guest-badge': R(44, 88, 346, 167), tracker: R(10, 191, 186, 294), 'zone-plate': R(176, 14, 332, 48),
      'online-panel': R(287, 56, 376, 97), minimap: R(256, 105, 376, 225), 'zoom-btns': R(284, 238, 378, 332),
      'joy-zone': R(26, 560, 166, 700), compass: R(316, 338, 360, 382), 'btn-menu': R(338, 12, 378, 52),
      'btn-drawer': R(10, 302, 66, 358), 'minimap-legend': R(260, 199, 282, 222), 'levelup-banner': R(98, 203, 293, 285),
    },
    measured: R(163, 390, 227, 455),
    before: { self: R(172, 387, 218, 433), stackFoot: 481, overlap: 2116, wrapped: true },
  },
  landscape: {
    vw: 844, vh: 390, coach: R(304, 266, 540, 303),
    rects: {
      hotbar: R(256, 320, 468, 382), 'btn-attack': R(772, 318, 832, 378), 'btn-jump': R(722, 334, 766, 378),
      'btn-lock': R(672, 334, 716, 378), 'btn-block': R(622, 334, 666, 378), 'stats-panel': R(14, 14, 210, 164),
      'guest-badge': R(271, 88, 573, 167), 'zone-plate': R(640, 14, 786, 48), 'online-panel': R(741, 56, 830, 97),
      minimap: R(734, 105, 830, 201), 'zoom-btns': R(630, 170, 724, 264), 'joy-zone': R(26, 238, 166, 378),
      'chat-panel': R(218, 96, 378, 136), compass: R(668, 56, 712, 100), 'btn-menu': R(792, 12, 832, 52),
      'btn-drawer': R(218, 6, 266, 54), 'minimap-legend': R(714, 175, 736, 198), 'levelup-banner': R(322, 94, 522, 135),
    },
    measured: R(383, 157, 461, 234),
    before: { self: R(394, 153, 450, 208), stackFoot: 240, overlap: 3080 },
  },
};
const homeOf = (sc) => Math.max(TOAST_FLOOR, sc.vh - sc.coach.top + 18); // coach.js: --coach-top = bottom + h + FLOOR_GAP
const obstaclesOf = (sc) => [...Object.values(sc.rects), sc.coach];

// ===========================================================================
console.log('TOAST CLEAR 1 — your squirrel\'s box, from the camera');
// ===========================================================================
{
  for (const [name, sc] of Object.entries(SCENES)) {
    const b = round(selfAt(sc.vw, sc.vh, PLAY_ZOOM));
    ok(near(b, sc.measured), `${name} ${sc.vw}x${sc.vh} at the resting zoom: ${JSON.stringify(b)} is the box the live client measured (${JSON.stringify(sc.measured)}, ±2px)`);
  }
  const d = selfAt(1280, 720, PLAY_ZOOM);
  ok(Math.abs((d.left + d.right) / 2 - 640) < 1e-9, 'the camera looks at the squirrel: the box is centred across');
  ok(d.top < 360 && d.bottom > 360, '…and straddles the viewport centre, the head above it and the ground light below');
  // It is a CAMERA box, not a ruler: zooming in draws the squirrel bigger and the box follows.
  const z5 = selfAt(1280, 720, 5.0), z1 = selfAt(1280, 720, 1.0);
  ok(z5.bottom - z5.top > d.bottom - d.top && d.bottom - d.top > z1.bottom - z1.top,
    `taller as you zoom in (${Math.round(z1.bottom - z1.top)} → ${Math.round(d.bottom - d.top)} → ${Math.round(z5.bottom - z5.top)}px at zoom 1 / 2 / 5)`);
  const fixed = playerBox({ vw: 1280, vh: 720 });
  ok(z5.top < fixed.top - 50, `…which the fixed estimate cannot do: at zoom 5 the head is at y${Math.round(z5.top)}, playerBox says y${fixed.top}`);
  // A steeper camera foreshortens the body and lengthens the ground; the box follows that too.
  const steep = selfAt(1280, 720, PLAY_ZOOM, 1.2);
  const feetAt = (pitch) => 360 + 1.0 * Math.cos(pitch) * (720 * PLAY_ZOOM) / (2 * VIEW_SIZE); // where they stand below the point looked at
  ok(steep.bottom - feetAt(1.2) > d.bottom - feetAt(PITCH_DEFAULT), 'a steeper pitch reaches further down the ground light');
}

// ===========================================================================
console.log('\nTOAST CLEAR 2 — the level-up burst at the dummy, with the coach card up');
// ===========================================================================
{
  // THE SHIPPED SHAPE, from the before-stills' own numbers: every toast shown, centred, foot on
  // max(150, --coach-top). It covered the squirrel in all three. This is what makes the sweep below
  // a test rather than a description: the same scenes, the old rule, a real overlap.
  for (const [name, sc] of Object.entries(SCENES)) {
    const items = sc.before.wrapped
      ? [{ w: 195, h: 46 }, { w: 108, h: 44 }, { w: 195, h: 61 }, { w: 195, h: 46 }] // squeezed to 195px at left:50% (index.html, before)
      : BURST;
    const H = stackH(items), W = stackW(items);
    const old = R(sc.vw / 2 - W / 2, sc.before.stackFoot - H, sc.vw / 2 + W / 2, sc.before.stackFoot);
    ok(area(old, sc.before.self) > 0, `${name}: the shipped stack covers the squirrel (${area(old, sc.before.self)} px², the proof measured ${sc.before.overlap})`);
    const d = toastDock({ vw: sc.vw, vh: sc.vh, items: BURST, shown: 1, home: sc.vh - sc.before.stackFoot, player: sc.before.self, obstacles: obstaclesOf(sc) });
    ok(!intersects(d.box, sc.before.self), `${name}: the dock clears it (${d.mode}, ${d.count} of ${BURST.length} up, box ${JSON.stringify(round(d.box))})`);
  }

  // THE SWEEP. Every scene at every zoom the wheel reaches (0.5 to 5.0), and at the shallow and steep
  // ends of the pitch band. The invariant is the brief's: the toasts on screen never cover the
  // squirrel. Readable means at least one is up, each at its own size, inside the viewport, and a
  // stack that MOVED lands on no other surface.
  const ZOOMS = [0.5, 1, 1.5, 2, 2.6, 3.5, 5];
  const PITCHES = [0.44, PITCH_DEFAULT, 1.0];
  const seen = new Set();
  let cases = 0, clean = 0, moved = 0;
  const lastResort = [];
  for (const [name, sc] of Object.entries(SCENES)) {
    for (const zoom of ZOOMS) {
      for (const pitch of PITCHES) {
        const player = selfAt(sc.vw, sc.vh, zoom, pitch);
        const obstacles = obstaclesOf(sc);
        for (const shown of [0, 1]) {
          const d = toastDock({ vw: sc.vw, vh: sc.vh, items: BURST, shown, home: homeOf(sc), player, obstacles });
          cases++;
          seen.add(d.mode);
          const fits = TOAST_EDGE + stackH(BURST.slice(0, d.count)) <= player.top - HUD_GAP;
          const okBox = !intersects(d.box, player) && d.count >= Math.max(1, shown)
            && d.box.left >= 0 && d.box.right <= sc.vw && d.box.top >= 0 && d.box.bottom <= sc.vh
            && Math.round(d.box.right - d.box.left) === stackW(BURST.slice(0, d.count))
            && Math.round(d.box.bottom - d.box.top) === stackH(BURST.slice(0, d.count));
          const okMove = !['beside', 'over'].includes(d.mode) || !obstacles.some((r) => intersects(d.box, r));
          if (okBox && okMove) clean++;
          else if (!fits && d.mode === 'home') { clean++; lastResort.push(`${name}@${zoom}`); } // the documented last resort: no room above the head for even one
          else console.log(`    ${name} zoom ${zoom} pitch ${pitch.toFixed(2)} shown ${shown}: ${JSON.stringify(d)} player ${JSON.stringify(round(player))}`);
          if (d.mode !== 'home') moved++;
        }
      }
    }
  }
  ok(clean === cases, `${clean}/${cases} scene x zoom x pitch cases: the toasts on screen never cover the squirrel, stay in the viewport at their own size, and a moved stack lands on nothing`);
  ok(moved > 0 && seen.has('home'), `the sweep exercises home and the moves (${[...seen].join(', ')})`);
  ok(lastResort.length === 0, `the last resort (home, over the squirrel) is never needed at any real size and zoom (${lastResort.join(' ') || 'none'})`);

  // The three scenes the brief names, at the resting zoom, rung by rung: desktop slides beside the
  // squirrel and keeps all four; a phone shortens.
  const rest = (sc, shown = 1) => toastDock({ vw: sc.vw, vh: sc.vh, items: BURST, shown, home: homeOf(sc), player: selfAt(sc.vw, sc.vh, PLAY_ZOOM), obstacles: obstaclesOf(sc) });
  const dd = rest(SCENES.desktop);
  ok(dd.mode === 'beside' && dd.count === 4 && dd.align === 'start', `desktop 1280x720: all four, beside the squirrel and hugging its side (${dd.mode}, ${dd.count}, ${dd.align})`);
  ok(dd.box.left >= selfAt(1280, 720, PLAY_ZOOM).right + HUD_GAP && dd.box.left - selfAt(1280, 720, PLAY_ZOOM).right <= HUD_GAP + 1,
    '…moved exactly the clearance and no further (the coach card\'s own sideways rule)');
  for (const name of ['portrait', 'landscape']) {
    const d = rest(SCENES[name]);
    ok(d.count >= 1 && d.count < BURST.length, `${name}: the phone shortens the stack (${d.count} of ${BURST.length} up now, ${d.mode}), the rest wait`);
  }
}

// ===========================================================================
console.log('\nTOAST CLEAR 3 — the ladder');
// ===========================================================================
{
  const vw = 1280, vh = 720, P = R(568, 251, 712, 393);
  const one = [{ w: 200, h: 29 }];
  // home: the normal case. One toast, room to spare under the squirrel: the shipped spot, untouched.
  const h1 = toastDock({ vw, vh, items: one, shown: 0, home: 150, player: P, obstacles: [] });
  ok(h1.mode === 'home' && h1.bottom === 150 && h1.dx === 0 && h1.align === 'center', 'one toast with room under the squirrel stays exactly where it always was (home, bottom 150, centred)');
  // no squirrel (pre-join, the editor's free camera): home, all of them, whatever the room.
  const nobody = toastDock({ vw, vh, items: BURST, shown: 0, home: 215, player: null, obstacles: [] });
  ok(nobody.mode === 'home' && nobody.count === BURST.length, 'no squirrel on screen: every toast at home, as before');
  // beside: blocked under, free to the side.
  const b = toastDock({ vw, vh, items: BURST, shown: 0, home: 215, player: P, obstacles: [] });
  ok(b.mode === 'beside' && b.box.left >= P.right, `blocked under the squirrel, free beside it: beside (${b.mode})`);
  // …and the tie goes right, away from the column of panels on the left; a wall on the right sends it left.
  const left = toastDock({ vw, vh, items: BURST, shown: 0, home: 215, player: P, obstacles: [R(700, 300, 1280, 560)] });
  ok(left.mode === 'beside' && left.box.right <= P.left && left.align === 'end', 'a surface on the right: beside, on the LEFT, hugging the squirrel from that side');
  // over: no room under or beside (a narrow screen), room over the head.
  const narrow = toastDock({ vw: 390, vh: 844, items: BURST.slice(1, 3), shown: 0, home: 363, player: R(163, 373, 227, 437), obstacles: [] });
  ok(narrow.mode === 'over' && narrow.box.bottom <= 373 - HUD_GAP, `a phone with nothing above the squirrel: over its head (${narrow.mode}, foot y${narrow.box.bottom})`);
  // over, slid sideways past a surface that pokes into that band (the ☰ drawer on a portrait phone).
  const slid = toastDock({ vw: 390, vh: 844, items: [BURST[3]], shown: 0, home: 404, player: R(163, 373, 227, 437), obstacles: [R(10, 302, 100, 358), R(0, 445, 390, 844)] });
  ok(slid.mode === 'over' && Math.round(slid.box.left) === 100 + HUD_GAP, `…slid exactly clear of a button that pokes into the band (left edge x${Math.round(slid.box.left)}, centred would be x${195 - BURST[3].w / 2})`);
  // the LEVEL UP banner's slot is never taken.
  const banner = R(540, 173, 740, 214);
  for (const [name, sc] of Object.entries(SCENES)) {
    for (const zoom of [0.5, 2, 5]) {
      const d = toastDock({ vw: sc.vw, vh: sc.vh, items: BURST, shown: 0, home: homeOf(sc), player: selfAt(sc.vw, sc.vh, zoom), obstacles: obstaclesOf(sc) });
      if (d.mode === 'top' || d.mode === 'home') continue;
      ok(!intersects(d.box, sc.rects['levelup-banner']), `${name} zoom ${zoom}: the moved stack (${d.mode}) leaves the LEVEL UP banner's slot alone`);
    }
  }
  void banner;
  // shorten: room for one, three waiting.
  const tight = { vw: 844, vh: 390, items: BURST, home: 150, player: R(383, 136, 461, 213), obstacles: obstaclesOf(SCENES.landscape) };
  const s0 = toastDock({ ...tight, shown: 0 });
  ok(s0.count >= 1 && s0.count < BURST.length, `no rung holds all four: show ${s0.count} now, the rest wait (${s0.mode})`);
  // a shown toast is never taken back, even when the room shrinks under it (a zoom-in mid-toast)
  const big = toastDock({ ...tight, player: selfAt(844, 390, 5), shown: 3 });
  ok(big.count >= 3, `three already up and the squirrel grows: still three up (${big.count}, ${big.mode})`);
  // the tie keeps its rung: a stack that moved does not jump back the moment one toast fades
  const fresh = toastDock({ vw, vh, items: [BURST[1], BURST[3]], shown: 2, home: 215, player: P, obstacles: [] });
  const kept = toastDock({ vw, vh, items: [BURST[1], BURST[3]], shown: 2, home: 215, player: P, obstacles: [], prev: 'beside' });
  ok(fresh.mode === 'home' && kept.mode === 'beside', `two left: a fresh stack sits home, but one already beside stays beside (${fresh.mode} / ${kept.mode})`);
  // …but a rung that holds MORE wins over the tie
  const more = toastDock({ vw, vh, items: BURST, shown: 0, home: 215, player: P, obstacles: [], prev: 'home' });
  ok(more.mode === 'beside' && more.count === 4, 'a rung holding more toasts beats the rung the stack was on');
  // the floor: nothing holds even one (a squirrel filling a tiny panel): one, docked at the top edge
  const floor = toastDock({ vw: 500, vh: 280, items: BURST, shown: 0, home: 150, player: R(150, 90, 350, 200), obstacles: [R(0, 0, 500, 80)] });
  ok(floor.mode === 'top' && floor.count === 1 && !intersects(floor.box, R(150, 90, 350, 200)), `the floor: one toast, at the top edge, still off the squirrel (${floor.mode})`);
  ok(TOAST_MODES.join() === 'home,beside,over', 'the rungs, in priority order: home, beside, over');
}

// ===========================================================================
console.log('\nTOAST CLEAR 4 — the queue, run');
// ===========================================================================
{
  // The toast section of ui.js, from `export const TOAST_MS` to the end of layoutToasts, run against
  // a fake DOM and a fake clock with the REAL toastDock. Lifted rather than paraphrased (the house
  // pattern, test/mobileparity.mjs §A): if the shipped section changes shape, this fails loudly.
  const UI = read('public/js/ui.js');
  const a = UI.indexOf('export const TOAST_MS');
  const z = UI.indexOf('\n}\n', UI.indexOf('export function layoutToasts')) + 3;
  ok(a > 0 && z > a, 'found the toast section in ui.js');
  const body = UI.slice(a, z).replace(/^export /gm, '');

  const run = ({ vw, vh, home, player, obstacles, script, until = 20000 }) => {
    let now = 0;
    const timers = [];
    let seq = 0;
    const setT = (fn, ms) => { const t = { at: now + ms, fn, id: ++seq }; timers.push(t); return t.id; };
    const clearT = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
    const sizes = new Map(BURST.map((t) => [t.text, t]));
    const mkClassList = (n) => ({
      contains: (c) => n.cls.has(c), add: (c) => n.cls.add(c), remove: (c) => n.cls.delete(c),
    });
    const box = { kids: [], style: {}, dataset: {} };
    Object.defineProperty(box, 'children', { get: () => box.kids });
    Object.defineProperty(box, 'firstChild', { get: () => box.kids[0] });
    box.appendChild = (n) => { n.parent = box; box.kids.push(n); };
    box.querySelector = (sel) => box.kids.find((k) => k.cls.has(sel.replace(/^\./, ''))) || null;
    const mkToast = () => {
      const n = { cls: new Set(), parent: null, text: '' };
      n.classList = mkClassList(n);
      Object.defineProperty(n, 'className', { set: (v) => { n.cls = new Set(v.split(/\s+/).filter(Boolean)); n.classList = mkClassList(n); } });
      Object.defineProperty(n, 'textContent', { set: (v) => { n.text = v; }, get: () => n.text });
      Object.defineProperty(n, 'offsetWidth', { get: () => sizes.get(n.text).w });
      Object.defineProperty(n, 'offsetHeight', { get: () => sizes.get(n.text).h });
      n.remove = () => { if (!n.parent) return; const i = box.kids.indexOf(n); if (i >= 0) box.kids.splice(i, 1); n.parent = null; };
      return n;
    };
    const document = { createElement: mkToast, body: { style: { getPropertyValue: () => `${home}px` } } };
    const window = { innerWidth: vw, innerHeight: vh };
    const performance = { now: () => now };
    const store = { meScreen: player };
    const el = (id) => (id === 'toasts' ? box : null);
    const rectOrNullStub = null; void rectOrNullStub;
    const factory = new Function('document', 'window', 'performance', 'setTimeout', 'clearTimeout', 'store', 'el',
      'toastDock', 'TOAST_FLOOR', 'TOAST_AVOID', 'ALL_SURFACES', 'obstaclesFor',
      `${body.replace('const obstacles = [...ALL_SURFACES, ...TOAST_AVOID].map((id) => rectOrNull(el(id))).filter(Boolean);', 'const obstacles = obstaclesFor();')}
       return { toast, layoutToasts, TOAST_MS, TOAST_MIN_MS };`);
    const api = factory(document, window, performance, setT, clearT, store, el, toastDock, TOAST_FLOOR, TOAST_AVOID, ALL_SURFACES, () => obstacles);
    // the timeline: what is up, sampled every 50 ms of fake time, and every frame-loop call main.js makes
    const log = new Map(); // text -> { born, from, to }
    let worst = 0, maxUp = 0;
    const script2 = [...script].sort((p, q) => p.at - q.at);
    for (; now <= until; now += 50) {
      while (script2.length && script2[0].at <= now) { const s = script2.shift(); api.toast(s.text); log.set(s.text, { born: now, from: null, to: null }); }
      for (;;) { timers.sort((p, q) => p.at - q.at); if (!timers.length || timers[0].at > now) break; timers.shift().fn(); }
      api.layoutToasts(); // the frame loop
      const up = box.kids.filter((k) => !k.cls.has('toast-held'));
      maxUp = Math.max(maxUp, up.length);
      if (up.length) {
        const items = up.map((k) => sizes.get(k.text));
        const foot = vh - parseFloat(box.style.bottom);
        const dx = parseFloat((box.style.transform || '').replace(/[^-\d.]/g, '')) || 0;
        const w = stackW(items);
        const x = box.dataset.align === 'start' ? TOAST_EDGE + dx : box.dataset.align === 'end' ? vw - TOAST_EDGE + dx - w : vw / 2 + dx - w / 2;
        const drawn = R(x, foot - stackH(items), x + w, foot);
        if (player) worst = Math.max(worst, area(drawn, player));
      }
      for (const k of up) { const r = log.get(k.text); if (r.from === null) r.from = now; r.to = now; }
    }
    return { log, worst, maxUp, api };
  };

  // The burst on the 844x390 phone, the hardest case: room for one at a time.
  const L = SCENES.landscape;
  const burst = (t0) => [
    { at: t0 - 1500, text: BURST[0].text }, // the Accept, a moment before the hit
    { at: t0, text: BURST[1].text }, { at: t0 + 10, text: BURST[2].text }, { at: t0 + 20, text: BURST[3].text },
  ];
  const r = run({ vw: L.vw, vh: L.vh, home: 150, player: selfAt(L.vw, L.vh, PLAY_ZOOM), obstacles: obstaclesOf(L), script: burst(3000) });
  const rows = [...r.log.entries()];
  ok(r.worst === 0, `844x390: no toast is ever drawn over the squirrel (worst ${r.worst} px² over 20 s)`);
  ok(rows.every(([, v]) => v.from !== null), `every toast is shown (${rows.map(([k, v]) => `${k.slice(0, 14)}… ${v.from}-${v.to}ms`).join(' | ')})`);
  ok(rows.every(([, v]) => v.to - v.from >= r.api.TOAST_MIN_MS - 100), `each is up at least TOAST_MIN_MS (${r.api.TOAST_MIN_MS} ms) before it gives way`);
  const lvl = r.log.get(BURST[1].text);
  ok(lvl.from - lvl.born <= 1200, `"⭐ Level 2!" is up within ${lvl.from - lvl.born} ms of the level, not behind a 3.6 s-a-toast queue`);
  const last = r.log.get(BURST[3].text);
  ok(last.to - last.from >= r.api.TOAST_MS - 100, 'the last one, with nothing waiting behind it, keeps its full time');
  ok(last.to <= 3000 + 3 * r.api.TOAST_MIN_MS + r.api.TOAST_MS + 1000, `the whole burst has drained ${Math.round((last.to - 3000) / 100) / 10} s after the level, not ~11 s`);

  // On a desktop the same burst all goes up at once, beside the squirrel, for the full time each.
  const D = SCENES.desktop;
  const rd = run({ vw: D.vw, vh: D.vh, home: homeOf(D), player: selfAt(D.vw, D.vh, PLAY_ZOOM), obstacles: obstaclesOf(D), script: burst(3000) });
  ok(rd.worst === 0, `1280x720: never over the squirrel (worst ${rd.worst} px²)`);
  ok([...rd.log.values()].slice(1).every((v) => v.from - v.born <= 50 && v.to - v.from >= rd.api.TOAST_MS - 100),
    'every toast of the burst is up on arrival and keeps its full 3.6 s: nothing waits on a desktop');

  // No squirrel (pre-join): every toast up on arrival, full time, exactly as before.
  const rn = run({ vw: 390, vh: 844, home: 150, player: null, obstacles: [], script: burst(3000) });
  ok([...rn.log.values()].every((v) => v.from - v.born <= 50), 'no squirrel on screen: nothing is held');

  // The cap of five still holds, counting the waiting ones: a burst of eight keeps the newest five.
  const eight = Array.from({ length: 8 }, (_, i) => ({ at: 1000 + i, text: BURST[i % 4].text + ' #' + i }));
  for (const e of eight) BURST.push({ text: e.text, w: 240, h: 29 });
  const r8 = run({ vw: L.vw, vh: L.vh, home: 150, player: selfAt(L.vw, L.vh, PLAY_ZOOM), obstacles: obstaclesOf(L), script: eight });
  const shownCount = [...r8.log.values()].filter((v) => v.from !== null).length;
  ok(r8.maxUp <= 5 && shownCount <= 6, `a burst of eight: at most five on screen or waiting (${r8.maxUp} up at once, ${shownCount} ever shown)`);
  BURST.length = 4;
}

// ===========================================================================
console.log('\nTOAST CLEAR 5 — the wiring');
// ===========================================================================
{
  const HTML = read('public/index.html');
  const UI = codeOnly(read('public/js/ui.js'));
  const MAIN = codeOnly(read('public/js/main.js'));
  const rule = (HTML.match(/#toasts \{[^}]*\}/) || [''])[0];
  ok(/bottom: max\(150px, var\(--coach-top, 0px\)\)/.test(rule) && TOAST_FLOOR === 150, 'the stylesheet\'s pre-JS floor is the 150px toastDock assumes (TOAST_FLOOR)');
  ok(new RegExp(`gap: ${TOAST_GAP}px`).test(rule), `…its gap between toasts is TOAST_GAP (${TOAST_GAP}px)`);
  ok(new RegExp(`left: ${TOAST_EDGE}px; right: ${TOAST_EDGE}px`).test(rule), `…it is a full-width band with TOAST_EDGE (${TOAST_EDGE}px) gutters`);
  ok(!/left: 50%|translateX\(-50%\)/.test(rule), '…and no longer a left:50% box, which squeezed every phone toast to half the screen');
  ok(/\.toast \{[^}]*max-width: calc\(100vw - 16px\)/.test(HTML), 'a plain toast is capped at the band\'s width, so a held one measures as it will draw');
  ok(/\.toast\.toast-held \{[^}]*position: absolute;[^}]*width: max-content;[^}]*visibility: hidden;[^}]*animation: none;/.test(HTML),
    '`.toast-held`: out of the flow, its own size, invisible, and its fade not yet started');
  ok(/\.toast\.toast-out \{[^}]*animation: toastout/.test(HTML) && /@keyframes toastout/.test(HTML), '`.toast-out`: the short fade a toast gives way with');
  for (const id of TOAST_AVOID) ok(new RegExp(`id="${id}"`).test(HTML) || /chat-peek/.test(id), `TOAST_AVOID's #${id} is a real element${id === 'chat-peek' ? ' (built by phonehud.js)' : ''}`);
  ok(/div\.className = cls \? `toast \$\{cls\} toast-held` : 'toast toast-held';/.test(UI) && /layoutToasts\(true\);\n\}/.test(UI),
    'ui.js toast(): every toast arrives held and is docked on the spot');
  ok(/toastDock\(\{ vw, vh, items, shown, home, player: me, obstacles, prev: toastMode \}\)/.test(UI), 'layoutToasts hands toastDock the squirrel\'s box (store.meScreen) and the current rung');
  ok(/\[\.\.\.ALL_SURFACES, \.\.\.TOAST_AVOID\]/.test(UI), '…and its obstacles come from the registry plus TOAST_AVOID, not a literal');
  ok(/measureSelfScreen\(\);[^\n]*\n\s*ui\.layoutToasts\(\);/.test(MAIN), 'main.js\'s frame loop measures the squirrel, then re-docks the stack against it');
  ok(/store\.meScreen = selfBox\(\{/.test(MAIN) && /editor\.active\) \{ store\.meScreen = null; return; \}/.test(MAIN),
    'measureSelfScreen writes selfBox from the live camera, and null in the editor\'s free camera');
  ok(/\} else \{\s*hideClimbCue\(\);\s*store\.meScreen = null;/.test(MAIN), '…and null out of the world');
  ok(/SELF_CREST = 2\.1/.test(MAIN) && /SELF_POOL_R = 0\.95/.test(MAIN), 'the box reaches the level-up spiral\'s crest and the edge of its ground light');
  const LV = read('public/js/levelup.js');
  const self = LV.match(/export const SELF = Object\.freeze\(\{([^}]*)\}\)/)[1];
  const num = (k) => Number((self.match(new RegExp(`${k}: ([\\d.]+)`)) || [])[1]);
  ok(0.12 + num('rise') <= 2.1 && num('poolR') === 0.95, `…which are levelup.js's own numbers (rise ${num('rise')} + 0.12, poolR ${num('poolR')})`);
  // The banner stays where it is: this lane moves the toasts, never the LEVEL UP banner.
  ok(/#levelup-banner \{ position: absolute; top: 24%; left: 50%; transform: translateX\(-50%\);/.test(HTML), 'the LEVEL UP banner is untouched (top 24%, centred)');
}

console.log(failed ? `\nTOAST CLEAR FAIL (${failed})` : '\n✓ toasts clear the player: the squirrel box, the burst swept across sizes and zooms, the ladder, the queue run, the wiring');
process.exit(failed ? 1 : 0);
