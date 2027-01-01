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

const THREE = await import(url('public/vendor/three/three.module.js'));
const A = await import(url('public/js/actors.js'));
const F = await import(url('public/js/face.js'));
const G = await import(url('public/js/grip.js'));
const FG = await import(url('shared/facegeom.js'));
const SF = await import(url('shared/sqwirlform.js'));
const CC = await import(url('shared/cheekcargo.js'));
const LOOT = await import(url('server/loot.js'));
const R = await import(url('scripts/sqwirl-rig.mjs'));
const MAIN = fs.readFileSync('public/js/main.js', 'utf8'), CAM = fs.readFileSync('public/js/camassist.js', 'utf8');
const anim = await import('data:text/javascript,' + encodeURIComponent(R.animModuleSource(MAIN, (s) => (s.startsWith('./') ? url('public/js/' + s.slice(2)) : url(s.slice(1))))));
const env = { createSquirrel: A.createSquirrel, applyGear: A.applyGear, setWeaponThrown: G.setWeaponThrown, anim, remote: R.remoteFields(MAIN) };
const MOTIONS = R.motions(R.gameConsts(MAIN, CAM), anim.EMOTE_DUR);

const TREE = { form: 'tree' };
const BASE = { fur: 2, belly: 0, eyes: 0, ears: 1, tail: 0, patch: 0, chonk: 5 };
const pouch = (sq) => { const m = sq.headMesh, d = m.morphTargetDictionary; return [m.morphTargetInfluences[d.cheekL], m.morphTargetInfluences[d.cheekR]]; };
const acornW = (sq) => { const m = sq.faceMesh, d = m.morphTargetDictionary; return d.acorn === undefined ? undefined : m.morphTargetInfluences[d.acorn]; };
// head frame -> body space as authored (actors.js headFrame, undone)
const BACK = new THREE.Matrix4().makeTranslation(A.NECK.x, A.NECK.y, A.NECK.z).multiply(new THREE.Matrix4().makeRotationX(-A.HEAD_TILT));
// the acorn's vertices in the face mesh: the ones its own target moves
function acornVerts(sq) {
  const g = sq.faceMesh.geometry, d = sq.faceMesh.morphTargetDictionary;
  const dp = g.morphAttributes.position[d.acorn], out = [];
  for (let i = 0; i < dp.count; i++) if (Math.hypot(dp.getX(i), dp.getY(i), dp.getZ(i)) > 1e-7) out.push(i);
  return out;
}
// a face-mesh vertex as drawn at the mesh's current weights, in body space as authored
function drawnAuth(sq, i) { return sq.faceMesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(BACK); }
// a world point in body space as authored, through this sqwirl's head (its pose, its chonk growth)
function worldToAuth(sq) { sq.group.updateMatrixWorld(true); return BACK.clone().multiply(new THREE.Matrix4().copy(sq.head.matrixWorld).invert()); }

// ---- A. the wire ---------------------------------------------------------------------------------------
console.log('\nSQWIRL TREE A: two cargo states on the existing cheeks field');
{
  const pack = (n, cap, look, extra = {}) => { const c = { look: { cheeks: 5, ...look }, inv: new Array(cap).fill(null), ...extra }; for (let i = 0; i < n; i++) c.inv[i] = { b: 'oakStaff' }; return c; };
  for (const cap of [20, 24, 36]) {
    const tree = [], ground = [];
    for (let n = 0; n <= cap; n++) { tree.push(LOOT.cheekTargetFor(pack(n, cap, TREE))); ground.push(LOOT.cheekTargetFor(pack(n, cap, {}))); }
    const top = (n) => CC.cheekLevelForCargo(n, cap) === CC.CHEEK_LEVELS - 1;
    ok(tree.every((v, n) => v === (top(n) ? 10 : 0)), `a ${cap}-slot tree pack: cheeks 0 below the top level, 10 at it (90% full or more): ${tree.join('')}`.replace(/10/g, 'T'));
    ok(ground.every((v, n) => v === CC.cheekValueForLevel(CC.cheekLevelForCargo(n, cap))), `…a ${cap}-slot ground pack: unchanged, the six levels (${[...new Set(ground)].join(' ')})`);
    const changes = (a) => a.filter((v, i) => i > 0 && v !== a[i - 1]).length;
    ok(changes(tree) === 1 && changes(ground) === 5, `…filling it changes the tree cheeks once (${changes(tree)} look broadcast) against the ground's five`);
  }
  ok(LOOT.cheekTargetFor(pack(20, 20, TREE, { hideCargo: true })) === CC.CHEEK_REST && !CC.carriesAcorn(CC.CHEEK_REST),
    `opted out, a full tree pack parks at the resting cheeks (${CC.CHEEK_REST}), which carry no acorn: the setting hides the acorn with no rule of its own`);
  ok(CC.ACORN_CHEEKS === CC.cheekValueForLevel(CC.CHEEK_LEVELS - 1), `the acorn's value is the top level's (${CC.ACORN_CHEEKS}): no new wire value, no PROTO bump`);
  const vals = [0, 1, 2, 4, 6, 8, 9, 9.9, 10, 11, -1, undefined, null, 'x', '10', NaN];
  ok(vals.every((c) => CC.carriesAcorn(c) === (F.cheekWeight(c) >= F.ACORN_FILL)),
    "face.js (which imports nothing) restates carriesAcorn as a pouch fill of ACORN_FILL: the two agree on every value, junk included");
  ok(CC.isTreeForm(TREE) && !CC.isTreeForm({}) && !CC.isTreeForm({ form: 'Tree' }) && !CC.isTreeForm(null) && !CC.isTreeForm('tree'), "isTreeForm: exactly look.form === 'tree'");
  ok(!CC.cheeksOnlyChange({ ...BASE, cheeks: 0 }, { ...BASE, ...TREE, cheeks: 0 }) && !CC.cheeksOnlyChange({ ...BASE, cheeks: 6 }, { ...BASE, ...TREE, cheeks: 10 }),
    'becoming a tree squirrel is not a cheeks-only change: the client rebuilds the sqwirl in its new form');
}

// ---- B. the lean face ------------------------------------------------------------------------------------
console.log('\nSQWIRL TREE B: the tree form never shows a pouch');
{
  const built = [0, 2, 4, 6, 8, 10, undefined, 'junk'].map((c) => pouch(A.createSquirrel({ ...BASE, ...TREE, cheeks: c })));
  ok(built.every(([l, r]) => l === 0 && r === 0), 'built at every cargo value (0..10, absent, junk): both pouch weights 0');
  // drive it through everything that moves a pouch: the determined face, a cargo rise (the chew), a fall
  const sq = A.createSquirrel({ ...BASE, ...TREE, cheeks: 0 });
  let worst = 0, sec = 10;
  const run = (st, secs) => { for (let f = 0; f < secs * 60; f++) { F.updateFace(sq, st, 0, sec); sec += 1 / 60; const [l, r] = pouch(sq); worst = Math.max(worst, l, r); } };
  run({ attackAnimT: 0.5 }, 0.6); run({ blocking: true }, 0.4);
  A.restyleCheeks(sq, { ...BASE, ...TREE, cheeks: 0 }, { ...BASE, ...TREE, cheeks: 10 }); run({ attackAnimT: 0.5 }, 1);
  A.restyleCheeks(sq, { ...BASE, ...TREE, cheeks: 10 }, { ...BASE, ...TREE, cheeks: 0 }); run({}, 1);
  F.setCheeks(sq, 10); run({ gliding: true }, 1); // even asked for directly
  ok(worst === 0, `driven through the determined face, a guard, a glide and cargo rising and falling: the pouch never moves (max ${worst})`);
  const g = sq.headMesh.geometry, pos = g.attributes.position, v = new THREE.Vector3(), w = new THREE.Vector3();
  let moved = 0;
  for (let i = 0; i < pos.count; i++) { sq.headMesh.getVertexPosition(i, v); w.fromBufferAttribute(pos, i); moved = Math.max(moved, v.distanceTo(w)); }
  ok(moved === 0, 'the head is drawn exactly as modelled: the lean face (no vertex of the skull moved)');
}

// ---- C. the acorn ----------------------------------------------------------------------------------------
console.log('\nSQWIRL TREE C: the acorn in the teeth, at the top level only');
{
  for (const c of [0, 2, 4, 6, 8, undefined, 'junk']) ok(acornW(A.createSquirrel({ ...BASE, ...TREE, cheeks: c })) === 0, `tree, cheeks ${c}: built with no acorn`);
  const sq = A.createSquirrel({ ...BASE, ...TREE, cheeks: 10 });
  ok(acornW(sq) === 1 && sq.form === 'tree', 'tree, cheeks 10 (the top level): built with the acorn in its teeth (acorn weight 1)');
  let meshes = 0; sq.group.traverse((o) => { if (o.isMesh) meshes++; });
  ok(meshes === 13 && sq.faceMesh.parent === sq.head, `part of the face mesh on the head pivot, so it turns and nods with the head: ${meshes} meshes, as every sqwirl (no draw call added)`);

  // ground squirrels unchanged
  const gr = A.createSquirrel({ ...BASE, cheeks: 10 });
  const gd = gr.faceMesh.morphTargetDictionary;
  ok(gr.form === 'ground' && Object.keys(gd).join() === 'blink,happy,focus,earL,earR,glance,talk' && pouch(gr).every((x) => x === 1),
    `a ground squirrel: form 'ground', its face's seven shapes and no acorn (${Object.keys(gd).join(', ')}), its pouch full at cheeks 10`);
  const idx = acornVerts(sq);
  ok(gr.faceMesh.geometry.attributes.position.count === sq.faceMesh.geometry.attributes.position.count - idx.length,
    `…and not one vertex of the acorn (${idx.length}) on it: its face mesh is the tree's minus the acorn`);
  const tail = sq.faceMesh.geometry.attributes.position.count - idx.length;
  ok(idx.length > 0 && idx[0] === tail && idx[idx.length - 1] === sq.faceMesh.geometry.attributes.position.count - 1,
    '…the acorn is the last run of the tree face mesh, so everything before it is the ground face vertex for vertex');

  // away: nothing drawn. Every acorn vertex collapses onto the bite point
  const away = A.createSquirrel({ ...BASE, ...TREE, cheeks: 0 });
  const bite = new THREE.Vector3(...FG.ACORN_HELD.c);
  let spread = 0;
  for (const i of acornVerts(away)) spread = Math.max(spread, drawnAuth(away, i).distanceTo(bite));
  ok(spread < 1e-6, `below the top level every acorn vertex sits on the bite point (${spread.toExponential(1)} off it): zero area, nothing drawn`);

  // the game's own acorn: its native box as facegeom restates it, and the held one its length across the face
  const box = new THREE.Box3().setFromBufferAttribute(A.createAcornGeometry().attributes.position);
  ok(Math.abs(box.min.y - FG.ACORN_NATIVE.lo) < 2e-3 && Math.abs(box.max.y - FG.ACORN_NATIVE.hi) < 2e-3 && Math.abs(box.max.x - FG.ACORN_NATIVE.r) < 2e-3,
    `the held acorn is the game's acorn (createAcornGeometry spans y ${box.min.y.toFixed(3)}..${box.max.y.toFixed(3)}, radius ${box.max.x.toFixed(3)}: facegeom's ACORN_NATIVE)`);
  const ax = new THREE.Vector3(...FG.heldAcornAxis());
  let lo = Infinity, hi = -Infinity, xl = Infinity, xr = -Infinity, hiY = -Infinity;
  const pts = idx.map((i) => drawnAuth(sq, i));
  for (const p of pts) { const t = p.clone().sub(bite).dot(ax); lo = Math.min(lo, t); hi = Math.max(hi, t); xl = Math.min(xl, p.x); xr = Math.max(xr, p.x); hiY = Math.max(hiY, p.y); }
  ok(Math.abs(hi - lo - FG.ACORN_HELD.len) < 0.01, `tip to stem it is ACORN_HELD.len long (${(hi - lo).toFixed(3)}), about half the skull's width (${(2 * 0.23).toFixed(2)})`);
  ok(Math.abs(ax.x) > 0.9, `CROSSWISE: its length runs across the face (axis ${ax.toArray().map((x) => x.toFixed(2)).join(', ')})`);
  ok(pts.every((p) => FG.heldAcornU(p.toArray()) < 1.02), '…and facegeom\'s heldAcornU encloses every drawn vertex (the clearance checks below measure against the real nut)');
  // held, not stuck on: the muzzle closes on its top, both ends stand out past the muzzle, the nose stays clear
  const L = FG.faceLayout({ cheekX: 1, cheekZ: 1, bodyW: 1 });
  const inLip = pts.filter((p) => SF.headSdfIn(p.toArray()) < 0).length;
  let lip = 0; for (const p of pts) for (let x = 0; x < 0.2; x += 0.002) if (SF.headSdfIn([x, p.y, p.z]) < 0) lip = Math.max(lip, x);   // the muzzle's half width, anywhere the nut meets it
  ok(inLip > 5, `GRIPPED: the muzzle closes over the nut's top (${inLip} of its vertices are inside the muzzle), so it is held in the mouth, not stuck on the chin`);
  ok(xl < -lip - 0.015 && xr > lip + 0.015, `…and it sticks out of the mouth either side, past the muzzle's ${lip.toFixed(3)} half-width there (x ${xl.toFixed(3)} to ${xr.toFixed(3)})`);
  ok(FG.heldAcornU([0, L.noseY, L.noseZ]) > 1.1, `the nose stays on top of it, clear (the nose tip at ${FG.heldAcornU([0, L.noseY, L.noseZ]).toFixed(2)}x the nut)`);
}

// ---- D. clear of hats, eyes, eye-rings, the paws at the chest, and the nap curl --------------------------
console.log('\nSQWIRL TREE D: clear of everything round the mouth');
{
  const sq = A.createSquirrel({ ...BASE, ...TREE, cheeks: 10 });
  const pts = acornVerts(sq).map((i) => drawnAuth(sq, i));
  const top = Math.max(...pts.map((p) => p.y));
  const EY = FG.faceLayout({ cheekX: 1, cheekZ: 1, bodyW: 1 }).eyeY;
  ok(top < EY - 0.045, `below every head piece: the acorn's highest point is y ${top.toFixed(3)}, under the eyes (y ${EY.toFixed(3)}) and well under the crown where hats, hoods and helms sit`);
  // every hat, applied: none of its vertices inside the nut where anyone could see it (a mask plate's rim
  // buried in the muzzle, where the nut's own top is tucked, is inside the head and never drawn), chonk 0 / 5 / 10
  const inHead = (p) => SF.headSdfIn(p) < 0;
  let worstHat = Infinity, worstHatAt = '';
  for (const chonk of [0, 5, 10]) for (const base of ['leafCap', 'mossHood', 'nutshellHelm', 'oakenHelm', 'moonscaleHood', 'wartcrown', 'broodmask', 'shroudhelm', 'hood', 'monocle']) {
    const e = A.createSquirrel({ ...BASE, ...TREE, cheeks: 10, chonk });
    if (base === 'hood' || base === 'monocle') A.applyNpcProps(e, { hat: base }); else A.applyGear(e, { h: [base, 1] });
    const toAuth = worldToAuth(e), v = new THREE.Vector3();
    e.head.traverse((o) => {
      if (!o.isMesh || o === e.headMesh || o === e.faceMesh) return;
      const pos = o.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).applyMatrix4(toAuth);
        if (inHead(v.toArray())) continue;
        const u = FG.heldAcornU(v.toArray()); if (u < worstHat) { worstHat = u; worstHatAt = `${base}, chonk ${chonk}`; }
      }
    });
  }
  ok(worstHat > 1.1, `no head piece touches it outside the head: the nearest hat vertex sits at ${worstHat.toFixed(2)}x the nut (${worstHatAt}; the Broodsilk mask's fangs hang over the mouth)`);
  // the eyes and their rings (both in the face mesh): nowhere near
  const ringCol = new THREE.Color(A.eyeRingColor(A.FUR_COLORS[BASE.fur], A.BELLY_COLORS[BASE.belly]));
  const hg = sq.faceMesh.geometry, col = hg.attributes.color, v = new THREE.Vector3();
  let ring = Infinity;
  for (let i = 0; i < hg.attributes.position.count; i++) {
    if (Math.abs(col.getX(i) - ringCol.r) > 1e-4 || Math.abs(col.getY(i) - ringCol.g) > 1e-4 || Math.abs(col.getZ(i) - ringCol.b) > 1e-4) continue;
    v.fromBufferAttribute(hg.attributes.position, i).applyMatrix4(BACK); ring = Math.min(ring, FG.heldAcornU(v.toArray()));
  }
  const L = FG.faceLayout({ cheekX: 1, cheekZ: 1, bodyW: 1 });
  ok(ring > 1.5 && FG.heldAcornU([L.eyeX, L.eyeY, L.eyeZ]) > 2, `clear of the eyes and the pale eye-rings round them (the nearest ring vertex at ${ring.toFixed(2)}x the nut)`);

  // the idle's paws curled at the chest, and the nap curl's tail round the face (the shipped animateSquirrel)
  const nearest = (id, part, chonks, tails) => {
    const Mo = MOTIONS.find((m) => m.id === id);
    let worst = Infinity, at = '';
    const p = new THREE.Vector3();
    for (const chonk of chonks) for (const tail of tails) R.runMotion({ ...Mo, n: 12 }, env, { chonk, look: { ...BASE, ...TREE, cheeks: 10, tail } }, (i, tm, ent) => {
      const toAuth = worldToAuth(ent);
      for (const o of part(ent)) o.traverse((m) => {
        if (!m.isMesh) return;
        const pos = m.geometry.attributes.position;
        for (let k = 0; k < pos.count; k++) { p.fromBufferAttribute(pos, k).applyMatrix4(m.matrixWorld).applyMatrix4(toAuth); const u = FG.heldAcornU(p.toArray()); if (u < worst) { worst = u; at = `chonk ${chonk}, tail ${tail}, t ${tm.toFixed(2)}`; } }
      });
    });
    return { worst, at };
  };
  const paws = nearest('idle', (e) => [e.armL, e.armR], [0, 5, 10], [0]);
  ok(paws.worst > 1.05, `the idle's paws, curled at the chest, stay clear of it: the nearest arm vertex at ${paws.worst.toFixed(2)}x the nut (${paws.at})`);
  const curl = nearest('nap-curl', (e) => [e.tail], [0, 5, 10], [0, 1, 2, 3, 4, 5]);
  ok(curl.worst > 1.0, `the nap curl's tail wraps round without passing through it: the nearest tail vertex at ${curl.worst.toFixed(2)}x the nut (${curl.at}, every tail style)`);
}

// ---- E. no rebuild on a cheeks-only change; the pick-up and the put-away ---------------------------------
console.log('\nSQWIRL TREE E: picked up and put away on the face already drawn');
{
  const look = (c) => ({ ...BASE, ...TREE, cheeks: c });
  const meshesOf = (sq) => { const out = []; sq.group.traverse((o) => { if (o.isMesh) out.push([o, o.geometry]); }); return out; };
  const settle = (sq, t0) => { for (let f = 0; f <= 30; f++) F.updateFace(sq, {}, 0, t0 + f / 60); };
  // THE PICK-UP: 0 -> 10
  const sq = A.createSquirrel(look(0));
  settle(sq, 100);
  const before = meshesOf(sq);
  const took = A.restyleCheeks(sq, look(0), look(10));
  const log = [];
  for (let f = 1; f <= 90; f++) { F.updateFace(sq, {}, 0, 100.5 + f / 60); log.push({ t: f / 60, w: acornW(sq), dip: sq.head.rotation.x }); }
  const after = meshesOf(sq);
  ok(took && after.length === before.length && after.every(([o, g], i) => o === before[i][0] && g === before[i][1]), `restyleCheeks takes a tree squirrel's rise in place: the same ${after.length} meshes and geometries (0 rebuilds)`);
  const beforeGrab = log.filter((e) => e.t < F.ACORN.grab - 1e-6);
  ok(beforeGrab.every((e) => e.w === 0) && Math.max(...beforeGrab.map((e) => e.dip)) > 0.8 * F.ACORN.nod,
    `the pick-up: the head dips (to ${Math.max(...beforeGrab.map((e) => e.dip)).toFixed(2)} rad) before the nut arrives (weight 0 until the grab at ${F.ACORN.grab} s)`);
  const peak = Math.max(...log.map((e) => e.w));
  ok(peak > 1.05 && Math.abs(log[log.length - 1].w - 1) < 1e-3, `…then it springs into the teeth, overshooting (${peak.toFixed(2)}) and settling at 1 (${log[log.length - 1].w.toFixed(3)} after 1.5 s)`);
  ok(log.filter((e) => e.t > F.ACORN.pickS + 0.02).every((e) => Math.abs(e.dip) < 1e-9) && pouch(sq).every((x) => x === 0), '…and the head is back up once the pick-up is over; the pouch never moved');
  // THE PUT-AWAY: 10 -> 0, and the setting OFF (10 -> the resting 2), then ON again (2 -> 10)
  for (const [from, to, what] of [[10, 0, 'below the top level again'], [10, CC.CHEEK_REST, 'the setting turned off (the resting cheeks)']]) {
    const s2 = A.createSquirrel(look(from));
    settle(s2, 200);
    ok(A.restyleCheeks(s2, look(from), look(to)), `${what} (${from} -> ${to}): taken in place`);
    let mono = true, prev = 1, dip = 0;
    const dl = [];
    for (let f = 1; f <= 90; f++) { F.updateFace(s2, {}, 0, 200.5 + f / 60); const w = acornW(s2); if (w > prev + 1e-9) mono = false; prev = w; dip = Math.max(dip, Math.abs(s2.head.rotation.x)); dl.push(w); }
    ok(mono && dip === 0 && dl[9] > 0.5 && dl[dl.length - 1] < 0.02, `…put away softly, no dip: ${dl[9].toFixed(2)} after 1/6 s, ${dl[dl.length - 1].toFixed(3)} after 1.5 s`);
  }
  const s3 = A.createSquirrel(look(CC.CHEEK_REST));
  settle(s3, 300);
  ok(acornW(s3) === 0 && A.restyleCheeks(s3, look(CC.CHEEK_REST), look(10)), 'the setting turned back on at a full pack (2 -> 10): taken in place');
  for (let f = 1; f <= 90; f++) F.updateFace(s3, {}, 0, 300.5 + f / 60);
  ok(Math.abs(acornW(s3) - 1) < 1e-3, '…and the acorn is back in its teeth');
  // a ground squirrel, unchanged: its rise still chews the pouch, eased in place too
  const gr = A.createSquirrel({ ...BASE, cheeks: 8 });
  settle(gr, 400);
  const gb = meshesOf(gr);
  ok(A.restyleCheeks(gr, { ...BASE, cheeks: 8 }, { ...BASE, cheeks: 10 }), 'a ground squirrel\'s rise (8 -> 10) is still taken in place');
  let split = 0;
  for (let f = 1; f <= 60; f++) { F.updateFace(gr, {}, 0, 400.5 + f / 60); const [l, r] = pouch(gr); split = Math.max(split, Math.abs(l - r)); }
  const ga = meshesOf(gr);
  ok(split > 0.1 && ga.every(([o, g], i) => o === gb[i][0] && g === gb[i][1]) && Math.abs(pouch(gr)[0] - 1) < 0.05, `…with the chew (pouches up to ${split.toFixed(2)} apart) and no rebuild, and no acorn anywhere (${acornW(gr)})`);
  ok(F.setCheeks({ faceMesh: new THREE.Mesh(), form: 'tree' }, 10) === false && F.setAcorn(gr, true) === false,
    'a tree rig without the acorn target, or a ground rig asked for an acorn, declines (the caller rebuilds)');
}

// ---- F. the setting and the Specs line ---------------------------------------------------------------------
console.log('\nSQWIRL TREE F: the one per-character setting, relabelled; the Specs line');
{
  const UI = fs.readFileSync('public/js/ui.js', 'utf8');
  const boxes = UI.match(/id="set-cheekcargo"[^<]*<\/label>/g) || [];
  ok(boxes.length === 1 && boxes[0].includes('> Show your haul (cheeks, or an acorn in your teeth)</label>'),
    'one checkbox, the existing server-owned one, now reads "Show your haul (cheeks, or an acorn in your teeth)"');
  ok(/row\('Tree squirrel', '🌳 Answered the tree calling'\)/.test(UI) && /ctx\.state\.myLook && ctx\.state\.myLook\.form === 'tree'\) html \+= row\('Tree squirrel'/.test(UI),
    'the Specs sheet has a "Tree squirrel" line, keyed on your own look\'s form (no stats field)');
}

console.log(failed ? `\nSQWIRL TREE FAIL (${failed})` : '\n✓ sqwirl tree look: a lean face, an acorn in the teeth at the top level, eased not rebuilt, and the setting hides it');
process.exit(failed ? 1 : 0);
