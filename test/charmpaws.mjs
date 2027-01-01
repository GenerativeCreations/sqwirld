// The small bits of business a standing sqwirl does (charm.js), and the tail that opens out behind it.
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const { BEATS, CUES, cue, converse, beatAt, charmBody, charmFace } = await import('../public/js/charm.js');
const { createSquirrel } = await import('../public/js/actors.js');
const { applyTailShape, heavePose, applyHeave } = await import('../public/js/armpose.js');
const { applyRestPose } = await import('../public/js/restpose.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
const sq = (o = {}) => createSquirrel({ fur: 2, belly: 0, eyes: 0, ears: 1, tail: 0, patch: 0, chonk: 5, cheeks: 5, ...o });

// 1. every action starts and ends at nothing, so none of them can snap
for (const n of Object.keys(BEATS)) {
  const big = (u) => { const o = beatAt(n, u, 1); return Math.max(...['rx', 'ry', 'rz', 'ts', 'tl', 'roll', 'sq', 'y', 'paws', 'happy'].map((k) => Math.abs(o[k]))); };
  ok(big(0) < 0.02 && big(1) < 0.02, `${n} begins and ends at rest (${big(0).toFixed(3)}, ${big(1).toFixed(3)})`);
}
// 2. the paws reach for the face, and the arms that grew to do it go back to their size
const run = (e, frames, name) => {
  let grown = 1, seen = new Set();
  for (let i = 0; i < frames; i++) {
    for (const a of [e.armL, e.armR, e.elbowL, e.elbowR]) a.rotation.set(0, 0, 0);
    e.trunk.scale.set(1, 1, 1); e.body.position.set(0, 0, 0); e.body.rotation.set(0, 0, 0); e.head.rotation.set(0, 0, 0); e.tail.rotation.set(0, 0, 0);
    const m = { dt: 1 / 60, t: i / 60, keyAge: 1 + i / 60, speed: 0, gait: 0 };
    if (name && i === 0) { charmBody(e, {}, 'idle', m); e._charm.name = name; e._charm.u = 0; }
    charmBody(e, {}, 'idle', m); charmFace(e);
    grown = Math.max(grown, e.armL.scale.x); if (e._charm.name) seen.add(e._charm.name);
  }
  return { grown, seen };
};
const w = sq(), r = run(w, 240, 'wash');
ok(r.grown > 1.4, `a face wash brings the paws up (arms grow to ${r.grown.toFixed(2)})`);
w._charm.name = ''; w._charm.wait = 99; run(w, 30);
ok(w.armL.scale.x === 1 && w.armR.scale.x === 1, 'and the arms are their own size again after it');
// 3. nobody washes with a sword in the paw
const armed = sq(), empty = sq(), held = armed.pawR.clone(); held.userData = { isHeld: true }; armed.elbowR.add(held);
const A = run(armed, 60 * 240).seen, B = run(empty, 60 * 240).seen;
ok(!A.has('wash') && !A.has('nibble') && A.size >= 7, `with something in hand: the other ${A.size} actions only`);
ok(B.has('wash') && B.has('nibble') && B.has('sentry'), `empty-handed: all ${B.size} turn up within four minutes`);
// 4. the tail is broad from behind, and slim when it wraps round the head
const T = sq(), k = T.tail.morphTargetDictionary.broad, pos = T.tail.geometry.attributes.position, d = T.tail.geometry.morphAttributes.position[k];
const wide = (b) => { let x = 0; for (let i = 0; i < pos.count; i++) x = Math.max(x, Math.abs(pos.getX(i) + d.getX(i) * b)); return 2 * x; };
ok(T.tail.morphTargetInfluences[k] === 1 && wide(1) > wide(0) * 1.25, `the plume opens out behind: ${wide(1).toFixed(2)} wide against ${wide(0).toFixed(2)}`);
for (let i = 0; i < 90; i++) { T.tail.userData.slim = 0; applyRestPose(T, 1, i / 60, 0); applyTailShape(T, 0, 0); }
ok(T.tail.morphTargetInfluences[k] === 0, 'and is slim in a nap');
for (let i = 0; i < 90; i++) { T.tail.userData.slim = 0; applyTailShape(T, 0, 0); }
ok(T.tail.morphTargetInfluences[k] === 1, 'and opens again on waking');
// 5. what the world asks for: digging in a bush, a lid thrown open, talk and nods. Each starts and ends at rest,
// plays once, and lets go the moment the squirrel moves off.
for (const n of Object.keys(CUES)) {
  const big = (u) => { const o = beatAt(n, u, 1); return Math.max(...['rx', 'ry', 'rz', 'ts', 'tl', 'roll', 'sq', 'y', 'paws', 'happy', 'lean', 'talk'].map((k) => Math.abs(o[k]))); };
  ok(big(0) < 0.02 && big(1) < 0.02, `asked for, ${n} begins and ends at rest`);
}
const step = (e, key, n, f) => { for (let i = 0; i < n; i++) {
  for (const a of [e.armL, e.armR, e.elbowL, e.elbowR]) a.rotation.set(0, 0, 0);
  e.trunk.scale.set(1, 1, 1); e.body.position.set(0, 0, 0); e.body.rotation.set(0, 0, 0); e.head.rotation.set(0, 0, 0); e.tail.rotation.set(0, 0, 0);
  charmBody(e, {}, key, { dt: 1 / 60, t: i / 60, keyAge: 1, speed: key === 'move' ? 5 : 0, gait: 0 }); charmFace(e); if (f) f(e); } };
const c = sq(), mouth = (e) => e.faceMesh.morphTargetInfluences[e.faceMesh.morphTargetDictionary.talk]; let most = 0, names = new Set();
step(c, 'idle', 20); cue(c, 'chat'); step(c, 'idle', 60, (e) => { most = Math.max(most, mouth(e)); names.add(e._charm.name); });
ok(most > 0.6 && names.has('chat'), `talking opens the mouth (${most.toFixed(2)})`);
step(c, 'move', 40); ok(mouth(c) < 0.01 && c._charm.name === '' && c.armL.scale.x < 1.01, 'and walking off shuts it at once');
cue(c, 'no such thing'); step(c, 'idle', 2); ok(c._charm.name === '', 'an unknown request is nothing');
const T2 = { n: 0, wait: 0 }; let told = 0, nods = 0; const N = sq(), M = sq(); step(N, 'idle', 5); step(M, 'idle', 5);
for (let i = 0; i < 60 * 30; i++) { converse(T2, N, M, 1 / 60); if (N._charm.cue === 'chat' || N._charm.cue === 'greet') { told++; N._charm.cue = ''; } if (M._charm.cue === 'nod') { nods++; M._charm.cue = ''; } }
ok(told === 3 && nods === 3, 'a conversation is a hello, two tellings and three nods, then quiet');
// 6. over the lip of a climb: starts hanging, lies across the edge, ends stood up exactly at rest
const h0 = heavePose(0), hm = heavePose(0.55), h1 = heavePose(1);
ok(h0.arms.r.x < -2 && hm.pitch > 0.9 && Math.abs(h1.pitch) + Math.abs(h1.lift) + Math.abs(h1.arms.r.x) + Math.abs(h1.legs.r.x) + Math.abs(h1.tail) < 1e-6 && h1.sy === 1, `the heave: arms up, belly down (${hm.pitch.toFixed(2)}), then upright`);
let jump = 0, was = heavePose(0); for (let i = 1; i <= 60; i++) { const q = heavePose(i / 60); jump = Math.max(jump, Math.abs(q.pitch - was.pitch), Math.abs(q.lift - was.lift)); was = q; }
ok(jump < 0.12, `with no snap between two frames (${jump.toFixed(3)})`);
applyHeave(c, c.trunk, 0.5); ok([c.body.rotation.x, c.trunk.scale.y, c.tail.rotation.x, c.armL.rotation.x, c.legR.rotation.x].every(Number.isFinite), 'and it writes real numbers onto the rig');
console.log(`${fail ? '✗' : '✓'} charmpaws: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
