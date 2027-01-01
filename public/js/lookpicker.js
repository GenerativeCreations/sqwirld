// THE LOOK PICKER: one part of the sqwirl at a time (fur, eyes, ears, body), and every shape shown as a picture of YOUR
// sqwirl wearing it, in your colours. ui.js buildCustomizer hands it the option lists; the title screen's creator and the
// Preening Mirror both use it, beside the stage (lookstage.js), which follows the open part.
import * as THREE from 'three';
import { createSquirrel, disposeActor, FUR_COLORS, BELLY_COLORS, EYE_COLORS, EYE_GLOWS, EYE_COLOR_NAMES } from './actors.js';
import { studio } from './look.js';
import { tuftsOf } from '/shared/facegeom.js';

export const FUR_NAMES = ['rust', 'chestnut', 'fawn', 'cocoa', 'ash', 'slate', 'honey', 'plum', 'bluebell', 'clover', 'raspberry', 'cream', 'silver', 'sable', 'ginger', 'storm', 'moss', 'apricot'];
export const BELLY_NAMES = ['cream', 'snow', 'oat', 'mushroom'];
export const CHONK_WORDS = ['slim', 'slim', 'light', 'light', 'fit', 'just right', 'round', 'round', 'plump', 'chonky', 'chonkiest'];
const css = (n) => '#' + n.toString(16).padStart(6, '0');
const iris = (i) => `radial-gradient(circle at 50% 78%, ${css(EYE_GLOWS[i])} 8%, ${css(EYE_COLORS[i])} 62%)`;

// ---- the pictures: one small renderer, kept, and one picture a frame ----
const VIEW = {   // the height it looks at, half the height it shows, and the turn
  eyes: { y: 1.0, r: 0.31, yaw: -0.2 }, patch: { y: 0.99, r: 0.4, yaw: 0 }, ears: { y: 1.2, r: 0.47, yaw: -0.4 },
  tail: { y: 0.76, r: 0.86, yaw: -1.3 }, whole: { y: 0.72, r: 0.86, yaw: -0.45 },
};
const PX = 144;
let shop = null, busy = false;
const queue = [];
function openShop() {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.outputColorSpace = THREE.SRGBColorSpace; r.setSize(PX, PX, false);
  const s = new THREE.Scene(), k = new THREE.DirectionalLight(0xffffff, 0.85);
  k.position.set(2.5, 6, 5); s.add(new THREE.AmbientLight(0xffffff, 1.75), k);
  return { r, s, c: new THREE.OrthographicCamera(-1, 1, 1, -1, -6, 12) };
}
const wanted = (job) => job.canvas.isConnected && job.canvas.dataset.want === job.key;
function work() {
  let job = queue.shift();
  while (job && !wanted(job)) job = queue.shift();   // the look has moved on: that picture is not wanted any more
  if (!job) { busy = false; return; }
  try {
    shop = shop || openShop();
    const v = VIEW[job.view], e = createSquirrel(job.look);
    e.group.rotation.y = v.yaw; shop.s.add(e.group);
    Object.assign(shop.c, { left: -v.r, right: v.r, top: v.r, bottom: -v.r }); shop.c.updateProjectionMatrix();
    shop.c.position.set(0, v.y + 0.35, 4); shop.c.lookAt(0, v.y, 0);
    studio(() => shop.r.render(shop.s, shop.c)); shop.s.remove(e.group); disposeActor(e.group);
    const g = job.canvas.getContext('2d');
    g.clearRect(0, 0, PX, PX); g.drawImage(shop.r.domElement, 0, 0);
  } catch { job.canvas.dataset.want = ''; }   // no picture this time: the tile keeps its name, and the next change asks again
  requestAnimationFrame(work);
}
function picture(canvas, look, view) {
  const key = view + JSON.stringify(look);
  if (canvas.dataset.want === key) return;
  canvas.dataset.want = key;
  queue.push({ canvas, key, look: { ...look }, view });
  if (!busy) { busy = true; requestAnimationFrame(work); }
}

// ---- the picker ----
export const PARTS = [['fur', 'Fur'], ['eyes', 'Eyes'], ['ears', 'Ears'], ['body', 'Body']];
let uid = 0;

export function buildLookPicker(root, look, options, { onChange = () => {}, onPart = () => {}, onTry = null } = {}) {
  const id = root.dataset.pick || (root.dataset.pick = 'mk' + ++uid);
  let part = root.dataset.part || 'fur';
  const syncs = [], nows = {};
  let trying = 0;
  root.replaceChildren();
  root.classList.add('mk-pick');
  const make = (tag, cls, parent, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; if (tag === 'button') e.type = 'button'; parent?.appendChild(e); return e; };
  const tabs = make('div', 'mk-tabs', root), panel = make('div', 'mk-panel', root);
  tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Parts of your sqwirl');
  panel.setAttribute('role', 'tabpanel'); panel.id = id + '-panel';
  const value = (key) => (key === 'tufts' ? tuftsOf(look) : key === 'chonk' ? look.chonk ?? 5 : look[key] || 0);
  const set = (key, v) => {
    if (value(key) === v) return;   // already so: nothing to change, and nothing to undo
    if (key === 'ears') look.tufts = tuftsOf(look);   // the tufts are a choice of their own: a new ear shape keeps them as they are
    look[key] = v;
    clearTimeout(trying); trying = 0; sync(); onChange(key);
  };
  const sync = () => { for (const s of syncs) s(); };

  // a heading that names what is chosen, and its row of choices
  const section = (label, key, names, cls) => {
    const s = make('div', 'mk-sec', panel), h = make('div', 'mk-head', s), hid = `${id}-${key}`;
    make('span', 'mk-label', h, label).id = hid;
    const now = make('span', 'mk-now', h), row = make('div', cls, s);
    row.setAttribute('role', 'group'); row.setAttribute('aria-labelledby', hid);
    nows[key] = (i) => { now.textContent = names[i ?? value(key)] ?? ''; };
    syncs.push(() => nows[key]());
    return row;
  };
  const choice = (row, key, i, name, cls) => {
    const b = make('button', cls, row);
    b.dataset.key = key; b.dataset.i = i; b.title = name;
    b.addEventListener('click', () => set(key, i));
    if (onTry) {   // a mouse resting on a choice: your sqwirl tries it on, and the heading says its name
      b.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'mouse' || value(key) === i) return;
        clearTimeout(trying); nows[key](i);
        trying = setTimeout(() => onTry({ ...look, ...(key === 'ears' ? { tufts: tuftsOf(look) } : {}), [key]: i }), 110);
      });
      b.addEventListener('pointerleave', (e) => {
        if (e.pointerType !== 'mouse') return;
        clearTimeout(trying); nows[key](); trying = setTimeout(() => onTry(null), 60);
      });
    }
    syncs.push(() => { const on = value(key) === i; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', String(on)); });
    return b;
  };
  const tiles = (label, key, names, view, with_ = (i) => ({ [key]: i })) => {
    const row = section(label, key, names, 'mk-tiles');
    row.style.setProperty('--n', names.length === 4 ? 4 : 3);
    names.forEach((name, i) => {
      const b = choice(row, key, i, name, 'mk-tile'), c = make('canvas', '', b);
      c.width = c.height = PX; c.setAttribute('aria-hidden', 'true');
      make('span', 'mk-name', b, name);
      syncs.push(() => picture(c, { ...look, tufts: tuftsOf(look), ...with_(i) }, view));
    });
  };
  const dots = (label, key, names, paint) => {
    const row = section(label, key, names, 'mk-dots');
    names.forEach((name, i) => { const b = choice(row, key, i, name, 'mk-dot'); b.setAttribute('aria-label', name); paint(b, i); });
  };
  const chonk = () => {
    const row = section('Chonk', 'chonk', CHONK_WORDS, 'mk-chonk');
    const end = (name, v, by) => {
      const b = make('button', 'mk-tile', row), c = make('canvas', '', b);
      c.width = c.height = PX; c.setAttribute('aria-hidden', 'true'); make('span', 'mk-name', b, name);
      b.addEventListener('click', () => set('chonk', Math.max(0, Math.min(10, value('chonk') + by))));
      syncs.push(() => picture(c, { ...look, chonk: v }, 'whole'));
    };
    end('slimmer', 0, -1);
    const s = make('input', 'mk-slider', row);
    Object.assign(s, { type: 'range', min: '0', max: '10', step: '1' }); s.setAttribute('aria-labelledby', `${id}-chonk`);
    s.addEventListener('input', () => set('chonk', Number(s.value) | 0));
    syncs.push(() => { s.value = String(value('chonk')); s.setAttribute('aria-valuetext', CHONK_WORDS[value('chonk')]); });
    end('chonkier', 10, 1);
  };
  const draw = {
    fur() {
      dots('Fur', 'fur', FUR_NAMES.slice(0, FUR_COLORS.length), (b, i) => { b.style.background = css(FUR_COLORS[i]); });
      dots('Belly', 'belly', BELLY_NAMES, (b, i) => { b.style.background = css(BELLY_COLORS[i]); });
      tiles('Face patch', 'patch', options.patch, 'patch');
    },
    eyes() {
      tiles('Eye shape', 'eyeShape', options.eyeShape, 'eyes');
      dots('Eye color', 'eyes', EYE_COLOR_NAMES, (b, i) => { b.style.background = iris(i); });
      dots('Other eye', 'eyes2', ['same', ...EYE_COLOR_NAMES], (b, i) => { if (i) b.style.background = iris(i - 1); else { b.classList.add('mk-same'); b.textContent = 'Same'; } });
    },
    ears() {
      tiles('Ear shape', 'ears', options.ears, 'ears');
      tiles('Ear tufts', 'tufts', options.tufts, 'ears');
    },
    body() { chonk(); tiles('Tail', 'tail', options.tail, 'tail'); },
  };
  const show = (p, tell = true) => {
    if (trying) { clearTimeout(trying); trying = 0; onTry?.(null); }
    part = root.dataset.part = p;
    syncs.length = 0; panel.replaceChildren(); panel.scrollTop = 0;
    for (const b of tabs.children) { const on = b.dataset.part === p; b.classList.toggle('sel', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; if (on) panel.setAttribute('aria-labelledby', b.id); }
    draw[p](); sync();
    if (tell) onPart(p);
  };
  for (const [p, label] of PARTS) {
    const b = make('button', 'mk-tab', tabs, label);
    b.dataset.part = p; b.id = `${id}-tab-${p}`; b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', panel.id);
    b.addEventListener('click', () => show(p));
  }
  tabs.addEventListener('keydown', (e) => {   // left and right walk the tabs, as tabs do everywhere
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const n = (PARTS.findIndex(([p]) => p === part) + by + PARTS.length) % PARTS.length;
    show(PARTS[n][0]); tabs.children[n].focus();
  });
  show(part, false);
  return { sync, show };
}
