// The rebuilt creatures (public/js/creatures.js): every kind the server can send has one, each has its
// own bones over a shared shape, stands on the ground, stays about the size its hit circle promises,
// and never moves into a broken pose.
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const { createEnemy } = await import('../public/js/actors.js');
const { CREATURE_KINDS, tickCreature } = await import('../public/js/creatures.js');
const { ENEMY_TYPES } = await import('../server/enemies.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m); } };

for (const type of Object.keys(ENEMY_TYPES)) ok(CREATURE_KINDS.includes(type), `${type}: the server can send it, so it has a model`);
for (const type of CREATURE_KINDS) {
  const a = createEnemy(type), b = createEnemy(type);
  ok(a.group && a.body && a.body.isSkinnedMesh, `${type}: one jointed mesh in a group`);
  ok(a.body.geometry === b.body.geometry, `${type}: two of them share one shape`);
  ok(a.body.skeleton !== b.body.skeleton && a.rig.at.hips !== b.rig.at.hips, `${type}: and never share bones`);
  const g = a.body.geometry; g.computeBoundingBox();
  if (!a.flying) ok(g.boundingBox.min.y > -0.2 && g.boundingBox.min.y < 0.12, `${type}: stands on the ground (${g.boundingBox.min.y.toFixed(2)})`);
  ok(g.attributes.position.count < 7500, `${type}: light enough for a crowd (${g.attributes.position.count} points)`);
  const rest = b.rig.at.hips.position.y;
  let sane = true, shut = false;
  for (let i = 0; i < 400; i++) {
    tickCreature(a, { speed: (i % 100) / 100, phase: i * 0.2, hit: i % 50 < 5 ? 0.8 : 0, lunge: i % 70 < 10 ? 1 : 0 }, 1 / 30);
    for (const n in a.rig.at) { const o = a.rig.at[n]; if (![o.position.y, o.rotation.x, o.rotation.y, o.rotation.z, o.scale.y].every(Number.isFinite) || Math.abs(o.rotation.x) > 2.2) sane = false; }
    if (a.rig.at.eye1 && a.rig.at.eye1.scale.y < 0.5) shut = true;
  }
  ok(sane, `${type}: every pose is a real pose`);
  if (a.rig.at.eye1) ok(shut, `${type}: it blinks`);
  ok(b.rig.at.hips.position.y === rest, `${type}: moving one leaves the other alone`);
}
// close in, a bird tucks its wings back; far off it spreads them; before a heavy blow it opens them again
{
  const wide = (near, wind = 0) => { const e = createEnemy('condor'); for (let i = 0; i < 90; i++) tickCreature(e, { speed: 0.2, phase: i * 0.05, near, wind }, 1 / 60); e.group.updateMatrixWorld(true); const v = e.body.position.clone(); let m = 0; for (let i = 0; i < e.body.geometry.attributes.position.count; i += 5) m = Math.max(m, Math.abs(e.body.getVertexPosition(i, v).x)); return m; };
  const far = wide(0), close = wide(1), rearing = wide(1, 1);
  ok(close < far * 0.72, `condor: narrower close in (${far.toFixed(2)} to ${close.toFixed(2)} each side)`);
  ok(rearing > close * 1.1, `condor: opens up again before a heavy blow (${rearing.toFixed(2)})`);
}
// a big creature fades while it covers your squirrel (ghost.js); a small one never does
const THREE = await import('three'), ghost = await import('../public/js/ghost.js'), { creatureGhost } = await import('../public/js/actors.js');
const bulk = (t) => createEnemy(t).body.geometry.userData.bulk;
for (const t of ['condor', 'stormcrown', 'ratking', 'toadking']) ok(bulk(t) > 0.5, `${t}: big enough to hide you (${bulk(t).toFixed(2)})`);
for (const t of ['fieldmouse', 'rat', 'dungbeetle']) ok(bulk(t) === 0, `${t}: never fades (${bulk(t).toFixed(2)})`);
{
  ghost.init(new THREE.Scene(), creatureGhost, createEnemy('fieldmouse').body);
  const feet = new THREE.Vector3(10, 2, 10), lens = new THREE.Vector3(10, 9, 20), sat = (t, x, y, z) => { const entity = createEnemy(t); entity.group.position.set(x, y, z); entity.group.updateMatrixWorld(true); entity.body.skeleton.update(); return { entity, data: {} }; };
  const run = (list, s) => { for (let i = 0; i < s * 60; i++) ghost.tick(list, feet, lens, 1 / 60); };
  const over = sat('ratking', 10, 2, 11.6), behind = sat('ratking', 10, 2, 7), beside = sat('ratking', 14.5, 2, 11), mouse = sat('fieldmouse', 10, 2, 10.9), all = [over, behind, beside, mouse], own = over.entity.body.material;
  run(all, 0.6);
  ok(over.entity.body.material !== own && Math.abs(over.entity.body.material.opacity - ghost.GHOST.solid) < 0.01, 'a boss standing over you fades');
  ok([behind, beside, mouse].every((e) => e.entity.body.material === own), 'one behind you, one beside you and a mouse in front all stay solid');
  over.entity.group.position.z = 4; over.entity.group.updateMatrixWorld(true); run(all, 1);
  ok(over.entity.body.material === own && ghost.spare() === ghost.GHOST.most, 'it is solid again once it has moved off, and gives its glass back');
  ok(over.entity.body.parent.children.filter((c) => c.isSkinnedMesh).length === 1 && over.entity.body.renderOrder === 0, 'with nothing left behind on it');
  const crowd = Array.from({ length: 9 }, () => sat('ratking', 10, 2, 11.6)); run(crowd, 0.6);
  ok(ghost.spare() === 0 && crowd.filter((e) => e.entity.body.material !== own).length === ghost.GHOST.most, 'a crowd of them shares a fixed handful, and never breaks');
  const e = crowd.find((c) => c.entity.ghost?.mat).entity, veil = e.body.parent.children.find((c) => c.isSkinnedMesh && c !== e.body);
  ok(veil && !veil.material.colorWrite && veil.renderOrder < e.body.renderOrder && veil.skeleton === e.body.skeleton, 'each lays its depth down first, so a heap paints as one pane');
  run([], 0.1);
  ok(ghost.spare() === ghost.GHOST.most, 'one that is gone from the world gives its glass back at once');
  const strike = await import('../public/js/strike.js'), hit = sat('ratking', 10, 2, 11.6), coat = hit.entity.body.material;
  strike.setFlash(hit, true); run([hit], 0.1); strike.setFlash(hit, false); run([hit], 0.5);
  ok(hit.entity.body.material.transparent, 'struck as it steps over you: it fades once the white is off');
  hit.entity.group.position.z = 4; hit.entity.group.updateMatrixWorld(true); run([hit], 1);
  ok(hit.entity.body.material === coat, 'and comes back in its own coat, not a white one');
}
console.log(`${fail ? 'FAILED' : '✓ creatures'}: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
