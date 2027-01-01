// ARM WEAPONS P1+P2 · THE GRIP, measured against the real geometry.
//
// WHAT P2 ADDED HERE. Three behaviours flipped, and each one gets a PROVEN-FAIL of its own next to
// the assertion that replaces it — because a flipped behaviour is the one kind of change a test
// suite can bless silently:
//   · §4  tailsweep moved from the STOW set to the HELD set (and into §2's swept pose table, so the
//         held claim is measured against real geometry rather than asserted as a list membership).
//   · §5  STOW no longer HIDES, it RE-MOUNTS. The old `stowed → !visible` expectation is pinned as
//         a proven-fail, and the mount (which parent, which transform) is what is asserted now.
//   · §8  THE BACK STRAP — new. The weapon must sit ON the back at every chonk, not inside it and
//         not floating off it, and must clear the tail it is strapped in front of.
//   · §9  THE BLOCK WIRE — new, and the one section that is not geometry at all. It boots the real
//         server modules in-process (test/flows.js's harness, not a browser hook) because the thing
//         under test is a wire SHAPE and a broadcast RATE, neither of which any client-side module
//         can observe. It lives in this file rather than its own because it is the same feature:
//         the guard pose above is worthless to everyone but its owner without it.
//
// WHY THIS FILE EXISTS. A grip bug is invisible to every wire test in the suite — exactly like the
// X-8 lie-down curl was, which is why public/js/restpose.js is a dependency-free module and
// test/restcurl.mjs measures the pose against real tail geometry. public/js/grip.js follows that
// precedent for the same reason: main.js cannot be loaded by a Node test at all, so without the
// extraction there is no regression here, only eyeballing. This file imports grip.js and the REAL
// actors.js under the three-hook and measures world-space positions off the meshes the client
// actually builds.
//
// PROVEN-FAIL FIRST (the restcurl.mjs discipline). Section 1 applies the SHIPPED pre-grip numbers
// and asserts they are BROKEN — the bolted anchor leaves the sword 0.40/0.38/0.37 from the paw, and
// a naive re-parent (paw anchor, authored roll, no per-pose intent) spears six of the eleven
// archetypes through the skull at /pointright. If section 1 ever passes, this test is measuring the
// wrong thing and section 2 is passing vacuously.
//
// A NOTE ON THE POSE TABLE. The pose branches themselves live inline in animateSquirrel, which this
// test cannot import — so the POSES table below RE-STATES those branches' arm and body transforms.
// That duplication is deliberate and bounded: it is the only way to measure a pose against real
// geometry from Node, and it is the same trade restcurl.mjs makes. It is kept honest by taking the
// numbers that MATTER — the swing envelope, the guard, the stow list — from grip.js itself rather
// than re-typing them, so the parts under test are never duplicated, only the surrounding poses
// that grip.js does not own. If an existing pose's arm rotations are retuned in main.js and not
// here, this test measures a pose the game no longer plays; the table names its source lines.
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);

const { createSquirrel, applyGear } = await import('../public/js/actors.js');
const G = await import('../public/js/grip.js');
const THREE = await import('../public/vendor/three/three.module.js');
const FACE = await import('../shared/facegeom.js'); // the head ellipsoid's own proportions, for §2b's tail-vs-skull measure

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// Every weapon archetype actors.js applyGear can draw, including `rootpiercer` — which used to have
// no branch of its own and fell through to the oakCrusher fallback (measured here anyway, because
// that was what it rendered as). CX-ART-3 gave it a real root-pike branch, so the entry below now
// measures its own geometry; §1's pin and §8's float band both moved with it, on purpose.
// BGS-ART added the four BOSS-SET weapons — `bogtooth`, `thornward`, `silkspinner`, `stormtalon`.
// They belong in this list for the same reason `rootpiercer` did: each now has a branch of its own
// in applyGear, so each is a real silhouette the grip, the pose sweep and the back strap have never
// measured. The Stormtalon in particular is the one that had to be measured — it is the game's
// longest-reaching new blade and it was authored against §8's 0.26 float band on purpose.
const ARCH = ['twigSword', 'thornDagger', 'acornMace', 'pineconeFlail', 'acornSling', 'twigBow',
  'pineconeLobber', 'boomerang', 'moonpiercer', 'oakCrusher', 'rootpiercer',
  'bogtooth', 'thornward', 'silkspinner', 'stormtalon'];
const ALL_ARCH = [...ARCH, 'shadepiercer', 'shadetooth', 'amberFang', 'thistleBow', 'geodeMaul', 'emberThorn', 'duskBow'];
const CHONKS = [0, 5, 10];

const HEAD_LOCAL = new THREE.Vector3(0, 1.02, 0.16);
const HEAD_R = 0.31;
const NECK_LOCAL = new THREE.Vector3(0, 0.896, 0.0224); // actors.js NECK: the head group's pivot, which headS scales about
const HEAD_MARGIN = 0.05;   // the plan's required clearance beyond the skull
const GRIP_BAND = 0.06;     // ~⅔ of the paw ellipsoid's own 0.09 radius: "in the paw" is not opinion

const AP = await import('../public/js/armpose.js');
const handOf = (arm) => arm.children.find((c) => c.userData.isElbow) || arm;
const pawOf = (arm) => handOf(arm).children.find((c) => c.userData.isPaw);
const heldOf = (arm) => handOf(arm).children.find((c) => c.userData.isHeld);
const setArms = (sq, p) => {
  sq.armR.rotation.set(p.r.x, p.r.y || 0, p.r.z); sq.armL.rotation.set(p.l.x, p.l.y || 0, p.l.z);
  sq.elbowR.rotation.set(p.r.e || 0, 0, 0); sq.elbowL.rotation.set(p.l.e || 0, 0, 0);
};
// SQWIRL BODY: a front paw answers with its ANCHOR (userData.anchor: the hand's point, where the grip
// puts the weapon's origin), not its bounding-box centre; the real forepaw is a hand whose box
// centre sits wherever its fingers curl. For the old ellipsoid paw the two were the same point.
const worldCenter = (m, root) => { root.updateMatrixWorld(true); if (m.userData.anchor) return m.localToWorld(m.userData.anchor.clone()); m.geometry.computeBoundingBox(); return m.localToWorld(m.geometry.boundingBox.getCenter(new THREE.Vector3())); };
const WPH = await import('../public/js/weaponpose.js');
const MOTION = await import('../public/js/motion.js');
const worldHold = (m, root) => { root.updateMatrixWorld(true); return m.localToWorld(new THREE.Vector3(0, WPH.holdOf(m).y, 0)); };
const worldOrigin = (m, root) => { root.updateMatrixWorld(true); return m.localToWorld(new THREE.Vector3(0, 0, 0)); };
// The blade TIP: the far end of the mesh along its own local +Y, which is the axis every archetype
// is authored along (handle at the origin, blade/head growing up +Y).
// (THE WEAPONS BUILD: the flail's head hangs off the haft on its own pivot now; its far end is the head's.
// At the pivot's rest the head sits where the merged one did, so every pin below measures the same point.)
const worldTip = (m, root) => {
  root.updateMatrixWorld(true);
  const h = m.userData.flailHeadMesh;
  if (h) { h.geometry.computeBoundingBox(); return h.localToWorld(new THREE.Vector3(0, h.geometry.boundingBox.max.y, 0)); }
  m.geometry.computeBoundingBox(); return m.localToWorld(new THREE.Vector3(0, m.geometry.boundingBox.max.y, 0));
};
// the arm whose paw holds the weapon (the bow is in the off paw since the weapons build)
const weaponArm = (sq) => (sq.weaponMesh && sq.weaponMesh.parent === sq.elbowL ? sq.armL : sq.armR);

// ---- 0. THE ANCHOR MIRRORS actors.js -------------------------------------
// grip.js restates createSquirrel's SHOULDER / ELBOW / PAW so it can import nothing. Prove the
// duplication has not drifted by measuring the real rig rather than reading the constants: an
// unarmed default squirrel's paw must sit exactly where grip.js's pawRest predicts, at every chonk.
{
  const sq = createSquirrel();
  const p = worldCenter(pawOf(sq.armR), sq.group);
  const R = G.pawRest(1, 1, AP.REST_CURL); // the cuteness pass: a sqwirl is built in the rest carriage (armpose.js REST_CURL)
  ok(near(p.x, R.x, 1e-6) && near(p.y, R.y, 1e-6) && near(p.z, R.z, 1e-6),
    `grip.js SHOULDER+ELBOW+PAW mirror actors.js — paw measured at (${p.x.toFixed(3)}, ${p.y.toFixed(3)}, ${p.z.toFixed(3)})`);
  ok(near(sq.armR.position.x, G.SHOULDER.x) && near(sq.armR.position.y, G.SHOULDER.y) && near(sq.armR.position.z, G.SHOULDER.z),
    'grip.js SHOULDER mirrors actors.js (the shoulder group pivot)');
  ok(near(sq.elbowR.position.x, G.ELBOW.x) && near(sq.elbowR.position.y, G.ELBOW.y) && near(sq.elbowR.position.z, G.ELBOW.z),
    'grip.js ELBOW mirrors actors.js (the elbow group pivot)');
  // The grip is HAND-LOCAL, so chonk-freeness is measured: the handle lies at one place in the hand
  // (HAND_HOLD from the wrist, inside the band) whatever the body's width.
  const inHand = Math.hypot(WPH.HAND_HOLD.x, WPH.HAND_HOLD.y, WPH.HAND_HOLD.z);
  for (const chonk of CHONKS) {
    const c = createSquirrel({ chonk });
    applyGear(c, { w: ['twigSword', 1] });
    const gap = worldCenter(pawOf(c.armR), c.group).distanceTo(worldHold(heldOf(c.armR), c.group));
    ok(Math.abs(gap - inHand) < 1e-6 && gap < GRIP_BAND, `the handle lies in the palm at chonk ${chonk}, ${gap.toFixed(4)} from the wrist: the grip is chonk-free`);
  }
  ok(!('bodyW' in G.GRIP_ANCHOR) && near(G.GRIP_ANCHOR.x, G.PAW.x) && near(G.GRIP_ANCHOR.y, G.PAW.y) && near(G.GRIP_ANCHOR.z, G.PAW.z),
    'the grip anchor IS the paw offset from the elbow, a hand-local limb constant with no bodyW term');
  const l = G.makeGrip(-1), r = G.makeGrip(1);
  ok(near(l.rotation.z, -r.rotation.z) && near(l.position.y, r.position.y) && near(l.position.z, r.position.z),
    'makeGrip(side) is a real MIRROR (the dual-wield seam is symmetric, not armR-hardcoded)');
}

// How far a point is from the skull AS DRAWN, told as HEAD_R + its clearance: the head mesh's own ellipsoid
// (half width 0.296 at cheeks 5, 0.309 high, 0.355 long), carried out from the neck by headS (a chonky head is bigger).
const SKULL_E = new THREE.Vector3(0.296, 0.309, 0.355);
function skull(sq, p) {
  const hs = sq.headS || 1, v = sq.body.worldToLocal(p.clone()).sub(NECK_LOCAL).addScaledVector(HEAD_LOCAL.clone().sub(NECK_LOCAL), -hs);
  const q = Math.hypot(v.x / SKULL_E.x, v.y / SKULL_E.y, v.z / SKULL_E.z) / hs;
  return HEAD_R + v.length() * (1 - 1 / Math.max(q, 1e-6));
}

// (an armed sqwirl nobody animates is built carrying its weapon now; these two baselines are of the bare rig)
const bare = (sq) => { for (const g of [sq.armR, sq.armL, sq.elbowR, sq.elbowL]) g.rotation.set(0, 0, 0); };
// ---- 1. PROVEN-FAIL: the two baselines this work replaces -----------------
console.log('\n  -- proven-fail baselines (these MUST fail the bands; if they pass, the test is wrong) --');
{
  const EXPECT = { 0: 0.278, 5: 0.261, 10: 0.255 };
  for (const chonk of CHONKS) {
    const sq = createSquirrel({ chonk });
    applyGear(sq, { w: ['twigSword', 1] });
    const w = heldOf(sq.armR);
    bare(sq); w.parent.remove(w); sq.body.add(w);   // put it back where it used to live
    w.position.set(0.32, 0.42, 0.22); w.rotation.set(0, 0, -0.5);
    const gap = worldCenter(pawOf(sq.armR), sq.group).distanceTo(worldOrigin(w, sq.group));
    ok(Math.abs(gap - EXPECT[chonk]) < 0.002 && gap > GRIP_BAND,
      `BASELINE A chonk ${chonk}: the bolted weapon sits ${gap.toFixed(3)} from the paw (pinned ${EXPECT[chonk]}, band is ${GRIP_BAND})`);
  }
  // ...and the drift itself: 0.031 of spread that the arm-local anchor deletes entirely.
  const gaps = CHONKS.map((chonk) => {
    const sq = createSquirrel({ chonk });
    applyGear(sq, { w: ['twigSword', 1] });
    const w = heldOf(sq.armR); bare(sq); w.parent.remove(w); sq.body.add(w);
    w.position.set(0.32, 0.42, 0.22);
    return worldCenter(pawOf(sq.armR), sq.group).distanceTo(worldOrigin(w, sq.group));
  });
  // LIMB RIG: the spread shrank with the paw's move (0.031 -> 0.019) but it is still there, and the
  // slim squirrel is still the furthest from its sword; the band moves with the measurement.
  // SQWIRL BODY: on the chest-held rest it is now the CHONKY squirrel that is furthest (0.271); the
  // claim is the dependence on chonk, which the arm-local anchor removes, not which end is worse.
  ok(Math.max(...gaps) - Math.min(...gaps) > 0.015,
    `BASELINE A: the gap is chonk-DEPENDENT (spread ${(Math.max(...gaps) - Math.min(...gaps)).toFixed(3)}) — a body-fixed anchor drifts off the paw as chonk moves it`);

  const SKULL = { twigSword: 0.149, thornDagger: 0.125, acornMace: 0.186, pineconeFlail: 0.199, twigBow: 0.127, boomerang: 0.127,
    moonpiercer: 0.209, rootpiercer: 0.209, bogtooth: 0.144, thornward: 0.180, silkspinner: 0.123, stormtalon: 0.170 };
  let inside = 0;
  for (const arch of ARCH) {
    const sq = createSquirrel({ chonk: 5 });
    applyGear(sq, { w: [arch, 1] });
    const w = sq.weaponMesh;
    handOf(sq.armR).add(w);                         // (the bow lives in the off paw now: measured in the right, as it was)
    if (w.userData.flailHeadMesh) w.userData.flailHeadMesh.position.y = 0.14; // (and the flail's head where the merged one sat: its chain is longer now)
    w.position.set(G.GRIP_ANCHOR.x, G.GRIP_ANCHOR.y, G.GRIP_ANCHOR.z);
    w.rotation.set(0, 0, -0.5);                     // authored roll only — no rake, no per-pose intent
    sq.elbowR.rotation.set(0, 0, 0);                // (a free right paw is built curled now: the holding paw's elbow, as it was)
    sq.armR.rotation.set(-0.25, 0, 1.5);            // the /pointright peak
    const d = worldTip(w, sq.group).distanceTo(sq.body.localToWorld(HEAD_LOCAL.clone()));
    if (d < HEAD_R) inside++;
    if (SKULL[arch] !== undefined) {
      ok(Math.abs(d - SKULL[arch]) < 0.002 && d < HEAD_R,
        `BASELINE B ${arch}: tip ${d.toFixed(3)} from the head centre — INSIDE the ${HEAD_R} skull (pinned ${SKULL[arch]})`);
    }
  }
  ok(inside === 15, `BASELINE B: exactly 15 of ${ARCH.length} archetypes spear the head at /pointright — got ${inside}`);
}

// ---- 2. THE POSE TABLE ----------------------------------------------------
// Every branch of animateSquirrel that leaves the weapon HELD, restated (see the header note). Each
// entry is a list of sample setters; poses driven by a clock are sampled across a full cycle rather
// than at one lucky phase. `sq` arrives with body and arms already reset to neutral.
const HELD_POSES = {};
// idle — main.js's base branch, the breathing lift (mean 0 on both arms). THE CUTENESS PASS: over the rest
// carriage, where the paw HOLDING the weapon keeps the grip carriage (idleArms' heldR, as main.js
// passes it) and the free paw curls to the chest; the sweep below also measures the other case, the
// sword paw curled as well, so the clearance holds whichever carriage a future tune picks.
HELD_POSES.idle = [];
for (let i = 0; i < 8; i++) {
  const t = i * 0.9;
  HELD_POSES.idle.push((sq) => {
    sq.body.position.y = Math.sin(t * 2) * 0.02;
    setArms(sq, AP.idleArms(t, true, false));
  });
  HELD_POSES.idle.push((sq) => {
    sq.body.position.y = Math.sin(t * 2) * 0.02;
    setArms(sq, AP.idleArms(t, false, false));
  });
}
// locomotion — MOTION BUILD: the gait main.js plays (armpose.js gaitPose), whole body, sampled
// across a full stride. THE GALLOP LANE: a weapon is HELD through the scamper, every speed a squirrel
// reaches without Shift (the crouch-walk, plain 7 u/s, +15% gear); the gallop (Shift) puts both forepaws
// on the ground and straps the weapon to the back (main.js, the stow bit), so it is not swept here.
HELD_POSES.walk = [];
for (const speed of [3.15, 7, 8.05]) {
  const L = AP.strideLength(speed);
  for (let i = 0; i < 12; i++) {
    const g = AP.gaitPose(i / 12, 0, speed, L);
    HELD_POSES.walk.push((sq) => {
      sq.body.rotation.set(g.rx, 0, g.rz || 0); sq.body.position.set(0, g.y, g.z);
      sq.body.scale.set(g.sq[0], g.sq[1], g.sq[2]);
      setArms(sq, g.arms);
    });
  }
}
// THE ATTACK SWING — the envelope itself comes from grip.js, layered over main.js's body lunge.
HELD_POSES.swing = [];
for (let i = 0; i <= 40; i++) {
  const a = i / 40;
  HELD_POSES.swing.push((sq) => {
    const s = Math.sin(a * Math.PI);
    sq.body.position.z = s * 0.45;
    sq.body.rotation.x = s * 0.5;
    setArms(sq, { r: G.swingArmR(a, 0, 0, 0), l: G.swingArmL(a, 0, 0, 0) });
  });
}
// THE BLOCK GUARD — grip.js's pose over main.js's hunkered body, across the quiver.
HELD_POSES.guard = [];
for (const q of [-1, -0.5, 0, 0.5, 1]) {
  HELD_POSES.guard.push((sq) => {
    sq.body.scale.set(1.1, 0.82, 1.1);
    sq.body.position.set(0, -0.06, 0.05);
    sq.body.rotation.set(0.2, 0, 0);
    setArms(sq, { r: G.guardArmR(q), l: G.guardArmL(q) });
  });
}
// MOTION BUILD: the charge crouch and the jump are whole-body poses in armpose.js now (crouchPose,
// jumpPose), so this sweep plays the SAME numbers main.js plays instead of a restated body half.
// (The old rows were a hand copy that had already drifted: they swept a charge pitched +0.22 and
// sunk 0.24 while main.js leaned it back -0.12 and sank it 0.26.)
const setBody = (sq, p) => {
  sq.body.rotation.set(p.rx, 0, 0); sq.body.position.set(0, p.y, p.z);
  sq.body.scale.set(p.sq[0], p.sq[1], p.sq[2]);
  setArms(sq, p.arms);
};
// charge crouch — the forepaws reach toward the ground; the weapon must stay in the paw and off the floor
HELD_POSES.charge = [0.17, 0.25, 0.6, 1].map((c) => (sq) => setBody(sq, AP.crouchPose(c, 0)));
// THE JUMP — the three keys (rise stretch with the forepaws up, apex tuck, fall reach) and the
// blends between them, sampled across the whole velocity range a jump flies through.
HELD_POSES.jump = [7.02, 5.67, 3, 1.5, 0.5, 0, -0.5, -1.5, -3, -5.67, -7.02].map((v) => (sq) => setBody(sq, AP.jumpPose(v)));
HELD_POSES.bite = [];
for (let i = 0; i <= 8; i++) {
  const s = Math.sin((i / 8) * Math.PI);
  HELD_POSES.bite.push((sq) => {
    sq.body.position.z = 0.6 * s; sq.body.rotation.x = 0.7 * s;
    sq.body.scale.set(1 - 0.08 * s, 1 - 0.08 * s, 1 + 0.22 * s);
  });
}
// TAILSWEEP — P2 flips this from STOW to HELD, so it has to be swept like any other held pose
// rather than merely removed from a list. main.js's ability branch spins the BODY a full turn and
// leaves both arms at the top-of-function rest, so the weapon rides the spin at paw height and
// carves the horizontal arc the ability is named for. Sampled right through the turn, including
// the crouch scale, because the body squash is what could otherwise drag a blade into the floor.
HELD_POSES.tailsweep = [];
for (let i = 0; i <= 16; i++) {
  const a = i / 16, s = Math.sin(a * Math.PI);
  HELD_POSES.tailsweep.push((sq) => {
    sq.body.rotation.y = a * Math.PI * 2;
    sq.body.position.y = -0.06 * s;
    sq.body.scale.set(1 + 0.12 * s, 1 - 0.14 * s, 1 + 0.12 * s);
  });
}

// ---- 2b. THE GUARD TAIL vs THE HEAD (the owner's "tail goes through head when guarding") ----
//
// Measured the way §1 measures a blade: every vertex of the REAL tail mesh through localToWorld,
// against the HEAD ELLIPSOID actors.js actually builds — SphereGeometry(0.23) at body-local
// (0, 0.88, 0.14) scaled (cheekX, 0.95, 1.05*cheekZ) — so a tail style's fur is judged against the
// same skull a blade is. The reported number is PENETRATION: 0 means the vertex is on the head's
// surface, 1 means it is at the head's CENTRE. The bar is the REST pose's own worst, because a
// squirrel's tail root genuinely brushes the back of its skull at rest and always has; a guard may
// not be worse than standing still.
//
// PROVEN-FAIL FIRST: the shipped pre-fix numbers, tail.rotation.set(0.85, 0, q * 0.05) under this
// branch's 0.2 forward body pitch, are asserted BROKEN. If that ever passes, this section is
// measuring the wrong thing.
{
  console.log('\n  -- the block guard: the tail off the skull --');
  const TAILS = [0, 1, 2, 3, 4, 5];
  const CHONKS = [0, 5, 10];
  const CHEEKS = [0, 5, 10];
  const QUIVER = [-1, -0.5, 0, 0.5, 1];
  const v = new THREE.Vector3();
  // Deepest penetration of any tail vertex into the head ellipsoid, for one squirrel in one pose.
  const pen = (sq, chonk, cheeks) => {
    const { cheekX, headS } = FACE.proportions(chonk, cheeks);   // the head as drawn (see skull above), as wide as the cheeks make it
    const c = NECK_LOCAL.clone().addScaledVector(HEAD_LOCAL.clone().sub(NECK_LOCAL), headS || 1);
    const r = SKULL_E.clone().multiplyScalar(headS || 1); r.x *= Math.max(1, cheekX / FACE.proportions(5, 5).cheekX);
    sq.group.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(sq.body.matrixWorld).invert();
    const pos = sq.tail.geometry.attributes.position;
    let deep = 0;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      sq.tail.localToWorld(v);
      v.applyMatrix4(inv);
      const q = Math.hypot((v.x - c.x) / r.x, (v.y - c.y) / r.y, (v.z - c.z) / r.z);
      if (1 - q > deep) deep = 1 - q;
    }
    return deep;
  };
  const guardBody = (sq) => { sq.body.scale.set(1.1, 0.82, 1.1); sq.body.position.set(0, -0.06, 0.05); sq.body.rotation.set(0.2, 0, 0); };
  let rest = 0, old = 0, now = 0, nowAt = '';
  for (const tail of TAILS) for (const chonk of CHONKS) for (const cheeks of CHEEKS) {
    const sq = createSquirrel({ tail, chonk, cheeks });
    sq.body.scale.set(1, 1, 1); sq.body.position.set(0, 0, 0); sq.body.rotation.set(0, 0, 0); sq.tail.rotation.set(0, 0, 0);
    rest = Math.max(rest, pen(sq, chonk, cheeks));
    for (const q of QUIVER) {
      guardBody(sq);
      sq.tail.rotation.set(0.85, 0, q * 0.05);           // THE SHIPPED PRE-FIX NUMBERS
      old = Math.max(old, pen(sq, chonk, cheeks));
      const gt = G.guardTail(q);                          // grip.js's replacement
      sq.tail.rotation.set(gt.x, gt.y, gt.z);
      const d = pen(sq, chonk, cheeks);
      if (d > now) { now = d; nowAt = `tail ${tail} chonk ${chonk} cheeks ${cheeks}`; }
    }
  }
  const combos = TAILS.length * CHONKS.length * CHEEKS.length;
  ok(old > 0.9, `PROVEN-FAIL: the pre-fix guard drove the tail ${old.toFixed(3)} of the way from the head's surface to its CENTRE (over ${combos} style x chonk x cheeks combinations) — the owner's "tail goes through head when guarding"`);
  ok(rest < 0.6, `at REST the plume only brushes the back of the skull (${rest.toFixed(3)}; the tufted tail reached past half way in)`);
  ok(now <= rest && now < 0.2, `SHIPPED: grip.js's guardTail leaves the deepest tail vertex at ${now.toFixed(3)} (${nowAt || 'nothing inside the skull'}) — better than rest's ${rest.toFixed(3)}`);
  ok(now === 0, `…and in fact NO tail vertex is inside the head ellipsoid at any point of the quiver, at any style, chonk or cheek width (worst ${now.toFixed(3)})`);
  ok(G.GUARD_TAIL.x > 0, 'the guard tail still curls FORWARD over the back (x > 0) — the fix is the sideways cant, not a retreat to rest');
  ok(G.GUARD_TAIL.z > 0.4, `…and the cant is what does the work (z ${G.GUARD_TAIL.z}) — the only channel with lateral authority`);
}

const LAYERED = { idle: 'rest', walk: 'walk', swing: 'attack', guard: 'guard' };
// ---- 3. THE SWEEP: archetype × pose × chonk -------------------------------
console.log('\n  -- held poses: grip in the paw, blade out of the skull, blade off the floor --');
{
  const worst = {};
  let samples = 0;
  for (const chonk of CHONKS) {
    for (const arch of ALL_ARCH) {
      const sq = createSquirrel({ chonk });
      applyGear(sq, { w: [arch, 2] });   // rarity 2+ merges the gem in at local (0,0.06,0) — the busiest case
      const paw = pawOf(weaponArm(sq)), w = sq.weaponMesh;
      for (const [name, setters] of Object.entries(HELD_POSES)) {
        for (const [i, set] of setters.entries()) {
          sq.body.position.set(0, 0, 0); sq.body.rotation.set(0, 0, 0); sq.body.scale.set(1, 1, 1);
          sq.armR.rotation.set(0, 0, 0); sq.armL.rotation.set(0, 0, 0);
          sq.elbowR.rotation.set(0, 0, 0); sq.elbowL.rotation.set(0, 0, 0);
          MOTION.resetPose(sq); // the weapon and the hand on the mount, as main.js puts them before every pose
          set(sq);
          // main.js weaponLayer: standing, walking, swinging and guarding, the weapon's family poses it over the
          // branch's body; the crouch, the jump, the bite and the spin leave it on the mount
          if (LAYERED[name]) WPH.poseWeapon(sq, LAYERED[name], { u: i / Math.max(1, setters.length - 1), gait: (i % 12) / 12 });
          else if (name === 'jump') WPH.carryOut(sq);
          samples++;
          const gap = worldCenter(paw, sq.group).distanceTo(worldHold(w, sq.group));
          // THE CUTENESS PASS: a chonky head is bigger (facegeom.js headS, scaled about the neck), so the
          // skull is measured where and as big as it is: its centre carried out from the neck by headS,
          // and the clearance below asked of its scaled radius (identical to before at chonk 0 and 5)
          const tip = worldTip(w, sq.group);
          // "Through the floor" is measured against the SQUIRREL, not against y=0: several existing
          // poses already sink the whole model (the charge crouch puts the body's own lowest point
          // at -0.375). The real bug is a blade planted DEEPER than the squirrel it belongs to.
          sq.group.updateMatrixWorld(true);
          const bodyMinY = new THREE.Box3().setFromObject(sq.body).min.y;
          const r = worst[name] || (worst[name] = { gap: 0, gapW: '', head: 99, headW: '', floor: 99, floorW: '' });
          if (gap > r.gap) { r.gap = gap; r.gapW = `${arch} c${chonk}`; }
          const dh = skull(sq, tip); // the tip's clearance past a skull of radius HEAD_R x headS, as HEAD_R + clearance
          if (dh < r.head) { r.head = dh; r.headW = `${arch} c${chonk}`; }
          const clear = tip.y - bodyMinY;
          if (clear < r.floor) { r.floor = clear; r.floorW = `${arch} c${chonk}`; }
        }
      }
    }
  }
  for (const [name, r] of Object.entries(worst)) {
    ok(r.gap <= GRIP_BAND, `${name.padEnd(6)} — grip stays in the paw: worst gap ${r.gap.toFixed(4)} (${r.gapW}), band ${GRIP_BAND}`);
    ok(r.head >= HEAD_R + HEAD_MARGIN, `${name.padEnd(6)} — blade clears the skull: closest tip ${r.head.toFixed(3)} (${r.headW}), need ${(HEAD_R + HEAD_MARGIN).toFixed(2)}`);
    ok(r.floor >= 0, `${name.padEnd(6)} — blade never plants below the squirrel's own lowest point: margin ${r.floor.toFixed(3)} (${r.floorW})`);
  }
  ok(samples === CHONKS.length * ALL_ARCH.length * Object.values(HELD_POSES).reduce((n, s) => n + s.length, 0),
    `swept ${samples} archetype × pose × chonk samples`);
}

// ---- 3c. THE FAMILIES (the weapons build, public/js/weaponpose.js) --------
// Every archetype held, walked, swung (and a blade's backhand) and guarded the way its family does, at
// chonk 0/5/10, posed by weaponpose.js's own poseWeapon over a neutral body (the walk over the scamper's
// own body), then weaponFx (the flail head on its pivot, the floor guard). The same three bands as §3: the
// grip in the paw (weaponpose.js HOLD: where on the weapon the hand closes), the far
// end (and the flail's head, ball and all) out of the skull, nothing under the squirrel's own lowest point.
console.log('\n  -- the families: carried, walked, swung and guarded, every archetype at chonk 0/5/10 --');
{
  const WP = await import('../public/js/weaponpose.js');
  const worst = {};
  let samples = 0;
  for (const chonk of CHONKS) {
    for (const arch of ALL_ARCH) {
      const sq = createSquirrel({ chonk });
      applyGear(sq, { w: [arch, 2] });
      const fam = WP.familyOf(arch), K = WP.KEYS[fam], w = sq.weaponMesh;
      const paw = pawOf(weaponArm(sq));
      const cases = [['rest', 0, false, null]];
      for (let i = 0; i < 12; i++) cases.push(['walk', i / 12, false, AP.gaitPose(i / 12, 0, 7, AP.strideLength(7))]);
      for (let i = 0; i <= 40; i++) cases.push(['attack', i / 40, false, null]);
      if (K.back) for (let i = 0; i <= 40; i++) cases.push(['back', i / 40, true, null]);
      cases.push(['guard', 0, false, null]);
      for (const [name, u, back, g] of cases) {
        sq.body.position.set(0, 0, 0); sq.body.rotation.set(0, 0, 0); sq.body.scale.set(1, 1, 1); if (sq.trunk) sq.trunk.scale.set(1, 1, 1);
        sq.armR.rotation.set(0, 0, 0); sq.armL.rotation.set(0, 0, 0); sq.elbowR.rotation.set(0, 0, 0); sq.elbowL.rotation.set(0, 0, 0);
        if (g) { sq.body.rotation.set(g.rx, 0, g.rz || 0); sq.body.position.set(0, g.y, g.z); setArms(sq, g.arms); }
        const phase = name === 'back' ? 'attack' : name;
        WP.poseWeapon(sq, phase, { u, gait: u, back });
        WP.weaponFx(sq, { fam, phase, u, back, dt: 1 / 60 });
        samples++;
        sq.group.updateMatrixWorld(true);
        const grip = worldHold(w, sq.group);
        const gap = worldCenter(paw, sq.group).distanceTo(grip);
        // the far end, and (the flail) its head as a ball of 0.15
        const fh = w.userData.flailHeadMesh;
        let dh = skull(sq, worldTip(w, sq.group));
        if (fh) dh = Math.min(dh, skull(sq, fh.getWorldPosition(new THREE.Vector3())) - 0.15);
        const bodyMinY = new THREE.Box3().setFromObject(sq.body).min.y;
        const wMin = new THREE.Box3().setFromObject(w).min.y;
        const key = `${fam}:${name}`;
        const r = worst[key] || (worst[key] = { gap: 0, gapW: '', head: 99, headW: '', floor: 99, floorW: '' });
        if (gap > r.gap) { r.gap = gap; r.gapW = `${arch} c${chonk} u${u.toFixed(2)}`; }
        if (dh < r.head) { r.head = dh; r.headW = `${arch} c${chonk} u${u.toFixed(2)}`; }
        if (wMin - bodyMinY < r.floor) { r.floor = wMin - bodyMinY; r.floorW = `${arch} c${chonk} u${u.toFixed(2)}`; }
      }
    }
  }
  for (const [name, r] of Object.entries(worst)) {
    ok(r.gap <= GRIP_BAND && r.head >= HEAD_R + HEAD_MARGIN && r.floor >= -0.02,
      `${name.padEnd(15)} in the paw (worst ${r.gap.toFixed(3)}, ${r.gapW}), clear of the skull (closest ${r.head.toFixed(3)}, ${r.headW}; need ${(HEAD_R + HEAD_MARGIN).toFixed(2)}), never under the squirrel (margin ${r.floor.toFixed(3)}, ${r.floorW})`);
  }
  ok(samples > 2500, `swept ${samples} archetype x family pose x chonk samples`);
  // the clock: every swing inside its weapons' cooldown (450 / spd ms), the blow early
  const { BASES } = await import('../shared/items.js');
  for (const arch of ALL_ARCH) {
    const c = WP.CLOCK[WP.familyOf(arch)], cd = 450 / (BASES[arch].spd || 1) / 1000;
    ok(c.dur <= cd + 1e-9 && c.dur * c.hit <= 0.25, `${arch}: its ${WP.familyOf(arch)} swing runs ${(c.dur * 1000).toFixed(0)} ms inside its ${(cd * 1000).toFixed(0)} ms cooldown, the blow (or release) at ${(c.dur * c.hit * 1000).toFixed(0)} ms`);
  }
  // the bow is in the off paw, held by its middle; the rest in the weapon paw
  const bq = createSquirrel(); applyGear(bq, { w: ['twigBow', 1] });
  ok(bq.weaponMesh.parent === bq.elbowL && bq.weaponMesh.userData.heldSide === -1, 'the bow is held in the OFF paw (heldSide -1)');
  // the string follows the drawing paw, and the band takes the acorn away on the release
  const sw = createSquirrel(); applyGear(sw, { w: ['acornSling', 1] });
  const str = sw.weaponMesh.userData.string;
  WP.poseWeapon(sw, 'attack', { u: 0.15 }); WP.weaponFx(sw, { fam: 'sling', phase: 'attack', u: 0.15, dt: 1 / 60 });
  const drawn = str.ammo.position.clone();
  WP.poseWeapon(sw, 'attack', { u: 0.3 }); WP.weaponFx(sw, { fam: 'sling', phase: 'attack', u: 0.3, dt: 1 / 60 });
  ok(drawn.distanceTo(new THREE.Vector3(...str.rest)) > 0.1 && !str.ammo.visible, `the slingshot's band is drawn ${drawn.distanceTo(new THREE.Vector3(...str.rest)).toFixed(2)} back by the off paw, and after the release the pouch is empty`);
}

// ---- 4. THE STOW SET ------------------------------------------------------
console.log('\n  -- the stow set --');
{
  const STOW = [
    ['climbing', { climbing: true }],
    ['gliding', { gliding: true }],
    ['sleep emote', { emoteKind: 'sleep', emoteT: 1 }],
    ['curlnap emote', { emoteKind: 'curlnap', emoteT: 1 }],
    ['wave emote', { emoteKind: 'wave', emoteT: 1 }],
    ['flex emote', { emoteKind: 'flex', emoteT: 1 }],
    ['point emote', { emoteKind: 'point', emoteT: 1 }],
    ['pointright emote', { emoteKind: 'pointright', emoteT: 1 }],
    ['pointleft emote', { emoteKind: 'pointleft', emoteT: 1 }],
    ['pointfront emote', { emoteKind: 'pointfront', emoteT: 1 }],
    ['highfive emote', { emoteKind: 'highfive', emoteT: 1 }],
    ['airfive emote', { emoteKind: 'airfive', emoteT: 1 }],
    ['dance emote', { emoteKind: 'dance', emoteT: 1 }],
    ['a future unknown emote', { emoteKind: 'somethingNew', emoteT: 1 }],
    ['bellyflop ability', { abilityKind: 'bellyflop', abilityAnimT: 0.4 }],
    ['acorn-throw ability', { abilityKind: 'acorn-throw', abilityAnimT: 0.4 }],
  ];
  for (const [name, st] of STOW) ok(G.isStowed(st) === true, `STOW: ${name}`);

  const HELD = [
    ['a plain idle squirrel', {}],
    ['walking', { moving: 1 }],
    ['mid-swing', { moving: 0, attackAnimT: 0.3 }],
    ['blocking (the guard HOLDS the weapon)', { blocking: true }],
    ['pushing off for a jump', { jumping: true, jumpVel: 5.4 }],
    ['jumping', { jumping: true, jumpVel: 3 }],
    ['the bite finisher', { abilityKind: 'bite', abilityAnimT: 0.4 }],
    ['the TAILSWEEP spin (P2 flip — the weapon rides the body and carves the arc)', { abilityKind: 'tailsweep', abilityAnimT: 0.4 }],
    ['an ability that has FINISHED playing', { abilityKind: 'bellyflop', abilityAnimT: 1 }],
    ['a companion state object (no emote/climb/glide fields at all)', { moving: 1, attackAnimT: 0.5, abilityAnimT: 1, abilityKind: null }],
    ['a patrol NPC state object (only `moving`)', { moving: 1 }],
  ];
  for (const [name, st] of HELD) ok(G.isStowed(st) === false, `HELD: ${name}`);
  ok(G.isStowed(undefined) === false, 'HELD: a missing state object reads as held, never as undefined-stow');

  // PROVEN-FAIL for the P2 flip. P1 shipped tailsweep in ABILITY_STOW — the owner's list overrode
  // the plan's own recommendation, and grip.js flagged the disagreement in a comment rather than
  // settling it. Asserting membership of the CONSTANT (not just the isStowed answer) is what stops
  // a future edit re-adding it and quietly deleting the best-looking motion a held weapon has: the
  // list is also what a reader greps for. The two entries that stay are pinned for the same reason.
  ok(!G.ABILITY_STOW.includes('tailsweep'),
    'ABILITY_STOW no longer contains `tailsweep` — the P1 entry the plan argued against is gone, not merely bypassed');
  ok(G.ABILITY_STOW.includes('bellyflop') && G.ABILITY_STOW.includes('acorn-throw') && G.ABILITY_STOW.length === 2,
    `ABILITY_STOW is exactly [bellyflop, acorn-throw] — got [${G.ABILITY_STOW.join(', ')}]`);
}

// ---- 5. MOUNT + VISIBILITY: two reasons, one mesh, no ordering hazard -----
// P2 changes what STOW *does* without changing what the two reasons MEAN. `thrown` still hides
// (a boomerang in flight is drawn by fx as its own prop; the one in the paw must not also be on
// screen). `stowed` no longer hides — it re-parents the mesh to the back strap and back again.
// Keeping them as separate named reasons is what makes every interleaving safe, and the classic
// hazard is now better, not merely survivable: throw, start climbing inside the 720 ms window, and
// the timer un-hides a weapon that is by then correctly ON THE BACK instead of popping it into a
// paw that is on the bark.
console.log('\n  -- weapon mount + visibility: pose stow vs the boomerang throw --');
{
  const sq = createSquirrel();
  applyGear(sq, { w: ['boomerang', 1] });
  const w = sq.weaponMesh;
  const onArm = () => w.parent === sq.elbowR;   // LIMB RIG: the hand is the elbow group inside armR
  const onBack = () => w.parent === sq.gear;

  // PROVEN-FAIL: the P1 behaviour this replaces. If stowing still hid the mesh, every assertion
  // below about WHERE it is would be measuring a weapon nobody can see, and the section would pass
  // while shipping the vanish. Pinned as an explicit "must not" rather than left implicit.
  G.setWeaponStowed(sq, true);
  ok(w.visible === true,
    'P1 BASELINE GONE: stowing no longer hides the weapon (`visible === false` was the whole P1 stow, and would make the strap invisible)');
  ok(onBack(), 'stowing re-parents the weapon onto `gear` — the body-local back strap, not the arm');
  G.setWeaponStowed(sq, false);
  ok(onArm() && w.visible === true, 'drawing puts it back in the paw');

  ok(w.visible === true, 'a freshly equipped weapon is visible');
  G.setWeaponThrown(sq, true);
  ok(w.visible === false && onArm(), 'throwing the boomerang HIDES it — and does not move it; the throw is not a stow');
  G.setWeaponStowed(sq, true);                        // start climbing mid-flight
  ok(w.visible === false && onBack(), 'stowing mid-flight moves it to the strap but leaves it hidden — the throw reason still holds');
  G.setWeaponThrown(sq, false);                       // the 720 ms timer fires
  ok(w.visible === true && onBack(),
    'THE RACE, and P2 improves it: the throw timer returns the weapon TO THE BACK, not into a paw that is on the bark');
  G.setWeaponStowed(sq, false);                       // let go of the wall
  ok(w.visible === true && onArm(), 'and it comes back to the paw when the pose ends');
  G.setWeaponStowed(sq, true);
  G.setWeaponThrown(sq, true);
  G.setWeaponStowed(sq, false);
  ok(w.visible === false && onArm(), 'the mirror case: un-stowing does not un-hide a boomerang still in flight');
  G.setWeaponThrown(sq, false);
  ok(w.visible === true, 'both reasons clear → visible');

  // The mount swap must be EDGE-triggered: setWeaponStowed runs for every squirrel every frame, and
  // a re-parent per frame is exactly the per-frame scene-graph work grip.js's header forbids.
  G.setWeaponStowed(sq, true);
  const strapPos = w.position.clone();
  w.position.x += 5;                                   // scribble on it; only a real swap rewrites this
  for (let i = 0; i < 30; i++) G.setWeaponStowed(sq, true);
  ok(Math.abs(w.position.x - (strapPos.x + 5)) < 1e-9,
    'the re-parent is EDGE-triggered — 30 no-change frames do not touch the transform (a per-frame swap would be the rejected design creeping back)');
  G.setWeaponStowed(sq, false);

  // re-equipping must reset both reasons AND land in the paw, or a settle mid-throw ships an
  // invisible sword forever / a settle mid-climb ships one welded to a back it never left
  G.setWeaponStowed(sq, true); G.setWeaponThrown(sq, true);
  applyGear(sq, { w: ['twigSword', 1] });
  ok(sq.weaponMesh.visible === true && sq.weaponMesh.parent === sq.elbowR,
    'a re-equip clears both reasons and re-mounts in the paw (an inventory settle mid-throw or mid-climb cannot strand the weapon)');
  ok(sq.gear.children.every((c) => !c.userData.isHeld) && sq.elbowR.children.filter((c) => c.userData.isHeld).length === 1,
    '…and leaves no strapped ghost behind — applyGear\'s `gear` drain covers the strap mount, so there is exactly one weapon');

  // THE LEAK, on the OTHER mount. applyGear re-runs on every inventory settle; P1 proved the arm
  // does not accumulate swords. The strap is a second mount and needs the same proof, because the
  // loop that drains it is a different loop.
  const leak = createSquirrel();
  for (let i = 0; i < 50; i++) {
    applyGear(leak, { w: ['acornMace', 1], b: ['barkVest', 0] });
    G.setWeaponStowed(leak, true);                     // settle, then climb, fifty times over
  }
  ok(leak.gear.children.filter((c) => c.userData.isHeld).length === 1,
    '50× (equip → stow) leaves exactly ONE weapon on the strap — the `gear` drain disposes the strapped mesh too');
  ok(leak.elbowR.children.filter((c) => c.userData.isHeld).length === 0 && leak.armR.children.filter((c) => c.userData.isHeld).length === 0,
    '…and nothing left behind in the paw (neither the hand nor the shoulder group)');

  // and the setters must be safe on an unarmed entity (every animateSquirrel frame calls them)
  const bare = createSquirrel();
  let threw = false;
  try { G.setWeaponStowed(bare, true); G.setWeaponThrown(bare, true); G.setWeaponStowed(null, true); } catch (e) { threw = true; }
  ok(!threw, 'the setters are no-ops on an unarmed (or missing) entity — they run on every frame for every squirrel');

  // ARMLESS ENTITIES (prop/sign NPCs) hold their weapon at the legacy torso anchor and have no arm
  // to stow from. The stow must be a NO-OP there, not a move to a strap nobody fitted for a rig
  // that has no back pose — and above all it must not throw, since animateSquirrel calls it for
  // every entity it animates.
  const armless = createSquirrel();
  armless.body.remove(armless.armL, armless.armR);
  armless.armL = null; armless.armR = null;
  armless.elbowL = null; armless.elbowR = null; // LIMB RIG: the hands go with the arms (a rig with no arms has no elbows either)
  applyGear(armless, { w: ['twigSword', 1] });
  const legacy = armless.weaponMesh.position.clone();
  let armlessThrew = false;
  try { G.setWeaponStowed(armless, true); } catch (e) { armlessThrew = true; }
  ok(!armlessThrew && armless.weaponMesh.position.distanceTo(legacy) < 1e-9 && armless.weaponMesh.visible === true,
    'an ARMLESS entity ignores the stow entirely — the weapon stays at the legacy torso anchor and stays visible');
}

// ---- 6. THE SWING ENVELOPE ------------------------------------------------
// The beats are a read, not just numbers: the strike must LAND on the body lunge's peak (a = 0.5),
// the arm must leave and return to the live base pose continuously (no snap at either end), and the
// cock-back must actually reverse direction before the chop or it is a pump, not a swing.
console.log('\n  -- the attack swing envelope (a 333 ms window: dt*3) --');
{
  const base = { x: -0.35, z: 0.18 };  // a mid-stride walk pose, the hardest base to return to
  const at = (a) => G.swingArmR(a, base.x, base.z);
  ok(Math.abs(at(0).x - base.x) < 1e-9 && Math.abs(at(0).z - base.z) < 1e-9,
    'a = 0 starts exactly on the live base pose (no snap into the wind-up)');
  ok(Math.abs(at(0.999).x - base.x) < 0.01 && Math.abs(at(0.999).z - base.z) < 0.01,
    'a → 1 settles back onto the live base pose (no snap out of the recovery)');
  ok(Math.abs(at(G.SWING.ANTICIPATE - 1e-6).x - G.SWING.windup.x) < 1e-4,
    `the wind-up reaches its top at a = ${G.SWING.ANTICIPATE} (arm cocked to ${G.SWING.windup.x})`);
  ok(Math.abs(at(G.SWING.STRIKE - 1e-6).x - G.SWING.strike.x) < 1e-3,
    `the strike LANDS at a = ${G.SWING.STRIKE} — the same frame the body lunge peaks (sin(a·π))`);
  ok(G.SWING.STRIKE === 0.5, 'the strike beat is pinned to the body lunge peak; moving it desyncs arm contact from body weight');
  ok(G.SWING.windup.x < base.x && G.SWING.strike.x > G.SWING.windup.x,
    'the arm genuinely REVERSES: it cocks back past the base, then chops forward through it');
  // continuity across the beat boundaries — a discontinuity here is a visible pop mid-swing
  let maxStep = 0;
  for (let i = 1; i <= 2000; i++) {
    const a = i / 2000, p = at(a), q = at((i - 1) / 2000);
    maxStep = Math.max(maxStep, Math.abs(p.x - q.x), Math.abs(p.z - q.z));
  }
  ok(maxStep < 0.05, `the envelope is continuous across both beat boundaries (max step ${maxStep.toFixed(4)} rad per 1/2000 of the window)`);
  // the off-hand brace opens and closes cleanly (it is additive over the base)
  ok(Math.abs(G.swingArmL(0, base.x, base.z).x - base.x) < 1e-9 && Math.abs(G.swingArmL(1, base.x, base.z).x - base.x) < 1e-9,
    'the off-hand brace starts and ends at zero (additive over the live base, no residue)');
  // the whole swing spends real time in each beat — a beat under ~60 ms is not a beat
  const MS = 1000 / 3; // attackAnimT advances at dt*3
  ok(G.SWING.ANTICIPATE * MS >= 60 && (G.SWING.STRIKE - G.SWING.ANTICIPATE) * MS >= 60 && (1 - G.SWING.STRIKE) * MS >= 60,
    `all three beats are readable: ${(G.SWING.ANTICIPATE * MS).toFixed(0)} / ${((G.SWING.STRIKE - G.SWING.ANTICIPATE) * MS).toFixed(0)} / ${((1 - G.SWING.STRIKE) * MS).toFixed(0)} ms of a ${MS.toFixed(0)} ms window`);
}

// ---- 7. THE SWING IS VISIBLE, not a twitch --------------------------------
// A swing that keeps the blade in a 10 cm box is not a swing. Measure how far the tip actually
// travels through the window, against the squirrel's own arm length (0.323 shoulder-to-paw).
console.log('\n  -- the swing is a real arc --');
{
  // (grip.js's swing is the UNARMED swipe since the weapons build; a weapon swings its family's own, §3c)
  for (const arch of ['twigSword', 'moonpiercer', 'stormtalon']) {
    const sq = createSquirrel({ chonk: 5 });
    applyGear(sq, { w: [arch, 1] });
    const w = heldOf(sq.armR);
    const pts = [];
    let path = 0;
    for (let i = 0; i <= 60; i++) {
      const a = i / 60, s = Math.sin(a * Math.PI);
      sq.body.position.set(0, 0, s * 0.45); sq.body.rotation.set(s * 0.5, 0, 0);
      setArms(sq, { r: G.swingArmR(a, 0, 0, 0), l: G.swingArmL(a, 0, 0, 0) });
      const tip = worldTip(w, sq.group);
      if (pts.length) path += tip.distanceTo(pts[pts.length - 1]);
      pts.push(tip.clone());
    }
    // SPAN, not vertical extent. The body pitches forward 0.5 rad at the same instant the arm
    // chops down, which deliberately CANCELS part of the tip's vertical travel — the two motions
    // compound into a forward arc, not a taller one. Measuring y alone would score a good swing
    // badly (twigSword's tip moves 2.00 of arc length but only 0.28 of it is vertical).
    let span = 0;
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) span = Math.max(span, pts[i].distanceTo(pts[j]));
    ok(span > 0.6, `${arch}: the blade tip's extremes are ${span.toFixed(2)} apart across the swing (the whole limb is about 0.45 long)`);
    ok(path > 1.2, `${arch}: the tip travels ${path.toFixed(2)} of arc length — a chop, not a twitch`);
  }
  // and the paw itself moves, which is the thing the pre-grip attack never did
  const sq = createSquirrel({ chonk: 5 });
  const paw = pawOf(sq.armR);
  let lo = 99, hi = -99;
  for (let i = 0; i <= 60; i++) {
    setArms(sq, { r: G.swingArmR(i / 60, 0, 0, 0), l: G.swingArmL(i / 60, 0, 0, 0) });
    const y = worldCenter(paw, sq.group).y;
    lo = Math.min(lo, y); hi = Math.max(hi, y);
  }
  ok(hi - lo > 0.5, `the swinging PAW itself travels ${(hi - lo).toFixed(2)} vertically (before this lane the attack moved only the body)`);
}

// ---- 8. THE BACK STRAP (P2) ----------------------------------------------
// "It is on the back" is not an opinion once you raycast the torso. For every archetype × chonk the
// strapped weapon's SHAFT is sampled end to end, and each sample is compared against the real back
// surface directly behind it (a ray fired from z = -3 toward the squirrel, hitting the trunk mesh
// (the torso) — the tail is a separate child, so this measures the torso and nothing else):
//
//   FLOAT = surfaceZ - sampleZ  > 0 → the shaft hangs off the fur behind the back
//   SINK  = sampleZ - surfaceZ  > 0 → the shaft is buried inside the torso
//
// THE TWO BANDS ARE NOT SYMMETRIC, AND THAT ASYMMETRY IS THE WHOLE FIT. SINK is held at ~zero
// because a shaft inside the fur is a shaft you cannot see — a squirrel is a sphere with a huge
// tail up its back, so anything embedded is occluded by the torso and the rest by the tail, and a
// slim weapon simply vanishes. That is P1's disappearing sword with extra steps. FLOAT is allowed
// to be loose because a rigid rod on a round torso has a curvature sagitta and something has to
// absorb it; pushing it all into float is what buys the silhouette. See grip.js's THE FIT for the
// hug-fitted alternative that was measured, rendered and rejected.
//
// THE CHONK SWEEP IS THE POINT: a fixed z would pass at chonk 5 and bury itself at chonk 10, which
// is the exact bug the GRIP anchor deleted and would be embarrassing to re-introduce one mount over.
console.log('\n  -- the back strap: on the back at every chonk, clear of the tail --');
{
  const FLOAT_MAX = 0.26;   // measured worst 0.212 (the moonpiercer's pommel, which starts below its own origin)
  const SINK_MAX = 0.05;    // measured worst 0.004 — this one is meant to read as "essentially zero"
  const TAIL_MIN = 0.05;    // the strap sits in FRONT of the tail root; measured worst 0.090
  const ray = new THREE.Raycaster();
  const backZ = (sq, x, y) => {
    ray.set(new THREE.Vector3(x, y, -3), new THREE.Vector3(0, 0, 1)); ray.far = 6;
    // the TORSO mesh: `trunk` since the rig split (body is the root pose group and has no geometry;
    // a ray against it would hit nothing and every band below would pass vacuously)
    const h = ray.intersectObject(sq.trunk || sq.body, false)[0];
    return h ? h.point.z : null;
  };
  const tailZ = (sq, x, y) => {
    ray.set(new THREE.Vector3(x, y, 3), new THREE.Vector3(0, 0, -1)); ray.far = 6;
    const h = ray.intersectObject(sq.tail, false)[0];
    return h ? h.point.z : null;
  };
  let worstFloat = -9, worstFloatAt = '', worstSink = -9, worstSinkAt = '';
  let worstTail = 99, worstTailAt = '', worstHead = 99, worstHeadAt = '';
  const strapZByChonk = {};
  for (const chonk of CHONKS) {
    for (const arch of ALL_ARCH) {
      const sq = createSquirrel({ chonk });
      applyGear(sq, { w: [arch, 2] });
      G.setWeaponStowed(sq, true);                   // the real code path — not a hand-placed mesh
      const w = sq.weaponMesh;
      strapZByChonk[chonk] = w.position.z;
      sq.group.updateMatrixWorld(true);
      w.geometry.computeBoundingBox();
      const bb = w.geometry.boundingBox;
      for (let i = 0; i <= 12; i++) {
        const p = w.localToWorld(new THREE.Vector3(0, bb.min.y + (i / 12) * (bb.max.y - bb.min.y), 0));
        const s = backZ(sq, p.x, p.y);
        if (s !== null) {
          if (s - p.z > worstFloat) { worstFloat = s - p.z; worstFloatAt = `${arch} c${chonk}`; }
          if (p.z - s > worstSink) { worstSink = p.z - s; worstSinkAt = `${arch} c${chonk}`; }
        }
        const t = tailZ(sq, p.x, p.y);
        if (t !== null && p.z - t < worstTail) { worstTail = p.z - t; worstTailAt = `${arch} c${chonk}`; }
      }
      // both ENDS of a strapped weapon, against the skull — the hilt rides up by the shoulder and
      // is the near one, which is why this measures both rather than only the tip like §3 does.
      for (const y of [bb.min.y, bb.max.y]) {
        const d = skull(sq, w.localToWorld(new THREE.Vector3(0, y, 0)));
        if (d < worstHead) { worstHead = d; worstHeadAt = `${arch} c${chonk}`; }
      }
    }
  }
  ok(worstSink <= SINK_MAX, `the strap rides ON the fur, not IN it — worst sink ${worstSink.toFixed(3)} (${worstSinkAt}), band ${SINK_MAX}; an embedded shaft is an invisible one`);
  ok(worstFloat <= FLOAT_MAX, `…and stays against the back rather than hovering behind it: worst float ${worstFloat.toFixed(3)} (${worstFloatAt}), band ${FLOAT_MAX}`);
  ok(worstTail >= TAIL_MIN, `the strap sits in FRONT of the tail: worst clearance ${worstTail.toFixed(3)} (${worstTailAt}), need ${TAIL_MIN}`);
  ok(worstHead >= HEAD_R + HEAD_MARGIN, `neither end of a strapped weapon reaches the skull: closest ${worstHead.toFixed(3)} (${worstHeadAt}), need ${(HEAD_R + HEAD_MARGIN).toFixed(2)}`);
  // The chonk scaling itself, asserted rather than inferred from the band above passing: the strap
  // depth must MOVE with the torso. Pinned as a strict ordering (deeper back at higher chonk) plus
  // a real spread, so a constant z cannot pass by sitting in the middle of the band.
  ok(strapZByChonk[10] < strapZByChonk[5] && strapZByChonk[5] < strapZByChonk[0],
    `the strap depth rides bodyW: z = ${strapZByChonk[0].toFixed(3)} / ${strapZByChonk[5].toFixed(3)} / ${strapZByChonk[10].toFixed(3)} at chonk 0 / 5 / 10`);
  ok(strapZByChonk[0] - strapZByChonk[10] > 0.1,
    `…by a real amount (spread ${(strapZByChonk[0] - strapZByChonk[10]).toFixed(3)}) — a fixed z would bury a chonky back and float off a slim one`);
  // PROVEN-FAIL: that fixed z, measured. This is the strap's version of §1's BASELINE A, and it is
  // here for the same reason — if a constant depth passed the bands above, the bands are measuring
  // nothing and the chonk sweep is decoration.
  {
    let fixedFloat = -9, fixedSink = -9, fixedAt = '';
    for (const chonk of CHONKS) {
      const sq = createSquirrel({ chonk });
      applyGear(sq, { w: ['twigSword', 2] });
      G.setWeaponStowed(sq, true);
      const w = sq.weaponMesh;
      w.position.z = G.STRAP.z;                      // the un-scaled constant: correct only at bodyW 1
      sq.group.updateMatrixWorld(true);
      w.geometry.computeBoundingBox();
      const bb = w.geometry.boundingBox;
      for (let i = 0; i <= 12; i++) {
        const p = w.localToWorld(new THREE.Vector3(0, bb.min.y + (i / 12) * (bb.max.y - bb.min.y), 0));
        const s = backZ(sq, p.x, p.y);
        if (s === null) continue;
        fixedFloat = Math.max(fixedFloat, s - p.z);
        if (p.z - s > fixedSink) { fixedSink = p.z - s; fixedAt = `chonk ${chonk}`; }
      }
    }
    // Each band is checked against its OWN sign. A chonk-blind depth is 0.08 too deep on a slim
    // squirrel and 0.08 too shallow on a chonky one, so it fails by SINKING into the fat back —
    // measuring |gap| against the looser of the two bands would let it squeak through at 0.176 and
    // report the wrong reason.
    ok(fixedSink > SINK_MAX || fixedFloat > FLOAT_MAX,
      `PROVEN-FAIL: a chonk-blind strap depth buries the shaft ${fixedSink.toFixed(3)} into the back (${fixedAt}, band ${SINK_MAX}) / floats it ${fixedFloat.toFixed(3)} off (band ${FLOAT_MAX}) — the bands have teeth`);
  }
  // and the mirror, for the dual-wield seam — same contract makeGrip already holds to
  const l = G.makeStrap(-1, 1), r = G.makeStrap(1, 1);
  ok(Math.abs(l.position.x + r.position.x) < 1e-9 && Math.abs(l.rotation.z + r.rotation.z) < 1e-9
     && Math.abs(l.position.y - r.position.y) < 1e-9 && Math.abs(l.position.z - r.position.z) < 1e-9,
    'makeStrap(side) is a real MIRROR too — two strapped weapons would cross, not stack');
  ok(Math.abs(G.makeStrap(1, 1.25).position.z / G.makeStrap(1, 1).position.z - 1.25) < 1e-9,
    'makeStrap scales its depth linearly with bodyW (the vest/hat idiom, not a magic number per chonk)');
}

console.log(failed ? `\nGRIP FAIL (${failed})` : '\n✓ grip: anchor mirrors the rig, both pre-grip baselines still measurably broken, every held pose keeps the weapon in the paw and out of the skull, the stow set and the two-reason mount hold, the strap rides the back at every chonk, and the swing is a real arc');
if (failed) process.exit(1);

// ---- 9. THE BLOCK WIRE (P2) ----------------------------------------------
// See this file's header for why a wire section lives here. Everything above measures geometry
// through the browser-module hook; this measures the SERVER, in-process against the real modules
// (test/flows.js's harness). It is last, and behind the geometry summary above, so the expensive
// zone build only happens once the cheap assertions have already reported.
//
// TWO CLAIMS, and neither is observable from the client half alone:
//   1. SHAPE — the snapshot p-array carries an ELEVENTH element and it is `blocking`. Pinned by
//      length AND by value, because an 11-long array of the wrong thing is worse than a 10-long one.
//   2. RATE — the `block` event fires on TRANSITIONS ONLY. handleMove runs on every reported input
//      change; an unconditional broadcast would put a zone-wide message per player per frame on the
//      wire for the whole duration of a held guard. This is the one thing about the feature that
//      degrades a server rather than a picture, so it gets a hard count, not a spot check.
await (async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-gripwire-'));
  const { S } = await import('../server/state.js');
  const persistence = await import('../server/persistence.js');
  const { buildZones } = await import('../server/zones.js');
  const game = await import('../server/game.js');
  persistence.load();
  buildZones(31337);

  class FakeSock {
    // `bufferedAmount` is not decoration: the snapshot send is gated on `sock.bufferedAmount <
    // 65536` (the backpressure guard), and `undefined < 65536` is false — a FakeSock without it
    // receives every message in the game EXCEPT the one this section is here to measure.
    constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; this.bufferedAmount = 0; }
    send(data) { this.msgs.push(JSON.parse(data)); }
    got(t) { return this.msgs.filter((m) => m.t === t); }
    evs(k) { return this.msgs.filter((m) => m.t === 'ev' && m.k === k); }
    clear() { this.msgs = []; }
    close() {}
  }
  const spawn = async (name) => {
    const auth = await persistence.authenticate(name, 'grip-wire-pw-77', { fur: 2 });
    const p = game.makeRuntimePlayer(auth.char);
    const sock = new FakeSock();
    S.players.set(p.id, p);
    S.sockets.set(p.id, sock);
    game.joinWorld(p);
    return { p, sock };
  };
  // TWO players, in one zone: the guard is only interesting to someone else, and a broadcast that
  // reached nobody would pass a single-player test.
  const a = await spawn('GuardGertie');
  const b = await spawn('WatchingWanda');
  game.placeInZone(b.p, a.p.zone, a.p.x + 1, a.p.z);
  ok(a.p.zone === b.p.zone, 'both squirrels are in one zone (a broadcast nobody receives proves nothing)');

  const move = (who, blocking, sprint = false) => {
    who.p.lastMoveAt = Date.now() - 50;   // a plausible frame gap; handleMove clamps dt anyway
    game.handleMove(who.p, [who.p.x + (sprint ? 0.3 : 0), who.p.z, 0, sprint ? 1 : 0, sprint ? 1 : 0, blocking ? 1 : 0]);
  };

  // --- 2. RATE -------------------------------------------------------------
  b.sock.clear();
  move(a, true);
  ok(a.p.blocking === true, 'the guard actually went up server-side (otherwise the counts below are vacuous)');
  ok(b.sock.evs('block').length === 1, 'raising the guard broadcasts exactly ONE {ev,k:block} to the zone');
  const up = b.sock.evs('block')[0];
  ok(up.id === a.p.id && up.on === 1, `…carrying the blocker's id and on:1 (got ${JSON.stringify(up)})`);
  for (let i = 0; i < 20; i++) move(a, true);
  ok(b.sock.evs('block').length === 1,
    `TRANSITION-ONLY: 20 further held-guard moves emit NO further events (total still ${b.sock.evs('block').length}) — an unconditional broadcast here is a per-frame zone-wide storm`);
  move(a, false);
  ok(b.sock.evs('block').length === 2 && b.sock.evs('block')[1].on === 0, 'releasing the guard broadcasts exactly one on:0');
  for (let i = 0; i < 20; i++) move(a, false);
  ok(b.sock.evs('block').length === 2, '…and 20 further un-blocked moves are silent too — the edge trigger works in both directions');

  // --- 1. SHAPE ------------------------------------------------------------
  move(a, true);
  b.sock.clear();
  game.tick();
  const snap = b.sock.got('s').pop();
  ok(!!snap, 'a snapshot reached the watcher');
  const row = snap?.p.find((e) => e[0] === a.p.id);
  ok(!!row, "…containing the blocker's row");
  // (the animation lane appended a TWELFTH, the sprint bit: pinned at the end of this section)
  ok(row?.length === 12, `the p-array row is TWELVE elements long, the guard the 11th (got ${row?.length})`);
  ok(row?.[10] === 1, `…and element 11 is the guard, set (got ${JSON.stringify(row?.[10])})`);
  // the first ten are untouched — an appended element must not have shifted anything, which is the
  // whole reason an old ten-element destructure stays safe
  ok(row?.[8] === 0 && row?.[9] === 0, 'elements 9 and 10 (climbing / gliding) still read where they always did');
  move(a, false);
  b.sock.clear();
  game.tick();
  const row2 = b.sock.got('s').pop()?.p.find((e) => e[0] === a.p.id);
  ok(row2?.length === 12 && row2?.[10] === 0, 'the element is present and 0 when the guard is down — the reconciler, not just a flag that latches on');

  // THE RECONCILER EARNS ITS KEEP. p.blocking is also cleared from places that do NOT broadcast
  // (the stamina floor, the climb latch, the glide clamp). Element 11 is the only thing that heals
  // those, so prove it does rather than trusting the comment that says so.
  move(a, true);
  a.p.blocking = false;                   // stand in for damagePlayer's stamina floor: no broadcast
  b.sock.clear();
  game.tick();
  const row3 = b.sock.got('s').pop()?.p.find((e) => e[0] === a.p.id);
  ok(row3?.[10] === 0,
    'a guard released WITHOUT a broadcast (the stamina floor / climb latch / glide clamp paths) is still reconciled to 0 by element 11 within one tick');

  // THE SPRINT BIT (the animation lane): the 12th element is handleMove's own p.sprinting, so other
  // players see the four-legged gallop the tick Shift goes down (main.js poseSquirrel, net.js
  // rp.sprinting), and it reads 0 again the moment the run stops. Appended after the guard, so every
  // earlier element stays where an older client reads it.
  move(a, false, true);
  ok(a.p.sprinting === true, 'a sprinting move sets p.sprinting server-side (otherwise the element below proves nothing)');
  b.sock.clear();
  game.tick();
  const row4 = b.sock.got('s').pop()?.p.find((e) => e[0] === a.p.id);
  ok(row4?.length === 12 && row4?.[11] === 1, `element 12 is the sprint bit, set while sprinting (got ${JSON.stringify(row4?.slice(8))})`);
  ok(row4?.[10] === 0 && row4?.[8] === 0 && row4?.[9] === 0, '…and the elements before it read where they always did');
  move(a, false, false);
  b.sock.clear();
  game.tick();
  const row5 = b.sock.got('s').pop()?.p.find((e) => e[0] === a.p.id);
  ok(row5?.[11] === 0, 'stopping clears it within one tick');
})();

console.log(failed ? `\nGRIP WIRE FAIL (${failed})` : '✓ block wire: twelve elements, the guard the 11th and the sprint bit the 12th, and the guard event fires on transitions only');
process.exit(failed ? 1 : 0);
