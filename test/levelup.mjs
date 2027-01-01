import { register } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(ROOT);
register(pathToFileURL(path.join(ROOT, 'test/_threehook.mjs')).href);
const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const THREE = await import(url('public/vendor/three/three.module.js'));
const A = await import(url('public/js/actors.js'));
const L = await import(url('public/js/levelup.js'));
const NET = fs.readFileSync('public/js/net.js', 'utf8');
const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
const SRC = fs.readFileSync('public/js/levelup.js', 'utf8');

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, -100, 100);
camera.position.set(20, 30, 20); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
L.init({ scene, camera });
L.buildWarmRig(); // built now so the idle-time build can't land in the middle of a count below
const baseline = scene.children.length;
const sparkles = scene.children.find((o) => o.name === 'levelup-sparkles');

const meshes = (ent) => { const out = []; ent.group.traverse((o) => { if (o.isMesh) out.push(o); }); return out; };
const snapshot = (ent) => new Map(meshes(ent).map((m) => [m, m.material]));
const spawn = (look = {}) => { const e = A.createSquirrel(look); scene.add(e.group); return e; };
const run = (secs, step = 1 / 60, each = null) => { for (let t = 0; t < secs; t += step) { L.tick(step); if (each) each(t + step); } };
const instanceScales = () => { const m = new THREE.Matrix4(), out = []; for (let i = 0; i < sparkles.count; i++) { sparkles.getMatrixAt(i, m); out.push(new THREE.Vector3().setFromMatrixScale(m).x); } return out; };

// ---- A. it starts on 'lvl' ------------------------------------------------------------------------
console.log('\nLEVEL UP A: the existing lvl event starts it, on every client in the zone');
{
  const lvl = NET.slice(NET.indexOf("case 'lvl':"), NET.indexOf("case 'acorn':"));
  ok(lvl.length > 0, "net.js has the case 'lvl' handler");
  ok(/levelup\.celebrate\(\s*ev\.id === store\.myId \? store\.me\.entity : store\.remotePlayers\.get\(ev\.id\)\?\.entity,\s*ev\.id === store\.myId\s*\)/.test(lvl),
    'the handler starts the celebration on the levelled sqwirl (yours or a remote one), flagged self only for your own');
  ok(lvl.indexOf('levelup.celebrate(') < lvl.indexOf('if (ev.id === store.myId)'), 'it runs before the self/remote split, so a watcher sees it too');
  ok(!/fx\.spawnQuestCompleteBurst\(/.test(lvl), 'the borrowed quest turn-in burst is gone from the level-up (the celebration replaces it)');
  ok(/sfx\.levelup\(\)/.test(lvl) && /levelup-banner/.test(lvl), 'the chime and the banner it peaks with are still there');
  ok(/levelup\.init\(\{ scene, camera, renderer \}\)/.test(MAIN), 'main.js initialises it with the scene, camera and renderer');
  ok(/levelup\.tick\(dt\);/.test(MAIN), 'main.js ticks it every frame');
  ok(/^import \* as levelup from '\.\/levelup\.js';/m.test(NET) && /^import \* as levelup from '\.\/levelup\.js';/m.test(MAIN), 'both import the module');
}

// ---- B. it glows that sqwirl only ------------------------------------------------------------------
console.log('\nLEVEL UP B: the glow is on the levelled sqwirl only, and peaks on the chime');
const me = spawn({ fur: 2 });
const bystander = spawn({ fur: 4 });
const meBefore = snapshot(me), byBefore = snapshot(bystander);
const sharedMats = new Set([...byBefore.values()].filter((m) => A.actorGlowKind(m)));
const sharedKeys = new Map([...sharedMats].map((m) => [m, m.customProgramCacheKey()]));
const slot = L.celebrate(me, true);
ok(slot && slot.n === 0, 'your own level-up takes slot 0');
{
  const now = snapshot(me);
  let swapped = 0, wrong = 0;
  for (const [m, before] of meBefore) {
    const k = A.actorGlowKind(before);
    if (k) { if (now.get(m) !== before && now.get(m).userData.glow) swapped++; else wrong++; }
    else if (now.get(m) !== before) wrong++;
  }
  ok(swapped > 5 && wrong === 0, `every mesh on a shared actor material wears a glow twin (${swapped}), nothing else changed (${wrong} wrong)`);
  ok([...snapshot(bystander)].every(([m, mat]) => byBefore.get(m) === mat), 'the bystander keeps every one of its materials');
  ok([...sharedMats].every((m) => !m.userData.glow && m.customProgramCacheKey() === sharedKeys.get(m)), 'the shared actor materials are never given the glow');
}
{
  let peakT = 0, peak = 0, sawStars = false, sawRing = false, sawPool = false;
  const glowMat = slot.mats[1];
  run(0.9, 1 / 60, (t) => {
    const g = glowMat.userData.glow.uGlow.value;
    if (g > peak) { peak = g; peakT = t; }
    sawStars ||= sparkles.visible && instanceScales().some((s) => s > 0.01);
    sawRing ||= slot.ring.visible;
    sawPool ||= slot.pool.visible && slot.pool.material.opacity > 0.3;
  });
  ok(Math.abs(peakT - L.PEAK_SECS) < 0.05 && peak > 0.95, `the glow peaks at ${peakT.toFixed(2)} s (the chime's top note and the banner are at ${L.PEAK_SECS} s), at ${peak.toFixed(2)}`);
  ok(sawStars && sawRing && sawPool, 'the sparkles, the ring and the ground light all play');
  const st = L.debugState();
  ok(st.active === 1 && st.slots[0].busy, 'mid-celebration: one live slot');
}

// ---- C. it ends and frees everything ---------------------------------------------------------------
console.log('\nLEVEL UP C: it ends by LEVELUP_SECS and frees every pooled object');
{
  run(L.LEVELUP_SECS - 0.9 + 0.05);
  const st = L.debugState();
  ok(st.active === 0 && st.slots.every((s) => !s.busy && s.swapped === 0), 'no live slots, nothing borrowed');
  ok([...snapshot(me)].every(([m, mat]) => meBefore.get(m) === mat), 'every mesh has its own material back (the same object)');
  ok(!sparkles.visible && instanceScales().every((s) => s === 0), 'the sparkles are hidden and every instance is collapsed');
  ok(scene.children.filter((o) => /^levelup-(pool|ring)$/.test(o.name)).every((o) => !o.visible), 'every pool and ring is hidden');
  ok(scene.children.length === baseline + 2, `the scene holds what it held before (the pooled objects plus the two sqwirls): ${scene.children.length} vs ${baseline + 2}`);
  ok(slot.mats[1].userData.glow.uGlow.value === 0, 'the twin is left dark for its next use');
}

// ---- D. stronger for you, gentler for others, and capped -------------------------------------------
console.log('\nLEVEL UP D: a remote copy is smaller and quieter, and capped');
{
  const S = L.SELF, R = L.REMOTE;
  ok(R.glow < S.glow && R.pool < S.pool && R.poolR < S.poolR && R.ring < S.ring && R.ringR < S.ringR
    && R.stars < S.stars && R.pops < S.pops && R.size < S.size && R.rise < S.rise, 'the remote profile is below yours on every axis');
  const others = [spawn(), spawn(), spawn(), spawn()];
  const got = others.map((e) => L.celebrate(e, false));
  ok(got.slice(0, L.REMOTE_SLOTS).every((s) => s && s.n > 0 && s.prof === R), `the first ${L.REMOTE_SLOTS} remote level-ups take the remote slots, at the remote size`);
  ok(got[L.REMOTE_SLOTS] === null, 'one more at the same moment gets no celebration (its happy face is all), so a crowd is never a light show');
  ok([...snapshot(others[L.REMOTE_SLOTS])].every(([m, mat]) => !mat.userData.glow), 'and that sqwirl is left exactly as it was');
  const mine = L.celebrate(me, true);
  ok(mine && mine.n === 0 && mine.prof === S, 'your own still gets its full-size slot while every remote slot is busy');
  let peakR = 0, peakS = 0;
  run(0.6, 1 / 60, () => { peakR = Math.max(peakR, got[0].mats[1].userData.glow.uGlow.value); peakS = Math.max(peakS, mine.mats[1].userData.glow.uGlow.value); });
  ok(peakR < peakS * 0.7, `a remote glow peaks lower (${peakR.toFixed(2)} vs ${peakS.toFixed(2)})`);
  run(L.LEVELUP_SECS);
  ok(L.debugState().active === 0, 'all of them end');
  for (const e of others) scene.remove(e.group);
}

// ---- E. reduced motion ----------------------------------------------------------------------------
console.log('\nLEVEL UP E: prefers-reduced-motion is a gentle glow only');
{
  globalThis.matchMedia = (q) => ({ matches: /prefers-reduced-motion:\s*reduce/.test(q) });
  const s = L.celebrate(me, true);
  let sawStars = false, sawRing = false, peak = 0, poolScales = new Set();
  run(L.LEVELUP_SECS - 0.05, 1 / 60, () => {
    sawStars ||= sparkles.visible;
    sawRing ||= s.ring.visible;
    peak = Math.max(peak, s.mats[1].userData.glow.uGlow.value);
    if (s.pool.visible) poolScales.add(s.pool.scale.x.toFixed(4));
  });
  ok(s.reduced, 'the slot read the setting when it started');
  ok(!sawStars && !sawRing, 'no sparkles and no ring');
  ok(peak > 0.5 && peak < L.SELF.glow * 0.8, `the glow still plays, gentler (peak ${peak.toFixed(2)})`);
  ok(poolScales.size === 1, 'the ground light stays one size (it brightens and fades, it does not move)');
  run(0.2);
  delete globalThis.matchMedia;
  ok(L.debugState().active === 0, 'and it ends the same way');
}

// ---- F. early end and restart ---------------------------------------------------------------------
console.log('\nLEVEL UP F: it ends early when the sqwirl leaves, and restarts on a second level');
{
  const other = spawn();
  const before = snapshot(other);
  L.celebrate(other, false);
  run(0.3);
  scene.remove(other.group);
  L.tick(1 / 60);
  ok(L.debugState().active === 0, 'a sqwirl removed from the scene frees its slot on the next frame');
  ok([...snapshot(other)].every(([m, mat]) => before.get(m) === mat), 'and gets its own materials back (a look rebuild never inherits a twin)');
  const a = L.celebrate(me, true);
  run(0.5);
  const b = L.celebrate(me, true);
  ok(a === b && L.debugState().active === 1 && b.t === 0, 'a second level mid-celebration restarts it in the same slot');
  run(L.LEVELUP_SECS + 0.1);
  ok([...snapshot(me)].every(([m, mat]) => meBefore.get(m) === mat) && L.debugState().active === 0, 'and the restart ends clean too');
  ok(L.celebrate(null, true) === null && L.celebrate({}, false) === null, 'no entity (a level for a sqwirl not drawn here) is a no-op');
}

// ---- G. cheap ----------------------------------------------------------------------------------------
console.log('\nLEVEL UP G: idle costs nothing, the tick allocates nothing, the twins share one program');
{
  const v = sparkles.instanceMatrix.version;
  for (let i = 0; i < 120; i++) L.tick(1 / 60);
  ok(sparkles.instanceMatrix.version === v && !sparkles.visible, 'an idle tick touches nothing');
  const body = SRC.slice(SRC.indexOf('export function tick('), SRC.indexOf('// For tests and the proof script')).replace(/\/\/.*$/gm, ''); // code only
  ok(body.length > 200 && !/\bnew\b/.test(body) && !/=>/.test(body) && !/\[\s*\]|\{\s*\}/.test(body), 'the tick has no `new`, no closures and no array/object literals');
  ok(/if \(active === 0\) return;/.test(body.split('\n').slice(0, 3).join('\n')), 'and its first line is the idle early-out');
  const t1 = A.createActorGlowMaterial(false), t2 = A.createActorGlowMaterial(false), t3 = A.createActorGlowMaterial(true);
  const shared = [...sharedMats][0];
  ok(t1.customProgramCacheKey() === t2.customProgramCacheKey() && t1.customProgramCacheKey() === t3.customProgramCacheKey(),
    'every glow twin has the same program cache key (one compile per mesh shape, however many slots)');
  ok(t1.customProgramCacheKey() !== shared.customProgramCacheKey(), 'and it is not the shared material\'s key');
  const shader = { uniforms: {}, vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n}', fragmentShader: '#include <common>\nvoid main() {\n#include <opaque_fragment>\n}' };
  t1.onBeforeCompile(shader);
  ok(/uniform float uGlow;/.test(shader.fragmentShader) && /uniform vec3 uGlowColor;/.test(shader.fragmentShader), 'the twin declares its uniforms');
  ok(/rimF/.test(shader.fragmentShader) && shader.fragmentShader.indexOf('glowEdge') < shader.fragmentShader.indexOf('#include <opaque_fragment>'),
    'it keeps the actor rim and adds the glow before the output');
  ok(shader.uniforms.uGlow === t1.userData.glow.uGlow, 'the uniform is the twin\'s own (its value is per sqwirl)');
  const rig = scene.children.find((o) => o.name === 'levelup-warm');
  const rigMats = new Set(); rig.traverse((o) => { if (o.isMesh && o.material.userData.glow) rigMats.add(o.material); });
  ok(rig && !rig.visible && rigMats.size === 2, 'the warm rig is hidden and wears both glow twins (single- and double-sided)');
  let morph = 0; rig.traverse((o) => { if (o.isMesh && o.material.userData.glow && o.geometry.morphAttributes.position) morph++; });
  ok(morph >= 6, `it carries the morphing meshes too (${morph}), so every program variant a sqwirl draws is compiled with the zone`);
}

console.log(failed ? `\n${failed} LEVEL UP check(s) FAILED` : '\nall LEVEL UP checks passed');
process.exit(failed ? 1 : 0);
