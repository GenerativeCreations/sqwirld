import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateZone, registerBakedLevel, layersAt, tileToWorld, TILE } from '../shared/dungeon.js';
import { solidAt } from '../shared/solids.js';
import { reachable, reachedLayerNear } from '../shared/reachability.js';

let bad = 0; const ok = (c, m) => { console.log(`${c ? '  ok  ' : 'FAIL  '}${m}`); if (!c) bad++; };
for (const id of ['drey', 'oakheart', 'roost']) registerBakedLevel(id, JSON.parse(fs.readFileSync(new URL(`../shared/levels/${id}.json`, import.meta.url), 'utf8')));   // the levels that ship
const SEED = 810502026, town = generateZone('drey', SEED), rooms = { oakheart: { d: generateZone('oakheart', SEED), tree: town.pois.trunk, at: 0, doors: 3 }, roost: { d: generateZone('roost', SEED), tree: town.pois.trunk2, at: 9, doors: 2 } };
const floors = (d, t) => layersAt(d, t.tx, t.ty).map((q) => q.h ?? q), stands = (d, t, h) => floors(d, t).some((q) => Math.abs(q - h) < 0.05), far = (a, b) => Math.hypot(a.tx - b.tx, a.ty - b.ty) * TILE;
const deg = (t, c) => Math.atan2(t.ty - c.cy, t.tx - c.cx) * 180 / Math.PI, apart = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
for (const [id, R] of Object.entries(rooms)) {
  const mid = R.d.pois.hollow || { cx: 14, cy: 14 }, outside = town.exits.filter((e) => e.to === id), inside = R.d.exits.filter((e) => e.to === 'drey');
  ok(outside.length === R.doors && inside.length === R.doors, `${id}: ${R.doors} doors outside and in (${outside.length}, ${inside.length})`);
  for (const o of outside) {
    const i = inside.reduce((a, b) => (Math.abs((b.elev || 0) + R.at - (o.elev || 0)) < Math.abs((a.elev || 0) + R.at - (o.elev || 0)) ? b : a)), name = `${id} "${o.label}"`, up = o.elev ?? floors(town, o)[0] ?? 0;
    ok(Math.abs(i.elev + R.at - up) < 0.05, `${name}: ${up} up outside is ${i.elev} up inside`);
    ok(apart(deg(o, R.tree), deg(i, mid)) < 12, `${name}: the same side of the tree in and out (${deg(o, R.tree).toFixed(0)}, ${deg(i, mid).toFixed(0)})`);
    for (const [way, from, to, d] of [['in', o, i, R.d], ['out', i, o, town]]) {
      const at = from.toTile, h = from.toElev, w = at && tileToWorld(at.tx, at.ty);
      ok(!!at && Math.abs(h - (to.elev ?? 0)) < 0.05 && stands(d, at, h), `${name}, going ${way}: you stand on the floor of the door you came through (${at && `${at.tx},${at.ty} at ${h}; floors ${floors(d, at)}`})`);
      if (!at) continue;
      ok(far(at, to) > (to.r || 1.6) + 0.6 && far(at, to) < 7, `${name}, going ${way}: in front of it, clear of it (${far(at, to).toFixed(1)})`);
      ok(!d.exits.some((e) => e !== to && Math.abs((e.elev || 0) - h) < 2 && far(at, e) < 4) && !solidAt(d, w.x, w.z, h), `${name}, going ${way}: nothing else there`);
    }
  }
  // every door, and everything there is to use, can be walked to from the ground door
  const { states } = reachable(R.d), can = (t, h) => reachedLayerNear(R.d, states, t.tx, t.ty, h);
  for (const e of R.d.exits) ok(can(e, e.elev || 0), `${id}: you can walk to "${e.label}"`);
  for (const [k, q] of [...Object.entries(R.d.pois.stations || {}), ...Object.entries(R.d.pois.npcs || {})]) ok(can(q, q.elev ?? floors(R.d, q).at(-1)), `${id}: you can walk to ${k}`);
}
// ON THE REAL SERVER: stand where a door puts you, wait past the arrival lock (you are still there), walk to the other
// side of it, and it takes you to the same height on the other side. Bark beside a door is not taken hold of (the doors
// are in climbable trunks), and a door you are SET DOWN in waits until you have stepped out of it.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-treerooms-'));
const { S } = await import('../server/state.js'), persistence = await import('../server/persistence.js'), { buildZones } = await import('../server/zones.js'), game = await import('../server/game.js');
buildZones(SEED); const now = Date.now; let clock = now(); Date.now = () => clock; const run = (s) => { for (let k = 0; k < s * 20; k++) { clock += 50; game.tick(); } };
const p = game.makeRuntimePlayer((await persistence.authenticate('DoorWalker', 'hunter2', { fur: 3 })).char); S.players.set(p.id, p); S.sockets.set(p.id, { OPEN: 1, readyState: 1, send() {}, close() {} }); game.joinWorld(p);
for (const [id, R] of Object.entries(rooms)) for (const o of town.exits.filter((e) => e.to === id)) for (const [z, d, e, to] of [['drey', town, o, id], [id, R.d, R.d.exits.reduce((a, b) => (Math.abs(b.elev + R.at - (o.elev || 0)) < Math.abs(a.elev + R.at - (o.elev || 0)) ? b : a)), 'drey']]) {
  const back = (to === id ? R.d : town).exits.find((q) => q.to === z && Math.abs((q.elev || 0) - e.toElev) < 0.1), at = back.toTile, w = tileToWorld(at.tx, at.ty), g = tileToWorld(e.tx, e.ty), name = `${z} "${e.label}"`;
  game.placeInZone(p, z, w.x, w.z, back.toElev); run(4); ok(p.zone === z, `${name}: standing before it, you are not taken`);
  const n = Math.ceil(Math.hypot(g.x - p.x, g.z - p.z) / 0.3), a = { x: p.x, z: p.z }; let held = false;
  for (let k = 1; k <= n && p.zone === z; k++) { p.x = a.x + (g.x - a.x) * k / n; p.z = a.z + (g.z - a.z) * k / n; p.rot = Math.atan2(g.x - a.x, g.z - a.z); if (k > n / 2) { game.handleClimb(p, 'on'); held ||= p.climbing; } run(0.05); }
  ok(p.zone === to && Math.abs(p.elev - e.toElev) < 0.1 && !p.climbing && !held, `${name}: walk in and you are in ${to} at ${e.toElev} (${p.zone} at ${p.elev}${held ? ', took hold of the bark' : ''})`);
  game.placeInZone(p, z, g.x, g.z, e.elev || 0); run(4); ok(p.zone === z, `${name}: set down in it, you stay`);
  p.x = w.x; p.z = w.z; run(0.1); p.x = g.x; p.z = g.z; run(0.1); ok(p.zone === to, `${name}: step out and in again, and it takes you`);
}
console.log(bad ? `treerooms: ${bad} FAILED` : 'treerooms: PASS'); process.exit(bad ? 1 : 0);
