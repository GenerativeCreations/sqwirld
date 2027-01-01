// CLIMB FEEL — the four rules the owner asked for, each one measured where it is ENFORCED.
//
// OWNER, LIVE, playing: "Climbing functionally works (kinda) but your head goes through the wall,
// animation is totally trash, and when you get to the top it should easily dismount, and if you
// jump towards a climbing wall and hit F, you should be able to grab it. It should feel very
// fluid, like Zelda or Genshin Impact." And, separately: "Is F interact? You can climb with it and
// pick berries?"
//
// Four rules came out of that, and every one of them is a SERVER rule with a client half, because
// a feel change the server refuses is a feel change that stutters and snaps back:
//
//   1. MANTLE   — a climb that reaches a top with a standable tile beyond it completes, rather than
//                 leaving the player hanging at the lip. shared/dungeon.js mantleTargetAt +
//                 server/game.js tickClimb.
//   2. AIR GRAB — F (or a push into bark) while airborne latches AT THE HEIGHT REACHED, priced in
//                 stamina against the wall-jump. server/game.js latchClimb + the additive `air`
//                 field. §2 is the one that needs the whole server, because the rule is literally
//                 "does the server agree you are in the air", so it boots one.
//   3. DISMOUNT — down at the foot, or jump, lets go cleanly with a small hop back; and a jump with
//                 no stamina is no longer a dead key. server/game.js dismountClimb.
//   4. PRIORITY — bark and a berry bush both in reach: the one you FACE wins, and the prompt says
//                 which. main.js nearestInteractable (pinned in test/climblatch.mjs §E) — the
//                 scoring rule itself is executed here.
//
// PLUS THE POSE CLEARANCES for the climb and the glide, measured against real geometry the way
// test/gripposes.mjs measures a blade: a latched body must not be inside the bark, and a gliding
// one must be SPREAD rather than SCALED. The guard's tail-vs-skull measure lives in gripposes.mjs
// beside the rest of the guard.
//
// Ports: this suite's server section uses the shared free-port harness (test/_server.mjs).
// Run: node test/climbfeel.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { register } from 'node:module';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ===========================================================================
// A · THE MANTLE — nobody is left hanging at a lip they can see the deck from
// ===========================================================================
const D = await import('../shared/dungeon.js');
const CP = await import('../shared/climbpath.js');
const { generateZone, climbColumnAt, mantleTargetAt, layersAt, tileToWorld, STEP_MAX } = D;
const d = generateZone('firsthollow', 810502026);

console.log('\nCLIMB FEEL A — the top-out');
{
  // THE PREMISE, BUILT rather than borrowed. This section used to stand on the First Hollow's own
  // trunk, where (42,12) advertised no mantle because the perch was DIAGONAL from it. PR #184
  // re-authored that trunk — the perch became its whole west face — so both halves advertise one
  // now and the tutorial has no dead lip left to measure against. Good: that is the geometry fix
  // working. The RULE still has to be measured, and on geometry that still separates the two
  // questions, so the diagonal case is painted here the way test/climbcue.mjs paints its two-tree
  // den: a bark cell with a 4.5 deck on its DIAGONAL and nothing orthogonal to it at all.
  const le = await import('../shared/leveledit.js');
  const painted = (() => {
    const z = generateZone('firsthollow', 810502026);
    const id = le.addTileType(z, { key: 'barkdiag', label: 'Bark', walkable: false, hex: 0x6b4a2b, climbable: true });
    le.setTileType(z, [{ tx: 6, ty: 25 }], id);         // the column, out in the open den
    le.setBridge(z, 5, 24, 3);                           // a deck at 3, DIAGONAL from it
    return z;
  })();
  const stub = climbColumnAt(painted, 6, 25);
  ok(!!stub, 'PREMISE: a bark cell painted in the open den is a climbable column');
  ok(stub.mantle === null, 'PREMISE: with its only standable neighbour on the DIAGONAL, it advertises NOTHING — climbColumnAt scans the four orthogonal neighbours and no further');
  ok(layersAt(painted, 5, 24).includes(3), 'PREMISE: that diagonal neighbour IS standable, at 3');
  ok(Math.abs(stub.top - 3) <= STEP_MAX, `PREMISE: and the column tops out level with it (top ${stub.top})`);

  // PROVEN-FAIL: the rule tickClimb used to apply, restated. Reaching the top with `col.mantle` as
  // the only question gives null, i.e. hang at the lip with the deck in arm's reach.
  ok(stub.mantle === null, 'PROVEN-FAIL: the old rule (col.mantle alone) answers "no exit" at this top — the hang the First Hollow used to have, and that any trunk can still be authored into');

  const exit = mantleTargetAt(painted, 6, 25, stub.top);
  ok(!!exit && exit.elev === 3, `SHIPPED: mantleTargetAt finds the diagonal deck (${exit && JSON.stringify(exit)})`);
  const deck = tileToWorld(5, 24);
  ok(exit && Math.abs(exit.x - deck.x) < 1e-9 && Math.abs(exit.z - deck.z) < 1e-9, '…and it is that DECK tile itself, not some other neighbour');

  // fix/climbing MOVED THE TUTORIAL TREE so a climber can go all the way round it, and its perch
  // stands DIAGONAL to the trunk's corner (shared/dungeon.js generateFirstHollow): the very case this
  // rule exists for, in the game itself now. The corner cell advertises nothing and tops out anyway.
  {
    const col = climbColumnAt(d, 41, 12);
    ok(!!col && col.mantle === null, 'the tutorial trunk\'s south-east corner cell (41,12) advertises no mantle: its perch is diagonal');
    const e = mantleTargetAt(d, 41, 12, col.top);
    const t = e && D.worldToTile(e.x, e.z);
    ok(!!t && t.tx === 42 && t.ty === 13 && e.elev === 4.5, `…and tops out onto the perch at (42,13) anyway, 4.5 (${t && [t.tx, t.ty]})`);
  }
  // The orthogonal mantle still wins where there is one: the painted column given a deck on a FACE
  // as well as the diagonal one tops out onto the face's.
  {
    const both = (() => {
      const z = generateZone('firsthollow', 810502026);
      const id = le.addTileType(z, { key: 'barkboth', label: 'Bark', walkable: false, hex: 0x6b4a2b, climbable: true });
      le.setTileType(z, [{ tx: 6, ty: 25 }], id);
      le.setBridge(z, 5, 24, 3);
      le.setBridge(z, 6, 24, 3);                           // …and one straight north of it
      return z;
    })();
    const col = climbColumnAt(both, 6, 25);
    const e = mantleTargetAt(both, 6, 25, col.top);
    const t = e && D.worldToTile(e.x, e.z);
    ok(!!col.mantle && !!t && t.tx === 6 && t.ty === 24, `with a deck on a face too, it tops out onto the face's (${t && [t.tx, t.ty]}): orthogonal beats diagonal`);
  }

  // It does not invent exits. A top with nothing level with it stays a dead end, which is the
  // free-standing trunk climbColumnAt's own docs describe.
  ok(mantleTargetAt(painted, 6, 25, 99) === null, 'a top with no standable layer anywhere near it still answers null — the rule widens the search, it does not lower the bar');
  ok(mantleTargetAt(painted, 6, 25, stub.top + STEP_MAX * 2) === null, `…and a layer further than STEP_MAX (${STEP_MAX}) from the top is not a step onto it`);

  // EVERY SHIPPED ZONE: the rule may never turn a climb into a fall. Whatever it hands back has to
  // be a real standable layer within a step of the top — asserted over every climbable cell there is.
  let checked = 0, bad = 0;
  for (const zid of ['firsthollow', 'meadow', 'drey']) {
    let zd; try { zd = generateZone(zid, 4242); } catch { continue; }
    for (let ty = 0; ty < zd.H; ty++) {
      for (let tx = 0; tx < zd.W; tx++) {
        const col = climbColumnAt(zd, tx, ty);
        if (!col) continue;
        checked++;
        const e = mantleTargetAt(zd, tx, ty, col.top);
        if (!e) continue;
        const t = D.worldToTile(e.x, e.z);
        if (!layersAt(zd, t.tx, t.ty).includes(e.elev) || Math.abs(e.elev - col.top) > STEP_MAX
            || Math.abs(t.tx - tx) > 1 || Math.abs(t.ty - ty) > 1) bad++;
      }
    }
  }
  ok(checked > 0 && bad === 0, `over ${checked} climbable columns in the shipped zones, every top-out it offers is a real standable layer on a NEIGHBOURING tile within a step of the top (${bad} bad)`);
}

// ===========================================================================
// B · THE POSE CLEARANCES — a latched body is not inside the bark
// ===========================================================================
register('./_threehook.mjs', import.meta.url);
const THREE = await import('../public/vendor/three/three.module.js');
const { createSquirrel } = await import('../public/js/actors.js');
const CUE = await import('../public/js/climbcue.js');
const AP = await import('../public/js/armpose.js');
const FACE = await import('../public/js/face.js');

console.log('\nCLIMB FEEL B — the latched body comes off the wall');
{
  const { climbStandoff } = CUE;
  // The contact points a player reaches the tutorial trunk from (fix/climbing moved it to stand
  // free at 40..41, 11..12, its perch diagonal at 42,13): the deck at (41,13), pressed north into
  // (41,12), and the corner that deck shares with the trunk and the perch. These are
  // test/climblatch.mjs's AXIS and DIAG, deliberately: the two suites measure the same squirrel
  // standing in the same place.
  const AXIS = { x: 83.00, z: 26.45, rot: Math.atan2(0, -1) };           // due north into (41,12)
  const DIAG = { x: 83.55, z: 26.45, rot: Math.atan2(1, -1) };           // the corner, wedged against the trunk and the perch

  const axis = climbStandoff(d, AXIS.x, AXIS.z, AXIS.rot);
  ok(!!axis, 'climbStandoff finds the bark face an axis-aligned climber is holding');
  ok(axis && Math.abs(Math.sin(axis.yaw) - (-axis.nx)) < 1e-9 && Math.abs(Math.cos(axis.yaw) - (-axis.nz)) < 1e-9,
    'the yaw it returns looks INTO the wall along that face\'s own normal (the squirrel is squared to the surface, not aimed at the column\'s centre)');

  // THE MEASUREMENT THAT MATTERS, and it is a real one: every vertex of the real torso mesh, posed
  // the way the renderer poses it, against the bark column's real square. A climbable cell is a
  // solid tile of side TILE centred on its own tile centre, rising from col.base to col.top — that
  // is the volume collision treats as bark, and "inside the wall" means inside it.
  //
  // TWO poses are measured. The PRE-FIX one is the shipped pair of mistakes together: the group
  // yawed to p.rot (which points at the column's CENTRE, so a diagonal latch stands at 45 degrees
  // to the surface) and body.position.z = +0.12 (which is straight INTO it). The shipped one is
  // climbStandoff's yaw and armpose.js applyBark, at every part of the bound and every way it can go.
  const TILE = D.TILE;
  const bodyMeshes = (sq) => (sq.trunk ? [sq.trunk, sq.headMesh] : [sq.body]);
  // fix/climbing: "the bark" is the bark the client DRAWS (shared/climbpath.js barkDist, held to the
  // drawn meshes by test/climbaround.mjs). The tutorial tree is a round bole on a 2 by 2 footprint now,
  // so its cell's square stands well proud of the bark at its corners, and a squirrel hugging the
  // round bark is legitimately inside the square there.
  const penetration = (sq, cell, colY) => {
    sq.group.updateMatrixWorld(true);
    const trunk = CP.climbTrunkAt(d, cell.tx, cell.ty, 'firsthollow');
    const v = new THREE.Vector3();
    let deep = 0;
    // the torso AND the head: one merged body mesh before the rig split, `trunk` + `headMesh` after
    for (const mesh of bodyMeshes(sq)) for (let i2 = 0, pos = mesh.geometry.attributes.position; i2 < pos.count; i2++) {
      mesh.getVertexPosition(i2, v); // as drawn: the head's cheek pouches are morph targets (the cheeks lane)
      mesh.localToWorld(v);
      if (v.y < colY.base - 0.2 || v.y > colY.top + 0.2) continue;   // above or below the bark
      const b = CP.barkDist(trunk, v.x, v.z, v.y);
      if (b.d < 0) deep = Math.max(deep, -b.d);                      // how far into the drawn bark
    }
    return deep;
  };
  let oldWorst = 0, oldWorstAt = '', oldBad = 0, newWorst = 0, newWorstAt = '', cases = 0;
  for (const [label, p] of [['axis-aligned', AXIS], ['the corner', DIAG]]) {
    for (const chonk of [0, 5, 10]) {
      const sq = createSquirrel({ chonk, cheeks: 5 });
      const st = climbStandoff(d, p.x, p.z, p.rot, climbColumnAt(d, 40, 11).base + 1);
      const cell = { tx: st.tx, ty: st.ty };
      const colY = climbColumnAt(d, cell.tx, cell.ty);
      cases++;
      // PRE-FIX: p.rot yaw, +0.12 into the wall, the old body pitch.
      sq.group.position.set(p.x, colY.base + 1, p.z);
      sq.group.rotation.y = p.rot;
      sq.body.rotation.set(0.55, 0, 0);  // the SHIPPED pre-fix pitch
      sq.body.position.set(0, 0, 0.12);
      const before = penetration(sq, cell, colY);
      if (before > 1e-6) oldBad++;
      if (before > oldWorst) { oldWorst = before; oldWorstAt = `${label}, chonk ${chonk}`; }
      // SHIPPED: squared to the face, laid on the bark, the head back up the trunk: hanging and bounding, up, round and down.
      sq.group.rotation.y = st.yaw;
      for (let u = 0; u < 1; u += 0.1) for (const w of [0, 1]) for (const [heading, crab] of [[0, 0], [Math.PI / 2, 0], [Math.PI, 0], [-Math.PI / 2, 0], [1.08, 0.49], [-1.08, -0.49], [2.06, -0.49]]) {
        const lie = AP.applyBark(sq, sq.trunk, u, w, { gap: st.gap, slope: st.slope, heading, crab });
        FACE.followTrunk(sq);
        sq.head.rotation.x = lie.neck;
        const after = penetration(sq, cell, colY);
        if (after > newWorst) { newWorst = after; newWorstAt = `${label}, chonk ${chonk}, phase ${u.toFixed(1)}, heading ${heading.toFixed(1)}`; }
      }
    }
  }
  ok(oldBad > 0 && oldWorst > 0.15,
    `PROVEN-FAIL: the shipped pose put the torso INSIDE the bark on ${oldBad} of ${cases} contact points, up to ${oldWorst.toFixed(3)} u past the face (${oldWorstAt}) — the owner's "your head goes through the wall"`);
  ok(newWorst === 0, `SHIPPED: not one torso vertex is inside the bark at any of the ${cases} contact points (worst ${newWorst.toFixed(3)}${newWorstAt ? ' at ' + newWorstAt : ''})`);
  // …and it LIES on it: the belly is close to the bark, not a body's depth off it (the owner's "make climbing look natural").
  // THE PAWS HOLD: each paw that is down is on the bark, and stays at its place on it while the body goes over it.
  {
    const TIPS = { armR: [-0.138, -0.07, 0.23], armL: [0.138, -0.07, 0.23], legR: [-0.019, -0.253, 0.402], legL: [0.019, -0.253, 0.402] };
    let off = 0, slip = 0, belly = 0, slipAt = '';
    for (const chonk of [0, 5, 10]) {
      const sq = createSquirrel({ chonk }), last = {}, v = new THREE.Vector3(), N = 60;
      for (let i = 0; i <= N * 2; i++) {
        const u = i / N;
        sq.group.position.y = u * AP.BARK.stride;
        const p = AP.applyBark(sq, sq.trunk, u, 1, { gap: 0.45 });
        FACE.followTrunk(sq); sq.group.updateMatrixWorld(true);
        let front = -9; const pos = sq.trunk.geometry.attributes.position;
        for (let k = 0; k < pos.count; k++) { v.fromBufferAttribute(pos, k); sq.trunk.localToWorld(v); front = Math.max(front, v.z); }
        belly = Math.max(belly, 0.45 - front);
        for (const [name, g] of [['armR', sq.elbowR], ['armL', sq.elbowL], ['legR', sq.legR], ['legL', sq.legL]]) {
          v.set(...TIPS[name]); g.localToWorld(v);
          if (!p.holds[name].down) { last[name] = null; continue; }
          off = Math.max(off, Math.abs(v.z - 0.45));
          const at = last[name] || (last[name] = v.y); const s = Math.abs(v.y - at);
          if (s > slip) { slip = s; slipAt = `${name}, chonk ${chonk}`; }
        }
      }
    }
    // …and going round, when it faces a third of the way up and travels level (`crab`), they hold their place too.
    let slide = 0;
    { const sq = createSquirrel({ chonk: 5 }), last = {}, v = new THREE.Vector3(), H = 1.08, N = 60;
      for (let i = 0; i <= N * 2; i++) {
        const u = i / N; sq.group.position.x = -u * AP.BARK.stride;
        const p = AP.applyBark(sq, sq.trunk, u, 1, { gap: 0.45, heading: H, crab: Math.PI / 2 - H });
        FACE.followTrunk(sq);
        sq.group.updateMatrixWorld(true);
        for (const [name, g] of [['armR', sq.elbowR], ['armL', sq.elbowL], ['legR', sq.legR], ['legL', sq.legL]]) {
          v.set(...TIPS[name]); g.localToWorld(v);
          if (!p.holds[name].down) { last[name] = null; continue; }
          const at = last[name] || (last[name] = v.clone()); slide = Math.max(slide, Math.hypot(v.x - at.x, v.y - at.y));
        }
      } }
    ok(slide < 0.13, `going round the trunk with its nose up, a held paw stays put too (at most ${slide.toFixed(3)} u)`);
    ok(belly < 0.3, `the belly stays within ${belly.toFixed(2)} u of the bark through the whole bound`);
    ok(off < 0.16, `a paw that is down is on the bark (at worst ${off.toFixed(3)} u from a flat face; a round trunk curves away under it)`);
    ok(slip < 0.13, `a paw that is down does not slide: at most ${slip.toFixed(3)} u in a hold (${slipAt}), while the body goes ${(AP.BARK.stride * AP.BARK.fore.duty).toFixed(2)} u past it`);
  }
  ok(climbStandoff(d, 60, 40, 0, 1) === null, 'standing nowhere near bark it answers null, and the pose falls back to the plain latch distance');
}

console.log('\nCLIMB FEEL B2 — the climb cycle is driven by the climb, not by the clock');
{
  // The phase rule, restated from main.js's climbCyclePhase (which no Node test can import — the
  // same trade test/gripposes.mjs's pose table makes). What is asserted is the PROPERTY: a
  // stationary climber's pose does not move, and a climbing one's does.
  const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
  ok(/const step = Math\.hypot\(dy, dxz\)/.test(MAIN) && /entity\.climbPhase = \(entity\.climbPhase \|\| 0\) \+ \(entity\.climbBack \? -ds : ds\) \* CLIMB_CYCLE_PER_UNIT/.test(MAIN),
    'the climb cycle advances by the DISTANCE climbed (up the bark, or round it), not by elapsed time — a hanging squirrel holds its pose');
  ok(!/cp = climbCyclePhase\(entity\)[\s\S]{0,2600}?Math\.sin\(t \* 5\)/.test(MAIN),
    '…and no wall-clock `t * 5` survives inside the climb branch it replaced');
  ok(/const ds = Math\.min\(CLIMB_STEP_MAX, step\);/.test(MAIN),
    'the per-frame rise is clamped, so a mantle or a snapshot reconcile cannot spin the cycle like a propeller');

  // The pose the cycle drives is a BOUND: both hind feet push while the forepaws fly up, both forepaws hold while the hind
  // feet are drawn up. So at no time is every paw off the bark for long, and the two pairs do not work together.
  let none = 0, both = 0, N = 200;
  for (let i = 0; i < N; i++) { const h = AP.barkPose(i / N).holds, f = h.armR.down || h.armL.down, b = h.legR.down || h.legL.down; if (!f && !b) none++; if (f && b) both++; }
  ok(none / N < 0.4, `the leap between two holds is ${(none / N * 100).toFixed(0)}% of the bound`);
  ok(both / N < 0.15, `the pairs take turns: both hold at once ${(both / N * 100).toFixed(0)}% of the time`);
  ok(Math.abs(AP.BARK.stride - 2 * Math.PI / 4.2) < 0.001 && /CLIMB_CYCLE_PER_UNIT = 4\.2/.test(MAIN), 'one turn of the cycle is one stride of the bark (or every held paw would slide)');
}

console.log('\nCLIMB FEEL B3 — the glide is spread, not stretched');
{
  const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
  // MOTION BUILD: the pose branches now return the name of the branch that posed (motion.js blends
  // on a change of name), so the glide branch ends `return 'glide';`, and squash is written to the
  // squash node (the trunk when the body lane's split is in, the body otherwise).
  const g = /if \(st\.gliding\) \{([\s\S]*?)\n    return 'glide';/.exec(MAIN);
  ok(!!g, 'found the glide pose branch in main.js');
  const body = g ? g[1] : '';
  // LEAP-GLIDE LANE: the glide body's numbers moved to armpose.js GLIDE_BODY (the glide landing starts
  // from the same flare pose), so the branch writes them from there and this reads them from there.
  const scale = /squash\.scale\.set\(GB\.sq\[0\], GB\.sq\[1\], GB\.sq\[2\]\)/.test(body) && /const GB = GLIDE_BODY;/.test(body);
  ok(!!scale, 'the glide still sets a body scale (a gliding squirrel IS flatter than a standing one): armpose.js GLIDE_BODY.sq');
  const [sx, sy, sz] = scale ? AP.GLIDE_BODY.sq : [9, 9, 9];
  ok(Math.max(sx, sy, 1 / sz) < 1.2,
    `PROVEN-FAIL RETIRED: no axis of the glide body scale distorts by more than 20% any more (${sx} x ${sy} x ${sz}); the shipped 1.55 x 1.15 x 0.68 is what the owner meant by "just stretching the sqwirl model"`);
  // MOTION BUILD: the limb poses take the landing flare as a last argument, and the bank reads the
  // turn RATE per second off the motion memory (m) instead of a per-frame delta off the entity.
  // (LEAP-GLIDE LANE: glideLegs also takes the chonk weight now, so a heavier sqwirl's flare lands
  // all four limbs together too.)
  ok(/applyLegs\(entity, glideLegs\(bank, flare, m\.heavy\)\)/.test(body), 'the HIND LIMBS spread as the back half of the membrane (armpose.js glideLegs) — the spread lives on the rig now');
  ok(/applyArms\(entity, glideArms\(bank, flut, flare, m\.heavy\)\)/.test(body), '…and the forelimbs are still the wings');
  ok(/glideBankOf\(entity, m\)/.test(body), 'the bank answers the STEERING (glideBankOf reads the entity\'s own turn rate), so a turn reads as a lean');
  // The limbs really do reach out to the sides: measured on the rig, not asserted from the numbers.
  const sq = createSquirrel({ chonk: 5, cheeks: 5 });
  const pawX = () => { sq.group.updateMatrixWorld(true); const m = sq.elbowR.children.find((c) => c.userData.isPaw); m.geometry.computeBoundingBox(); return m.localToWorld(m.geometry.boundingBox.getCenter(new THREE.Vector3())).x; };
  // the leg's OUTBOARD extent, not its bbox centre: a hip roll swings the whole limb out, and the
  // centre of a limb that is mostly forward of its own pivot moves less than its edge does.
  const footX = () => {
    sq.group.updateMatrixWorld(true);
    const m = sq.legR.children.find((c) => c.userData.isHindLeg);
    const pos = m.geometry.attributes.position; const v = new THREE.Vector3();
    let mx = -9; for (let i2 = 0; i2 < pos.count; i2++) { v.fromBufferAttribute(pos, i2); m.localToWorld(v); if (v.x > mx) mx = v.x; }
    return mx;
  };
  const paw0 = pawX(), foot0 = footX();
  AP.applyArms(sq, AP.glideArms(0, 0));
  AP.applyLegs(sq, AP.glideLegs(0));
  ok(pawX() > paw0 + 0.15, `the glide pose carries the right paw out to the side (x ${paw0.toFixed(3)} -> ${pawX().toFixed(3)})`);
  ok(footX() > foot0 + 0.1, `…and the right hind limb reaches out with it (x ${foot0.toFixed(3)} -> ${footX().toFixed(3)}) — a four-limb airfoil`);
}

// ===========================================================================
// C · INTERACT PRIORITY — the thing you FACE wins
// ===========================================================================
console.log('\nCLIMB FEEL C — bark or berries, F does the one you are looking at');
{
  // The shipped scoring rule, lifted out of main.js's nearestInteractable and RUN, the way
  // test/climblatch.mjs lifts the latch decision. (The call-site shape itself is pinned there.)
  const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
  const m = /if \(climb\) \{([\s\S]*?)\n  \}\n  return best;/.exec(MAIN);
  ok(!!m, 'found the climb scoring block in nearestInteractable');
  const bonus = Number(/const INTERACT_FACING_BONUS = ([\d.]+);/.exec(MAIN)?.[1]);
  ok(bonus > 0, `the facing bonus is a real number of world units (${bonus})`);
  // eslint-disable-next-line no-new-func
  const score = m ? new Function('store', 'climb', 'INTERACT_FACING_BONUS', `let best=null,bestD=3.5;if(climb){${m[1]}\n}\nreturn best;`) : null;

  // A squirrel standing between bark 1.2 away to the north and a berry bush 1.6 away to the south.
  const climbAt = (dx, dz) => ({ kind: 'climb', label: 'Climb', faceX: dx, faceZ: dz, dist: Math.hypot(dx, dz) });
  const facing = (rot) => ({ me: { x: 0, z: 0, rot } });
  const NORTH = Math.atan2(0, 1);   // +z
  const SOUTH = Math.atan2(0, -1);  // -z
  const bark = climbAt(0, 1.2);
  const bushD = 1.6;                // the nearer-or-not question: the bush is FURTHER than the bark

  const lookAtBark = score(facing(NORTH), bark, bonus);
  ok(lookAtBark && lookAtBark.kind === 'climb', 'facing the bark, the bark scores inside the interact radius');
  ok(bark.dist - 1 * bonus < bushD, `…and beats a berry bush ${bushD} away that pure distance would also have let it beat`);

  const lookAway = score(facing(SOUTH), bark, bonus);
  const awayScore = bark.dist + bonus;
  ok(awayScore > bushD, `turning AWAY from the bark scores it at ${awayScore.toFixed(2)}, behind the ${bushD} bush — so the bush takes the key, which pure distance would never have allowed`);
  ok(!!lookAway, 'the climb is still OFFERED when nothing else is in reach, however you are facing (a handicap, not a veto)');

  // Continuity: no cliff edge to fall off as you turn. Sampled right round the circle — the biggest
  // step between adjacent headings is what a flicker would show up as.
  let biggestStep = 0, lo = Infinity, hi = -Infinity, prev = null;
  for (let a = -Math.PI; a <= Math.PI + 1e-9; a += Math.PI / 180) {
    const aim = (Math.sin(a) * bark.faceX + Math.cos(a) * bark.faceZ) / bark.dist;
    const sc = bark.dist - aim * bonus;
    if (prev !== null) biggestStep = Math.max(biggestStep, Math.abs(sc - prev));
    prev = sc; lo = Math.min(lo, sc); hi = Math.max(hi, sc);
  }
  // AT YOUR FEET WINS (Lane O). Run the same lifted block with something else already the best: a
  // cache you stand on (0.3 away) keeps the key even staring at bark 0.9 away (raw score 0.9 - 2 < 0),
  // and one a step off (1.6 away) still loses to the faced bark, as before.
  const feet = Number(/const INTERACT_AT_FEET = ([\d.]+);/.exec(MAIN)?.[1]);
  ok(feet > 0 && feet < 2, `the at-your-feet radius is a real distance under a tile (${feet})`);
  const withBest = m ? new Function('store', 'climb', 'INTERACT_FACING_BONUS', 'INTERACT_AT_FEET', 'bestIn', 'bestDIn', `let best=bestIn,bestD=bestDIn;if(climb){${m[1]}\n}\nreturn best;`) : null;
  const cache = { kind: 'npc', id: 'cache' };
  const nearBark = climbAt(0, 0.9);
  ok(withBest && withBest(facing(NORTH), nearBark, bonus, feet, cache, 0.3) === cache, 'standing on a cache and staring at bark, F opens the cache (the score used to go below 0 and climb)');
  ok(withBest && withBest(facing(NORTH), nearBark, bonus, feet, cache, 1.6).kind === 'climb', '…a cache a step away still loses to the bark you face');
  ok(withBest && withBest(facing(SOUTH), nearBark, bonus, feet, null, 3.5).kind === 'climb', '…and with nothing else in reach the climb is offered whichever way you face');
  ok(biggestStep < 0.05, `the score changes smoothly with the heading (biggest step between one degree and the next: ${biggestStep.toFixed(4)}) — no angle at which the prompt flickers`);
  ok(Math.abs(lo - (bark.dist - bonus)) < 1e-9 && Math.abs(hi - (bark.dist + bonus)) < 1e-9,
    `…swinging the whole range from ${lo.toFixed(2)} looking straight at the bark to ${hi.toFixed(2)} looking straight away — exactly +-the bonus and no more`);

  // AND THE PROMPT SAYS SO. One answer writes the pill, the world prompt and what F does.
  ok(/const target = nearestInteractable\(\);[\s\S]{0,600}?const climbLit = !!target && target\.kind === 'climb'/.test(MAIN),
    'the world climb prompt is LIT off the SAME nearestInteractable answer that tryInteract acts on — the prompt cannot promise a climb F will not do');
  ok(/hint\.innerHTML = onTouch \? `✋ \$\{escapeHtml\(target\.label\)\}` : `<b>F<\/b>: \$\{escapeHtml\(target\.label\)\}`;/.test(MAIN),
    '…and so is the hand pill, from that answer\'s own label ("Climb" or "Forage"), so the two can never disagree about what F will do');
}

// ===========================================================================
// D · THE SERVER RULES — air grab and dismount, on a real socket
// ===========================================================================
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-climbfeel-'));
const GAME = fs.readFileSync('server/game.js', 'utf8');

console.log('\nCLIMB FEEL D — the air grab and the dismount, as the server enforces them');
{
  const cost = Number(/const AIRGRAB_COST = (\d+);/.exec(GAME)?.[1]);
  const wall = Number(/const WALLJUMP_COST = (\d+);/.exec(GAME)?.[1]);
  const rise = Number(/const AIRGRAB_MAX_RISE = (\d+);/.exec(GAME)?.[1]);
  const hop = Number(/const DISMOUNT_HOP = ([\d.]+);/.exec(GAME)?.[1]);
  const kick = Number(/const WALLJUMP_DIST = ([\d.]+);/.exec(GAME)?.[1]);
  ok(cost > 0 && cost < wall, `the air grab costs stamina (${cost}) and costs LESS than a wall-jump (${wall}) — consistent with it, because it is the catch without the launch`);
  ok(rise > 0 && rise < 12, `the claimable rise is clamped to ${rise} world units — loose room for a real arc, not a permission`);
  ok(hop > 0 && hop < kick, `a dismount hops ${hop}, a fraction of the wall-jump's ${kick} kick: "let go and step away", not "kick off"`);

  // THE GATE, in the code that owns it: a claimed rise is worth nothing unless the SERVER's own
  // airborne clock agrees. That is the whole anti-cheat argument, so it is asserted structurally
  // as well as behaviourally below.
  ok(/if \(Date\.now\(\) >= \(p\.airborneUntil \|\| 0\) && !p\.gliding\) return 0;/.test(GAME),
    'airborneRise returns 0 unless the server itself believes the player is airborne (p.airborneUntil — the same signal the belly-flop\'s mid-air gate uses)');
  ok(/return Math\.min\(AIRGRAB_MAX_RISE, v\);/.test(GAME), '…and clamps whatever is claimed to AIRGRAB_MAX_RISE');
  ok(/if \(rise > 0\) \{ p\.stamina = Math\.max\(0, p\.stamina - AIRGRAB_COST\); p\.airborneUntil = 0; \}/.test(GAME),
    '…and charges for it only on a latch that actually used it, ending the arc in the same breath');
  ok(/p\.elev = Math\.min\(col\.top, Math\.max\(feet, col\.base\)\);/.test(GAME),
    'an air grab lands ON the column — never above its top, and never below its foot');
  // TREE WORLD V2 (step 4) puts one branch in FRONT of the two: level with a limb beside your hands,
  // jump steps onto the limb (shared/dungeon.js climbSideExit). With none in reach it is exactly the
  // routing below, which is what this pin is for.
  // fix/climbing puts one more in front: at a LIP, jump pulls the climber up (lipExitOf → startPull).
  ok(/if \(a === 'jump'\) \{\s*const side = sideExitOf\(p, zone\);\s*if \(side\) \{ startPull\(p, zone, side\); return; \}\s*dismountable\(p, zone\) \? dismountClimb\(p, zone\) : wallJumpClimb\(p, zone\);\s*return;\s*\}/.test(GAME),
    'the jump key routes to a clean DISMOUNT at the foot (or at 0 stamina) and to the wall-jump otherwise — it is never a dead key');
  ok(/if \(p\.stamina <= 0\) return true;/.test(GAME), '…and "0 stamina" is explicitly one of the dismount cases, which is what the old refusal made a trap');
  ok(/if \(r\.foot\) dismountClimb\(p, zone\);/.test(GAME),
    'holding DOWN to the foot of the column dismounts with the same hop rather than merely releasing');

  // AND NOW RUN IT. In-process against the real server modules, the way test/flows.js does — the
  // rules above are enforced in functions that are not exported, so they are driven through the
  // exported handlers and read off the player the server owns.
  const { S } = await import('../server/state.js');
  const persistence = await import('../server/persistence.js');
  const { buildZones } = await import('../server/zones.js');
  const game = await import('../server/game.js');
  buildZones(810502026);

  class Sock { constructor() { this.msgs = []; this.readyState = 1; } send(x) { this.msgs.push(JSON.parse(x)); } close() {} }
  const auth = await persistence.authenticate('climbfeel', 'hunter2', { fur: 3 });
  const p = game.makeRuntimePlayer(auth.char);
  S.players.set(p.id, p);
  S.sockets.set(p.id, new Sock());
  game.joinWorld(p);
  game.placeInZone(p, 'firsthollow');

  // Stand on the deck at the foot of the teaching trunk, facing the bark cell (41,12).
  // THE FOOT OF THE TRUNK MOVED. This used to stand on (41,12) and face +x; since PR #184's perch
  // re-author that tile IS the perch, at 4.5. The deck a player actually stands on to grab this
  // trunk is (42,13), pressed NORTH into (42,12) — the same contact point test/climblatch.mjs's
  // AXIS uses, so the two suites are measuring the same squirrel in the same place.
  const FOOT = { x: 83.00, z: 26.45, rot: Math.atan2(0, -1) };      // fix/climbing: the tree moved; (41,13) pressed north into (41,12)
  const atFoot = () => { p.x = FOOT.x; p.z = FOOT.z; p.elev = 1.5; p.rot = FOOT.rot; p.stamina = 100; p.climbing = false; p.climbCol = null; p.airborneUntil = 0; };

  // --- GROUNDED: `air` buys nothing at all ---
  atFoot();
  game.handleClimb(p, 'on', 99);
  ok(p.climbing, 'a grounded latch still works exactly as it did');
  ok(Math.abs(p.elev - 1.5) < 1e-6, `…and a grounded player claiming 99 units of air gets NONE of it (elev ${p.elev}) — the server's own airborne clock says no`);
  ok(p.stamina === 100, '…and pays no air-grab cost, because no air grab happened');

  // --- AIRBORNE: the grab lands at the height reached, and is charged for ---
  atFoot();
  p.airborneUntil = Date.now() + 1000;          // what handleJump stamps
  game.handleClimb(p, 'on', 1.4);
  ok(p.climbing, 'a latch taken in mid-air grabs the wall — "jump towards a climbing wall and hit F"');
  ok(Math.abs(p.elev - 2.9) < 1e-6, `…AT THE HEIGHT REACHED (${p.elev} = the 1.5 take-off layer plus the 1.4 arc), not snapped back down to the ground it left`);
  ok(p.stamina === 100 - cost, `…for ${cost} stamina (${p.stamina} left), the wall-jump's own economy`);
  ok(Date.now() >= (p.airborneUntil || 0), '…and the arc is over: catching a wall ends the airborne window');

  // --- AIRBORNE, but claiming the moon ---
  const col = climbColumnAt(S.zones.get('firsthollow').dungeon, 41, 12);
  atFoot();
  p.airborneUntil = Date.now() + 1000;
  game.handleClimb(p, 'on', 9999);
  ok(!p.climbing, `a forged rise of 9999 latches onto NOTHING: the clamp puts the claimed feet above the column's top (${col.top}), and latchClimb's own headroom rule then refuses it — the cheat buys a refusal`);
  ok(p.stamina === 100, '…and is not even charged for, because no latch happened');
  atFoot();
  p.airborneUntil = Date.now() + 1000;
  game.handleClimb(p, 'on', 2.0);
  ok(p.climbing && Math.abs(p.elev - 3.5) < 1e-6, `a believable rise lands where it claims (${p.elev}) and no higher — and every latch filter still ran at that height`);

  // --- DISMOUNT: jump at the foot hops back instead of wall-jumping ---
  atFoot();
  game.handleClimb(p, 'on');
  const bx = p.x, bz = p.z, bs = p.stamina;
  game.handleClimb(p, 'jump');
  ok(!p.climbing, 'jump at the FOOT of the column lets go');
  ok(p.stamina === bs, `…for free (${p.stamina}) — a wall-jump would have taken ${wall}`);
  const moved = Math.hypot(p.x - bx, p.z - bz);
  ok(moved > 0.2 && moved < kick, `…with a small hop BACK off the wall (${moved.toFixed(2)} u, against the wall-jump's ${kick})`);
  ok(Math.abs(p.elev - 1.5) < 1e-6, '…landing on the deck it started from, no fall');

  // --- DISMOUNT: jump with no stamina is no longer a dead key ---
  atFoot();
  game.handleClimb(p, 'on');
  p.elev = 3.5;                                   // well up the trunk, out of reach of the foot rule
  p.stamina = 0;
  const hx = p.x, hz = p.z;
  game.handleClimb(p, 'jump');
  ok(!p.climbing, 'PROVEN-FAIL RETIRED: jump at 0 stamina used to do nothing at all (wallJumpClimb refuses there) and the player just slid down — it now dismounts');
  ok(Math.hypot(p.x - hx, p.z - hz) > 0.2, '…with the same small hop back');

  // --- DISMOUNT: a healthy jump partway up is still the chimney wall-jump ---
  atFoot();
  game.handleClimb(p, 'on');
  p.elev = 3.5;
  p.stamina = 100;
  const wx = p.x, wz = p.z;
  game.handleClimb(p, 'jump');
  ok(p.stamina === 100 - wall, `a jump taken partway up with stamina in hand is still the WALL-JUMP (${wall} stamina) — the chimney move is untouched`);
  ok(Math.hypot(p.x - wx, p.z - wz) > hop, '…and kicks further than a dismount hops');

  atFoot();
  game.handleClimb(p, 'on');
  const grabbed = p.climbCol && `${p.climbCol.tx},${p.climbCol.ty}`;
  ok(grabbed === '41,12', `PREMISE: from the deck the server grabs the cell under the paw (${grabbed}), the trunk's corner that tops out onto the perch`);
  game.handleClimb(p, 'up');
  for (let i = 0; i < 60 && p.climbing && p.elev < 4.5 - CP.LIP_HANG - 1e-6; i++) { p.stamina = 100; game.tick(); await sleep(2); }
  game.handleClimb(p, 'stop');
  for (let i = 0; i < 20; i++) { game.tick(); await sleep(2); }
  ok(p.climbing && Math.abs((p.elev || 0) - (4.5 - CP.LIP_HANG)) < 1e-6, `the climb STOPS at the lip, hands on the edge (${p.elev}): with no key down nothing carries the climber onto the perch`);
  const lipX = p.x, lipZ = p.z;
  game.handleClimb(p, 'jump');
  ok(p.climbing && !!p.climbPull, '…and JUMP there starts the pull-up');
  let worst = 0, px = p.x, pz = p.z, pe = p.elev;
  for (let i = 0; i < 20 && p.climbing; i++) { game.tick(); worst = Math.max(worst, Math.hypot(p.x - px, p.z - pz, p.elev - pe)); px = p.x; pz = p.z; pe = p.elev; await sleep(2); }
  ok(!p.climbing, '…which ends on the platform');
  ok(Math.abs((p.elev || 0) - 4.5) < 1e-6, `…standing on the perch at ${p.elev}, the only surface above 1.5 in the whole nook`);
  const where = D.worldToTile(p.x, p.z);
  ok(where.tx === 42 && (where.ty === 13 || where.ty === 14), `…and on the perch TILE (${where.tx},${where.ty})`);
  ok(worst <= 0.7 + 1e-9, `…and no tick of it moves the body further than a walking squirrel's tick does (${worst.toFixed(2)} u of the 0.7): a pull-up, not a teleport from (${lipX.toFixed(2)}, ${lipZ.toFixed(2)})`);

  // --- KEEP PUSHING AND YOU GO OVER: up still held at the lip hangs a moment, then plays the same pull-up ---
  atFoot();
  p.stamina = 100;
  game.handleClimb(p, 'on');
  game.handleClimb(p, 'up');
  let hung = 0, pulled = false, jump = 0;
  px = p.x; pz = p.z; pe = p.elev;
  for (let i = 0; i < 80 && p.climbing; i++) {
    game.tick(); await sleep(2);
    if (p.climbPull) pulled = true; else if (p.climbing && Math.abs(p.elev - (4.5 - CP.LIP_HANG)) < 1e-6) hung++;
    jump = Math.max(jump, Math.hypot(p.x - px, p.z - pz, p.elev - pe)); px = p.x; pz = p.z; pe = p.elev;
  }
  ok(!p.climbing && pulled && Math.abs(p.elev - 4.5) < 1e-6, `holding up the whole way ends standing on the perch (${p.elev}), by the pull-up`);
  ok(hung >= 3, `…after hanging at the edge first (${hung} ticks)`);
  ok(jump <= 0.7 + 1e-9, `…and never by a teleport (largest tick ${jump.toFixed(2)} u)`);

  const CM = await import('../public/js/climbmove.js');
  atFoot(); p.stamina = 100;
  game.handleClimb(p, 'on'); game.handleClimb(p, 'up');
  const fz = p.zone;
  const mine = () => ({ x: p.x, z: p.z, y: p.elev, rot: p.rot, climbing: true, climbCol: { ...p.climbCol }, climbPull: null });
  ok(CM.overTheLip(mine(), d, fz, 'up', 1000) === false, 'partway up, nothing is asked for');
  for (let i = 0; i < 60 && p.climbing && !p.climbPull && p.elev < 4.5 - CP.LIP_HANG - 1e-6; i++) { game.tick(); await sleep(2); }
  const me = mine();
  ok(CM.overTheLip(mine(), d, fz, 0, 1000) === false && CM.overTheLip(mine(), d, fz, 'down', 1000) === false, 'at the lip with up let go, nothing is asked for: you can still hang there');
  ok(CM.overTheLip(me, d, fz, 'up', 1000) === true && !!me.climbPull, 'at the lip with up held, the body starts over at once and the press is sent');
  ok(CM.overTheLip(me, d, fz, 'up', 1050) === false && CM.overTheLip(me, d, fz, 'up', 1000 + CM.ASK_MS) === true, `…and sent again every ${CM.ASK_MS} ms until the server answers`);
  const lost = mine(); CM.overTheLip(lost, d, fz, 'up', 1000); CM.predictClimb(lost, d, fz, 'up', 1 / 60, 1400);
  CM.overTheLip(lost, d, fz, 'up', 1000 + CM.ASK_FOR_MS + 1);
  ok(!lost.climbPull && Math.abs(lost.y - p.elev) < 1e-6 && CM.overTheLip(lost, d, fz, 'up', 1000 + CM.ASK_FOR_MS + 50) === false, 'a server that never answers wins: the body goes back to its grip, and does not try again at once');
  game.handleClimb(p, 'up');
  ok(!!p.climbPull, 'the server takes that press as the pull-up');
  if (p.climbPull) {
    const f = p.climbPull.path.from, t = p.climbPull.path.to, was = me.climbPull;
    ok(Math.hypot(t.x - was.path.to.x, t.z - was.path.to.z, t.elev - was.path.to.elev) < 0.05, 'both land on the same spot');
    CM.applyPull(me, [f.x, f.z, f.elev, t.x, t.z, t.elev], 1200);
    ok(me.climbPull === was && me.climbPull.t0 === 1000, "…and the server's answer does not start the move again");
    const mv = mine(); mv.climbPull = null; mv.x = f.x; mv.z = f.z; mv.y = f.elev; mv.climbPull = { path: { ...was.path }, t0: 1000, asked: 1000, mine: true };
    CM.applyPull(mv, [f.x, f.z, f.elev, t.x + 2, t.z, t.elev], 1300);
    ok(mv.climbPull.t0 === 1000 && Math.abs(mv.climbPull.path.to.x - t.x - 2) < 1e-9, '…even when the server chose the next tile along: the move bends to it');
    ok(CM.pullU(was, was.t0 - 90) === 0 && CM.pullU(was, was.t0 + 5000) === 1, 'a frame that began before the pull-up did shows its start, not a moment before it');
    const e = { barkYaw: 0 }; let step = 0, last = 0;
    for (let i = 0; i <= 60; i++) { const y = CM.heaveYaw(e, Math.PI - (i % 2 ? 0.02 : -0.02), i / 60); step = Math.max(step, Math.abs(y - last)); last = y; }
    ok(step < 0.3 && Math.abs(Math.abs(last) - Math.PI) < 0.05, `a half turn over the edge goes one way round (largest frame ${step.toFixed(2)} rad)`);
  }
}

console.log('\nCLIMB FEEL E — a knothole opens in the deck you climb through');
{
  const SL = await import('../public/js/sightline.js');
  const lvl = { x: 83.0, z: 26.45 }, col = climbColumnAt(d, 41, 12);
  const st = CUE.climbStandoff(d, lvl.x, lvl.z, Math.atan2(0, -1), col.base);
  ok(SL.hatchDeck(d, lvl.x, col.base, lvl.z, 0, st.nx, st.nz) === null, 'the ground a climb starts from never opens');
  const F = SL.SIGHT_UNIFORMS.uHatch.value, scene = new THREE.Group();
  const floors = D.layersAt(d, 41, 13); let y = floors[0] - 1;
  for (let i = 0; i < 30; i++) SL.updateHatch(scene, d, lvl.x, y, lvl.z, { ...st, lift: 4 }, 1 / 60);
  ok(F.w > 0.6 && Math.abs(F.y - floors[0]) < 1e-6, `coming up under a floor at ${floors[0]}, the hole is open at its height (${F.w.toFixed(2)} u)`);
  for (let i = 0; i < 40; i++) SL.updateHatch(scene, d, lvl.x, y, lvl.z, null, 1 / 60);
  ok(F.w === 0 && scene.children.every((c) => !c.visible), 'off the bark it closes, and its lip goes with it');
}

console.log('\nCLIMB FEEL F — on a trunk that is not round, the body lies on the bark that is drawn');
{
  const BF = await import('../public/js/barkface.js');
  // a fluted trunk, radius 4 with ridges 0.4 out, standing at (10, 20)
  const g = new THREE.CylinderGeometry(4, 4, 12, 96, 24), P = g.attributes.position;
  for (let i = 0; i < P.count; i++) { const x = P.getX(i), z = P.getZ(i), r = Math.hypot(x, z); if (r > 1) { const k = (4 + 0.4 * Math.cos(Math.atan2(z, x) * 7)) / r; P.setX(i, x * k); P.setZ(i, z * k); } }
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial()); m.position.set(10, 6, 20);
  BF.setBark([m]);
  let off = 0, proud = 0, n = 0;
  for (let k = 0; k < 70; k++) {
    const a = k / 70 * Math.PI * 2, nx = Math.cos(a), nz = Math.sin(a), st = BF.layOnBark({ gap: 0.45, slope: 0, nx, nz }, 10 + nx * 4.45, 2, 20 + nz * 4.45);
    const real = 4.45 - (4 + 0.4 * Math.cos(a * 7)); off = Math.max(off, Math.abs(st.gap - real)); proud = Math.max(proud, 0.45 - real); n++;
  }
  ok(proud > 0.35 && off < 0.03, `all ${n} ways round, the body is laid on the ridges and in the flutes (within ${off.toFixed(3)} u), where the round bole was up to ${proud.toFixed(2)} u inside them`);
  ok(BF.layOnBark({ gap: 0.45, slope: 0, nx: 1, nz: 0 }, 40, 2, 20).gap === 0.45, 'away from such a trunk nothing changes');
  BF.setBark([]);
  ok(BF.layOnBark({ gap: 0.45, slope: 0, nx: 1, nz: 0 }, 14.45, 2, 20).gap === 0.45, '…and in a zone with none');
}

{
  // THE PUSH THAT CARRIED YOU OVER does not turn you round to the trunk again
  const CM = await import('../public/js/climbmove.js'), b = { f: { x: 0, z: -1 }, r: { x: 1, z: 0 } };
  const over = () => { const me = { climbPull: {}, rot: 0 }; CM.pushedOver(me, 0, 1, b, 1000); me.climbPull = null; return me; };   // came out facing +z, up (-z) still held
  let me = over();
  ok(CM.pushedOver(me, 0, 1, b, 1100) && CM.pushedOver(me, 0, 1, b, 1400), 'up, still held after the pull-up, does not walk you back into the trunk');
  ok(!CM.pushedOver(me, 0, 1, b, 1000 + CM.OVER_MS + 1), '…for a moment only: held on, it walks');
  me = over(); ok(!CM.pushedOver(me, 1, 0, b, 1050) && !CM.pushedOver(me, 0, 1, b, 1060), 'any other push walks at once, and ends it');
  me = over(); me.rot = Math.PI; ok(!CM.pushedOver(me, 0, 1, b, 1050), 'a held push that points on over the platform is never held up');
}

console.log(failed ? `\nCLIMB FEEL FAIL (${failed})` : '\nCLIMB FEEL PASS');
process.exit(failed ? 1 : 0);
