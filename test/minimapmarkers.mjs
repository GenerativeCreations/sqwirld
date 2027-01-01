// X-5 · minimap player markers + hover/tap names (public/js/minimap.js).
//
// Owner's report: "make other characters on the map a little bigger and have it be if
// you mouse over them it tells you who they are."
//
// WHAT WAS WRONG. Every marker on the minimap was a square fillRect: enemies 2px, NPCs
// 3px, OTHER PLAYERS 3px. A 3px gold square in a field of 2px red squares differs by
// colour and one pixel of edge — on the 120px touch map that is not a distinction, it's
// a coin flip, and it carried no identity at all (no name, no hover, nothing).
//
// THE FIX. Players draw as DIAMONDS (shape survives 4px and colour-blindness where hue
// alone does not); everything else keeps its square. Hovering one — or tapping it on
// touch — names it, via the existing #enemy-tip tooltip idiom under its own #map-tip id.
//
// THE HAZARD THIS TEST EXISTS FOR. The minimap sits over the 3D world. main.js keeps
// taps off the world with TWO string selector lists — UI_SELECTOR (desktop mouse
// orbit/click) and LOOK_EXCLUDE (the touch look-drag, whose touchend runs
// handleWorldPick: the tap that walks you at / swings at / talks to whatever is under
// the finger). '#minimap' being present in BOTH is the only thing standing between a
// tap on a player marker and a walk command fired into the world behind the map. That
// is a bare substring in a bare string, in a file this package doesn't own — exactly
// the kind of thing a later refactor deletes without noticing. Case 3 pins it, and
// proves the failure by re-running the same tap against a list with '#minimap' removed.
//
// Two layers, the shape test/loadpreview.mjs established for browser-only modules (no
// jsdom in this repo — deps are `ws` and nothing else): (1) faithful mirrors of the
// shipped pure logic, exercised directly; (2) source-contract checks so the wiring the
// mirrors assume can't silently drift. Run: node test/minimapmarkers.mjs

import fs from 'node:fs';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const minimapSrc = fs.readFileSync(new URL('../public/js/minimap.js', import.meta.url), 'utf8');
const mainSrc = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
const htmlSrc = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

console.log('X-5 · minimap player markers + hover names\n');

// ---------------------------------------------------------------------------
// Mirrors of the shipped pure logic (minimap.js)
// ---------------------------------------------------------------------------
const MARKER_PAD_MOUSE = 4;
const MARKER_PAD_TOUCH = 10;

// Mirror of minimap.js pickMarkerAt(): nearest marker centre within (radius + input pad),
// over the first `count` entries (the shipped array is a reused pool with a stale tail).
function pickMarkerAt(markers, cx, cy, touch, count = markers.length) {
  const pad = touch ? MARKER_PAD_TOUCH : MARKER_PAD_MOUSE;
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < count; i++) {
    const m = markers[i];
    const reach = m.r + pad;
    const d = (cx - m.x) ** 2 + (cy - m.y) ** 2;
    if (d <= reach * reach && d < bestD) { bestD = d; best = m; }
  }
  return best;
}

// Mirror of drawMinimap's marker radius: scales with the canvas so the 120px touch map
// and the 200px desktop map read alike.
const markerRadius = (size) => Math.max(3.8, Math.min(5.2, size / 26));

// Mirror of main.js's tap routing: a touch is claimed by the world look/pick handler
// only when its target matches NONE of the exclusion selectors. `target` here is the
// element id the finger landed on.
function tapReachesWorld(excludeList, targetId) {
  return !excludeList.split(',').map((s) => s.trim()).includes(`#${targetId}`);
}

// --- 1. markers are bigger AND a different shape than the enemy pips ----------------
{
  const TOUCH = 120, DESKTOP = 200;
  const rTouch = markerRadius(TOUCH);
  const rDesk = markerRadius(DESKTOP);
  ok(rTouch > 4 && rDesk > 5, `player marker half-diagonal scales with the map (${rTouch.toFixed(1)}px at 120, ${rDesk.toFixed(1)}px at 200)`);

  // The old marker: fillRect(x - 1.5, z - 1.5, 3, 3) — a 3px square, half-extent 1.5.
  const OLD_HALF = 1.5;
  const ENEMY_HALF = 1.0; // fillRect(x - 1, z - 1, 2, 2)
  ok(rTouch >= OLD_HALF * 2.5,
    `the new marker is ${(rTouch / OLD_HALF).toFixed(1)}x the old one's half-extent on the touch map`);
  ok(OLD_HALF - ENEMY_HALF === 0.5,
    'PROVEN FAIL: the old player marker and the enemy pip were BOTH axis-aligned squares differing by half a pixel of half-extent — colour was the only cue, which is the "easy to miss among the red dots" report');

  // Shape, not just size: the diamond's silhouette differs from a square of the same
  // extent at every corner. Sampling the corner of the bounding box is enough — a
  // square covers it, a diamond never does.
  const inDiamond = (dx, dy, r) => Math.abs(dx) + Math.abs(dy) <= r;
  const inSquare = (dx, dy, half) => Math.abs(dx) <= half && Math.abs(dy) <= half;
  ok(inSquare(rTouch * 0.9, rTouch * 0.9, rTouch) && !inDiamond(rTouch * 0.9, rTouch * 0.9, rTouch),
    'a diamond and a square of the same extent disagree at the corners — the silhouette itself carries "this is a sqwirl, not a bug"');
}

// --- 2. the hover / tap hit-test ----------------------------------------------------
{
  const r = markerRadius(120);
  const markers = [
    { x: 40, y: 40, r, name: 'Nutkin', level: 7, self: false, party: false },
    { x: 90, y: 30, r, name: 'Bramble', level: 3, self: false, party: true },
    { x: 60, y: 60, r: r + 1.2, name: 'QAcorn', level: 12, self: true, party: false },
  ];

  ok(pickMarkerAt(markers, 40, 40, false)?.name === 'Nutkin', 'a mouse dead on a marker names that sqwirl');
  ok(pickMarkerAt(markers, 60, 60, false)?.self === true, 'hovering your own marker names you (self flag preserved for the "(you)" suffix)');
  ok(pickMarkerAt(markers, 90, 30, false)?.party === true, 'the party flag rides the hit so the card can say "party"');

  // A fingertip is not a mouse: the grab radius is padded for touch, the drawn marker
  // is not. 12px out is a miss for a cursor and a hit for a thumb.
  ok(pickMarkerAt(markers, 52, 40, false) === null, 'a mouse 12px off the marker is a MISS — the cushion is 4px, it does not snap across the map');
  ok(pickMarkerAt(markers, 52, 40, true)?.name === 'Nutkin', 'the same 12px offset on TOUCH hits (10px fingertip pad) — you do not have to be pixel-accurate on a 120px map');
  ok(MARKER_PAD_TOUCH > MARKER_PAD_MOUSE, 'the touch pad is strictly larger than the mouse pad');

  // Empty map must stay empty: no marker under the pointer → no card, no swallowed tap.
  ok(pickMarkerAt(markers, 5, 110, true) === null, 'a tap on bare map hits nothing (so the guards below never fire for it)');

  // Overlapping markers: two sqwirls standing on each other resolve to the nearer centre.
  const crowd = [
    { x: 50, y: 50, r, name: 'Near' },
    { x: 54, y: 50, r, name: 'Far' },
  ];
  ok(pickMarkerAt(crowd, 49, 50, true)?.name === 'Near', 'overlapping markers resolve to the nearest centre, not to whoever the Map iterated first');

  // The pool's stale tail. drawMinimap reuses this array frame to frame and only resets a
  // COUNT, so when a sqwirl leaves the zone their record is still sitting in slot 2 with
  // last frame's coordinates. Hit-testing the whole array would keep naming a player who
  // isn't there — a ghost tooltip over empty map.
  const pool = [
    { x: 40, y: 40, r, name: 'StillHere', level: 7, self: false, party: false },
    { x: 70, y: 70, r, name: 'LeftTheZone', level: 4, self: false, party: false },
  ];
  ok(pickMarkerAt(pool, 70, 70, true, 1) === null,
    'a pooled record past the live count is NOT hit — a sqwirl who left the zone leaves no ghost tooltip behind');
  ok(pickMarkerAt(pool, 70, 70, true)?.name === 'LeftTheZone',
    'PROVEN FAIL: hit-test the whole array instead of the live prefix and that same point still names the departed sqwirl');
  ok(pickMarkerAt(pool, 40, 40, true, 1)?.name === 'StillHere', 'the live prefix itself still hits normally');
}

// --- 3. THE TAP-THROUGH GUARD -------------------------------------------------------
{
  const uiSel = mainSrc.match(/const UI_SELECTOR\s*=\s*'([^']*)'/)?.[1];
  const lookSel = mainSrc.match(/const LOOK_EXCLUDE\s*=\s*\n?\s*'([^']*)'/)?.[1];
  ok(!!uiSel, 'main.js still declares UI_SELECTOR as a flat string literal (this test reads it)');
  ok(!!lookSel, 'main.js still declares LOOK_EXCLUDE as a flat string literal (this test reads it)');

  ok(tapReachesWorld(uiSel, 'canvas-not-listed') === true, 'the mirror agrees a tap on an unlisted element DOES reach the world (so the assertions below are not vacuous)');
  ok(tapReachesWorld(uiSel, 'minimap') === false,
    'a tap/click on #minimap never reaches the desktop world handler — #minimap is in UI_SELECTOR');
  ok(tapReachesWorld(lookSel, 'minimap') === false,
    'a tap on #minimap never reaches the TOUCH look/pick handler — #minimap is in LOOK_EXCLUDE, so tapping a player marker cannot fire the walk/swing/talk pick behind the map');

  // The proven fail: the exact same tap, against a LOOK_EXCLUDE that lost '#minimap'.
  const stripped = lookSel.split(',').map((s) => s.trim()).filter((s) => s !== '#minimap').join(', ');
  ok(tapReachesWorld(stripped, 'minimap') === true,
    'PROVEN FAIL: drop "#minimap" from LOOK_EXCLUDE and the identical tap resolves as a world tap — handleWorldPick, i.e. the walk/swing command fired at whatever stands behind the map. That one substring is the whole guard.');

  // Belt two and three, inside this package's own handler.
  const tapHandler = minimapSrc.match(/addEventListener\('touchstart',[\s\S]*?\{ passive: false \}\)/)?.[0] || '';
  ok(/pickMarkerAt\(playerMarkers/.test(tapHandler), "the minimap's touchstart handler hit-tests the drawn markers");
  ok(/if \(!m\) return;/.test(tapHandler), 'a tap that hits NO marker returns early — empty-map taps behave exactly as they did before X-5');
  ok(/stopPropagation\(\)/.test(tapHandler), "a marker tap stops propagating, so main.js's window-level (bubble-phase) touchstart listeners never see it");
  ok(/preventDefault\(\)/.test(tapHandler), "a marker tap calls preventDefault, suppressing the browser's synthetic mouse-compat events for that tap");
  ok(tapHandler.indexOf('stopPropagation') > tapHandler.indexOf('if (!m) return;'),
    'both guards sit AFTER the no-hit early return — they fire only for taps that actually landed on a sqwirl');
  ok(/setTimeout\(hideMarkerTip, 1500\)/.test(minimapSrc), 'the touch tooltip auto-hides after ~1.5s (spec)');

  // The bug live verification caught. A touch pointer is destroyed on finger-lift and the
  // browser fires pointerleave as part of that teardown, so an unguarded leave handler
  // killed every tap's card on touchend — visible only while the finger was held, never
  // for the 1.5s the spec asks for. Nothing about the source LOOKS wrong without this.
  const leaveHandler = minimapSrc.match(/addEventListener\('pointerleave',[\s\S]*?\n\}\);/)?.[0] || '';
  ok(/pointerType === 'touch'\) return;/.test(leaveHandler),
    "pointerleave ignores TOUCH pointers — otherwise the browser's finger-lift teardown fires it and closes the tap card instantly");
  const moveHandler = minimapSrc.match(/addEventListener\('pointermove',[\s\S]*?\n\}\);/)?.[0] || '';
  ok(/pointerType === 'touch'\) return;/.test(moveHandler),
    'pointermove likewise ignores touch pointers — the tap path owns touch end to end');
}

// --- 4. source contracts: wiring the mirrors assume ---------------------------------
{
  ok(/export function pickMarkerAt\(markers, cx, cy, touch, count = markers\.length\)/.test(minimapSrc), 'pickMarkerAt is exported with the signature mirrored above');
  ok(/function pushMarker\(/.test(minimapSrc) && !/playerMarkers\.push\(\{/.test(minimapSrc),
    'markers are written into a REUSED pool, not a fresh object literal per player per frame (drawMinimap runs every frame — HZ-1 discipline)');
  ok(minimapSrc.includes('const MARKER_PAD_MOUSE = 4') && minimapSrc.includes('const MARKER_PAD_TOUCH = 10'),
    'the shipped pads match the mirrored constants (4 mouse / 10 touch)');
  ok(/Math\.max\(3\.8, Math\.min\(5\.2, size \/ 26\)\)/.test(minimapSrc), 'the shipped marker radius matches markerRadius() above');

  ok(/function drawDiamond\(/.test(minimapSrc), 'players draw through drawDiamond');
  ok(!/for \(const rp of store\.remotePlayers\.values\(\)\)[\s\S]{0,200}fillRect/.test(minimapSrc),
    'the old 3px fillRect for remote players is GONE (not merely shadowed by a diamond drawn over it)');
  ok(/drawDiamond\(minimapCtx, px, pz, pR, MARKER_GOLD/.test(minimapSrc), 'other players keep the gold the legend already teaches');
  ok(/drawDiamond\(minimapCtx, meX, meZ, selfR, MARKER_SELF/.test(minimapSrc), 'you keep the bright green, one size larger than everyone else');
  ok(/inParty \? MARKER_PARTY_RING : MARKER_OUTLINE/.test(minimapSrc), 'party members are ringed in the party green rather than given a fourth fill colour');
  ok(minimapSrc.includes("const MARKER_PARTY_RING = '#74af4c'") && mainSrc.includes('color: 0x74af4c'),
    "the minimap's party ring is the SAME green as the in-world party pip (main.js _partyMarkerMat) — one party colour, two surfaces");

  ok(/playerMarkerN = 0;/.test(minimapSrc.split('export function drawMinimap')[1] || ''), 'drawMinimap resets the live-marker count before the early return — a stale hit-test can never outlive the map it described');
  ok(/pushMarker\(px \+ ox, pz \+ oz/.test(minimapSrc), 'markers are recorded with the pan/zoom translate baked in, so the hit-test matches where the diamond was painted at ANY zoom');
  ok(/pickMarkerAt\(playerMarkers, p\.x, p\.y, (false|true), playerMarkerN\)/.test(minimapSrc),
    'both the hover and the tap hit-test only the LIVE prefix of the pool, never its stale tail');

  // No wire change: names/levels the tooltip shows are already client-side.
  ok(/pushMarker\(px \+ ox, pz \+ oz, pR, rp\.data\.name, rp\.data\.level/.test(minimapSrc),
    'the tooltip reads rp.data.name / rp.data.level — already on the client for the 3D nameplates, so X-5 needs no wire or PROTO change');

  // XSS: player names are user-supplied and this is a new path to the DOM.
  const tipFn = minimapSrc.match(/function showMarkerTip[\s\S]*?\n\}/)?.[0] || '';
  ok(tipFn.length > 0, 'showMarkerTip found');
  ok(!/innerHTML/.test(tipFn), 'the name card never touches innerHTML — a sqwirl called <img onerror> is text, not markup');
  ok(/textContent = m\.self/.test(tipFn) || /nameEl\.textContent/.test(tipFn), 'the name is written with textContent');
}

// --- 5. source contracts: the chrome (index.html) -----------------------------------
{
  ok(/<div id="map-tip">/.test(htmlSrc), '#map-tip exists in the DOM');
  // (fix/world-notes: the signpost card, #sign-tip, joins the same rule.)
  ok(/#enemy-tip, #map-tip(, #sign-tip)? \{/.test(htmlSrc), '#map-tip shares #enemy-tip\'s rule — one tooltip idiom, not a second look');
  ok(/#map-tip \.etip-name/.test(htmlSrc), '#map-tip reuses the .etip-* inner classes');

  // Owner addition: the +/- buttons.
  const zoomRule = htmlSrc.match(/#minimap-zoom button \{[^}]*\}/)?.[0] || '';
  ok(/opacity: 0\.4[0-9]?|opacity: 0\.5/.test(zoomRule), 'the minimap +/− buttons are semi-transparent at rest (~40–50%)');
  ok(/#minimap-zoom button:hover, #minimap-zoom button:active, #minimap-zoom button:focus-visible \{[^}]*opacity: 1/.test(htmlSrc),
    'they go fully opaque on hover, press, and keyboard focus');
  ok(/width: 22px; height: 22px/.test(zoomRule), 'their 22px hit area is UNCHANGED — X-5 repainted them, it did not shrink anything tappable');
  // The column's POSITION is deliberately unchanged at both breakpoints (measured: the
  // touch left gutter is claimed by #stats-panel, below the map is #zoom-btns — the
  // Wave-11 right rail — and on desktop the legend panel opens over the gutter). If a
  // later change moves it, that is a decision worth re-measuring, so pin both.
  ok(/#minimap-zoom \{ position: absolute; top: 116px; right: 18px;/.test(htmlSrc),
    'desktop geometry is Wave-11\'s, unmoved — X-5 repaints the buttons, it does not relocate them');
  ok(/#minimap-zoom \{ top: 100px; right: 16px; \}/.test(htmlSrc),
    'touch/narrow geometry is Wave-11\'s, unmoved');

  // The legend has to teach the new shape, not a stale dot.
  ok(/lg-diamond[^>]*background:#f0c860"><\/span> other sqwirls/.test(htmlSrc), 'the legend\'s "other sqwirls" swatch is a diamond');
  ok(/lg-diamond[^>]*background:#60e860"><\/span> you/.test(htmlSrc), 'the legend\'s "you" swatch is a diamond');
  ok(/#74af4c"><\/span> party/.test(htmlSrc), 'the legend gained a party row in the same green as the ring');
  ok(/lg-dot" style="background:#e05050"><\/span> enemies/.test(htmlSrc), 'enemies stay a DOT in the legend — the square/diamond split is the whole point');
}

{
  ok(/export function setCoachTarget\(p\) \{/.test(minimapSrc) && /export function coachObjective\(\)/.test(minimapSrc),
    'minimap.js takes the live card\'s place and hands it back (main.js turns the coach arrow with it)');
  ok(/if \(coachTarget\) \{[\s\S]{0,220}questObjectiveCache\.push\(\{ x: coachTarget\.x, z: coachTarget\.z \}\);\s*return updateQuestBeacon\(\);/.test(minimapSrc),
    'while it is set it OUTRANKS the tracked quest\'s own objectives, and it goes through questObjectiveCache — so the world beacon and the off-screen edge arrow follow the card for free');
  ok(/coachTarget = p \? \{ x: p\.x, z: p\.z \} : null;\s*recomputeQuestObjectiveTargets\(\);/.test(minimapSrc),
    '…and setting it recomputes at once, so the beacon moves with the card rather than up to half a second later');
  const draw = minimapSrc.slice(minimapSrc.indexOf('if (coachTarget) {', minimapSrc.indexOf('export function drawMinimap')));
  ok(/const on = objectiveBlink\(performance\.now\(\), reducedMotion\(\)\);/.test(draw),
    'the marker BLINKS on coach.js\'s own blink (one rule for the map and the card), and reads prefers-reduced-motion');
  ok(/globalAlpha = on \? 1 : 0\.25;/.test(draw), '…on and off, not a fade');
  ok(/Math\.max\(4\.5, Math\.min\(7, size \/ 22\)\)/.test(draw) && /arc\(coachTarget\.x \* sx, coachTarget\.z \* sz, r \* 0\.42/.test(draw),
    '…as a ringed dot far bigger than the 3 px pip the tracked-quest layer draws');
  ok(/} else if \(questObjectiveCache\.length\) \{/.test(draw),
    'and the tracked-quest pips are the ELSE branch: one objective is drawn at a time, never two golds arguing');
  ok(/let motionQuery = null;[\s\S]{0,400}matchMedia\('\(prefers-reduced-motion: reduce\)'\)/.test(minimapSrc),
    'the reduced-motion read is the cached-MediaQueryList idiom the rest of the client uses');
  // The world half of the same answer: the beacon over the spot, held still under reduce.
  ok(/questBeaconMat\.glow = prefersReducedMotion\(\) \? 0\.8 : 0\.8 \+ Math\.sin\(t \* 2\) \* 0\.15;/.test(mainSrc),
    'the world beacon pulses as it always did, and holds still under prefers-reduced-motion');
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
