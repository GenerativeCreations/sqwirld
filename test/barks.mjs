// LIVING DREY P2 — THE BARK SUITE.
//
// A bark is a short line an ambient NPC says UNPROMPTED, rendered as a bubble over its head,
// audible to nobody outside the zone and written to nobody's chat log. Three things about that
// sentence make this file the security-critical half of the wave, and each has its own section:
//
//   1. THE TEXT CAN BE AUTHOR-SUPPLIED. A custom NPC's `barks` array rides inside the level
//      document, which an owner writes from the in-game editor and which is persisted and
//      re-read at every boot. server/npcs.js sanitizeCustomNpc is the trust boundary. §1 and §2.
//   2. IT IS BROADCAST TO EVERY PLAYER IN THE ZONE, unprompted, with no click. That is a wider
//      surface than the idle line (which needs a deliberate interact), so the markup strip and
//      the moderation gate are load-bearing rather than belt-and-braces. §1.
//   3. IT IS A NEW `ev.k` ON AN OLD MESSAGE, ridden without a PROTO bump. §4 pins the property
//      that makes that safe — net.js handleEvent has no `default:` — rather than trusting it.
//
// Plus the budget (§3): the whole point of the design is that a town does not become a
// chatroom, and "one line every 18-40 seconds ZONE-WIDE" is a claim that has to be measured
// over simulated minutes rather than asserted in a comment.
//
// Run: node test/barks.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'barks-test-'));

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { S } = await import('../server/state.js');
const { sanitizeCustomNpc, NPC_DEFS, NPC_EMOTES } = await import('../server/npcs.js');
const game = await import('../server/game.js');

// ===========================================================================
console.log('\n— 1 · the sanitizer: author-supplied bark text —');
// ===========================================================================
const noMarkup = (s) => typeof s === 'string' && !/[<>"]/.test(s);
{
  const XSS = '<img src=x onerror="alert(1)">';
  const npc = sanitizeCustomNpc({
    name: 'Rowan',
    barks: [XSS, `hi"><svg onload=alert(1)>`, '<script>alert(1)</script>', 'Perfectly ordinary line.'],
  });
  ok(Array.isArray(npc.barks), 'a custom NPC with barks gets a barks array');
  ok(npc.barks.every(noMarkup), 'EVERY surviving bark is markup-free (the classic payload, the attribute breakout, and a raw <script>)');
  ok(npc.barks.includes('Perfectly ordinary line.'), '…while an ordinary line survives untouched');
  ok(npc.barks.every((b) => b.length <= 120), 'every bark is capped at 120 chars — a bubble, not a paragraph');

  // WHY THE STRIP IS THE DEFENCE, demonstrated rather than asserted. The moderation gate is not
  // a markup filter: namefilter.js normalize() discards everything except a-z, so the classic
  // payload normalizes to `imgsrcxonerror` and reads perfectly clean to it. If somebody ever
  // "simplifies" sanitizeCustomNpc by leaning on checkChat alone, this line is the evidence
  // that they have removed the only thing standing between an author and a stored XSS.
  const { checkChat } = await import('../server/namefilter.js');
  ok(checkChat(XSS).ok === true, 'the moderation gate PASSES the classic XSS payload — stripMarkup is what neuters it, not checkChat');

  // …and the moderation gate still does its own job: a line it rejects is dropped, not rendered.
  const filthy = sanitizeCustomNpc({ name: 'Rowan', barks: ['a perfectly fine line', 'fuck'] });
  ok(filthy.barks.length === 1 && filthy.barks[0] === 'a perfectly fine line',
    `a bark that trips checkChat is DROPPED, not rendered (kept ${JSON.stringify(filthy.barks)})`);

  const longOne = sanitizeCustomNpc({ name: 'Rowan', barks: ['x'.repeat(5000)] });
  ok(longOne.barks.length === 1 && longOne.barks[0].length === 120, `an over-long bark is TRUNCATED to the cap, not dropped (got ${longOne.barks[0].length})`);

  ok(sanitizeCustomNpc({ name: 'Rowan' }).barks.length === 0, 'an NPC with no barks key gets an empty pool, never undefined');
  for (const junk of ['not an array', 42, {}, null, true]) {
    const r = sanitizeCustomNpc({ name: 'Rowan', barks: junk });
    ok(Array.isArray(r.barks) && r.barks.length === 0, `a non-array barks (${JSON.stringify(junk)}) degrades to an empty pool rather than throwing`);
  }
  const mixed = sanitizeCustomNpc({ name: 'Rowan', barks: ['good line', null, 42, {}, [], '', '   ', 'another good line'] });
  ok(mixed.barks.length === 2, `malformed entries are DROPPED, not repaired (kept ${mixed.barks.length}: ${JSON.stringify(mixed.barks)})`);

  // The gate that matters most: `kind` never moves. Nothing about barks may re-open it.
  const escalate = sanitizeCustomNpc({ name: 'Rowan', kind: 'shop', barks: ['hi'], stock: [{ b: 'twigSword' }] });
  ok(escalate.kind === 'townsfolk', 'a custom NPC with barks is STILL forced to townsfolk');
  ok(escalate.stock === undefined, '…and still carries no stock');
}

// ===========================================================================
console.log('\n— 2 · the array cap lands BEFORE the per-item work —');
// ===========================================================================
// This is the property, not merely "there is a cap": `.map(clean).slice(8)` is the same code
// with none of the protection. cleanText runs the moderation gate on every entry it is handed,
// at every zone build, forever — so a hostile 100,000-entry array must cost O(8) checkChat
// calls, not O(100,000). Measured two ways, because either alone can be gamed: the surviving
// LENGTH proves the cap, and the WALL CLOCK proves the cap ran first.
{
  const CAP = 8;
  const hostile = Array.from({ length: 100000 }, (_, i) => `bark number ${i} with some filler text to chew on`);
  const t0 = process.hrtime.bigint();
  const npc = sanitizeCustomNpc({ name: 'Rowan', barks: hostile });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  ok(npc.barks.length === CAP, `100,000 authored barks collapse to exactly ${CAP} (got ${npc.barks.length})`);

  // The reference: the same sanitize with a legal 8-entry array. If the cap ran first the two
  // are the same work, so the hostile case must not be orders of magnitude slower. A generous
  // multiple keeps this from flaking on a loaded box while still catching an O(n) regression by
  // four orders of magnitude — mapping 100k strings through checkChat takes seconds, not µs.
  const t1 = process.hrtime.bigint();
  sanitizeCustomNpc({ name: 'Rowan', barks: hostile.slice(0, CAP) });
  const refMs = Number(process.hrtime.bigint() - t1) / 1e6;
  console.log(`    100k entries: ${ms.toFixed(3)} ms · ${CAP} entries: ${refMs.toFixed(3)} ms`);
  ok(ms < 50, `the hostile array costs O(cap), not O(n) — sanitize finished in ${ms.toFixed(3)} ms`);

  // …and the SOURCE says so, in the order that makes it true. A future edit that reorders these
  // two calls would pass every assertion above on a fast machine and reintroduce the whole bug.
  const npcSrc = read('server/npcs.js');
  const line = (npcSrc.match(/^.*c\.barks.*$/m) || [''])[0];
  ok(/slice\(0,\s*CUSTOM_BARKS_MAX\)/.test(line), `the cap is applied by slice() on the RAW array: ${line.trim()}`);
  const mapIdx = npcSrc.indexOf('barks.map(');
  const sliceIdx = npcSrc.indexOf('c.barks.slice(');
  ok(sliceIdx > 0 && mapIdx > sliceIdx, 'the slice appears BEFORE the map in source order (cap first, per-item work second)');
}

// ===========================================================================
console.log('\n— 3 · the scheduler: a town, not a chatroom —');
// ===========================================================================
// A synthetic zone rather than a booted world: maybeBark reads zone.players / zone.npcs /
// S.players and broadcasts through S.sockets, and building all of that by hand is both faster
// and far more legible than driving the real Drey into the states this needs.
class FakeSock {
  constructor() { this.msgs = []; this.readyState = 1; this.OPEN = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  barks() { return this.msgs.filter((m) => m.t === 'ev' && m.k === 'bark'); }
  clear() { this.msgs = []; }
}

function fakeZone({ walkers = 8, playerAt = { x: 0, z: 0 } } = {}) {
  const zone = { id: 'drey', players: new Set(), npcs: [], dungeon: null };
  for (let i = 0; i < walkers; i++) {
    zone.npcs.push({
      id: 1000 + i, kind: 'npc', key: `w${i}`, x: i * 0.5, z: 0,
      def: { name: `Walker ${i}`, kind: 'townsfolk', barkPool: [`line A from ${i}`, `line B from ${i}`, `line C from ${i}`] },
      patrol: { wps: [], idx: 0, mode: 'walk', pauseUntil: 0, dwell: 0 },
    });
  }
  const sock = new FakeSock();
  const p = { id: 5000, x: playerAt.x, z: playerAt.z, dead: false, zone: 'drey' };
  S.players.set(p.id, p);
  S.sockets.set(p.id, sock);
  zone.players.add(p.id);
  S.zones.set('drey', zone);
  return { zone, p, sock };
}
function clearWorld() { S.players.clear(); S.sockets.clear(); S.zones.clear(); }

{
  // THE BUDGET, over ten simulated minutes at the real 10 Hz tick. The zone floor is 18 s, so
  // 600 s can hold at most ceil(600/18) = 34 lines however many walkers are in town.
  clearWorld();
  const { zone, sock } = fakeZone({ walkers: 8 });
  const TICK_MS = 100;
  const MINUTES = 10;
  const ticks = (MINUTES * 60 * 1000) / TICK_MS;
  let now = Date.now();
  const spokeAt = new Map(); // npc id → [timestamps]
  for (let i = 0; i < ticks; i++) {
    now += TICK_MS;
    const speaker = game.maybeBark(zone, now);
    if (speaker) {
      if (!spokeAt.has(speaker.id)) spokeAt.set(speaker.id, []);
      spokeAt.get(speaker.id).push(now);
    }
  }
  const total = sock.barks().length;
  const ceiling = Math.ceil((MINUTES * 60) / 18);
  console.log(`    ${MINUTES} simulated minutes, 8 walkers: ${total} barks (ceiling ${ceiling})`);
  ok(total > 0, 'the town does actually speak over ten minutes (a silent scheduler passes every ceiling)');
  ok(total <= ceiling, `the ZONE-WIDE budget holds: ${total} ≤ ${ceiling} barks in ${MINUTES} minutes with EIGHT walkers`);

  let tooSoon = 0;
  for (const stamps of spokeAt.values()) {
    for (let i = 1; i < stamps.length; i++) if (stamps[i] - stamps[i - 1] < 90000) tooSoon++;
  }
  ok(tooSoon === 0, `no single voice repeats inside its 90 s personal cooldown (${tooSoon} violation(s))`);

  // …and no line repeats back-to-back from the same speaker.
  const bySpeaker = new Map();
  let repeats = 0;
  for (const m of sock.barks()) {
    if (bySpeaker.get(m.id) === m.text) repeats++;
    bySpeaker.set(m.id, m.text);
  }
  ok(repeats === 0, `no voice says the same line twice running (${repeats} repeat(s))`);
  clearWorld();
}

{
  // AN EMPTY ZONE IS SILENT — and, just as important, does not even arm its schedule, so the
  // Drey ticking 24/7 with nobody in it costs one Set.size read.
  clearWorld();
  const zone = { id: 'drey', players: new Set(), npcs: [], dungeon: null };
  S.zones.set('drey', zone);
  let now = Date.now();
  for (let i = 0; i < 6000; i++) { now += 100; game.maybeBark(zone, now); } // ten minutes, nobody home
  ok(zone.nextBarkAt === undefined, 'an EMPTY zone never even arms the bark schedule');
  clearWorld();
}

{
  // OUT OF EARSHOT IS SILENT. A line nobody can read is wasted budget, and it means an empty
  // corner of the plaza stays quiet even while the plaza itself is busy.
  clearWorld();
  const { zone, p, sock } = fakeZone({ walkers: 4 });
  p.x = 500; p.z = 500; // far outside the 14u hearing radius of every walker
  let now = Date.now();
  for (let i = 0; i < 6000; i++) { now += 100; game.maybeBark(zone, now); }
  ok(sock.barks().length === 0, 'no bark fires for a speaker with no player within 14u');
  ok(zone.nextBarkAt !== undefined, '…but the schedule still ran (the gate is the SPEAKER, not the zone)');

  // Walk the player into earshot and the same town starts talking.
  p.x = 0; p.z = 0;
  for (let i = 0; i < 6000; i++) { now += 100; game.maybeBark(zone, now); }
  ok(sock.barks().length > 0, '…and the moment somebody is close enough to read one, it speaks');
  clearWorld();
}

{
  // A DEAD player is not an audience.
  clearWorld();
  const { zone, p, sock } = fakeZone({ walkers: 4 });
  p.dead = true;
  let now = Date.now();
  for (let i = 0; i < 6000; i++) { now += 100; game.maybeBark(zone, now); }
  ok(sock.barks().length === 0, 'a dead player in the zone is not somebody to talk to');
  clearWorld();
}

{
  // THE TEXT COMES FROM THE SANITIZED POOL BY INDEX. Give a walker a custom def whose barks
  // went through the sanitizer with a hostile payload in them, and prove what reaches the wire.
  clearWorld();
  const { zone, sock } = fakeZone({ walkers: 1 });
  zone.npcs[0].def = sanitizeCustomNpc({
    name: 'Rowan',
    barks: ['<img src=x onerror="alert(1)"> mind the puddle'],
  });
  let now = Date.now();
  for (let i = 0; i < 6000 && sock.barks().length === 0; i++) { now += 100; game.maybeBark(zone, now); }
  const b = sock.barks()[0];
  ok(!!b, 'a custom NPC with sanitized barks does speak');
  ok(b && noMarkup(b.text), `the text that reaches the wire is markup-free: ${JSON.stringify(b && b.text)}`);
  ok(b && b.t === 'ev' && b.k === 'bark' && typeof b.id === 'number', 'the frame is {t:ev, k:bark, id, text} — an additive ev.k on the existing channel');
  clearWorld();
}

// ===========================================================================
console.log('\n— 3b · post emotes and the pair greeting —');
// ===========================================================================
{
  clearWorld();
  const { zone, sock } = fakeZone({ walkers: 2 });
  const [a, b] = zone.npcs;
  for (const n of zone.npcs) { n.def.emotes = ['lookabout']; n.patrol.emotes = null; }
  const waves = () => sock.msgs.filter((m) => m.t === 'ev' && m.k === 'emote' && m.emote === 'wave');
  let now = Date.now();

  // Nobody has arrived anywhere and nobody is standing still: no pose, no greeting.
  a.patrol.mode = 'walk'; b.patrol.mode = 'walk';
  game.tickNpcSocial(zone, now);
  ok(waves().length === 0, 'two WALKING townsfolk passing each other do not greet — one of them has to have stopped');

  // A walker arrives at a post with the other 1u away: both wave, once.
  now += 1000;
  a.patrol.mode = 'pause'; a.patrol.pauseUntil = now + 5000; a.patrol.arrivedAt = now;
  b.x = a.x + 1; b.z = a.z;
  game.tickNpcSocial(zone, now);
  ok(waves().length === 2, `a standing townsfolk and one beside it BOTH wave (${waves().length} wave(s))`);
  const ids = new Set(waves().map((m) => m.id));
  ok(ids.has(a.id) && ids.has(b.id), '…and it is the two of them, not one waving at the air');

  // The pair cooldown holds: sweeping again a second later says nothing.
  sock.clear();
  for (let i = 0; i < 30; i++) { now += 1000; a.patrol.arrivedAt = now; game.tickNpcSocial(zone, now); }
  ok(waves().length === 0, 'the PER-PAIR cooldown holds — the same two do not greet again for a minute');

  // Distance is the gate, not merely standing still.
  clearWorld();
  const far = fakeZone({ walkers: 2 });
  far.zone.npcs[0].patrol.mode = 'pause';
  far.zone.npcs[1].x = far.zone.npcs[0].x + 40;
  let t2 = Date.now();
  for (let i = 0; i < 10; i++) { t2 += 1000; game.tickNpcSocial(far.zone, t2); }
  ok(far.sock.msgs.filter((m) => m.k === 'emote' && m.emote === 'wave').length === 0, 'townsfolk 40u apart do not wave across the plaza');
  clearWorld();
}

{
  // Post emotes: rolled once per ARRIVAL, never twice for the same stop however long the dwell.
  clearWorld();
  const { zone, sock } = fakeZone({ walkers: 1 });
  const n = zone.npcs[0];
  n.def.emotes = ['lookabout'];
  let now = Date.now();
  n.patrol.mode = 'pause'; n.patrol.pauseUntil = now + 100000; n.patrol.arrivedAt = now;
  for (let i = 0; i < 200; i++) { now += 100; game.tickNpcSocial(zone, now); }
  const poses = sock.msgs.filter((m) => m.k === 'emote' && m.emote === 'lookabout');
  ok(poses.length <= 1, `one arrival rolls AT MOST one pose, however many ticks the dwell lasts (${poses.length})`);
  clearWorld();
}

// ===========================================================================
console.log('\n— 4 · the stale-client contract (why there is no PROTO bump) —');
// ===========================================================================
{
  const net = read('public/js/net.js');
  // handleEvent, not handleMessage — test/whisper.mjs pins the outer switch for additive `t`
  // values; barks are an additive `k`, and it is THIS switch that has to ignore them.
  const body = net.slice(net.indexOf('function handleEvent'));
  const switchBody = body.slice(0, body.indexOf('\n}\n'));
  ok(switchBody.length > 0, 'the scan can find handleEvent\'s switch body (it is meaningless otherwise)');
  ok(!/\n\s{4}default\s*:/.test(switchBody),
    'net.js handleEvent has no `default:` — a client compiled before this wave ignores k:\'bark\' instead of throwing');
  ok(/case 'bark':/.test(net), '…and the new client does have the case');
  ok(/fx\.ambientChatterOn\(\)/.test(net), 'the bark case honours the client-local ambient-chatter preference');
  ok(!/case 'bark':[\s\S]{0,200}addChat/.test(net), 'a bark is NEVER written into the chat log (it would drown player conversation, and evade the name-keyed mute)');

  const proto = read('shared/proto.js');
  ok(/PROTO/.test(proto), 'sanity: shared/proto.js is readable');

  // The client half of the feature that could not be a pure server change.
  const fx = read('public/js/fx.js');
  ok(/store\.npcs\.get\(id\)\?\.entity/.test(fx), 'fx.showSpeechBubble resolves NPC ids too — without this the bubble silently never appears');
  ok(/export function ambientChatterOn/.test(fx), 'fx.js owns the ambient-chatter preference (one reader, next to the bubble it suppresses)');
  const ui = read('public/js/ui.js');
  ok(/id="set-chatter"/.test(ui) && /setAmbientChatter/.test(ui), '⚙ Settings carries the two-way ambient-chatter toggle');
  const mainSrc = read('public/js/main.js');
  ok(/getAmbientChatter/.test(mainSrc) && /setAmbientChatter/.test(mainSrc), 'main.js wires the preference into ctx.settings');
  ok(/store\.remotePlayers\.get\(ev\.id\) \|\| store\.npcs\.get\(ev\.id\)/.test(net), 'net.js\'s emote lookup consults store.npcs, so an NPC can play a pose');
}

// ===========================================================================
console.log('\n— 5 · content + the emote allowlist —');
// ===========================================================================
{
  const walkers = ['bramble', 'thistle', 'cobb', 'rill', 'sorrel'];
  for (const k of walkers) {
    const def = NPC_DEFS[k];
    ok(Array.isArray(def.barkPool) && def.barkPool.length >= 4, `${k} carries a bark pool of at least four lines`);
    ok(def.barkPool.every((b) => b.length <= 90), `${k}'s lines all fit a bubble (≤ 90 chars)`);
    ok(Array.isArray(def.emotes) && def.emotes.every((e) => NPC_EMOTES.has(e)), `${k}'s post emotes are all in the NPC_EMOTES allowlist`);
  }
  // The persistent poses must stay OUT: nothing ever sends an NPC the emote:null that releases
  // one, so a townsfolk that sat down would still be sitting at the heat death of the server.
  for (const persistent of ['sit', 'sleep', 'curlnap']) {
    ok(!NPC_EMOTES.has(persistent), `NPC_EMOTES excludes the persistent pose '${persistent}' (nothing would ever release it)`);
  }
}

console.log(failed ? `\nBARKS FAIL (${failed})` : '\nBARKS PASS');
try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* best-effort */ }
process.exit(failed ? 1 : 0);
