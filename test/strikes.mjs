// STRIKES (public/js/strike.js): the drawn half of a blow. It may never move an enemy for good, leave one
// painted white, or lose a family of weapon; and the game must feed it from every place a blow is told.
import fs from 'node:fs';
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const THREE = await import('../public/vendor/three/three.module.js');
const K = await import('../public/js/strike.js');
const { FAMILY } = await import('../public/js/weaponpose.js');
let bad = 0; const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗ FAIL:'} ${m}`); if (!c) bad++; };

const scene = new THREE.Scene(); K.init(scene);
const enemy = (boss) => { const group = new THREE.Group(), skin = new THREE.MeshLambertMaterial(), m = new THREE.Mesh(new THREE.BoxGeometry(), skin); group.add(m); scene.add(group); return { data: { boss }, entity: { group }, m, skin }; };
{
  const en = enemy(false), g = en.entity.group; g.position.set(3, 1, -2); g.rotation.set(0, 0.7, 0);
  K.struck(en, 1, 0, true); K.lunge(en, 0, 1);
  let far = 0, white = 0;
  for (let i = 0; i < 90; i++) { K.settle(en); K.shove(en, 1 / 60); far = Math.max(far, Math.hypot(g.position.x - 3, g.position.z + 2)); if (en.m.material !== en.skin) white++; }
  K.settle(en);
  ok(far > 0.25 && far < 1.4, `a struck enemy is seen to move (${far.toFixed(2)} u)`);
  ok(Math.hypot(g.position.x - 3, g.position.y - 1, g.position.z + 2) < 1e-6 && Math.abs(g.rotation.x) < 1e-6, 'and ends exactly where the server has it');
  ok(white >= 3 && white <= 8 && en.m.material === en.skin, `it flashes white for ${white} frames and gets its own skin back`);
}
{
  const en = enemy(false); K.struck(en, 1, 0, false); K.shove(en, 1 / 60); K.endFlash(en);
  ok(en.m.material === en.skin && !en._hit, 'one beaten in mid-flash comes back in its own skin');
}
{
  const reach = (boss) => { const en = enemy(boss); K.struck(en, 1, 0, false); let far = 0; for (let i = 0; i < 30; i++) { K.settle(en); K.shove(en, 1 / 60); far = Math.max(far, en.entity.group.position.x); } return far; };
  ok(reach(true) < reach(false) * 0.5, 'a boss barely rocks');
}
{
  const v = new THREE.Vector3(); K.dyingScale(1, v); ok(Math.abs(v.y - 1) < 1e-6, 'the pop starts at full size');
  K.dyingScale(0, v); ok(v.y < 0.01 && v.y > 0, 'and ends at nothing, never inside out');
}
for (const f of new Set(Object.values(FAMILY))) if (!['bow', 'sling', 'launcher'].includes(f)) ok(!!K.SWIPE[f], `${f}: has its own swipe`);
{
  const n0 = scene.children.length; for (let i = 0; i < 60; i++) { K.land(0, 0, 0, { crit: i % 2 === 0 }); K.pop(0, 0, 0); K.bitten(0, 0, 0); }
  const inst = scene.children.filter((c) => c.isInstancedMesh); K.tick(1 / 60);
  ok(scene.children.length - n0 <= K.STRIKE.stars + 2, `a riot of 180 blows adds at most ${K.STRIKE.stars + 2} meshes`);
  ok(inst.every((c) => c.count <= c.instanceMatrix.count), 'and never overruns its pools');
  for (let i = 0; i < 120; i++) K.tick(1 / 60); ok(inst.every((c) => c.count === 0), 'and it all clears away');
}
{
  let at = -1, n = 0; K.later(0.1, () => { at = n; }); for (; n < 30; n++) K.tick(1 / 60);
  ok(at >= 4 && at <= 7, `a blow waits for its weapon, on the game clock (${at} frames for 0.1 s)`);
  let now = false; K.later(0, () => { now = true; }); ok(now, 'and one with nothing to wait for is drawn at once');
  let lost = false; K.later(0.1, () => { lost = true; }); K.clear(); for (let i = 0; i < 20; i++) K.tick(1 / 60); ok(!lost, 'a change of zone drops what was waiting');
}
{
  const net = fs.readFileSync(new URL('../public/js/net.js', import.meta.url), 'utf8'), main = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  for (const s of ['strike.struck(', 'strike.land(', 'strike.lunge(', 'strike.bitten(', 'strike.pop(']) ok(net.includes(s), `net.js calls ${s})`);
  ok(/strike\.settle\(en\)[\s\S]*strike\.shove\(en, dt\)/.test(main), "the shove comes off before the enemy's own motion and goes on after it");
}
console.log(bad ? `STRIKES FAIL (${bad})` : 'STRIKES PASS'); process.exit(bad ? 1 : 0);
