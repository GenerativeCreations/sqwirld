// SQWIRL BODY: the rig split, the trunk follow, the face hook and the paw-pose request, measured on
// the real rig (actors.js createSquirrel) and, for the hook, on the real animateSquirrel sliced out
// of main.js by scripts/sqwirl-rig.mjs (main.js itself cannot be loaded by Node).
//
// WHAT THIS PINS, and why each is a contract rather than an implementation detail:
//   1. THE HIERARCHY the motion lane codes against: body (root pose group, never scaled by the rig),
//      trunk (the torso mesh, where squash goes), head (a neck pivot holding the head mesh).
//   2. A TRUNK SQUASH NO LONGER STRETCHES A LIMB. The audit measured the upper arm at 0.71 to 1.12
//      of its rest length through the squashes (2.6: "the arms are rubber"). With squash on the
//      trunk, the limb keeps its length and followTrunk carries its attach point with the surface.
//   3. THE ONE HOOK RUNS ON EVERY BRANCH. animateSquirrel's pose chain returns early from nearly
//      every branch, so the face call must not sit after its last line.
//   4. setPawPose is a per-frame request that works with or without the caller importing face.js.
//   5. Things worn on the head ride the head (and do not stack on re-equip).
import { register } from 'node:module';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
register('./_threehook.mjs', import.meta.url);

const THREE = await import('../public/vendor/three/three.module.js');
const A = await import('../public/js/actors.js');
const SF = await import('../shared/sqwirlform.js');
const F = await import('../public/js/face.js');
const R = await import('../scripts/sqwirl-rig.mjs');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const wp = (o) => o.getWorldPosition(new THREE.Vector3());

console.log('\nSQWIRL BODY 1 — the hierarchy contract');
{
  const sq = A.createSquirrel({ chonk: 5 });
  ok(sq.body.isGroup && !sq.body.isMesh, 'entity.body is a GROUP (the root pose), not a mesh');
  ok(sq.body.scale.x === 1 && sq.body.scale.y === 1 && sq.body.scale.z === 1, '…built at scale 1 (the rig never scales it)');
  ok(sq.trunk && sq.trunk.isMesh && sq.trunk.parent === sq.body, 'entity.trunk is the torso MESH, a child of body (squash and stretch goes on trunk.scale)');
  ok(sq.head && sq.head.isGroup && sq.head.parent === sq.body, 'entity.head is a GROUP (the neck pivot), a child of body');
  ok(sq.headMesh && sq.headMesh.isMesh && sq.headMesh.parent === sq.head, '…holding the head mesh (skull, muzzle, eye-rings; the cheek pouches are its morph targets)');
  ok(near(sq.head.position.x, A.NECK.x) && near(sq.head.position.y, A.NECK.y) && near(sq.head.position.z, A.NECK.z),
    `the head pivots at the NECK (${A.NECK.x}, ${A.NECK.y}, ${A.NECK.z}), not at the skull centre`);
  for (const k of ['armL', 'armR', 'legL', 'legR', 'tail']) ok(sq[k].parent === sq.body, `${k} is a child of body, NOT of the trunk (a trunk squash must not shear it)`);
  ok(sq.gear.parent === sq.trunk, 'gear (vest, strapped weapon) rides the trunk: it is worn on the torso and squashes with it');
  // The head mesh really is the head: its body-space centre is the skull's, and the trunk carries
  // no part above the neck.
  sq.group.updateMatrixWorld(true);
  // (precise: the cheeks lane put the pouches on the head mesh as morph targets, and three's geometry
  // bounds add every target's whole extent at weight 1; what is drawn is what this pin is about)
  const hb = new THREE.Box3().setFromObject(sq.headMesh, true), tb = new THREE.Box3().setFromObject(sq.trunk);
  ok(hb.min.y > 0.5 && hb.max.y > 1.1, `the head mesh spans the head (y ${hb.min.y.toFixed(2)}..${hb.max.y.toFixed(2)}), ears included`);
  const mid = SF.headOut(SF.headIn(SF.headPoint(0, 0, 0)))[1];
  ok(tb.max.y < mid && tb.max.y < hb.min.y + 0.5 * (hb.max.y - hb.min.y), `the trunk stops at the neck (top ${tb.max.y.toFixed(2)}, under the skull's middle at ${mid.toFixed(2)}): no head is left fused into it`);
}

console.log('\nSQWIRL BODY 2 — a trunk squash moves the attach points and stretches nothing');
{
  const sq = A.createSquirrel({ chonk: 5 });
  sq.group.updateMatrixWorld(true);
  const upperLen = () => { sq.group.updateMatrixWorld(true); return wp(sq.armR).distanceTo(wp(sq.elbowR)); };
  const rest = upperLen();
  const neck0 = sq.head.position.clone(), sh0 = sq.armR.position.clone(), hip0 = sq.legR.position.clone(), tail0 = sq.tail.position.clone();
  // a charge-crouch sized squash, written where the contract says it goes
  sq.trunk.scale.set(1.18, 0.7, 1.1);
  F.followTrunk(sq);
  ok(near(upperLen(), rest, 1e-9), `the upper arm keeps its length under a (1.18, 0.7, 1.1) trunk squash (${rest.toFixed(4)} -> ${upperLen().toFixed(4)}); on body.scale it was sheared to 0.75-1.12 (audit 2.6)`);
  ok(near(sq.head.position.y, neck0.y * 0.7) && near(sq.head.position.z, neck0.z * 1.1),
    `the neck comes down WITH the squashed torso (y ${neck0.y.toFixed(3)} -> ${sq.head.position.y.toFixed(3)}), so the head does not float above it`);
  ok(near(sq.armR.position.x, sh0.x * 1.18) && near(sq.armR.position.y, sh0.y * 0.7), 'the shoulder rides the torso surface out and down');
  ok(near(sq.legR.position.y, hip0.y) && near(sq.legR.position.x, hip0.x * 1.18),
    'the hip follows x and z but NOT y: a squash folds the legs, it does not push the soles through the floor');
  ok(near(sq.tail.position.y, tail0.y * 0.7) && near(sq.tail.position.z, tail0.z * 1.1), 'the tail root rides the rump');
  // the pose chain resets the tail pivot every frame; if one ever stops doing so, followTrunk must not compound
  for (let i = 0; i < 5; i++) F.followTrunk(sq);
  ok(near(sq.tail.position.y, tail0.y * 0.7, 1e-9), `five more frames without a pivot reset do not compound the tail seat (y ${sq.tail.position.y.toFixed(4)})`);
  sq.trunk.scale.set(1, 1, 1);
  F.followTrunk(sq);
  ok(sq.head.position.distanceTo(neck0) < 1e-12 && sq.armR.position.distanceTo(sh0) < 1e-12 && sq.legR.position.distanceTo(hip0) < 1e-12 && sq.tail.position.distanceTo(tail0) < 1e-12,
    'back at scale 1 every attach point is exactly its rest value (a no-op when the motion lane writes nothing)');
  const bare = { group: new THREE.Group(), body: new THREE.Group(), tail: null };
  let threw = false; try { F.followTrunk(bare); F.followTrunk(null); } catch { threw = true; }
  ok(!threw, 'a rig without a trunk (an NPC prop, an old entity) is left alone');
}

console.log('\nSQWIRL BODY 3 — the one face hook runs on every branch of animateSquirrel');
{
  const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
  const fnStart = MAIN.indexOf('function animateSquirrel(');
  const fnBody = MAIN.slice(fnStart, MAIN.indexOf('\n}\n', fnStart));
  ok((fnBody.match(/updateFace\(/g) || []).length === 1 && /updateFace\(entity, st, t, frameSec\);\s*(\/\/[^\n]*\s*)?charmFace\([^\n]*$/.test(fnBody),
    'animateSquirrel makes exactly ONE updateFace call and it is its last line (but for the charm, which is laid over a finished face)');
  ok((MAIN.match(/updateFace\(/g) || []).length === 1, '…and nothing else in main.js calls it');
  const root = pathToFileURL(path.resolve('.') + '/').href;
  const anim = await import('data:text/javascript,' + encodeURIComponent(
    R.animModuleSource(MAIN, (s) => (s.startsWith('./') ? new URL('public/js/' + s.slice(2), root).href : new URL(s.slice(1), root).href))));
  const branches = {
    idle: { moving: false }, walk: { moving: true }, climb: { climbing: true, climbStand: { gap: 0.45, lift: 2 } },
    glide: { jumping: true, gliding: true, jumpVel: -1.4 },
    leap: { leaping: true, leapPhase: 0.4, jumping: true }, jump: { jumping: true, jumpVel: 3 },
    block: { blocking: true }, emote: { emoteKind: 'wave', emoteT: 0.5 },
    ability: { abilityKind: 'tailsweep', abilityAnimT: 0.3 }, attack: { attackAnimT: 0.4 },
  };
  for (const [name, st] of Object.entries(branches)) {
    const sq = A.createSquirrel({ chonk: 5 });
    anim.setClock(100);
    anim.animateSquirrel(sq, { attackAnimT: 1, abilityAnimT: 1, ...st }, 100);
    anim.setClock(100.25);
    anim.animateSquirrel(sq, { attackAnimT: 1, abilityAnimT: 1, ...st }, 100.25);
    ok(sq._faceSec === 100.25, `${name}: the face layer ran this frame`);
  }
}

console.log('\nSQWIRL BODY 4 — setPawPose is a per-frame request');
{
  const sq = A.createSquirrel({ chonk: 5 });
  F.setPawPose(sq, 1, 'spread', 0.6);
  ok(sq._pawReq.R && sq._pawReq.R.pose === 'spread' && near(sq._pawReq.R.a, 0.6) && !sq._pawReq.L, 'side 1 asks for the RIGHT paw only');
  F.setPawPose(sq, 'L', 'grip');
  ok(sq._pawReq.L && sq._pawReq.L.pose === 'grip' && near(sq._pawReq.L.a, 1), "'L' asks for the left paw, amount defaults to 1");
  sq._pawReq = null;
  F.setPawPose(sq, 'both', 'spread', 7);
  ok(sq._pawReq.L && sq._pawReq.R && sq._pawReq.R.a === 1, "'both' (or 0, or undefined) asks for both; the amount clamps to 0..1");
  sq._pawReq = null;
  sq.setPawPose(-1, 'curl', 0.5);
  ok(sq._pawReq.L && sq._pawReq.L.pose === 'curl' && !sq._pawReq.R, 'entity.setPawPose(side, pose, amount) works as a method (for a caller that cannot import face.js)');
  sq._pawReq = null;
  sq.setPawPose(sq, 1, 'spread', 1);
  ok(sq._pawReq.R && sq._pawReq.R.pose === 'spread', '…and with the module signature (entity first) too');
  F.updateFace(sq, {}, 0, 1);
  ok(!sq._pawReq, 'updateFace consumes the request: next frame falls back to what the state calls for unless asked again');
  let threw = false; try { F.setPawPose(null, 1, 'spread'); F.setPawPose({}, 1, 'spread'); } catch { threw = true; }
  ok(!threw, 'safe on a missing or armless entity');
}

console.log('\nSQWIRL BODY 4b — the paws take the shape the state calls for, frame-rate independently');
{
  const { BASES } = await import('../shared/items.js');
  const WEAPON = Object.keys(BASES).find((k) => BASES[k].slot === 'weapon');
  const w = (sq, side, name) => { const p = side > 0 ? sq.pawR : sq.pawL; return p.morphTargetInfluences[p.morphTargetDictionary[name]]; };
  const run = (sq, st, secs, hz = 60) => { for (let i = 0; i <= secs * hz; i++) F.updateFace(sq, st, 0, 10 + i / hz); };
  const armed = A.createSquirrel({ chonk: 5 });
  A.applyGear(armed, { w: [WEAPON, 1] });
  run(armed, {}, 0.5);
  const shut = (side) => w(armed, side, 'grip') + w(armed, side, 'gripWide');   // the two are mixed for the handle's thickness
  ok(shut(1) > 0.99 && shut(-1) < 1e-6, `a held weapon: the RIGHT paw closes on it (grip ${shut(1).toFixed(3)}), the left stays at rest`);
  armed.weaponMesh.userData.stowed = true;
  run(armed, { climbing: true }, 0.5);
  ok(w(armed, 1, 'grip') < 0.01 && w(armed, 1, 'spread') > 0.99 && w(armed, -1, 'spread') > 0.99, 'climbing (weapon strapped): both paws let go and SPREAD on the bark');
  const bare = A.createSquirrel({ chonk: 5 });
  run(bare, {}, 0.3);
  ok(['spread', 'grip', 'curl'].every((k) => w(bare, 1, k) < 1e-6), 'idle and unarmed: the curled rest (every weight 0)');
  // a request: the landing brace. Per frame, blended by its amount, and gone the frame it stops.
  for (let i = 0; i < 30; i++) { F.setPawPose(bare, 'both', 'spread', 0.5); F.updateFace(bare, {}, 0, 20 + i / 60); }
  ok(Math.abs(w(bare, 1, 'spread') - 0.5) < 0.01 && Math.abs(w(bare, -1, 'spread') - 0.5) < 0.01, `setPawPose('both', 'spread', 0.5) holds both paws half spread (${w(bare, 1, 'spread').toFixed(3)})`);
  run(bare, {}, 0.3);
  ok(w(bare, 1, 'spread') < 0.01, '…and they ease back to rest once the requests stop');
  // frame-rate independence: the same 0.1 s at 30, 60 and 144 fps lands within a hair of the same weight
  const at = (hz) => { const s = A.createSquirrel({}); A.applyGear(s, { w: [WEAPON, 1] }); F.updateFace(s, {}, 0, 0); for (let i = 1; i <= 0.1 * hz; i++) F.updateFace(s, {}, 0, i / hz); return w(s, 1, 'grip'); };
  const g30 = at(30), g60 = at(60), g144 = at(144);
  ok(Math.max(g30, g60, g144) - Math.min(g30, g60, g144) < 0.02, `the ease is per second, not per frame: 0.1 s gives grip ${g30.toFixed(3)} / ${g60.toFixed(3)} / ${g144.toFixed(3)} at 30 / 60 / 144 fps`);
}

console.log('\nSQWIRL BODY 4c — the living face (blink, expression, look-at, ears)');
{
  const W = (sq, k) => sq.faceMesh.morphTargetInfluences[sq.faceMesh.morphTargetDictionary[k]];
  const step = (sq, st, t0, secs, hz = 60, each) => { for (let i = 0; i <= Math.round(secs * hz); i++) { F.updateFace(sq, st, 0, t0 + i / hz); if (each) each(t0 + i / hz); } };
  ok(['blink', 'happy', 'focus', 'earL', 'earR', 'glance'].every((k) => k in A.createSquirrel({}).faceMesh.morphTargetDictionary),
    'the face mesh carries blink / happy / focus / earL / earR / glance');
  // BLINKS: an irregular rhythm, never in step across sqwirls
  const blinksOf = () => { const sq = A.createSquirrel({}); const at = []; let was = 0;
    step(sq, {}, 100, 40, 60, (t) => { const b = W(sq, 'blink'); if (b > 0.9 && was <= 0.9) at.push(t); was = b; }); return at; };
  const a = blinksOf(), b = blinksOf();
  const gaps = a.slice(1).map((t, i) => t - a[i]);
  ok(a.length >= 7 && a.length <= 26, `a sqwirl blinks ${a.length} times in 40 s (a natural 10-40 a minute)`);
  ok(Math.max(...gaps) - Math.min(...gaps) > 2, `…on an irregular rhythm (gaps ${Math.min(...gaps).toFixed(2)} to ${Math.max(...gaps).toFixed(2)} s, with the odd quick double)`);
  ok(a.filter((t) => b.some((u) => Math.abs(u - t) < 0.1)).length <= a.length / 3, 'two sqwirls do not blink in step');
  // EXPRESSIONS from state and events
  const sq = A.createSquirrel({});
  step(sq, {}, 200, 0.5);
  sq._faceEv = { hurt: { at: 200.5 } };
  step(sq, {}, 200.5, 0.15);
  ok(W(sq, 'blink') > 0.5 && W(sq, 'earL') > 0.4 && sq.head.rotation.x > 0.05, `a hit: the eyes squeeze (${W(sq, 'blink').toFixed(2)}), the ears flatten (${W(sq, 'earL').toFixed(2)}), the head ducks (${sq.head.rotation.x.toFixed(2)})`);
  step(sq, {}, 200.65, 1.2);
  ok(W(sq, 'blink') < 0.2 && Math.abs(sq.head.rotation.x) < 0.1, '…and it passes within a second');
  sq._faceEv = { happy: { at: 202 } };
  step(sq, {}, 202, 0.4);
  ok(W(sq, 'happy') > 0.8, `a pickup / level / turn-in: the happy squint (${W(sq, 'happy').toFixed(2)})`);
  step(sq, { attackAnimT: 0.5 }, 204, 0.4);
  ok(W(sq, 'focus') > 0.6 && W(sq, 'happy') < 0.2, `attacking: determined (focus ${W(sq, 'focus').toFixed(2)})`);
  step(sq, { emoteKind: 'sleep', emoteT: 3 }, 206, 0.6);
  ok(W(sq, 'blink') > 0.95, 'asleep: eyes shut');
  // LOOK-AT: the head turns, clamped, and the eyes lead
  const lk = A.createSquirrel({});
  const tgt = { x: 2, y: 0, z: 1 };                 // to the sqwirl's own left (+x; it faces +z)
  F.setLookProvider(() => tgt);
  let lead = 0;
  F.updateFace(lk, {}, 0, 299.99); lk._face.rethink = 0;  // ask for a target on the next frame (it is staggered per sqwirl)
  step(lk, {}, 300, 0.8, 60, (t) => { if (t < 300.25) lead = Math.max(lead, W(lk, 'glance')); });
  ok(lk.head.rotation.y > 0.6 && lk.head.rotation.y <= 0.9 + 1e-9, `a target to the left turns the head toward it (yaw ${lk.head.rotation.y.toFixed(2)}, clamped at 0.9)`);
  ok(lead > 0.3, `…with the eyes LEADING the turn (glance ${lead.toFixed(2)} in the first frames), settling as the head arrives (now ${W(lk, 'glance').toFixed(2)})`);
  tgt.x = 0; tgt.z = -2;                             // straight behind
  step(lk, {}, 301, 0.8);
  ok(Math.abs(lk.head.rotation.y) < 0.1, 'something straight behind is not looked at (the neck does not wind round)');
  const yawAt = (hz) => { const e = A.createSquirrel({}); tgt.x = 2; tgt.z = 1; F.updateFace(e, {}, 0, 0); e._face.rethink = 0; e._face.idle.next = 99; for (let i = 1; i <= Math.round(0.2 * hz); i++) F.updateFace(e, {}, 0, i / hz); return e.head.rotation.y; };
  const y30 = yawAt(30), y60 = yawAt(60), y144 = yawAt(144);
  ok(Math.max(y30, y60, y144) - Math.min(y30, y60, y144) < 0.03, `frame-rate independent: 0.2 s of turning is ${y30.toFixed(3)} / ${y60.toFixed(3)} / ${y144.toFixed(3)} rad at 30 / 60 / 144 fps`);
  F.setLookProvider(null);
  // EARS: follow-through, a damped spring
  const ear = A.createSquirrel({});
  step(ear, {}, 400, 1);
  let peak = 0;
  step(ear, {}, 401, 0.25, 60, () => { ear.group.position.z += 9 / 60; peak = Math.max(peak, W(ear, 'earL')); }); // bursts into a run
  ok(peak > 0.1, `a burst of speed sweeps the ears back (peak ${peak.toFixed(2)})`);
  step(ear, {}, 401.3, 1.5);
  ok(Math.abs(W(ear, 'earL')) < 0.1, '…and they settle once the speed is steady or gone');
}

console.log('\nSQWIRL BODY 5 — worn on the head, riding the head');
{
  const { BASES } = await import('../shared/items.js');
  const HEAD = Object.keys(BASES).find((k) => BASES[k].slot === 'head');
  const BODY = Object.keys(BASES).find((k) => BASES[k].slot === 'body');
  const sq = A.createSquirrel({ chonk: 5 });
  for (let i = 0; i < 30; i++) A.applyGear(sq, { h: [HEAD, 1], b: [BODY, 1] });
  const hats = sq.head.children.filter((c) => c.userData.isHat);
  ok(hats.length === 1, `30 re-equips leave exactly ONE hat on the head (got ${hats.length}): the head has its own tag-keyed drain`);
  sq.group.updateMatrixWorld(true);
  const at = wp(hats[0]);
  // where it always sat, (0, 1.06, 0.12) on the skull it was cut for, put on this one (sqwirlform.js HAT_FIT), carried by the head's rest carriage (HEAD_TILT about the neck)
  const want = new THREE.Vector3(...SF.HAT_FIT.at([0, 1.06, 0.12])).sub(new THREE.Vector3(A.NECK.x, A.NECK.y, A.NECK.z)).multiplyScalar(A.HEAD_POP).applyAxisAngle(new THREE.Vector3(1, 0, 0), A.HEAD_TILT).add(new THREE.Vector3(A.NECK.x, A.NECK.y, A.NECK.z));
  ok(at.distanceTo(want) < 1e-6, `the hat sits on the rest head (${at.x.toFixed(3)}, ${at.y.toFixed(3)}, ${at.z.toFixed(3)}): its old spot on the bigger head, tipped with the head's carriage`);
  sq.head.rotation.x = 0.4;
  sq.group.updateMatrixWorld(true);
  ok(wp(hats[0]).distanceTo(at) > 0.1, `…and nods with the head (moved ${wp(hats[0]).distanceTo(at).toFixed(3)})`);
  A.applyGear(sq, {});
  ok(sq.head.children.filter((c) => c.userData.isHat).length === 0, 'unequipping takes it off');
  const npc = A.createSquirrel({});
  A.applyNpcProps(npc, { hat: 'monocle' });
  ok(npc.head.children.length === 3 && npc.head.children.some((c) => c.material && c.material.type === 'MeshBasicMaterial'), 'an NPC monocle rides the head as well (beside the head and face meshes)');
  // the vest no longer flips the shared actor material to double-sided
  const probe = A.createSquirrel({});
  const side0 = probe.trunk.material.side;
  A.applyGear(probe, { b: [BODY, 1] });
  ok(probe.trunk.material.side === side0 && probe.gear.children[0].material.side === THREE.DoubleSide,
    'a vest is double-sided on its OWN material; equipping one no longer flips every actor in the game to double-sided');
}

{
  const sq = A.createSquirrel({ chonk: 5, ears: 3, tufts: 1 }), own = [], shared = []; let freed = 0, hurt = 0;
  sq.group.traverse((o) => { if (o.geometry) (o.geometry.userData.shared ? shared : own).push(o.geometry); });
  own.forEach((g) => g.addEventListener('dispose', () => { freed++; })); shared.forEach((g) => g.addEventListener('dispose', () => { hurt++; }));
  A.disposeActor(sq.group);
  ok(own.length > 5 && freed >= new Set(own).size && !hurt, `a sqwirl that leaves frees all ${own.length} shapes of its own, and none that are shared`);
}
// the level editor's townsperson: every setting it offers starts at a number (tufts began as "undefined" and stuck at NaN)
{
  const src = (await import('node:fs')).readFileSync(new URL('../public/js/editor.js', import.meta.url), 'utf8');
  const fields = [...src.match(/const NPC_LOOK_FIELDS = (\[\[.*?\]\]);/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]), look = src.match(/const look = (\{ fur: 2[^}]*\})/)[1];
  ok(fields.includes('tufts') && fields.every((k) => new RegExp(`\\b${k}: \\d`).test(look)), `every setting of a new townsperson has a starting value (${fields.join(', ')})`);
}

console.log(failed ? `\nSQWIRL BODY FAIL (${failed})` : '\n✓ sqwirl body: the split, the follow, the hook and the paw request hold');
process.exit(failed ? 1 : 0);
