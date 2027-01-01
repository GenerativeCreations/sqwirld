import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { loadAudit, registerCommittedLevels, SEED } from '../scripts/tree-collision-audit.mjs';
import { auditZone } from '../scripts/solid-audit.mjs';
import { cutOff } from '../scripts/level-solids.mjs';
import { propTable } from '../scripts/prop-solids.mjs';
import { PROP_SOLIDS } from '../shared/propsolids.js';
import { propBoxes, solidAt } from '../shared/solids.js';
import { wayHeight, waysOf } from '../shared/treepath.js';
import { simulateLaunch } from '../shared/honestmoves.js';
const T = 2, ALLOW = { rotheart: 34, elderwood4: 14, sunlessroot: 6, summithold: 6, drey: 36 }, REST = 3, EDGE = 30, LIPS = { drey: 60 };
export function slopes(d, how) {
  const k = waysOf(d), out = { jumps: 0, inside: [], under: [] }; if (!k) return out;
  for (const { way, line } of k.lines) {
    if (way.k === 'deck') continue;
    const L = line.map((q) => ({ x: (q.x + 0.5) * T, z: (q.y + 0.5) * T, h: q.h, w: q.w * T }));
    for (const P of [L, [...L].reverse()]) for (let i = 0; i + 1 < P.length; i += 2) {
      const a = P[i]; let j = i + 1; while (j + 1 < P.length && Math.hypot(P[j].x - a.x, P[j].z - a.z) < 5) j++;
      const b = P[j], len = Math.hypot(b.x - a.x, b.z - a.z); if (len < 2 || b.h - a.h < 0.3) continue;
      const near = (x, z) => { let m = null; for (let s = Math.max(0, i - 2); s + 1 < P.length && s < j + 8; s++) { const p = P[s], q = P[s + 1], dx = q.x - p.x, dz = q.z - p.z, t = Math.max(0, Math.min(1, ((x - p.x) * dx + (z - p.z) * dz) / (dx * dx + dz * dz || 1))), far = Math.hypot(p.x + dx * t - x, p.z + dz * t - z); if (!m || far < m.far) m = { far, h: p.h + (q.h - p.h) * t, w: p.w }; } return m; };
      for (const o of [{ charge: 0, leap: false }, { charge: 1, leap: false }, { charge: 0, leap: true }, { charge: 1, leap: true }, { charge: 0, leap: false, glide: true }]) {
        const start = how.stand(d, a.x, a.z, a.h); if (start === null || Math.abs(start - a.h) > 0.8) continue;
        const r = simulateLaunch(d, a.x, a.z, start, (b.x - a.x) / len, (b.z - a.z) / len, o, { glide: !!o.glide }); out.jumps++;
        const bad = r.path.find((p) => { const m = near(p.x, p.z); return m.far < m.w - 0.3 && p.foot < m.h - 0.55 && p.foot > m.h - 1.4; });
        if (bad) out.inside.push([+(a.x / T).toFixed(1), +(a.z / T).toFixed(1), JSON.stringify(o), +bad.foot.toFixed(2)]);
        if (r.land) { const m = near(r.land.x, r.land.z); if (m.far < m.w - 0.3 && r.land.y < m.h - 0.9) out.under.push([+(a.x / T).toFixed(1), +(a.z / T).toFixed(1), JSON.stringify(o), r.land.y]); }
      }
    }
  }
  return out;
}
export async function level(zone) {
  const env = await loadAudit(), { dg } = env; registerCommittedLevels(dg); console.warn = () => {};
  const d = dg.generateZone(zone, SEED), feet = (g) => (x, z, h) => wayHeight(g, x, z, h) ?? h, r = auditZone({ ...env, scatter: env.scatterOf }, d, zone, feet(d));
  const cut = cutOff(dg, d).groups.map((g) => `${g.length} at ${g[0]}`), s = slopes(d, { stand: (g, x, z, h) => dg.resolveHeight(g, x, z, h) });
  let bare = null; if (zone === 'meadow') { const e = dg.generateZone(zone, SEED); for (const k of ['__solids', '__built']) Object.defineProperty(e, k, { value: null }); bare = auditZone({ ...env, scatter: env.scatterOf }, e, zone, feet(e)).bad.length; }
  return { zone, spots: r.spots, bad: r.bad.filter((b) => b.deep).length, edge: r.bad.filter((b) => !b.deep).length, first: r.bad.filter((b) => b.deep).slice(0, 3).map((b) => `${b.name} ${b.tx},${b.ty}`), cut, s, bare };
}
if (!isMainThread && workerData?.solidprops) parentPort.postMessage(await level(workerData.solidprops));
else {
  let failed = 0, passed = 0; const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗ FAIL:'} ${m}`); if (c) passed++; else failed++; };
  const env = await loadAudit(), { dg } = env; registerCommittedLevels(dg);
  console.log('A. the boxes'); ok(JSON.stringify(await propTable()) === JSON.stringify(PROP_SOLIDS), 'shared/propsolids.js is what scripts/prop-solids.mjs makes of the props as drawn');
  console.log('B, C, E. every level'); const zones = Object.keys(dg.ZONE_DEFS), res = [], q = [...zones];
  await Promise.all(Array.from({ length: 6 }, async () => { while (q.length) { const z = q.shift(); await new Promise((done, no) => { const w = new Worker(new URL(import.meta.url), { workerData: { solidprops: z }, stderr: true }); w.on('message', (r) => res.push(r)); w.on('error', no); w.on('exit', done); }); } }));
  ok(res.length === zones.length, `all ${zones.length} levels were looked at`);
  let jumps = 0; const inside = [], under = [];
  for (const r of res.sort((a, b) => a.zone.localeCompare(b.zone))) {
    ok(r.bad <= (ALLOW[r.zone] ?? REST), `${r.zone}: ${r.bad} of ${r.spots} spots are inside something${r.bad ? ` (${r.first.join('; ')})` : ''}`);
    ok(r.edge <= (LIPS[r.zone] ?? EDGE), `${r.zone}: ${r.edge} more only just, 0.2 from the open`);
    ok(!r.cut.length, `${r.zone}: the solids close no way${r.cut.length ? `: ${r.cut.join('; ')}` : ''}`);
    jumps += r.s.jumps; if (r.s.jumps) { inside.push(...r.s.inside.map((q) => [r.zone, ...q])); under.push(...r.s.under.map((q) => [r.zone, ...q])); }
  }
  ok(jumps > 500, `${jumps} jumps up sloping limbs were tried`);
  // (before this rule: 511 and 83. What is left is at corners where a limb's floor squares leave a notch the wood fills.)
  ok(inside.length <= 24, `${inside.length} of them pass inside the wood ${JSON.stringify(inside.slice(0, 4))}`); ok(under.length <= 6, `${under.length} end up under the limb ${JSON.stringify(under.slice(0, 4))}`);
  const m = res.find((r) => r.zone === 'meadow'); ok(m.bare > 300, `PROVEN-FAIL: with the boxes taken away the meadow has ${m.bare} such spots`);
  console.log('D. a log'); const d = dg.generateZone('meadow', SEED); let on = 0, through = 0, tried = 0;
  for (const r of env.scatterOf(d).filter((p) => p.kind === 'logfall')) for (const b of propBoxes(r)) {
    const nx = b.w < b.d ? b.c : b.s, nz = b.w < b.d ? -b.s : b.c, half = Math.min(b.w, b.d), sx = b.x + nx * (half + 1.6), sz = b.z + nz * (half + 1.6);
    const h = dg.resolveHeight(d, sx, sz, 0); if (h === null || Math.abs(h - b.h) > 0.1 || !dg.bodyFits(d, sx, sz, h) || dg.layersAt(d, Math.floor(b.x / T), Math.floor(b.z / T)).length !== 1) continue; tried++;
    if (b.top - b.h > 0.75) { let x = sx, z = sz; for (let i = 0; i < 80; i++) if (dg.canMoveTo(d, x, z, x - nx * 0.05, z - nz * 0.05, 0.45, h, false)) { x -= nx * 0.05; z -= nz * 0.05; } if (Math.hypot(x - b.x, z - b.z) < half * 0.5) through++; }
    if (b.top - b.h > 1.7) { on++; continue; }
    const j = simulateLaunch(d, sx, sz, h, -nx, -nz, { charge: 1, leap: false }, {}); if (j.path.some((p) => p.foot >= b.top - 0.01) && !solidAt(d, j.land.x, j.land.z, j.land.y)) on++;
  }
  ok(tried > 3 && through === 0, `${tried} logs run at in the meadow: ${through} run through`); ok(on === tried, `${on} of ${tried} can be hopped onto or over`);
  const { canEnemyReach } = await import('../server/reach.js'); let safe = 0, stood = 0;
  for (const r of env.scatterOf(d)) for (const b of propBoxes(r)) if (b.stand && b.top - b.h > 0.75 && dg.groundBelow(d, b.x, b.z, b.top + 0.01) === b.top) { stood++; if (!canEnemyReach(d, { x: b.x + 3.5, z: b.z }, { x: b.x, z: b.z, elev: b.top }) && dg.resolveHeight(d, b.x + 3.5, b.z, b.h) === b.h) safe++; }
  ok(stood > 10 && safe === 0, `standing on any of ${stood} logs and stones, an enemy beside it can still reach you (${safe} are safe)`);
  const { buildOneZone } = await import('../server/zones.js'); const { floorUnder } = await import('../shared/solids.js'); let put = 0; const within = [];
  for (const z of Object.keys(dg.ZONE_DEFS)) { const zone = buildOneZone(z, SEED); for (const o of [...zone.enemies, ...zone.nodes.filter((n) => !n.home), ...zone.chests, ...zone.acorns]) { put++; const h = floorUnder(zone.dungeon, o.x, o.z, dg.heightAtWorld(zone.dungeon, o.x, o.z) ?? 0); if (solidAt(zone.dungeon, o.x, o.z, h, 0.38)) within.push(`${z} ${o.type || 'pickup'} ${(o.x / 2).toFixed(1)},${(o.z / 2).toFixed(1)}`); } }
  ok(put > 800 && !within.length, `none of ${put} enemies, berries, acorns and chests starts inside a solid (${within.slice(0, 6).join('; ') || 'none'})`);
  // Standing on a nest or a log out on a limb, the feet are drawn on top of it, not on the wood under it.
  { const { stairStep } = await import('../public/js/stairs.js'); let sat = 0; const low = [];
    for (const z of ['elderwood1', 'elderwood2', 'elderwood3', 'elderwood4', 'elderwood5', 'canopy', 'drey']) { const e = dg.generateZone(z, SEED);
      for (const r of env.scatterOf(e, z)) for (const b of propBoxes(r)) { if (!b.stand || dg.groundBelow(e, b.x, b.z, b.top + 0.01) !== b.top || wayHeight(e, b.x, b.z, b.top) === null) continue; sat++;
        const s = {}; for (let i = 0; i < 60; i++) stairStep(s, e, b.x, b.z, b.top, 1 / 60); if (s.y < b.top - 0.03) low.push(`${z} ${r.kind} ${(b.x / 2).toFixed(1)},${(b.z / 2).toFixed(1)} ${(b.top - s.y).toFixed(2)}`); } }
    ok(sat > 5 && !low.length, `on all ${sat} props that stand on a limb, the feet are drawn on top (${low.length} sunk: ${low.slice(0, 4).join('; ') || 'none'})`); }
  // A save from before the logs were solid: whoever sleeps in one wakes beside it, free to walk.
  process.env.DATA_DIR = (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'acorn-solid-'));
  const { S } = await import('../server/state.js'), { buildZones } = await import('../server/zones.js'), game = await import('../server/game.js'); buildZones(); let slept = 0, caught = 0;
  for (const z of ['meadow', 'oakheart', 'drey', 'roots', 'elderwood4']) { const zone = S.zones.get(z), dd = zone.dungeon;
    for (let x = 0.5; x < dd.W * T; x += 1.5) for (let y = 0.5; y < dd.H * T; y += 1.5) { const h = dg.heightAtWorld(dd, x, y); if (h === null || !solidAt(dd, x, y, floorUnder(dd, x, y, h))) continue; slept++;
      const p = { id: 900000 + slept, name: 'Sleeper', char: { visited: [z], look: {}, equip: {}, inv: [], quests: { active: {}, done: [] }, level: 1, zone: z }, x, z: y, elev: floorUnder(dd, x, y, h), zone: undefined, buffs: [], totals: {} };
      game.placeInZone(p, z, x, y); zone.players.delete(p.id); if (solidAt(dd, p.x, p.z, p.elev)) caught++; } }
  ok(slept > 100 && caught === 0, `${slept} sleepers inside something wake beside it (${caught} still inside)`);
  console.log(failed ? `SOLIDPROPS FAIL (${failed})` : `solid things are solid: all ${passed} green`); process.exit(failed ? 1 : 0);
}
