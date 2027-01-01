// Global server state + messaging helpers. Kept in one tiny module so the
// other server modules can share it without circular-import knots.

export const S = {
  worldSeed: 0,
  event: process.env.EVENT || '', // e.g. 'golden_acorns'
  players: new Map(), // sessionId -> player runtime
  sockets: new Map(), // sessionId -> ws
  zones: new Map(),   // zoneId -> zone runtime
  trades: new Map(),  // tradeId -> trade
  parties: new Map(), // partyId -> { id, leaderId, members:Set }
  daily: null,        // { date:'YYYY-MM-DD', dungeon:'meadow' } — rolls over at UTC midnight
  // P7-7 telemetry: per-day runtime counters, flushed as one JSON line at each daily rollover.
  // ONBOARDING P1 (§9): the five onboarding-funnel counters ride the same line, each `{n, msSum}`
  // — see funnel.js for the latch discipline and the trend-not-cohort caveat. Written as literals
  // here rather than spread from funnel.js so state.js keeps its "imports nothing" property (this
  // module exists precisely so shared state can't force a circular import on anyone).
  metrics: {
    // THE ENDLESS CLIMB: `highestSeen` is `deepestSeen`'s ascending twin, the highest bough anybody
    // reached today. Same shape, same daily zeroing (game.js's rollover), same best-effort posture.
    logins: 0, newChars: 0, maxLevelSeen: 0, deepestSeen: 0, highestSeen: 0, glides: 0, glideMsTotal: 0, glideMsMax: 0,
    f1_born: { n: 0, msSum: 0 }, // a brand-new character joined — the denominator
    f2_kill: { n: 0, msSum: 0 }, // first kill of a NON-training enemy — is the two-minute hook landing?
    f3_gear: { n: 0, msSum: 0 }, // first slot-bearing item into the pack (drop, chest OR quest reward)
    f4_lv2: { n: 0, msSum: 0 },  // char.level first reached 2
    f5_out: { n: 0, msSum: 0 },
    peakPlayers: 0,
  },
  nextId: 1,
  // LP2/LP3: zoneId -> integer level version, bumped on every save/restore/revert. Lives here
  // (rather than in leveledit.js or game.js) so both can read/write it without a circular
  // import — this module exists precisely so shared state doesn't force one on them.
  levelVersions: new Map(),
};

export function levelVersionOf(zoneId) { return S.levelVersions.get(zoneId) || 0; }
export function bumpLevelVersion(zoneId) {
  const lv = levelVersionOf(zoneId) + 1;
  S.levelVersions.set(zoneId, lv);
  return lv;
}
// Called once at boot (after loadBakedLevels) per persisted draft's `_meta.lv`, so a restart
// never makes the in-memory counter regress below what was last actually saved.
export function seedLevelVersion(zoneId, lv) {
  if (typeof lv === 'number' && lv > levelVersionOf(zoneId)) S.levelVersions.set(zoneId, lv);
}

export function nid() {
  return S.nextId++;
}

export function notePlayerPeak() {
  if (S.players.size > S.metrics.peakPlayers) S.metrics.peakPlayers = S.players.size;
}

// Backpressure guard: if a socket's outbound buffer is already badly backed up
// (slow or malicious client), drop the frame instead of queueing unboundedly and
// blowing up server memory. The ping reaper eventually terminates dead sockets.
const MAX_BUFFERED = 1 << 20; // 1 MB
function canSend(ws) {
  return ws && ws.readyState === ws.OPEN && (ws.bufferedAmount || 0) < MAX_BUFFERED;
}

export function send(ws, obj) {
  if (canSend(ws)) ws.send(JSON.stringify(obj));
}

export function sendTo(playerId, obj) {
  send(S.sockets.get(playerId), obj);
}

export function broadcastZone(zoneId, obj) {
  const data = JSON.stringify(obj);
  const zone = S.zones.get(zoneId);
  if (!zone) return;
  for (const pid of zone.players) {
    const ws = S.sockets.get(pid);
    if (canSend(ws)) ws.send(data);
  }
}

export function broadcastAll(obj) {
  const data = JSON.stringify(obj);
  for (const ws of S.sockets.values()) {
    if (canSend(ws)) ws.send(data);
  }
}

export function round2(n) {
  return Math.round(n * 100) / 100;
}

// Layer gate: two things interact only when on (roughly) the same layer —
// a squirrel on a deck can't reach things on the ground beneath it.
//
// This stays the cheap elevation-delta rule it always was, and it still gates every non-combat
// interaction (loot, NPCs, stations, emotes) plus the CHEAP first pass of the player's own
// attacks. What it is no longer allowed to be is the LAST word on whether a blow connects: its
// 2-unit tolerance says yes to a 1.5-unit platform, which is how a Field Mouse came to be biting
// up through the floorboards. game.js's damageEnemy asks canEnemyReach — the movement graph, via
// server/reach.js — before any damage lands, so both sides of a fight are judged by ONE rule
// instead of two that only happened to agree on tall decks.
//
// IT LIVES HERE, not in game.js, since the craft-station proximity check: professions.js needs it
// and game.js imports professions.js, so asking for it the other way round would be exactly the
// circular import this module exists to prevent. game.js still re-exports it, so no caller moved.
export function sameLayer(a, b) {
  return Math.abs((a || 0) - (b || 0)) < 2;
}
