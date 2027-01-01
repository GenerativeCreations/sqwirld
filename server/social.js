// DOS-6: the shared throttle for the two TARGETED social requests — a party invite (party.js)
// and a trade request (trade.js).
//
// Both used to be free: no limit at all, so the only brake was the global 50 msg/s bucket. Each
// call did a `[...S.players.values()].find(...)` — an O(P) ARRAY ALLOCATION per message — and
// then pushed a frame at a player named by the ATTACKER. 600 invites/s aimed at one squirrel
// filled that squirrel's outbound buffer to state.js's 1MB backpressure guard, at which point
// THEIR real game frames (snapshots, damage numbers, chat) started getting dropped instead. That
// is a targeted denial of service against a named player, from one socket, needing no privilege.
//
// A flat cooldown is the wrong shape here, and trying one proved it: a 2s-per-sender cooldown
// makes a party leader wait 8 seconds to invite four friends, and a per-target cooldown makes two
// people who ask the same squirrel to trade in the same second collide. Real social play is
// BURSTY. So: a token bucket (the same idiom index.js already uses for the per-socket message
// limiter) — a handful of requests back-to-back, then a slow sustained refill.
//
// Two buckets, because they stop different shapes of the same abuse:
//   • the SENDER bucket bounds how fast one attacker can fire, and is shared across BOTH request
//     types so alternating invite/trade/invite/trade can't double their effective rate; and
//   • the TARGET bucket bounds how much any ONE victim can be made to receive, so a swarm of alt
//     accounts can't bury someone while each stays under the sender limit.
// Sustained, an attacker drops from ~600 requests/s at a victim to 0.5/s — a ~1200x cut — while
// a leader forming a party or a merchant fielding trade offers never touches either ceiling.

import { S, sendTo } from './state.js';

export const SOCIAL_BURST = Number(process.env.SOCIAL_BURST || 4);                 // back-to-back sends allowed
export const SOCIAL_REFILL_MS = Number(process.env.SOCIAL_REFILL_MS || 2000);      // …then one more every 2s
export const SOCIAL_TARGET_BURST = Number(process.env.SOCIAL_TARGET_BURST || 6);   // back-to-back inbound absorbed
export const SOCIAL_TARGET_REFILL_MS = Number(process.env.SOCIAL_TARGET_REFILL_MS || 2000);

// Spend one token from `bucket`, refilling at one per `refillMs` up to `burst`. Buckets are
// created lazily (and stored on the runtime player) so the knobs live only in this module.
function takeToken(bucket, burst, refillMs, now) {
  if (bucket.at) bucket.tokens = Math.min(burst, bucket.tokens + (now - bucket.at) / refillMs);
  else bucket.tokens = burst; // first use — start full
  bucket.at = now;
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

// Find an online player by (case-insensitive) name WITHOUT materializing the whole player list.
// The old `[...S.players.values()].find(...)` allocated an array of every player on the server on
// every single invite/trade message; this is the same lookup with no allocation at all.
export function findOnlineByName(name) {
  const want = String(name || '').toLowerCase();
  if (!want) return null;
  for (const o of S.players.values()) if (o.char.name.toLowerCase() === want) return o;
  return null;
}

// May `from` send a targeted social request to `to` right now? Toasts the sender the reason and
// returns false when not. Spends from BOTH buckets on success, so the two limits stay honest.
export function socialRequestAllowed(from, to, now = Date.now()) {
  from.socialOut ||= { tokens: SOCIAL_BURST, at: 0 };
  to.socialIn ||= { tokens: SOCIAL_TARGET_BURST, at: 0 };
  if (!takeToken(from.socialOut, SOCIAL_BURST, SOCIAL_REFILL_MS, now)) {
    sendTo(from.id, { t: 'toast', msg: '🐿️ Easy there. Give those a moment to settle.' });
    return false;
  }
  if (!takeToken(to.socialIn, SOCIAL_TARGET_BURST, SOCIAL_TARGET_REFILL_MS, now)) {
    sendTo(from.id, { t: 'toast', msg: `${to.char.name} has their paws full right now. Try again in a moment.` });
    return false;
  }
  return true;
}
