// ACORN DEPTHS client: connects to the persistent world, predicts local
// movement, interpolates everyone else, renders zones isometrically, and
// drives the full RPG UI (inventory, quests, professions, trade, shops...).

import * as THREE from 'three';
import { mountMe, creature, champion } from './portrait.js';
import { GameCamera, Finish, setAir, LOOK_UNIFORMS } from './look.js'; // THE LOOK: light, lens and finish. First, so its shader edits land before any material is made
import { wayHeight } from '/shared/treepath.js';
import { airMoveTo, airSurface, headStops, STEP_MAX, ZONE_DEFS, hasFloorGeometry, heightAt, generateZone, canMoveTo, resolveHeight, groundBelow, hasLineOfSight, findLandingSpot, tileToWorld, worldToTile, climbLatchTargetAt, tileSlowMultAt, TILE } from '/shared/dungeon.js'; // climbLatchTargetAt replaces a local worldToTile+climbColumnAt probe that could not see the bark a player was pressed against — see shared/dungeon.js
import {
  gearTotals, itemName, armorMitigation, BASES, applyCustomItems,
  FIST_DMG_MIN, FIST_DMG_MAX, BASE_CRIT, computeSpecs, cappedGearStats,
} from '/shared/items.js';
import { buildZoneMeshes, rebuildBrickMeshes, bandsInTheWay, updateBandFade, updateBoleFade, cullEdge, applyPalette, setupLighting, buildMinimapBase, updateTorchFlicker, updateWorldFx, setBrightness, applyPortalGates, BRIGHTNESS_MIN, BRIGHTNESS_MAX, isTouchDevice } from './world.js';
import { updateSightWindow, updateHatch, lensReach, lensStand } from './sightline.js'; // THE SIGHTLINE WINDOW: whatever stands between the lens and your squirrel opens around it
import { applyCustomMaterials } from '/shared/materials.js';
import { applyCustomAssets } from './props.js';
import { groundAt, pawDown, EARSHOT, OTHERS_GAP } from './pawsteps.js';
import { sfx, unlockAudio, toggleMute, getAudioState, setMute, setAmbient, setMasterVolume, setMusicVolume, setAmbienceVolume, setSfxVolume } from './audio.js';
import { createOutlook, blend, LOOK } from './outlook.js';
import { setZoneAmbience, setAmbienceEnabled } from './ambient.js';
import { setZoneMusic, setMusicEnabled, setTitleMusic } from './music.js';
import * as keybinds from './keybinds.js';
import { createFinale, DUSK, LAST_CHAPTER } from './finale.js'; // THE ENDING: the whole town round a fire, once chapter 25 is done
import { syncStoryFires, clearStoryFires, litFire } from './storyfires.js'; // the two beacons, lit once your story has lit them
import { openCrowd, closeCrowd, tickCrowd } from './crowd.js'; // THE CROWD: the Boughmarket's keepers, shoppers and strollers
import { createSquirrel, applyGear, applyNpcProps, createNameTag, applyLeapPose, updatePatagium, setPatagium, hasGliderMembrane, disposeActor } from './actors.js';
import { rideAt, boardableRide, RIDE } from '/shared/rides.js'; // feat/zip-slide: the zip line and the slide, predicted with the server's own function // LEAP: the stretched mid-leap pose lives with the rig (actors.js), driven from animateSquirrel below
import { leapSpeed, LEAP_AIR_STEER, LEAP_DRAIN, LEAP_LAND_BLEND_MS, HOLD_V, holdCharge, holdSpeed, COYOTE_MS, JUMP_EARLY_MS, JUMP_EVERY_MS, STEP_OFF, FLIP_WINDOW_MS, FLIP_S, flipVy, flipLeapK } from '/shared/locomotion.js'; import { hopAhead, hopSpeed, HOP_LOW, HOP_FLIP_UP } from '/shared/hopaim.js';
import { ledgeAhead, GRAB_VY, GRAB_FALL } from '/shared/ledge.js';
import { TAIL_REST, stepCurlEase, applyRestPose } from './restpose.js'; // X-8/X-12: the two lie-down naps (curl + sprawl)
import { isStowed, setWeaponStowed, swingArmR, swingArmL, guardArmR, guardArmL, guardTail, tailRestZ } from './grip.js'; // ARM WEAPONS: the stow bit, the attack swing, the block guard
import { applyHeave, applyArms, setElbows, idleArms, glideArms, applyLegs, applyBark, glideLegs, crouchPose, jumpPose, FLIPKEY, flipBall, flipTurn, gaitPose, strideLength, WALK, gallopBySpeed, GALLOP_ENTER_PHASE, GALLOP_LAND_PHASE, GLIDE, leapLandPose, landingForeK, hindDelay, gaitHindPlant, blendBodyPose, LAND, leapPose, FLOP_SPLAY, GLIDE_BODY, glideFlarePose, heldIn, GAIT_HEAD, HIND_LAND, applyTailShape, applyBank, GALLOP_SETTLE, standPose, STAND4 } from './armpose.js'; // LIMB RIG: the locomotion and traversal arm poses (shoulder + elbow)
import { observe, resetPose, settlePose, squashNode, smoothstep, damp, wrapAngle, motionHooks, touchdownOf, tuckStep, streamStep, fourStop, FOUR_STOP, reducedMotion, gaitLean, guardTailFloor } from './motion.js'; // MOTION: transitions, secondary motion and ground contact between the poses animateSquirrel writes
import { poseWeapon, carryOut, weaponFx, weaponFamily, attackDur, COMBO_MS, CLOCK } from './weaponpose.js'; // THE WEAPONS BUILD: each weapon family held, swung and guarded its own way, and the art that hangs off it
import { updateFace, setLookProvider, followTrunk, setHeadAim, setPawPose } from './face.js'; // SQWIRL BODY: the one per-frame call after the pose chain (face, paws, the trunk follow)
import { charmBody, charmFace, cue, converse } from './charm.js'; // CHARM: squash and stretch, waddle, little bits of business, over everything above
import * as ui from './ui.js';
import { editor } from './editor.js';
import { store, charState as state, entityY, playout } from './state.js';
import * as fx from './fx.js';
import * as minimap from './minimap.js';
import * as worldmap from './worldmap.js';
import * as entities from './entities.js';
import { resolvePick } from './picking.js';
import { sampleBuffer, sampleField, trimBuffer } from '/shared/interp.js'; // remote-entity playout sampling (clock lives in net.js)
import { guestLabel } from '/shared/guestnames.js'; // GUEST PLAY: the 🍃 leaf on the local player's own plate
import * as targetlock from './targetlock.js';
import * as hud from './hud.js';
import * as coach from './coach.js';
import * as titlecard from './titlecard.js'; // ACT BREAKS: the Kingdom-Hearts act card (net.js owns the trigger; this file pumps it)
import * as arrival from './arrival.js'; // FIRST LOAD: the order a brand-new squirrel's HUD arrives in (net.js begins it)
import * as net from './net.js';
import * as title from './title.js';
import { createTitleVista } from './titlevista.js';
import { tickPortalFx, portalLight } from './portalfx.js';
import { tickCreature } from './creatures.js';
import * as ghost from './ghost.js'; // a big creature fades while it covers your squirrel
import { creatureGhost, createEnemy as ghostBody } from './actors.js';
import * as omens from './omens.js'; // a heavy blow you can see coming: the mark that fills, and the one who rears up behind it
import * as strike from './strike.js'; // STRIKES YOU CAN READ: the painted swipe, the star and chips, the recoil, the pop
import * as wakelock from './wakelock.js';
import * as install from './install.js';
import { escapeHtml } from './escape.js';
import { bindJoystick, bindRotateStrip, isRingSprint } from './touchinput.js';
import * as camassist from './camassist.js';
import * as topsqwirl from './topsqwirl.js'; // TOP SQWIRL: the floating gold-acorn badge + its handoff
import * as levelup from './levelup.js'; // LEVEL UP: the glow, ground light, ring and sparkles on the sqwirl that levelled
import { initTouchArc } from './toucharc.js';
import { initPhoneHud } from './phonehud.js'; // PHONE HUD: chat sheet, one menu, less clutter; ?phonehud=old for the old one
import { selfBox } from './hudlayout.js'; // YOUR SQWIRL ON SCREEN: the box the toast stack keeps clear of (measureSelfScreen)
import { nearestClimbFace, faceDistance, facePoint, sameTrunk, climbStandoff, topsOutAt, attachClimbCue, setClimbFace, setClimbLip, tickClimbCue, hideClimbCue, prefersReducedMotion } from './climbcue.js';
import { stairStep, mayRun } from './stairs.js'; // a sqwirl bounds up stairs (drawn only); and when it may run
import { sideStep } from './sidestep.js';
import { newFooting, trackFooting, easeFooting } from './footing.js';
import { layOnBark } from './barkface.js';
import { startLedge, overTheLip, pushedOver, carriedOut, roundAhead, heaveYaw, pullU, predictClimb, lipOfMe, kickOffset } from './climbmove.js'; // fix/climbing: round the trunk and the lip, predicted on the server's own shared climb step // THE CLIMB CUE: which face F (or the touch ✋ pill) climbs, and the prompt and bark cue that show it
import { climbHangIsFree, limbAt } from '/shared/climbpath.js'; // fix/climb-hang: the still hang at the foot costs no stamina (server tickClimb asks the same)

const layersInWay = new Set(); // world.js bandsInTheWay fills it every frame
const el = (id) => document.getElementById(id);

// ONBOARDING P1 §5b: sprint's lesson fires from TWO places — the touch stick crossing its
// outer ring, and the keyboard sprint bind being held — and before the {keys,touch} seam existed
// those were two ids (`sprint` and `touchsprint`) carrying one lesson in two vocabularies, so a
// hybrid device could burn BOTH. The COPY now lives with every other survivor in coach.js's FIELD
// table (one id, two strings, resolved at display time): both sites are one call, and the
// touch-vocabulary audit has a single place to look.
// THE CAMERA COACH MARK IS RETIRED — it is BEAT 2 now (`tutLook`), a real quest step with a lit
// right-drag glyph on desktop and the world-drag surface lit on touch, completing when the camera
// actually moves. A timed one-shot card that fired on a 4 s retry loop and auto-hid after 11 s was
// teaching the game's least discoverable control to whoever happened to be looking; a beat teaches
// it to everyone, once, and waits. Zooming is the card right after the turn (`look-zoom`), fed by
// the zoom writers through noteCamInput's zoom branch, because a wheel or a pinch is not a turn.

// ---------------------------------------------------------------------------
// Three.js setup
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true });
// NOTE: no setPixelRatio / setSize here. Both live in syncRendererSize() below, which runs after
// the canvas is in the document and every time its box changes — see the ruler block for why the
// old "size it once from window.innerWidth" shape shipped a dead band down the side of an iPhone.

// SH1 — the zone-entry freeze. three.js defaults renderer.debug.checkShaderErrors to TRUE,
// and nothing ever turned it off, so it shipped. On the first render of every program it
// runs WebGLProgram's onFirstUse(), which calls gl.getProgramInfoLog() and
// gl.getShaderInfoLog() twice. Each of those is a hard synchronisation point: the main
// thread blocks until the driver has finished compiling and linking that program. A zone
// swap builds a scene full of first-render materials at once, so they all join back to
// back and the game simply stops — profiled at 0.5-2.4s per zone entry, with 2764ms of CPU
// self time inside gl.getProgramInfoLog alone.
//
// Turning it off does not lose error reporting for anyone who needs it — a broken shader
// still fails loudly at draw time — it only stops us paying three synchronous driver joins
// per program to fetch logs that are empty 100% of the time in a shipped build.
//
// TO GET SHADER ERRORS BACK while working on materials/shaders, either:
//   • run the client with ?shaderdebug=1 in the URL (one page load), or
//   • localStorage.setItem('sqShaderDebug', '1') in the console (sticky across reloads).
// Either one restores three's full compile/link diagnostics, at the cost of the stalls.
const SHADER_DEBUG = (() => {
  try {
    if (new URLSearchParams(location.search).has('shaderdebug')) return true;
    return localStorage.getItem('sqShaderDebug') === '1';
  } catch { return false; } // private mode / no localStorage: ship the fast path
})();
renderer.debug.checkShaderErrors = SHADER_DEBUG;
if (SHADER_DEBUG) console.info('[sqwirld] shader debug ON — checkShaderErrors is enabled, expect zone-entry stalls.');

// Read-only GPU-memory probe for perf checks (e.g. verifying the C1 zone-dispose fix keeps
// geometry/texture counts flat across zone travel). Harmless: returns live counts only.
// SH1 adds `programs` + `lights`: zone entry recompiles because three keys its program
// cache on the per-zone LIGHT COUNTS (see warmScene below), so both numbers are needed to
// tell "compiled again" apart from "cached".
if (typeof window !== 'undefined') window.__camAt = () => [camera.position.x, camera.position.y, camera.position.z];
if (typeof window !== 'undefined') window.__lens = () => [camera.position.distanceTo(store.me.entity.group.position), lensK, camera.reach];   // (tests watch it for pumping)
if (typeof window !== 'undefined') window.__camYaw = (v) => (v === undefined ? camYaw : (camYaw = v)); // tests read the live view angle, or put it back
if (typeof window !== 'undefined') window.__renderInfo = () => {
  let lights = 0;
  scene.traverse((o) => { if (o.isLight) lights++; });
  return { geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, calls: renderer.info.render.calls, programs: renderer.info.programs ? renderer.info.programs.length : -1, lights, shaderDebug: SHADER_DEBUG, sceneKids: scene.children.length, worldKids: worldGroup.current ? worldGroup.current.children.length : 0 };
};
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.domElement.id = 'game';
document.body.appendChild(renderer.domElement);

const dprCap = () => Math.min(window.devicePixelRatio || 1, 2); // perf cap; an iPhone reports 3
function viewportW() {
  return Math.max(1, Math.round(renderer.domElement.clientWidth
    || document.documentElement?.clientWidth || window.innerWidth));
}
function viewportH() {
  return Math.max(1, Math.round(renderer.domElement.clientHeight
    || document.documentElement?.clientHeight || window.innerHeight));
}
let lastSized = '';
function syncRendererSize() {
  const w = viewportW();
  const h = viewportH();
  const key = `${w}x${h}@${dprCap()}`;
  if (key === lastSized) return false; // idempotent: the observers all fire for the same change
  lastSized = key;
  renderer.setPixelRatio(dprCap()); // re-applied, not set once — DPR changes across displays
  renderer.setSize(w, h, false);    // false = do NOT write inline styles; CSS owns the box
  return true;
}
syncRendererSize();

const scene = new THREE.Scene();

const aimHaloGeo = new THREE.RingGeometry(0.55, 0.7, 24);
aimHaloGeo.rotateX(-Math.PI / 2);
// W12-D: depthTest OFF + a renderOrder — the same treatment X-6 gave the lock reticle below,
// for the same reason, which the reticle fix left half-done. This ring is pinned at the
// enemy's `group.position.y + 0.05`, and an ANCHORED enemy (the Training Dummy above all: an
// authored spawn anchor whose group origin sits BELOW the floor surface it stands on) buries
// a ground-hugging ring inside the terrain. The halo then silently vanishes on exactly the
// enemy a new player spends their first minutes swinging at — the aim-assist preview is
// invisible precisely where it is meant to teach. renderOrder 5 sits just under the reticle's
// 6, so a committed lock still wins if the two ever drew together; DoubleSide because with
// depth testing off the ring can be met from underneath.
const aimHaloMat = new THREE.MeshBasicMaterial({
  color: 0xffe6a0, transparent: true, opacity: 0.45, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
});
const aimHalo = new THREE.Mesh(aimHaloGeo, aimHaloMat);
aimHalo.renderOrder = 5;
aimHalo.visible = false;
scene.add(aimHalo);

// X-6: the LOCK reticle — the marker over the enemy you have committed to. It has to be
// unmistakably not the aim-assist halo above (which merely previews what a swing would
// clip), so it differs on every axis a glance reads: a 4-segment ring — i.e. a SQUARE
// reticle, not a circle — bigger, hotter (orange-red against the halo's soft amber), and
// slowly rotating, which a circle physically cannot show. Same one-mesh, move-don't-
// recreate pattern as aimHalo: added once here, repositioned in animate(), never per
// frame allocated. While a lock is held the aim halo is hidden outright — two rings
// disagreeing about "your target" is worse than either alone, and the lock is the truth.
const lockRingGeo = new THREE.RingGeometry(0.86, 1.02, 4);
lockRingGeo.rotateX(-Math.PI / 2);
// depthTest OFF (unlike the aim halo) + a high renderOrder, so the reticle draws OVER
// the world instead of into it. Not a style choice: screenshotting the first build found
// the ring simply missing on the Training Dummy — an anchored enemy whose group origin
// sits below the floor surface it stands on, which buried a ground-hugging ring in the
// terrain. A marker that silently vanishes on some enemies is worse than useless, and a
// target reticle you can always see is the genre norm anyway.
const lockRingMat = new THREE.MeshBasicMaterial({ color: 0xff6a3c, transparent: true, opacity: 0.85, depthWrite: false, depthTest: false, side: THREE.DoubleSide });
const lockRing = new THREE.Mesh(lockRingGeo, lockRingMat);
lockRing.renderOrder = 6;
lockRing.visible = false;
scene.add(lockRing);

// #13 (WP-3B): in-world waypoint beacon — a soft additive cylinder standing over
// the nearest objective of the TRACKED quest (the WP-3A locator). Same one-mesh,
// move-don't-recreate pattern as aimHalo above: added to the scene once here,
// repositioned/toggled where questObjectiveCache is rebuilt (~2Hz — HZ-1), never
// per frame. Open-ended cylinder so it doesn't read as a solid post.
// The same soft whirl the exits wear, slimmer and gold (it was a flat additive pillar that read as a post).
const questBeacon = portalLight(0xffd257, { height: 6, foot: 0.42, top: 0.62 });
const questBeaconMat = questBeacon.material;
questBeacon.visible = false;
scene.add(questBeacon);

// WP-5D: shield-block rim flash — a brief cyan halo that pops around you when a raised
// block absorbs a hit (net.js sets store.shieldFlashAt off the hit ev's `blocked` flag).
// One reusable mesh, positioned at the player + toggled each frame (the aimHalo pattern),
// so there is zero per-hit allocation.
const SHIELD_FLASH_MS = 340;
const shieldRingGeo = new THREE.TorusGeometry(0.85, 0.09, 8, 30);
shieldRingGeo.rotateX(Math.PI / 2); // lay it flat → a halo encircling the body
const shieldRingMat = new THREE.MeshBasicMaterial({ color: 0x8ad8ff, transparent: true, opacity: 0, depthWrite: false });
const shieldRing = new THREE.Mesh(shieldRingGeo, shieldRingMat);
shieldRing.visible = false;
scene.add(shieldRing);

const VIEW_SIZE = 13;
const PLAY_ZOOM = 2.0; // resting gameplay zoom — 2× the ortho default so the camera sits closer on your squirrel
// The frustum's half-extents come from camassist.frustumHalf, which enforces MIN_ASPECT — the
// floor that stops a portrait phone from looking through a 3-tile slot. ONE writer (applyFrustum)
// so the boot-time frustum and every resize agree by construction; the old code built the camera
// from one expression and the resize handler from a second copy of it, and only the second copy
// would have grown the fix.
let aspect = viewportW() / viewportH();
const camera = new GameCamera();
const finish = new Finish(renderer, { low: isTouchDevice() });
function applyFrustum() {
  const f = camassist.frustumHalf(viewportW(), viewportH(), VIEW_SIZE);
  aspect = f.aspect;
  camera.left = -f.halfW;
  camera.right = f.halfW;
  camera.top = f.halfH;
  camera.bottom = -f.halfH;
  camera.updateProjectionMatrix();
}
applyFrustum();
camera.zoom = PLAY_ZOOM;
camera.updateProjectionMatrix();
const REST_ZOOM = isTouchDevice() ? PLAY_ZOOM : 2.35;
let camZoomBase = REST_ZOOM;

// ── The gameplay zoom band ───────────────────────────────────────────────────
// ONE named pair. The bounds used to be the bare literals `0.5, 2.4` written out at THREE
// separate clamp sites (wheel, pinch/buttons, editor-exit) with a fourth expression —
// the chase-cam multiply — composing on top of them and bounded by nothing at all. Three
// copies of a number that must agree is how a pinch and a wheel end up reaching different
// ceilings; naming it is the actual fix, raising it is the ask.
//
// ZOOM_MAX 2.4 → 5.0 (owner: "I want to be able to zoom in closer to see my squirrel").
// The arithmetic, against the shipped rig — ortho half-height VIEW_SIZE/zoom, so the frame
// spans 26/zoom world units of screen-vertical, and a world-VERTICAL segment of height h
// projects to h·cos(pitch) of that (0.772 at the designed 39.5°). A ~1.4u squirrel:
//
//   zoom 2.0 (resting)  frame 13.0u   squirrel  8% of screen height
//   zoom 2.4 (old max)  frame 10.8u   squirrel 10%
//   zoom 5.0 (NEW max)  frame  5.2u   squirrel 21%  ← ~2.1× the old closest
//   zoom 8.0            frame  3.3u   squirrel 33%  ← a literal "third", and too far: see below
//
// 5.0, not the ~8.0 a literal one-third would need. What I checked and what I only reasoned
// about, kept apart on purpose:
//
//   VERIFIED BY EYE at 5.0 (desktop 822x925, Firsthollow): the squirrel reads as the subject
//   at roughly a QUARTER of frame height — the model is taller than its ~1.4u body once ears
//   and tail count, so it lands nearer the ask than the table above predicts. Terrain, the
//   ring decal and the Training Dummy all still read. No clipping, no seams, no fog artefact.
//   REASONED, NOT OBSERVED: the shadow map is a fixed ±30u ortho box at 2048² (world.js) =
//   34 texels per world unit, and that density is constant while the frame keeps shrinking —
//   ~5 screen px per texel at 5.0, ~8 at 8.0. That is the first thing that should visibly
//   stair-step, and it is why I did not reach for 8.0. I did NOT confirm the angle at which
//   it becomes objectionable, so "5.0 is the last clean stop" is a projection, not a finding.
//   ALSO WEIGHING 5.0: a PORTRAIT phone at 5.0 already sees just 2.4 world units across (the
//   frustum is height-anchored — §3.1's known issue), about 1.2 tiles. Much past this the
//   close-up stops being a look at your squirrel and starts being a loss of the game.
//
// Everything downstream survives 5.0 unchanged: band fade is a BINARY at zoom > 1.3
// (world.js updateBandFade), saturated since long before the old ceiling, so it cannot
// degrade further; nothing clips, because zoom resizes the frustum box and never moves the
// camera off its 44-unit orbit; fog flattens gracefully as the frame collapses toward one
// depth. The one thing that does grow is the name-tag sprite — world-scaled, so correct but
// large up close. Called out as a follow-up rather than fixed inside a clamp change.
const ZOOM_MIN = 0.5; // far — UNCHANGED, deliberately: nothing in the ask is about zooming out
const ZOOM_MAX = 5.0; // close

// Orbitable isometric camera, WoW-style: yaw spins a full 360°, pitch tilts
// within a clamped band so the orthographic/isometric look is preserved.
//
// The band, the drag sensitivity and the auto-reset ease live in camassist.js — pure
// functions with no THREE and no DOM, so test/mobileparity.mjs can assert the actual numbers
// rather than assert that this file mentions them. Everything here is the STATE; that module
// only answers questions about it.
const CAM_RADIUS = 44;
const PITCH_MIN = camassist.PITCH_MIN;           // 25° — RAISED from 17.2°, provisional
const PITCH_MAX = camassist.PITCH_MAX;           // ~72° — nearly top-down, unchanged
const PITCH_HARD_MIN = camassist.PITCH_HARD_MIN; // 17.2°, for ASSIST-composed pitches only
let camYaw = Math.PI / 4;               // classic iso angle to start

// ── The pitch persists (plan 1C) ─────────────────────────────────────────────
// A camera angle you have to re-set every session is not a control, it is a gesture you repeat.
// Same shape as FOLLOWCAM_KEY below: read at module scope so the restored value is ALREADY in
// place on frame one (easing in from the default every login would read as a bug), and clamped
// on the way in so a hand-edited key, a value stored before the floor moved, or an old EDITOR
// pitch that escaped the exit clamp can never put the camera somewhere the band forbids.
//
// YAW is deliberately NOT persisted with it. Yaw is where you were LOOKING — it belongs to the
// moment, and restoring it would drop you into a zone facing an arbitrary direction with no idea
// why; pitch is a preference about how you like the game framed. The plan asked for the pitch.
//
// NOTE the interaction with the pitch auto-reset, which is ON by default on touch: what gets
// stored there is the settled angle, which is the right answer — the assist exists precisely to
// make a low pitch temporary, so the preference it leaves behind should be the one it settles to.
const CAM_PITCH_KEY = 'squirrelCamPitch';
function loadCamPitch() {
  try {
    const v = parseFloat(localStorage.getItem(CAM_PITCH_KEY));
    if (Number.isFinite(v)) return camassist.clampPitch(v, PITCH_MIN, PITCH_MAX);
  } catch { /* private mode / no localStorage — the designed angle is a fine default */ }
  return camassist.PITCH_DEFAULT;
}
let camPitch = loadCamPitch(); // ≈39.5° unless the player has left it somewhere else
let camPitchSaved = camPitch;
let camPitchSaveAt = 0;
// Called from animate() on a slow cadence, not from the writers: camPitch is written by three
// controls and eased every frame by the auto-reset, so a setItem() at each write site would be a
// synchronous localStorage call inside the frame loop. Polling a float once a second costs
// nothing and keeps the persistence in ONE place, which is also the only way it can't drift.
const CAM_PITCH_SAVE_MS = 1000;
const CAM_PITCH_EPS = 0.005; // ~0.3°: below this nobody could tell it had been restored wrong
function saveCamPitchMaybe(now) {
  if (now < camPitchSaveAt) return;
  camPitchSaveAt = now + CAM_PITCH_SAVE_MS;
  // Never persist an EDITOR pitch: that band runs to 3.4°, outside anything gameplay may restore.
  if (editor.active || Math.abs(camPitch - camPitchSaved) < CAM_PITCH_EPS) return;
  camPitchSaved = camPitch;
  try { localStorage.setItem(CAM_PITCH_KEY, camPitch.toFixed(4)); } catch { /* still live, just not saved */ }
}
let editCam = null;          // free editor look-at point {x,y,z}; null = follow the player
const EDIT_PITCH_MIN = 0.06; // god-tier editor: from near-horizontal...
const EDIT_PITCH_MAX = 1.54; // ...to straight-down
const EDIT_ZOOM_MIN = 0.08;  // ...and zoom way out / way in
const EDIT_ZOOM_MAX = 10;

// startIntroZoom now lives in title.js (introZoom lives at store.introZoom —
// main.js's wheel/pinch handlers and animate() loop still reassign/read it here).
let camSpin = 0; // -1/0/+1 while a rotate control is held (keys, touch buttons)
let stripPitch = 0; // -1..+1 while the camera rail's thumb pad is held off its vertical axis
let touchBlockHeld = false; // 🛡️ #btn-block is down (mobile parity for the held block key)
// The panel's BLOCK SLOT (slot 2) is being held with a mouse or pen. The KEY half needs no flag
// of its own — the render loop reads `2` straight out of the held-keys set, exactly as it reads
// BIND.block — but a pointer press has no such set, so ui.bindSlotHold drives this one.
let blockSlotPointerHeld = false;
const blockBtnEl = el('btn-block');

const CHASE_PITCH_DROP = 0.06;
const VILLAGE_BACK = isTouchDevice() ? 0.76 : 0.64; let villageK = null;
const villageRoom = (dt) => { const to = store.currentZoneId === 'drey' ? VILLAGE_BACK : 1; return villageK = villageK === null ? to : villageK + (to - villageK) * Math.min(1, dt * 3); };
const CHASE_ZOOM_MULT = Math.max(1, 1.30 * PLAY_ZOOM / REST_ZOOM);  // ×base zoom at full blend (a phone: 2.0 → 2.6; a desk: 2.35 → 2.6)
const CHASE_EASE_MS = 500;
const LENS_LIFT = 1.0;         // the point looked at, above the feet
const LENS_MIN = 6.5;          // the closest scenery may push the lens
const lens = { at: 1, v: 0, free: 1 }, lensUp = { at: 0, v: 0 };
let lensK = 1;
// The share of the wanted distance in use. In: over half a second. Out: after half a second clear, over more than one.
function stepLens(st, want, dt) {
  const calm = store.me.climbing ? 0.4 : 1;   // (up a trunk leaves come and go past the lens: it holds its distance rather than pumping)
  if (want < st.at - 0.01) { st.free = 0; return camassist.glideTo(st, want, dt, 0.5, 0.7); }
  st.free += dt;
  return camassist.glideTo(st, st.free > 0.5 / (calm * calm) ? want : st.at, dt, 1.2 / calm, 0.5);
}
// WHEN THE LENS HAS NO ROOM, IT RISES. Pulled right in behind you it sat inside the rock, and all you saw was
// the see-through window. If scenery takes more than a third of the wanted distance, the lens looks for the
// lowest angle that clears it and swings up to that; it comes back down once your own angle is clear.
// Never past LENS_RISE_MAX, never while you are turning or tilting it yourself, and not when no angle helps.
const LENS_RISE_MAX = 1.12, LENS_ROOM = 0.85, LENS_RISE_COST = 0.7;
const rise = camassist.createRise(); let riseAt = 0, riseZone = '';
// A big body between you and the lens hides you as well as any rock: the angle that looks over its back.
function overBodies(tx, ty, tz) {
  const sx = Math.sin(camYaw), sz = Math.cos(camYaw); let need = 0;
  for (const en of store.enemies.values()) {
    if (en.data.dead || !en.entity.group.visible) continue;
    const g = en.entity.group.position, dx = g.x - tx, dz = g.z - tz, along = dx * sx + dz * sz;
    // …and what you are fighting must not stand hidden behind YOU: look over your own ears at it
    if (along < -0.5 && along > -2.4 && Math.abs(dx * sz - dz * sx) < 0.75) { need = Math.max(need, Math.min(0.9, Math.atan2(1.3, -along))); continue; }
    const box = en.entity.rig && en.entity.body?.geometry.boundingBox; if (!box || box.max.y < 0.95) continue; const big = en.entity.size || 1;
    if (along < 0.5 || along > 6 || Math.abs(dx * sz - dz * sx) > Math.min(1.1, box.max.x) * big + 0.3) continue;
    need = Math.max(need, Math.atan2(g.y + ((en.entity.body.position.y || 0) + box.max.y) * big - ty + 0.35, along));
  }
  return Math.min(need, 1.02);
}
// A boss is up to six of you across. While you fight one the picture stands back a little, so you see its head and its
// feet, and it comes in again when the fight is over. 0 = no boss, 1 = right beside you.
const BOSS_BACK = 0.26; let bossK = 0;
function bossRoom(dt) {
  let want = 0;
  if (!editor.active && !finale.on && inFight()) for (const en of store.enemies.values()) {
    if (en.data.dead || !en.data.boss || !en.entity.group.visible) continue;
    const g = en.entity.group.position;
    if (Math.abs(g.y - store.me.y) < 4) want = Math.max(want, Math.min(1, (15 - Math.hypot(g.x - store.me.x, g.z - store.me.z)) / 5));
  }
  bossK += (want - bossK) * Math.min(1, dt * (want > bossK ? 1.6 : 0.8));
  if (bossK < 0.002) return bossK = 0;
  return bossK * (1 + 0.7 * (1 - lensK));   // where a low roof holds the lens in close, the picture opens wider instead
}
// ONLY IN A FIGHT, or when the lens is BURIED: with a terrace right behind you there is less than LENS_MIN of air at
// your own angle, and the lens would sit inside the rock with a black wall over half the picture. On a walk otherwise the low lens is the pretty one, with the land and the sky in it, and a rock beside you
// is part of the picture; it is when something is hitting you that you have to see over it.
const inFight = () => performance.now() - (store.fightAt ?? -1e9) < 5000;
function stepRise(t, dt, base, tx, ty, tz, full) {
  const sight = store.zoneMeshes?.sight;
  if (riseZone !== store.currentZoneId) { riseZone = store.currentZoneId; store.fightAt = -1e9; Object.assign(rise, camassist.createRise()); } // a new place starts level
  if (!sight || store.introZoom) { rise.want = 0; } else if (t - riseAt > 0.1 || t < riseAt) {
    const since = Math.min(0.3, Math.max(0, t - riseAt)); riseAt = t;
    const room = (p) => {
      const x = Math.sin(camYaw) * Math.cos(p), y = Math.sin(p), z = Math.cos(camYaw) * Math.cos(p);
      return Math.min(lensReach(sight, tx, ty, tz, x, y, z, full), sight.rim && inFight() ? sight.rim.reach(tx, ty, tz, x, y, z, full) : full) / full;   // (out of a fight only what really pulls the lens in counts)
    };
    // Looking down costs the horizon, so a rise has to buy its room: a lens pulled in a little is better than one overhead.
    const over = inFight() ? Math.max(base, overBodies(tx, ty, tz)) : base, here = room(base), buried = here * full < LENS_MIN;
    let to = 0;
    if (buried || inFight() && (over > base || here < LENS_ROOM)) {
      let best = here - (over > base ? 0.4 : 0);
      for (let p = over > base ? over : base + 0.1; p <= LENS_RISE_MAX + 0.001 && 1 - (p - base) * LENS_RISE_COST > best + 0.02; p += 0.1) { const k = Math.min(1, room(p)) - (p - base) * LENS_RISE_COST; if (k > best + 0.02) { best = k; to = p - base; } }
    }
    camassist.askRise(rise, to, since);
  }
  return camassist.moveRise(rise, dt);
}
const OUT_YAW_EASE = 4, OUT_YAW_MAX = 3.6;   // the view coming about on a branch: eased, and never faster than this (radians a second)
const CLIMB_YAW_EASE = 4.5;    // per-second ease of the view round behind a climber
const CHASE_YAW_EASE = 3.0;    // per-second lerp rate for the yaw trailing your heading
let chaseT = 0;                // raw 0..1 ease parameter, ramped linearly each frame
let chaseBlend = 0;            // smoothstep(chaseT) — what pitch/zoom actually use

const FOLLOWCAM_KEY = 'squirrelFollowCam'; // persisted client-side only; matches audio.js's key style
function loadFollowCam() {
  try { return localStorage.getItem(FOLLOWCAM_KEY) === '1'; } catch { return false; }
}
let followCam = loadFollowCam();
// A restored preference must be ALREADY in place on the first frame — easing in from
// iso every time you log in would read as a bug, not a transition.
if (followCam) { chaseT = 1; chaseBlend = 1; }

// ── Pitch auto-reset preference ──────────────────────────────────────────────
// DEFAULT ON FOR TOUCH ONLY, and the absent-key case is resolved LIVE rather than frozen at
// boot: `body.touch` tracks the last input device used (the same signal the tutorial tips and
// the interact prompt read), so a hybrid 2-in-1 gets the assist while it is being used as a
// tablet and not while it is being used as a laptop. A phone has no keyboard pitch keys and a
// much smaller screen to re-aim on, which is exactly why the assist earns its default there
// and not on a desktop where re-tilting costs one keypress.
//
// Same inverted-free storage style as FOLLOWCAM_KEY: '1'/'0' written only once the player has
// actually expressed a preference, so changing the default later never fights a stored value
// nobody chose.
const PITCH_ASSIST_KEY = 'squirrelPitchAssist';
function pitchAssistOn() {
  try {
    const v = localStorage.getItem(PITCH_ASSIST_KEY);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch { /* private mode — fall through to the device default */ }
  return document.body.classList.contains('touch');
}
function setPitchAssist(on) {
  try { localStorage.setItem(PITCH_ASSIST_KEY, on ? '1' : '0'); } catch { /* unsaved, still live */ }
  return on;
}

// ── Camera button rail preference (DECLUTTER) ────────────────────────────────
// The +/− zoom pair and the rotate strip duplicate gestures that already ship — pinch zooms,
// and a drag anywhere on the world yaws and pitches — so four permanent controls down the
// right edge of a 375px screen is a bad trade, and they are hidden by default. Hidden, not
// deleted: a player who prefers buttons to gestures turns them back on here, and the class is
// applied at boot so a restored preference is in place on the first frame (same rule the
// chase-cam toggle follows). Absent key = off, which is the new default.
const CAM_RAIL_KEY = 'squirrelCamRail';
function camRailOn() {
  try { return localStorage.getItem(CAM_RAIL_KEY) === '1'; } catch { return false; }
}
function setCamRail(on) {
  try { localStorage.setItem(CAM_RAIL_KEY, on ? '1' : '0'); } catch { /* unsaved, still live */ }
  document.body.classList.toggle('camrail', on);
  minimap.layoutTopRight(); // the rail's height feeds the measured top-right stack
  return on;
}
document.body.classList.toggle('camrail', camRailOn());

function syncFollowCamBtn() {
  const b = el('btn-followcam');
  if (!b) return;
  b.classList.toggle('on', followCam);
  b.title = followCam ? 'Chase camera: ON (C)' : 'Chase camera: OFF (C)';
}
function toggleFollowCam() {
  followCam = !followCam;
  try { localStorage.setItem(FOLLOWCAM_KEY, followCam ? '1' : '0'); } catch { /* private mode: the toggle still works, it just won't persist */ }
  syncFollowCamBtn();
  if (typeof ui !== 'undefined' && ui.toast) {
    ui.toast(followCam
      ? '🎥 Chase cam ON. The view drops in behind your squirrel'
      : '🗺️ Chase cam OFF. Back to the isometric view');
  }
}
syncFollowCamBtn(); // reflect the restored preference on the button at boot

// Pitch actually used to place the camera: the player's own pitch, lowered toward the
// horizon by the chase blend. Clamped to the same gameplay band the orbit-drag uses so
// chasing can never push past a framing you could reach by hand.
// Clamped to PITCH_HARD_MIN (17.2°), NOT the 25° manual floor. The chase drop was tuned
// in-game to land at 22.3° with ~0.09 rad of headroom (see the CHASE_PITCH_DROP block above,
// which records the rejected alternatives) — raising the manual floor to 25° must not
// silently re-tune it. The manual floor governs what you can DRAG or KEY the camera to; the
// hard floor governs where a composed assist may put it.
function effectiveCamPitch() {
  if (chaseBlend <= 0) return camPitch;
  return THREE.MathUtils.clamp(camPitch - CHASE_PITCH_DROP * chaseBlend, PITCH_HARD_MIN, PITCH_MAX);
}

const NEAR_MOST = 2.6;
const nearCut = (reach, at) => Math.min(Math.min(reach, at) * 0.3, NEAR_MOST);
const outlook = createOutlook(); let outK = 0, outYaw = 0, outHud = false;   // the first look at a place (outlook.js)
function camOffset(up = 0) {
  const p = effectiveCamPitch() + up;
  const cp = Math.cos(p);
  return new THREE.Vector3(
    Math.sin(camYaw) * cp * camera.reach,
    Math.sin(p) * camera.reach,
    Math.cos(camYaw) * cp * camera.reach,
  );
}
// Recentre the free editor camera on the player + restore the default angle/zoom.
//
// THE OPENING SHOT IS SIZED TO THE MAP. This used to hard-code zoom 1.2 — a gameplay framing,
// about thirty tiles across. On the 44 by 44 tutorial island that is most of the level; on the
// Great Drey, 104 by 104, it is a twelfth of it, so opening the editor on the newest town put
// you nose-first against one platform with no idea where anything was, and the first thing
// anyone did was spin the wheel. Scaling the default so roughly forty tiles fit makes "open the
// editor" show you a neighbourhood on every map instead of a doorstep on the big ones. Clamped
// to the same EDIT_ZOOM band the wheel uses, and never CLOSER than the old 1.2, so small maps
// are framed exactly as before.
function resetEditorCam() {
  editCam = { x: store.me ? store.me.x : 0, y: 0, z: store.me ? store.me.z : 0 };
  camYaw = Math.PI / 4;
  camPitch = camassist.PITCH_DEFAULT;
  const span = Math.max(store.dungeon ? store.dungeon.W : 40, store.dungeon ? store.dungeon.H : 40);
  const z = THREE.MathUtils.clamp(48 / Math.max(40, span), EDIT_ZOOM_MIN, 1.2);
  camZoomBase = z;
  camera.zoom = z;
  camera.updateProjectionMatrix();
}

// EDITOR E2E F26: leaving the editor and coming back used to throw the framing away every time
// (resetEditorCam re-centres on the player at the opening zoom). Coming back to the SAME map now
// resumes the view you left; a different map, or ⌖ View, still re-frames from scratch.
let lastEditView = null;
function resumeEditorCam() {
  const v = lastEditView;
  if (!v || v.zone !== store.currentZoneId) { resetEditorCam(); return; }
  editCam = { ...v.cam };
  camYaw = v.yaw;
  camPitch = v.pitch;
  camZoomBase = v.zoom;
  camera.zoom = v.zoom;
  camera.updateProjectionMatrix();
}

// Screen-relative movement basis for the current camera angle.
function camBasis() {
  const f = { x: -Math.sin(camYaw), z: -Math.cos(camYaw) }; // toward screen-up
  const r = { x: Math.cos(camYaw), z: -Math.sin(camYaw) };  // toward screen-right
  return { f, r };
}

// ── Name tags hold a constant SCREEN size above the resting zoom ─────────────
// Every registry that owns a createNameTag. Listed once, at module scope, because the render
// loop walks it every frame and because "which registries carry a nameplate" is exactly the kind
// of knowledge that gets half-copied into a second pass later (hud.js's HUD_SURFACES registry
// exists for the same reason).
const TAG_REGISTRIES = [store.remotePlayers, store.companions, store.enemies, store.npcs, store.tempPortals];
// Run EVERY frame rather than only when the factor changes: a squirrel that spawns while you are
// zoomed in has to be corrected on its first frame, and a change-gate at this level would leave it
// at full size until the next zoom input. The per-tag cost is one number comparison — applyZoomScale
// early-returns when the factor it already holds is the factor being asked for.
// NAMES THAT DO NOT COLLIDE. Every creature in the fight is named if there is room for it on the screen; one
// whose plate would land on another plate, or on your own, keeps only its bar; if even that will not fit, nothing.
// The one you are aiming at (or the nearest) and a boss come first and always carry their names.
let crowdAt = 0;
const _tagV = new THREE.Vector3(), _tagR = new THREE.Vector3();
function tagRect(sprite, group, wide, tall) { // the plate on screen, in half-heights of the frame
  _tagV.copy(sprite.position).add(group.position); _tagR.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(sprite.scale.x / 2).add(_tagV);
  _tagV.project(camera); _tagR.project(camera);
  const a = camera.aspect || 1.6, half = Math.abs(_tagR.x - _tagV.x) * a;
  return { x0: _tagV.x * a - half * wide, x1: _tagV.x * a + half * wide, y0: _tagV.y, y1: _tagV.y + half * tall };
}
const NO_SHIFT = { position: new THREE.Vector3() };
const rectsMeet = (p, q, ease) => p.x0 < q.x1 - ease && q.x0 < p.x1 - ease && p.y0 < q.y1 - ease && q.y0 < p.y1 - ease;
// A DOOR'S NAME IS NEVER CUT OFF. When its door is on the screen but the sign would run past a side, or under the
// minimap, the sign slides inward just far enough to be read. It hangs from its door otherwise.
const signAt = new THREE.Vector3(), signRight = new THREE.Vector3();
let mapBox = null, mapBoxAt = -1e9;
function keepSignInView(portal, lab) {
  const home = (lab.userData.home ??= { x: lab.position.x, z: lab.position.z });
  signAt.set(home.x, lab.position.y, home.z).applyMatrix4(camera.matrixWorldInverse);
  const deep = -signAt.z, e = camera.projectionMatrix.elements;
  let slide = 0;
  if (deep > 1) {
    const x = signAt.x * e[0] / deep, y = signAt.y * e[5] / deep, hw = lab.scale.x * 0.5 * e[0] / deep, hh = lab.scale.y * 0.5 * e[5] / deep;
    if (Math.abs(x) < 1 + hw * 0.5 && hw < 0.8) {
      const now = performance.now();
      if (now - mapBoxAt > 1000) { mapBoxAt = now; const r = document.getElementById('minimap')?.getBoundingClientRect(); mapBox = r && r.width ? { l: r.left / innerWidth * 2 - 1, r: r.right / innerWidth * 2 - 1, t: 1 - r.top / innerHeight * 2, b: 1 - r.bottom / innerHeight * 2 } : null; }
      let lo = -0.98 + hw, hi = 0.98 - hw;
      if (mapBox && y - hh < mapBox.t && y + hh > mapBox.b) { if (mapBox.l > 0) hi = Math.min(hi, mapBox.l - 0.02 - hw); else if (mapBox.r < 0) lo = Math.max(lo, mapBox.r + 0.02 + hw); }
      slide = (Math.min(Math.max(x, lo), hi) - x) * deep / e[0];
    }
  }
  portal.slide = (portal.slide || 0) + (slide - (portal.slide || 0)) * 0.25;
  signRight.setFromMatrixColumn(camera.matrixWorld, 0);
  lab.position.x = home.x + signRight.x * portal.slide; lab.position.z = home.z + signRight.z * portal.slide;
}
function crowdTags(t) {
  if (t - crowdAt < 0.2 && t >= crowdAt) return;
  crowdAt = t;
  const me = store.me; if (!me) return;
  const near = [];
  for (const en of store.enemies.values()) {
    if (en.data.dead || !en.entity.group.visible) continue;
    const g = en.entity.group.position; let d = Math.hypot(g.x - me.x, g.z - me.z) + (Math.abs(g.y - me.y) > 3 ? 12 : 0);
    if (en._named) d *= 0.8; // (the one already named keeps it unless clearly beaten)
    const hurt = en.data.hp < en.data.maxHp;
    en._named = false;
    if (editor.active) { en.tag.setMode('full'); continue; }
    if (d > 13 && !(hurt && d < 30) && !en.data.boss) { en.tag.setMode('none'); continue; }
    near.push({ en, d: en.data.boss ? d - 100 : en === store.enemies.get(lock.id) ? -1000 : d });
  }
  near.sort((a, b) => a.d - b.d);
  const mine = store.me.tag?.sprite && store.me.entity?.group, taken = [];
  if (mine) {
    // your own name stands aside while a door's sign would lie across it
    const q = tagRect(store.me.tag.sprite, mine, 0.6, 0.34);
    const signs = (store.zoneMeshes?.portals || []).some(({ label }) => label && label.visible && rectsMeet(q, (({ x0, x1, y0, y1 }) => ({ x0, x1, y0: y0 - (y1 - y0) / 2, y1: y0 + (y1 - y0) / 2 }))(tagRect(label, NO_SHIFT, 1, 2 * label.scale.y / label.scale.x)), 0.01));
    store.me.tag.setMode?.(signs ? 'bar' : 'full');
  }
  if (mine) { const q = tagRect(store.me.tag.sprite, mine, 0.6, 0.34); taken.push(q, { x0: (q.x0 + q.x1) / 2 - 0.08, x1: (q.x0 + q.x1) / 2 + 0.08, y0: q.y0 - 0.26, y1: q.y0 }); }
  let first = true, stuffed = false;
  const said = new Set(); // a pack is named once, by the nearest of it; the others show only how hurt they are
  for (const { en } of near) {
    // a row of straw dummies is named once, by the nearest; the rest speak up when they are hit
    if (en.data.type === 'dummy' && en.data.hp >= en.data.maxHp) { if (stuffed) { en.tag.setMode('none'); continue; } stuffed = true; }
    const s = en.tag.sprite, g = en.entity.group, was = en.tag.mode;
    let mode = 'none';
    const full = tagRect(s, g, 0.6, 0.42), bar = tagRect(s, g, 0.5, 0.16);
    const word = en.data.name || en.data.type, plain = !en.data.boss && !en.data.elite && (said.has(word) || omens.count() > 0); // (and while something heavy is coming, only the boss and your target are named)
    said.add(word);
    const straw = en.data.type === 'dummy' && en.data.hp >= en.data.maxHp && lock.id !== en.data.id;   // nobody's fight: it never covers you with its name
    if ((first && !straw) || en.data.boss) { mode = 'full'; en._named = first; first = false; }
    else if (plain) mode = en.data.hp < en.data.maxHp && !taken.some((q) => rectsMeet(q, bar, was === 'bar' ? 0.015 : 0)) ? 'bar' : 'none';
    else if (!taken.some((q) => rectsMeet(q, full, was === 'full' ? 0.02 : 0))) mode = 'full';
    else if (!taken.some((q) => rectsMeet(q, bar, was === 'bar' ? 0.015 : 0))) mode = 'bar';
    en.tag.setMode(mode);
    if (mode !== 'none') taken.push(mode === 'full' ? full : bar);
  }
}
function scaleNameTags() {
  // The frame's width IN WORLD UNITS — the quantity a nameplate's width is actually competing
  // with. Read off the live frustum, so MIN_ASPECT, a rotate and a pinch all feed it for free.
  const frameW = (camera.right - camera.left) / camera.zoom;
  const f = camassist.tagScaleFor(camera.zoom, PLAY_ZOOM, frameW);
  // …and a plate nearer the lens than you normally stand shrinks to match, so one never grows across
  // the screen when scenery has pushed the lens in (own plate) or someone walks up to it (the rest).
  store.me.tag?.applyZoomScale(f * (editor.active ? 1 : lensK));
  const c = camera.position, near = camera.reach * 0.9, near2 = near * near;
  for (const reg of TAG_REGISTRIES) {
    for (const rec of reg.values()) {
      if (!rec.tag) continue;
      const g = rec.group ? rec.group.position : null;
      const d2 = g ? (g.x - c.x) ** 2 + (g.y - c.y) ** 2 + (g.z - c.z) ** 2 : near2;
      rec.tag.applyZoomScale(d2 < near2 ? f * Math.max(0.3, Math.sqrt(d2) / near) : f);
    }
  }
}

// openPeriscope/showPeriZone/loopPeriscope/startPeriCycle/
// stopPeriCycle/closePeriscope/disposeObj3D now live in title.js.

// ONE re-measure entry point, wired to every signal a viewport change can arrive on. Ordered:
// the drawing buffer first, then the frustum that must match its aspect, then the HUD passes that
// measure boxes against the same viewport.
function onViewportChanged() {
  syncRendererSize();
  applyFrustum(); // …including the MIN_ASPECT floor, so a rotate INTO portrait widens the frame
  minimap.syncMinimapCanvas();
  minimap.layoutTopRight();
}
window.addEventListener('resize', onViewportChanged);
// A rotate fires orientationchange BEFORE the new metrics are readable — measure again next frame.
window.addEventListener('orientationchange', () => { onViewportChanged(); requestAnimationFrame(onViewportChanged); });
// iOS: the collapsing toolbar and pinch move the VISUAL viewport without always firing `resize`.
window.visualViewport?.addEventListener('resize', onViewportChanged);
window.visualViewport?.addEventListener('scroll', onViewportChanged);
// The strongest signal of all, and the one that needs no event at all: watch the canvas's own box.
// Whatever moved it — a toolbar, a rotate, a safe-area change, a stylesheet arriving late — this
// sees it. syncRendererSize is idempotent, so overlapping signals cost one string compare.
// Held in a const rather than left anonymous — an observer is kept alive by its observations, and
// hud.js's two observers already follow this shape.
const viewportRo = typeof ResizeObserver === 'function' ? new ResizeObserver(onViewportChanged) : null;
viewportRo?.observe(renderer.domElement);
// …and the first-paint case the observer can pre-date: iOS settles its layout after the initial
// script runs, so measure again on the next frame and once more after the toolbar animation.
//
// THE NOT-BEING-RENDERED CASE — found in verification, not reasoned about. A page that boots in a
// hidden or throttled tab gets NEITHER of the two best signals: requestAnimationFrame and
// ResizeObserver delivery both hang off the update-the-rendering steps, which a hidden page does
// not run. Observed live: the canvas kept a 1x1 buffer from a boot measurement taken before layout
// and nothing corrected it until a real resize arrived. Timers still fire while hidden, and
// visibilitychange fires on the way back, so both are wired and it self-heals when looked at.
requestAnimationFrame(onViewportChanged);
for (const ms of [0, 350]) setTimeout(onViewportChanged, ms);
document.addEventListener('visibilitychange', () => { if (!document.hidden) onViewportChanged(); });
// `load` may ALREADY have fired by the time a module evaluates — check the state, don't only listen.
if (document.readyState === 'complete') onViewportChanged();
else window.addEventListener('load', () => { onViewportChanged(); setTimeout(onViewportChanged, 350); });
window.addEventListener('wheel', (e) => {
  // only zoom when scrolling over the 3D view — let menus/panels (bag, shop, the
  // controls list, minimap) scroll their own content instead of zooming the camera.
  if (e.target !== renderer.domElement) return;
  store.introZoom = null; // player took the wheel — hand them control
  // Clamp the BASE zoom, not the chase-multiplied output — otherwise each wheel tick
  // in chase mode would read back its own CHASE_ZOOM_MULT and ratchet the base upward.
  const before = camZoomBase;
  camZoomBase = THREE.MathUtils.clamp(camZoomBase - e.deltaY * 0.0012, editor.active ? EDIT_ZOOM_MIN : ZOOM_MIN, editor.active ? EDIT_ZOOM_MAX : ZOOM_MAX);
  // …and the pitch auto-reset stands down while they are working the camera. The step is read
  // AFTER the clamp, so a wheel rolled against a stop reports nothing (noteCamInput's zoom branch).
  noteCamInput(Math.abs(Math.log(camZoomBase / before)));
}, { passive: true });

const lights = setupLighting(scene);

// ---------------------------------------------------------------------------
// Game state
// ---------------------------------------------------------------------------
const BASE_SPEED = 7;
const SPRINT_MULT = 1.6; // must match the server's SPRINT_MULT
const JUMP_V = 5.4;      // jump launch velocity
const GRAVITY = 13;
const JUMP_CHARGE_DRAIN = 18;    // client stamina-bar mirror of the server's full-charge cost
// The ground speed the run block computed THIS frame: a leap is never slower than the run it came off. Reset every frame
// that block does not run, so a stale sprint can never leak into a standing leap.
let lastRunSpeed = 0;
const LEAP_TURN = 2.4;
let meStamina = 100; // local sprint-stamina prediction (mirrors the server)
const stamFill = document.getElementById('stam-fill');
// WP-4F: Burrow Dash — client-side mirror of the server's cooldown (server/game.js's
// DASH_COOLDOWN_MS), same "predict so we don't spam a doomed request" role stamina's
// meStamina mirror plays for sprint. The server remains the sole authority either way.
const DASH_COOLDOWN_MS = 7000;
let dashReadyAt = 0; // performance.now() timestamp; 0 = ready
// Locomotion P1 — CLIMBING. The server owns p.elev (server/game.js CLIMB_SPEED/CLIMB_DRAIN);
// the client mirrors those constants only to PREDICT the smooth vertical slide + stamina bar
// between snapshots. Authority is always the server — every latch/mantle/drop transition snaps
// to the {ev,k:'climb'} coords, so drift never accumulates.
const CLIMB_SPEED = 3.2;   // world-Y/sec — must match server CLIMB_SPEED
const CLIMB_DRAIN = 10;    // stamina/sec while moving on the bark — must match server CLIMB_DRAIN
// remote-lerp §2 Phase 2 (enemies only): the fastest authored mob speed (server/enemies.js
// ENEMY_TYPES, surveyed up to 6 u/s) — an enemy walk-cycling at or above this real speed
// saturates at the old "walk" animation rate; standing still settles at the old "idle" rate.
const ENEMY_ANIM_SPEED_REF = 6;
const GLIDE_DRAIN = 5;         // stamina/sec — must match server GLIDE_DRAIN (bar prediction); was 15
const GLIDE_SINK_BASE = 1.4;   // world-Y/sec descent at neutral pitch (was 2.2 — gentler = longer/farther glides)
const GLIDE_SINK_DIVE = 1.4;   // extra sink at full dive (W): 2.8 u/s — trades height for speed
const GLIDE_SINK_FLOAT = 0.3;  // sink shaved at full float (S): 1.1 u/s — floats, still > server 0.9 floor (the anti-hover invariant)
const GLIDE_DIVE_KICK = 6;     // downward velocity a mid-glide Belly Flop tap kicks into (the slam-dive out of a glide — see trySendAbility)
const GLIDE_DRIFT = 7.0;       // forward drift u/s at neutral pitch (server caps at 1.2× walk = 8.4)
const GLIDE_YAW_RATE = 2.2;
const GLIDE_REPORT_DY = 0.25;    // world-Y of descent that makes a report worth sending (~180 ms at the neutral 1.4 u/s sink; ~90 ms in a full dive; ~227 ms on a full float)
const GLIDE_REPORT_MAX_MS = 250; // ...and never go quieter than this. 56% of the 444 ms the server's ceiling needs to catch an honest glider — the margin absorbs a dropped packet plus RTT.

// ws now lives (privately) in net.js — nothing outside net.js ever touched it directly.
// myId/joined/worldSeed/dungeon/zoneMeshes/minimapBase/me/remotePlayers/enemies/npcs/
// loots/nodes/chests/tempPortals/effects/bonkPulses/projectiles/boomerangs/acornIndex/
// acornMeshes/latestQuestMarkers all moved to state.js's `store` (WP-4A) — net/entities/
// hud/minimap/fx all need the SAME live references, not a per-module copy.

// camShake now lives at store.camShake (state.js) — net.js's handleEvent writes it
// on hit/bonk, this file's animate() loop reads + decays it every frame.

// audio needs one user gesture to unlock
for (const evName of ['keydown', 'mousedown', 'touchstart']) {
  window.addEventListener(evName, () => {
    unlockAudio();
    // #-music: the main theme is the title screen's piece, and this is the earliest moment
    // a browser will let anything sound. Gated on the title screen still being up, because
    // the same gesture can be the one that dismisses it — in which case loadZone's
    // setZoneMusic is a beat away and starting a title track first would be a stutter.
    try {
      const t = document.getElementById('title-screen');
      if (t && t.style.display !== 'none') setTitleMusic();
    } catch (e) { /* no DOM (tests) */ }
  }, { once: true });
}

// WP-3 idle-life: the squirrel comes alive when left alone. `lastActivityAt` is stamped on ANY input
// (below) and whenever the local player is actually doing something (in the animate loop); when it's
// been quiet longer than `nextIdleGap` (a fresh random 20–40s each cycle, so the timing feels
// organic — L1) the client asks the server for a fidget. The server RE-VALIDATES real idleness and
// rolls the fidget so every viewer sees the same one. `idleFidgetCount` escalates to a curl-nap after
// a few fidgets (~2–3 min parked — L5).
let lastActivityAt = performance.now();
let nextIdleGap = 20000 + Math.random() * 20000;
let idleFidgetCount = 0;
for (const evName of ['keydown', 'mousedown', 'touchstart', 'wheel']) {
  window.addEventListener(evName, () => { lastActivityAt = performance.now(); idleFidgetCount = 0; }, { passive: true });
}

// state.js's `charState` (imported above as `state`) holds inv/equip/quests/profs/etc.

let followTarget = null; // id of a squirrel you're auto-following (#8); cleared on manual move

// Mirrors server/game.js's melee constants (not exported cross-runtime, so kept in sync
// by hand) — used by the aim-assist halo (Fix 2) to replicate the server's target pick.
const ATTACK_RANGE = 2.8;
const ATTACK_ARC_DOT = 0.2;

// Shared enemy-target search: the nearest live, non-burrowed, roughly-same-layer enemy
// within `range`, optionally gated by a facing arc and/or line-of-sight. Reused by (a)
// the strafe auto-aim below (turns the swing to face the nearest enemy — unchanged
// behavior: generous fixed radius, no arc, no LOS) and (b) the aim-assist halo (Fix 2),
// which needs the server's actual per-weapon range/arc/LOS so the preview never lies
// about what a swing would hit.
function nearestEnemyTarget(range, { arc = false, aoeSweep = false, los = false } = {}) {
  const fx = Math.sin(store.me.rot), fz = Math.cos(store.me.rot);
  let best = null;
  let bestD = Infinity;
  for (const en of store.enemies.values()) {
    if (en.data?.dead || en.data?.burrowed) continue;
    const g = en.entity.group.position;
    const dx = g.x - store.me.x, dz = g.z - store.me.z;
    const d = Math.hypot(dx, dz);
    if (d > range || d >= bestD) continue;
    if (Math.abs((g.y || 0) - store.me.y) > 2) continue; // roughly the same floor/deck
    if (aoeSweep) {
      if (d > 0.6 && (dx * fx + dz * fz) / d < -0.17) continue; // forward ~200° sweep
    } else if (arc && d > 0.4 && (dx / d) * fx + (dz / d) * fz < ATTACK_ARC_DOT) continue;
    if (los && store.dungeon && !hasLineOfSight(store.dungeon, store.me.x, store.me.z, g.x, g.z)) continue;
    bestD = d;
    best = en;
  }
  return best;
}

// Aim-assist halo (Fix 2): which enemy the LOCAL player's attack would hit RIGHT NOW,
// replicating server/game.js's handleAttack target-selection per equipped weapon type.
// LOCAL-ONLY preview — never sent to the server, never seen by other players.
function computeAimAssistTarget() {
  if (!store.joined || store.me.dead || !store.dungeon || editor.active || ui.anyWindowOpen()) return null;
  const wbase = state.equip.weapon ? BASES[state.equip.weapon.b] : null;
  if (wbase?.aoe) return nearestEnemyTarget(wbase.range || 7, { aoeSweep: true, los: true });
  if (wbase?.ranged) return nearestEnemyTarget(wbase.range || 9, { arc: true, los: true });
  return nearestEnemyTarget(ATTACK_RANGE, { arc: true });
}
// acornStates now lives (privately) in entities.js — only setupAcorns ever read it.
const worldGroup = { current: null };

// minimap canvas/zoom/legend chrome, layoutTopRight, and syncMinimapCanvas now live
// in minimap.js.
const chatInput = el('chat-input');
// ONE writer for "is the chat input open". It used to be four hand-rolled
// display/focus/blur triplets, and the touch ✕ would have made it five — which is how the
// input and its close button drift apart. On touch the ✕ shows with the input; on desktop it
// stays hidden, because Escape already closes chat there and a phone is the only device with
// no Escape at all. THAT is the bug this fixes: chat opened with 💬, sent with the soft
// keyboard's Go, and then had no way to close — the input sat over the HUD for the session.
function setChatOpen(open, { clear = false } = {}) {
  // Clearing the line disarms the whisper prefill with it — ONE writer for "this composed line is
  // gone", so the send path, Escape and the touch ✕ cannot disagree about whether a target is
  // still armed. (Declared beside globalChatMode, the other chat-composition mode.)
  if (clear) { chatInput.value = ''; whisperArmed = null; }
  chatInput.style.display = open ? 'block' : 'none';
  el('chat-close').style.display = open && document.body.classList.contains('touch') ? 'block' : 'none';
  if (open) chatInput.focus();
  else chatInput.blur();
}
el('chat-close').addEventListener('click', () => setChatOpen(false, { clear: true }));
// mutedPlayers now lives at store.mutedPlayers (state.js) — net.js's handleChat reads it, the
// /mute and /unmute chat commands below write it OPTIMISTICALLY, and net.js's `muted` frame
// overwrites it with the server's authoritative list. X-10: it is a cache of char.muted, not the
// mute list itself. The list itself is server-side and persisted.
let globalChatMode = false;       // /g toggles whether your messages go server-wide
// The player-menu whisper prefill's target, or null. Set by #pm-whisper, read by the Enter
// handler, cleared by setChatOpen's `clear`. See the pm-whisper binding for why the target is
// carried as state rather than re-parsed out of the typed line.
let whisperArmed = null;
// The one place the prefill's shape is written down. Both the writer (#pm-whisper) and the reader
// (the Enter handler) go through it, so "what a prefilled whisper looks like" cannot drift into
// two spellings that almost match.
const whisperPrefix = (name) => `/w ${name} `;

ui.initUI({
  askForEnding: () => { store.endingOwed = true; },
  // portraits in the menus (portrait.js): you on the bag page, the felled creature in the bestiary
  portraitMe: (canvas) => mountMe(canvas, state.myLook, state.equip, animateSquirrel),
  portraitBeast: (canvas, type) => creature(canvas, type),
  portraitChampion: (canvas, look, eq, turn) => champion(canvas, look, eq, turn),
  send: net.netSend,
  state,
  // CRAFT UI: the acorn purse, live. A recipe's acorn cost is a NEED like any material, so the
  // bench's needs chips have to read the same number the top bar shows. It lives on store.me
  // (mirrored off every 'stats'/'inv') rather than on charState, hence the accessor: nothing on
  // the wire changes, and ui.js keeps its one rule of never importing game state directly.
  acorns: () => store.me.acorns || 0,
  // W11-E1: clicking the panel's attack slot must be indistinguishable from pressing its key,
  // so it queues the swing rather than sending anything itself — the render loop's one attack
  // block still owns the cooldown gate, the aim-assist target and the {t:'attack'} send.
  attack: () => { attackQueued = true; },
  // Holding the panel's block slot is the SAME hold as the key: it only sets the flag that the
  // one blocking expression in the render loop reads, so the sprint/dead/glide/typing/menu/editor
  // guards, the tuck pose and the d[5] wire element are all shared with `2`, B and the touch 🛡️.
  setBlockHeld: (on) => { blockSlotPointerHeld = on; },
  settings: {
    getBrightness: () => lights._brightness ?? 1,
    getBrightnessRange: () => [BRIGHTNESS_MIN, BRIGHTNESS_MAX],
    setBrightness: (v) => {
      const b = setBrightness(lights, v);
      localStorage.setItem('squirrelBrightness', String(b));
      return b;
    },
    getAudio: () => getAudioState(),
    setMasterVolume: (v) => setMasterVolume(v),
    // Category sliders: 0% is that category's mute, so we also flip the engine on/off as
    // the slider crosses zero (no point running its oscillators when fully attenuated).
    setMusicVolume: (v) => { const r = setMusicVolume(v); setMusicEnabled(r > 0); return r; },
    setAmbienceVolume: (v) => { const r = setAmbienceVolume(v); setAmbienceEnabled(r > 0); return r; },
    setSfxVolume: (v) => setSfxVolume(v),
    setMute: (m) => setMute(m),
    setAmbient: (on) => setAmbient(on),
    getPitchAssist: () => pitchAssistOn(),
    setPitchAssist: (on) => setPitchAssist(on),
    getCamRail: () => camRailOn(),
    setCamRail: (on) => setCamRail(on),
    // PHONE HUD: chase camera as a Settings switch, since that HUD drops the 🎥 button. The same
    // toggleFollowCam the button and the C key run, so all three stay one state.
    getFollowCam: () => followCam,
    setFollowCam: (on) => { if (!!on !== followCam) toggleFollowCam(); return followCam; },
    getInvertY: () => invertLookY(),
    setInvertY: (on) => setInvertLookY(on),
    // LIVING DREY P2 — ambient NPC chatter (the speech bubbles townsfolk pop unprompted). The
    // pref lives in fx.js next to the bubble it suppresses, so there is exactly one reader.
    getAmbientChatter: () => fx.ambientChatterOn(),
    setAmbientChatter: (on) => fx.setAmbientChatter(on),
  },
  // CONTROLS TOGGLE: a reader + a setter, not the old one-way show(). Both are hud.js's
  // shared functions, so the Settings checkbox, the card's ✕ and the `?` hotkey are literally
  // the same code path — see the controls-helper visibility block in hud.js.
  hints: {
    enabled: hud.controlsHintOn,
    set: hud.setControlsHint,
  },
  account: {
    name: () => store.me.name || 'Sqwirl',
    level: () => store.me.level,
    zone: () => el('zone-label').textContent || 'The Drey',
    save: () => net.netSend({ t: 'save' }),
    // SAVE THIS SQWIRL: net.js's own latch (set from the server's `welcome`, cleared by a
    // successful claim), read through the same accessor the rest of this card uses so ui.js keeps
    // its rule of never importing game state directly.
    guest: () => net.playingAsGuest(),
    logout: () => {
      localStorage.removeItem('squirrelResume');
      location.reload();
    },
  },
  // SAVE THIS SQWIRL: the claim frame is net.js's, because it carries a credential (see
  // net.sendClaim). `name` is null when the player left it unchanged.
  claim: (name, pass) => net.sendClaim(name, pass),
  gearSummaryHtml: () => {
    const t = gearTotals(state.equip);
    const ap = 2 * store.me.level;
    const min = (t.dmgMin || FIST_DMG_MIN) + ap;
    const max = (t.dmgMax || FIST_DMG_MAX) + ap;
    const dps = Math.round(computeSpecs({ level: store.me.level, equip: state.equip }).offense.effDps); // (the Specs page's own number)
    const mit = Math.round(armorMitigation(t.armor || 0, store.me.level) * 100);
    const bits = [];
    const chip = (icon, big, small) => `<span class="gear-chip">${icon ? `<svg aria-hidden="true"><use href="#i-${icon}"/></svg>` : ''}<b>${big}</b> ${small}</span>`;
    bits.push(chip('weapon', `${min} to ${max}`, 'a hit'), chip('', dps, 'damage a second'));
    bits.push(chip('', `${((BASE_CRIT + (t.critChance || 0)) * 100).toFixed(1)}%`, 'crit'));
    bits.push(chip('shield', t.armor || 0, mit ? `armor, blocks ${mit}%` : 'armor'));
    const capped = cappedGearStats(state.equip); // GEAR_TOTAL_CAPS: show the capped total and say so
    if (t.moveSpeed) bits.push(chip('', `+${Math.round(t.moveSpeed * 100)}%`, `move${capped.moveSpeed !== undefined ? ' (capped)' : ''}`));
    if (t.regen) bits.push(chip('', `+${t.regen.toFixed(1)}`, `regen`));
    if (t.findRadius) bits.push(chip('', `+${t.findRadius.toFixed(1)}`, `pickup`));
    if (t.xpBonus) bits.push(chip('', `+${Math.round(t.xpBonus * 100)}%`, `xp${capped.xpBonus !== undefined ? ' (capped)' : ''}`));
    if (t.lifesteal) bits.push(chip('', `+${Math.round(t.lifesteal * 100)}%`, `lifesteal`));
    return bits.join('');
  },
  // #36: the Character Specs sheet. Feeds computeSpecs (shared/items.js — the same helper the
  // flows test verifies) live client state: level/hp/acorns/xp off store.me, equip/maxStamina off
  // charState, current stamina from the local prediction (meStamina), deepest from depthsState.
  // Nothing here needs a wire field sendStats doesn't already ship.
  specsData: () => computeSpecs({
    level: store.me.level,
    equip: state.equip,
    hp: store.me.hp, maxHp: store.me.maxHp,
    stamina: meStamina, maxStamina: state.maxStamina,
    xp: store.me.xp, xpNeeded: store.me.xpNext,
    acorns: store.me.acorns,
    deepest: Math.max(store.depthsState.deepest, store.depthsState.deepestSession),
    summited: store.me.summited,
    mountainlord: store.me.mountainlord,
    dashUnlocked: store.me.burrowDash,
  }),
  enemyName: (t) => hud.enemyName(t), zoneName: (z) => ZONE_DEFS[z]?.name, // the names a quest's goal line is written with
  // WP-3B: click-to-track wiring for ui.renderTracker() — setTrackedQuest/
  // trackedQuestId are defined further down (function hoisting covers the
  // former; the latter is only read inside this closure, after module init).
  quests: {
    onTrack: (id) => {
      minimap.setTrackedQuest(id);
      minimap.recomputeQuestObjectiveTargets(); // don't wait ~500ms for the minimap dots + waypoint to catch up
      ui.renderTracker();
    },
    trackedId: () => store.trackedQuestId,
    // THE STALL HINT outside the tutorial: the tracked quest that has seen no progress for 60 s of
    // focused play, or null. coach.js runs the clock (its focused clock, its pauses); the tracker
    // draws the quiet line and the journal marks the page.
    stalledId: () => coach.stalledQuestId(),
  },
});
// …and the stall hint's two side effects, which coach.js cannot perform itself (it imports neither
// net.js nor ui.js): RESET THIS STEP asks the server to re-issue the tutorial beat's quest state
// ({t:'qreset'}, the one additive client frame this adds; quests.js resetTutorialStep), and a
// tracked quest going stale or un-stale redraws the tracker.
coach.setHooks({
  sendReset: (id) => net.netSend({ t: 'qreset', id }),
  questStallChanged: () => ui.renderTracker(),
});

// ---------------------------------------------------------------------------
// Chat + HUD helpers
// ---------------------------------------------------------------------------
// addChat/showSpeechBubble/createSpeechBubble/updateSpeechBubbles now live in fx.js.

// handleChat now lives in net.js.

// updateTorchLight now lives in hud.js.
// tutorialTip/hideTutorialTip now live in hud.js.
// hideControlsHint/showControlsHint now live in hud.js.
// updateStatsUI now lives in hud.js.
// updateDepthsHud now lives in hud.js (depthsState lives at store.depthsState).

window.addEventListener('resize', minimap.layoutTopRight); // breakpoint changes reflow the whole stack
el('depths-dare-btn').addEventListener('click', () => {
  const btn = el('depths-dare-btn');
  if (btn.disabled) return;
  // HZ-D: no new server verb — the Dare is (and stays) a chat command.
  net.netSend({ t: 'chat', text: '/dare' });
});

// showZoneBanner now lives in hud.js.

// ---------------------------------------------------------------------------
// Entity management
// ---------------------------------------------------------------------------
// Every spawnX/removeX function now lives in entities.js (init injects `scene`).

// spawnProjectile/spawnBoomerang/spawnDamageNumber/spawnAcornSparkle/
// spawnQuestCompleteBurst/onQuestComplete/spawnTelegraph/makeCarvingSprite/
// clearCarvings/spawnCarvings now live in fx.js.

// ---------------------------------------------------------------------------
// Zone loading
// ---------------------------------------------------------------------------
// Free a zone group's GPU geometries + materials before dropping it (C1: clearZone used
// to only scene.remove() the world group, leaking every old zone's meshes into VRAM on
// each portal hop). Module-scope shared assets (actorMaterial/glowMaterial) are tagged
// userData.shared and skipped so living entities aren't broken.
function disposeZoneTree(root) {
  root.traverse((o) => {
    if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose();
    if (o.customDepthMaterial) o.customDepthMaterial.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (m.userData?.shared) continue;
      if (m.map) m.map.dispose();
      for (const x of m.ownTextures || []) x.dispose();   // what a painted surface reads (world.js)
      m.dispose();
    }
  });
}
function clearZone() {
  aimHalo.visible = false; // Fix 2: never point the halo at an enemy from the zone we just left
  questBeacon.visible = false; // WP-3B: same — objective positions don't carry across a portal hop
  fx.clearCarvings();
  for (const rp of store.remotePlayers.values()) { scene.remove(rp.entity.group); disposeActor(rp.entity.group); }
  store.remotePlayers.clear();
  for (const cc of store.companions.values()) { scene.remove(cc.entity.group); disposeActor(cc.entity.group); } // #43
  store.companions.clear();
  for (const en of store.enemies.values()) scene.remove(en.entity.group);
  store.enemies.clear();
  for (const n of store.npcs.values()) { scene.remove(n.entity.group); disposeActor(n.entity.group); }
  store.npcs.clear();
  closeCrowd(); clearStoryFires(scene);
  for (const l of store.loots.values()) scene.remove(l.marker);
  store.loots.clear();
  for (const n of store.nodes.values()) scene.remove(n.mesh);
  store.nodes.clear();
  for (const c of store.chests.values()) scene.remove(c.mesh);
  store.chests.clear();
  for (const tp of store.tempPortals.values()) scene.remove(tp.group);
  store.tempPortals.clear();
  for (const m of Object.values(store.acornMeshes)) {
    if (m) scene.remove(m);
  }
  store.acornMeshes = { normal: null, golden: null };
  for (const fx of store.effects) {
    scene.remove(fx.sprite);
    if (fx.extra) scene.remove(fx.extra);
  }
  store.effects.length = 0;
  strike.clear(); omens.clear(); ghost.clear();
  if (worldGroup.current) {
    disposeZoneTree(worldGroup.current); // C1: free the old zone's geometries/materials (was leaking to VRAM)
    scene.remove(worldGroup.current);
    worldGroup.current = null;
  }
}

function loadZone(z) {
  clearZone();
  const sealBanner = document.getElementById('zone-seal-banner');
  if (sealBanner) sealBanner.style.display = 'none'; // seal is per-zone; re-armed by 'seal' events
  maybeEnding(store.currentZoneId, z.id);
  store.currentZoneId = z.id;
  if (Array.isArray(z.visited)) store.visited = z.visited; // W8: mirror the server's discovered-zone list for the World Map
  setZoneAmbience(z.id); // #19: crossfade the generative per-zone soundscape (client-only, no-op if same zone)
  setZoneMusic(z.id);    // #-music: crossfade the per-zone soundtrack (client-only, no-op if same zone)
  store.currentZoneLv = z.lv || 0; // LP2: track what we just built so a later 'zoneupdated' can tell if it's stale
  store.knownLevelLv.set(z.id, z.lv || 0);
  if (z.id !== 'firsthollow') coach.leaveNook();
  if (z.id === 'drey') coach.field('dreyarrive');
  store.nodeTypesInZone = new Set(z.nodes.map((n) => n.type));
  store.dungeon = generateZone(z.id, store.worldSeed);
  const built = buildZoneMeshes(store.dungeon, z.id, scene);
  worldGroup.current = built.group;
  store.zoneMeshes = built;
  if (z.id === 'boughmarket') openCrowd(store.dungeon, scene, createSquirrel, applyNpcProps);
  // THE BOLTED DOOR is applied at BUILD time, not on the flip: a player who arrives in the nook
  // without `tutorialDone` must never see the exit at full brightness for even one frame, and a
  // veteran (or a player who re-enters after earning it) must never see it dim. The frame loop's
  // watcher below handles only the TRANSITION; this handles the state.
  applyPortalGates(built, coachFlags());
  applyPalette(scene, lights, built.palette);
  store.minimapBase = buildMinimapBase(store.dungeon, store.currentZoneId);

  store.me.x = z.x;
  store.me.z = z.z;
  // arrive on the story the server placed us on (a door's toElev — e.g. the Oak's
  // second-storey gallery), not the ground layer. Fall back to ground if unsent.
  store.me.y = z.elev ?? entityY(z.x, z.z);

  // each spawn is isolated: one bad entity (peer/enemy/npc) is skipped, never
  // aborting the whole zone load (which would leave you stuck on the loader).
  const safe = (fn, arg) => { try { fn(arg); } catch (e) { console.error('zone spawn failed:', e); } };
  for (const p of z.players) safe(entities.spawnRemotePlayer, p);
  for (const c of z.companions || []) safe(entities.spawnCompanion, c); // #43: hired sqwarriors
  for (const e of z.enemies) safe(entities.spawnEnemy, e);
  for (const l of z.loots) safe(entities.spawnLoot, l);
  for (const n of z.nodes) safe(entities.spawnNode, n);
  for (const c of z.chests || []) safe(entities.spawnChest, c);
  for (const t of z.tports || []) safe(entities.spawnTempPortal, t); // WP-2E: standing temp return portals
  for (const n of z.npcs) safe((nn) => (nn.kind === 'station' ? entities.spawnStationMesh(nn) : entities.spawnNpc(nn)), n);
  store.dreyCarvings = z.carvings || [];
  fx.spawnCarvings(store.dreyCarvings);
  entities.setupAcorns(z.acorns);
  hud.showZoneBanner(z.name, z.lvl);
  // WP-2B (#12): the Depths HUD cluster — landing/affix/wardenDown all live on the
  // zonePayload, refreshed on every zone load (initial join AND travel/descent).
  store.depthsState.landing = z.landing ?? null;
  store.depthsState.affix = z.affix || null;
  store.depthsState.wardenDown = !!z.wardenDown;
  if (store.depthsState.landing != null) store.depthsState.deepestSession = Math.max(store.depthsState.deepestSession, store.depthsState.landing);
  // the server now sends the PERSISTED deepest in stats (WP-2B lead fix) — see updateStatsUI
  else { store.depthsState.dareStacks = 0; store.depthsState.diveBonus = 1; } // server clears both on leaving the Depths
  hud.updateDepthsHud();
  el('boss-bar').style.display = 'none';
  if (hud.getTorchLight() && store.me.entity) store.me.entity.group.add(hud.getTorchLight()); // survives zone swaps
  if (store.joined) sfx.portal();
  // Arrival fade: snap to black, warm the incoming zone's shaders, then reveal. SH1 puts
  // warmScene() in the middle — the black is held until the new zone's programs are
  // compiled, so the driver is paid HERE instead of freezing the first visible frame.
  //
  // Travel keeps the 0.7s ease-in it always had. The initial join snaps the black off
  // with no transition instead: loadZone runs while the title screen still covers the
  // canvas, but net.js hides it a few lines later — possibly mid-warm, while nothing is
  // being drawn — so the black is only there to cover that gap, and the first world frame
  // must arrive exactly as it always did rather than through a fade the join never had.
  const fade = el('zone-fade');
  const reveal = store.joined ? 'opacity 0.7s' : 'none';
  const travelled = store.joined;   // (asked now: by the time the black lifts, a first join has joined too)
  fade.style.transition = 'none';
  fade.style.opacity = '1';
  warmScene().then(() => requestAnimationFrame(() => {
    // FIRST LOAD: on a brand-new squirrel's arrival the black lifts slowly UNDER the act card
    // instead of snapping, and the intro swoop restarts on the same frame so it is seen rather
    // than spent in the dark. arrival.worldReady hands back `reveal` untouched for everyone else.
    fade.style.transition = arrival.worldReady(reveal);
    fade.style.opacity = '0';
    if (arrival.active() && store.introZoom) store.introZoom.t0 = performance.now();
    if (travelled && store.dungeon && !editor.active && !finale.on) { const at = worldToTile(store.me.x, store.me.z), low = outlook.begin(z.id, store.dungeon, at.tx, at.ty, camYaw, prefersReducedMotion(), store.me.y); if (low && !store.me.moving) store.me.rot = camYaw + outlook.turn + Math.PI + 0.5; }   // (your squirrel looks where you do, a little side on)
  }));
}

// SH1 — compile the programs the CURRENT scene needs, before anything tries to render it.
//
// Deliberately mechanism-level: it compiles whatever materials the scene actually holds at
// the moment it runs, walking the live graph. It knows nothing about which props, actors or
// palettes exist, so art changes on other branches need no bookkeeping here.
//
// renderer.compile() creates every program the scene needs. That part is cheap: it only
// issues compileShader/linkProgram, which drivers queue and service on their own threads.
// The expensive half is the JOIN — the first call that needs a result blocks until the
// driver is finished. We do both halves here, deliberately, one program at a time:
//
//   • KHR_parallel_shader_compile present (every current desktop/mobile GPU driver):
//     program.isReady() answers without blocking, so we simply wait for the driver to
//     finish on its own threads and the join costs nothing.
//   • Extension missing (ANGLE/SwiftShader — software rendering, headless CI, old
//     drivers): isReady() reports true straight away and the join is real work. Paying it
//     one program per macrotask keeps each join its own short task instead of collapsing
//     a dozen of them into one multi-second frame, and it happens under the fade.
//
// We reach through renderer.properties / program.getUniforms() because that is the only
// way to force a program's first use without drawing it — it is the same surface three's
// own compileAsync() uses internally (properties.get(material).currentProgram.isReady()).
//
// The cap exists so a slow or broken driver can never strand a player on a black screen:
// past it we lift the fade and accept whatever hitch is left.
const WARM_CAP_MS = 4000;
const nextTask = () => new Promise((r) => setTimeout(r, 0));
let warming = false; // true while the fade is up and the scene is not safe to draw yet
// Leaving a zone frees its materials, and three.js throws a program away with the last material that used it: so walking
// back through a door you had just come out of built the same programs again, a second and a half of black every time.
// Holding one extra use of each keeps it. A program is a few hundred kilobytes; the cap is for a very long tour.
const joined = new WeakSet();   // programs whose first use has been paid for
const kept = new WeakSet(), KEEP_PROGRAMS = 240;
let keptCount = 0;
function keepPrograms() {
  for (const p of renderer.info.programs) if (!kept.has(p) && keptCount < KEEP_PROGRAMS) { kept.add(p); p.usedTimes++; keptCount++; }
}
let warmSeq = 0;     // so a zone load that lands mid-warm doesn't get its flag cleared by the old one
async function warmScene() {
  const t0 = performance.now();
  const seq = ++warmSeq;
  warming = true;
  try {
    let materials;
    try {
      strike.warm();
      finish.aim();                       // compile for the target the frame is really drawn into
      materials = renderer.compile(scene, camera);
      renderer.setRenderTarget(null);
    } catch (e) {
      // A warm-up failure must never block a zone load — worst case we hitch like before.
      console.warn('shader warm-up skipped:', e);
      return;
    }
    keepPrograms();
    for (const m of materials) {
      if (performance.now() - t0 > WARM_CAP_MS) break;
      try {
        const program = renderer.properties.get(m)?.currentProgram;
        if (!program || joined.has(program)) continue;   // hundreds of materials share a few dozen programs, and every pause below is 4 ms
        joined.add(program);
        while (!program.isReady() && performance.now() - t0 < WARM_CAP_MS) await new Promise((r) => setTimeout(r, 8));
        program.getUniforms(); // three's onFirstUse(): the driver join, alone in this task
      } catch (e) { /* one bad material must never strand the fade */ }
      await nextTask(); // hand the frame back between programs
    }
  } finally {
    // ALWAYS clear — a stuck flag would leave a black screen forever — but only if a newer
    // zone load hasn't already started its own warm.
    if (seq === warmSeq) warming = false;
  }
}

// Rebuild ONLY the world geometry from the (possibly edited) dungeon, keeping every
// entity in place — the level editor uses this to preview edits without a full reload.
//
// C1, second half: this path used to `scene.remove` the outgoing world group WITHOUT
// disposing it, while clearZone (the zone-travel path) has disposed since C1 landed. The
// asymmetry was the bug: buildZoneMeshes allocates every geometry/material fresh on each
// call, so each remesh orphaned the previous zone's GPU buffers to VRAM — and remesh is
// the EDITOR's hot path (afterEdit → ctx.remesh() fires once per tile the paint cursor
// crosses), so a normal editing session leaks hundreds of zone-sized allocations while
// window.__renderInfo().geometries climbs monotonically. Disposing here makes the two
// paths symmetric: geometries live exactly as long as the group that owns them.
// Safe for the same reason clearZone is: module-scope shared assets are tagged
// userData.shared and skipped, and living entities are parented to `scene`, not to
// worldGroup.
function remeshWorld() {
  if (worldGroup.current) {
    disposeZoneTree(worldGroup.current);
    scene.remove(worldGroup.current);
  }
  const built = buildZoneMeshes(store.dungeon, store.currentZoneId, scene);
  worldGroup.current = built.group;
  store.zoneMeshes = built;
  applyPortalGates(built, coachFlags()); // an editor/geometry rebuild must not un-bolt the door
  applyPalette(scene, lights, built.palette);
  store.minimapBase = buildMinimapBase(store.dungeon, store.currentZoneId);
}

// THE BRICK-SCOPED REMESH (P12-2 P2, plan §6.4.2). Same contract as remeshWorld — the live
// dungeon is the truth, the scene is brought back into agreement with it — but it touches only
// the brick InstancedMeshes of the zone group that is already standing. The editor calls it for
// brick strokes; nothing else does, and if the zone has never been built it falls back to the
// full path rather than quietly doing nothing. The minimap raster is deliberately NOT rebuilt:
// bricks do not appear on it (see editor.js afterEdit for the whole scope argument).
function remeshBricks() {
  if (!worldGroup.current || !store.zoneMeshes) { remeshWorld(); return; }
  rebuildBrickMeshes(store.dungeon, store.zoneMeshes);
}

fx.init({ scene, camera });
// MOTION BUILD: the landing dust, for every sqwirl motion.js sees touch down (local, remote,
// companion). Only where the squirrel is actually drawn: a hidden (dead, culled) one kicks nothing up.
motionHooks.land = (e, k) => { if (e.group.visible) { const p = e.group.position; fx.spawnLandDust(p.x, p.y, p.z, k); pawSound(e, 'land', Math.min(1, 0.35 + k * 0.6)); } };
store.hear = (x, z) => spatialAudio(x, z); // net.js places other people's blows with it
motionHooks.skid = (e, k) => { if (e.group.visible) { const p = e.group.position; fx.spawnLandDust(p.x, p.y, p.z, 0.35 * k); pawSound(e, 'land', 0.3 * k); } };
strike.init(scene);
omens.init(scene, (x, z) => (store.me && Math.hypot(x - store.me.x, z - store.me.z) < 12 ? resolveHeight(store.dungeon, x, z, standLayerH()) : null) ?? entityY(x, z));
motionHooks.swipe = strike.swipe;
motionHooks.step = (e) => { if (e.group.visible) { const p = e.group.position, r = e.group.rotation.y; fx.spawnLandDust(p.x - Math.sin(r) * 0.4, p.y, p.z - Math.cos(r) * 0.4, 0.2); } };
// PAWSTEPS (pawsteps.js, audio.js sfx.step): what the feet are heard to do. Your own are close and quiet;
// anybody else's come from where they are, and only from near by.
let othersAt = 0;
motionHooks.paws = (e, from, to, gallop, speed) => { if (pawDown(from, to, gallop)) pawSound(e, 'step', gallop ? 0.62 : 0.22 + Math.min(0.22, speed * 0.035)); };
motionHooks.claw = (e) => pawSound(e, 'claw', 0.6);
function pawSound(e, what, gain) {
  if (!store.joined || document.hidden || !e.group.visible) return;
  const p = e.group.position;
  let place = { pan: 0, gain };
  if (e !== store.me.entity) {
    const d = Math.hypot(p.x - store.me.x, p.z - store.me.z), now = performance.now() / 1000;
    if (d > EARSHOT || now - othersAt < OTHERS_GAP) return;
    othersAt = now;
    place = { pan: spatialAudio(p.x, p.z)?.pan || 0, gain: gain * 0.7 * (1 - d / EARSHOT) };
    if (place.gain < 0.04) return;
  }
  if (what === 'claw') sfx.claw(place);
  else sfx[what](groundAt(store.dungeon, store.currentZoneId, p.x, p.z, p.y), place);
}
// A FIRE CRACKLES when you stand by it: the nearest one in earshot spits now and then.
const FIRE_EARSHOT = 9;
let spitAt = 0;
function fireSound(now) {
  if (now < spitAt) return;
  spitAt = now + 160 + Math.random() * 520;
  let best = null, bd = FIRE_EARSHOT;
  const story = litFire();
  for (const f of [...(worldGroup.current?.userData.fires || []), ...(story ? [story] : [])]) {
    const d = Math.hypot(f.x - store.me.x, f.z - store.me.z, (f.y - store.me.y) * 0.7);
    if (d < bd) { bd = d; best = f; }
  }
  if (best) sfx.crackle({ pan: (spatialAudio(best.x, best.z)?.pan || 0) * 0.7, gain: 0.75 * (1 - bd / FIRE_EARSHOT) });
}
motionHooks.impact = (x, y, z, k) => { fx.spawnLandDust(x, y, z, k); strike.ring(x, y, z, 1.9 * k); }; // THE WEAPONS BUILD: a heavy weapon's blow kicks up dust (weaponpose.js weaponFx)
// X-5 adds `partyIds` to the injected context: the minimap's player diamonds ring party
// members in the party green. It's injected rather than imported because hud.js already
// imports minimap.js (layoutTopRight) — a direct `import { partyIds } from './hud.js'`
// would close that into a cycle, and minimap.js runs DOM lookups at module scope.
minimap.init({ getCamYaw: () => camYaw, getCamPitch: effectiveCamPitch, camBasis, questBeacon, partyIds: hud.partyIds, scene }); // the leaf compass: pitch foreshortens its bearing
worldmap.init(); // registers the Map tab's canvas render; the 'worldmap' hotkey dispatches below
entities.init({ scene });
topsqwirl.init({ scene }); // TOP SQWIRL: same one-line DI shape — it adds a badge to a squirrel's group and spawns leaves into the scene
ghost.init(scene, creatureGhost, ghostBody('fieldmouse').body);
levelup.init({ scene, camera, renderer }); // LEVEL UP: pools its meshes hidden in the scene (so warmScene compiles them); net.js starts it on 'lvl'
title.init({ camera });
// THE FRONT PAGE'S WORLD (titlevista.js): a real zone behind the title form. It fills the slot loadZone
// fills, so the first join frees it through clearZone; `store.dungeon` stays null, which is what every
// in-world branch already keys on.
const vista = createTitleVista({
  camera,
  still: () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  warm: () => warmScene(),
  build(zoneId) {
    clearZone();
    const built = buildZoneMeshes(generateZone(zoneId, store.worldSeed || 1), zoneId, scene);
    worldGroup.current = built.group;
    applyPalette(scene, lights, built.palette);
    updateBandFade(built.bands, 999, 1);
  },
});
if (typeof window !== 'undefined') window.__vista = vista;
if (!navigator.connection?.saveData) {
  const idle = window.requestIdleCallback ? (f) => window.requestIdleCallback(f, { timeout: 1500 }) : (f) => setTimeout(f, 300);
  title.levelsReady.then(() => idle(() => vista.start(() => store.joined || store.dungeon || net.isConnecting()).catch((e) => console.warn('front page world skipped:', e))));
}
// net.js's handlers reach back into a handful of main.js-resident functions
// (loadZone/remeshWorld/rebuildMySquirrel — they touch `worldGroup`/`lights`/`scene`
// directly) plus three title.js exports (openPeriscope/startIntroZoom/startPreview).
net.init({
  scene,
  loadZone,
  remeshWorld,
  rebuildMySquirrel,
  openPeriscope: title.openPeriscope,
  startIntroZoom: title.startIntroZoom,
  startPreview: title.startPreview,
});

editor.init({
  scene, camera, renderer,
  getDungeon: () => store.dungeon,
  getZoneId: () => store.currentZoneId,
  getZoneLv: () => store.currentZoneLv, // the editor's local backup notes which saved version it was made against
  getPickTargets: () => worldGroup.current,
  // Live gameplay entities for the editor's "move an enemy = author its spawn" flow. The sim
  // isn't frozen while editing, so these meshes are present (and gently interpolating); the
  // editor raycasts them to pick a live enemy and promote it to an authored spawn anchor.
  getEnemies: () => store.enemies,
  remesh: remeshWorld,
  remeshBricks, // afterEdit(_, 'bricks') — the incremental path a brick stroke runs on
  resetCamera: resetEditorCam,
  resumeCamera: resumeEditorCam, // EDITOR E2E F26: re-entering the editor on the same map keeps its view
  netSend: net.netSend,
  toast: ui.toast,
  // Called when the editor closes — guarantee normal gameplay input resumes: drop any
  // held keys, blur any focused editor control (so typingInUI can't swallow keys), stop
  // free-flying the camera, and resync position/layer so interact targeting is correct.
  onExitEditor: () => {
    keys.clear();
    const a = document.activeElement;
    if (a && a.blur && a !== document.body) a.blur();
    if (editCam) lastEditView = { zone: store.currentZoneId, cam: { ...editCam }, yaw: camYaw, pitch: camPitch, zoom: camZoomBase };
    editCam = null; // camera snaps back to following the squirrel
    // The editor orbits/zooms inside the god-tier EDIT_* bands (pitch 0.06–1.54, zoom
    // 0.08–10). Those values used to survive the exit untouched — you could leave the
    // editor at zoom 10 and only get clamped back on your next wheel tick. Pull them into
    // the gameplay band here instead. NOTE (out-of-lane-ish, called out in the report):
    // this papercut predates the chase camera, but chase multiplies the leftover zoom by
    // CHASE_ZOOM_MULT, so leaving it unclamped is worse now than it was.
    camZoomBase = THREE.MathUtils.clamp(camZoomBase, ZOOM_MIN, ZOOM_MAX);
    camPitch = THREE.MathUtils.clamp(camPitch, PITCH_MIN, PITCH_MAX);
    if (store.joined) net.netSend({ t: 'resync' });
  },
});

// WP-E: load the global custom-material store once at boot (livelevels-style route) and merge it
// over the built-ins BEFORE the first zone renders, so owner-authored floor/struct materials paint
// with their real colors from frame one. Fire-and-forget; if a zone already rendered by the time it
// lands (e.g. the title preview), re-mesh once so the colors appear. Failure is harmless — the
// built-ins still work and any custom id degrades to a safe fallback color.
(async () => {
  try {
    const res = await fetch('/shared/materials-custom.json', { cache: 'no-cache' });
    if (!res.ok) return;
    applyCustomMaterials(await res.json());
    editor.refreshPalettePickers();
    if (store.dungeon) remeshWorld();
  } catch { /* built-ins are enough */ }
})();

// WP-3: load the global custom-OBJECT store once at boot (same pattern) so placed
// {kind:'custom',assetId} stamps render from frame one. Fire-and-forget; a stamp whose object
// hasn't loaded yet renders null (safe) until this lands, then a re-mesh draws it.
(async () => {
  try {
    const res = await fetch('/shared/assets-custom.json', { cache: 'no-cache' });
    if (!res.ok) return;
    const list = await res.json();
    applyCustomAssets(list);
    editor.setAssets(list);
    if (store.dungeon) remeshWorld();
  } catch { /* nothing placed yet, or the store is empty */ }
})();

// WP-1: load the global custom-ITEM store once at boot (same pattern) and merge it OVER the built-in
// BASES before the inventory/hotbar first render, so a custom item a character already holds resolves
// its stats/name/icon from frame one. Fire-and-forget; a not-yet-fetched custom base degrades to ❓ +
// a fallback mesh (all touchpoints degrade safely — the desync-safety audit), then self-heals here.
(async () => {
  try {
    const res = await fetch('/shared/items-custom.json', { cache: 'no-cache' });
    if (!res.ok) return;
    const list = await res.json();
    applyCustomItems(list);
    editor.onItemsUpdated?.(list); // refresh the Items editor list if it's open
    // No inventory/hotbar re-render needed here — nothing is rendered yet at boot; the merge is live
    // in BASES before the first in-game inventory render reads it.
  } catch { /* no custom items yet, or the store is empty */ }
})();

// ---------------------------------------------------------------------------
// Networking
// ---------------------------------------------------------------------------
let lastPingSent = 0;

// netSend now lives in net.js.

// requestResync now lives in net.js.

// creds/reconnectAttempt/reconnectTimer/lastErrResync now live (privately) in net.js.
// C9: reused THREE objects so the animate loop / party markers don't allocate each time.
const _camTarget = new THREE.Vector3();
const _sightFeet = new THREE.Vector3(); // the sightline window's aim, reused every frame
const _partyMarkerGeo = new THREE.ConeGeometry(0.13, 0.22, 4);
const _partyMarkerMat = new THREE.MeshBasicMaterial({ color: 0x74af4c });
_partyMarkerGeo.userData.shared = true; _partyMarkerMat.userData.shared = true;
// authFailed now lives (privately) in net.js.

// connect now lives in net.js.

// scheduleReconnect now lives in net.js.

// handleMessage now lives in net.js.

// eqSummaryFromEquip/showRanks now live in hud.js. reviveEnemy now lives in entities.js.

// bossupBannerTimer + handleEvent now live in net.js.

// THE ENDING. Owed once the last chapter is done, and played as you step out of the Oak into the Drey: from Old Burr, who
// has just told you to. Seen is remembered on this device; Burr's own button (ui.js) asks for it again.
const finale = createFinale({
  store, scene, camera, make: createSquirrel, dress: applyNpcProps, animate: animateSquirrel, get emoteS() { return EMOTE_DUR; },   // a getter: the table is further down this file
  myLook: () => state.myLook, gear: (sq) => applyGear(sq, hud.eqSummaryFromEquip(state.equip)),
  dusk: (yes) => { clearStoryFires(scene);   // the pit that stays is put away while the ending builds its own
    applyPalette(scene, lights, yes ? { ...store.zoneMeshes.palette, ...DUSK } : store.zoneMeshes.palette); if (scene.fog) scene.fog.userData = null; },
  frame: (c, reach) => {
    setAir(scene, reach);
    lights.dir.position.set(c.x - 20, c.y + 17, c.z + 14); lights.dir.target.position.set(c.x, c.y, c.z);
  },
  closeWindows: () => ui.closeAll(),
  chime: () => sfx.levelup(),
  deeds: () => [`Level ${store.me.level}`, `${LAST_CHAPTER} chapters`, store.me.kills ? `${Number(store.me.kills).toLocaleString()} foes seen off` : null].filter(Boolean).join('  \u00b7  '),
});
const finaleKey = () => `sqw_ending_${store.me?.name || ''}`;
function maybeEnding(from, to) {
  if (to !== 'drey' || from !== 'oakheart' || (state.quests?.chapter || 0) < LAST_CHAPTER) return;
  let seen = false; try { seen = !!localStorage.getItem(finaleKey()); } catch { /* private window */ }
  if (seen && !store.endingOwed) return;
  store.endingOwed = false;
  setTimeout(() => { if (finale.start()) { try { localStorage.setItem(finaleKey(), '1'); } catch { /* it will play again */ } } }, 900);
}

function rebuildMySquirrel() {
  if (!store.me.entity) return;
  scene.remove(store.me.entity.group); disposeActor(store.me.entity.group);
  const sq = createSquirrel(state.myLook);
  applyGear(sq, hud.eqSummaryFromEquip(state.equip));
  // GUEST PLAY: rebuilding the body rebuilds the plate, so the leaf has to be reapplied here or a
  // guest loses their marker the first time they change their look.
  const tag = createNameTag(guestLabel(store.me.name, net.playingAsGuest()), '#a0e8a0');
  tag.sprite.position.y = 1.7;
  sq.group.add(tag.sprite);
  sq.group.position.set(store.me.x, store.me.y, store.me.z);
  scene.add(sq.group);
  store.me.entity = sq;
  store.me.tag = tag;
}

// updateBossBar now lives in hud.js.

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
const keys = new Set();
// Is the panel's block slot down? Two inputs, one answer: the pointer hold above, or the slot's
// digit being held on a keyboard. The key half asks hotbarActionFor rather than comparing the
// code, so it obeys the same precedence the keydown chain does — a player who rebinds a real
// action onto `2` takes that digit, and the strip yields.
const blockSlotHeld = () => blockSlotPointerHeld
  || (keys.has(keybinds.HOTBAR_BLOCK_KEY) && keybinds.hotbarActionFor(keybinds.HOTBAR_BLOCK_KEY)?.kind === 'block');
let attackQueued = false;
// W-E2: when the queued swing came from clicking a specific enemy, aim at THAT enemy
// rather than whatever nearestEnemyTarget() would have guessed. Cleared as it's consumed.
let clickEnemyId = 0;

// ---------------------------------------------------------------------------
// X-6 · Target lock-on
//
// The state machine itself is public/js/targetlock.js (pure, unit-tested). This half is
// the glue: flatten store.enemies into the plain records it wants, and turn its events
// into a toast, a reticle and an aim.
// ---------------------------------------------------------------------------
let lock = targetlock.createLock();

// Every enemy the client knows about, dead ones included — checkLock needs the corpse in
// order to report 'dead' rather than 'gone'. lockCandidates() filters for acquisition.
function lockEnemyRecords() {
  const out = [];
  for (const en of store.enemies.values()) {
    const g = en.entity.group.position;
    out.push({ id: en.data.id, x: g.x, y: g.y, z: g.z, dead: !!en.data.dead, burrowed: !!en.data.burrowed });
  }
  return out;
}
const lockOrigin = () => ({ x: store.me.x, y: store.me.y, z: store.me.z });
function lockedEnemy() { return lock.id ? store.enemies.get(lock.id) || null : null; }

function applyLockResult(res, { announce = true } = {}) {
  lock = res.lock;
  if (!lock.id) lockRing.visible = false;
  if (!announce) return;
  if (res.event === 'acquired' || res.event === 'cycled') {
    const en = lockedEnemy();
    ui.toast(`🎯 Locked: ${hud.enemyName(en?.data?.type || '')}`);
    sfx.ui();
  } else if (res.event === 'released') {
    ui.toast('🎯 Lock released.');
  } else if (res.event === 'none') {
    ui.toast('🎯 Nothing to lock on to.');
  }
}

// The lock control (Tab / the 🎯 touch button). Same gate set as queueAbility: no
// targeting while dead, typing, in a panel or in the editor.
// MOBILE PARITY: the enemy card is bound to a desktop `pointermove` hover, which a phone
// simply does not have — level and HP before engaging were unreadable on touch. Both touch
// paths that already identify an enemy (a world tap, and 🎯 acquiring a lock) now raise the
// SAME card, on a timer because there is no pointerleave coming to take it down. 3s: long
// enough to read three short lines, short enough that it never overstays a fight.
// Timer is module-scoped so a second tap replaces the first rather than racing it.
const ENEMY_TIP_TOUCH_MS = 3000;
let enemyTipTimer = 0;
function showEnemyTipTimed(id, x, y) {
  hud.showEnemyTip(id, x, y);
  clearTimeout(enemyTipTimer);
  enemyTipTimer = setTimeout(hud.hideEnemyTip, ENEMY_TIP_TOUCH_MS);
}

function pressTargetLock() {
  if (!store.joined || store.me.dead || typingInUI() || ui.anyWindowOpen() || editor.active) return;
  applyLockResult(targetlock.pressLock(lock, lockEnemyRecords(), lockOrigin(), performance.now()));
  updateLockButton();
  // On touch, acquiring/cycling a lock is the other moment you want to know what you just
  // picked. Anchored top-centre (there is no pointer position for a button press) and only
  // on touch — desktop already has the hover card following the mouse.
  if (lock.id && document.body.classList.contains('touch')) {
    showEnemyTipTimed(lock.id, Math.round(window.innerWidth / 2) - 100, Math.round(window.innerHeight * 0.14));
  }
  lastActivityAt = performance.now();
}

// W-E2 integration: clicking a DIFFERENT enemy while locked moves the lock there rather
// than starting a rival selection — explicit beats sticky. Only while a lock is actually
// held: with no lock, a click on an enemy keeps its existing meaning (aim this one swing
// at it) and does NOT silently arm a lock the player never asked for.
function clickMovesLock(id) {
  if (!lock.id || lock.id === id) return;
  applyLockResult(targetlock.setLock(lock, id, performance.now()), { announce: false });
  const en = store.enemies.get(id);
  ui.toast(`🎯 Locked: ${hud.enemyName(en?.data?.type || '')}`);
  updateLockButton();
}

// Per-tick break check: death / range / zone-exit drop the lock with a toast, and nothing
// is ever re-acquired automatically (targetlock.checkLock returns an empty lock, and only
// a press or a click ever fills one in again).
function updateLockState() {
  const res = targetlock.checkLock(lock, lockEnemyRecords(), lockOrigin());
  if (res.broke) {
    lock = res.lock;
    lockRing.visible = false;
    ui.toast(targetlock.BREAK_TOAST[res.broke]);
    updateLockButton();
  }
}

// Touch button state (the ⚔️-adjacent 🎯). `.on` is the existing tbtn active style.
function updateLockButton() {
  const btn = el('btn-lock');
  if (btn) btn.classList.toggle('on', !!lock.id);
}

// WP-5C: ability system (client). Each ability queues on keydown/click (mirroring
// attackQueued) and fires in the render loop with the same aim-assist auto-target the
// swing uses. The cooldown mirror (abilityReadyAt) is optimistic — the server stays
// authoritative; a still-on-cd / under-level / not-airborne request is simply rejected.
// The `k` strings are the WIRE CONTRACT the server's handleAbility switches on.
const ABILITIES = [
  { k: 'tailsweep', action: 'ability1', name: 'Tail Sweep', cdMs: 500, stamCost: 18, minLv: 3 },  // W6-A2: mirrors server ABILITIES.tailsweep (cd 500 + 18 stamina)
  { k: 'bellyflop', action: 'ability2', name: 'Belly Flop', cdMs: 500, stamCost: 22, minLv: 6, airborne: true },
  { k: 'acorn-throw', action: 'ability3', name: 'Acorn Throw', cdMs: 1500, minLv: 1, ammoCost: 1 },
];
const abilityByAction = Object.fromEntries(ABILITIES.map((a) => [a.action, a]));
const abilityByKey = Object.fromEntries(ABILITIES.map((a) => [a.k, a]));
const ABILITY_ROW_REVEAL_LV = Math.min(...ABILITIES.map((a) => a.minLv || 1).filter((lv) => lv > 1));
const abilityReadyAt = {}; // ability k -> performance.now() when its cooldown ends (client mirror)
let abilityQueued = null;  // ability k queued this frame (set on keydown/click)
let comboHits = 0;         // WP-5C: client mirror of the server's bite-combo counter
let comboLastAt = 0;       // performance.now() of the last melee swing (2.5s combo window)

// #18 emotes: how long each social pose plays (seconds) before it auto-clears. 'sit' is Infinity —
// it's the one persistent pose, ended only by movement/action (locally + the server's clear ev).
const EMOTE_DUR = {
  dance: 4, wave: 1.8, bow: 1.6, cheer: 2, sit: Infinity,
  // EMOTES 2.0 solo poses
  flex: 2.2, point: 1.6, shrug: 1.4, joy: 2.6, sleep: Infinity,
  // ARM RIG: directional pointing — a real arm each way; /pointback aims the tail
  pointleft: 1.6, pointright: 1.6, pointfront: 1.6, pointback: 1.6,
  // WP-2 dance variants (sway-shuffle / tail-helicopter)
  dance2: 4, dance3: 4,
  // the flip Tricks — short + snappy, the spin timed to finish just before landing
  frontflip: 0.9, backflip: 0.9, sideflip: 0.95,
  // WP-4 paired social: highfive is the quick happy clap; airfive is the long comedy hold→slump
  highfive: 2.0, airfive: 3.6,
  // WP-3 idle fidgets (server-rolled). curlnap persists (Infinity) — the long-idle nap, ended on move.
  facerub: 2.4, tailfluff: 2.6, earscratch: 2.2, lookabout: 3.0, curlnap: Infinity,
};
// Which emote commands the picker offers (label + the /command it sends, reusing the chat path so
// it rides the same 600ms throttle and the same server validation as typing it). Each row carries a
// `cat` so initEmotePicker can group them under section headers. The idle FIDGETS are intentionally
// absent — they fire on their own when you're left alone, they're not a button you press.
const EMOTE_PICKER = [
  { k: 'dance', icon: '💃', label: 'Dance', cat: 'Dances' },   // bare /dance cycles the variants
  { k: 'dance2', icon: '🕺', label: 'Sway', cat: 'Dances' },
  { k: 'dance3', icon: '🌀', label: 'Twirl', cat: 'Dances' },
  { k: 'frontflip', icon: '🤸', label: 'Frontflip', cat: 'Tricks' },
  { k: 'backflip', icon: '🙃', label: 'Backflip', cat: 'Tricks' },
  { k: 'sideflip', icon: '🔄', label: 'Sideflip', cat: 'Tricks' },
  { k: 'highfive', icon: '✋', label: 'High-five', cat: 'Social' },
  { k: 'joy', icon: '🎊', label: 'Joy', cat: 'Social' },
  { k: 'wave', icon: '👋', label: 'Wave', cat: 'Classic' },
  { k: 'bow', icon: '🙇', label: 'Bow', cat: 'Classic' },
  { k: 'cheer', icon: '🎉', label: 'Cheer', cat: 'Classic' },
  { k: 'sit', icon: '🪑', label: 'Sit', cat: 'Classic' },
  { k: 'sleep', icon: '😴', label: 'Sleep', cat: 'Classic' },
  { k: 'flex', icon: '💪', label: 'Flex', cat: 'Moods' },
  { k: 'point', icon: '👉', label: 'Point', cat: 'Moods' },       // sweeps the arm across the front
  { k: 'pointright', icon: '👉', label: 'Point R', cat: 'Point' },
  { k: 'pointleft', icon: '👈', label: 'Point L', cat: 'Point' },
  { k: 'pointfront', icon: '☝️', label: 'Point Fwd', cat: 'Point' },
  { k: 'pointback', icon: '🔙', label: 'Point Back', cat: 'Point' }, // the TAIL points straight back
  { k: 'shrug', icon: '🤷', label: 'Shrug', cat: 'Moods' },
];

// WP-5G (lead-chosen default, option c): instead of snapping the model to the auto-aim
// heading on an attack/ability (which reads as the camera lurching), set an ease target
// that animate() eases `rot` toward over ~140ms. followCam toggle unchanged. OVERRIDE:
// have the callers assign `store.me.rot = aim` directly to restore the instant snap.
const AIM_EASE_MS = 140;
function faceAim(aim, now) {
  store.me.aimRotTarget = aim;
  store.me.aimRotUntil = now + AIM_EASE_MS;
}

function typingInUI() {
  const a = document.activeElement;
  return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA');
}

// A FOCUSED BUTTON IN AN OPEN WINDOW OWNS ENTER AND SPACE. The handler below takes both for the
// game (Enter opens chat, Space is jump) and calls preventDefault on them, and preventDefault on a
// keydown is exactly what stops a focused button pressing: so Accept, Turn in, Got it and every
// other window button ignored the two keys every other button on the web answers to. The rule is
// narrow on purpose: an enabled BUTTON, inside a `.window`, that is actually drawn, while a window
// is open. A HUD button that kept focus after a click is not in a window, so Space still jumps
// with nothing open, which is what the preventDefault was protecting (WP-5H).
function windowButtonFocused() {
  const a = document.activeElement;
  return !!(a && a.tagName === 'BUTTON' && !a.disabled && a.closest && a.closest('.window')
    && a.getClientRects().length > 0 && ui.anyWindowOpen());
}

window.addEventListener('keydown', (e) => {
  // Before anything takes the key: let the browser press the focused window button (see above).
  if ((e.key === 'Enter' || e.key === ' ' || e.code === 'Space') && windowButtonFocused()) return;
  if (e.key === 'Enter') {
    if (!store.joined) return;
    if (document.activeElement === chatInput) {
      const text = chatInput.value.trim();
      if (text.startsWith('/trade ')) {
        net.netSend({ t: 'trade', a: 'req', name: text.slice(7).trim() });
      } else if (text.startsWith('/party')) {
        const arg = text.slice(6).trim();
        const low = arg.toLowerCase();
        if (low === 'accept') net.netSend({ t: 'party', a: 'accept' });
        else if (low === 'leave') net.netSend({ t: 'party', a: 'leave' });
        else if (low === 'decline') net.netSend({ t: 'party', a: 'decline' });
        else if (arg) net.netSend({ t: 'party', a: 'invite', name: arg });
        else ui.toast('/party <name> to invite · /party accept · /party leave');
      // The armed whisper (see pm-whisper): the line still carries the exact prefix we wrote, so
      // the target is known EXACTLY and goes out as a field on {t:'whisper'} rather than as a
      // prefix the server has to guess back out of the text. Everything else about /w — aliases,
      // /r, offline toasts, the mute rules, the shared 600ms budget — is untouched and still the
      // server's, because an edited or hand-typed line does not match and falls through.
      } else if (whisperArmed && text.toLowerCase().startsWith(whisperPrefix(whisperArmed).toLowerCase())) {
        net.sendWhisper(whisperArmed, text.slice(whisperPrefix(whisperArmed).length));
      } else if (text.toLowerCase() === '/g') {
        globalChatMode = !globalChatMode;
        ui.toast(globalChatMode ? '🌍 Global chat ON. Everyone hears you. /g again for local.' : '💬 Local chat. Only your zone hears you.');
      } else if (text.toLowerCase().startsWith('/g ')) {
        net.netSend({ t: 'chat', text: text.slice(3).trim(), scope: 'global' });
      // X-10 — /mute and /unmute go to the SERVER, which has owned them since A7 (game.js's
      // handleChatCommand persists char.muted; index.js's broadcast and game.js's whisperTo both
      // filter on it). This branch used to swallow the command into the local Set and send
      // nothing, which is why char.muted was empty for every real player: the mute lived on one
      // screen, evaporated on reload, and both server-side filters read an empty array forever.
      //
      // The local Set still moves FIRST so filtering starts on the keystroke rather than a round
      // trip later — but it is now an optimistic cache, not the record. The server answers with
      // {t:'muted', list} (net.js) and that overwrites it, so a refusal ("already muted", "your
      // list is full (50)") pulls the optimistic entry straight back out.
      //
      // No local toast: the server sends its own, and a toast fired here would be a promise this
      // client can't keep — it would read "Muted X" over a refusal.
      //
      // One case answers with no frame at all: index.js drops any chat inside the shared 600ms
      // budget before the parser ever sees it, so a /mute typed right after a line of chat leaves
      // the optimistic entry uncorrected until the next sync. Both directions of that drift fail
      // toward MORE muting (a stale local mute hides someone the server would have delivered; a
      // stale local unmute changes nothing, because the server is still filtering them), so it is
      // never a leak — and it clears on the next /mute, /unmute or reload.
      } else if (text.toLowerCase().startsWith('/mute ')) {
        const n = text.slice(6).trim();
        if (n) store.mutedPlayers.add(n.toLowerCase());
        net.netSend({ t: 'chat', text, scope: 'local' });
      } else if (text.toLowerCase().startsWith('/unmute ')) {
        const n = text.slice(8).trim();
        if (n) store.mutedPlayers.delete(n.toLowerCase());
        net.netSend({ t: 'chat', text, scope: 'local' });
      } else if (text) {
        net.netSend({ t: 'chat', text, scope: globalChatMode ? 'global' : 'local' });
      }
      setChatOpen(false, { clear: true }); // …which also disarms the whisper prefill
    } else if (!typingInUI()) {
      setChatOpen(true);
    }
    e.preventDefault();
    return;
  }
  if (e.key === 'Escape') {
    if (el('player-menu').style.display !== 'none') {
      hidePlayerMenu();
    } else if (document.activeElement === chatInput) {
      setChatOpen(false, { clear: true });
    } else if (ui.anyWindowOpen()) {
      ui.closeAll();
    } else if (store.joined) {
      ui.toggleWindow('win-menu', ui.renderMenu);
    }
    return;
  }
  if (typingInUI()) return;
  keys.add(e.code); // track held keys even while editing (WASD flies the free camera)
  if (!store.joined) return;
  if (editor.active) return; // ...but the editor owns key ACTIONS (its own capture handler)

  // Unified panel: Tab / Shift+Tab / ← → cycle the rail while the panel is open. Gated by
  // the !typingInUI() return above; an armed key-rebind yields first (its capture-phase
  // handler stopImmediatePropagation's before this bubble handler). Tab is preventDefault'd
  // so it can't shift DOM focus between controls. Movement is already suppressed by the open
  // panel (anyWindowOpen), so borrowing the arrow keys here is safe.
  if (ui.isPanelOpen() && !e.repeat && (e.code === 'Tab' || e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
    e.preventDefault();
    ui.cycleTab((e.code === 'ArrowLeft' || (e.code === 'Tab' && e.shiftKey)) ? -1 : 1);
    return;
  }

  const action = keybinds.actionFor(e.code);
  if (action === 'attack') {
    attackQueued = true;
    e.preventDefault();
  } else if (action === 'interact') {
    tryInteract();
  } else if (action === 'lockon') {
    // X-6. preventDefault ALWAYS (even on auto-repeat, which we ignore) — the default
    // Tab would move DOM focus off the canvas onto the chat input / a HUD button, and
    // then WASD would type into it. e.repeat is dropped so holding the key doesn't
    // strobe through the whole pack.
    if (!e.repeat) pressTargetLock();
    e.preventDefault();
  } else if (action === 'bag') {
    ui.toggleWindow('win-inventory', ui.renderInventory);
  } else if (action === 'specs') {
    ui.toggleWindow('win-specs', ui.renderSpecs);
  } else if (action === 'quests') {
    ui.toggleWindow('win-quests', ui.renderQuests);
  } else if (action === 'professions') {
    ui.toggleWindow('win-profs', ui.renderProfs);
  } else if (action === 'ranks') {
    ui.toggleFetchTab('win-ranks'); // opens the Leaderboard tab → onOpen fetches; same key closes
  } else if (action === 'worldmap') {
    worldmap.toggle();
  } else if (action === 'bestiary') {
    ui.toggleFetchTab('win-bestiary'); // #10: opens the Bestiary tab → onOpen fetches; same key closes
  } else if (action === 'trade') {
    if (state.pendingTradeFrom) {
      net.netSend({ t: 'trade', a: 'accept' });
      state.pendingTradeFrom = null;
    } else {
      const rp = nearestPlayer(); // T also trade-requests the nearest squirrel
      if (rp) { net.netSend({ t: 'trade', a: 'req', name: rp.data.name }); ui.toast(`Trade request sent to ${rp.data.name}.`); }
    }
  } else if (e.code === 'KeyP') {
    const rp = nearestPlayer(); // P invites the nearest squirrel to your party
    if (rp) { net.netSend({ t: 'party', a: 'invite', name: rp.data.name }); ui.toast(`Invited ${rp.data.name} to your party.`); }
  } else if (action === 'mute') {
    ui.toast(toggleMute() ? '🔇 Sound off' : '🔊 Sound on');
  } else if (action === 'helper') {
    // CONTROLS TOGGLE (`?`): show/hide the on-screen controls card. Same setter the card's ✕
    // and the Settings checkbox drive, so the three can't drift. It sits below the
    // `if (typingInUI()) return;` bail-out above like every other bind, so a `?` typed into
    // the chat input is just a question mark. preventDefault because some browsers treat `/`
    // as quick-find.
    if (!e.repeat) hud.toggleControlsHint();
    e.preventDefault();
  } else if (e.code === 'KeyC') {
    toggleFollowCam(); // C toggles the auto-follow camera
  } else if (action === 'jump') {
    if (!e.repeat) jumpPress(); // Locomotion P2: the press jumps, the hold carries it higher. Ignore auto-repeat.
    e.preventDefault(); // WP-5H: jump defaults to Space now — stop it scrolling the page / clicking a focused button
  } else if (action === 'dash') {
    tryDash();
  } else if (action === 'ability1' || action === 'ability2' || action === 'ability3') {
    queueAbility(abilityByAction[action]); // WP-5C: queue the ability; the render loop sends it
  } else {
    // W11-E1: the panel's fixed digit strip. Slot 1 is the BASIC ATTACK (was: nothing on
    // screen said how to attack), slot 2 is BLOCK, slots 3–5 the consumables that used to be
    // 2–4. Last in the chain on purpose, so a rebindable action always outranks a panel digit —
    // the ordering keybinds.hotbarActionFor() also encodes, which is what its unit test pins down.
    const hb = keybinds.hotbarActionFor(e.code);
    if (hb?.kind === 'attack') {
      attackQueued = true; // identical to left-click / the touch ⚔️ / any spare Attack rebind — one queue, one path
      e.preventDefault();
    } else if (hb?.kind === 'block') {
      // A HOLD, not a press, and deliberately nothing to queue: the render loop reads this digit
      // out of `keys` (filled at the top of this handler) the same way it reads BIND.block, so
      // slot 2 and B are one hold through one set of guards. Auto-repeat lands here too and is a
      // no-op for exactly that reason — holding 2 must not strobe anything.
      e.preventDefault();
    } else if (hb?.kind === 'consumable' && state.hotbarMap[hb.slot] !== undefined) {
      net.netSend({ t: 'useitem', i: state.hotbarMap[hb.slot] });
      sfx.buff();
    }
  }
});
// THE JUMP BUTTON.
//   on the ground   the press is the jump (shared/locomotion.js: tap to hop, hold to leap). With a direction it is a leap.
//   in the air      once a jump, the flip. Held past the top, a tree squirrel's wings open; let go and they fold.
//   nearly down     a press just before the ground arrives is kept, and jumps off it.
//   on a trunk      a kick off it. On a zip line, letting go.
let jumpHeld = false;
// Press the jump control: latched → WALL-JUMP (P2 WP-2B); grounded → jump (
// release, or auto-launch at full charge); airborne → just record the hold (P3 glide reads it).
function jumpPress() {
  if (!store.joined || store.me.dead || typingInUI() || ui.anyWindowOpen()) return;
  jumpHeld = true;
  // Locomotion P2 (WP-2B): a jump while latched is a wall-jump — the server kicks you off the
  // trunk and tries to re-latch a close climbable column (a "chimney climb"); if none, you fall.
  if (store.me.climbing) { net.netSend({ t: 'climb', a: 'jump' }); jumpHeld = false; return; }
  // feat/zip-slide: Jump lets go of a ZIP LINE partway and you fall from where you are (the ordinary
  // fall, its landing and its damage; keep holding and a tree squirrel's wings open). A slide cannot
  // be left: Jump does nothing on it.
  if (store.me.ride) {
    if (store.me.ride.kind === 'zip') {
      net.netSend({ t: 'ride', a: 'drop' });
      store.me.rideEnding = store.me.ride; store.me.ride = null;
      store.me.jumping = true; store.me.jumpVel = 0; store.me.jumpY = 0; store.me.fallFrom = store.me.y;
      store.me.hasGlidedThisAir = false;
      // the glide's takeoff window, as long as the server's airborne window for this fall (endRide)
      store.me.canGlideUntil = performance.now() + 1200 + Math.sqrt((2 * (Math.max(0, store.me.y) + 2)) / 13) * 1000;
    } else jumpHeld = false;
    return;
  }
  if (store.me.jumping) {
    const me = store.me, now = performance.now();
    if (now - (me.slipAt || -1e9) < COYOTE_MS && !me.gliding && !me.tumbling) { launch(); return; }        // the edge had only just gone
    if (me.jumpVel < 0 && me.airGap < 0.45 && !me.gliding || !flipJump()) me.jumpWanted = now;             // the ground is about to be there
    return;
  }
  if (performance.now() - (store.me.jumpedAt || -1e9) < JUMP_EVERY_MS) store.me.jumpWanted = performance.now(); else launch();
}
// THE FLIP (shared/locomotion.js FLIP_V): the second jump, in the air, once a jump: a somersault. Forward the way you
// are going, or backward from a standing jump. A direction held turns a leap to it. Keep holding and a tree
// squirrel's wings open at the top. (A wall kick, a fall and a zip line have no arc on the server, so no flip.)
function flipJump() {
  const me = store.me;
  if (!me.canFlip || me.gliding || me.hasGlidedThisAir || me.tumbling || me.climbing) return false;
  endHold();
  me.canFlip = false;
  me.jumpVel = flipVy(me.jumpVel);
  me.canGlideUntil = performance.now() + FLIP_WINDOW_MS;
  const dir = heldMoveDirWorld();
  sendMove(!!lastSent?.sprinting);                                   // where it was tapped, before what was tapped
  if (dir) {
    if (me.leaping) { const k = me.hop ? me.leapRun : Math.hypot(me.leapVx, me.leapVz); me.leapVx = dir.x * k; me.leapVz = dir.z * k; me.rot = Math.atan2(dir.x, dir.z); }
    net.netSend({ t: 'jump', air: 1, dx: Math.round(dir.x * 1000) / 1000, dz: Math.round(dir.z * 1000) / 1000 });
  } else net.netSend({ t: 'jump', air: 1 });
  if (me.leaping) { const k = flipLeapK(Math.hypot(me.leapVx, me.leapVz)); me.leapVx *= k; me.leapVz *= k; }   // it trades some way for height
  if (me.leaping) { const h = me.rot; me.hop = hopAhead(store.dungeon, me.x, me.z, me.y, Math.sin(h), Math.cos(h), HOP_FLIP_UP); }
  if (me.leaping) { me.leapStart = performance.now(); me.leapPhase = 0; me.leapFlight = 2 * me.jumpVel / GRAVITY; }
  me.flipAt = performance.now(); me.flipWay = dir || me.leaping ? 1 : -1;
  sfx.flip();
  return true;
}
// THE LEDGE GRAB (shared/ledge.js): the jump has given what it had and the edge you are going for is just out of reach: catch
// it and pull up. The pull-up starts here and now; the server's own answers it (or says no, and the fall goes on).
function grabLedge(now) {
  const me = store.me;
  if (!(me.jumpedAt > (me.slipAt || 0)) || me.gliding || me.tumbling || me.dead || me.jumpVel > GRAB_VY || me.jumpVel < -GRAB_FALL || now < (me.noLedgeUntil || 0)) return;
  let dir = heldMoveDirWorld();
  if (!dir && me.leaping) { const v = Math.hypot(me.leapVx, me.leapVz); if (v > 0.1) dir = { x: me.leapVx / v, z: me.leapVz / v }; }
  if (!dir) return;
  const foot = me.y + me.jumpY, to = ledgeAhead(store.dungeon, me.x, me.z, foot, dir.x, dir.z);
  if (!to || foot + Math.max(0, me.jumpVel) ** 2 / (2 * GRAVITY) > to.y - 0.05) return;
  sendMove(!!lastSent?.sprinting);
  net.netSend({ t: 'climb', a: 'ledge', at: [to.x, to.z, to.y, foot].map((v) => Math.round(v * 1000) / 1000) });
  me.holding = false; me.jumping = false; me.jumpY = 0; me.jumpVel = 0; me.fallFrom = null; me.hop = null; me.canFlip = false;
  startLedge(me, [me.x, me.z, foot, to.x, to.z, to.y], now);
  sfx.jump();
}
// Release the jump control: the push is over; end a glide if gliding.
function jumpRelease() {
  jumpHeld = false;
  store.me.glideNeedsRepress = false; // letting go re-arms the wings after a server force-end (see endGlideLocal)
  endHold();
  if (store.me.gliding) endGlideLocal(false); // Locomotion P3: letting go of jump folds the wings — back to a normal fall
}
// Locomotion P3: fold the wings. `serverForced` marks a server force-end (stamina 0 / a rejected
// altitude) arriving via {ev,k:'glide',on:0,forced:1} — then we DON'T echo an on:0 back. A local
// end (release / landing / 0-stamina prediction) tells the server, which is a no-op if it already
// ended us. Either way gravity resumes on the still-running jump arc and the landing reports 'fell'.
function endGlideLocal(serverForced) {
  if (!store.me.gliding) return;
  store.me.gliding = false;
  store.me.glidePitch = 0;
  if (serverForced) store.me.glideNeedsRepress = true;
  if (!serverForced) net.netSend({ t: 'glide', on: 0 });
}
// Off the ground, now. What a hold adds comes after (holdJump).
function launch() {
  const me = store.me, now = performance.now();
  me.jumpWanted = 0; me.slipAt = 0;
  if (!store.joined || me.dead || me.climbing || typingInUI() || ui.anyWindowOpen()) return;
  coach.note('jump'); // beat 6/7: the client half of the hop and the glide take-off
  if (!me.jumping && now - (me.offAt || -1e9) < COYOTE_MS && me.offY > me.y) me.y = me.offY;   // a moment after stepping off a log: the jump is from the top of it
  me.offAt = 0;
  if (!me.jumping) me.fallFrom = me.y; // measure any resulting fall from the take-off layer
  me.jumping = true; me.canFlip = true; me.jumpedAt = now;
  me.hasGlidedThisAir = false; // a fresh jump is a new airborne descent — the first glide must re-arm through the window (mirrors the server's takeoff gate)
  me.jumpVel = JUMP_V;
  me.canGlideUntil = now + 1300; // glide entry is only legal inside the server's airborne window, so no doomed {t:'glide'} after it
  me.holding = jumpHeld; me.charge = 0;
  // A direction held makes it a leap along it: keyboard or stick, camera-relative like the run itself.
  const dir = heldMoveDirWorld();
  if (dir) {
    const v = Math.max(leapSpeed(0), lastRunSpeed); // never slower than the run you were in
    me.leaping = true; me.leapVx = dir.x * v; me.leapVz = dir.z * v; me.leapRun = v;
    me.leapStart = now; me.leapPhase = 0; me.leapLandedAt = 0;
    me.rot = Math.atan2(dir.x, dir.z); // the nose points where the body is going
    me.hop = hopAhead(store.dungeon, me.x, me.z, me.y, dir.x, dir.z);   // something to land on ahead: a tap comes down on it (shared/hopaim.js)
    // The pose's clock: expected time in the air. Off a deck the arc lands lower and later, so peek ahead along the heading
    // and, if the ground there is below the take-off layer, solve the fall to it. It only paces the tail's curl-up.
    const ahead = groundBelow(store.dungeon, me.x + dir.x * 2.5, me.z + dir.z * 2.5, me.y + 0.25);
    me.leapDrop = ahead !== null && ahead < me.y ? me.y - ahead : 0;
    me.leapFlight = (JUMP_V + Math.sqrt(JUMP_V * JUMP_V + 2 * GRAVITY * me.leapDrop)) / GRAVITY;
    net.netSend({ t: 'jump', dx: Math.round(dir.x * 1000) / 1000, dz: Math.round(dir.z * 1000) / 1000 });
  } else {
    me.leaping = false; me.leapVx = 0; me.leapVz = 0; me.hop = null;
    net.netSend({ t: 'jump' });
  }
  sfx.jump();
}
// While Jump stays down the push goes on (shared/locomotion.js HOLD_V), each frame's share of it.
function holdJump(now) {
  const me = store.me;
  if (!me.holding) return;
  if (!me.jumping || me.gliding || me.climbing || me.jumpVel <= 0 || meStamina <= 0) { endHold(); return; }
  const c = holdCharge((now - me.jumpedAt) / 1000), dc = c - me.charge;
  if (dc <= 0) return;
  me.charge = c; me.jumpVel += HOLD_V * dc;
  me.canGlideUntil += 400 * dc;
  meStamina = Math.max(0, meStamina - dc * (JUMP_CHARGE_DRAIN + (me.leaping ? LEAP_DRAIN : 0))); // the server's own price
  if (me.hop && c > 0.35 && me.hop.top - me.y < HOP_LOW) me.hop = null;   // held: over it, not onto it
  if (me.leaping) {
    const v = holdSpeed(me.leapRun, c), k = v / (Math.hypot(me.leapVx, me.leapVz) || 1); me.leapVx *= k; me.leapVz *= k;
    const up = me.jumpVel; me.leapFlight = (now - me.leapStart) / 1000 + (up + Math.sqrt(up * up + 2 * GRAVITY * (me.jumpY + me.leapDrop))) / GRAVITY;
  }
  if (c >= 1) endHold();
}
// The push is over: say once how much of it there was.
function endHold() {
  const me = store.me;
  if (!me.holding) return;
  me.holding = false;
  if (me.charge > 0 && me.jumping) net.netSend({ t: 'jump', more: Math.round(me.charge * 1000) / 1000 });
}
// LEAP: the move direction currently held, as a unit vector in WORLD space, or null. The same
// four keys / arrow keys / stick read the render loop's run block uses, through the same camBasis,
// so a leap goes exactly where a run would have. Gated the way the run is (no leaps out of a chat
// box or a menu).
function heldMoveDirWorld() {
  if (typingInUI() || ui.anyWindowOpen() || editor.active) return null;
  let ix = 0, iz = 0;
  if (keys.has(keybinds.BIND.moveUp) || keys.has('ArrowUp')) iz += 1;
  if (keys.has(keybinds.BIND.moveDown) || keys.has('ArrowDown')) iz -= 1;
  if (keys.has(keybinds.BIND.moveLeft) || keys.has('ArrowLeft')) ix -= 1;
  if (keys.has(keybinds.BIND.moveRight) || keys.has('ArrowRight')) ix += 1;
  if (touchVec.active && Math.hypot(touchVec.x, touchVec.y) > 0.18) { ix = touchVec.x; iz = -touchVec.y; }
  if (!ix && !iz) return null;
  const { f, r } = camBasis();
  const wx = r.x * ix + f.x * iz;
  const wz = r.z * ix + f.z * iz;
  const len = Math.hypot(wx, wz);
  if (!(len > 1e-6)) return null;
  return { x: wx / len, z: wz / len };
}
// Back-compat shim: a couple of call sites (and clarity) still want a plain "jump now".
function tryJump() { jumpPress(); jumpRelease(); }
// WP-4F: Burrow Dash. Unlike tryJump, this does NOT predict the move locally — the
// server walks the burst through its own collision (wall-crossing needs real
// server-side wall-crossing validation, not a client guess), so the only thing sent
// is the bearing; the burrow FX/sfx play off the server's broadcast 'dash' event
// (net.js handleEvent), and the actual position correction rides the next 's'
// snapshot's existing >4-unit desync check. A blocked/on-cooldown/unlock-less dash
// is silently rejected server-side, same "no toast, just no-op" shape as an
// over-fast handleMove.
function tryDash() {
  if (!store.joined || store.me.dead || !store.me.burrowDash || typingInUI() || ui.anyWindowOpen()) return;
  const now = performance.now();
  if (now < dashReadyAt) return; // client-side cooldown mirror — avoids spamming a request we know the server will reject
  dashReadyAt = now + DASH_COOLDOWN_MS;
  coach.field('dash'); // a field card: Burrow Dash unlocks in Act II, long after the chain
  net.netSend({ t: 'dash', b: store.me.rot });
}

// WP-5C: queue an ability on keypress/click (consumed in the render loop).
function queueAbility(ab) {
  if (!ab || !store.joined || store.me.dead || typingInUI() || ui.anyWindowOpen() || editor.active) return;
  abilityQueued = ab.k;
}
// WP-5C: fire a queued ability. The level / airborne / cooldown / ammo gates mirror the server so
// we don't spam a doomed request; then send {t:'ability',k,aim} with the swing's auto-target.
function trySendAbility(k, now) {
  const ab = abilityByKey[k];
  if (!ab || store.me.dead || store.me.blocking || store.me.climbing) return; // P1: no abilities while latched
  if ((store.me.level || 1) < (ab.minLv || 1)) { ui.toast(`${ab.name} unlocks at level ${ab.minLv}.`); return; }
  if (ab.airborne && !store.me.jumping) { ui.toast('🪂 Jump first, then Belly Flop!'); return; }
  // Acorns-as-ammo (HZ-D resolved): mirrors the server's handleAbility gate — an empty pouch is
  // rejected here too, before the optimistic cooldown mirror starts, so the cooldown ring doesn't
  // fake a cast that never left the hand. The server remains authoritative (own 'Out of acorns!'
  // toast) in case store.me.acorns is stale for any reason.
  if (ab.ammoCost && (store.me.acorns || 0) < ab.ammoCost) { ui.toast('🌰 Out of acorns!'); return; }
  if (now < (abilityReadyAt[k] || 0)) return; // client-side cooldown mirror
  abilityReadyAt[k] = now + (ab.cdMs || 6000);
  // X-6: abilities aim at the LOCKED enemy when one is held (spec: "basic attacks and
  // abilities target the LOCKED enemy, not nearest"), else the same aim-assist auto-target.
  const target = targetlock.aimTarget(lock, (id) => store.enemies.get(id), nearestEnemyTarget(11));
  const aim = target
    ? Math.atan2(target.entity.group.position.x - store.me.x, target.entity.group.position.z - store.me.z)
    : store.me.rot;
  faceAim(aim, now);
  if (k === 'bellyflop' && store.me.gliding) {
    endGlideLocal(true);
    store.me.jumpVel = Math.min(store.me.jumpVel, -GLIDE_DIVE_KICK);
  }
  store.me.abilityAnimT = 0;
  store.me.abilityKind = k;
  // X-6c: name the target, but ONLY when the lock is what chose it — the same gate the basic
  // swing uses (see the attack block in animate()). The bearing alone makes the lock authoritative
  // for the 360° abilities (they have no cone at all), but the ACORN THROW then picks the nearest
  // enemy inside its cone server-side, so a spiderling in line with the Broodmother eats the
  // acorn. `tid` says WHICH of the legal targets — never WHETHER one is legal: the server re-runs
  // every range/cone/layer/LOS check against it and falls back to nearest-in-cone if it fails any,
  // and tailsweep/bellyflop ignore the field entirely (a tid must not narrow a sweep). Omitted
  // with no lock held, or when the lock's enemy is gone and `target` has already degraded to the
  // auto-target, so an unlocked cast is byte-for-byte the message it has always been.
  const abm = { t: 'ability', k, aim };
  if (lock.id && target?.data?.id === lock.id) abm.tid = lock.id;
  net.netSend(abm);
  sfx.attack();
}

// WP-5C: ability hotbar wiring. The static slots live in index.html; here we set their key
// labels + tooltips + click-to-cast (once), then keep their cooldown ring and lock state in
// sync each frame (updateAbilityBar).
const abilitySlotEls = [];
function initAbilityBar() {
  for (const slot of document.querySelectorAll('#ability-bar .hotslot')) {
    const ab = abilityByKey[slot.dataset.ability];
    if (!ab) continue;
    const keyEl = slot.querySelector('.key');
    if (keyEl && ab.action) keyEl.textContent = keybinds.keyName(keybinds.BIND[ab.action]);
    const cdLabel = (ab.cdMs || 0) >= 1000 ? `${Math.round(ab.cdMs / 1000)}s` : `${ab.cdMs || 0}ms`;
    slot.title = `${ab.name}: Lv ${ab.minLv}+ · ${cdLabel} cooldown${ab.stamCost ? ` · costs ${ab.stamCost} stamina` : ''}${ab.airborne ? ' · use mid-jump' : ''}${ab.ammoCost ? ` · costs ${ab.ammoCost} 🌰` : ''}`;
    // W11-E1 (mobile): pointerup-with-slop, not `click` — the ability bar is visible on touch
    // now, and a synthesized click is lost the moment any touch handler up the tree
    // preventDefault()s the sequence. Same helper the hotbar slots use, so every panel slot on
    // every platform activates through one path. See ui.bindSlotTap.
    ui.bindSlotTap(slot, () => queueAbility(ab));
    // …and the same tap-to-inspect the item slots got: `slot.title` above is a hover-only
    // affordance, so on a phone the level gate, cooldown and stamina cost of every ability
    // were unreadable. bindSlotTap and bindTextTip do not fight — the tip rides touchstart,
    // the cast rides pointerup-with-slop.
    ui.bindTextTip(slot, () => slot.title);
    abilitySlotEls.push({ slot, ab, ring: slot.querySelector('.cd-ring') });
  }
}
// #18 emotes: build the mini palette from EMOTE_PICKER and wire the toggle. Both the desktop 😊
// (#emote-btn) and the touch 😊 (#btn-emote) toggle the same palette; each palette button sends its
// /command over the normal chat path (netSend {t:'chat'}) — exactly what typing /dance does — so it
// rides the same 600ms throttle and the same server-side guards. A pointerdown-elsewhere closes it.
function initEmotePicker() {
  const palette = el('emote-palette');
  const toggles = ['emote-btn', 'btn-emote'].map(el).filter(Boolean);
  if (!palette || !toggles.length) return;
  // Group the rows by their `cat` (preserving first-seen order) and emit a small section header
  // before each group. The palette wraps + scrolls (CSS), so the wider roster stays usable on
  // touch and desktop — both share this one built palette.
  const order = [];
  const byCat = new Map();
  for (const e of EMOTE_PICKER) {
    if (!byCat.has(e.cat)) { byCat.set(e.cat, []); order.push(e.cat); }
    byCat.get(e.cat).push(e);
  }
  for (const cat of order) {
    const h = document.createElement('div');
    h.className = 'em-section';
    h.textContent = cat;
    palette.appendChild(h);
    for (const e of byCat.get(cat)) {
      const b = document.createElement('button');
      b.innerHTML = `<span>${e.icon}</span><span class="em-label">${e.label}</span>`;
      b.title = `/${e.k}`;
      b.dataset.emote = e.k; // the coach's "Wave" card lights `[data-emote="wave"]` (coach.js tutWave)
      b.addEventListener('click', () => {
        net.netSend({ t: 'chat', text: `/${e.k}` }); // same path as the /dare button — server validates + broadcasts the emote ev
        closeEmotePalette();
      });
      palette.appendChild(b);
    }
  }
  for (const t of toggles) t.addEventListener('click', (ev) => { ev.stopPropagation(); toggleEmotePalette(); });
  // click/tap anywhere outside the palette (and not on a toggle) dismisses it
  document.addEventListener('pointerdown', (ev) => {
    if (!palette.classList.contains('open')) return;
    if (palette.contains(ev.target) || toggles.some((t) => t.contains(ev.target))) return;
    closeEmotePalette();
  });
}
// MODULE SCOPE, not a closure inside initEmotePicker, because #touch-menu's delegated
// touchstart handler has to call it too — see the `btn-emote` branch in bindTouchControls.
// On touch the `click` binding above never fires: #btn-emote is a `.tbtn` inside
// #touch-menu, so the delegated loop matched it, found no data-win, fell through every
// branch and preventDefault()ed — which is exactly what suppresses the synthesized click.
// The palette was dead on every phone. One shared toggle, two call paths, no second state.
function toggleEmotePalette() {
  const palette = el('emote-palette');
  if (!palette) return;
  const open = palette.classList.toggle('open');
  for (const id of ['emote-btn', 'btn-emote']) el(id)?.classList.toggle('on', open);
}
function closeEmotePalette() {
  const palette = el('emote-palette');
  if (palette) palette.classList.remove('open');
  for (const id of ['emote-btn', 'btn-emote']) el(id)?.classList.remove('on');
}
function updateAbilityBar(now) {
  // W11-E1: the panel's attack slot rides the same per-frame pass. Mirrors the exact gate the
  // swing itself uses below (450ms / gear speed vs lastAttackAt), so the wipe can never disagree
  // with whether a press would actually land.
  ui.setAttackCooldown(1 - (now - lastAttackAt) / (450 / (gearTotals(state.equip).spd || 1)));
  // Touch declutter: the row itself hides until the first level-gated unlock (see
  // ABILITY_ROW_REVEAL_LV). Toggled here rather than on the 'stats' message so it can never
  // drift from the per-slot locks below, which this same pass owns.
  document.body.classList.toggle('abilityrow-locked', (store.me.level || 1) < ABILITY_ROW_REVEAL_LV);
  for (const { slot, ab, ring } of abilitySlotEls) {
    slot.classList.toggle('locked', (store.me.level || 1) < (ab.minLv || 1));
    const remain = Math.max(0, (abilityReadyAt[ab.k] || 0) - now);
    const deg = remain > 0 && ab.cdMs ? (remain / ab.cdMs) * 360 : 0;
    if (ring) ring.style.setProperty('--cd', deg.toFixed(0) + 'deg');
  }
}

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  // Locomotion P2: releasing the jump key launches a held charge (and, Phase 3, ends a glide).
  if (store.joined && keybinds.actionFor(e.code) === 'jump' && !editor.active) jumpRelease();
});
window.addEventListener('blur', () => { keys.clear(); jumpRelease(); blockSlotPointerHeld = false; }); // lost focus: end the push so it doesn't stick, and drop a held guard
// If the tab is hidden (Cmd-Tab / switch desktop) the keyup can be lost, leaving
// a movement key "stuck"; drop all held keys when we lose visibility/focus.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { keys.clear(); jumpRelease(); blockSlotPointerHeld = false; }
  else wakelock.reacquireIfWanted(); // WP-4A: the OS drops the wake lock on hide — re-take it on return
});
el('btn-menu').addEventListener('click', () => ui.openLastTab());
el('gb-save')?.addEventListener('click', () => { net.collapseGuestBadge(); ui.openClaim(); });
el('gb-x')?.addEventListener('click', () => net.collapseGuestBadge());
el('guest-chip')?.addEventListener('click', () => ui.openClaim());
// --- friendly-squirrel menu (#5 trade/party, #8 follow) ----------------------
let menuTargetId = null;
function hidePlayerMenu() { el('player-menu').style.display = 'none'; menuTargetId = null; }
function showPlayerMenu(rp, clientX, clientY) {
  menuTargetId = rp.data.id;
  el('pm-name').textContent = rp.data.name;
  el('pm-follow').textContent = followTarget === rp.data.id ? '🚫 Stop following' : '👣 Follow';
  const m = el('player-menu');
  m.style.display = 'flex';
  m.style.left = Math.min(window.innerWidth - 168, clientX) + 'px';
  // MEASURED, not the hardcoded 150 this used to carry: that literal was the three-row menu's
  // height, and adding Whisper (or anything after it) would have let the last row hang off the
  // bottom of a phone. offsetHeight is readable here because display was just set to flex.
  m.style.top = Math.max(0, Math.min(window.innerHeight - m.offsetHeight - 8, clientY)) + 'px';
}
el('pm-trade').addEventListener('click', () => { const rp = store.remotePlayers.get(menuTargetId); if (rp) net.netSend({ t: 'trade', a: 'req', name: rp.data.name }); hidePlayerMenu(); });
el('pm-party').addEventListener('click', () => { const rp = store.remotePlayers.get(menuTargetId); if (rp) { net.netSend({ t: 'party', a: 'invite', name: rp.data.name }); ui.toast(`Invited ${rp.data.name} to your party.`); } hidePlayerMenu(); });
el('pm-follow').addEventListener('click', () => {
  const rp = store.remotePlayers.get(menuTargetId);
  followTarget = (followTarget === menuTargetId) ? null : menuTargetId;
  if (rp) ui.toast(followTarget ? `Following ${rp.data.name}. Move to stop.` : 'Stopped following.');
  hidePlayerMenu();
});
el('pm-whisper').addEventListener('click', () => {
  const rp = store.remotePlayers.get(menuTargetId);
  hidePlayerMenu();
  if (!rp) return;
  whisperArmed = rp.data.name;
  setChatOpen(true);
  chatInput.value = whisperPrefix(rp.data.name);
  // Caret at the end, after the focus setChatOpen just did — otherwise a soft keyboard starts the
  // player typing in front of the name they just picked.
  const end = chatInput.value.length;
  chatInput.setSelectionRange?.(end, end);
});
// nearest visible friendly squirrel within reach (for the T/P shortcuts)
function nearestPlayer() {
  let best = null, bestD = 14;
  for (const rp of store.remotePlayers.values()) {
    if (rp.data.dead) continue;
    const d = Math.hypot(rp.entity.group.position.x - store.me.x, rp.entity.group.position.z - store.me.z);
    if (d < bestD) { bestD = d; best = rp; }
  }
  return best;
}

renderer.domElement.addEventListener('mousedown', (e) => {
  if (editor.active) return; // editor owns the left button while editing
  if (e.button !== 0 || !store.joined || ui.anyWindowOpen()) return;
  hidePlayerMenu();
  handleWorldPick(e.clientX, e.clientY, false);
});

// Same-layer check mirroring the server's gate (deck vs ground beneath).
function onMyLayer(y) {
  return Math.abs((y || 0) - store.me.y) < 2;
}

// THE INTERACT REACHES, PER KIND, AND THEY ARE THE SERVER'S OWN NUMBERS.
//
// THE BUG (owner, playing the prologue: "nothing happens when you press F next to Tansy"). Every
// candidate below used to be measured against ONE radius, 3.5, whatever kind it was. The server
// does not: handleInteract's NPC gate is 4, openChest is 3.6, handlePickup is 3 (plus the
// findRadius affix) and gatherNode — the one that matters — is 2.5. So a berry bush between 2.5
// and 3.5 units away was OFFERED by the client and REFUSED by the server, silently: gatherNode
// returns false with no toast and no frame, and the key does nothing at all.
//
// That is worse than a wasted keypress, because the same number also decides WHO WINS. The nearest
// candidate takes the prompt, so a bush 3.0 away outranked Tansy at 3.4 and stole Interact from
// her while being unable to use it. Measured on the live client with a guest walked round her
// barrow: three of the tiles in the ring around Tansy lit "F: Gather" for a bush 2.98-3.12 away,
// and F was dead on all three. The tutorial's forage beat and its trade beat both happen inside
// that ring.
//
// A CLIENT REACH MAY BE SHORTER THAN THE SERVER'S (an early refusal costs nothing but a step) and
// must never be LONGER (a promise the server will not keep). NPC and chest keep 3.5 for that
// reason — inside the server's 4 and 3.6 — and the two that were over are pulled back onto the
// server's own figure. `findRadius` is the pickup affix the server adds, read off the same totals
// the character sheet prints.
const INTERACT_REACH = { npc: 3.5, node: 2.5, chest: 3.5 };
function nearestInteractable() {
  let best = null;
  let bestD = Math.max(INTERACT_REACH.npc, INTERACT_REACH.node, INTERACT_REACH.chest, 3.5);
  const take = (d, reach, make) => { if (d <= reach && d < bestD) { bestD = d; best = make(); } };
  for (const n of store.npcs.values()) {
    if (!onMyLayer(n.entity.group.position.y)) continue;
    const d = Math.hypot(n.entity.group.position.x - store.me.x, n.entity.group.position.z - store.me.z);
    take(d, INTERACT_REACH.npc, () => ({ kind: 'npc', id: n.data.id, label: n.data.name }));
  }
  for (const n of store.nodes.values()) {
    if (!n.data.active || !onMyLayer(n.mesh.position.y)) continue;
    const d = Math.hypot(n.data.x - store.me.x, n.data.z - store.me.z);
    // "Forage", the owner's word for it ("it should prompt you to press F to forage") and the trade's
    // own name: every node here is Foraging's (berry bush, toadstool ring, weeping sap). It used to
    // read "Gather", a verb the game uses nowhere else. Only a RIPE node is offered (`active`
    // above), so a picked bush never prompts.
    take(d, INTERACT_REACH.node, () => ({ kind: 'node', id: n.data.id, label: 'Forage' }));
  }
  const lootReach = 3 + (gearTotals(state.equip).findRadius || 0); // handlePickup's gate, affix included
  for (const l of store.loots.values()) {
    if (!onMyLayer(l.marker.position.y)) continue;
    const d = Math.hypot(l.data.x - store.me.x, l.data.z - store.me.z);
    take(d, lootReach, () => ({ kind: 'loot', id: l.data.id, label: `Pick up ${itemName(l.data.item)}` }));
  }
  for (const c of store.chests.values()) {
    if (!c.data.active || !onMyLayer(c.mesh.position.y)) continue;
    const d = Math.hypot(c.data.x - store.me.x, c.data.z - store.me.z);
    take(d, INTERACT_REACH.chest, () => ({ kind: 'chest', id: c.data.id, label: '🎁 Open chest' }));
  }
  // THE CLIMB COMMAND is one more thing Interact acts on, and the nearest thing wins exactly as it
  // does for everything above: a squirrel pressed against bark with a berry bush a pace further off
  // climbs, and one standing AT the bush picks the berry. Being in this list is what makes the
  // command one path on every device: the F key, the touch ✋ pill (both call tryInteract) and the
  // on-screen hint ("F: Climb" / "✋ Climb", written by the proximity block from this same answer)
  // cannot disagree about what pressing it will do.
  // feat/zip-slide: the handle at the top of a zip line, or the top of a slide (F / ✋ gets on)
  if (store.dungeon && !store.me.ride && !store.me.climbing && !store.me.gliding && !store.me.jumping && !store.me.dead) {
    const r = boardableRide(store.dungeon, store.me.x, store.me.z, standLayerH());
    if (r) take(Math.hypot(r.top.x - store.me.x, r.top.z - store.me.z), RIDE.GRAB_R, () => ({ kind: 'ride', id: r.id, label: r.kind === 'zip' ? '🪢 Zip line' : '🛝 Slide' }));
  }
  const climb = climbCommandTarget();
  // INTERACT PRIORITY. Owner: "Is F interact? You can climb with it and pick berries?" — so when a
  // berry bush and a piece of bark are BOTH in reach, the choice has to be one a player can make on
  // purpose, and the only intent a walking squirrel expresses is WHERE IT IS LOOKING. Pure distance
  // cannot express it: standing between the two, F did whichever happened to be a few centimetres
  // nearer, and turning to face the bush changed nothing.
  //
  // So the climb is scored with a FACING BONUS rather than a raw distance: turn toward the trunk
  // and it wins, turn toward the bush and the bush wins, and the pill and the world prompt both
  // rename themselves as you turn, because both are written from this one answer. The bonus is a
  // handicap on the climb only, applied to a COPY of its distance — nothing else in this function
  // changes, so an NPC or a chest at your feet still beats a trunk you are staring at. Facing the
  // trunk subtracts FACING_BONUS; facing away adds it; the scale is the dot product of the heading
  // with the direction to the face, so it is continuous and there is no edge to fall off.
  if (climb) {
    const dx = climb.faceX - store.me.x, dz = climb.faceZ - store.me.z;
    const len = Math.hypot(dx, dz);
    const aim = len > 1e-6 ? (Math.sin(store.me.rot) * dx + Math.cos(store.me.rot) * dz) / len : 1;
    const score = Math.max(0, climb.dist - aim * INTERACT_FACING_BONUS);
    if (score < bestD && !(best && bestD <= INTERACT_AT_FEET)) best = climb;
  }
  return best;
}
// How much being FACED is worth when Interact has to choose between a trunk and everything else,
// in world units. One tile: enough that turning toward a bush a pace past the bark hands it the
// key, and small enough that a trunk you are pressed against still wins over a bush across the path.
const INTERACT_FACING_BONUS = 2;
// …and how close something else must be to count as AT YOUR FEET, where it beats the climb outright:
// standing on its tile (a little over half a tile from its centre).
const INTERACT_AT_FEET = 1.25;

// THE CLIMB COMMAND. Owner, live: "What is the climbing command? ... W being the command to climb
// (which doesn't work because it just moves you forward) is really throwing off climbing." There was
// no command: the only way on was the walk-in auto-latch below (pushing a blocked walk into bark),
// so W climbed only once you were already pressed against the right face and walked you forward
// everywhere else. Interact now latches too, from anywhere the latch can reach.
//
// AIMED BY climbcue.js, DECIDED BY climbLatchTargetAt. nearestClimbFace picks the trunk and the
// cell of it: the nearest climbable column with headroom and, within that ONE trunk, a cell that
// TOPS OUT when there is one close by, so the First Hollow's trunk is climbed by the half that
// mantles onto the perch. Its aim (the grid step to that cell) goes to the SAME shared helper the
// walk-in and the leap use, which mirrors the server's latchClimb. No second latch rule exists in
// the client, and test/climblatch.mjs pins this as the third call site.
//
// ONE MORE REFUSAL, and it is a display rule rather than a latch rule: when the aim is a cell that
// tops out but the helper can only hand back a cell of the trunk that does not (the good one is a
// step out of reach), F waits for that step instead of hanging the player at the top of a dead
// end. The prompt stays dim on the good face until then. The walk-in keeps the genre rule and
// grabs whatever bark it is pushed into.
//
// Feet are `refH`, the snapped floor layer the server holds as p.elev (the take-off layer mid-jump).
function climbCommandTarget() {
  if (!store.dungeon || store.me.dead || store.me.climbing || store.me.gliding || ui.anyWindowOpen()) return null;
  // THE AIR GRAB's half of refH. Owner, live: "if you jump towards a climbing wall and hit F, you
  // should be able to grab it." The request already went out mid-jump; what was wrong is the HEIGHT
  // everyone judged it at. me.y is the take-off LAYER for the whole arc (the server holds p.elev
  // the same way, deliberately — see handleMove), and me.jumpY is the arc itself, so mid-jump the
  // feet are at me.y + me.jumpY and nowhere else. Asking at the layer meant a grab taken at the top
  // of a hop was decided as though the player were still standing on the ground, and then LANDED
  // there. airGrabRise() below is the same number, sent as the additive `air` field so the server
  // can latch at the height the player actually reached.
  const refH = store.me.jumping ? store.me.y + airGrabRise() : standLayerH();
  const face = nearestClimbFace(store.dungeon, store.me.x, store.me.z, refH);
  if (!face) return null;
  const target = climbLatchTargetAt(store.dungeon, store.me.x, store.me.z, face.aimX, face.aimZ, refH);
  // THE REFUSAL, NARROWED TO WHAT IT IS FOR. It used to read `!target.col.mantle`, which meant "the
  // helper could only reach a cell that ADVERTISES no exit" — and on the First Hollow's trunk that
  // was the cell every player standing on the deck is nearest to, so F simply did nothing from the
  // one spot the tutorial sends you to. What the refusal protects against is hanging the player at
  // a dead end, and since tickClimb now tops out onto anything standable level with the lip
  // (shared/dungeon.js mantleTargetAt), the question to ask is that one: topsOutAt, the same
  // predicate the cue's prompt uses and the same rule the server applies at the top.
  if (!target || (face.topsOut && !topsOutAt(store.dungeon, target.tx, target.ty, target.col))) return null;
  const fp = facePoint(store.me.x, store.me.z, target.tx, target.ty, store.dungeon);
  return { kind: 'climb', label: 'Climb', tx: target.tx, ty: target.ty, col: target.col, faceX: fp.x, faceZ: fp.z, dist: faceDistance(store.me.x, store.me.z, target.tx, target.ty, store.dungeon) };
}

// Latch onto a column: the F command's, or the walk-in's. FACE IT FIRST AND SAY SO: the server's
// latchClimb tries the tile p.rot faces before the four neighbours, and the cell that tops out is
// often the DIAGONAL one, which only the faced tile can name. The heading sent is the GRID step to
// the cell, not the direction to its centre: the server rounds sin/cos of the heading to pick its
// faced tile, and from the far side of a tile a diagonal cell's centre can sit less than 22.5
// degrees off an axis, which rounds to the orthogonal neighbour instead. A grid step rounds to
// itself. So the heading goes out on a move frame ahead of the request (the server processes a
// socket's frames in order), then the request, then the same 500 ms debounce every latch stamps.
function climbCommandLatch(target) {
  const now = performance.now();
  if (now < (store.me.climbReadyAt || 0)) return;
  const here = worldToTile(store.me.x, store.me.z);
  store.me.rot = Math.atan2(target.tx - here.tx, target.ty - here.ty);
  sendMove(false);
  net.netSend({ t: 'climb', a: 'on', air: airGrabRise() });
  store.me.climbReadyAt = now + 500;
}

function airGrabRise() {
  return store.me.jumping ? Math.max(0, store.me.jumpY || 0) : 0;
}

// Turn to what the paws are going into, and say so, before asking for it.
function faceThing(rec) {
  const at = rec && rec.mesh && rec.mesh.position;
  if (!at || store.me.moving || Math.hypot(at.x - store.me.x, at.z - store.me.z) < 0.3) return;
  store.me.rot = Math.atan2(at.x - store.me.x, at.z - store.me.z);
  sendMove(false);
}
const talk = { id: null, n: 9, wait: 0, k: 0, px: 0, look: 0, turn: 0, fresh: 1, ok: false, x: 0, y: 0, z: 0 };   // who was last spoken to (charm.js converse)
function startTalk(id) { if (store.npcs.has(id)) { faceThing({ mesh: store.npcs.get(id).entity.group }); talk.id = id; talk.n = 0; talk.wait = 0.25; } }
// THE TALKING SHOT. With somebody's window open the lens comes in a little on the pair of you and slides them into the
// part of the screen the window leaves free. A window that fills the screen (a phone) moves nothing.
// How far to swing round so neither of you hides the other: at least 38 degrees off the line between you.
function sideOn(dx, dz) {
  const o = camOffset(), a = Math.atan2(o.x, o.z) - Math.atan2(-dx, -dz), d = Math.atan2(Math.sin(a), Math.cos(a)), MIN = 0.66;
  return Math.abs(d) < MIN ? (d < 0 ? -MIN : MIN) - d : 0;
}
function talkShot(dt, target) {
  const n = talk.id !== null ? store.npcs.get(talk.id) : null, g = n && n.entity.group.position, w = el('win-npc');
  const open = w.style.display !== 'none', on = !!g && !finale.on && !editor.active && (open || (n.entity._bubble && !store.me.moving)) && Math.hypot(g.x - store.me.x, g.z - store.me.z) < 5.5 && Math.abs(g.y - store.me.y) < 2.5;
  if (on) {
    talk.x = (g.x - store.me.x) / 2; talk.y = (g.y - store.me.y) / 2; talk.z = (g.z - store.me.z) / 2;
    if (--talk.look <= 0) { talk.look = 20; const r = w.getBoundingClientRect(); talk.px = open && r.left > innerWidth * 0.3 ? innerWidth / 2 - r.left * 0.52 : 0; talk.ok = !open || talk.px > 0; if (talk.fresh) { talk.fresh = 0; talk.turn = sideOn(talk.x, talk.z); } }
  } else { talk.look = 0; talk.fresh = 1; }
  document.body.classList.toggle('talking', on && talk.ok);
  talk.k += ((on && talk.ok ? 1 : 0) - talk.k) * (prefersReducedMotion() ? 1 : 1 - Math.exp(-dt * 6));
  const own = store.me.tag && store.me.tag.sprite.material;
  if (own && (talk.k > 0.002 || talk.had)) { own.opacity = 1 - Math.min(1, talk.k * 1.6); own.transparent = true; talk.had = talk.k > 0.002; }   // your own name would lie across their face
  if (talk.k < 0.002) { talk.k = 0; if (camera.view && camera.view.enabled) camera.clearViewOffset(); return; }
  target.x += talk.x * talk.k; target.y += talk.y * talk.k; target.z += talk.z * talk.k;
  camera.setViewOffset(innerWidth, innerHeight, talk.px * talk.k, 0, innerWidth, innerHeight);
}
function tryInteract() {
  const target = nearestInteractable();
  if (!target) return;
  if (target.kind === 'climb') {
    climbCommandLatch(target);
  } else if (target.kind === 'ride') {
    net.netSend({ t: 'ride', a: 'on', id: target.id });   // feat/zip-slide: the server lets you on ({ev,k:'ride',on:1} starts it here)
  } else if (target.kind === 'loot') {
    net.netSend({ t: 'pickup', id: target.id });
    sfx.loot();
  } else if (target.kind === 'chest') {
    faceThing(store.chests.get(target.id));
    net.netSend({ t: 'openchest', id: target.id });
    sfx.ui();
  } else {
    if (target.kind === 'node') { faceThing(store.nodes.get(target.id)); cue(store.me.entity, 'rummage'); } else startTalk(target.id);
    net.netSend({ t: 'interact', id: target.id });
    sfx[target.kind === 'node' ? 'gather' : 'ui']();
  }
}

const PICK_ANCHOR_Y = 0.85;   // torso height: the fattest part of a sqwirl silhouette
const PLAYER_MENU_REACH = 14; // unchanged: how far away you can still open the 🤝/🐿️/👣 menu
const pickVec = new THREE.Vector3();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const groundPoint = new THREE.Vector3();

// World point → CSS pixels. Returns null when the anchor doesn't project in front of
// the camera, which marks the candidate assist-ineligible (a real ray hit still counts).
function projectToScreen(x, y, z) {
  pickVec.set(x, y, z).project(camera);
  if (!Number.isFinite(pickVec.x) || !Number.isFinite(pickVec.y) || pickVec.z > 1) return null;
  return {
    sx: (pickVec.x * 0.5 + 0.5) * viewportW(),
    sy: (-pickVec.y * 0.5 + 0.5) * viewportH(),
  };
}

// ── YOUR OWN SQWIRL, AS A BOX ON SCREEN ──────────────────────────────────────
// A new player's first level-up happens at the training dummy, and "Quest complete", "⭐ Level 2!"
// and "Quest accepted" arrive in the same instant. The toast stack was parked above the coach card
// and grew UP, so three of them reached the squirrel and hid the level-up glow and sparkles
// (levelup.js) the moment is for. The stack now keeps clear of this box (ui.js layoutToasts, the
// decision in hudlayout.js toastDock), and it is MEASURED from the live camera every frame
// because the squirrel's size on screen moves with the zoom and the pitch (hudlayout.js selfBox
// says what goes into it). Null when there is no squirrel standing at the centre of the screen
// (the editor's free camera, pre-join, a zone load), and the stack then keeps to its old spot.
const SELF_CREST = 2.1;   // world units: levelup.js's spiral tops out at 0.12 + SELF.rise (1.95)
const SELF_POOL_R = 0.95; // levelup.js SELF.poolR: the light on the ground under your feet
const _selfDir = new THREE.Vector3();
const _selfVp = new THREE.Vector2();
function measureSelfScreen() {
  const ent = store.me.entity;
  if (!ent || !ent.group.visible || !ent.group.parent || editor.active) { store.meScreen = null; return; }
  camera.getWorldDirection(_selfDir);
  // The viewport as the ruler last measured it (syncRendererSize's setSize), rather than a fresh
  // clientWidth read: this runs every frame, after the HUD has written styles.
  renderer.getSize(_selfVp);
  const tag = store.me.tag && store.me.tag.sprite;
  const shown = !!(tag && tag.visible);
  store.meScreen = selfBox({
    vw: _selfVp.x, vh: _selfVp.y,
    ppu: _selfVp.y * camera.zoom / Math.max(1e-6, camera.top - camera.bottom) / lensK, // (nearer when scenery pushes the lens in)
    sinPitch: -_selfDir.y, lift: LENS_LIFT,
    crest: SELF_CREST, poolR: SELF_POOL_R,
    tagY: shown ? tag.position.y : 0, tagW: shown ? tag.scale.x : 0, tagH: shown ? tag.scale.y : 0,
  });
}

// Build the candidate list for a pointer position, run the ray once over all of them,
// and let picking.js decide. `kinds` narrows the search (the hover tooltip wants enemies
// only). Returns the winning candidate ({ kind, id, ref, ... }) or null.
function pickAt(clientX, clientY, { touch = false, kinds = ['npc', 'enemy', 'player'] } = {}) {
  hoverNdc.x = (clientX / viewportW()) * 2 - 1;
  hoverNdc.y = -(clientY / viewportH()) * 2 + 1;
  hoverRay.setFromCamera(hoverNdc, camera);
  const cands = [];
  const groups = [];
  const owner = new Map(); // actor group -> its candidate, for walking a ray hit back up
  const add = (kind, id, group, ref) => {
    const p = group.position;
    const s = projectToScreen(p.x, p.y + PICK_ANCHOR_Y, p.z);
    const c = { kind, id, ref, sx: s ? s.sx : 0, sy: s ? s.sy : 0, offscreen: !s, rayHit: false, depth: 0 };
    cands.push(c);
    groups.push(group);
    owner.set(group, c);
  };
  if (kinds.includes('npc')) {
    for (const n of store.npcs.values()) {
      if (!onMyLayer(n.entity.group.position.y)) continue; // no talking through floors
      add('npc', n.data.id, n.entity.group, n);
    }
  }
  if (kinds.includes('enemy')) {
    for (const en of store.enemies.values()) {
      if (en.data?.dead || en.data?.burrowed) continue;
      add('enemy', en.data.id, en.entity.group, en);
    }
  }
  // No player targeting mid-trade — the trade window owns that interaction (unchanged).
  if (kinds.includes('player') && !state.inTrade) {
    for (const rp of store.remotePlayers.values()) {
      if (rp.data.dead) continue;
      add('player', rp.data.id, rp.entity.group, rp);
    }
  }
  if (!cands.length) return null;
  for (const h of hoverRay.intersectObjects(groups, true)) {
    let o = h.object;
    while (o && !owner.has(o)) o = o.parent;
    const c = o && owner.get(o);
    if (c && !c.rayHit) { c.rayHit = true; c.depth = h.distance; }
  }
  return resolvePick(cands, clientX, clientY, { touch });
}

// Where a click lands on the ground plane at the player's own elevation — used only to
// place the "nothing there" ping, so it never needs to be exact.
function groundPointAt(clientX, clientY) {
  hoverNdc.x = (clientX / viewportW()) * 2 - 1;
  hoverNdc.y = -(clientY / viewportH()) * 2 + 1;
  hoverRay.setFromCamera(hoverNdc, camera);
  groundPlane.constant = -(store.me.y || 0);
  return hoverRay.ray.intersectPlane(groundPlane, groundPoint) ? groundPoint : null;
}

// A click that resolves to nothing used to be completely silent, which is half of why
// "nothing happened" felt like a bug rather than a miss. Drop a small ground ping (the
// existing store.effects idiom) so the click is always visibly acknowledged. Throttled
// so click-to-swing spam doesn't turn into a carpet of rings.
let lastMissPingAt = 0;
function pickMissFeedback(clientX, clientY) {
  const now = performance.now();
  if (now - lastMissPingAt < 250) return;
  lastMissPingAt = now;
  const p = groundPointAt(clientX, clientY);
  if (p) fx.spawnClickPing(p.x, p.z);
}

// Open the Trade/Party/Follow menu for a picked squirrel — or say why not. Selecting a
// player NEVER swings, so it can never boop them.
function selectPlayerId(id, clientX, clientY) {
  const rp = store.remotePlayers.get(id);
  if (!rp) return;
  const d = Math.hypot(rp.entity.group.position.x - store.me.x, rp.entity.group.position.z - store.me.z);
  if (d > PLAYER_MENU_REACH) { ui.toast(`Walk closer to ${rp.data.name}.`); return; }
  showPlayerMenu(rp, clientX, clientY);
}

// The single click/tap outcome path, shared by mouse and touch.
function handleWorldPick(clientX, clientY, touch) {
  const hit = pickAt(clientX, clientY, { touch });
  if (hit) {
    if (hit.kind === 'npc') { interactNpcId(hit.id); return true; }
    if (hit.kind === 'player') { selectPlayerId(hit.id, clientX, clientY); return true; }
    // X-6: while a lock is held, clicking another enemy MOVES it (explicit beats sticky);
    // with no lock this is unchanged W-E2 behaviour — aim this one swing at what you hit.
    if (hit.kind === 'enemy') {
      clickMovesLock(hit.id);
      clickEnemyId = hit.id;
      attackQueued = true;
      // Mobile parity: the enemy card (name / level / HP / kill-quest progress) was bound to
      // `pointermove` hover, so a phone player could not see what they were about to fight.
      // A tap already resolves the exact same pick — surface the card off that, timed out the
      // way the minimap's tap card is, since there is no pointerleave coming to take it down.
      if (touch) showEnemyTipTimed(hit.id, clientX, clientY);
      return true;
    }
  }
  // fix/world-notes: a tap on a signpost reads it (touch has no hover), and is not a miss.
  if (touch) {
    const sign = signpostAt(clientX, clientY);
    if (sign) { hud.showSignTipTimed(sign.names, clientX, clientY); return true; }
  }
  // Nothing targetable. On desktop a world click has always been "swing" — keep that;
  // touch has its own dedicated ⚔️ button, so a stray tap must NOT swing (that stray
  // swing next to a friend was the mobile boop). Either way, ping so it isn't silent.
  if (!touch) attackQueued = true;
  pickMissFeedback(clientX, clientY);
  return false;
}
// Interact with a clicked NPC if you're close enough, else nudge you to walk over.
function interactNpcId(id) {
  const rec = store.npcs.get(id);
  if (!rec) return;
  const d = Math.hypot(rec.entity.group.position.x - store.me.x, rec.entity.group.position.z - store.me.z);
  if (d > 4.5) { ui.toast(`Walk closer to ${rec.data.name}.`); return; }
  startTalk(id);
  net.netSend({ t: 'interact', id });
  sfx.ui();
}

let lastAttackAt = 0;

// ---------------------------------------------------------------------------
// Camera orbit — WoW-style mouselook: hold right (or middle) mouse and drag,
// from ANYWHERE on screen that isn't a UI panel, to rotate yaw AND pitch.
// Window-level listeners + pointer capture so the drag can't be lost to
// overlays or leaving the window.
// ---------------------------------------------------------------------------
let orbitPointerId = null;
let orbitLastX = 0;
let orbitLastY = 0;
let orbitMoved = false;
// DESKTOP MOUSE ONLY. The touch look-drag is viewport-relative (camassist.orbitSens) —
// a captured mouse pointer has no screen-edge budget to normalise against, and desktop has
// no portrait/landscape flip to be inconsistent across, so this stays a fixed rad/px and
// the shipped feel is unchanged.
const ORBIT_YAW_SENS = 0.009;   // rad per px
const ORBIT_PITCH_SENS = 0.006; // rad per px
// When the player last touched ANY camera control (drag, keys, rotate strip, zoom). The pitch
// auto-reset reads it and nothing else does: "intent wins" — an assist that fights a live
// input is a bug, so every camera writer stamps this and the assist waits them out.
let lastCamInputAt = -1e9;
// `zoomStep` comes from the two ZOOM writers only (the wheel, and zoomBy for pinch and the +/−
// buttons): how far that input actually moved the player's own zoom, as |ln(after/before)|.
const noteCamInput = (zoomStep = null) => {
  lastCamInputAt = performance.now();
  // ZOOM IS CAMERA INTENT, BUT IT IS NOT A TURN. It stamps the one clock above like every other
  // camera writer (the pitch assist must stand down while you pinch), then reports as its OWN
  // lesson and stops there. It used to fall through to `note('cam')` below, so a scroll finished
  // "Look around" without the camera ever turning, and the rest of that same scroll ran straight
  // on through the zoom card before anyone had read it. One lit control, one predicate. Nor does
  // it ask for the beat's wire frame: the server's tutLook goal is the turn, and stays the turn.
  if (zoomStep !== null) { coach.note('zoom', { step: zoomStep }); return; }
  // BEAT 2 is the only step in the chain the server can never observe: camYaw/camPitch never
  // leave this file, and the `rot` in the {t:'m'} frame is the heading of MOTION, not of the
  // camera. So the client says so, exactly once while the look card is live — coach.wantsStep
  // returns true at most once per card, and the server credits it only if `tutLook` is the
  // ACTIVE beat with a {kind:'coach', sig:'look'} goal, so the frame cannot advance anything
  // else. A server without that case drops it silently (the dispatcher has no `default`).
  //
  // ORDER MATTERS, AND THE OTHER ORDER WAS A SHIPPED BLOCKER — found while capturing stills for
  // the front-and-centre pass, on a REAL right-drag rather than in a test that sends the frame by
  // hand. `wantsStep` asks the LIVE card ("is the card on screen the one whose predicate is
  // `cam`?"); `note('cam')` is what advances PAST that card. Asking afterwards asked the NEXT
  // card — look-talk, whose predicate is `beat` — so the answer was always false and the frame
  // was never sent at all. tutLook's goal is `{kind:'coach', sig:'look'}` and nothing else on the
  // wire credits it, so beat 2 sat at 0/1 forever for every player who turned their camera.
  // (test/tutorialwalk.mjs §2 sends the frame itself, which is why a green suite never saw this;
  // test/coachcenter.mjs §4 now pins the order and drives the real machine through it.)
  if (coach.wantsStep('look')) net.netSend({ t: 'coach', step: 'look' });
  coach.note('cam');
};
const UI_SELECTOR = '.panel, .window, button, input, #minimap, #hotbar, #item-tip';

// ── INVERT Y (the one missing camera preference) ─────────────────────────────
// Scoped to the DRAG, deliberately. The keyboard tilt keys are labelled "Tilt Camera Up" /
// "Tilt Camera Down" in the Controls tab and on the card, so inverting those would make two
// pieces of shipped copy lie; a drag has no such promise attached to it. Default OFF, which is
// what the research found is the near-universal default, and the key is only written once the
// player has actually expressed a preference — same inverted-free style as FOLLOWCAM_KEY.
const INVERT_Y_KEY = 'squirrelInvertY';
function invertLookY() {
  try { return localStorage.getItem(INVERT_Y_KEY) === '1'; } catch { return false; }
}
function setInvertLookY(on) {
  try { localStorage.setItem(INVERT_Y_KEY, on ? '1' : '0'); } catch { /* unsaved, still live */ }
  return on;
}

// ── RELEASE INERTIA ──────────────────────────────────────────────────────────
// A drag that stops dead the instant the thumb leaves the glass reads as the camera being
// yanked out of your hand. The fix is the ordinary one — carry the release velocity and decay
// it — and the ONE constraint that matters here is that it must not become a second yaw writer:
// `camYaw` already has exactly one integrator in animate() (`camYaw += spin * dt * SPIN_RATE`), fed by
// `camSpin`, and the rotate strip's notch step proved that channel works for a transient. So the
// coast is expressed as a camSpin value that decays, not as its own += on camYaw.
//
// YAW ONLY. Pitch is a CLAMPED band 0.81 rad wide with an auto-reset easing it home; coasting
// into a clamp stops dead anyway (which is the exact feel this exists to remove) and coasting
// against the assist would be two systems moving one number. Yaw is unbounded and has none of
// that, so it is the axis where inertia is unambiguously an improvement.
const LOOK_INERTIA_DECAY = 3.6;   // per-second exponential decay; ~95% spent in 800ms
const LOOK_INERTIA_MIN = 0.05;    // below this the coast is imperceptible — snap to 0 and stop
const LOOK_INERTIA_MAX = 2.5;     // a frantic swipe must not launch the world into a spin
// The yaw integrator's rate, named ONCE. It was a bare 2.4 at the single site that spends it,
// which was fine while that site was the only place that cared; the inertia below has to convert
// measured px/s into the same units, and a second copy of a number that must agree is how two
// numbers that must agree stop agreeing. Same rule the zoom band block states for ZOOM_MIN/MAX.
const SPIN_RATE = 2.4; // rad/s at full deflection
let lookVelAt = 0;      // timestamp of the last sampled move
let lookVelSpin = 0;    // the last sampled rate, already in camSpin units
let coastSpin = 0;      // what animate() is currently spending
function noteLookVelocity(yawDelta) {
  const now = performance.now();
  const dtMs = now - lookVelAt;
  lookVelAt = now;
  // A first sample, a stalled finger, or a frame so long the rate is meaningless: no launch.
  if (!(dtMs > 0) || dtMs > 120) { lookVelSpin = 0; return; }
  const spin = (yawDelta / (dtMs / 1000)) / SPIN_RATE;
  lookVelSpin = Math.max(-LOOK_INERTIA_MAX, Math.min(LOOK_INERTIA_MAX, spin));
}
function releaseLookInertia() {
  // Only a gesture still moving at the moment of release coasts. A finger that came to rest on
  // the glass and then lifted has said "stop here", and honouring that is the whole of Nesky's
  // "intent wins" applied to the END of a gesture rather than the start of one.
  if (performance.now() - lookVelAt > 120) { lookVelSpin = 0; return; }
  coastSpin = Math.abs(lookVelSpin) > LOOK_INERTIA_MIN ? lookVelSpin : 0;
  lookVelSpin = 0;
}
// Any deliberate camera input kills a live coast outright rather than summing with it.
function stopLookInertia() { coastSpin = 0; lookVelSpin = 0; }

// A look-drag finger is DOWN. Module-scope because the chase camera's yaw trail (in animate())
// has to see it: the trail's suspend guard checked only `spin`, so a finger dragging the camera
// one way while the trail pulled it back behind your heading fought for the same `camYaw` every
// frame — the assist and the intent both writing, which is exactly what "intent wins" forbids.
// The rotate strip needs no equivalent flag: it drives camSpin, which `spin` already covers.
let lookDragActive = false;

window.addEventListener('pointerdown', (e) => {
  // LEFT (0) too, so you can attack AND drag to look at the same time — but for left
  // we must NOT preventDefault, or it would swallow the canvas mousedown that fires
  // the attack. Right/middle (2/1) keep their dedicated look-drag behaviour.
  if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
  if (e.pointerType === 'touch') return;
  if (editor.active && e.button === 0) return; // left-drag edits, not look, while editing
  if (e.target.closest && e.target.closest(UI_SELECTOR)) return;
  orbitPointerId = e.pointerId;
  orbitLastX = e.clientX;
  orbitLastY = e.clientY;
  orbitMoved = false;
  // For RIGHT/MIDDLE: capture the pointer + suppress default so a look-drag survives
  // leaving the window. For LEFT we do NEITHER — capturing to <body> would steal the
  // canvas mousedown that fires the attack; the window-level move listener still
  // tracks a left-drag while the cursor is over the page.
  if (e.button !== 0) {
    try { document.body.setPointerCapture(e.pointerId); } catch { /* best-effort */ }
    document.documentElement.style.cursor = 'grabbing';
    e.preventDefault();
  }
});
window.addEventListener('pointermove', (e) => {
  if (e.pointerId !== orbitPointerId) return;
  const dx = e.clientX - orbitLastX;
  const dy = e.clientY - orbitLastY;
  if (dx || dy) { if (!orbitMoved) document.documentElement.style.cursor = 'grabbing'; orbitMoved = true; } // cursor only on a real drag, so a click doesn't flicker
  camYaw -= dx * ORBIT_YAW_SENS;
  camPitch = THREE.MathUtils.clamp(camPitch + dy * ORBIT_PITCH_SENS, editor.active ? EDIT_PITCH_MIN : PITCH_MIN, editor.active ? EDIT_PITCH_MAX : PITCH_MAX);
  noteCamInput(); // intent wins: a live drag suspends the pitch auto-reset
  orbitLastX = e.clientX;
  orbitLastY = e.clientY;
});
for (const evName of ['pointerup', 'pointercancel']) {
  window.addEventListener(evName, (e) => {
    if (e.pointerId !== orbitPointerId) return;
    orbitPointerId = null;
    try {
      document.body.releasePointerCapture(e.pointerId);
    } catch { /* already released */ }
    document.documentElement.style.cursor = '';
  });
}
// never show the browser context menu over the game world
window.addEventListener('contextmenu', (e) => {
  if (!(e.target.closest && e.target.closest(UI_SELECTOR))) e.preventDefault();
});

// Hover an enemy → tooltip with name/level/HP and any active kill-quest for it.
const hoverRay = new THREE.Raycaster();
const hoverNdc = new THREE.Vector2();
window.addEventListener('pointermove', (e) => {
  if (orbitPointerId !== null || !store.joined) return; // dragging the camera, or not in game
  if (e.target.closest && e.target.closest(UI_SELECTOR)) { hud.hideEnemyTip(); return; }
  // Same assist as the click path (enemies only — this tooltip is enemy-specific), so
  // what the tooltip highlights is exactly what a click there would target.
  const hit = pickAt(e.clientX, e.clientY, { touch: false, kinds: ['enemy'] });
  if (hit) hud.showEnemyTip(hit.id, e.clientX, e.clientY);
  else hud.hideEnemyTip();
  // fix/world-notes: a signpost under the pointer names where it points (an enemy wins the spot).
  const sign = hit ? null : signpostAt(e.clientX, e.clientY);
  if (sign) hud.showSignTip(sign.names, e.clientX, e.clientY);
  else hud.hideSignTip();
});

// THE SIGNPOST UNDER A SCREEN POINT (fix/world-notes): the nearest post whose box the pointer's ray
// crosses (world.js collects them, with their names, as `signposts`), or null.
const _signHit = new THREE.Vector3();
function signpostAt(clientX, clientY) {
  const list = store.zoneMeshes && store.zoneMeshes.signposts;
  if (!list || !list.length) return null;
  hoverNdc.x = (clientX / viewportW()) * 2 - 1;
  hoverNdc.y = -(clientY / viewportH()) * 2 + 1;
  hoverRay.setFromCamera(hoverNdc, camera);
  let best = null, bestD = Infinity;
  for (const s of list) {
    if (!hoverRay.ray.intersectBox(s.box, _signHit)) continue;
    const dd = hoverRay.ray.origin.distanceTo(_signHit);
    if (dd < bestD) { bestD = dd; best = s; }
  }
  return best;
}

// showEnemyTip/hideEnemyTip now live in hud.js.

// showPartyInvite/hidePartyInvite now live in hud.js; these two listeners stay here
// (not in hud.js) since they send a network message — keeps hud.js net-ignorant.
el('pi-accept').addEventListener('click', () => { net.netSend({ t: 'party', a: 'accept' }); hud.hidePartyInvite(); });
el('pi-decline').addEventListener('click', () => { net.netSend({ t: 'party', a: 'decline' }); hud.hidePartyInvite(); });

// partyIds/renderPartyPanel now live in hud.js (hud.partyIds is imported below).

// ---------------------------------------------------------------------------
// Touch controls — twin-stick: left-thumb joystick (move) + right-side drag
// (look), plus on-screen buttons. Handlers are bound unconditionally; desktop
// never fires touch events, so this is purely additive and can't affect mouse/
// keyboard play. The on-screen UI's *visibility* follows the last input used
// (pointerType), so a touchscreen laptop with a mouse is never locked into a mode.
// ---------------------------------------------------------------------------
// `sprint` is decided by the animate loop (the one place that knows live stamina) via
// touchinput.js's isRingSprint(); it is mirrored here only to drive the ring's lit state.
const touchVec = { x: 0, y: 0, active: false, sprint: false };
let joyBaseEl = null; // cached for the per-frame sprint-ring toggle in animate()

function bindTouchControls() {
  const zone = el('joy-zone');
  const base = el('joy-base');
  const nub = el('joy-nub');
  joyBaseEl = base;
  const RADIUS = 48;

  // Park the ring at its resting spot. A joystick with no idle affordance is the
  // classic "I can't move" trap — players never see where to drag. The spot itself is
  // now #joy-zone's CSS (the grab circle IS the stick's location); the ring just sits
  // dead centre of it, so the two can never drift apart the way they would when both
  // carried their own hardcoded offsets.
  function parkJoy() {
    base.classList.remove('grabbing');
    base.classList.remove('sprint');
    base.style.bottom = '';
    base.style.left = '50%';
    base.style.top = '50%';
    nub.style.transform = 'translate(-50%, -50%)';
  }
  parkJoy();

  bindJoystick({
    zone,
    base,
    nub,
    radius: RADIUS,
    onVec: (x, y) => { touchVec.x = x; touchVec.y = y; touchVec.active = true; },
    onRelease: () => {
      touchVec.x = 0; touchVec.y = 0; touchVec.active = false; touchVec.sprint = false;
      base.classList.remove('sprint');
      parkJoy();
    },
  });

  // Right-side drag = camera look (yaw + pitch), tracked by its own finger so it
  // runs at the same time as the joystick. Any touch that doesn't start on the
  // joystick zone or a button becomes a look-drag.
  const LOOK_EXCLUDE =
    '#joy-zone, #touch-ui button, .tbtn, .panel, .window, button, input, #minimap, #hotbar, #chat-panel';
  let lookId = null;
  // The tap-vs-drag decision lives in camassist.createLookGesture (pure, and driven directly by
  // test/touchmulti.mjs §E — the coverage the plan named as the highest-value test it adds).
  // main.js owns the instance and does nothing but feed it coordinates: the threshold, the time
  // gate and the dead zone are all its business, so there is ONE place that decides whether a
  // finger is talking to the camera or to the world.
  const look = camassist.createLookGesture();
  // EDITOR OWNS ITS DRAGS. A touch dispatches pointer events as well as touch events, so before
  // this guard one finger dragged in the editor fed BOTH editor.onMove (marquee / paint / move)
  // and the camera orbit — you could not draw a selection box without spinning the world. The
  // tap-pick in endLook already checked `!editor.active`; the DRAG never did (plan §3.2, fix #11).
  // Checked at BOTH ends of the gesture on purpose: pointerdown lands before touchstart in every
  // engine that ships both, but this must not depend on that ordering, and the touchmove check is
  // ordering-proof — by the first move the editor has certainly decided whether it owns the press.
  const editorOwnsDrag = () => editor.active && editor.dragging;
  window.addEventListener('touchstart', (e) => {
    if (lookId !== null || editorOwnsDrag()) return;
    for (const touch of e.changedTouches) {
      const tgt = touch.target;
      if (tgt && tgt.closest && tgt.closest(LOOK_EXCLUDE)) continue;
      lookId = touch.identifier;
      look.start(touch.clientX, touch.clientY, performance.now());
      stopLookInertia(); // a finger back on the glass catches the coast, like stopping a globe
      lookVelAt = performance.now();
      lookDragActive = true;
      break;
    }
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    for (const touch of e.changedTouches) {
      if (touch.identifier !== lookId) continue;
      // The editor claimed this press after we did (or instead of us): hand the drag over whole
      // rather than splitting it. Releasing lookId also drops the tap-pick, which endLook would
      // have skipped anyway while editing.
      if (editorOwnsDrag()) { lookId = null; lookDragActive = false; look.cancel(); continue; }
      // Zero until the gesture clears the dead zone, so a tap that drifts moves nothing.
      const d = look.move(touch.clientX, touch.clientY, performance.now());
      if (d.dx || d.dy) {
        // VIEWPORT-RELATIVE, unlike the desktop mouse orbit above. A phone's width changes by
        // 2.2× when you rotate it, so the fixed 0.009 rad/px meant the SAME sweep turned the
        // camera 201° in portrait and 435° in landscape. camassist.orbitSens makes a full sweep
        // one full turn in either orientation; see its header for the tradeoff it accepts.
        const sens = camassist.orbitSens(viewportW(), viewportH());
        const yawDelta = -d.dx * sens.yaw;
        camYaw += yawDelta;
        // INVERT Y is applied HERE and nowhere else: this is the only pitch writer a phone has,
        // and the preference is about the DRAG, not about the camera (the keyboard tilt keys are
        // named "up"/"down" on the card, so inverting those would make the card lie).
        camPitch = camassist.clampPitch(
          camPitch + d.dy * sens.pitch * (invertLookY() ? -1 : 1), PITCH_MIN, PITCH_MAX,
        );
        // RELEASE INERTIA: remember the last yaw the finger asked for, per unit time, so letting
        // go coasts instead of stopping dead. Stored as a rate and spent through the same camSpin
        // the animate loop already integrates — never a second yaw writer.
        noteLookVelocity(yawDelta);
        noteCamInput(); // intent wins: a live drag suspends the pitch auto-reset
      }
      e.preventDefault();
    }
  }, { passive: false });
  const endLook = (e) => {
    for (const touch of e.changedTouches) {
      if (touch.identifier !== lookId) continue;
      // A tap (no drag) on the world targets whatever is under the finger: townsfolk →
      // talk, enemy → swing at it, squirrel → their Trade/Party/Follow menu (W-E2 — the
      // menu was previously unreachable on touch, since the only path to it was the
      // desktop mousedown handler picking a mesh-exact ray hit through a fingertip).
      // end() consumes the gesture, so the touchend/touchcancel pair for one finger picks once.
      if (look.end() && store.joined && !ui.anyWindowOpen() && !editor.active) {
        hidePlayerMenu();
        handleWorldPick(touch.clientX, touch.clientY, true);
        // Suppress the browser's compatibility mouse events for this tap. Without this
        // the synthetic mousedown re-enters the desktop handler above and double-handles
        // the tap — and, before W-E2, that was the path where a missed tap queued a swing
        // and the server's friendly-slap booped whoever you were standing next to.
        if (e.cancelable) e.preventDefault();
      }
      // A tap has no velocity to carry (the dead zone means it never moved the camera at all),
      // so this is a no-op for picks and a coast only for real drags.
      releaseLookInertia();
      lookId = null;
      lookDragActive = false;
    }
  };
  window.addEventListener('touchend', endLook);
  window.addEventListener('touchcancel', endLook);

  // attack button: tap attacks; holding keeps swinging
  let attackHold = 0;
  el('btn-attack').addEventListener('touchstart', (e) => {
    attackQueued = true;
    clearInterval(attackHold);
    attackHold = setInterval(() => { attackQueued = true; }, 280);
    e.preventDefault();
  }, { passive: false });
  for (const evName of ['touchend', 'touchcancel']) {
    el('btn-attack').addEventListener(evName, () => clearInterval(attackHold));
  }

  // Interact: the LABEL is the button on touch. Players were tapping the words
  // "✋ Open chest" (of course they were — it's a phone, and it looks like a button)
  // while the only live control was a separate floating ✋ off to the side, so nothing
  // happened. Both elements are wired to the same tryInteract() so they can never
  // disagree; the pill is the one that actually gets shown (see the HUD sync below).
  for (const id of ['btn-interact', 'interact-hint']) {
    el(id).addEventListener('touchstart', (e) => {
      tryInteract();
      e.preventDefault();
    }, { passive: false });
  }

  // WP-5D Block — touch parity for the desktop hold-B bind, and the last MISSING verb in the
  // parity audit's control table. Held exactly like the key: touchstart holds, touchend AND
  // touchcancel release (a finger dragged off the button, or a call arriving mid-fight, must
  // never leave you blocking forever). The flag is OR'd into the ONE `store.me.blocking`
  // expression the key already feeds, so the sprint/dead/glide/typing/menu/editor guards, the
  // attack guard, the tuck pose and the d[5] wire element are all shared — there is no second
  // block state to drift.
  el('btn-block').addEventListener('touchstart', (e) => { touchBlockHeld = true; e.preventDefault(); }, { passive: false });
  for (const evName of ['touchend', 'touchcancel']) {
    el('btn-block').addEventListener(evName, (e) => { touchBlockHeld = false; e.preventDefault(); }, { passive: false });
  }

  // WP-4F Burrow Dash — touch parity for the desktop 'G' bind. Same tryDash() the
  // keybind calls, so the unlock gate, cooldown mirror and wire message are shared.
  el('btn-dash').addEventListener('touchstart', (e) => {
    tryDash();
    e.preventDefault();
  }, { passive: false });

  // X-6 target lock — touch parity for Tab, through the identical pressTargetLock(), so
  // acquire/cycle/release can never diverge between the two inputs. touchstart (not
  // click) matches every other tbtn: the touch HUD preventDefault()s constantly, and a
  // synthesized click is not guaranteed to arrive.
  el('btn-lock').addEventListener('touchstart', (e) => {
    pressTargetLock();
    e.preventDefault();
  }, { passive: false });

  // Locomotion P2/P3 (HZ-Touch — mobile is first-class): a TAP = plain jump; a HOLD on the ground
  // charges a higher jump; a HOLD in the air = GLIDE (Phase 3). Press begins the hold, release
  // launches/ends it — mirroring the keyboard jump exactly.
  el('btn-jump').addEventListener('touchstart', (e) => {
    jumpPress();
    e.preventDefault();
  }, { passive: false });
  for (const evName of ['touchend', 'touchcancel']) {
    el('btn-jump').addEventListener(evName, (e) => { jumpRelease(); e.preventDefault(); }, { passive: false });
  }

  const drawer = el('touch-menu');
  const drawerBtn = el('btn-drawer');
  const setDrawer = (open) => {
    drawer.classList.toggle('open', open);
    drawerBtn.classList.toggle('on', open);
    drawerBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    hud.layoutTouchLeft(); // the open drawer takes a real slot in the measured left column
  };
  drawerBtn.addEventListener('touchstart', (e) => {
    setDrawer(!drawer.classList.contains('open'));
    e.preventDefault();
  }, { passive: false });
  // Tap-anywhere-else dismiss — the emote palette's exact idiom. Bubble phase and passive: it
  // reads the tap, it never claims it, so whatever was actually tapped still happens.
  window.addEventListener('touchstart', (e) => {
    if (!drawer.classList.contains('open')) return;
    if (drawer.contains(e.target) || drawerBtn.contains(e.target)) return;
    setDrawer(false);
  }, { passive: true });

  for (const btn of document.querySelectorAll('#touch-menu .tbtn')) {
    btn.addEventListener('touchstart', (e) => {
      setDrawer(false); // you picked something — the drawer's job is done
      const win = btn.dataset.win;
      if (win === 'inv') ui.toggleWindow('win-inventory', ui.renderInventory);
      else if (win === 'specs') ui.toggleWindow('win-specs', ui.renderSpecs);
      else if (win === 'quests') ui.toggleWindow('win-quests', ui.renderQuests);
      else if (win === 'profs') ui.toggleWindow('win-profs', ui.renderProfs);
      else if (win === 'ranks') ui.toggleFetchTab('win-ranks');
      else if (win === 'bestiary') ui.toggleFetchTab('win-bestiary'); // #10
      else if (win === 'worldmap') worldmap.toggle(); // Map tab — restores touch parity after the floating 🗺️ died (HZ-TouchMapGap)
      else if (win === 'menu') ui.toggleWindow('win-menu', ui.renderMenu);
      else if (win === 'chat') {
        setChatOpen(true);
      // 😊 lives in this grid but is the one member with no data-win — it toggles the shared
      // emote palette instead of a window. Before this branch it fell through to the
      // preventDefault() below, which killed the synthesized click that was its ONLY binding
      // (initEmotePicker wires `click`), so the palette was unreachable on every phone.
      } else if (btn.id === 'btn-emote') toggleEmotePalette();
      e.preventDefault();
    }, { passive: false });
  }

  const zoomBy = (f) => {
    store.introZoom = null; // manual zoom (buttons / pinch) cancels the intro sweep
    const before = camZoomBase;
    camZoomBase = THREE.MathUtils.clamp(camZoomBase * f, editor.active ? EDIT_ZOOM_MIN : ZOOM_MIN, editor.active ? EDIT_ZOOM_MAX : ZOOM_MAX);
    // Zoom is camera intent too (it suspends the pitch auto-reset), and its own coach lesson: the
    // step is measured after the clamp, exactly as the wheel's is.
    noteCamInput(Math.abs(Math.log(camZoomBase / before)));
  };
  el('zoom-in').addEventListener('touchstart', (e) => { zoomBy(1.18); e.preventDefault(); }, { passive: false });
  el('zoom-out').addEventListener('touchstart', (e) => { zoomBy(1 / 1.18); e.preventDefault(); }, { passive: false });

  // Two-finger pinch to zoom the world. Only fingers on the world (not the joystick
  // or UI) count, so the twin-stick "move + look" is never mistaken for a pinch.
  let pinchDist = 0;
  const worldTouches = (e) => {
    const out = [];
    for (const t of e.touches) {
      const tgt = t.target;
      if (!(tgt && tgt.closest && tgt.closest(LOOK_EXCLUDE))) out.push(t);
    }
    return out;
  };
  // A PINCH CLAIMS THE FINGERS, and the look-drag it interrupts has to be PUT DOWN rather than
  // merely forgotten. Nulling `lookId` on its own left `lookDragActive` set for the rest of the
  // session: its only reset is in endLook, which matches on the very identifier the pinch has just
  // thrown away, so the touchend for that finger no longer finds it. That flag is the chase
  // camera's "a finger is on the glass" guard (animate()'s yaw trail stands down while it is set),
  // so after ONE pinch the trail never resumed. Measured on a real two-finger pinch at 390x844,
  // 844x390 and 740x360: the flag was still true after every successful zoom.
  const dropLookForPinch = () => {
    if (lookId === null) return;
    lookId = null;
    lookDragActive = false;
    look.cancel();     // …so no tap-pick can fire out of the gesture the pinch interrupted
    stopLookInertia(); // …and no coast: this finger did not finish a turn, it started a zoom
  };
  window.addEventListener('touchstart', (e) => {
    if (worldTouches(e).length >= 2) { dropLookForPinch(); pinchDist = 0; } // pinch overrides look
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    const wt = worldTouches(e);
    if (wt.length < 2) { pinchDist = 0; return; }
    dropLookForPinch();
    const d = Math.hypot(wt[0].clientX - wt[1].clientX, wt[0].clientY - wt[1].clientY);
    if (pinchDist > 0) zoomBy(d / pinchDist);
    pinchDist = d;
    e.preventDefault();
  }, { passive: false });

  const NOTCH_MS = 200;
  let notchUntil = 0;
  bindRotateStrip({
    strip: el('rot-strip'),
    dirOf: (t) => (t && t.closest && t.closest('#rot-right') ? -1 : 1),
    // A live slide always wins; the zero that arrives on pointer-up must not stomp
    // a notch that is still easing round (onUp fires onSpin(0) before onNotch).
    onSpin: (v) => { if (v !== 0) { notchUntil = 0; camSpin = v; noteCamInput(); stopLookInertia(); } else if (performance.now() >= notchUntil) camSpin = 0; },
    // The strip's new second axis. Held as a RATE and integrated in animate() by the same
    // expression the keyboard tilt keys feed, so the rail, the keys and the world drag are
    // three affordances over one pitch writer rather than three writers.
    onPitch: (v) => { stripPitch = v; if (v !== 0) { noteCamInput(); stopLookInertia(); } },
    onNotch: (dir) => {
      noteCamInput();
      // One notch ~= 30°, driven through the SAME camSpin the animate loop already
      // integrates (spin * dt * SPIN_RATE), so a tap eases round instead of snapping.
      camSpin = dir * 1.1;
      notchUntil = performance.now() + NOTCH_MS;
      setTimeout(() => { if (performance.now() >= notchUntil) camSpin = 0; }, NOTCH_MS);
    },
  });

  el('btn-followcam').addEventListener('touchstart', (e) => { toggleFollowCam(); e.preventDefault(); }, { passive: false });
}

// Show/hide the touch UI by the LAST input actually used. Never lock a mode at
// load: a hybrid 2-in-1 can switch between mouse and touch mid-session, so adapt.
function setTouchMode(on) { document.body.classList.toggle('touch', on); minimap.syncMinimapCanvas(); }
const onPointerInput = (e) => {
  if (e.pointerType === 'touch') setTouchMode(true);
  else if (e.pointerType === 'mouse') setTouchMode(false);
};
window.addEventListener('pointerdown', onPointerInput, true);
window.addEventListener('pointermove', onPointerInput, true);

bindTouchControls();
// Seed for first paint: phones (primary coarse pointer) show controls immediately;
// desktop stays hidden until/unless a touch happens.
setTouchMode(window.matchMedia('(pointer: coarse)').matches);
// TOUCH ARC: returns before touching anything unless ?touch=arc asked for it. Every control keeps
// the wiring bound above; the prototype only restyles and repositions them.
initTouchArc();
// PHONE HUD: returns before touching anything where ?phonehud=old turned it off. It composes with
// either touch layout; the send, the bubble and the id are handed in so the module imports no state.
initPhoneHud({ send: net.netSend, bubble: fx.showSpeechBubble, bubbleScale: fx.setBubbleScale, myId: () => store.myId });

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();
// Reused scratch object for the acorn idle bob/spin tick below (HZ-7: zero
// per-frame allocation) — a SEPARATE instance from entities.js's own acornDummy
// (used by setAcornActive), since this one only ever holds a value transiently
// within a single synchronous loop iteration before its matrix is read out; two
// scratch instances with the same non-overlapping lifetime are behaviorally
// identical to one shared instance.
const acornDummy = new THREE.Object3D();
let moveSendAccum = 0;
let lastSent = { x: 0, z: 0, rot: 0, moving: false, sprinting: false, blocking: false };
// The one place the {t:'m'} payload is built. Normally called on the 15 Hz cadence below; the
// TOUCHDOWN calls it out of band so the {t:'fell'} that immediately follows is validated against
// the tile the client actually landed on. Without that flush the server is up to a full send
// interval (~0.5u, a quarter tile) behind at the moment the landing layer arrives, which is enough
// to be one tile back — and a landing layer checked against the wrong tile is thrown away.
// WS delivery is ordered, so 'm' is always processed before the 'fell' that follows it.
function sendMove(sprinting) {
  if (store.me.climbing) return; // the server ignores 'm' while latched — it owns x/z/elev
  if (store.me.ride) return;      // feat/zip-slide: ...and on a ride (tickRide)
  net.netSend({ t: 'm', d: [store.me.x, store.me.z, store.me.rot, store.me.moving ? 1 : 0, sprinting ? 1 : 0, store.me.blocking ? 1 : 0] });
  lastSent = { x: store.me.x, z: store.me.z, rot: store.me.rot, moving: store.me.moving, sprinting, blocking: store.me.blocking };
  moveSendAccum = 0; store.me.sayAgain = false;
}
let proximityCheckAccum = 0;
// ── THE COACH'S CLIENT SIGNALS ────────────────────────────────────────────────────────────
// BEAT 1 completes on the SERVER's reading of four headings ≥60° apart (it cannot see which key
// you pressed — the wire carries the heading of MOTION). The four CARDS are the lesson, and they
// complete here, on a real local displacement of ≥1 u in the direction the card names. Camera-
// relative, because that is what the control means: W is "away from the camera", not "north".
// The nook's teaching structure, named once: the earthen deck at (38,13) is cut through by a
// one-tile slot at x=39 (shared/dungeon.js generateFirstHollow). It is a WAYPOINT, not a
// predicate — beat 6 completes on the server's `jump` sig from anywhere, and this only decides
// when to stop saying "keep east" and start showing the Space cap.
const JUMP_SLOT_TILE = [39, 13];
let coachDir = null;
let coachDist = 0;
let coachPrevPos = null;
function coachWatchMove(dir) {
  if (!dir) { coachDir = null; coachDist = 0; coachPrevPos = null; return; }
  // THE QUEST-RECEIVED WINDOW'S SECOND WAY OUT, and it is the one that matters: a player who has
  // already started walking has answered the card before it finished asking. It closes on the
  // first movement input, so the tutorial can never stand in front of the lesson it is teaching —
  // the exact defect this whole channel exists to remove. (The first way out is the "Got it"
  // button; both go through coach.dismissIntro, which returns true only for the call that
  // actually closed it, so this cannot shut a window the player opened themselves later.)
  if (coach.dismissIntro()) ui.closeQuestGiven();
  if (dir !== coachDir) { coachDir = dir; coachDist = 0; coachPrevPos = null; }
  if (coachPrevPos) coachDist += Math.hypot(store.me.x - coachPrevPos.x, store.me.z - coachPrevPos.z);
  coachPrevPos = { x: store.me.x, z: store.me.z };
  if (coachDist >= 1) { coachDist = 0; coach.note('move', { dir }); }
}
const COACH_WINDOWS = ['win-inventory', 'win-npc'];
let coachWasClimbing = false;
let hintWasUp = false; // the interact prompt's last state, for coach.redock (see the hint pass)
let coachWasAcorns = 0;
let coachWasDone = false;
const coachOpen = new Set();
function coachPoll(nowMs) {
  // …windows. The coach deliberately stays VISIBLE under an open window — the card in play may be
  // INSIDE it (Accept, the pack's item row, the shop's Sell row) — so an open window is a signal,
  // not a reason to hide.
  for (const id of [...COACH_WINDOWS, 'emote-palette']) {
    const node = el(id);
    const open = id === 'emote-palette'
      ? !!node?.classList.contains('open')
      : node?.style.display === 'block';
    if (open && !coachOpen.has(id)) { coachOpen.add(id); coach.note('window', { id }); }
    else if (!open) coachOpen.delete(id);
  }
  // …the climb latch and the mantle. net.js sets store.me.climbing off the server's own `climb`
  // ev, so watching the flag here reads the SERVER's conclusion without a hook in net.js.
  const climbing = !!store.me.climbing;
  if (climbing !== coachWasClimbing) {
    coachWasClimbing = climbing;
    coach.note('climb', { on: climbing ? 1 : 0, elev: store.me.y || 0 });
  }
  // …the acorn sub-card: the server's own 1.4 u passive sweep is what picks them up, so the
  // count going up IS the signal. Optional card; it names the currency once, in passing.
  if ((store.me.acorns || 0) > coachWasAcorns) coach.note('acorn');
  coachWasAcorns = store.me.acorns || 0;
  // …an enemy of the named type in range — beat 3's waypoint card ("Up the runway east").
  let coachFighting = false;
  for (const en of store.enemies.values()) {
    if (en.data.dead) continue;
    const d = Math.hypot(en.entity.group.position.x - store.me.x, en.entity.group.position.z - store.me.z);
    if (d < 8) coach.note('near', { type: en.data.type });
    if (d < coach.ASIDE_FIGHT_U && en.data.type !== 'dummy') coachFighting = true; // the practice dummy never fights back
  }
  // …and THE WALK-OVER ASIDE (coach.js ASIDE): the nearest thing on the ground this squirrel can
  // pocket by walking over it, on its own layer. An acorn, or a drop it may take (its own, or one
  // nobody owns); someone else's drop is theirs for its first 30 s and is never offered. AFTER the
  // acorn note above, so an acorn pocketed this tick completes the aside that was showing it.
  {
    let thing = null;
    const consider = (kind, id, x, z, name) => {
      const d = Math.hypot(x - store.me.x, z - store.me.z);
      if (!thing || d < thing.d) thing = { kind, id, x, z, d, name };
    };
    for (const e of store.acornIndex.values()) {
      if (e.a.active && onMyLayer(e.baseY)) consider('acorn', e.a.id, e.a.x, e.a.z, null);
    }
    for (const l of store.loots.values()) {
      if (l.data.ownerId && l.data.ownerId !== store.myId) continue;
      if (onMyLayer(l.marker.position.y)) consider('loot', l.data.id, l.data.x, l.data.z, itemName(l.data.item));
    }
    coach.setAside({ thing, fighting: coachFighting, windowOpen: ui.anyWindowOpen() });
  }
  // …the deck's jump slot — beat 6's waypoint card. The lesson is the KEY; the slot is only the
  // excuse, so this is a proximity read of the authored teaching structure and nothing more.
  if (store.currentZoneId === 'firsthollow') {
    const slot = tileToWorld(JUMP_SLOT_TILE[0], JUMP_SLOT_TILE[1]);
    if (Math.hypot(slot.x - store.me.x, slot.z - store.me.z) < 6) coach.note('atSlot');
  } else if (store.currentZoneId) coach.note('left'); // the last beat's first card: out through the portal (coach.js tutBoard)
  // …the beat itself. The `quests` sync is the ONLY thing that moves a beat, and net.js already
  // writes it into charState — so the coach reads what the client holds rather than needing a
  // hook of its own in a file it does not own.
  coach.syncQuests();
  // …and WHERE the live card is about. The card carries a place (coach.js `at`); minimap.js stands
  // the world beacon on it and blinks the objective marker there, which is the owner's "more
  // obvious icons on the minimap explaining where to go". Cleared outside the card's own zone.
  const place = coach.cardTarget();
  const here = place && place.zone === store.currentZoneId
    ? (Number.isFinite(place.x) ? { x: place.x, z: place.z } : tileToWorld(place.tile[0], place.tile[1])) : null;
  minimap.setCoachTarget(here);
  if (arrival.allowsIntro()) {
    const given = coach.wantsIntro();
    if (given) ui.renderQuestGiven(given, () => coach.dismissIntro());
  }
  // …and the focused-play clock for the 60 s stuck rephrase. PAUSED while a window is open (see
  // above), while the tab is hidden and while dead — coach.tick applies the last two itself.
  coach.tick(nowMs, ui.anyWindowOpen());
  // …and the ACT CARD. It rides this poll rather than the frame loop on purpose: a title card
  // that arrives 250 ms late is indistinguishable from one that arrives on time, and the pump
  // returns on its first line unless a card is actually pending. net.js decides WHETHER a card
  // is owed (off the quest sync); this only asks whether the world is ready to show it - not
  // over the title screen, not while dead, not on top of a lit coach card.
  titlecard.tick();
  // THE TREE CALLING: the transformation's title card waits for the landing (net.js arms it when
  // the stats frame flips treeForm live, which is mid-jump). "On landing" is simply "no longer in
  // the air": not jumping, not gliding, not on a wall. Queued, so the card's own rules still apply.
  if (store.me.treeCardPending && !store.me.jumping && !store.me.gliding && !store.me.climbing) {
    store.me.treeCardPending = false;
    titlecard.showTreeCalling();
  }
  // THE BOLTED DOOR. `tutorialDone` arrives as an additive optional field on `stats` (hud.js's
  // updateStatsUI writes it); the ring is scene geometry, so lighting it belongs here rather
  // than in hud.js. world.js owns the rule — ANY exit whose flagGate names a flag we now hold.
  const doneNow = !!store.me.tutorialDone;
  if (doneNow !== coachWasDone) { coachWasDone = doneNow; applyPortalGates(store.zoneMeshes, coachFlags()); }
}
// The flags the client holds, as world.js's generic gate rule wants them. ONE entry today;
// `cellarFound` joins it the day the server puts it on the welcome, with no change here or in
// world.js. An ABSENT flag is a flag we do not hold, which is also the right answer for an old
// server (which never authors a `flagGate` either, so its exits are simply never touched).
function coachFlags() {
  return { tutorialDone: !!store.me.tutorialDone };
}
let aimAssistAccum = 0;
// TREE WORLD F28: THE LAYER UNDER YOUR FEET IS CARRIED, NOT RE-GUESSED. A grounded squirrel's layer
// used to be re-derived every frame from its SMOOTHED height: resolveHeight(x, z, me.y). me.y eases
// toward a new tread at 14/s, so on the first frames over the next tread of a 0.75 stair it still
// read about 0.74 above the last one; 0.74 + STEP_MAX is 1.49, the tread is at 1.50, and
// resolveHeight took the ground UNDER the stair instead. The client sank to the floor while the
// server (which carries its snapped p.elev from step to step) climbed on: every walker desynced on
// the editor's own 0.75 stairs. Stairs at 0.5 never showed it, which is why the Drey never did. So
// the snapped layer is kept here the way the server keeps p.elev: the grounded vertical block
// writes the layer it resolved, and the next frame resolves FROM it. It is trusted only while me.y
// is still the value that block left (`standLayerY`), so any other writer of me.y (a landing, a
// mantle, a snapshot correction, a zone change) makes it re-derive from me.y, which those writers
// set to a real layer. Jumping and climbing frames drop it.
let standLayer = null;
let standLayerY = NaN;
// IN THE AIR: the surface the body is flying over (dungeon.js airSurface), carried from frame to frame, the height the
// movement rule is asked at, and how high the feet really are. All three are nothing on the ground.
let airOver = null, airOverY = null;   // (it belongs to one flight: me.y never changes during one)
const airRefH = () => (airOver === null || airOverY !== store.me.y ? store.me.y : Math.max(store.me.y, airOver));
const airFoot = () => (store.me.jumping ? store.me.y + store.me.jumpY : undefined);
function standLayerH() {
  if (standLayer !== null && store.me.y === standLayerY) return standLayer;
  return resolveHeight(store.dungeon, store.me.x, store.me.z, store.me.y) ?? store.me.y;
}
// OUT OF PUFF. With Shift held and the bar empty, one frame's rest was enough to sprint again and one frame's sprint
// emptied it: on, off, on, sixty times a second, the body dropping to all fours and standing up each time. Run dry
// and you jog until the bar is a quarter full again, or until you let go and ask again.
const puff = {}; // stairs.js mayRun
const footing = store.me.footing || (store.me.footing = newFooting());   // footing.js: where you have been, and on which floor
let camFootY = null; // the height the lens follows, eased: on a stair the squirrel bounds and the picture does not
let barkPushT = 0; const BARK_PUSH_S = 0.12; // how long an angled push has leaned on bark (see the walk-in grab)
let stuckAccum = 0; // stuck-watchdog timer (see the manual-move block) // Fix 2: halo re-target cadence (every ~100ms — cheap and plenty responsive)
let questLocatorAccum = 0; // WP-3A: tracked-quest objective recompute cadence (~2Hz — HZ-1, not per frame)

let frameSec = 0;

let climbCueWorld = null; // the world group the climb cue was last built for (see animate)
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.1);
  const now = performance.now();
  const t = now / 1000;
  frameSec = t; // X-8: publish the frame's REAL seconds — see the frameSec declaration for why

  // THE CLIMB CUE follows the zone meshes: whenever the world group is rebuilt (a zone load, an
  // editor remesh, a logout that drops it), the bark shells and rims are rebuilt from the same
  // dungeon or dropped with it. Keyed on the group's identity, so it costs one comparison a frame.
  if (worldGroup.current !== climbCueWorld) {
    climbCueWorld = worldGroup.current;
    attachClimbCue(climbCueWorld ? scene : null, store.dungeon, store.currentZoneId);
  }

  // CONTROLS CARD vs. OPEN WINDOW. The single writer of the card's suppression flag (hud.js's
  // controls-helper visibility block documents why it is a poll and not a hook on each opener).
  // Deliberately ABOVE the `store.joined` guard: the greeter dialog that exposed this bug arrives
  // on a brand-new character, and the card must also be right while dead or still loading in.
  hud.suppressControlsHint(ui.anyWindowOpen());

  // Chase-cam ease. Ticked OUTSIDE the joined guard so the blend is already settled by
  // the time the world renders. The editor's free-fly camera always wins: entering the
  // editor eases chase back out instead of leaving a lowered pitch fighting editCam.
  const chaseWant = (followCam && !editor.active) ? 1 : 0;
  const chaseStep = dt * 1000 / CHASE_EASE_MS;
  chaseT = THREE.MathUtils.clamp(chaseT + (chaseWant ? chaseStep : -chaseStep), 0, 1);
  chaseBlend = chaseT * chaseT * (3 - 2 * chaseT); // smoothstep — no jerk at either end

  if (store.joined && store.me.entity && store.dungeon) {
    // local movement with prediction + collision + elevation
    let ix = 0;
    let iz = 0;
    if (keys.has(keybinds.BIND.moveUp) || keys.has('ArrowUp')) iz += 1;
    if (keys.has(keybinds.BIND.moveDown) || keys.has('ArrowDown')) iz -= 1;
    if (keys.has(keybinds.BIND.moveLeft) || keys.has('ArrowLeft')) ix -= 1;
    if (keys.has(keybinds.BIND.moveRight) || keys.has('ArrowRight')) ix += 1;
    if (touchVec.active && Math.hypot(touchVec.x, touchVec.y) > 0.18) {
      ix = touchVec.x;
      iz = -touchVec.y; // screen-up = forward
    }
    // The coach's four movement caps read the DOMINANT axis of the same intent the movement
    // itself uses, so W/S/A/D and the joystick's four wedges are literally one code path.
    coachWatchMove((ix || iz)
      ? (Math.abs(iz) >= Math.abs(ix) ? (iz > 0 ? 'up' : 'down') : (ix > 0 ? 'right' : 'left'))
      : null);

    // Editor free-fly: WASD pans the look-at point across the map (faster when zoomed
    // out), instead of moving the avatar. Q/E still spin, drag still orbits, wheel zooms.
    if (editor.active && editCam && (ix || iz)) {
      const b = camBasis();
      const sp = (26 / camera.zoom) * dt;
      editCam.x += (b.r.x * ix + b.f.x * iz) * sp;
      editCam.z += (b.r.z * ix + b.f.z * iz) * sp;
    }

    // camera spin from held controls (Q/E keys or touch buttons)
    let spin = camSpin;
    if (keys.has('KeyQ')) spin += 1;
    if (keys.has('KeyE')) spin -= 1;
    // …and from a released look-drag still coasting. Decayed FIRST, then folded into the same
    // `spin` every other rotate control feeds, so the one `camYaw +=` below stays the only yaw
    // integrator in the client. A held control wins outright rather than summing: `spin` is
    // already non-zero there, and two intents added together is how a coast turns into a lurch.
    if (coastSpin) {
      coastSpin *= Math.max(0, 1 - dt * LOOK_INERTIA_DECAY);
      if (Math.abs(coastSpin) < LOOK_INERTIA_MIN) coastSpin = 0;
      else if (!spin) spin = coastSpin;
      else coastSpin = 0; // the player grabbed the camera again — drop the coast, don't blend it
    }
    if (store.vistaSweep) {
      const p = (performance.now() - store.vistaSweep.start) / store.vistaSweep.dur;
      if (p >= 1 || spin) { store.vistaSweep = null; } // ends on completion or when the player grabs the camera
      else { const e = p < 0.5 ? 2 * p * p : 1 - ((-2 * p + 2) ** 2) / 2; camYaw = store.vistaSweep.fromYaw + e * Math.PI * 2; }
    }
    if (spin) camYaw += spin * dt * SPIN_RATE;
    if (spin) noteCamInput();

    // CAMERA PITCH from held keys — the pitch axis of Q/E, and the whole of the "let me angle
    // it down toward my squirrel" ask for a player who never discovered right-drag. Integrated
    // against the same `dt` the yaw spin uses, through the same single `camPitch` the drag
    // writes, and clamped to the same live band — one writer, one clamp, no second system.
    // Gated on !editor.active because R is the editor's rotate-selection key.
    // The camera rail's thumb pad feeds the SAME integrator through `stripPitch` — one
    // expression, one clamp, three affordances (keys, pad, world drag) over one number.
    if (!editor.active && !typingInUI()) {
      let pitchDir = stripPitch;
      if (keys.has(keybinds.BIND.pitchDown)) pitchDir -= 1;
      if (keys.has(keybinds.BIND.pitchUp)) pitchDir += 1;
      if (pitchDir) {
        camPitch = camassist.clampPitch(camPitch + pitchDir * dt * camassist.PITCH_KEY_RATE, PITCH_MIN, PITCH_MAX);
        noteCamInput();
      }
    }

    // PITCH AUTO-RESET (the Genshin-class assist). What makes a low pitch a temporary LOOK
    // rather than a state you have to undo by hand: after a quiet beat, the camera eases back
    // to the designed 39.5° the art was authored at. Suspended by ANY camera input — intent
    // wins — via the shared lastCamInputAt stamp, so it can never fight a live drag.
    //
    // It writes camPitch itself rather than riding a relative offset like the chase cam does,
    // and that is deliberate: the chase offset is a TOGGLE you want restored exactly when you
    // turn it off, whereas the point of this one is that the next drag starts from the settled
    // angle. A pure offset would snap back to the abandoned pitch the moment you touched the
    // screen again, which is the bug it exists to prevent.
    if (pitchAssistOn() && !editor.active && camassist.pitchAssistDue(now, lastCamInputAt)) {
      camPitch = camassist.pitchAssistStep(camPitch, camassist.PITCH_DEFAULT, dt);
    }
    saveCamPitchMaybe(now); // persist the angle the player left it at — see CAM_PITCH_KEY


    store.me.moving = false;
    let sprinting = false;
    store.me.sprinting = false;
    lastRunSpeed = 0; // LEAP: only a run block that actually ran this frame may vouch for momentum
    // feat/zip-slide: ON A RIDE the body is where shared/rides.js says it is, this long after getting
    // on: the server ticks the same function (tickRide), so nothing is sent and nothing is steered.
    // At the end it waits for the server's {ev,k:'ride',on:0} to set it down (net.js), and lets go on
    // its own only if that never comes.
    if (store.me.ride) {
      const el = (now - store.me.ride.at) / 1000;
      const st = rideAt(store.me.ride.r, el);
      store.me.x = st.x; store.me.z = st.z; store.me.y = st.y; store.me.rot = st.rot;
      store.me.rideSpeed = st.speed;
      if (el > store.me.ride.r.duration + 2.5) store.me.ride = null;
    }
    // Locomotion P1: while latched, W/S climb up/down and A/D shuffle around the trunk. Direction
    // is raw + camera-independent (up is always UP the wall). The server owns p.elev, so we only
    // PREDICT the smooth vertical slide here — snapshots (net.js) reconcile it, and every
    // latch/mantle/drop transition snaps to the ev coords. Normal movement + the jump arc are
    // both suppressed below (their guards exclude store.me.climbing). At 0 stamina you slide down.
    if (store.me.climbing && !typingInUI() && !ui.anyWindowOpen()) {
      let dir = 0;
      if (iz > 0.3) dir = 'up';
      else if (iz < -0.3) dir = 'down';
      else if (ix < -0.3) dir = 'left';
      else if (ix > 0.3) dir = 'right';
      if (store.me.climbLatchHeld === undefined) store.me.climbLatchHeld = dir;
      if (dir && dir === store.me.climbLatchHeld) dir = 'up';
      else store.me.climbLatchHeld = 0;
      if (dir !== store.me.climbDir) { store.me.climbDir = dir; net.netSend({ t: 'climb', a: dir || 'stop' }); }
      const pdir = meStamina <= 0 ? 'down' : dir; // out of stamina → forced slide (mirrors the server)
      // fix/climbing: up, down AND round the trunk, predicted with the server's own step
      // (climbmove.js predictClimb → shared/climbpath.js climbAdvance): up stops at the lip, round
      // stops at whatever is in the way. A pull-up in progress plays its shared path instead.
      if (!store.me.climbRound && overTheLip(store.me, store.dungeon, store.currentZoneId, pdir, performance.now())) net.netSend({ t: 'climb', a: 'up' });
      const movedClimb = predictClimb(store.me, store.dungeon, store.currentZoneId, pdir, dt, performance.now());
      store.me.moving = movedClimb > 1e-4;
    }
    if (!store.me.climbing) store.me.climbLatchHeld = undefined; // re-armed: the next latch reads its own held push
    // Don't run while a menu/window is open or a field is focused — otherwise a
    // movement key held when the window opened keeps the squirrel auto-running.
    const overDone = pushedOver(store.me, ix, iz, camBasis(), performance.now());   // (climbmove.js: up, still held, does not turn you back to the trunk)
    // …and off the top of a tree the same push goes out along the branch, or round to the one that leads up (carriedOut)
    const carry = carriedOut(store.me, ix, iz, store.dungeon, store.currentZoneId, camBasis(), performance.now());
    if (carry === 'round') net.netSend({ t: 'climb', a: 'round' });
    if ((carry ? typeof carry === 'object' : !overDone) && !store.me.dead && !store.me.climbing && !store.me.gliding && !store.me.ride && (ix || iz) && !typingInUI() && !ui.anyWindowOpen() && !editor.active) { // P3: while gliding, WASD steers the glide (vertical block below), not the run
      followTarget = null; // taking manual control cancels auto-follow
      // Sprint: hold Shift on a keyboard, or shove the touch stick past its outer ring.
      // Both land on this one local flag, which is element [4] of the {t:'m'} move
      // message — the server re-derives p.sprinting from it (game.js handleMove), so
      // touch sprint rides the exact same wire path and stamina gate as the key.
      const ringSprint = isRingSprint(touchVec);
      const askSprint = keys.has(keybinds.BIND.sprint) || ringSprint;
      sprinting = mayRun(puff, askSprint, meStamina, state.maxStamina || 100);
      store.me.sprinting = sprinting; // THE GALLOP LANE: Shift is four legs (armpose.js gaitPose); cleared below when the run block does not run
      touchVec.sprint = sprinting && ringSprint;
      if (joyBaseEl) joyBaseEl.classList.toggle('sprint', touchVec.sprint);
      if (touchVec.sprint) coach.field('sprint');
      const totals = gearTotals(state.equip);
      const { f, r } = camBasis();
      const wx = carry ? carry.x : r.x * ix + f.x * iz;
      const wz = carry ? carry.z : r.z * ix + f.z * iz;
      const len = Math.hypot(wx, wz);
      // Gate on the EXACT floor layer under us (see the note by canMoveTo below) — computed here
      // so the WP-C slow read keys off the SAME snapped standing height the server's p.elev uses.
      const refH = store.me.jumping ? airRefH() : standLayerH(); // F28: the carried snapped layer (see standLayerH)
      // WP-C — SLOW parity: slow the PREDICTED step by the from-tile's slowMult (honey/mud), the
      // same layer-gated tile the server clamps against (shared tileSlowMultAt). Because the client
      // slows itself, its move never exceeds the server's slowed maxDist, so the server never
      // truncates it → no rubber-band (HZ-SlowDesync — the reason this bundle bumps PROTO).
      const tileSlow = tileSlowMultAt(store.dungeon, store.me.x, store.me.z, refH);
      // LEAP: the ground speed this frame (published for launch's momentum floor), then the
      // step: mid-leap = a small steer on top of the launch impulse
      // (the leap block below moves the body; this is the "little steering" the arc keeps).
      const runSpeed = BASE_SPEED * (1 + (totals.moveSpeed || 0)) * (sprinting ? SPRINT_MULT : 1) * tileSlow;
      lastRunSpeed = runSpeed;
      const inLeap = store.me.leaping && store.me.jumping;
      const step = runSpeed * (inLeap ? (store.me.hop ? 0 : LEAP_AIR_STEER) : 1) * dt;
      const nx = store.me.x + (wx / len) * step;
      const nz = store.me.z + (wz / len) * step;
      // Ledge bumpers: grounded movement uses the same edge rule as enemies — you can
      // still walk DOWN stairs (steps within STEP_MAX pass) but you can't drift off a
      // big ledge mid-climb. JUMPING clears the bumper: leap off any deck or stair
      // edge at will (the fall stays non-lethal). The server enforces the same rule
      // via its airborne window, so client + server agree.
      const canDrop = store.me.jumping;
      // W10-B Phase 2: a LEAP off a fall-to-below edge — only while airborne AND in a
      // fellThrough-armed zone (store.zoneFell). Mirrors the server's handleMove exactly so
      // prediction agrees: a jump carries you out over the void off the Spiral's walkway, and
      // the void-plane detection below claims the fall-out. Grounded moves + non-armed zones
      // keep the invisible edge-wall (canLeap=false), so their falls stay in-zone.
      const canLeap = store.me.jumping && !!store.zoneFell;
      // refH (the EXACT snapped floor layer under us, not the smoothed visual me.y — which lags on
      // a 0.75/step stair and would falsely read the next step as > STEP_MAX) is computed above,
      // where the WP-C slow read also needs it; the server gates on the same snapped p.elev.
      // A FALLBACK THAT CANNOT MOVE US IS NOT MOVEMENT, and that distinction is load-bearing:
      // `movedThisFrame` is what gates the auto-latch (and the stuck watchdog) below. `nx`/`nz`
      // come off a NORMALISED direction, so an axis-aligned push leaves the other axis exactly
      // equal to the current coordinate — and canMoveTo(x,z -> x,z) is a zero-length move that
      // trivially returns true (no step, every body corner already supported). Pushing straight
      // into a wall therefore reported "moved" on every single frame while standing perfectly
      // still, which silently swallowed the walk-into-bark latch: the mechanic was unreachable
      // from a keyboard even though the server had implemented it. So: skip a single-axis
      // fallback whose axis does not actually change, and take `movedThisFrame` from the REAL
      // position delta rather than from "a canMoveTo said yes".
      const fromX = store.me.x;
      const fromZ = store.me.z;
      if (airMoveTo(store.dungeon, fromX, fromZ, nx, nz, 0.45, refH, canDrop, canLeap, airFoot())) {
        store.me.x = nx; store.me.z = nz;
      } else if (nx !== fromX && airMoveTo(store.dungeon, fromX, fromZ, nx, fromZ, 0.45, refH, canDrop, canLeap, airFoot())) {
        store.me.x = nx;
      } else if (nz !== fromZ && airMoveTo(store.dungeon, fromX, fromZ, fromX, nz, 0.45, refH, canDrop, canLeap, airFoot())) {
        store.me.z = nz;
      } else if (!store.me.jumping && !store.me.climbing && !climbLatchTargetAt(store.dungeon, fromX, fromZ, wx / len, wz / len, refH)) {
        // caught by a corner on open ground: eased round it (sidestep.js). Bark is for climbing, so never there.
        const round = sideStep((ax, az, bx, bz) => canMoveTo(store.dungeon, ax, az, bx, bz, 0.45, refH), fromX, fromZ, wx / len, wz / len, step);
        if (round) { store.me.x = round.x; store.me.z = round.z; }
      }
      const movedThisFrame = store.me.x !== fromX || store.me.z !== fromZ;
      const mainX = Math.abs(wx) >= Math.abs(wz);
      const mainBlocked = mainX ? store.me.x === fromX : store.me.z === fromZ;
      barkPushT = movedThisFrame && mainBlocked && !store.me.jumping ? barkPushT + dt : 0;
      if (barkPushT > BARK_PUSH_S && !store.me.climbing && now >= (store.me.climbReadyAt || 0)) {
        const sx = mainX ? Math.sign(wx) : 0, sz = mainX ? 0 : Math.sign(wz);
        const target = climbLatchTargetAt(store.dungeon, store.me.x, store.me.z, sx, sz, refH);
        const t = worldToTile(store.me.x, store.me.z);
        if (target && target.tx === t.tx + sx && target.ty === t.ty + sz) {
          const aim = climbCommandTarget();
          climbCommandLatch(aim && sameTrunk(store.dungeon, aim, target) ? aim : target);
          barkPushT = 0;
        } else if (!target && roundAhead(store.me, store.dungeon, store.currentZoneId, sx, sz)) { store.me.climbReadyAt = now + 500; net.netSend({ t: 'climb', a: 'round' }); barkPushT = 0; }
      }
      if (!movedThisFrame && !store.me.jumping) {
        // Locomotion P1: walking INTO a climbable column auto-latches — the mobile-friendly grab,
        // no key needed. The server validates adjacency + returns the latch ev (net.js sets
        // store.me.climbing); debounced so a fresh drop-off doesn't instantly re-grab the wall.
        if (!store.me.climbing && now >= (store.me.climbReadyAt || 0)) {
          // Ask about the NEIGHBOURING TILE in the push direction, the way the server's latchClimb
          // does. The probe here used to be a point 0.6 u ahead of the body, which on a diagonal
          // push advances 0.42 per axis — less than the 0.45 body radius that holds a squirrel off
          // the wall — so it landed back on the player's OWN tile and found nothing climbable.
          // Walking into the corner of the First Hollow's trunk is exactly that case. The feet
          // height handed over is `refH`, the snapped floor layer the server's p.elev also uses,
          // not the smoothed visual me.y. See shared/dungeon.js climbLatchTargetAt.
          const target = climbLatchTargetAt(store.dungeon, store.me.x, store.me.z, wx / len, wz / len, refH);
          // THE SAME TRUNK, THE CELL THAT LEADS SOMEWHERE. Bark you push into is grabbed, which is
          // the genre rule; but when the F command's aim finds a cell of THIS trunk that tops out
          // within reach, the walk-in grabs that one instead (climbCommandLatch turns the squirrel
          // along its grid step first, so the server's faced tile is exactly it). Pushed into the
          // First Hollow's trunk from the deck, that is the difference between hanging at the top of
          // the half with no perch beside it and stepping onto the perch. When the aim has nothing,
          // or names another tree, the pushed-into cell is grabbed as it always was. Either way the
          // request carries the same 500 ms debounce, so pressing against the bark cannot spam it.
          if (target) {
            const aim = climbCommandTarget();
            climbCommandLatch(aim && sameTrunk(store.dungeon, aim, target) ? aim : target);
          } else if (roundAhead(store.me, store.dungeon, store.currentZoneId, wx / len, wz / len)) {
            // on a branch at the top, pushing into the trunk: round it to the next branch (climbmove.js roundAhead)
            store.me.climbReadyAt = now + 500; net.netSend({ t: 'climb', a: 'round' });
          }
        }
        stuckAccum += dt;
        if (stuckAccum > 1.5) {
          stuckAccum = -3; // don't re-fire for a few seconds
          const rescue = findLandingSpot(store.dungeon, store.me.x, store.me.z, store.me.y);
          if (rescue) {
            store.me.x = rescue.x; store.me.z = rescue.z;
            store.me.y = resolveHeight(store.dungeon, store.me.x, store.me.z, store.me.y) ?? store.me.y;
            ui.toast('🪤 Popped free to steadier footing!');
          } else {
            // (the "walking won't carry you over an edge" lesson is beat 6, taught at the deck's slot)
          }
        }
      } else {
        stuckAccum = 0;
      }
      if (!inLeap) store.me.rot = Math.atan2(wx, wz); // LEAP: mid-leap the steer nudges the path, never the nose — the body stays pointed down its heading
      store.me.moving = true;
    } else if (followTarget && !store.me.dead && !typingInUI() && !ui.anyWindowOpen()) {
      // auto-follow (#8): steer toward the followed squirrel, keeping a small gap
      const ft = store.remotePlayers.get(followTarget);
      if (!ft || ft.data.dead) {
        followTarget = null;
      } else {
        const dx = ft.entity.group.position.x - store.me.x;
        const dz = ft.entity.group.position.z - store.me.z;
        const d = Math.hypot(dx, dz);
        if (d > 2.2) {
          const totals = gearTotals(state.equip);
          const refH = store.me.jumping ? airRefH() : standLayerH();
          // WP-C — SLOW parity (auto-follow keys off the same from-tile the server clamps).
          const tileSlow = tileSlowMultAt(store.dungeon, store.me.x, store.me.z, refH);
          const step = BASE_SPEED * (1 + (totals.moveSpeed || 0)) * tileSlow * dt;
          const nx = store.me.x + (dx / d) * step;
          const nz = store.me.z + (dz / d) * step;
          const canDrop = store.me.jumping; // auto-follow honors the same ledge bumpers as manual movement
          if (airMoveTo(store.dungeon, store.me.x, store.me.z, nx, nz, 0.45, refH, canDrop, false, airFoot())) { store.me.x = nx; store.me.z = nz; }
          else if (airMoveTo(store.dungeon, store.me.x, store.me.z, nx, store.me.z, 0.45, refH, canDrop, false, airFoot())) { store.me.x = nx; }
          else if (airMoveTo(store.dungeon, store.me.x, store.me.z, store.me.x, nz, 0.45, refH, canDrop, false, airFoot())) { store.me.z = nz; }
          store.me.rot = Math.atan2(dx, dz);
          store.me.moving = true;
        }
      }
    }
    // LEAP: the launch impulse carries the body every frame of the arc, input or no input, walked
    // through the SAME canMoveTo the run uses (canDrop true — airborne; canLeap in fall-through
    // zones), axis-sliding on a block exactly like the run. The server walks the same sub-steps
    // against a clamp it opened to this speed (game.js handleMove, shared/locomotion.js), so an
    // honest leap is never truncated and a forged one is clamped as before. Ends with the arc: the
    // landing branch below (and the bookkeeping above the charge block) clear leaping.
    if (store.me.leaping && store.me.jumping && !store.me.climbing && !store.me.gliding && !store.me.dead) {
      // It goes as fast as it went, but you can bend it: the heading comes round to the direction you hold.
      const want = heldMoveDirWorld(), hop = store.me.hop;
      if (hop) {
        const m = store.me, hx = hop.x - m.x, hz = hop.z - m.z, far = Math.hypot(hx, hz) || 1;
        if (want && far > 0.3 && (want.x * hx + want.z * hz) / far < 0.6) { m.hop = null; const h = Math.atan2(m.leapVx, m.leapVz); m.leapVx = Math.sin(h) * m.leapRun; m.leapVz = Math.cos(h) * m.leapRun; }   // you turned away from it
        else { const v = hopSpeed(hop, m.x, m.z, m.y + m.jumpY, m.jumpVel, GRAVITY, m.leapRun); m.leapVx = hx / far * v; m.leapVz = hz / far * v; }
      } else if (want) {
        const h = Math.atan2(store.me.leapVx, store.me.leapVz), off = Math.atan2(want.x, want.z) - h, by = Math.max(-LEAP_TURN * dt, Math.min(LEAP_TURN * dt, Math.atan2(Math.sin(off), Math.cos(off)))), v = Math.hypot(store.me.leapVx, store.me.leapVz);
        store.me.leapVx = Math.sin(h + by) * v; store.me.leapVz = Math.cos(h + by) * v; store.me.rot = h + by;
      }
      const fx0 = store.me.x, fz0 = store.me.z;
      const lx = fx0 + store.me.leapVx * dt;
      const lz = fz0 + store.me.leapVz * dt;
      const lLeap = !!store.zoneFell;
      if (airMoveTo(store.dungeon, fx0, fz0, lx, lz, 0.45, airRefH(), true, lLeap, airFoot())) { store.me.x = lx; store.me.z = lz; }
      else if (lx !== fx0 && airMoveTo(store.dungeon, fx0, fz0, lx, fz0, 0.45, airRefH(), true, lLeap, airFoot())) { store.me.x = lx; }
      else if (lz !== fz0 && airMoveTo(store.dungeon, fx0, fz0, fx0, lz, 0.45, airRefH(), true, lLeap, airFoot())) { store.me.z = lz; }
      store.me.moving = true;
      // Leaping INTO a climbable trunk grabs it — the walk-in auto-latch's rule and helper, not a
      // fork of it: the same climbLatchTargetAt probe in the heading, the same {t:'climb',a:'on'}
      // request the server's latchClimb validates (adjacency, a column above the feet, stamina),
      // the same 500 ms debounce. Fires only when the impulse was fully blocked, which is what
      // "flew into the bark" means. Feet = the take-off layer, the height the server holds mid-arc.
      if (store.me.x === fx0 && store.me.z === fz0 && !store.me.climbing && now >= (store.me.climbReadyAt || 0)) {
        const lv = Math.hypot(store.me.leapVx, store.me.leapVz) || 1;
        const target = climbLatchTargetAt(store.dungeon, store.me.x, store.me.z, store.me.leapVx / lv, store.me.leapVz / lv, store.me.y);
        if (target) { net.netSend({ t: 'climb', a: 'on', air: airGrabRise() }); store.me.climbReadyAt = now + 500; } // …carrying the same additive air-grab rise: a leap INTO bark is the air grab's own best case
      }
    }
    // Chase camera, part 1 of 2 (part 2 = the pitch drop + zoom pull-in applied in the
    // camera block below): while moving, swing the view to trail behind your heading
    // (camera sits at me.rot + π, i.e. directly behind the squirrel). Manual rotate
    // (spin), the vista sweep and the editor's free-fly camera all take precedence.
    // ON THE BARK THE CAMERA COMES ROUND BEHIND YOU whatever the chase setting: up is up the screen,
    // left is left, and the trunk is never between you and the lens. A drag or a rotate key wins.
    if (spin || lookDragActive) store.me.outView = null;   // the player's own look wins
    if (store.me.climbing && (!store.me.climbPull || store.me.climbPull.round) && !editor.active && !store.vistaSweep && !spin && !lookDragActive) {
      let delta = (store.me.rot + Math.PI) - camYaw;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      camYaw += delta * (1 - Math.exp(-dt * CLIMB_YAW_EASE * (store.me.climbRound ? 2 : 1)));   // (a scamper round needs it quicker)
    } else if (store.me.outView != null && !store.me.climbing && !editor.active && !store.vistaSweep) {
      // UP ON A BRANCH the view comes about to look out along it, where you are going (climbmove.js carriedOut)
      let delta = store.me.outView - camYaw;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      camYaw += Math.sign(delta) * Math.min(Math.abs(delta), Math.min(OUT_YAW_MAX, 0.4 + Math.abs(delta) * OUT_YAW_EASE) * dt);
      if (Math.abs(delta) < 0.03) store.me.outView = null;
    } else if (followCam && !editor.active && store.me.moving && !store.vistaSweep && !spin && !lookDragActive) {
      let delta = (store.me.rot + Math.PI) - camYaw;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta)); // shortest signed angle
      camYaw += delta * Math.min(1, dt * CHASE_YAW_EASE);
    }

    // UP A STAIR ROUND A GREAT TREE the view comes round the trunk with you (camassist.js roundTrunk). Your own turn wins.
    else if (store.zoneMeshes?.trunks && !store.me.climbing && !editor.active && !store.vistaSweep && !spin && !lookDragActive && now - lastCamInputAt > camassist.ROUND.quiet) {
      camYaw += camassist.roundTrunk(camYaw, store.me.x, store.me.y, store.me.z, store.zoneMeshes.trunks) * (1 - Math.exp(-dt * camassist.ROUND.rate));
    }

    // WP-5D: hold-to-block. Read the held block key; sprinting breaks block (mirrors the
    // server), and you can't block while dead / typing / in a menu / editing. Consumed by
    // the move-send (6th `d` element), the attack guard, and the tuck pose.
    // THREE INPUTS, ONE EXPRESSION: the rebindable block key (B by default), the panel's slot-2
    // digit or a pointer holding that slot (`blockSlotHeld()`), and `touchBlockHeld`, the 🛡️
    // thumb button (bindTouchControls). Every guard below applies to all three, so no input can
    // ever do something another cannot — there is still exactly one writer of store.me.blocking.
    store.me.blocking = (keys.has(keybinds.BIND.block) || blockSlotHeld() || touchBlockHeld) && !sprinting && !store.me.dead
      && !store.me.gliding // P3: both paws are wings — the server forces blocking off mid-glide too
      && !typingInUI() && !ui.anyWindowOpen() && !editor.active;
    blockBtnEl?.classList.toggle('on', store.me.blocking); // lit only while the guards actually pass
    ui.setBlockSlotOn(store.me.blocking); // …and the panel slot lights off the same one signal

    // stamina prediction (same curve as the server, so the bar + speed stay synced)
    if (sprinting) coach.field('sprint');
    // WP-5A: regen caps at the per-level max (state.maxStamina, from the stats handler),
    // not a flat 100 — otherwise a leveled squirrel's bar tops out early.
    const maxStam = state.maxStamina || 100;
    // Locomotion P1: latched climbing drains stamina and NEVER regens (mirrors the server's
    // tickClimb — climbing must never be free vertical travel). P3: the GLIDE drain happens in
    // the vertical-physics block below (it owns the glide frame); here we only block regen so a
    // glider's bar never refills mid-air (the server's tickGlide blocks it too).
    if (store.me.climbing) { if (!store.me.climbPull && store.me.moving && !climbHangIsFree(store.dungeon, { x: store.me.x, z: store.me.z, elev: store.me.y }, store.me.climbDir)) meStamina = Math.max(0, meStamina - CLIMB_DRAIN * dt); } // fix/climb-hang: a still hang within a step of the ground is free (server tickClimb asks the same) // fix/climbing: the pull-up is not drained (server tickPull)
    else if (store.me.ride) { /* feat/zip-slide: a ride neither drains nor rests the bar (server tickRide) */ }
    else if (!store.me.gliding) meStamina = sprinting ? Math.max(0, meStamina - 32 * dt) : Math.min(maxStam, meStamina + 18 * (state.staminaRegen || 1) * dt);
    if (stamFill) {
      const frac = Math.max(0, Math.min(1, meStamina / maxStam));
      stamFill.style.width = (frac * 100) + '%';
      // WP-5A: always visible — ~0.55 opacity when full, ramping to 1 as it drains; the
      // fill shifts green → amber → red under 30%.
      stamFill.parentElement.style.opacity = (0.55 + (1 - frac) * 0.45).toFixed(2);
      stamFill.style.background = frac < 0.3 ? '#d8503a' : frac < 0.6 ? '#e2a634' : '#74c24a';
    }
    // a press kept from just before the ground arrived (or from before the server would take another)
    if (store.me.jumpWanted && !store.me.jumping && now - (store.me.jumpedAt || -1e9) >= JUMP_EVERY_MS) { if (now - store.me.jumpWanted < JUMP_EARLY_MS || jumpHeld) launch(); else store.me.jumpWanted = 0; }
    holdJump(now);
    // LEAP bookkeeping: the phase (0 at launch → 1 at the expected touchdown) the stretched pose
    // reads, and the one exit the landing branch cannot see — an arc ended without a landing (a
    // wall grab, a zone hop, a death) ends the leap with it and starts the pose's blend-out.
    if (store.me.leaping) {
      if (!store.me.jumping) { store.me.leaping = false; store.me.leapVx = 0; store.me.leapVz = 0; store.me.leapLandedAt = now; }
      else store.me.leapPhase = Math.min(1, (now - store.me.leapStart) / Math.max(1, store.me.leapFlight * 1000));
    }
    // Vertical: while airborne (jump or fall off a ledge) the squirrel is a
    // projectile — me.y stays the take-off layer and me.jumpY is the arc, so the
    // rendered foot is me.y+me.jumpY. On the way down we land on whatever surface
    // is below the foot (the lower floor if we cleared a ledge) and bill any fall.
    if (store.me.jumping) grabLedge(now);
    if (!store.me.jumping) { airOver = airOverY = null; store.me.canFlip = false; }
    if (store.me.ride) {
      standLayer = null; // feat/zip-slide: the ride owns me.y (the step above); no arc, no fall-conversion
    } else if (store.me.climbing) {
      // Locomotion P1: latched — the server owns me.y (predicted in the climb block above and
      // reconciled by snapshots). No jump arc, and crucially NO fall-conversion (the me.y-up-a-
      // wall vs ground-below gap below would otherwise wrongly launch a fall). Just hold.
      standLayer = null; // F28: off the ground, so nothing to carry
    } else if (store.me.jumping) {
      standLayer = null;
      const canReglide = store.me.hasGlidedThisAir;
      // THE TREE CALLING: the wings are the tree squirrel's. A ground squirrel holding jump through
      // the arc simply falls; the server refuses the entry anyway (handleGlide), so asking would only
      // buy a predicted glide it then snaps back from. `treeForm` rides stats/welcome (hud.js).
      if (store.me.treeForm && !store.me.gliding && jumpHeld && !store.me.glideNeedsRepress && store.me.jumpVel <= 0.5 && meStamina > 0 && !store.me.tumbling
          && (canReglide || performance.now() < (store.me.canGlideUntil || 0))) {
        store.me.gliding = true;
        store.me.hasGlidedThisAir = true;
        store.me.glidePitch = 0;
        // OPENING THE WINGS ENDS THE LEAP (fix/climbing, the climb audit's bug 6). The leap's impulse
        // only pauses while gliding (the leap block skips a glider), so when the wings folded over
        // the Endless Climb's void it carried the body on at the leap's launch speed, long after the
        // server's widened clamp had shut with the jump's airborne window (server/game.js
        // handleJump: leapUntil = airborneUntil), and every move past the clamp was pulled back.
        // The glide owns the motion from here; a fall after it moves only as the keys move it.
        if (store.me.leaping) { store.me.leaping = false; store.me.leapVx = 0; store.me.leapVz = 0; store.me.leapLandedAt = now; }
        // The ENTRY message IS the first altitude report — seed the cadence off it. (It used to
        // seed `glideReportAt = 0`, which made the very next frame's `now - 0 >= 100` fire a
        // second, byte-identical report 1–2 ms behind every entry. Measured on the wire, so every
        // glide — and every re-entry — cost a wasted packet.)
        const gy0 = Math.round((store.me.y + store.me.jumpY) * 100) / 100;
        store.me.glideReportAt = now;
        store.me.glideReportY = gy0;
        net.netSend({ t: 'glide', on: 1, y: gy0 });
        sfx.glideStart();
        // THE TREE CALLING: the membrane's FIRST unfurl after the transformation gets a small burst
        // of down (net.js arms it on the live flip). If the round trip was slow and this jump fell
        // instead, the burst simply waits for the next glide, which is then the first unfurl.
        if (store.me.treeBurstPending) {
          store.me.treeBurstPending = false;
          fx.spawnDownBurst(store.me.x, store.me.y + store.me.jumpY + 0.55, store.me.z);
        }
      }
      if (store.me.gliding) {
        const inUI = typingInUI() || ui.anyWindowOpen() || editor.active;
        let yawIn = 0, pitchIn = 0;
        if (!inUI) {
          if (keys.has(keybinds.BIND.moveLeft)) yawIn -= 1;
          if (keys.has(keybinds.BIND.moveRight)) yawIn += 1;
          if (keys.has(keybinds.BIND.moveUp)) pitchIn += 1;   // W: dive
          if (keys.has(keybinds.BIND.moveDown)) pitchIn -= 1; // S: float
          if (touchVec.active) { yawIn += Math.max(-1, Math.min(1, touchVec.x * 1.5)); pitchIn += Math.max(-1, Math.min(1, -touchVec.y * 1.5)); }
        }
        store.me.rot += yawIn * GLIDE_YAW_RATE * dt;
        store.me.glidePitch += (pitchIn - store.me.glidePitch) * Math.min(1, dt * 6); // ease toward the input
        const pitch = Math.max(-1, Math.min(1, store.me.glidePitch));
        const sink = GLIDE_SINK_BASE + (pitch > 0 ? pitch * GLIDE_SINK_DIVE : pitch * GLIDE_SINK_FLOAT);
        store.me.jumpVel = -sink; // constant slow descent replaces gravity while the wings are out
        // forward drift along the facing, walked through collision (axis-sliding like the run)
        const gs = GLIDE_DRIFT * (1 + 0.2 * pitch);
        const gwx = Math.sin(store.me.rot), gwz = Math.cos(store.me.rot);
        const gnx = store.me.x + gwx * gs * dt, gnz = store.me.z + gwz * gs * dt;
        const gLeap = !!store.zoneFell;
        if (airMoveTo(store.dungeon, store.me.x, store.me.z, gnx, gnz, 0.45, airRefH(), true, gLeap, airFoot())) { store.me.x = gnx; store.me.z = gnz; }
        else if (airMoveTo(store.dungeon, store.me.x, store.me.z, gnx, store.me.z, 0.45, airRefH(), true, gLeap, airFoot())) { store.me.x = gnx; }
        else if (airMoveTo(store.dungeon, store.me.x, store.me.z, store.me.x, gnz, 0.45, airRefH(), true, gLeap, airFoot())) { store.me.z = gnz; }
        store.me.moving = true;
        // stamina: the glide meter (mirrors the server's GLIDE_DRAIN; it force-ends at 0 there too)
        meStamina = Math.max(0, meStamina - GLIDE_DRAIN * dt);
        if (meStamina <= 0) endGlideLocal(false);
        // altitude report — the monotonic-descent evidence stream. Sent when the altitude has
        // actually MOVED (the only thing the server can learn from it), with a hard silence
        // backstop far inside the ceiling's 444 ms reach. See GLIDE_REPORT_DY for why this is
        // strictly safer than the old fixed 10 Hz, not merely cheaper.
        if (store.me.gliding) {
          // feat/zip-slide, GLIDES STAY FIRST-CLASS: a glide is a controlled descent, so the fall a
          // landing bills is measured from where the wings were last open, not from the deck the
          // glide left. Owner: "tree sqwirls should be able to fly / glide" down from the top; a
          // glide off the Canopy Ring used to land as an 18-unit fall and cost most of the bar.
          // Fold the wings high up and the rest of the way down is still an honest fall.
          store.me.fallFrom = store.me.y + store.me.jumpY;
          const gy = Math.round((store.me.y + store.me.jumpY) * 100) / 100;
          if ((store.me.glideReportY ?? Infinity) - gy >= GLIDE_REPORT_DY
              || now - (store.me.glideReportAt || 0) >= GLIDE_REPORT_MAX_MS) {
            store.me.glideReportAt = now;
            store.me.glideReportY = gy;
            net.netSend({ t: 'glide', on: 1, y: gy });
          }
        }
      } else {
        store.me.jumpVel -= GRAVITY * dt;
      }
      // SWEPT, not sampled (HZ-PlatformFall). The landing test used to ask groundBelow about the
      // foot's position AFTER integrating the frame, with a fixed 0.25 of slack — a POINT sample of
      // a CONTINUOUS crossing. That works only while a frame's descent stays inside the slack, and
      // it doesn't: falling one Drey tier (3u) reaches 8.8 u/s, two tiers 12.5 — 0.15/0.21 per frame
      // at 60 fps, but 0.29/0.42 at 30, and dt is only clamped at 0.1s. Overshoot the 0.30 window and
      // the deck you should have caught is simply never seen: you drop straight through a solid
      // platform to the ground. Sweeping the whole span the foot travelled this frame
      // (prevFoot → foot) closes it — groundBelow then finds any layer the descent crossed, not just
      // one it happened to stop near. Strictly a SUPERSET of the old test (the search ceiling only
      // ever rises, so every landing that fired before still fires), and at 60 fps prevFoot sits
      // ~0.1 above foot+0.25, so ordinary landings are bit-for-bit unchanged.
      const prevFoot = store.me.y + store.me.jumpY;
      store.me.jumpY += store.me.jumpVel * dt;
      let foot = store.me.y + store.me.jumpY;
      if (airOverY !== store.me.y) airOver = null;
      const below = airOver = airSurface(store.dungeon, store.me.x, store.me.z, Math.max(foot + 0.25, prevFoot), airOver ?? store.me.y);
      airOverY = store.me.y;
      if (store.me.jumpVel > 0) {
        if (below !== null && foot < below) { store.me.jumpY = below - store.me.y; foot = below; }          // running up a slope lifts you with it
        else if (headStops(store.dungeon, store.me.x, store.me.z, foot, below) !== null) store.me.jumpVel = 0; // a branch overhead: no passing up through it
      }
      // the drawn limb can stand a little over the layer you will stand on (stairs.js): its wood is what you land on
      const wood = below === null ? null : Math.max(below, wayHeight(store.dungeon, store.me.x, store.me.z, below) ?? below);
      store.me.airGap = below === null ? Infinity : foot - below; // MOTION: render-only, the glide's landing flare reads it
      // W10-B Phase 2 (WP-2C + E3): the FALL-OUT. In a fellThrough-armed zone, once the
      // faller has sunk past voidY over NULL ground (a leap off the Spiral's edge), claim the
      // fall-out ONCE (debounced) — the server owns the destination and routes us a tier down.
      // We DON'T stop here: the arc keeps integrating (below===null never lands) so the tumble
      // READS as a tumble for the ~0.6-1.0s the server round-trips, with a wind burst; the
      // catch-deck arrival (net.js 'zone') plays the bellyflop pose + leaf-burst.
      if (below === null && store.zoneFell && foot < store.zoneFell.voidY && !store.me.fellThroughSent) {
        store.me.fellThroughSent = true;
        store.me.tumbling = true;
        // Locomotion P3 composition: a GLIDE that sinks past voidY still routes fellThrough —
        // server-owned destination, exactly one tier DOWN (never up). Fold the wings so the
        // transition reads as the E3 tumble; the server's placeInZone resets its glide state.
        if (store.me.gliding) endGlideLocal(true);
        const drop = Math.round(Math.max(0, (store.me.fallFrom ?? store.me.y) - foot) * 10) / 10;
        net.netSend({ t: 'fellThrough', drop });
        sfx.tumble();
      }
      if (store.me.jumpVel <= 0 && below !== null && foot <= wood) {
        const drop = (store.me.fallFrom ?? store.me.y) - below;
        if (store.me.gliding) endGlideLocal(false); // Locomotion P3: touching down ends the glide (the server's handleFell ends it too)
        store.me.y = below; store.me.jumpY = 0; store.me.jumpVel = 0; store.me.jumping = false; store.me.fallFrom = null;
        if (store.me.leaping) { store.me.leaping = false; store.me.leapVx = 0; store.me.leapVz = 0; store.me.leapLandedAt = now; } // LEAP: touchdown ends the impulse; the pose blends out from here (LEAP_LAND_BLEND_MS)
        store.me.hasGlidedThisAir = false; // landed — the airborne descent is over (a new one must re-arm through the jump window)
        store.me.glideNeedsRepress = false; // ...and a landing clears the force-end latch too, so the next jump starts clean even if jump was held down through the touchdown
        // THE TOUCHDOWN HANDSHAKE — position, then the layer that position landed on, then the
        // rescue. Order is the whole point, and it is why the two messages sit BEFORE the rescue:
        //
        // `y` is the LAYER the arc came down on. The client is the only party that integrates the
        // arc, so it is the only party that can answer "which of this tile's stacked layers?"; the
        // server used to guess with a grounded resolveHeight march and was wrong for every jump
        // crossing more than STEP_MAX (server/game.js handleFell explains the full failure). It
        // reports `below` — the raw touchdown layer, deliberately NOT the post-rescue store.me.y:
        // the rescue is a teleport of up to ~4u onto a tile the server has not been told about, and
        // a layer validated against the wrong tile is thrown away. Reporting the touchdown instead
        // hands the server the exact (x, z, refH) triple the client is about to feed
        // findLandingSpot, which is what makes PROTO 19's "same deterministic helper, same answer"
        // contract actually hold instead of merely usually holding. 3 dp because the ramp zones
        // carry Float32 heights; the server matches within 0.02.
        sendMove(sprinting);
        net.netSend({ t: 'fell', drop: Math.round(Math.max(0, drop) * 10) / 10, y: Math.round(below * 1000) / 1000 });
        // WP-2D landing rescue: if this spot is a pocket the body can't leave (the
        // "squirrel parkour" trap), snap to the nearest spot that fits + has an exit.
        // The server runs the SAME deterministic helper in handleFell, so both sides
        // converge on the same rescue spot — which is why 'fell' now goes on EVERY
        // landing (the server still only bills damage for drops > 3).
        if (store.me.canFlip && store.currentZoneId !== 'firsthollow') coach.field('flip');   // a plain hop, out of the tutorial: the second one is worth knowing
        const rescue = findLandingSpot(store.dungeon, store.me.x, store.me.z, store.me.y);
        if (rescue) {
          store.me.x = rescue.x; store.me.z = rescue.z;
          store.me.y = resolveHeight(store.dungeon, store.me.x, store.me.z, store.me.y) ?? store.me.y;
          ui.toast('🪤 Hopped to steadier footing!');
        }
      }
    } else {
      // F28: resolved FROM the carried snapped layer (standLayerH), the way the server walks p.elev
      // from step to step, never from the eased me.y (which trails a 0.75 tread by a hair and so
      // picked the ground under the stair). The answer is carried to the next frame.
      const targetY = resolveHeight(store.dungeon, store.me.x, store.me.z, standLayerH()) ?? entityY(store.me.x, store.me.z);
      if (standLayer !== null && standLayer - targetY > STEP_OFF) { store.me.offAt = now; store.me.offY = standLayer; }
      if (store.me.y - targetY > 1.2) {
        // ran off the side of a deck/stair — convert to a real fall so the arc +
        // (non-lethal) fall damage apply, instead of floating gently down
        store.me.jumping = true; store.me.jumpVel = 0; store.me.jumpY = 0; store.me.fallFrom = store.me.y; store.me.slipAt = now;
        standLayer = null;
      } else {
        store.me.y += (targetY - store.me.y) * Math.min(1, dt * 14);
        standLayer = targetY; standLayerY = store.me.y;
      }
    }

    if (attackQueued) {
      attackQueued = false;
      const clicked = clickEnemyId && store.enemies.get(clickEnemyId);
      clickEnemyId = 0; // consumed either way, so a stale click can't steer a later swing
      const totals = gearTotals(state.equip);
      const cd = 450 / (totals.spd || 1);
      if (!store.me.dead && !store.me.blocking && !store.me.climbing && now - lastAttackAt > cd) { // WP-5D: can't swing while blocking; P1: nor while latched
        lastAttackAt = now;
        store.me.attackAnimT = 0;
        store.me.swungAt = performance.now();
        // Strafe: auto-aim the swing at the nearest enemy in range on this layer,
        // independent of movement — run one way and hit an enemy facing another.
        // (aim-assist radius 11 covers ranged-weapon range; melee still only hits close)
        // W-E2: a click that picked an enemy aims at THAT enemy (if it's still a legal
        // target on this layer and in reach); otherwise fall back to the usual auto-aim.
        // X-6: a LOCK outranks both — that is the entire feature. Aiming at the locked
        // enemy even when a nearer one exists is the point (fight the caster at the back
        // of the pack), so there is deliberately no "…unless something is closer" clause;
        // the swing may simply miss, which is the honest outcome of aiming where you said.
        const swingTarget = targetlock.aimTarget(lock, (id) => store.enemies.get(id),
          (clicked && !clicked.data?.dead && !clicked.data?.burrowed
            && Math.hypot(clicked.entity.group.position.x - store.me.x, clicked.entity.group.position.z - store.me.z) <= 11
            && Math.abs((clicked.entity.group.position.y || 0) - store.me.y) <= 2)
            ? clicked
            : nearestEnemyTarget(11));
        const aim = swingTarget
          ? Math.atan2(swingTarget.entity.group.position.x - store.me.x, swingTarget.entity.group.position.z - store.me.z)
          : store.me.rot;
        faceAim(aim, now); // WP-5G: ease toward the target as we swing, instead of snapping
        // WP-5C bite-combo (visual mirror): the server grants a +50% finisher on the 3rd
        // MELEE hit within 2.5s — replicate the count locally (melee weapons only) so the
        // bite-lunge pose plays on the finisher. The server owns the actual damage bonus.
        const wbase = state.equip.weapon ? BASES[state.equip.weapon.b] : null;
        if (!(wbase && (wbase.aoe || wbase.ranged))) {
          if (now - comboLastAt > 2500) comboHits = 0;
          comboLastAt = now;
          if (++comboHits >= 3) { comboHits = 0; store.me.abilityAnimT = 0; store.me.abilityKind = 'bite'; }
        }
        // X-6b: name the target, but ONLY when the lock is what chose it. The bearing alone
        // makes the lock authoritative for melee (the server sweeps an arc at `aim`); a RANGED
        // weapon still picks the nearest enemy inside that cone server-side, so a spiderling in
        // line with the Broodmother eats the arrow. `tid` says WHICH of the legal targets —
        // never WHETHER one is legal: the server re-runs every range/cone/layer/LOS check
        // against it and falls back to nearest-in-cone if it fails any. Omitted entirely with
        // no lock held (or when the lock's enemy is gone and aimTarget already degraded to the
        // auto-target), so an unlocked swing is byte-for-byte the message it has always been.
        const atk = { t: 'attack', aim };
        if (lock.id && swingTarget?.data?.id === lock.id) atk.tid = lock.id;
        net.netSend(atk);
        sfx.attack(weaponFamily(store.me.entity) || 'paw');
      }
    }
    // WP-5C: fire a queued ability (after the attack block so a same-frame click can't
    // double-trigger; abilities run on their own cooldowns, independent of the swing).
    if (abilityQueued) {
      const k = abilityQueued;
      abilityQueued = null;
      trySendAbility(k, now);
    }
    // WP-5G: ease `rot` toward the last attack/ability aim over ~140ms (see faceAim).
    // While moving, movement owns the heading — drop the target so the two never fight.
    if (store.me.aimRotTarget !== undefined) {
      if (store.me.moving || now >= store.me.aimRotUntil) {
        if (!store.me.moving) store.me.rot = store.me.aimRotTarget;
        store.me.aimRotTarget = undefined;
      } else {
        store.me.rot = lerpAngle(store.me.rot, store.me.aimRotTarget, Math.min(1, dt * 1000 / AIM_EASE_MS));
      }
    } else if (inFight() && !store.me.moving && !store.me.climbing && !store.me.gliding && !store.me.sitting && now - (store.me.aimRotUntil || 0) > 250) {
      // STANDING IN A FIGHT YOU FACE WHAT IS NEAREST. It used to keep its back to a beetle that was biting it.
      const foe = nearestEnemyTarget(3.4);
      if (foe) {
        const g = foe.entity.group.position, to = Math.atan2(g.x - store.me.x, g.z - store.me.z), off = Math.atan2(Math.sin(to - store.me.rot), Math.cos(to - store.me.rot));
        if (Math.abs(off) > (store.me.turningToFoe ? 0.06 : 0.45)) { store.me.turningToFoe = true; store.me.rot = lerpAngle(store.me.rot, to, 1 - Math.exp(-dt * 9)); } else store.me.turningToFoe = false;
      }
    }

    // Fix 2: aim-assist halo — recompute the would-be target every ~100ms (cheap, and
    // plenty responsive for a preview ring) and move the one reusable mesh onto it.
    aimAssistAccum += dt;
    if (aimAssistAccum > 0.1) {
      aimAssistAccum = 0;
      // X-6: re-validate the lock on the same 10Hz beat (a break is a "within a tenth of a
      // second" event, not a per-frame one) BEFORE the halo decides whether to show.
      updateLockState();
      const locked = lockedEnemy();
      const aimTarget = locked ? null : computeAimAssistTarget(); // a held lock owns the answer
      if (aimTarget) {
        const g = aimTarget.entity.group.position;
        aimHalo.position.set(g.x, g.y + 0.05, g.z);
        aimHalo.visible = true;
      } else {
        aimHalo.visible = false;
      }
    }
    if (aimHalo.visible) aimHaloMat.opacity = 0.35 + Math.sin(t * 4) * 0.1; // gentle pulse
    // X-6: the reticle follows its enemy every frame (the lock survives them moving —
    // that's the promise), spinning slowly so it can never be mistaken for the halo.
    {
      const locked = lockedEnemy();
      if (locked) {
        const g = locked.entity.group.position;
        // Sit the reticle on whichever is HIGHER: the enemy's own origin or the floor
        // under it — so it hugs the ground for a walker and rides along at altitude for
        // a flier, rather than dropping to the floor beneath a hovering bat.
        const floor = resolveHeight(store.dungeon, g.x, g.z, g.y);
        lockRing.position.set(g.x, Math.max(g.y, floor ?? g.y) + 0.12, g.z);
        lockRing.rotation.y = t * 0.9;
        lockRingMat.opacity = 0.72 + Math.sin(t * 5) * 0.16;
        lockRing.visible = true;
      } else if (lockRing.visible) {
        lockRing.visible = false;
      }
    }
    // WP-3B: slow, soft pulse — held STILL under prefers-reduced-motion, the same rule the climb
    // cue's rim and the minimap's objective marker follow.
    if (questBeacon.visible) questBeaconMat.glow = prefersReducedMotion() ? 0.8 : 0.8 + Math.sin(t * 2) * 0.15;

    moveSendAccum += dt;
    if (moveSendAccum > 1 / 15) {
      moveSendAccum = 0;
      // WP-5D: block rides as the 6th positional element on the move `d` array (an old
      // server reads d[5] as undefined → false, a safe degrade). It's in the change test
      // so toggling block while standing still still emits an update.
      // Locomotion P1: the server ignores 'm' while latched (it owns x/z/elev), so don't emit
      // one — climb direction rides {t:'climb'} instead. Resume normal move-sends once released.
      if (!store.me.climbing && (store.me.sayAgain || store.me.x !== lastSent.x || store.me.z !== lastSent.z || store.me.rot !== lastSent.rot || store.me.moving !== lastSent.moving || sprinting !== lastSent.sprinting || store.me.blocking !== lastSent.blocking)) {
        sendMove(sprinting);
      }
    }

    if (now - lastPingSent > 5000) {
      lastPingSent = now;
      net.netSend({ t: 'ping', c: now });
    }

    // shop/bank proximity flags + interact hint (4x/sec)
    proximityCheckAccum += dt;
    if (proximityCheckAccum > 0.25) {
      proximityCheckAccum = 0;
      coachPoll(now); // the coach's state-shaped signals ride this same cadence
      state.nearShop = false;
      state.nearBank = false;
      for (const n of store.npcs.values()) {
        const onLayer = onMyLayer(n.entity.group.position.y);
        n.entity.group.visible = onLayer; // hide NPCs/stations on a deck level you're not on
        if (!onLayer) continue;
        const d = Math.hypot(n.entity.group.position.x - store.me.x, n.entity.group.position.z - store.me.z);
        if (d < 5) {
          if (n.data.npcKind === 'shop') {
            state.nearShop = true;
            // (the shop lesson is beat 10 — a lit ✋ at Tansy's barrow and a lit Sell row)
          }
          if (n.data.npcKind === 'bank' || n.data.npcKind === 'hollow') state.nearBank = true; // THE HOLLOW: a keeper, or the Summit Hold's door
          if (n.data.key === 'shrine') coach.field('shrine'); // a field card — see coach.js's FIELD table
        }
      }
      // first time another squirrel is close, hint the click-menu
      for (const rp of store.remotePlayers.values()) {
        if (!rp.data.dead && Math.hypot(rp.entity.group.position.x - store.me.x, rp.entity.group.position.z - store.me.z) < 6) {
          coach.field('social'); // a field card — see coach.js's FIELD table
          break;
        }
      }
      const target = nearestInteractable();
      // THE CLIMB PROMPT rides this same answer: it is LIT exactly when Interact would climb from
      // here, and then it stands on the cell F would grab. Until then (a step short of the cell that
      // tops out, or a berry bush or an NPC nearer, owning the key) it stays DIM on the face the aim
      // points at, so the pill can never promise a climb the key does not deliver.
      {
        const climbLit = !!target && target.kind === 'climb' && !ui.anyWindowOpen();
        let face = null;
        if (climbLit) {
          const p = facePoint(store.me.x, store.me.z, target.tx, target.ty, store.dungeon);
          face = { tx: target.tx, ty: target.ty, col: target.col, faceX: p.x, faceZ: p.z };
        } else {
          const refH = store.me.jumping ? airRefH() : standLayerH();
          face = nearestClimbFace(store.dungeon, store.me.x, store.me.z, refH);
        }
        setClimbFace(face, climbLit);
      }
      const hint = el('interact-hint');
      const touchBtn = el('btn-interact');
      if (target && !ui.anyWindowOpen()) {
        const onTouch = document.body.classList.contains('touch');
        // SEC-XSS (highest-priority sink): this fires from the animate() loop with NO click —
        // just walking within ~3.5 units of a target renders its label. `target.label` carries a
        // custom NPC's name (nearestInteractable → n.data.name) or a custom item's name
        // (`Pick up ${itemName(...)}`), so a hostile name used to execute on proximity alone.
        hint.innerHTML = onTouch ? `✋ ${escapeHtml(target.label)}` : `<b>F</b>: ${escapeHtml(target.label)}`;
        // CRAFT UI: a Gather prompt speaks Foraging's colour, the same leaf green as the
        // harvest ring under the node and the basket its window is cut from. The rule below
        // reads --craft-forage, which is CRAFT_ACCENT.forage from public/js/craftpalette.js.
        hint.classList.toggle('is-forage', target.kind === 'node');
        // On touch the hint IS the button (a 48px pill above the attack button), so it
        // needs the .show class its flex layout keys off; the old floating ✋ is retired
        // and its slot in the right-thumb cluster now belongs to Burrow Dash.
        hint.classList.toggle('show', onTouch);
        hint.style.display = onTouch ? '' : 'block';
        touchBtn.style.display = 'none';
      } else {
        hint.classList.remove('show');
        hint.style.display = 'none';
        touchBtn.style.display = 'none';
      }
      // The coach card clears this prompt (coach.js clearPill), and this pass runs AFTER the coach's
      // own poll, so the frame the prompt appears in would show it under the card for a tick. Re-dock
      // the card on the change itself; the same frame paints both in their places.
      const hintUp = hint.style.display !== 'none';
      if (hintUp !== hintWasUp) { hintWasUp = hintUp; coach.redock(); }
      // Burrow Dash button: only once the Act II unlock has landed, dimmed while the
      // client-side cooldown mirror is still running (the server owns the real gate).
      const dashBtn = el('btn-dash');
      const onTouchHud = document.body.classList.contains('touch');
      const showDash = onTouchHud && !!store.me.burrowDash;
      dashBtn.style.display = showDash ? 'block' : 'none';
      if (showDash) dashBtn.classList.toggle('cooling', now < dashReadyAt);
      // X-6: the 🎯 lock button is unconditional on touch (no unlock gate — it's a
      // targeting control, not a skill), and the right column is re-measured here because
      // this is the one place the OTHER two members' visibility changes.
      el('btn-lock').style.display = onTouchHud ? 'block' : 'none';
      if (onTouchHud) hud.layoutTouchRight();
    }

    // my squirrel
    // (a blow that lands holds for a beat: net.js stamps hitStop, seconds)
    const stop = Math.min(dt, store.me.hitStop || 0); if (stop > 0) store.me.hitStop -= stop;
    store.me.attackAnimT = Math.min(1, store.me.attackAnimT + (dt - stop * 0.9) / attackDur(store.me.entity)); // THE WEAPONS BUILD: the family's own swing (333 ms unarmed)
    if (store.me.abilityAnimT < 1) {
      // WP-5C: ability-pose timer. W6-A: a bellyflop holds at its flat peak (0.5) while still
      // airborne so the glide-slam pose carries all the way down; the snap-back only completes
      // once the squirrel lands (jumping clears), making the flop reach the ground.
      const cap = (store.me.abilityKind === 'bellyflop' && store.me.jumping) ? 0.5 : 1;
      store.me.abilityAnimT = Math.min(cap, store.me.abilityAnimT + dt * 2.5);
    }
    // #18: advance / end my emote. Any real action (moving, jumping, attacking, an ability pose)
    // ends it immediately for crisp local feedback — the server independently clears sit on the
    // move it receives, so remotes drop the pose too. Timed emotes also expire past their duration.
    if (store.me.emoteKind) {
      const acting = store.me.moving || store.me.jumping || store.me.attackAnimT < 1 || store.me.abilityAnimT < 1;
      if (acting) store.me.emoteKind = null;
      else {
        store.me.emoteT += dt;
        if (store.me.emoteT > (EMOTE_DUR[store.me.emoteKind] ?? 2)) store.me.emoteKind = null;
      }
    }
    // WP-3 idle-life detector: stamp activity whenever the local squirrel is actually doing
    // something, then — if it's been quiet past nextIdleGap and nothing is blocking a fidget — ask
    // the server for one. The server re-validates real idleness (a running/attacking squirrel's
    // lastMoveAt/lastAttackAt reject it) and rolls the fidget so all viewers agree. Guarded by the
    // same conditions the emote branch uses, plus editor/intro/UI/typing so a fidget never fires
    // mid-build, mid-cutscene, or while the player is in a menu/chat. `/idle deep` after a few
    // fidgets escalates to a persistent curl-nap. The flip Tricks are NOT in the fidget pool, so an
    // idle squirrel never backflips on its own.
    const nowPerf = performance.now();
    if (store.me.moving || store.me.jumping || store.me.attackAnimT < 1 || store.me.abilityAnimT < 1
      || store.me.climbing || store.me.blocking || store.me.gliding) {
      lastActivityAt = nowPerf;
      idleFidgetCount = 0;
    }
    const canFidget = store.joined && !store.me.dead && !store.me.emoteKind
      && !store.me.blocking && !store.me.climbing && !editor.active && !store.introZoom
      && !ui.anyWindowOpen() && !typingInUI();
    if (canFidget && nowPerf - lastActivityAt > nextIdleGap) {
      const deep = idleFidgetCount >= 3; // ~2–3 min parked → curl up for a nap
      net.netSend({ t: 'chat', text: deep ? '/idle deep' : '/idle' });
      lastActivityAt = nowPerf;
      nextIdleGap = 20000 + Math.random() * 20000;
      idleFidgetCount++;
    }
    store.me.entity.group.visible = !store.me.dead;
    // fix/climbing (the climb audit's bug 3): a wall-jump's kick is played on the drawn body, from
    // the bark out to where the server put it (climbmove.js applyKick); nothing else is offset.
    const kickOff = kickOffset(store.me, performance.now());
    // feat/zip-slide: the slide's landing hop, a bob on the drawn body only (no fall, nothing sent)
    const hopT = store.me.rideHopAt ? (performance.now() - store.me.rideHopAt) / 1000 / RIDE.HOP.t : 1;
    const hop = hopT < 1 ? Math.sin(Math.PI * hopT) * RIDE.HOP.h : 0;
    // STAIRS (stairs.js): on the ground the body is drawn bounding from tread to tread over the layer it stands on.
    // The camera keeps to me.y.
    const st0 = store.me.stair || (store.me.stair = {}), walks = !store.me.jumping && !store.me.climbing && !store.me.ride && !store.me.dead && standLayer !== null;
    if (walks) stairStep(st0, store.dungeon, store.me.x, store.me.z, standLayer, dt, store.me.sprinting);
    else { st0.y = undefined; st0.u = -1; st0.slope = 0; }
    const ft = easeFooting(footing, dt);
    trackFooting(footing, performance.now(), store.me.x, store.me.z, walks ? standLayer : null);
    store.me.entity.group.position.set(store.me.x + kickOff.x + ft.dx, store.me.y + store.me.jumpY + hop + ft.dy, store.me.z + kickOff.z + ft.dz);
    if (walks) store.me.entity.group.position.y += st0.y - store.me.y;
    store.me.entity.group.rotation.y = store.me.rot;
    // THE CLIMB STANDOFF (climbcue.js climbStandoff). While latched the body is squared to the BARK
    // FACE rather than to the server's p.rot, which points at the column's CENTRE and leaves a
    // diagonal latch hugging a corner at 45 degrees. Both the yaw and the push out of the wall are
    // pure render: store.me.rot is untouched, so every move frame on the wire is unchanged.
    // (fix/climbing: during a pull-up the body has let go of the bark and faces where it is going.)
    store.me.climbStand = store.me.climbing && (!store.me.climbPull || store.me.climbPull.round) ? layOnBark(climbStandoff(store.dungeon, store.me.x, store.me.z, store.me.rot, store.me.y, store.currentZoneId), store.me.x, store.me.y, store.me.z) : null;
    if (store.me.climbStand) store.me.entity.group.rotation.y = store.me.entity.barkYaw = store.me.climbStand.yaw;
    if (store.me.heave > 0.5 && !store.me.climbPull) cue(store.me.entity, 'shake');   // up: a quick shake of the ears
    store.me.heave = store.me.climbPull && !store.me.climbPull.round ? pullU(store.me.climbPull, now) : -1;
    if (store.me.heave >= 0) store.me.entity.group.rotation.y = heaveYaw(store.me.entity, store.me.rot, store.me.heave);
    store.me.fight = inFight();
    store.me.onBough = onBough(store.me.x, store.me.z, store.me.y); animateSquirrel(store.me.entity, store.me, t); store.me.climbStep = null;

    // WP-5D: shield rim flash on a blocked hit (store.shieldFlashAt is set by net.js off
    // the hit ev's `blocked` flag) — a quick cyan halo that expands + fades.
    const sinceBlock = now - (store.shieldFlashAt || 0);
    if (sinceBlock >= 0 && sinceBlock < SHIELD_FLASH_MS) {
      const f = sinceBlock / SHIELD_FLASH_MS;
      shieldRing.visible = true;
      shieldRing.position.set(store.me.x, store.me.y + store.me.jumpY + 0.9, store.me.z);
      shieldRing.scale.setScalar(0.85 + f * 0.5);
      shieldRingMat.opacity = (1 - f) * 0.85;
    } else if (shieldRing.visible) {
      shieldRing.visible = false;
    }

    updateAbilityBar(now); // WP-5C: keep cooldown rings + lock state in sync

    // camera + shadow light (with damage screen-shake). In the editor the camera
    // looks at a free point (editCam) you fly around with WASD, not the player.
    const camTarget = (editor.active && editCam)
      ? _camTarget.set(editCam.x, editCam.y, editCam.z)
      : _camTarget.set(store.me.x + footing.dx, camassist.followHeight(store.me.y, store.me.jumpY), store.me.z + footing.dz);
    if (!(editor.active && editCam)) camTarget.y = camFootY = camassist.easeFoot(camFootY, camTarget.y, dt); // a stair is climbed as a slope
    if (store.introZoom) {
      const k = Math.min(1, (performance.now() - store.introZoom.t0) / store.introZoom.dur);
      const e = 1 - Math.pow(1 - k, 3); // easeOutCubic — quick zoom that decelerates into place
      camZoomBase = store.introZoom.from + (store.introZoom.to - store.introZoom.from) * e;
      if (k >= 1) store.introZoom = null;
    }
    talkShot(dt, camTarget);
    const wantZoom = Math.min(
      camZoomBase
        * (editor.active ? 1 : camassist.pitchZoom(camPitch))
        * (1 + (CHASE_ZOOM_MULT - 1) * chaseBlend)
        * (1 - BOSS_BACK * bossRoom(dt))
        * (editor.active ? 1 : villageRoom(dt)),
      editor.active ? EDIT_ZOOM_MAX : ZOOM_MAX,
    );
    if (Math.abs(camera.zoom - wantZoom) > 1e-4) {
      camera.zoom = wantZoom;
      camera.updateProjectionMatrix();
    }
    scaleNameTags(); // world-scaled sprites, held at a constant SCREEN size above the resting zoom
    // TOP SQWIRL: reconcile who is wearing the crown against what is attached, then bob/turn/fade
    // it. Runs right after the nameplate pass because it reads tag.lines (a titled plate may have
    // grown a second line) to decide how high the badge floats.
    topsqwirl.update(dt);
    // THE LENS LOOKS AT THE SQUIRREL'S HEAD, NOT ITS FEET, AND STAYS OUT OF THE SCENERY. What stands
    // in the way pulls the lens in at once and lets it back out slowly, after a moment's clear sight, so
    // a trunk you run past is left to the see-through window. Nearer than LENS_MIN there is no room for
    // a camera at all (pressed into bark, under a low deck); it stays there and the window opens.
    let lensOff = camOffset();
    if (!(editor.active && editCam)) {
      camTarget.y += LENS_LIFT;
      const up = stepRise(t, dt, effectiveCamPitch(), camTarget.x, camTarget.y, camTarget.z, camera.reach);
      if (up) lensOff = camOffset(up);
      if (talk.k) lensOff.applyAxisAngle(camera.up, talk.turn * talk.k).multiplyScalar(1 - 0.23 * talk.k);
      if (outlook.on) {
        if (Math.abs(camYaw - outYaw) > 0.02 && outK > 0) outlook.end();       // you turned the picture yourself
        outYaw = camYaw;
        const m = store.me; outK = outlook.step(dt, m.moving || m.jumping || m.climbing || m.blocking || m.dead || m.attackAnimT < 1 || m.abilityAnimT < 1 || store.introZoom || talk.k > 0 || editor.active || finale.on || ui.anyWindowOpen() || inFight());
        const v = blend(outK, outlook.turn, effectiveCamPitch(), camera.reach), c = Math.cos(v.pitch) * v.reach, a = camYaw + v.turn;
        lensOff.set(Math.sin(a) * c, Math.sin(v.pitch) * v.reach, Math.cos(a) * c);
      } else { outK = 0; outYaw = camYaw; }
      if (outK > 0.5 !== outHud) document.body.classList.toggle('outlook', outHud = outK > 0.5);   // the panels wait for the look to end
      const full = lensOff.length();
      lensOff.multiplyScalar(1 / full);
      const room = store.zoneMeshes?.sight && !store.introZoom
        ? Math.min(full, lensStand(store.zoneMeshes.sight, camTarget.x, camTarget.y, camTarget.z, lensOff.x, lensOff.y, lensOff.z, full, LENS_MIN)) : full;
      lensK = stepLens(lens, room / full, dt);
      lensOff.multiplyScalar(full * lensK);
    }
    if (store.zoneMeshes) store.zoneMeshes.look = [lensOff.x, lensOff.z];
    camera.position.copy(camTarget).add(lensOff);
    // the lens never goes under the land it is standing over
    if (store.dungeon) {
      // (the highest ground round it, so it is on its way up before a terrace's edge gets there)
      let g = -Infinity;
      for (let k = 0; k < 9; k++) { const u = worldToTile(camera.position.x + (k % 3 - 1) * 1.6, camera.position.z + (Math.floor(k / 3) - 1) * 1.6); if (hasFloorGeometry(store.dungeon, u.tx, u.ty)) g = Math.max(g, heightAt(store.dungeon, u.tx, u.ty) + 0.7); }
      const need = editor.active || finale.on ? 0 : Math.max(0, g - camera.position.y);
      if (Math.abs(need - lensUp.at) > 14) { lensUp.at = need; lensUp.v = 0; }     // a new place
      camera.position.y += camassist.glideTo(lensUp, need, dt, need > lensUp.at ? 0.45 : 0.9);
    }
    if (outK) camTarget.y += LOOK.lift * outK;
    camera.lookAt(camTarget);
    finale.tick(dt);
    if (!finale.on) setAir(scene, camera.reach);
    LOOK_UNIFORMS.uLook.value.x = t; LOOK_UNIFORMS.uLook.value.y = editor.active || finale.on ? 0 : nearCut(camera.reach, lensOff.length());
    { const y = LOOK_UNIFORMS.uLookYou.value; y.x = store.me.x; y.y = store.me.y + store.me.jumpY; y.z = store.me.z; }
    if (store.camShake > 0.005) {
      camera.position.x += (Math.random() - 0.5) * store.camShake;
      camera.position.y += (Math.random() - 0.5) * store.camShake;
      camera.position.z += (Math.random() - 0.5) * store.camShake;
      store.camShake *= Math.pow(0.001, dt); // fast decay
    } else {
      store.camShake = 0;
    }
    if (!finale.on) { lights.dir.position.set(store.me.x + 18, camassist.followHeight(store.me.y, store.me.jumpY) + 30, store.me.z + 12); lights.dir.target.position.copy(camTarget); }

    // In the editor, don't fade upper decks — you need to see every layer to edit it.
    if (store.zoneMeshes) updateBandFade(store.zoneMeshes.bands, editor.active || outHud ? 999 : store.me.y, camera.zoom, store.dungeon ? bandsInTheWay(store.dungeon, store.me, camera.position, layersInWay) : null);
    // …and dissolve the Yggdrasil bole when it stands between the lens and you. Not cosmetic:
    // the camera can be swung onto the far side of the trunk (and at a steep pitch is inside
    // it), and with the ortho near plane fixed that now renders as solid bark over the whole
    // screen instead of being clipped away. See updateBoleFade in world.js.
    // The heights are passed now (they were left off, and world.js recovered them from the tile under
    // you): a climber stands well above that tile, and the zone edges' window and the canopy's lid
    // test should look from where the squirrel is drawn, which is what their own comments ask for.
    // (in the ending the picture is of the fire, not of the squirrel left standing at the door: aimed at that, it ate the great tree behind the town)
    const seen = finale.on && finale.focus ? finale.focus : store.me.entity.group.position;
    if (store.zoneMeshes) updateBoleFade(store.zoneMeshes, camera.position.x, camera.position.z, finale.on ? seen.x : store.me.x, finale.on ? seen.z : store.me.z, seen.y, camera.position.y);
    if (store.zoneMeshes) cullEdge(store.zoneMeshes, camera, scene.fog ? scene.fog.far : undefined);
    // …and open a window in whatever else stands between the lens and your own squirrel: the far
    // side of a trunk, a crown, a deck, a wall (sightline.js). Aimed at where the body is DRAWN,
    // a little out from the bark on a climb; shut in the editor (the camera is not on you) and when dead.
    if (store.zoneMeshes) {
      const g = store.me.entity.group.position, cs = store.me.climbStand;
      _sightFeet.set(g.x + (cs ? cs.nx * 0.2 : 0), g.y, g.z + (cs ? cs.nz * 0.2 : 0));
      updateSightWindow(store.zoneMeshes, camera.position, _sightFeet, dt, { off: editor.active || finale.on || !!store.me.dead, keen: !!store.me.climbing });
      updateHatch(scene, store.dungeon, store.me.x, store.me.y, store.me.z, cs, dt, store.me.heave >= 0 && store.me.heave < 0.72);
      ghost.tick(store.enemies.values(), _sightFeet, camera.position, dt, editor.active || finale.on || !!store.me.dead);
    }

    // remote players — sampled from their snapshot buffers at the playout clock's time
    // (shared/interp.js). The clock lives in the SERVER's time domain, advances at ~1x
    // real time with gentle re-sync steering, and adapts its delay to measured jitter —
    // so remote motion replays the entity's actual velocity, not the network's delivery
    // pattern. Underruns (a backpressure-skipped snapshot) extrapolate briefly instead
    // of freezing mid-stride, and the moving flag survives the grace window so the walk
    // cycle doesn't yank to idle and back — the old fallback's tail stutter.
    const renderT = playout.advance(dt * 1000);
    for (const rp of store.remotePlayers.values()) {
      const buf = rp.buffer;
      if (renderT !== null) trimBuffer(buf, renderT);
      const s = renderT !== null ? sampleBuffer(buf, renderT) : (buf.length ? buf[buf.length - 1] : null);
      if (!s) continue; // no samples yet (just spawned, first snapshot still in flight)
      const px = s.x;
      const pz = s.z;
      const py = s.e || 0;
      const prot = s.rot;
      const pmoving = !!s.moving;
      // THE SPRINT BIT at the playout time, with the motion it belongs to (shared/interp.js sampleField)
      const psprint = renderT !== null ? sampleField(buf, renderT, 'sp') : rp.sprinting;
      if (rp.jumping) {
        rp.jumpVel -= GRAVITY * dt;
        rp.jumpY = (rp.jumpY || 0) + rp.jumpVel * dt;
        if (rp.jumpY <= 0) { rp.jumpY = 0; rp.jumpVel = 0; rp.jumping = false; }
      }
      // LEAP: a remote leap (net.js 'jump' ev with lp:1) plays the same stretched pose off the same
      // 0 → 1 clock; the heading comes from the snapshot's rot, the position from the snapshot itself.
      if (rp.leaping) {
        if (!rp.jumping) { rp.leaping = false; rp.leapLandedAt = now; }
        else rp.leapPhase = Math.min(1, (now - rp.leapStart) / Math.max(1, (rp.leapFlight || 0) * 1000));
      }
      // …and it bounds up a stair as you do. Its height arrives as a ramp between two snapshots, so the tread under it
      // is looked up here and carried, the way your own is.
      const rs = rp.stair || (rp.stair = {}), rwalks = !rp.jumping && !rp.climbing && !rp.gliding && !rp.ride && !rp.leaping;
      if (rwalks) {
        const near = resolveHeight(store.dungeon, px, pz, py), lay = near !== null && Math.abs(near - py) <= STEP_MAX + 0.05 ? near : py;
        stairStep(rs, store.dungeon, px, pz, lay, dt, psprint === undefined ? !!rp.entity.motion?.galloping : !!psprint);
      } else { rs.y = undefined; rs.u = -1; rs.slope = 0; }
      rp.entity.group.position.set(px, (rwalks ? rs.y : py) + (rp.jumpY || 0), pz);
      rp.entity.group.rotation.y = prot;
      // …and a REMOTE climber gets the identical standoff, from the identical pure helper: a peer
      // on a wall must not be the one squirrel in the world with its head inside the bark.
      // (fix/climbing: mid pull-up the body has let go of the bark: no standoff, the snapshot's heading.)
      const rpPulling = performance.now() < (rp.climbPullUntil || 0);
      const rpStand = rp.climbing && !rpPulling ? layOnBark(climbStandoff(store.dungeon, px, pz, prot, py, store.currentZoneId), px, py, pz) : null;
      if (rpStand) rp.entity.group.rotation.y = rp.entity.barkYaw = rpStand.yaw;
      else if (rp.climbing && rpPulling) rp.entity.group.rotation.y = heaveYaw(rp.entity, prot, 1 - (rp.climbPullUntil - 130 - performance.now()) / (rp.climbPullMs || 500));
      // MOTION: a remote glider's height over the ground under it, client-side (no wire field), so
      // its landing flare plays on other screens too
      if (rp.gliding) { const gb = groundBelow(store.dungeon, px, pz, py + (rp.jumpY || 0) + 0.25); rp.airGap = gb === null ? Infinity : py + (rp.jumpY || 0) - gb; } else rp.airGap = Infinity;
      rp.animT += dt;
      animateSquirrel(rp.entity, { moving: pmoving, stair: rs, jumping: rp.jumping, jumpVel: rp.jumpVel, climbing: rp.climbing, climbStand: rpStand, heave: rp.climbing && rpPulling ? Math.max(0, Math.min(1, 1 - (rp.climbPullUntil - 130 - performance.now()) / (rp.climbPullMs || 500))) : -1, gliding: rp.gliding, ride: rp.ride, blocking: rp.blocking, sprinting: psprint, onBough: onBough(rp.x, rp.z, rp.elev || 0), attackAnimT: rp.attackAnimT, abilityAnimT: rp.abilityAnimT, abilityKind: rp.abilityKind, emoteKind: rp.emoteKind, emoteT: rp.emoteT, emoteV: rp.emoteV, leaping: rp.leaping, leapPhase: rp.leapPhase, leapLandedAt: rp.leapLandedAt, airGap: rp.airGap, flipAt: rp.flipAt, flipWay: rp.flipWay }, rp.animT); // LEAP: leaping/leapPhase/leapLandedAt drive the stretched pose + its blend-out // P3: gliding rides the 10th snapshot element; ARM WEAPONS P2: blocking rides the 11th + the transition ev; X-12: emoteV picks the nap
      rp.attackAnimT = Math.min(1, rp.attackAnimT + dt / attackDur(rp.entity));
      // #18: advance the remote emote pose (same clock the local player uses). Timed emotes expire on
      // their own; 'sit' persists until the server's clear ev (a move/action) zeroes emoteKind here.
      // A remote that starts actually moving also drops the pose so a walking squirrel never keeps sitting.
      if (rp.emoteKind) {
        if (pmoving) rp.emoteKind = null;
        else {
          rp.emoteT += dt;
          if (rp.emoteT > (EMOTE_DUR[rp.emoteKind] ?? 2)) rp.emoteKind = null;
        }
      }
      // WP-5B: advance the remote ability pose (matches the local rate at store.me.abilityAnimT).
      // W6-A: same bellyflop hold — pin at the flat peak (0.5) while the remote is airborne so its
      // glide-slam carries down to the ground, then completes the snap-back once it lands.
      const rcap = (rp.abilityKind === 'bellyflop' && rp.jumping) ? 0.5 : 1;
      rp.abilityAnimT = Math.min(rcap, (rp.abilityAnimT ?? 1) + dt * 2.5);
      // party marker — a small green pip above grouped members
      if (hud.partyIds.has(rp.data.id)) {
        if (!rp.partyMarker) {
          rp.partyMarker = new THREE.Mesh(_partyMarkerGeo, _partyMarkerMat); // C9: pooled geo+mat
          rp.partyMarker.rotation.x = Math.PI;
          rp.partyMarker.position.y = 2.05;
          rp.entity.group.add(rp.partyMarker);
        }
        rp.partyMarker.rotation.y += dt * 2;
      } else if (rp.partyMarker) {
        rp.entity.group.remove(rp.partyMarker);
        rp.partyMarker = null;
      }
    }

    // #43: hired sqwarrior companions — same buffered interpolation + squirrel animation as
    // remote players (no jump/ability poses; a companion only walks, idles, and swings).
    for (const cc of store.companions.values()) {
      const buf = cc.buffer;
      if (renderT !== null) trimBuffer(buf, renderT);
      const s = renderT !== null ? sampleBuffer(buf, renderT) : (buf.length ? buf[buf.length - 1] : null);
      if (!s) continue;
      const px = s.x;
      const pz = s.z;
      const py = s.e || 0;
      const prot = s.rot;
      const pmoving = !!s.moving;
      cc.entity.group.position.set(px, py, pz);
      cc.entity.group.rotation.y = prot;
      cc.animT += dt;
      animateSquirrel(cc.entity, { moving: pmoving, attackAnimT: cc.attackAnimT, abilityAnimT: 1, abilityKind: null }, cc.animT);
      cc.attackAnimT = Math.min(1, cc.attackAnimT + dt / attackDur(cc.entity));
    }

    // torch flicker + world ambiance (pond ripples, drifting motes)
    if (store.zoneMeshes) { updateTorchFlicker(store.zoneMeshes, t); updateWorldFx(store.zoneMeshes, t, lights); }

    // portal beacons pulse so entrances/exits read from far away
    tickPortalFx(t, store.me.x, store.me.y + store.me.jumpY, store.me.z);
    if (store.zoneMeshes?.portals) {
      for (const portal of store.zoneMeshes.portals) {
        // (the portal lesson is the DOOR itself: bolted and dim until the chain is done, then lit)
        portal.ring.rotation.z += dt * 1.1;
        portal.ring.scale.setScalar(1 + Math.sin(t * 3 + portal.x) * 0.09);
        // (the light steps back round a squirrel standing in it: it was washing them out)
        const inIt = THREE.MathUtils.smoothstep(Math.hypot(store.me.x - portal.x, store.me.z - portal.z), 0.8, 4);
        portal.beam.material.glow = (0.85 + Math.sin(t * 2.2 + portal.z) * 0.15) * (0.25 + 0.75 * inIt);
        // the sign keeps a readable size whatever the lens is doing: never a billboard in the player's
        // face, never lost across the zone; past forty units it shrinks away with distance again
        const lab = portal.label, far = camera.position.distanceTo(lab.position), near = 13 / PLAY_ZOOM / camera.zoom * 4.6;
        lab.userData.w0 ??= lab.scale.x; lab.userData.h0 ??= lab.scale.y;
        const k = 0.62 * THREE.MathUtils.clamp(far / Math.max(8, near), 0.3, 1.7);
        lab.scale.set(lab.userData.w0 * k, lab.userData.h0 * k, 1);
        lab.position.y = portal.baseY - 1 + Math.sin(t * 1.6) * 0.15;
        keepSignInView(portal, lab);
        lab.visible = !outHud;   // (nor do the doors' names lie across the place's own)
      }
    }

    crowdTags(t);
    // enemies
    for (const en of store.enemies.values()) {
      const g = en.entity.group;
      // death: shrink out, then hide
      if (en.data.dead) {
        if (en.dying > 0) {
          en.dying -= dt;
          strike.dying(en, en.dying); // (more than its whole length: waiting for the blow to be seen)
          if (en.dying <= 0) {
            strike.endFlash(en); strike.gone(en);
            g.visible = false;
            g.scale.setScalar(1);
          }
        }
        continue;
      }
      strike.settle(en);
      // hit feedback: quick squash pulse
      if (en.hitT > 0) {
        en.hitT = Math.max(0, en.hitT - dt * 6);
        const p = Math.sin(Math.min(1, en.hitT) * Math.PI) * 0.22;
        g.scale.set(1 + p, 1 - p * 0.7, 1 + p);
      } else if (g.scale.x !== 1) {
        g.scale.setScalar(1);
      }
      if (en.entity.stationary) { strike.shove(en, dt); continue; } // training dummies squash and rock but never move/bob
      const dx = en.targetX - g.position.x;
      const dz = en.targetZ - g.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.01) {
        const ease = Math.min(1, dt * 10);
        g.position.x += dx * ease;
        g.position.z += dz * ease;
        if (d > 0.08) g.rotation.y = Math.atan2(dx, dz);
      }
      const mark = omens.facing(en, g.position.x, g.position.z); // about to strike: its eyes are on the mark
      if (mark !== null) g.rotation.y = lerpAngle(g.rotation.y, mark, Math.min(1, dt * 9));
      // remote-lerp §2 Phase 2 (enemy-only correction): the walk-cycle rate used to key off
      // `d`, the DISTANCE REMAINING to the network target — a lerp-catchup artifact, not the
      // enemy's actual motion, so a mob that had just snapped far from a stale target animated
      // at full "walk" while barely creeping, and one on a short final approach animated at
      // "idle" mid-stride. Position still chases the network target via the eased lerp above
      // (untouched — enemies keep chase-lerp positioning); only the animation CLOCK now reads
      // the entity's real per-frame world-space displacement instead.
      const movedX = g.position.x - (en.lastX ?? g.position.x);
      const movedZ = g.position.z - (en.lastZ ?? g.position.z);
      en.lastX = g.position.x;
      en.lastZ = g.position.z;
      const instSpeed = dt > 0 ? Math.hypot(movedX, movedZ) / dt : 0;
      // Light EWMA (settles in ~4-5 frames at 60fps) so one odd frame — a network snap, a GC
      // pause — can't spike the animation clock for a tick.
      en.animSpeed = en.animSpeed === undefined ? instSpeed : en.animSpeed + (instSpeed - en.animSpeed) * 0.35;
      const speedT = Math.min(1, en.animSpeed / ENEMY_ANIM_SPEED_REF);
      en.animT += dt * (3 + speedT * 6); // continuous idle(3)–walk(9) span, no binary threshold
      const baseY = (en.deck !== undefined ? resolveHeight(store.dungeon, g.position.x, g.position.z, en.deck) : null)
        ?? entityY(g.position.x, g.position.z);
      if (en.entity.flying) {
        g.position.y = baseY + 1.1 + Math.sin(en.animT * 1.5) * 0.25;
      } else {
        g.position.y = baseY + Math.abs(Math.sin(en.animT)) * (d > 0.1 ? 0.08 : 0.02);
      }
      if (g.visible) tickCreature(en.entity, { speed: speedT, phase: en.animT, hit: en.hitT > 0 ? en.hitT : 0, lunge: strike.lunging(en), wind: omens.rearing(en), near: en.entity.flying && store.me ? THREE.MathUtils.smoothstep(7.5 - Math.hypot(g.position.x - store.me.x, g.position.z - store.me.z), 0, 2.5) : 0 }, dt); // its own legs, wings, eyes (creatures.js)
      strike.shove(en, dt); // knocked back, or lunging at you: laid over the walk, taken off again next frame
    }

    // berry bushes: ripe ones breathe, a picked one rustles, a regrown one swells (actors.js poseBush)
    entities.tickNodes(performance.now());
    // loot bobbing
    for (const l of store.loots.values()) {
      const gem = l.marker.userData.gem;
      gem.position.y = 0.45 + Math.sin(t * 2.5 + l.data.id) * 0.1;
      gem.rotation.y += dt * 1.5;
    }

    // acorn idle bob + spin (#33/HZ-7: shared clock t, cached baseY/phase per acorn,
    // one reused dummy Object3D — zero per-frame allocation, O(acorns) simple math).
    // Acorns are InstancedMesh, so "moving" one means writing its instance matrix.
    for (const entry of store.acornIndex.values()) {
      if (!entry.a.active) continue;
      acornDummy.position.set(entry.a.x, entry.baseY + Math.sin(t * 2 + entry.phase) * 0.06, entry.a.z);
      acornDummy.rotation.y = t * 0.8 + entry.phase;
      acornDummy.scale.setScalar(1);
      acornDummy.updateMatrix();
      entry.mesh.setMatrixAt(entry.i, acornDummy.matrix);
    }
    if (store.acornMeshes.normal) store.acornMeshes.normal.instanceMatrix.needsUpdate = true;
    if (store.acornMeshes.golden) store.acornMeshes.golden.instanceMatrix.needsUpdate = true;

    // npc idle sway — and patrol walkers (#3): interpolate toward the server's latest
    // position and drive the walk cycle from the movement delta, exactly like enemies.
    for (const n of store.npcs.values()) {
      if (n.patrol) {
        const g = n.entity.group;
        const dx = n.targetX - g.position.x;
        const dz = n.targetZ - g.position.z;
        const d = Math.hypot(dx, dz);
        // Always ease toward the latest server spot (settles onto a post even while
        // dwelling); the walk cycle is gated on the authoritative moving flag so it
        // doesn't stutter between snapshots.
        if (d > 0.001) {
          const ease = Math.min(1, dt * 10);
          g.position.x += dx * ease;
          g.position.z += dz * ease;
          if (n.moving && d > 0.05) g.rotation.y = Math.atan2(dx, dz); // face the way it walks
        }
        g.position.y = entityY(g.position.x, g.position.z); // stay on the ground plaza
        n.animT += dt;
        animateSquirrel(n.entity, { moving: n.moving, emoteKind: n.emoteKind, emoteT: n.emoteT }, n.animT);
        if (n.emoteKind) {
          if (n.moving) n.emoteKind = null;
          else {
            n.emoteT = (n.emoteT || 0) + dt;
            if (n.emoteT > (EMOTE_DUR[n.emoteKind] ?? 2)) n.emoteKind = null;
          }
        }
      } else if (n.entity.tail) {
        const g = n.entity.group, me = store.me && store.me.entity ? store.me.entity.group.position : null;
        const dx = me ? me.x - g.position.x : 0, dz = me ? me.z - g.position.z : 0, d = Math.hypot(dx, dz);
        if (d < 30) {
          n.homeYaw ??= g.rotation.y;
          const want = me && d > 0.4 && d < 4.5 && Math.abs(me.y - g.position.y) < 2 ? Math.atan2(dx, dz) : n.homeYaw;
          g.rotation.y += Math.atan2(Math.sin(want - g.rotation.y), Math.cos(want - g.rotation.y)) * Math.min(1, dt * 4);
          n.animT += dt;
          animateSquirrel(n.entity, { moving: false, emoteKind: n.emoteKind, emoteT: n.emoteT }, n.animT);
          if (n.emoteKind && (n.emoteT = (n.emoteT || 0) + dt) > (EMOTE_DUR[n.emoteKind] ?? 2)) n.emoteKind = null;
        }
      }
    }
    if (talk.n < 6 && store.npcs.has(talk.id) && (!talk.n || el('win-npc').style.display !== 'none')) converse(talk, store.npcs.get(talk.id).entity, store.me.entity, dt);
    if (!finale.on && (store.fireTick = (store.fireTick | 0) + 1) % 30 === 0) syncStoryFires(scene, store, state.quests?.chapter);
    tickCrowd(dt, store.me && store.me.entity ? store.me.entity.group.position : null, animateSquirrel, EMOTE_DUR);

    // #41 bonk squash pulses — on group.scale, which nothing else writes (the jump
    // squash lives on entity.body.scale), so the pulse composes with all other anim.
    for (let i = store.bonkPulses.length - 1; i >= 0; i--) {
      const b = store.bonkPulses[i];
      b.t -= dt * 5;
      if (b.t <= 0) { b.group.scale.setScalar(1); store.bonkPulses.splice(i, 1); continue; }
      const p = Math.sin(Math.min(1, b.t) * Math.PI) * 0.25;
      b.group.scale.set(1 + p, 1 - p * 0.7, 1 + p);
    }

    omens.tick(dt, store.me, store.enemies.values(), (k) => { if (!reducedMotion()) store.camShake = Math.max(store.camShake, k); });
    strike.tick(dt);
    if (store.joined && !document.hidden) fireSound(now);
    // effects
    for (let i = store.effects.length - 1; i >= 0; i--) {
      const fx = store.effects[i];
      fx.life -= dt;
      if (fx.kind === 'dmg') {
        // it bursts out big, snaps to size, and drifts off to one side as it goes
        const age = (fx.age = (fx.age || 0) + dt); fx.w0 ??= fx.sprite.scale.x; fx.h0 ??= fx.sprite.scale.y;
        const k = 1 + 0.75 * Math.exp(-age * 16) - 0.25 * Math.exp(-age * 40);
        fx.sprite.scale.set(fx.w0 * k, fx.h0 * k, 1);
        fx.sprite.position.y += fx.vy * dt * (0.35 + 1.5 * Math.exp(-age * 6));
        if (fx.sx) { const e = dt * Math.exp(-age * 4); fx.sprite.position.x += fx.sx * e; fx.sprite.position.z += fx.sz * e; }
        fx.sprite.material.opacity = Math.min(1, fx.life * 2.5);
      } else if (fx.kind === 'spark') {
        const f = 1 - fx.life / fx.total;
        fx.sprite.position.x += fx.dx * dt;
        fx.sprite.position.z += fx.dz * dt;
        fx.sprite.position.y += dt * 0.6;
        fx.sprite.rotation.y += dt * 6;
        fx.sprite.scale.setScalar(0.4 + f * 1.3);
        fx.sprite.material.opacity = Math.max(0, 1 - f);
      } else if (fx.kind === 'dust') {
        // MOTION BUILD landing puff: skims out along the ground, slows, swells and thins away
        const f = 1 - fx.life / fx.total;
        const drag = 1 - Math.min(1, dt * 5);
        fx.dx *= drag; fx.dz *= drag;
        fx.sprite.position.x += fx.dx * dt;
        fx.sprite.position.z += fx.dz * dt;
        fx.sprite.position.y += dt * 0.25;
        fx.sprite.scale.setScalar(0.6 + f * 1.6);
        fx.sprite.material.opacity = 0.55 * (1 - f) * (1 - f);
      } else if (fx.kind === 'ping') {
        // W-E2 click ping: expand a little and fade right out — a blink, not a flare.
        const f = 1 - fx.life / fx.total;
        fx.sprite.scale.setScalar(0.7 + f * 1.5);
        fx.sprite.material.opacity = 0.5 * (1 - f);
      } else if (fx.kind === 'crownleaf') {
        // TOP SQWIRL handoff: the old holder's badge coming apart. Lift, then gravity; the
        // sideways drift decays so the leaves settle rather than shooting off; a tumble on two
        // axes so no flake presents the same face twice; and the opacity holds FULL for the first
        // third of the life, so the burst reads as leaves before it reads as a fade.
        const f = 1 - fx.life / fx.total;
        fx.dy -= dt * 2.4;
        fx.sprite.position.x += fx.dx * dt;
        fx.sprite.position.y += fx.dy * dt;
        fx.sprite.position.z += fx.dz * dt;
        fx.dx *= 1 - Math.min(1, dt * 1.4);
        fx.dz *= 1 - Math.min(1, dt * 1.4);
        fx.sprite.rotation.x += fx.spin * dt;
        fx.sprite.rotation.z += fx.spin * 0.7 * dt;
        fx.sprite.material.opacity = f < 0.34 ? 1 : Math.max(0, 1 - (f - 0.34) / 0.66);
      } else if (fx.kind === 'shadow') {
        // W10-B/E8 shadow-pass: glide the dark blob along its bearing and fade it in-then-out
        // (a raised-cosine bell) so it darkens the ground as it sweeps past, then lifts. No gameplay.
        fx.sprite.position.x += fx.dx * dt;
        fx.sprite.position.z += fx.dz * dt;
        const f = 1 - fx.life / fx.total; // 0→1 over its life
        fx.sprite.material.opacity = 0.46 * Math.sin(Math.PI * Math.min(1, Math.max(0, f)));
      }
      if (fx.life <= 0) {
        scene.remove(fx.sprite);
        if (fx.extra) scene.remove(fx.extra);
        if (fx.sprite.material.map) fx.sprite.material.map.dispose();
        fx.sprite.material.dispose();
        fx.sprite.geometry?.dispose(); // spark/tele are real meshes — free their geometry too
        if (fx.extra) { fx.extra.material?.dispose(); fx.extra.geometry?.dispose(); }
        store.effects.splice(i, 1);
      }
    }

    // in-flight ranged projectiles (slight arc, fixed flight time)
    for (let i = store.projectiles.length - 1; i >= 0; i--) {
      const pr = store.projectiles[i];
      pr.t += dt;
      const f = Math.min(1, pr.t / pr.dur);
      pr.mesh.position.set(
        pr.x0 + (pr.x1 - pr.x0) * f,
        pr.y0 + (pr.y1 - pr.y0) * f + Math.sin(f * Math.PI) * 0.35,
        pr.z0 + (pr.z1 - pr.z0) * f,
      );
      if (pr.spin) { pr.mesh.rotation.x = pr.t * pr.spin; pr.mesh.rotation.z = pr.t * pr.spin * 0.6; }
      if (f >= 1) {
        scene.remove(pr.mesh);
        pr.mesh.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
        store.projectiles.splice(i, 1);
      }
    }

    // boomerangs: radius out-and-back (sin) while the angle sweeps a forward arc,
    // spinning fast — so it carves around the front and returns to the thrower
    for (let i = store.boomerangs.length - 1; i >= 0; i--) {
      const b = store.boomerangs[i];
      b.t += dt;
      const f = Math.min(1, b.t / b.dur);
      const r = b.range * Math.sin(f * Math.PI);
      const a = b.rot + (f - 0.5) * Math.PI * 1.16; // ~210° sweep — covers the forward hit cone
      b.mesh.position.set(b.px + Math.sin(a) * r, b.py + Math.sin(f * Math.PI) * 0.25, b.pz + Math.cos(a) * r);
      b.mesh.rotation.y = b.t * 24;
      if (f >= 1) {
        scene.remove(b.mesh);
        b.mesh.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
        store.boomerangs.splice(i, 1);
      }
    }

    // WP-3A: refresh the tracked quest's objective dots ~2x/sec (HZ-1) — enemies/
    // nodes/NPCs move or die between recomputes, but not fast enough to need
    // per-frame rebuilding; drawMinimap() just reads the cached result each frame.
    questLocatorAccum += dt;
    if (questLocatorAccum > 0.5) {
      questLocatorAccum = 0;
      minimap.recomputeQuestObjectiveTargets();
    }

    minimap.drawMinimap();
    minimap.drawCompass();
    fx.updateSpeechBubbles();
    levelup.tick(dt); // LEVEL UP: one comparison when nobody is levelling
    measureSelfScreen(); // YOUR SQWIRL ON SCREEN: the box the toast stack keeps clear of
    ui.layoutToasts();   // …and the stack itself, re-docked against it (one child check when no toast is up)
    // THE CLIMB PROMPT stands on its face every frame (the camera moves every frame); the near
    // trunk's rim breathes, or holds still under prefers-reduced-motion (climbcue.js cuePulse).
    // fix/climbing: and at a LIP (the top, or a branch over your own tile) the prompt names the move
    // that takes you over, jump, standing on the platform you will land on (climbcue.js setClimbLip).
    setClimbLip(store.me.climbing && !editor.active ? lipOfMe(store.me, store.dungeon, store.currentZoneId) : null);
    tickClimbCue(camera, renderer.domElement, t,
      !!(editor.active || store.me.dead || store.me.climbing || store.me.gliding || ui.anyWindowOpen()),
      !!(editor.active || store.me.dead || !store.me.climbing || ui.anyWindowOpen()));
    // THE COACH CARD'S DIRECTION ARROW, turned toward the live beat's place in SCREEN terms, so it
    // stays true as the camera swings and goes out once the player is standing on the spot. A ⇢
    // that always pointed east was the old answer to "where", and it was not one.
    {
      const objective = minimap.coachObjective();
      const dx = objective ? objective.x - store.me.x : 0;
      const dz = objective ? objective.z - store.me.z : 0;
      const b = camBasis();
      // Foreshortened by sin(pitch), exactly as the leaf compass is (leafcompass.js projectAngle): the
      // camera looks down, so ground depth is squashed on screen and a plan angle is up to 12° off.
      coach.aimArrow(!objective || Math.hypot(dx, dz) < TILE ? null
        : Math.atan2(dx * b.r.x + dz * b.r.z, (dx * b.f.x + dz * b.f.z) * Math.sin(effectiveCamPitch())) * 180 / Math.PI);
    }
  } else {
    hideClimbCue(); // not in-world: never strand the prompt over the title screen
    store.meScreen = null; // …and no squirrel for the toast stack to keep clear of
    if (vista.on && store.dungeon) vista.stop();
    if (vista.on) {
      vista.tick(now);
      tickPortalFx(t, 0, -1e6, 0);
      lights.dir.position.set(vista.view.x + 18, vista.view.y + 30, vista.view.z + 12);
      lights.dir.target.position.set(vista.view.x, vista.view.y, vista.view.z);
      setAir(scene, vista.view.r);
      LOOK_UNIFORMS.uLook.value.x = t; LOOK_UNIFORMS.uLook.value.y = 0; // (0: the squirrel in the creator shares these uniforms, and stands close to its own lens)
    }
    if (aimHalo.visible) aimHalo.visible = false; // not in-world (logged out / loading) — never leave the halo stranded
    if (lockRing.visible) lockRing.visible = false; // X-6: same for the lock reticle
    if (questBeacon.visible) questBeacon.visible = false; // WP-3B: same — never strand the waypoint beacon
    if (shieldRing.visible) shieldRing.visible = false; // WP-5D: same for the block flash
  }

  // SH1: while a zone's shaders are still being warmed the screen is under the opaque
  // arrival fade, so there is nothing to show — and drawing would race the warm-up,
  // forcing the very program joins warmScene() is busy paying for back into this frame.
  // Skipping the draw is what keeps the entry cost out of rAF entirely.
  if (!warming) { finish.render(scene, camera); finish.watch(dt); }
}

// SQWIRL BODY — WHAT A SQWIRL LOOKS AT. face.js turns the head (the eyes leading) toward the most
// interesting thing near a sqwirl and cannot see the world itself, so this answers for it, for
// every sqwirl on screen (the local player, remotes, companions and NPCs alike, all computed
// here from the snapshot state already on this client). It returns a LIVE position (another
// entity's group.position), which face.js tracks every frame and re-asks for ~4 times a second.
// Ranked by distance, minus a bonus for what matters more: an enemy that has locked onto THIS
// sqwirl first (net.js stamps the 'aggro' event), then enemies, then the local player (so an NPC
// you walk up to turns to you), other sqwirls, and loot on the ground.
const LOOK_BONUS = { aggro: 6, enemy: 1.2, me: 1, loot: 0.4 };
function lookTargetFor(entity) {
  const at = entity.group && entity.group.position;
  if (!at) return null;
  let best = null, bestScore = Infinity;
  const consider = (pos, range, bonus = 0) => {
    if (!pos) return;
    const d = Math.hypot(pos.x - at.x, pos.z - at.z);
    if (d > range || d < 0.35 || Math.abs(pos.y - at.y) > 4) return;
    if (d - bonus < bestScore) { bestScore = d - bonus; best = pos; }
  };
  const aggro = entity._faceEv && entity._faceEv.aggro;
  const lockedOn = aggro && frameSec - aggro.at < 6 ? aggro.data : null;
  for (const en of store.enemies.values()) {
    if (!en.entity || !en.entity.group.visible) continue;
    consider(en.entity.group.position, 7, en.entity.group === lockedOn ? LOOK_BONUS.aggro : LOOK_BONUS.enemy);
  }
  const me = store.me && store.me.entity;
  if (me && me !== entity && me.group.visible) consider(me.group.position, 4.5, LOOK_BONUS.me);
  for (const rp of store.remotePlayers.values()) if (rp.entity !== entity && rp.entity.group.visible) consider(rp.entity.group.position, 4);
  for (const n of store.npcs.values()) if (n.entity !== entity) consider(n.entity.group.position, 4);
  for (const c of store.companions.values()) if (c.entity !== entity) consider(c.entity.group.position, 3.5);
  for (const l of store.loots.values()) consider(l.marker.position, 3.5, LOOK_BONUS.loot);
  return best;
}
setLookProvider(lookTargetFor);

// THE GLIDE BANK, from the entity's own yaw rate. A glide that only ever rolled on a sine wave
// reads as a model being waggled; a glide that rolls INTO its turns reads as flown. The steering
// input itself is local-only (keys and the stick), so deriving the bank from the yaw the renderer
// has already been handed is what lets the local player and every remote glider use one code path
// and no new wire field. Eased, so a snapshot's stepped rot does not strobe the wings.
// MOTION BUILD: PER SECOND, not per frame. The bank used to ease toward a per-FRAME yaw delta by a
// per-frame fraction, so the same steering banked 7.6 degrees at 30 fps, 3.8 at 60 and 1.6 at 144,
// and at 60 it was the size of the idle sway: invisible (audit 3.8). It now reads the heading's
// turn RATE in rad/s (motion.js observe, off the same group yaw, still no wire field) and eases on
// a half-life, so full steering (GLIDE_YAW_RATE 2.2 rad/s) banks 0.42 rad, 24 degrees, at any
// frame rate.
const GLIDE_BANK_PER_RAD = 0.19;     // bank (rad) per rad/s of turn
const GLIDE_BANK_MAX = 0.45;         // rad
const GLIDE_BANK_HALFLIFE = 0.12;    // s
function glideBankOf(entity, m) {
  if (m.key !== 'glide') m.glideBank = 0;
  // INTO the turn: a positive turn rate swings the nose toward the body's +X, and a positive roll at
  // the glide pitch LIFTS +X, so the bank is the negative (measured: the shipped sign banked out of
  // every turn, which nobody could see at 3 degrees).
  const want = Math.max(-GLIDE_BANK_MAX, Math.min(GLIDE_BANK_MAX, -m.yawRate * GLIDE_BANK_PER_RAD));
  m.glideBank = damp(m.glideBank || 0, want, GLIDE_BANK_HALFLIFE, m.dt);
  return m.glideBank;
}

// THE CLIMB CYCLE'S CLOCK. A climb animation driven by wall-clock time is the "totally trash"
// the owner reported: it plays at full speed while a squirrel hangs motionless on the bark and at
// the same speed whether it is inching or hauling. This advances the phase by the DISTANCE the
// body actually travelled up or down the wall since the last frame, so the cycle IS the climb:
// stopped is stopped, and a slide down runs the cycle backwards.
//
// Per-ENTITY state (every remote climber has its own), stamped on the entity beside the rig the way
// the lie-down curl's ease already is. `group.position.y` is the value the caller has just written
// for this frame, which for the local player is the predicted slide and for a remote is the
// interpolated snapshot height — the same signal either way, and neither needs a wire field.
const CLIMB_CYCLE_PER_UNIT = 4.2; // radians of cycle per world unit climbed (~2.1 strides/sec at CLIMB_SPEED 3.2)
const CLIMB_STEP_MAX = 0.4;       // the biggest per-frame rise the cycle will believe (see below)
function climbCyclePhase(entity) {
  const { x, y, z } = entity.group.position;
  const last = entity.climbLastY, lx = entity.climbLastX, lz = entity.climbLastZ;
  entity.climbLastY = y; entity.climbLastX = x; entity.climbLastZ = z;
  if (last === undefined || lx === undefined) return (entity.climbPhase = entity.climbPhase || 0);
  const dy = y - last, dxz = Math.hypot(x - lx, z - lz);
  const step = Math.hypot(dy, dxz), far = step > CLIMB_STEP_MAX;
  entity.climbMove = far ? null : { x: x - lx, y: dy, z: z - lz };
  const ds = Math.min(CLIMB_STEP_MAX, step);
  return (entity.climbPhase = (entity.climbPhase || 0) + (entity.climbBack ? -ds : ds) * CLIMB_CYCLE_PER_UNIT);
}

const onBough = (x, z, y) => y > 1.5 && !!store.dungeon && !!limbAt(store.dungeon, x, z, y);
function animateSquirrel(entity, st, t) {
  const m = observe(entity, frameSec);
  m.tuckWant = 0; m.streamWant = 0; m.tuckOut = undefined;   // THE TAIL'S SHAPES: the stop on all fours asks for the S, the gallop for the stream (below)
  const fu = m.flipU = flipU(st, m);
  fourStop(m, st);                                           // THE STOP ON ALL FOURS (motion.js): before the pose chain, whose stow and idle branch read it
  const key = poseSquirrel(entity, st, t, m);
  const wl = weaponLayer(entity, st, m, key);                // THE WEAPONS BUILD: the held weapon's carry, swing or guard (weaponpose.js)
  applyTailShape(entity, tuckStep(m, m.tuckWant, m.dt, m.tuckOut), streamStep(m, m.streamWant, m.dt));
  const air = !!(st.jumping || st.leaping || st.gliding) && !st.climbing;
  settlePose(entity, m, key, m.fourCut === m.t ? FOUR_STOP.cut : blendTime(m.key, key), {   // (a stop on all fours that something ended: out of it at once)
    air, grounded: !air && !st.climbing, climbing: !!st.climbing,
    vy: st.jumping ? (st.jumpVel || 0) : st.gliding ? -1.4 : 0, glideOnly: !!st.gliding && !st.jumping && !st.leaping,
    ownLanding: key === 'ability:bellyflop',                 // the flop plays its own impact
    follow: followTrunk,                                     // re-seat neck/shoulders/hips/tail on this frame's trunk BEFORE contact measures the rig
    fore: m.land ? m.land.k : 0,                             // a forepaws-first landing plays its own dip and brace (LEAP-GLIDE)
    plant: m.landPlant || 0,                                 // ...and stands exactly on its forepaws, then its hind feet (a glide: on all four)
    snap: key === 'four' && !!(m.four && m.four.from),       // the stop on all fours settles its body and forelimbs SOLVED from the gallop's last frame (standPose)
  });
  // THE LANDING BRACE reaches the forepaws too once the body lane's paws exist: spread on impact,
  // easing out with the brace. setPawPose is that lane's (face.js, also hung on the entity); it is a
  // per-frame request, so it is asked for only while the brace lasts. Without the lane, a no-op.
  if (m.sp && m.sp.brace > 0.01) {
    const pp = typeof setPawPose === 'function' ? (sd) => setPawPose(entity, sd, 'spread', m.sp.brace)
      : entity.setPawPose ? (sd) => entity.setPawPose(sd, 'spread', m.sp.brace) : null;
    if (pp) { pp(1); pp(-1); }
  }
  // THE WEAPONS BUILD: what hangs off the settled rig (the flail head, the string and band, the smear, the impact)
  if (entity.weaponMesh) weaponFx(entity, { ...wl, dt: m.dt, t: frameSec }, motionHooks);
  // LEAP-GLIDE: the gliding membrane rides the settled limbs (it opens and folds on its own ease, and
  // is invisible, zero draw calls, whenever it is furled).
  updatePatagium(entity, frameSec, m.speed);
  // SQWIRL BODY: the one face call, LAST, so it sees the pose, the settle and the paw brace.
  // (CHARM wraps it: the cartoon timing over the settled body, then over the face. charm.js)
  charmBody(entity, st, key, m);
  guardTailFloor(entity, m);
  turnFlip(entity, fu, st.flipWay);                               // the somersault, over the finished pose: nothing under it has to know the body is upside down
  updateFace(entity, st, t, frameSec);
  charmFace(entity);
}

// THE WEAPONS BUILD (weaponpose.js): over the pose chain, the held weapon's own carry (idle and walking),
// its swing (an attack in the idle or the walk; attackAnimT runs 0..1 over the family's own swing, main.js
// advancing it by dt / attackDur) and its guard. Every other branch keeps the weapon on its mount (the
// motion layer blends between). With a blade, a swing within COMBO_MS of the last one comes back as the
// BACKHAND, and the one after that is the bite finisher (abilityKind 'bite': main.js locally, net.js for
// another player), so the count runs 1 forehand, 2 backhand, 3 bite. Returns what weaponFx needs.
function weaponLayer(entity, st, m, key) {
  const fam = weaponFamily(entity);
  const a = st.attackAnimT;
  // THE SWIPE (strike.js): painted as the blow comes through, for every squirrel on screen
  const biting = st.abilityKind === 'bite' && st.abilityAnimT < 1, bu = biting ? st.abilityAnimT : 1;
  if (motionHooks.swipe && biting && bu >= 0.12 && !(m.biteLast >= 0.12)) motionHooks.swipe(entity, 'bite', { tint: 0xff9a3c });
  m.biteLast = biting ? bu : 0;
  if (a !== undefined && a < 1 && !biting && fam !== 'bow' && fam !== 'sling' && fam !== 'launcher') {
    const at = fam ? Math.max(0.05, CLOCK[fam].hit - 0.1) : 0.2;
    if (motionHooks.swipe && a >= at && !((m.swipeLast ?? 0) >= at)) motionHooks.swipe(entity, fam || 'paw', { back: fam === 'blade' && (m.atkN || 0) % 3 === 2 });
  }
  m.swipeLast = a !== undefined && a < 1 ? a : 0;
  if (!fam) return { fam: null, phase: null, u: 0, back: false };
  if (a !== undefined && a < (m.atkLast ?? 1) - 1e-6) {    // a new swing: the clock restarted
    const near = m.t - (m.atkAt ?? -99) < COMBO_MS / 1000;
    m.atkN = near ? (m.atkN || 0) + 1 : 1; m.atkAt = m.t;
  }
  m.atkLast = a;
  const attacking = a !== undefined && a < 1 && (key === 'idle' || key === 'move');
  const phase = key === 'block' ? 'guard' : attacking ? 'attack' : key === 'idle' ? 'rest' : key === 'move' ? 'walk' : null;
  const back = fam === 'blade' && (m.atkN || 0) % 3 === 2;
  const lean0 = entity.body.rotation.x;
  if (phase) poseWeapon(entity, phase, { u: a ?? 1, gait: (((m.gait || 0) % 1) + 1) % 1, back });
  else if (key === 'jump') carryOut(entity);
  if (attacking) keepFeet(entity, entity.body.rotation.x - lean0);
  return { fam, phase, u: a ?? 1, back };
}

// How long a change of branch takes to settle (the inertialization half-life, seconds). Short where
// the player caused it and must see it at once (an ability, the charge crouch, the launch pop), a
// touch longer where the body is being carried between two held shapes (wings opening, latching the
// bark, a nap). A half-life is not a delay: the new pose is the target from the first frame.
function blendTime(from, to) {
  if (to.startsWith('ability:')) return 0.035;
  if (to === 'charge') return 0.03;
  if (to === 'jump' && from === 'charge') return 0.03;
  if (to === 'leap') return 0.045;
  if (to === 'glide' || from === 'glide') return 0.09;
  if (to === 'climb') return 0.07;
  if (from === 'climb') return 0.1;
  if (to === 'block') return 0.04;
  if (to.startsWith('emote:') || from.startsWith('emote:')) return 0.12;
  if (from === 'leap') return LEAP_LAND_BLEND_MS / 1000 * 0.3;   // ~96% settled by LEAP_LAND_BLEND_MS
  if (from === 'jump') return 0.06;
  // THE STOP ON ALL FOURS (the animation lane): the gallop comes to a stand on its four, and sits up out of it
  if (to === 'four') return 0.1;
  if (from === 'four') return to === 'idle' ? 0.14 : 0.07;
  if ((from === 'idle' && to === 'move') || (from === 'move' && to === 'idle')) return 0.1;
  // THE GALLOP LANE: down onto all fours (Shift) and back up again, and a stop out of the gallop
  if ((from === 'move' || from === 'idle') && to === 'gallop') return 0.1;
  if (from === 'gallop' && to === 'move') return 0.08;
  if (from === 'gallop' && to === 'idle') return 0.12;
  return 0.08;
}

// THE GAIT CLOCK: advance this squirrel's stride phase by the ground it covered this frame
// (motion.js observe measures it off the group, so a remote's interpolated path drives its own
// feet), over the stride length for its speed. A squirrel pushing into a wall still treads, at a
// slow cadence, rather than freezing mid-stride.
function advanceGait(m, st) {
  const d = Math.max(m.hdist || 0, st.moving ? m.dt * 2.5 : 0);
  // ON A STAIR THE STRIDE IS THE LEAP: off the hind feet as it leaves, onto the forepaws as it lands.
  const hop = st.stair && st.stair.u >= 0 && m.galloping ? st.stair : null;
  if (hop) {
    if (m.hopN !== hop.n) { m.hopN = hop.n; m.hop0 = m.gait || 0; m.hop1 = Math.ceil(m.hop0 - 0.25) + GALLOP_LAND_PHASE; if (m.hop1 - m.hop0 < 0.3) m.hop1 += 1; }
    m.gait = m.hop0 + (m.hop1 - m.hop0) * (1 - (1 - hop.u) ** 1.5);
    return m.gait;
  }
  m.gait = (m.gait || 0) + d / strideLength(m.gaitSpeed ?? m.speed, m.galloping ? 1 : 0);
  return m.gait;
}

// A forepaw's sole target ([height, z along the heading] in the body origin's frame), onto the ground and back:
// the stop on all fours keeps a planted paw where it stood while the body comes to rest over it.
function solesOnGround(entity, soles) {
  const g = entity.group.position, yaw = entity.group.rotation.y, s = Math.sin(yaw), c = Math.cos(yaw);
  const at = (q) => (q ? [q[0], g.x + s * q[1], g.z + c * q[1]] : null);
  return { r: at(soles && soles.r), l: at(soles && soles.l) };
}
function solesInBody(entity, w) {
  const g = entity.group.position, yaw = entity.group.rotation.y, s = Math.sin(yaw), c = Math.cos(yaw);
  const back = (q) => (q ? [q[0], (q[1] - g.x) * s + (q[2] - g.z) * c] : null);
  return { r: back(w && w.r), l: back(w && w.l) };
}

// Write one of armpose.js's whole-body poses (crouchPose, jumpPose, ...) onto the rig.
function applyBodyPose(entity, squash, p) {
  entity.body.rotation.set(p.rx, 0, p.rz || 0);
  entity.body.position.set(0, p.y, p.z);
  applyBank(entity, p.bank); // the gait's lean into a turn, about the ground under it (armpose.js floorAt)
  squash.scale.set(p.sq[0], p.sq[1], p.sq[2]);
  entity.tail.rotation.set(p.tail.x, 0, p.tail.z);
  if (entity.armL) applyArms(entity, p.arms);
  applyLegs(entity, p.legs);
}

// THE FLIP's clock: 0 at the tap, 1 when the turn is done (and for anybody not turning). A landing half way round
// finishes the turn at three times the pace, so nobody lands on their head and stays there.
function flipU(st, m) {
  if (!st.flipAt || m.flipDone === st.flipAt) return 1;
  if (m.flipAt !== st.flipAt) { m.flipAt = st.flipAt; m.flipT0 = m.t; m.flipLand = -1; }
  const s = (m.t - m.flipT0) / FLIP_S;
  if (!st.jumping && !st.leaping && m.flipLand < 0) m.flipLand = s;
  const u = m.flipLand < 0 ? s : m.flipLand + (s - m.flipLand) * 3;
  if (u >= 1 || u < 0) { m.flipDone = st.flipAt; return 1; }
  return u;
}
// The turn: the whole figure about its own middle. (Last thing: the pose chain and the blend never see it.)
const FLIP_AXIS = { x: 1, y: 0, z: 0 };
function turnFlip(entity, u, way) {
  if (u >= 1) return;
  const b = entity.body, a = flipTurn(u) * Math.PI * 2 * (way || 1), y = b.position.y - FLIPKEY.mid, z = b.position.z;
  b.position.y = FLIPKEY.mid + y * Math.cos(a) - z * Math.sin(a); b.position.z = y * Math.sin(a) + z * Math.cos(a);
  b.rotateOnWorldAxis(FLIP_AXIS, a);
}

function poseSquirrel(entity, st, t, m) {
  // Every channel back to rest first (motion.js resetPose): body, tail and all four limbs. A pose
  // that does not touch a part leaves it at rest, and nothing a previous frame's branch (or the
  // blend) wrote can leak into this one. X-8/X-15: the tail pivot is per-BODY (a chonky rump grows
  // back over a fixed root), stamped on the entity by createSquirrel; TAIL_REST stands in for a rig
  // without it. The ARM RIG and HIND LEG RIG resets (rotation 0: the tuck, feet planted) are the
  // same reset, guarded the same way for prop/sign NPCs built without limbs.
  const tailPivot = entity.tailRest || TAIL_REST;
  resetPose(entity, tailPivot);
  if (entity.tail && entity.tailRest) entity.tail.position.z = tailRestZ(entity);   // (further back with a weapon strapped in front of it)
  if (entity.tail) entity.tail.userData.slim = 0; // the broad plume, unless a pose below wraps it round the head
  // X-8: advance the lie-down curl toward/away from the ball every frame, for every squirrel, so
  // the ease runs even on the frames a higher-priority branch owns the pose. `lying` is the two
  // persistent lie-down emotes; the eased factor is applied by the lie-down branch (ramping in)
  // and by the idle/walk tail block at the very bottom (decaying out).
  const restCurl = stepCurlEase(entity, st.emoteKind === 'sleep' || st.emoteKind === 'curlnap', frameSec);
  // LEAP-GLIDE LANE: what kind of landing, if one is under way (motion.js touchdownOf): the grounded
  // branches below layer the forepaws-first sequence over their pose by its weight.
  const land = (m.land = touchdownOf(m, st, landingForeK, hindDelay));
  const armL = entity.armL, armR = entity.armR;
  // SQUASH AND STRETCH goes on the trunk when the rig has one (Lane 1's split: then the head, arms
  // and legs no longer inherit it as shear, audit 2.6 and 4.4), on the whole body otherwise.
  const squash = squashNode(entity);
  // THE GALLOP stows a held weapon on the back-strap (both forepaws are on the ground: grip.js's
  // own rule for the climb), keeps it there through a jump or leap out of the gallop, and draws it
  // again for a swing, an ability, a guard or a charge, and when the squirrel stops or stands up into
  // the scamper (m.galloping is the move branch's, from last frame).
  const acting = (st.attackAnimT !== undefined && st.attackAnimT < 1) || (st.abilityAnimT !== undefined && st.abilityAnimT < 1 && st.abilityKind) || st.blocking;
  // (...and keeps it there through the stop on all fours, both forepaws still on the ground, drawing it as it sits up)
  setWeaponStowed(entity, isStowed(st) || (!!m.galloping && (st.moving || st.jumping || st.leaping) && !acting) || (!!m.four && !acting));
  // WP-5C: ability poses (spin / flop / bite) override everything while playing. Only the
  // local player carries abilityAnimT/abilityKind (remotes lack the fields → skipped), and
  // this runs BEFORE the jump pose so a mid-air belly-flop reads as a flop, not a jump.
  if (st.abilityAnimT !== undefined && st.abilityAnimT < 1 && st.abilityKind) {
    const a = st.abilityAnimT;
    const s = Math.sin(a * Math.PI); // 0 → 1 → 0 ease across the pose
    entity.body.position.set(0, 0, 0);
    entity.body.rotation.set(0, 0, 0);
    if (st.abilityKind === 'tailsweep') {
      entity.body.rotation.y = a * Math.PI * 2;                     // a full whipping spin (tail + gear ride the body)
      entity.body.position.y = -0.06 * s;                          // crouch into it
      squash.scale.set(1 + 0.12 * s, 1 - 0.14 * s, 1 + 0.12 * s);
      // W6-A: whip the bushy tail OUT and DOWN to body height and stretch it far along its
      // length (local +Y), so it reads as sweeping THROUGH the enemies around the squirrel
      // rather than curling up harmlessly. Snaps back via the tail.scale reset above.
      entity.tail.rotation.set(-0.8 * s, 0, 0.5 * s);   // MOTION BUILD: -1.2 dug the stretched tail 0.34 u into the floor
      entity.tail.scale.set(1 + 0.6 * s, 1 + 1.1 * s, 1 + 0.6 * s);
    } else if (st.abilityKind === 'bellyflop') {
      const FLOP = 1.38, FY = 0.2, FZ = -0.3;
      // THE LIMBS SPLAY like the glide's wings (the "arms out" this pose always promised). Before the
      // body lane's trunk split the body squash shrank the arms into the pancake; with it they keep
      // their length and must be posed out of the floor, which is what a flop looks like anyway.
      const splay = (w) => {
        // the glide's old spread (armpose.js FLOP_SPLAY, frozen when the glide moved on to the X) lays
        // the limb in the body's own plane, level at the glide's cruise pitch (GLIDE.pitch); at the
        // flop's 1.38 that plane is tilted, so the shoulder takes up the difference
        const tilt = GLIDE.pitch - FLOP, A = FLOP_SPLAY.arm, L = FLOP_SPLAY.leg;
        if (armL) applyArms(entity, { r: { x: (A.x + tilt) * w, z: A.z * w, e: A.e * w }, l: { x: (A.x + tilt) * w, z: -A.z * w, e: A.e * w } });
        applyLegs(entity, { r: { x: L.x * w, y: L.y * w, z: L.z * w }, l: { x: L.x * w, y: -L.y * w, z: -L.z * w } });
        setHeadAim(entity, 0.25, w);   // chin up: it looks where it will land
      };
      if (a <= 0.5) {                                                // dive → flat, held to ground contact
        const flop = Math.min(1, a * 2);
        entity.body.rotation.x = FLOP * flop;
        squash.scale.set(1 + 0.16 * flop, 1 + 0.06 * flop, 1 - 0.24 * flop); // flatten (on the axis that is vertical now); the width is the splayed limbs, as in the glide
        entity.body.position.set(0, FY * flop, FZ * flop);
        entity.tail.rotation.set(-2.55 * flop, 0, 0);                // tail streams straight out behind, flat
        splay(flop);
      } else if (a < 0.7) {                                          // impact: squash hard into the ground
        const sq = Math.sin(((a - 0.5) / 0.2) * Math.PI);           // 0 → 1 → 0
        entity.body.rotation.x = FLOP;
        squash.scale.set(1.16 + 0.14 * sq, 1.06 + 0.06 * sq, 0.76 - 0.2 * sq);
        entity.body.position.set(0, FY - 0.05 * sq, FZ);
        entity.tail.rotation.set(-2.55 + 0.25 * sq, 0, 0);
        splay(1);
      } else {                                                       // rebound: spring back up to upright
        const r = (a - 0.7) / 0.3;                                   // 0 → 1
        const ease = 1 - (1 - r) * (1 - r);                          // easeOut: reach upright early so the bump reads as overshoot
        const ov = Math.sin(r * Math.PI);                            // 0 → 1 → 0 spring envelope
        entity.body.rotation.x = FLOP * (1 - ease);                  // unroll belly-down → feet-down
        entity.body.position.set(0, FY * (1 - ease) + 0.3 * ov, FZ * (1 - ease)); // up off the belly into a small rebound hop
        // from the flat splay back through a stretch overshoot (along the spine, local Y) to 1
        squash.scale.set(1.16 - 0.16 * ease - 0.04 * ov, 1.06 - 0.06 * ease + 0.12 * ov, 0.76 + 0.24 * ease - 0.04 * ov);
        entity.tail.rotation.set(-2.55 * (1 - ease), 0, 0);
        splay(1 - ease);
      }
    } else if (st.abilityKind === 'acorn-throw') {
      // a quick overhand toss — snaps UP/forward on release (distinct from bite's forward-DOWN
      // lunge below) so a thrown acorn doesn't read as a bite. Ammo cost/projectile itself is
      // server-driven (handleAbility decrements p.char.acorns, broadcasts the 'proj' ev the
      // existing ranged-attack fx pipeline already renders).
      // MOTION BUILD: the lean back pivots at the haunches (0.15 up, 0.2 back), where a squirrel
      // rocks back to throw; about the ground point it pushed the rump and tail root into the floor.
      const th = -0.4 * s, py = 0.15, pz = -0.2;
      entity.body.rotation.x = th;
      entity.body.position.set(0, py - py * Math.cos(th) + pz * Math.sin(th), 0.15 * s + pz - py * Math.sin(th) - pz * Math.cos(th));
      entity.tail.rotation.set(0.55 * s, 0, 0); // MOTION BUILD: the lean-back swung a 0.35 tail into the floor (0.09-0.12 u)
    } else { // 'bite' — a sharp forward lunge on the combo finisher
      entity.body.position.z = 0.6 * s;
      entity.body.rotation.x = 0.55 * s; // MOTION BUILD: 0.7 drove the chin and paws into the floor (the body needed a 0.22 u lift)
      entity.body.position.y = 0.06 * s;
      squash.scale.set(1 - 0.08 * s, 1 - 0.08 * s, 1 + 0.22 * s); // stretch into the snap
      entity.tail.rotation.set(-0.3 * s, 0, 0);
    }
    return 'ability:' + st.abilityKind;
  }
  // feat/zip-slide: THE RIDES. On the zip line the squirrel HANGS by its forepaws from the handle,
  // body upright under it, hind legs dangling and swinging a little, tail streaming out behind; on
  // the slide it SITS, leaning back, hind legs out in front, forepaws out to the sides for balance,
  // tail trailing up the chute. Local (store.me.ride) and remote (rp.ride, from the event) alike.
  const rideKind = st.ride ? (typeof st.ride === 'string' ? st.ride : st.ride.kind) : null;
  if (rideKind === 'zip') {
    const sw = Math.sin(t * 3.1) * 0.08;
    entity.body.position.set(0, 0.02, 0);
    entity.body.rotation.set(-0.12 + sw, 0, 0);
    squash.scale.set(0.96, 1.06, 0.96);                      // stretched a touch by its own weight
    if (armL) applyArms(entity, { r: { x: -2.85, z: 0.32, e: 0.15 }, l: { x: -2.85, z: -0.32, e: 0.15 } });
    applyLegs(entity, { r: { x: 0.25 + sw * 2, z: 0.12 }, l: { x: 0.18 - sw * 2, z: -0.12 } });
    entity.tail.rotation.set(-1.15 + sw, 0, Math.sin(t * 7) * 0.06);
    entity.tail.scale.set(1.15, 1, 0.8);
    return 'ride:zip';
  }
  if (rideKind === 'slide') {
    const jig = Math.sin(t * 11) * 0.03;
    entity.body.position.set(0, -0.05, 0);
    entity.body.rotation.set(-0.38 + jig, 0, 0);
    squash.scale.set(1.06, 0.9, 1.04);
    if (armL) applyArms(entity, { r: { x: -0.35, z: 1.0, e: -0.2 }, l: { x: -0.35, z: -1.0, e: -0.2 } });
    applyLegs(entity, { r: { x: -1.25, z: 0.18 }, l: { x: -1.25, z: -0.18 } });
    entity.tail.rotation.set(-0.55 + jig, 0, 0);
    return 'ride:slide';
  }
  // Locomotion P1: climb pose — belly hugged to the trunk, hand-over-hand sway, tail streaming
  // straight DOWN the wall. Takes precedence over jump/block/attack (a latched squirrel is
  // committed to the wall). Local player carries st.climbing; remotes get it off the snapshot.
  if (st.climbing) {
    const stand = st.climbStand;
    if (st.heave >= 0) { m.barkT = undefined; applyHeave(entity, squash, st.heave, m.barkOut); setHeadAim(entity, 0.05, Math.min(1, st.heave * 6, (1 - st.heave) * 6)); return 'heave'; } // over the lip (armpose.js)
    // THE CLIMB CYCLE IS DRIVEN BY THE CLIMB, not the clock: the phase advances with the distance climbed, so a sqwirl
    // that stops hangs still (it only breathes) and a fast one bounds faster.
    if (m.barkT === undefined || m.t - m.barkT > 0.2) { m.barkTurn = 0; m.barkGo = 0; m.barkV = 0; m.barkX = 0; m.barkY = 0; m.barkCrab = 0; }   // a fresh hold: nose up
    m.barkT = m.t;
    const cpWas = entity.climbPhase || 0, cp = climbCyclePhase(entity), dt = Math.max(1e-3, m.dt || 0), mv = st.climbStep || entity.climbMove || { x: 0, y: 0, z: 0 };
    if (Math.floor(cp / Math.PI) !== Math.floor(cpWas / Math.PI) && motionHooks.claw) motionHooks.claw(entity); // paws take hold
    const yaw = entity.group.rotation.y, across = mv.x * Math.cos(yaw) - mv.z * Math.sin(yaw), gone = Math.hypot(across, mv.y);
    m.barkV = damp(m.barkV, Math.min(6, gone / dt), 0.05, dt);
    m.barkGo = damp(m.barkGo, smoothstep(0.35, 1.7, m.barkV), 0.06, dt);
    m.barkX = damp(m.barkX, across / dt, 0.07, dt); m.barkY = damp(m.barkY, mv.y / dt, 0.07, dt);   // (one frame's small correction does not turn it)
    const course = Math.atan2(-m.barkX, Math.abs(m.barkY) < 0.25 * Math.abs(m.barkX) ? 0 : m.barkY);
    // Which way it faces. Round the trunk it keeps its nose a third of the way up (or down, if it was coming down) and its
    // hind feet lower, the way a squirrel spirals: dead level it looked laid on a shelf. A short way down it backs down, nose up (it turns over only with a real descent under it, and swings
    // its hind feet round again before the ground); hanging still for a moment, it does not stay sideways.
    if (gone / dt > 0.6) {
      m.barkRest = 0;
      const nose = m.barkNose = Math.cos(m.barkTurn) > (m.barkNose === false ? 0.2 : -0.3), side = Math.abs(course), want = Math.sign(course || 1) * (side > 1.08 && side < 2.06 ? (nose ? 1.08 : 2.06) : side), low = !stand || nose ? 2.6 : 1.9;
      m.barkWant = Math.cos(want) < -0.3 && stand && stand.lift < low ? 0 : want;
    } else if ((m.barkRest = (m.barkRest || 0) + dt) > 0.22 && Math.abs(Math.sin(m.barkWant ?? 0)) > 0.35) m.barkWant = Math.cos(m.barkTurn) < -0.6 ? Math.PI : 0;
    entity.climbBack = -Math.sin(m.barkTurn) * across + Math.cos(m.barkTurn) * mv.y < -0.3 * gone;   // (climbCyclePhase: going tail first, the bound runs backward)
    m.barkTurn += Math.max(-8.5 * dt, Math.min(8.5 * dt, wrapAngle((m.barkWant ?? 0) - m.barkTurn) * (1 - Math.exp(-dt * 11))));   // (a scramble round, not a flick)
    const off = wrapAngle(course + (entity.climbBack ? Math.PI : 0) - m.barkTurn);
    m.barkCrab = damp(m.barkCrab, Math.max(-0.55, Math.min(0.55, off)) * m.barkGo, 0.07, dt);
    m.barkOut = stand ? stand.gap - 0.45 : 0;   // (how far the bark it is leaving stood out of true: the pull-up starts from there)
    const lift = stand ? Math.max(0, Math.min(1, ((stand.lift || 0) - 0.3) / 0.8)) : 0, room = Math.max(lift * lift * (3 - 2 * lift), Math.max(0, -Math.cos(m.barkTurn)));
    const lie = applyBark(entity, squash, cp / (Math.PI * 2), m.barkGo, { gap: stand ? stand.gap : 0.45, slope: stand ? stand.slope || 0 : 0, heading: m.barkTurn, room, t: frameSec, crab: m.barkCrab });
    setHeadAim(entity, lie.neck + lie.faces - 0.1 * (1 + Math.sin(frameSec * 0.8)) * (1 - m.barkGo), 1, -1.4);
    m.streamWant = 0.55 * room;
    return 'climb';
  }
  if (st.gliding) {
    const gt = frameSec;
    // BANK: into the turn, from the steering (see glideBankOf), plus a slow airfoil sway.
    // THE FLARE (MOTION BUILD): the last metre above the ground, the nose comes UP, the
    // forelimbs sweep forward and the hind feet reach down, and the tail drops as an air brake, so
    // the glide lands on four feet (flying squirrels pitch up before landing and take it on all
    // four limbs: Paskins 2007, audit 3.8). st.airGap is render-only: the local physics step and
    // the remote loop each measure it.
    const flare = smoothstep(1.0, 0.15, st.airGap ?? Infinity);
    // (GLIDER BODY: the bank levels out through the flare, so the four limbs meet the ground together)
    const bank = (Math.sin(gt * 1.7) * 0.04 + glideBankOf(entity, m)) * (1 - 0.9 * flare);
    // LEVEL CRUISE: 1.6 rad is the spine within 2 degrees of level (it used to fly 8.5 degrees
    // nose-down, which read as a dive); the flare lifts the nose about 40 degrees.
    // LEAP-GLIDE LANE: the body's numbers moved to armpose.js GLIDE_BODY (the glide landing starts from
    // the same flare pose); the flare lifts the nose ~29 degrees now, so all four limbs reach the ground
    // together (it lifted 40, which put the hind feet down 0.2 u before the forepaws).
    const GB = GLIDE_BODY;
    entity.body.rotation.set(GLIDE.pitch - (GB.flarePitch - GB.flareLevel * Math.max(0, m.heavy || 0)) * flare, bank, 0);
    // flatter and wider than before (1.12 / 0.88), the body of an animal holding its membrane taut
    // between four spread limbs; still a flatten, not a stretch (under 20% on every axis)
    squash.scale.set(GB.sq[0], GB.sq[1], GB.sq[2]);          // a flatten, not a stretch: the SPREAD is the limbs below
    entity.body.position.set(0, GB.y + (GB.flareY + GB.flareYPerHeavy * (m.heavy || 0)) * flare, GB.z + GB.flareZ * flare); // re-centre: the pitch swings the body forward of the foot pivot (a chonkier body rides a touch higher over its limbs in the flare)
    // THE TAIL IS THE RUDDER: fanned wide and thinned into a blade behind the rump, swinging
    // opposite the roll, with a slow ripple so a long glide is alive; it drops to brake the flare.
    // (LEAP-GLIDE: flatter still, the flying squirrel's dorsoventrally flattened tail.)
    const ripple = Math.sin(gt * 2.3) * 0.05;
    entity.tail.rotation.set(GB.tail + GB.flareTail * flare + ripple, 0, bank * 1.2);
    entity.tail.scale.set(1.5 + ripple, 1.0, 0.62);
    // THE PATAGIUM (patagium.js): out while gliding, behind the one switch; it billows harder as an air
    // brake in the flare. The head comes up to look where the glide is going, and down the flare at
    // where it will land (setHeadAim: the body is level, so a head at rest would look at the ground).
    if (hasGliderMembrane(entity, st)) setPatagium(entity, 1, 1 + 1.6 * flare);
    setHeadAim(entity, 0.3 + 0.25 * flare, 1);
    // HIND LEG RIG — the back half of the membrane, reaching down to land in the flare.
    applyLegs(entity, glideLegs(bank, flare, m.heavy));
    if (armL) {
      // ARM RIG — the wings (armpose.js glideArms): in the body's own plane, differential on the bank
      // like ailerons, a fast membrane flutter and a slow breath, forward for the landing in the flare.
      const flut = Math.sin(gt * 6.1) * 0.04 + Math.sin(gt * 0.9) * 0.03;
      applyArms(entity, glideArms(bank, flut, flare, m.heavy));
    }
    return 'glide';
  }
  // THE GATHER: the hind legs fold and shove as the feet leave the ground (armpose.js crouchPose), inside the first tenth
  // of a second of the jump itself. It was a crouch you had to stand and wait through.
  const gather = st.jumping && !st.gliding ? Math.max(0, 1 - (performance.now() - (st.jumpedAt || st.leapStart || -1e9)) / 110) : 0;
  // LEAP: the stretched mid-leap pose (actors.js applyLeapPose), phase 0 at launch → 1 at the
  // expected touchdown. Ahead of the jump pose because a leap IS a jump with a heading, and the
  // heading is what the pose is for.
  // LEAP-GLIDE LANE: the flight is the push, the long stretch and the REACH (armpose.js leapPose):
  // over the last third of the predicted flight the forelimbs extend forward and down with the paws
  // spreading, the head comes up to look at the landing spot, the hind legs swing forward under the
  // belly and the tail rises. leapPhase holds at 1 past the predicted touchdown (main.js clamps it),
  // so a leap that falls further than predicted holds the reach until it lands.
  // THE FLIP: the ball a somersault is, over whatever this jump was doing (armpose.js flipBall); the turn itself comes last
  const ball = st.jumping ? flipBall(m.flipU ?? 1) : 0;
  if (st.leaping) {
    const lp = applyLeapPose(entity, st.leapPhase || 0, 1);
    if (gather > 0) blendBodyPose(entity, squash, crouchPose(0.7, t), gather);
    if (ball > 0) blendBodyPose(entity, squash, FLIPKEY, ball);
    setHeadAim(entity, lp.head * (1 - ball) + FLIPKEY.head * ball, 1);
    if (lp.spread > 0.01) { setPawPose(entity, 1, 'spread', lp.spread); setPawPose(entity, -1, 'spread', lp.spread); }
    return 'leap';
  }
  // (The 220 ms linear fade of this pose after touchdown is gone, MOTION BUILD: the transition layer
  // now carries the body from the leap into whatever it lands in, over LEAP_LAND_BLEND_MS, with the
  // landing beat on top. The fade also played on every mantle and dismount hop, which stamp the same
  // leapLandedAt: a climber topping out appeared as a nose-down plank on the deck, audit 3.9.)
  // THE JUMP (MOTION BUILD): three keys read off the vertical velocity and blended through the arc
  // (armpose.js jumpPose): the launch STRETCH pitched forward into the jump with the forepaws
  // reaching up and the hind legs extended off the push, the TUCK at the apex, the REACH into the
  // fall with the forepaws out to take the ground first. The shipped pose leaned 27 degrees BACK
  // at launch and was still leaning back at touchdown (audit 3.6). This pose HOLDS the weapon
  // (grip.js isStowed) and test/gripposes.mjs sweeps these same numbers for skull clearance.
  // FALLING WITH NO JUMP FLAG: a remote that let go of its glide in mid-air is still coming down,
  // but the wire has no airborne bit (audit 4.5); motion.js sees its height still dropping and
  // holds it here, on the fall key, until it stops.
  const falling = !st.jumping && m.sp && m.sp.pend;
  if (st.jumping || falling) {
    const jv = st.jumping ? (st.jumpVel || 0) : m.vy;
    const jp = jumpPose(jv);
    applyBodyPose(entity, squash, jp);
    // LEAP-GLIDE LANE, BY THE MOTION: a jump that is coming down while travelling fast across (running
    // off a ledge; a remote's fall) reaches for the ground forepaws first the way a leap does, by
    // how much its horizontal speed dominates its fall (armpose.js landingForeK), so the landing
    // sequence below starts from the pose it lands in. A standing jump travels nowhere: untouched.
    const fk = jp.keys.fall * landingForeK(m.speed, jv);
    if (fk > 0.01) {
      const rp = leapPose(1);
      blendBodyPose(entity, squash, rp, fk);
      setHeadAim(entity, rp.head, fk);
      setPawPose(entity, 1, 'spread', fk); setPawPose(entity, -1, 'spread', fk);
    }
    if (gather > 0) blendBodyPose(entity, squash, crouchPose(0.7, t), gather);
    if (ball > 0) { blendBodyPose(entity, squash, FLIPKEY, ball); setHeadAim(entity, FLIPKEY.head, ball); }
    return 'jump';
  }
  // WP-5D: hold-to-block — hunker low and curl the tail up over the back as a guard.
  if (st.blocking) {
    squash.scale.set(1.1, 0.82, 1.1);
    entity.body.position.set(0, -0.06, 0.05);
    entity.body.rotation.set(0.2, 0, 0);
    const q = Math.sin(t * 2);
    // THE GUARD TAIL, from grip.js. It used to be set(0.85, 0, q * 0.05), which — under this
    // branch's own 0.2 forward body pitch — drove the tail straight through the skull on every
    // tail style at every chonk (the owner's "tail goes through head when guarding"). grip.js's
    // guardTail cants it off the spine instead, so it comes up ACROSS as a buckler and the head
    // stays clear; test/gripposes.mjs measures both the old numbers and these against real geometry.
    const gt = guardTail(q); entity.tail.userData.slim = 1;
    entity.tail.rotation.set(gt.x, gt.y, gt.z);
    if (armL) {
      // ARM WEAPONS: a real GUARD. This branch used to hunker the body and leave both paws hanging
      // at the squirrel's sides — the one pose in the game whose whole point is the arms. The right
      // arm now brings the weapon up ACROSS the chest and the left braces just outside it, both
      // riding the same quiver clock as the tail so the guard breathes as one motion. Measured over
      // all eleven archetypes × chonk 0/5/10, the nearest blade tip sits 0.536 from the head centre
      // against a 0.23 skull. The inboard roll is a READ choice, not a clearance fix — see grip.js.
      // Unarmed squirrels get the pose too: a guard is a guard, and gating it on eq.w would make
      // the far more common bare-pawed block read worse than the armed one.
      applyArms(entity, { r: guardArmR(q), l: guardArmL(q) }); // shoulder x/z and elbow e, from grip.js
    }
    // ARM WEAPONS P2: this pose now REPLICATES. `blocking` is snapshot element 11 and the server
    // also broadcasts a transition-only {ev,k:'block'} so the guard snaps up on other screens at
    // input latency rather than up to a snapshot tick later; the remote call site above forwards
    // rp.blocking into this same branch, so a remote guard is the identical pose, not a copy of it.
    // grip.js's closing section has the full write-up of the event/element pairing.
    return 'block';
  }
  // #18 emotes: purely-social poses. Lower priority than the real-action poses above (ability / jump /
  // block) so a genuine move always reads correctly, and higher than the idle/attack default below so
  // the pose actually shows. Each is a distinct new else-if — kept cleanly separable so the union with
  // the parallel climbing branch's own new pose branch stays trivial. `et` is elapsed seconds.
  if (st.emoteKind) {
    const et = st.emoteT || 0;
    entity.body.position.set(0, 0, 0);
    entity.body.rotation.set(0, 0, 0);
    squash.scale.set(1, 1, 1);
    if (st.emoteKind === 'dance') {
      // bouncy spin-hop: whole body spins while hopping on a fast beat, tail wagging along
      entity.body.rotation.y = et * 6;
      const hop = Math.abs(Math.sin(et * 9));
      entity.body.position.y = hop * 0.32;
      squash.scale.set(1 + hop * 0.08, 1 - hop * 0.12, 1 + hop * 0.08);
      entity.tail.rotation.set(Math.sin(et * 12) * 0.5 - 0.2, 0, Math.sin(et * 9) * 0.3);
    } else if (st.emoteKind === 'wave') {
      // ARM RIG: a real raised, waving paw now — the right arm lifts high and swings side to side
      // (a friendly "hello"). The body keeps only a gentle up-lean/settle (the old whole-body rock
      // is dialled WAY back now that the limb sells it); tail perks up behind.
      const w = Math.sin(et * 10);
      entity.body.rotation.z = 0.06;
      entity.body.rotation.x = -0.1;
      entity.body.position.y = 0.04;
      entity.tail.rotation.set(-0.3, 0, w * 0.15);
      if (armL) { armR.rotation.set(-1.75, 0, 1.25 + w * 0.32); setElbows(entity, 0.5, 0); } // up AND out to the side, waving on the roll axis; elbow opened so the paw clears the ear
    } else if (st.emoteKind === 'bow') {
      // a forward fold that eases in to a deep bow and releases (a courteous dip)
      const b = Math.sin(Math.min(et / EMOTE_DUR.bow, 1) * Math.PI);
      // MOTION BUILD: folded about the HIPS, not the ground point between the feet, so the chest and
      // face come down in front instead of into the floor (it put the body 0.29 and the paws 0.40 u
      // under it, audit 4.3), and the forepaws reach down to the ground in front, a real courtly dip.
      const th = 1.0 * b, px = 0.24, pz = -0.05;
      entity.body.rotation.x = th;
      entity.body.position.set(0, px - px * Math.cos(th) - pz * Math.sin(th), pz - px * Math.sin(th) + pz * Math.cos(th) + 0.08 * b);
      entity.tail.rotation.set(-0.7 * b, 0, 0);
      if (armL) { armL.rotation.set(-0.85 * b, 0, -0.1 * b); armR.rotation.set(-0.85 * b, 0, 0.1 * b); setElbows(entity, 0.5 * b, 0.5 * b); }
    } else if (st.emoteKind === 'cheer') {
      // double-paw hop: quick springy hops with an up-stretch, tail flicking with excitement
      const hop = Math.abs(Math.sin(et * 8));
      entity.body.position.y = hop * 0.4;
      entity.body.rotation.x = -0.25 * hop;
      squash.scale.set(1 - hop * 0.1, 1 + hop * 0.18, 1 - hop * 0.1);
      entity.tail.rotation.set(-0.5 - hop * 0.4, 0, Math.sin(et * 16) * 0.15);
    } else if (st.emoteKind === 'sit') {
      // haunches idle — settle low and squat, tail curled round, gentle breathing bob. Persists
      // (EMOTE_DUR.sit = Infinity) until movement/action clears it.
      // MOTION BUILD: it SANK 0.26 into the floor (body 0.29 under it, both hind feet buried: audit
      // 3.14); the settle is now a squash toward the floor the squirrel is sitting on, which lowers
      // the head and widens the haunches without anything going through the ground.
      entity.body.position.y = 0;
      entity.body.rotation.x = -0.12;
      squash.scale.set(1.08, 0.88, 1.08);
      // the tail curls round to the SIDE: with the body no longer sunk under it, the old 0.5 forward
      // curl laid it over the top of the head (grip.js guardTail's lesson: forward is the skull)
      entity.tail.rotation.set(0.22 + Math.sin(t * 1.5) * 0.05, 0, 0.5);
    } else if (st.emoteKind === 'sleep' || st.emoteKind === 'curlnap') {
      // WP-3/WP-4E → W6-poses → X-8: the signature cozy CURL — the sleeping-squirrel BALL. Shared by
      // the deliberate /sleep and the involuntary long-idle curlnap; both persist (Infinity) until a
      // move clears them. The squirrel eases onto its SIDE and settles so the flank rests ON the
      // ground, and the TAIL (its own mesh) sweeps up the back, over the top and down in FRONT of the
      // chest, wrapping the body. All of it — the numbers, the smoothstep ease and the release blend
      // — lives in restpose.js so test/restcurl.mjs can measure the curl against the real geometry;
      // see that module's header for what the old flat-out-in-front tail got wrong. Body is left at
      // the branch's neutral base (set just above) so applyRestCurl blends onto a known start.
      applyRestPose(entity, restCurl, frameSec, st.emoteV); // X-12: server-rolled nap variant (0 ball / 1 back-sprawl)
    } else if (st.emoteKind === 'dance2') {
      // WP-2 sway-shuffle: side-to-side weight shift — body rolls (rotation.z) and steps (position.x),
      // the tail counter-sways for readability.
      const sway = Math.sin(et * 4);
      entity.body.rotation.z = sway * 0.3;
      entity.body.position.x = sway * 0.18;
      entity.body.position.y = Math.abs(Math.sin(et * 8)) * 0.1;
      entity.tail.rotation.set(-0.2, 0, -sway * 0.4);
    } else if (st.emoteKind === 'dance3') {
      // WP-2 tail-helicopter: body low + a slow whole-body turn while the TAIL truly spins on its own
      // axis (tail is its own mesh — a real rotation.y). Kept tilted back so the spinning plume (and
      // any worn tail-charm) sweeps up-and-around, never through the body (HZ-Tail-gear-clip).
      entity.body.position.y = -0.02; // MOTION BUILD: -0.1 sank the body 0.13 u into the floor
      entity.body.rotation.x = 0.12;
      entity.body.rotation.y = et * 1.5;
      squash.scale.set(1.04, 0.94, 1.04);
      entity.tail.rotation.set(-0.35, et * 12, 0);
    } else if (st.emoteKind === 'flex') {
      // WP-4E flex, ARM RIG upgrade: puff the chest, and now BOTH arms curl up into a real
      // double-bicep pose beside the head, pumping on the beat. The TAIL bicep stays curled too —
      // it's the comedy (a squirrel flexing its tail), so it keeps flexing alongside the arms.
      const pump = Math.abs(Math.sin(et * 4));
      entity.body.rotation.x = -0.12;
      entity.body.rotation.z = Math.sin(et * 4) * 0.08;
      squash.scale.set(1.08, 1.02, 1.08);
      entity.body.position.y = 0.02;
      entity.tail.rotation.set(-0.66 - pump * 0.35, 0, 0.35);     // the comedy tail-bicep (MOTION BUILD: pumped less far back and canted out, it put the tail 0.45 u through the floor)
      if (armL) {
        // elbows out, paws curled up and OUT to flank the chest/head; the pump lifts them on the beat.
        // LIMB RIG FIX: the rolls were armR -1.05 / armL +1.05, which on this rig is INBOARD on both
        // sides, so the two paws met in front of the throat at body-local (+-0.11, 0.71, 0.00) --
        // normalised radius 1.08 against the head ellipsoid, i.e. buried in the jaw, the opposite of
        // the "OUT to flank" the comment promised. Signs swapped: the paws now sit at (+-0.42, 0.78,
        // 0.05), radius 1.93, clear and beside the head where a double-bicep pose belongs.
        armR.rotation.set(-2.5 - pump * 0.2, 0, 1.05);
        armL.rotation.set(-2.5 - pump * 0.2, 0, -1.05);
        setElbows(entity, -0.6 - pump * 0.2, -0.6 - pump * 0.2); // LIMB RIG: a real bicep curl, tightening on the beat
      }
    } else if (st.emoteKind === 'point') {
      // WP-4E point, ARM RIG upgrade: /point now SWEEPS a real raised arm across the front (right to
      // left and back) — a "pointing around" gesture (the "cycles" read). Body/tail just follow.
      const sweep = Math.sin(et * 3);
      entity.body.rotation.x = -0.08;
      entity.body.rotation.y = sweep * 0.25;                     // head/torso track the sweep
      entity.tail.rotation.set(-0.2, 0, -sweep * 0.15);
      if (armL) { armR.rotation.set(-1.4, sweep * 1.0, 0); setElbows(entity, 0.55, 0); } // raised arm pans across the horizon, held straight
    } else if (st.emoteKind === 'pointright') {
      // ARM RIG: right arm extended straight out to the RIGHT; body/head turn to follow the point.
      const th = Math.sin(Math.min(et / EMOTE_DUR.pointright, 1) * Math.PI);
      entity.body.rotation.y = 0.22 * th;
      entity.tail.rotation.set(-0.15, 0, -0.15 * th);
      if (armL) { armR.rotation.set(-0.25 * th, 0, 1.5 * th); setElbows(entity, 0.55 * th, 0); } // straightens as it points
    } else if (st.emoteKind === 'pointleft') {
      // ARM RIG: left arm extended straight out to the LEFT (mirror of pointright).
      const th = Math.sin(Math.min(et / EMOTE_DUR.pointleft, 1) * Math.PI);
      entity.body.rotation.y = -0.22 * th;
      entity.tail.rotation.set(-0.15, 0, 0.15 * th);
      if (armL) { armL.rotation.set(-0.25 * th, 0, -1.5 * th); setElbows(entity, 0, 0.55 * th); }
    } else if (st.emoteKind === 'pointfront') {
      const th = Math.sin(Math.min(et / EMOTE_DUR.pointfront, 1) * Math.PI);
      entity.body.rotation.x = 0.28 * th;                        // head/torso dip down-forward
      entity.body.position.z = 0.06 * th;
      entity.tail.rotation.set(-0.5 * th, 0, 0);
      if (armL) { armR.rotation.set(-1.4 * th, 0, 0); setElbows(entity, 0.55 * th, 0); } // arm level and straight, pointing forward
    } else if (st.emoteKind === 'pointback') {
      const th = Math.sin(Math.min(et / EMOTE_DUR.pointback, 1) * Math.PI);
      entity.body.rotation.y = 0.3 * th;                         // a look back over the shoulder
      entity.body.rotation.x = -0.1 * th;
      entity.body.position.y = -0.05 * th;
      entity.tail.rotation.set(-0.92 * th, 0, 0);                // streams back (MOTION BUILD: -1.3 laid its fur 0.33 u through the floor)
    } else if (st.emoteKind === 'shrug') {
      // WP-4E shrug: a quick double body-rock (shoulders up), palms-up lean-back read.
      const s = Math.sin(et * 7);
      entity.body.rotation.z = s * 0.1;
      entity.body.rotation.x = 0.08;
      entity.body.position.y = Math.abs(s) * 0.06;
      entity.tail.rotation.set(0.1, 0, s * 0.12);
    } else if (st.emoteKind === 'joy') {
      // WP-4D jump-for-joy: higher springs than cheer, with a mid-air twist and a happy tail flail.
      // The green/gold confetti burst rides the 'emote' ev in net.js (spawnQuestCompleteBurst reuse).
      const hop = Math.abs(Math.sin(et * 7));
      entity.body.position.y = hop * 0.6;
      entity.body.rotation.x = -0.2 * hop;
      entity.body.rotation.y = Math.sin(et * 3) * 0.3;
      squash.scale.set(1 - hop * 0.08, 1 + hop * 0.2, 1 - hop * 0.08);
      entity.tail.rotation.set(-0.6 - hop * 0.5, 0, Math.sin(et * 14) * 0.25);
    } else if (st.emoteKind === 'frontflip' || st.emoteKind === 'backflip' || st.emoteKind === 'sideflip') {
      // TRICKS (scope addition): crouch anticipation → hop with a full 360 spin timed to finish just
      // before landing → a tiny landing squash (the jump squash-and-stretch vocabulary). front/back
      // roll on rotation.x (± direction); sideflip rolls on rotation.z AND hops laterally, landing
      // back where it started (position.x uses a 0→peak→0 sine). Tail streams behind the rotation.
      const dur = EMOTE_DUR[st.emoteKind];
      const u = Math.min(et / dur, 1);
      let y = 0; let sx = 1; let sy = 1; let sz = 1;
      if (u < 0.15) {                       // anticipation crouch
        const c = u / 0.15;
        sy = 1 - 0.25 * c; sx = 1 + 0.12 * c; sz = sx; y = -0.05 * c;
      } else if (u < 0.85) {                // airborne hop
        const a = (u - 0.15) / 0.7;
        y = Math.sin(a * Math.PI) * 1.05; sy = 1 + 0.1 * Math.sin(a * Math.PI); // W6-poses: +50% arc so a full 360 clears the floor (head/ears used to swing through it)
      } else {                              // landing squash
        const l = (u - 0.85) / 0.15;
        sy = 1 - 0.22 * Math.sin(l * Math.PI); sx = 1 + 0.14 * Math.sin(l * Math.PI); sz = sx;
      }
      // MOTION BUILD: the spin starts at TAKE-OFF (u 0.2), not during the crouch (u 0.1): starting early
      // it tipped the body 48 degrees while it was still 0.2 u off the ground and the head went
      // through the floor (the body needed a 0.26 u lift); done by u 0.85 as before.
      const spin = Math.max(0, Math.min((u - 0.2) / 0.65, 1)) * Math.PI * 2;
      // MOTION BUILD: turned about the middle of the body (0.5 u up), where a real flip turns, not
      // about the feet: pivoting at the feet hung the whole squirrel below them when it was upside
      // down at the top of the arc, and the head and tail swept the floor (tail 0.54 to 0.82 u deep).
      const C = 0.5;
      if (st.emoteKind === 'frontflip' || st.emoteKind === 'backflip') {
        const a = st.emoteKind === 'frontflip' ? spin : -spin;
        entity.body.rotation.x = a;
        entity.body.position.z = -C * Math.sin(a);
        y += C - C * Math.cos(a);
      } else {
        entity.body.rotation.z = spin;
        entity.body.position.x = Math.sin(u * Math.PI) * 0.5 + C * Math.sin(spin);
        y += C - C * Math.cos(spin);
      }
      entity.body.position.y = y;
      squash.scale.set(sx, sy, sz);
      entity.tail.rotation.set(-0.5 - Math.sin(u * Math.PI) * 0.6, 0, st.emoteKind === 'sideflip' ? -0.4 : 0);
    } else if (st.emoteKind === 'highfive') {
      // WP-4B: the paired clap — both partners play this in sync (server drove both). Lean toward the
      // partner and rock a raised paw up to meet at the midpoint (wave-style one-side body rock); the
      // contact spark comes from the 'hifive' ev in net.js.
      const lean = Math.min(et / 0.4, 1);
      const clap = Math.abs(Math.sin(et * 9));
      // ARM RIG: the RIGHT arm now genuinely swings up to meet the partner and claps on the beat;
      // the body just leans in (its old fake one-side rock is dialled back — the limb does the work).
      entity.body.rotation.x = -0.12 * lean;
      entity.body.rotation.z = 0.1 * lean;
      entity.body.position.z = 0.12 * lean;
      entity.body.position.y = 0.05 + clap * 0.06;
      entity.tail.rotation.set(-0.4, 0, clap * 0.2);
      // LIMB RIG: roll widened 0.25 -> 0.42. At the clap peak the old roll brought the paw to
      // body-local (0.32, 0.88, 0.25), normalised radius 1.46 against the head -- clear, but the
      // paw grazed the cheek on the snap. 0.42 puts it at (0.37, 0.87, 0.24), radius 1.67.
      if (armL) { armR.rotation.set((-2.0 - clap * 0.4) * lean, 0, 0.42); setElbows(entity, 0.4 * lean, 0); } // up-and-out to the clap, snapping on the beat
    } else if (st.emoteKind === 'airfive') {
      // WP-4C the comedy jewel: nobody answered the high-five. Hold a hopeful raised paw for ~3s,
      // then a slow sad slump forward. Timed entirely off et — no server state. Time it generously
      // (a beat too long is funnier than too short, L3).
      // ARM RIG: the hopeful raised paw is now the real RIGHT arm held up, then it droops with the slump.
      const HOLD = 3.0;
      if (et < HOLD) {
        const lean = Math.min(et / 0.4, 1);
        entity.body.rotation.z = 0.12 * lean;      // slight hopeful lean
        entity.body.rotation.x = -0.1 * lean;
        entity.body.position.y = 0.05 * lean;
        entity.tail.rotation.set(-0.3, 0, 0.1);    // tail perked, waiting
        if (armL) { armR.rotation.set(-2.1 * lean, 0, 0.4); setElbows(entity, 0.4 * lean, 0); } // paw up-and-out, hopeful, waiting for a slap
      } else {
        const s = Math.min((et - HOLD) / 0.6, 1);  // slow slump
        entity.body.rotation.z = 0.12 * (1 - s);
        entity.body.rotation.x = -0.1 + 0.35 * s;  // droop forward, dejected
        entity.body.position.y = 0.05 * (1 - s) - 0.05 * s;
        entity.tail.rotation.set(-0.3 + 0.6 * s, 0, 0.1); // tail sags
        if (armL) { armR.rotation.set(-2.1 * (1 - s), 0, 0.4); setElbows(entity, 0.4 * (1 - s), 0); } // the hopeful paw sinks back down
      }
    } else if (st.emoteKind === 'facerub') {
      // WP-3 idle "rubs its face": dip forward toward the paws with a fast small tremble (the paws
      // going over the face). Small + low-energy — a fidget must read as INVOLUNTARY (L1).
      const tr = Math.sin(et * 22) * 0.05;
      entity.body.rotation.x = 0.3 + tr;
      entity.body.rotation.z = Math.sin(et * 20) * 0.04;
      entity.body.position.y = 0; // MOTION BUILD: -0.06 under a forward dip sank it 0.13 u into the floor
      entity.body.position.z = 0.06;
      entity.tail.rotation.set(-0.2, 0, Math.sin(et * 6) * 0.1);
    } else if (st.emoteKind === 'tailfluff') {
      // WP-3 THE signature fidget (L2): the tail is the one truly-separate mesh, so spend it here —
      // puff it up (scale ~1.18) with a shiver on a 0→1→0 envelope, then settle, plus a little pleased
      // body wiggle. The single most "it's alive" beat in the wave. tail.scale auto-resets each frame
      // (line ~2227), so no cleanup needed when it clears.
      const puff = Math.sin(Math.min(et / EMOTE_DUR.tailfluff, 1) * Math.PI);
      const shiver = Math.sin(et * 30) * 0.06 * puff;
      const s = 1 + 0.18 * puff;
      entity.tail.scale.set(s, s, s);
      entity.tail.rotation.set(-0.2 - 0.2 * puff + shiver, 0, shiver * 1.5);
      entity.body.rotation.z = Math.sin(et * 8) * 0.05 * puff;
      entity.body.position.y = 0.02 * puff;
    } else if (st.emoteKind === 'earscratch') {
      // WP-3 idle ear-scratch: tilt the head toward the scratching side (rotation.z) with a fast
      // scratch tremor and a slow head turn (rotation.y).
      const sc = Math.sin(et * 16);
      entity.body.rotation.z = 0.22 + sc * 0.06;
      entity.body.rotation.y = Math.sin(et * 3) * 0.15;
      entity.body.rotation.x = -0.05;
      entity.tail.rotation.set(-0.1, 0, 0.2 + sc * 0.05);
    } else if (st.emoteKind === 'lookabout') {
      // WP-3 idle look-around: a slow left/right/center scan (rotation.y) with a soft breathing bob.
      entity.body.rotation.y = Math.sin(et * 1.8) * 0.6;
      entity.body.position.y = Math.sin(t * 2) * 0.02;
      entity.tail.rotation.set(Math.sin(t * 1.7) * 0.1, 0, 0.05);
    }
    return 'emote:' + st.emoteKind;
  }
  // (motion.js resetPose has already cleared the tail-sweep spin, the wave's roll, the dance's
  // lateral step and every landing squash: this branch starts from rest.)
  if (st.moving) {
    // THE GAIT (MOTION BUILD; the GALLOP LANE): the phase is the distance travelled over a stride, so a
    // foot on the ground stays on the ground, on one clock for the tail, arms, legs and the bob. Two
    // gaits (armpose.js gaitPose): the upright SCAMPER at every speed without Shift, and the four-legged
    // GALLOP on Shift. The local player hands over its sprint bit (store.me.sprinting), another player
    // its own from the snapshot (net.js rp.sprinting, the 12th element); anything without one (companions,
    // NPCs, a remote from an older server) is read off its smoothed speed with hysteresis (armpose.js
    // GALLOP_SPEED). The change is a change of branch key ('move' / 'gallop'), so motion.js carries it.
    // An attack stands the squirrel up for the swing; Shift still held, it drops back after.
    // the stride follows a slower speed (150 ms) than the clock does: a 180 reversal passes the body's
    // velocity through zero in a few frames, and the stride must not flicker on the way round
    m.gaitSpeed = m.gaitSpeed === undefined ? m.speed : damp(m.gaitSpeed, m.speed, 0.15, m.dt);
    m.gallopBySpeed = gallopBySpeed(m.cruise ?? m.speed, !!m.gallopBySpeed);
    const wantGallop = st.onBough || (st.sprinting !== undefined ? !!st.sprinting : m.gallopBySpeed);
    const gallop = wantGallop && !(st.attackAnimT !== undefined && st.attackAnimT < 1);
    if (gallop && !m.galloping) { m.gait = Math.floor(m.gait || 0) + 1 + GALLOP_ENTER_PHASE; m.gallopT = m.t; } // drop in on the hind feet's push
    if (!gallop && m.galloping) m.gallopOffT = m.t;            // (stood up out of it: a stop just after this still stops on all fours, motion.js FOUR_STOP.grace)
    m.galloping = gallop;
    const gw = gallop ? 1 : 0, stride = strideLength(m.gaitSpeed, gw);
    // LEAP-GLIDE LANE, THE FLOW: a forepaws-first landing into a run IS a step of the gait. On the
    // touchdown frame the stride clock is set so that the gait's hind feet plant exactly when the
    // landing's do (D after touchdown, at the speed it is running), and the landing below hands over
    // to the gait's own hind stance: no hitch, no pause, and the next push is the gait's.
    if (land && land.k > 0.3 && land.t0 === m.t) {
      m.gait = Math.floor(m.gait || 0) + 1 + gaitHindPlant() - (Math.max(1, m.speed) * land.D) / stride;
    }
    // THE LEAN INTO A TURN (the animation lane): the gait leans and stands every foot on the floor under
    // the lean (motion.js gaitLean is its spring; it used to be a rigid roll of the whole rig there)
    const settle = gallop ? smoothstep(GALLOP_SETTLE.time[0], GALLOP_SETTLE.time[1], m.t - (m.gallopT ?? -9)) : 1;
    const g = gaitPose(advanceGait(m, st), gw, m.gaitSpeed, stride, entity.bodyW || 1, gaitLean(m, gallop), settle);
    // a kick of dust off each push of the hind feet at a gallop
    if (gallop && motionHooks.step && m.speed > 4 && Math.floor(m.gait) !== m.gaitN) motionHooks.step(entity);
    if (motionHooks.paws) motionHooks.paws(entity, m.pawAt, m.gait, gallop, m.speed);
    m.pawAt = m.gait;
    m.gaitN = Math.floor(m.gait);
    applyBodyPose(entity, squash, g);
    // THE BOUND UP A STAIR (stairs.js has the path): the nose follows it up and over, and an upright squirrel springs
    // off both feet, tucks and reaches for the tread. On all fours the stride clock already flies it (advanceGait).
    const hop = st.stair && st.stair.u >= 0 ? st.stair : null;
    if (hop) {
      const w = Math.sin(Math.PI * hop.u);
      if (!gallop) blendBodyPose(entity, squash, jumpPose(3.4 * (1 - 2 * hop.u)), 0.72 * w);
      entity.body.rotation.x -= Math.max(-0.5, Math.min(0.6, Math.atan(hop.slope))) * (gallop ? 0.75 : 0.35) * w;
    }
    // THE CUTENESS PASS: the head stays up through the gallop's nod and looks where it is going
    // (armpose.js GAIT_HEAD; face.js steadies it against the body's pitch every frame)
    if (gallop) setHeadAim(entity, GAIT_HEAD.down, GAIT_HEAD.hold, GAIT_HEAD.up);
    // THE TAIL STREAMS BACK in the gallop (actors.js TAIL_STREAM), its tip flexing with the stride (held still
    // under prefers-reduced-motion)
    if (gallop) m.streamWant = reducedMotion() ? 1 : g.stream;
    // ...and this frame's body and forepaws, the soles carried onto the ground, for a stop out of it (standPose `from`)
    if (gallop) m.gallopLast = { t: m.t, rx: g.rx, y: g.y, sq: g.sq.slice(), bank: g.bank, arms: g.arms, legs: g.legs, soles: solesOnGround(entity, g.soles) };
  } else if (m.four) {
    // THE STOP ON ALL FOURS (the animation lane; motion.js fourStop decided it): out of the gallop the body
    // comes to a stand on its four (armpose.js standPose), head up, the tail raised into its S; it sits up
    // into the idle below when the hold is over, and anything else it does ends it at once.
    m.galloping = false;
    // (it settles from the gallop's last frame, SOLVED rather than blended: main.js's settlePose snaps the body
    // and forelimbs to it, motion.js blendPose `snap`. The soles ride the ground, read back into the body's
    // frame each frame, so a remote still sliding to its stop passes over a planted paw too.)
    if (m.four.from === undefined) m.four.from = m.gallopLast && m.t - m.gallopLast.t < 0.05 ? m.gallopLast : null;
    const from = m.four.from ? { ...m.four.from, soles: solesInBody(entity, m.four.from.soles) } : null;
    applyBodyPose(entity, squash, standPose(entity.bodyW || 1, frameSec, 0, from, m.t - m.four.t0));
    setHeadAim(entity, STAND4.head, GAIT_HEAD.hold, GAIT_HEAD.up);
    m.tuckWant = 1;
  } else {
    m.galloping = false;
    entity.body.position.y = Math.sin(t * 2) * 0.02;
    entity.tail.rotation.x = Math.sin(t * 1.7) * 0.08;
    entity.tail.rotation.z = Math.sin(t * 1.3) * 0.12;
    if (st.attackAnimT !== undefined && st.attackAnimT < 1) m.swungT = m.t;
    const up = damp(m.fightW || 0, st.fight || m.t - (m.swungT ?? -99) < 3 ? 1 : 0, 0.12, m.dt), calm = reducedMotion() ? 0.25 : 1;
    m.fightW = up < 0.002 ? 0 : up;
    const content = smoothstep(1.2, 3.2, m.keyAge) * (1 - up);
    if (m.t - (m.fourEnd ?? -9) < 3) m.tuckOut = FOUR_STOP.release;
    entity.tail.rotation.x += content * 0.06;
    entity.tail.rotation.z += content * (0.3 + Math.sin(t * 0.9) * 0.05);
    // ARM RIG: the idle breath (armpose.js idleArms), a small anti-phased lift whose mean is exactly
    // 0 on every channel, so an idle squirrel still averages the rest tuck test/actorarms.mjs pins.
    // The legs stay planted at rest (the reset above).
    // (THE CUTENESS PASS: over the rest carriage, the free paws curled up at the chest; a paw holding a
    // weapon keeps its grip carriage. armpose.js REST_CURL.)
    const arms = armL ? idleArms(t, heldIn(entity, 1), heldIn(entity, -1)) : null;
    if (m.fightW) {
      const beat = Math.abs(Math.sin(t * 6.2)), weave = Math.sin(t * 3.1), flick = Math.max(0, Math.sin(t * 2.3)) ** 6;
      entity.body.position.y += (0.045 * beat * calm - 0.01) * up;
      entity.body.rotation.x += 0.13 * up;
      entity.body.rotation.y += 0.16 * weave * calm * up;
      entity.body.rotation.z += 0.035 * weave * calm * up;
      squash.scale.y *= 1 - 0.055 * (1 - beat) * calm * up; squash.scale.x *= 1 + 0.03 * (1 - beat) * calm * up; squash.scale.z *= 1 + 0.03 * (1 - beat) * calm * up;
      entity.tail.rotation.x += (0.10 - 0.12 * flick * calm) * up;
      entity.tail.rotation.z += -0.16 * weave * calm * up;
      // each blow lands: a quick duck away from it, ears and all (the face winces for the first one only)
      const hit = entity._faceEv && entity._faceEv.hurt, since = hit ? m.t - hit.at : 9, flinch = since >= 0 && since < 0.5 ? Math.sin(Math.min(1, since / 0.07) * 1.5708) * Math.exp(-since * 7) * up : 0;
      if (flinch) {
        squash.scale.y *= 1 - 0.20 * flinch; squash.scale.x *= 1 + 0.10 * flinch; squash.scale.z *= 1 + 0.10 * flinch;
        entity.body.rotation.x -= 0.16 * flinch; entity.body.position.z -= 0.09 * flinch; entity.tail.rotation.x -= 0.14 * flinch;
      }
      if (arms) for (const [a, side] of [[arms.r, 1], [arms.l, -1]]) if (!heldIn(entity, side)) { a.x += (-0.42 + 0.10 * Math.sin(t * 6.2 + side)) * up; a.e += -0.18 * up; }   // paws up, sparring
    }
    if (arms) applyArms(entity, arms);
  }
  // LEAP-GLIDE LANE: THE FOREPAWS-FIRST LANDING (armpose.js leapLandPose), layered over whatever the
  // sqwirl is now doing (the bound, or rest) by the landing's forepaws-first weight: touchdown on the
  // forepaws, the absorb (elbows flex, the chest dips, the trunk squashes along the spine), the hind
  // feet planting D later (Lee et al. 2025: 60-140 ms), then the hand-over to the bound's hind
  // stance or the settle to rest. A standing jump's weight is 0: it lands on its hind feet as before.
  // Nothing here waits: the player's input already took effect; this is only how the body shows it.
  m.landPlant = 0;
  // THE GLIDE'S LANDING is the contrast: the flare brought the nose up and all four limbs forward and
  // down together (Paskins et al. 2007: the pitch-up spreads the landing over all four extended limbs),
  // so it touches down on four at once, squashes a little on all of them, and rises out of that pose
  // over ~0.25 s while the membrane furls onto the flanks.
  if (land && land.glide) {
    const tau = m.t - land.t0;
    const gw = 1 - smoothstep(0.05, 0.26, tau);
    if (gw > 0.001) {
      const gp = glideFlarePose(1, m.heavy || 0);
      const sqk = Math.sin(Math.min(1, tau / 0.14) * Math.PI) * 0.1 * (1 + 0.3 * (m.heavy || 0));
      gp.sq = [gp.sq[0] + sqk * 0.5, gp.sq[1] - sqk, gp.sq[2] + sqk * 0.5];
      blendBodyPose(entity, squash, gp, gw);
      setHeadAim(entity, 0.4, gw);
      m.landPlant = 1 - smoothstep(0.1, 0.24, tau);
    }
  }
  if (land && land.k > 0) {
    const tau = m.t - land.t0;
    const lw = land.k * (1 - smoothstep(land.D, land.D + (st.moving ? LAND.release.move : LAND.release.rest), tau));
    if (lw > 0.001) {
      const lp = leapLandPose(tau, land.D, m.heavy || 0);
      blendBodyPose(entity, squash, lp, lw);
      setHeadAim(entity, lp.head, lw);
      if (lp.spread > 0.01) { setPawPose(entity, 1, 'spread', lp.spread * lw); setPawPose(entity, -1, 'spread', lp.spread * lw); }
      // the body stands ON its forepaws (and then its hind feet) while the sequence owns it
      m.landPlant = land.k * (1 - smoothstep(land.D, land.D + 0.05, tau));
    }
  }
  // THE HIND-FEET LANDING (a standing jump, a drop) stands on its feet from the landing frame instead of
  // hovering while the jump pose's lift eases out (armpose.js HIND_LAND; the cuteness pass)
  if (land && !land.glide && land.k < 1) {
    const hp = (1 - land.k) * (1 - smoothstep(HIND_LAND.hold, HIND_LAND.hold + HIND_LAND.fade, m.t - land.t0));
    if (hp > m.landPlant) m.landPlant = hp;
  }
  if (st.attackAnimT !== undefined && st.attackAnimT < 1 && !weaponFamily(entity)) { // (an armed swing is its family's own: weaponLayer)
    const a = st.attackAnimT;
    // the lunge, over whatever the base pose is (a bound is already pitched forward: the lunge
    // carries it to the same 0.5 peak rather than doubling it)
    const ls = Math.sin(a * Math.PI);
    entity.body.rotation.x = entity.body.rotation.x * (1 - ls);
    swingBody(entity, squash, a, 1);
    // ARM WEAPONS — THE SWING, and the whole reason this lane exists. The two lines above are the
    // entire attack today: the BODY lunges and pitches while the arms carry on with the idle/walk
    // cycle set just above, so a "swing" was a squirrel leaning forward past a stationary sword.
    // Now the arm drives off the same attackAnimT, LAYERED OVER the lunge rather than instead of it
    // — the body still supplies the weight, the limb supplies the read. grip.js owns the envelope
    // and its 333 ms budget; it is blended off the live base pose set immediately above so the
    // settle beat lands back on a moving walk cycle instead of snapping to a constant.
    if (armL) {
      // The elbow rides the same envelope (cocked in the windup, extended through the chop), blended
      // off the live base pose's elbow just like the shoulder.
      const eR = entity.elbowR ? entity.elbowR.rotation.x : 0, eL = entity.elbowL ? entity.elbowL.rotation.x : 0;
      const sr = swingArmR(a, armR.rotation.x, armR.rotation.z, eR);
      const sl = swingArmL(a, armL.rotation.x, armL.rotation.z, eL);
      applyArms(entity, { r: sr, l: sl });
    }
  }
  else if (st.attackAnimT !== undefined && st.attackAnimT < 1 && !/bow|sling|launcher/.test(weaponFamily(entity))) swingBody(entity, squash, st.attackAnimT, 0.5);
  // X-8: the lie-down RELEASE. The moment a move clears the sleep/curlnap emote the squirrel drops
  // into this idle/walk branch, and restCurl is still decaying 1→0 — so blending the curl over the
  // pose just built rises it out of the ball and fades its tail wag back in, instead of snapping.
  // A no-op (and free) for every squirrel that hasn't just been lying down.
  // SCOPE, deliberately: this is the ONLY release site, so leaving a nap straight into a branch that
  // returned above (jump / climb / glide / block / ability) skips the blend and reads as a snap. That
  // is the crisp read for an explosive action anyway, and it is never CORRUPT — the tail-pivot reset
  // at the top of this function has already run, so the rig is clean either way. Walking away, which
  // is how a nap actually ends, lands here.
  if (restCurl > 0) applyRestPose(entity, restCurl, frameSec, st.emoteV); // X-12: decays out of whichever nap it was in (entity-cached variant)
  return st.moving ? (m.galloping ? 'gallop' : 'move') : m.four ? 'four' : 'idle';
}

// THE WHOLE BODY SWINGS: it gathers (down, back, tail pulled in), springs (long, forward, off its heels, tail
// thrown up behind), and rocks back past upright before it settles. `u` 0..1 over the swing, `w` how much of it.
// Columns: u, pitch, forward, up, stretch, tail.
const SWING_BODY = [[0, 0, 0, 0, 0, 0], [0.15, -0.26, -0.16, -0.02, -0.2, 0.34], [0.32, 0.56, 0.46, 0.13, 0.17, -0.3], [0.48, 0.44, 0.42, 0.02, -0.1, -0.62], [0.74, -0.1, 0.06, 0, 0.05, 0.16], [1, 0, 0, 0, 0, 0]];
// (the hind feet stay flat on the ground under it: the hips turn, not the soles)
function keepFeet(entity, lean) { if (entity.legR) { entity.legR.rotation.x -= lean * 0.9; entity.legL.rotation.x -= lean * 0.9; } }
function swingBody(entity, squash, u, w) {
  let i = 1; while (i < SWING_BODY.length - 1 && u > SWING_BODY[i][0]) i++;
  const A = SWING_BODY[i - 1], B = SWING_BODY[i], f = smoothstep(A[0], B[0], u), at = (k) => (A[k] + (B[k] - A[k]) * f) * w;
  entity.body.rotation.x += at(1); keepFeet(entity, at(1)); entity.body.position.z += at(2); entity.body.position.y += at(3);
  const q = at(4); squash.scale.y *= 1 + q; squash.scale.x *= 1 - q * 0.45; squash.scale.z *= 1 - q * 0.45;
  if (entity.tail) entity.tail.rotation.x += at(5);
}

function lerpAngle(a, b, f) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * f;
}

// TYPE_ZONE/MAT_SOURCES/nextHopTo/invCount/computeQuestTargets/setTrackedQuest/
// currentTrackedQuest/findNpcByKey/recomputeQuestObjectiveTargets/updateQuestBeacon/
// drawCompass/drawMinimap/drawQuestEdgeArrow now live in minimap.js.


// The title screen (setMode/preloadLevels/startGame/submitOnEnter/rebuildPreview/
// animatePreview/startPreview) now lives in title.js.
initAbilityBar(); // WP-5C: wire the ability hotbar (labels/tooltips/click) once the DOM is ready
initEmotePicker(); // #18: wire the emote 😊 palette (desktop + touch)
install.init(); // WP-3: platform-correct install affordance (Android chip / iOS coach-mark)
// ACT BREAKS: `?titlecard=2` previews act 2 once and strips itself from the address bar, the same
// read-and-strip title.js does for `?look=` and `?door=`. Read at boot so the strip happens before
// anything can re-share the URL; the preview itself is QUEUED and paints once the player is
// actually in the world, since the card refuses to paint over the title screen.
titlecard.readDebugQuery();
// FIRST LOAD: the three things arrival.js reads and never imports, so it stays a leaf.
arrival.init({
  cardLive: titlecard.isLive,
  pumpCard: titlecard.tick,
  zoneId: () => store.currentZoneId,
  joined: () => !!store.joined,
  // The coach's live card, or null. A change after the coach has landed is its first card done.
  coachKey: () => { const c = coach.state_.card(); return c ? `${coach.state_.beat}:${coach.state_.index}` : null; },
});
animate();
window.__sqwirldBoot = true; // title screen is live — tells index.html's compat watchdog not to fire

// WP-2D: register the minimal service worker (see public/sw.js — caches ONLY immutable
// vendor/fonts, never game JS, so it can't trap a stale PROTO client). Guarded to secure
// contexts, fired after first paint, and fully non-blocking — a failure never affects play.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* SW is a progressive enhancement — ignore */ });
  });
}

// Stereo placement for a sound at world (sx, sz): pan follows the camera's
// screen-right axis (see the camera basis near the top of this file — the right
// vector is {cos camYaw, -sin camYaw}), and gain falls off with distance so a
// far-off squirrel is quieter. Returns null past hearing range.
const CHITTER_HEARING = 26; // world units you can hear a squirrel from
function spatialAudio(sx, sz) {
  const dx = sx - store.me.x, dz = sz - store.me.z;
  const dist = Math.hypot(dx, dz);
  if (dist > CHITTER_HEARING) return null;
  const right = dx * Math.cos(camYaw) - dz * Math.sin(camYaw);
  const pan = Math.max(-1, Math.min(1, right / 12)); // full pan ~12 units to the side
  const gain = 0.25 + 0.75 * (1 - dist / CHITTER_HEARING); // 1.0 underfoot → 0.25 at the edge
  return { pan, gain };
}

// Pick a random nearby, visible squirrel to chitter from, so the sound comes from
// an actual player rather than the void. Null when nobody's in earshot.
function nearbyChatterSource() {
  const audible = [];
  for (const rp of store.remotePlayers.values()) {
    if (!rp.entity?.group.visible) continue;
    const pos = rp.entity.group.position;
    const a = spatialAudio(pos.x, pos.z);
    if (a) audible.push(a);
  }
  return audible.length ? audible[Math.floor(Math.random() * audible.length)] : null;
}

// Ambient squirrel chittering — semi-frequent, only in town (the Drey) while in-world
// and the tab is visible, and only when ambient sounds are enabled (separate from the
// master mute). When other squirrels are nearby a chitter comes from one of them
// (panned + distance-attenuated); otherwise it's a global ambient one so town still
// feels alive when you're alone.
function scheduleChitter() {
  const delay = 6000 + Math.random() * 10000; // every 6–16s
  window.setTimeout(() => {
    scheduleChitter();
    if (!store.joined || document.hidden) return;
    if (!getAudioState().ambient) return;
    if (store.currentZoneId !== 'drey') return;
    const near = nearbyChatterSource();
    if (near) sfx.chitter(near);
    else sfx.chitter();
  }, delay);
}
scheduleChitter();
