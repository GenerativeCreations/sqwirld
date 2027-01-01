// THE WORLD MAP'S DRAWING. worldmap.js decides what is known, tracked and where everybody is; this file
// only knows how to draw: a parchment sheet with the Great Oak ghosted through it, a wash of colour under
// each zone you have seen, one little inked emblem per zone, clouds over the rest, and your face on a pin.
// Plain 2D canvas, no images. Every function takes the context first.
const INK = '#4a3018';
const hash = (s, k = 0) => { let h = 2166136261 ^ k; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };

// zone -> [the wash under it, its emblem, where its name goes (b below, l left, r right)]
export const MAP_ZONES = Object.freeze({
  firsthollow: ['#8fbf5a', 'stump', 'b'], drey: ['#d9a43c', 'oak', 'b'], oakheart: ['#c98a3c', 'heart', 'b'], roost: ['#8fb4cf', 'nest', 'b'],
  glade: ['#a6cc5c', 'flower', 'b'], meadow: ['#94c04f', 'flower', 'r'], bramblewood: ['#4f7d3a', 'bramble', 'l'],
  cellar: ['#8a6a9c', 'barrel', 'r'], warren: ['#b5793a', 'burrow', 'r'], roots: ['#a35c3c', 'arch', 'r'], canopy: ['#5f9a45', 'crown', 'r'],
  hollowdeep: ['#4a9a72', 'pool', 'r'], rotheart: ['#d9762c', 'toadstool', 'r'], sunlessroot: ['#3f8aa6', 'crystal', 'r'],
  boughmarket: ['#d9a83c', 'tent', 'r'], summithold: ['#9a8a6a', 'flag', 'l'], elderwood1: ['#7d6a4a', 'arch', 'l'], elderwood2: ['#5a7d45', 'crown', 'l'],
  elderwood3: ['#a08a5a', 'spiral', 'l'], elderwood4: ['#7fae52', 'crown', 'l'], elderwood5: ['#f0c04a', 'sun', 'b'],
  stonebough: ['#a89c88', 'bridge', 'b'], scarp: ['#9c8c7c', 'peak', 'b'], aerie: ['#c4b090', 'nest', 'b'],
  shadegate: ['#7f8f7a', 'gate', 'r'], coldmarrow: ['#a9c3d4', 'skull', 'r'], watchthrone: ['#8d93a0', 'owl', 'r'],
});
export const labelSide = (id) => (MAP_ZONES[id] ? MAP_ZONES[id][2] : 'b');

export function paintSheet(c, W, H, zones) {
  const bg = c.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#dfe6cf'); bg.addColorStop(0.2, '#efe2bb'); bg.addColorStop(0.62, '#e8d3a2'); bg.addColorStop(1, '#c9a878');
  c.fillStyle = bg; c.fillRect(0, 0, W, H);
  // the Great Oak, ghosted through the whole sheet: every zone hangs somewhere on it
  // drawn solid on its own layer and laid down once, so limbs that cross do not darken each other
  const out = c, layer = document.createElement('canvas'); layer.width = W; layer.height = H; c = layer.getContext('2d');
  c.fillStyle = '#6b4a28'; c.strokeStyle = '#6b4a28'; c.lineCap = 'round';
  const tx = W * 0.46;
  c.beginPath(); c.moveTo(tx - 46, H * 0.2); c.bezierCurveTo(tx - 30, H * 0.45, tx - 34, H * 0.6, tx - 110, H * 0.72);
  c.lineTo(tx + 120, H * 0.72); c.bezierCurveTo(tx + 40, H * 0.6, tx + 34, H * 0.45, tx + 46, H * 0.2); c.fill();
  const limb = (x0, y0, x1, y1, x2, y2, w) => { let px = x0, py = y0; for (let i = 1; i <= 16; i++) { const t = i / 16, u = 1 - t, x = u * u * x0 + 2 * u * t * x1 + t * t * x2, y = u * u * y0 + 2 * u * t * y1 + t * t * y2; c.lineWidth = w * (1 - t * 0.85); c.beginPath(); c.moveTo(px, py); c.lineTo(x, y); c.stroke(); px = x; py = y; } };
  for (const [a, b, d, e, w] of [[-0.2, 0.2, -0.42, 0.13, 40], [0.2, 0.18, 0.46, 0.12, 38], [-0.18, 0.36, -0.4, 0.33, 30], [0.2, 0.36, 0.44, 0.4, 28], [0, 0.1, 0.06, 0.02, 34]]) limb(tx, H * 0.3, tx + a * W, H * b, tx + d * W, H * e, w);
  for (const [a, b, d, e, w] of [[-0.18, 0.8, -0.42, 0.95, 46], [-0.05, 0.85, -0.12, 1, 34], [0.12, 0.82, 0.2, 1, 40], [0.25, 0.76, 0.5, 0.84, 42]]) limb(tx, H * 0.68, tx + a * W, H * b, tx + d * W, H * e, w);
  out.globalAlpha = 0.24; out.drawImage(layer, 0, 0); c.clearRect(0, 0, W, H); c.fillStyle = '#5f8a3a';
  for (let i = 0; i < 46; i++) { const a = hash('leaf', i) * 6.28, r = Math.sqrt(hash('leaf', i + 99)); c.beginPath(); c.arc(tx + Math.cos(a) * r * W * 0.5, H * 0.13 + Math.sin(a) * r * H * 0.13, 30 + hash('leaf', i + 7) * 38, 0, 7); c.fill(); }
  out.globalAlpha = 0.2; out.drawImage(layer, 0, 0); out.globalAlpha = 1; c = out;
  // a wash of its own colour under each zone you know
  for (const z of zones) {
    const wash = (MAP_ZONES[z.id] || ['#b89a5a'])[0];
    for (let i = 0; i < 4; i++) {
      const x = z.x + (hash(z.id, i) - 0.5) * 56, y = z.y + (hash(z.id, i + 20) - 0.5) * 46, r = 46 + hash(z.id, i + 40) * 34;
      const g = c.createRadialGradient(x, y, r * 0.2, x, y, r);
      const a = z.known ? 0.34 : 0.1;
      g.addColorStop(0, wash + Math.round(a * 255).toString(16).padStart(2, '0')); g.addColorStop(0.8, wash + Math.round(a * 190).toString(16).padStart(2, '0')); g.addColorStop(1, wash + '00');
      c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
    }
  }
  // little inked things where nothing else is: grass up top, pebbles below, stars for the deep
  c.lineCap = 'round';
  for (let i = 0; i < 260; i++) {
    const x = 24 + hash('mark', i) * (W - 48), y = 24 + hash('mark', i + 999) * (H - 48);
    if (zones.some((z) => Math.hypot(z.x - x, z.y - y) < 58)) continue;
    c.strokeStyle = 'rgba(92,66,36,0.38)'; c.fillStyle = 'rgba(92,66,36,0.3)'; c.lineWidth = 1.6;
    if (y < H * 0.52) { c.beginPath(); c.moveTo(x - 4, y - 5); c.lineTo(x - 1, y); c.moveTo(x, y - 8); c.lineTo(x, y); c.moveTo(x + 4, y - 5); c.lineTo(x + 1, y); c.stroke(); } else if (i % 3) { c.beginPath(); c.ellipse(x, y, 3.4, 2.2, 0, 0, 7); c.stroke(); } else { c.beginPath(); c.arc(x, y, 1.5, 0, 7); c.fill(); }
  }
  // the edge of an old sheet, and a rule inside it
  const vg = c.createRadialGradient(W / 2, H / 2, H * 0.34, W / 2, H / 2, H * 0.68);
  vg.addColorStop(0, 'rgba(110,70,26,0)'); vg.addColorStop(1, 'rgba(92,54,18,0.5)');
  c.fillStyle = vg; c.fillRect(0, 0, W, H);
  c.strokeStyle = 'rgba(74,48,24,0.55)'; c.lineWidth = 2.5; c.strokeRect(13, 13, W - 26, H - 26);
  c.lineWidth = 1; c.strokeRect(19, 19, W - 38, H - 38);
}

export function paintCloud(c, x, y, id) {
  const puffs = [[-15, 3, 11], [-4, -6, 13], [10, -3, 12], [17, 5, 9], [2, 6, 12]];
  c.save(); c.translate(x, y); const s = 0.86 + hash(id) * 0.2; c.scale(s, s);
  c.fillStyle = INK; c.globalAlpha = 0.45; for (const [a, b, r] of puffs) { c.beginPath(); c.arc(a, b, r + 1.8, 0, 7); c.fill(); }
  c.globalAlpha = 1; c.fillStyle = '#efe6cd'; for (const [a, b, r] of puffs) { c.beginPath(); c.arc(a, b, r, 0, 7); c.fill(); }
  c.fillStyle = '#fbf5e2'; for (const [a, b, r] of puffs) { c.beginPath(); c.arc(a - 1, b - 3, r * 0.7, 0, 7); c.fill(); }
  c.fillStyle = 'rgba(92,66,36,0.6)'; c.font = "600 18px 'Fredoka', 'Trebuchet MS', sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('?', 1, 1);
  c.restore();
}

// ── the emblems: drawn around (0,0) inside a disc of radius 20, y down ──
const E = {
  P(c, fill, pts, close = true) { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); if (close) c.closePath(); if (fill) { c.fillStyle = fill; c.fill(); } c.stroke(); },
  C(c, fill, x, y, r, ry = r, rot = 0) { c.beginPath(); c.ellipse(x, y, r, ry, rot, 0, 7); if (fill) { c.fillStyle = fill; c.fill(); } c.stroke(); },
};
const EMBLEMS = {
  oak(c) { E.P(c, '#8a5a30', [[-4, 14], [-3, 1], [3, 1], [4, 14]]); E.C(c, '#6fa03f', -7, -2, 7.5); E.C(c, '#6fa03f', 7, -2, 7.5); E.C(c, '#86b84c', 0, -8, 8.5); },
  crown(c) { E.P(c, '#8a5a30', [[-2.5, 14], [-2, 4], [2, 4], [2.5, 14]]); E.C(c, '#4f8238', 0, 3, 12, 6); E.C(c, '#68a045', 0, -3, 9.5, 5.5); E.C(c, '#86bb52', 0, -9, 6.5, 4.5); },
  stump(c) { E.P(c, '#9a6a3a', [[-10, 11], [-8, -3], [8, -3], [10, 11]]); E.C(c, '#e8c78c', 0, -3, 8, 3.6); E.C(c, null, 0, -3, 4, 1.7); E.C(c, '#2f1d0e', 0, 7, 3.4, 4.2); },
  heart(c) { c.beginPath(); c.moveTo(0, 12); c.bezierCurveTo(-18, 0, -11, -13, 0, -5); c.bezierCurveTo(11, -13, 18, 0, 0, 12); c.fillStyle = '#e08a3a'; c.fill(); c.stroke(); E.C(c, null, 0, 0, 4.5); },
  nest(c) { E.C(c, '#fff3d8', -4, -4, 4.4, 6); E.C(c, '#fff3d8', 5, -4, 4.4, 6); E.C(c, '#a8783e', 0, 4, 13, 7); c.beginPath(); c.moveTo(-11, 2); c.lineTo(9, 7); c.moveTo(-8, 8); c.lineTo(11, 2); c.stroke(); },
  flower(c) { c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 14); c.stroke(); E.C(c, '#7fb04a', 5, 9, 5, 2.4, -0.5); for (let i = 0; i < 6; i++) E.C(c, '#fff6e0', Math.cos(i * 1.047) * 6.5, -4 + Math.sin(i * 1.047) * 6.5, 4.2); E.C(c, '#f0b429', 0, -4, 4); },
  bramble(c) { c.lineWidth = 3; c.beginPath(); c.moveTo(-13, 11); c.bezierCurveTo(-8, -18, 6, 14, 12, -10); c.stroke(); c.lineWidth = 1.8; for (const [x, y] of [[-9, -1], [1, 0], [9, 2]]) E.C(c, '#7a3f8a', x, y + 4, 4); E.C(c, '#5f9a45', 8, -9, 5, 3, 0.6); },
  barrel(c) { E.P(c, '#b07a40', [[-9, -11], [9, -11], [12, 0], [9, 12], [-9, 12], [-12, 0]]); c.beginPath(); c.moveTo(-11, -4); c.lineTo(11, -4); c.moveTo(-11, 5); c.lineTo(11, 5); c.moveTo(-3, -11); c.lineTo(-4, 12); c.moveTo(4, -11); c.lineTo(5, 12); c.stroke(); },
  burrow(c) { c.beginPath(); c.moveTo(-15, 11); c.bezierCurveTo(-13, -13, 13, -13, 15, 11); c.closePath(); c.fillStyle = '#b5793a'; c.fill(); c.stroke(); c.beginPath(); c.arc(0, 5, 6.5, Math.PI, 0); c.lineTo(6.5, 11); c.lineTo(-6.5, 11); c.closePath(); c.fillStyle = '#2f1d0e'; c.fill(); c.stroke(); E.P(c, '#fff0d2', [[8, -8], [8, -12], [11, -12], [11, -5]]); E.C(c, '#d9482c', 9.5, -13, 5, 3); },
  arch(c) { c.beginPath(); c.moveTo(-14, 13); c.bezierCurveTo(-12, -20, 12, -20, 14, 13); c.lineTo(7, 13); c.bezierCurveTo(7, -7, -7, -7, -7, 13); c.closePath(); c.fillStyle = '#a3643a'; c.fill(); c.stroke(); c.beginPath(); c.moveTo(-9, 2); c.quadraticCurveTo(-7, -9, 0, -10); c.stroke(); },
  pool(c) { E.C(c, '#3f9aa0', 0, 4, 14, 8); E.C(c, null, 0, 4, 8, 4); E.C(c, '#8fe08a', -6, -7, 3); E.C(c, '#8fe08a', 5, -10, 2.4); E.C(c, '#6fbf5a', 9, 2, 4.5, 2.6); },
  toadstool(c) { E.P(c, '#fff0d2', [[-4, 13], [-3, 0], [3, 0], [4, 13]]); c.beginPath(); c.moveTo(-14, 1); c.bezierCurveTo(-12, -18, 12, -18, 14, 1); c.closePath(); c.fillStyle = '#e0642c'; c.fill(); c.stroke(); for (const [x, y, r] of [[-6, -5, 2.4], [3, -9, 2.6], [8, -3, 2]]) { c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = '#fff0d2'; c.fill(); } },
  crystal(c) { E.P(c, '#5fc8dc', [[-3, 13], [-9, 0], [-4, -14], [2, 0], [2, 13]]); E.P(c, '#8fe4ec', [[2, 13], [2, -3], [7, -10], [12, 1], [8, 13]]); c.beginPath(); c.moveTo(-4, -14); c.lineTo(-3, 13); c.stroke(); },
  tent(c) { E.P(c, '#fff0d2', [[-12, 13], [-12, -2], [12, -2], [12, 13]]); E.P(c, '#d9482c', [[-15, -1], [0, -14], [15, -1]]); E.P(c, '#fff0d2', [[-5, -1], [0, -14], [5, -1]]); E.P(c, '#6b4a28', [[-4, 13], [-4, 4], [4, 4], [4, 13]]); },
  flag(c) { E.P(c, '#b8a888', [[-10, 13], [-10, -2], [-6, -2], [-6, 1], [-2, 1], [-2, -2], [2, -2], [2, 1], [6, 1], [6, -2], [10, -2], [10, 13]]); c.beginPath(); c.moveTo(0, -1); c.lineTo(0, -15); c.stroke(); E.P(c, '#5fae3f', [[0, -15], [11, -11], [0, -7]]); },
  spiral(c) { c.lineWidth = 3; c.beginPath(); for (let i = 0; i <= 50; i++) { const t = i / 50, a = t * 15, r = 1.5 + t * 12; const x = Math.cos(a) * r, y = Math.sin(a) * r; if (i) c.lineTo(x, y); else c.moveTo(x, y); } c.stroke(); },
  sun(c) { for (let i = 0; i < 10; i++) { const a = i * 0.628; E.P(c, '#f0b429', [[Math.cos(a - 0.2) * 9, Math.sin(a - 0.2) * 9], [Math.cos(a) * 16, Math.sin(a) * 16], [Math.cos(a + 0.2) * 9, Math.sin(a + 0.2) * 9]]); } E.C(c, '#ffd85a', 0, 0, 9); },
  bridge(c) { c.beginPath(); c.moveTo(-16, 1); c.quadraticCurveTo(0, -9, 16, 1); c.lineTo(16, 11); c.lineTo(11, 11); c.quadraticCurveTo(0, -4, -11, 11); c.lineTo(-16, 11); c.closePath(); c.fillStyle = '#a89c88'; c.fill(); c.stroke(); for (const x of [-10, 0, 10]) { c.beginPath(); c.moveTo(x, x ? -2 : -4); c.lineTo(x, x ? -9 : -11); c.stroke(); } },
  peak(c) { E.P(c, '#a08c78', [[-15, 12], [-4, -13], [4, 0], [8, -6], [15, 12]]); E.P(c, '#fbf5e2', [[-7.5, -5], [-4, -13], [0, -6], [-3, -4]]); },
  gate(c) { E.P(c, '#8f9a92', [[-13, 13], [-13, -9], [-7, -9], [-7, 13]]); E.P(c, '#8f9a92', [[7, 13], [7, -9], [13, -9], [13, 13]]); E.P(c, '#a9b4aa', [[-16, -8], [-14, -14], [14, -14], [16, -8]]); E.C(c, '#6fa03f', -10, -4, 4, 3); },
  skull(c) { E.C(c, '#f4f8fb', 0, -3, 11.5, 10); E.P(c, '#f4f8fb', [[-5, 5], [-4, 12], [4, 12], [5, 5]]); E.C(c, '#34506a', -4.5, -2, 3, 3.6); E.C(c, '#34506a', 4.5, -2, 3, 3.6); },
  owl(c) { E.C(c, '#8d93a0', 0, 1, 11, 13); E.P(c, '#8d93a0', [[-10, -6], [-9, -15], [-2, -10]]); E.P(c, '#8d93a0', [[10, -6], [9, -15], [2, -10]]); E.C(c, '#ffd85a', -4.5, -4, 4.2); E.C(c, '#ffd85a', 4.5, -4, 4.2); E.C(c, INK, -4.5, -4, 1.2); E.C(c, INK, 4.5, -4, 1.2); E.P(c, '#e0862c', [[-2, 0], [2, 0], [0, 4]]); },
};

export function paintZone(c, id, x, y) {
  const [wash, kind] = MAP_ZONES[id] || ['#b89a5a', 'stump'];
  c.save(); c.translate(x, y); c.lineJoin = 'round'; c.lineCap = 'round';
  c.beginPath(); c.arc(1.5, 3, 23, 0, 7); c.fillStyle = 'rgba(60,34,12,0.35)'; c.fill();
  c.beginPath(); c.arc(0, 0, 23, 0, 7); c.fillStyle = '#f7ebcb'; c.fill();
  c.beginPath(); c.arc(0, 0, 20.5, 0, 7); c.fillStyle = wash + '66'; c.fill();
  c.beginPath(); c.arc(0, 0, 23, 0, 7); c.lineWidth = 2.6; c.strokeStyle = INK; c.stroke();
  c.lineWidth = 1.8; (EMBLEMS[kind] || EMBLEMS.stump)(c);
  c.restore();
}

// your own face on a pin, its point at (x, y)
export function paintYou(c, x, y) {
  c.save(); c.translate(x, y); c.lineJoin = 'round'; c.strokeStyle = INK; c.lineWidth = 2.2;
  c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(-5, -9, -16, -12, -16, -24); c.arc(0, -24, 16, Math.PI, 0); c.bezierCurveTo(16, -12, 5, -9, 0, 0); c.closePath();
  c.fillStyle = '#5fae3f'; c.fill(); c.stroke();
  E.P(c, '#d97a35', [[-10, -26], [-9, -38], [-3, -32]]); E.P(c, '#d97a35', [[10, -26], [9, -38], [3, -32]]);
  E.C(c, '#e8924a', 0, -24, 11, 9.5); c.lineWidth = 0.01; E.C(c, '#fff0d2', 0, -20.5, 6.5, 4.6);
  E.C(c, INK, -4.4, -26, 1.9, 2.4); E.C(c, INK, 4.4, -26, 1.9, 2.4); E.C(c, INK, 0, -22.4, 1.8, 1.2);
  c.restore();
}
