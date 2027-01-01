import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sqwirld-parcel-'));
let failed = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ FAIL: ') + m); if (!c) failed++; };

const { S } = await import('../server/state.js');
const { buildZones } = await import('../server/zones.js');
const persistence = await import('../server/persistence.js');
const game = await import('../server/game.js');
const { questDef, MAIN_QUESTS } = await import('../server/quests.js');

buildZones(1234);
const { char } = await persistence.authenticate('parcelpaws', 'hunter2', { fur: 3 });
const p = game.makeRuntimePlayer(char);
const toasts = [];
S.players.set(p.id, p);
S.sockets.set(p.id, { OPEN: 1, readyState: 1, bufferedAmount: 0, close() {}, send(m) { const j = JSON.parse(m); if (j.t === 'toast') toasts.push(j.msg); } });
game.joinWorld(p);

const deliveries = MAIN_QUESTS.filter((q) => q.goal.kind === 'deliverzone');
ok(deliveries.length === 4, `the story has its four deliveries (${deliveries.length})`);
for (const q of deliveries) {
  const def = questDef(q.id);
  const zone = [...S.zones.values()].find((z) => z.npcs.some((n) => n.key === def.giver));
  const npc = zone.npcs.find((n) => n.key === def.giver);
  game.placeInZone(p, zone.id);
  p.x = npc.x; p.z = npc.z; p.elev = npc.elev || 0;
  char.level = 60;
  char.chapter = def.chapter - 1;
  char.quests.active = {};
  const parcels = () => char.inv.filter((i) => i?.b === 'parcel').length;

  char.inv = char.inv.map(() => ({ b: 'twigSword', r: 0, s: 1 }));
  toasts.length = 0;
  ok(!game.acceptQuest(p, q.id) && !char.quests.active[q.id], `${def.name}: a full pack is not given the job`);
  ok(toasts.some((t) => /full/i.test(t)), '…and is told why');

  char.inv[3] = null;
  ok(game.acceptQuest(p, q.id) && parcels() === 1, '…with one slot free it is, and the parcel is in the pack');
  char.inv = char.inv.map(() => null);
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
