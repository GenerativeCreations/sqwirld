import { register } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(ROOT);
register(pathToFileURL(path.join(ROOT, 'test/_threehook.mjs')).href);
const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const R = await import(url('scripts/sqwirl-rig.mjs'));
const THREE = await import(url('public/vendor/three/three.module.js'));
const A = await import(url('public/js/actors.js'));
const G = await import(url('public/js/grip.js'));
const AP = await import(url('public/js/armpose.js'));
const F = await import(url('public/js/face.js'));
const MO = await import(url('public/js/motion.js'));
const FG = await import(url('shared/facegeom.js'));
const SF = await import(url('shared/sqwirlform.js'));
const NOSE = FG.faceLayout(FG.proportions(5, 5));
const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
const CAM = fs.readFileSync('public/js/camassist.js', 'utf8');
const anim = await import('data:text/javascript,' + encodeURIComponent(
  R.animModuleSource(MAIN, (s) => (s.startsWith('./') ? url('public/js/' + s.slice(2)) : url(s.slice(1)))),
));
const C = R.gameConsts(MAIN, CAM);
const env = { createSquirrel: A.createSquirrel, applyGear: A.applyGear, setWeaponThrown: G.setWeaponThrown, anim, remote: R.remoteFields(MAIN) };
const ALL = R.motions(C, anim.EMOTE_DUR);
const M = (id) => ALL.find((m) => m.id === id);
const lum = (hex) => { const c = new THREE.Color(hex); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; };
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const v = new THREE.Vector3();

// ---- A. the eye-ring ---------------------------------------------------------------------------------
console.log('\nSQWIRL CUTE A: a pale eye-ring, so the eyes read on every fur');
{
  let darker = 0, worstDark = Infinity, worstDarkAt = '', lightest = 0;
  for (let f = 0; f < A.FUR_COLORS.length; f++) for (let b = 0; b < A.BELLY_COLORS.length; b++) {
    const fur = A.FUR_COLORS[f], ring = A.eyeRingColor(fur, A.BELLY_COLORS[b]);
    if (lum(ring) < lum(fur) - 1e-6) darker++;
    if (lum(fur) < 0.08) for (const e of A.EYE_COLORS) {
      const c = contrast(lum(ring), lum(e) * A.EYE_RIM); // what meets the ring is the eye's dark rim (all of an eye's colours are the deep tone or its glow inside that)
      if (c < worstDark) { worstDark = c; worstDarkAt = `fur ${f}, belly ${b}, eye ${e.toString(16)}`; }
    }
    if (lum(fur) > 0.5) lightest = Math.max(lightest, lum(ring) - lum(fur));
  }
  ok(darker === 0, 'on all 18 furs x 4 bellies the ring is never darker than the fur (it can only lift the surround)');
  ok(worstDark >= 4.5, `on the dark furs (sable, charcoal, dark brown) every eye colour stands out of its ring: flat-colour contrast >= ${worstDark.toFixed(2)} (${worstDarkAt}); the bare fur gave 1.05-2.2`);
  ok(lightest < 0.06, `…and on the light furs it is a whisper (at most ${lightest.toFixed(3)} lighter than the fur)`);
  // it is IN the face mesh with the eyes, one ring round each, laid on the skull
  const sq = A.createSquirrel({ fur: 13, belly: 1, eyes: 2 });
  const ringC = new THREE.Color(A.eyeRingColor(A.FUR_COLORS[13], A.BELLY_COLORS[1]));
  const pos = sq.faceMesh.geometry.attributes.position, col = sq.faceMesh.geometry.attributes.color;
  const L = FG.faceLayout(FG.proportions(5, 5));
  const back = new THREE.Matrix4().makeTranslation(A.NECK.x, A.NECK.y, A.NECK.z).multiply(new THREE.Matrix4().makeRotationX(-A.HEAD_TILT)); // head frame -> body space as authored
  let n = 0, left = 0, off = 0;
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(col.getX(i) - ringC.r) > 1e-4 || Math.abs(col.getY(i) - ringC.g) > 1e-4 || Math.abs(col.getZ(i) - ringC.b) > 1e-4) continue;
    n++;
    v.fromBufferAttribute(pos, i).applyMatrix4(back);
    if (v.x < 0) left++;
    off = Math.max(off, Math.abs(SF.headSdfIn([v.x, v.y, v.z])));   // (the head's own surface now; it was the nearest ellipsoid)
  }
  ok(n > 0 && left > 0 && left < n, `the rings are part of the FACE mesh, one round each eye (${left} + ${n - left} vertices), no new mesh`);
  for (let shape = 0; shape < FG.EYE_STYLES.length; shape++) {
    const e = A.createSquirrel({ fur: 13, belly: 1, eyes: 2, eyeShape: shape }), g = e.faceMesh.geometry, P = g.attributes.position, K = g.attributes.color, D = e.faceMesh.morphTargetDictionary;
    const tall = (name) => {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < P.count; i++) {
        if (Math.abs(K.getX(i) - ringC.r) > 1e-4 || Math.abs(K.getY(i) - ringC.g) > 1e-4 || Math.abs(K.getZ(i) - ringC.b) > 1e-4) continue;
        const y = P.getY(i) + (name ? g.morphAttributes.position[D[name]].getY(i) : 0); lo = Math.min(lo, y); hi = Math.max(hi, y);
      }
      return hi - lo;
    };
    const open = tall(), shut = tall('blink') / open, smile = tall('happy') / open;
    ok(open > 0.1 && shut < 0.35 && smile < 0.6, `${FG.EYE_STYLES[shape].id}: the ring closes with the eye (shut ${(shut * 100).toFixed(0)}%, smiling ${(smile * 100).toFixed(0)}% of its open height)`);
  }
  ok(off < 0.012, `…laid on the skull: no ring vertex is more than ${off.toFixed(4)} off the skull's surface (the facets sit up to 0.008 inside it)`);
}

// ---- A2. the six eyes ---------------------------------------------------------------------------------------
console.log('\nSQWIRL CUTE A2: six eye shapes, twelve colours, and the button eye for everyone who has not chosen');
{
  const { sanitizeLook, DEFAULT_LOOK } = await import(url('server/persistence.js'));
  const key = (l) => { const p = A.createSquirrel(l).faceMesh.geometry.attributes, a = p.position.array, c = p.color.array; let h = a.length; for (let i = 0; i < a.length; i += 7) h = (h * 31 + Math.round(a[i] * 1e4) + Math.round(c[i] * 255) * 7) | 0; return h; };
  const shapes = FG.EYE_STYLES.map((_, i) => key({ eyeShape: i }));
  ok(FG.EYE_STYLES.length === 6 && FG.EYE_STYLES[0].id === 'button' && new Set(shapes).size === 6, `six different eyes, the first of them the button: ${FG.EYE_STYLES.map((e) => e.id).join(', ')}`);
  ok(A.EYE_COLORS.length === 12 && A.EYE_GLOWS.length === 12 && A.EYE_COLOR_NAMES.length === 12 && new Set(A.EYE_COLORS.map((_, i) => key({ eyes: i }))).size === 12, 'twelve different colours, each with a glow and a name');
  ok(key({}) === shapes[0] && key({ eyes: 3, eyes2: 4 }) === key({ eyes: 3 }) && key({ eyes: 3, eyes2: 1 }) !== key({ eyes: 3 }), 'a look with no eye shape gets the button; the other eye matches unless it is given a colour of its own');
  const old = sanitizeLook({ fur: 4, eyes: 3 });
  ok(old.eyes === 3 && old.eyeShape === 0 && old.eyes2 === 0 && DEFAULT_LOOK.eyeShape === 0, 'an old save keeps its eye colour and gets the button eye');
  const wild = sanitizeLook({ eyes: 99, eyeShape: 99, eyes2: 99 }), junk = sanitizeLook({ eyes: 'x', eyeShape: {}, eyes2: -4 });
  ok(wild.eyes === A.EYE_COLORS.length - 1 && wild.eyeShape === FG.EYE_STYLES.length - 1 && wild.eyes2 === A.EYE_COLORS.length && junk.eyes === 0 && junk.eyeShape === 0 && junk.eyes2 === 0, 'the server holds all three to what the game can draw');
  ok(FG.EYE_STYLES.every((e) => e.x <= FG.EYE_MOST.x && e.y <= FG.EYE_MOST.y), 'EYE_MOST, the room hats and cheeks leave, holds every shape');
}

// ---- B. the head grows with chonk ------------------------------------------------------------------------
console.log('\nSQWIRL CUTE B: the head grows a little with chonk (baby-round, not pin-headed)');
{
  const hs = [0, 2, 5, 6, 8, 10].map((c) => FG.proportions(c, 5).headS);
  ok(hs[0] === 1 && hs[1] === 1 && hs[2] === 1, 'up to the midpoint the head is untouched (chonk 0, 2, 5: headS 1)');
  ok(hs[3] > 1 && hs[4] > hs[3] && Math.abs(hs[5] - FG.HEAD_CHONK_MAX) < 1e-12 && FG.HEAD_CHONK_MAX > 1.05 && FG.HEAD_CHONK_MAX <= 1.15,
    `past it the head grows steadily, to ${FG.HEAD_CHONK_MAX} at chonk 10 (a little: at most 15%)`);
  const big = A.createSquirrel({ chonk: 10 });
  ok(big.head.scale.x === big.headS * A.HEAD_POP && big.head.scale.y === big.head.scale.x && big.head.scale.z === big.head.scale.x && big.headS === FG.HEAD_CHONK_MAX,
    'the head GROUP carries it, a uniform scale about the neck (eyes, ears and cheeks grow together)');
  A.applyGear(big, { h: ['nutshellHelm', 1] });
  const hat = big.head.children.find((c) => c.userData.isHat);
  ok(!!hat && hat.parent === big.head, '…and a hat rides the head group, so it grows with the head it sits on');
  const lie = (c) => { const q = A.createSquirrel({ chonk: c }); AP.applyBark(q, q.trunk, 0, 0, { gap: 0.45 }); return q.body.position.z; };
  ok(lie(10) < lie(5) - 0.02, `a climbing chonk-10 sqwirl lies ${(lie(5) - lie(10)).toFixed(3)} u further off the bark than a chonk-5 one (its belly is deeper; test/climbfeel.mjs holds head and belly out of the bark)`);
}

// ---- C. the determined face ----------------------------------------------------------------------------
console.log('\nSQWIRL CUTE C: the determined (focus) face reads determined, not grumpy');
{
  const sq = A.createSquirrel({ fur: 2, eyes: 0, cheeks: 5 });
  const fm = sq.faceMesh, g = fm.geometry, pos = g.attributes.position, col = g.attributes.color;
  const fi = fm.morphTargetDictionary.focus, dp = g.morphAttributes.position[fi];
  const back = new THREE.Matrix4().makeTranslation(A.NECK.x, A.NECK.y, A.NECK.z).multiply(new THREE.Matrix4().makeRotationX(-A.HEAD_TILT));
  const L = FG.faceLayout(FG.proportions(5, 5));
  // the RIGHT eye's vertices (+x), as built and at full focus, in the eye's own frame (u out, v up)
  const eye = [];
  const parts = A.eyeParts(L, A.eyesOf({}, 0)), corners = (g) => (g.index ? g.index.count : g.attributes.position.count);
  const half = parts.slice(0, parts.length / 2).reduce((n, g) => n + corners(g), 0);
  for (let i = half; i < half + corners(parts[parts.length / 2]); i++) {
    const p0 = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(back);
    const p1 = new THREE.Vector3().fromBufferAttribute(pos, i).add(new THREE.Vector3().fromBufferAttribute(dp, i)).applyMatrix4(back);
    eye.push({ u0: (p0.x - L.eyeX) / FG.EYE_SHAPE.x, y0: p0.y, y1: p1.y, u1: (p1.x - L.eyeX) / FG.EYE_SHAPE.x });
  }
  const top = (k, lo, hi) => Math.max(...eye.filter((e) => e[k === 'y1' ? 'u1' : 'u0'] >= lo && e[k === 'y1' ? 'u1' : 'u0'] <= hi).map((e) => e[k]));
  const tilt = top('y1', 0.3, 0.8) - top('y1', -0.8, -0.3);    // outer quarter's lid over the inner quarter's
  const h0 = Math.max(...eye.map((e) => e.y0)) - Math.min(...eye.map((e) => e.y0));
  const h1 = Math.max(...eye.map((e) => e.y1)) - Math.min(...eye.map((e) => e.y1));
  // PROVEN-FAIL: the shipped focus lid (0.2 + 0.42 u, of the eye's height) over the same quarters
  const oldTilt = FG.EYE_SHAPE.y * 0.42 * (0.55 - -0.55);
  ok(oldTilt > 0.02, `PROVEN-FAIL: the old focus lid fell ${oldTilt.toFixed(3)} across the same quarters of the eye, the angry V`);
  ok(tilt >= 0 && tilt < 0.012, `the focus squint tips only slightly toward the nose: its lid falls ${tilt.toFixed(4)} across the eye (a small brow tilt at most)`);
  ok(h1 > 0.45 * h0 && h1 < 0.8 * h0, `…and narrows the eye to ${(100 * h1 / h0).toFixed(0)}% of its open height: a squint, still a bright eye`);
  // the puffed cheeks. MOVED PIN (the cheeks lane): they used to be a copy of the pouch in the face mesh,
  // buried at rest; the pouch is the head's own skin now (two morph targets on the HEAD mesh) and the
  // determined face raises those same two weights, so this pins that, and that the copy is gone.
  const furC = new THREE.Color(A.FUR_COLORS[2]);
  let furN = 0;
  const EL = FG.faceLayout(FG.proportions(5, 5)), farFromEyes = (i) => pos.getZ(i) + A.NECK.z > EL.earZ + 0.08 && Math.hypot(Math.abs(pos.getX(i)) - EL.eyeX, pos.getY(i) + A.NECK.y - EL.eyeY) > FG.EYE_MOST.y * 1.25;
  for (let i = 0; i < pos.count; i++) if (Math.abs(col.getX(i) - furC.r) < 1e-4 && Math.abs(col.getY(i) - furC.g) < 1e-4 && Math.abs(col.getZ(i) - furC.b) < 1e-4 && farFromEyes(i)) furN++;
  ok(furN === 0, `the face mesh carries no copy of the pouch any more (${furN} fur-coloured vertices in it away from the lids and the ears)`);
  const hm = sq.headMesh, hd = hm.morphTargetDictionary, hw = () => [hm.morphTargetInfluences[hd.cheekL], hm.morphTargetInfluences[hd.cheekR]];
  const w0 = hw();
  for (let i = 0; i <= 36; i++) F.updateFace(sq, { attackAnimT: 0.5 }, 0, 400 + i / 60);
  const w1 = hw();
  ok(w0[0] === 0.5 && w1[0] > w0[0] + 0.25 && w1[1] > w0[1] + 0.25 && w1[0] <= F.CHEEK.cap,
    `…the determined face puffs the head's own pouch: cheek weights ${w0.map((x) => x.toFixed(2)).join('/')} at rest, ${w1.map((x) => x.toFixed(2)).join('/')} attacking`);
  // the ears, driven: attacking comes up to a determined face with the ears forward, not pinned back
  const W = (s, k) => s.faceMesh.morphTargetInfluences[s.faceMesh.morphTargetDictionary[k]];
  const s2 = A.createSquirrel({});
  for (let i = 0; i <= 36; i++) F.updateFace(s2, { attackAnimT: 0.5 }, 0, 300 + i / 60);
  ok(W(s2, 'focus') > 0.6 && W(s2, 'earL') < 0 && W(s2, 'earR') < 0 && F.EAR_FOCUS > 0,
    `attacking: focus ${W(s2, 'focus').toFixed(2)}, the ears come up and forward (${W(s2, 'earL').toFixed(2)} / ${W(s2, 'earR').toFixed(2)}; they used to sweep back +0.47)`);
}

// ---- D. the rest paws ----------------------------------------------------------------------------------
console.log('\nSQWIRL CUTE D: the resting paws curl up at the chest, and nothing else moves');
{
  const pawY = (ent, side) => { ent.group.updateMatrixWorld(true); const p = side > 0 ? ent.pawR : ent.pawL; return p.localToWorld(p.userData.anchor.clone()).y; };
  // the paws in the idle, and where the pose base would hold them at the same breath (the elbows set to 0)
  const idleRun = (blk) => {
    let out = null;
    R.runMotion({ ...M('idle'), n: 1, t0: 1.2 }, env, blk, (i, tm, ent) => {
      out = { R: pawY(ent, 1), L: pawY(ent, -1), eR: ent.elbowR.rotation.x, eL: ent.elbowL.rotation.x };
      const eR = ent.elbowR.rotation.x, eL = ent.elbowL.rotation.x;
      ent.elbowR.rotation.x = 0; ent.elbowL.rotation.x = 0;
      out.R0 = pawY(ent, 1); out.L0 = pawY(ent, -1);
      ent.elbowR.rotation.x = eR; ent.elbowL.rotation.x = eL;
    });
    return out;
  };
  for (const chonk of [0, 5, 10]) {
    const r = idleRun({ chonk });
    ok(r.R - r.R0 > 0.08 && r.L - r.L0 > 0.08 && Math.min(r.R, r.L) > (chonk === 10 ? 0.37 : 0.44),
      `chonk ${chonk} idle (the shipped animateSquirrel): both paws up at the chest, y ${r.R.toFixed(3)} / ${r.L.toFixed(3)}, where the pose base holds them at ${r.R0.toFixed(3)} / ${r.L0.toFixed(3)}`);
  }
  const armed = idleRun({ chonk: 5, gear: { w: ['twigSword', 1] } });
  // (the weapons build: an armed paw holds its weapon family's own carriage, weaponpose.js KEYS[fam].rest)
  const WPK = (await import(url('public/js/weaponpose.js'))).KEYS.blade.rest.R.pose.e;
  ok(Math.abs(armed.eR - WPK) < 0.02 && Math.abs(armed.eL - AP.REST_CURL) < 0.02,
    `armed idle: the sword paw keeps its blade carriage (elbow ${armed.eR.toFixed(3)}, the family's ${WPK}), the free paw curls (${armed.eL.toFixed(3)})`);
  // the pose base is untouched: every branch starts from elbow 0 (motion.js resetPose) exactly as before
  const sq = A.createSquirrel({});
  ok(sq.elbowR.rotation.x === AP.REST_CURL, `as built (what the creator shows) the elbows are in the rest carriage (${AP.REST_CURL})`);
  MO.resetPose(sq, sq.tailRest);
  ok(sq.elbowR.rotation.x === 0 && sq.elbowL.rotation.x === 0, '…and resetPose returns them to the pose base, 0, which every other arm pose is tuned against');
  const walk = AP.gaitPose(0.3, 1, 0, AP.strideLength(7)), jump = AP.jumpPose(-3);
  const idle = AP.idleArms(0);
  ok(walk.arms.r.e !== AP.REST_CURL && jump.arms.r.e !== AP.REST_CURL && idle.r.e === AP.REST_CURL && AP.idleArms(0, true).r.e === 0,
    'only the idle asks for the rest carriage (the gait and the jump keep their own elbows); a held paw asks for the grip carriage');
}

// ---- E. the head stays up through the bound ---------------------------------------------------------
console.log('\nSQWIRL CUTE E: the head stays up through the run and the sprint');
{
  const q = new THREE.Quaternion(), f = new THREE.Vector3();
  for (const id of ['walk', 'sprint']) for (const chonk of [0, 5, 10]) {
    let lo = Infinity, hi = -Infinity, noseLow = Infinity;
    R.runMotion({ ...M(id), dt: 1 / 60, n: 25, t0: 0.2 }, env, { chonk }, () => {}, (tm, ent) => {
      ent.head.getWorldQuaternion(q); f.set(0, 0, 1).applyQuaternion(q);
      const d = Math.atan2(-f.y, Math.hypot(f.x, f.z)) * 180 / Math.PI;
      lo = Math.min(lo, d); hi = Math.max(hi, d);
      const nose = ent.head.localToWorld(new THREE.Vector3(0, NOSE.noseY - A.NECK.y, NOSE.noseZ - A.NECK.z).applyAxisAngle(new THREE.Vector3(1, 0, 0), A.HEAD_TILT));
      noseLow = Math.min(noseLow, nose.y - ent.group.position.y);
    });
    // (the animation lane: the sprint is a LEVEL gallop now, the whole body low and long, its back about
    // 0.5 u up, so its nose rides lower than the old forward-leaning bound's 0.45; what this pins is that
    // the face looks ahead and is held well off the ground, not driven at it)
    const noseMin = id === 'sprint' ? 0.3 : 0.45;
    ok(lo > 5 && hi < 22 && noseLow > noseMin, `${id} chonk ${chonk}: the face rides ${lo.toFixed(0)}-${hi.toFixed(0)} degrees below level through the stride (it rode the body: up to 44), the nose at least ${noseLow.toFixed(2)} u up (> ${noseMin})`);
  }
}

console.log(failed ? `\nSQWIRL CUTE FAIL (${failed})` : '\nSQWIRL CUTE PASS');
process.exit(failed ? 1 : 0);
