#!/usr/bin/env node
import { register } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (n, d = null) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const ROOT = flag('--root') ? path.resolve(flag('--root')) : HERE;
process.chdir(ROOT); // test/_threehook.mjs resolves the browser specifiers against the cwd
register(pathToFileURL(path.join(HERE, 'test/_threehook.mjs')).href);
const ONLY = flag('--only') ? new Set(flag('--only').split(',')) : null;

const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href;
const R = await import(pathToFileURL(path.join(HERE, 'scripts/sqwirl-rig.mjs')).href);
const THREE = await import(url('public/vendor/three/three.module.js'));
const A = await import(url('public/js/actors.js'));
const G = await import(url('public/js/grip.js'));
const FG = await import(url('shared/facegeom.js'));
const { proportions, faceLayout } = FG;
// The body lane pear-deforms every trunk part (facegeom torsoPear); the hull ellipsoids below are the
// shapes BEFORE that, so a body point is un-peared before it is tested against a trunk ellipsoid.
// (A tree without the pear gets the identity.) The head is tipped HEAD_TILT about NECK the same way.
const unpear = FG.unpearPoint ? (p, bh) => FG.unpearPoint(p, bh) : (p) => p;
const TILT = A.HEAD_TILT || 0, NECKP = A.NECK || { x: 0, y: 0.72, z: 0.06 };
function untilt(p) { // body point -> where it was on the untipped head
  const y = p[1] - NECKP.y, z = p[2] - NECKP.z, c = Math.cos(-TILT), s = Math.sin(-TILT);
  return [p[0], NECKP.y + y * c - z * s, NECKP.z + y * s + z * c];
}
const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
const CAM = fs.readFileSync('public/js/camassist.js', 'utf8');
const anim = await import('data:text/javascript,' + encodeURIComponent(
  R.animModuleSource(MAIN, (s) => (s.startsWith('./') ? url('public/js/' + s.slice(2)) : url(s.slice(1)))),
));
const C = R.gameConsts(MAIN, CAM);
const PX = 800 / (2 * C.VIEW_SIZE / C.PLAY_ZOOM);
const env = { createSquirrel: A.createSquirrel, applyGear: A.applyGear, setWeaponThrown: G.setWeaponThrown, anim, remote: R.remoteFields(MAIN) };
const out = { px_per_unit: +PX.toFixed(2), joins: {}, motions: {} };
const f3 = (v) => +(+v).toFixed(3);

// ---------------------------------------------------------------------------------------------
// The body hull, as the ellipsoids createSquirrel builds (actors.js bodyParts). part() scales,
// THEN rotates about X, THEN translates, so a point is tested in the ellipsoid's own frame.
// ---------------------------------------------------------------------------------------------
function hull(chonk) {
  const { bodyW, bodyH } = proportions(chonk, 5);
  const L = faceLayout({ cheekX: 1, cheekZ: 1, bodyW, bodyH });
  const E = (c, r, s, rx = 0) => ({ c, a: [r * s[0], r * s[1], r * s[2]], rx });
  return {
    bodyW, bodyH,
    torso: E([0, 0.42, -0.02], 0.36, [bodyW, 1.25 * bodyH, 1.05 * bodyW], 0.25),
    belly: E([L.belly.cx, L.belly.cy, L.belly.cz], 0.27, [L.belly.sx, L.belly.sy, L.belly.sz], 0.2),
    head: E([0, 0.88, 0.14], 0.23, [1, 0.95, 1.05]),
    haunchR: E([0.24 * bodyW, 0.2, -0.06], 0.17, [bodyW, 1.15, 1.2 * bodyW]),
    haunchL: E([-0.24 * bodyW, 0.2, -0.06], 0.17, [bodyW, 1.15, 1.2 * bodyW]),
    // the body lane's SHOULDER MASSES (part of the trunk mesh) when the rig has them
    massR: A.shoulderMassFrame ? A.shoulderMassFrame(1, bodyW, bodyH) : null,
    massL: A.shoulderMassFrame ? A.shoulderMassFrame(-1, bodyW, bodyH) : null,
  };
}
// normalised radius in a shoulder-mass frame (centre, three axes, three semi-axes)
function qMass(M, p) {
  const d = [p[0] - M.c[0], p[1] - M.c[1], p[2] - M.c[2]];
  return Math.hypot(...M.axes.map((ax, k) => (d[0] * ax.x + d[1] * ax.y + d[2] * ax.z) / M.a[k]));
}
function local(E, p) { // p (body-local) in the ellipsoid's unrotated, unscaled frame
  const dx = p[0] - E.c[0], dy = p[1] - E.c[1], dz = p[2] - E.c[2];
  const c = Math.cos(E.rx), s = Math.sin(E.rx);
  return [dx, dy * c + dz * s, -dy * s + dz * c];
}
const q = (E, p) => { const l = local(E, p); return Math.hypot(l[0] / E.a[0], l[1] / E.a[1], l[2] / E.a[2]); };
function normal(E, p) { // outward normal in body space: the gradient, rotated back
  const l = local(E, p);
  const g = [l[0] / E.a[0] ** 2, l[1] / E.a[1] ** 2, l[2] / E.a[2] ** 2];
  const c = Math.cos(E.rx), s = Math.sin(E.rx);
  const v = [g[0], g[1] * c - g[2] * s, g[1] * s + g[2] * c];
  const n = Math.hypot(...v); return v.map((x) => x / n);
}
const inside = (H, p) => {
  const u = unpear(p, H.bodyH);
  return [H.torso, H.belly, H.haunchR, H.haunchL].some((E) => q(E, u) < 1) || q(H.head, untilt(p)) < 1 || [H.massR, H.massL].some((M) => M && qMass(M, u) < 1);
};
function sphereDirs(n) { const d = []; for (let i = 0; i < n; i++) { const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), t = i * 2.399963; d.push([Math.cos(t) * r, y, Math.sin(t) * r]); } return d; }
const DIRS = sphereDirs(4000);

// A joint ball of radius r at centre p against ellipsoid E (and the whole hull for "visible"):
// crease = mean angle between the ball's normal and E's normal along their intersection curve.
function joint(H, E, p, r) {
  let out = 0, crease = 0, cn = 0, proud = 0;
  for (const d of DIRS) {
    const s = [p[0] + d[0] * r, p[1] + d[1] * r, p[2] + d[2] * r];
    const qq = q(E, s);
    if (!inside(H, s)) out++;
    if (qq > 1) {
      const l = local(E, s), len = Math.hypot(...l);
      proud = Math.max(proud, len - len / qq);
    }
    if (Math.abs(qq - 1) < 0.012) {
      const n = normal(E, s);
      crease += Math.acos(Math.max(-1, Math.min(1, n[0] * d[0] + n[1] * d[1] + n[2] * d[2]))) * 180 / Math.PI; cn++;
    }
  }
  return { pivot_q: f3(q(E, p)), ball_r: r, ball_visible_frac: f3(out / DIRS.length), ball_proud: f3(proud), crease_deg: cn ? +(crease / cn).toFixed(1) : null };
}
// THE SHOULDER MASS JOIN (body lane): the geometric crease between the mass and the torso along
// their intersection (as `joint` measures a ball), how far it stands proud, AND the SHADING step:
// the angle between the normals the trunk mesh actually carries there and the torso's own normals.
// Lighting reads normals, not geometry, so the shading step is the seam a player can see; for the
// old shoulder ball (its own sphere normals) the two numbers are the same thing.
function massJoin(H, e, bw) {
  const M = H.massR;
  let crease = 0, cn = 0, proud = 0;
  for (const d of DIRS) {
    const lp = [d[0] * M.a[0], d[1] * M.a[1], d[2] * M.a[2]];
    const s = [0, 1, 2].map((k) => M.c[k] + lp[0] * M.axes[0].getComponent(k) + lp[1] * M.axes[1].getComponent(k) + lp[2] * M.axes[2].getComponent(k));
    const qq = q(H.torso, s);
    if (qq > 1) { const l = local(H.torso, s), len = Math.hypot(...l); proud = Math.max(proud, len - len / qq); }
    if (Math.abs(qq - 1) < 0.012) {
      // the mass's geometric normal at s: the gradient of its ellipsoid, in body space
      const g = [d[0] / M.a[0], d[1] / M.a[1], d[2] / M.a[2]];
      const gn = [0, 1, 2].map((k) => g[0] * M.axes[0].getComponent(k) + g[1] * M.axes[1].getComponent(k) + g[2] * M.axes[2].getComponent(k));
      const L = Math.hypot(...gn), tn = normal(H.torso, s);
      crease += Math.acos(Math.max(-1, Math.min(1, (gn[0] * tn[0] + gn[1] * tn[1] + gn[2] * tn[2]) / L))) * 180 / Math.PI; cn++;
    }
  }
  // the baked normals: trunk vertices on the mass that sit within 0.01 of the torso surface
  const pos = e.trunk.geometry.attributes.position, nor = e.trunk.geometry.attributes.normal;
  let step = 0, sn = 0, stepMax = 0;
  for (let i = 0; i < pos.count; i++) {
    const p = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const u = unpear(p, H.bodyH);                               // the trunk is pear-deformed: test the shape it came from
    if (Math.abs(qMass(M, u) - 1) > 1e-3) continue;            // a vertex OF the right mass
    const qq = q(H.torso, u);
    if (qq < 1 || qq > 1.03) continue;                          // at the join, and visible
    const tn = FG.pearNormal ? FG.pearNormal({ c: H.torso.c, a: H.torso.a, rx: H.torso.rx }, p, H.bodyH) : normal(H.torso, p);
    const a = Math.acos(Math.max(-1, Math.min(1, nor.getX(i) * tn[0] + nor.getY(i) * tn[1] + nor.getZ(i) * tn[2]))) * 180 / Math.PI;
    step += a; sn++; stepMax = Math.max(stepMax, a);
  }
  return { protrusion: f3(proud), crease_deg: cn ? +(crease / cn).toFixed(1) : null, shading_step_deg: sn ? +(step / sn).toFixed(1) : null, shading_step_max_deg: +stepMax.toFixed(1), join_vertices: sn };
}
const vtmp = new THREE.Vector3();
function visibleFrac(H, mesh, root) { // fraction of a mesh's vertices outside the body hull (body-local)
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const pos = mesh.geometry.attributes.position; let o = 0, n = 0;
  for (let i = 0; i < pos.count; i += 2) {
    vtmp.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(inv);
    n++; if (!inside(H, [vtmp.x, vtmp.y, vtmp.z])) o++;
  }
  return f3(o / n);
}
const tagged = (root, tag) => { const r = []; root.traverse((o) => { if (o.userData && o.userData[tag]) r.push(o); }); return r; };

for (const chonk of [0, 5, 10]) {
  const H = hull(chonk);
  const e = A.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk });
  const bw = H.bodyW;
  // the shoulder pivot the rig actually builds (grip.js's SHOULDER, which actors.js imports)
  const sh = [G.SHOULDER.x * bw, G.SHOULDER.y, G.SHOULDER.z * bw], hip = [0.25 * bw, 0.2, 0.02 * bw];
  const rootR = A.ARM_RADII ? A.ARM_RADII.upper : 0.075; // the part of the limb that turns about the pivot
  const upper = tagged(e.armR, 'isUpperArm')[0], fore = tagged(e.armR, 'isForearm')[0], paw = tagged(e.armR, 'isPaw')[0];
  const leg = tagged(e.legR, 'isHindLeg')[0];
  out.joins['chonk' + chonk] = {
    bodyW: f3(bw),
    torso_semi_axes: H.torso.a.map(f3), haunch_semi_axes: H.haunchR.a.map(f3), head_semi_axes: H.head.a.map(f3),
    shoulder_vs_torso: joint(H, H.torso, sh, rootR),
    shoulder_mass: H.massR ? massJoin(H, e, bw) : null,
    hip_vs_haunch: joint(H, H.haunchR, hip, 0.075),
    hip_vs_torso_q: f3(q(H.torso, hip)),
    visible_frac: {
      upper_arm: visibleFrac(H, upper, e.body), forearm: visibleFrac(H, fore, e.body), paw: visibleFrac(H, paw, e.body),
      hind_leg: visibleFrac(H, leg, e.body), tail: visibleFrac(H, e.tail, e.body),
    },
    diameters: { upper_arm: 2 * (A.ARM_RADII ? A.ARM_RADII.upper : 0.075), forearm_at_elbow: 2 * (A.ARM_RADII ? A.ARM_RADII.elbow : 0.065), wrist: 2 * (A.ARM_RADII ? A.ARM_RADII.wrist : 0.05), shin: 0.15, haunch_width: f3(2 * H.haunchR.a[0]), torso_width: f3(2 * H.torso.a[0]), head_width: 0.46 },
  };
}
// limb lengths (actors.js ARM RIG / HIND LEG RIG; the arm's from grip.js, which actors.js imports).
// The paw's length is its extent along the forearm's direction, measured off the built mesh.
function pawLen() {
  const e = A.createSquirrel({ chonk: 5 });
  const paw = tagged(e.armR, 'isPaw')[0], dir = new THREE.Vector3(G.PAW.x, G.PAW.y, G.PAW.z).normalize();
  const pos = paw.geometry.attributes.position; let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < pos.count; i++) { const d = pos.getX(i) * dir.x + pos.getY(i) * dir.y + pos.getZ(i) * dir.z; lo = Math.min(lo, d); hi = Math.max(hi, d); }
  return f3(hi - lo);
}
out.limbs = {
  upper_arm_len: f3(Math.hypot(G.ELBOW.x, G.ELBOW.y, G.ELBOW.z)), forearm_len: f3(Math.hypot(G.PAW.x, G.PAW.y, G.PAW.z)), paw_len: pawLen(),
  shin_len: f3(Math.hypot(0, 0.15, 0.06)), foot_len: f3(0.09 * 1.75 * 2),
};

// ---------------------------------------------------------------------------------------------
// Per motion
// ---------------------------------------------------------------------------------------------
const qa = new THREE.Quaternion();
const angle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.dot(b))));
const PAW = new THREE.Vector3(G.PAW.x, G.PAW.y, G.PAW.z);
const FOOT = new THREE.Vector3(0, -0.15 + 0.005, 0.06 + 0.1);
const ALL = R.motions(C, anim.EMOTE_DUR);
for (const M of ALL) {
  if (ONLY && !ONLY.has(M.id)) continue;
  const res = {};
  const blocks = M.blocks ? M.blocks : [0, 5, 10].map((c) => ({ chonk: c }));
  for (const blk of blocks) {
    const key = blk.label || 'chonk' + blk.chonk;
    const prev = {}; const snap = { body: [0, 0], tail: [0, 0], armR: [0, 0], armL: [0, 0], legR: [0, 0] };
    let scaleSnap = [0, 0];
    // FOOT / PAW SLIDE (motion build): while a hind foot (or forepaw) is on the ground, how far it
    // moves across the ground, against how far the body travelled. 0 = planted, 1 = glued to the body.
    const slide = { foot: { slide: 0, contact: 0, prev: null }, paw: { slide: 0, contact: 0, prev: null }, dist: 0, frames: 0, prevG: null };
    let aniso = 1, belowFloor = { body: 0, tail: 0, arms: 0, legs: 0 }, armStretch = [Infinity, 0], maxLift = 0;
    // THE LANDING (motion build): after t = 0 on the drop, the deepest trunk squash and when the
    // squash last differs from rest by more than 1% (the settle)
    const land = { minSy: 1, settle: 0 };
    const pawBox = new THREE.Box3(), footBox = new THREE.Box3();
    const restUpper = Math.hypot(0.03, 0.18, 0.07);
    // a travelling gait is measured over 2 s, not just the sheet's one stride, so slide is an average
    const Mm = M.speed ? { ...M, n: Math.round(2 / M.dt) } : M;
    R.runMotion(Mm, env, blk, () => {}, (tm, ent, fr) => {
      ent.group.updateMatrixWorld(true);
      // Snaps are measured on the rotations the code WRITES: the body against the world (the group
      // carries no scale), every limb and the tail against the body. Not world quaternions: under a
      // non-uniform body scale a child's world matrix is sheared, and decomposing it is meaningless.
      for (const [k, o] of [['body', ent.body], ['tail', ent.tail], ['armR', ent.armR], ['armL', ent.armL], ['legR', ent.legR]]) {
        if (k === 'body') qa.copy(ent.group.quaternion).multiply(o.quaternion); else qa.copy(o.quaternion);
        if (prev[k]) { const d = angle(prev[k], qa); if (d > snap[k][0]) snap[k] = [d, tm]; }
        prev[k] = qa.clone();
      }
      const sqn = ent.trunk || ent.body; // squash lives on the trunk when the body lane's split is in
      const sc = sqn.scale.toArray();
      if (prev.scale) { const d = Math.max(...sc.map((v, i) => Math.abs(v - prev.scale[i]))); if (d > scaleSnap[0]) scaleSnap = [d, tm]; }
      prev.scale = sc;
      const s = sqn.scale; aniso = Math.max(aniso, Math.max(s.x, s.y, s.z) / Math.min(s.x, s.y, s.z));
      if (M.id === 'drop' && tm >= 0) { land.minSy = Math.min(land.minSy, s.y); if (Math.abs(s.y - 1) > 0.01) land.settle = tm; }
      // the upper arm's world length (parent scale is inherited, so a non-uniform body scale shears it)
      const a0 = ent.armR.getWorldPosition(new THREE.Vector3()), a1 = ent.elbowR.getWorldPosition(new THREE.Vector3());
      const len = a0.distanceTo(a1) / restUpper; armStretch = [Math.min(armStretch[0], len), Math.max(armStretch[1], len)];
      // paw / foot travel relative to the group origin (the treadmill point on the ground)
      const gp = ent.group.position;
      const pw = ent.elbowR.localToWorld(PAW.clone()).sub(gp); const ft = ent.legR.localToWorld(FOOT.clone()).sub(gp);
      pawBox.expandByPoint(pw); footBox.expandByPoint(ft);
      // below the floor: only while the squirrel is standing on it (not airborne, not on a wall, not gliding)
      const grounded = !M.air && !M.bark && !(fr.y > 1e-6) && !(fr.st.jumping);
      if (grounded) {
        const g = ent.group.position;
        if (slide.prevG) slide.dist += Math.hypot(g.x - slide.prevG[0], g.z - slide.prevG[1]);
        slide.prevG = [g.x, g.z]; slide.frames++;
        const legMesh = tagged(ent.legR, 'isHindLeg')[0], pawMesh = tagged(ent.elbowR, 'isPaw')[0];
        const lowest = (mesh) => { let m = Infinity; const pa = mesh.geometry.attributes.position; for (let i = 0; i < pa.count; i++) { vtmp.fromBufferAttribute(pa, i).applyMatrix4(mesh.matrixWorld); if (vtmp.y < m) m = vtmp.y; } return m; };
        for (const [k, p, mesh] of [['foot', ent.legR.localToWorld(FOOT.clone()), legMesh], ['paw', ent.elbowR.localToWorld(PAW.clone()), pawMesh]]) {
          const S2 = slide[k];
          // on the ground = the part's lowest vertex within 2.5 cm of the floor (a pitched paw's centre
          // sits 0.13 above its sole, so a centre-height test would never see it land); the slide is
          // how far its centre then moves across the ground
          const on = lowest(mesh) - g.y < 0.025;
          if (on) { S2.contact++; if (S2.prev) S2.slide += Math.hypot(p.x - S2.prev[0], p.z - S2.prev[1]); S2.prev = [p.x, p.z]; } else S2.prev = null;
        }
      } else { slide.prevG = null; slide.foot.prev = null; slide.paw.prev = null; }
      if (grounded && ent.motion && ent.motion.lift > maxLift) maxLift = ent.motion.lift; // motion.js contact(): how far the floor had to carry the body
      if (grounded) {
        const minY = (root) => { let m = Infinity; root.traverse((o) => { if (!o.isMesh || !o.visible) return; const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i += 3) { vtmp.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); if (vtmp.y < m) m = vtmp.y; } }); return m; };
        // body = the torso and head meshes (one merged mesh before the rig split, `trunk` + `headMesh` after)
        const bodyOnly = (() => { let m = Infinity; for (const mesh of ent.trunk ? [ent.trunk, ent.headMesh] : [ent.body]) { const p = mesh.geometry.attributes.position; for (let i = 0; i < p.count; i += 2) { vtmp.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld); if (vtmp.y < m) m = vtmp.y; } } return m; })();
        belowFloor.body = Math.min(belowFloor.body, bodyOnly);
        belowFloor.tail = Math.min(belowFloor.tail, minY(ent.tail));
        belowFloor.arms = Math.min(belowFloor.arms, minY(ent.armR), minY(ent.armL));
        belowFloor.legs = Math.min(belowFloor.legs, minY(ent.legR), minY(ent.legL));
      }
    });
    const size = (b) => b.isEmpty() ? [0, 0, 0] : b.getSize(new THREE.Vector3()).toArray().map(f3);
    res[key] = {
      max_frame_step_rad: Object.fromEntries(Object.entries(snap).map(([k, [d, t]]) => [k, { rad: f3(d), deg: +(d * 180 / Math.PI).toFixed(1), at: f3(t) }])),
      max_frame_scale_step: { d: f3(scaleSnap[0]), at: f3(scaleSnap[1]) },
      body_scale_anisotropy: f3(aniso),
      upper_arm_world_len_ratio: armStretch.map(f3),
      below_floor: Object.fromEntries(Object.entries(belowFloor).map(([k, v]) => [k, f3(Math.min(0, v))])),
      contact_lift_max: f3(maxLift),
      landing: M.id === 'drop' ? { peak_squash: f3(1 - land.minSy), settle_s: f3(land.settle) } : undefined,
      paw_travel_xyz: size(pawBox), paw_travel_px_max: +(Math.max(...size(pawBox)) * PX).toFixed(1),
      foot_travel_xyz: size(footBox), foot_travel_px_max: +(Math.max(...size(footBox)) * PX).toFixed(1),
      slide: slide.dist > 0.5 ? {
        body_dist: f3(slide.dist),
        foot_contact_frac: f3(slide.foot.contact / slide.frames), foot_slide_per_u: f3(slide.foot.slide / slide.dist),
        paw_contact_frac: f3(slide.paw.contact / slide.frames), paw_slide_per_u: f3(slide.paw.slide / slide.dist),
      } : null,
    };
  }
  out.motions[M.id] = res;
}

// The glide bank, as a number: the ROLL the viewer sees (the angle of the body's side axis out of
// the horizontal plane, from the world quaternion, so it means the same thing for any rig or pose
// code), straight vs full right vs full left, at 30, 60 and 144 fps (blk.hz runs the whole
// sequence at that frame rate). The shipped glideBankOf eased a per-FRAME yaw delta, so its bank
// was 7.6 / 3.8 / 1.6 degrees at 30 / 60 / 144 (audit 3.8).
{
  const M = ALL.find((m) => m.id === 'glide-bank');
  const qW = new THREE.Quaternion(), xa = new THREE.Vector3();
  out.glide_bank = { roll_deg_by_fps: {}, sway_only_deg: +(0.06 * 180 / Math.PI).toFixed(1) };
  for (const hz of [30, 60, 144]) {
    const roll = { straight: 0, right: 0, left: 0 };
    R.runMotion(M, env, { chonk: 5, hz }, () => {}, (tm, ent) => {
      ent.group.updateMatrixWorld(true);
      ent.body.getWorldQuaternion(qW);
      xa.set(1, 0, 0).applyQuaternion(qW);
      const r = Math.asin(Math.max(-1, Math.min(1, xa.y)));
      const seg = tm < 0.3 ? 'straight' : tm < 1.3 ? 'right' : 'left';
      if (tm > (seg === 'straight' ? 0 : seg === 'right' ? 0.8 : 1.8)) roll[seg] = Math.max(roll[seg], Math.abs(r));
    });
    out.glide_bank.roll_deg_by_fps[hz] = Object.fromEntries(Object.entries(roll).map(([k, v]) => [k, +(v * 180 / Math.PI).toFixed(1)]));
  }
}

// Arm pixel share at the game camera, from the sheet renderer's ID pass.
if (flag('--stats')) {
  const st = JSON.parse(fs.readFileSync(path.resolve(HERE, flag('--stats')), 'utf8'));
  const share = {};
  for (const sheet of Object.values(st)) {
    for (const [mid, blocks] of Object.entries(sheet)) {
      // single rest frames: the rig sheet, and the body lane's close-up sheet
      if (mid.startsWith('rig-') || mid.startsWith('body-')) { const b = blocks; const tot = b.body + b.arm + b.leg + b.tail + b.weapon; share[mid] = { arm_px: b.arm, total_px: tot, arm_share: f3(b.arm / tot), leg_px: b.leg, tail_px: b.tail }; continue; }
      share[mid] = {};
      for (const [bk, rows] of Object.entries(blocks)) {
        const sum = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
        const tot = sum('body') + sum('arm') + sum('leg') + sum('tail') + sum('weapon');
        share[mid][bk] = { mean_arm_px: +(sum('arm') / rows.length).toFixed(0), mean_total_px: +(tot / rows.length).toFixed(0), arm_share: f3(sum('arm') / tot), weapon_share: f3(sum('weapon') / tot), tail_share: f3(sum('tail') / tot) };
      }
    }
  }
  out.game_cam_pixels = share;
}

const J = flag('--json');
if (J) fs.writeFileSync(path.resolve(HERE, J), JSON.stringify(out, null, 1));
// ---- a readable summary ----
console.log(`game camera: ${PX.toFixed(2)} px per world unit (800 px tall view, zoom ${C.PLAY_ZOOM})`);
for (const [k, j] of Object.entries(out.joins)) {
  console.log(`\n${k}  bodyW ${j.bodyW}  torso semi-axes ${j.torso_semi_axes}  haunch ${j.haunch_semi_axes}`);
  console.log('  shoulder root vs torso:', JSON.stringify(j.shoulder_vs_torso));
  if (j.shoulder_mass) console.log('  shoulder mass join:    ', JSON.stringify(j.shoulder_mass));
  console.log('  hip ball vs haunch:    ', JSON.stringify(j.hip_vs_haunch), ' hip q in torso', j.hip_vs_torso_q);
  console.log('  visible vertex fraction:', JSON.stringify(j.visible_frac));
}
console.log('\nlimbs', JSON.stringify(out.limbs));
console.log('\nmotion                 chonk  snap body/tail/armR deg @t        aniso  armLen      belowFloor b/t/a/l        paw px  foot px');
for (const [id, res] of Object.entries(out.motions)) {
  for (const [k, r] of Object.entries(res)) {
    const s = r.max_frame_step_rad;
    console.log(`${id.padEnd(22)} ${k.slice(0, 12).padEnd(12)} ${String(s.body.deg).padStart(6)}@${String(s.body.at).padEnd(6)} ${String(s.tail.deg).padStart(6)} ${String(s.armR.deg).padStart(6)}   ${String(r.body_scale_anisotropy).padEnd(6)} ${r.upper_arm_world_len_ratio.join('-').padEnd(11)} ${Object.values(r.below_floor).join('/').padEnd(26)} ${String(r.paw_travel_px_max).padStart(6)} ${String(r.foot_travel_px_max).padStart(7)}  lift ${r.contact_lift_max}`);
  }
}
console.log('\nglide bank', JSON.stringify(out.glide_bank));
if (out.motions.drop) console.log('\nlanding (3 u drop): ' + Object.entries(out.motions.drop).map(([k, r]) => `${k} peak squash ${r.landing.peak_squash}, settles ${r.landing.settle_s} s`).join(' | '));
console.log('\nslide (grounded, travelling motions): body distance, then per hind foot / forepaw: contact fraction and slide per unit travelled');
for (const [id, res] of Object.entries(out.motions)) for (const [k, r] of Object.entries(res)) if (r.slide) {
  const z = r.slide;
  console.log(`  ${id.padEnd(14)} ${k.slice(0, 10).padEnd(10)} dist ${String(z.body_dist).padStart(6)}  foot contact ${z.foot_contact_frac} slide/u ${z.foot_slide_per_u}   paw contact ${z.paw_contact_frac} slide/u ${z.paw_slide_per_u}`);
}
if (out.game_cam_pixels) {
  console.log('\narm share of squirrel pixels at the game camera (mean over the sheet frames):');
  for (const [id, b] of Object.entries(out.game_cam_pixels)) {
    if (id.startsWith('rig-') || id.startsWith('body-')) { console.log(`  ${id}: arms ${b.arm_px} px of ${b.total_px} (${(b.arm_share * 100).toFixed(1)}%), legs ${b.leg_px}, tail ${b.tail_px}`); continue; }
    console.log(`  ${id.padEnd(22)} ` + Object.entries(b).map(([k, v]) => `${k.slice(0, 14)}: ${v.mean_arm_px}/${v.mean_total_px} px ${(v.arm_share * 100).toFixed(1)}%`).join(' | '));
  }
}
