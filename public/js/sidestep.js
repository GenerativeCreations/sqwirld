export const ROUND = Object.freeze({ reach: 0.55, look: 0.3, pace: 0.8 });
// `can(ax, az, bx, bz)`: may the body take this step? `ux, uz`: the way it is pushed. Where it goes instead, or null.
export function sideStep(can, x, z, ux, uz, step) {
  let best = null;
  for (const s of [1, -1]) {
    const px = -uz * s, pz = ux * s;
    let ax = x, az = z;
    for (let k = 0.05; k <= ROUND.reach + 1e-9 && (best === null || k < best.k); k += 0.05) {
      const bx = x + px * k, bz = z + pz * k;
      if (!can(ax, az, bx, bz)) break;
      ax = bx; az = bz;
      if (can(bx, bz, bx + ux * ROUND.look / 2, bz + uz * ROUND.look / 2) && can(bx + ux * ROUND.look / 2, bz + uz * ROUND.look / 2, bx + ux * ROUND.look, bz + uz * ROUND.look)) { best = { k, px, pz }; break; }
    }
  }
  if (!best) return null;
  const go = Math.min(best.k + 0.01, step * ROUND.pace);
  return can(x, z, x + best.px * go, z + best.pz * go) ? { x: x + best.px * go, z: z + best.pz * go } : null;
}
