// ARM WEAPONS P1+P2 · THE GRIP — "squirrels hold, swing, guard with and CARRY their weapons."
//
// WHAT P2 ADDED, stated up front so the diff reads as three ideas rather than a pile of edits:
//  · THE BACK-STRAP replaces P1's vanish. A stowed weapon is no longer `visible = false`; it is
//    RE-PARENTED onto the body (gear-group style) at a diagonal across the back, so a climbing
//    squirrel visibly carries its sword and a drawn one has somewhere it came FROM. See THE STRAP.
//  · TAILSWEEP IS HELD. P1 shipped it stowed on the owner's list, against the plan's own
//    recommendation, and flagged the disagreement in this file. The plan was right — the body
//    spins 360° with the arm at rest, so a held weapon sweeps a real arc, which is exactly what
//    pineconeFlail's aoe niche wants. One entry of ABILITY_STOW flips it, as advertised.
//  · THE BLOCK WIRE IS LIVE. P1 wrote out a five-part patch and deliberately did NOT apply it,
//    because replicating `blocking` changes a wire SHAPE and that is an integrator's call. It is
//    applied now, on this wave's PROTO bump. See the closing section.
//
// WHAT WAS WRONG. The ARM RIG (actors.js createSquirrel, the makeArm block) gave every squirrel
// two real shoulder-pivoted limbs, and deliberately left the gear alone — its own header says
// "gear is untouched (weapons still ride the separate `gear` group)". So the weapon stayed BOLTED
// to a fixed body-local transform, `weapon.position.set(0.32, 0.42, 0.22)`. Measured against the
// real geometry: the right paw at rest sits at body-local (0.200, 0.060, 0.180), i.e. 0.323 from
// its own shoulder — and the weapon origin sat 0.382 from that paw at chonk 5. The sword was
// further from the paw than the paw was from the shoulder. It was not held; it hung in the air
// beside the squirrel, and it hung STILL: a walk stride swings the paw 0.276 fore/aft and 0.238
// up, and the weapon travelled zero. The gap was also chonk-dependent the wrong way (0.400 slim /
// 0.369 chonky), because the shoulder x rides bodyW and the weapon's x was a hardcoded constant.
//
// THE FIX IS A SCENE-GRAPH EDGE, NOT PER-FRAME MATH. applyGear now parents the weapon INTO the
// arm, at the paw's own offset from the shoulder — so the weapon rides every arm pose that exists
// and every arm pose written after this, for free, at zero per-frame cost, and the chonk drift
// collapses to exactly zero because the anchor's x is 0 and the arm group already carries
// `side * PAW_X * bodyW`. The precedent is already in the tree one limb over: the tail-charm is
// parented to entity.tail, not to `gear`, with its own `userData.isCharm` removal loop.
//
// THE ALTERNATIVE WAS REJECTED ON A MEASUREMENT, not on taste. "Keep the weapon on `gear` and copy
// the arm's world matrix each frame" has a guaranteed ONE-FRAME LAG: three.js refreshes
// matrixWorld inside renderer.render(), which runs AFTER animateSquirrel, so the copy reads last
// frame's arm. During the attack swing — the fastest arm motion in the game and the exact thing
// this module exists to sell — the weapon would trail the paw visibly, worse the harder the swing.
// The only cure is updateMatrixWorld(true) per entity per frame on two chains, i.e. paying CPU in
// a zone holding a dozen remotes plus companions plus patrols to reproduce what a parent edge does
// for free. If this file ever grows per-frame matrix work, that is the signal it has slid back to
// the rejected design.
//
// WHY ITS OWN MODULE, IMPORTING NOTHING. Identical rationale (and shape) to restpose.js: the pose
// branches live inline in main.js, which a Node test cannot load at all, so without the extraction
// there is no regression test — only eyeballing. test/gripposes.mjs imports THIS file plus the real
// actors.js under the three-hook and measures world-space grip-to-paw distance and blade clearance
// against the actual geometry. Nothing here may import anything, ever.
//
// DUAL-WIELD (owner decision, P1: design for it, build nothing). A late-game unlock is wanted
// eventually — the char.unlocks precedent (burrowdash / mastery). Nothing here is armR-hardcoded:
// makeGrip(side) is symmetric and the mirror is a real mirror, not a copy. The left-hand slot
// plugs in at exactly two places, both marked "DUAL-WIELD SEAM" below. P1 ships nothing visible.
//
// ARMOR (owner decision): hat and vest stay on `gear` — they are worn on the head and torso, which
// is what `gear` models, and both already flex correctly with headW/bodyW. If a future set wants
// pauldrons or bracers that ride the arms, that is this same re-parenting problem and the seam is
// the same one: tag the mesh, add a removal pass, parent it to the arm. See applyGear.

export const SHOULDER = Object.freeze({ x: 0.1456, y: 0.736, z: 0.018 });
export const ELBOW = Object.freeze({ x: 0.078, y: -0.185, z: 0.13 });  // from the shoulder, right side, at bodyW 1
export const ELBOW_Z_PER_BODYW = 0.15;
export const PAW = Object.freeze({ x: -0.125, y: -0.06, z: 0.19 });    // from the elbow, right side
export const GRIP_ANCHOR = Object.freeze({ x: PAW.x, y: PAW.y, z: PAW.z });
// The elbow group's offset from the shoulder for a side and a bodyW (what createSquirrel builds).
export function elbowOffset(side = 1, bodyW = 1) {
  return { x: side * ELBOW.x, y: ELBOW.y, z: ELBOW.z + ELBOW_Z_PER_BODYW * (bodyW - 1) };
}
// The paw's body-local position for a bodyW with the shoulder at rest and the elbow flexed by `flex`
// (rotation.x; 0 is the pose base every arm pose is tuned against, armpose.js REST_CURL the rest
// carriage a sqwirl is built and idles in): what the rig tests expect to measure.
export function pawRest(side = 1, bodyW = 1, flex = 0) {
  const e = elbowOffset(side, bodyW);
  const c = Math.cos(flex), s = Math.sin(flex);
  const py = PAW.y * c - PAW.z * s, pz = PAW.y * s + PAW.z * c;
  return { x: side * (SHOULDER.x * bodyW + PAW.x) + e.x, y: SHOULDER.y + e.y + py, z: SHOULDER.z * bodyW + e.z + pz };
}

// The grip point ON THE WEAPON is its mesh ORIGIN, not its bbox min. Deliberate: every archetype
// authors its handle around local y 0..0.10 and the rarity gem is merged in at local (0, 0.06, 0),
// so the origin is the pommel-ish end and the bbox min varies by -0.060..+0.065 across archetypes.
// Targeting the origin makes "the grip is in the paw" one number that means the same thing for all
// eleven silhouettes. Per-archetype anchors are P3.
export const GRIP_ON_WEAPON = Object.freeze({ x: 0, y: 0, z: 0 });

export const REST_GRIP = Object.freeze({ x: 0.9, z: 1.1 });
export const BOW_GRIP = Object.freeze({ x: 1.2, z: 0 }); // z is pre-mirror magnitude; see makeGrip

// DUAL-WIELD SEAM (1 of 2). Symmetric by construction: pass side = +1 for the right hand (the only
// hand P1 fills) or −1 for a future off-hand. The mirror flips the roll AND the anchor's x — which
// is 0 today, so it is a no-op, but it is written as `side * GRIP_ANCHOR.x` so that a future
// per-hand x offset mirrors instead of drifting one hand off the body.
export function makeGrip(side = 1, bow = false) {
  const R = bow ? BOW_GRIP : REST_GRIP;
  return {
    position: { x: side * GRIP_ANCHOR.x, y: GRIP_ANCHOR.y, z: GRIP_ANCHOR.z },
    rotation: { x: R.x, y: 0, z: -side * R.z },
  };
}

// ---------------------------------------------------------------------------
// THE STRAP — where a stowed weapon actually goes (P2)
// ---------------------------------------------------------------------------
// P1 stowed by HIDING (`visible = false`), the boomerang's own shipped idiom, and said so: "the
// hide costs a line and the socket costs a second transform plus art judgement, so the hide ships
// first and the back-stow is P2." This is that P2. A vanishing sword is a worse lie than a floating
// one — the squirrel is visibly unarmed for the whole climb and the weapon teleports back into the
// paw on release. Strapped, the climb reads as a squirrel with a sword on its back, and the draw
// reads as a draw.
//
// THE PARENT IS `gear`, NOT AN ARM, and that is the whole point: the strap must NOT ride the arm
// poses (an arm on the bark would drag the strapped weapon with it). `gear` is a child of `body`
// with no transform of its own, so a strap transform is body-local — the same space the hat and
// vest already live in. It therefore rides every BODY animation (idle bob, jump squash, the attack
// lunge, the tailsweep spin) for free, which is correct: a strapped weapon moves with the torso.
// It also means applyGear's existing `while (gear.children.length)` drain disposes a strapped
// weapon with no new cleanup code — the arm-drain loop covers the held case, this covers the other.
//
// THE FIT. Hilt over the RIGHT shoulder, blade angled down across the back to the lower left — the
// classic sheathe, and the one the right paw can plausibly reach over its own shoulder to draw.
// Fitted by grid search against the REAL torso: the back surface raycast at chonk 0/5/10 and the
// shaft sampled at 13 points per archetype, where
//     FLOAT = the shaft hanging off the fur behind the back
//     SINK  = the shaft buried inside the torso
//
// THE OBJECTIVE IS "SINK ≈ 0, THEN MINIMISE FLOAT", AND IT WAS NOT THE FIRST ONE TRIED. The
// obvious objective — minimise max(float, sink), i.e. hug the back as closely as possible — has a
// clean optimum (float 0.135 / sink 0.097 at (0.10, 0.70, −0.32)) and it is WRONG, which only the
// render showed. Hugging splits the error between hanging off and burying, so half the shaft ends
// up inside the fur; a squirrel is a sphere with an enormous tail up its back, so the buried half
// is occluded by the torso and the rest by the tail, and a slim weapon (twigSword is a 0.05×0.55
// bar in fur-brown) VANISHES at every camera angle except the rarest. That is P1's disappearing
// sword with extra scene-graph work — the exact thing this phase exists to delete. Forcing the
// whole shaft OUTSIDE the surface costs float (0.135 → 0.212) and buys the silhouette that makes
// the strap a thing you can see. Numbers, over 11 archetypes × chonk 0/5/10: sink ≤ 0.004 (i.e.
// nothing is in the fur), worst float 0.212 (the moonpiercer's pommel, whose mesh starts below its
// own origin), tail clearance ≥ 0.090, and both ends ≥ 0.509 from the 0.23 skull.
//
// WHAT IS STILL HONESTLY WEAK, so nobody re-derives it from scratch: from DEAD BEHIND the tail
// covers the strap almost completely, and from dead in front the torso does. That is correct
// occlusion, not a bug — but it means the strap reads on the three-quarter and side facings and
// not on two of the eight. Fixing that is not a transform tweak; it needs either a shorter tail
// pose while stowed or a per-archetype strap, and both are P3.
//
// THE ALTERNATIVE ORIENTATION WAS MEASURED, NOT ASSUMED. Tip-up-over-the-shoulder (hilt low-left,
// blade rising right) hugs marginally tighter but drops the nearest end-to-skull distance from
// 0.628 to 0.413 and the tail clearance from 0.187 to 0.071 — it buys 0.04 of hug for a blade that
// nearly grazes the tail root. Rejected on those two numbers.
//
// x AND z RIDE bodyW, y DOES NOT. The torso's back surface is almost exactly linear in bodyW
// (measured deepest-back z = -0.312 / -0.400 / -0.487 at bodyW 0.75 / 1.00 / 1.25), and its width
// scales the same way — so scaling both collapses the chonk drift the way the vest's
// `scale.x = bodyW` already does. Height does not scale with chonk (the torso grows outward, not
// taller), so y is a constant. A fixed z here would bury the strap in a chonky back and float it
// off a slim one — the exact bug this lane deleted from the GRIP.
export const STRAP = Object.freeze({ x: 0.10, y: 0.72, z: -0.38, rx: -0.2, rz: 2.35 });

// DUAL-WIELD SEAM (1b of 2). Same mirror contract as makeGrip: side = -1 puts the hilt over the
// LEFT shoulder with the blade crossing down-right, so two strapped weapons would make an X rather
// than stacking in one place. bodyW comes from the entity (applyGear already reads it for the vest
// and hat); it defaults to 1 for a rig built without proportions.
export function makeStrap(side = 1, bodyW = 1) {
  return {
    position: { x: side * STRAP.x * bodyW, y: STRAP.y, z: STRAP.z * bodyW },
    rotation: { x: STRAP.rx, y: 0, z: side * STRAP.rz },
  };
}

// ---------------------------------------------------------------------------
// VISIBILITY AND MOUNT — one setter, two independent reasons, and now a place to go
// ---------------------------------------------------------------------------
// P1's two-reason setter stays exactly as it was, and its REASONS keep their meaning — only what
// STOW *does* changed. Two things own the same weapon mesh and they overlap in time:
//
//   · THROWN  (net.js's boomerang path, a 720 ms setTimeout) still HIDES. A boomerang in flight is
//     drawn by fx as a separate spinning prop; the one in the paw must not also be on screen.
//   · STOWED  (the pose path, every frame, from isStowed) no longer hides — it MOVES the mesh to
//     the back strap, and un-stowing moves it back to the paw.
//
// Keeping them as two named reasons is still what makes the overlap safe, and it is now a stronger
// argument than in P1, not a weaker one: throw a boomerang, start climbing inside the window, and
// the 720 ms timer un-hides a weapon that is by then correctly strapped to the back rather than
// popping it into a paw on the bark. Neither path writes `.visible` or `.parent` directly.
//
// THE MOUNT SWAP IS EDGE-TRIGGERED. `setWeaponStowed` runs for every squirrel every frame, so the
// re-parent happens only when the bit actually CHANGES — a scene-graph edit per transition, not per
// frame. (If this ever starts re-parenting unconditionally, that is the same "slid back to
// per-frame matrix work" signal the header warns about.)
function refreshWeaponVisible(weapon) {
  const u = weapon.userData;
  weapon.visible = !u.thrown;
}
// Park the mesh on whichever mount its `stowed` bit calls for. Imports nothing: three.js's
// `parent.add(child)` detaches from the previous parent by itself, and position/rotation are
// plain setters — so grip.js stays the dependency-free module test/gripposes.mjs can load.
function mountWeapon(entity, weapon) {
  const side = weapon.userData.heldSide || 1;
  // THE HAND is the elbow group (forearm + paw), so the weapon rides the elbow flex as well as the
  // shoulder. A rig built without an elbow falls back to the shoulder group.
  const hand = side < 0 ? (entity.elbowL || entity.armL) : (entity.elbowR || entity.armR);
  // ARMLESS ENTITIES (prop/sign NPCs, anything built without the rig) keep their weapon at the
  // legacy torso anchor applyGear gave them, and stow is a no-op for them — nothing on such an
  // entity ever poses an arm, so there is no pose to get out of the way of. Degrade, never move it
  // somewhere nobody fitted.
  if (!hand || !entity.gear) return;
  const m = weapon.userData.stowed ? makeStrap(side, entity.bodyW ?? 1) : makeGrip(side, !!weapon.userData.bow);
  (weapon.userData.stowed ? entity.gear : hand).add(weapon);
  weapon.position.set(m.position.x, m.position.y, m.position.z);
  weapon.rotation.set(m.rotation.x, m.rotation.y, m.rotation.z);
  // back in the hand, it lies where the hand closed on it when it was put on (actors.js applyGear)
  const inHand = weapon.userData.inHand;
  if (inHand && !weapon.userData.stowed) weapon.position.set(inHand.p[0], inHand.p[1], inHand.p[2]);
  // A hilt reaches below the paw now, and on the back that end lay in the tail's fur when it swayed: a strapped
  // weapon rides up its own length by as much as it hangs below the grip (all but the 0.015 the first ones left).
  if (weapon.userData.stowed && weapon.geometry) {
    if (!weapon.geometry.boundingBox) weapon.geometry.computeBoundingBox();
    const up = Math.max(0, Math.min(0.12, 0.015 - weapon.geometry.boundingBox.min.y)), { x, z } = m.rotation;
    weapon.position.x -= Math.sin(z) * up; weapon.position.y += Math.cos(z) * Math.cos(x) * up; weapon.position.z += Math.cos(z) * Math.sin(x) * up;
  }
  if (entity.tail && entity.tailRest) entity.tail.position.z = tailRestZ(entity);
  stampMount(weapon);
}
// The full tail stands close against the back: with something strapped there its root moves back to make room.
export const STRAP_ROOM = 0.075;
export const tailRestZ = (entity) => entity.tailRest.z - (entity.weaponMesh?.userData.stowed ? STRAP_ROOM : 0);
// The mount's own transform, stamped on the weapon (the weapons build): motion.js resetPose puts the
// weapon back on it every frame before the poses run, since weaponpose.js turns it in the paw.
export function stampMount(weapon) {
  weapon.userData.mount = { p: [weapon.position.x, weapon.position.y, weapon.position.z], r: [weapon.rotation.x, weapon.rotation.y, weapon.rotation.z], paw: weapon.userData.stowed ? null : weapon.userData.inHand || null };
}
export function setWeaponStowed(entity, on) {
  const w = entity?.weaponMesh;
  if (!w) return;
  const next = !!on;
  if (w.userData.stowed !== next) {
    w.userData.stowed = next;
    mountWeapon(entity, w);
  }
  refreshWeaponVisible(w);
}
export function setWeaponThrown(entity, on) {
  const w = entity?.weaponMesh;
  if (!w) return;
  w.userData.thrown = !!on;
  refreshWeaponVisible(w);
}

// ---------------------------------------------------------------------------
// THE STOW TABLE — the one bit every pose needs, derived in ONE place
// ---------------------------------------------------------------------------
// Re-parenting has no escape hatch: the weapon inherits EVERY arm pose whether that pose wants one
// or not, and several existing poses actively don't (measured: at /pointright, 6 of the 11 weapon
// archetypes put their tip 0.178–0.213 from the head centre, inside the 0.23 skull). That forced
// completeness is a feature — the decision each pose needs is exactly one bit, held or stowed, and
// this is the single readable list of which is which. A flag scattered across the ~25 branches of
// animateSquirrel is how that list rots.
//
// THE RULES, and why each one:
//  · CLIMB   — both paws are demonstrably on the bark (the climb branch poses them there).
//  · GLIDE   — both arms ARE the wings; the codebase already treats this as hands-full (main.js
//              forces blocking off mid-glide "because both paws are wings").
//  · EMOTES  — ALL of them (owner decision). The alternative was fitting a per-pose orientation for
//              six raised-arm emotes × eleven archetypes to keep blades out of the skull, for a
//              social pose. This also covers the two lie-down naps (`sleep` / `curlnap`) and any
//              variant of them, which matters because a sword riding into the sleeping BALL is the
//              worst read available — and it covers every emote written after this by default,
//              which is the property a hand-written emote list would not have.
//  · BELLYFLOP and ACORN-THROW — the flop plants a blade in the ground at the impact frame; the
//              acorn-throw's throwing arm IS the weapon arm, and an off-hand swap is P3.
//
// HELD abilities, and why each:
//  · BITE      — a mouth attack with the arm left at rest, so nothing swings the blade anywhere.
//  · TAILSWEEP — P2 FLIPS THIS, restoring the plan's original recommendation over P1's shipped
//              stow. The tailsweep branch spins the BODY 360° and never touches an arm, so a held
//              weapon rides the spin and carves a real horizontal arc at paw height — the single
//              best-looking thing a held weapon can do in this game, and a literal match for
//              pineconeFlail's `vs:{aoe:1.2}`. Stowing it threw that away to buy nothing: measured
//              across all eleven archetypes × chonk 0/5/10 through the whole spin, the nearest
//              blade tip to the skull is 0.560 against a 0.23 radius, and no tip drops below the
//              squirrel's own lowest point. There was no clearance problem to avoid.
// HELD, with no work at all: idle, walk/run, charge crouch, jump, block (the guard is the pose
// whose whole point is the weapon), pointleft (armL only), and every dance / cheer / bow / sit /
// shrug / flip / fidget — except those are emotes, so they stow too.
export const ABILITY_STOW = Object.freeze(['bellyflop', 'acorn-throw']);

// Derive the stow bit from the SAME state object animateSquirrel poses from — so the grip can never
// disagree with the pose. Every field is optional: remote players carry a subset, companions carry
// almost none, and patrol NPCs carry only `moving`. MISSING MUST READ AS HELD, never as
// undefined-stow, or a hired sqwarrior's sword vanishes because its state object has no emote field.
export function isStowed(st) {
  if (!st) return false;
  if (st.climbing || st.gliding) return true;
  if (st.emoteKind) return true;
  if (st.abilityKind && st.abilityAnimT !== undefined && st.abilityAnimT < 1
      && ABILITY_STOW.includes(st.abilityKind)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// THE ATTACK SWING — the visible payoff
// ---------------------------------------------------------------------------
// Today the attack moves only the BODY (a forward lunge plus a pitch) and the arms carry on with
// the idle/walk cycle set immediately above it. So a "swing" was a squirrel leaning forward past a
// stationary sword. This drives armR off the same attackAnimT, layered OVER the body lunge (which
// supplies the weight) rather than instead of it.
//
// THE WINDOW IS 333 ms. attackAnimT advances at dt*3 on both the local and remote paths, so the
// whole swing is ~20 frames at 60 Hz. The plan flagged that a three-beat read might not fit. It
// does, but only just, and only with this split:
//
//     anticipate  0.00 → 0.25   ( 83 ms, ~5 frames)  cock up and BACK, accelerating (u²)
//     strike      0.25 → 0.50   ( 83 ms, ~5 frames)  chop through, decelerating hard (1−(1−u)³)
//     settle      0.50 → 1.00   (167 ms, ~10 frames) ease back into the live idle/walk pose
//
// The strike LANDS AT a = 0.50, which is exactly where the existing body lunge peaks
// (sin(a·π)) — so the arm's contact frame and the body's weight frame are the same frame. That
// alignment is what makes 83 ms read as a hit rather than a twitch; an anticipate/strike split that
// drifted off the body peak read as two separate motions at this speed. Five frames of anticipation
// is genuinely thin — it reads as a SNAP back rather than a wind-up, which is the correct choice at
// this duration (a slow wind-up needs ~150 ms and the window will not pay for it). If the swing is
// ever given a longer window, widen `ANTICIPATE` first.
//
// The eases are not decoration. u² on the way up puts most of the cock-back in the last two frames,
// so the arm leaves the base pose smoothly instead of jumping off it; 1−(1−u)³ on the way down
// front-loads the strike so the fastest frames are the contact frames.
export const SWING = Object.freeze({
  ANTICIPATE: 0.25,       // end of beat 1
  STRIKE: 0.50,           // end of beat 2 == the body lunge's peak
  // Cocked overhead and back. x -2.55 swings the paw up over the shoulder. The y numbers the old
  // comment quoted here (paw rising 0.06 to 0.68 past a 0.36 shoulder) were PRE-RIG: they measured
  // the fused paw, which sat on the ground in front of the belly. On the limb rig the shoulder is
  // at body-local y 0.54 and this windup lifts the paw to y 0.84, level with the head.
  // LIMB RIG FIX: the roll was z -0.34, which on this rig is INBOARD (positive z rolls the RIGHT
  // arm outward; the old sign predates the jointed limb, and the comment calling it "the outward
  // roll" was simply wrong about the geometry). Measured against the head ellipsoid (centre
  // 0, 0.88, 0.14, radii 0.23 / 0.22 / 0.24), z -0.34 put the cocked paw at (0.17, 0.82, 0.07),
  // normalised radius 0.83: INSIDE the skull. The paw disappeared into the head for the whole
  // anticipate beat. The cock now rolls OUT (z +0.55, paw at (0.36, 0.84, 0.08), radius 1.60,
  // clear), which is also what an overhead chop actually does: up and away from the head, then
  // down and across. The chop still finishes inboard RELATIVE to the cock, because strike z is
  // +0.30, a roll back toward the centre line.
  // `e` is the ELBOW of the limb rig: cocked = curled tighter than the rest bend, so the blade
  // sits back over the shoulder; the chop EXTENDS it, which is what turns a shoulder pump into a
  // swing.
  windup: Object.freeze({ x: -2.55, z: 0.55, e: -0.35 }),
  // Follow-through: down, and rolled back toward the centre line from the cock, which is what
  // stops it reading as a vertical pump. The body is pitched 0.5 forward at this instant, so a
  // near-rest shoulder angle already points the blade down-and-forward in world space.
  strike: Object.freeze({ x: 0.38, z: 0.30, e: 0.5 }),
  // DUAL-WIELD SEAM (2 of 2). armL currently gets a small opposing BRACE — a real swing torques the
  // whole chest, and without it the arm reads as detached from the squirrel. When an off-hand
  // weapon exists, this is where its own (phase-offset) swing replaces the brace.
  brace: Object.freeze({ x: 0.30, z: -0.16, e: -0.15 }),
});

const lerp = (a, b, f) => a + (b - a) * f;
const smooth = (v) => v * v * (3 - 2 * v);

// Returns the armR rotation for swing progress `a` (0..1), blended off the caller's CURRENT base
// pose (the live idle breath or walk swing: shoulder x/z and elbow e) so the settle beat lands back
// on a moving target instead of snapping to a constant. Pure — no THREE, no side effects, so the
// test can sweep it.
export function swingArmR(a, baseX = 0, baseZ = 0, baseE = 0) {
  if (a < SWING.ANTICIPATE) {
    const u = a / SWING.ANTICIPATE;
    const e = u * u;                                  // slow off the base, snapping to the top
    return { x: lerp(baseX, SWING.windup.x, e), z: lerp(baseZ, SWING.windup.z, e), e: lerp(baseE, SWING.windup.e, e) };
  }
  if (a < SWING.STRIKE) {
    const u = (a - SWING.ANTICIPATE) / (SWING.STRIKE - SWING.ANTICIPATE);
    const e = 1 - (1 - u) * (1 - u) * (1 - u);        // fastest at contact, decelerating into it
    return { x: lerp(SWING.windup.x, SWING.strike.x, e), z: lerp(SWING.windup.z, SWING.strike.z, e), e: lerp(SWING.windup.e, SWING.strike.e, e) };
  }
  const u = (a - SWING.STRIKE) / (1 - SWING.STRIKE);
  const e = smooth(u);
  return { x: lerp(SWING.strike.x, baseX, e), z: lerp(SWING.strike.z, baseZ, e), e: lerp(SWING.strike.e, baseE, e) };
}

// The off-hand brace, on the same envelope (peaks with the strike, gone by the end of the settle).
export function swingArmL(a, baseX = 0, baseZ = 0, baseE = 0) {
  const s = Math.sin(Math.min(1, Math.max(0, a)) * Math.PI); // 0 → 1 → 0
  return { x: baseX + SWING.brace.x * s, z: baseZ + SWING.brace.z * s, e: baseE + SWING.brace.e * s };
}

// ---------------------------------------------------------------------------
// THE BLOCK GUARD
// ---------------------------------------------------------------------------
// The block branch hunkers the body low and curls the tail over the back — and leaves both arms at
// rest, so a blocking squirrel guarded with its paws hanging at its sides. The weapon comes up
// ACROSS the body: armR raised and rolled inboard, armL braced just outside it.
//
// Measured at chonk 0/5/10 with all eleven archetypes across the quiver: the closest blade tip to
// the head centre is 0.536 (pineconeLobber at chonk 0), against a 0.23 skull — every archetype
// clears by more than the skull's own radius. HONESTLY: head clearance did NOT choose the roll
// direction. Sampling the same sweep at z = −0.46 / 0 / +0.46 gives 0.538 / 0.540 / 0.528 — a 0.012
// spread, i.e. nothing. The inboard roll is a READ decision (the weapon crosses the CHEST, which is
// what a guard looks like); outboard would have cleared the skull just as well and looked like a
// squirrel holding a sword out to one side. Recorded so the next person does not "fix" a clearance
// problem that was never the reason.
//
// P2: THIS POSE NOW REPLICATES. P1 shipped it local-only — `blocking` was not a snapshot element
// and the remote call site did not forward the field, so nobody else saw your guard go up. The
// prepared five-part patch at the foot of this file is applied in this branch; the section is kept
// (rewritten as LANDED) because the reasoning for the event+element PAIR is the thing worth reading
// next time something needs replicating, not the patch itself.
export const GUARD = Object.freeze({
  armR: Object.freeze({ x: -1.30, z: -0.46, e: -0.25 }),   // up and rolled IN, elbow curled, weapon across the chest
  armL: Object.freeze({ x: -1.05, z: 0.34, e: -0.15 }),    // off paw braced just outside it
  quiver: 0.05,                                            // rides the block branch's existing tail-quiver clock
});
export function guardArmR(q = 0) { return { x: GUARD.armR.x + q * GUARD.quiver, z: GUARD.armR.z, e: GUARD.armR.e }; }
export function guardArmL(q = 0) { return { x: GUARD.armL.x - q * GUARD.quiver, z: GUARD.armL.z, e: GUARD.armL.e }; }

// THE GUARD TAIL — the pose's other half, and the one the owner actually reported: "tail goes
// through head when guarding". It did, literally and at every tail style and every chonk. The
// shipped numbers were tail.rotation.set(0.85, 0, q * 0.05) under a body pitched 0.2 FORWARD, and
// a tail's rest direction is already up-and-a-little-back, so 0.85 + 0.2 swung the whole mast over
// the crown and down into the face. Measured the way PR #170's finisher measured a blade — every
// tail vertex through localToWorld, tested against the HEAD ELLIPSOID actors.js actually builds
// (centre body-local (0, 0.88, 0.14), radii 0.23 × (cheekX, 0.95, 1.05·cheekZ)) — the deepest tail
// vertex sat 0.95 of the way from the head's surface to its CENTRE on 18 of 18 style × chonk
// combinations. That is not grazing; that is the tail occupying the skull.
//
// THE FIX IS A ROLL, NOT A RETREAT. Dropping the pitch alone does not clear it: the tail is a tall
// mass rooted directly behind the head, so at every pitch from 0.85 down to 0.15 some part of it is
// still inside the skull (swept at 0.1 rad steps; worst penetration never fell below 0.36). What
// clears it is CANTING THE TAIL OFF THE SPINE — z is the only channel with lateral authority, the
// same finding armpose.js's CLIMB pose recorded about the paws — and it is also the better read:
// the tail comes up and ACROSS as a broad buckler beside the shoulder, which is what a guard is,
// instead of standing straight up behind the head like a flagpole.
//
// x 0.10 keeps a real forward curl over the back (0.30 rad of world pitch past rest once the body's
// own 0.2 is added) and z 0.58 swings the broad face out to the guard side. Deepest penetration
// over all 6 tail styles x chonk 0/5/10 x cheeks 0/5/10 x the whole quiver: 0.000 of the head
// ellipsoid, i.e. NO tail vertex is inside the skull at any point of the animation — better than
// the REST pose itself (0.608 at the curved tail, chonk 0), which is the bar test/gripposes.mjs
// pins. The quiver rides z, as it always did.
export const GUARD_TAIL = Object.freeze({ x: 0.10, z: 0.58, quiver: 0.05 });
export function guardTail(q = 0) { return { x: GUARD_TAIL.x, y: 0, z: GUARD_TAIL.z + q * GUARD_TAIL.quiver }; }

// ---------------------------------------------------------------------------
// LANDED IN P2 — replicating the block (the ONE wire change in the whole ARM WEAPONS plan)
// ---------------------------------------------------------------------------
// Nothing else about the grip touches the wire, and that is worth restating so nobody bumps PROTO
// defensively for the next grip change: everything else the grip depends on already reaches every
// client (equipSummary ships {w,h,b,c} in the welcome payload and on every inventory settle;
// moving/climbing/gliding are snapshot elements 6/9/10; swings, abilities and emotes all arrive as
// their own additive events). The back-strap and the tailsweep flip are pure client render.
//
// WHY BOTH HALVES, EVENT *AND* ELEMENT. The climb is the model, not an analogy: server/game.js
// broadcasts an immediate `{t:'ev', k:'climb', id, on}` for the INSTANT and carries `p.climbing` as
// snapshot element 9 for the STATE. The event is the latency truth — a client sees it the moment it
// happens rather than up to a snapshot tick (100 ms) later; the element is the reconciler — a
// client that joined late, or dropped the event under backpressure, still converges. PvP is why the
// event half is not optional: seeing a guard go up fast is the difference between a readable duel
// and a guess. And the reconciler is why the event half can be cheap — see below.
//
// WHAT LANDED, and where to look:
//   (a) server/game.js snapshot p-array — an ELEVENTH element, `p.blocking ? 1 : 0`, after gliding.
//   (b) server/game.js handleMove — a TRANSITION-ONLY `{t:'ev', k:'block', id, on}` broadcast.
//       Transition-only is load-bearing, not tidiness: handleMove runs at client input rate (tens
//       of hertz per player), so an unconditional broadcast would put a zone-wide message per
//       player per input frame on the wire for the entire duration of a held guard — a storm that
//       scales with population × guard time. test/gripposes.mjs pins it: 20 held-block moves emit
//       exactly one event.
//   (c) public/js/net.js — element 11 into `rp.blocking` beside `rp.gliding`, plus a `case 'block':`
//       in the ev switch. The snapshot reconciles every tick, so a dropped event self-heals.
//   (d) public/js/main.js remote call site — `blocking: rp.blocking` forwarded to animateSquirrel.
//   (e) shared/proto.js — bumped, because (a) changes a wire SHAPE.
//
// THE ONE THING (b) DELIBERATELY DOES NOT COVER. `p.blocking` is also cleared from four places that
// are not handleMove: the stamina floor in damagePlayer, the glide clamp, the climb latch, and the
// glide entry. None of them broadcast, on purpose — three of them (climb, glide) put the player in
// a pose that outranks the guard branch in animateSquirrel anyway, and all four are reconciled by
// element 11 within one snapshot tick. Adding a broadcast at each site would be four more places to
// keep in sync for at most 100 ms of a pose nobody is looking at. If a future clear happens
// somewhere a stale guard would be VISIBLE for that tick, broadcast there too rather than making
// (b) unconditional.
//
// COMPATIBILITY. (a) is additive — an old client destructuring ten elements ignores an eleventh —
// and (b) is an additive event kind an old client's switch drops on the floor. So the server half
// is safe to deploy ahead of the client half; the bump exists because the repo's rule is that any
// changed message shape bumps it, and because a NEW client against an OLD server would otherwise
// silently never see a guard.
