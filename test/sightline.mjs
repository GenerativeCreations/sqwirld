// THE SIGHTLINE WINDOW (public/js/sightline.js): you can always see your own squirrel.
//
// Climb audit bug 1: on the far faces of a big trunk, or under a crown, the camera showed none of a
// climber. sightline.js opens a soft window in whatever stands between the lens and YOUR squirrel.
// This pins its two decisions that are not pixels, and the plumbing that makes them pixels:
//
//   1. THE PICK: what counts as "in the way". Unit shapes, the part filing (a trunk stays a trunk, a
//      crown a ball, a rope never counts), the real Drey at the boot camera (the village tree's far
//      faces hidden, its near face and the open lawn clear, a deck post alone never enough), and the
//      whole First Hollow checked against a brute-force raycast through the drawn triangles.
//   2. THE EASE: opens from the first hidden frame and shuts only after a held moment of clear
//      sight; smoothstep-shaped, so it starts and ends at zero speed (never a pop); a hitch frame
//      cannot jump it; a sightline flickering at an edge cannot make it flicker.
//   3. THE WINDOW: every lit material a zone draws carries it, nothing unlit, not the zone edges
//      (which have their own); the patch lands in the shader; the uniforms follow the squirrel.
//
// The pixels themselves (how much of the squirrel shows, before and after) are measured in a real
// browser by `node scripts/climb-audit-play.mjs vis OUT` (the lane report has the numbers).
//
// Run: node test/sightline.mjs   (from the repo root)

import { register } from 'node:module';
import fs from 'node:fs';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem: () => {} }; // browser-only shim

const THREE = await import('../public/vendor/three/three.module.js');
const sl = await import('../public/js/sightline.js');
const world = await import('../public/js/world.js');
const dg = await import('../shared/dungeon.js');
const { SIGHT, PART_BOX, PART_CYL, PART_BALL } = sl;

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// The committed baked levels, registered the way server/levels.js does, so the Drey is the Drey.
for (const f of fs.readdirSync('shared/levels')) {
  if (!f.endsWith('.json') || f === 'index.json') continue;
  dg.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(`shared/levels/${f}`, 'utf8')));
}
const SEED = 810502026; // server/index.js's production WORLD_SEED, the bake seed
const zoneOf = (id) => { const d = dg.generateZone(id, SEED); return { d, built: world.buildZoneMeshes({ ...d, exits: [] }, id, new THREE.Scene()) }; };

// The boot camera: yaw pi/4, pitch asin(28/44) (camassist PITCH_DEFAULT), CAM_RADIUS 44.
const PITCH = Math.asin(28 / 44), YAW = Math.PI / 4;
const V = new THREE.Vector3(Math.sin(YAW) * Math.cos(PITCH), Math.sin(PITCH), Math.cos(YAW) * Math.cos(PITCH));
const blockedAt = (built, tx, ty, h) => { const w = dg.tileToWorld(tx, ty); return sl.sightBlocked(built.sight, w.x, h, w.z, V.x, V.y, V.z); };

console.log('1. the pick: unit shapes');
{
  const { unitHit } = sl;
  ok(unitHit(PART_BOX, -3, 0, 0, 6, 0, 0), 'a segment through the cube meets it');
  ok(!unitHit(PART_BOX, -3, 1.2, 0, 6, 0, 0), 'one passing over it does not');
  ok(!unitHit(PART_BOX, -3, 0, 0, 1.5, 0, 0), 'one that stops short does not');
  ok(unitHit(PART_BOX, 0.5, 0.5, 0.5, 4, 4, 4), 'one that starts inside does');
  ok(unitHit(PART_CYL, -3, 0, 0, 6, 0, 0) && !unitHit(PART_CYL, -3, 0, 1.2, 6, 0, 0), 'the cylinder: through its axis yes, past its side no');
  // radius 1 at y = -1, 0.5 at y = +1
  ok(unitHit(PART_CYL, -3, -0.9, 0.7, 6, 0, 0, 0.75, -0.25), 'a tapering cylinder: a line 0.7 off its axis near the foot meets it…');
  ok(!unitHit(PART_CYL, -3, 0.9, 0.7, 6, 0, 0, 0.75, -0.25), '…and the same line near the top passes it, where the trunk is half as thick');
  ok(unitHit(PART_BALL, -3, 0, 0, 6, 0, 0) && !unitHit(PART_BALL, -3, 0.8, 0.8, 6, 0, 0), 'the ball: through its centre yes, past its curve no (0.8, 0.8 is outside it)');
}

console.log('\n1. the pick: what a surface is filed as');
{
  const I = new THREE.Matrix4();
  const one = (geo, m = I) => { const p = new sl.SightParts(); p.add(geo, m); return p; };
  ok(one(new THREE.BoxGeometry(2, 1, 2)).kind.join() === String(PART_BOX), 'a box is a box');
  const trunk = one(new THREE.CylinderGeometry(0.5, 1, 6, 9));
  ok(trunk.kind.join() === String(PART_CYL) && Math.abs(trunk.cone[0] - 0.75) < 1e-6 && Math.abs(trunk.cone[1] + 0.25) < 1e-6,
    `a tapering trunk is an upright cylinder that keeps its taper (${trunk.cone.map((v) => v.toFixed(2))})`);
  ok(one(new THREE.CylinderGeometry(0.3, 0.6, 2, 5, 1, true)).kind.join() === String(PART_CYL), 'so is a five-sided limb segment');
  ok(one(new THREE.ConeGeometry(1, 3, 7)).kind.join() === String(PART_CYL), 'a cone is a cylinder that tapers to nothing');
  ok(one(new THREE.IcosahedronGeometry(2, 0)).kind.join() === String(PART_BALL), 'a leaf puff (a low icosahedron) is a ball');
  ok(one(new THREE.CylinderGeometry(0.03, 0.03, 5, 4)).length === 0, 'a rope never counts: it covers a sliver of you');
  ok(one(new THREE.CylinderGeometry(0.1, 0.13, 3, 6)).length === 0, 'nor does a deck post');
  ok(one(new THREE.SphereGeometry(0.12, 6, 4)).length === 0, 'nor a pebble');
  const turned = new THREE.CylinderGeometry(1, 1, 6, 8); turned.rotateZ(Math.PI / 2);
  ok(!one(turned).kind.includes(PART_CYL), 'a cylinder turned inside its geometry is not mistaken for an upright one');
  const slab = new THREE.PlaneGeometry(8, 8, 1, 1); slab.rotateX(-Math.PI / 2);
  const s = one(slab);
  let widest = 0;
  for (let i = 0; i < s.length; i++) widest = Math.max(widest, s.box[i * 6 + 3] - s.box[i * 6], s.box[i * 6 + 5] - s.box[i * 6 + 2]);
  ok(s.length > 4 && widest <= SIGHT.cell + 1e-6, `an unshaped surface is filed in boxes no wider than a cell (${s.length} boxes, widest ${widest.toFixed(2)})`);
  // a leaning trunk is tested where it leans
  // a trunk standing at (10, 10), leaning half a radian toward +x: at head height its axis is ~0.8 east
  const m = new THREE.Matrix4().compose(new THREE.Vector3(10, 3, 10), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.5), new THREE.Vector3(1, 1, 1));
  const lean = one(new THREE.CylinderGeometry(0.5, 0.5, 6, 8), m);
  const ix = sl.buildSightIndex(lean, 12, 12);
  const hitsAt = (x) => sl.sightBlocked(ix, x, 4.4 - SIGHT.samples[1], 5, 0, 0, 1) > 0; // level sightlines along +z
  ok(hitsAt(11) && !hitsAt(9.6), 'a leaning trunk blocks where it leans to, not where an upright one would stand');
}

const { d: drey, built: dreyBuilt } = zoneOf('drey');

console.log('\n1. the pick: the Drey at the boot camera');
{
  ok(dreyBuilt.sight && dreyBuilt.sight.n > 1000, `the Drey files its surfaces (${dreyBuilt.sight.n} parts, ${dreyBuilt.sight.skipped} too thin or small to hide you)`);
  // the village tree (the Crafting Tree, 64,36, its trunk and its decks): the audit's two far faces, and the near one
  ok(blockedAt(dreyBuilt, 60, 37, 0) >= 3, `the village tree's north foot is hidden by the trunk (${blockedAt(dreyBuilt, 60, 37, 0)} of 5 sightlines)`);
  ok(blockedAt(dreyBuilt, 59, 39, 0) >= 3, `and its west foot (${blockedAt(dreyBuilt, 59, 39, 0)} of 5)`);
  ok(blockedAt(dreyBuilt, 60, 37, 4.8) >= 3, `and half way up its north face (${blockedAt(dreyBuilt, 60, 37, 4.8)} of 5)`);
  ok(blockedAt(dreyBuilt, 67, 69, 0) === 0, `the lawn south of the Welcome Oak faces the lens and is in plain view (${blockedAt(dreyBuilt, 67, 69, 0)})`);
  ok(blockedAt(dreyBuilt, 22, 51, 0) >= 3, `between two canopy trees, at the north foot of 23,54 (${blockedAt(dreyBuilt, 22, 51, 0)} of 5)`);
  ok(blockedAt(dreyBuilt, 52, 46, 0) >= 3, `the Great Oak's north foot, behind its buttress roots (${blockedAt(dreyBuilt, 52, 46, 0)} of 5)`);
  ok(blockedAt(dreyBuilt, 90, 60, 0) === 0, 'the open lawn south-east of the village does not open a window');
  // cost: every other walkable tile of the Drey. The bound is on WORK (shape tests a pick runs),
  // which is the same on every machine; the time is printed for the record, not asserted.
  let n = 0, tests = 0, worst = 0;
  const t0 = performance.now();
  for (let ty = 2; ty < drey.H - 2; ty += 2) for (let tx = 2; tx < drey.W - 2; tx += 2) {
    const L = dg.layersAt(drey, tx, ty);
    if (!L.length) continue;
    blockedAt(dreyBuilt, tx, ty, L[0]); n++;
    tests += dreyBuilt.sight.tested; worst = Math.max(worst, dreyBuilt.sight.tested);
  }
  const us = (performance.now() - t0) / n * 1000;
  ok(tests / n < 400 && worst < 6000, `one frame's pick runs ${(tests / n).toFixed(0)} shape tests on average on the Drey, the busiest zone, ${worst} at worst (bounds 400 and 6000, against ${dreyBuilt.sight.n * 5} for testing every part; ${n} spots, ${us.toFixed(0)} microseconds each on this machine)`);
}

console.log('\n1. the pick against the drawn triangles (the First Hollow, every walkable tile)');
{
  const { d, built } = zoneOf('firsthollow');
  const meshes = [];
  built.group.traverse((o) => {
    if (!o.isMesh || !o.visible || !o.material.userData || !o.material.userData.sightWindow) return;
    if (!o.isInstancedMesh) o.raycast = THREE.Mesh.prototype.raycast; // the merged buckets switch picking off
    o.material.side = THREE.DoubleSide;
    meshes.push(o);
  });
  // a hit on a surface the pick drops as thin or tiny is not a miss
  const dropped = (h) => {
    const o = h.object, m = new THREE.Matrix4();
    if (o.isInstancedMesh) { o.getMatrixAt(h.instanceId, m); m.premultiply(o.matrixWorld); } else m.copy(o.matrixWorld);
    if (o.userData.sightMerged) return false;
    const p = new sl.SightParts(); p.add(o.geometry, m); return p.length === 0;
  };
  const rc = new THREE.Raycaster(); rc.far = 200;
  let rx = V.z, rz = -V.x; const rl = Math.hypot(rx, rz); rx /= rl; rz /= rl;
  let spots = 0, agree = 0, missedReal = 0;
  for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
    for (const h of dg.layersAt(d, tx, ty)) {
      const w = dg.tileToWorld(tx, ty);
      const pick = sl.sightBlocked(built.sight, w.x, h, w.z, V.x, V.y, V.z);
      let truth = 0;
      for (const [ox, oy, oz] of [[0, SIGHT.samples[0], 0], [0, SIGHT.samples[1], 0], [0, SIGHT.samples[2], 0], [rx * SIGHT.side, SIGHT.samples[1], rz * SIGHT.side], [-rx * SIGHT.side, SIGHT.samples[1], -rz * SIGHT.side]]) {
        rc.set(new THREE.Vector3(w.x + ox + V.x * SIGHT.lead, h + oy + V.y * SIGHT.lead, w.z + oz + V.z * SIGHT.lead), V);
        if (rc.intersectObjects(meshes, false).some((x) => !dropped(x))) truth++;
      }
      spots++;
      if ((pick > 0) === (truth > 0)) agree++;
      if (pick === 0 && truth >= 3) missedReal++;
    }
  }
  ok(agree / spots >= 0.97, `the pick and a raycast through every drawn triangle agree on ${agree} of ${spots} spots (${(100 * agree / spots).toFixed(1)}%)`);
  ok(missedReal === 0, `and the pick never calls a squirrel the raycast finds mostly hidden clear (${missedReal})`);
}

console.log('\n2. the ease');
{
  const run = (frames, hidden, dt, st = { s: 0, clear: SIGHT.holdS }) => {
    const out = [];
    for (let i = 0; i < frames; i++) out.push(sl.stepSight(st, typeof hidden === 'function' ? hidden(i) : hidden, dt));
    return { out, st };
  };
  const at60 = run(60, true, 1 / 60).out;
  const openFrames = at60.findIndex((v) => v >= 1) + 1;
  ok(openFrames === Math.ceil(SIGHT.openS * 60), `hidden, it opens fully in ${openFrames} frames at 60 fps (${SIGHT.openS} s)`);
  ok(at60.every((v, i) => i === 0 || v >= at60[i - 1]), 'and only ever opens while you stay hidden');
  ok(at60[0] > 0 && at60[0] < 0.02, `it starts on the very first hidden frame, at almost no speed: smoothstep, never a pop (${at60[0].toFixed(4)})`);
  let worst = 0;
  for (let i = 1; i < at60.length; i++) worst = Math.max(worst, at60[i] - at60[i - 1]);
  ok(worst <= 1.5 * (1 / 60) / SIGHT.openS + 1e-9, `the steepest frame moves it ${worst.toFixed(3)}, the smoothstep's own limit`);
  const hitch = run(1, true, 1.0).out[0], tenth = run(1, true, 0.1).out[0];
  ok(Math.abs(hitch - tenth) < 1e-12, 'a one-second hitch moves it no further than a tenth of a second does');
  // shutting: held first, then eased
  const { st } = run(60, true, 1 / 60);
  const shut = run(120, false, 1 / 60, st).out;
  const held = shut.findIndex((v) => v < 1);
  ok(held === Math.ceil(SIGHT.holdS * 60) - 1 || held === Math.ceil(SIGHT.holdS * 60), `clear again, it holds open for ${held} frames (${SIGHT.holdS} s) before it starts to shut`);
  const closed = shut.findIndex((v) => v <= 0);
  ok(closed > 0 && Math.abs((closed - held) / 60 - SIGHT.closeS) < 0.05, `and then shuts over ${((closed - held) / 60).toFixed(2)} s (${SIGHT.closeS} s)`);
  ok(shut.every((v, i) => i === 0 || v <= shut[i - 1]), 'and only ever shuts while you stay in view');
  // skimming an edge: hidden every other frame
  const skim = run(240, (i) => i % 2 === 0, 1 / 60).out;
  ok(skim.slice(30).every((v) => v >= 1), 'a sightline flickering at an edge every frame keeps it open rather than flickering it');
  ok(run(10, false, 1 / 60).out.every((v) => v === 0), 'and in plain view it never opens at all');
}

console.log('\n3. the window: which materials carry it');
{
  let lit = 0, litWith = 0, unlitWith = 0;
  dreyBuilt.group.traverse((o) => {
    if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
    const m = o.material;
    if (m.isMeshBasicMaterial) { if (m.userData.sightWindow) unlitWith++; return; }
    if (!(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) return;
    if (m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile && !m.userData.sightWindow) return; // another pass's own patch
    lit++; if (m.userData.sightWindow) litWith++;
  });
  ok(lit > 0 && litWith === lit, `every lit surface in the Drey carries the window (${litWith} of ${lit} meshes)`);
  ok(unlitWith === 0, 'and no unlit one: a window, a lantern and a glow stay whole');
  const { built: canopy } = zoneOf('canopy');
  let edge = null;
  canopy.group.traverse((o) => { if (o.isMesh && o.userData.edgeTreatment) edge = o; });
  ok(edge && !edge.material.userData.sightWindow && edge.material.customProgramCacheKey() !== sl.SIGHT_PROGRAM_KEY,
    'the zone edges keep their own window (EDGE_FADE) and are not patched twice');
  // the patch lands in a real MeshStandardMaterial shader
  const mat = new THREE.MeshStandardMaterial();
  sl.installSightWindow(mat);
  const lib = THREE.ShaderLib.standard;
  const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
  mat.onBeforeCompile(shader);
  ok(/vSightW = \(modelMatrix \* sightW\)\.xyz/.test(shader.vertexShader) && /instanceMatrix \* sightW/.test(shader.vertexShader),
    'the vertex half lands, instanced meshes (the decks, the walls) included');
  {
    // dressing hung against the lens (a lamp in the market covered a quarter of the screen) steps aside, its unlit glass too
    const near = /1\.0 \/ gl_FragCoord\.w < 3\.7/, B = THREE.ShaderLib.basic, run = (m, L) => { const q = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader }; m.onBeforeCompile(q); return q.fragmentShader; };
    const glass = sl.clearOfLens(new THREE.MeshBasicMaterial()), post = sl.clearOfLens(new THREE.MeshStandardMaterial()); sl.installSightWindow(post);
    ok(near.test(run(glass, B)) && near.test(run(post, lib)) && /uSightF/.test(run(post, lib)) && !near.test(shader.fragmentShader), 'dressing against the lens steps aside, lit or not, and nothing else does');
    ok(post.customProgramCacheKey() !== mat.customProgramCacheKey(), 'and it compiles apart from the plain window');
  }
  ok(/uniform vec4 uSightF;/.test(shader.fragmentShader) && /discard;/.test(shader.fragmentShader) && /if \(uSightF\.w > 0\.001\)/.test(shader.fragmentShader),
    'the fragment half lands, behind one uniform test that skips it while the window is shut');
  ok(shader.uniforms.uSightF === sl.SIGHT_UNIFORMS.uSightF, 'and every material shares the one set of uniforms');
  ok(mat.customProgramCacheKey() === sl.SIGHT_PROGRAM_KEY, 'patched materials share one program key, so the zone compiles them once, at load');
  // your own squirrel is never patched
  const { createSquirrel } = await import('../public/js/actors.js');
  const sq = createSquirrel();
  let patched = 0;
  sq.group.traverse((o) => { if (o.material && [].concat(o.material).some((m) => m.userData && m.userData.sightWindow)) patched++; });
  ok(patched === 0, 'and a squirrel built beside a zone carries none of it');
}

console.log('\n3. the window: aimed at you, frame by frame');
{
  const w = dg.tileToWorld(60, 37);
  const feet = new THREE.Vector3(w.x, 0, w.z);
  const cam = feet.clone().addScaledVector(V, 44);
  let st;
  for (let i = 0; i < 30; i++) st = sl.updateSightWindow(dreyBuilt, cam, feet, 1 / 60);
  const U = sl.SIGHT_UNIFORMS;
  ok(st.open === 1 && U.uSightF.value.w === 1, 'behind the village tree it is fully open after half a second');
  ok(U.uSightF.value.x === feet.x && U.uSightF.value.z === feet.z, 'aimed at where the squirrel is drawn');
  const v = new THREE.Vector3(U.uSightV.value.x, U.uSightV.value.y, U.uSightV.value.z);
  const u = new THREE.Vector3(U.uSightU.value.x, U.uSightU.value.y, U.uSightU.value.z);
  ok(Math.abs(v.length() - 1) < 1e-6 && v.dot(V) > 0.999, 'looking along the line to the lens');
  ok(Math.abs(u.length() - 1) < 1e-6 && Math.abs(u.dot(v)) < 1e-6 && u.y > 0, 'with screen-up square to it');
  ok(Math.abs(U.uSightU.value.w - (feet.y + 0.06)) < 1e-9, 'and the floor you stand on below the window');
  const s2 = dg.tileToWorld(67, 69);
  feet.set(s2.x, 0, s2.z); cam.copy(feet).addScaledVector(V, 44);
  let frames = 0;
  while (frames < 200 && sl.updateSightWindow(dreyBuilt, cam, feet, 1 / 60).open > 0) frames++;
  ok(Math.abs(frames / 60 - (SIGHT.holdS + SIGHT.closeS)) < 0.05, `step round to the lens side and it shuts behind you in ${(frames / 60).toFixed(2)} s`);
  feet.set(w.x, 0, w.z); cam.copy(feet).addScaledVector(V, 44);
  for (let i = 0; i < 30; i++) sl.updateSightWindow(dreyBuilt, cam, feet, 1 / 60);
  for (let i = 0; i < 60; i++) st = sl.updateSightWindow(dreyBuilt, cam, feet, 1 / 60, { off: true });
  ok(st.open === 0 && st.blocked === 0, 'with no squirrel to look at (the editor, death) it shuts and stops looking');
  const { built: other } = zoneOf('firsthollow');
  st = sl.updateSightWindow(other, cam, feet, 1 / 60);
  ok(st.open === 0 || st.open < 0.02, 'and a new zone opens shut, whatever the last one was doing');
}

console.log(failed ? `\nSIGHTLINE FAIL (${failed})` : '\n✓ the sightline window: the pick, the ease and the window');
process.exit(failed ? 1 : 0);
