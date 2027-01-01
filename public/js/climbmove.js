// THE CLIENT'S HALF OF A LATCHED CLIMB (fix/climbing): the latch, the frame-by-frame prediction, the
// pull-up's playback and the snapshot reconcile, all on the SAME shared functions the server ticks
// with (shared/climbpath.js climbAdvance, climbPullPath, climbPullAt). The server still owns the
// position: this only predicts between snapshots so the climb moves smoothly, and every rule it
// predicts with is the one the server applies, so a reconcile only ever corrects latency.
//
// Pure in its arguments (a `me` object, a dungeon, a zone id, a clock), so test/climbaround.mjs can
// drive it headlessly beside the real server and hold the two together.
import { TILE, climbColumnAt, isClimbable, worldToTile } from '/shared/dungeon.js';
import { climbTrunkAt, climbAdvance, climbSettle, climbCellAt, climbPullPath, climbPullAt, climbLipExit, climbRoundTo, limbAt, ROUND_SPEED } from '/shared/climbpath.js';

export const CLIMB_SPEED = 3.2;           // must match server/game.js CLIMB_SPEED (up, down and round)
export const RECONCILE_PULL = 0.35;       // how much of a snapshot's correction a frame takes at once
export const RECONCILE_SNAP = 1.5;        // past this the snapshot simply wins (a real desync)

export function climbStateOfMe(me) {
  return { x: me.x, z: me.z, rot: me.rot || 0, elev: me.y || 0, tx: me.climbCol.tx, ty: me.climbCol.ty, from: Number.isFinite(me.climbFrom) ? me.climbFrom : (me.y || 0) };
}

// The cell a climber at (x, z) is most likely holding, when the server did not say (an older
// server): the nearest climbable cell within a tile.
function guessCell(d, x, z, elev) {
  const here = worldToTile(x, z);
  let best = null, bestD = Infinity;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const tx = here.tx + dx, ty = here.ty + dy;
    if (!isClimbable(d, tx, ty)) continue;
    const t = climbTrunkAt(d, tx, ty);
    const c = t && climbCellAt(d, t, x, z, elev);
    const dd = Math.abs(dx) + Math.abs(dy);
    if (c && dd < bestD) { bestD = dd; best = c; }
  }
  return best;
}

// {ev, k:'climb', on:1} without a pull: the server latched us at (x, z, elev) holding cell `c`.
export function applyLatch(me, ev, d, zoneId) {
  me.climbing = true;
  me.climbPull = null;
  if (Number.isFinite(ev.x)) { me.x = ev.x; me.z = ev.z; me.y = ev.elev || 0; }
  me.climbFrom = Number.isFinite(ev.from) ? ev.from : (me.y || 0);
  let cell = Array.isArray(ev.c) ? { tx: ev.c[0], ty: ev.c[1] } : null;
  if (!d) { me.climbCol = cell; return; }
  if (!cell || !climbColumnAt(d, cell.tx, cell.ty)) cell = guessCell(d, me.x, me.z, me.y || 0);
  me.climbCol = cell;
  if (cell) {
    const t = climbTrunkAt(d, cell.tx, cell.ty, zoneId);
    if (t) me.rot = climbSettle(t, me.x, me.z, me.y || 0).rot;   // squared to the bark, as the server is
  }
}

// {ev, k:'climb', on:1, pull:[x0, z0, e0, x1, z1, e1]}: the server started a pull-up. Play the same
// path from the same two ends, from now.
export function applyPull(me, pull, now) {
  const [x0, z0, e0, x1, z1, e1] = pull;
  const g = me.climbPull;   // already on the way (overTheLip): the server agrees, so it carries on
  if (g && g.asked && Math.hypot(g.path.to.x - x1, g.path.to.z - z1, g.path.to.elev - e1) < 0.6) { g.asked = 0; return; }
  // …or it chose the next tile along: the move under way bends to that one, and does not begin again
  if (g && g.asked) { g.path = climbPullPath(g.path.from, { x: x1, z: z1, elev: e1 }); g.asked = 0; return; }
  me.climbPull = { path: climbPullPath({ x: x0, z: z0, elev: e0 }, { x: x1, z: z1, elev: e1 }), t0: now };
  me.x = x0; me.z = z0; me.y = e0;
}

export const ASK_MS = 110, ASK_FOR_MS = 900;
// Started here, it runs ahead of the server by the trip there and a tick, so it takes that much longer: it lands as the server
// says so, and does not stand waiting on the platform first.
export const ASKED_S = 0.18;
export function pullU(g, now) { return Math.max(0, Math.min(1, (now - g.t0) / 1000 / (g.path.T + (g.mine ? ASKED_S : 0)))); }
// THE LEDGE GRAB (main.js grabLedge): the same pull-up, begun in the air. No answer, or no: the fall goes on from where it was.
export function startLedge(me, pull, now) {
  me.climbing = true; me.climbDir = 0; me.climbCol = null; me.climbRound = null; me.climbPull = null;
  applyPull(me, pull, now);
  Object.assign(me.climbPull, { asked: now, mine: true, ledge: true });
}
export function dropLedge(me, now) {
  const g = me.climbPull; if (!g || !g.ledge) return;
  me.climbPull = null; me.climbing = false; me.x = g.path.from.x; me.z = g.path.from.z; me.y = g.path.from.elev; me.rot = me.rot || 0;
  me.jumping = true; me.jumpVel = 0; me.jumpY = 0; me.fallFrom = me.y; me.noLedgeUntil = now + 700;
}
export function overTheLip(me, d, zoneId, dir, now) {
  const g = me.climbPull;
  if (g && g.ledge) { if (g.asked && now - g.t0 > ASK_FOR_MS) dropLedge(me, now); return false; }
  if (g) {
    if (!g.asked) return false;
    if (now - g.t0 > ASK_FOR_MS) { me.climbPull = null; me.x = g.path.from.x; me.z = g.path.from.z; me.y = g.path.from.elev; me.lipNoUntil = now + 1500; return false; }
    if (now - g.asked < ASK_MS) return false;
    g.asked = now; return true;
  }
  if (dir !== 'up' || now < (me.lipNoUntil || 0)) return false;
  const lip = lipOfMe(me, d, zoneId);
  if (!lip) return false;
  applyPull(me, [me.x, me.z, me.y || 0, lip.x, lip.z, lip.elev], now);
  me.climbPull.asked = now; me.climbPull.mine = true;
  return true;
}

export function applyRound(me, ev, now) {
  me.climbing = true; me.climbDir = 0; me.climbRound = ev.round;
  me.climbCol = { tx: ev.c[0], ty: ev.c[1] }; me.climbFrom = ev.from;
  me.climbPull = null; me.rounds = (me.rounds || 0) + 1;
  const [x0, z0, e0, x1, z1, e1] = ev.pull;
  me.climbPull = { path: climbPullPath({ x: x0, z: z0, elev: e0 }, { x: x1, z: z1, elev: e1 }, true), t0: now, round: true };
  me.x = x0; me.z = z0; me.y = e0;
}
// May the squirrel standing at `me` ask for it: is there a branch round the trunk it is pushing into? (The server decides again.)
export function roundAhead(me, d, zoneId, fx, fz) {
  if (!d) return null;
  const t = worldToTile(me.x, me.z);
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (dx * fx + dy * fz <= 0 || !climbColumnAt(d, t.tx + dx, t.ty + dy)) continue;
    const r = climbRoundTo(d, climbTrunkAt(d, t.tx + dx, t.ty + dy, zoneId), me.x, me.z, me.y || 0, fx, fz);
    if (r) return r;
  }
  return null;
}

// THE PUSH THAT CARRIED YOU OVER IS NOT A WALK BACK. Up is still held as the body lands, and read as a walk it turned the
// sqwirl straight round to face the trunk it had just climbed (the climbing critic: "a double turn after the exit"). So for a
// moment after a pull-up the same push, where it points back the way it came, is let go by. Any other push walks at once.
export const OVER_MS = 450;
export function pushedOver(me, ix, iz, basis, now) {
  if (me.climbPull) { me.overAt = now; me.overX = ix; me.overZ = iz; return false; }
  if (!me.overAt) return false;
  const len = Math.hypot(ix, iz), was = Math.hypot(me.overX, me.overZ);
  if (now - me.overAt > OVER_MS || !len || !was || (ix * me.overX + iz * me.overZ) / (len * was) < 0.94) { me.overAt = 0; return false; }
  const wx = basis.r.x * ix + basis.f.x * iz, wz = basis.r.z * ix + basis.f.z * iz;
  return (wx * Math.sin(me.rot) + wz * Math.cos(me.rot)) / Math.hypot(wx, wz) < 0.25;
}

export const ROUND_ASK_MS = 160, ROUND_ASK_FOR_MS = 1600;
export function carriedOut(me, ix, iz, d, zoneId, basis, now) {
  const len = Math.hypot(ix, iz), k = me.pushWas, same = !!(len && k && (ix * k[0] + iz * k[1]) / (len * Math.hypot(k[0], k[1])) >= 0.94);
  if (!same) { me.pushWas = len ? [ix, iz] : null; me.rounds = 0; me.carry = null; me.askedRound = 0; }
  if (me.climbPull && !me.climbPull.round) { me.cameUp = true; me.outView = null; me.carry = null; return null; }
  if (me.climbing) { me.cameUp = false; me.outView = null; me.carry = null; return null; }
  if (me.cameUp) {
    me.cameUp = false;
    const on = d && limbAt(d, me.x, me.z, me.y || 0);
    // (a lower branch is a rung on the way: the held push goes back to the bark and on up, at once)
    if (on && same && on.l[5] <= (on.tree.seat ?? 0) - 0.5) me.overAt = 0;
    if (on && on.l[5] > (on.tree.seat ?? 0) - 0.5) {
      const [lx, ly, dx, dz, n] = on.l;
      me.outView = Math.atan2(dx, dz) + Math.PI;
      if (same) me.carry = { x: (lx + 0.5) * TILE, z: (ly + 0.5) * TILE, dx, dz, n, round: !on.up && !me.rounds && branchUp(me, d, zoneId, on), at: now };
    }
  }
  const c = me.carry;
  if (!c || !same) return null;
  if (c.round) {
    if (now - c.at > ROUND_ASK_FOR_MS) c.round = false;            // the server said no: out along this one, then
    else if (now - (me.askedRound || 0) < ROUND_ASK_MS) return 'wait';
    else { me.askedRound = now; return 'round'; }
  }
  if (me.outView == null) return basis.f;                          // the view has come about: the push is straight ahead
  const s = Math.max(0, (me.x - c.x) * c.dx + (me.z - c.z) * c.dz), wx = c.x + c.dx * (s + 2.4) - me.x, wz = c.z + c.dz * (s + 2.4) - me.z, L = Math.hypot(wx, wz) || 1;
  return s > c.n * TILE ? { x: c.dx, z: c.dz } : { x: wx / L, z: wz / L };   // along the middle of the branch
}
// Is the way round from this branch to one that leads up?
function branchUp(me, d, zoneId, on) {
  const r = climbRoundTo(d, climbTrunkAt(d, on.tree.tx, on.tree.ty, zoneId), me.x, me.z, me.y || 0, -on.l[2], -on.l[3]);
  return !!r && !!limbAt(d, r.to.x, r.to.z, r.to.elev)?.up;
}

// THE WALL-JUMP'S KICK, played (fix/climbing, the climb audit's bug 3). The server kicks the body off
// the bark at once and says where it ended (`x`, `z`) and where it left the bark (`fx`, `fz`). The
// client's own position is the kick's END straight away, so the move reports it sends from here on
// start where the server's body is and never drag it back; only the DRAWN body starts on the bark
// and travels out to it over KICK_MS (main.js adds kickOffset to the body's position), so the kick
// reads as a kick rather than a jump cut.
export const KICK_MS = 260;
// The body turns to the platform as its chest comes over the edge, not on the pull-up's first frame.
// `e` (the entity) keeps which way round it is turning, so a half turn does not change its mind on the way.
export function heaveYaw(e, to, u) {
  const from = e.barkYaw;
  if (!Number.isFinite(from)) return to;
  const q = Math.max(0, Math.min(1, (u - 0.15) / 0.5)), near = u > (e.heaveU ?? 2) ? e.heaveBy : 0;
  e.heaveBy = near + Math.atan2(Math.sin(to - from - near), Math.cos(to - from - near)); e.heaveU = u;
  return from + e.heaveBy * q * q * (3 - 2 * q);
}
export function applyKick(me, ev, now) {
  if (Number.isFinite(ev.x)) { me.x = ev.x; me.z = ev.z; me.y = ev.elev || 0; }
  me.kick = Number.isFinite(ev.fx) && Number.isFinite(ev.fz) ? { dx: ev.fx - me.x, dz: ev.fz - me.z, t0: now } : null;
}
// How far the drawn body still trails its position at `now`: the whole kick at its start, nothing
// once it has played (ease-out, so it leaves the bark fast and settles).
export function kickOffset(me, now) {
  const k = me.kick;
  if (!k) return { x: 0, z: 0 };
  const u = (now - k.t0) / KICK_MS;
  if (u >= 1) { me.kick = null; return { x: 0, z: 0 }; }
  const left = (1 - Math.max(0, u)) ** 2;
  return { x: k.dx * left, z: k.dz * left };
}

// One frame of a latched climber. `dir` is what the keys say ('up' | 'down' | 'left' | 'right' | 0),
// already forced to 'down' at an empty bar (the server's own rule). Returns how far the body moved.
export function predictClimb(me, d, zoneId, dir, dt, now) {
  const x0 = me.x, z0 = me.z, y0 = me.y || 0;
  me.climbStep = null;
  if (me.climbPull) {
    const p = me.climbPull.path;
    const at = climbPullAt(p, pullU(me.climbPull, now) * p.T);
    me.x = at.x; me.z = at.z; me.y = at.elev;
    if (me.climbPull.round && at.done) { me.climbPull = null; return 0; }   // on the bark: round from the next frame on
    if (!me.climbPull.round && Math.hypot(p.to.x - p.from.x, p.to.z - p.from.z) > 0.05) me.rot = Math.atan2(p.to.x - p.from.x, p.to.z - p.from.z);
    return Math.hypot(me.x - x0, me.z - z0, me.y - y0);
  }
  if (!d || !me.climbCol || !climbColumnAt(d, me.climbCol.tx, me.climbCol.ty)) return 0;
  const t = climbTrunkAt(d, me.climbCol.tx, me.climbCol.ty, zoneId);
  if (!t) return 0;
  const r = climbAdvance(d, t, climbStateOfMe(me), me.climbRound || dir, dt, CLIMB_SPEED, me.climbRound ? ROUND_SPEED : undefined);
  me.climbStep = { x: r.x - me.x, y: r.elev - (me.y || 0), z: r.z - me.z };   // its own step: what turns the body (main.js), not the server's small corrections
  me.x = r.x; me.z = r.z; me.y = r.elev; me.rot = r.rot; me.climbCol = { tx: r.tx, ty: r.ty };
  // a branch landed on, a platform pushed onto, the foot: the server starts the move, the client waits
  return Math.hypot(me.x - x0, me.z - z0, me.y - y0);
}

// A snapshot while latched. The server's spot trails ours by the round trip, so a small difference
// is taken a share at a time and the body put back on the path; a large one is a real desync and the
// server's spot wins. During a pull-up both sides walk one path from one start, so it is left alone.
export function reconcileClimb(me, x, z, elev, d, zoneId) {
  if (me.climbPull) return;
  const err = Math.hypot(x - me.x, z - me.z, elev - (me.y || 0));
  if (!(err <= RECONCILE_SNAP) || !me.climbCol || !d) { me.x = x; me.z = z; me.y = elev; }
  else {
    me.x += (x - me.x) * RECONCILE_PULL;
    me.z += (z - me.z) * RECONCILE_PULL;
    me.y = (me.y || 0) + (elev - (me.y || 0)) * RECONCILE_PULL;
  }
  if (!d) return;
  const cell = me.climbCol && climbColumnAt(d, me.climbCol.tx, me.climbCol.ty) ? me.climbCol : guessCell(d, me.x, me.z, me.y || 0);
  if (!cell) return;
  const t = climbTrunkAt(d, cell.tx, cell.ty, zoneId);
  if (!t) return;
  const s = climbSettle(t, me.x, me.z, me.y || 0);
  me.x = s.x; me.z = s.z; me.rot = s.rot;
  me.climbCol = climbCellAt(d, t, me.x, me.z, me.y || 0, cell) || cell;
}

// The platform or branch a latched climber is at the lip of right now, for the cue (null if none).
export function lipOfMe(me, d, zoneId) {
  if (!d || !me.climbing || me.climbPull || !me.climbCol || !climbColumnAt(d, me.climbCol.tx, me.climbCol.ty)) return null;
  const t = climbTrunkAt(d, me.climbCol.tx, me.climbCol.ty, zoneId);
  return t ? climbLipExit(d, t, climbStateOfMe(me)) : null;
}
