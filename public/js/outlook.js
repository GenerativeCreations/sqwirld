// THE FIRST LOOK AT A PLACE. The playing camera looks down at your squirrel, so a town at the foot of a mile-high tree
// arrives as a lawn. The first time each session you walk into a zone, the picture opens low behind your squirrel, looking
// out across the place, and rises to the playing view. It never holds a key: move, swing, turn or zoom and it lets go.
// Joining the game keeps its own swoop (title.js), and reduced motion skips this one. Pure: the caller gives the time.
export const LOOK = { hold: 1.5, rise: 1.9, letGo: 0.45, pitch: 0.17, back: 9, lift: 1.7, turn: 1.25, wait: 0.35 };
const ease = (x) => x * x * x * (x * (x * 6 - 15) + 10), wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Which way there is most to see: at the great tree where there is one, else toward the middle of the ground.
export function outlookYaw(d, tx, ty, yaw) {
  let gx = 0, gy = 0, n = 0;
  const tree = d.pois && d.pois.worldtree;
  if (tree) { gx = tree.cx; gy = 10; n = 1; } else for (let y = 0; y < d.H; y += 2) for (let x = 0; x < d.W; x += 2) if (d.tiles[y * d.W + x] === 1) { gx += x; gy += y; n++; }
  if (!n) return yaw;
  const vx = gx / n - tx, vy = gy / n - ty;
  if (Math.hypot(vx, vy) < 6) return yaw;
  return yaw + Math.max(-LOOK.turn, Math.min(LOOK.turn, wrap(Math.atan2(-vx, -vy) - yaw)));
}
// Is there room for a camera behind you on that side? Not where higher ground, or a deck on the next level up, stands.
export function openBehind(d, tx, ty, y, yaw) {
  for (let s = 1; s <= LOOK.back / 2 + 1; s++) {
    const i = Math.round(ty + Math.cos(yaw) * s) * d.W + Math.round(tx + Math.sin(yaw) * s);
    if (d.heights && d.tiles[i] === 1 && (d.heights[i] || 0) > y + 1) return false;
  }
  return true;
}

export function createOutlook() {
  const seen = new Set();
  let t = -1, k = 0, gone = false, turn = 0;
  return {
    /** A zone has just been shown. `still`: reduced motion. Returns whether the look begins. */
    begin(zone, d, tx, ty, yaw, still, y = 0) {
      const first = !seen.has(zone); seen.add(zone); t = -1; k = 0; gone = false;
      if (!first || still) return false;
      const best = outlookYaw(d, tx, ty, yaw), at = [0, 0.5, -0.5, 1, -1, 1.5, -1.5].map((a) => wrap(best + a - yaw)).find((a) => Math.abs(a) <= LOOK.turn + 0.5 && openBehind(d, tx, ty, y, yaw + a));
      if (at === undefined) return false;
      turn = at; t = 0; k = 1; return true;
    },
    /** One frame on. `busy`: the player is doing something. Answers how much of the low view to show, 1 to 0. */
    step(dt, busy) {
      if (t < 0) return 0;
      t += dt;
      if (busy && t > LOOK.wait) gone = true;     // (a key still held from the last zone does not cost you the first glimpse)
      if (gone) k = Math.max(0, k - dt / LOOK.letGo); else k = Math.min(k, 1 - Math.max(0, Math.min(1, (t - LOOK.hold) / LOOK.rise)));
      if (k <= 0) t = -1;
      return ease(k);
    },
    end() { gone = true; },
    get turn() { return turn; }, get on() { return t >= 0; },
  };
}
// The camera's own three numbers, part way to the low view.
export const blend = (k, turn, pitch, reach) => ({ turn: turn * k, pitch: pitch + (LOOK.pitch - pitch) * k, reach: reach + (LOOK.back - reach) * k });
