
export const SNAP_DIST = 4;      // world units — matches net.js's >4u teleport-desync rule; never lerp across more
export const EXTRAP_MS = 120;    // max forward extrapolation when the buffer runs dry (~1 lost snapshot)

// Playout clock — the audio-jitter-buffer model, per the published production algorithm
// (Mirror Networking's SnapshotInterpolation, itself the netcode-community consensus;
// Source and gafferongames agree on every constant that matters):
//   - a local timeline in the server's domain, initialized to firstSnapshot − delay,
//     advanced each frame by dt × timescale — NEVER stepped by packet arrival
//   - timescale is QUANTIZED: exactly 1.0 inside a dead zone of ±1 snapshot interval of
//     drift, +2% to catch up, −4% to fall back (asymmetric on purpose: running out of
//     buffer looks worse than holding a little extra latency). A proportional controller
//     would never run at exactly 1.0, which is itself a smoothness defect.
//   - drift is an EMA of (newestRemoteTs − timeline), recomputed only on snapshot insert
//   - |drift − delay| > delay hard-snaps the timeline. Not optional in a browser: a
//     backgrounded tab throttles rAF to ~1Hz, and at 2% catchup a 20s stall would take
//     minutes to heal.
//   - delay adapts UPWARD from a 2×interval floor as measured arrival jitter grows
//     (WebSocket/TCP loss shows up as burst-then-flood, so jitter spikes are normal),
//     and never shrinks aggressively — every published implementation buys smoothness
//     with latency, not the reverse.
export function createPlayoutClock() {
  let timeline = null;     // the playout head, server domain
  let timescale = 1;
  let driftEma = null;     // EMA of newestRemoteTs − timeline, updated per insert
  let interval = 100;      // EMA of server-domain gap between snapshots (TICK_MS observed, not assumed)
  let jitter = 0;          // EMA of |arrival-interval − interval| — delivery jitter, from ARRIVAL times
  let lastTs = null;       // newest observed snapshot server-ts
  let lastArrival = null;  // its client arrival time (for estNow and jitter measurement)
  const delay = () => Math.min(600, interval * 2 + jitter * 2);
  return {
    // Call once per snapshot arrival. serverTs = msg.ts (or arrivalNow fallback).
    observe(serverTs, arrivalNow) {
      if (lastTs !== null && serverTs <= lastTs) return; // stale/duplicate delivery — never rewind
      if (lastTs !== null) {
        interval += (Math.min(1000, serverTs - lastTs) - interval) * 0.1;
        jitter += (Math.abs((arrivalNow - lastArrival) - interval) - jitter) * 0.1;
      }
      lastTs = serverTs;
      lastArrival = arrivalNow;
      const d = delay();
      // The hard clamp keys on the RAW offset, not the EMA — a join/zone-change/tab-stall
      // transient must snap immediately (an EMA takes ~10 snapshots to even see it, and
      // 2% catchup would take 25s to heal a 500ms gap). The EMA only picks the timescale,
      // where smoothing is the point.
      if (timeline === null || Math.abs(serverTs - timeline - d) > d) { timeline = serverTs - d; driftEma = d; timescale = 1; }
      driftEma = driftEma === null ? serverTs - timeline : driftEma + ((serverTs - timeline) - driftEma) * 0.1;
      const drift = driftEma - d;
      if (drift > interval) timescale = 1.02;        // buffer over-full → catch up, invisibly
      else if (drift < -interval) timescale = 0.96;  // near underrun → back off a touch faster
      else timescale = 1;                            // dead zone: run at exactly real time
    },
    // Call once per rendered frame. Returns the server-domain timestamp to sample
    // buffers at, or null before the first snapshot.
    advance(dtMs) {
      if (timeline === null) return null;
      timeline += dtMs * timescale;
      return timeline;
    },
    // Best current estimate of server-now, for stamping event-driven buffer writes
    // (climb snaps, spawn seeds) into the same domain as snapshot samples.
    estNow(clientNow) { return lastTs === null ? clientNow : lastTs + (clientNow - lastArrival); },
    delay,
  };
}

// Append a sample, guarding monotonicity: an out-of-domain or rewound stamp (event
// push before the first snapshot, server restart) resets the buffer rather than
// corrupting the bracketing search. cap bounds memory per entity.
export function pushSample(buf, s, cap = 12) {
  const last = buf[buf.length - 1];
  if (last && s.t <= last.t) {
    if (s.t === last.t) buf[buf.length - 1] = s;
    else buf.length = 0, buf.push(s);
    return;
  }
  buf.push(s);
  if (buf.length > cap) buf.shift();
}

// Drop samples the playout head has passed, always keeping the bracket's left edge.
export function trimBuffer(buf, ts) {
  while (buf.length > 2 && buf[1].t <= ts) buf.shift();
}

function lerpAngle(a, b, f) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * f;
}

// Sample the buffer at server-domain ts. Returns null on an empty buffer, else
// {x, z, e, rot, moving, mode} where mode ∈ 'lerp' | 'extrap' | 'hold':
//   lerp   — bracketed between two samples (the normal case)
//   extrap — past the newest sample by ≤ EXTRAP_MS: continue at the last pair's
//            velocity so a single skipped snapshot (backpressure) doesn't freeze the
//            entity mid-stride; the moving flag is preserved so the walk cycle
//            doesn't yank to idle and back (the old fallback's tail stutter)
//   hold   — past the grace window (genuine stall) or before the oldest sample
//            (just spawned): park on the nearest sample, moving=false
// A bracket pair further apart than SNAP_DIST is a teleport: snap to the newer
// sample, never smear across the map.
export function sampleBuffer(buf, ts) {
  if (!buf.length) return null;
  const newest = buf[buf.length - 1];
  if (ts >= newest.t) {
    const over = ts - newest.t;
    const prev = buf[buf.length - 2];
    if (prev && newest.moving) {
      const span = newest.t - prev.t;
      const ddx = newest.x - prev.x;
      const ddz = newest.z - prev.z;
      if (span > 0 && Math.hypot(ddx, ddz) <= SNAP_DIST) {
        // Clamp to the grace cap rather than falling back to newest's position when the
        // grace expires — snapping back would move the entity BACKWARDS. The hold parks
        // at wherever extrapolation stopped; the resumed stream is always ahead of it.
        const f = Math.min(over, EXTRAP_MS) / span;
        return { x: newest.x + ddx * f, z: newest.z + ddz * f, e: newest.e || 0, rot: newest.rot, moving: over <= EXTRAP_MS, mode: over <= EXTRAP_MS ? 'extrap' : 'hold' };
      }
    }
    return { x: newest.x, z: newest.z, e: newest.e || 0, rot: newest.rot, moving: over <= EXTRAP_MS ? !!newest.moving : false, mode: over <= EXTRAP_MS ? 'lerp' : 'hold' };
  }
  if (ts <= buf[0].t) return { x: buf[0].x, z: buf[0].z, e: buf[0].e || 0, rot: buf[0].rot, moving: false, mode: 'hold' };
  let i = buf.length - 2;
  while (i > 0 && buf[i].t > ts) i--;
  const a = buf[i];
  const b = buf[i + 1];
  if (Math.hypot(b.x - a.x, b.z - a.z) > SNAP_DIST) {
    return { x: b.x, z: b.z, e: b.e || 0, rot: b.rot, moving: !!b.moving, mode: 'lerp' };
  }
  const f = (ts - a.t) / Math.max(1, b.t - a.t);
  return {
    x: a.x + (b.x - a.x) * f,
    z: a.z + (b.z - a.z) * f,
    e: (a.e || 0) + ((b.e || 0) - (a.e || 0)) * f,
    rot: lerpAngle(a.rot, b.rot, f),
    moving: !!b.moving,
    mode: 'lerp',
  };
}

// A flag a sample carries (the animation lane: the sprint bit, `sp`), read at the playout time by the same
// bracket sampleBuffer reads `moving` off: the sample at the bracket's right edge, the newest past the end,
// the oldest before the start. So a remote's gallop starts and stops with its motion on screen, not one
// playout delay ahead of it (its stop out of the gallop then plays the stop on all fours). Undefined when
// the sample does not carry it (an older server).
export function sampleField(buf, ts, key) {
  if (!buf.length) return undefined;
  if (ts >= buf[buf.length - 1].t) return buf[buf.length - 1][key];
  if (ts <= buf[0].t) return buf[0][key];
  let i = buf.length - 2;
  while (i > 0 && buf[i].t > ts) i--;
  return buf[i + 1][key];
}
