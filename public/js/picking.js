
// Pixel radii around the pointer inside which an entity counts as "clicked" even when
// the ray misses its mesh. Mouse gets a modest cushion (a cursor is precise, we only
// want to forgive thin geometry); touch gets a fat one (fingertip contact patch).
export const PICK_RADIUS_MOUSE = 12;
export const PICK_RADIUS_TOUCH = 28;

// Deterministic overlap priority. When several things sit under the same click, the
// lowest tier wins — an interactable NPC beats an enemy beats another player; ground
// (no candidate at all) is the implicit last resort. Fixed table, not click order, so
// the same screen always resolves the same way regardless of Map iteration order.
export const PICK_TIER = { npc: 0, enemy: 1, player: 2 };

export function pickRadius(touch) {
  return touch ? PICK_RADIUS_TOUCH : PICK_RADIUS_MOUSE;
}

// Lexicographic compare of the sort keys built below. Plain loop (not Array#every /
// string join) so numbers never get compared as text.
function keyLess(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

/**
 * Choose what a click/tap at (x, y) targets.
 *
 * @param candidates  array of plain objects:
 *   { kind: 'npc'|'enemy'|'player', id, sx, sy, rayHit?, depth?, offscreen? }
 *   - sx/sy: the entity's anchor projected to CSS pixel coordinates
 *   - rayHit: true when the raycast actually struck this entity's mesh
 *   - depth:  ray distance for a direct hit (frontmost wins within a tier)
 *   - offscreen: anchor projected behind/outside the frustum — assist-ineligible
 * @param x, y        pointer position in the same CSS pixel space as sx/sy
 * @param opts        { touch?: boolean, radius?: number }
 * @returns the winning candidate, or null when the click hit nothing targetable.
 */
export function resolvePick(candidates, x, y, opts = {}) {
  const radius = opts.radius != null ? opts.radius : pickRadius(!!opts.touch);
  let best = null;
  let bestKey = null;
  for (const c of candidates || []) {
    if (!c) continue;
    const tier = PICK_TIER[c.kind];
    if (tier === undefined) continue; // unknown kind: not targetable, never picked
    const direct = !!c.rayHit;
    // An anchor that didn't project (behind the camera) can't be assisted — but a real
    // ray hit still counts, since the ray is authoritative about what's under the cursor.
    if (!direct && c.offscreen) continue;
    const px = Math.hypot(c.sx - x, c.sy - y);
    if (!direct && !(px <= radius)) continue; // NaN-safe: only <= admits
    // Sort key, most significant first:
    //  0. direct ray hits beat screen-space assists (the ray is ground truth)
    //  1. tier — the overlap priority above
    //  2. frontmost by ray depth (direct) / nearest to the pointer (assist)
    //  3. id — final tiebreak so an exact tie is stable, never Map-order dependent
    const key = [direct ? 0 : 1, tier, direct ? (c.depth || 0) : px, c.id || 0];
    if (!best || keyLess(key, bestKey)) { best = c; bestKey = key; }
  }
  return best;
}
