
// ---------------------------------------------------------------------------
// The flag
// ---------------------------------------------------------------------------
export const ARC_QUERY_KEY = 'touch';
export const ARC_STORE_KEY = 'sqwTouchLayout';

export function arcFlag({ search = '', stored = null } = {}) {
  let v = null;
  // The fragment is not part of a query, and location.search would not carry one; stripped anyway
  // so a hand-typed `?touch=arc#anything` on a phone does what it plainly means.
  try { v = new URLSearchParams(String(search).split('#')[0]).get(ARC_QUERY_KEY); } catch { v = null; }
  if (v === 'arc') return { on: true, write: 'arc' };
  if (v === 'classic' || v === 'default') return { on: false, write: 'classic' };
  return { on: stored !== 'classic', write: undefined };
}

// ---------------------------------------------------------------------------
// The spec (CSS px). The derivation of every number is in the plan doc, section 3.
// ---------------------------------------------------------------------------
export const ARC_SPEC = Object.freeze({
  attackD: 84,        // the primary: the biggest control, under the resting thumb
  anchor: 72,         // attack centre, inset from the safe right and bottom edges
  edge: 8,            // nearest any control may come to a viewport edge
  gap: 10,            // clear space between any control and anything else
  rings: [100, 164, 228], // centre distance from the attack centre, ring by ring
  startDeg: 215,      // each ring is filled from its lower-left end...
  endDeg: 40,         // ...toward straight up and slightly past it
  contextW: 190,      // the context pill's widest label, reserved so the slot never hops
  contextWidths: [190, 150, 120, 96], // ...narrowed a step at a time only where 190 has no room
  stickInset: 20,     // the fixed stick's resting corner, mirroring the attack anchor
  // How far a control may sit from the rest position and still be a flick of the thumb. 240px is
  // 40mm on a 390x844 phone (6.0 px/mm). There is no published figure for a two-thumb landscape
  // grip (the one rigorous model, Bergstrom-Lehtovirta and Oulasvirta 2014, is one-handed
  // portrait), so this is a budget the layout is held to and reported against, not a claim.
  reach: 240,
  // ONE RING PAST THE LAST, FOR THE CONTEXT SLOT ALONE. On a 360px-tall phone the minimap column
  // sits above the corner and the item selector takes the bottom band, so once the four verbs and
  // three abilities are placed there is no thumb-reach band left wide enough for a LABELLED
  // prompt. The choice is to force it on top of the minimap, to drop a control, or to let the one
  // out-of-combat member of the arc sit a stretch further out. It takes the stretch, and says so:
  // any slot placed here is flagged `overflow`, the sweep reports it, and the study names it.
  overflowStep: 64,
});

// A PHONE GETS A TIGHTER ORBIT, and that is a measurement rather than a taste. A landscape phone
// is ~360px tall and the minimap column owns the top of the corner, so the roomy rings do not fit:
// the context pill ends up forced on top of the map.
//
// WHAT CHANGES IS THE ORBIT, NOT THE BUTTONS. The rings close up (100/164/228 to 92/150/208), the
// clearance tightens by 2px and the primary sits 2px nearer its corner. Every control keeps its
// full size at every viewport: 84px for the primary, 56px for a verb (9.3mm at 6.0 px/mm, the
// 9.2mm Parhi, Karlson and Bederson measured as the floor for discrete thumb targets) and 50px for
// an ability. Shrinking buttons because the screen is small is exactly backwards, and measured at
// all three phone sizes the full-size crowd still fits inside the tighter orbit.
export const ARC_SPEC_COMPACT = Object.freeze({
  ...ARC_SPEC, anchor: 70, gap: 8, rings: [92, 150, 208],
});
// Short in EITHER direction: a 740x360 landscape phone and a 320x568 portrait one are the same
// problem seen twice, and the tablet and the tall portrait phone both have room for the full size.
export const ARC_COMPACT_UNDER = 420;
export function specFor({ vw, vh }) {
  return Math.min(vw, vh) < ARC_COMPACT_UNDER ? ARC_SPEC_COMPACT : ARC_SPEC;
}

// The flow, nearest the thumb first. `minRing` keeps the abilities off the verb ring even when the
// verb ring has room (a tablet): they are a set with their own cooldown faces and read as one.
export const ARC_MEMBERS = Object.freeze([
  { id: 'btn-jump', d: 56, minRing: 0 },
  { id: 'btn-block', d: 56, minRing: 0 },
  { id: 'btn-dash', d: 56, minRing: 0 },
  { id: 'btn-lock', d: 56, minRing: 0 },
  { id: 'ab-tailsweep', d: 50, minRing: 1, ability: 'tailsweep' },
  { id: 'ab-bellyflop', d: 50, minRing: 1, ability: 'bellyflop' },
  { id: 'ab-acorn-throw', d: 50, minRing: 1, ability: 'acorn-throw' },
  { id: 'interact-hint', d: 56, minRing: 0, context: true },
]);

const RAD = Math.PI / 180;

// Signed clearance between a circle's edge and a rect (negative = overlapping).
export function circleRectGap(cx, cy, r, rect) {
  const nx = Math.max(rect.left, Math.min(cx, rect.right));
  const ny = Math.max(rect.top, Math.min(cy, rect.bottom));
  return Math.hypot(cx - nx, cy - ny) - r;
}
// Signed clearance between two rects (negative = overlapping on both axes).
export function rectGap(a, b) {
  const dx = Math.max(a.left - b.right, b.left - a.right);
  const dy = Math.max(a.top - b.bottom, b.top - a.bottom);
  return dx >= 0 || dy >= 0 ? Math.max(dx, dy) : Math.max(dx, dy);
}

// The context pill's footprint: right-aligned to its round socket, growing toward screen centre.
function contextBox(cx, cy, d, w) {
  const r = d / 2;
  return { left: cx + r - Math.max(d, w), right: cx + r, top: cy - r, bottom: cy + r };
}

// Where every control goes. Obstacles are plain {left, right, top, bottom} viewport rects of the
// surfaces the arc must not sit on. Returns CSS-ready `right`/`bottom` distances as well as centres.
//
// THE FLOW. Members are laid along ring 0 from its lower-left end toward straight up, one chord
// apart, in ARC_MEMBERS order; when a ring has no feasible angle left the flow continues on the
// next ring out. So the most-pressed controls take the nearest ring and the ring fills the way a
// line of text wraps. Nothing is hand-placed per viewport: the same rule meets a portrait phone, a
// landscape phone and a tablet, and the measured obstacles decide where each ring runs out.
//
// THE CONTEXT SLOT GOES LAST, and may take any free angle on any ring. Its pill changes width with
// its label and exists only when something is in reach, so if it went first it would shove every
// ability around each time the player walked past a berry. Last means it can never move anything.
//
// A member with no feasible angle anywhere is placed again ignoring the other HUD surfaces (it still
// never overlaps another arc control or leaves the screen) and reported in `relaxed`, so a live
// sweep shows the overlap instead of the control silently vanishing.
export function solveArc({ vw, vh, inset = {}, obstacles = [], contextObstacles = null, members = ARC_MEMBERS, spec = null }) {
  spec = spec || specFor({ vw, vh });
  const ins = { top: inset.top || 0, right: inset.right || 0, bottom: inset.bottom || 0, left: inset.left || 0 };
  const minX = ins.left + spec.edge;
  const maxX = vw - ins.right - spec.edge;
  const minY = ins.top + spec.edge;
  const maxY = vh - ins.bottom - spec.edge;
  const aR = spec.attackD / 2;
  const cx0 = vw - ins.right - spec.anchor;
  const cy0 = vh - ins.bottom - spec.anchor;
  const live = (list) => (list || []).filter((o) => o && o.right > o.left && o.bottom > o.top);
  const obs = live(obstacles);
  // THE CONTEXT SLOT PREFERS to dodge one more thing: the coach card. The card docks itself off
  // the bottom cluster and the thumb buttons, and the interact pill is in neither of those, so the
  // card does not move for it and never has: today, at 390x844, the card prints over the pill
  // (127x40px, measured). The ring members still ignore the card - they ARE what it docks off, and
  // making them dodge it would be two passes chasing each other.
  //
  // A PREFERENCE, NOT A REQUIREMENT. With a teaching card up, a 390x844 portrait phone has no
  // in-reach band left that fits a labelled pill at all, so insisting would push the pill out of
  // the arc entirely. So the pill is placed twice: once avoiding the card, and if that finds
  // nothing, again ignoring it. Landscape has the room and takes the first answer.
  const ctxObs = contextObstacles ? [...obs, ...live(contextObstacles)] : obs;
  const placed = [{ cx: cx0, cy: cy0, r: aR }];
  const slots = {
    'btn-attack': {
      cx: cx0, cy: cy0, d: spec.attackD, ring: -1, deg: null,
      right: Math.round(vw - cx0 - aR), bottom: Math.round(vh - cy0 - aR),
    },
  };
  const lastOnRing = spec.rings.map(() => null);

  const fits = (m, cx, cy, w, avoid) => {
    const r = m.d / 2;
    if (m.context) {
      const box = contextBox(cx, cy, m.d, w);
      if (box.left < minX || box.right > maxX || box.top < minY || box.bottom > maxY) return false;
      for (const o of avoid) if (rectGap(box, o) < spec.gap) return false;
      for (const p of placed) if (circleRectGap(p.cx, p.cy, p.r, box) < spec.gap) return false;
      return true;
    }
    if (cx - r < minX || cx + r > maxX || cy - r < minY || cy + r > maxY) return false;
    for (const o of avoid) if (circleRectGap(cx, cy, r, o) < spec.gap) return false;
    for (const p of placed) if (Math.hypot(cx - p.cx, cy - p.cy) - r - p.r < spec.gap) return false;
    return true;
  };
  // The context slot may reach one ring past the last; everything else may not (see overflowStep).
  const ringsFor = (m) => (m.context ? [...spec.rings, spec.rings[spec.rings.length - 1] + spec.overflowStep] : spec.rings);
  const search = (m, fromRing, avoid, widths, ordered) => {
    const ringList = ringsFor(m);
    // NEARNESS BEATS LABEL WIDTH. The rings are the outer loop and the width ladder the inner one,
    // so a context slot one ring closer to the thumb with a shorter label wins over a wider label
    // a ring further out. The other way round put a full-width pill on the overflow ring while
    // ring 2 had room for the same prompt at 150px.
    for (let ring = fromRing; ring < ringList.length; ring += 1) {
      const R = ringList[ring];
      for (const w of widths) {
        let from = spec.startDeg;
        const prev = lastOnRing[ring];
        if (ordered && prev) {
          // Adjacent members on one ring sit at least one chord apart: both radii plus the gap.
          const chord = Math.min(2 * R, prev.r + m.d / 2 + spec.gap);
          from = Math.min(from, prev.deg - (2 * Math.asin(chord / (2 * R))) / RAD);
        }
        for (let deg = Math.floor(from); deg >= spec.endDeg; deg -= 1) {
          const cx = cx0 + R * Math.cos(deg * RAD);
          const cy = cy0 - R * Math.sin(deg * RAD);
          if (fits(m, cx, cy, w, avoid)) return { ring, deg, cx, cy, w, R };
        }
      }
    }
    return null;
  };
  const commit = (m, hit, relaxed) => {
    const r = m.d / 2;
    const slot = {
      cx: hit.cx, cy: hit.cy, d: m.d, ring: hit.ring, deg: hit.deg,
      right: Math.round(vw - hit.cx - r), bottom: Math.round(vh - hit.cy - r),
    };
    if (relaxed) slot.relaxed = true;
    // Beyond the thumb budget: true only for the context slot, and only where the screen is full.
    if (hit.R > spec.reach) slot.overflow = true;
    if (m.context) {
      slot.w = hit.w;
      slot.box = contextBox(hit.cx, hit.cy, m.d, hit.w);
    } else {
      placed.push({ cx: hit.cx, cy: hit.cy, r });
      lastOnRing[hit.ring] = { deg: hit.deg, r };
    }
    slots[m.id] = slot;
  };

  const flow = members.filter((m) => !m.context);
  const context = members.filter((m) => m.context);
  const missed = [];
  let ring = 0;
  for (const m of flow) {
    const hit = search(m, Math.max(ring, m.minRing || 0), obs, [0], true);
    if (hit) { commit(m, hit, false); ring = hit.ring; } else missed.push(m);
  }
  const ladder = spec.contextWidths || [spec.contextW];
  for (const m of context) {
    const hit = search(m, 0, ctxObs, ladder, false) || search(m, 0, obs, ladder, false);
    if (hit) commit(m, hit, false); else missed.push(m);
  }
  const relaxed = [];
  const unplaced = [];
  const overflow = [];
  for (const m of missed) {
    // The relaxed pass drops the other surfaces but keeps the arc's own members, so a forced
    // control still never lands on another control.
    const hit = search(m, m.minRing || 0, [], m.context ? ladder : [0], false);
    if (hit) { commit(m, hit, true); relaxed.push(m.id); } else unplaced.push(m.id);
  }
  for (const [id, slot] of Object.entries(slots)) if (slot.overflow) overflow.push(id);
  return { anchor: { cx: cx0, cy: cy0, d: spec.attackD }, slots, relaxed, unplaced, overflow, spec };
}

// ---------------------------------------------------------------------------
// The item selector: one big selected consumable, a dimmed neighbour either side, arrows to cycle.
// ---------------------------------------------------------------------------
export function wrapIndex(i, n) { return n > 0 ? ((i % n) + n) % n : 0; }
// Which candidate indices are drawn, and in which role. Neighbours only exist when they are
// distinct from the selection (and from each other).
export function selectorRoles(count, selected) {
  if (count <= 0) return { sel: null, prev: null, next: null };
  const sel = wrapIndex(selected, count);
  if (count === 1) return { sel, prev: null, next: null };
  if (count === 2) return { sel, prev: null, next: wrapIndex(sel + 1, count) };
  return { sel, prev: wrapIndex(sel - 1, count), next: wrapIndex(sel + 1, count) };
}

// ---------------------------------------------------------------------------
// The DOM half
// ---------------------------------------------------------------------------
// Everything below this line runs only with the flag on. It measures, solves, and writes two CSS
// custom properties per control; the arc's CSS block in index.html does the rest.

// What the arc must not sit on: the resting surfaces that do NOT move for it.
//
// TWO SURFACES ARE DELIBERATELY ABSENT, and both for the same reason: they already move for the
// cluster, so listing them here would make two passes chase each other every quarter second.
// hudlayout.js states the priority this codebase settled on once - thumb buttons, then the hotbar,
// then chat, then the toast - and it runs one way.
//   #coach  docks itself off the thumb cluster and the bottom-centre row (coach.js floorTop).
//   #chat-panel  yields to that same cluster through the collapse ladder (hudlayout.js chatBand),
//                and the arc's ability box is IN that cluster. Were the arc to dodge chat as well,
//                a lift would push the abilities up, which would lift chat further, and so on.
// So chat gets out of the arc's way, never the reverse, which is the order the ladder already has.
const OBSTACLE_IDS = [
  'stats-panel', 'party-panel', 'tracker', 'guest-badge', 'guest-chip', 'zone-plate', 'depths-hud',
  'online-panel', 'minimap', 'minimap-zoom', 'zoom-btns', 'btn-menu', 'btn-drawer', 'chat-dock',
  'compass', 'joy-zone', 'hotbar',
];

// How far the selector stands off the stick, and off the screen edge.
export const SELECTOR = Object.freeze({ gap: 16, edge: 10 });
// Beside the stick when the bottom band is wide enough to hold the full flanked row, above it when
// it is not. A portrait phone is never wide enough: the stick, the row and the arc want the same
// 390px. Landscape and tablets always are.
export function selectorPlacement({ vw, vh, inset = {}, stick, sel = SELECTOR }) {
  const ins = { bottom: inset.bottom || 0, left: inset.left || 0 };
  if (vw >= vh) {
    return { form: 'wide', left: Math.round(stick.right + sel.gap), bottom: Math.round(ins.bottom + sel.edge) };
  }
  return {
    form: 'compact',
    left: Math.round(Math.max(ins.left + sel.edge, stick.left)),
    bottom: Math.round(vh - stick.top + sel.gap),
  };
}

export function initTouchArc({ win = typeof window !== 'undefined' ? window : null, doc, storage } = {}) {
  const d = doc || (typeof document !== 'undefined' ? document : null);
  if (!win || !d || !d.body) return null;
  let store = storage;
  if (store === undefined) { try { store = win.localStorage; } catch { store = null; } }
  let stored = null;
  try { stored = store ? store.getItem(ARC_STORE_KEY) : null; } catch { stored = null; }
  const flag = arcFlag({ search: (win.location && win.location.search) || '', stored });
  try {
    if (flag.write) store?.setItem(ARC_STORE_KEY, flag.write);
  } catch { /* private mode: the flag still holds for this session */ }
  // THE INERT PATH. Turned off, this returns having added no listener, no class, no element and no
  // style, which is what makes "the default layout is byte-identical" a property of the code rather
  // than of a careful reading of the CSS.
  if (!flag.on) return null;

  const body = d.body;
  const el = (id) => d.getElementById(id);
  const abilitySlot = (k) => d.querySelector(`#ability-bar .hotslot[data-ability="${k}"]`);
  const memberEl = (m) => (m.ability ? abilitySlot(m.ability) : el(m.id));
  const state = { on: false, selected: 0, sig: '', timer: 0, result: null };

  // Safe-area insets, resolved by the engine rather than guessed: a hidden probe whose padding is
  // the four env() values, read back as px.
  let probe = null;
  const insets = () => {
    if (!probe) {
      probe = d.createElement('div');
      probe.id = 'arc-inset-probe';
      probe.setAttribute('aria-hidden', 'true');
      probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;'
        + 'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
      body.appendChild(probe);
    }
    const cs = win.getComputedStyle(probe);
    return {
      top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0,
      bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0,
    };
  };

  const rectOf = (node) => {
    if (!node || !node.offsetParent) return null;
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
  };

  // ── the item selector ──────────────────────────────────────────────────────
  // The arrows are the only elements this prototype adds. They live INSIDE #hotbar so the row's
  // measured box - the one the chat ladder and the coach card dock off - includes them.
  const arrows = [];
  const mkArrow = (dir) => {
    const b = d.createElement('button');
    b.type = 'button';
    b.className = 'tbtn arc-cycle';
    b.id = dir < 0 ? 'btn-arc-prev' : 'btn-arc-next';
    b.setAttribute('aria-label', dir < 0 ? 'Previous item' : 'Next item');
    b.textContent = dir < 0 ? '‹' : '›';
    const go = (e) => {
      state.selected += dir;
      applyRoles();
      if (e && e.cancelable) e.preventDefault();
    };
    // touchstart, like every other .tbtn: the touch HUD preventDefault()s constantly and a
    // synthesized click is not guaranteed to arrive. `click` covers a hybrid device's mouse.
    b.addEventListener('touchstart', go, { passive: false });
    b.addEventListener('click', go);
    return b;
  };
  const applyRoles = () => {
    const bar = el('hotbar');
    if (!bar) return;
    if (!arrows.length) arrows.push(mkArrow(-1), mkArrow(1));
    if (arrows[0].parentNode !== bar) bar.insertBefore(arrows[0], bar.firstChild);
    if (arrows[1].parentNode !== bar) bar.appendChild(arrows[1]);
    const slots = Array.from(bar.children).filter((n) => n.classList && n.classList.contains('hotslot'));
    // A consumable slot is one holding an item: it carries a count. That is also what keeps the
    // attack slot and the desktop-only block slot (neither of which has one) out of the cycle.
    const items = slots.filter((s) => !s.classList.contains('attack-slot')
      && !s.classList.contains('block-slot') && s.querySelector('.qty'));
    const empty = slots.find((s) => !s.classList.contains('attack-slot')
      && !s.classList.contains('block-slot') && !s.querySelector('.qty'));
    for (const s of slots) s.classList.remove('arc-sel', 'arc-prev', 'arc-next');
    const roles = selectorRoles(items.length, state.selected);
    if (roles.sel === null) {
      // No consumables at all: keep an empty socket so the selector does not vanish from the HUD.
      if (empty) empty.classList.add('arc-sel');
    } else {
      state.selected = roles.sel;
      items[roles.sel].classList.add('arc-sel');
      if (roles.prev !== null) items[roles.prev].classList.add('arc-prev');
      if (roles.next !== null) items[roles.next].classList.add('arc-next');
    }
    const cycles = items.length > 1;
    for (const a of arrows) a.classList.toggle('arc-idle', !cycles);
  };

  // ui.renderHotbar() rebuilds the row from scratch on every inventory change, which takes the
  // arrows with it. Watch the row rather than hoping to be called.
  let barWatch = null;
  const watchBar = () => {
    const bar = el('hotbar');
    if (!bar || !win.MutationObserver) return;
    barWatch = new win.MutationObserver(() => { applyRoles(); layout(); });
    barWatch.observe(bar, { childList: true });
  };

  // ── the layout pass ────────────────────────────────────────────────────────
  const setVar = (node, name, value) => { if (node) node.style.setProperty(name, value); };
  const clearVars = (node, names) => { if (node) for (const n of names) node.style.removeProperty(n); };

  function layout() {
    if (!state.on) return;
    const vw = win.innerWidth;
    const vh = win.innerHeight;
    const inset = insets();
    applyRoles();

    // The selector goes first: it is an obstacle for the arc, and its own place depends only on the
    // stick, which is pure CSS here.
    const bar = el('hotbar');
    const stick = rectOf(el('joy-zone')) || { left: inset.left + 20, right: inset.left + 160, top: vh - 160, bottom: vh - 20 };
    const place = selectorPlacement({ vw, vh, inset, stick });
    if (bar) {
      bar.dataset.arcForm = place.form;
      setVar(bar, '--arc-sel-left', `${place.left}px`);
      setVar(bar, '--arc-sel-bottom', `${place.bottom}px`);
    }

    const obstacles = OBSTACLE_IDS.map((id) => rectOf(el(id))).filter(Boolean);
    // See solveArc: the pill dodges the coach card, the rings do not. EXCEPT under the phone HUD
    // (phonehud.js), where it is the other way round: the card docks off the pill
    // (hudlayout.js phoneCoachDock), and two passes that each dodge the other would chase.
    const contextObstacles = body.classList.contains('phone-hud') ? [] : [rectOf(el('coach'))].filter(Boolean);
    const out = solveArc({ vw, vh, inset, obstacles, contextObstacles, spec: specFor({ vw, vh }) });
    state.result = out;

    // One signature for the whole pass: writing unchanged inline values four times a second would
    // invalidate layout for nothing (the rule coach.js's dock() follows).
    const sig = JSON.stringify(out.slots) + place.form + place.left + place.bottom;
    if (sig === state.sig) return;
    state.sig = sig;

    for (const m of [{ id: 'btn-attack' }, ...ARC_MEMBERS]) {
      const slot = out.slots[m.id];
      const node = memberEl(m);
      if (!node || !slot) continue;
      if (m.ability) continue; // ability slots are placed inside their own container, below
      setVar(node, '--arc-r', `${slot.right}px`);
      setVar(node, '--arc-b', `${slot.bottom}px`);
      if (m.context) setVar(node, '--arc-ctx-w', `${slot.w || ARC_SPEC.contextW}px`);
    }

    // THE ABILITY ROW KEEPS ITS BOX. #ability-bar is a registered bottom-centre surface: the chat
    // ladder, the coach's floor and the centred-bar nudge all read it. In the arc it becomes the
    // bounding box of its own three slots, so those passes still dodge the abilities instead of
    // dodging an element that has quietly become a point. The slots are then placed inside it.
    const abilities = ARC_MEMBERS.filter((m) => m.ability).map((m) => ({ m, slot: out.slots[m.id] })).filter((x) => x.slot);
    const abBar = el('ability-bar');
    if (abBar && abilities.length) {
      const boxes = abilities.map(({ slot }) => ({
        left: slot.cx - slot.d / 2, right: slot.cx + slot.d / 2, top: slot.cy - slot.d / 2, bottom: slot.cy + slot.d / 2,
      }));
      const bb = {
        left: Math.min(...boxes.map((b) => b.left)), right: Math.max(...boxes.map((b) => b.right)),
        top: Math.min(...boxes.map((b) => b.top)), bottom: Math.max(...boxes.map((b) => b.bottom)),
      };
      setVar(abBar, '--arc-r', `${Math.round(vw - bb.right)}px`);
      setVar(abBar, '--arc-b', `${Math.round(vh - bb.bottom)}px`);
      setVar(abBar, '--arc-w', `${Math.round(bb.right - bb.left)}px`);
      setVar(abBar, '--arc-h', `${Math.round(bb.bottom - bb.top)}px`);
      for (const { m, slot } of abilities) {
        const node = abilitySlot(m.ability);
        setVar(node, '--arc-r', `${Math.round(bb.right - (slot.cx + slot.d / 2))}px`);
        setVar(node, '--arc-b', `${Math.round(bb.bottom - (slot.cy + slot.d / 2))}px`);
      }
    }
  }

  function enter() {
    body.classList.add('arc-hud');
    applyRoles();
    watchBar();
    layout();
    win.addEventListener('resize', layout);
    // A 4 Hz poll for the same reason coach.js runs one: the boxes this pass reads MOVE without
    // ever resizing (the chat ladder re-parks the panel, the tracker gains a line, the minimap
    // stack re-stacks), and no observer fires for a move. The signature above makes a no-change
    // pass cost a handful of rect reads.
    state.timer = win.setInterval(layout, 250);
    // Every measured pass in hud.js, minimap.js and coach.js re-derives on resize, and the
    // arrangement under them just changed.
    win.dispatchEvent(new win.Event('resize'));
  }

  function leave() {
    body.classList.remove('arc-hud');
    win.removeEventListener('resize', layout);
    if (state.timer) { win.clearInterval(state.timer); state.timer = 0; }
    if (barWatch) { barWatch.disconnect(); barWatch = null; }
    for (const a of arrows) a.parentNode?.removeChild(a);
    const bar = el('hotbar');
    if (bar) {
      delete bar.dataset.arcForm;
      clearVars(bar, ['--arc-sel-left', '--arc-sel-bottom']);
      for (const s of Array.from(bar.children)) s.classList?.remove('arc-sel', 'arc-prev', 'arc-next');
    }
    for (const m of [{ id: 'btn-attack' }, ...ARC_MEMBERS]) {
      clearVars(memberEl(m), ['--arc-r', '--arc-b', '--arc-ctx-w']);
    }
    clearVars(el('ability-bar'), ['--arc-r', '--arc-b', '--arc-w', '--arc-h']);
    state.sig = '';
    win.dispatchEvent(new win.Event('resize'));
  }

  // The arc is a TOUCH arrangement, so it follows body.touch (main.js sets that from the last input
  // device actually used) rather than the flag alone: a laptop with the flag on and a mouse in hand
  // keeps the desktop HUD.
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

  const api = { layout, applyRoles, get on() { return state.on; }, get result() { return state.result; },
    contextSlot: () => el('interact-hint'),
    // One step through the consumables, the arrows' own move. The phone HUD's round selector has
    // no arrows and calls this from a swipe instead (phonehud.js bindSelectorSwipe).
    cycle: (dir) => { state.selected += dir > 0 ? 1 : -1; applyRoles(); layout(); } };
  win.__touchArc = api; // the sweep and the capture harness drive the same object
  return api;
}
