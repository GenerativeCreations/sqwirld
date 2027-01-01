// titlefx.js — the title screen's living-woodland ambient layer.
//
// Paints drifting golden motes + slow-falling leaves onto <canvas id="ambient">, a
// z-index:-1 child of #title-screen, so it sits between the screen's background and its
// (in-flow) content. Fully self-contained and scoped to the title screen:
//   • runs its rAF loop ONLY while #title-screen is visible — it cancelAnimationFrame()s
//     and stops drawing the instant the screen is hidden (once the player joins and
//     net.js sets #title-screen display:none), so nothing ticks during gameplay;
//   • resumes automatically if the title screen returns (a disconnect / error path
//     re-shows it), driven by a MutationObserver on the screen's inline style — the exact
//     channel net.js toggles — plus a tab-visibility guard;
//   • honors prefers-reduced-motion: paints a single static frame, never a loop;
//   • guards a missing canvas / 2D context so it can never throw.
//
// #title-screen is position:fixed, so its offsetParent is null even when visible — we can
// only tell "shown vs hidden" from its (inline) display, which is precisely how net.js and
// title.js drive it. That's the signal used throughout.

const cv = document.getElementById('ambient');
const cx = cv && cv.getContext ? cv.getContext('2d') : null;

if (cv && cx) {
  const title = document.getElementById('title-screen');
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Hidden ⇒ the title screen isn't painting (gameplay) or the tab is backgrounded.
  const hidden = () => document.hidden || !title || title.style.display === 'none';

  let W = 0, H = 0, DPR = 1;
  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = cv.width = Math.max(1, Math.round(innerWidth * DPR));
    H = cv.height = Math.max(1, Math.round(innerHeight * DPR));
    cv.style.width = innerWidth + 'px';
    cv.style.height = innerHeight + 'px';
    if (reduce && !hidden()) draw(0, false); // keep the still frame crisp across resizes
  }

  const R = (a, b) => a + Math.random() * (b - a);
  const LEAFC = ['#c1694f', '#c2861f', '#74af4c', '#a85a34', '#caa46a'];
  const newLeaf = (init) => ({
    x: R(0, 1), y: init ? R(0, 1) : -0.06, r: R(6, 13), rot: R(0, 6.28),
    vr: R(-0.012, 0.012), vy: R(0.0006, 0.0016), sway: R(0.3, 1.0), sp: R(0, 6.28),
    c: LEAFC[(Math.random() * LEAFC.length) | 0], a: R(0.45, 0.85),
  });
  // Lighter particle budget on small (phone) viewports so a phone GPU stays cool — DPR is
  // already capped at 2 in resize(). Counts are picked once at load from the initial width.
  const small = innerWidth < 560;
  const leaves = Array.from({ length: small ? 8 : 15 }, () => newLeaf(true));
  const motes = Array.from({ length: small ? 18 : 36 }, () => ({
    x: R(0, 1), y: R(0, 1), r: R(0.6, 2.1), vy: R(0.0002, 0.0007), tw: R(0, 6.28), ts: R(0.4, 1.4),
  }));

  function leaf(l, t) {
    const x = l.x * W + Math.sin(t * l.sway + l.sp) * 22 * DPR, y = l.y * H, r = l.r * DPR;
    cx.save();
    cx.translate(x, y); cx.rotate(l.rot); cx.globalAlpha = l.a; cx.fillStyle = l.c;
    cx.beginPath(); cx.moveTo(0, -r); cx.quadraticCurveTo(r * 0.9, 0, 0, r); cx.quadraticCurveTo(-r * 0.9, 0, 0, -r); cx.fill();
    cx.restore();
  }

  // Render one frame. `advance` steps the sim; when false it paints the current state once
  // (the reduced-motion still frame).
  function draw(t, advance) {
    cx.clearRect(0, 0, W, H);
    for (const m of motes) {
      if (advance) { m.y -= m.vy; if (m.y < -0.02) { m.y = 1.02; m.x = R(0, 1); } m.tw += 0.02 * m.ts; }
      cx.globalAlpha = 0.12 + 0.28 * (0.5 + 0.5 * Math.sin(m.tw));
      cx.fillStyle = '#f0d89a';
      cx.beginPath(); cx.arc(m.x * W, m.y * H, m.r * DPR, 0, 6.283); cx.fill();
    }
    cx.globalAlpha = 1;
    for (const l of leaves) {
      if (advance) { l.y += l.vy; l.rot += l.vr; if (l.y > 1.06) Object.assign(l, newLeaf(false)); }
      leaf(l, t);
    }
  }

  let raf = 0;
  function frame(now) {
    raf = 0;
    if (hidden()) return;            // hidden (gameplay) → let the loop die, schedule nothing
    draw(now / 1000, true);
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (reduce || raf || hidden()) return;
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }

  resize();
  addEventListener('resize', resize);

  if (reduce) {
    if (!hidden()) draw(0, false);   // one static frame, never a loop
  } else {
    start();
  }

  // React to the title screen being shown/hidden. net.js/title.js flip its inline display,
  // so a style-attribute observer is the event-driven way to stop on join and resume on a
  // disconnect re-show — no polling, so nothing keeps ticking during gameplay.
  if (title && 'MutationObserver' in window) {
    new MutationObserver(() => {
      if (hidden()) stop();
      else if (reduce) draw(0, false);
      else start();
    }).observe(title, { attributes: true, attributeFilter: ['style'] });
  }

  // Pause when the tab is backgrounded; resume when it returns to the foreground.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else if (reduce) { if (!hidden()) draw(0, false); }
    else start();
  });
}
