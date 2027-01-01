import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-fair-'));
const { S } = await import('../server/state.js'), persistence = await import('../server/persistence.js'), { buildZones } = await import('../server/zones.js');
const quests = await import('../server/quests.js'), game = await import('../server/game.js'), { ENEMY_TYPES } = await import('../server/enemies.js');
const { NPC_DEFS } = await import('../server/npcs.js'), { countOf, addItem } = await import('../server/loot.js');
let failed = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ FAIL: ') + m); if (!c) failed++; };
class Sock { constructor() { this.msgs = []; this.OPEN = this.readyState = 1; } send(d) { this.msgs.push(JSON.parse(d)); } got(t) { return this.msgs.filter((m) => m.t === t); } close() {} }
buildZones(); let n = 0;
async function player(set = {}, opts = {}) {
  const a = await persistence.authenticate(`Fair${(n++).toString(36)}`, 'hunter2hunter2', { fur: 3 }); Object.assign(a.char, set);
  const p = game.makeRuntimePlayer(a.char), sock = new Sock(); Object.assign(p, opts); S.players.set(p.id, p); S.sockets.set(p.id, sock); game.joinWorld(p); return { p, sock };
}
const grown = { tutorialDone: true, leftHollow: true, zone: 'drey' };
const at = (p, key) => { const e = S.zones.get(p.zone).npcs.find((q) => q.key === key); p.x = e.x; p.z = e.z; p.elev = e.elev || 0; };
const toasts = (s) => s.got('toast').map((m) => m.msg).join(' | ');

console.log('1. a job pays what it posted');
{
  const { p } = await player({ ...grown, level: 45 }); at(p, 'noticeboard'); let short = [];
  for (const t of quests.SIDE_TEMPLATES) {
    const id = `sideT${n++}`; quests.board.length = 0; quests.board.push({ ...t, id, name: 'job', text: 't', repeatable: true });
    p.char.quests.active = {}; if (!quests.acceptQuest(p, id)) { short.push(`${id} refused`); continue; }
    const acorns = p.char.acorns, paid = quests.grantRewards(p, p.char.quests.active[id].def || quests.board[0]);
    if (paid.xp !== t.xp || paid.acorns !== t.acorns || p.char.acorns - acorns !== t.acorns) short.push(`${t.kind} ${t.type || t.zone || t.base || t.npc}: posted ${t.xp}/${t.acorns}, paid ${paid.xp}/${paid.acorns}`);
  }
  ok(!short.length, `all ${quests.SIDE_TEMPLATES.length} board jobs pay what they post (${short.slice(0, 3).join('; ') || 'none short'})`);
  const forged = quests.grantRewards(p, { id: 'side9', kind: 'kill', type: 'fieldmouse', n: 12, xp: 999999, acorns: 999999 });
  ok(forged.xp === 50 && forged.acorns === 25, `a save edited to pay a million pays the list's price (${forged.xp}/${forged.acorns})`);
  const none = quests.grantRewards(p, { id: 'side9', kind: 'kill', type: 'fieldmouse', n: 1, xp: 999999, acorns: 999999 });
  ok((none.xp || 0) <= 150 && (none.acorns || 0) <= 60, `…and one that asks for less work than the list is held to a beginner's pay (${none.xp}/${none.acorns})`);
}
console.log('2. a full pack loses nothing');
{
  const { p, sock } = await player({ ...grown, level: 10 }); for (let i = 0; i < p.char.inv.length; i++) p.char.inv[i] = { b: 'twigSword', r: 0, s: i + 1 };
  const zone = S.zones.get('drey'), had = zone.loots.size; quests.grantRewards(p, { id: 'main1', rewards: { gearTier: 2, item: { b: 'moonpiercer', r: 3 } } });
  const mine = [...zone.loots.values()].filter((l) => l.ownerId === p.id);
  ok(zone.loots.size === had + 2 && mine.length === 2 && mine.some((l) => l.item.b === 'moonpiercer' && l.item.r === 3), `both rewards lie at their feet, theirs to take (${mine.map((l) => l.item.b).join(', ')})`);
  ok(/Moonpiercer is at your feet/.test(toasts(sock)), 'and they are told so');
  p.char.inv[0] = null; const m = zone.loots.size; quests.grantRewards(p, { id: 'main1', rewards: { gearTier: 2 } }); ok(zone.loots.size === m && p.char.inv[0], 'with a free slot it goes in the pack');
}
console.log('3. always something to do');
{
  const { p } = await player({}, { skipTutorial: true }); ok(p.zone === 'drey' && !!p.char.quests.active.seekElder, 'skipping the tutorial hands over "Seek the Elder"');
  const { p: q } = await player({ ...grown }); q.char.quests.active = { tutBoard: { n: 0 } }; quests.abandonQuest(q, 'tutBoard'); ok(!!q.char.quests.active.seekElder, 'abandoning "A Real Job" hands it over too');
}
console.log('4. the board turns over, with a job near every level');
{
  let bad = 0, near = 0; const lv = [2, 7, 12, 19, 29, 40];
  for (let i = 0; i < 200; i++) { quests.board.length = 0; quests.refillBoard(); if (quests.board.length !== quests.BOARD_SIZE || new Set(quests.board.map((b) => b.name)).size !== quests.BOARD_SIZE) bad++; if (lv.every((l) => quests.board.some((b) => Math.abs(quests.jobLevel(b) - l) <= 8))) near++; }
  ok(bad === 0, `200 fresh boards: ${quests.BOARD_SIZE} different jobs each`); ok(near === 200, `a job within 8 levels of ${lv.join(', ')} on every one (${near} of 200)`);
  const before = quests.board.map((b) => b.id), t0 = Date.now(); quests.refillBoard(t0); ok(quests.board.every((b, i) => b.id === before[i]), 'looking twice changes nothing');
  quests.refillBoard(t0 + quests.BOARD_TURN_MS + 1000); ok(quests.board.filter((b) => before.includes(b.id)).length === quests.BOARD_SIZE - 1 && quests.board.length === quests.BOARD_SIZE, 'five minutes on, one job is new');
  quests.refillBoard(t0 + quests.BOARD_TURN_MS * 40); ok(!quests.board.some((b) => before.includes(b.id)), 'after a quiet night, all of them are');
  const { p, sock } = await player({ ...grown, level: 30 }); at(p, 'noticeboard'); const npc = S.zones.get('drey').npcs.find((e) => e.key === 'noticeboard'); game.handleInteract(p, npc.id);
  const seen = sock.got('board').at(-1)?.quests || [], d = seen.map((r) => Math.abs(quests.jobLevel({ goal: r.goal }) - 30)); ok(seen.length >= 6 && d.every((v, i) => !i || v >= d[i - 1]), `a level 30 reads the nearest jobs first (${d.join(', ')})`);
}
console.log('5. a boss that is wanted does not keep you waiting');
{
  const zone = S.zones.get('meadow'), boss = zone.enemies.find((e) => e.type === 'toadking'), main = quests.MAIN_QUESTS.find((q) => q.goal.type === 'toadking');
  const { p, sock } = await player({ ...grown, level: 5 }); game.placeInZone(p, 'meadow'); const kill = () => { boss.dead = true; boss.hp = 0; boss.respawnAt = Date.now() + 600000; };
  p.char.quests.active = {}; kill(); game.tick(); ok(boss.respawnAt - Date.now() > 500000, 'with nobody asking, it stays down ten minutes');
  p.char.quests.active = { [main.id]: { n: 0 } }; game.tick(); ok(boss.dead && boss.respawnAt - Date.now() <= 30000, 'with its quest in hand, half a minute'); ok(/back in half a minute/.test(toasts(sock)), 'and you are told');
  p.char.quests.active = { [main.id]: { n: 1 } }; kill(); game.tick(); ok(boss.respawnAt - Date.now() > 500000, 'once it counts for you, ten minutes again');
}
console.log('6. what the journal says');
{
  const { p, sock } = await player({ ...grown, level: 9 }); p.char.quests.active = { main3: { n: 0 } }; addItem(p.char, { b: 'fiber', q: 3, s: 1 }); const row = () => quests.publicQuests(p.char).active.find((q) => q.id === 'main3');
  ok(row().n === 3, `three fibers in the pack read 3 of 5 (${row().n})`); addItem(p.char, { b: 'fiber', q: 9, s: 1 }); ok(row().n === 5, `twelve read 5 of 5 (${row().n})`);
  { const { p: g, sock: gs } = await player({ ...grown, level: 9 }); addItem(g.char, { b: 'fiber', q: 4, s: 1 }); g.char.quests.active = { main3: { n: 0 } }; addItem(g.char, { b: 'fiber', q: 1, s: 1 }); quests.onGain(g, 'fiber', 1); ok(/Turn it in/.test(toasts(gs)), 'four already in the pack and one more: "turn it in" is said at five'); }
  quests.board.length = 0; quests.board.push({ kind: 'deliverzone', zone: 'meadow', n: 1, xp: 60, acorns: 25, id: 'sideP', name: 'run', text: 't' }); at(p, 'noticeboard'); quests.acceptQuest(p, 'sideP'); p.char.quests.active.sideP.n = 1; p.char.inv = p.char.inv.map((s) => (s?.b === 'parcel' ? null : s));
  ok(!quests.turnInQuest(p, 'sideP', 'board') && /no longer have the parcel/.test(toasts(sock)), 'a lost parcel says so');
  const at32 = { level: 32, chapter: 17, quests: { active: {}, done: [] } }, at33 = { ...at32, level: 33 };
  ok(!quests.nextChainQuest(at32, 'guildmaster') && quests.nextChainQuest(at33, 'guildmaster')?.id === 'masterIntro', "the master's quest is offered from level 33, not before"); ok(/level 33/.test(NPC_DEFS.guildmaster.idle), 'and Wren says when');
}
console.log('7. asks for no more than there is');
{
  const short = []; for (const q of quests.MAIN_QUESTS) { if (q.goal.kind !== 'kill' || ENEMY_TYPES[q.goal.type].boss) continue; let most = 0; for (const z of S.zones.values()) most = Math.max(most, z.enemies.filter((e) => e.type === q.goal.type).length); if (q.id === 'spur2' ? most < q.goal.n : most < 1) short.push(`${q.id} ${q.goal.n} of ${most}`); }
  ok(!short.length, `the condors asked for are all on one level at once (${short.join('; ') || 'yes'})`);
}
console.log(failed ? `QUESTFAIR FAIL (${failed})` : 'QUESTFAIR PASS'); process.exit(failed ? 1 : 0);
