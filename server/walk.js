import { nearSolid } from '../shared/solids.js';
import { canMoveTo, resolveHeight, worldToTile, TILE } from '../shared/dungeon.js';
import { routeTo, tileSpot, wayRound, mobHeightAt, quarryHeightAt, sameSurface, legsKey, MOVER_R } from './reach.js';

const REPLAN_MS = 1500;   // a route is walked this long before it is looked at again
const CAUGHT_S = 2;
const STUCK_S = 0.25;     // this long without closing in counts as stuck

// The height a body at height `h` has after stepping to (bx,bz), or null when it cannot.
function stepHeight(d, ax, az, h, bx, bz) {
  return canMoveTo(d, ax, az, bx, bz, MOVER_R, h) ? resolveHeight(d, bx, bz, h) : null;
}

function moved(c, x, z, h) {
  c.x = c.hx = x;
  c.z = c.hz = z;
  c.h = h;
}

// Put a body on the layer nearest `elev` where it stands (a companion arriving beside its owner).
export function standOn(d, c, elev) {
  const h = resolveHeight(d, c.x, c.z, elev || 0);
  if (h !== null) moved(c, c.x, c.z, h);
}

// One step in a straight line, sliding along one axis when the diagonal is blocked.
export function stepToward(d, c, tx, tz, speed, dt) {
  const dx = tx - c.x, dz = tz - c.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.05) return;
  const step = Math.min(dist, speed * dt);
  const nx = c.x + (dx / dist) * step;
  const nz = c.z + (dz / dist) * step;
  const from = mobHeightAt(d, c);
  let h;
  if ((h = stepHeight(d, c.x, c.z, from, nx, nz)) !== null) moved(c, nx, nz, h);
  else if ((h = stepHeight(d, c.x, c.z, from, nx, c.z)) !== null) moved(c, nx, c.z, h);
  else if ((h = stepHeight(d, c.x, c.z, from, c.x, nz)) !== null) moved(c, c.x, nz, h);
}

function middle(d, x, z, h) {
  const t = worldToTile(x, z), s = tileSpot(d, t.tx, t.ty, h);
  return { x: (t.tx + 0.5) * TILE + s[0], z: (t.ty + 0.5) * TILE + s[1], h };
}

// Straight from a to b (each { x, z, h }) without a wall, a cliff or the wrong layer in between?
function clearLine(d, a, b) {
  const far = Math.hypot(b.x - a.x, b.z - a.z);
  let { x, z, h } = a;
  for (let gone = 0; gone < far;) {   // short steps beside a log, or a thin one is stepped over
    gone = Math.min(far, gone + (nearSolid(d, x, z) ? 0.15 : 0.4));
    const nx = a.x + (b.x - a.x) * gone / far, nz = a.z + (b.z - a.z) * gone / far;
    h = stepHeight(d, x, z, h, nx, nz);
    if (h === null) return false;
    x = nx; z = nz;
  }
  return sameSurface(h, b.h);
}

// Cut the corners a tile-by-tile route does not need, so nobody walks like a chess rook.
function straighten(d, from, route) {
  const out = [];
  if (route.length && !clearLine(d, from, route[0])) {
    from = middle(d, from.x, from.z, from.h);
    out.push(from);
  }
  for (let i = 0; i < route.length;) {
    let j = i;
    while (j + 1 < route.length && clearLine(d, from, route[j + 1])) j++;
    from = route[j];
    out.push(from);
    i = j + 1;
  }
  return out;
}

// `goal` is { x, z, elev, climbing? }: a player, or any spot with the height of its ground.
export function walkTo(d, c, goal, speed, dt, now) {
  const x = c.x, z = c.z;
  walkOn(d, c, goal, speed, dt, now);
  // CAUGHT FOR GOOD: two seconds without getting anywhere, well short of the goal. reach.js canEnemyReach reads it.
  const w = c.walk, far = Math.hypot(goal.x - c.x, goal.z - c.z);
  w.caught = far > 1.7 && Math.hypot(c.x - x, c.z - z) < speed * dt * 0.2 ? (w.caught || 0) + dt : 0;
  if (w.caught > CAUGHT_S) w.shut = legsKey(d, c, goal);
}
function walkOn(d, c, goal, speed, dt, now) {
  const w = c.walk || (c.walk = { slow: 0, detour: false, route: null, key: -1, at: 0 });
  const h = mobHeightAt(d, c), goalH = quarryHeightAt(d, goal);
  const level = sameSurface(h, goalH);
  const step = speed * dt;
  // Another level always means a route, and so does getting stuck on this one. Either way it is kept
  // until the straight line is clear: judging again every step flips to and fro on a ramp.
  if (!level) w.detour = true;
  else if (!w.detour) {
    const before = Math.hypot(goal.x - c.x, goal.z - c.z);
    stepToward(d, c, goal.x, goal.z, speed, dt);
    const gained = before - Math.hypot(goal.x - c.x, goal.z - c.z);
    w.slow = gained < Math.min(step, before) * 0.3 ? w.slow + dt : 0;
    if (w.slow > STUCK_S) { w.slow = 0; w.detour = true; w.route = null; }
    return;
  }
  const g = worldToTile(goal.x, goal.z);
  const key = g.ty * d.W + g.tx;
  if (key !== w.key || now >= w.at + REPLAN_MS || (w.route && !w.route.length)) {
    if (level && clearLine(d, { x: c.x, z: c.z, h }, { x: goal.x, z: goal.z, h: goalH })) w.detour = false;
    const route = routeTo(d, c, goal);
    w.route = route && straighten(d, { x: c.x, z: c.z, h }, route);
    w.key = key;
    w.at = now;
  }
  const next = w.route && w.route[0];
  if (!next) {
    const bx = c.x, bz = c.z, was = Math.hypot(goal.x - bx, goal.z - bz);
    stepToward(d, c, goal.x, goal.z, speed, dt);
    // One tile off, and a log between the two: a few steps round it.
    if (was > 1.2 && was - Math.hypot(goal.x - c.x, goal.z - c.z) < Math.min(step, was) * 0.2 && now >= (w.round || 0)) { w.round = now + REPLAN_MS; const at = mobHeightAt(d, c), r = wayRound(d, c, goal, at, goalH, 1.1) || (was > 1.65 && wayRound(d, c, goal, at, goalH, 1.65)); if (r && r.length) { w.route = r; w.at = now; w.round = now + 300; } }
    return;
  }
  const ox = c.x, oz = c.z;
  stepToward(d, c, next.x, next.z, speed, dt);
  if (Math.hypot(next.x - c.x, next.z - c.z) < 0.3) { w.route.shift(); return; }
  // Caught on a corner: all the way to the middle of the tile first, where every step of the route is
  // known good. Already there and still caught (somebody moved the ground): look again.
  if (Math.hypot(c.x - ox, c.z - oz) < step * 0.2) {
    if (now >= (w.round || 0)) { w.round = now + REPLAN_MS; for (let k = 0; k < Math.min(3, w.route.length); k++) { const q = w.route[k], far = Math.hypot(q.x - c.x, q.z - c.z), part = far > 5 ? 3.5 / far : 1, at = mobHeightAt(d, c);   // (a long leg: past what is in the way, then on)
      const r = wayRound(d, c, { x: c.x + (q.x - c.x) * part, z: c.z + (q.z - c.z) * part }, at, part < 1 ? at : q.h, 0.7); if (r && r.length) { w.route = [...r, ...w.route.slice(part < 1 ? k : k + 1)]; w.at = now; w.round = now + 300; return; } } }
    const m = middle(d, c.x, c.z, h);
    if (Math.hypot(m.x - c.x, m.z - c.z) > 0.3) w.route.unshift(m);
    else w.at = 0;
  }
}
