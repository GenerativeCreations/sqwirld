export const FOOT = Object.freeze({
  near: 0.9,      // how close to your path still counts as on it
  floor: 1.0,     // ...and how much of a difference in height (a step is 0.75)
  far: 4,         // so far off that there is nothing to wait for
  wait: 500,      // ms off the path before it is put right
  back: 450,      // ms of path kept, over twice the ping (at most `most`)
  most: 1300,
  still: 0.3,     // standing: this far apart, say again where you are
  slide: 0.09,    // s, half-life of the slide
});
export const newFooting = () => ({ path: [], off: 0, dx: 0, dy: 0, dz: 0 });
export const clearFooting = (f) => { f.path.length = 0; f.off = 0; f.dx = f.dy = f.dz = 0; };
// Once a frame: where you are, and the floor you stand on (null in the air, on bark, on a ride).
export function trackFooting(f, now, x, z, floor) {
  const p = f.path, last = p[p.length - 1];
  if (last && last.x === x && last.z === z && last.floor === floor) last.to = now;
  else p.push({ t: now, to: now, x, z, floor });
  while (p.length > 1 && now - p[0].to > FOOT.most) p.shift();
}
// Once a snapshot. 'ok', 'say' (send your place again) or 'go' (the server's place is where you are).
export function judgeFooting(f, now, sx, sz, elev, ping = 100) {
  const p = f.path, me = p[p.length - 1]; if (!me) return 'ok';
  const back = Math.min(FOOT.most, FOOT.back + 2 * Math.max(0, ping)), d = Math.hypot(sx - me.x, sz - me.z);
  if (d > FOOT.far) { f.off = 0; return 'go'; }
  const rest = now - me.t > back;   // stood here longer than any news is late: then only HERE will do
  const on = p.some((q) => now - q.to <= back && Math.hypot(sx - q.x, sz - q.z) <= FOOT.near && (q.floor === null || Math.abs(q.floor - elev) <= FOOT.floor));
  if (on) { f.off = 0; return rest && d > FOOT.still ? 'say' : 'ok'; }
  if (!f.off) f.off = now;
  if (now - f.off < FOOT.wait) return rest ? 'say' : 'ok';
  f.off = 0; return 'go';
}
// Put there: what is left of the old place is drawn, and slides away (main.js adds it to the body and to the lens).
export function slideFrom(f, dx, dy, dz) { f.path.length = 0; if (Math.hypot(dx, dy, dz) > 6) { f.dx = f.dy = f.dz = 0; return; } f.dx += dx; f.dy += dy; f.dz += dz; }
export function easeFooting(f, dt) {
  const k = Math.pow(0.5, dt / FOOT.slide); f.dx *= k; f.dy *= k; f.dz *= k;
  if (Math.abs(f.dx) + Math.abs(f.dy) + Math.abs(f.dz) < 0.002) f.dx = f.dy = f.dz = 0;
  return f;
}
