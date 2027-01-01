// Parties: invite/accept squirrels to group up. Members share kill XP + quest
// credit when they're near each other, and see each other's live HP in a roster.

import { S, sendTo, nid } from './state.js';
import { socialRequestAllowed, findOnlineByName } from './social.js';

const MAX_PARTY = 5;
const SHARE_RANGE = 40; // same zone + within this distance to share XP/credit

export function getParty(p) {
  return p.partyId ? S.parties.get(p.partyId) : null;
}

export function partyMembers(p) {
  const party = getParty(p);
  if (!party) return [p];
  return [...party.members].map((id) => S.players.get(id)).filter(Boolean);
}

// Living party members in the same zone within range (plus the killer themselves).
export function nearbyPartyMembers(p) {
  const party = getParty(p);
  if (!party) return [p];
  return partyMembers(p).filter((m) =>
    m.id === p.id || (m.zone === p.zone && !m.dead && Math.hypot(m.x - p.x, m.z - p.z) <= SHARE_RANGE));
}

export function pushPartyState(party) {
  const members = [...party.members].map((id) => S.players.get(id)).filter(Boolean).map((m) => ({
    id: m.id, name: m.char.name, level: m.char.level, hp: Math.round(m.hp), maxHp: m.maxHp, zone: m.zone,
  }));
  for (const id of party.members) sendTo(id, { t: 'party', k: 'state', members, leaderId: party.leaderId });
}

export function handleParty(p, msg) {
  if (msg.a === 'invite') {
    const other = findOnlineByName(msg.name); // DOS-6: no O(P) array allocation per message
    if (!other || other.id === p.id) {
      sendTo(p.id, { t: 'toast', msg: 'No sqwirl by that name is online.' });
      return;
    }
    if (other.partyId) {
      sendTo(p.id, { t: 'toast', msg: `${other.char.name} is already in a party.` });
      return;
    }
    const party = getParty(p);
    if (party && party.members.size >= MAX_PARTY) {
      sendTo(p.id, { t: 'toast', msg: `Your party is full (${MAX_PARTY}).` });
      return;
    }
    // DOS-6: the throttle goes LAST of the checks — a mistyped name or an already-partied
    // friend costs the sender nothing, so only a real push at a real victim spends the budget.
    if (!socialRequestAllowed(p, other)) return;
    other.pendingPartyFrom = p.id;
    sendTo(other.id, { t: 'party', k: 'invite', from: p.char.name });
    sendTo(p.id, { t: 'toast', msg: `Party invite sent to ${other.char.name}.` });
    return;
  }

  if (msg.a === 'accept') {
    const inviter = S.players.get(p.pendingPartyFrom);
    p.pendingPartyFrom = 0;
    if (!inviter || p.partyId) {
      sendTo(p.id, { t: 'toast', msg: 'That invite expired.' });
      return;
    }
    let party = getParty(inviter);
    if (!party) {
      party = { id: nid(), leaderId: inviter.id, members: new Set([inviter.id]) };
      S.parties.set(party.id, party);
      inviter.partyId = party.id;
    }
    if (party.members.size >= MAX_PARTY) {
      sendTo(p.id, { t: 'toast', msg: `That party is full (${MAX_PARTY}).` });
      return;
    }
    party.members.add(p.id);
    p.partyId = party.id;
    for (const id of party.members) sendTo(id, { t: 'toast', msg: `🐿️ ${p.char.name} joined the party!` });
    pushPartyState(party);
    return;
  }

  if (msg.a === 'decline') {
    p.pendingPartyFrom = 0;
    return;
  }

  if (msg.a === 'leave') leaveParty(p);
}

export function leaveParty(p) {
  const party = getParty(p);
  if (!party) return;
  party.members.delete(p.id);
  p.partyId = 0;
  sendTo(p.id, { t: 'party', k: 'left' });
  if (party.members.size <= 1) {
    // a party of one is no party — disband
    for (const id of party.members) {
      const m = S.players.get(id);
      if (m) { m.partyId = 0; sendTo(id, { t: 'party', k: 'left' }); }
    }
    S.parties.delete(party.id);
    return;
  }
  if (party.leaderId === p.id) party.leaderId = [...party.members][0];
  for (const id of party.members) sendTo(id, { t: 'toast', msg: `${p.char.name} left the party.` });
  pushPartyState(party);
}
