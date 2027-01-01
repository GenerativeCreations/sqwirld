// LIVE HUD OVERLAP SWEEP — the half of the no-overlap invariant that CI cannot reach.
//
// test/mobileparity.mjs §J sweeps the collapse LADDER (hudlayout.js's pure geometry) across a
// grid of viewport sizes in CI. What it cannot do is prove that the real stylesheet, at its
// real breakpoints, with the real measured boxes, agrees — CSS needs a browser. This script is
// that second half, kept re-runnable so the check is repeatable rather than a screenshot
// somebody took once.
//
// HOW TO RUN (Browser pane, or any devtools console):
//   1. Load the game and JOIN — most of the HUD is display:none until you are in the world,
//      and a sweep of hidden elements proves nothing.
//   2. Paste this whole file into the console.
//   3. `await __hudSweep()` — resizes are NOT scriptable from page JS, so this measures the
//      CURRENT viewport. Resize the pane between calls, or drive it from the harness with
//      resize_window and call `__hudSweepOne()` per size.
//   4. `__hudSweepReport()` pretty-prints everything collected so far.
//
// IMPORTANT — how to test landscape: resize FROM a logged-in portrait touch session. A fresh
// load at >=768px wide drops the pane's touch emulation, so `pointer: coarse` goes false and
// you measure a layout no phone ever renders. That mistake is what let 🛡️/🎯 ship on top of
// the minimap once already.
//
// IMPORTANT — ARRIVE AT EACH SIZE FROM A DIFFERENT ONE. Do not reload between sizes. Three
// separate bugs in this lane were invisible to a fresh load at the target size and only
// appeared on the TRANSITION, because a pass measured a box another pass had not resized yet:
// the viewport tier had not released the compacted stats panel (600x400 arrived at from
// 600x250), the camera rail had not been re-parked (320x568 from landscape), and the minimap
// had not been re-stacked (1280x800). Hop between distant sizes — that is what a real rotate
// or a real panel-resize does, and it is the only way this sweep sees those.

(() => {
  // Every RESTING HUD surface — the things that are on screen when you are just standing
  // there. Transient/modal surfaces (panels, the emote palette, the player menu, the drawer
  // when open, toasts) are deliberately excluded: they are allowed to cover the world, and
  // several are centred overlays by design.
  // Must cover every id in hudlayout.js's HUD_SURFACES registry (test/mobileparity.mjs §K
  // asserts that), plus the surfaces the passes do not actively dodge but must still never be
  // sat on — chat, the controls card, the toast, the drawer handle, the interact pill.
  const RESTING = [
    // 'coach' is the tutorial's ONE teaching channel. It used to be listed here as a member of
    // the left column; it is a centred LOWER-MIDDLE prompt now (hudlayout.js's `lowerCentre`
    // role), which is exactly why it must stay swept: it moved into the same band as the hotbar,
    // the thumb cluster and the joystick, it is on screen for a new player's whole first six
    // minutes, and it docks itself off boxes that move. That is the session where an overlap
    // does the most damage and the placement where one is easiest to introduce.
    'stats-panel', 'party-panel', 'tracker', 'coach',
    'zone-plate', 'online-panel', 'depths-hud', 'minimap', 'minimap-zoom', 'zoom-btns',
    'chat-panel', 'hotbar', 'ability-bar', 'emote-btn', 'controls-hint', 'tutorial-tip',
    'btn-attack', 'btn-jump', 'btn-lock', 'btn-block', 'btn-dash', 'btn-drawer',
    'interact-hint', 'compass',
    'guest-badge', 'guest-chip', 'btn-menu',
    'joy-zone',
    // THE PHONE HUD (`?phonehud=new`, public/js/phonehud.js): the 💬/😊 dock in the upper-left
    // column (registered in hudlayout.js's `upperLeft`), the one-line preview beside it (transient,
    // but it is the one thing that pops up among the resting surfaces, so it is measured whenever
    // it is showing), and the minimap legend's "?", which the phone HUD gives a 44px target. All
    // three are absent or hidden without the flag, and a hidden surface is skipped below.
    'chat-dock', 'chat-peek', 'minimap-legend',
  ];
  // Pairs that are allowed to intersect, with the reason. Anything not listed must not.
  const ALLOWED = new Set([
    // The minimap zoom buttons sit ON the minimap by design; the legend button likewise.
    'minimap|minimap-zoom',
    // #hotbar and #ability-bar are TWO ROWS OF ONE STACK, not two independent surfaces, and their
    // 7px padding boxes have abutted by 8px since the ability row shipped (`bottom: 14` + 62 tall
    // vs `bottom: 68`). Measured at every size including the reference 1280x800, so it is neither
    // introduced nor reachable by this lane: the brief that added compact mode forbids moving the
    // 1280x800 desktop layout, and the one-line fix (#ability-bar bottom 68 -> 76) belongs to
    // whoever owns that layout. Listed so the sweep reports the overlaps this lane CAN act on
    // instead of failing every size on a known, out-of-scope 8px.
    'hotbar|ability-bar',
    // The legend's "?" sits on the minimap's corner by design, exactly like the zoom pair above.
    'minimap|minimap-legend',
  ]);

  // THE ARC PROTOTYPE (proto/touch-arc, `?touch=arc`). Three things change about MEASURING when
  // body.arc-hud is on, and nothing changes when it is off, so a default sweep is byte-identical.
  //
  //   1. #ability-bar stops being a surface and becomes a BOX. In the arc its three slots are
  //      separate round buttons and the element is only their bounding box, kept real so the chat
  //      ladder and the coach card still have something to dodge (see public/js/toucharc.js). The
  //      slots are what a thumb hits, so the slots are what gets measured.
  //   2. The item selector grows two cycle arrows, which are tap targets like any other.
  //   3. Round controls are compared as CIRCLES. On an arc, two 52px circles one chord apart have
  //      overlapping bounding BOXES while their visible, tappable shapes are 10px clear - a box
  //      test would report an overlap that is not there. Off the arc every neighbour is axis
  //      aligned, where the two tests agree, which is why this is gated rather than global.
  const arcOn = () => document.body.classList.contains('arc-hud');
  const ARC_SLOTS = ['tailsweep', 'bellyflop', 'acorn-throw'];
  const el = (id) => (id.startsWith('ability:')
    ? document.querySelector(`#ability-bar .hotslot[data-ability="${id.slice('ability:'.length)}"]`)
    : document.getElementById(id));
  const visible = (n) => n && n.offsetParent !== null && n.getBoundingClientRect().width > 0
    && n.getBoundingClientRect().height > 0 && getComputedStyle(n).visibility !== 'hidden';
  const box = (n) => {
    const r = n.getBoundingClientRect();
    return {
      left: Math.round(r.left), top: Math.round(r.top),
      right: Math.round(r.right), bottom: Math.round(r.bottom),
      w: Math.round(r.width), h: Math.round(r.height),
    };
  };
  const boxHits = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  // Round if the border radius reaches halfway across the box, which is how every .tbtn and every
  // arc slot is drawn.
  const isRound = (n) => {
    const cs = getComputedStyle(n);
    const r = cs.borderRadius || '';
    const box = n.getBoundingClientRect();
    if (r.includes('%')) return parseFloat(r) >= 50;
    return parseFloat(r) >= Math.min(box.width, box.height) / 2 - 1;
  };
  const centre = (b) => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2, r: Math.min(b.w, b.h) / 2 });
  const circleRectHit = (c, b) => {
    const nx = Math.max(b.left, Math.min(c.x, b.right));
    const ny = Math.max(b.top, Math.min(c.y, b.bottom));
    return Math.hypot(c.x - nx, c.y - ny) < c.r;
  };
  const hits = (a, b, ra, rb) => {
    if (!ra && !rb) return boxHits(a, b);
    if (ra && rb) {
      const ca = centre(a); const cb = centre(b);
      return Math.hypot(ca.x - cb.x, ca.y - cb.y) < ca.r + cb.r;
    }
    return ra ? circleRectHit(centre(a), b) : circleRectHit(centre(b), a);
  };
  const nested = (a, b) => el(a).contains(el(b)) || el(b).contains(el(a));

  const results = [];

  function sweepOne(note = '') {
    window.dispatchEvent(new Event('resize')); // force every measured pass to re-derive
    const arc = arcOn();
    const watched = arc
      ? [...RESTING.filter((id) => id !== 'ability-bar'),
        ...ARC_SLOTS.map((k) => `ability:${k}`), 'btn-arc-prev', 'btn-arc-next']
      : RESTING;
    const boxes = {};
    const round = {};
    for (const id of watched) {
      const node = el(id);
      if (!visible(node)) continue;
      boxes[id] = box(node);
      round[id] = arc && isRound(node);
    }
    const ids = Object.keys(boxes);

    const overlaps = [];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const [a, b] = [ids[i], ids[j]];
        if (nested(a, b)) continue;
        if (ALLOWED.has(`${a}|${b}`) || ALLOWED.has(`${b}|${a}`)) continue;
        if (hits(boxes[a], boxes[b], round[a], round[b])) {
          const ox = Math.min(boxes[a].right, boxes[b].right) - Math.max(boxes[a].left, boxes[b].left);
          const oy = Math.min(boxes[a].bottom, boxes[b].bottom) - Math.max(boxes[a].top, boxes[b].top);
          overlaps.push(`${a} X ${b} (${ox}x${oy}px)`);
        }
      }
    }
    // Off-screen and tap-floor are the other two ways a "no overlap" pass can still be wrong.
    const offscreen = ids.filter((id) => boxes[id].left < -1 || boxes[id].top < -1
      || boxes[id].right > window.innerWidth + 1 || boxes[id].bottom > window.innerHeight + 1);
    // THE TAP FLOOR IS POINTER-DEPENDENT. 44 is Apple's THUMB target and it is the right floor
    // everywhere body.touch is on; under a CURSOR it never was — #btn-menu has shipped at 40x40
    // on desktop since the HUD existed, and reporting it as a failure for years would have taught
    // readers to ignore this column. A mouse pointer's floor is 32, which is also the floor the
    // compact tier is held to (it scales the bottom cluster to ~80%, landing a 46px slab at ~37px;
    // a 44px floor would simply forbid the tier). Compact never activates on touch, so the two
    // rules never disagree about the same element.
    const compact = document.body.classList.contains('compact-hud');
    const tapFloor = document.body.classList.contains('touch') ? 44 : 32;
    // On the arc, every control IS a thumb target: the ability slots and the selector's selected
    // item carry no `btn-` id but are tapped exactly like one.
    const isTarget = (id) => /^btn-|^mm-|close$/.test(id) || (arc && id.startsWith('ability:'));
    const underFloor = ids.filter((id) => isTarget(id)
      && (boxes[id].w < tapFloor || boxes[id].h < tapFloor));
    // THE PHONE HUD'S FLOOR IS EVERY TAP TARGET, not a naming convention. Its brief is "every
    // button at least 44px", and a regex over surface ids never sees a button INSIDE a surface
    // (the minimap legend's "?", a hotbar slot, the tutorial tip's ×). So with body.phone-hud on,
    // every visible, tappable control in the resting HUD is measured: a <button>, a .tbtn, a
    // hotbar or ability slot. Modal and transient surfaces are left out for the same reason they
    // are left out of the overlap table (a window, the menu, the emote palette, the player menu),
    // and so is anything with pointer-events:none, which is a picture of a control, not a target.
    const phone = document.body.classList.contains('phone-hud');
    if (phone) {
      const MODAL = '.window, #char-panel, #emote-palette, #player-menu, #party-invite, #death-overlay, #item-tip, #chat-panel';
      const seen = new Set(underFloor);
      for (const n of document.querySelectorAll('#hud button, #hud .tbtn, #hud .hotslot')) {
        if (!visible(n) || n.closest(MODAL) || getComputedStyle(n).pointerEvents === 'none') continue;
        const r = n.getBoundingClientRect();
        if (r.width >= tapFloor - 0.5 && r.height >= tapFloor - 0.5) continue;
        const name = n.id || `${n.parentElement?.id || '?'} ${n.className || n.tagName}`.trim();
        if (!seen.has(name)) { seen.add(name); underFloor.push(`${name} ${Math.round(r.width)}x${Math.round(r.height)}`); }
      }
    }
    // THE WAY OUT MUST BE ON SCREEN AND TAPPABLE, at every size, or the player is locked in.
    //
    // The sweep SKIPS anything invisible (`if (!visible(node)) continue`), which is right for a
    // HUD surface that is simply not showing at this size — and exactly wrong for the ☰, because
    // a hidden ☰ scores a clean pass while being the whole bug. The owner's report ("missing
    // controls to exit the game now; where are those buttons supposed to be?") is what put this
    // column here: #btn-menu is the door to the menu and the menu is the door out, so it is
    // checked by NAME rather than left to the pairwise overlap table.
    //
    // Covered is a HIT TEST, not a box test: elementFromPoint at the button's centre answers the
    // question a finger asks, and it accounts for the things a box comparison cannot see — a
    // pointer-events:none sheet lying across it (which does NOT block a tap) versus a transparent
    // modal backdrop or a taller neighbour that does.
    const REQUIRED = ['btn-menu'];
    const ownsCentre = (node) => {
      const r = node.getBoundingClientRect();
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      return !!hit && (hit === node || node.contains(hit) || hit.contains(node));
    };
    const hiddenRequired = REQUIRED.filter((id) => !visible(el(id)));
    const coveredRequired = REQUIRED.filter((id) => visible(el(id)) && !ownsCentre(el(id)));

    const row = {
      vp: `${window.innerWidth}x${window.innerHeight}`,
      note,
      touch: document.body.classList.contains('touch'),
      arc,
      phone: document.body.classList.contains('phone-hud'),
      landscapeRules: matchMedia('(orientation: landscape) and (max-height: 500px)').matches,
      chatMode: (() => {
        const c = el('chat-panel'); const l = el('chat-log');
        if (!visible(c)) return 'hidden';
        return `${Math.round(c.getBoundingClientRect().width)}px/${visible(l) ? 'log' : 'input-only'}`;
      })(),
      overlaps,
      offscreen,
      compact,
      tapFloor,
      underFloor,
      hiddenRequired,
      coveredRequired,
      boxes,
    };
    results.push(row);
    const verdict = overlaps.length || offscreen.length || underFloor.length
      || hiddenRequired.length || coveredRequired.length ? 'FAIL' : 'ok';
    console.log(`[hud-sweep] ${row.vp} ${note} → ${verdict}`,
      overlaps.length ? `\n  overlaps: ${overlaps.join(', ')}` : '',
      offscreen.length ? `\n  offscreen: ${offscreen.join(', ')}` : '',
      underFloor.length ? `\n  under${tapFloor}: ${underFloor.join(', ')}` : '',
      hiddenRequired.length ? `\n  hidden (no way out): ${hiddenRequired.join(', ')}` : '',
      coveredRequired.length ? `\n  covered (no way out): ${coveredRequired.join(', ')}` : '');
    return row;
  }

  const failed = (r) => r.overlaps.length || r.offscreen.length || r.underFloor.length
    || r.hiddenRequired.length || r.coveredRequired.length;

  function report() {
    const bad = results.filter(failed);
    console.table(results.map((r) => ({
      viewport: r.vp, note: r.note, touch: r.touch, landscape: r.landscapeRules,
      chat: r.chatMode, compact: r.compact, overlaps: r.overlaps.length,
      offscreen: r.offscreen.length, underFloor: r.underFloor.length,
      hidden: r.hiddenRequired.length, covered: r.coveredRequired.length,
    })));
    console.log(bad.length ? `SWEEP FAIL — ${bad.length} of ${results.length} sizes` : `SWEEP OK — ${results.length} sizes clean`);
    return { total: results.length, failed: bad.length, rows: results };
  }

  window.__hudSweepOne = sweepOne;
  window.__hudSweepReport = report;
  window.__hudSweepReset = () => { results.length = 0; };
  window.__hudSweep = sweepOne; // convenience alias for a single-size check
  console.log('[hud-sweep] ready — __hudSweepOne("label") per viewport, then __hudSweepReport()');
})();
