
import fs from 'node:fs';
import * as cam from '../public/js/camassist.js';
import * as keybinds from '../public/js/keybinds.js';
import { chatBand, toastBottom, tipDock, intersects, unionRect, columnCeiling, HUD_GAP, CHAT_MIN_W, HUD_SURFACES, ALL_SURFACES } from '../public/js/hudlayout.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const read = (p) => fs.readFileSync(p, 'utf8');
// Code-shape assertions must look at CODE. Several of the comments in this codebase quote the
// very literals they replaced ("used to advance on offsetTop + offsetHeight"), so a naive regex
// over the raw file fails on the explanation of the fix rather than on the fix.
const codeOnly = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const MAIN = read('public/js/main.js');
const UI = read('public/js/ui.js');
const HUD = read('public/js/hud.js');
const HTML = read('public/index.html');
// The tutorial's ONE teaching channel. Several sections below used to assert against timed tip
// cards in main.js; those lessons are cards in this table now, so the audits read it directly.
const COACH = read('public/js/coach.js');

// ===========================================================================
// A · THE EMOTE PALETTE WAS DEAD ON EVERY PHONE
//
// #btn-emote is a `.tbtn` inside #touch-menu, so the grid's delegated touchstart handler
// matched it, looked for a data-win, found none, fell through every branch — and then
// preventDefault()ed. That call suppresses the synthesized `click`, and `click` was the
// palette toggle's ONLY binding (initEmotePicker). Not a design gap: a live bug.
//
// The handler body is lifted out of main.js and RUN, both as it ships and with the fix
// excised, so this section proves the branch is what makes the button work.
// ===========================================================================
console.log('MOBILE PARITY A — the 😊 emote button toggles the palette on touch');
{
  // Slice the delegated handler's body: `const win = …` through its `e.preventDefault();`.
  const start = MAIN.indexOf('const win = btn.dataset.win;');
  const end = MAIN.indexOf('e.preventDefault();', start);
  ok(start > 0 && end > start, 'found the #touch-menu delegated handler body in main.js');
  const body = start > 0 && end > start ? MAIN.slice(start, end + 'e.preventDefault();'.length) : '';

  // Run the body with everything it touches stubbed. A btn with no data-win is exactly the
  // 😊 case — every window branch is skipped by construction.
  const run = (src, btn) => {
    const calls = { toggle: 0, prevented: 0 };
    const noop = () => {};
    const fn = new Function(
      'btn', 'e', 'ui', 'worldmap', 'chatInput', 'toggleEmotePalette', src,
    );
    fn(
      btn,
      { preventDefault: () => { calls.prevented++; } },
      { toggleWindow: noop, toggleFetchTab: noop, renderInventory: noop, renderSpecs: noop, renderQuests: noop, renderProfs: noop, renderMenu: noop },
      { toggle: noop },
      { style: {}, focus: noop },
      () => { calls.toggle++; },
    );
    return calls;
  };

  const emoteBtn = { id: 'btn-emote', dataset: {} };
  const shipped = body ? run(body, emoteBtn) : { toggle: 0, prevented: 0 };
  ok(shipped.toggle === 1, 'a touchstart on #btn-emote toggles the palette');
  ok(shipped.prevented === 1, '…and still preventDefault()s, like every other member of the grid');

  // PROVEN FAIL: the same body with the emote branch removed is the code that shipped before
  // this fix. It must NOT toggle — otherwise the assertion above proves nothing.
  const preFix = body.replace(/\}\s*else if \(btn\.id === 'btn-emote'\)[^\n]*\n/, '}\n');
  ok(preFix !== body, 'the pre-fix shape is reconstructible (the branch is a single distinguishable clause)');
  const old = preFix !== body ? run(preFix, emoteBtn) : { toggle: 1 };
  ok(old.toggle === 0 && old.prevented === 1,
    '…and the PRE-FIX handler swallows the tap: preventDefault() fires, the toggle never does — the bug, reproduced');

  // A window button must be unaffected by the new branch.
  const bagBtn = { id: '', dataset: { win: 'inv' } };
  ok(body ? run(body, bagBtn).toggle === 0 : false, 'a normal grid button (data-win) never reaches the emote branch');

  // The toggle has to be reachable from the delegated handler, i.e. module scope — not the
  // closure inside initEmotePicker it used to be. This is the structural half of the fix.
  ok(/^function toggleEmotePalette\(\)/m.test(MAIN),
    'toggleEmotePalette is a module-scope function, so both the click path and the touch path can call it');
  ok(!/const toggle = \(\) => \{\s*const open = palette\.classList\.toggle\('open'\)/.test(MAIN),
    '…and the old initEmotePicker-local `toggle` closure is gone — one toggle, not two');
}

// ===========================================================================
// B · TAP TO INSPECT — item stats were unreadable on a phone, everywhere
//
// showTip was bound to `mouseenter` only (ui.js), so every equip / buy / sell / bank
// decision on a phone was blind. The fix is ONE helper reused at every item surface,
// modelled on the only tap tooltip in the client that already works: the minimap's
// player-marker card. Its three load-bearing properties are asserted individually,
// because dropping any one of them silently returns the tooltip to unusable.
// ===========================================================================
console.log('\nMOBILE PARITY B — one tap-to-inspect pattern, at every item surface');
{
  ok(/export function bindItemTip\(/.test(UI), 'ui.js exports a single bindItemTip helper');
  const helper = UI.slice(UI.indexOf('export function bindItemTip('), UI.indexOf('export function bindTextTip('));

  ok(/addEventListener\('touchstart'/.test(helper), 'it has a touch path at all — the whole defect');
  ok(/addEventListener\('mouseenter'/.test(helper) && /addEventListener\('mouseleave'/.test(helper),
    '…without dropping the desktop hover path');
  // (1) anchored to the ELEMENT, not the finger: a fingertip covers the slot it just tapped.
  ok(/anchorTipTo\(elm\.getBoundingClientRect\(\)\)/.test(helper),
    'the card is anchored to the slot\'s box, not the touch point — a fingertip covers the slot');
  // (2) auto-hide: there is no mouseleave on a touchscreen.
  ok(/setTimeout\(hideTip, TIP_TOUCH_MS\)/.test(helper),
    'it auto-hides on a timer — nothing else will ever take it down on touch');
  // (3) it must not steal the tap: the slot's own click (equip / withdraw / select) still lands.
  ok(!/preventDefault/.test(helper),
    'it never preventDefaults — inspecting and acting are the SAME tap, so the slot still equips/selects');
  ok(/passive: true/.test(helper), '…and says so, by registering passive');

  // The auto-hide timer must be shared, or a second tap races the first tap's hide.
  ok(/^let tipTapTimer = 0;/m.test(UI) && /clearTimeout\(tipTapTimer\)/.test(UI.slice(UI.indexOf('function hideTip'))),
    'the auto-hide timer is module-scoped and cleared by hideTip — a second tap replaces the first, never races it');

  // Tap-away dismiss, and its one subtlety: a tap on ANOTHER inspectable must not kill the
  // card that element is about to raise.
  const init = UI.slice(UI.indexOf('export function initUI('), UI.indexOf('export function toast('));
  ok(/addEventListener\('touchstart'/.test(init), 'initUI installs a document-level tap-away dismiss');
  ok(/\[data-tiptap\]/.test(init) && /dataset\.tiptap = /.test(helper),
    '…which skips other inspectables via data-tiptap, so tapping item B never blanks item B\'s own card');

  // Coverage: every surface the audit called out routes through the one helper, and none of
  // them still carries a bare hover-only pair.
  ok(/bindItemTip\(div, \(\) => item, extraTip\)/.test(UI), 'bag / bank / trade / equip slots (slotDiv) go through it');
  ok(/bindItemTip\(icon, \(\) => item\)/.test(UI), 'the shop pick panel goes through it (its tiles are slotDiv)');
  ok(/bindItemTip\(slot, \(\) => c\.item\)/.test(UI), 'hotbar consumable slots go through it');
  ok(/ui\.bindTextTip\(slot, \(\) => slot\.title\)/.test(MAIN),
    'the ability row goes through the text variant — its cooldown/cost line was a hover-only `title`');
  ok(!/addEventListener\('mouseenter', \(\) => showTip\(/.test(UI),
    'no hover-only showTip binding is left anywhere in ui.js — that pattern IS the bug');

  // The pre-fix behaviour, stated as an invariant that would catch a revert: a touch device
  // fires no mouseenter it can rely on, so a surface bound ONLY to mouseenter is unreadable.
  const surfaces = (UI.match(/bindItemTip\(/g) || []).length;
  ok(surfaces >= 4, `every item surface is bound (${surfaces} call sites, was 0)`);
}

// ===========================================================================
// C · ENEMY INFO ON TOUCH — level and HP before engaging
//
// The enemy card was bound to a desktop `pointermove`. On a phone you could not see what you
// were about to fight. Both touch paths that already resolve an enemy now raise the same card.
// ===========================================================================
console.log('\nMOBILE PARITY C — a tap (or a lock) shows the enemy card');
{
  ok(/function showEnemyTipTimed\(id, x, y\)/.test(MAIN), 'main.js has one timed enemy-card helper');
  const h = MAIN.slice(MAIN.indexOf('function showEnemyTipTimed'), MAIN.indexOf('function pressTargetLock'));
  ok(/hud\.showEnemyTip\(/.test(h), '…which raises the SAME card the desktop hover raises');
  ok(/clearTimeout\(enemyTipTimer\)/.test(h) && /setTimeout\(hud\.hideEnemyTip/.test(h),
    '…on a shared timer, because no pointerleave is coming on a touchscreen');

  // Path 1: the world tap. It must hang off the EXISTING pick, not a second raycast.
  const pick = MAIN.slice(MAIN.indexOf('function handleWorldPick'), MAIN.indexOf('// Interact with a clicked NPC'));
  ok(/if \(touch\) showEnemyTipTimed\(hit\.id, clientX, clientY\)/.test(pick),
    'the enemy branch of handleWorldPick raises it on touch — reusing the pick it already did');
  ok((pick.match(/pickAt\(/g) || []).length === 1, '…with no second raycast added to the tap path');

  // Path 2: 🎯 target lock, which is the other moment a touch player identifies an enemy.
  const lockFn = MAIN.slice(MAIN.indexOf('function pressTargetLock'), MAIN.indexOf('function clickMovesLock'));
  ok(/showEnemyTipTimed\(lock\.id/.test(lockFn), 'acquiring a lock raises it too');
  ok(/document\.body\.classList\.contains\('touch'\)/.test(lockFn),
    '…gated on body.touch — desktop already has the hover card following the mouse, and two would fight');
}

// ===========================================================================
// D · BLOCK HAS A TOUCH BUTTON — and rides the existing wire element
//
// The audit's highest-priority CONTROL gap: hold-B had no on-screen equivalent, so an entire
// defensive verb was unreachable on a phone. The wire shape is asserted explicitly because
// "no PROTO bump" is the claim that let this ship inside a fix wave.
// ===========================================================================
console.log('\nMOBILE PARITY D — 🛡️ block, held like the key, with no wire change');
{
  ok(/<button class="tbtn" id="btn-block"/.test(HTML), 'the 🛡️ button exists in #touch-ui');
  ok(/id="btn-block"[^>]*>🛡️</.test(HTML), '…and reads as a shield');

  const bind = MAIN.slice(MAIN.indexOf("el('btn-block')"), MAIN.indexOf('// WP-4F Burrow Dash'));
  ok(/touchstart[\s\S]*touchBlockHeld = true/.test(bind), 'touchstart holds the block');
  ok(/'touchend', 'touchcancel'/.test(bind) && /touchBlockHeld = false/.test(bind),
    '…and BOTH touchend and touchcancel release it — a cancelled gesture must never leave you blocking forever');

  // ONE state. The touch flag is OR'd into the same expression, so every guard is shared.
  const expr = MAIN.slice(MAIN.indexOf('store.me.blocking = ('), MAIN.indexOf('store.me.blocking = (') + 420);
  // THREE inputs since block joined the panel strip: the rebindable key, the slot-2 hold (its
  // digit or a pointer on the slot) and this button. The SHAPE is the assertion — one expression,
  // therefore one set of guards, therefore no input can do something another cannot.
  ok(/\(keys\.has\(keybinds\.BIND\.block\) \|\| blockSlotHeld\(\) \|\| touchBlockHeld\)/.test(expr),
    'the touch flag is OR\'d into the one blocking expression beside the key and the slot hold — not a second, drifting block state');
  for (const guard of ['!sprinting', '!store.me.dead', '!store.me.gliding', '!typingInUI()', '!ui.anyWindowOpen()', '!editor.active']) {
    ok(expr.includes(guard), `…so the ${guard} guard applies to the touch path too`);
  }
  ok((MAIN.match(/store\.me\.blocking = /g) || []).length === 1, 'there is exactly one writer of store.me.blocking');

  // THE WIRE SHAPE. blocking is d[5] of the existing {t:'m'} move message; adding a second
  // input must not add a field, a message, or a PROTO bump.
  const move = /net\.netSend\(\{ t: 'm', d: \[([^\]]+)\] \}\)/.exec(MAIN);
  ok(!!move, "the move message still sends {t:'m', d:[…]}");
  const fields = move ? move[1].split(',').map((s) => s.trim()) : [];
  ok(fields.length === 6, `…with exactly 6 positional elements (${fields.length})`);
  ok(fields[5] === 'store.me.blocking ? 1 : 0', '…and blocking is still d[5] — zero wire change for the new button');

  // Layout: the portrait column is measured, so the new member must join the measured stack
  // rather than acquire a hand-tuned pixel that drifts.
  ok(/TOUCH_RIGHT_STACK = \['btn-dash', 'btn-lock', 'btn-block', 'interact-hint'\]/.test(HUD),
    'hud.js stacks it in the measured right-thumb column, so nothing above it needs re-tuning');
  ok(/body\.touch #btn-block \{[^}]*env\(safe-area-inset/.test(HTML),
    '…with a safe-area-aware CSS fallback, like every other member');
}

// ===========================================================================
// E · CAMERA CLARITY — the numbers, executed
//
// The camera already pitched, orbited and chased; what was missing was the CONTROL and the
// DISCOVERABILITY. camassist.js exists so the parts that are arithmetic can be imported and
// RUN here rather than eyeballed in a diff — the pitch band, the drag normalisation and the
// auto-reset ease are all pure functions with no THREE and no DOM.
// ===========================================================================
console.log('\nMOBILE PARITY E — camera: the pitch band');
{
  const deg = (r) => (r * 180) / Math.PI;
  ok(Math.abs(deg(cam.PITCH_DEFAULT) - 25.78) < 0.05, `the designed angle is 26° (2026-12-24: the land ahead and a strip of sky; it was 39.5° through the old flat lens) (${deg(cam.PITCH_DEFAULT).toFixed(2)}°)`);
  ok(Math.abs(deg(cam.PITCH_MIN) - 8) < 0.6, `the manual floor is ~8°, low enough to look out at the sky (${deg(cam.PITCH_MIN).toFixed(1)}°)`);
  ok(cam.PITCH_MIN > cam.PITCH_HARD_MIN, '…and the absolute floor is lower still');
  ok(Math.abs(deg(cam.PITCH_MAX) - 71.6) < 0.2, 'the ceiling is unchanged');

  // The chase camera was hand-tuned in-game to land at 22.3° with ~0.09 rad of headroom.
  // Clamping it at the new 25° manual floor would silently re-tune a shipped feature, so the
  // assist-composed path keeps the OLD floor. This is the subtle half of raising PITCH_MIN.
  ok(cam.PITCH_HARD_MIN === 0.12, 'the absolute floor is 0.12 rad for assist-composed pitches');
  const chased = cam.PITCH_DEFAULT - 0.06; // CHASE_PITCH_DROP at full blend
  ok(Math.abs(deg(chased) - 22.3) < 0.2 && chased > cam.PITCH_HARD_MIN,
    `…so the shipped chase camera still lands at its tuned ${deg(chased).toFixed(1)}°`);
  ok(/effectiveCamPitch[\s\S]{0,400}?PITCH_HARD_MIN, PITCH_MAX/.test(MAIN),
    'main.js clamps effectiveCamPitch on the hard floor, and the manual writers on PITCH_MIN');

  ok(cam.clampPitch(0.01) === cam.PITCH_MIN && cam.clampPitch(9) === cam.PITCH_MAX, 'clampPitch bounds both ends');
  ok(cam.clampPitch(cam.PITCH_DEFAULT) === cam.PITCH_DEFAULT, '…and leaves an in-band pitch alone');
}

console.log('\nMOBILE PARITY E — camera: drag sensitivity is viewport-relative on touch');
{
  const portrait = cam.orbitSens(390, 844);
  const landscape = cam.orbitSens(844, 390);
  const turn = (sens, px) => ((sens * px) * 180) / Math.PI;

  // THE DEFECT, in one line: at the shipped fixed 0.009 rad/px a full-width sweep turned the
  // camera 201° in portrait and 435° in landscape — the same gesture, two different meanings.
  ok(Math.abs(0.009 * 390 * 180 / Math.PI - 201) < 2 && Math.abs(0.009 * 844 * 180 / Math.PI - 435) < 2,
    'the pre-fix constant really did mean 201° in portrait and 435° in landscape (the measurement this fixes)');

  const pTurn = turn(portrait.yaw, 390);
  const lTurn = turn(landscape.yaw, 844);
  ok(Math.abs(pTurn - lTurn) < 1, `a full-width sweep now means the same in both orientations (${pTurn.toFixed(0)}° vs ${lTurn.toFixed(0)}°)`);
  ok(Math.abs(pTurn - 360) < 1, '…and that meaning is one full turn, the industry convention');

  ok(Math.abs(cam.PITCH_SENS_RATIO - 0.006 / 0.009) < 1e-9,
    'the shipped 0.67× vertical:horizontal ratio is preserved exactly, not re-picked');
  ok(Math.abs(portrait.pitch / ((Math.PI * 2) / 844) - cam.PITCH_SENS_RATIO) < 1e-9,
    '…and pitch normalises against HEIGHT, the axis a vertical drag actually travels');

  const tiny = cam.orbitSens(120, 120);
  const huge = cam.orbitSens(6000, 3000);
  ok(tiny.yaw <= 0.018 && huge.yaw >= 0.005, 'the rad/px is clamped at both ends, so no viewport makes the camera unusable');

  ok(/const ORBIT_YAW_SENS = 0\.009;/.test(MAIN) && /const ORBIT_PITCH_SENS = 0\.006;/.test(MAIN),
    'the DESKTOP mouse orbit keeps its fixed rad/px — the shipped desktop feel is unchanged');
  ok(/camassist\.orbitSens\(viewportW\(\), viewportH\(\)\)/.test(MAIN),
    '…and only the touch look-drag reads the viewport-relative one (off the measured ruler — see L0)');
}

console.log('\nMOBILE PARITY E — camera: the pitch auto-reset, and intent winning over it');
{
  const start = cam.PITCH_MIN;
  let p = start;
  for (let i = 0; i < 60; i++) p = cam.pitchAssistStep(p, cam.PITCH_DEFAULT, 1 / 60);
  ok(p > start, 'one second of ease moves the pitch back toward the designed angle');
  ok(Math.abs(p - cam.PITCH_DEFAULT) < 0.015, `…and closes essentially all of the gap in that second (${p.toFixed(3)} vs ${cam.PITCH_DEFAULT.toFixed(3)})`);
  ok(cam.pitchAssistStep(cam.PITCH_DEFAULT, cam.PITCH_DEFAULT, 1 / 60) === cam.PITCH_DEFAULT,
    'it snaps the last sliver instead of asymptoting forever — an assist that never "arrives" never stands down');

  let q = start;
  for (let i = 0; i < 120; i++) q = cam.pitchAssistStep(q, cam.PITCH_DEFAULT, 1 / 120);
  ok(Math.abs(q - p) < 0.005, 'the ease is frame-rate independent — a 120Hz screen does not reset twice as fast');

  ok(cam.pitchAssistStep(start, cam.PITCH_DEFAULT, 10) <= cam.PITCH_DEFAULT + 1e-9,
    'a pathological 10-second frame lands ON the target, never past it');

  // INTENT WINS: the gate is an idle window, so a live input suspends the assist outright.
  ok(cam.pitchAssistDue(10000, 10000 - cam.PITCH_ASSIST_IDLE_MS), 'the assist is due once the idle window has elapsed');
  ok(!cam.pitchAssistDue(10000, 9999), '…and is NOT due while the player is still working the camera');
  ok(cam.PITCH_ASSIST_IDLE_MS >= 1000, 'the idle window is long enough that a pause mid-gesture does not trigger it');

  const stamps = (MAIN.match(/noteCamInput\(/g) || []).length;
  ok(stamps >= 7, `every camera writer stamps the shared input clock (${stamps} call sites: mouse orbit, touch drag, spin, pitch keys, rotate strip ×3, zoom ×2)`);
  // The two zoom writers pass the step they made (the coach's zoom card needs it), and that is
  // still the same one stamp: noteCamInput's zoom branch returns only after stamping the clock.
  ok((MAIN.match(/noteCamInput\(Math\.abs\(Math\.log\(camZoomBase \/ before\)\)\);/g) || []).length === 2,
    '…the wheel and zoomBy (pinch, +/−) among them, each passing its zoom step');
  // ONE clock, still — the assertion is on the WRITE, not on the one-liner's punctuation.
  // noteCamInput grew a body when the camera became a real tutorial beat (it now also feeds the
  // coach and sends the beat's one client→server frame), but there must remain exactly ONE place
  // in main.js that stamps the shared idle clock, or the pitch assist and the coach would be
  // reading two different answers to "is the player working the camera right now".
  ok((MAIN.match(/lastCamInputAt = performance\.now\(\)/g) || []).length === 1,
    '…through ONE stamp, not several clocks that could disagree');
  ok(/pitchAssistOn\(\) && !editor\.active && camassist\.pitchAssistDue\(now, lastCamInputAt\)/.test(MAIN),
    'the assist reads that one clock, and stands aside entirely in the editor');

  ok(/return document\.body\.classList\.contains\('touch'\);/.test(MAIN.slice(MAIN.indexOf('function pitchAssistOn'))),
    'with no stored preference the default is body.touch — ON for a touchscreen, OFF with a mouse');
  ok(/getPitchAssist:/.test(MAIN) && /setPitchAssist:/.test(MAIN), 'main.js exposes a reader AND a setter on ctx.settings');
  ok(/id="set-pitch-assist"/.test(UI) && /s\.setPitchAssist\(e\.target\.checked\)/.test(UI),
    '…and Settings renders a two-way checkbox against them — the controls-helper checkbox\'s exact shape');
}

console.log('\nMOBILE PARITY E — camera: it is finally NAMED');
{
  ok(!!keybinds.BIND.pitchUp && !!keybinds.BIND.pitchDown, 'keybinds.js binds pitchUp and pitchDown');
  ok(keybinds.ACTIONS.some(([a]) => a === 'pitchUp') && keybinds.ACTIONS.some(([a]) => a === 'pitchDown'),
    '…and both are listed in the Controls tab, so they are rebindable — unlike Q/E');
  // The assertion that rejects the conventional R/F pair: KeyF is `interact`, and pitch is a
  // HELD control, so key-repeat would fire interact continuously while you tilted.
  for (const action of ['pitchUp', 'pitchDown']) {
    const code = keybinds.BIND[action];
    const clash = Object.entries(keybinds.BIND).filter(([a, c]) => a !== action && c === code);
    ok(clash.length === 0, `${action} sits on ${code}, which no other action claims` + (clash.length ? ` (clash: ${clash.map(([a]) => a).join(', ')})` : ''));
    ok(keybinds.hotbarActionFor(code) === null, `…and ${code} is not one of the fixed hotbar digits`);
  }
  ok(keybinds.BIND.pitchUp !== keybinds.BIND.pitchDown, 'the two halves are different keys');
  ok(keybinds.BIND.interact === 'KeyF' && keybinds.BIND.pitchUp !== 'KeyF' && keybinds.BIND.pitchDown !== 'KeyF',
    'neither is KeyF — interact owns it, and a HELD pitch key there would fire interact on every key-repeat');

  const loop = MAIN.slice(MAIN.indexOf('// CAMERA PITCH from held keys'), MAIN.indexOf('// PITCH AUTO-RESET'));
  ok(/keys\.has\(keybinds\.BIND\.pitchDown\)/.test(loop) && /keys\.has\(keybinds\.BIND\.pitchUp\)/.test(loop),
    'the loop reads them as HELD keys, integrated against dt like the yaw spin');
  ok(/!editor\.active && !typingInUI\(\)/.test(loop),
    '…gated out of the editor (R is rotate-selection there) and out of a focused text field');
  ok(/camassist\.clampPitch\(camPitch \+ pitchDir \* dt \* camassist\.PITCH_KEY_RATE, PITCH_MIN, PITCH_MAX\)/.test(loop),
    '…and writes the same camPitch through the same clamp the drag uses — no second pitch system');

  // The rail's thumb pad feeds that SAME integrator rather than opening a second one.
  ok(/let pitchDir = stripPitch;/.test(loop),
    "…and the camera rail tilt axis composes into it, so three affordances share one pitch writer");

  // ── PERSISTENCE (plan 1C), EXECUTED against a stubbed store ────────────────────────────────
  // The load path is the half that can go wrong quietly: a stale key written before the floor
  // moved, or an EDITOR pitch that escaped the exit clamp, would otherwise put the camera outside
  // the band on frame one — and the player would have no idea why the game looked wrong.
  {
    const src = MAIN.slice(MAIN.indexOf('function loadCamPitch()'), MAIN.indexOf('let camPitch = loadCamPitch()'));
    const load = new Function('localStorage', 'camassist', 'PITCH_MIN', 'PITCH_MAX', 'CAM_PITCH_KEY',
      src + ' return loadCamPitch();');
    // The key is passed in rather than left free: an undeclared CAM_PITCH_KEY would throw inside
    // the function's own try/catch and every case would "pass" by falling through to the default,
    // which is the failure mode where a green test proves nothing at all.
    const at = (v) => load({ getItem: (k) => (k === 'squirrelCamPitch' ? v : null) },
      cam, cam.PITCH_MIN, cam.PITCH_MAX, 'squirrelCamPitch');
    ok(at(null) === cam.PITCH_DEFAULT, 'no stored pitch restores the designed angle');
    ok(at('not-a-number') === cam.PITCH_DEFAULT, 'a corrupt value falls back to the default, it does not become NaN');
    ok(at('0.5500') === 0.55, 'a value inside the band is restored exactly');
    ok(at('0.0600') === cam.PITCH_MIN, 'an EDITOR-band pitch (3.4°) is clamped UP to the gameplay floor');
    ok(at('1.5400') === cam.PITCH_MAX, '…and one above the ceiling is clamped down');
    ok(at('0.0500') === cam.PITCH_MIN, 'a pitch stored below the floor is pulled into the band');
    // A throwing store (Safari private mode) must not take the client down at module scope.
    const threw = load({ getItem: () => { throw new Error('SecurityError'); } }, cam, cam.PITCH_MIN, cam.PITCH_MAX);
    ok(threw === cam.PITCH_DEFAULT, 'a localStorage that throws (private mode) still boots at the default');
  }
  // The WRITE path: polled, not written at each of the three write sites, and never in the editor.
  {
    const save = MAIN.slice(MAIN.indexOf('function saveCamPitchMaybe'), MAIN.indexOf('let editCam = null;'));
    ok(/if \(editor\.active \|\| Math\.abs\(camPitch - camPitchSaved\) < CAM_PITCH_EPS\) return;/.test(save),
      'the editor band is never persisted, and an unchanged pitch never rewrites the key');
    ok(/saveCamPitchMaybe\(now\)/.test(MAIN)
      && (MAIN.match(/localStorage\.setItem\(CAM_PITCH_KEY/g) || []).length === 1,
      'exactly ONE writer, called on a cadence from animate() rather than from the three input paths');
    ok(/camPitch = loadCamPitch\(\)/.test(MAIN),
      'the restored value is in place at module scope — on frame one, not eased in after login');
  }

  // DISCOVERABILITY: the word "tilt" now appears in player-facing copy, on both cards.
  const card = HTML.slice(HTML.indexOf('<div id="controls-hint"'), HTML.indexOf('<div id="zone-banner">'));
  ok(/tilt/i.test(card), 'the controls card finally uses the word "tilt" — it named only "spin" before');
  const touchCard = card.slice(card.indexOf('class="ch-touch"')).replace(/<!--[\s\S]*?-->/g, '');
  ok(/tilt/i.test(touchCard), '…in the touch copy too');
  for (const [re, why] of [[/\bPress\b\s+[A-Z0-9]/, 'names a key'], [/\bclick\b/i, 'says click'], [/\bWASD\b/, 'names WASD'], [/\bScroll\b/, 'names the scroll wheel']]) {
    ok(!re.test(touchCard), `…and the touch copy never ${why}`);
  }

  // THE CAMERA IS A BEAT NOW, not a coach mark. `CAMERA_TIP` was a one-shot card fired off a 4 s
  // retry loop that auto-hid after 11 s — it taught the game's least discoverable control to
  // whoever happened to be looking at that moment. The tutorial plan makes it `tutLook`, beat 2 of
  // ten, with a lit right-drag glyph on desktop and the world-drag surface lit on touch, and it
  // does not go away until the camera actually moves. The discoverability claim this section makes
  // is therefore STRONGER than it was, and asserted on the card rather than on a timer.
  ok(!/const CAMERA_TIP = \{/.test(MAIN) && !/coachNextTryAt/.test(MAIN),
    'the timed camera coach mark is retired — no 4 s retry loop, no 11 s auto-hide');
  const look = COACH.slice(COACH.indexOf('tutLook: ['), COACH.indexOf('tutDummy: ['));
  ok(/id: 'look-drag'/.test(look), 'the camera lesson is beat 2 of the chain (tutLook), not a card on a clock');
  ok(/kind: 'mouse', mode: 'rdrag'/.test(look), '…with the right-drag glyph as its desktop cap');
  ok(/touch: lit\('#rot-strip'/.test(look), '…and the real drag surface lit on touch — the two unlabelled controls');
  ok(/done: \{ sig: 'cam' \}/.test(look),
    '…completing on the camera ACTUALLY MOVING, never on a timer — the whole point of the channel');
  const lookTouch = [...look.matchAll(/touch:\s*'((?:\\.|[^'])*)'/g)].map((m) => m[1]).join(' ');
  for (const [re, why] of [[/\bPress\b\s+[A-Z0-9]/, 'names a key'], [/\bclick\b/i, 'says click'], [/\bShift\b|\bEsc\b|\bSpace\b/, 'names a modifier']]) {
    ok(!re.test(lookTouch), `…and its touch copy never ${why} (test/tiptouch.mjs enforces this across the table)`);
  }
  ok(/coach\.wantsStep\('look'\)/.test(MAIN) && /netSend\(\{ t: 'coach', step: 'look' \}\)/.test(MAIN),
    "it reports the ONE client-observed step over the wire, at most once per live card (coach.wantsStep)");
}

// ===========================================================================
// F · THE display:none GAPS — features that simply did not exist on a phone
//
// Four HUD elements were switched off on touch. Two of those calls were right for the DESKTOP
// SHAPE of the thing and wrong for the thing itself (the quest tracker's objective readout,
// the depths Dare button), one was a plain omission (the controls reference), and one was a
// trap rather than an absence (chat, openable but not closable without an Escape key).
// ===========================================================================
console.log('\nMOBILE PARITY F — the display:none gaps');
{
  // A `body.touch #x { display: none }` rule for any of these is the regression.
  const hiddenOnTouch = (id) => new RegExp(`body\\.touch\\s+#${id}\\s*\\{[^}]*display:\\s*none`).test(HTML);

  // The tracker: visible in portrait, compact, and in the MEASURED column so it cannot land
  // on the shortcut grid. Landscape is a deliberate exception with a stated reason.
  ok(!hiddenOnTouch('tracker') || /max-height: 500px/.test(HTML.slice(0, HTML.indexOf('body.touch #tracker { display: none'))),
    'the quest tracker is no longer blanket-hidden on touch — only inside the landscape-phone query');
  ok(/body\.touch #tracker \{\s*\n?\s*left: calc/.test(HTML), '…and ships a compact touch form rather than the 252px desktop panel');
  ok(/const tracker = el\('tracker'\);[\s\S]{0,220}tracker\.style\.top/.test(HUD),
    '…placed by layoutTouchLeft, so it takes a real slot in the stats → party → tracker → shortcuts column');
  ok(/trackerBox && trackerBox\.height/.test(HUD),
    '…and collapses its slot when there are no active quests, instead of leaving a hole');
  // (#chat-dock joined the list with the phone HUD: it is the column's last member under that flag.)
  ok(/for \(const id of \['touch-menu', 'btn-drawer', 'tracker'(, 'chat-dock')?\]\) el\(id\)\?\.style\.removeProperty\('top'\)/.test(HUD),
    '…and every inline top the portrait pass writes is cleared in landscape, so a rotate back cannot inherit a stale value');
  ok(/document\.body\.classList\.contains\('touch'\)/.test(UI.slice(UI.indexOf('export function renderTracker'))),
    'renderTracker shows one objective on a phone and three on desktop');

  // The tracker carries one of the five oak sprigs (public/index.html, "oak at the edges"),
  // and its touch strip is 176px against the desktop 232 — the desktop sprig reaches back over
  // the QUESTS label there, so the touch rule shrinks it. Pinned here with the tokens
  // themselves, because a raw '#' inside a data: URI is read as a fragment and the browser
  // drops the image with NO error at all — the failure is a silently bare sheet.
  const sprigs = [...HTML.matchAll(/--sprig-([a-z-]+): url\("data:image\/svg\+xml,([^"]*)"\);/g)];
  ok(sprigs.length === 5 && ['long', 'long-r', 'short', 'short-r', 'tiny-r'].every((k) => sprigs.some(([, n]) => n === k)),
    `all five --sprig-* tokens are declared (saw ${sprigs.map(([, n]) => n).join(', ') || 'none'})`);
  ok(sprigs.length > 0 && sprigs.every(([, , uri]) => !uri.includes('#')),
    '…and every one percent-encodes its # as %23, so no sprig is silently dropped as a URI fragment');
  ok(/body\.touch #tracker \{ background-size: 84px 32px/.test(HTML),
    '…and the 176px touch strip shrinks its sprig, instead of running the branch over the QUESTS label');

  // Chat: one writer for open/closed, and a ✕ because a phone has no Escape.
  ok(/<button id="chat-close"/.test(HTML), 'the chat input has a close affordance');
  ok(/function setChatOpen\(open/.test(MAIN), '…driven by a single setChatOpen()');
  ok(!/chatInput\.style\.display = '(none|block)'/.test(MAIN.replace(/function setChatOpen[\s\S]*?\n\}/, '')),
    '…and nothing else in main.js pokes the input\'s display — four hand-rolled triplets became one writer');
  const setChat = MAIN.slice(MAIN.indexOf('function setChatOpen(open'), MAIN.indexOf("el('chat-close').addEventListener"));
  ok(/document\.body\.classList\.contains\('touch'\)/.test(setChat),
    'the ✕ shows only on touch — desktop already closes chat with Escape, which is the key a phone lacks');
  ok(/#chat-close \{[^}]*display: none/.test(HTML), '…and it is hidden by default in CSS, so desktop is untouched');

  // The Dare button: an endgame loop that was behind a typed slash command.
  ok(!hiddenOnTouch('depths-hud'), 'the depths HUD (which contains the Dare button) is no longer hidden on touch');
  ok(/body\.touch #depths-hud \{ width: 168px/.test(HTML), '…shown in a compact form, not the full desktop panel');
  ok(/body\.touch #depths-chips \{[^}]*max-height/.test(HTML),
    '…with the variable-height affix chips capped, so a long affix list cannot push the minimap off screen');
  ok(/net\.netSend\(\{ t: 'chat', text: '\/dare' \}\)/.test(MAIN),
    '…and it still sends the existing /dare chat command — no new server verb for the touch path');

  // The controls reference, and the ✕ that would otherwise be invisible.
  ok(!hiddenOnTouch('controls-hint') || /max-height: 500px/.test(HTML.slice(0, HTML.lastIndexOf('body.touch #controls-hint'))),
    'the controls card is no longer blanket-hidden on touch');
  ok(/body\.touch #hint-x,[^{]*\{[^}]*opacity: 1/.test(HTML),
    'its ✕ is always visible on touch — a dismiss that only appears on hover never appears on a phone (L2d added narrow-vp to the same rule for the same reason)');
}

console.log('\nMOBILE PARITY F — touch hardening');
{
  ok(/html, body \{[^}]*overscroll-behavior: none/.test(HTML),
    'overscroll-behavior: none on html/body — `overflow: hidden` does not stop pull-to-refresh or rubber-band');
  ok(/canvas#game \{ touch-action: none; \}/.test(HTML), 'the canvas still declares touch-action: none');
  ok(/#joy-zone, #touch-ui \{ touch-action: none; \}/.test(HTML), '…as do the joystick zone and the touch UI');
  ok(/body\.touch #touch-ui[^{]*\{[^}]*user-select: none/.test(HTML),
    'user-select: none on the touch HUD — a long press on a control raised text-selection handles over the game');
  ok(!/body\.touch #chat-log[^{]*\{[^}]*user-select: none/.test(HTML),
    '…but NOT on the chat log or the panels: copying a name or a quest line out of them is a real thing to want');
}

console.log('\nMOBILE PARITY G — the menu drawer');
{
  ok(/<button class="tbtn" id="btn-drawer"/.test(HTML), 'there is a single ☰ handle');
  ok(/id="btn-drawer"[^>]*aria-expanded="false"/.test(HTML), '…which reports its state to assistive tech');
  ok(/#touch-menu \{ display: none; \}/.test(HTML) && /body\.touch #touch-menu\.open \{ display: grid; \}/.test(HTML),
    'the ten panel buttons are display:none until the drawer opens — not merely moved off-screen, so a closed drawer cannot swallow a tap meant for the world');
  ok(/data-win="menu">⚙</.test(HTML), '…and Settings took the ⚙ glyph, since ☰ is now the drawer handle');

  const dr = MAIN.slice(MAIN.indexOf('const drawer = el(\'touch-menu\')'), MAIN.indexOf('for (const btn of document.querySelectorAll(\'#touch-menu .tbtn\')'));
  ok(/drawerBtn\.addEventListener\('touchstart'/.test(dr), 'the handle toggles it on touchstart, like every other tbtn');
  ok(/if \(drawer\.contains\(e\.target\) \|\| drawerBtn\.contains\(e\.target\)\) return;\s*\n\s*setDrawer\(false\);/.test(dr),
    'a tap anywhere else auto-collapses it — and a tap INSIDE it does not');
  ok(/passive: true/.test(dr.slice(dr.indexOf('window.addEventListener'))),
    '…passively, so the tap it dismisses on still does whatever it was going to do');
  ok(/setDrawer\(false\); \/\/ you picked something/.test(MAIN), 'picking any drawer item auto-collapses it too');
  ok(!/setTimeout\([^)]*setDrawer/.test(MAIN),
    'it never closes on a timer — a drawer that vanishes while you are reading it is worse than one that stays');
  ok(/hud\.layoutTouchLeft\(\)/.test(dr), 'opening it re-measures the left column rather than assuming a height');
  ok(/const handle = el\('btn-drawer'\);[\s\S]{0,200}handle\.style\.top/.test(HUD),
    'the handle takes the column slot the open grid used to occupy');

  // THE TAP FLOOR. Fan-out targets are harder to hit than parked ones (you are aiming at
  // something that just appeared), so no drawer item may sit under 44px in EITHER orientation.
  const sizes = [...HTML.matchAll(/#touch-menu \.tbtn \{[^}]*width:\s*(\d+)px;\s*height:\s*(\d+)px/g)].map((m) => [+m[1], +m[2]]);
  ok(sizes.length > 0, 'the drawer items declare a size');
  for (const [w, h] of sizes) ok(w >= 44 && h >= 44, `a drawer item is ${w}x${h} — at or over the 44px tap floor`);
  ok(!/#touch-menu \.tbtn \{ width: 38px/.test(HTML),
    'the landscape 38px override is gone — shrinking a target because the screen is small is backwards');

  // ONE-TAP REACHABILITY: copy that says "tap 🎒" while 🎒 is inside a CLOSED drawer is a lie.
  // The rule used to be audited across the 27 tip call sites in net.js and one server-side quest
  // string; both of those have retired into the coach's own table, so the audit follows the copy.
  // Every touch string in coach.js — the ten beats' cards, their stuck rephrases, and the field
  // cards — is read here, which is a strictly wider net than the per-call-site version was.
  const coachTouch = [...COACH.matchAll(/touch:\s*'((?:\\.|[^'])*)'/g)].map((m) => m[1]);
  ok(coachTouch.length >= 20, `the coach's touch strings are readable as a set (${coachTouch.length})`);
  // THE RULE, stated as a rule rather than as a headcount. Any touch string that names a drawer
  // glyph must name the ☰ that opens the drawer first — that is the lie this audit exists to
  // catch, and it holds whether one card says it or ten do. (It used to be written as "at least
  // one card names each glyph", with a fallback that read net.js's un-retired call sites. Both
  // halves have aged out: net.js's teaching copy is gone, and 📜 no longer HAS a card — see below.)
  for (const glyph of ['🎒', '⚒️', '📜']) {
    for (const t of coachTouch.filter((t) => t.includes(glyph))) {
      ok(new RegExp(`(?:Tap|tap) ☰ then ${glyph}`).test(t),
        `a card naming ${glyph} names the ☰ you have to open first — "${t.slice(0, 40)}…"`);
    }
  }
  // …and the two glyphs the client still sends a thumb to must still be reachable in one tap.
  for (const glyph of ['🎒', '⚒️']) {
    ok(coachTouch.some((t) => new RegExp(`(?:Tap|tap) ☰ then ${glyph}`).test(t)),
      `the card that sends you to ${glyph} exists, and names the ☰ first`);
  }
  // 📜 IS DELIBERATELY UNREACHABLE FROM THE TEACHING COPY NOW. The `journal` tip — "Quest
  // accepted! Tap ☰ then 📜 to open your journal" — retired with the rest of the tip system
  // (TUTORIAL ONBOARDING §2.6): the tracker IS the journal's front page, it is on screen already,
  // and it is the coach's own dock, so a card telling a player to go open a window and read what
  // is in front of them was one of the four surfaces that fired on a single Accept. Pinned as an
  // ABSENCE so that re-adding it has to come past this line and its reason.
  ok(!coachTouch.some((t) => t.includes('📜')),
    'nothing sends a touch player to 📜 — the tracker is the journal now, and it is already on screen');
  // THE ONE the plan names explicitly: `tutWear`'s touch rephrase. It carried the equip lesson as
  // a server-side quest string before ("tap ☰ then 🎒" lived in server/quests.js); the device split
  // now lives in the card, which is why the grep moved here rather than being deleted.
  ok(/again: \{ keys: '[^']*', touch: 'tap ☰ then 🎒' \}/.test(COACH),
    "…and so does the equip beat's touch rephrase, which IS the equip tutorial now");
  // NO touch string may name a control the player cannot reach in one tap from where they are:
  // a bare 🎒 / ⚒️ / 📜 with no ☰ in front of it is exactly that lie.
  for (const t of coachTouch) {
    if (!/🎒|⚒️|📜/.test(t)) continue;
    ok(/☰/.test(t), `coach touch string names ☰ before a drawer glyph: "${t.slice(0, 44)}…"`);
  }
  const card = HTML.slice(HTML.indexOf('<div id="controls-hint"'), HTML.indexOf('<div id="zone-banner">'));
  ok(/☰ opens your panels/.test(card), 'the touch controls card teaches the drawer rather than the buttons it replaced');
}

console.log('\nMOBILE PARITY G — the camera rail is gesture-redundant, so it is opt-in');
{
  // THE ZOOM PAIR CAME BACK, and only the SPIN strip is still opt-in. Measured on the real client:
  // pinch works everywhere on the world, in both orientations, even while the stick is held (a 50px
  // spread is 1.41x; a full one takes 2.0 to the 5.0 ceiling). But it is a TWO-FINGER gesture and it
  // was the ONLY way to zoom on a phone, which is exactly what WCAG 2.5.1 (Pointer Gestures) asks
  // you not to do, and it is what the owner hit. Dragging the world IS a single-finger substitute
  // for the spin strip, so that one keeps its switch.
  ok(/body\.touch #rot-strip \{ display: none; \}/.test(HTML),
    'the spin strip is opt-in — a one-finger world drag already turns and tilts');
  ok(!/body\.touch #zoom-in, body\.touch #zoom-out, body\.touch #rot-strip \{ display: none; \}/.test(HTML),
    '…and the zoom pair is no longer hidden with it: there must be a single-pointer way to zoom');
  ok(/body\.touch\.camrail #rot-strip \{ display: flex; \}/.test(HTML),
    '…the strip is behind a class, not deleted: a player who prefers buttons can have it back');
  // THE RAIL IS A ROW, and that is what makes the visible pair affordable at all: two 44px buttons
  // side by side cost 50px of height instead of 100, and hud.js's touchRightCeiling measures the
  // thumb column's ceiling off THIS box. As a 252px column it sat on 🎯/🛡️/⚔️ at four swept sizes.
  // …the rail's OWN rule, not `body.tiny-vp #zoom-btns` (which also ends in "#zoom-btns {").
  const railRule = /\n\s*#zoom-btns \{([^}]*)\}/.exec(HTML)?.[1] ?? '';
  ok(/flex-wrap: wrap/.test(railRule) && /justify-content: flex-end/.test(railRule),
    'the camera rail wraps and is right-aligned, so the pair fills line one and the modes go under it');
  const railW = Number(/width:\s*(\d+)px/.exec(railRule)?.[1]);
  ok(railW === 94, `…in a ${railW}px column, which is exactly 44 + 6 + 44: the width of the pair`);
  ok(/@media \(max-width: 359px\) \{\s*body\.touch #zoom-in, body\.touch #zoom-out, body\.touch\.camrail #rot-strip \{ display: none; \}/.test(HTML),
    '…standing down on a phone too narrow to hold it (at 320x568 the coach card already reaches into the rail)');
  ok(!/body\.touch #zoom-in, body\.touch #zoom-out \{ display: none; \}/.test(HTML),
    'and landscape no longer hides the pair: what collided there was the rail\'s HEIGHT, not its buttons');
  // LANDSCAPE PARKS THE ROW UNDER THE GUEST PILL. The pill is a centred 301px card at y88..163 at
  // every landscape size, so a 94px row at the rail's old y92 clipped it at 667x375 (31x75,
  // measured). The opt-in strip still needs the higher start, and keeps it.
  ok(/body\.touch #zoom-btns \{ top: 170px; right: calc\(120px \+ env\(safe-area-inset-right, 0px\)\); \}/.test(HTML),
    'the landscape rail starts below the first-session guest pill…');
  ok(/body\.touch\.camrail #zoom-btns \{ top: 92px; \}/.test(HTML),
    '…and only the taller opt-in form goes back up beside it');
  ok(/body\.touch #zoom-btns \{ width: 44px; \}/.test(HTML),
    'the narrow-phone rule shrinks the rail BOX too, so a hidden pair cannot widen its footprint');
  ok(!/body\.touch #btn-followcam \{[^}]*display: none/.test(HTML),
    '🎥 chase cam STAYS visible — it is a mode, not a gesture, and nothing else exposes it');
  ok(/getCamRail:/.test(MAIN) && /setCamRail:/.test(MAIN) && /id="set-cam-rail"/.test(UI),
    'Settings offers the two-way toggle');
  ok(/document\.body\.classList\.toggle\('camrail', camRailOn\(\)\);/.test(MAIN),
    '…and the restored preference is applied at boot, so it is in place on frame one');
  ok(/minimap\.layoutTopRight\(\)/.test(MAIN.slice(MAIN.indexOf('function setCamRail'), MAIN.indexOf('function setCamRail') + 400)),
    'toggling it re-measures the top-right stack — the rail\'s height feeds it');
  // The discoverability the buttons used to provide has to land somewhere.
  // …and the discoverability those buttons used to provide is now beat 2 of the tutorial chain
  // (see section E above): a lit right-drag glyph that stays lit until the camera moves, rather
  // than a card on an 11 s timer that a player may simply not have been looking at.
  ok(/id: 'look-drag'/.test(COACH) && /done: \{ sig: 'cam' \}/.test(COACH),
    'the coach\'s camera BEAT is what replaces them — and it waits for the action');
  // Tap floor for what remains / what can be revealed.
  const rail = /#zoom-btns \.tbtn \{[^}]*width:\s*(\d+)px;\s*height:\s*(\d+)px/.exec(HTML);
  ok(rail && +rail[1] >= 44 && +rail[2] >= 44, `the rail's buttons are ${rail?.[1]}x${rail?.[2]} — over the tap floor (was 34x34)`);
  const strip = /#zoom-btns #rot-strip \.tbtn \{[^}]*width:\s*(\d+)px;\s*height:\s*(\d+)px/.exec(HTML);
  ok(strip && +strip[2] >= 44, `the strip's arrows are ${strip?.[1]}x${strip?.[2]} — 44 tall (was 30x30)`);
}

// ===========================================================================
// H · THE LANDSCAPE OVERLAP — one signal, and a column that knows its ceiling
//
// Found in verification, not here: rotate a logged-in touch session to 812x375 and 🛡️/🎯
// rendered ON TOP OF the minimap while ⚔️ landed on 🎥. Two defects, stacked.
//
// (1) THE GATE. Every other part of the touch HUD keys off `body.touch` — the LAST INPUT
//     DEVICE USED. The landscape arrangement alone keyed off `pointer: coarse` — the PRIMARY
//     POINTER. Different questions. When they disagree (a touch laptop used by touch in a
//     short window; the Browser pane at >=768px, whose touch emulation is width-gated) the
//     touch HUD renders but the landscape ARRANGEMENT does not, so portrait's
//     bottom:78/162/226/290 run against a ~375px-tall viewport.
// (2) THE CLIMB. The right column stacks upward and did not know the minimap existed, so a
//     gap in (1) produced an overlap rather than a squeeze. "The gate matches" is not a
//     property worth depending on; the column now measures what is actually in its way.
// ===========================================================================
console.log('\nMOBILE PARITY H — the landscape arrangement is gated on ONE signal');
{
  const cssCond = '(orientation: landscape) and (max-height: 500px)';
  ok(HTML.includes(`@media ${cssCond} {`), 'the landscape block is gated on geometry alone');
  ok(!/@media \(pointer: coarse\) and \(orientation: landscape\)/.test(HTML),
    '…and no longer on `pointer: coarse`, which answers a different question than body.touch and desynced from it');

  // The JS mirror must be the SAME STRING. This assertion replaces the old "kept in sync by
  // hand" comment — hand-sync is precisely what failed.
  const jsQ = /const LANDSCAPE_PHONE_QUERY = '([^']+)';/.exec(HUD);
  ok(!!jsQ, 'hud.js names its query in one constant');
  ok(jsQ && jsQ[1] === cssCond, `…byte-identical to the CSS condition (js: "${jsQ?.[1]}")`);
  ok(/window\.matchMedia\(LANDSCAPE_PHONE_QUERY\)/.test(HUD), '…and matchMedia reads that constant, not a second literal');

  // Dropping `pointer: coarse` means the SELECTOR has to carry the touch test now, or a
  // desktop browser resized to a short landscape window would inherit the phone arrangement.
  const start = HTML.indexOf(`@media ${cssCond} {`);
  let depth = 0;
  let j = HTML.indexOf('{', start);
  for (;; j++) { if (HTML[j] === '{') depth++; else if (HTML[j] === '}') depth--; if (depth === 0) break; }
  const block = HTML.slice(start, j + 1).replace(/\/\*[\s\S]*?\*\//g, '');
  // Strip any closing brace a preceding multi-line rule left in front of the selector, then
  // split comma lists: EVERY selector in a list needs the scope, not just the first. (The
  // first pass at this fix only prefixed the first, which is exactly what this catches.)
  const rules = [...block.matchAll(/\n\s{6}([^\s@{][^{]*)\{/g)]
    .map((m) => m[1].replace(/^[\s}]+/, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  ok(rules.length > 15, `the block still carries its rules (${rules.length})`);
  for (const rule of rules) {
    for (const sel of rule.split(',').map((x) => x.trim())) {
      ok(/^body\.touch\b/.test(sel), `body.touch-scoped, so a desktop never inherits it — "${sel}"`);
    }
  }
}

console.log('\nMOBILE PARITY H — the right column knows its ceiling');
{
  ok(/function touchRightCeiling\(\)/.test(HUD), 'the column measures a ceiling');
  const ceil = HUD.slice(HUD.indexOf('function touchRightCeiling()'));
  ok(/HUD_SURFACES\.topRight\.map\(rect\)/.test(ceil),
    '…from the registry\'s top-right role — the minimap, and the camera rail under it when opted in');
  ok(/lowest = Math\.max\(lowest, b\.bottom\)/.test(ceil), '…measured, not a hardcoded offset');
  ok(/return lowest \? window\.innerHeight - lowest - TOUCH_RIGHT_GAP : Infinity;/.test(ceil),
    '…expressed from the viewport bottom (the stack\'s own coordinate), and absent pre-join');

  const lay = HUD.slice(HUD.indexOf('export function layoutTouchRight'), HUD.indexOf('// THE CEILING'));
  ok(/const ceiling = touchRightCeiling\(\);/.test(lay), 'layoutTouchRight reads it');
  ok(/y \+ node\.offsetHeight > ceiling && y > yStart && wrapFits\(/.test(lay),
    '…and WRAPS into a second inboard column rather than climbing into the minimap');
  ok(/function wrapFits\(/.test(HUD) && /left >= cluster\.right \+ TOUCH_RIGHT_GAP/.test(HUD),
    '…only into room that EXISTS — the inboard column must clear the centred hotbar cluster too');
  ok(/const baseRight = Math\.max\(0, Math\.round\(window\.innerWidth - r\.right\)\)/.test(lay),
    'the wrapped column inherits the anchor\'s measured right inset, so the safe area is not re-derived');
  ok(/else node\.style\.removeProperty\('right'\);/.test(lay),
    '…and column 0 hands `right` back to the stylesheet, where the env() inset lives');
  ok(/el\(id\)\?\.style\.removeProperty\('right'\);/.test(lay),
    'the landscape handoff clears the inline `right` too — a wrap written in portrait must not survive a rotate');

  // The wrap arithmetic, executed. Reproduces layoutTouchRight's loop against the real 812x375
  // geometry so the numbers are checked, not just the source shape.
  const step = (ceiling, members, anchor = { h: 76, w: 76 }, vh = 375, anchorTop = 375 - 78 - 76) => {
    const yStart = vh - anchorTop + 8;
    let y = yStart; let col = 0; const out = [];
    for (const h of members) {
      if (y + h > ceiling && y > yStart) { col += 1; y = yStart; }
      out.push({ col, bottom: y });
      y += h + 8;
    }
    return out;
  };
  // A 375-tall viewport whose minimap bottom sits at y225 ⇒ ceiling = 375-225-8 = 142.
  const placed = step(142, [56, 56, 32]); // lock, block, pill (dash locked)
  ok(placed[0].col === 0, 'first member stays in the outer column');
  ok(placed.some((p) => p.col > 0), '…and the one that would cross the ceiling wraps inboard instead of overlapping the minimap');
  ok(placed.every((p) => p.bottom + 56 <= 375), 'nothing is placed off the top of the viewport');
  // A normal portrait phone: ceiling is far away, so nothing wraps and the layout is untouched.
  ok(step(600, [56, 56, 32], { h: 76, w: 76 }, 812, 812 - 78 - 76).every((p) => p.col === 0),
    'on a portrait phone the ceiling is never reached — not one pixel moves');
}

// ===========================================================================
// I · THE ZOOM BAND
//
// Owner: "there's a hard limit to how far we can zoom in. I think I want to be able to zoom
// in closer to see my squirrel." The bound was the bare literal 2.4 written out at THREE
// clamp sites, with a fourth expression — the chase multiply — composing on top of them and
// bounded by nothing at all.
// ===========================================================================
console.log('\nMOBILE PARITY I — the zoom band is one named pair, and it reaches closer');
{
  const num = (name) => Number(new RegExp(`const ${name} = ([\\d.]+);`).exec(MAIN)?.[1]);
  const zMax = num('ZOOM_MAX');
  const zMin = num('ZOOM_MIN');
  ok(zMin === 0.5, `the FAR bound is unchanged at ${zMin} — nothing in the ask was about zooming out`);
  ok(zMax >= 4.8, `the CLOSE bound reaches ${zMax} — at least 2x the old 2.4 ceiling`);

  // The framing arithmetic, EXECUTED against the shipped rig rather than asserted in a comment.
  const VIEW_SIZE = 13; const PITCH_DEFAULT = Math.asin(28 / 44); const BODY = 1.4;
  const frac = (z) => (BODY * Math.cos(PITCH_DEFAULT)) / ((2 * VIEW_SIZE) / z);
  ok(Math.abs(frac(2.4) - 0.0997) < 0.002, `at the OLD ceiling the squirrel was ${(frac(2.4) * 100).toFixed(0)}% of frame height`);
  ok(frac(zMax) >= 0.19, `at the new one it is ${(frac(zMax) * 100).toFixed(0)}% — about a quarter, and 2.1x the old`);
  // …and why it is not the ~8.0 a literal "third" would need: a portrait phone would be
  // looking through barely one tile (height-anchored frustum, so width = frame x aspect).
  const tilesAcross = (((2 * VIEW_SIZE) / zMax) * (390 / 844)) / 2;
  ok(tilesAcross >= 1.0, `a portrait phone still sees ${tilesAcross.toFixed(1)} tiles across at max zoom`);

  // ONE pair of bounds. Three clamp sites carried the literals independently, which is exactly
  // how a pinch and a wheel end up reaching different ceilings.
  const sites = [...MAIN.matchAll(/MathUtils\.clamp\(camZoomBase[^;]*;/g)].map((m) => m[0]);
  ok(sites.length === 3, `all three clamp sites found (${sites.length}: wheel, pinch/buttons, editor-exit)`);
  for (const s of sites) {
    ok(/ZOOM_MIN/.test(s) && /ZOOM_MAX/.test(s), `…reads the named bounds, not a literal — "${s.slice(0, 58)}…"`);
  }
  // WHEEL AND PINCH MUST REACH THE SAME CEILING. They are different maths — the wheel is
  // additive (-deltaY x 0.0012), pinch is a ratio (d/prevD) — so only a shared clamp makes
  // them agree. Executed: drive both to saturation, check they land on the same number.
  const clamp = (v) => Math.min(Math.max(v, zMin), zMax);
  let byWheel = 2.0; for (let i = 0; i < 500; i++) byWheel = clamp(byWheel - (-500) * 0.0012);
  let byPinch = 2.0; for (let i = 0; i < 500; i++) byPinch = clamp(byPinch * 1.05);
  ok(byWheel === zMax && byPinch === zMax, `wheel and pinch both saturate at exactly ${zMax} (${byWheel} / ${byPinch})`);
  let out = 2.0; for (let i = 0; i < 500; i++) out = clamp(out * (1 / 1.05));
  ok(out === zMin, `…and both bottom out at the unchanged ${zMin}`);

  // The chase multiply had NO ceiling: base-at-max x 1.30 went past whatever the manual limit
  // was. Bounded at the same ZOOM_MAX now — and the shipped tuned view must be unaffected.
  // …and the pitch coupling (plan 1B) composes into the SAME expression rather than adding a
  // second writer — the invariant the whole block exists to protect.
  ok(/const wantZoom = Math\.min\(\s*camZoomBase\s*\*\s*\(editor\.active \? 1 : camassist\.pitchZoom\(camPitch\)\)\s*\*\s*\(1 \+ \(CHASE_ZOOM_MULT - 1\) \* chaseBlend\)\s*\*\s*\(1 - BOSS_BACK \* bossRoom\(dt\)\)\s*\*\s*\(editor\.active \? 1 : villageRoom\(dt\)\),/.test(MAIN),   // (a boss fight only ever pulls it back)
    'the composed chase + pitch zoom is clamped, and there is still only ONE wantZoom');
  { const back = +(MAIN.match(/const BOSS_BACK = ([\d.]+)/) || [])[1]; ok(back > 0 && back < 0.5, `the step back in a boss fight is a small one (${back})`); }
  ok((MAIN.match(/const wantZoom =/g) || []).length === 1, '…literally one: no second zoom writer appeared');
  ok(/editor\.active \? EDIT_ZOOM_MAX : ZOOM_MAX,/.test(MAIN), '…to the same ZOOM_MAX the wheel and pinch stop at');
  ok(2.0 * 1.30 < zMax, 'the tuned chase view (2.0 x 1.30 = 2.6) is still inside the ceiling — nothing that shipped moves');
  ok(Math.min(zMax * 1.30, zMax) === zMax, '…and base-at-max plus chase can no longer exceed it');

  // The coupling itself, EXECUTED. Pitching down in ortho stretches the FLOOR rather than adding
  // depth (plan §1.2) — 20.4 -> 30.6 world units of ground between the default and the floor — so
  // without the coupling a tilt-down doubles the background instead of framing the subject. (It is
  // NOT that the squirrel shrinks: h*cos(p) grows as p falls. See camassist's header.)
  ok(cam.pitchZoom(cam.PITCH_DEFAULT) === 1,
    'at the designed angle the coupling is exactly 1 — a player who never tilts sees no change');
  ok(cam.pitchZoom(cam.PITCH_MAX) === 1,
    '…and tilting UP past the default never zooms out (the term is one-sided)');
  ok(Math.abs(cam.pitchZoom(cam.PITCH_MIN) - (1 + cam.PITCH_ZOOM_GAIN)) < 1e-9,
    `at the floor it reaches the full ${1 + cam.PITCH_ZOOM_GAIN}x`);
  {
    const mid = (cam.PITCH_DEFAULT + cam.PITCH_MIN) / 2;
    ok(Math.abs(cam.pitchZoom(mid) - (1 + cam.PITCH_ZOOM_GAIN / 2)) < 1e-9,
      '…rising linearly in between, so a held tilt key never reads as laggy');
  }
  ok(cam.pitchZoom(0.06) === 1 + cam.PITCH_ZOOM_GAIN,
    'an EDITOR-band pitch below the floor is clamped, not extrapolated into a runaway zoom');
  ok(2.0 * cam.pitchZoom(cam.PITCH_MIN) * 1.30 < zMax,
    'the worst composition (resting zoom x full tilt x chase = 3.38) is still inside the ceiling');

  // Band fade is a BINARY at zoom > 1.3, saturated far below either ceiling — the one
  // downstream reader of camera.zoom that could have been a problem.
  const WORLD = read('public/js/world.js');
  ok(/const zoomedIn = camZoom > 1\.3;/.test(WORLD), 'band fade keys off a fixed 1.3 threshold…');
  ok(1.3 < 2.4 && 1.3 < zMax, '…which BOTH ceilings are already past, so raising the max cannot change it');
}

// ===========================================================================
// D2 · THE PHONE HOTBAR ROW IS UNCHANGED — the block slot is desktop-only
//
// Block joined the panel strip on slot 2 this wave, and that slot is the ONE panel element that is
// not on every platform. It is a deliberate exception to W11-E1's "the panel says the same sentence
// everywhere", measured on the real client at 320x568 (this file's own "small phone portrait"):
// a fifth 46px slot makes the touch row 264px, the band it shares with ⚔️ offers only `vw - 94 - gap`
// px to the left of that button, layoutCentreBars may shift the row only until its left edge hits 0
// — so below ~358px the row sits ON the attack button, and #hotbar's z-index 16 beats .tbtn's 15,
// which means the slot WINS the tap. A thumb reaching for attack would eat a berry.
//
// This section is the guard on that decision, in both directions: the phone row keeps exactly the
// four slots it has today, AND the reasoning stays attached to the rule that implements it.
// ===========================================================================
console.log('\nMOBILE PARITY D2 — the phone hotbar row is unchanged by the block slot');
{
  ok(/body\.touch #hotbar \.block-slot \{ display: none; \}/.test(HTML),
    'the block slot is display:none under body.touch, so it takes no room in the flex row at any width');
  const rule = HTML.slice(HTML.indexOf('/* THE BLOCK SLOT IS DESKTOP-ONLY'), HTML.indexOf('body.touch #hotbar .block-slot {'));
  ok(rule.length > 400 && /320x568/.test(rule) && /358/.test(rule),
    '…and the rule carries the measurement that forced it, so the next person does not "fix" it away');
  ok(/z-index 16/.test(rule) && /44px tap floor/.test(rule),
    '…including why no arrangement rescues it: the slot would win the hit test, and five 44px targets do not fit');
  ok(/`2` still holds to block/.test(rule),
    '…and records that only the SLOT is hidden: the key still blocks wherever a keyboard exists, tablets included');

  // THE ARITHMETIC, executed rather than asserted in prose.
  const HUD_GAP = Number(/export const HUD_GAP = (\d+);/.exec(read('public/js/hudlayout.js'))?.[1]);
  ok(HUD_GAP === 8, `the shared HUD gap is ${HUD_GAP}px`);
  const slot = 46; const gap = 6; const touchPad = 4; const border = 2;
  const rowW = (n) => n * slot + (n - 1) * gap + 2 * touchPad + border;
  ok(rowW(4) === 212, `the phone row is ${rowW(4)}px — the width §J and the portrait cases model`);
  ok(rowW(5) === 264, `…and a fifth slot would make it ${rowW(5)}px`);
  // ⚔️ #btn-attack is 76px at right:18, and the bar may travel only until its left edge hits 0.
  const roomLeftOfAttack = (vw) => vw - 18 - 76 - HUD_GAP;
  for (const vw of [320, 344]) {
    ok(rowW(4) <= roomLeftOfAttack(vw), `${vw}px portrait: today's row (${rowW(4)}px) clears ⚔️ inside ${roomLeftOfAttack(vw)}px of room`);
    ok(rowW(5) > roomLeftOfAttack(vw), `…and a five-slot row (${rowW(5)}px) would not — which is why the slot is desktop-only`);
  }
  ok(rowW(5) <= roomLeftOfAttack(375), 'above ~358px a five-slot row WOULD have fitted — the cut is a measurement, not a blanket ban');
  ok(5 * 44 > roomLeftOfAttack(320), 'and nothing inside the 44px HIG floor rescues 320: five bare tap targets (220px) already exceed the room');

  // The touch row's other pins are untouched by this wave — if any of these moved, the "unchanged"
  // claim above would be false even with the slot hidden.
  ok(/body\.touch #hotbar, body\.touch #ability-bar \{ z-index: 16; padding: 7px 4px; \}/.test(HTML),
    'the touch row still trades side padding the way it did (7px 4px)');
  ok(/body\.touch #hotbar \{ bottom: 96px; \}/.test(HTML), '…and still gets the portrait-phone lift off the thumb cluster');
  ok(/\.hotslot \{ width: 46px; height: 46px;/.test(HTML), '…with 46px slots, still past the 44px tap floor');
}

// ===========================================================================
// J · SMART COLLAPSE — nothing overlaps, at any size
//
// Owner, from a screenshot in the embedded in-app panel (~600x250): the chat log printed over
// the hotbar, the consumable row and the emote button. Chat is authored bottom-LEFT at a fixed
// width and the cluster bottom-CENTRE, so they miss by ~170px at 1280 and overlap by ~170px at
// 600. The requirement holds at ANY size — which means the invariant has to be a test, not a
// screenshot. hudlayout.js is pure geometry precisely so this sweep runs in CI.
// ===========================================================================
console.log('\nMOBILE PARITY J — the collapse ladder, swept across viewport sizes');
{
  // The real cluster geometry: a 4x46 hotbar + gaps + padding, centred, the ability row above
  // it, and (desktop only) the emote button off its right shoulder.
  // TWO row widths since the block slot: the phone row is unchanged at 4 slots / 212px (see D2 —
  // the slot is display:none under body.touch), while a desktop row carries five, 270px.
  const HOTBAR_W = 212; const HOTBAR_W_DESKTOP = 270; const HOTBAR_H = 62; const ABILITY_H = 56; const EMOTE_W = 46;
  const clusterFor = (vw, vh, touch) => {
    const rowW = touch ? HOTBAR_W : HOTBAR_W_DESKTOP;
    const left = Math.round(vw / 2 - rowW / 2);
    return {
      left,
      right: left + rowW + (touch ? 0 : EMOTE_W + 24),
      top: vh - (touch ? 8 : 14) - HOTBAR_H - ABILITY_H,
      bottom: vh - (touch ? 8 : 14),
    };
  };

  // The grid the requirement implies: phones, the ugly embedded panels from the owner's
  // screenshot, landscape phones, and a normal desktop.
  const GRID = [
    [320, 568, 'small phone portrait'], [375, 812, 'phone portrait'],
    [500, 280, 'embedded panel, tiny'], [600, 250, "owner's screenshot"],
    [600, 400, 'embedded panel'], [667, 375, 'landscape phone, narrow'],
    [812, 375, 'landscape phone'], [932, 430, 'landscape phone, wide'],
    [1280, 800, 'desktop'],
  ];

  const engaged = [];
  for (const [vw, vh, label] of GRID) {
    const touch = vw < 768;
    const cluster = clusterFor(vw, vh, touch);
    const chatLeft = touch ? 10 : 14;
    const cssBottom = touch ? 6 : 14;
    const logH = 70; const inputRowH = 50;
    const d = chatBand({
      vw, vh, chatLeft, cssBottom, prefW: touch ? 200 : 350,
      logH, inputRowH, cluster, topLimit: 160, // stats + tracker, measured on the live HUD
    });
    const height = (d.showLog ? logH : 0) + inputRowH;
    const chatRect = {
      left: chatLeft, right: chatLeft + d.width, top: vh - d.bottom - height, bottom: vh - d.bottom,
    };

    // THE INVARIANT.
    ok(!intersects(chatRect, cluster),
      `${vw}x${vh} ${label}: chat never touches the cluster (mode "${d.mode}", w=${Math.round(d.width)})`);
    ok(chatRect.left >= 0 && chatRect.right <= vw && chatRect.top >= 0 && chatRect.bottom <= vh,
      `${vw}x${vh}: …and stays inside the viewport`);
    // Readable, or honestly collapsed. Never a 90px word-ladder.
    ok(d.width >= CHAT_MIN_W || !d.showLog,
      `${vw}x${vh}: the log is either >= ${CHAT_MIN_W}px or hidden outright (w=${Math.round(d.width)}, log=${d.showLog})`);
    // The toast is lowest priority and yields to both.
    const tb = toastBottom({ vh, cluster, chatRect });
    const tipRect = { left: vw / 2 - 170, right: vw / 2 + 170, top: vh - tb - 52, bottom: vh - tb };
    ok(!intersects(tipRect, cluster), `${vw}x${vh}: the toast clears the cluster`);
    ok(!intersects(tipRect, chatRect), `${vw}x${vh}: …and clears chat, wherever chat ended up`);
    if (d.mode !== 'wide') engaged.push(`${vw}x${vh}=${d.mode}`);
  }
  console.log(`    (collapse engaged: ${engaged.join(' ') || 'nowhere — every size fit wide'})`);

  // Each rung must be REACHABLE, or the fallbacks are decoration.
  const modes = GRID.map(([vw, vh]) => {
    const touch = vw < 768;
    return chatBand({
      vw, vh, chatLeft: touch ? 10 : 14, cssBottom: touch ? 6 : 14, prefW: touch ? 200 : 350,
      logH: 70, inputRowH: 50, cluster: clusterFor(vw, vh, touch), topLimit: 160,
    }).mode;
  });
  ok(modes.includes('wide'), 'a roomy viewport still gets the full-width log — no collapse tax on desktop');
  ok(new Set(modes).size >= 2, `more than one rung is exercised by the grid (${[...new Set(modes)].join(', ')})`);

  // The owner's priority order — hotbar > chat > toast — as invariants rather than prose.
  ok(!/'hotbar'\)\.style\.(left|bottom|width)/.test(HUD), 'nothing repositions the hotbar to make room — the cluster never yields');
  const band = HUD.slice(HUD.indexOf('export function layoutBottomBand'), HUD.indexOf('export function applyViewportTier'));
  ok(/log\.style\.display = d\.showLog/.test(band) && !/chat-input'\)\.style\.display/.test(band),
    'the LOG is what gets dropped, never the input — an input you cannot see is a trap');
  ok(/for \(const p of \['width', 'bottom'\]\) chat\.style\.removeProperty\(p\)/.test(band),
    'the pass hands its own output back before re-measuring, so repeated resizes cannot compound');
  ok(/LANDSCAPE_PHONE_MQ\?\.matches/.test(band),
    '…and stands aside in landscape, where chat lives in the top strip and the stylesheet owns it');
  ok(/new ResizeObserver\(\(\) => layoutBottomBand\(\)\)/.test(HUD),
    'the cluster is observed, so an ability-row reveal or hotbar re-render re-derives chat with no resize');
}

// ===========================================================================
// K · THE OBSTACLE REGISTRY, and one ruler
//
// Two closing defects from the size sweep, both of the same family as everything else in this
// lane: duplicated knowledge, and mixed units.
//
// (1) Each layout pass carried its OWN inline list of element ids — four hand-maintained copies
//     of "what is on screen". A new resting surface would be added to whichever list the author
//     was looking at and stay invisible to the other three.
// (2) layoutTouchLeft advanced the column on `offsetTop + offsetHeight` while every other pass,
//     and the sweep that judges them, reads getBoundingClientRect(). On a 320px phone the stats
//     panel is 139 one way and 144 the other, so an 8px gap was really 3px — and one UI-scale
//     notch from being the 52x3 overlap the sweep reported.
// ===========================================================================
console.log('\nMOBILE PARITY K — one registry, one ruler');
{
  for (const [role, ids] of Object.entries(HUD_SURFACES)) {
    ok(Array.isArray(ids) && ids.length > 0, `the registry declares a non-empty "${role}" role (${ids.length} surfaces)`);
  }
  ok(ALL_SURFACES.length >= 14, `every resting surface is registered exactly once (${ALL_SURFACES.length} de-duplicated)`);
  ok(new Set(ALL_SURFACES).size === ALL_SURFACES.length, '…with no duplicates across roles');

  // THE PASSES READ FROM IT. Each of these was an inline literal; if one comes back, the
  // registry is decorative and the next surface added will be half-wired again.
  for (const [what, re] of [
    ['the bottom band', /const BOTTOM_BAND = HUD_SURFACES\.bottomCentre/],
    ['the bar nudge (thumb side)', /HUD_SURFACES\.thumbCluster\.map\(rect\)/],
    ['the bar nudge (what it moves)', /for \(const id of HUD_SURFACES\.centredBars\)/],
    ['the bar nudge (panel side)', /const leftObstacle = HUD_SURFACES\.upperLeft\.map\(rect\)/],
    ['the lift guard', /const upperLeft = unionRect\(HUD_SURFACES\.upperLeft\.map\(rect\)\)/],
    ['the lift ceiling', /const overhead = HUD_SURFACES\.lowerCentre\.map\(rect\)/],
    ['the wrap check', /const cluster = unionRect\(HUD_SURFACES\.bottomCentre\.map\(rect\)\)/],
    ['the column ceiling', /for \(const b of HUD_SURFACES\.topRight\.map\(rect\)\)/],
    ['the camera-rail floor', /const order = HUD_SURFACES\.topRight;/],
  ]) ok(re.test(HUD), `${what} consults the registry`);
  // …and the rail's floor is only what the registry lists ABOVE it. #guest-chip is listed after
  // the rail because it parks under it; counting it as a floor made the rail drop under the chip
  // and the chip drop under the rail, forever (phone HUD pass, measured: y2038 then y3838).
  ok(/order\.slice\(0, order\.indexOf\('zoom-btns'\)\)/.test(HUD),
    'the camera-rail floor reads only the members above it, so the rail and the guest chip cannot chase each other');
  {
    const tr = HUD_SURFACES.topRight;
    ok(tr.indexOf('guest-chip') > tr.indexOf('zoom-btns'), '…and the registry lists the chip under the rail, the order both passes park them in');
  }
  // …and no pass still carries a hand-rolled copy of a cluster it should be asking about.
  const HUD_CODE = codeOnly(HUD);
  ok(!/\['hotbar', 'ability-bar'/.test(HUD_CODE), 'no inline hotbar/ability-bar list survives in hud.js');
  ok(!/\['minimap', 'zoom-btns'\]/.test(HUD_CODE), 'no inline minimap/rail list survives either');
  ok(!/\['btn-attack', 'btn-jump', 'btn-lock', 'btn-block', 'btn-dash'\]/.test(HUD_CODE),
    '…nor a second copy of the thumb cluster');

  // ONE-LINE REGISTRATION MUST NOT BE HALF-WIRED: the live sweep has to watch everything the
  // passes avoid, or a newly-registered surface would be dodged but never checked.
  const SWEEP = read('scripts/hud-overlap-sweep.js');
  const watched = /const RESTING = \[([\s\S]*?)\];/.exec(SWEEP)?.[1] ?? '';
  ok(watched.length > 0, 'the live sweep declares its watch list');
  for (const id of ALL_SURFACES) {
    ok(watched.includes(`'${id}'`), `the live sweep watches registered surface "${id}"`);
  }

  // SIZES BEFORE MEASUREMENTS. applyViewportTier changes the stats panel's WIDTH, so any pass
  // that measures before the tier settles reads a stale box. Arriving at 600x400 from 600x250
  // did exactly that — the landscape strip was parked off the compacted 148px panel and then
  // the panel grew back to 196. Resize listeners fire in registration order; depending on that
  // is how this class of bug survives, so each measuring pass re-asserts the tier itself.
  for (const fn of ['layoutTouchLeft', 'layoutCentreBars', 'layoutBottomBand', 'layoutTopBand']) {
    const body = HUD.slice(HUD.indexOf(`export function ${fn}(`));
    const head = codeOnly(body.slice(0, body.indexOf('\n}')));
    ok(/applyViewportTier\(\);/.test(head.split('\n').slice(0, 12).join('\n')),
      `${fn} asserts the viewport tier before it measures anything`);
  }

  // ONE RULER. The column that positions the ☰ handle must measure the same way the sweep does.
  const left = codeOnly(HUD.slice(HUD.indexOf('export function layoutTouchLeft'), HUD.indexOf('export function layoutTouchRight')));
  ok(!/offsetTop/.test(left), 'layoutTouchLeft no longer mixes offsetTop into a rect-measured column');
  ok(!/\.offsetHeight/.test(left), '…nor offsetHeight, which rounds away the fraction the sweep can see');
  ok(/panel\.getBoundingClientRect\(\)/.test(left) && /Math\.round\(panelBox\.bottom\) \+ TOUCH_MENU_GAP/.test(left),
    '…it advances off the measured bottom edge instead');
  for (const who of ['partyBox', 'trackerBox', 'handleBox']) {
    ok(new RegExp(`${who}\\.height`).test(left), `…and every member of the column is measured the same way (${who})`);
  }
}

// ===========================================================================
// L · THE FOUR FOLLOW-UPS the parity lane shipped WITHOUT
//
// Each of these was written down in a shipped report as "known, deferred". A deferral that is
// only prose decays into a defect nobody remembers choosing, so each one lands here with the
// same standard the rest of the file holds: arithmetic is EXECUTED, wiring is a named contract.
//
//   L1 name-tag scale   — world-scaled sprites ballooned 2.5x at the new zoom ceiling.
//   L2 MIN_ASPECT       — a portrait phone looked through a 3-tile slot (plan §3.1).
//   L3 whisper          — net.sendWhisper() shipped with no caller, on either platform.
//   L4 editor drag      — one touch drag fed the camera AND editor.onMove (plan §3.2 fix #11).
// ===========================================================================
console.log('\nMOBILE PARITY L1 — name tags hold a screen size, not a world size');
{
  const PLAY_ZOOM = Number(/const PLAY_ZOOM = ([\d.]+);/.exec(MAIN)?.[1]);
  ok(PLAY_ZOOM === 2.0, `the resting zoom is still ${PLAY_ZOOM} — the framing the plates were authored at`);

  // THE DEFECT, measured: a world-scaled sprite in an ortho frame grows exactly as fast as the
  // frame shrinks, so the 2.4 -> 5.0 ceiling made the plate 2.5x its authored size.
  ok(Math.abs(5.0 / PLAY_ZOOM - 2.5) < 1e-9,
    'at the 5.0 ceiling an unscaled plate drew 2.5x its authored size — the regression this cancels');

  // ABOVE the resting zoom the factor cancels the frame exactly: authored_size x factor / frame
  // is constant, so the on-screen size is flat. Checked as a RATIO across the whole band rather
  // than as a table of factors, because "constant on screen" is the actual property.
  const onScreen = (z) => cam.tagScale(z, PLAY_ZOOM) * z; // sprite_world x zoom ∝ screen size
  for (const z of [2.0, 2.4, 3.0, 4.0, 5.0]) {
    ok(Math.abs(onScreen(z) - onScreen(PLAY_ZOOM)) < 1e-9,
      `at zoom ${z} the plate is the same size on screen as at the resting zoom`);
  }
  // BELOW it, nothing happens — deliberately. Running the same inverse downward would inflate
  // every plate as you zoom out, which is a worse frame than a small one.
  for (const z of [0.5, 1.0, 1.9]) ok(cam.tagScale(z, PLAY_ZOOM) === 1, `zoomed out to ${z} the plate is untouched (factor 1)`);
  ok(cam.tagScale(2.0, PLAY_ZOOM) === 1, '…and the resting zoom itself is the boundary, unscaled');

  // The floor, and the fact that it binds ONLY in the editor's band.
  ok(cam.tagScale(5.0, PLAY_ZOOM) === 0.4 && 0.4 > cam.TAG_SCALE_MIN,
    `the floor never bites inside the gameplay band (0.40 at the 5.0 ceiling vs a ${cam.TAG_SCALE_MIN} floor)`);
  ok(cam.tagScale(10, PLAY_ZOOM) === cam.TAG_SCALE_MIN,
    "…and does bite at the editor's zoom 10, so a plate can never scale to nothing");
  ok(cam.tagScale(1e6, PLAY_ZOOM) === cam.TAG_SCALE_MIN, '…at any zoom past it');

  const VIEW_SIZE = 13;
  const frameW = (vw, vh, zoom = PLAY_ZOOM) => (2 * cam.frustumHalf(vw, vh, VIEW_SIZE).halfW) / zoom;
  const plateFrac = (vw, vh, zoom = PLAY_ZOOM) => (cam.TAG_REF_WIDTH * cam.tagScaleFor(zoom, PLAY_ZOOM, frameW(vw, vh, zoom))) / frameW(vw, vh, zoom);
  // Reproduce the defect against the SHIPPED pre-MIN_ASPECT frustum, so the cap is shown doing
  // something rather than asserted into a world where it happens to be inert.
  const preFixPortraitFrame = (2 * VIEW_SIZE * (375 / 812)) / PLAY_ZOOM;
  ok(Math.abs((cam.TAG_REF_WIDTH / preFixPortraitFrame) - 0.43) < 0.02,
    `an unscaled plate really was ${((cam.TAG_REF_WIDTH / preFixPortraitFrame) * 100).toFixed(0)}% of a portrait screen's width — the screenshot`);
  ok(cam.tagFrameFit(preFixPortraitFrame) < 0.5,
    '…and the width cap alone would have halved it, with no help from the zoom term');
  ok(cam.TAG_MAX_FRAC === 0.20, "the cap is the owner's stated target: a plate ≲ 20% of screen width");
  for (const [vw, vh, what] of [[375, 812, 'phone portrait'], [320, 568, 'small phone portrait'], [1920, 1080, 'desktop'], [844, 390, 'landscape phone']]) {
    ok(plateFrac(vw, vh) <= cam.TAG_MAX_FRAC + 1e-9,
      `${what}: at rest the plate is ${(plateFrac(vw, vh) * 100).toFixed(0)}% of the frame's width`);
  }
  ok(cam.tagFrameFit(frameW(375, 812)) === 1,
    '…and with MIN_ASPECT in place portrait already clears it unaided — the cap is an invariant, not a tuning');
  // TIGHTEST WINS, and the floor bounds the COMPOSED answer, not one term of it.
  ok(cam.tagScaleFor(5, PLAY_ZOOM, 1000) === cam.tagScale(5, PLAY_ZOOM), 'a wide frame leaves the zoom term in charge');
  ok(cam.tagScaleFor(PLAY_ZOOM, PLAY_ZOOM, 6) === cam.tagFrameFit(6),
    `…and a narrow frame takes over at the resting zoom (${cam.tagFrameFit(6).toFixed(2)}, where the zoom term is 1)`);
  ok(cam.tagScaleFor(50, PLAY_ZOOM, 0.5) === cam.TAG_SCALE_MIN, '…with the floor applied once, at the end');
  // DPR is deliberately NOT a term. A DPR-3 screen draws the same CSS-pixel size as a DPR-1 one;
  // it only costs more device pixels. Scaling by it would make plates SMALLER on better screens.
  ok(!/devicePixelRatio/.test(codeOnly(read('public/js/camassist.js'))),
    'the tag maths never reads devicePixelRatio — world-to-CSS-pixel size does not depend on it');

  // THE WIRING. The reference zoom is passed in from main.js rather than defaulted in camassist,
  // so there is exactly one PLAY_ZOOM in the client.
  ok(/camassist\.tagScaleFor\(camera\.zoom, PLAY_ZOOM, frameW\)/.test(MAIN),
    'main.js feeds the LIVE camera.zoom, its own PLAY_ZOOM and the live frame width');
  ok(/const frameW = \(camera\.right - camera\.left\) \/ camera\.zoom;/.test(MAIN),
    '…and the frame width is read off the LIVE frustum, so MIN_ASPECT, a rotate and a pinch all feed it');
  const ACTORS = read('public/js/actors.js');
  ok(/tag\.applyZoomScale = \(f\) => \{/.test(ACTORS), 'createNameTag exposes applyZoomScale');
  ok(/if \(tag\.zoomScale === f\) return;/.test(ACTORS),
    '…which early-returns on an unchanged factor, so running it every frame costs one comparison per plate');
  ok(/if \(!tag\.baseScale\) tag\.baseScale = \{ x: sprite\.scale\.x, y: sprite\.scale\.y \};/.test(ACTORS),
    '…and captures the base LAZILY — bosses, stations and portals overwrite sprite.scale after createNameTag returns');

  // Coverage, DERIVED: every registry that stores a createNameTag must be in main.js's walk. A new
  // tagged entity type that forgets this would simply never rescale, silently.
  const ENT = read('public/js/entities.js');
  const tagged = new Set();
  for (const m of ENT.matchAll(/createNameTag\(/g)) {
    const reg = /store\.(\w+)\.set\(/.exec(ENT.slice(m.index, m.index + 1200));
    if (reg) tagged.add(reg[1]);
  }
  ok(tagged.size >= 5, `derived the tag-bearing registries from entities.js (${[...tagged].join(', ')})`);
  const walk = /const TAG_REGISTRIES = \[([^\]]+)\]/.exec(MAIN)?.[1] || '';
  for (const reg of tagged) ok(walk.includes(`store.${reg}`), `main.js's per-frame walk covers store.${reg}`);
  ok(/store\.me\.tag\?\.applyZoomScale\(f \* \(editor\.active \? 1 : lensK\)\)/.test(MAIN), '…and your OWN plate, which lives outside every registry');
  ok(/scaleNameTags\(\);/.test(MAIN.slice(MAIN.indexOf('const wantZoom = Math.min('))),
    'the walk runs in the render loop AFTER camera.zoom is settled for the frame');
}

console.log('\nMOBILE PARITY L0 — the canvas fills the viewport, and keeps filling it');
{

  // (1) THE BOX IS CSS'S. A canvas sized only by an inline pixel width sampled once at boot has
  // no relationship to its container, so nothing can ever correct it.
  ok(/canvas#game \{[^}]*width: 100%;[^}]*height: 100%/.test(HTML),
    'the canvas is sized by CSS percentages — a box defined by its container cannot be short');
  ok(/renderer\.setSize\(w, h, false\)/.test(MAIN),
    "…and three is told NOT to write inline styles over it (setSize's third argument)");
  ok(!/renderer\.setSize\(window\.innerWidth, window\.innerHeight\)/.test(MAIN),
    'no setSize from window.innerWidth survives — that number is the VISUAL viewport on iOS');

  // (2) ONE RULER. Everything that needs a viewport measurement reads the canvas's own box.
  ok(/function viewportW\(\)/.test(MAIN) && /function viewportH\(\)/.test(MAIN), 'main.js has one measured viewport pair');
  ok(/renderer\.domElement\.clientWidth/.test(MAIN) && /document\.documentElement\?\.clientWidth/.test(MAIN),
    '…measured off the canvas box, falling back to the LAYOUT viewport — never innerWidth first');
  const code = codeOnly(MAIN);
  const strays = [...code.matchAll(/window\.innerWidth/g)].length;
  ok(/camassist\.frustumHalf\(viewportW\(\), viewportH\(\), VIEW_SIZE\)/.test(MAIN), 'the frustum reads the ruler');
  ok(/hoverNdc\.x = \(clientX \/ viewportW\(\)\) \* 2 - 1;/.test(MAIN),
    "the pick ray's NDC reads it too — a ray divided by the wrong width picks the wrong tile");
  ok(/camassist\.orbitSens\(viewportW\(\), viewportH\(\)\)/.test(MAIN), '…and so does the touch orbit sensitivity');
  ok((code.match(/window\.innerWidth/g) || []).length <= 3,
    `only the DOM-positioning helpers still read window.innerWidth directly (${strays} left: menus clamped against the visual viewport, which is correct for them)`);

  // (3) IT RE-MEASURES LATE, and on every signal — capability-based, never UA-sniffed.
  for (const [what, re] of [
    ['a ResizeObserver on the canvas itself', /viewportRo\?\.observe\(renderer\.domElement\)/],
    ['…retained, not left anonymous', /const viewportRo = typeof ResizeObserver === 'function'/],
    ['visualViewport resize', /window\.visualViewport\?\.addEventListener\('resize', onViewportChanged\)/],
    ['visualViewport scroll (the toolbar collapse)', /window\.visualViewport\?\.addEventListener\('scroll', onViewportChanged\)/],
    ['orientationchange', /addEventListener\('orientationchange'/],
    ['…and a frame AFTER the rotate, because the metrics are not readable yet when it fires', /orientationchange'[\s\S]{0,120}requestAnimationFrame\(onViewportChanged\)/],
    ['a rAF after boot', /^requestAnimationFrame\(onViewportChanged\);$/m],
    // …and the case verification found: a page that boots HIDDEN gets neither rAF nor a
    // ResizeObserver delivery, because both hang off the update-the-rendering steps. Observed
    // live — the canvas held a 1x1 buffer until a real resize arrived. Timers still fire.
    ['timer settle passes that work in a throttled tab', /for \(const ms of \[0, 350\]\) setTimeout\(onViewportChanged, ms\);/],
    ['visibilitychange, so a page that booted hidden heals when it is looked at', /visibilitychange'[\s\S]{0,60}!document\.hidden.*onViewportChanged/],
    ['readyState, because `load` may already have fired when a module evaluates', /document\.readyState === 'complete'\) onViewportChanged\(\);/],
    ['a settle pass after load', /addEventListener\('load', \(\) => \{ onViewportChanged\(\); setTimeout\(onViewportChanged, \d+\); \}\)/],
    ['the plain resize', /window\.addEventListener\('resize', onViewportChanged\)/],
  ]) ok(re.test(MAIN), `the re-measure path listens to ${what}`);
  ok(!/CriOS|iPhone|Safari|userAgent/.test(codeOnly(MAIN)),
    'nothing in the sizing path sniffs a user agent — Chrome-on-iOS reports CriOS and would fall through a Safari-shaped branch');
  // The one UA test in the client, audited: it is the install coach-mark, it EXCLUDES CriOS, and
  // its whole affordance is switched off. Pinned so a future edit cannot quietly widen it.
  const INSTALL = read('public/js/install.js');
  ok(/otherBrowser = \/CriOS\|FxiOS\|EdgiOS\|OPiOS\|Chrome\/i/.test(INSTALL),
    "the client's only UA sniff (install.js) still excludes Chrome-on-iOS explicitly");
  ok(/const INSTALL_UI_ENABLED = false;/.test(INSTALL), '…and drives nothing today');

  // (4) IDEMPOTENCE, EXECUTED. Five signals can fire for one change; the sizer must collapse them
  // or every toolbar wobble reallocates the drawing buffer.
  const sizerSrc = MAIN.slice(MAIN.indexOf('let lastSized ='), MAIN.indexOf('syncRendererSize();\n\nconst scene'));
  ok(/if \(key === lastSized\) return false;/.test(sizerSrc), 'syncRendererSize early-returns when nothing changed');
  ok(/renderer\.setPixelRatio\(dprCap\(\)\)/.test(sizerSrc), '…and re-applies the DPR cap rather than setting it once at boot');
  const run = new Function('renderer', 'document', 'window', 'Math', `
    ${sizerSrc.replace(/^let lastSized/, 'let lastSized')}
    return { syncRendererSize, viewportW: () => 0 };
  `.replace('return { syncRendererSize, viewportW: () => 0 };', 'return syncRendererSize;'));
  {
    // Stubs: a canvas whose box we control, and counters on the two renderer calls.
    const canvas = { clientWidth: 375, clientHeight: 812 };
    const calls = { size: 0, dpr: 0 };
    const stubRenderer = {
      domElement: canvas,
      setSize: () => { calls.size++; },
      setPixelRatio: () => { calls.dpr++; },
    };
    const win = { devicePixelRatio: 3 };
    // viewportW/H live outside the slice, so re-declare them over the same stubs.
    const sized = new Function('renderer', 'window', 'document', `
      function viewportW() { return Math.max(1, Math.round(renderer.domElement.clientWidth || document.documentElement?.clientWidth || window.innerWidth)); }
      function viewportH() { return Math.max(1, Math.round(renderer.domElement.clientHeight || document.documentElement?.clientHeight || window.innerHeight)); }
      const dprCap = () => Math.min(window.devicePixelRatio || 1, 2);
      ${sizerSrc}
      return syncRendererSize;
    `)(stubRenderer, win, {});
    ok(sized() === true, 'the first call sizes');
    ok(sized() === false && sized() === false, '…and three more identical signals cost nothing');
    ok(calls.size === 1 && calls.dpr === 1, `…one setSize and one setPixelRatio for four signals (${calls.size}/${calls.dpr})`);
    canvas.clientWidth = 812; canvas.clientHeight = 375; // a rotate
    ok(sized() === true && calls.size === 2, 'a real change sizes again');
    win.devicePixelRatio = 1; // dragged to a 1x display
    ok(sized() === true && calls.dpr === 3, '…and so does a DPR change, with no box change at all');
    canvas.clientWidth = 0; canvas.clientHeight = 0; // detached / pre-layout
    win.innerWidth = 1440; win.innerHeight = 900;
    ok(sized() === true, 'a zero-size box falls back to the layout viewport rather than sizing to nothing');
  }
}

console.log('\nMOBILE PARITY L2 — a portrait phone no longer looks through a 3-tile slot');
{
  const VIEW_SIZE = Number(/const VIEW_SIZE = (\d+);/.exec(MAIN)?.[1]);
  const PLAY_ZOOM = Number(/const PLAY_ZOOM = ([\d.]+);/.exec(MAIN)?.[1]);
  ok(VIEW_SIZE === 13, `the ortho half-height is still ${VIEW_SIZE}`);
  // Tiles are 2 world units, so "tiles across" = halfW / zoom.
  const tiles = (vw, vh) => cam.frustumHalf(vw, vh, VIEW_SIZE).halfW / PLAY_ZOOM;
  const tilesBefore = (vw, vh) => (VIEW_SIZE * (vw / vh)) / PLAY_ZOOM; // the shipped height-anchored frustum

  // THE FINDING, reproduced first — a green test must not be able to come from a fix that did nothing.
  ok(Math.abs(tilesBefore(390, 844) - 3.0) < 0.05,
    `the pre-fix frustum really did show ${tilesBefore(390, 844).toFixed(1)} tiles across in portrait (plan §3.1)`);
  ok(Math.abs(tilesBefore(1920, 1080) - 11.6) < 0.05, '…against 11.6 on a desktop, the same game');

  ok(tiles(375, 812) >= 6, `375x812 now sees ${tiles(375, 812).toFixed(1)} tiles across (was ${tilesBefore(375, 812).toFixed(1)})`);
  ok(tiles(320, 568) >= 6, `…and a small phone ${tiles(320, 568).toFixed(1)} (was ${tilesBefore(320, 568).toFixed(1)})`);

  // NOTHING ELSE MOVES. The floor is a floor: at or above MIN_ASPECT the frustum is byte-identical
  // to the one that shipped, so no desktop, tablet or landscape phone reframes.
  for (const [vw, vh, what] of [[1920, 1080, 'desktop'], [1280, 800, 'laptop'], [1024, 768, 'tablet'], [844, 390, 'landscape phone'], [667, 375, 'narrow landscape phone']]) {
    const f = cam.frustumHalf(vw, vh, VIEW_SIZE);
    ok(Math.abs(f.halfW - VIEW_SIZE * (vw / vh)) < 1e-9 && f.halfH === VIEW_SIZE,
      `${what} ${vw}x${vh} is untouched — aspect ${(vw / vh).toFixed(2)} is at or above the ${cam.MIN_ASPECT} floor`);
  }
  ok(cam.frustumHalf(1200, 1000, VIEW_SIZE).halfH === VIEW_SIZE, 'the boundary aspect 1.2 is itself unchanged');

  // UNIFORM, and it must stay uniform: scaling only the horizontal half would widen the field by
  // STRETCHING the world, which is a different (and wrong) fix.
  for (const [vw, vh] of [[375, 812], [320, 568], [500, 500]]) {
    const f = cam.frustumHalf(vw, vh, VIEW_SIZE);
    ok(Math.abs(f.halfW / f.halfH - vw / vh) < 1e-12,
      `${vw}x${vh}: the frustum keeps the viewport's aspect exactly — pixels stay square, nothing stretches`);
  }
  // THE PRICE, pinned rather than left implicit: ortho cannot widen without pulling back, so the
  // squirrel shrinks in portrait. If this number ever needs to move, MIN_ASPECT is the one edit.
  const body = 1.4 * Math.cos(cam.PITCH_DEFAULT);
  const frac = (halfH) => body / ((2 * halfH) / PLAY_ZOOM);
  const after = frac(cam.frustumHalf(375, 812, VIEW_SIZE).halfH);
  ok(Math.abs(frac(VIEW_SIZE) - 0.097) < 0.002, `portrait used to draw the squirrel at ${(frac(VIEW_SIZE) * 100).toFixed(1)}% of frame height`);
  ok(after > 0.025, `…and now draws it at ${(after * 100).toFixed(1)}% (~${Math.round(after * 812)}px on an 812-tall screen) — the cost of the width`);

  // ONE WRITER. The camera was built from one expression and resized from a second copy of it;
  // a floor added to one and not the other is a bug that only appears after a rotate.
  ok(/function applyFrustum\(\) \{/.test(MAIN), 'main.js has a single applyFrustum()');
  ok(/camassist\.frustumHalf\(viewportW\(\), viewportH\(\), VIEW_SIZE\)/.test(MAIN),
    '…which reads the shared pure helper, off the measured viewport');
  ok((MAIN.match(/camassist\.frustumHalf\(/g) || []).length === 1, '…exactly once — boot and resize share it');
  ok(/function onViewportChanged\(\) \{\s*\n\s*syncRendererSize\(\);\s*\n\s*applyFrustum\(\);/.test(MAIN),
    'the shared re-measure sizes the buffer and then re-derives the frustum, so a rotate INTO portrait widens the frame');
  ok(!/camera\.left = -VIEW_SIZE \* aspect/.test(MAIN), '…and the old hand-rolled resize expression is gone');

  // NO HUD COUPLING. The HUD is DOM and is measured in CSS pixels; the frustum is world units.
  // Section J already sweeps 375x812 for overlap — this asserts the two systems still cannot talk,
  // which is WHY that sweep is still valid after a frustum change.
  ok(!/frustumHalf|MIN_ASPECT|camera\.(left|right|top|bottom)/.test(HUD),
    'hud.js reads nothing from the camera frustum — the measured layout is unaffected by MIN_ASPECT');
  ok(!/frustumHalf|MIN_ASPECT/.test(read('public/js/hudlayout.js')),
    '…nor does hudlayout.js, the pure geometry section J executes');
}

console.log('\nMOBILE PARITY L2b — the tutorial card docks under the top row instead of floating');
{
  ok(/#tutorial-tip \{ position: fixed; top: 92px;/.test(HTML), 'the card is top-anchored now');
  // The four breakpoint-tuned `bottom` overrides are GONE, and they have to be: an absolutely
  // positioned box given BOTH top and bottom with height:auto resolves the pair by STRETCHING.
  ok(!/#tutorial-tip[^{\n]*\{[^}]*bottom:\s*\d+px/.test(HTML),
    'no `bottom` survives at any breakpoint — top + bottom + height:auto stretches the card');
  ok((HTML.match(/#tutorial-tip[^{\n]*\{/g) || []).length <= 3,
    'the card is down to its base rule and its ✕ — four hand-tuned per-breakpoint offsets were the bug, not the cure');

  ok(/export function layoutTutorialTip\(\)/.test(HUD), 'hud.js has a dedicated pass for it');
  const lay = HUD.slice(HUD.indexOf('export function layoutTutorialTip()'));
  ok(/tip\.style\.removeProperty\('top'\)/.test(lay), "…which hands back last pass's output before measuring — idempotence");
  ok(/HUD_SURFACES\.upperLeft, \.\.\.HUD_SURFACES\.topRight/.test(lay),
    '…and takes its obstacles from the registry, not a literal list of ids');
  ok(/window\.addEventListener\('resize', layoutTutorialTip\)/.test(HUD), 'it re-derives on resize');
  // The thing that gets SHOWN in this dock is the coach now — the tip system is retired into it
  // (hud.js's `tutorialTip` is a shim into `coach.field`). A strip that is `display:none` has no
  // box to measure, so the coach re-derives its own top on every render rather than once at boot.
  ok(/^  dock\(\);$/m.test(COACH) && /function dock\(\)/.test(COACH),
    '…and the dock runs the moment a card is SHOWN, since a hidden strip has no box to measure');
  ok(/HUD_SURFACES\.bottomCentre/.test(COACH) && /window\.innerHeight - floorTop\(own\)/.test(COACH),
    '…measuring the bottom cluster it parks above, rather than trusting an authored offset that the cluster outgrows');
  // …and only the part of that cluster ACTUALLY UNDER THE CARD. Measured on an 844x390 landscape
  // phone: the bottom-left joystick, nowhere near a centred card, pushed the card onto the
  // player's head. Same rule hud.js's layoutCentreBars states for the bar it nudges.
  ok(/r\.left < card\.right && card\.left < r\.right/.test(COACH),
    '…and only obstacles in the card\'s OWN COLUMN constrain it — a bottom-left stick is not under a centred card');
  ok(/HUD_SURFACES\.thumbCluster/.test(COACH) && /HUD_SURFACES\.thumbStick/.test(COACH),
    '…and on touch the floor is the HIGHER of the thumb column and the 140px stick, not the hotbar alone');
  ok(!/upperLeft: \[[^\]]*'coach'/.test(read('public/js/hudlayout.js')),
    'the registry no longer files the coach under upperLeft — a pass that dodged it there would be dodging a box that has moved');
  ok(/lowerCentre: \['coach'\]/.test(read('public/js/hudlayout.js')),
    '…it has a role of its own, so scripts/hud-overlap-sweep.js still measures it (§K coverage)');

  // THE DECISION, EXECUTED. tipDock is pure, so the band is measured here rather than eyeballed.
  const r = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });
  {
    // A 375x812 portrait phone: stats panel top-left, zone plate top-right, minimap under it.
    const stats = r(8, 8, 164, 96);
    const plate = r(210, 8, 367, 36);
    const minimap = r(235, 44, 367, 176);
    const card = r(18, 0, 357, 60); // centred, 340 wide — overlaps all three horizontally
    const top = tipDock({ obstacles: [stats, plate, minimap], card, maxTop: Math.round(812 * 0.34) });
    ok(top === minimap.bottom + HUD_GAP, `it docks at y=${top} — clear of the panel, the plate AND the minimap`);
    ok(top > stats.bottom && top > plate.bottom, '…below every top-row surface it overlaps');
    ok(top < 812 * 0.34, '…and still in the top third, which is what makes it a dock rather than a float');
  }
  {
    // A narrow card that fits in the gap between the panel and the plate rides level with them.
    const stats = r(8, 8, 164, 96);
    const plate = r(300, 8, 367, 36);
    ok(tipDock({ obstacles: [stats, plate], card: r(180, 0, 290, 44) }) === HUD_GAP,
      'a card that overlaps nothing horizontally stays at the top — the band is measured, not assumed');
  }
  {
    // The ceiling. A dock that slides far enough down IS the float it replaced, so it stops.
    ok(tipDock({ obstacles: [r(0, 0, 400, 700)], card: r(18, 0, 357, 60), maxTop: 276 }) === 276,
      'past the ceiling it stops descending — a bounded overlap beats an unbounded float');
  }
  // Hidden surfaces (0x0) must not push it: pre-join and in the editor the HUD is not there.
  ok(tipDock({ obstacles: [r(0, 0, 0, 400)], card: r(18, 0, 357, 60) }) === HUD_GAP,
    'a zero-size (hidden) surface is not an obstacle');
}

console.log('\nMOBILE PARITY L2c — the chat/welcome text yields to the joystick');
{
  ok(Array.isArray(HUD_SURFACES.thumbStick) && HUD_SURFACES.thumbStick.includes('joy-zone'),
    'the stick is a registered surface with its own role');
  ok(ALL_SURFACES.includes('joy-zone') && new Set(ALL_SURFACES).size === ALL_SURFACES.length,
    '…registered exactly once, in one role');
  ok(/const cluster = unionRect\(\[\.\.\.BOTTOM_BAND, \.\.\.HUD_SURFACES\.thumbStick\]\.map\(rect\)\);/.test(HUD),
    'the chat pass unions it into the obstacle it measures against');
  // …but ONLY there: the hotbar must not start being nudged for the stick, and the thumb column
  // must not think it has to clear it.
  ok(!/centredBars[\s\S]{0,120}thumbStick/.test(HUD), '…and the bar nudge still reads centredBars alone');
  ok(!/function wrapFits\([\s\S]{0,400}thumbStick/.test(HUD), '…and the thumb-column wrap check is untouched');
  const SWEEP = read('scripts/hud-overlap-sweep.js');
  ok(/'joy-zone',/.test(SWEEP), 'the live sweep watches it now');
  ok(!/#joy-zone is an invisible claim area, not a surface;/.test(SWEEP),
    '…and the comment that excused excluding it is gone — it is a 140px control, not decor');

  // EXECUTED: the ladder's answer against the real portrait geometry. A bottom-LEFT obstacle has
  // no "narrow beside it" rung available, so the correct answer is to LIFT chat above it.
  const vw = 375; const vh = 812;
  const stick = { left: 18, top: vh - 178, right: 158, bottom: vh - 38, width: 140, height: 140 };
  const hotbar = { left: 82, top: vh - 70, right: 294, bottom: vh - 8, width: 212, height: 62 };
  const geom = (cl) => {
    const d = chatBand({ vw, vh, chatLeft: 10, cssBottom: 6, prefW: 200, logH: 70, inputRowH: 50, cluster: cl, topLimit: 160 });
    const h = (d.showLog ? 70 : 0) + 50;
    return { d, rect: { left: 10, right: 10 + d.width, top: vh - d.bottom - h, bottom: vh - d.bottom } };
  };
  const fixed = geom(unionRect([hotbar, stick]));
  ok(!intersects(fixed.rect, stick), `chat clears the stick (mode "${fixed.d.mode}", bottom ${Math.round(fixed.d.bottom)})`);
  ok(!intersects(fixed.rect, hotbar), '…and still clears the hotbar');
  ok(fixed.rect.top >= 0, '…without being pushed off the top of the screen');
  // The pre-fix union (cluster WITHOUT the stick) is the shipped behaviour — it must overlap, or
  // this section is proving nothing.
  ok(intersects(geom(unionRect([hotbar])).rect, stick),
    'and WITHOUT the stick in the union chat lands on it — the bug, reproduced');
}

console.log('\nMOBILE PARITY L2d — the DESKTOP controls card at a narrow viewport');
{
  // Found by the coordinator's live pass, in the state the rest of this file never exercises:
  // body.touch FALSE at a phone-sized viewport. Real cases — a narrow desktop window, an iPad in
  // split view driven by a mouse, or a synthetic click flipping the last-input-device heuristic
  // off touch. The card rendered as an unusable ~100px vertical strip down the right edge, one
  // word per line, over the menu button, the minimap and the world.

  // THE DEFECT, EXECUTED against the shipped bound. It is SUBTRACTIVE, which is the whole story:
  // it does not merely get small, it goes NEGATIVE, clamps to zero and collapses to min-content.
  // 190 → 217 with the block slot: the bound is the cluster's right half-extent (now 50% + 189,
  // #emote-btn's re-fitted 143 + its 46px width) plus the same 28px of headroom it always had.
  const cornerBound = (vw) => Math.min(288, 0.5 * vw - 217);
  ok(/max-width: min\(288px, calc\(50vw - 217px\)\)/.test(HTML), 'the desktop corner bound is still the one modelled here');
  ok(cornerBound(375) < 0, `at 375px it computes to ${cornerBound(375)}px — negative, so the box collapses to min-content: the strip`);
  ok(cornerBound(320) < 0, `…and ${cornerBound(320)}px at 320`);
  ok(cornerBound(1280) === 288 && cornerBound(1024) === 288, '…while a real desktop is untouched by any of this');

  // THE FLOOR IS DERIVED, not picked: 240px of card minus its 39px of horizontal padding is
  // ~26 characters at 11px — the readability floor CHAT_MIN_W expresses for the chat log.
  // 860 → 914, re-derived rather than re-picked: 2 x (240 + 217). It MUST move with the bound
  // above, or the tier would hand the corner a card narrower than its own readability floor.
  const floor = Number(/const NARROW_VIEWPORT_W = (\d+);/.exec(HUD)?.[1]);
  ok(floor === 914, `hud.js names the floor (${floor})`);
  ok(cornerBound(floor) === 240, `…and it is exactly where the corner slot stops holding 240px (${cornerBound(floor)})`);
  ok(cornerBound(floor + 40) > 240 && cornerBound(floor - 40) < 240, '…so it is the boundary, not a number near one');
  // Every width controlshelper.mjs sweeps the CORNER geometry at must stay above it, or that
  // suite would be measuring a layout that no longer ships at those sizes.
  // 900 now sits BELOW the floor, so controlshelper's 900px row checks the static desktop rules at
  // a width whose real card is the centred overlay. That is belt-and-braces, not a contradiction —
  // the rules still have to clear the cluster — so the sweep asserts only the two that stay corner-parked.
  for (const w of [1280, 1024]) ok(w >= floor, `controlshelper's corner sweep at ${w}px is still corner-parked`);
  ok(900 < floor, '…and its 900px row is now inside the narrow tier, where the card is the centred overlay');
  ok(/document\.body\.classList\.toggle\('narrow-vp', window\.innerWidth < NARROW_VIEWPORT_W\)/.test(HUD),
    'applyViewportTier owns the tier — the same pass every measuring function already calls before it measures');

  // ONE GEOMETRY, two ways to qualify for it. A second copy inside a media query is the defect
  // class this codebase keeps paying for; the failure is "the corner slot is gone", and it has
  // two causes (a thumb cluster parked there, or no room left at all).
  ok(/body\.touch #controls-hint,\s*\n\s*body\.narrow-vp #controls-hint \{/.test(HTML),
    'the centred-overlay rule carries both selectors');
  ok((HTML.match(/width: min\(330px, 88vw\); max-width: none/g) || []).length === 1,
    '…and the geometry is declared exactly once — no duplicate to drift');
  const overlayStart = HTML.indexOf('body.touch #controls-hint,');
  const block = HTML.slice(overlayStart, HTML.indexOf('}', overlayStart) + 1);
  // It must never take over VISIBILITY, or `?` would be dead below the floor: setControlsHint(true)
  // writes `display: ''`, which defers to CSS, so a CSS `display: none` here would be unanswerable.
  ok(!/display:\s*none/.test(block), "the overlay rule sets no display — visibility stays setControlsHint's inline write alone");
  // paintControlsHint() is that one writer. It now ANDs the player's pref with a suppression
  // flag (a window on screen), because below this same 860px floor the centred overlay lands in
  // the exact box `.window` occupies — the owner's "two windows load on top of each other". The
  // pref half is unchanged, so `?`, the Esc menu and the ✕ still summon and dismiss it.
  ok(/if \(card\) card\.style\.display = \(on && !hintBlocked\) \? '' : 'none';/.test(HUD),
    '…which is still the one writer, so ?, the Esc menu and the ✕ all still summon and dismiss it');
  ok((HUD.match(/card\.style\.display =/g) || []).length === 1,
    '…and it is the ONLY place in hud.js that writes the card\'s display');
  ok(/body\.touch #hint-x,\s*\n\s*body\.narrow-vp #hint-x \{[^}]*opacity: 1/.test(HTML),
    'the ✕ is always visible below the floor too — a dismiss you must hover to find is the wrong affordance for a panel in your way');

  // THE WIDTH, at the viewport the coordinator hit.
  const overlayW = (vw) => Math.min(330, 0.88 * vw);
  ok(overlayW(375) >= 240, `at 375px in DESKTOP mode the card is ${overlayW(375)}px wide — over the 240px floor, and never a strip`);
  ok(overlayW(320) >= 240, `…and ${Math.round(overlayW(320))}px at 320`);

  // AND IT CLEARS THE HUD. Executed against the same representative 375x812 portrait geometry
  // L2b uses, with the desktop copy's real rendered height (6 lines at 11px x 1.65 + padding).
  const r = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });
  const surfaces = [
    ['stats-panel', r(8, 8, 164, 96)],
    ['zone-plate', r(210, 8, 367, 36)],
    ['minimap', r(235, 44, 367, 176)],
    ['hotbar', r(82, 742, 294, 804)],
    ['btn-menu', r(325, 8, 367, 50)],
  ];
  const cardH = 126;
  const centred = r(Math.round(187.5 - overlayW(375) / 2), Math.round(406 - cardH / 2),
    Math.round(187.5 + overlayW(375) / 2), Math.round(406 + cardH / 2));
  for (const [what, s] of surfaces) ok(!intersects(centred, s), `375x812 desktop: the centred card clears ${what}`);
  // …and the pre-fix corner strip does not, or this section proves nothing. A collapsed box parks
  // at right:14 and runs tall, straight up through the minimap and the menu button.
  const strip = r(375 - 14 - 100, 812 - 14 - 420, 375 - 14, 812 - 14);
  const hit = surfaces.filter(([, s]) => intersects(strip, s)).map(([w]) => w);
  ok(hit.length > 0, `the pre-fix strip (${strip.width}x${strip.height} up the right edge) runs through ${hit.join(', ')} — the bug, reproduced`);
  ok(strip.width < 240, '…and is under any readable floor, which is what made it unusable rather than merely ugly');
}

console.log('\nMOBILE PARITY L2e - the chat ladder lifts OVER the centred coach card');
{
  const r = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });

  // ONE RULER, THREE CALLERS.
  {
    const col = { left: 10, right: 210 };
    ok(columnCeiling({ obstacles: [r(65, 438, 325, 544)], column: col, ceiling: 560 }) === 438,
      'columnCeiling takes the top of an obstacle that overlaps the column');
    ok(columnCeiling({ obstacles: [r(230, 438, 490, 544)], column: col, ceiling: 560 }) === 560,
      '…and ignores the same box moved out of it, which is the whole rule');
    ok(columnCeiling({ obstacles: [r(65, 438, 65, 544)], column: col, ceiling: 560 }) === 560,
      '…and a zero-width (hidden) surface is not an obstacle, so a display:none card cannot lift anything');
    ok(columnCeiling({ obstacles: [], column: col, ceiling: 560 }) === 560,
      '…and with nothing overhead the seeded ceiling is the answer, so the pre-card behaviour is exactly preserved');
  }

  // THE PORTRAIT PHONE, from the measured boxes rather than from invented ones.
  const card = r(65, 438, 325, 544);      // #coach, measured at 390x844
  const joy = r(26, 560, 166, 700);       // #joy-zone
  const hotbar = r(76, 686, 288, 748);    // #hotbar
  const cluster = unionRect([hotbar, joy]);
  const TOP_LIMIT = 288 + HUD_GAP;        // #tracker bottom, measured, plus the gap hud.js adds
  const portrait = (overhead) => {
    const d = chatBand({
      vw: 390, vh: 844, chatLeft: 10, cssBottom: 6, prefW: 200, logH: 70, inputRowH: 0,
      cluster, overhead, topLimit: TOP_LIMIT,
    });
    const h = (d.showLog ? 70 : 0) + 0;
    return { d, rect: { left: 10, right: 10 + d.width, top: 844 - d.bottom - h, bottom: 844 - d.bottom } };
  };

  const fixed = portrait([card]);
  ok(fixed.d.mode === 'lifted', `it is still the LIFT rung that answers (mode "${fixed.d.mode}")`);
  ok(!intersects(fixed.rect, card),
    `chat clears the coach card (chat ${fixed.rect.top}-${fixed.rect.bottom}, card ${card.top}-${card.bottom})`);
  ok(fixed.rect.bottom <= card.top - HUD_GAP,
    `…by the house gap rather than by a pixel (${card.top - fixed.rect.bottom}px of daylight)`);
  ok(!intersects(fixed.rect, joy) && !intersects(fixed.rect, hotbar),
    '…and still clears the stick and the hotbar it was already clearing');
  ok(fixed.rect.top >= TOP_LIMIT,
    `…without trading the card overlap for a tracker one (top ${fixed.rect.top} vs limit ${TOP_LIMIT})`);
  ok(fixed.rect.top === 360 && fixed.rect.bottom === 430,
    `…and the pure answer IS the live one: y${fixed.rect.top}-${fixed.rect.bottom}, measured in the browser as y360-430`);

  // THE BUG, REPRODUCED. Without the card in `overhead` the ladder returns the shipped answer,
  // which is the box the capture found sitting under the card. If this ever stops overlapping,
  // the section above is proving nothing.
  const broken = portrait([]);
  ok(intersects(broken.rect, card),
    `and with the card unknown to the ladder chat lands on it: y${broken.rect.top}-${broken.rect.bottom} under a card at y${card.top}-${card.bottom}`);
  ok(broken.rect.top === 482 && broken.rect.bottom === 552,
    '…at exactly the y482-552 the browser measured before the fix, so this is the shipped defect and not a model of it');

  // ONLY THE CARD'S OWN COLUMN. A centred card that does not reach chat must not lift it, or the
  // fix would quietly become "chat gives up the bottom of the screen on every viewport".
  const aside = portrait([r(230, 438, 490, 544)]);
  ok(aside.d.bottom === broken.d.bottom,
    'a card that shares no pixels with chat column leaves the lift exactly where it was');

  // THE DESKTOP CONTROL. The card is centred at x440-840 on a 1280 viewport and chat is
  // bottom-left, so unioning the card into `cluster` would have collapsed `beside` from 509 to
  // 418 and started narrowing a panel that has never overlapped anything. Same call, both ways.
  const deskCluster = unionRect([r(531, 724, 749, 786), r(557, 670, 723, 732), r(756, 686, 802, 732)]);
  const desk = (overhead) => chatBand({
    vw: 1280, vh: 800, chatLeft: 14, cssBottom: 14, prefW: 350, logH: 80, inputRowH: 0,
    cluster: deskCluster, overhead, topLimit: 263 + HUD_GAP,
  });
  const dBefore = desk([]);
  const dAfter = desk([r(440, 564, 840, 654)]);
  ok(dAfter.width === 350 && dAfter.mode === 'wide',
    `desktop chat keeps its full ${dAfter.width}px log (mode "${dAfter.mode}")`);
  ok(dAfter.width === dBefore.width && dAfter.bottom === dBefore.bottom && dAfter.showLog === dBefore.showLog,
    'and the card changes NOTHING about it, which is the constraint this design exists to satisfy');

  // THE WIRING. Pure geometry that nothing calls is decoration.
  const band = HUD.slice(HUD.indexOf('export function layoutBottomBand'), HUD.indexOf('export function layoutTutorialTip'));
  ok(/const overhead = HUD_SURFACES\.lowerCentre\.map\(rect\)\.filter\(Boolean\);/.test(band),
    'the chat pass reads the card from the registry role it actually lives in');
  ok(/^\s+overhead,$/m.test(band), '…and hands it to the ladder as its own argument');
  ok(/const cluster = unionRect\(\[\.\.\.BOTTOM_BAND, \.\.\.HUD_SURFACES\.thumbStick\]\.map\(rect\)\);/.test(band)
    && !/thumbStick, \.\.\.HUD_SURFACES\.lowerCentre\]/.test(band),
    '…and NOT by unioning it into the cluster, which is what would have shrunk desktop chat');
  ok(/for \(const id of \[\.\.\.BOTTOM_BAND, \.\.\.HUD_SURFACES\.lowerCentre\]\)/.test(HUD),
    'the card is observed too: it appears, re-copies and hides on every beat, and none of that is a resize');
}

console.log('\nMOBILE PARITY L3 — whisper has a control, on both platforms');
{
  const NET = read('public/js/net.js');
  ok(/export function sendWhisper\(to, text\)/.test(NET), "net.js still exports the structured {t:'whisper'} door");
  ok(/net\.sendWhisper\(/.test(MAIN), '…and it finally has a caller — it shipped with none, which is the whole finding');

  ok(/<button id="pm-whisper">/.test(HTML), 'the player menu carries a Whisper entry');
  ok(/el\('pm-whisper'\)\.addEventListener\('click'/.test(MAIN), '…that is actually wired');
  // The TOUCH path is inherited, not re-invented: the menu itself is raised by a tap (W-E2) and
  // its buttons are excluded from the look-drag, so a synthesized click lands. Both halves pinned.
  ok(/showPlayerMenu\(rp, clientX, clientY\)/.test(MAIN), 'the menu is raised from the touch tap path');
  const excl = /const LOOK_EXCLUDE =\s*\n?\s*'([^']+)'/.exec(MAIN)?.[1] || '';
  ok(/\bbutton\b/.test(excl) && /\.panel\b/.test(excl),
    '…and the look-drag excludes buttons and panels, so the tap reaches the entry instead of orbiting the camera');
  ok(/body\.touch #player-menu button \{[^}]*min-height: 44px/.test(HTML),
    'the menu rows meet the 44px floor on touch — four stacked near-miss targets is how you invite the wrong squirrel');

  // The menu can no longer hang off the bottom of a phone: its top is measured, not a literal
  // tuned to the three-row menu.
  ok(/window\.innerHeight - m\.offsetHeight - 8/.test(MAIN), 'the menu is positioned off its MEASURED height');
  ok(!/window\.innerHeight - 150, clientY/.test(MAIN), '…not the old hardcoded 150 that predates the fourth row');

  // THE PREFIX, EXECUTED. The structured door is used only when the prefill survived verbatim,
  // and the round-trip has to hold for a name WITH A SPACE — the exact case that makes parsing
  // `/w <name> <message>` client-side wrong (game.js's splitWhisperTarget owns typed input).
  const src = /const whisperPrefix = (\(name\) => `[^`]+`);/.exec(MAIN)?.[1];
  ok(!!src, 'the prefill shape is one named expression, shared by the writer and the reader');
  const whisperPrefix = src ? new Function(`return ${src}`)() : null;
  ok(whisperPrefix?.('Nutkin') === '/w Nutkin ', `…and it reads "${whisperPrefix?.('Nutkin')}"`);
  for (const [name, bodyText] of [['Nutkin', 'meet me at the Drey'], ['Robin Fisher', 'names can hold a space'], ['Bo', '/w looks like a command']]) {
    const line = whisperPrefix(name) + bodyText;
    ok(line.slice(whisperPrefix(name).length) === bodyText,
      `"${name}" round-trips: the body comes back byte-exact, with no name-splitting guess`);
  }
  ok(/net\.sendWhisper\(whisperArmed, text\.slice\(whisperPrefix\(whisperArmed\)\.length\)\)/.test(MAIN),
    'the send slices by the prefix LENGTH — never by the first space, which would split "Robin Fisher"');
  ok(/whisperArmed && text\.toLowerCase\(\)\.startsWith\(whisperPrefix\(whisperArmed\)\.toLowerCase\(\)\)/.test(MAIN),
    '…and only when the armed prefix is still intact; anything else falls through to the server parser');
  // The fall-through is the load-bearing half: /r, /whisper, /msg and a hand-typed /w must be
  // untouched, because the server is the only thing that can resolve a name out of free text.
  ok(!/\/whisper|\/msg|'\/r'/.test(MAIN.slice(MAIN.indexOf('function typingInUI'), MAIN.indexOf("if (e.key === 'Escape')"))),
    'no client-side copy of the /w alias table — the server still owns every typed form');

  // ONE writer for "this composed line is gone", so the send path, Escape and the touch ✕ agree.
  ok(/if \(clear\) \{ chatInput\.value = ''; whisperArmed = null; \}/.test(MAIN),
    'setChatOpen disarms the prefill whenever it clears the line');
  const armWrites = (MAIN.match(/(?<!let )whisperArmed = /g) || []).length;
  ok(armWrites === 2, `exactly two writers of the armed target (${armWrites}): the menu arms it, setChatOpen clears it`);
}

console.log('\nMOBILE PARITY L4 — an editor drag belongs to the editor, not to both');
{
  const EDITOR = read('public/js/editor.js');
  ok(/get dragging\(\) \{ return !!state\.drag; \}/.test(EDITOR),
    'editor.js reports whether a press is armed to a tool');
  ok(/const editorOwnsDrag = \(\) => editor\.active && editor\.dragging;/.test(MAIN),
    'main.js asks that one question in one place');

  // EXECUTED against the shipped expression, so the truth table is measured rather than read.
  const expr = /const editorOwnsDrag = (\(\) => editor\.active && editor\.dragging);/.exec(MAIN)?.[1];
  const owns = expr ? new Function('editor', `return (${expr})()`) : null;
  ok(owns({ active: true, dragging: true }) === true, 'editing WITH a drag armed: the editor owns it');
  ok(owns({ active: true, dragging: false }) === false, 'editing with nothing armed: the camera drag still works');
  ok(owns({ active: false, dragging: true }) === false, 'not editing: gameplay is never affected by editor state');
  ok(owns({ active: false, dragging: false }) === false, 'not editing, nothing armed: unchanged');

  // BOTH ends of the gesture. pointerdown lands before touchstart in every engine that ships
  // both, but the fix must not depend on that, and the touchmove check does not.
  const look = MAIN.slice(MAIN.indexOf('const LOOK_EXCLUDE ='), MAIN.indexOf('// attack button: tap attacks'));
  ok(/if \(lookId !== null \|\| editorOwnsDrag\(\)\) return;/.test(look), 'touchstart refuses to claim a drag the editor owns');
  // The handover also CANCELS the gesture rather than merely dropping the finger: without that,
  // camassist's reducer would still be holding a live gesture and the touchend the editor's own
  // handler lets through would resolve it as a tap, firing a world pick in the middle of editing.
  ok(/if \(editorOwnsDrag\(\)\) \{ lookId = null; lookDragActive = false; look\.cancel\(\); continue; \}/.test(look),
    '…and touchmove hands one back if the editor claimed it after we did — ordering-proof');
  ok(look.indexOf('editorOwnsDrag()') < look.indexOf('camassist.orbitSens'),
    'the guard runs BEFORE the yaw/pitch integration, so not one frame of camera motion leaks');
  // The pre-fix shape, named: the guard used to exist only on the tap-pick in endLook. The
  // tap/drag test itself now lives in camassist.createLookGesture (driven directly by
  // test/touchmulti.mjs §E); what is asserted here is that the pick keeps its OWN editor guard.
  ok(/look\.end\(\) && store\.joined && !ui\.anyWindowOpen\(\) && !editor\.active/.test(look),
    "the tap-PICK's own !editor.active guard is still there — this fix adds the drag, it does not move the pick");
}

console.log(failed ? `\nMOBILE PARITY FAIL (${failed})` : '\n✓ mobile parity: emote, tooltips, enemy info, block, camera, hidden HUD, declutter, the landscape ceiling, the zoom band, a HUD that cannot overlap itself, and the four follow-ups');
process.exit(failed ? 1 : 0);
