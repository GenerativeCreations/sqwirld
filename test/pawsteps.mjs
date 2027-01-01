// PAWSTEPS: the ground under the paws, the beat of the feet, and sounds that stay small.
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
import fs from 'node:fs';
import assert from 'node:assert/strict';

const P = await import('../public/js/pawsteps.js');
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.window = {}; globalThis.document = { hidden: false };
const { OfflineCtx, meter } = await import('../scripts/audio-offline.mjs');

// 1. A made-up floor, one cell of each kind
const d = { W: 6, H: 1, tiles: [1, 1, 1, 1, 1, 1], heights: [0, 0, 0, 1, 1, 0], bridges: [-1, -1, 3, -1, -1, -1],
  bridgeStyle: [0, 0, 1, 0, 0, 0], floorStyle: [0, 3, 1, 0, 2, 0], tileType: [0, 0, 0, 0, 0, 1], tileTypes: [{ id: 1, key: 'mud' }] };
const at = (tx, y = 0) => P.groundAt(d, 'meadow', tx * 2 + 1, 1, y);
assert.equal(at(0), 'grass', 'an unnamed cell is its zone');
assert.equal(at(1), 'stone');
assert.equal(at(2, 0), 'grass', 'under the bridge');
assert.equal(at(2, 3), 'stone', 'on the bridge');
assert.equal(at(3, 1), 'wood', 'a raised cell nobody named is drawn as plank, and sounds like it');
assert.equal(at(4, 1), 'earth');
assert.equal(at(5), 'earth', 'mud');
assert.equal(P.groundAt(d, 'meadow', -50, 0), 'grass', 'off the map is not a crash');
assert.equal(P.groundAt(null, 'depths:4', 0, 0), 'stone');

// 2. The beat: two paws a stride, and a gallop's come in pairs
const beats = (gallop) => { const t = []; for (let p = 0.001; p < 4; p += 0.02) if (P.pawDown(p, p + 0.02, gallop)) t.push(p); return t; };
assert.equal(beats(false).length, 8, 'a walk pads twice a stride');
const g = beats(true); assert.equal(g.length, 8);
const gaps = g.slice(1).map((v, i) => v - g[i]);
assert.ok(Math.max(...gaps) > Math.min(...gaps) * 1.8, 'a gallop goes da-dum, not tick-tick');
assert.ok(!P.pawDown(1, 1, false) && !P.pawDown(3.9, 0.1, false) && !P.pawDown(undefined, 1, false), 'a still squirrel is quiet, and so is a reset clock');

// 3. Every ground has a voice, and every weapon family
const AUD = await import('../public/js/audio.js');
const { FAMILY } = await import('../public/js/weaponpose.js');
for (const k of P.GROUNDS) assert.ok(AUD.STEP_GROUNDS.includes(k), `no pawstep for ${k}`);
for (const f of new Set([...Object.values(FAMILY), 'paw'])) assert.ok(AUD.SWING_FAMILIES.includes(f), `no swing for ${f}`);

// 4. The level. Feet are heard five to eight times a second, so they must sit well under a hit, on every ground.
const SR = 44100, ctx = new OfflineCtx(SR);
globalThis.window.AudioContext = function A() { return ctx; };
const loud = (fn) => { ctx._sources = []; ctx.__setTime(0.05); fn(); ctx.__setTime(0); return meter(ctx.render(1.2), SR, 0).lmax; };
const hit = loud(() => AUD.sfx.hitEnemy());
const rows = [];
for (const k of P.GROUNDS) {
  const v = Math.max(...[1, 2, 3, 4].map(() => loud(() => AUD.sfx.step(k, { gain: 0.62 })))) - hit;
  rows.push(`${k} ${v.toFixed(1)}`);
  assert.ok(v < -7, `a pawstep on ${k} is only ${(-v).toFixed(1)} dB under a hit`);
  assert.ok(v > -24, `a pawstep on ${k} is ${(-v).toFixed(1)} dB under a hit: nobody will hear it`);
}
const sw = [];
for (const f of AUD.SWING_FAMILIES) {
  const v = loud(() => AUD.sfx.attack(f)) - hit; sw.push(`${f} ${v.toFixed(1)}`);
  assert.ok(v < 3 && v > -12, `the ${f} swing sits ${v.toFixed(1)} dB from a hit`);
}
// 5. The feet are the feet's clock: no timer
const main = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
assert.match(main, /motionHooks\.paws\(entity, m\.pawAt, m\.gait, gallop, m\.speed\)/);
assert.match(main, /motionHooks\.paws = [^\n]*pawDown\(from, to, gallop\)/);
console.log(`✓ pawsteps: grounds, beat, voices; dB against a hit: ${rows.join(', ')}; swings: ${sw.join(', ')}`);
