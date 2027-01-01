// A CLEAR VIEW IN A FIGHT: attackers spread round you instead of standing in one another, none of them
// steps out of its own reach to do it, and the camera knows where the rocks round a zone's rim are.
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const THREE = await import('../public/vendor/three/three.module.js');
const { ENEMY_TYPES, makeEnemy, elbowRoom, landOn } = await import('../server/enemies.js');
const { Rim } = await import('../public/js/sightline.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m); } };

const N = 24, dungeon = { W: N, H: N, tiles: new Uint8Array(N * N).fill(1), heights: new Float32Array(N * N), bridges: new Float32Array(N * N).fill(-1), spawn: { tx: 2, ty: 2 }, exits: [], pois: {}, rooms: [] };
const target = { x: 24, z: 24 };
const gapOf = (es) => { let g = Infinity; for (const a of es) for (const b of es) if (a !== b) g = Math.min(g, Math.hypot(a.x - b.x, a.z - b.z)); return g; };
for (const [type, n, least] of [['rat', 4, 1], ['fieldmouse', 5, 0.8], ['hornet', 4, 1], ['stonewing', 3, 1.7]]) {
  const es = Array.from({ length: n }, (_, i) => makeEnemy(type, target.x + 1.2 + i * 0.05, target.z + i * 0.05, 'meadow', 1));
  const zone = { dungeon, enemies: es }, before = gapOf(es), reach = ENEMY_TYPES[type].attackRange;
  let out = 0;
  for (let k = 0; k < 120; k++) for (const e of es) { const d = Math.hypot(e.x - target.x, e.z - target.z); elbowRoom(zone, e, target, d, 0.05); out = Math.max(out, Math.hypot(e.x - target.x, e.z - target.z)); }
  ok(gapOf(es) > least && gapOf(es) > before * 3, `${type}: ${n} of them spread out (closest pair ${before.toFixed(2)} -> ${gapOf(es).toFixed(2)})`);
  ok(out <= reach + 0.05, `${type}: and none leaves its own reach (${out.toFixed(2)} of ${reach})`);
}
{ // a lone attacker that is not too close is left exactly where it is
  const e = makeEnemy('rat', target.x + 1.5, target.z, 'meadow', 1), x = e.x, z = e.z;
  elbowRoom({ dungeon, enemies: [e] }, e, target, 1.5, 0.05); ok(e.x === x && e.z === z, 'a lone attacker stands still');
}
{ // a boss on top of you gives ground, and does not circle
  const e = makeEnemy('flintmaw', target.x + 0.8, target.z, 'shadegate', 1), zone = { dungeon, enemies: [e, makeEnemy('stonewing', target.x + 1, target.z + 0.3, 'shadegate', 1)] };
  for (let k = 0; k < 80; k++) elbowRoom(zone, e, target, Math.hypot(e.x - target.x, e.z - target.z), 0.05);
  const d = Math.hypot(e.x - target.x, e.z - target.z);
  ok(d > 1.8 && d < ENEMY_TYPES.flintmaw.attackRange, `a boss stands off, still in reach (${d.toFixed(2)})`); ok(Math.abs(e.z - target.z) < 0.01, 'and holds its side');
}
{ // a boss that dives comes down with its front on the mark, from its own side, and never exactly on top of you
  const e = makeEnemy('flintmaw', target.x + 7, target.z, 'shadegate', 1), zone = { dungeon, enemies: [e] };
  landOn(zone, e, target.x, target.z); const d = e.x - target.x;
  ok(d > 1.8 && d < ENEMY_TYPES.flintmaw.attackRange && Math.abs(e.z - target.z) < 0.01, `a dive lands in front of you (${d.toFixed(2)})`);
  e.x = target.x; e.z = target.z; for (let k = 0; k < 80; k++) elbowRoom(zone, e, target, Math.hypot(e.x - target.x, e.z - target.z), 0.05);
  ok(Math.hypot(e.x - target.x, e.z - target.z) > 1.8, 'and one dead on top of you steps off');
}
{ // the rim: a wall past the map's edge is met where it stands, and only there
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 6, 20).translate(-5, 3, 10));
  const rim = new Rim(mesh, 10, 10), hit = rim.reach(4, 1, 10, -1, 0, 0, 16);
  ok(Math.abs(hit - 8) < 0.05, `a rock outside the map stops the lens at its face (${hit.toFixed(2)})`);
  ok(rim.reach(4, 1, 10, 1, 0, 0, 16) === 16, 'the open side is open');
  const up = 1.1; ok(rim.reach(4, 1, 10, -Math.cos(up), Math.sin(up), 0, 16) === 16, 'a high enough lens looks over it');
}
{ // a wall near the lens lies down; a rock filed as "never ducks" (foot -1e4) keeps its place, for the lens as in the picture
  const { NO_DUCK } = await import('../public/js/sightline.js'), { readFileSync } = await import('node:fs');
  const duck = { duck: 0.14, duckFrom: 0.15, duckTo: 0.65, between: 0.7 };
  const wall = (foot, out = [-1, 0, 0, 0], eye = 1.5) => { const g = new THREE.BoxGeometry(2, 6, 20).translate(-5, 3, 10); g.setAttribute('aFoot', new THREE.Float32BufferAttribute(new Array(g.attributes.position.count).fill(foot), 1)); g.setAttribute('aOut', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position.count }, () => out).flat(), 4)); return new Rim(new THREE.Mesh(g), 10, 10, duck).reach(4, eye, 10, -1, 0, 0, 16); };
  ok(wall(0) === 16, 'a wall that ducks is looked over'); ok(Math.abs(wall(-1e4) - 8) < 0.05, `one that never ducks still stands (${wall(-1e4).toFixed(2)})`);
  ok(Math.abs(wall(0, [1, 0, 0, 0]) - 8) < 0.05, 'a wall on the far side of its own floor stands, however near the lens it is'); ok(wall(0, [1, 0, 1, 0], 3) === 16 && wall(0, [1, 0, 0, 0], 3) < 8.05, 'a wall between two rooms is low from both');
  const src = readFileSync(new URL('../public/js/world.js', import.meta.url), 'utf8');
  ok(NO_DUCK > -1e4 && src.includes('aFoot > ${NO_DUCK.toFixed(1)} && transformed.y > aFoot'), 'and the picture keeps the same rule');
}
{ // the lens rises slowly and does not nod at every rock that goes by
  const { createRise, askRise, moveRise, RISE } = await import('../public/js/camassist.js');
  const run = (askAt, secs) => { const st = createRise(); let turns = 0, dir = 0, fast = 0, last = 0, hi = 0; for (let i = 0; i < secs * 60; i++) { if (i % 6 === 0) askRise(st, askAt(i / 60), 0.1); const n = moveRise(st, 1 / 60); fast = Math.max(fast, Math.abs(n - last) * 60); if (Math.abs(n - last) > 1e-4) { const d = Math.sign(n - last); if (dir && d !== dir) turns++; dir = d; } last = n; hi = Math.max(hi, n); } return { turns, fast, hi, end: last }; };
  const rocks = run((t) => (t % 1 < 0.5 ? 0.5 : 0), 12); ok(rocks.turns === 0 && rocks.hi > 0.45, `rocks going by once a second: up once and stays (${rocks.turns} turns)`);
  ok(rocks.fast <= RISE.up + 1e-6, 'and never fast'); ok(run((t) => (t > 1 && t < 1.2 ? 0.5 : 0), 5).hi === 0, 'one thin thing going by moves nothing');
  const back = run((t) => (t < 2 ? 0.5 : 0), 14); ok(back.end === 0 && back.turns === 1, `and it comes all the way back down (${back.end.toFixed(3)})`);
}
{
  const { followHeight } = await import('../public/js/camassist.js');
  ok(followHeight(12, 1.4) === 12, 'a hop is watched from the ground');
  ok(followHeight(12, -9) === 3, 'a fall of nine is followed down nine');
  ok(followHeight(12, -9) === followHeight(3, 0), 'and landing moves nothing');
  const main = (await import('node:fs')).readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  ok(/_camTarget\.set\(store\.me\.x \+ footing\.dx, camassist\.followHeight\(store\.me\.y, store\.me\.jumpY\), store\.me\.z \+ footing\.dz\)/.test(main), 'the frame asks it');
}
console.log(`${fail ? 'FAILED' : '✓ crowd'}: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
