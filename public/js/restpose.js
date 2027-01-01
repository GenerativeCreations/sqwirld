// X-8 · LIE-DOWN CURL — "when you lie down, your tail should curl around you in a ball."
//
// WHAT ALREADY EXISTED (do not rebuild it): the lie-down is the persistent `sleep` emote
// (deliberate, /sleep) and `curlnap` (the involuntary long-idle escalation WP-3 rolls). Both
// live in server/game.js's PERSISTENT_EMOTES, both replicate over the EXISTING additive
// {t:'ev',k:'emote',id,emote} message, and both are cleared by clearEmote() on any real
// action — so movement already stands the squirrel up, on every client, with no wire change.
// This module only supplies the POSE those two kinds render.
//
// WHY ITS OWN MODULE: the curl is measured against the real tail geometry by test/restcurl.mjs,
// which imports public/js/actors.js under the three-hook. The pose used to live inline in
// main.js, which a Node test can't load at all, and public/js/entities.js reaches hud.js →
// `document`. This file imports NOTHING, so the renderer and the test share one source of
// truth — the same rationale (and the same shape) as shared/facegeom.js.
//
// WHAT THE OLD POSE GOT WRONG: it spent the whole curl on tail.rotation.x = 1.35, which pitches
// the tail PAST the body and lays it flat out in front — with rotation.z = +0.35 pushing it to
// the body's DOWN side once the body rolls onto its flank. Measured against the real curve
// tables, every tail style's tip finished at world y between -0.14 and -0.29: under the floor,
// pointing away from the squirrel. Not a ball; a dropped scarf. test/restcurl.mjs pins that as
// the proven-fail baseline.
//
// THE CURL — and the one thing that makes or breaks it: WHICH PLANE THE TAIL SWEEPS IN. The body
// rolls onto its side (rotation.z ≈ 85°), which maps the body's local +X to world UP and its local
// Y/Z plane flat onto the GROUND plane. So a curl built in the body's local Y/Z plane is the one
// the player looks down on — the tail sweeps around the lain body like a comma, which is the ball.
// Spending the curl on tail rotation.z instead just lifts the tail vertically off the flank: from
// the game camera that reads as a banana balanced on the squirrel, not a squirrel in a ball. Hence
// rotation.z stays near zero here and rotation.x does the work.
//
// So: the tail pivot lifts and swings back (giving the arc room to ride around the rump rather than
// straight through it) and pitches ~65° forward. The tail sweeps ~165–180° around the body —
// measured root-to-tip about the body's centre — and finishes with its tip round the front at chest
// height, beside the nose. Verified across all 6 tail styles × chonk 0/5/10: the whole tail stays
// clear of the ground, and it hugs rather than splaying.
//
// ---------------------------------------------------------------------------------------------
// X-11 · RETUNED AGAINST THE TUFTED TAILS (PR #96). X-8's note below this line predicted exactly
// what happened, and test/restcurl.mjs caught it: #96 rebuilt the six styles onto real arcs, and
// the pose above had been fitted to the old curve tables. The plume broke — its tip finished at
// body-local y 0.959, overhead rather than at the chest, on chonk 0/5/10 alike.
//
// WHY: the curl's tip height is almost exactly `pivotY + scale · rawTipY · cos(rotX)` — the tail's
// own local tip, swung about the pivot. #96 spread the styles onto real axes, and that spread the
// raw tip heights far wider than the old tables ever did:
//
//     curved 0.888 · plume 1.372   — a 0.48 spread, WIDER than the whole chest band (0.50–0.95)
//
// The plume is the tall upright banner (len 1.32 through only 58° of internal bend, so it stays
// near-vertical and its tip sits highest of the six); 'curved' is the opposite, 183° of sweep that
// brings its own tip back down over the spine. One `cos(rotX)` has to carry both.
//
// GLOBAL, NOT PER-STYLE. It survives as one set of values because that spread multiplies: at
// scale 1.00 the feasible band for `scale · cos(rotX)` is roughly 0.23–0.47, and every style lands
// inside it at once. A per-style tweak map was the obvious alternative and is the worse structure —
// it would hand any seventh style style-0's numbers by default and ship it broken in silence, which
// is precisely how the plume broke here. A global set fails LOUDLY for every style at once instead.
// The three changes are small and each pays for itself: rotX 1.10 → 1.14 (drops the plume's tip out
// of 'overhead'), the pivot 0.30/−0.44 → 0.28/−0.38 (rides the longer arcs closer in, which is also
// what lifts 'curved' clear of the sweep floor), and scale 1.06 → 1.00 (see below).
//
// KNOWN LIMIT — THE PLUME DOES NOT HUG, AND NO POSE CAN MAKE IT. Every band passes for all six,
// but by eye (renders at the real camera: pitch 39.5°, six yaws) the plume alone still reads as a
// slab held off the body rather than a tail curled around it. That is the GEOMETRY, not these
// numbers. A pose can only move the tail RIGIDLY, so what decides whether a tail can wrap a body is
// not its length but its straight-line SPAN — how much of that length is spent curling back on
// itself:
//
//     style    len   internal bend   span    tightest hug ANY pose can reach
//     curved   1.50      183°        0.939            0.541
//     classic  1.28      123°        1.048            0.624
//     plume    1.32       58°        1.264            0.837
//
// 'curved' is the LONGEST tail of the six and hugs best; the plume is shorter and hugs worst,
// because at 58° of bend it is very nearly a straight rod, and a straight rod cannot be wrapped
// around a ball by rotating it. Its far end always sits at least (span − pivot-to-centre) from the
// body centre. A per-style override for the plume was built and rendered against this global: it
// buys 0.986 → 0.837 of reach, which is not visible at the game camera, and it costs a visible
// artefact — the pivot it needs (0.18/−0.50) pulls the tail root out of the rump, so the tail
// detaches from the body at yaw 60/240/300. It was rejected on that evidence, not on principle.
// If the plume's sleeping read matters, the fix belongs in actors.js TAIL_STYLES[4] — more internal
// bend (a0 up / a1 down) — and is the tail owner's call, not this file's.
// ---------------------------------------------------------------------------------------------
//
// ---------------------------------------------------------------------------------------------
// X-13 · THE ARC WAS INSIDE THE BODY, AND THE HEAD IS WHERE IT CAME OUT. Reported from a live
// screenshot of a CHONKY sqwirl: the tail's mid-arc runs through the head and its fur tufts
// emerge out of the face. Measured against the real geometry, it was worse than "on a chonky one"
// — 500-800 tail vertices sat inside the head volume for EVERY style at EVERY chonk (classic 623,
// plume 730, skinny 814 at cheeks 10), the deepest at normalised radius 0.07-0.21, i.e. essentially
// at the centre of the skull.
//
// WHY THE BANDS ABOVE NEVER CAUGHT IT. X-8/X-11 measured the curl's HUG as `reach` — the greatest
// distance from the body centre. On that metric a tail is at its very best when it passes straight
// THROUGH the body, so the fit was rewarded for exactly the failure. Nothing measured the one thing
// a wrap actually has to do: stay outside.
//
// THE MECHANISM, and why the FACE specifically. The tail is the body's child and the curl kept it
// in the body's midplane (rotation.z was a token -0.16). The body rolls ~85°, which maps that
// midplane onto the body's VERTICAL CENTRE — so the arc ran through the middle of the squirrel,
// hidden inside the fur wherever the body is thick and surfacing wherever it is thin. The torso is
// 0.72-0.90 thick through that plane (0.36·bodyW either side) and swallows a 0.4-thick tail whole;
// the head is a fixed 0.46 and does not. So the ONLY part of the curl the player could see was the
// part coming out of the face — which is precisely the report, and precisely why a chonky sqwirl
// shows it worst: the fatter the torso, the more completely the rest of the tail vanishes and the
// more the face tufts read as the whole tail.
//
// THE FIX IS ONE NUMBER, AND IT IS THE ONE THE HEADER ALREADY NAMED. tailRotZ, which X-8 kept near
// zero to avoid "lifting the tail off the flank", is the knob that lifts the arc ONTO the flank:
// -0.78 rides the whole tail on the body's surface instead of through its middle. Every band above
// still passes; what moves is that the tail is now visible all the way round (see the re-measured
// bands in test/restcurl.mjs §3, each commented at its site) — and no tail vertex touches the head
// at any style × chonk 0/5/10 × cheeks 0/5/10.
//
// AND IT RIDES bodyW. The surface it has to clear IS bodyW: the torso's half-width runs 0.27 (slim)
// to 0.45 (chonky), so one fixed tilt that lies on a chonky flank sinks into a slim one and vice
// versa. tailRotZW spreads it -0.745 → -0.815 across the slider, which is the same per-body
// adaptation the arm rig (shoulder x) and applyGear (vest/hat scale) already do off the same field.
// Note the HEAD half of the problem is chonk-INVARIANT — the head sphere never scales — so the
// global term is what clears the face and the bodyW term is what keeps the arc on the flank.
//
// WHAT THIS COSTS, stated plainly: the tip no longer comes as far round to the front (body-local z
// 0.14-0.52 where it used to reach 0.34-0.52), because some of the tail's length is now spent on
// the lift. Face clearance is worth more than the last few degrees of wrap. The plume's KNOWN LIMIT
// above is unchanged and, if anything, more visible now that the plume is no longer buried.
// ---------------------------------------------------------------------------------------------
//
// NOTE FOR WHOEVER CHANGES THE TAIL GEOMETRY NEXT: the tail curve tables (actors.js TAIL_STYLES)
// are what these values are fitted against. Re-run test/restcurl.mjs — it measures the real
// geometry, so it will fail loudly rather than silently shipping a tail through the floor. The
// POSE adapts to the geometry, never the reverse.

import { tailRest } from '/shared/facegeom.js';
import { TAIL_WRAP } from '/shared/sqwirlform.js';

// The tail pivot's rest position — now the FALLBACK only. X-15 made the real pivot ride bodyW (a
// chonky rump grows back over a fixed root and the fur erupts through the back — derivation in
// shared/facegeom.js tailRest), so every squirrel carries its own value as `entity.tailRest` and
// main.js's per-frame reset reads that. This constant is the MIDPOINT value the rule returns, which
// is the same fallback `?? 1` that curlTailRotZ and curlBodyScale use for a rig with no bodyW;
// test/restcurl.mjs asserts it still equals tailRest(5) exactly, so it cannot drift from the rule.
export const TAIL_REST = Object.freeze(tailRest(5));

export const CURL = Object.freeze({
  bodyRotX: 0.10,   // nose tucked a touch down
  bodyRotZ: 1.48,   // on its side
  flank: 0.365, flankW: 0.30,     // how high its middle lies when the flank rests on the floor, at bodyW 1 (it is as wide as its haunches)
  bodyScale: Object.freeze({ x: 1.0, y: 0.86, z: 1.04 }),
  bodyScaleYW: -0.40,   // a chonky one crunches shorter: rounder still
  nod: 0.95,        // the chin on the chest
  leg: -1.3,       // the knees up
  tailRotX: TAIL_WRAP.turn, tailRotZ: 0,   // the turn that takes the tail round; its curve is the mesh's own 'wrap' (actors.js TAIL_WRAP)
});

export const SPRAWL = Object.freeze({
  bodyRotX: -1.70,  // supine: back on the floor
  back: 0.40, backW: 0.36,      // how high its middle lies when the back rests on the floor, at bodyW 1
  bodyScale: Object.freeze({ x: 1.04, y: 0.97, z: 0.90 }), // relaxed splay: wider than tall, belly soft
  // Tail: a quarter turn about its own length lays its whole bend flat on the floor, out to one side and up beside the body:
  // "flung out where it landed" (photo 3), deliberately loose next to the curl's blanket, so the two naps are told apart by outline.
  tailPos: Object.freeze({ x: 0, y: 0.12 }),
  tailRotX: 0, tailRotY: Math.PI / 2, tailRotZ: 0.42,
  nod: 0.24, leg: Object.freeze({ x: 0.30, z: 0.30 }),   // the chin down a little on its chest; the hind feet fallen open
  // Arms: both paws folded together on the chest (photos 3 and 5 — the whole charm of the pose).
  // x lifts the paw up onto the belly; z rolls it inward so the two meet near the midline.
  armRotX: -1.25,
  armRotZ: 0.55,    // applied mirrored: R gets -z, L gets +z → both roll INWARD
});

// The curl's arm tuck (X-12): the ball never read fully curled while the paws floated at their
// standing rest spots mid-air inside it. Fold both tight against the chest, tucked under the chin
// — the reference ball shows paws buried in the tail wrap.
export const CURL_ARMS = Object.freeze({ armRotX: -1.95, armRotZ: 0.75 });

// Ease timings (seconds). Settling into a nap is slow and heavy; getting up is brisk — the curl
// releases about as fast as the squirrel takes its first step.
export const CURL_IN_S = 0.85;
export const CURL_OUT_S = 0.35;

// X-13: this squirrel's flank tilt. `bodyW` rides the entity from createSquirrel (0.75 slim ..
// 1.25 chonky); anything built without it — a prop NPC, an old cached entity — falls back to the
// midpoint and gets exactly the global value, so the adaptation can never make things WORSE than
// one number for everyone. Exported because test/restcurl.mjs measures against it.
// The flank it lies on is bodyW, so the lift is too; a slim squirrel is unchanged by the crunch.
export const curlLift = (entity) => CURL.flank + CURL.flankW * ((entity.bodyW ?? 1) - 1);
// how thick the tail lies (createSquirrel measures it), so that it rests on the floor whatever the style
const lies = (entity) => entity.tail.userData.lie ?? 0.25;
export const curlBodyScale = (entity) => ({ x: CURL.bodyScale.x, y: CURL.bodyScale.y + CURL.bodyScaleYW * Math.max(0, (entity.bodyW ?? 1) - 1), z: CURL.bodyScale.z });

const lerp = (a, b, f) => a + (b - a) * f;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
// Classic smoothstep — gives the curl a real ease IN and ease OUT rather than the old linear ramp.
const smooth = (v) => v * v * (3 - 2 * v);

// Advance this entity's curl progress toward `lying` and return the EASED 0..1 factor to pose by.
// State rides the entity (works identically for the local player, remotes and companions), and dt
// is derived from the animation clock the renderer already passes, so no new plumbing is needed.
// The dt clamp keeps a backgrounded tab (or a long frame hitch) from snapping the pose on resume.
export function stepCurlEase(entity, lying, t) {
  entity.napNod = 0; if (entity.tail) entity.tail.userData.wrap = 0;   // (this frame's nap, if there is one, writes them again)
  const last = entity.curlEaseT;
  entity.curlEaseT = t;
  const dt = last === undefined ? 0 : Math.min(0.25, Math.max(0, t - last));
  const prev = entity.curlEase || 0;
  // X-14: a nap whose SHAPE changed under it has to GET UP before it can lie down again, so a
  // pending switch overrides `lying` and drives the ease down. See applyRestPose for why the
  // shape can change mid-nap at all; the point here is that it must not TELEPORT when it does.
  // Both alternatives do: swapping the pose at full ease jump-cuts the squirrel from one shape
  // to the other, and zeroing curlEase mid-pose jump-cuts it to standing. Riding it out through
  // the two eases this module already owns spends 0.35s standing up and 0.85s settling back —
  // which is also what the animation is claiming happened.
  const settling = lying && entity.restVariantNext === undefined;
  const step = dt / (settling ? CURL_IN_S : CURL_OUT_S);
  const v = clamp01(settling ? prev + step : prev - step);
  entity.curlEase = v;
  // Fully released. Either the nap is over — forget which shape it was, so the NEXT one takes the
  // fresh server roll instead of inheriting this one's (X-12) — or the squirrel is still napping
  // and only stood up to change shape, in which case this is where the new shape is committed.
  // `lying` is what tells them apart, so a stand-up mid-switch discards the pending roll rather
  // than smuggling it into the next nap. Here (and not in applyRestPose) because this runs every
  // frame for every squirrel, so the cache can't go stale on a pose that decayed to zero inside a
  // branch that never calls the apply functions.
  if (v === 0) {
    entity.restVariant = lying ? entity.restVariantNext : undefined;
    entity.restVariantNext = undefined;
  }
  return smooth(v);
}

const ROLL = 2, SWEEP = 0.4, ASIDE = 2.6;
// Blend the entity's CURRENT pose toward the curl by `e` (0 = leave it alone, 1 = fully curled).
// Deliberately a blend off whatever the caller already set, not an assignment: the lie-down branch
// calls it with e ramping 0→1 over a neutral base, and the idle/walk branch calls it with e
// decaying 1→0 over the live idle bob and tail wag — so the squirrel rises out of the ball and its
// wag fades back in, from one set of numbers, with the wag fully suppressed while e is 1.
export function applyRestCurl(entity, e, t) {
  if (e <= 0) return;
  const { body, tail } = entity;
  // over onto its side FIRST, then the tail comes round (its sweep is level with the floor by then; swept while the
  // body still stood it went down through the ground)
  const roll = Math.min(1, e * ROLL), sweep = clamp01((e - SWEEP) / (1 - SWEEP));
  const breathe = Math.sin(t * 1.1) * 0.02;       // slow sleeping breath
  const stir = Math.sin(t * 1.1 + 0.7) * 0.035;   // the tail rides the same breath, a beat behind

  body.rotation.x = lerp(body.rotation.x, CURL.bodyRotX, e);
  body.rotation.y = lerp(body.rotation.y, 0, e);
  body.rotation.z = lerp(body.rotation.z, CURL.bodyRotZ, roll);
  body.position.x = lerp(body.position.x, 0, e);
  body.position.y = lerp(body.position.y, curlLift(entity) + breathe * 0.4, roll);
  body.position.z = lerp(body.position.z, 0, e);
  const bs = curlBodyScale(entity); // X-16: a chonky squirrel crunches into a ball, a slim one is unchanged
  body.scale.set(
    lerp(body.scale.x, bs.x, e),
    lerp(body.scale.y, bs.y, e),
    lerp(body.scale.z, bs.z, e),
  );

  tail.rotation.set(lerp(tail.rotation.x, CURL.tailRotX + stir * 0.5, sweep), lerp(tail.rotation.y, 0, e), lerp(tail.rotation.z, CURL.tailRotZ, e));
  tail.position.x = lerp(tail.position.x, lies(entity) + 0.07 + (tail.userData.lift || 0) - curlLift(entity), roll);   // (on its side: this is down)
  tail.position.z = lerp(tail.position.z, tail.position.z + 0.24 * Math.max(0, (entity.bodyW ?? 1) - 1), sweep);   // (a round one's rump is drawn in as it crunches: the root goes in with it)
  tail.userData.wrap = sweep;
  entity.napNod = CURL.nod * e + breathe;
  if (entity.legR) for (const leg of [entity.legR, entity.legL]) leg.rotation.set(lerp(leg.rotation.x, CURL.leg, e), 0, 0);

  // X-12: fold the paws into the ball. Blended exactly like everything above, and guarded — prop
  // NPCs built without the arm rig fall through untouched (same guard as main.js's rest reset).
  if (entity.armL) {
    const tw = Math.sin(t * 1.1 + 1.3) * 0.03; // the paws ride the same breath, last in the chain
    entity.armR.rotation.set(lerp(entity.armR.rotation.x, CURL_ARMS.armRotX + tw, e), 0, lerp(entity.armR.rotation.z, -CURL_ARMS.armRotZ, e));
    entity.armL.rotation.set(lerp(entity.armL.rotation.x, CURL_ARMS.armRotX - tw, e), 0, lerp(entity.armL.rotation.z, CURL_ARMS.armRotZ, e));
  }
}

// X-12: the on-the-back sprawl — same blend contract, same ease, same release path as the curl;
// only the destination differs. See SPRAWL's header for the plane/axis reasoning.
export function applyRestSprawl(entity, e, t) {
  if (e <= 0) return;
  const { body, tail } = entity;
  const aside = Math.min(1, e * ASIDE);   // the tail swings out to the side before the back comes down on it
  const spineUp = SPRAWL.back + SPRAWL.backW * ((entity.bodyW ?? 1) - 1);
  const breathe = Math.sin(t * 1.0) * 0.025;      // belly rise — on scale.z, which is world-UP here
  const twitch = Math.sin(t * 1.0 + 0.9) * 0.04;  // paws stir on the same slow breath

  body.rotation.x = lerp(body.rotation.x, SPRAWL.bodyRotX, e);
  body.rotation.y = lerp(body.rotation.y, 0, e);
  body.rotation.z = lerp(body.rotation.z, 0, e);
  body.position.x = lerp(body.position.x, 0, e);
  body.position.y = lerp(body.position.y, spineUp, e);
  body.position.z = lerp(body.position.z, 0, e);
  body.scale.set(
    lerp(body.scale.x, SPRAWL.bodyScale.x, e),
    lerp(body.scale.y, SPRAWL.bodyScale.y, e),
    lerp(body.scale.z, SPRAWL.bodyScale.z + breathe, e),
  );

  tail.position.set(
    lerp(tail.position.x, SPRAWL.tailPos.x, e),
    lerp(tail.position.y, SPRAWL.tailPos.y, e),
    lerp(tail.position.z, (0.46 * lies(entity) + 0.02 - spineUp) / SPRAWL.bodyScale.z, e),
  );
  tail.rotation.set(
    lerp(tail.rotation.x, SPRAWL.tailRotX, aside),
    lerp(tail.rotation.y, SPRAWL.tailRotY, aside),
    lerp(tail.rotation.z, SPRAWL.tailRotZ, aside),
  );
  entity.napNod = SPRAWL.nod * e;
  if (entity.legR) { entity.legR.rotation.set(lerp(entity.legR.rotation.x, SPRAWL.leg.x + twitch, e), 0, SPRAWL.leg.z * e); entity.legL.rotation.set(lerp(entity.legL.rotation.x, SPRAWL.leg.x - twitch, e), 0, -SPRAWL.leg.z * e); }
  const s = lerp(tail.scale.x, 1, e);
  tail.scale.set(s, s, s);

  if (entity.armL) {
    entity.armR.rotation.set(lerp(entity.armR.rotation.x, SPRAWL.armRotX + twitch, e), 0, lerp(entity.armR.rotation.z, -SPRAWL.armRotZ, e));
    entity.armL.rotation.set(lerp(entity.armL.rotation.x, SPRAWL.armRotX - twitch, e), 0, lerp(entity.armL.rotation.z, SPRAWL.armRotZ, e));
  }
}

// X-12: one entry point for both naps. `variant` comes off the emote ev (server-rolled, additive
// `v`; absent → 0 → the curl, which is also what a stale server or client renders). The variant is
// CACHED on the entity while the pose is engaged so the release decay (main.js's idle-branch call,
// after emoteKind is already null) rises out of the pose it was actually in, not the default.
export function applyRestPose(entity, e, t, variant) {
  if (entity.tail && e > 0) entity.tail.userData.slim = Math.min(1, e * 1.6); // it wraps round the head: slim (armpose.js applyTailShape)
  if (e <= 0) return; // cache lifecycle lives in stepCurlEase (runs every frame; this doesn't)
  if (variant !== undefined) {
    // X-14 — THE SHAPE CAN CHANGE MID-NAP, AND THE CACHE USED TO SWALLOW IT. Reported live: "belly
    // sleep works, but I'm not seeing the curled up ball sleep working." The server re-rolls
    // emoteV on EVERY /sleep, including one typed while already asleep, and broadcasts the new v —
    // but the ease never returns to 0 during a nap, so stepCurlEase never cleared this cache and
    // the first-rolled shape stuck for the whole nap. Roll the sprawl once and spam /sleep and you
    // never see the ball again, which is exactly the report.
    //
    // So: first frame of a nap seeds the cache; a DIFFERENT roll arriving mid-nap is queued as a
    // pending switch (stepCurlEase stands the squirrel up and commits it); the same roll arriving
    // again cancels any pending one, so a re-roll back to the shape already showing is a no-op
    // rather than a pointless get-up. `variant === undefined` is the release path and touches
    // nothing — the decay must keep rising out of the pose it was actually in.
    if (entity.restVariant === undefined) entity.restVariant = variant;
    else if (variant !== entity.restVariant) entity.restVariantNext = variant;
    else entity.restVariantNext = undefined;
  }
  const v = entity.restVariant ?? variant ?? 0;
  if (v === 1) applyRestSprawl(entity, e, t);
  else applyRestCurl(entity, e, t);
}
