// Player-to-player trading with server-side escrow: both sides stage an offer,
// both confirm, then the server swaps atomically. Nothing is client-trusted.

import { S, sendTo, nid } from './state.js';
import { socialRequestAllowed, findOnlineByName } from './social.js';
import { markDirty } from './persistence.js';
import { adjustAcorns } from './loot.js';
import { maxStack } from '../shared/items.js';

function tradeStateFor(trade, viewerId) {
  const mine = trade.a.id === viewerId ? trade.a : trade.b;
  const theirs = trade.a.id === viewerId ? trade.b : trade.a;
  return {
    t: 'trade',
    k: 'state',
    partner: S.players.get(theirs.id)?.char.name || '?',
    myOffer: { items: mine.items, acorns: mine.acorns, confirmed: mine.confirmed },
    theirOffer: {
      items: theirs.items.map((i) => S.players.get(theirs.id)?.char.inv[i] || null),
      acorns: theirs.acorns,
      confirmed: theirs.confirmed,
    },
  };
}

function pushState(trade) {
  sendTo(trade.a.id, tradeStateFor(trade, trade.a.id));
  sendTo(trade.b.id, tradeStateFor(trade, trade.b.id));
}

// A player's tradeId is only meaningful while the session it names is still in S.trades. Self-heal
// an id whose session is gone (harmless on its own — nothing can settle from it) so a bookkeeping
// slip can never lock someone out of trading for the rest of their session.
function activeTradeId(pl) {
  if (!pl.tradeId) return 0;
  if (S.trades.has(pl.tradeId)) return pl.tradeId;
  pl.tradeId = 0;
  return 0;
}

// SEC-1(b): a dangling `pendingTradeWith` is half of the double-accept exploit — the invite
// pointer outlived the session it opened, so a second `accept` could mint a SECOND trade for a
// player already in one. Clear the pointer OUT of `id` and every pointer INTO `id` whenever a
// trade session ends (cancel, disconnect, or settlement) so no stale invite survives.
function clearPendingFor(id) {
  const sp = S.players.get(id);
  if (sp) sp.pendingTradeWith = 0;
  for (const o of S.players.values()) if (o.pendingTradeWith === id) o.pendingTradeWith = 0;
}

export function cancelTrade(p, silent = false) {
  // Runs even when there is no open trade: leaveWorld() calls this on every disconnect, and a
  // player who sent an invite but never traded still needs their pointer scrubbed.
  clearPendingFor(p.id);
  const trade = p.tradeId ? S.trades.get(p.tradeId) : null;
  if (!trade) { p.tradeId = 0; return; }
  S.trades.delete(trade.id);
  for (const side of [trade.a, trade.b]) {
    clearPendingFor(side.id);
    const sp = S.players.get(side.id);
    if (sp) {
      sp.tradeId = 0;
      if (!silent) sendTo(side.id, { t: 'trade', k: 'cancel' });
    }
  }
}

export function handleTrade(p, msg) {
  if (msg.a === 'req') {
    const other = findOnlineByName(msg.name); // DOS-6: no O(P) array allocation per message
    if (!other || other.id === p.id) {
      sendTo(p.id, { t: 'toast', msg: 'No sqwirl by that name is online.' });
      return;
    }
    if (other.zone !== p.zone || Math.hypot(other.x - p.x, other.z - p.z) > 12) {
      sendTo(p.id, { t: 'toast', msg: 'They need to be nearby to trade.' });
      return;
    }
    // GUEST PLAY, the RECEIVING half. index.js's dispatcher stops a guest from initiating or
    // accepting; this stops a real player from opening a trade window AT one. Both are needed:
    // without this line the guest is sent an invite the dispatcher will refuse, which reads to
    // both players as a bug rather than as a rule. Named plainly — a guest's status is public (it
    // is literally their name), so saying so leaks nothing and explains everything.
    if (other.guest) {
      sendTo(p.id, { t: 'toast', msg: `${other.char.name} is a guest. Guests can’t trade, since their sqwirl vanishes when they leave.` });
      return;
    }
    if (activeTradeId(p) || activeTradeId(other)) {
      sendTo(p.id, { t: 'toast', msg: 'One of you is already trading.' });
      return;
    }
    // DOS-6: shares ONE budget with the party invite above (server/social.js), so alternating
    // between the two request types can't double an attacker's effective rate at a victim.
    if (!socialRequestAllowed(p, other)) return;
    p.pendingTradeWith = other.id;
    sendTo(other.id, { t: 'trade', k: 'req', from: p.char.name });
    sendTo(p.id, { t: 'toast', msg: `Trade offer sent to ${other.char.name}.` });
    return;
  }

  if (msg.a === 'accept') {
    const from = [...S.players.values()].find((o) => o.pendingTradeWith === p.id);
    if (!from) return;
    from.pendingTradeWith = 0;
    // SEC-1(a) DUPE/THEFT: `accept` used to overwrite `p.tradeId` unconditionally (compare
    // party.js's `if (!inviter || p.partyId)` guard). With two invites pending, Mallory could
    // accept #1, offer + confirm, then accept #2 — the second accept clobbered the tradeId while
    // trade #1 stayed in S.trades with Mallory's side already confirmed:true. Settling both from
    // the SAME inventory slot let one victim pay and receive nothing. Never open a second session.
    if (activeTradeId(p) || activeTradeId(from)) {
      sendTo(p.id, { t: 'toast', msg: 'One of you is already trading.' });
      return;
    }
    const trade = {
      id: nid(),
      a: { id: from.id, items: [], acorns: 0, confirmed: false },
      b: { id: p.id, items: [], acorns: 0, confirmed: false },
    };
    S.trades.set(trade.id, trade);
    from.tradeId = trade.id;
    p.tradeId = trade.id;
    pushState(trade);
    return;
  }

  const trade = p.tradeId ? S.trades.get(p.tradeId) : null;
  if (!trade) return;
  const mine = trade.a.id === p.id ? trade.a : trade.b;
  const theirs = trade.a.id === p.id ? trade.b : trade.a;

  if (msg.a === 'offer') {
    const items = Array.isArray(msg.items) ? msg.items.slice(0, 8).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < p.char.inv.length && p.char.inv[i]) : [];
    mine.items = [...new Set(items)];
    mine.acorns = Math.max(0, Math.min(p.char.acorns, Number(msg.acorns) || 0)) | 0;
    mine.confirmed = false;
    theirs.confirmed = false; // any change resets both confirmations
    pushState(trade);
    return;
  }

  if (msg.a === 'confirm') {
    mine.confirmed = true;
    if (!theirs.confirmed) {
      pushState(trade);
      return;
    }
    // both confirmed — validate + swap atomically
    const pa = S.players.get(trade.a.id);
    const pb = S.players.get(trade.b.id);
    if (!pa || !pb) { cancelTrade(p); return; }
    // SEC-1(c): the offered indices used to be re-resolved with `.filter(Boolean)`, so a slot that
    // emptied between the offer and the confirm just contributed NOTHING while the swap completed
    // anyway — the partner paid in full for a phantom item. An offer is a promise about specific
    // slots: if any of them no longer holds an item, ABORT rather than settle a different deal.
    const resolve = (pl, idxs) => idxs.map((i) => pl.char.inv[i]);
    const aItems = resolve(pa, trade.a.items);
    const bItems = resolve(pb, trade.b.items);
    if (aItems.some((it) => !it) || bItems.some((it) => !it)) {
      const stale = 'Trade cancelled. An offered item is no longer in the pack.';
      sendTo(pa.id, { t: 'toast', msg: stale });
      sendTo(pb.id, { t: 'toast', msg: stale });
      cancelTrade(p);
      return;
    }
    const aFree = pa.char.inv.filter((s) => s === null).length + trade.a.items.length;
    const bFree = pb.char.inv.filter((s) => s === null).length + trade.b.items.length;
    if (bItems.length > aFree || aItems.length > bFree ||
        trade.a.acorns > pa.char.acorns || trade.b.acorns > pb.char.acorns ||
        !Number.isFinite(pa.char.acorns) || !Number.isFinite(pb.char.acorns)) {
      sendTo(pa.id, { t: 'toast', msg: 'Trade failed. Not enough room or acorns.' });
      sendTo(pb.id, { t: 'toast', msg: 'Trade failed. Not enough room or acorns.' });
      cancelTrade(p);
      return;
    }

    // SEC-1(d): `place()` used to be `if (idx !== -1) char.inv[idx] = item` with NO else — when the
    // free-slot arithmetic was wrong the incoming item was silently DESTROYED. Snapshot both sides
    // first and treat the swap as a transaction: any failure to seat an item (or to move acorns)
    // rolls everything back and cancels, so a trade either completes exactly or changes nothing.
    const snapshot = {
      aInv: pa.char.inv.slice(), bInv: pb.char.inv.slice(),
      aAcorns: pa.char.acorns, bAcorns: pb.char.acorns,
    };
    const rollback = () => {
      pa.char.inv = snapshot.aInv; pb.char.inv = snapshot.bInv;
      pa.char.acorns = snapshot.aAcorns; pb.char.acorns = snapshot.bAcorns;
    };
    const place = (char, item) => {
      const idx = char.inv.findIndex((s) => s === null);
      if (idx === -1) return false;
      char.inv[idx] = item;
      return true;
    };

    for (const i of trade.a.items) pa.char.inv[i] = null;
    for (const i of trade.b.items) pb.char.inv[i] = null;
    const seated = aItems.every((item) => place(pb.char, item)) && bItems.every((item) => place(pa.char, item));
    const paid = seated
      && adjustAcorns(pa.char, trade.b.acorns - trade.a.acorns)
      && adjustAcorns(pb.char, trade.a.acorns - trade.b.acorns);
    if (!paid) {
      console.error(`[trade] settlement aborted mid-swap (trade ${trade.id}) — rolled back`);
      rollback();
      sendTo(pa.id, { t: 'toast', msg: 'Trade failed. Not enough room or acorns.' });
      sendTo(pb.id, { t: 'toast', msg: 'Trade failed. Not enough room or acorns.' });
      cancelTrade(p);
      return;
    }
    markDirty();
    S.trades.delete(trade.id);
    pa.tradeId = 0;
    pb.tradeId = 0;
    // SEC-1(b): settlement is a session teardown too — scrub the invite pointers here as well,
    // or a leftover `pendingTradeWith` lets the very next `accept` open an unrequested session.
    clearPendingFor(pa.id);
    clearPendingFor(pb.id);
    sendTo(pa.id, { t: 'trade', k: 'done' });
    sendTo(pb.id, { t: 'trade', k: 'done' });
    pa.syncNeeded = true;
    pb.syncNeeded = true;
    return;
  }

  if (msg.a === 'cancel') cancelTrade(p);
}
