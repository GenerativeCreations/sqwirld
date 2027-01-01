// LIVING DREY §4.1/§4.4.1 — committed ambient-AI micro-benchmark, mirroring
// scripts/balance-report.js's "committed measurement tool" precedent: a script that runs
// the REAL server function (tickPatrols) rather than re-deriving its cost by hand, so the
// numbers in the plan doc stay honest as the code around them changes.
//
// Measures µs/tick for tickPatrols and the wire cost of the `np` ambient-patrol snapshot
// field (game.js's per-tick `s` message) at 2/3/6/8/12/20/40 walkers — the walker counts
// the plan's §4.1 table reports against. Reproduce that table's ≈19 ns/walker/tick and
// ≈20 bytes/walker/snapshot slopes by running this script.
//
// Deterministic setup: every walker gets a small synthetic 4-post square loop offset by
// index, so walker count is the only thing that varies between rows — no terrain lookup,
// no RNG in the setup (tickPatrols itself rolls one Math.random() per arrival, for dwell
// jitter, which is inherent to the function under test and not something this harness
// controls).
//
// This is a benchmark, not a CI gate: no assertions, just a printed table. The CI ceiling
// for ambient patrol cost lives in test/patrolpaths.mjs's "tick cost" block.
//
// Run: node scripts/bench-ambient.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tickPatrols } from '../server/zones.js';
import { round2 } from '../server/state.js';

// TICK_MS is a private const in server/game.js (importing game.js here would drag the
// entire server graph in for one number), so it's read out of the source instead — the
// same derivation test/patrolpaths.mjs uses, so both stay honest against the same file.
const HERE = dirname(fileURLToPath(import.meta.url));
const gameSrc = readFileSync(join(HERE, '..', 'server', 'game.js'), 'utf8');
const tickMatch = gameSrc.match(/^const TICK_MS = (\d+);/m);
const TICK_MS = tickMatch ? Number(tickMatch[1]) : 100;
const DT = TICK_MS / 1000;

// A small square loop per walker, offset so loops don't overlap. tickPatrols does no
// collision checking (that's the whole finding of LIVING DREY §5.1), so the geometry
// here is arbitrary — only the walker COUNT matters for this benchmark.
function syntheticZone(n) {
  const npcs = [];
  for (let i = 0; i < n; i++) {
    const ox = (i % 10) * 20;
    const oz = Math.floor(i / 10) * 20;
    const wps = [
      { x: ox, z: oz },
      { x: ox + 5, z: oz },
      { x: ox + 5, z: oz + 5 },
      { x: ox, z: oz + 5 },
    ];
    npcs.push({
      id: i, x: wps[0].x, z: wps[0].z,
      patrol: { wps, idx: 0, mode: 'walk', pauseUntil: 0, dwell: 3000 },
    });
  }
  return { npcs };
}

// The exact `np` snapshot mapping game.js sends per tick (server/game.js, the zone
// broadcast's `np` field) — kept in lockstep with that line so this script measures what
// actually goes over the wire, not an approximation of it.
function npSnapshotBytes(zone, now) {
  const np = zone.npcs
    .filter((nc) => nc.patrol)
    .map((nc) => [nc.id, round2(nc.x), round2(nc.z), nc.patrol.mode === 'walk' ? 1 : 0]);
  return Buffer.byteLength(JSON.stringify(np), 'utf8');
}

const WALKER_COUNTS = [2, 3, 6, 8, 12, 20, 40];
const WARMUP_TICKS = 5000;
const N = 200_000; // LIVING DREY §4.4.1: 200k iterations

console.log('LIVING DREY §4.1 — ambient patrol cost, measured');
console.log(`(Node ${process.version}, TICK_MS=${TICK_MS}, ${N.toLocaleString()} iterations/row, ${WARMUP_TICKS.toLocaleString()}-tick JIT warmup)\n`);
console.log(`  walkers | tickPatrols µs/tick | np bytes/snapshot | per-viewer wire @10 Hz`);
console.log(`  --------|---------------------|--------------------|-----------------------`);

const rows = [];
for (const n of WALKER_COUNTS) {
  const zone = syntheticZone(n);
  let now = Date.now();

  // Warm the JIT before timing, same idiom as test/patrolpaths.mjs's "tick cost" block.
  for (let i = 0; i < WARMUP_TICKS; i++) { now += TICK_MS; tickPatrols(zone, now, DT); }

  const t0 = process.hrtime.bigint();
  for (let i = 0; i < N; i++) { now += TICK_MS; tickPatrols(zone, now, DT); }
  const usPerTick = Number(process.hrtime.bigint() - t0) / 1000 / N;

  const npBytes = npSnapshotBytes(zone, now);
  const wireKiBs = (npBytes * (1000 / TICK_MS)) / 1024;
  rows.push({ n, usPerTick, npBytes, wireKiBs });

  console.log(
    `  ${String(n).padStart(7)} | ${usPerTick.toFixed(3).padStart(19)} | ${String(npBytes).padStart(18)} | ${wireKiBs.toFixed(2).padStart(19)} KiB/s`,
  );
}

// Slope check, endpoint-to-endpoint (2 walkers → 40 walkers) — the plan's §4.1 measured
// ≈19 ns/walker/tick and ≈20 bytes/walker/snapshot; this is a sanity readout, not a gate.
const lo = rows[0], hi = rows.at(-1);
const nsPerWalker = ((hi.usPerTick - lo.usPerTick) * 1000) / (hi.n - lo.n);
const bytesPerWalker = (hi.npBytes - lo.npBytes) / (hi.n - lo.n);
console.log(`\nslope (${lo.n}→${hi.n} walkers): ${nsPerWalker.toFixed(1)} ns/walker/tick, ${bytesPerWalker.toFixed(1)} bytes/walker/snapshot`);
