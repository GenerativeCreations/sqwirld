import * as THREE from 'three';
import { tileToWorld, topHeightAt } from '/shared/dungeon.js';
import { buildFires, buildHalo } from './flame.js';
import { buildPit, STAGE, LAST_CHAPTER } from './storyfires.js';
import { lookOf, farFigure } from './crowd.js';
import { leafPuff } from './foliage.js';
import { buildTable, buildHeld, HELD_AT, buildSteam } from './supper.js';
import { holdThing } from './weaponpose.js';

export { STAGE, LAST_CHAPTER };
// The three who sent you, as the server dresses them (server/npcs.js; test/storytalk.mjs holds the two together).
export const ELDERS = {
  oldburr: { fur: 5, belly: 0, eyes: 0, eyeShape: 3, ears: 1, tail: 2, patch: 1, hat: 'hood' },
  oldmast: { fur: 9, belly: 2, eyes: 0, eyeShape: 3, ears: 2, tail: 1, patch: 2, hat: 'hood' },
  rowan: { fur: 4, belly: 0, eyes: 2, eyeShape: 4, ears: 1, tail: 1, patch: 2, hat: 'hood' },
};
// One page a picture. The lens goes from `a` to `b`: [bearing in radians, distance, height], looking at `at` (bearing, distance, height).
export const PAGES = [
  { s: 7.5, text: 'That night, for the first time in years, nobody in the Drey locked a door.', a: [2.85, 27, 12], b: [3.2, 17, 6], at: [0, 0, 1.6] },
  { s: 7, text: 'Everybody came. Even the ones who had said they would not.', a: [2.35, 10.5, 3.6], b: [2.7, 8.6, 3.0], at: [5.6, 1.6, 0.7] },
  { s: 7.5, text: 'Old Mast came down from the Hold. Rowan came home, after eleven years.', a: [5.32, 4.6, 1.6], b: [5.2, 3.9, 1.35], at: [4.0, 4.0, 0.72] },
  { s: 7, text: 'And there was a place kept by the fire, for the one who had been sent to see about some mice.', a: [0.2, 6.4, 1.8], b: [0.45, 4.9, 1.35], at: [1.2, 3.1, 0.8] },
  { s: 7.5, text: 'Nobody made a speech. Somebody had baked.', a: [0.02, 4.6, 1.7], b: [0.1, 4.1, 1.5], at: [1.12, 2.95, 0.72] },
  { s: 9, text: 'And up on the crown, the light stayed on.', a: [-0.12, 11, 3.4], b: [0.1, 14.5, 3.8], at: [0, 0, 1], up: 6.4 },
];
// The Drey at the end of that day: the sun down behind the trees, the fire doing the work.
export const DUSK = { bg: 0x6a5a7c, fog: [60, 190], hemi: [0x8a90d8, 0x4a3a34, 0.95], dir: [0xff9c62, 1.15], sky: { day: 0.3, zen: 0x2c3a7a, clouds: 0.75, stars: 0.6, far: [0.6, 0, 1, 0] } };
// The last card's picture: you and the fire low in the frame, with the sky left for the words.
export const LAST = { a: [0.5, 7.6, 2.1], at: [1.25, 1.9, 1.75] };
export const CROWN = [0, 31, -62];   // the far crown's fire, from this one, in units
export const SEAT = [1.2, 3.35];   // where your double sits: bearing and distance from the fire

const HANDS = ['mug', 'slice', null, 'mug', null, 'slice'];   // what each of them has in a paw
const polar = (c, [a, r, h]) => new THREE.Vector3(c.x + Math.sin(a) * r, c.y + h, c.z + Math.cos(a) * r);
const ease = (k) => k * k * (3 - 2 * k);

/** Who stands where: [{ who, a, r, look }], a ring round the fire with your seat and the lens's path left open. Pure. */
export function castPlan() {
  const out = [{ who: 'oldburr', a: 3.6, r: 3.8, yaw: 0.05 }, { who: 'oldmast', a: 4.02, r: 4.1, yaw: 0.35 }, { who: 'rowan', a: 4.36, r: 4.35, yaw: 0.75 }];
  const clash = (a, r) => out.some((o) => Math.hypot(Math.sin(a) * r - Math.sin(o.a) * o.r, Math.cos(a) * r - Math.cos(o.a) * o.r) < 1.05);
  let n = 0;
  for (const [r, step] of [[4.5, 0.36], [6.3, 0.27]]) for (let a = 0; a < Math.PI * 2 - 0.1; a += step) {
    const wob = Math.sin(n * 12.9) * 0.35, rr = r + wob; n++;
    if ((a < 1.85 || a > 4.55 && a < 5.75 || a > 5.95) && r < 5) continue;                       // your seat and the elders', with room for the lens before each
    if (Math.abs(a - 2.55) < 0.32 || Math.abs(a - 0.6) < 0.34) continue; // two lanes the lens looks down
    if (!clash(a, rr)) out.push({ who: null, a, r: rr });
  }
  return out;
}

export function createFinale(d) {
  let on = false, page = 0, t = 0, cast = [], group = null, el = null, centre = null, signs = [], calm = 0, since = 0, lastAt = 0, done = null, clock = 0;
  // (on the last card Enter and Space are the button's own press, once it has been up long enough to read)
  const key = (e) => { if (!on) return; e.stopImmediatePropagation(); if (page >= PAGES.length && t > 1.2 && (e.key === 'Enter' || e.key === ' ')) return; e.preventDefault(); if (e.type !== 'keydown' || e.repeat) return; if (e.key === 'Escape') stop(); else turnPage(); };
  const still = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function build() {
    const w = tileToWorld(STAGE.tx, STAGE.ty); centre = { x: w.x, y: topHeightAt(d.store.dungeon, STAGE.tx, STAGE.ty), z: w.z };
    group = new THREE.Group();
    group.add(buildPit(centre));
    const f = { x: centre.x, y: centre.y + 0.1, z: centre.z, h: 2.7 };
    const halo = buildHalo(f.x, f.y + 1.1, f.z, 8.5); group.userData.halo = halo;
    group.add(buildFires([f, { ...f, x: f.x + 0.34, h: 1.9 }, { ...f, x: f.x - 0.36, z: f.z + 0.16, h: 1.7 }]), halo);
    // somebody had baked: a pie on a stump, clear of the grass, in front of your seat
    const at = polar(centre, [SEAT[0] - 0.2, SEAT[1] - 0.95, 0]), table = buildTable(), steam = buildSteam();
    table.position.copy(at); table.rotation.y = 0.5; steam.position.set(at.x, at.y + 0.66, at.z); group.add(table, steam);
    const light = new THREE.PointLight(0xff9a44, 11, 26, 1.25); light.position.set(f.x, f.y + 1.7, f.z); group.add(light); group.userData.light = light;
    // the crown's own fire, a very long way up: the last page lifts its eyes to it
    const c = CROWN; group.add(buildHalo(f.x + c[0], f.y + c[1], f.z + c[2], 15), buildHalo(f.x + c[0], f.y + c[1], f.z + c[2], 7), buildFires([{ x: f.x + c[0], y: f.y + c[1] - 1.4, z: f.z + c[2], h: 4.4 }]), farCrown(f.x + c[0], f.y + c[1] - 1.5, f.z + c[2]));
    d.scene.add(group);
    const put = (look, a, r, far, yaw, hold, me) => {
      const e = d.make(look); if (!me) d.dress(e, look);
      if (hold) { const h = buildHeld(hold); h.rotation.set(-e.elbowR.rotation.x, HELD_AT[hold].yaw, 0); holdThing(e, 1, h, HELD_AT[hold]); }
      const at = polar(centre, [a, r, 0]); let body = e.group;
      if (far) { body = farFigure(e.group); } 
      body.position.copy(at); body.rotation.y = yaw ?? Math.atan2(centre.x - at.x, centre.z - at.z); d.scene.add(body);
      return { e, body, far, at, t: a * 3, st: { moving: false, emoteKind: null, emoteT: 0 }, next: 0.6 + ((a * 7.3 + r) % 5) };
    };
    const you = put(d.myLook(), SEAT[0], SEAT[1], false, 4.65, null, true); d.gear(you.e); you.you = true; you.st.emoteKind = 'sit'; cast = [you];
    castPlan().forEach((p, i) => cast.push(Object.assign(put(p.who ? ELDERS[p.who] : lookOf(i + 60), p.a, p.r, !p.who && p.r > 5.4, p.yaw, HANDS[i % HANDS.length]), { who: p.who })));
  }

  // The great tree a long way off, against the evening: the last page's light has to be standing on something.
  function farCrown(x, y, z) {
    const g = new THREE.Group(), bark = new THREE.MeshStandardMaterial({ color: 0x5b3a2c, roughness: 1, flatShading: true }), leaf = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }), green = new THREE.Color(0x4f7a3c);
    const add = (geo, mat, px, py, pz) => { const o = new THREE.Mesh(geo, mat); o.position.set(x + px, y + py, z + pz); g.add(o); return o; };
    add(new THREE.CylinderGeometry(2.6, 6.5, 44, 11), bark, 0, -24, -2); add(new THREE.CylinderGeometry(1.8, 0.9, 1.4, 9), bark, 0, -0.5, 0); add(new THREE.CylinderGeometry(4.6, 3.4, 1.0, 12), bark, 0, -1.7, 0);
    for (const [bx, by, tilt] of [[-5, -9, 0.95], [5.4, -10, -0.9], [-3.4, -6, 0.6], [3.4, -5.6, -0.6]]) add(new THREE.CylinderGeometry(0.5, 1.1, 10, 7), bark, bx, by, -1).rotation.z = tilt;
    for (const [px, py, pz, r] of [[-9, -5.4, -3, 4.4], [9.4, -6.2, -3, 4.2], [-4.2, -4.6, -5, 3.6], [4.4, -4.4, -5, 3.7], [-13.5, -9.4, -4, 3.8], [13.6, -10, -4, 3.6]]) add(leafPuff(new THREE.SphereGeometry(r, 8, 6).scale(1.25, 0.8, 1).translate(px, py, pz), green, { fine: 0.35 }), leaf, 0, 0, 0);
    return g;
  }

  function chrome() {
    el = document.createElement('div'); el.id = 'finale';
    el.innerHTML = '<div class="fi-bar fi-top"></div><div class="fi-bar fi-bottom"><p class="fi-line" aria-live="polite"></p></div><button class="fi-skip" type="button">Skip</button>'
      + '<div class="fi-end" hidden><div class="fi-the">The End</div><div class="fi-name"></div><div class="fi-deeds"></div><button class="gold fi-stay" type="button">Stay by the fire</button></div><div class="fi-dark"></div>';
    document.body.appendChild(el); document.body.classList.add('finale-on');
    el.querySelector('.fi-skip').addEventListener('click', (e) => { e.stopPropagation(); stop(); });
    el.querySelector('.fi-stay').addEventListener('click', (e) => { e.stopPropagation(); stop(); });
    el.addEventListener('click', () => turnPage());
    for (const k of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'wheel']) el.addEventListener(k, (e) => e.stopPropagation(), { passive: true });
  }
  function show(i) {
    page = i; t = 0;
    const line = el.querySelector('.fi-line'); line.classList.remove('in'); void line.offsetWidth; line.textContent = PAGES[i].text; line.classList.add('in');
    const dark = el.querySelector('.fi-dark'); dark.classList.remove('blink'); void dark.offsetWidth; dark.classList.add('blink');
  }
  function theEnd() {
    if (page === PAGES.length) return;
    const dark = el.querySelector('.fi-dark'); dark.classList.remove('blink'); void dark.offsetWidth; dark.classList.add('blink');
    page = PAGES.length; t = 0;
    el.classList.add('ended'); el.querySelector('.fi-end').hidden = false;
    el.querySelector('.fi-name').textContent = d.store.me?.name || '';                       // textContent: a player's own name
    el.querySelector('.fi-deeds').textContent = d.deeds();
    el.querySelector('.fi-stay').focus({ preventScroll: true }); d.chime();
  }
  function turnPage() { if (!on || calm < 3 || page >= PAGES.length || t < 0.5) return; if (page + 1 < PAGES.length) show(page + 1); else theEnd(); }

  function start(onDone) {
    if (on || d.store.currentZoneId !== STAGE.zone || !d.store.zoneMeshes) return false;
    on = true; done = onDone || null; clock = 0;
    window.dispatchEvent(new Event('blur'));   // lets go of every held key and charge, by the path a lost window already takes
    for (const k of ['keydown', 'keyup']) window.addEventListener(k, key, true);
    d.closeWindows(); signs = []; d.scene.traverse((o) => { if (o.isSprite) { o.layers.set(1); signs.push(o); } });   // name plates and door signs: out of the lens's layer until it is over
    build(); chrome(); page = 0; t = 0; calm = 0; since = lastAt = performance.now(); el.querySelector('.fi-dark').style.opacity = '1';
    d.dusk(true);
    return true;
  }
  function stop() {
    if (!on) return;
    on = false;
    for (const k of ['keydown', 'keyup']) window.removeEventListener(k, key, true);
    for (const c of cast) { d.scene.remove(c.body); if (c.far) c.body.geometry.dispose(); }
    for (const o of signs) o.layers.set(0); signs = [];
    d.scene.remove(group); cast = []; group = null;
    // and the same going back: a black leaf over the change, let go a few drawn frames later
    const leaf = document.createElement('div'); leaf.style.cssText = 'position:fixed;inset:0;z-index:200;background:#120c0a;pointer-events:none;transition:opacity 700ms'; document.body.appendChild(leaf);
    let n = 0; const lift = () => { if (++n < 4) requestAnimationFrame(lift); else { leaf.style.opacity = '0'; setTimeout(() => leaf.remove(), 800); } }; requestAnimationFrame(lift);
    el.remove(); el = null; document.body.classList.remove('finale-on');
    d.dusk(false);
    const f = done; done = null; if (f) f();
  }
  return {
    get on() { return on; }, get focus() { return centre; }, start, stop, turnPage,
    /** The last word on the lens each frame, after the game has placed it. */
    tick(dt) {
      if (!on) return;
      if (d.store.currentZoneId !== STAGE.zone) { stop(); return; }
      // One more lamp makes the card rebuild its materials, a second or two on a slow one. That is spent in the dark:
      // the first page opens only once three frames in a row have come easily (or it has had long enough).
      if (calm < 3) { const now = performance.now(); calm = now - since > 6000 ? 3 : now - lastAt < 120 ? calm + 1 : 0; lastAt = now; if (calm >= 3) { el.querySelector('.fi-dark').style.opacity = ''; show(0); } else t = 0; }
      t += dt; clock += dt;
      const P = PAGES[Math.min(page, PAGES.length - 1)];
      if (page < PAGES.length && t >= P.s) { if (page + 1 < PAGES.length) show(page + 1); else theEnd(); }
      const k = still() ? 1 : ease(Math.min(1, t / P.s)), mix = (i) => P.a[i] + (P.b[i] - P.a[i]) * (page >= PAGES.length ? 1 : k);
      const over = page >= PAGES.length, cam = d.camera, wide = Math.max(0.46, Math.min(1, (cam.aspect || 1.6) / 1.15));     // an upright phone gets a wider lens from the same spot (further back there are trees)
      cam.position.copy(polar(centre, over ? LAST.a : [mix(0), mix(1), mix(2)]));
      const at = polar(centre, over ? LAST.at : P.at); if (P.up && !over) at.y += P.up * k;
      cam.lookAt(at);
      if (cam.zoom !== wide) { cam.zoom = wide; cam.updateProjectionMatrix(); }
      group.userData.light.intensity = 11 + Math.sin(clock * 11) * 0.5 + Math.sin(clock * 6.3) * 0.7;
      group.userData.halo.material.opacity = Math.max(0.1, Math.min(0.55, (Math.hypot(cam.position.x - centre.x, cam.position.z - centre.z) - 2.5) / 6));   // a glow seen from inside is only fog
      d.frame(centre, cam.position.distanceTo(at));
      for (const c of cast) {
        c.t += dt;
        if (c.far) { c.body.position.y = c.at.y + Math.max(0, Math.sin(c.t * 5 + c.at.x)) * 0.09 * Math.max(0, Math.sin(c.t * 0.8 + c.at.z)); continue; }
        if (c.you && page === 4 && !c.fed && t > 1.6) { c.fed = true; c.st.emoteKind = 'joy'; c.st.emoteT = 0; }        // the pie has been noticed
        else if (c.you && c.fed && c.st.emoteKind === 'joy' && c.st.emoteT > (d.emoteS.joy ?? 2)) { c.st.emoteKind = 'sit'; c.st.emoteT = 0; }
        if (!c.you) {
          if (!c.st.emoteKind && (c.next -= dt) < 0) { c.st.emoteKind = c.who ? 'bow' : ['cheer', 'joy', 'wave', 'dance'][Math.floor(Math.random() * 4)]; c.st.emoteT = 0; c.next = c.who ? 9 : 1 + Math.random() * 3.5; }
          if (c.st.emoteKind && c.st.emoteT > (d.emoteS[c.st.emoteKind] ?? 2)) c.st.emoteKind = null;
        }
        c.st.emoteT += dt; d.animate(c.e, c.st, c.t);
      }
    },
  };
}
