// A heavy blow you can see coming (public/js/omens.js): the mark lies on the ground, the right creature rears up behind it for
// as long as the server gave, and all of it is gone afterwards.
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const THREE = await import('../public/vendor/three/three.module.js');
const omens = await import('../public/js/omens.js');
const { drape, whose, begin, tick, rearing, facing, count, clear, init, RIM, RINGS } = omens;
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m); } };
const en = (type, x, z, boss = false, dead = false) => ({ data: { type, boss, dead }, targetX: x, targetZ: z, entity: { group: new THREE.Group() } });
{ // laid on a slope, and not down a cliff
  const a = new Float32Array((1 + RIM * RINGS) * 3), slope = (x) => x * 0.2; drape(a, 0, 0, 3, slope);
  let worst = 0; for (let i = 0; i < a.length; i += 3) worst = Math.max(worst, Math.abs(a[i + 1] - 0.07 - slope(a[i]))); ok(worst < 1e-5, 'the mark follows a slope');
  drape(a, 0, 0, 3, (x) => (x > 1 ? -9 : 0)); let low = 0; for (let i = 1; i < a.length; i += 3) low = Math.min(low, a[i]); ok(low > -1.4, 'and does not run down a cliff');
}
{ const rat = en('rat', 0, 1), cap = en('gravecap', 6, 0), king = en('ratking', 12, 0, true);
  ok(whose([rat, cap, king], 0, 0) === king, 'a boss in the fight owns the mark'); ok(whose([rat, cap], 0, 0) === cap, 'or else one that strikes this way');
  ok(whose([rat], 0, 0) === null, 'never a plain rat'); ok(whose([en('ratking', 1, 1, true, true)], 0, 0) === null, 'nor the dead'); ok(whose([en('ratking', 90, 0, true)], 0, 0) === null, 'nor one far away'); }
{ const scene = new THREE.Scene(), king = en('ratking', 5, 0, true), all = [king], me = { x: 0, z: 0 }; let shook = 0; const run = (s) => { for (let k = 0; k < s * 60; k++) tick(1 / 60, me, all, () => { shook++; }); };
  init(scene, () => 0); begin(0, 0, 3, 1500, all); const kids = scene.children.length; ok(count() === 1 && kids === 1, 'one mark is drawn');
  ok(rearing(king) === 0, 'it starts from rest'); run(0.8); const a = rearing(king); ok(a > 0.8, `half way it is reared up (${a.toFixed(2)})`); run(0.6); ok(rearing(king) > a, 'and still rising just before it lands');
  ok(Math.abs(facing(king, 5, 0) + Math.PI / 2) < 1e-6, 'it looks at its mark'); ok(shook === 0, 'nothing shakes before the blow');
  run(0.2); ok(rearing(king) === 0, 'it is down when the blow lands'); ok(king._lunge, 'and strikes'); ok(shook === 1, 'and you feel it once'); run(0.5); ok(count() === 1, 'the ground stays cracked a moment'); run(0.6); ok(count() === 0, 'then the mark is gone');
  begin(0, 0, 3, 1500, all); run(0.2); king.data.dead = true; run(0.1); ok(count() === 0 && !king._wind, 'beaten first, it never lands');
  king.data.dead = false; for (let i = 0; i < 30; i++) begin(i, 0, 2, 1500, all); ok(count() <= omens.MAX, 'a storm of marks is capped'); clear(); ok(count() === 0, 'a new zone starts clean'); }
console.log(`${fail ? '✗' : '✓'} omens: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
