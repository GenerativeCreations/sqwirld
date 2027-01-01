import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-flip-'));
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
const { reachable } = await import('../shared/reachability.js');
const { simulateJump } = await import('./_leapclient.mjs');
let bad = 0;
const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗ FAIL:'} ${m}`); if (!c) bad++; };

persistence.load(); buildZones(12345);
const heard = [];
class FakeSock { constructor() { this.OPEN = 1; this.readyState = 1; } send(m) { heard.push(String(m)); } close() {} }
const auth = await persistence.authenticate('FlipCheck', 'flipcheck9', { fur: 3 });
const P = game.makeRuntimePlayer(auth.char);
S.players.set(P.id, P); S.sockets.set(P.id, new FakeSock()); game.joinWorld(P);
function standAt(zoneId, x, z, elev) {
  if (P.zone !== zoneId) { P.portalLockUntil = 0; game.placeInZone(P, zoneId); }
  Object.assign(P, { x, z, elev, dead: false, climbing: false, gliding: false, glideAnchorAt: 0, glideCeil: 0, airborneUntil: 0, leapUntil: 0, leapSpeed: 0, lastJumpAt: 0, sprinting: false, jumpArc: null, moveLag: 0, stamina: P.maxStamina, lastMoveAt: T });
}
let hand = false;   // had the arc's rules acted by the time client and server first parted?
function replay(sim, lat = 40) {
  const t0 = T; let moves = true; const s0 = { ...J.arcStats }; hand = false;
  for (const { t, msg } of sim.msgs) {
    T = Math.max(T, t0 + t + lat);
    if (msg.t === 'jump' && msg.more !== undefined) game.handleJumpHold(P, msg.more);
    else if (msg.t === 'jump') game.handleJump(P, msg.charge, msg.dx, msg.dz, msg.air === 1);
    else if (msg.t === 'm') { game.handleMove(P, msg.d); if (Math.abs(P.x - msg.d[0]) > 1e-6 || Math.abs(P.z - msg.d[1]) > 1e-6) { if (moves) hand = Object.keys(s0).some((k) => J.arcStats[k] > s0[k]); moves = false; } }
    else if (msg.t === 'fell') game.handleFell(P, msg.drop, msg.y);
  }
  const l = sim.landed;
  return !!l && moves && Math.abs(P.x - l.x) < 1e-6 && Math.abs(P.z - l.z) < 1e-6 && Math.abs(P.elev - l.y) < 0.021;
}
// a flat floor with a wall of ledge `h` high from tile 20 on (0 = none), standing in for a zone's ground
const flat = (h = 0, W = 60, H = 6) => ({ W, H, tiles: new Uint8Array(W * H).fill(1), heights: Float32Array.from({ length: W * H }, (_, i) => (i % W >= 20 ? h : 0)), bridges: new Float32Array(W * H).fill(-1), spawn: { tx: 1, ty: 3 }, exits: [], pois: {}, rooms: [], props: [] });
const zone = S.zones.get('drey'), real = zone.dungeon;
const EAST = { x: 1, z: 0 };

console.log('\n1. what a jump and a flip reach');
{
  const top = (vy, at) => { const g = L.ARC_GRAVITY, y = vy * at - g * at * at / 2, v = L.flipVy(vy - g * at); return y + v * v / (2 * g); };
  const vy = L.arcLaunchVy(0), tops = [0, 0.1, 0.2, 0.3, 0.4].map((t) => top(vy, t));
  ok(Math.max(...tops) - Math.min(...tops) < 1e-9, `tapped anywhere on the way up, a flip tops out at the same ${tops[0].toFixed(2)}`);
  ok(top(vy, 0.6) < tops[0] - 0.2, 'and later than the top it is worth less: you have to catch it');
  // the highest ledge each jump lands on: run at it, take off just before, flip at the top
  const high = (charge, flipAt) => { let best = 0; for (let h = 0.8; h < 4; h += 0.05) { const d = flat(h); let on = false; for (const back of [1.5, 2.5, 3.5, 4.5]) { const s = simulateJump({ d, start: { x: 40 - 0.5 - back - (charge ? 7 * 0.45 * 0.6 : 0), z: 7, y: 0 }, dir: EAST, charge, leap: true, runUpS: Math.max(0.05, charge * 0.6), sprint: false, steer: 'forward', fps: 60, flipAt }); if (s.landed && s.landed.y > h - 0.1) on = true; } if (on) best = h; } return best; };
  const R = { tap: high(0, null), tapFlip: high(0, 0.4), full: high(1, null), fullFlip: high(1, 0.5) };
  ok(R.tap > 1 && R.tapFlip > R.tap + 0.6 && R.full > R.tap + 0.5 && R.fullFlip > R.full + 0.6, `a tap lands on ${R.tap.toFixed(2)}, a tap and a flip ${R.tapFlip.toFixed(2)}, a full jump ${R.full.toFixed(2)}, a full jump and a flip ${R.fullFlip.toFixed(2)}`);
  ok(R.fullFlip >= 2.75 && R.fullFlip < 5.5, 'a full jump and a flip is one storey (2.75), and never two');
}

console.log('\n2. honest flips land where the client lands');
{
  let seed = 20261230; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]].map(([x, z]) => ({ x: x / Math.hypot(x, z), z: z / Math.hypot(x, z) }));
  const before = { ...J.arcStats }; hand = false; let sims = 0, landed = 0, agree = 0, touched = 0, ups = 0, long = 0, lip = 0; const odd = [];
  for (const [zid, z] of S.zones) {
    const d = z.dungeon; if (!d) continue; const cands = [];
    for (const [k, hs] of reachable(d).states) { const [tx, ty] = k.split(',').map(Number); for (const h of hs) for (let di = 0; di < 8; di++) { const Ln = D.layersAt(d, tx + Math.round(DIRS[di].x), ty + Math.round(DIRS[di].z)); if (!Ln.some((y) => Math.abs(y - h) <= D.STEP_MAX) || Ln.length > 1) cands.push({ tx, ty, h, di }); } }
    for (let i = 0; i < 4 && cands.length; i++) {
      const c = cands[Math.floor(rnd() * cands.length)], w = D.tileToWorld(c.tx, c.ty);
      for (const charge of [0, 1]) for (const leap of [true, false]) for (const sprint of [true, false]) for (const fps of [60, 15]) for (const turn of [0, 1, 4]) {
        const flipAt = 0.05 + rnd() * (charge ? 0.9 : 0.7), sim = simulateJump({ d, start: { x: w.x, z: w.z, y: c.h }, dir: DIRS[c.di], charge, leap, sprint, steer: 'forward', fps, runUpS: charge ? 0.6 : 0.25, phase: rnd(), flipAt, flipDir: turn ? DIRS[(c.di + turn) % 8] : null });
        sims++; if (!sim.landed || !sim.msgs.some((m) => m.msg.air)) continue; landed++;
        standAt(zid, w.x, w.z, c.h); const s0 = { ...J.arcStats };
        if (replay(sim)) agree++;
        // a fall of more than 12 outlives any window: the server walks the last of it (as it always has), and must end on the
        // same ground within a step or so
        else if (c.h - sim.landed.y > 12 && Math.hypot(P.x - sim.landed.x, P.z - sim.landed.z) < 1 && Math.abs(P.elev - sim.landed.y) < 0.1) long++;
        else if (J.arcStats.forced > s0.forced && Math.hypot(P.x - sim.landed.x, P.z - sim.landed.z) < 0.3 && Math.abs(P.elev - sim.landed.y) < 0.021) lip++;
        else if (hand &&['carry', 'clock', 'refused', 'snapped', 'forced', 'lowered'].some((k) => J.arcStats[k] > s0[k])) { touched++; if (odd.length < 5) odd.push(`${zid} ${c.tx},${c.ty} h${c.h} d${c.di} c${charge} l${leap} s${sprint} f${fps} t${turn} at${flipAt.toFixed(2)} ${['carry', 'clock', 'refused', 'snapped', 'forced', 'lowered'].filter((k) => J.arcStats[k] > s0[k])} client ${JSON.stringify(sim.landed)} server ${P.x.toFixed(2)},${P.z.toFixed(2)},${P.elev.toFixed(2)}`); }
        if (sim.landed.y > c.h + 1.95) ups++;
      }
    }
  }
  const fired = (k) => J.arcStats[k] - before[k];
  console.log(`  ${sims} flips simulated, ${landed} landed, the server agreed exactly on ${agree}; ${ups} of them reached a ledge no jump did`);
  ok(landed > 2500 && fired('carry') + fired('clock') + fired('refused') + fired('snapped') === 0, `no anti-cheat rule fires on an honest flip (carry ${fired('carry')}, clock ${fired('clock')}, refused ${fired('refused')}, snapped ${fired('snapped')})`);
  ok(lip <= 3, `at most 3 of them are put down a hand's width short on the same ledge (${lip})`);
  ok(touched === 0, `and the arc had no hand in any other disagreement (${touched}; ${long} falls of over 12 ended within a step of the client)${odd.length ? '\n    ' + odd.join('\n    ') : ''}`);
}

console.log('\n3. once a jump, and only in the air');
{
  zone.dungeon = flat(); const flips = () => heard.filter((m) => m.includes('"flip"')).length, said = (f) => { const n = flips(); f(); return flips() - n; };
  const air = () => game.handleJump(P, NaN, NaN, NaN, true);
  standAt('drey', 9, 7, 0); ok(said(air) === 0 && !P.airborneUntil, 'from the ground it does nothing');
  game.handleJump(P, 0); T += 200; ok(said(air) === 1, 'in a jump it turns, and everybody is told'); T += 100; const until = P.airborneUntil; ok(said(air) === 0 && P.airborneUntil === until, 'a second in the same jump does nothing');
  game.handleFell(P, 0, 0); ok(said(air) === 0, 'after the landing, nothing'); T += 1000; game.handleJump(P, 0); T += 200; ok(said(air) === 1, 'the next jump has its own'); game.handleFell(P, 0, 0);
  T += 1000; standAt('drey', 9, 7, 0); game.handleJump(P, 0); T += 1400; ok(said(air) === 0, 'after the window has closed, nothing');
  standAt('drey', 9, 7, 0); T += 1000; game.handleJump(P, 0); T += 300; P.gliding = true; ok(said(air) === 0, 'with the wings open, nothing'); P.gliding = false; P.glideAnchorAt = T; ok(said(air) === 0, 'nor after folding them');
  standAt('drey', 9, 7, 0); P.climbing = true; ok(said(air) === 0, 'nor on the bark'); P.climbing = false;
}

console.log('\n4. a forged flip buys nothing');
{
  const claim = (h, flip, charge = 1, away = 1.2) => { zone.dungeon = flat(h); standAt('drey', 38.4, 7, 0); T += 1000; game.handleJump(P, charge, 1, 0); T += 350; if (flip) game.handleJump(P, NaN, 1, 0, true); T += 350; game.handleMove(P, [38.4 + away + 1, 7, 0, 1, 0, 0]); game.handleFell(P, 0, h); return P.elev; };
  ok(claim(2.9, true) > 2.8, 'a ledge an honest full jump and flip reach (2.9) is taken'); ok(claim(2.9, false) < 0.1, 'the same ledge without the flip is refused');
  ok(claim(3.6, true) < 0.1, 'a ledge above it (3.6) is refused'); ok(claim(2.6, true, 0) < 0.1, 'and a tap and a flip do not reach 2.6');
  // as far as it can be pushed: the whole of both windows at full speed, holding the height
  const far = (flip) => { let widest = 0; for (let n = 8; n < 30; n++) { const d = flat(); for (let i = 0; i < d.W * d.H; i++) if (i % d.W >= 5 && i % d.W < n) d.heights[i] = -6; zone.dungeon = d; standAt('drey', 9, 7, 0); T += 1000; game.handleJump(P, 1, 1, 0); let x = 9; for (let k = 0; k < 60; k++) { T += 50; if (flip && k === 14) game.handleJump(P, NaN, 1, 0, true); game.handleMove(P, [x += 1.5, 7, 0, 1, 1, 0]); x = P.x; if (x > n * 2 + 0.5) break; } game.handleFell(P, 0, 0); if (P.x > n * 2 && P.elev > -0.1) widest = n * 2 - 10; } return widest; };
  const honest = (flipAt) => { const s = simulateJump({ d: flat(), start: { x: 5, z: 7, y: 0 }, dir: EAST, charge: 1, leap: true, runUpS: 0.6, sprint: true, steer: 'forward', fps: 60, flipAt }); return s.touch.x - s.takeoff.x; };
  const h1 = honest(0.75); let hb = 0; for (let t = 0.3; t < 1.1; t += 0.05) hb = Math.max(hb, honest(t));
  ok(hb > honest(null) + 2 && hb < honest(null) * 1.5, `an honest full leap goes ${honest(null).toFixed(1)}, with a flip ${hb.toFixed(1)}`);
  const f = far(true), f0 = far(false); console.log(`  (without the flip a forged jump crosses ${f0}, an honest one ${honest(null).toFixed(1)})`); ok(f - f0 <= hb - honest(null) + 2, `a forged one holding its height is let onto the far side of a chasm ${f.toFixed(1)} wide at most: the flip adds it ${(f - f0).toFixed(0)}, and an honest one ${(hb - honest(null)).toFixed(1)}`);
  zone.dungeon = real;
}

console.log('\n5. the turn');
{
  const { register } = await import('node:module'); register('./_threehook.mjs', import.meta.url);
  const A = await import('../public/js/armpose.js'); let up = true, big = 0;
  for (let u = 0; u < 1; u += 0.01) { const s = A.flipTurn(u + 0.01) - A.flipTurn(u); if (s <= 0) up = false; big = Math.max(big, s); }
  ok(Math.abs(A.flipTurn(0)) < 1e-9 && Math.abs(A.flipTurn(1) - 1) < 1e-9 && up, `once round, always onward, never faster than ${(big * 100 / L.FLIP_S * 360 / 60).toFixed(0)} degrees a frame`);
  ok(A.flipBall(0) === 0 && A.flipBall(1) === 0 && A.flipBall(0.4) === 1, 'a ball in the middle and an open body at both ends');
}
Date.now = realNow;
console.log(bad ? `\nFLIP FAIL (${bad})` : '\nFLIP PASS');
process.exit(bad ? 1 : 0);
