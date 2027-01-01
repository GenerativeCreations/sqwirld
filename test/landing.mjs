import fs from 'node:fs';
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const D = await import('../shared/dungeon.js'), { simulateJump } = await import('./_leapclient.mjs');
const LEVELS = new URL('../shared/levels/', import.meta.url); let bad = 0;
const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗ FAIL:'} ${m}`); if (!c) bad++; };
for (const f of fs.readdirSync(LEVELS)) if (f !== 'index.json' && !f.startsWith('m-')) D.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(new URL(f, LEVELS), 'utf8')));
const THIN = new Set(['bannerpole', 'lanternpost', 'windstreamer', 'post', 'sign', 'leftover']), LOW = 1.3, EACH = 24, kinds = {};
export function landsOn(d, q) { // null: nowhere to run at it from
  let tries = 0; for (let a = 0; a < 8; a++) {
    const dx = Math.cos(a * Math.PI / 4), dz = Math.sin(a * Math.PI / 4), far = Math.hypot(q.w, q.d) + 1.5, x = q.x - dx * far, z = q.z - dz * far, y = D.resolveHeight(d, x, z, q.h);
    if (y === null || Math.abs(y - q.h) > 0.3 || !D.canMoveTo(d, x, z, x + dx * 0.2, z + dz * 0.2, 0.45, y)) continue; tries++;
    for (const [charge, runUpS] of [[0, 0.02], [0.5, 0.02], [1, 0.02], [0, 0.1], [1, 0.1]]) { const r = simulateJump({ d, start: { x, z, y }, dir: { x: dx, z: dz }, charge, leap: true, runUpS, sprint: false, steer: 'forward', fps: 60 }), t = r.touch || r.landed; if (t && t.y > q.top - 0.06 && Math.hypot(t.x - q.x, t.z - q.z) < Math.hypot(q.w, q.d) + 0.6) return true; }
  }
  return tries ? false : null;
}
let bare = 0, bareOn = 0;
for (const id of Object.keys(D.ZONE_DEFS)) {
  const d = D.generateZone(id, 810502026); if (!d.tiles) continue; const w = D.tileToWorld(d.spawn.tx, d.spawn.ty); D.resolveHeight(d, w.x, w.z, 0);
  for (const q of new Set([...(d.__solids || new Map()).values()].flat())) {
    const up = q.top - q.h, k = q.kind || 'house/furniture'; if (up < 0.3 || up > LOW || Math.min(q.w, q.d) < 0.1 || THIN.has(k)) continue;   // (a sliver on the side of something tall is not a place to stand)
    const e = kinds[k] ??= { n: 0, on: 0, no: [] }; if (e.n >= EACH) continue; const r = landsOn(d, q); if (r === null) continue;
    e.n++; if (r) e.on++; else e.no.push(`${id} ${(q.x / 2 - 0.5).toFixed(1)},${(q.z / 2 - 0.5).toFixed(1)}`);
    if (r && e.n <= 2) { const by = [...new Set([...d.__solids.values()].flat())].filter((o) => o.stand && Math.hypot(o.x - q.x, o.z - q.z) < 4); for (const o of by) o.stand = false; bare++; if (landsOn(d, q)) bareOn++; for (const o of by) o.stand = true; }
  }
}
const list = Object.entries(kinds).filter(([, e]) => e.n), all = list.reduce((s, [, e]) => s + e.n, 0), on = list.reduce((s, [, e]) => s + e.on, 0);
ok(list.length >= 35, `${list.length} kinds of low thing stand in the levels`);
for (const [k, e] of list) if (e.on < Math.ceil(e.n * 0.75)) ok(false, `${k}: a jump lands on ${e.on} of ${e.n} (not ${e.no.slice(0, 3).join('; ')})`);
ok(on >= all * 0.96, `a jump lands on the top of ${on} of ${all} of them`);
ok(bareOn < bare * 0.3, `PROVEN-FAIL: with their tops taken away it lands on ${bareOn} of ${bare}`);
console.log(bad ? `LANDING FAIL (${bad})` : 'LANDING PASS'); process.exit(bad ? 1 : 0);
