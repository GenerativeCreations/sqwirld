// THE FRONT PAGE'S WORLD. The title screen used to be a form on a near-black gradient: the first
// thing a new player saw of a game about a bright forest was no forest at all. Now the real world is
// behind it: one shipped zone, built by the same code that builds it in play, with a slow camera
// drifting round it. No capture, no asset, nothing to keep in step with the game by hand.
//
// It is strictly decoration, so it yields to everything:
//   - it starts only after the page has settled (levels fetched, then an idle moment), never before
//     the form can be typed in;
//   - the zone it builds sits in the same slot loadZone fills (worldGroup.current), so joining frees
//     it through clearZone exactly like any zone you walk out of, and nothing else has to know;
//   - under prefers-reduced-motion the camera holds still, and with Save-Data on it never starts.
// Until it is ready (or if it fails) the page keeps the painted woodland it always had: the class
// `vista` on #title-screen is what thins that paint, and it is set only once a frame can be drawn.
import * as THREE from 'three';

// The view: a zone, the point the camera looks at, and the ring it drifts on (world units, radians).
export const VISTA = { zone: 'meadow', x: 80, z: 80, y: 7, r: 46, h: 10, from: 0.6, rate: 0.022 };

export function createTitleVista({ camera, build, warm, still }) {
  let on = false, t0 = 0;
  const v = { ...VISTA };
  return {
    view: v,
    get on() { return on; },
    async start(blocked) {
      if (on || blocked()) return false;
      build(v.zone);
      await warm();
      if (blocked()) return false;
      on = true; t0 = performance.now();
      document.getElementById('title-screen')?.classList.add('vista');
      return true;
    },
    stop() {
      if (!on) return;
      on = false;
      document.getElementById('title-screen')?.classList.remove('vista');
    },
    // Called once a frame while nobody has joined.
    tick(now) {
      if (!on) return;
      const a = v.from + (still() ? 0 : (now - t0) / 1000 * v.rate);
      camera.position.set(v.x + Math.sin(a) * v.r, v.y + v.h, v.z + Math.cos(a) * v.r);
      camera.lookAt(new THREE.Vector3(v.x, v.y, v.z));
    },
  };
}
