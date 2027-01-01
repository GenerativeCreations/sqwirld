// AN HONEST CLIENT, FRAME BY FRAME (fix/leap-landing-check). A port of the parts of
// public/js/main.js that decide where a jumping squirrel is and what it tells the server: the
// grounded run-up (the ledge bumper, the smoothed me.y), the launch (the momentum rule, launch),
// the push that goes on while Jump is held (holdJump), the mid-air run block (the steer: full air control on
// a plain jump, LEAP_AIR_STEER of it on a leap), the leap's impulse block, the vertical block (the
// arc, the swept landing test, the touchdown flush of {t:'m'} then {t:'fell'}, the rescue), and the
// 1/15 s move cadence. Same order within a frame as main.js, same shared helpers
// (shared/dungeon.js canMoveTo / resolveHeight / groundBelow / findLandingSpot / tileSlowMultAt).
//
// It does not talk to a server. It returns the messages it would have sent, stamped with the
// client clock, so a test can replay them into the real server/game.js and hold the server to
// landing exactly where this client did. What it leaves out is what cannot move a jump: rendering,
// the camera, the pose, sound, and the inputs a jump does not read.
//
// The frame is the one knob main.js does not fix: `fps` sets dt (main.js clamps it at 0.1).

import { airMoveTo, airSurface, headStops, canMoveTo, resolveHeight, findLandingSpot, tileSlowMultAt } from '../shared/dungeon.js';
import { hopAhead, hopSpeed, HOP_LOW, HOP_FLIP_UP } from '../shared/hopaim.js';
import { ledgeAhead, GRAB_VY, GRAB_FALL } from '../shared/ledge.js';
import { flipVy, flipLeapK, leapSpeed, LEAP_AIR_STEER, HOLD_DEAD_S, HOLD_S, HOLD_V, holdCharge, holdSpeed } from '../shared/locomotion.js';

// main.js, restated (test/leapcheck.mjs pins every one of these to main.js's own text).
export const CLIENT = {
  BASE_SPEED: 7, SPRINT_MULT: 1.6, JUMP_V: 5.4, GRAVITY: 13,
  SEND_S: 1 / 15, DT_MAX: 0.1, LAND_SWEEP: 0.25, SMOOTH_RATE: 14, FALL_CONVERT: 1.2,
};

const r3 = (v) => Math.round(v * 1000) / 1000;

// One simulated jump. Returns { msgs: [{t, msg}], landed: {x, z, y} | null, why, takeoff, touch }:
// `landed` is after the client's rescue, `touch` the touchdown point before it, `takeoff` the launch.
//   d          the zone's dungeon           zoneFell   the zone's fall data (store.zoneFell), or null
//   start      {x, z}: where the body stands (grounded) when the run-up begins
//   dir        {x, z}: unit heading of the run-up and of the leap
//   charge     0..1: how much of the hold's push it gets (0 = a tap, 1 = held all the way)
//   leap       true: a direction is held at the press; false: a plain jump
//   runUpS     seconds of run-up before the launch
//   sprint     the sprint key is held throughout
//   steer      'forward' (keep holding the heading in the air) or 'none' (let go at launch)
//   fps        frame rate; phase: the send cadence's starting accumulator (0..1 of an interval)
//   walk       BASE_SPEED * (1 + gear moveSpeed)
//   grab       true: a ledge just out of reach is caught (main.js grabLedge); ends there, why 'grabbed', landed = the spot pulled up onto
//   flipAt     seconds after the launch that Jump is tapped again (main.js flipJump), or null; flipDir a heading held then
export function simulateJump({ d, zoneFell = null, start, dir, charge, leap, runUpS, sprint, steer, fps, phase = 0, walk = CLIENT.BASE_SPEED, t0 = 0, maxAirS = 4, flipAt = null, flipDir = null, grab = false }) {
  const dt = Math.min(1 / fps, CLIENT.DT_MAX);
  const msgs = [];
  const me = { x: start.x, z: start.z, y: resolveHeight(d, start.x, start.z, 0) ?? 0, jumping: false, jumpY: 0, jumpVel: 0, leaping: false, leapVx: 0, leapVz: 0, fallFrom: null, charge: 0, holding: false, rot: Math.atan2(dir.x, dir.z) };
  if (Number.isFinite(start.y)) me.y = start.y;
  let now = t0;
  let accum = phase * CLIENT.SEND_S;
  let lastSent = null;
  let lastRunSpeed = 0;
  let moving = false;
  // main.js F28's carried snapped layer (standLayer / standLayerY / standLayerH), restated.
  let stand = null, standY = NaN;
  const standH = () => (stand !== null && me.y === standY ? stand : (resolveHeight(d, me.x, me.z, me.y) ?? me.y));
  let sprinting = false;
  const send = (msg) => msgs.push({ t: now, msg });
  const sendMove = () => {
    const m = { t: 'm', d: [me.x, me.z, me.rot, moving ? 1 : 0, sprinting ? 1 : 0, 0] };
    send(m);
    lastSent = { x: me.x, z: me.z, rot: me.rot, moving, sprinting };
    accum = 0;
  };
  // How long Jump stays down: long enough for the push to come to `charge`.
  const c = Math.max(0, Math.min(1, charge));
  const holdMs = c > 0 ? (HOLD_DEAD_S + HOLD_S * c) * 1000 : 0;
  const launchAt = t0 + runUpS * 1000;
  let launched = false, flipped = false, wentUp = 0;
  let takeoff = null;
  const launch = () => {
    takeoff = { x: me.x, z: me.z, y: me.y };
    me.charge = 0; me.holding = c > 0;
    me.jumping = true;
    me.jumpVel = CLIENT.JUMP_V;
    me.fallFrom = me.y;
    if (leap) {
      const v = me.run = Math.max(leapSpeed(0), lastRunSpeed);
      me.leaping = true; me.leapVx = dir.x * v; me.leapVz = dir.z * v;
      me.rot = Math.atan2(dir.x, dir.z); me.hop = hopAhead(d, me.x, me.z, me.y, dir.x, dir.z);
      send({ t: 'jump', dx: r3(dir.x), dz: r3(dir.z) });
    } else {
      me.leaping = false; me.leapVx = 0; me.leapVz = 0; me.hop = null;
      send({ t: 'jump' });
    }
    launched = true; wentUp = now;
  };
  const endHold = () => { if (me.holding) { me.holding = false; if (me.charge > 0 && me.jumping) send({ t: 'jump', more: r3(me.charge) }); } };
  const holdJump = () => {                                   // main.js holdJump, frame for frame
    if (!me.holding) return;
    if (!me.jumping || me.jumpVel <= 0) { endHold(); return; }
    const k = Math.min(c, holdCharge((now - wentUp) / 1000)), dk = k - me.charge;
    if (dk > 0) {
      me.charge = k; me.jumpVel += HOLD_V * dk;
      if (me.hop && k > 0.35 && me.hop.top - me.y < HOP_LOW) me.hop = null;
      if (me.leaping) { const v = holdSpeed(me.run, k) / (Math.hypot(me.leapVx, me.leapVz) || 1); me.leapVx *= v; me.leapVz *= v; }
    }
    if (k >= 1 || now - wentUp >= holdMs) endHold();
  };
  const flip = () => {                                       // main.js flipJump, frame for frame
    flipped = true; endHold();
    me.jumpVel = flipVy(me.jumpVel);
    sendMove();
    if (flipDir) {
      if (me.leaping) { const v = me.hop ? me.run : Math.hypot(me.leapVx, me.leapVz); me.leapVx = flipDir.x * v; me.leapVz = flipDir.z * v; me.rot = Math.atan2(flipDir.x, flipDir.z); }
      dir = flipDir;
      send({ t: 'jump', air: 1, dx: r3(flipDir.x), dz: r3(flipDir.z) });
    } else send({ t: 'jump', air: 1 });
    if (me.leaping) { const k = flipLeapK(Math.hypot(me.leapVx, me.leapVz)); me.leapVx *= k; me.leapVz *= k; me.hop = hopAhead(d, me.x, me.z, me.y, Math.sin(me.rot), Math.cos(me.rot), HOP_FLIP_UP); }
  };
  // In the air: the surface it flies over, and where the feet are (main.js airOver / airRefH / airFoot).
  let over = null;
  const airRef = () => (over === null ? me.y : Math.max(me.y, over));
  const stepMove = (fromX, fromZ, nx, nz, refH, canDrop, canLeap) => {
    const foot = me.jumping ? me.y + me.jumpY : undefined;
    const go = (x, z) => (me.jumping ? airMoveTo : canMoveTo)(d, fromX, fromZ, x, z, 0.45, refH, canDrop, canLeap, foot);
    if (go(nx, nz)) { me.x = nx; me.z = nz; }
    else if (nx !== fromX && go(nx, fromZ)) { me.x = nx; }
    else if (nz !== fromZ && go(fromX, nz)) { me.z = nz; }
  };
  const maxFrames = Math.ceil((runUpS + maxAirS) * fps) + 10;
  for (let f = 0; f < maxFrames; f++) {
    // A key release lands between frames: before this frame's run block.
    if (!launched && now >= launchAt) launch();
    if (flipAt !== null && launched && me.jumping && !flipped && now >= wentUp + flipAt * 1000) flip();
    now += dt * 1000;
    moving = false; sprinting = false; lastRunSpeed = 0;
    // THE RUN BLOCK. On the ground it runs the heading; in the air it runs only if steering.
    const input = !me.jumping || steer === 'forward';
    if (input) {
      const refH = me.jumping ? airRef() : standH();
      sprinting = sprint;
      const tileSlow = tileSlowMultAt(d, me.x, me.z, refH);
      const runSpeed = walk * (sprinting ? CLIENT.SPRINT_MULT : 1) * tileSlow;
      lastRunSpeed = runSpeed;
      const inLeap = me.leaping && me.jumping;
      const step = runSpeed * (inLeap ? (me.hop ? 0 : LEAP_AIR_STEER) : 1) * dt;
      stepMove(me.x, me.z, me.x + dir.x * step, me.z + dir.z * step, refH, me.jumping, me.jumping && !!zoneFell);
      if (!inLeap) me.rot = Math.atan2(dir.x, dir.z);
      moving = true;
    }
    // THE LEAP'S IMPULSE, walked the same way.
    if (me.leaping && me.jumping) {
      if (me.hop) {
        const hx = me.hop.x - me.x, hz = me.hop.z - me.z, far = Math.hypot(hx, hz) || 1;
        if (steer === 'forward' && far > 0.3 && (dir.x * hx + dir.z * hz) / far < 0.6) { me.hop = null; const h = Math.atan2(me.leapVx, me.leapVz); me.leapVx = Math.sin(h) * me.run; me.leapVz = Math.cos(h) * me.run; }
        else { const v = hopSpeed(me.hop, me.x, me.z, me.y + me.jumpY, me.jumpVel, CLIENT.GRAVITY, me.run); me.leapVx = hx / far * v; me.leapVz = hz / far * v; }
      }
      stepMove(me.x, me.z, me.x + me.leapVx * dt, me.z + me.leapVz * dt, airRef(), true, !!zoneFell);
      moving = true;
    }
    // THE HOLD: the push goes on.
    holdJump();
    // THE LEDGE GRAB, ahead of it (main.js grabLedge).
    if (grab && me.jumping && me.jumpVel <= GRAB_VY && me.jumpVel >= -GRAB_FALL && (steer === 'forward' || me.leaping)) {
      const foot = me.y + me.jumpY, to = ledgeAhead(d, me.x, me.z, foot, dir.x, dir.z);
      if (to && foot + Math.max(0, me.jumpVel) ** 2 / (2 * CLIENT.GRAVITY) <= to.y - 0.05) {
        sendMove(); send({ t: 'climb', a: 'ledge', at: [r3(to.x), r3(to.z), r3(to.y), r3(foot)] });
        return { msgs, landed: { x: to.x, z: to.z, y: to.y }, why: 'grabbed', takeoff, foot, flipped };
      }
    }
    // THE VERTICAL BLOCK.
    if (me.jumping) {
      me.jumpVel -= CLIENT.GRAVITY * dt;
      const prevFoot = me.y + me.jumpY;
      me.jumpY += me.jumpVel * dt;
      let foot = me.y + me.jumpY;
      const below = over = airSurface(d, me.x, me.z, Math.max(foot + CLIENT.LAND_SWEEP, prevFoot), over ?? me.y);
      if (me.jumpVel > 0) {
        if (below !== null && foot < below) { me.jumpY = below - me.y; foot = below; }
        else if (headStops(d, me.x, me.z, foot, below) !== null) me.jumpVel = 0;
      }
      if (below === null && zoneFell && foot < zoneFell.voidY) return { msgs, landed: null, why: 'fellThrough', takeoff };
      if (me.jumpVel <= 0 && below !== null && foot <= below) {
        const drop = (me.fallFrom ?? me.y) - below;
        me.y = below; me.jumpY = 0; me.jumpVel = 0; me.jumping = false; over = null; me.fallFrom = null;
        me.leaping = false;
        const touch = { x: me.x, z: me.z, y: below };
        sendMove(); // THE TOUCHDOWN HANDSHAKE: position, then the layer, then the rescue
        send({ t: 'fell', drop: Math.round(Math.max(0, drop) * 10) / 10, y: r3(below) });
        const rescue = findLandingSpot(d, me.x, me.z, me.y);
        if (rescue) { me.x = rescue.x; me.z = rescue.z; me.y = resolveHeight(d, me.x, me.z, me.y) ?? me.y; }
        return { msgs, landed: { x: me.x, z: me.z, y: me.y }, why: 'landed', takeoff, touch };
      }
    } else {
      // main.js F28: the grounded layer is resolved from the CARRIED snapped layer (standH), not from
      // the eased me.y, and carried to the next frame while me.y is still the value it left.
      const targetY = resolveHeight(d, me.x, me.z, standH());
      if (targetY === null) return { msgs, landed: null, why: 'void', takeoff };
      if (me.y - targetY > CLIENT.FALL_CONVERT) return { msgs, landed: null, why: 'walkedOff', takeoff }; // not a jump this sim studies
      me.y += (targetY - me.y) * Math.min(1, dt * CLIENT.SMOOTH_RATE);
      stand = targetY; standY = me.y;
    }
    // THE MOVE CADENCE.
    accum += dt;
    if (accum > CLIENT.SEND_S) {
      accum = 0;
      if (!lastSent || me.x !== lastSent.x || me.z !== lastSent.z || me.rot !== lastSent.rot || moving !== lastSent.moving || sprinting !== lastSent.sprinting) sendMove();
    }
    if (launched && !me.jumping) break;
  }
  return { msgs, landed: null, why: launched ? 'noLanding' : 'noLaunch', takeoff };
}
