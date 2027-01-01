import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const THREE = await import('../public/vendor/three/three.module.js');
const A = await import('../public/js/actors.js');
const { ENEMY_TYPES } = await import('../server/enemies.js');
const { BOSS_SIZE, bossPad } = await import('../shared/bosssize.js');
let failed = 0;
const ok = (v, m) => { console.log(`  ${v ? '✓' : '✗ FAIL:'} ${m}`); if (!v) failed++; };

const span = (group, only = () => true) => {
  const b = new THREE.Box3(), v = new THREE.Vector3();
  group.updateMatrixWorld(true);
  group.traverse((o) => { if (!o.isMesh || !o.visible || !only(o)) return; const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i++) { o.getVertexPosition ? o.getVertexPosition(i, v) : v.fromBufferAttribute(p, i); b.expandByPoint(v.applyMatrix4(o.matrixWorld)); } });
  return b.getSize(new THREE.Vector3());
};
const vol = (s) => Math.cbrt(s.x * s.y * s.z);
const sq = A.createSquirrel({});
// a sqwirl's own size: its head, body, legs and tail as it stands. The glide membrane is folded away in the trunk's mesh, so the trunk is left out: the rest is wider and taller than it anyway.
const own = span(sq.group, (o) => !o.userData.isTrunk), S = vol(own);
console.log(`\nBOSS SIZE: a sqwirl is ${own.x.toFixed(2)} wide, ${own.y.toFixed(2)} tall, ${own.z.toFixed(2)} long (size ${S.toFixed(2)})`);
ok(own.y > 1.4 && own.y < 2.2 && S > 1 && S < 2, 'the sqwirl it is judged against is measured standing');

const rows = [];
for (const [type, def] of Object.entries(ENEMY_TYPES)) {
  if (!def.boss) continue;
  const e = A.createEnemy(type), s = span(e.group), size = vol(s) / S;
  rows.push({ type, lv: def.lv, size, tall: s.y / own.y, long: Math.max(s.x, s.z), s });
  ok(size >= 2 && BOSS_SIZE[type], `${def.name} (level ${def.lv}): ${size.toFixed(1)} times a sqwirl's size (${s.x.toFixed(1)} x ${s.y.toFixed(1)} x ${s.z.toFixed(1)})`);
  if (!e.flying) ok(s.y / own.y >= 1.9, `…and stands ${(s.y / own.y).toFixed(1)} sqwirls tall`);
  ok(def.attackRange <= 2.8 + bossPad(type) + 1e-9, `…and whoever it can bite can hit it back (its reach ${def.attackRange}, a swing's ${(2.8 + bossPad(type)).toFixed(1)})`);
}
rows.sort((a, b) => a.lv - b.lv);
const mean = (l) => l.reduce((n, r) => n + r.size, 0) / l.length, third = Math.floor(rows.length / 3);
const [low, mid, high] = [rows.slice(0, third), rows.slice(third, -third), rows.slice(-third)].map(mean);
ok(low < mid && mid < high, `the stronger the bigger: the first third averages ${low.toFixed(1)} sqwirls, the middle ${mid.toFixed(1)}, the last ${high.toFixed(1)}`);
ok(rows.every((r) => r.long < 18), `and none is too wide for the ground it fights on (the widest is ${Math.max(...rows.map((r) => r.long)).toFixed(1)} u)`);
console.log(failed ? `\nBOSS SIZE FAIL (${failed})` : '\nBOSS SIZE PASS');
process.exit(failed ? 1 : 0);
