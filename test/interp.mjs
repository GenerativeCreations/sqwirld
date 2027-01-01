
import { createPlayoutClock, sampleBuffer, sampleField, pushSample, trimBuffer, EXTRAP_MS } from '../shared/interp.js';
import { mulberry32 } from '../shared/dungeon.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const TICK = 100;          // server snapshot interval, ms
const FRAME = 1000 / 60;   // client render interval, ms
const SPEED = 2 / 1000;    // entity speed: 2 u/s in u/ms, +x direction
const SKEW = 1_722_000_000_000; // server clock domain offset (Date.now vs performance.now scale)

// Build a wire trace: snapshot i is true at serverTs=i*TICK, entity at x=i*TICK*SPEED.
// arrivalJitter(i, rand) returns extra delivery latency; arrivals are monotonicized
// (TCP/WebSocket never reorders). skip(i) drops the snapshot entirely (backpressure).
function makeTrace(n, jitterFn, skipFn) {
  const rand = mulberry32(1234);
  const events = [];
  let lastArrival = -Infinity;
  for (let i = 0; i < n; i++) {
    if (skipFn && skipFn(i)) continue;
    const serverTs = SKEW + i * TICK;
    const arrival = Math.max(lastArrival + 1, i * TICK + 40 + jitterFn(rand, i));
    lastArrival = arrival;
    events.push({ arrival, sample: { t: serverTs, x: i * TICK * SPEED, z: 0, rot: 0, moving: true, e: 0 } });
  }
  return events;
}

// Run the NEW pipeline (playout clock + server-ts buffer) over a trace; returns per-frame
// rendered positions from warmupMs on.
function runNew(events, totalMs, warmupMs) {
  const clock = createPlayoutClock();
  const buf = [];
  const out = [];
  let ei = 0;
  for (let t = 0; t <= totalMs; t += FRAME) {
    while (ei < events.length && events[ei].arrival <= t) {
      clock.observe(events[ei].sample.t, events[ei].arrival);
      pushSample(buf, events[ei].sample);
      ei++;
    }
    const renderT = clock.advance(FRAME);
    if (renderT === null) continue;
    trimBuffer(buf, renderT);
    const s = sampleBuffer(buf, renderT);
    if (s && t >= warmupMs) out.push({ t, x: s.x, moving: s.moving, mode: s.mode });
  }
  return out;
}

// Replicate the OLD pipeline exactly (net.js/main.js before this change): samples
// stamped with ARRIVAL time, renderT = now − 200, lerp buf[0]..buf[1], idle fallback.
function runOld(events, totalMs, warmupMs) {
  const buf = [];
  const out = [];
  let ei = 0;
  for (let t = 0; t <= totalMs; t += FRAME) {
    while (ei < events.length && events[ei].arrival <= t) {
      buf.push({ ...events[ei].sample, t: events[ei].arrival });
      if (buf.length > 12) buf.shift();
      ei++;
    }
    const renderT = t - 200;
    while (buf.length > 2 && buf[1].t <= renderT) buf.shift();
    if (!buf.length) continue;
    let x; let moving;
    if (buf.length >= 2 && buf[0].t <= renderT) {
      const f = Math.min(1, (renderT - buf[0].t) / Math.max(1, buf[1].t - buf[0].t));
      x = buf[0].x + (buf[1].x - buf[0].x) * f;
      moving = buf[1].moving;
    } else { x = buf[buf.length - 1].x; moving = false; }
    if (t >= warmupMs) out.push({ t, x, moving });
  }
  return out;
}

const cv = (frames) => {
  const deltas = [];
  for (let i = 1; i < frames.length; i++) deltas.push(frames[i].x - frames[i - 1].x);
  const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
  const sd = Math.sqrt(deltas.reduce((a, d) => a + (d - mean) ** 2, 0) / deltas.length);
  return { cv: sd / Math.abs(mean), min: Math.min(...deltas), max: Math.max(...deltas) };
};

// ---- 1. THE GATE: constant velocity through ±60ms delivery jitter ----
console.log('smoothness gate (±60ms delivery jitter):');
{
  const trace = makeTrace(220, (rand) => rand() * 120 - 60);
  const nu = cv(runNew(trace, 20000, 2000));
  const old = cv(runOld(trace, 20000, 2000));
  console.log(`    new CV=${nu.cv.toFixed(4)}  old CV=${old.cv.toFixed(4)}`);
  ok(nu.cv < 0.05, `new pipeline renders constant velocity (CV ${nu.cv.toFixed(4)} < 0.05)`);
  ok(nu.min >= 0, 'new pipeline never moves the entity backwards');
  ok(old.cv > 0.2, `PROVEN-FAIL: the old arrival-keyed scheme flunks the same trace (CV ${old.cv.toFixed(4)} > 0.2)`);
}

// ---- 2. burst delivery (TCP head-of-line flood: pairs arrive together) ----
console.log('burst delivery (snapshots arrive in pairs):');
{
  const trace = makeTrace(220, (rand, i) => (i % 2 === 0 ? 90 : 0));
  const nu = cv(runNew(trace, 20000, 2000));
  ok(nu.cv < 0.05, `paired arrivals still render smooth (CV ${nu.cv.toFixed(4)})`);
}

// ---- 3. backpressure skip: every 8th snapshot never sent ----
console.log('backpressure skips (every 8th snapshot dropped by the server):');
{
  const trace = makeTrace(220, (rand) => rand() * 40 - 20, (i) => i % 8 === 7);
  const frames = runNew(trace, 20000, 2000);
  const nu = cv(frames);
  ok(nu.cv < 0.05, `a skipped snapshot lerps across the gap, no stutter (CV ${nu.cv.toFixed(4)})`);
  ok(frames.every((f) => f.moving), 'the moving flag never flickers to idle mid-stride (the old tail stutter)');
}

// ---- 4. network stall: snapshots stop for 600ms, then resume ----
console.log('600ms stall and recovery:');
{
  const trace = makeTrace(220, () => 0, (i) => i >= 60 && i < 66);
  const frames = runNew(trace, 20000, 2000);
  let reversed = false;
  let biggest = 0;
  for (let i = 1; i < frames.length; i++) {
    const d = frames[i].x - frames[i - 1].x;
    if (d < -1e-9) reversed = true;
    biggest = Math.max(biggest, d);
  }
  ok(!reversed, 'stall never moves the entity backwards');
  ok(frames.some((f) => f.mode === 'extrap'), 'grace extrapolation engages when the buffer runs dry');
  ok(frames.some((f) => f.mode === 'hold' && !f.moving), 'past the grace window the entity holds and goes idle');
  const tail = cv(frames.filter((f) => f.t > 12000));
  ok(tail.cv < 0.05, `motion re-smooths after recovery (tail CV ${tail.cv.toFixed(4)})`);
  ok(biggest < TICK * SPEED * 8, `recovery catch-up is bounded, not a visible warp (max step ${biggest.toFixed(3)}u)`);
}

// ---- 5. teleport: never smear across the map ----
console.log('teleport snap:');
{
  const trace = makeTrace(100, () => 0);
  for (let i = 50; i < trace.length; i++) trace[i].sample.x += 10; // 10u jump between snapshots 49→50
  const frames = runNew(trace, 9000, 2000);
  const smeared = [];
  for (let i = 1; i < frames.length; i++) {
    const d = frames[i].x - frames[i - 1].x;
    if (d > 0.5 && d < 9) smeared.push(d);
  }
  ok(smeared.length === 0, 'a >4u teleport arrives as one snap, no intermediate smear frames');
}

// ---- 6. pushSample invariants ----
console.log('pushSample invariants:');
{
  const buf = [];
  pushSample(buf, { t: 100, x: 1 });
  pushSample(buf, { t: 200, x: 2 });
  pushSample(buf, { t: 200, x: 3 });
  ok(buf.length === 2 && buf[1].x === 3, 'same-timestamp push replaces, never duplicates');
  pushSample(buf, { t: 50, x: 4 });
  ok(buf.length === 1 && buf[0].x === 4, 'a rewound timestamp (domain switch) resets the buffer');
  for (let i = 0; i < 40; i++) pushSample(buf, { t: 1000 + i, x: i });
  ok(buf.length === 12, 'buffer is capped (no per-entity memory growth)');
}

// ---- 7. old-server fallback: arrival-stamped samples through the new clock ----
console.log('old-server fallback (no msg.ts — samples stamped with arrival time):');
{
  const rand = mulberry32(99);
  const events = [];
  let lastArrival = -Infinity;
  for (let i = 0; i < 220; i++) {
    const arrival = Math.max(lastArrival + 1, i * TICK + 40 + (rand() * 80 - 40));
    lastArrival = arrival;
    events.push({ arrival, sample: { t: arrival, x: i * TICK * SPEED, z: 0, rot: 0, moving: true, e: 0 } });
  }
  const frames = runNew(events, 20000, 2000);
  const nu = cv(frames);
  const old = cv(runOld(events.map((e) => ({ arrival: e.arrival, sample: e.sample })), 20000, 2000));
  ok(frames.length > 900, 'fallback path renders');
  ok(nu.min >= -1e-9, 'fallback never reverses');
  ok(nu.cv <= old.cv + 1e-9, `fallback is no worse than the old scheme (CV ${nu.cv.toFixed(4)} vs ${old.cv.toFixed(4)})`);
}

// ---- 8. clock discipline ----
console.log('playout clock discipline:');
{
  const clock = createPlayoutClock();
  ok(clock.advance(FRAME) === null, 'clock returns null before the first snapshot');
  let arrival = 0;
  for (let i = 0; i < 100; i++) { arrival = i * TICK; clock.observe(SKEW + i * TICK, arrival); for (let f = 0; f < 6; f++) clock.advance(FRAME); }
  ok(Math.abs(clock.delay() - 200) < 30, `delay floors near 2x the snapshot interval on a clean link (${clock.delay().toFixed(0)}ms)`);
  const head = clock.advance(0);
  // The head trails serverNow by delay(), so its lag behind the NEWEST snapshot
  // oscillates within [delay − interval, delay] — ≥95ms of cushion means a one-snapshot
  // delivery gap still lands inside the bracket.
  const lag = (SKEW + 99 * TICK) - head;
  ok(lag >= 95 && lag <= 405, `playout head trails the newest snapshot by a sane cushion (${lag.toFixed(0)}ms)`);
}

// A flag read at the playout time (the animation lane: the sprint bit, `sp`) comes off the same sample the
// sampler reads `moving` from: the bracket's right edge, the newest past the end, the oldest before the start.
{
  const buf = [];
  for (const [t, sp, moving] of [[1000, false, true], [1100, true, true], [1200, true, true], [1300, false, false]]) pushSample(buf, { t, x: 0, z: t / 100, rot: 0, moving, sp });
  const both = (ts) => [sampleField(buf, ts, 'sp'), sampleBuffer(buf, ts).moving];
  ok(sampleField(buf, 1050, 'sp') === true && sampleField(buf, 1150, 'sp') === true && sampleField(buf, 1250, 'sp') === false, 'sampleField reads the bracket\'s right-hand sample, as moving is read');
  ok(sampleField(buf, 1400, 'sp') === false && sampleField(buf, 900, 'sp') === false && sampleField([], 1000, 'sp') === undefined, '…the newest past the end, the oldest before the start, nothing from an empty buffer');
  ok(JSON.stringify(both(1250)) === JSON.stringify([false, false]), '…so the bit drops on the same frame the motion stops');
  ok(sampleField([{ t: 0, x: 0, z: 0, rot: 0, moving: true }], 10, 'sp') === undefined, '…and a sample without it (an older server) reads undefined');
}

console.log(failed ? `\ninterp: ${failed} FAILED` : '\ninterp: all passed');
process.exit(failed ? 1 : 0);
