// HUD LAYOUT — the geometry of "nothing overlaps, at any size".
//
// Owner, from a screenshot taken in the embedded in-app panel (~600x250): the world chat log
// was sitting on top of the hotbar, the consumable row and the emote button. That is the
// systemic form of a thing this lane had already found and written off as cosmetic — and the
// requirement is systemic too: "no matter what level of zoom / screen width the screen has,
// the world chat and really any other interfaces don't collide or overlap one another and
// instead smart collapse into a width that's still readable but not overlapping."
//
// WHY THIS FILE EXISTS SEPARATELY. The bug class here is a fixed offset standing in for a box
// that moves — the same one that put 🛡️ on the minimap in landscape. The cure is the same
// too: measure, don't assume. But a measured layout that lives entirely inside DOM code can
// only ever be verified by driving a browser, and a browser sweep is exactly the kind of
// verification that gets skipped. So the DECISIONS live here as pure functions over plain
// rectangles — no DOM, no CSS, no THREE — and test/mobileparity.mjs runs them across a grid
// of viewport sizes in CI. hud.js is left holding only the measuring and the assignment.
//
// Coordinates are viewport pixels, y down, with `bottom` meaning "distance from the viewport
// bottom" (the coordinate the bottom-anchored HUD is actually authored in).

export const HUD_GAP = 8;

// ---------------------------------------------------------------------------
// THE OBSTACLE REGISTRY
// ---------------------------------------------------------------------------
// Every layout pass in hud.js used to carry its OWN inline list of element ids: the bottom band
// knew about ['hotbar','ability-bar','emote-btn'], the wrap check about ['hotbar','ability-bar'],
// the ceiling about ['minimap','zoom-btns'], the bar nudge about ['stats-panel','party-panel'].
// Four hand-maintained copies of "what is on screen" — the same shape of defect as four
// hand-maintained copies of a pixel offset. A new resting surface gets added to whichever list
// the author happened to be looking at and silently does not exist to the other three.
//
// ADDING A NEW RESTING SURFACE IS NOW ONE LINE: put its element id in the group whose ROLE it
// plays, and every pass consulting that role picks it up. test/mobileparity.mjs asserts the
// passes read from here rather than from literals, and that the live sweep's own list covers
// everything registered — so a one-line addition cannot end up half-wired.
//
// Grouped by ROLE IN LAYOUT, not screen position: what a pass needs to know is "what does this
// obstruct", not "where does it happen to sit".
export const HUD_SURFACES = {
  // The centred bottom cluster as an OBSTACLE — what chat and the toast must clear.
  bottomCentre: ['hotbar', 'ability-bar', 'emote-btn'],
  // The subset of it that layoutCentreBars actually REPOSITIONS. A strict subset on
  // purpose: the emote button is offset from centre (`left: calc(50% + 116px)`), not a
  // translateX(-50%) bar, so nudging it with the same transform would move it twice.
  centredBars: ['hotbar', 'ability-bar'],
  // The right-edge thumb controls. Highest priority — these never move for anything.
  thumbCluster: ['btn-attack', 'btn-jump', 'btn-lock', 'btn-block', 'btn-dash'],
  upperLeft: ['stats-panel', 'guest-badge', 'party-panel', 'tracker', 'chat-dock'],
  // THE LOWER-MIDDLE PROMPT. One member, and it is a role rather than a loose card for exactly
  // the reason the coach was registered in the first place: it is a real box that other passes
  // have to dodge (the toast stack parks above it — see `#coach` / `--coach-top` in index.html),
  // and scripts/hud-overlap-sweep.js measures every registered surface. It is horizontally
  // centred and bottom-anchored above the hotbar / thumb cluster, so it belongs to neither the
  // upper-left column nor the bottom-centre cluster it sits on top of.
  lowerCentre: ['coach'],
  topRight: ['zone-plate', 'depths-hud', 'online-panel', 'minimap', 'zoom-btns', 'guest-chip'],
  thumbStick: ['joy-zone'],
};

export const COMPACT_MAX_W = 1000;
export const COMPACT_MAX_H = 640;
// HYSTERESIS, because a tier that flips on the boundary is worse than no tier: dragging a window
// edge across 1000px would re-render the tracker, re-scale every keycap and re-dock the coach on
// every animation frame. The tier turns ON at the breakpoint and OFF 40px past it, so the band
// between is stable whichever side it was entered from.
export const COMPACT_HYSTERESIS = 40;
export function compactTier({ vw, vh, touch = false, active = false }) {
  if (touch) return false;
  const w = COMPACT_MAX_W + (active ? COMPACT_HYSTERESIS : 0);
  const h = COMPACT_MAX_H + (active ? COMPACT_HYSTERESIS : 0);
  return vw < w || vh < h;
}

// Every registered surface, de-duplicated. The live sweep checks its coverage against this.
export const ALL_SURFACES = [...new Set(Object.values(HUD_SURFACES).flat())];

// The readability floor. Below this a chat log is a column of one-word lines — worse than no
// log, because it still costs the space. Picked against the shipped 12.5px body text: ~180px
// of content box holds roughly 24 characters, which is a short sentence per line rather than
// a word ladder. Above the floor we narrow; at it, we stop narrowing and change strategy.
export const CHAT_MIN_W = 180;

// Union of the visible bottom-centre cluster (hotbar + ability row + the desktop emote
// button). Returns null when nothing is there, which is a real state — pre-join, and in the
// editor, the whole cluster is hidden and chat should get the full width back.
export function unionRect(rects) {
  const live = rects.filter((r) => r && r.width > 0 && r.height > 0);
  if (!live.length) return null;
  return {
    left: Math.min(...live.map((r) => r.left)),
    right: Math.max(...live.map((r) => r.right)),
    top: Math.min(...live.map((r) => r.top)),
    bottom: Math.max(...live.map((r) => r.bottom)),
  };
}

export function intersects(a, b) {
  if (!a || !b) return false;
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

// ---------------------------------------------------------------------------
// The column ceiling
// ---------------------------------------------------------------------------
// "WHAT IS ABOVE ME, IN MY OWN COLUMN" is the one rule this file keeps re-deriving by hand.
// hud.js's layoutCentreBars states it for the bar it nudges ("ONLY buttons on this bar's OWN
// ROW constrain it") and coach.js's floorTop applies it to the card's floor. Both filter their
// obstacles by HORIZONTAL OVERLAP first, because the alternative (taking the highest thing in
// the band outright) is a measured, shipped bug in both places: a bottom-LEFT joystick shoved
// a CENTRED card onto the player's head, and a jump button one row down shoved the hotbar 42px
// off the left edge of a 320px phone.
//
// So it is a function, and the third caller (the chat lift, below) cannot get it subtly
// different. `ceiling` is the answer when nothing overlaps, which lets a caller seed it with
// the obstacle it already had and take the higher of the two.
export function columnCeiling({ obstacles, column, ceiling = Infinity }) {
  let top = ceiling;
  for (const r of obstacles || []) {
    if (!r || r.width <= 0 || r.height <= 0) continue;
    if (r.left < column.right && column.left < r.right) top = Math.min(top, r.top);
  }
  return top;
}

// ---------------------------------------------------------------------------
// The chat decision
// ---------------------------------------------------------------------------
// A LADDER, in priority order, because "smart collapse" is a sequence of fallbacks and not a
// single formula. The owner's own ordering — hotbar > chat > toast — is what fixes the
// direction: the cluster never yields, chat yields to it, and chat gives up its LOG before it
// gives up its input (an input you cannot see is a trap; a log you cannot see is just quiet).
//
//   wide   — the preferred width fits beside the cluster. Today's behaviour, most of the time.
//   narrow — it does not, but ≥ CHAT_MIN_W does. Shrink to the measured gap. Still readable.
//   lifted — not even the floor fits beside it. Move the whole panel ABOVE the cluster, where
//            the full width is free again. Better than a 120px log, and it is what a person
//            would do with the space.
//   input  — there is no room above either (a ~250px-tall embedded panel). Hide the LOG, keep
//            the input. This is the documented floor: below it, chat is send-only.
//
// `topLimit` is the lowest edge of whatever owns the upper-left (stats panel, quest tracker) —
// lifting must not trade one overlap for another.
//
// `overhead` is the OTHER half of that guard, and it was missing. THE LIFT HAS A CEILING THAT IS
// NOT THE CLUSTER: the coach card is a centred lower-middle prompt that floats between the
// cluster and the upper-left column (hudlayout's `lowerCentre` role, coach.js's dock), so on a
// 390x844 phone chat lifted off the hotbar/stick straight into it: chat log at y482-552 under a
// card at y438-544. The card wins on z-index, which is the right priority; what was wrong is that
// the ladder did not know it was there, so "lifted" meant "lifted under something".
//
// IT IS DELIBERATELY NOT PART OF `cluster`. `cluster.left` drives the `beside` rung, and on a
// desktop the coach is CENTRED (x440-840 at 1280 wide) while chat is bottom-left, so unioning
// it in would collapse `beside` from 509 to 418 and start narrowing a desktop chat panel that
// has never overlapped anything. An obstacle that only ever constrains the LIFT belongs in its
// own argument, and only the members of it that share chat's column count (columnCeiling, above).
export function chatBand({
  vw, vh, chatLeft, cssBottom, prefW, logH, inputRowH, cluster,
  overhead = [], topLimit = 0, gap = HUD_GAP,
}) {
  const roomToViewportEdge = Math.max(0, vw - chatLeft - gap);
  const wanted = Math.min(prefW, roomToViewportEdge);
  const beside = cluster ? Math.max(0, cluster.left - chatLeft - gap) : roomToViewportEdge;

  if (beside >= wanted) return { width: wanted, bottom: cssBottom, showLog: true, mode: 'wide' };
  if (beside >= CHAT_MIN_W) return { width: beside, bottom: cssBottom, showLog: true, mode: 'narrow' };

  // Lift: park the panel's bottom on the top edge of the highest thing UNDER IT THAT SHARES ITS
  // COLUMN: the cluster, or an `overhead` surface floating above the cluster. Its top then lands
  // at vh - liftedBottom - fullH, which has to clear whatever owns the upper-left.
  const liftCeiling = columnCeiling({
    obstacles: overhead,
    column: { left: chatLeft, right: chatLeft + wanted },  // the box the lift is about to write
    ceiling: cluster ? cluster.top : vh,
  });
  const liftedBottom = cluster ? Math.max(cssBottom, vh - liftCeiling + gap) : cssBottom;
  const fullH = logH + inputRowH;
  if (vh - liftedBottom - fullH >= topLimit) {
    return { width: wanted, bottom: liftedBottom, showLog: true, mode: 'lifted' };
  }
  // Send-only: the log goes, the input stays. The input row is ~50px instead of ~120, so it
  // often fits ABOVE the cluster where the whole panel did not — try that before giving up the
  // width. (Caught by the size sweep: an earlier version floored this at CHAT_MIN_W and
  // happily returned a 180px box that still sat on the cluster at 500x280. CHAT_MIN_W is a
  // readability floor for the LOG; the input has no such floor, it just has to be reachable.)
  if (cluster && vh - liftedBottom - inputRowH >= topLimit) {
    return { width: wanted, bottom: liftedBottom, showLog: false, mode: 'input-lifted' };
  }
  return { width: Math.max(0, beside), bottom: cssBottom, showLog: false, mode: 'input' };
}

// ---------------------------------------------------------------------------
// The top band: left panel · centred decor · right-anchored plate
// ---------------------------------------------------------------------------
// Third instance of the same defect, found by the size sweep rather than by eye: #stats-panel
// is LEFT-anchored, #zone-plate is RIGHT-anchored and grows leftward, #compass is CENTRED, and
// none of the three knows the others exist. At 375px they all land in the same 60px of the top
// row (stats 14–168, plate from 157, compass 161–213).
//
// The plate yields first — it is text, so shrinking it costs an ellipsis and nothing else. The
// compass yields last and completely: it is pointer-events:none decor with no state, so when
// there is genuinely no gap left between the panel and the plate, hiding it is the honest
// answer. That is not a new call — index.html's landscape block already hides it for exactly
// this reason ("no slot left for it between grid, plate and minimap"); this generalises it
// from one hand-picked breakpoint to any width.
export function topBand({ vw, statsRight, plateRight, plateW, compassW, gap = HUD_GAP }) {
  const leftLimit = statsRight + gap;
  const plateWidth = Math.max(0, Math.min(plateW, plateRight - leftLimit));
  const plateLeft = plateRight - plateWidth;
  const cLeft = vw / 2 - compassW / 2;
  const cRight = vw / 2 + compassW / 2;
  const showCompass = compassW > 0 && cLeft >= leftLimit && cRight <= plateLeft - gap;
  return { plateWidth, plateLeft, showCompass };
}

// ---------------------------------------------------------------------------
// The toast / tutorial-tip decision
// ---------------------------------------------------------------------------
// Lowest priority of the three, and the only one that is transient — so it yields to both.
// It parks above whichever of the cluster and the (possibly lifted) chat panel reaches
// highest. Returns a `bottom`; the caller decides whether the tip is showing at all.
// Pass `chatRect: null` when chat is not showing. The guard is presence, NOT a `height`
// property — an earlier version tested `chatRect.height > 0`, which silently ignored every
// caller that passed a plain {left,right,top,bottom} and parked the toast straight on top of
// a lifted chat panel. The size sweep caught it; a rect is a rect.
export function toastBottom({ vh, cluster, chatRect, gap = HUD_GAP }) {
  let highestTop = vh;
  if (cluster) highestTop = Math.min(highestTop, cluster.top);
  if (chatRect) highestTop = Math.min(highestTop, chatRect.top);
  return Math.max(gap, vh - highestTop + gap);
}

export function tipDock({ obstacles, card, gap = HUD_GAP, maxTop = Infinity }) {
  let lowest = gap;
  for (const r of obstacles || []) {
    if (!r || r.width <= 0 || r.height <= 0) continue;
    if (!card || (r.left < card.right && card.left < r.right)) lowest = Math.max(lowest, r.bottom + gap);
  }
  return Math.min(lowest, maxTop);
}

// ---------------------------------------------------------------------------
// The player's own squirrel, as a box on screen
// ---------------------------------------------------------------------------
// The camera follows the player, so its squirrel stands at the viewport centre; its head,
// nameplate and feet fill roughly this box at the resting zoom (measured at 390x844: nameplate
// y378, feet y430; at 740x360: nameplate y135, feet y195). It is not a HUD surface and nothing is
// registered for it: it is the one part of the WORLD that a teaching card or a chat preview must
// never cover, handed to those two decisions as an obstacle.
export function playerBox({ vw, vh }) {
  return { left: vw / 2 - 70, right: vw / 2 + 70, top: vh / 2 - 52, bottom: vh / 2 + 20 };
}

// THE SAME BOX, FROM THE CAMERA RATHER THAN A RULER. playerBox above is right at the resting zoom
// on the two phones it was measured on; the squirrel's real size on screen is a function of the zoom
// (0.5 to 5.0), the pitch and the frustum, so the toast stack (toastDock, below) is handed this one,
// which main.js derives every frame from the live camera (measureSelfScreen). Inputs:
//   ppu       screen px per world unit (an orthographic camera: the same across and down)
//   sinPitch  how steeply the camera looks down: a world-VERTICAL length h draws h·cos(pitch) tall,
//             a length d along the ground toward the lens draws d·sin(pitch)
//   crest     how high above the feet the tallest effect reaches (the level-up spiral)
//   tagY/tagW/tagH  the nameplate: its anchor height (world-vertical) and its sprite size, which is
//             camera-facing, so it draws at its full size with no foreshortening
//   poolR     the radius of the light on the ground under the feet (the level-up's pool)
//   lift      how far above the feet the camera looks (main.js LENS_LIFT), which sets them that much
//             below the viewport centre
// A HOP IS LEFT OUT ON PURPOSE:
// the camera stays on the ground while the body leaves it, and a box that rose with every jump
// would walk a docked stack up and down the screen for half a second at a time; the stack holding
// still while the head grazes it at the top of a hop is the better failure, and it is bounded.
export function selfBox({ vw, vh, ppu, sinPitch, lift = 0, crest = 0, tagY = 0, tagW = 0, tagH = 0, poolR = 0 }) {
  const sin = Math.min(1, Math.max(0, Math.abs(sinPitch)));
  const cos = Math.sqrt(1 - sin * sin);
  const feet = vh / 2 + lift * cos * ppu;
  const up = Math.max(crest * cos, tagH > 0 ? tagY * cos + tagH : 0) * ppu;
  const half = Math.max(tagW / 2, poolR) * ppu;
  return { left: vw / 2 - half, right: vw / 2 + half, top: feet - up, bottom: feet + poolR * sin * ppu };
}

// ---------------------------------------------------------------------------
// The toast stack's dock: never over your own squirrel
// ---------------------------------------------------------------------------
// The owner's v43 live check: a new player's first level-up happens at the training dummy, and
// "Quest complete: Bonk the Dummy!", "⭐ Level 2!" and "Quest accepted: Bonk the Mice" fire in the
// same instant (on top of the "Quest accepted: Bonk the Dummy" still fading from a moment before).
// The stack is centred, parked above the coach card (`--coach-top`) and grows UP, which is TOWARD
// the squirrel standing at the centre of the screen: measured at that moment it covered 4080 px² of
// the squirrel at 1280x720, 2116 on a 390x844 phone and 3080 on an 844x390 one, hiding exactly the
// glow and sparkles the level-up exists to show. toastBottom above never had the squirrel as an
// obstacle; nothing did.
//
// A LADDER, in the house idiom (chatBand, phoneCoachDock): the first rung that holds the most
// toasts wins, and a later rung is only ever a fallback.
//
//   home    today's spot: centred, its foot at `home` (above the coach card, or the 150px floor).
//           Taken whenever the stack stays clear of the squirrel, which is nearly always: one or
//           two toasts, or a short squirrel. Judged against the squirrel ALONE, so nothing that has
//           always been fine there starts moving.
//   beside  the same height, slid SIDEWAYS until it clears the squirrel and everything else. The
//           coach card's own rule ("the fix is sideways, not upwards", coach.js dock) and
//           layoutCentreBars': the travel is the clearance and no more, it stays inside the
//           viewport, and it must not land on another surface. This is the desktop answer.
//   over    over the squirrel's head instead: the foot of the stack on the squirrel's top edge, or
//           failing that on the top edge of the next surface up, slid sideways as little as the
//           surfaces in that band allow. The LEVEL UP banner is in `obstacles` whether or not it
//           is lit, so its slot is never taken. This is the phone answer.
//
// MOST TOASTS FIRST, THEN THE ORDER ABOVE, AND THE CURRENT RUNG KEEPS A TIE (`prev`), so a stack
// that moved does not jump back the moment one toast fades. And when no rung holds them all, the
// stack SHORTENS: `count` is how many of the oldest to show now, and the rest wait their turn (ui.js
// holds them) instead of being dropped. A toast already showing is never taken back, so `count`
// never falls below `shown`. The floor, when not even the oldest toast fits anywhere (a ~250px
// embedded panel, or a zoom so close the squirrel fills the screen): one at a time, docked at the
// top edge over whatever chrome is there (transient over static, tipDock's reasoning), or as a last
// resort at home.
//
// Inputs are plain numbers and rects: `items` [{w, h}] for every toast oldest first (its own size,
// never squeezed by the band), `home` in px from the viewport bottom, `player` (selfBox, or null for
// "nothing to keep clear of": then it is always home), and `obstacles`, the surfaces a MOVED stack
// must not land on. Output: how many to show, `bottom` (px from the viewport bottom), and where the
// toasts sit across: `align` within the full-width band (index.html #toasts) and `dx`, the band's
// shift, so the oldest-k box is exactly `box` (returned too, for the tests).
export const TOAST_FLOOR = 150; // index.html #toasts: `bottom: max(150px, var(--coach-top, 0px))`
export const TOAST_GAP = 5;     // index.html #toasts: `gap: 5px` between two toasts
export const TOAST_EDGE = 8;    // index.html #toasts: `left: 8px; right: 8px`
// What a moved stack must not land on, beyond the registry (ui.js reads both): the resting
// surfaces scripts/hud-overlap-sweep.js measures that no layout role owns, the transient ones a
// toast would make unreadable, and the LEVEL UP banner's slot.
export const TOAST_AVOID = ['chat-panel', 'controls-hint', 'tutorial-tip', 'interact-hint', 'compass',
  'btn-menu', 'btn-drawer', 'minimap-legend', 'chat-peek', 'levelup-banner', 'zone-banner'];
export const TOAST_MODES = ['home', 'beside', 'over'];
export function toastDock({
  vw, vh, items = [], shown = 0, home = TOAST_FLOOR, player = null, obstacles = [], prev = null,
  gap = HUD_GAP, stackGap = TOAST_GAP, edge = TOAST_EDGE,
}) {
  const n = items.length;
  const homeY = vh - home; // the stack's foot, y down
  const H = (k) => { let h = 0; for (let i = 0; i < k; i++) h += items[i].h; return h + Math.max(0, k - 1) * stackGap; };
  const W = (k) => { let w = 0; for (let i = 0; i < k; i++) w = Math.max(w, items[i].w); return w; };
  const P = player;
  const near = (a, r) => a.left < r.right + gap && r.left - gap < a.right && a.top < r.bottom + gap && r.top - gap < a.bottom;
  const all = [P, ...obstacles].filter((r) => r && r.right > r.left && r.bottom > r.top);
  // The box for the oldest k with its foot at y, as near the screen's centre as the surfaces in
  // that band allow (a tie goes right, away from the column of panels on the left), or null.
  const slotAt = (y, k) => {
    const w = W(k), top = y - H(k);
    if (top < edge) return null;
    const blocks = all.filter((r) => r.top - gap < y && top < r.bottom + gap)
      .map((r) => [r.left - gap, r.right + gap]).sort((a, b) => a[0] - b[0]);
    const want = vw / 2 - w / 2;
    let x = null;
    let from = edge;
    const consider = (a, b) => {
      if (b - a < w) return;
      const c = Math.min(Math.max(want, a), b - w);
      if (x === null || Math.abs(c - want) < Math.abs(x - want) || (Math.abs(c - want) === Math.abs(x - want) && c > x)) x = c;
    };
    for (const [a, b] of blocks) { if (a > from) consider(from, Math.min(a, vw - edge)); from = Math.max(from, b); }
    if (from < vw - edge) consider(from, vw - edge);
    return x === null ? null : { left: x, right: x + w, top, bottom: y };
  };
  const place = {
    home(k) {
      const b = { left: vw / 2 - W(k) / 2, right: vw / 2 + W(k) / 2, top: homeY - H(k), bottom: homeY };
      return b.top >= 0 && !(P && near(b, P)) ? b : null;
    },
    beside(k) { return P ? slotAt(homeY, k) : null; },
    over(k) {
      if (!P) return null;
      const feet = [P.top - gap, ...all.map((r) => r.top - gap).filter((y) => y < P.top - gap)].sort((a, b) => b - a);
      for (const y of feet) { const b = slotAt(y, k); if (b) return b; }
      return null;
    },
  };
  const most = (m) => { for (let k = n; k >= 1; k--) if (place[m](k)) return k; return 0; };
  const kmax = Object.fromEntries(TOAST_MODES.map((m) => [m, n ? most(m) : 0]));
  const best = Math.max(...TOAST_MODES.map((m) => kmax[m]));
  const count = n ? Math.max(shown, best, 1) : 0;
  const out = (mode, b) => {
    // Hug the squirrel's side when the stack stands beside it; otherwise centre the toasts in the box.
    const align = P && b.left >= P.right ? 'start' : P && b.right <= P.left ? 'end' : 'center';
    const dx = align === 'start' ? b.left - edge : align === 'end' ? b.right - (vw - edge) : (b.left + b.right) / 2 - vw / 2;
    return { mode, count, bottom: Math.round(vh - b.bottom), dx: Math.round(dx), align, box: b };
  };
  if (!n) return out('home', { left: vw / 2, right: vw / 2, top: homeY, bottom: homeY });
  if (best >= count) {
    const mode = prev && kmax[prev] === best ? prev : TOAST_MODES.find((m) => kmax[m] === best);
    return out(mode, place[mode](count));
  }
  // The floor: nothing holds even the toasts that must show.
  const w = W(count), h = H(count);
  const centred = (y) => ({ left: vw / 2 - w / 2, right: vw / 2 + w / 2, top: y - h, bottom: y });
  if (!P || edge + h <= P.top - gap) return out('top', centred(edge + h));
  return out('home', centred(homeY));
}

// ---------------------------------------------------------------------------
// The teaching card on a phone (the phone HUD, `?phonehud=new`)
// ---------------------------------------------------------------------------
// coach.js docks the card above the bottom cluster in its own column (floorTop). On a phone that
// one rule meets two things it does not know about. The interact pill is not in the cluster, so
// the card prints over it (the arc: 64x8px before this pass and 184x48 once the arc had more
// room). And on a landscape phone the arc's ability box stands so high in the card's column that
// "above the cluster" is the TOP of the screen, over the chat button. So the phone decides between
// three docks, in order, and takes the first that is clean:
//
//   A   above the cluster, today's dock, when it clears the pill, the chrome and the player;
//   A'  above the cluster AND the pill, when that still clears the player (a phone with a pill up
//       and room left under the squirrel: the arc's 390x844);
//   B   under the top chrome instead, the tutorial tip's own band (tipDock), when that clears the
//       player: a landscape phone, where there is no room under the squirrel at all.
//
// None clean (a short portrait phone with everything up): A', which covers the squirrel but no
// HUD element, over A, which covers the pill. Inputs are `bottom` values (px from the viewport
// bottom), the card's height, and plain rects. Pure, for test/phonehud.mjs.
export function phoneCoachDock({ vh, cardH, gap = 18, bottomA, bottomPill, chromeBottom, player, pill, card, chrome = [] }) {
  const boxAt = (bottom) => ({ left: card.left, right: card.right, top: vh - bottom - cardH, bottom: vh - bottom });
  const clearOf = (b, r) => !r || !(b.left < r.right && r.left < b.right && b.top < r.bottom && r.top < b.bottom);
  const clean = (b, withPill) => b.top >= 0 && clearOf(b, player) && (!withPill || clearOf(b, pill))
    && chrome.every((r) => clearOf(b, r));
  const a = boxAt(bottomA);
  if (clean(a, true)) return { bottom: bottomA, mode: 'A' };
  const pillBottom = Number.isFinite(bottomPill) ? Math.max(bottomA, bottomPill) : bottomA;
  const a2 = boxAt(pillBottom);
  if (clean(a2, true)) return { bottom: pillBottom, mode: "A'" };
  if (Number.isFinite(chromeBottom)) {
    const bBottom = vh - (chromeBottom + gap / 2) - cardH;
    const b = boxAt(bBottom);
    if (bBottom >= 0 && clean(b, true)) return { bottom: Math.round(bBottom), mode: 'B' };
  }
  return { bottom: pillBottom, mode: "A'-covers-player" };
}
