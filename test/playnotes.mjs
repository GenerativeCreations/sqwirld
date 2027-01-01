import { register } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); process.chdir(ROOT);
register(pathToFileURL(path.join(ROOT, 'test/_threehook.mjs')).href);
const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href, load = (rel) => import(url(rel)), read = (rel) => fs.readFileSync(rel, 'utf8');
let failed = 0, passed = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ FAIL: ') + m); if (c) passed++; else failed++; };
const THREE = await load('public/vendor/three/three.module.js'), D = await load('shared/dungeon.js'), So = await load('shared/solids.js'), X = await load('shared/dressing.js');
for (const f of fs.readdirSync('shared/levels')) if (f !== 'index.json' && !f.startsWith('m-')) D.registerBakedLevel(f.slice(0, -5), JSON.parse(read('shared/levels/' + f)));
const WHERE = +process.env.WHERE || 3, SEED = 810502026, main = read('public/js/main.js');

console.log('1. a hat you took off');
{
  const A = await load('public/js/actors.js'), M = await load('public/js/motion.js');
  const hats = Object.entries((await load('shared/items.js')).BASES).filter(([, b]) => b.slot === 'head').map(([k]) => k);
  const e = A.createSquirrel({}), scene = new THREE.Scene(); scene.add(e.group);
  const wear = (base) => A.applyGear(e, { h: [base, 'common'] }), m = M.newMotion ? M.newMotion() : (e.motion ||= {});
  const stand = (y) => { e.group.position.y = y; e.group.updateMatrixWorld(true); let l = 0; for (let i = 0; i < 400; i++) { m.t = (m.t || 0) + 1 / 60; e.body.position.y = 0; l = M.contact(e, m, true); } return l; };
  wear(hats[0]); const first = stand(0); wear(hats[1]); const up = stand(6.5);
  ok(hats.length > 5 && m.cready && m.cparts.some((p) => { let o = p.mesh; while (o && !o.userData.isGear && !o.userData.isHat) o = o.parent; return !!o; }) && Math.abs(up) < 0.6 && Math.abs(first) < 0.6, `a new hat, and a terrace 6.5 up: the body stands on it (lifted ${up.toFixed(2)})`);
}

console.log('2. one word on where you are');
{
  const F = await load('public/js/footing.js'), run = (server, me, ms = 2000) => { const f = F.newFooting(); let went = 0, said = 0, at = null; for (let t = 0; t <= ms; t += 16) { const p = me(t); F.trackFooting(f, t, p[0], p[1], p[2]); if (t % 96 === 0) { const s = server(t), r = F.judgeFooting(f, t, s[0], s[1], s[2]); if (r === 'go' && !went++) at = t; if (r === 'say') said++; } } return { went, said, at }; };
  const walk = (t) => [t * 0.0112, 0, 0];
  ok(run((t) => walk(Math.max(0, t - 350)), walk).went === 0, 'a server a third of a second late, at a sprint: nothing is put right');
  ok(run((t) => [walk(Math.max(0, t - 350))[0], 0, 3], walk).went > 0, 'the same, on another floor: it is');
  const still = run(() => [0, 0, 6], () => [0, 0, 0]); ok(still.went > 0 && still.at <= 1000, `standing with the server a floor above you: together again inside a second (${still.at} ms)`);
  ok(run(() => [0, 0, 6], () => [0, 0, null]).went === 0, 'in the air there is no floor to disagree about');
  const near = run(() => [0.5, 0, 0], () => [0, 0, 0]); ok(near.said > 0 && near.went === 0, 'half a step apart, standing: you say it again, and are not moved');
  const f = F.newFooting(); F.slideFrom(f, 1, 0, 0); let last = 1, worst = 0; for (let i = 0; i < 60; i++) { F.easeFooting(f, 1 / 60); worst = Math.max(worst, last - f.dx); last = f.dx; } ok(last === 0 || last < 0.01, 'and what is left of the old place slides away'); ok(worst < 0.13, 'over several frames, not in one');
  const net = read('public/js/net.js'); ok(/judgeFooting\(/.test(net) && /trackFooting\(/.test(main), 'the game asks it: every frame, every snapshot');
}

console.log('3. no invisible walls');
{
  const Q = await load('public/js/sidestep.js'); const where = []; let n = 0, stop = 0, bare = 0, q = 7; const rnd = () => (q = (Math.imul(q, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (const id of ['cellar', 'meadow', 'drey', 'elderwood1', 'roost']) {
    const d = D.generateZone(id, SEED); let k = 0;
    for (let t = 0; t < 12000 && k < 700; t++) {
      const tx = Math.floor(rnd() * d.W), ty = Math.floor(rnd() * d.H), L = D.layersAt(d, tx, ty); if (!L.length) continue;
      const h = L[Math.floor(rnd() * L.length)], x = (tx + rnd()) * 2, z = (ty + rnd()) * 2; if (!D.canMoveTo(d, x, z, x, z, 0.45, h) || D.resolveHeight(d, x, z, h) !== h) continue;
      const [ux, uz] = [[1, 0], [0, 1], [-1, 0], [0, -1]][Math.floor(rnd() * 4)]; let clear = true;
      for (let i = 1; i <= 14 && clear; i++) for (const w of [-0.2, 0, 0.2]) { const s = i * 0.2, a = x + ux * s - uz * w, b = z + uz * s + ux * w, g = D.resolveHeight(d, a, b, h); if (g === null || Math.abs(g - h) > 0.05 || So.solidAt(d, a, b, h, 0.12)) { clear = false; break; } }
      if (!clear) continue; k++; n++;
      const can = (a, b, c, e) => D.canMoveTo(d, a, b, c, e, 0.45, h), go = (side) => { let X0 = x, Z0 = z, got = 0; for (let i = 0; i < 60 && got < 2.2; i++) { const nx = X0 + ux * 0.12, nz = Z0 + uz * 0.12; if (can(X0, Z0, nx, nz)) { X0 = nx; Z0 = nz; got += 0.12; continue; } const s = side && Q.sideStep(can, X0, Z0, ux, uz, 0.12); if (!s) return false; X0 = s.x; Z0 = s.z; } return got >= 2.1; };
      if (!go(true)) { stop++; where.push(id + ' ' + x.toFixed(1) + ',' + z.toFixed(1) + ' at ' + h + ' going ' + ux + ',' + uz); } if (!go(false)) bare++;
    }
  }
  ok(n > 2500 && stop / n < 0.004, `${n} walks over open level floor: ${stop} stopped dead (${bare} without the side-step) ${where.slice(0, WHERE).join('; ')}`); ok(bare > stop * 3, 'and the side-step is what does it');
  ok(Q.sideStep(() => false, 0, 0, 1, 0, 0.1) === null, 'a real wall is still a wall');
}

console.log('4. passages');
{
  let hard = 0, tight = []; const P = X.PASSAGE;
  for (const id of ['cellar', 'meadow', 'hollow', 'elderwood1'].filter((z) => D.ZONE_DEFS[z])) {
    const d = D.generateZone(id, SEED), foot = (x, y, h) => D.layersAt(d, x, y).some((v) => Math.abs(v - h) <= 0.75);
    for (const r of X.scatterOf(d)) {
      if (r.landmark) continue; const boxes = So.propBoxes(r).filter((b) => b.top - b.h > 0.75); if (!boxes.length) continue; hard++;
      const tx = Math.floor(r.x / 2), ty = Math.floor(r.z / 2); if (!foot(tx, ty, r.y)) continue;
      const run = (dx, dy) => { let n = 0; while (n < P.wide && foot(tx + dx * (n + 1), ty + dy * (n + 1), r.y)) n++; return n; }, W = run(-1, 0), E = run(1, 0), N = run(0, -1), S = run(0, 1), ax = W + E <= N + S, a = ax ? W : N, b = ax ? E : S; if (a + b + 1 > P.wide) continue;
      const t = ax ? tx : ty, lo = (t - a) * 2, hi = (t + b + 1) * 2; let from = Infinity, to = -Infinity; for (const q of boxes) { const half = ax ? Math.abs(q.w * q.c) + Math.abs(q.d * q.s) : Math.abs(q.w * q.s) + Math.abs(q.d * q.c), m = ax ? q.x : q.z; from = Math.min(from, m - half); to = Math.max(to, m + half); }
      if (Math.max(from - lo, hi - to) < 3) tight.push(id + ' ' + r.kind + ' ' + tx + ',' + ty);
    }
  }
  ok(hard > 60 && !tight.length, `${hard} things too tall to step over: each one in a passage leaves three units clear on a side ${tight.slice(0, 3).join('; ')}`);
  ok(X.scatterOf(D.generateZone('cellar', SEED)).filter((r) => /barrel/.test(r.kind)).length <= 32, 'the cellar keeps about half its barrels (it had 53)');
}

console.log('5. the looking glass');
{
  const sl = await load('public/js/sightline.js'), W = read('public/js/world.js'), src = read('public/js/sightline.js');
  ok(sl.SIGHT.outer <= 0.65 && sl.SIGHT.inner < sl.SIGHT.outer, `it is ${sl.SIGHT.outer} across the shoulders (it was 1.45)`);
  // the shader's own projection, worked by hand: a point on the ray from the lens to a spot `off` beside you is `off` from you, however near the lens it hangs
  ok(/vec3 so = cameraPosition \+ \(vSightW - cameraPosition\) \* \(slens \/ sfar\) - uSightF\.xyz;/.test(src), 'every point is asked about on the plane you stand in');
  { const you = new THREE.Vector3(3, 1, 4), v = new THREE.Vector3(0.3, 0.7, 0.6).normalize(), lens = you.clone().addScaledVector(v, 20), side = new THREE.Vector3().crossVectors(v, new THREE.Vector3(0, 1, 0)).normalize(), spot = you.clone().addScaledVector(side, 0.5), got = [0.2, 0.5, 0.8].map((k) => { const p = spot.clone().lerp(lens, k), st = p.clone().sub(you).dot(v), s = lens.clone().add(p.clone().sub(lens).multiplyScalar(20 / (20 - st))).sub(you); return s.addScaledVector(v, -s.dot(v)).length(); }); ok(got.every((g) => Math.abs(g - 0.5) < 1e-6), `so a post against your nose and one against the lens lose the same circle on screen (${got.map((g) => g.toFixed(3)).join(', ')})`); }
  ok(!/markWhole|sightWhole|wholeDepth/.test(src + W + main), 'no crate and no barrel is taken away whole');
  const E = /EDGE_FADE = .*?\{([\s\S]*?)\}\)?;/.exec(W)[1], num = (k) => +new RegExp('\\b' + k + ': ([\\d.]+)').exec(E)[1]; ok(num('outer') <= 0.75, `and the zone's outer walls open no wider (${num('outer')})`);
}

console.log('6. the picture holds still');
{
  const W = await load('public/js/world.js'), src = read('public/js/world.js'), sl = await load('public/js/sightline.js'), C = await load('public/js/camassist.js');
  // a room 10 tiles across: the wall on each side faces out of it
  const n = 30, d = { W: n, H: n, tiles: new Uint8Array(n * n), heights: new Float32Array(n * n), bridges: new Float32Array(n * n).fill(-1), props: [], rooms: [], exits: [], pois: {} };
  for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) d.tiles[y * n + x] = 1;
  const at = [[20, 30, 1, 0], [40, 30, -1, 0], [30, 20, 0, 1], [30, 40, 0, -1]], o = W.outwards(d, new THREE.Float32BufferAttribute(at.flatMap(([x, z]) => [x, 0, z]), 3));
  ok(at.every(([, , ix, iz], i) => (o[i * 4] * -ix + o[i * 4 + 1] * -iz) / 127 > 0.95 && o[i * 4 + 2] < 20), 'each of a room\'s four walls knows which way is out');
  const line = /vNear = max\([^\n]*/.exec(src)[0]; ok(/dot\(aOut\.xy, uEdgeD\)/.test(line) && !/uEdgeP|uEdgeA|distance|length/.test(line), 'which of them lie down asks only that and where the lens is, never where you stand');
  // running past a row of posts between you and the lens, the lens stays out
  const posts = new THREE.Group(); for (let i = 0; i < 12; i++) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.8, 5, 0.8), new THREE.MeshStandardMaterial()); p.position.set(6 + i * 5, 2.5, 33); posts.add(p); } posts.updateMatrixWorld(true);
  const ix = sl.buildZoneSight(posts, 40, 40)?.index ?? sl.buildZoneSight(posts, 40, 40);
  if (ix) { const v = new THREE.Vector3(0, 0.75, 0.66).normalize(); let lo = 99, hi = 0; for (let x = 6; x < 60; x += 0.2) { const r = sl.lensStand(ix, x, 1.5, 30, v.x, v.y, v.z, 20, 2); lo = Math.min(lo, r); hi = Math.max(hi, r); } ok(ix.n > 0 && lo === 20 && hi === 20, `past a dozen posts the lens stays where it was (${lo} to ${hi})`); } else ok(false, 'the sight index can be built here');
  // a staircase the lens passes over: up one unit a tread, every 0.2 s
  const st = { at: 0, v: 0 }; let y = 0, jump = 0, was = 0, dv = 0, lv = 0; for (let t = 0; t < 1.4; t += 1 / 60) { y = Math.min(5, Math.floor(t / 0.2)); C.glideTo(st, y, 1 / 60, 0.45); jump = Math.max(jump, st.at - was); dv = Math.max(dv, Math.abs((st.at - was) * 60 - lv)); lv = (st.at - was) * 60; was = st.at; }
  ok(jump < 0.12 && dv < 1.5, `five treads: never more than ${jump.toFixed(3)} in a frame, and no jolt`); for (let t = 0; t < 2; t += 1 / 60) C.glideTo(st, y, 1 / 60, 0.45); ok(Math.abs(st.at - 5) < 0.01, 'and it gets there');
  { const s = { at: 0, v: 0 }; let over = 0; for (let t = 0; t < 3; t += 1 / 60) over = Math.max(over, C.glideTo(s, 1, 1 / 60, 0.5, 0.7)); ok(over <= 1.001, 'it never swings past'); }
  ok(/lensStand\(/.test(main) && /glideTo\(lensUp/.test(main) && /look = \[lensOff\.x, lensOff\.z\]/.test(main), 'the frame asks all three');
}
console.log(`\n${failed ? 'PLAYNOTES FAIL' : 'PLAYNOTES PASS'} (${passed} passed, ${failed} failed)`); process.exit(failed ? 1 : 0);
