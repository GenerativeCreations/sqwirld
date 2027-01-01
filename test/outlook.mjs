// The first look at a place: once a session per zone, always ends, lets go at once when you play, and never under reduced motion.
import { createOutlook, outlookYaw, openBehind, blend, LOOK } from '../public/js/outlook.js';
import { generateSummitHold } from '../shared/dungeon.js';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const d = generateSummitHold(), run = (o, busyAt = 99) => { const ks = []; for (let t = 0; t < 8; t += 1 / 60) ks.push(o.step(1 / 60, t > busyAt)); return ks; };
const o = createOutlook(); ok(o.begin('a', d, 35, 49, 0.785, false), 'the first visit opens low');
const ks = run(o); ok(ks[0] === 1 && ks.at(-1) === 0 && !o.on, 'it starts full and always ends');
ok(ks.every((k, i) => !i || k <= ks[i - 1] + 1e-9) && ks.every((k, i) => !i || ks[i - 1] - k < 0.05), 'and rises smoothly, never back and never in a jump');
ok(ks.filter((k) => k > 0).length / 60 <= LOOK.hold + LOOK.rise + 0.05, 'in under three and a half seconds');
ok(!o.begin('a', d, 35, 49, 0.785, false) && o.step(1 / 60, false) === 0, 'the second visit is the ordinary one');
ok(o.begin('b', d, 35, 49, 0.785, false), 'another zone has its own first look');
const quick = run(o, 0); ok(quick.filter((k) => k > 0).length / 60 <= LOOK.wait + LOOK.letGo + 0.05, 'a key already held lets it go within a second');
const r = createOutlook(); ok(!r.begin('a', d, 35, 49, 0.785, true) && r.step(1, false) === 0, 'reduced motion never sees it');
const y = outlookYaw(d, 35, 49, 0.785); ok(Math.abs(y) < 0.05, `from the Summit Hold's gate it looks north at the tree (${y.toFixed(3)})`);
ok(Math.abs(outlookYaw(d, 35, 49, 3.1) - 3.1) <= LOOK.turn + 1e-9, 'it never swings the picture more than a short turn');
const pit = { W: 21, H: 21, tiles: new Uint8Array(441).fill(1), heights: new Float32Array(441) }; for (let i = 0; i < 441; i++) if (((i / 21) | 0) > 12) pit.heights[i] = 5;
ok(!openBehind(pit, 10, 11, 0, 0) && openBehind(pit, 10, 11, 0, Math.PI) && openBehind(pit, 10, 16, 5, 0), 'it will not stand the camera inside higher ground, and level ground is open');
const walled = { ...pit, heights: new Float32Array(441).fill(5) }; walled.heights[10 * 21 + 10] = 0; const w = createOutlook(); ok(!w.begin('w', walled, 10, 10, 0, false, 0) && !w.on, 'shut in all round, there is no first look');
const b = blend(0, 1, 0.69, 20); ok(b.turn === 0 && b.pitch === 0.69 && b.reach === 20, 'at rest the playing camera is untouched');
// The lens can be pushed in to 6.5 from any distance it wanted: the cut-away in front of it must never reach the squirrel.
const { readFileSync } = await import('node:fs'), src = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8'), LENS_MIN = +/const LENS_MIN = ([\d.]+)/.exec(src)[1], NEAR_MOST = +/const NEAR_MOST = ([\d.]+)/.exec(src)[1], cut = new Function('NEAR_MOST', 'return ' + /const nearCut = (.+);/.exec(src)[1])(NEAR_MOST);
ok(/uLook\.value\.y = .*nearCut\(camera\.reach, lensOff\.length\(\)\)/.test(src) && [12, 18, 30, 60].every((reach) => cut(reach, LENS_MIN) < LENS_MIN - 1.5) && Math.abs(cut(6, 6) - 1.8) < 1e-9 && cut(18, 18) === NEAR_MOST && NEAR_MOST <= 3, 'however far the lens wanted to stand, what it cuts away stops short of you');
console.log(`OUTLOOK: ${pass} passed / ${fail} failed`); process.exit(fail ? 1 : 0);
