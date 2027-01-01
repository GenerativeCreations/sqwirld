import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hollow-test-'));
process.on('exit', () => { try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* best effort */ } });

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const game = await import('../server/game.js');
const { maxStack } = await import('../shared/items.js');
const {
  hollowSlots, hollowLength, HOLLOW_SLOTS_BASE, HOLLOW_SLOTS_TREE, HOLLOW_SLOTS_CEIL,
} = await import('../shared/hollow.js');

let passed = 0, failed = 0;
const check = (cond, msg) => { if (cond) { passed++; console.log(`  ✓ ${msg}`); } else { failed++; console.log(`  ✗ ${msg}`); } };

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  got(type) { return this.msgs.filter((m) => m.t === type); }
  last(type) { const a = this.got(type); return a[a.length - 1]; }
  toasts() { return this.got('toast').map((m) => m.msg); }
  clear() { this.msgs = []; }
  close() {}
}

// Thirty distinct, recognisable items: gear (never stacks) in most slots, a berry stack every
// fifth slot so stacks ride the same load. `s` makes every piece of gear unique.
const GEAR = ['twigSword', 'leafCap', 'barkVest', 'acornMace', 'mossCloak'];
function thirtyItems() {
  const out = [];
  for (let i = 0; i < 30; i++) {
    out.push(i % 5 === 4 ? { b: 'redBerry', r: 0, q: 1 + (i % 19) } : { b: GEAR[i % GEAR.length], r: i % 4, s: 1000 + i });
  }
  return out;
}
const sig = (it) => (it ? `${it.b}:${it.r}:${it.s ?? ''}:${it.q ?? ''}` : '-');
const sameSlots = (a, b) => a.length === b.length && a.every((it, i) => sig(it) === sig(b[i]));

function baseRecord(name, stash, extra = {}) {
  return {
    name, level: 20, acorns: 10, xp: 0,
    inv: new Array(20).fill(null), stash,
    equip: {}, profs: { picked: [], xp: { forage: 0, tinker: 0, nutsmith: 0 } },
    quests: { active: {}, done: [] },
    ...extra,
  };
}

// ── 1a · the derived capacity ───────────────────────────────────────────────────────────
console.log('HOLLOW 1a: capacity is derived (20, or 30 with treeform), never stored');
{
  check(HOLLOW_SLOTS_BASE === 20 && HOLLOW_SLOTS_TREE === 30, 'the Hollow is 20 slots, 30 at the tree calling');
  check(hollowSlots({}) === 20, 'a record with no unlocks has 20 slots');
  check(hollowSlots({ unlocks: ['burrowdash'] }) === 20, 'an unrelated unlock does not grow it');
  check(hollowSlots({ unlocks: ['burrowdash', 'treeform'] }) === 30, "'treeform' makes it 30");
  check(hollowSlots({ unlocks: 'treeform' }) === 20 && hollowSlots(null) === 20, 'garbage-shaped unlocks read as a ground squirrel (the stored length is kept anyway)');
  check(hollowLength(new Array(30).fill(null), {}) === 30, 'a stored 30 is never cut to the 20 capacity');
  check(hollowLength(new Array(20).fill(null), { unlocks: ['treeform'] }) === 30, 'a stored 20 grows to a tree squirrel’s 30');
  check(hollowLength('nope', {}) === 20 && hollowLength(undefined, {}) === 20, 'a missing or non-array stash sizes to the capacity');
  const junk = new Array(500).fill(null);
  junk[300] = { b: 'twigSword', r: 0, s: 1 };
  check(hollowLength(junk, {}) === 301, 'past the corruption ceiling, the array still keeps every slot up to the last item');
  check(hollowLength(new Array(500).fill(null), {}) === HOLLOW_SLOTS_CEIL, 'only EMPTY trailing slots past the ceiling are dropped');
}

// ── 1b · the sanitiser (the replaced `toSlots(c.stash)`) ─────────────────────────────────
console.log('HOLLOW 1b: sanitizeChar keeps every stash slot, verbatim, slot for slot');
{
  // An old 20-slot record with holes and stacks: byte-for-byte what it was.
  const old20 = thirtyItems().slice(0, 20);
  old20[3] = null; old20[11] = null; old20[19] = null;
  const rec20 = baseRecord('Old20', old20.map((x) => (x ? { ...x } : null)));
  persistence.sanitizeChar(rec20);
  check(rec20.stash.length === 20, 'an old 20-slot stash stays 20 slots');
  check(sameSlots(rec20.stash, old20), 'every item of an old 20-slot stash survives in its own slot, holes kept as holes');

  // A 30-slot record WITHOUT the unlock (the "unlock lost" case the plan names): all 30 survive.
  const all30 = thirtyItems();
  const rec30 = baseRecord('Stored30', all30.map((x) => ({ ...x })));
  persistence.sanitizeChar(rec30);
  check(rec30.stash.length === 30, 'a stored 30-slot Hoard is NOT truncated to 20 (landmine a)');
  check(sameSlots(rec30.stash, all30), 'all 30 items survive in their own slots, including slots 20 to 29');
  check(rec30.stash[25]?.b === all30[25].b && rec30.stash[29]?.q === all30[29].q, 'slot 25 and the stack in slot 29 are intact');

  // A tree squirrel whose record is still 20 long: grows to 30, the first 20 untouched.
  const tree = baseRecord('Tree20', thirtyItems().slice(0, 20).map((x) => ({ ...x })), { unlocks: ['treeform'] });
  persistence.sanitizeChar(tree);
  check(tree.stash.length === 30 && tree.stash.slice(20).every((s) => s === null), 'a tree squirrel’s 20-long record grows ten empty slots');
  check(sameSlots(tree.stash.slice(0, 20), thirtyItems().slice(0, 20)), '…and its first 20 slots are untouched');

  // Stacks: a stack keeps its count (clamped only to maxStack, as it always was).
  const stacky = baseRecord('Stacky', [{ b: 'redBerry', r: 0, q: 7 }, { b: 'redBerry', r: 0, q: 9999 }, ...new Array(18).fill(null)]);
  persistence.sanitizeChar(stacky);
  check(stacky.stash[0].q === 7 && stacky.stash[1].q === maxStack('redBerry'), 'stack counts survive (an impossible count clamps to maxStack, as before)');

  // A short or broken stash is padded, never read past.
  const short = baseRecord('Short', [{ b: 'twigSword', r: 0, s: 1 }]);
  persistence.sanitizeChar(short);
  check(short.stash.length === 20 && short.stash[0]?.b === 'twigSword', 'a short stash is padded to 20 with its item kept');
  const broken = baseRecord('Broken', 'not-an-array');
  persistence.sanitizeChar(broken);
  check(Array.isArray(broken.stash) && broken.stash.length === 20 && broken.stash.every((s) => s === null), 'a non-array stash becomes 20 empty slots');

  // A second pass changes nothing (the load path runs on every boot).
  const again = JSON.stringify(rec30.stash);
  persistence.sanitizeChar(rec30);
  check(JSON.stringify(rec30.stash) === again, 'the sanitiser is idempotent on a 30-slot Hoard');
}

// ── 1c · the LOAD test: a real characters.json through the real boot path ───────────────
console.log('HOLLOW 1c: a 30-slot record survives load, save and reload (the boot path)');
{
  const file = path.join(process.env.DATA_DIR, 'characters.json');
  const items30 = thirtyItems();
  const items20 = thirtyItems().slice(0, 20);
  items20[7] = null;
  const records = [
    // salt/passHash are credential fields; load() splits them off, sanitizes the save half, merges.
    { ...baseRecord('LoadThirty', items30.map((x) => ({ ...x }))), salt: 'x', passHash: 'y', pv: 2 },
    { ...baseRecord('LoadTwenty', items20.map((x) => (x ? { ...x } : null))), salt: 'x', passHash: 'y', pv: 2 },
    { ...baseRecord('LoadTree', items30.map((x) => ({ ...x })), { unlocks: ['treeform'] }), salt: 'x', passHash: 'y', pv: 2 },
  ];
  fs.writeFileSync(file, JSON.stringify(records));
  const log = console.log; console.log = () => {};
  try { persistence.load(); } finally { console.log = log; }
  const t30 = persistence.getCharacter('LoadThirty');
  const t20 = persistence.getCharacter('LoadTwenty');
  const tt = persistence.getCharacter('LoadTree');
  check(t30 && t30.stash.length === 30 && sameSlots(t30.stash, items30), 'LOAD: a 30-slot record comes back with all 30 items in place');
  check(t20 && t20.stash.length === 20 && sameSlots(t20.stash, items20), 'LOAD: an old 20-slot record (with a hole) comes back unchanged');
  check(tt && tt.stash.length === 30 && sameSlots(tt.stash, items30), 'LOAD: a tree squirrel’s full 30-slot Hollow comes back whole');

  // Save it and boot again from the file the save wrote.
  persistence.markDirty();
  persistence.saveAll();
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8')).find((r) => r.name === 'LoadThirty');
  check(onDisk && onDisk.stash.length === 30 && sameSlots(onDisk.stash, items30), 'SAVE: characters.json holds all 30 slots');
  console.log = () => {};
  try { persistence.load(); } finally { console.log = log; }
  const again = persistence.getCharacter('LoadThirty');
  check(again && sameSlots(again.stash, items30), 'RELOAD: still 30 slots, every item where it was');
}

// ── 1d · the index bound (landmine b) ────────────────────────────────────────────────────
console.log('HOLLOW 1d: Hollow indices are bounded by the Hollow, not by the pack');
{
  const auth = await persistence.authenticate('IndexNut', 'hollowpass', { fur: 3 });
  const p = game.makeRuntimePlayer(auth.char);
  const sock = new FakeSock();
  S.players.set(p.id, p);
  S.sockets.set(p.id, sock);
  // One keeper standing right beside the player, same layer.
  S.zones.set(p.zone, { players: new Set(), npcs: [{ id: 9101, key: 'nibbles', kind: 'npc', x: p.x + 1, z: p.z, elev: p.elev, def: { name: 'Nibbles', kind: 'bank', idle: '' } }] });
  const c = p.char;
  c.stash = thirtyItems();          // a 30-slot Hollow...
  c.inv = new Array(20).fill(null); // ...beside a plain 20-slot pack
  c.bagSlots = 20;
  const deep = c.stash[25];
  game.handleStash(p, 'wd', 25);
  check(c.inv.includes(deep) && c.stash[25] === null, 'withdraw from Hollow slot 25 works with a 20-slot pack (was unreachable)');
  const snap = JSON.stringify([c.inv, c.stash]);
  game.handleStash(p, 'wd', 30);
  game.handleStash(p, 'wd', -1);
  game.handleStash(p, 'wd', 2.5);
  game.handleStash(p, 'wd', NaN);
  game.handleStash(p, 'dep', 20);
  check(JSON.stringify([c.inv, c.stash]) === snap, 'indices past the Hollow, negative, fractional, NaN, or past the pack are refused and move nothing');
}

// ═══════════════════════════════════════════════════════════════════════════════════════
// PART 2 · THE HOLLOW ITSELF (plan §5.2 to §5.4): one window at every door, stacks merging both
// ways, "Empty your cheeks" in one message, the back shelf, and the header that keeps the keeper.
// ═══════════════════════════════════════════════════════════════════════════════════════
const { moveInto } = await import('../server/hollow.js');
const { buildOneZone } = await import('../server/zones.js');
const { placedNpcs } = await import('../server/quests-store.js');
const { NPC_DEFS, STATION_DEFS } = await import('../server/npcs.js');
const HC = await import('../public/js/hollow.js');
const { hotbarSlots, HOTBAR_CONSUMABLES } = await import('../shared/hotbar.js');

const berry = (q) => ({ b: 'redBerry', r: 0, q });
const gear = (s) => ({ b: 'twigSword', r: 1, s });
const units = (arr, b) => arr.reduce((n, it) => n + (it && it.b === b ? (it.q || 1) : 0), 0);

// ── 2a · the move rule, as pure functions ───────────────────────────────────────────────
console.log('HOLLOW 2a: moves merge stacks both ways and never create or destroy a unit');
{
  const sword = gear(1);
  const from = [sword, null], to = [null, null];
  check(moveInto(from, 0, to) === 1 && to[0] === sword && from[0] === null, 'a whole item moves as the SAME object into the first empty slot');
  const f2 = [gear(2)], t2 = [gear(3)];
  check(moveInto(f2, 0, t2) === 0 && f2[0] && t2.length === 1, 'nothing fits: nothing moves and nothing changes');
  const max = maxStack('redBerry');
  const f3 = [berry(4)], t3 = [berry(12), null];
  check(moveInto(f3, 0, t3) === 4 && t3[0].q === 16 && f3[0] === null && t3[1] === null, 'a stack merges into a same-base stack with room (4 + 12 = 16, no new slot used)');
  const f4 = [berry(8)], t4 = [berry(max - 3), null];
  check(moveInto(f4, 0, t4) === 8 && t4[0].q === max && t4[1]?.q === 5 && f4[0] === null, 'a stack that overflows a partial stack spills the rest into a free slot');
  const f5 = [berry(8)], t5 = [berry(max - 3)];
  check(moveInto(f5, 0, t5) === 3 && t5[0].q === max && f5[0]?.q === 5, 'with no free slot the overflow STAYS in the source (3 moved, 5 kept)');
  const f6 = [berry(6)], t6 = [null];
  check(moveInto(f6, 0, t6, { one: true }) === 1 && t6[0].q === 1 && f6[0].q === 5 && t6[0] !== f6[0], 'one:true moves a single unit off a stack as a new stack of 1');
  const f7 = [berry(6)], t7 = [berry(2)];
  moveInto(f7, 0, t7, { one: true });
  check(t7[0].q === 3 && f7[0].q === 5, '…and merges that one unit into a matching stack');
  const lone = berry(1), f8 = [lone], t8 = [null];
  check(moveInto(f8, 0, t8, { one: true }) === 1 && t8[0] === lone && f8[0] === null, 'one:true on a stack of 1 moves the object itself');
  const g9 = gear(9), f9 = [g9], t9 = [null];
  check(moveInto(f9, 0, t9, { one: true }) === 1 && t9[0] === g9, 'one:true on gear is simply the gear moving');
  // conservation, over a long random sequence of moves in both directions
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const A = [berry(9), gear(10), berry(20), null, { b: 'moonBerry', r: 0, q: 4 }, gear(11), null, null];
  const B = [berry(3), null, null, { b: 'moonBerry', r: 0, q: 12 }, null, null];
  const before = units(A, 'redBerry') + units(B, 'redBerry');
  const beforeM = units(A, 'moonBerry') + units(B, 'moonBerry');
  const gearBefore = [...A, ...B].filter((x) => x && x.b === 'twigSword').length;
  for (let n = 0; n < 400; n++) {
    const [src, dst] = rnd() < 0.5 ? [A, B] : [B, A];
    moveInto(src, Math.floor(rnd() * src.length), dst, { one: rnd() < 0.5 });
  }
  const gearAfter = [...A, ...B].filter((x) => x && x.b === 'twigSword').length;
  check(units(A, 'redBerry') + units(B, 'redBerry') === before && units(A, 'moonBerry') + units(B, 'moonBerry') === beforeM && gearAfter === gearBefore,
    '400 random moves both ways: every berry, every moon berry and every sword still exists, once');
  check([...A, ...B].every((it) => !it || (it.q || 1) <= maxStack(it.b)), '…and no stack ever exceeds its cap');
}

// ── 2b · every door, one Hollow ─────────────────────────────────────────────────────────
console.log('HOLLOW 2b: every door opens the same Hollow, and the header keeps the keeper');
const SEED = 810502026;
for (const z of ['drey', 'boughmarket', 'summithold']) S.zones.set(z, buildOneZone(z, SEED));
const doorOf = (zone, key) => S.zones.get(zone).npcs.find((n) => n.key === key);
function standAt(p, zone, key, dx = 1) {
  game.placeInZone(p, zone);
  const n = doorOf(zone, key);
  p.x = n.x + dx; p.z = n.z; p.elev = n.elev;
  return n;
}
async function mk(name) {
  const auth = await persistence.authenticate(name, 'hollowpass', { fur: 3 });
  const p = game.makeRuntimePlayer(auth.char);
  const sock = new FakeSock();
  S.players.set(p.id, p);
  S.sockets.set(p.id, sock);
  p.char.tutorialDone = true;
  return { p, sock };
}
{
  const nib = doorOf('drey', 'nibbles'), fil = doorOf('boughmarket', 'filbert'), hd = doorOf('summithold', 'hollowdoor');
  check(!!nib && nib.def.kind === 'bank' && nib.def.title === 'Keeper of the Hollows', 'Nibbles stands in the Drey, a Keeper of the Hollows');
  check(!!fil && fil.def.kind === 'bank' && fil.def.title === 'Keeper of the Hollows', 'Filbert stands in the Boughmarket, a Keeper of the Hollows');
  check(!!hd && hd.kind === 'station' && hd.def.kind === 'hollow' && hd.elev === 0, 'the Summit Hold has a third door: a station of kind hollow on the ground layer');
  check(STATION_DEFS.hollowdoor.name === 'Your Hollow' && !/[—]/.test(NPC_DEFS.nibbles.idle + NPC_DEFS.filbert.idle), 'the door reads "Your Hollow"; the keepers’ lines carry no em dash');
  check(placedNpcs().get('hollowdoor')?.kind === 'hollow', 'the door is NOT a "bank" to the quest editor, so nobody can hang a quest on a knothole');

  const { p, sock } = await mk('Doorwalker');
  const c = p.char;
  c.inv.fill(null);
  c.inv[0] = gear(501); c.inv[1] = berry(7);
  const sword = c.inv[0];

  standAt(p, 'drey', 'nibbles');
  sock.clear(); game.handleInteract(p, nib.id);
  const open1 = sock.last('bank');
  check(open1 && open1.name === 'Nibbles' && !open1.upd && !open1.door && open1.hollowSlots === 20 && Array.isArray(open1.back), 'talking to Nibbles opens the Hollow: named, 20 slots, a back shelf field');
  game.handleStash(p, 'dep', 0);
  const upd = sock.last('bank');
  check(c.stash.includes(sword) && c.inv[0] === null, 'deposit at Nibbles lands in the Hollow');
  check(upd.upd === 1 && upd.name === 'Nibbles' && upd.key === 'nibbles', 'the move’s reply is an update that still names Nibbles');

  standAt(p, 'boughmarket', 'filbert');
  sock.clear(); game.handleInteract(p, fil.id);
  const open2 = sock.last('bank');
  check(open2?.stash.some((x) => x?.s === 501), 'Filbert opens the SAME Hollow (the sword deposited in the Drey is there)');
  game.handleStash(p, 'dep', 1);
  const upd2 = sock.last('bank');
  check(upd2.name === 'Filbert' && upd2.key === 'filbert', 'FILBERT STAYS FILBERT: his move replies name him, never Nibbles (plan §1.4 step 5)');
  check(HC.hollowHeader(upd2, 'X') === 'FILBERT: YOUR HOLLOW' && HC.hollowHeader({ stash: [] }, 'FILBERT: YOUR HOLLOW') === 'FILBERT: YOUR HOLLOW',
    '…and the client header rule names him, and keeps the opening header when a reply names nobody');

  standAt(p, 'summithold', 'hollowdoor');
  sock.clear(); game.handleInteract(p, hd.id);
  const open3 = sock.last('bank');
  check(open3?.door === 1 && open3.stash.some((x) => x?.s === 501) && units(open3.stash, 'redBerry') === 7, 'the Summit Hold door opens the same Hollow (sword and berries), flagged door:1');
  check(HC.hollowHeader(open3) === 'YOUR HOLLOW', '…and a keeperless door is headed simply YOUR HOLLOW');
  check(!('offer' in open3) && !('turnins' in open3), '…with no quest rows (a station has no voice to offer one)');
  const k = c.stash.indexOf(sword);
  game.handleStash(p, 'wd', k);
  check(c.inv.includes(sword) && sock.last('bank').door === 1, 'a withdraw works at the door too, and its reply keeps door:1');

  // out of reach, wrong layer, and the trade lock
  const snap = JSON.stringify([c.inv, c.stash]);
  p.x = hd.x + 6;
  game.handleStash(p, 'dep', c.inv.indexOf(sword));
  p.x = hd.x + 1; p.elev = hd.elev + 6;
  game.handleStash(p, 'dep', c.inv.indexOf(sword));
  p.elev = hd.elev; p.tradeId = 424242;
  game.handleStash(p, 'dep', c.inv.indexOf(sword));
  p.tradeId = 0;
  game.handleStash(p, 'fling', 0);
  check(JSON.stringify([c.inv, c.stash]) === snap, 'refused: 6 u away, on another layer, mid-trade, and an unknown action');
}

// ── 2c · stacks both ways, one vs whole ─────────────────────────────────────────────────
console.log('HOLLOW 2c: a click moves the stack, shift/long-press takes one (owner, 2026-09-28); both directions merge');
{
  const { p, sock } = await mk('Stacker');
  const c = p.char;
  c.inv.fill(null); c.stash.fill(null);
  c.inv[3] = berry(4); c.stash[5] = berry(12);
  standAt(p, 'drey', 'nibbles');
  game.handleStash(p, 'dep', 3, { one: true });
  check(c.inv[3].q === 3 && c.stash[5].q === 13, 'one:1 (shift-click or long-press) deposits ONE berry, onto the Hollow’s stack (13)');
  game.handleStash(p, 'dep', 3);
  check(c.inv[3] === null && c.stash[5].q === 16 && c.stash.filter(Boolean).length === 1, 'a plain deposit moves the whole rest of the stack, merging (16), no second slot');
  c.inv[9] = berry(2);
  game.handleStash(p, 'wd', 5, { one: true });
  check(c.inv[9].q === 3 && c.stash[5].q === 15, 'one:1 withdraws ONE onto the pack’s own berry stack');
  game.handleStash(p, 'wd', 5);
  check(c.inv[9].q === 18 && c.stash[5] === null, 'a plain withdraw moves the whole stack, merging into the pack stack (18)');
  c.inv.fill(gear(700)); c.inv = c.inv.map((x, i) => ({ ...x, s: 700 + i }));
  c.stash[0] = gear(800);
  sock.clear();
  game.handleStash(p, 'wd', 0);
  check(c.stash[0]?.s === 800 && sock.toasts().includes('Your pack is full.'), 'a full pack refuses a withdraw with a toast, and the item stays in the Hollow');
}

// ── 2d · "Empty your cheeks" ────────────────────────────────────────────────────────────
console.log('HOLLOW 2d: a full pack empties in one press; the hotbar, pins, parcels and the Larder are respected');
{
  const { p, sock } = await mk('Cheeky');
  const c = p.char;
  c.stash.fill(null);
  c.stash[0] = berry(10);
  for (let i = 0; i < 20; i++) c.inv[i] = i % 4 === 0 ? berry(3) : gear(900 + i);
  c.inv[7] = { b: 'parcel', r: 0 };
  c.larder = { fiber: 9 };
  standAt(p, 'boughmarket', 'filbert');
  const pins = new Set([2, 5]);
  const bar = hotbarSlots(c.inv);
  check(bar.join() === '0,4,8', 'the hotbar is the first three consumables in the pack (slots 0, 4 and 8)');
  const idx = HC.slotsToEmpty(c.inv, pins, bar);
  check(idx.length === 14 && ![0, 2, 4, 5, 7, 8].some((i) => idx.includes(i)), 'the client sends every filled slot except pinned ones, the parcel and the hotbar (14 of 20)');
  const before = units(c.inv, 'redBerry') + units(c.stash, 'redBerry');
  sock.clear();
  // A client that DID name the hotbar and parcel slots (0, 4, 8, 7): the server skips them anyway.
  game.handleStash(p, 'many', 0, { idx: [...idx, 0, 4, 8, 7, 3, 3, 99, -1, 'x'] });
  const bankMsgs = sock.got('bank');
  check(bankMsgs.length === 1 && bankMsgs[0].upd === 1 && bankMsgs[0].name === 'Filbert', 'ONE message in, ONE update out (still Filbert)');
  const left = c.inv.map((it, i) => (it ? i : -1)).filter((i) => i >= 0);
  check(left.join() === '0,2,4,5,7,8', 'left in the pack: the three hotbar stacks, the two pinned slots and the parcel, even though the message named the hotbar and the parcel');
  check(hotbarSlots(c.inv).join() === '0,4,8' && c.inv[0].q === 3 && c.inv[8].q === 3, '…so the hotbar shows exactly what it showed before the press');
  check(units(c.inv, 'redBerry') + units(c.stash, 'redBerry') === before && units(c.stash, 'redBerry') === 16, 'every berry is accounted for: the two off-bar stacks merged onto the Hollow\u2019s 10 (16)');
  check(c.stash.filter((x) => x?.b === 'redBerry').length === 1, '…in the one stack, no new slot');
  check(c.stash.filter((x) => x?.b === 'twigSword').length === 12 && c.stash.length === 20, 'the 12 unpinned pieces of gear each took a slot');
  check(c.larder.fiber === 9, 'the Larder is untouched by the Hollow (it is never in the pack)');
  check(/Tucked 14 things into your Hollow\./.test(sock.toasts().join('|')), 'the toast counts what moved (14 slots)');

  // By hand, the hotbar and a parcel still go in (the skip is the button's, not a lock).
  game.handleStash(p, 'dep', 0);
  game.handleStash(p, 'dep', 7);
  check(c.inv[0] === null && c.inv[7] === null && c.stash.some((x) => x?.b === 'parcel'), 'a hotbar stack or a parcel can still be put away with a click');

  // The hotbar rule itself: consumables only, in slot order, three at most.
  const mix = [gear(1), berry(2), { b: 'parcel', r: 0 }, { b: 'torch', r: 0, q: 2 }, null, { b: 'returnScroll', r: 0, q: 1 }, berry(5)];
  check(HOTBAR_CONSUMABLES === 3 && hotbarSlots(mix).join() === '1,3,5' && hotbarSlots([]).length === 0 && hotbarSlots(null).length === 0,
    'hotbarSlots: the first three consumables (berry, torch, scroll), skipping gear, parcels and holes');

  // a Hollow that fills part way through
  const { p: q, sock: qs } = await mk('Overfull');
  const d = q.char;
  for (let i = 0; i < 20; i++) d.stash[i] = i < 18 ? gear(1000 + i) : null;
  for (let i = 0; i < 20; i++) d.inv[i] = gear(1100 + i);
  standAt(q, 'drey', 'nibbles');
  const all = [...d.inv, ...d.stash].filter(Boolean).length;
  qs.clear();
  game.handleStash(q, 'many', 0, { idx: HC.slotsToEmpty(d.inv, new Set(), hotbarSlots(d.inv)) });
  check(d.stash.every(Boolean) && d.inv.filter(Boolean).length === 18, 'a Hollow with 2 free slots takes 2 and the other 18 stay in the pack');
  check([...d.inv, ...d.stash].filter(Boolean).length === all, '…and nothing was lost');
  check(/stayed in your pack/.test(qs.toasts().join('|')), '…and the toast says so');
  qs.clear();
  game.handleStash(q, 'many', 0, { idx: HC.slotsToEmpty(d.inv, new Set(), hotbarSlots(d.inv)) });
  check(qs.toasts().includes('Your Hollow is full.') && qs.got('bank').length === 0, 'a full Hollow refuses with a toast and no redraw');
}

// ── 2e · the back shelf, the tree calling's ten slots, guests ───────────────────────────
console.log('HOLLOW 2e: the back shelf is withdraw-only; a live treeform grows ten slots; guests play as before');
{
  const { p, sock } = await mk('Shelver');
  const c = p.char;
  c.inv.fill(null);
  c.hollowBack = [gear(1200), berry(5)];
  standAt(p, 'drey', 'nibbles');
  sock.clear(); game.handleInteract(p, doorOf('drey', 'nibbles').id);
  check(sock.last('bank').back.length === 2, 'the back shelf rides the payload');
  game.handleStash(p, 'back', 0);
  check(c.inv.some((it) => it?.s === 1200) && c.hollowBack.length === 1 && c.hollowBack[0].b === 'redBerry', 'Take moves the entry into the pack and the shelf closes the gap');
  game.handleStash(p, 'back', 5);
  check(c.hollowBack.length === 1, 'an index past the shelf is refused');
  game.handleStash(p, 'back', 0);
  check(!('hollowBack' in c) && units(c.inv, 'redBerry') === 5, 'emptying the shelf removes the field entirely');

  // sanitiser: holes compacted, junk dropped, materials swept to the Larder, empty field removed
  const rec = baseRecord('ShelfLoad', new Array(20).fill(null), { hollowBack: [null, gear(1300), { b: 'nope' }, { b: 'fiber', q: 4 }, berry(2)] });
  persistence.sanitizeChar(rec);
  check(rec.hollowBack.length === 2 && rec.hollowBack[0].s === 1300 && rec.hollowBack[1].q === 2 && rec.larder.fiber === 4,
    'LOAD: the back shelf is compacted, an unknown base dropped, a stray material swept into the Larder');
  const rec2 = baseRecord('ShelfEmpty', [], { hollowBack: [null] });
  persistence.sanitizeChar(rec2);
  check(!('hollowBack' in rec2), 'LOAD: an empty shelf is not written back at all');

  const { p: t, sock: ts } = await mk('Treeling');
  t.char.stash[19] = gear(1400);
  t.char.unlocks = ['treeform'];
  standAt(t, 'drey', 'nibbles');
  ts.clear(); game.handleInteract(t, doorOf('drey', 'nibbles').id);
  const tp = ts.last('bank');
  check(t.char.stash.length === 30 && tp.hollowSlots === 30 && tp.stash.length === 30 && tp.treeForm === 1, 'a live treeform grant opens a 30-slot Hollow, flagged treeForm (the button reads Unpack)');
  check(t.char.stash[19]?.s === 1400, '…with the old slots exactly where they were');
  t.char.stash[29] = gear(1402);
  game.handleStash(t, 'wd', 29);
  check(t.char.stash[29] === null && t.char.inv.some((x) => x?.s === 1402), 'slot 29 of the grown Hollow can be withdrawn from (the index bound is the Hollow\u2019s)');
  t.char.stash.fill(gear(1403), 0, 29);
  t.char.stash = t.char.stash.map((x, i) => (x ? { ...x, s: 1403 + i } : x));
  const pk = t.char.inv.findIndex((x) => x?.s === 1402);
  game.handleStash(t, 'dep', pk);
  check(t.char.stash[29]?.s === 1402, '…and a deposit into a Hollow with only slot 29 free lands in slot 29');
  check(HC.emptyLabel(true) === 'Unpack' && HC.emptyLabel(undefined) === 'Empty your cheeks', 'ground squirrels empty their cheeks; tree squirrels unpack');

  // guests: the Hollow works for a session, exactly as the stash did (nothing about it persists)
  const gc = persistence.makeGuestCharacter({ fur: 1 });
  const g = game.makeRuntimePlayer(gc);
  const gs = new FakeSock();
  S.players.set(g.id, g); S.sockets.set(g.id, gs);
  g.char.inv[0] = gear(1500);
  standAt(g, 'drey', 'nibbles');
  game.handleInteract(g, doorOf('drey', 'nibbles').id);
  game.handleStash(g, 'dep', 0);
  check(g.guest && g.char.stash.length === 20 && g.char.stash.some((x) => x?.s === 1500), 'a guest can open the Hollow and put things in it, as with the stash');
  game.handleStash(g, 'wd', g.char.stash.findIndex((x) => x?.s === 1500));
  check(g.char.inv.some((x) => x?.s === 1500), '…and take them back out');
  check(!persistence.getCharacter(g.char.name), '…and a guest still never enters the saved store');
}

// ── 2f · the client leaf: pins, copy ────────────────────────────────────────────────────
console.log('HOLLOW 2f: pins live in browser storage per character and survive a storage that refuses');
{
  const mem = new Map();
  const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  check(HC.savePins(store, 'Hazel', new Set([4, 1])) && JSON.parse(mem.get('sqw.hollowPins.hazel')).join() === '1,4', 'pins save per character (lower-cased name), sorted');
  check([...HC.loadPins(store, 'HAZEL', 20)].sort().join() === '1,4', 'and load back for the same character');
  check(HC.loadPins(store, 'Burr', 20).size === 0, 'another character has its own (empty) pins');
  mem.set('sqw.hollowPins.junk', '[1, "x", -3, 99, 2.5, 3]');
  check([...HC.loadPins(store, 'junk', 20)].join() === '1,3', 'junk in storage is ignored, not trusted');
  HC.savePins(store, 'Hazel', new Set());
  check(!mem.has('sqw.hollowPins.hazel'), 'clearing every pin removes the key');
  const refuses = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  check(HC.loadPins(refuses, 'Hazel', 20).size === 0 && HC.savePins(refuses, 'Hazel', new Set([1])) === false && HC.loadPins(null, 'x', 20).size === 0,
    'a browser that refuses storage just has no pins (no throw)');
  const copy = Object.values(HC.HOLLOW_COPY).join(' | ');
  check(!/[—]/.test(copy), 'no em dash anywhere in the window’s copy');
  const touchCopy = [HC.hollowSubtitle('hoard', true), HC.HOLLOW_COPY.pinHintTouch].join(' ');
  check(/\bTap\b/.test(touchCopy) && !/[Cc]lick/.test(touchCopy), 'the touch copy says tap and hold, never click');
  check(/[Cc]lick/.test(HC.hollowSubtitle('hoard', false)) && HC.hollowSubtitle('larder', true) === HC.HOLLOW_COPY.larderSub, 'the desktop line says click; the Larder tab\u2019s line says what the tab is');
  check(HC.HOLLOW_COPY.cachesTitle === 'Caches come with the tree calling.', 'the Caches tab is an honest empty state');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check(same(HC.hollowMove('dep', 3, { single: false, stack: true }), { t: 'stash', a: 'dep', i: 3 }), 'a plain click on a stack sends the whole-stack move (no `one`)');
  check(same(HC.hollowMove('wd', 7, { single: true, stack: true }), { t: 'stash', a: 'wd', i: 7, one: 1 }), 'shift-click or a long-press on a stack sends one:1');
  check(same(HC.hollowMove('dep', 2, { single: true, stack: false }), { t: 'stash', a: 'dep', i: 2 }), 'gear (or a stack of 1) never carries `one`, whatever the gesture');
  check(/Shift-click takes just one/.test(HC.hollowSubtitle('hoard', false)) && /Hold to take just one/.test(HC.hollowSubtitle('hoard', true)),
    'the window\u2019s hint says it: click moves it, shift-click (or hold, on a phone) takes just one');
  check(HC.slotsToEmpty([berry(1), { b: 'parcel', r: 0 }, gear(3), null], new Set(), [0]).join() === '2', 'slotsToEmpty leaves out the hotbar, parcels, pins and holes');
}

console.log(`\n${passed} passed, ${failed} failed`);
console.log(failed === 0 ? 'HOLLOW PASS' : 'HOLLOW FAIL');
process.exit(failed === 0 ? 0 : 1);
