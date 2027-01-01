import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = (f) => readFileSync(new URL(`../public/js/${f}`, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
for (const f of ['entities.js', 'storyfires.js', 'crowd.js', 'fx.js', 'market.js']) assert.ok(!/new THREE\.(Point|Spot)Light\(/.test(src(f)), `${f} puts a lamp on something that comes and goes: use flame.js buildHalo`);
const m = src('main.js');
assert.match(m, /if \(!program \|\| joined\.has\(program\)\) continue;/, 'the warm-up pauses once per program, not once per material');
assert.match(m, /p\.usedTimes\+\+/, 'a zone\'s programs outlive the visit');
console.log('travel: doorways stay quick');
