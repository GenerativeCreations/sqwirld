import fs from 'node:fs';
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const D = await import('../shared/dungeon.js');
const C = await import('../shared/climbpath.js');
for (const f of fs.readdirSync('shared/levels')) if (f.endsWith('.json') && f !== 'index.json') D.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(`shared/levels/${f}`, 'utf8')));
let failed = 0, passed = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ FAIL: ') + m); if (c) passed++; else failed++; };
let trees = 0, tried = 0, none = [], near = [], wood = [], lost = [], slow = 0, ground = 0, astray = [], led = 0;
for (const id of Object.keys(D.ZONE_DEFS)) {
  if (id === 'drey') continue;                         // (its trees carry decks and ways, not pairs of branches)
  const d = D.generateZone(id, 810502026);
  for (const t of d.pois.canopyTrees || []) {
    if (!t.limbs || !t.seat || !D.climbColumnAt(d, t.tx, t.ty)) continue;
    const trunk = C.climbTrunkAt(d, t.tx, t.ty, id), top = t.limbs.filter((l) => l[5] === t.seat);
    if (top.length < 2) continue;
    trees++;
    for (const l of top) {
      const c = D.tileToWorld(l[0], l[1]), fx = -l[2], fz = -l[3], where = `${id} ${t.id} from ${l[0]},${l[1]}`;
      tried++;
      const r = C.climbRoundTo(d, trunk, c.x + fx * 0.5, c.z + fz * 0.5, l[5], fx, fz);
      if (!r) { none.push(where); continue; }
      // a branch that leads up to a terrace wins, whichever way you push; else the far side
      const upTo = (o) => (d.pois.terraces || []).some((q) => q.tip[0] === o[0] + o[2] * (o[4] - 1) && q.tip[1] === o[1] + o[3] * (o[4] - 1));
      if (top.some((o) => o !== l && upTo(o))) { led++; if (!C.limbAt(d, r.to.x, r.to.z, r.to.elev)?.up) astray.push(where + ' to ' + JSON.stringify(D.worldToTile(r.to.x, r.to.z)) + ' of ' + JSON.stringify(top.map((o) => [o[0], o[1], o[2], o[3], upTo(o)]))); }
      else if (top.some((o) => o[2] === fx && o[3] === fz)) { const m = D.tileToWorld(t.tx, t.ty); if ((r.to.x - m.x) * fx + (r.to.z - m.z) * fz < 1) near.push(where); }
      let s = { ...r.start, from: r.start.elev }, got = null, T = 0;
      for (; T < 6 && !got; T += 0.1) { const n = C.climbAdvance(d, trunk, s, r.side, 0.1, 3.2, C.ROUND_SPEED); got = n.onto; if (!got && C.climbInBranch(d, trunk, n.x, n.z, n.elev)) wood.push(where); s = { ...s, ...n }; }
      if (!got || Math.hypot(got.x - r.to.x, got.z - r.to.z) > 1.2) lost.push(where);
      slow = Math.max(slow, T + C.climbPullPath({ x: c.x, z: c.z, elev: l[5] }, r.start, true).T + 0.6);
      if (C.climbRoundTo(d, trunk, c.x + fx * 0.5, c.z + fz * 0.5, 0, fx, fz) || C.climbRoundTo(d, trunk, c.x - fx * 9, c.z - fz * 9, l[5], fx, fz)) ground++;
    }
  }
}
ok(trees >= 20 && !none.length, `every top branch has a way round to another (${tried} branches on ${trees} trees)${none.length ? ' :: ' + none.length + ' do not: ' + none.slice(0, 4).join('; ') : ''}`);
ok(!near.length, `pushing across the trunk goes to the far side when there is a branch there${near.length ? ' :: ' + near.slice(0, 4).join('; ') : ''}`);
ok(led > 20 && !astray.length, `where a branch leads up to high land, the way round goes to it (${led})${astray.length ? ' :: ' + astray.length + ' do not: ' + astray.slice(0, 4).join('; ') : ''}`);
ok(!wood.length, `never through the wood${wood.length ? ' :: ' + wood.length + ' ' + wood.slice(0, 3).join('; ') : ''}`);
ok(!lost.length, `the server's own steps arrive where it said${lost.length ? ' :: ' + lost.length + ' ' + lost.slice(0, 4).join('; ') : ''}`);
ok(slow < 2.5, `the slowest takes ${slow.toFixed(2)} s from branch to branch`);
ok(!ground, `nothing to ask for from the ground or out along the branch${ground ? ' :: ' + ground : ''}`);
console.log(`\n${failed ? '✗' : '✓'} ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
