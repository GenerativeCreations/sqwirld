import fs from 'node:fs';
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const D = await import('../shared/dungeon.js');
const CP = await import('../shared/climbpath.js');
const DL = await import('../shared/decklayers.js');
const world = await import('../public/js/world.js');
const levelsDir = new URL('../shared/levels/', import.meta.url);
for (const f of fs.readdirSync(levelsDir)) if (f.endsWith('.json') && f !== 'index.json') D.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(new URL(f, levelsDir), 'utf8')));
const IDS = [...Object.keys(D.ZONE_DEFS), 'climb:1', 'climb:12', 'climb:30'];
const VERBOSE = process.argv.includes('-v');

let passed = 0, failed = 0;
const check = (c, l) => { if (c) passed++; else { failed++; console.log(`  ✗ FAIL: ${l}`); } };
const DT = 0.05, SPEED = 3.2;

// how deep a body (feet at e, middle at x, z) is in the drawn wood: the worst of its height, 0 when clear
function inWood(segs, x, z, e) {
  let worst = 0;
  for (const s of segs) {
    const ex = s.x1 - s.x0, ez = s.z1 - s.z0, L2 = ex * ex + ez * ez;
    const t = L2 > 1e-9 ? Math.max(0, Math.min(1, ((x - s.x0) * ex + (z - s.z0) * ez) / L2)) : 0;
    const off = Math.hypot(x - s.x0 - ex * t, z - s.z0 - ez * t), ay = s.y0 + (s.y1 - s.y0) * t;
    if (off > s.r + 0.3) continue;
    for (const h of [0.25, 0.5, 0.75, 0.95]) worst = Math.max(worst, s.r + 0.25 - Math.hypot(off, e + h - ay));
  }
  return worst;
}
export function climb(d, zone, trunk, segs, x, z, e0) {
  const h = CP.climbHold(d, trunk, x, z, e0, null);
  let st = { x: h.x, z: h.z, rot: h.rot, elev: e0, tx: h.tx, ty: h.ty, from: e0 }, worst = 0, at = null, still = 0, longest = 0;
  const see = (x2, z2, e) => { const w = inWood(segs, x2, z2, e); if (w > worst) { worst = w; at = +e.toFixed(2); } };
  for (let k = 0; k < 900; k++) {
    see(st.x, st.z, st.elev);
    const r = CP.climbAdvance(d, trunk, st, 'up', DT, SPEED);
    let to = r.onto;
    if (!to && Math.hypot(r.x - st.x, r.z - st.z, r.elev - st.elev) < 1e-4) { to = CP.climbLipExit(d, trunk, st); if (!to) return { worst, at, end: 'stuck', st, k, longest }; }
    if (to) {
      const p = CP.climbPullPath({ x: st.x, z: st.z, elev: st.elev }, to);
      for (let t = 0; t <= p.T; t += 0.02) { const q = CP.climbPullAt(p, t); see(q.x, q.z, q.elev); }
      return { worst, at, end: to.kind || 'onto', to, st, k, longest };
    }
    still = r.elev > st.elev + 1e-4 ? 0 : still + DT; longest = Math.max(longest, still);
    st = { ...st, x: r.x, z: r.z, rot: r.rot, elev: r.elev, tx: r.tx, ty: r.ty };
  }
  return { worst, at, end: 'forever', st, longest };
}

console.log('every trunk with branches, climbed from its foot with up held');
let trunks = 0, climbs = 0, onto = 0;
for (const id of IDS) {
  const d = D.generateZone(id, 810502026), tiles = DL.allDeckLayers(d).filter((q) => q[3] === 255).map(([x, y, h]) => [x, y, h]);
  if (!tiles.length) continue;
  const segs = world.boughLayout(d, tiles).segs, seen = new Set();
  let zt = 0, zc = 0, bad = 0, stuck = 0, slow = 0, legacy = 0, w = { worst: 0 };
  for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
    if (seen.has(ty * d.W + tx) || !D.isClimbable(d, tx, ty)) continue;
    const trunk = CP.climbTrunkAt(d, tx, ty, id);
    for (const i of trunk.set) seen.add(i);
    const wood = CP.branchesOf(d, trunk);
    if (!wood.length) continue;
    zt++;
    const c = D.tileToWorld(trunk.cx, trunk.cy), near = segs.filter((s) => Math.hypot(s.x0 - c.x, s.z0 - c.z) < 16);
    for (let k = 0; k < 24; k++) {
      const a = k / 24 * Math.PI * 2 + 0.01, r = climb(d, id, trunk, near, c.x + Math.cos(a) * 20, c.z + Math.sin(a) * 20, trunk.ground);
      zc++;
      const say = (why) => { if (VERBOSE) console.log(`    ${why} ${id} trunk ${trunk.cx},${trunk.cy} ${trunk.kind} face ${k} ground ${trunk.ground} top ${trunk.top} depth ${r.worst.toFixed(2)} at ${r.at} end ${r.end} x${r.st.x.toFixed(1)} z${r.st.z.toFixed(1)} e${r.st.elev.toFixed(2)} branches ${wood.map((b) => `${b.tx},${b.ty}@${b.h}r${b.r.toFixed(2)}${b.open ? JSON.stringify(b.open) : ''}`).join(' ')}`); };
      if (r.worst > w.worst) w = { ...r, k, trunk };
      if (r.worst > 0.12) { bad++; say('IN'); }
      if (r.end === 'stuck' || r.end === 'forever') { stuck++; say('STUCK'); } else onto++;
      if (r.longest > 1.2) { slow++; say('SLOW'); }
    }
  }
  if (!zt) continue;
  trunks += zt; climbs += zc;
  console.log(`  ${id}: ${zt} trunks, ${zc} climbs, in the wood ${bad} (worst ${w.worst.toFixed(2)}), stuck ${stuck}, slow ${slow}`);
  check(!bad, `${id}: no climb puts the body in a branch (${bad} of ${zc} do, the worst by ${w.worst.toFixed(2)} at height ${w.at})`);
  check(!stuck, `${id}: every climb comes out on a branch or a top (${stuck} of ${zc} do not)`);
}

console.log('any keys at all: up, down, left and right at random, from the foot');
{
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (const id of IDS) {
    const d = D.generateZone(id, 810502026), tiles = DL.allDeckLayers(d).filter((q) => q[3] === 255).map(([x, y, h]) => [x, y, h]);
    if (!tiles.length) continue;
    const segs = world.boughLayout(d, tiles).segs, seen = new Set(); let worst = 0, how = '', dbg = null, got = 0, runs = 0;
    for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
      if (seen.has(ty * d.W + tx) || !D.isClimbable(d, tx, ty)) continue;
      const trunk = CP.climbTrunkAt(d, tx, ty, id); for (const i of trunk.set) seen.add(i);
      if (!CP.branchesOf(d, trunk).length) continue;
      const c = D.tileToWorld(trunk.cx, trunk.cy), near = segs.filter((s) => Math.hypot(s.x0 - c.x, s.z0 - c.z) < 16);
      for (let k = 0; k < 40; k++) {
        const a = rnd() * 6.283, h = CP.climbHold(d, trunk, c.x + Math.cos(a) * 20, c.z + Math.sin(a) * 20, trunk.ground, null);
        let st = { x: h.x, z: h.z, rot: h.rot, elev: trunk.ground, tx: h.tx, ty: h.ty, from: trunk.ground }, dir = 'up'; runs++;
        for (let n = 0; n < 240; n++) {
          if (rnd() < 0.12) dir = ['up', 'up', 'down', 'left', 'right'][Math.floor(rnd() * 5)];
          const r = CP.climbAdvance(d, trunk, st, dir, DT, SPEED), to = r.onto || r.land;
          const see = (x, z, e) => { const w = inWood(near, x, z, e); if (w > worst) { worst = w; how = `${dir} at ${e.toFixed(2)} on ${trunk.cx},${trunk.cy}${to ? ` going ${st.elev.toFixed(2)} to ${to.elev}` : ''}`; dbg = { x, z, e, st, to, w, wood: CP.branchesOf(d, trunk).map((b) => [b.h, +b.r.toFixed(2), +b.nx.toFixed(2), +b.nz.toFixed(2), +(Math.hypot(b.x0 - x, b.z0 - z)).toFixed(2)]) }; } };
          if (to) { const p = CP.climbPullPath({ x: st.x, z: st.z, elev: st.elev }, to); for (let t = 0; t <= p.T; t += 0.02) { const q = CP.climbPullAt(p, t); see(q.x, q.z, q.elev); } got++; break; }
          st = { ...st, x: r.x, z: r.z, rot: r.rot, elev: r.elev, tx: r.tx, ty: r.ty }; see(st.x, st.z, st.elev);
          if (r.foot) st.from = trunk.ground;
        }
      }
    }
    check(worst <= 0.12, `${id}: no keys put the body in a branch (${worst.toFixed(2)}: ${how})`);
    if (VERBOSE && worst > 0.12) console.log(JSON.stringify(dbg));
    console.log(`  ${id}: ${runs} random climbs, worst ${worst.toFixed(2)} (${how}), ${got} went onto a branch sideways or downward`);
  }
}
check(trunks >= 8, `there are trunks with branches to climb (${trunks})`);
console.log(`\n${passed} passed, ${failed} failed (${climbs} climbs on ${trunks} trunks)`);
process.exit(failed ? 1 : 0);
