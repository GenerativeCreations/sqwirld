
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-leapcheck-'));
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
const { simulateJump, CLIENT } = await import('./_leapclient.mjs');

let passed = 0;
let failed = 0;
function check(cond, label) {
  if (cond) passed++;
  else { failed++; console.log(`  ✗ FAIL: ${label}`); }
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;

persistence.load();
buildZones(12345);
class FakeSock { constructor() { this.OPEN = 1; this.readyState = 1; } send() {} close() {} }
const auth = await persistence.authenticate('LeapCheck', 'leapcheck9', { fur: 3 });
const P = game.makeRuntimePlayer(auth.char);
S.players.set(P.id, P);
S.sockets.set(P.id, new FakeSock());
game.joinWorld(P);
const WALK = 7 * (1 + (P.totals.moveSpeed || 0));

// Put the server's body somewhere, grounded, with nothing carried over from the last case.
function standAt(zoneId, x, z, elev) {
  if (P.zone !== zoneId) { P.portalLockUntil = 0; game.placeInZone(P, zoneId); }
  Object.assign(P, {
    x, z, elev, dead: false, climbing: false, gliding: false, glideAnchorAt: 0, glideCeil: 0,
    airborneUntil: 0, leapUntil: 0, leapSpeed: 0, lastJumpAt: 0, sprinting: false, jumpArc: null, moveLag: 0,
    stamina: P.maxStamina, lastMoveAt: T,
  });
}
// Replay a simulated client's messages into the server at a fixed latency. Returns whether every
// move landed exactly where the client put it, and where the server ended.
function replay(sim, lat = 40) {
  const t0 = T;
  let movesOk = true;
  for (const { t, msg } of sim.msgs) {
    T = Math.max(T, t0 + t + lat);
    if (msg.t === 'jump' && msg.more !== undefined) game.handleJumpHold(P, msg.more);
    else if (msg.t === 'jump') game.handleJump(P, msg.charge, msg.dx, msg.dz);
    else if (msg.t === 'm') {
      game.handleMove(P, msg.d);
      if (Math.abs(P.x - msg.d[0]) > 1e-6 || Math.abs(P.z - msg.d[1]) > 1e-6) movesOk = false;
    } else if (msg.t === 'fell') game.handleFell(P, msg.drop, msg.y);
  }
  const l = sim.landed;
  const agrees = !!l && movesOk && near(P.x, l.x, 1e-6) && near(P.z, l.z, 1e-6) && near(P.elev, l.y, 0.021);
  return { movesOk, agrees };
}
const tile = (x, z) => D.worldToTile(x, z);

// ---------------------------------------------------------------------------------------------
console.log('1. the client numbers the arc bound is built from are the client\'s own');
{
  const main = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const dungeon = fs.readFileSync(new URL('../shared/dungeon.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('../server/game.js', import.meta.url), 'utf8');
  const has = (src, re) => re.test(src);
  check(has(main, /const JUMP_V = 5\.4;/) && L.ARC_JUMP_V === 5.4 && CLIENT.JUMP_V === 5.4, 'JUMP_V 5.4 (main.js = locomotion ARC_JUMP_V = the test client)');
  check(has(main, /const GRAVITY = 13;/) && L.ARC_GRAVITY === 13 && CLIENT.GRAVITY === 13, 'GRAVITY 13');
  check(has(main, /me\.jumpVel = JUMP_V;/) && has(main, /me\.charge = c; me\.jumpVel \+= HOLD_V \* dc;/) && has(main, /const c = holdCharge\(\(now - me\.jumpedAt\) \/ 1000\)/), 'the feet leave at JUMP_V on the press, and the hold adds HOLD_V by holdCharge (2026-12-31: no wind-up)');
  { // the hold's arc against the old charged one, a millisecond at a time: the same top, and never over the server's ceiling
    let y = 0, v = L.ARC_JUMP_V, c = 0, top = 0, over = 0; for (let t = 0; t < 1.3; t += 0.001) { const k = L.holdCharge(t); v += L.HOLD_V * (k - c) - 13 * 0.001; c = k; y += v * 0.001; top = Math.max(top, y); if (v < 0) over = Math.max(over, y - L.arcCeilingRise(L.arcLaunchVy(1), t - L.HOLD_HANG_S)); }
    const old = L.arcLaunchVy(1) ** 2 / 26; check(near(top, old, 0.03) && over <= 0, `held all the way it tops out where the charged jump did (${top.toFixed(3)} against ${old.toFixed(3)}), inside the server's arc`);
    check(L.holdCharge(0.07) === 0 && L.holdCharge(0.27) >= 0.999 && L.holdCharge(9) === 1, 'a tap of up to 70 ms is a plain hop; 270 ms is all of it');
  }
  check(has(main, /const BASE_SPEED = 7;/) && has(server, /const BASE_SPEED = 7;/) && CLIENT.BASE_SPEED === 7, 'BASE_SPEED 7 on both sides');
  check(has(main, /const SPRINT_MULT = 1\.6;/) && has(server, /const SPRINT_MULT = 1\.6;/) && CLIENT.SPRINT_MULT === 1.6, 'SPRINT_MULT 1.6 on both sides');
  check(has(main, /const dt = Math\.min\(clock\.getDelta\(\), 0\.1\);/) && CLIENT.DT_MAX === 0.1, 'the client clamps its frame at 0.1 s (the crouch-certainty margin is built on it)');
  check(has(main, /moveSendAccum > 1 \/ 15/) && CLIENT.SEND_S === 1 / 15 && near(L.ARC_PRE_RUN_S, 1 / 15 + L.ARC_FRAME_S, 1e-12), 'the move cadence is 1/15 s, and the pre-run allows it plus one frame');
  check(has(main, /airSurface\(store\.dungeon, store\.me\.x, store\.me\.z, Math\.max\(foot \+ 0\.25, prevFoot\), airOver \?\? store\.me\.y\)/) && has(dungeon, /h <= fromH \+ 0\.05/)
    && near(L.ARC_LAND_REACH, 0.25 + 0.05, 1e-12) && L.ARC_GROUND_EPS === 0.05, 'the landing test reaches 0.25 over the feet plus groundBelow\'s 0.05 (ARC_LAND_REACH), or 0.05 over the last frame\'s feet');
  check(has(main, /store\.me\.y \+= \(targetY - store\.me\.y\) \* Math\.min\(1, dt \* 14\)/) && CLIENT.SMOOTH_RATE === 14, 'the grounded height smooths at 14/s (the take-off height the fan allows for)');
  check(has(main, /const step = runSpeed \* \(inLeap \? \(store\.me\.hop \? 0 : LEAP_AIR_STEER\) : 1\) \* dt;/), 'the mid-air steer is the run speed (sprint included) times LEAP_AIR_STEER on a leap, the whole of it on a jump');
  check(has(main, /const v = Math\.max\(leapSpeed\(0\), lastRunSpeed\);/) && has(main, /const v = holdSpeed\(me\.leapRun, c\)/), 'the launch is max(a walk, the run it came off), and the hold brings it to holdSpeed: what arcAirSpeed and holdArc bound');
  check(near(L.ARC_CROUCH_SURE, L.CHARGE_CROUCH_START + 0.1 / 0.6, 1e-12), 'a charge is surely crouched a whole 0.1 s frame past CHARGE_CROUCH_START');
  // The bound's own shape.
  check(near(L.arcAirSpeed(1, 7, 1.6, true), 10.5 + 7 * 1.6 * L.LEAP_AIR_STEER, 1e-9) && near(L.arcAirSpeed(0, 7, 1.6, true), 11.2 + 1.68, 1e-9) && near(L.arcAirSpeed(1, 7, 1.6, false), 11.2, 1e-9),
    'air speed: a full leap 12.18 u/s (crouched launch + sprint steer), a tap leap 12.88 (the sprint it may carry), a jump 11.2');
  const vy = L.arcLaunchVy(1);
  let mono = true;
  for (let t = vy / L.ARC_GRAVITY; t < 3; t += 0.01) if (L.arcCeilingRise(vy, t + 0.01) > L.arcCeilingRise(vy, t) + 1e-12) mono = false;
  check(mono && near(L.arcCeilingRise(vy, 0), vy * vy / (2 * L.ARC_GRAVITY) + L.ARC_LAND_REACH, 1e-9), 'the ceiling is the apex (+ the landing reach) near the take-off and only falls after it');
}

// ---------------------------------------------------------------------------------------------
console.log('2. the honest client is the real one: it reproduces the leap plan\'s recorded table (section 3)');
{
  const W = 60, H = 6;
  const flat = { W, H, tiles: new Uint8Array(W * H).fill(1), heights: new Float32Array(W * H), bridges: new Float32Array(W * H).fill(-1), spawn: { tx: 1, ty: 3 }, exits: [], pois: {}, rooms: [], props: [] };
  // [name, charge, sprint held, steer, recorded distance in u]
  const rows = [['tap', 0.05, false, 'forward', 6.72], ['half', 0.49, false, 'forward', 9.11], ['full', 1, false, 'forward', 12.13],
    ['full, no steer', 1, false, 'none', 11.16], ['sprinting tap', 0.05, true, 'forward', 10.51], ['sprinting full', 1, true, 'forward', 13.16]];
  const zone = S.zones.get('drey');
  const real = zone.dungeon;
  zone.dungeon = flat;
  for (const [name, charge, sprint, steer, want] of rows) {
    const sim = simulateJump({ d: flat, start: { x: 5, z: 7, y: 0 }, dir: { x: 1, z: 0 }, charge, leap: true, runUpS: Math.max(0.5, charge * 0.6 + 0.2), sprint, steer, fps: 60 });
    const got = Math.hypot(sim.touch.x - sim.takeoff.x, sim.touch.z - sim.takeoff.z);
    check(near(got, want, 0.25), `leap table, flat ${name}: the test client leaps ${got.toFixed(2)} u, the recorded client ${want} u`);
    standAt('drey', 5, 7, 0);
    const r = replay(sim);
    check(r.agrees, `leap table, flat ${name}: the server takes every move and lands it exactly where the client did`);
  }
  zone.dungeon = real;
}

// ---------------------------------------------------------------------------------------------
console.log('3. the Drey\'s stalled-arc gap: stall arc (43,64..66) at 3 to Rill\'s post ring (51,67..) at 3');
{
  const zone = S.zones.get('drey');
  const roped = zone.dungeon;
  const L3 = (tx, ty) => D.layersAt(roped, tx, ty);
  check([64, 65, 66].every((ty) => L3(43, ty).includes(3)) && L3(51, 67).includes(3) && [44, 45, 46, 47, 48, 49, 50].every((tx) => !L3(tx, 65).some((h) => h > 0)),
    'the level: the stall arc\'s east edge at 3, Rill\'s ring at 3, open lawn between them north of the rope');
  const lip = 44 * D.TILE, ring = 51 * D.TILE;
  check(ring - lip === 14, `the gap is ${ring - lip} u lip to lip`);
  // THE GAP WITHOUT ITS BRIDGE: B7's eight rope cells taken out, so the only way across is the air.
  const ROPE = [[44, 66], [45, 66], [46, 66], [47, 66], [48, 66], [49, 66], [50, 66], [50, 67]];
  check(ROPE.every(([tx, ty]) => D.layersAt(roped, tx, ty).length === 2), 'rope bridge B7 is eight cells, (44..50, 66) and (50, 67)');
  const bare = { ...roped, bridges: Float32Array.from(roped.bridges) };
  for (const [tx, ty] of ROPE) bare.bridges[ty * bare.W + tx] = -1;
  const onRing = (x, z, y) => { const t = tile(x, z); return t.tx >= 51 && Math.abs(y - 3) < 0.05 && D.layersAt(roped, t.tx, t.ty).includes(3); };

  // 3a. HONEST: every way a client can leap or jump for the ring from the arc's edge falls short.
  zone.dungeon = bare;
  let best = 0;
  let honestOk = true;
  let honestAgree = true;
  const starts = [[43, 64], [43, 65], [43, 66]];
  const aims = [{ x: 102.05, z: 134.05 }, { x: 103, z: 136 }, { x: 103, z: 140 }];
  for (const [tx, ty] of starts) for (const aim of aims) for (const charge of [1, 0.5, 0]) for (const leap of [true, false]) for (const fps of [60, 30, 15]) {
    const s = D.tileToWorld(tx, ty);
    const dl = Math.hypot(aim.x - s.x, aim.z - s.z);
    const dir = { x: (aim.x - s.x) / dl, z: (aim.z - s.z) / dl };
    const sim = simulateJump({ d: bare, start: { x: s.x, z: s.z, y: 3 }, dir, charge, leap, runUpS: charge >= 1 ? 0.6 : 0.5, sprint: true, steer: 'forward', fps });
    if (!sim.landed) continue;
    if (onRing(sim.touch.x, sim.touch.z, sim.touch.y)) honestOk = false;
    best = Math.max(best, Math.hypot(sim.touch.x - sim.takeoff.x, sim.touch.z - sim.takeoff.z));
    standAt('drey', s.x, s.z, 3);
    if (!replay(sim).agrees) honestAgree = false;
  }
  check(honestOk, 'honest: no leap or jump from the stall arc lands on Rill\'s ring (3 starts x 3 aims x 3 charges x leap/jump x 60/30/15 fps)');
  check(honestAgree, 'honest: and the server lands every one of them exactly where the client did');
  // The long ones aimed down the ring's west side come down on the lawn UNDER it: past 3 by then.
  check(best > 12, `honest: the longest flight among them is ${best.toFixed(2)} u (the full leaps did fly), and none of it ends on the ring`);

  // THE CHEATS. `fly` drives a forged stream at 15 Hz toward `aim`, asking `ask` u a move, for
  // `ms` of fake clock, and returns the server's body.
  const A = { x: 87.55, z: 131.55 };  // the grounded limit of the arc's (43,65) corner: 0.45 inside both edges
  const RING = { x: 102.6, z: 134.6 }; // on Rill's ring cell (51,67)
  let track = [];   // how far from A the server had let the body get, after each move of the last flight
  const fly = (aim, ms, ask = 30, sprint = 1, since = 0) => {   // `since`: ms already gone since the launch (or the silence before it)
    track = [];
    for (let t = since; t < since + ms; t += 67) {
      T += 67; if (track.length) track.at(-1).far = Math.hypot(P.x - A.x, P.z - A.z);
      track.push({ t: t + 67, far: 0 });
      const dx = aim.x - P.x, dz = aim.z - P.z, dl = Math.hypot(dx, dz);
      const k = dl > 1e-9 ? Math.min(ask, dl) / dl : 0;
      game.handleMove(P, [P.x + dx * k, P.z + dz * k, 0, 1, sprint, 0]);
    }
  };
  const verdict = (label) => {
    const t = tile(P.x, P.z);
    return `${label}: ends at (${P.x.toFixed(2)}, ${P.z.toFixed(2)}) tile ${t.tx},${t.ty} on layer ${P.elev}`;
  };
  // WITH THE ROPE IN PLACE the flight is over a bridge. An honest arc that runs out of height over it lands ON it and
  // runs on to the ring, so ending there is no cheat; getting there sooner than an honest body could would be. (The
  // server used to drop such a flight through the planks onto the lawn, which this check then asked for.) What is
  // allowed: the farthest a body can be after t, flying at the leap's own cap until the arc can last no longer and
  // sprinting after that, times the 1.5 of slack handleMove gives every
  // move on the ground and in the air alike (so a forged flight gains nothing a forged run along the planks has not).
  const honestFar = (t, vy) => { const air = 2 * vy / L.ARC_GRAVITY + 0.2, cap = L.leapCapSpeed(L.leapSpeed(1), WALK), slack = 1.5, s = t / 1000; return slack * (cap * Math.min(s + 0.067, air) + CLIENT.BASE_SPEED * CLIENT.SPRINT_MULT * Math.max(0, s - air)); };
  const noSooner = () => track.slice(0, -1).every((q) => q.far <= honestFar(q.t, L.ARC_JUMP_V * 1.3) + 1e-6);
  for (const [dname, d] of [['rope removed', bare], ['rope in place', roped]]) {
    zone.dungeon = d;
    const overBridge = d === roped;
    // on the lawn, or (over the bridge) on the bridge's own height, no sooner than an honest body
    const fair = () => (overBridge ? (P.elev === 0 || (P.elev === 3 && noSooner())) : !onRing(P.x, P.z, P.elev) && P.elev === 0);
    for (const [kind, jump] of [['leap', () => game.handleJump(P, 1, 1, 0.1)], ['jump', () => game.handleJump(P, 1)]]) {
      // (i) THE WHOLE WINDOW AT 30 U A MOVE, then a landing report claiming the ring.
      standAt('drey', A.x, A.z, 3); P.sprinting = true; jump(); P.sprinting = false;
      fly(RING, 1500);
      game.handleFell(P, 0, 3);
      check(fair(), verdict(`${dname}, forged ${kind}, 30 u a move for the window, then claims the ring`));
      // (ii) THE SAME, BUT SILENT: no landing report, the window just closes (the tick puts it down).
      standAt('drey', A.x, A.z, 3); P.sprinting = true; jump(); P.sprinting = false;
      fly(RING, 1500);
      T = Math.max(T, P.airborneUntil) + 50;
      game.tick();
      check(fair(), verdict(`${dname}, forged ${kind}, silent over the ring until the window closes (tick)`));
      // ...and the first move after the window, if the tick has not run yet.
      standAt('drey', A.x, A.z, 3); P.sprinting = true; jump(); P.sprinting = false;
      fly(RING, 1500);
      T = Math.max(T, P.airborneUntil) + 50;
      game.handleMove(P, [P.x + 0.2, P.z + 0.2, 0, 1, 0, 0]);
      check(fair(), verdict(`${dname}, forged ${kind}, silent until the window closes, then walks on`));
      // (iii) A SECOND JUMP IN MID-AIR, to take off again from the held height: it leaves from the lawn.
      standAt('drey', A.x, A.z, 3); jump();
      fly({ x: 95, z: 130 }, 460); // over open lawn (47,65), clear of the rope's row
      jump();
      check(P.elev === 0, `${dname}, forged ${kind}: a second jump sent in mid-air over the lawn takes off from the lawn (layer ${P.elev}), not from the held 3`);
      fly(RING, 1500);
      game.handleFell(P, 0, 3);
      check(fair(), verdict(`${dname}, forged ${kind}: ...and the chain cannot reach the ring`));
    }
    // (iv) THE CARRY-IN: 0.6 s of silence at the lip, then a leap whose first move asks for 30 u.
    standAt('drey', A.x, A.z, 3); P.lastMoveAt = T; T += 600;
    P.sprinting = true; game.handleJump(P, 1, 1, 0.1); P.sprinting = false;
    const cap = L.leapCapSpeed(P.leapSpeed, WALK);
    T += 1;
    game.handleMove(P, [A.x + 30, A.z + 3, 0, 1, 1, 0]);
    const first = Math.hypot(P.x - A.x, P.z - A.z);
    check(first <= cap * (0.001 + J.ARC_CARRY_S) * 1.5 + 1e-6, `${dname}, carry-in: the leap's first move after 0.6 s of silence goes ${first.toFixed(2)} u, not the ${(cap * 0.6 * 1.5).toFixed(2)} u the silence used to buy`);
    fly(RING, 1500, 30, 1, 600);
    game.handleFell(P, 0, 3);
    check(fair(), verdict(`${dname}, carry-in then the window at 30 u a move`));
    check(!P.char.unlocks?.includes('treeform'), 'the cheater here is a ground squirrel (no treeform)');
    standAt('drey', A.x, A.z, 3); P.sprinting = true; game.handleJump(P, 1, 1, 0.1); P.sprinting = false;
    fly(RING, 400);
    game.handleGlide(P, 1, 3); game.handleGlide(P, 0);
    check(!!P.jumpArc && !P.gliding && !(P.glideAnchorAt > 0) && !J.arcGlided(P.jumpArc, P), `${dname}, glide switch: a ground squirrel's glide on, then off, mid-arc opens nothing and leaves the arc ballistic`);
    fly(RING, 1100, 30, 1, 400);
    game.handleFell(P, 0, 3);
    check(fair(), verdict(`${dname}, forged leap with a glide on/off mid-arc, then claims the ring`));
  }
  // (v) THE HIGHER LANDING: from the lawn at 0 beside stair S2, claim its 2.5 plank one tile over.
  // The flat cap took anything up to 2.65 over the take-off; the arc tops out at 1.9 + 0.3.
  zone.dungeon = roped;
  check(D.layersAt(roped, 38, 68).length === 1 && D.layersAt(roped, 38, 68)[0] === 0 && D.layersAt(roped, 39, 68).includes(2.5), 'the level: lawn at (38,68), stair S2\'s 2.5 plank over lawn at (39,68)');
  for (const charge of [0, 1]) {
    const s = D.tileToWorld(38, 68);
    standAt('drey', s.x, s.z, 0); game.handleJump(P, charge, 1, 0);
    fly({ x: 79.2, z: s.z }, 200);
    game.handleFell(P, 0, 2.5);
    check(P.elev === 0 && tile(P.x, P.z).tx === 39, `higher landing, charge ${charge}: a claim of the 2.5 plank from the lawn at 0 is refused (layer ${P.elev}); the old cap of 2.65 took it`);
  }
  // (vi) THE TAKE-OFF MUST BE GROUND, both ways. Honest first: a jittered landing move the clamp
  // cut short leaves the server a hair off the deck the client landed on, holding the deck's height
  // (the old code's right answer for the client one tile over). The client hops again in place: the
  // arc must leave from the deck, so the hop lands back on it.
  zone.dungeon = roped;
  {
    const deck = { x: 87.5, z: 131.3 };
    const sim = simulateJump({ d: roped, start: { x: deck.x, z: deck.z, y: 3 }, dir: { x: 1, z: 0 }, charge: 0, leap: false, runUpS: 0, sprint: false, steer: 'none', fps: 60 });
    standAt('drey', 88.25, 131.3, 3); // on the lawn tile (44,65), held at 3
    check(!D.layersAt(roped, 44, 65).includes(3), 'the server stands just off the stall arc, over lawn, still holding 3');
    const r = replay(sim);
    check(r.agrees && P.elev === 3, `honest: a hop in place from a held height one tile off the deck takes off from the deck and lands back on it (layer ${P.elev})`);
  }
  // ...and the forged side, over the gap with no rope: a second jump sent past the lip, in mid-air
  // at the held 3, is taken from the deck behind it (no farther out than a body can stand, 0.45
  // inside the lip) or, out of a body's reach of it, from the lawn: never from the air in front.
  // (With the rope in place the nearest place to stand is the rope's first cell, which is the bridge.)
  zone.dungeon = bare;
  for (const past of [0.3, 0.8]) {
    standAt('drey', A.x, A.z, 3); game.handleJump(P, 0);
    fly({ x: 88 + past, z: A.z }, 200, 1);
    T += 460;
    game.handleJump(P, 1, 1, 0);
    const a = P.jumpArc;
    const deckSide = a && a.x0 <= 88 - 0.45 + 1e-6 && P.elev === 3;
    check(deckSide || P.elev === 0, `forged: a second jump from ${(P.x - 88).toFixed(2)} u past the lip leaves from ${deckSide ? `the deck (x ${a.x0.toFixed(2)}, the lip at 88)` : `the lawn (layer ${P.elev})`}`);
    fly(RING, 1500);
    game.handleFell(P, 0, 3);
    check(!onRing(P.x, P.z, P.elev), verdict('...and that leap cannot reach the ring'));
  }
  zone.dungeon = roped;
  // (vii) THE BRIDGE STILL WORKS: a leap that comes down on the rope's far end is a leap onto the
  // bridge, which an honest arc reaches, and walking off it onto the ring is walking.
  standAt('drey', A.x, A.z, 3); P.sprinting = true; game.handleJump(P, 1, 1, 0.2); P.sprinting = false;
  fly({ x: 100.6, z: 134.6 }, 1000, 1);
  game.handleFell(P, 0, 3);
  check(tile(P.x, P.z).tx === 50 && P.elev === 3, verdict('rope in place, a leap onto the rope\'s last cell (50,67) at 3 stands'));
  fly(RING, 400, 30, 0);
  check(onRing(P.x, P.z, P.elev), verdict('...and walking off the rope onto Rill\'s ring is walking'));
  zone.dungeon = roped;
}

// ---------------------------------------------------------------------------------------------
console.log('4. the leap sweep: honest leaps and jumps off the reachable edges of every zone land where the client lands');
{
  let seed = 20260929;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]].map(([x, z]) => ({ x: x / Math.hypot(x, z), z: z / Math.hypot(x, z) }));
  const PER_ZONE = 3;
  const before = { ...J.arcStats };
  let sims = 0, landed = 0, agree = 0, leaps = 0, forcedSims = 0, forcedAgree = 0, loweredLeaps = 0, touched = 0, longFalls = 0;
  const zones = [...S.zones.keys()].filter((id) => S.zones.get(id)?.dungeon);
  for (const zid of zones) {
    const zone = S.zones.get(zid);
    const d = zone.dungeon;
    // Take-offs where a leap does something: a reachable (tile, layer) whose neighbour in the
    // heading is another layer, a drop, or a stack of them (the plan's sweep walked the same BFS).
    const cands = [];
    for (const [k, hs] of reachable(d).states) {
      const [tx, ty] = k.split(',').map(Number);
      for (const h of hs) for (let di = 0; di < 8; di++) {
        const Ln = D.layersAt(d, tx + Math.round(DIRS[di].x), ty + Math.round(DIRS[di].z));
        if (!Ln.some((y) => Math.abs(y - h) <= D.STEP_MAX) || Ln.length > 1) cands.push({ tx, ty, h, di });
      }
    }
    for (let i = 0; i < PER_ZONE && cands.length; i++) {
      const c = cands[Math.floor(rnd() * cands.length)];
      const w = D.tileToWorld(c.tx, c.ty);
      for (const charge of [0, 0.5, 1]) for (const leap of [true, false]) for (const sprint of [true, false]) for (const steer of ['forward', 'none']) for (const fps of [60, 15]) {
        const sim = simulateJump({ d, start: { x: w.x, z: w.z, y: c.h }, dir: DIRS[c.di], charge, leap, sprint, steer, fps, runUpS: charge >= 1 ? 0.6 : Math.max(0.25, charge * 0.6), phase: rnd() });
        sims++;
        if (!sim.landed) continue;
        landed++;
        if (leap) leaps++;
        standAt(zid, w.x, w.z, c.h);
        const s0 = { ...J.arcStats };
        const r = replay(sim);
        if (r.agrees) agree++;
        const acted = (k) => J.arcStats[k] > s0[k];
        if (acted('forced')) { forcedSims++; if (r.agrees) forcedAgree++; }
        if (leap && acted('lowered')) loweredLeaps++;
        // A disagreement the arc had any hand in. The one exception is a plain jump that outlives its
        // window (a long fall): main disagrees with the client on those too, and the branch only ever
        // brought the server nearer (plan section 10).
        if (!r.agrees) {
          if (['carry', 'clock', 'refused', 'snapped', 'forced'].some(acted) || (leap && acted('lowered'))) touched++;
          else if (acted('lowered')) longFalls++;
        }
      }
    }
  }
  const fired = (k) => J.arcStats[k] - before[k];
  console.log(`  ${zones.length} zones, ${sims} honest jumps simulated, ${landed} landed (${leaps} leaps); the server agreed exactly on ${agree}`);
  console.log(`  the bound acted: forced ${fired('forced')} (the client's own pop-up onto a ledge), lowered ${fired('lowered')} (a plain jump outliving its window)`);
  check(zones.length >= 27 && landed > 3000, `the sweep covers every zone (${zones.length}) and ${landed} landings`);
  check(fired('carry') === 0 && fired('clock') === 0 && fired('refused') === 0 && fired('snapped') === 0,
    `across the sweep the anti-cheat rules never fire on an honest client (carry ${fired('carry')}, clock ${fired('clock')}, refused ${fired('refused')}, snapped ${fired('snapped')})`);
  check(forcedAgree === forcedSims, `every forced landing (${forcedSims}) is exactly the client's own (${forcedAgree} agree)`);
  check(loweredLeaps === 0, `no honest leap outlives its window (${loweredLeaps} were brought down by it)`);
  // The disagreements that remain are the server's straight-line walk refusing a step the client
  // took by sliding along a wall, identical on main (plan section 10 has the side-by-side). What
  // matters here is that the arc had no hand in any of them.
  check(touched === 0, `no honest disagreement has the arc's hand in it (${touched}); ${landed - agree} disagree on main's rules alone, ${longFalls} of them long falls the arc brought nearer`);
}

Date.now = realNow;
console.log(`\n${passed} passed, ${failed} failed`);
console.log(failed ? 'LEAPCHECK FAIL' : 'LEAPCHECK PASS');
process.exit(failed ? 1 : 0);
