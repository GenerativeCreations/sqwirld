import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { register } from 'node:module';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-holdup-'));
register('./_threehook.mjs', import.meta.url);
const D = await import('../shared/dungeon.js'), { carriedOut } = await import('../public/js/climbmove.js'), { TERRACES } = await import('../shared/terraces.js');
for (const f of fs.readdirSync('shared/levels')) if (f.endsWith('.json') && f !== 'index.json') D.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(`shared/levels/${f}`, 'utf8')));
let failed = 0, passed = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ FAIL: ') + m); if (c) passed++; else failed++; };
const T = D.TILE, basis = { f: { x: 0, z: -1 }, r: { x: 1, z: 0 } };
let outs = 0, asks = 0; const bad = [], twice = [], stuck = [], own = [];
for (const id of Object.keys(TERRACES)) {
  const d = D.generateZone(id, 810502026), tips = new Set(d.pois.terraces.map((t) => t.tip.join()));
  for (const t of d.pois.canopyTrees.filter((q) => q.seat && q.ups)) for (const l of t.limbs.filter((q) => q[5] === t.seat)) {
    const [lx, ly, dx, dz, n, h] = l, up = tips.has([lx + dx * (n - 1), ly + dz * (n - 1)].join()), where = `${id} ${t.id} ${lx},${ly}`;
    const me = { x: (lx + 0.5) * T, z: (ly + 0.5) * T, y: h, rot: 0, climbing: true, climbPull: {} };
    carriedOut(me, 0, 1, d, id, basis, 9000); carriedOut(me, 0, 1, d, id, basis, 9050);   // the pull-up, up held
    me.climbing = false; me.climbPull = null;
    let first = carriedOut(me, 0, 1, d, id, basis, 9100), rounds = 0, now = 9100;
    if (up) { outs++; if (typeof first !== 'object' || !first || first.x * dx + first.z * dz < 0.9) bad.push(where + ' ' + JSON.stringify(first)); }
    else if (first === 'round') {
      asks++; me.rounds = 0;
      for (; now < 13000; now += 16) { first = carriedOut(me, 0, 1, d, id, basis, now); if (first === 'round') rounds++; if (first && typeof first === 'object') break; }
      if (typeof first !== 'object' || first.x * dx + first.z * dz < 0.9) stuck.push(where);
      // it went round, and this branch leads nowhere either: out along it, not round again
      Object.assign(me, { climbing: true, climbPull: {}, rounds: 1 }); carriedOut(me, 0, 1, d, id, basis, now + 20); me.climbing = false; me.climbPull = null;
      if (carriedOut(me, 0, 1, d, id, basis, now + 40) === 'round') twice.push(where);
    }
    if (carriedOut(me, 1, 0, d, id, basis, now + 60) !== null) own.push(where);
  }
}
ok(outs > 30 && !bad.length, `up on a branch that leads to a terrace, the held push goes out along it (${outs})${bad.length ? ' :: ' + bad.slice(0, 3).join('; ') : ''}`);
ok(asks > 10 && !stuck.length, `on one that does not, it asks to go round to the one that does, and unanswered walks out (${asks})${stuck.length ? ' :: ' + stuck.slice(0, 3).join('; ') : ''}`);
ok(!twice.length, `never round a second time on one push${twice.length ? ' :: ' + twice.slice(0, 3).join('; ') : ''}`);
ok(!own.length, `a new push is the player's own${own.length ? ' :: ' + own.slice(0, 3).join('; ') : ''}`);

const { S } = await import('../server/state.js'), { buildZones } = await import('../server/zones.js'), game = await import('../server/game.js');
buildZones();
const zone = S.zones.get('meadow'), d = zone.dungeon, heaps = d.pois.leafPiles;
const fall = (x, z, from) => {
  const p = { id: 990001, name: 'Leaper', char: { visited: ['meadow'], look: {}, equip: {}, inv: [], quests: { active: {}, done: [] }, level: 1, zone: 'meadow' }, x, z, elev: 0, hp: 100, maxHp: 100, stamina: 100, buffs: [], effects: [], zone: 'meadow', dead: false };
  game.billFall(p, from); return 100 - p.hp;
};
let soft = 0, hard = 0; for (const h of heaps) { if (fall((h.tx + 0.5) * T + 1, (h.ty + 0.5) * T, 7) === 0) soft++; if (fall((h.tx + 0.5) * T + 12, (h.ty + 0.5) * T, 7) > 0 || heaps.some((o) => o !== h && Math.hypot(o.tx - h.tx - 6, o.ty - h.ty) < 3)) hard++; }
ok(heaps.length > 2 && soft === heaps.length, `a fall of 7 into any of the meadow's ${heaps.length} heaps of leaves costs nothing (${soft})`);
ok(hard === heaps.length, `the same fall six steps away still costs health (${hard})`);
console.log(`\n${failed ? '✗' : '✓'} ${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
