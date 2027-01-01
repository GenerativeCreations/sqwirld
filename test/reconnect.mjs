// DOS-5 regression: the client's reconnect backoff must be JITTERED and FINITE, and the
// close-code handling in net.js must not strand a player on a silent title screen.
//
// THE BUG: public/js/net.js computed `delay = Math.min(cap, 1000 * Math.pow(1.7, attempt - 1))`
// with no Math.random() anywhere in the reconnect path. Every client dropped in the same instant
// therefore retried in the SAME instant, forever — a deterministic function of a shared attempt
// counter never desynchronizes. On a PROTO-bumped redeploy with 150 players: all sockets close
// 4100 together → 150 simultaneous reconnects at exactly T+1000ms → 150 scrypt verifications
// (~150ms of CPU each) funnelled through libuv's 4-thread pool ≈ 22 CPU-seconds of hashing,
// spiking tick p95 → then all 150 clients hit the fixed T+1500ms PROTO reload and re-fetch
// ~1.3MB of uncacheable bundle each, served by fs.readFile on the SAME saturated threadpool.
//
// Two layers, matching test/loginflow.mjs's precedent: (1) the real arithmetic, exercised
// directly against the extracted pure module; (2) a source contract over net.js so the wiring
// can't silently regress back to a fixed delay or lose the load-shedding close-code handling.
//
// Run: node test/reconnect.mjs

import fs from 'node:fs';
import { reconnectDelay, reloadDelay, jitter, MAX_RECONNECT_ATTEMPTS } from '../public/js/backoff.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

console.log('DOS-5: reconnect backoff is jittered, bounded, and finite');

// --- (1) the herd is actually spread -----------------------------------------
// The load-bearing property: 150 clients on the SAME attempt number must not agree on a delay.
{
  const herd = Array.from({ length: 150 }, () => reconnectDelay(1));
  const distinct = new Set(herd).size;
  ok(distinct > 100, `150 clients retrying attempt #1 get ${distinct} distinct delays (pre-fix: exactly 1)`);
  const spread = Math.max(...herd) - Math.min(...herd);
  ok(spread > 300, `…spread across a ${spread}ms window rather than landing in the same millisecond`);
  // Pre-fix this was EXACTLY 1000 for every client, every time. Prove the fixed value is gone.
  ok(!herd.every((d) => d === 1000), 'attempt #1 is no longer the fixed 1000ms every client shared');
}

// --- (2) jitter is ±50% of the base, and stays there ---------------------------
{
  const samples = Array.from({ length: 2000 }, () => jitter(1000));
  ok(Math.min(...samples) >= 500, `jitter never drops below 50% of base (min ${Math.min(...samples)})`);
  ok(Math.max(...samples) <= 1500, `jitter never exceeds 150% of base (max ${Math.max(...samples)})`);
  // A seam for determinism: the rnd source is injectable, so the band edges are exactly pinned.
  ok(jitter(1000, () => 0) === 500, 'the low edge of the band is exactly 0.5x base');
  ok(jitter(1000, () => 0.999999) === 1500, 'the high edge of the band is exactly 1.5x base');
}

// --- (3) the exponential shape survives, and the cap still caps ----------------
{
  const mid = () => 0.5; // no jitter — isolate the underlying curve
  ok(reconnectDelay(1, 15000, mid) === 1000, 'attempt 1 still bases at 1000ms');
  ok(reconnectDelay(2, 15000, mid) === 1700, 'attempt 2 still bases at 1700ms (1.7x growth kept)');
  ok(reconnectDelay(3, 15000, mid) === 2890, 'attempt 3 still bases at 2890ms');
  ok(reconnectDelay(30, 15000, mid) === 15000, 'a far-out attempt is clamped to the 15s cap');
  ok(reconnectDelay(30, 5000, mid) === 5000, "…and to the tighter 5s cap used during a deploy (W9's faster rejoin)");
  // The cap bounds the BASE; jitter may carry a capped delay up to 1.5x, which is the point.
  const capped = Array.from({ length: 500 }, () => reconnectDelay(30, 15000));
  ok(Math.max(...capped) <= 22500 && new Set(capped).size > 100,
    'even at the cap the delays are still spread (a herd stuck at the ceiling must not re-synchronize)');
}

// --- (4) the retry loop is FINITE ---------------------------------------------
{
  ok(Number.isFinite(MAX_RECONNECT_ATTEMPTS) && MAX_RECONNECT_ATTEMPTS > 0,
    `there is a real attempt ceiling (${MAX_RECONNECT_ATTEMPTS}) — the loop used to retry forever`);
  ok(MAX_RECONNECT_ATTEMPTS >= 20,
    '…and it is generous enough to ride out a 30-90s Railway redeploy without giving up on a live player');
}

// --- (5) the PROTO reload is jittered too --------------------------------------
{
  const reloads = Array.from({ length: 150 }, () => reloadDelay(1500));
  ok(new Set(reloads).size > 100, `150 stale tabs reload at ${new Set(reloads).size} distinct offsets (pre-fix: all at 1500ms)`);
  ok(Math.min(...reloads) >= 750 && Math.max(...reloads) <= 2250, 'the reload delay stays inside the ±50% band');
}

// --- (6) source contract over net.js: the wiring can't silently regress --------
{
  const net = fs.readFileSync('public/js/net.js', 'utf8');
  // The "this pattern must be GONE" checks run against CODE only. net.js documents each fix by
  // quoting the buggy line it replaced, and a naive grep would match the explanation and call the
  // bug present. (Crude but sufficient: it only has to defeat comment prose.)
  const code = net.replace(/^\s*\/\/.*$/gm, '');

  // The fixed-delay arithmetic must be GONE from net.js — it lives in backoff.js, jittered.
  ok(!/Math\.min\(\s*cap\s*,\s*1000\s*\*\s*Math\.pow/.test(code),
    'contract: net.js no longer computes the un-jittered backoff inline');
  ok(/reconnectDelay\(/.test(net) && /from '\.\/backoff\.js'/.test(net),
    'contract: net.js schedules its reconnect through the jittered reconnectDelay()');
  ok(/setTimeout\(\(\)\s*=>\s*location\.reload\(\),\s*reloadDelay\(/.test(net),
    'contract: the PROTO-mismatch reload uses the jittered reloadDelay(), not a fixed 1500');
  ok(/MAX_RECONNECT_ATTEMPTS/.test(net), 'contract: net.js enforces the attempt ceiling');

  // DOS-2d: 4029 (server full / load shed) had NO case at all — a first-time visitor fell through
  // to a generic handler that the `textContent ||` short-circuit then silenced completely.
  ok(/ev\.code === 4029/.test(net), 'contract: net.js handles close code 4029 (server full / load shedding)');
  ok(/join timeout/i.test(net), 'contract: net.js distinguishes the 4008 join-timeout close from a moderator kick');
  ok(!/textContent\s*=\s*el\('conn-status'\)\.textContent\s*\|\|/.test(code),
    "contract: the `conn-status.textContent = textContent || '…'` short-circuit is gone (it kept title.js's 'Connecting...' forever)");
  ok(/function setConnStatus\(/.test(net), 'contract: status copy is written through one always-assigning helper');
}

console.log(failed ? `\nRECONNECT FAIL (${failed})` : '\n✓ reconnect backoff jittered, capped, and finite — no thundering herd');
process.exit(failed ? 1 : 0);
