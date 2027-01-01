import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-ledge-'));
let T = 1_700_000_000_000;
const realNow = Date.now;
Date.now = () => T;
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
const D = await import('../shared/dungeon.js');
const L = await import('../shared/locomotion.js');
const J = await import('../server/jumparc.js');
const G = await import('../shared/ledge.js');
const { reachable } = await import('../shared/reachability.js');
const { simulateJump } = await import('./_leapclient.mjs');
let bad = 0;
const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗ FAIL:'} ${m}`); if (!c) bad++; };

persistence.load(); buildZones(12345);
const heard = [];
class FakeSock { constructor() { this.OPEN = 1; this.readyState = 1; } send(m) { heard.push(String(m)); } close() {} }
const auth = await persistence.authenticate('LedgeCheck', 'ledgecheck9', { fur: 3 });
const P = game.makeRuntimePlayer(auth.char);
S.players.set(P.id, P); S.sockets.set(P.id, new FakeSock()); game.joinWorld(P);
function standAt(zoneId, x, z, elev) {
  if (P.zone !== zoneId) { P.portalLockUntil = 0; game.placeInZone(P, zoneId); }
  Object.assign(P, { x, z, elev, dead: false, climbing: false, gliding: false, glideAnchorAt: 0, glideCeil: 0, airborneUntil: 0, leapUntil: 0, leapSpeed: 0, lastJumpAt: 0, sprinting: false, jumpArc: null, moveLag: 0, stamina: P.maxStamina, lastMoveAt: T });
}

const TICK = 50, tick = () => { P.hp = P.maxHp = 1e6; T += TICK; game.tick(TICK / 1000); };
let apart = false;   // had the two sides parted before the grab? (a corner cut between two moves: main's own rules, as ever)
function replay(sim, lat = 40) {
  const t0 = T; apart = false;
  for (const { t, msg } of sim.msgs) {
    T = Math.max(T, t0 + t + lat);
    if (msg.t === 'jump' && msg.more !== undefined) game.handleJumpHold(P, msg.more);
    else if (msg.t === 'jump') game.handleJump(P, msg.charge, msg.dx, msg.dz, msg.air === 1);
    else if (msg.t === 'm') { game.handleMove(P, msg.d); apart = Math.hypot(P.x - msg.d[0], P.z - msg.d[1]) > 0.35; }
    else if (msg.t === 'climb') game.handleClimb(P, msg.a, undefined, msg.at);
    else if (msg.t === 'fell') game.handleFell(P, msg.drop, msg.y);
  }
  const took = P.climbing && !!P.climbPull; for (let i = 0; i < 40 && P.climbing; i++) tick();
  return took;
}
const at = (l) => Math.hypot(P.x - l.x, P.z - l.z) < 0.02 && Math.abs(P.elev - l.y) < 0.021;
const flat = (h = 0, W = 60, H = 6) => ({ W, H, tiles: new Uint8Array(W * H).fill(1), heights: Float32Array.from({ length: W * H }, (_, i) => (i % W >= 20 ? h : 0)), bridges: new Float32Array(W * H).fill(-1), spawn: { tx: 1, ty: 3 }, exits: [], pois: {}, rooms: [], props: [] });
const zone = S.zones.get('drey'), real = zone.dungeon, EAST = { x: 1, z: 0 };

console.log('\n1. a jump that just misses is caught');
{
  const reach = (charge, flipAt, grab) => { let best = 0; for (let h = 0.8; h < 6; h += 0.05) { const d = flat(h); for (const back of [0.6, 1.5, 2.5, 3.5]) { const s = simulateJump({ d, start: { x: 40 - 0.5 - back, z: 7, y: 0 }, dir: EAST, charge, leap: true, runUpS: 0, sprint: false, steer: 'forward', fps: 60, flipAt, grab }); if (s.landed && s.landed.y > h - 0.05) { best = h; break; } } } return best; };
  for (const [name, c, f] of [['a tap', 0, null], ['a full jump', 1, null], ['a tap and a flip', 0, 0.4], ['a full jump and a flip', 1, 0.5]]) {
    const a = reach(c, f, false), b = reach(c, f, true);
    ok(b > a + 0.5 && b <= a + G.GRAB_UP + 0.1, `${name} lands on ${a.toFixed(2)} and catches the edge of ${b.toFixed(2)}`);
  }
  ok(reach(1, 0.5, true) < 5.5, 'and no jump climbs two storeys');
}

console.log('\n2. everywhere, and the server takes it');
{
  let seed = 20261231; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]].map(([x, z]) => ({ x: x / Math.hypot(x, z), z: z / Math.hypot(x, z) }));
  let sims = 0, grabs = 0, took = 0, there = 0, lost = 0; const odd = [], where = new Set();
  for (const [zid, z] of S.zones) {
    const d = z.dungeon; if (!d) continue; const cands = [];
    for (const [k, hs] of reachable(d).states) { const [tx, ty] = k.split(',').map(Number); for (const h of hs) for (let di = 0; di < 8; di++) for (const n of [1, 2]) if (D.layersAt(d, tx + Math.round(DIRS[di].x) * n, ty + Math.round(DIRS[di].z) * n).some((q) => q > h + 1.3 && q < h + 3.8)) { cands.push({ tx, ty, h, di }); break; } }
    for (let i = 0; i < 10 && cands.length; i++) {
      const c = cands[Math.floor(rnd() * cands.length)], w = D.tileToWorld(c.tx, c.ty);
      for (const charge of [0, 1]) for (const leap of [true, false]) for (const flip of [false, true]) for (const fps of [60, 15]) {
        const sim = simulateJump({ d, start: { x: w.x, z: w.z, y: c.h }, dir: DIRS[c.di], charge, leap, sprint: rnd() < 0.5, steer: 'forward', fps, runUpS: rnd() * 0.2, phase: rnd(), flipAt: flip ? 0.1 + rnd() * 0.5 : null, grab: true });
        sims++; if (sim.why !== 'grabbed') continue; grabs++; where.add(zid);
        standAt(zid, w.x, w.z, c.h); T += 1000; P.stamina = 1e4;
        if (replay(sim)) took++; else if (apart) lost++; else if (odd.length < 6) odd.push(`${zid} ${c.tx},${c.ty} h${c.h} d${c.di} c${charge} l${leap} f${flip} fps${fps}: onto ${sim.landed.y.toFixed(2)} from feet at ${sim.foot.toFixed(2)}`);
        if (at(sim.landed)) there++; else if (!lost && odd.length < 6) odd.push(`${zid} ended ${P.zone} ${P.x.toFixed(2)},${P.z.toFixed(2)} ${P.elev.toFixed(2)} for ${sim.landed.x.toFixed(2)},${sim.landed.z.toFixed(2)} ${sim.landed.y.toFixed(2)}`);
      }
    }
  }
  console.log(`  ${sims} jumps, ${grabs} grabs in ${where.size} zones, ${took} taken, ${there} ended on the spot`);
  ok(grabs > 150 && where.size >= 8, 'there are ledges to catch all over the world');
  ok(took + lost === grabs && lost <= grabs * 0.02 && there >= took * 0.985, `the server takes every one it was still beside (it had lost ${lost}) and stands you there${odd.length ? '\n    ' + odd.join('\n    ') : ''}`);
}

console.log('\n3. a forged grab buys nothing');
{
  const ask = (h, to, pre = (() => {})) => { zone.dungeon = flat(h); standAt('drey', 39.4, 7, 0); T += 1000; game.handleJump(P, 0, 1, 0); T += 350; pre(); game.handleClimb(P, 'ledge', undefined, to); const on = P.climbing; for (let i = 0; i < 40 && P.climbing; i++) tick(); return on && P.elev > h - 0.05; };
  ok(ask(1.9, [40.5, 7, 1.9]), 'a ledge a tap just misses (1.9) is caught');
  ok(!ask(3, [40.5, 7, 3]), 'one well over it (3.0) is not');
  ok(!ask(1.9, [42.5, 7, 1.9]), 'nor a spot three steps in from the edge');
  ok(!ask(1.9, [40.5, 7, 1.4]), 'nor a height that is not there');
  ok(!ask(1.9, [40.5, 7, 1.9], () => { P.jumpArc = null; P.airborneUntil = 0; }), 'nor from the ground');
  ok(!ask(1.9, [40.5, 7, 1.9], () => { T += 3000; }), 'nor after the jump is over');
  ok(!ask(1.9, [40.5, 7, 1.9], () => { P.gliding = true; }), 'nor with the wings open'); P.gliding = false;
  ok(!ask(1.9, null) && !ask(1.9, ['x', {}, NaN]), 'nor for nonsense');
  const d = flat(1.9); ok(G.ledgeAt(d, 39.4, 7, 1.1, 40.5, 7, 1.9), 'an open edge can be caught');
  d.bridges[3 * 60 + 19] = 2.6; ok(!G.ledgeAt(d, 39.4, 7, 1.1, 40.5, 7, 1.9), 'one with boards over your head cannot');
  zone.dungeon = real;
}

const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
// a spot on top of the box and one just off it along k, both free
const away = (d, b, k) => { for (let r = 0; r < 4; r += 0.1) { const x = b.x + k[0] * r, z = b.z + k[1] * r, h = D.resolveHeight(d, x, z, b.top); if (h === null) return null; if (h < b.top - 0.05) { const on = [b.x + k[0] * (r - 0.15), b.z + k[1] * (r - 0.15)], off = [b.x + k[0] * (r + 0.25), b.z + k[1] * (r + 0.25)]; return h < 0.05 && Math.abs(D.resolveHeight(d, ...on, b.top) - b.top) < 0.05 && D.canMoveTo(d, ...on, ...off, 0.45, b.top, false, false) ? [on, off] : null; } } return null; };
console.log('\n4. coyote time');
{
  // the top of a log you can stand on, in the town: walk off its end and jump
  const d = real, q = (D.resolveHeight(d, 60, 60, 0), d.__solids.list || [...new Set([...d.__solids.values?.() || d.__solids].flat())]).find((b) => b && b.stand && b.top - b.h > 0.85 && b.top - b.h < 1.4 && b.h < 0.05 && DIRS4.some((k) => away(d, b, k)));
  const k = DIRS4.find((e) => away(d, q, e)), [on, off] = away(d, q, k), rot = Math.atan2(k[0], k[1]);
  const from = (wait) => { standAt('drey', on[0], on[1], q.top); T += 1000; game.handleMove(P, [on[0], on[1], rot, 1, 0, 0]); T += 150; game.handleMove(P, [off[0], off[1], rot, 1, 0, 0]); const low = P.elev; T += wait; game.handleJump(P, 0, k[0], k[1]); return [low, P.jumpArc?.y0]; };
  const [low, y] = from(100); ok(low < q.h + 0.1 && Math.abs(y - q.top) < 0.05, `stepped off a top at ${q.top.toFixed(2)} (to ${low.toFixed(2)}), a jump a moment later starts from the top (${y.toFixed(2)})`);
  const [, late] = from(900); ok(late < q.h + 0.1, 'a second later it starts from the ground');
  const src = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8'); ok(/me\.offY > me\.y\) me\.y = me\.offY/.test(src) && /STEP_OFF\) \{ store\.me\.offAt = now/.test(src), 'and the client does the same');
}
Date.now = realNow;
console.log(bad ? `\nLEDGE FAIL (${bad})` : '\nLEDGE PASS');
process.exit(bad ? 1 : 0);
