// DOS-5: jittered reconnect backoff. Extracted as a pure, DOM-free module (the same shape as
// loginflow.js) so the Node test suite can assert the real arithmetic instead of grepping net.js.
//
// THE BUG THIS FIXES: the backoff was `Math.min(cap, 1000 * Math.pow(1.7, attempt - 1))` with no
// randomness anywhere in the path. Every client dropped in the same instant therefore retried in
// the SAME instant — a textbook thundering herd. On a PROTO-bumped deploy with 150 players:
// every socket closes 4100 together → 150 simultaneous reconnects at T+1000ms exactly → 150
// scrypt verifications (~150ms of CPU each) queued through libuv's 4-thread pool ≈ 22 CPU-seconds
// of hashing, spiking tick p95 → then all 150 clients hit the PROTO reload at a fixed T+1500ms
// and re-request ~1.3MB of uncacheable bundle each, served by fs.readFile on the SAME threadpool
// the scrypts are monopolizing. The retries then re-synchronize on every subsequent attempt,
// because a deterministic function of a shared attempt counter stays in lockstep forever.
//
// Jitter is the whole fix: spread the herd across a window and the same total work arrives as a
// ramp instead of a spike. ±50% is the standard "full-ish jitter" band — wide enough to smear a
// 150-client herd across seconds, narrow enough that the backoff still means what it says.

// Multiply `ms` by a random factor in [0.5, 1.5) — i.e. ±50%.
export function jitter(ms, rnd = Math.random) {
  return Math.round(ms * (0.5 + rnd()));
}

// DOS-5: a ceiling on ATTEMPTS as well as on delay. The old loop retried forever, so a tab left
// open across a weekend outage dialed the server every 15s indefinitely — and every such tab
// joined the herd the moment the server came back. 60 attempts is ~14 minutes at the 15s cap
// (~5 at the tighter 5s deploy cap): far longer than any redeploy or blip, and finite.
export const MAX_RECONNECT_ATTEMPTS = 60;

// The delay before reconnect attempt #`attempt` (1-based). `cap` is the pre-jitter ceiling;
// the jitter can carry the result up to 1.5x it, which is intended — the point is to spread.
export function reconnectDelay(attempt, cap = 15000, rnd = Math.random) {
  const base = Math.min(cap, 1000 * Math.pow(1.7, Math.max(0, attempt - 1)));
  return jitter(base, rnd);
}

// The PROTO-mismatch reload delay. Same herd, different resource: a fixed 1500ms meant every
// stale tab re-fetched the whole (uncacheable) bundle in the same instant.
export function reloadDelay(base = 1500, rnd = Math.random) {
  return jitter(base, rnd);
}
