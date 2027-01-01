import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
import fs from 'node:fs';
const { stairStep, mayRun, STAIR } = await import('../public/js/stairs.js');
const { resolveHeight } = await import('../shared/dungeon.js');
const { easeFoot } = await import('../public/js/camassist.js');
let failed = 0; const ok = (c, m) => { console.log((c ? '  \u2713 ' : '  \u2717 FAIL: ') + m); if (!c) failed++; };

// eight treads up from x = 12, then a landing. The ground runs on underneath, as it does under the editor's own stairs.
const N = 40, X0 = 6;
const stair = (rise) => { const d = { W: N, H: N, tiles: new Uint8Array(N * N).fill(1), heights: new Float32Array(N * N), bridges: new Float32Array(N * N).fill(-1) };
  for (let y = 12; y < 24; y++) for (let k = 0; k < 20; k++) d.bridges[y * N + X0 + k] = rise * Math.min(8, k + 1); return d; };
// the walker: its layer is carried from step to step, as main.js and the server carry it
function walk({ rise = 0.5, v = 7, run = false, hz = 60, down = false, slant = 0, stopAt = Infinity, secs = 4 }) {
  const d = stair(rise), b = {}, dt = 1 / hz, dir = down ? -1 : 1; let x = down ? (X0 + 11) * 2 : 8, z = 29, layer = down ? rise * 8 : 0; const log = []; let old = layer;
  for (let t = 0; t < secs; t += dt) {
    const go = t < stopAt; if (go) { x += dir * v * dt * Math.cos(slant); z += v * dt * Math.sin(slant); }
    const l = resolveHeight(d, x, z, layer); const crossed = Math.abs(l - layer) > 0.01; layer = l;
    const y = stairStep(b, d, x, z, layer, dt, run); old += (layer - old) * Math.min(1, dt * 14);
    log.push({ t, x, layer, y, u: b.u, n: b.n || 0, crossed, old }); if (!down && x > (X0 + 11) * 2 || down && x < 8) break;
  }
  return log;
}
console.log('\nSTAIRBOUND A: up, every body clears every tread');
for (const rise of [0.25, 0.5, 0.75]) for (const [v, run] of [[7, false], [8.05, false], [11.2, true], [12.9, true]]) for (const hz of [30, 60, 144]) for (const slant of [0, 0.35]) {
  const L = walk({ rise, v, run, hz, slant }), low = Math.min(...L.map((q) => q.y - q.layer)), was = Math.min(...L.map((q) => q.old - q.layer));
  const top = Math.max(...L.map((q) => q.y - q.layer)), leaps = L.at(-1).n;
  // a frame's own travel is allowed for at 30 Hz; the old way put the feet a whole tread under
  if (!(low > -0.12 && was < -0.4 * rise && top < 1.05 && Math.abs(L.at(-1).y - L.at(-1).layer) < 0.02 && (run ? leaps <= 6 : leaps >= 7 && leaps <= 9)))
    ok(false, `rise ${rise}, ${v} u/s${run ? ' run' : ''}, ${hz} Hz, slant ${slant}: feet ${low.toFixed(2)} under the tread at worst (was ${was.toFixed(2)}), ${top.toFixed(2)} over it at most, ${leaps} leaps`);
}
{ const w = walk({}), r = walk({ v: 11.2, run: true }); ok(!failed, `72 climbs: the feet are over the tread when the body gets there (the old ease was a whole tread under it); a walk takes ${w.at(-1).n} leaps for 8 treads, a run ${r.at(-1).n}`); }
console.log('\nSTAIRBOUND B: down, and stopping half-way');
for (const [v, run] of [[7, false], [11.2, true]]) for (const hz of [30, 60, 144]) {
  const L = walk({ v, run, hz, down: true }), low = Math.min(...L.map((q) => q.y - q.layer)), top = Math.max(...L.map((q) => q.y - q.layer));
  ok(low > -0.12 && top < 1.3 && Math.abs(L.at(-1).y) < 0.02, `down at ${v} u/s, ${hz} Hz: never through a tread (${low.toFixed(2)}), never floating off (${top.toFixed(2)})`);
}
{ let worst = 0, jump = 0; for (let s = 0.3; s < 2; s += 0.05) for (const run of [false, true]) { const L = walk({ v: run ? 11.2 : 7, run, stopAt: s, secs: s + 0.6 }); const e = L.at(-1); worst = Math.max(worst, Math.abs(e.y - e.layer)); for (let i = 1; i < L.length; i++) jump = Math.max(jump, Math.abs(L[i].y - L[i - 1].y)); }
  ok(worst < 0.02 && jump < 0.3, `let go anywhere on the stair and it comes down on the tread it is on (${worst.toFixed(3)} u off after 0.6 s; the most it moves in a frame ${jump.toFixed(2)} u)`); }
{ const b = {}, d = stair(0.5); stairStep(b, d, 8, 29, 0, 1 / 60); let y = 0; for (let i = 0; i < 60; i++) y = Math.max(y, stairStep(b, d, 8, 29, 0, 1 / 60)); ok(y === 0, 'standing at the foot of a stair it stands still');
  ok(stairStep(b, d, 30, 29, 4, 1 / 60) === 4, 'carried to another place, it is drawn there at once'); }
console.log('\nSTAIRBOUND C: out of breath');
{ const sim = (rule) => { const p = {}; let st = 100, on = false, flips = 0; for (let i = 0; i < 60 * 12; i++) { const r = rule(p, st); if (r !== on) { flips++; on = r; } st = r ? Math.max(0, st - 32 / 60) : Math.min(100, st + 18 / 60); } return flips; };
  const was = sim((p, st) => st > 1), now = sim((p, st) => mayRun(p, true, st, 100));
  ok(was > 200 && now <= 12, `Shift held for 12 s: the run starts or stops ${now} times (it was ${was})`);
  const p = {}; mayRun(p, true, 0, 100); ok(!mayRun(p, true, 10, 100) && !mayRun(p, false, 10, 100) && mayRun(p, true, 10, 100), 'letting go and asking again runs on what breath there is'); }
{ let y = 0, big = 0, prev = 0, layer = 0; for (let i = 0; i < 120; i++) { if (i % 17 === 0) layer += 0.5; y = easeFoot(y, layer, 1 / 60); if (i > 30) big = Math.max(big, y - prev); prev = y; } ok(big < 0.075, `the lens climbs a stair as a slope: at most ${big.toFixed(3)} u a frame`);
  ok(easeFoot(0, 9, 1 / 60) === 9 && easeFoot(null, 3, 1 / 60) === 3, '…and a new place is seen at once'); }
const main = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
ok(/stairStep\(st0,/.test(main) && /stairStep\(rs,/.test(main) && /mayRun\(puff,/.test(main) && /stair: rs/.test(main), 'main.js draws you and everybody else this way');
console.log(failed ? `\nSTAIRBOUND FAIL (${failed})` : '\nSTAIRBOUND PASS'); process.exit(failed ? 1 : 0);
