import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';

// The client modules import '/shared/...' by absolute URL and three.js by bare name; the same hook
// test/stallhint.mjs uses resolves both for Node.
register('./_threehook.mjs', import.meta.url);
// A document with no body: coach.js's renderer stays off (hasDom is false) and its machine runs.
if (typeof globalThis.document === 'undefined') globalThis.document = { body: null, hidden: false, addEventListener() {}, getElementById() { return null; } };
if (typeof globalThis.localStorage === 'undefined') { const m = new Map(); globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-first-'));
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const quests = await import('../server/quests.js');
const game = await import('../server/game.js');
const { BASES } = await import('../shared/items.js');
const coach = await import('../public/js/coach.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  got(type) { return this.msgs.filter((m) => m.t === type); }
  close() {}
}
let seq = 0;
const uniq = (stem) => `${stem}${(seq++).toString(36)}`;
function enter(char, flags = {}) {
  const p = game.makeRuntimePlayer(char);
  Object.assign(p, flags);
  S.players.set(p.id, p);
  const sock = new FakeSock();
  S.sockets.set(p.id, sock);
  game.joinWorld(p);
  return { p, sock };
}
async function account(stem) {
  const auth = await persistence.authenticate(uniq(stem), 'hunter2hunter2', { fur: 3 });
  if (!auth.ok) throw new Error(auth.reason);
  return auth.char;
}
const GEAR_SLOTS = ['weapon', 'head', 'body', 'charm'];
const slotOf = (it) => BASES[it.b]?.slot;
const isGear = (it) => !!it && GEAR_SLOTS.includes(slotOf(it));

buildZones(12345);

// ---------------------------------------------------------------------------
console.log('\n1. The last quest goes out of the nook with the sqwirl, and nothing in the Drey says "Find Burrnip"');
{
  const carrying = { active: [{ id: 'tutBoard', n: 0, need: 1 }] };
  coach.syncQuests({ active: [{ id: 'tutStash', n: 0, need: 1 }] });
  coach.syncQuests(carrying);
  ok(coach.state_.card()?.id === 'board-door', 'the loot tucked away, the card sends you through the portal');
  coach.note('left');
  ok(coach.leaveNook(carrying) === false && coach.state_.card()?.id === 'board-find', 'out of the nook, it points at the job board');
  coach.note('board');
  ok(coach.state_.card()?.id === 'board-take', 'the board open, it says to take a job');
  coach.syncQuests({ active: [{ id: 'side1', n: 0, need: 3 }, { id: 'seekElder', n: 0, need: 1 }] });
  ok(coach.state_.card() == null, 'and with a job taken the coach has nothing left to say');
  ok(!JSON.stringify(coach.COACH.tutBoard).includes('Find Burrnip'), 'no card out there sends you back to Burrnip');
  // The one post-beat card left is his first Accept; leaving still drops a held one, never a live beat.
  const held = coach.COACH.tutLook.length - 1;
  ok(coach.COACH.tutLook[held].postBeat === true, '(precondition) the Accept card is held past its beat');
  coach.syncQuests({ active: [{ id: 'tutLook', n: 0, need: 1 }] });
  coach.state_.resume(held);
  coach.syncQuests({ active: [{ id: 'tutLook', n: 1, need: 1 }] });
  coach.state_.resume(held);
  coach.syncQuests({ active: [] });
  ok(coach.leaveNook({ active: [{ id: 'tutStash', n: 0, need: 1 }] }) === false && coach.state_.card()?.postBeat === true, 'a tutorial beat still in flight is never cut short');
  ok(coach.leaveNook({ active: [] }) === true && coach.state_.card() == null, 'leaving the nook drops a held card');
  const main = read('public/js/main.js');
  const at = main.indexOf("coach.leaveNook()");
  ok(at !== -1 && at < main.indexOf("coach.field('dreyarrive')"),
    'loadZone calls it BEFORE the Drey arrival card, which a live beat card would otherwise suppress');
}

// ---------------------------------------------------------------------------
console.log('\n2. Sprig\'s relayed guard drill no longer claims the player skipped the lesson');
{
  const d = quests.questDef('drillGuard');
  for (const k of ['textRelay', 'textRelayTouch']) {
    ok(/Burrnip sent word/.test(d[k]), `${k} is still a relay in Sprig's voice`);
    ok(!/left before/i.test(d[k]), `${k} does not say "you left before the guard lesson": every graduate did that lesson`);
    ok(!/once more|again/i.test(d[k]), `${k} does not claim the player HAS had it either: a sqwirl who skipped the tutorial has not`);
  }
}

// ---------------------------------------------------------------------------
console.log('\n3. The nook\'s chest dresses a new sqwirl and still leaves a spare for the stash lesson');
{
  const char = await account('Chesty');
  const { p } = enter(char);
  ok(p.zone === 'firsthollow', '(precondition) a new sqwirl wakes in the nook');
  const zone = S.zones.get('firsthollow');
  const chest = zone.chests[0];
  // BEFORE the equip lesson the chest is an ordinary chest: it must not do tutWear for the player.
  let earlyDressed = false;
  for (let i = 0; i < 30; i++) {
    p.char.equip = { weapon: null, head: null, body: null, charm: null };
    p.char.inv.fill(null);
    chest.active = true;
    p.x = chest.x; p.z = chest.z; p.elev = chest.elev || 0;
    game.openChest(p, chest.id);
    if (GEAR_SLOTS.some((s) => p.char.equip[s])) earlyDressed = true;
  }
  ok(!earlyDressed, 'before the equip lesson (tutWear) the nook chest puts nothing on: it does not do that lesson for the player');
  p.char.quests.done.push('tutWear');
  let wornEvery = true, spareEvery = true, strandedNever = true, rounds = 0;
  for (let i = 0; i < 60; i++) {
    p.char.equip = { weapon: { b: 'twigSword', r: 0, s: 7 }, head: null, body: null, charm: null };
    p.char.inv.fill(null);
    chest.active = true;
    p.x = chest.x; p.z = chest.z; p.elev = chest.elev || 0;
    game.openChest(p, chest.id);
    rounds++;
    const pack = p.char.inv.filter(Boolean);
    // nothing wearable for an EMPTY slot may be left in the pack (it would be banked next beat)
    if (pack.some((it) => isGear(it) && !p.char.equip[slotOf(it)])) strandedNever = false;
    if (!pack.some(isGear)) spareEvery = false;
    if (!p.char.equip.weapon) wornEvery = false;
  }
  ok(rounds === 60 && strandedNever, 'after it, over 60 opens, no piece for an empty slot is ever left unworn in the pack');
  ok(spareEvery, 'and the pack always holds one spare piece, so "Empty your cheeks" has something to tuck');
  ok(wornEvery, 'what the sqwirl already wore is never taken off');

  // Outside the nook a chest is a chest: nothing is put on for you.
  game.placeInZone(p, 'meadow');
  const mz = S.zones.get('meadow');
  let autoWorn = false;
  for (let i = 0; i < 40; i++) {
    p.char.equip = { weapon: { b: 'twigSword', r: 0, s: 7 }, head: null, body: null, charm: null };
    p.char.inv.fill(null);
    const c = mz.chests[0];
    c.active = true; p.x = c.x; p.z = c.z; p.elev = c.elev || 0;
    game.openChest(p, c.id);
    if (p.char.equip.head || p.char.equip.body || p.char.equip.charm) autoWorn = true;
  }
  ok(!autoWorn, 'a chest outside the nook never equips anything by itself');
}

// ---------------------------------------------------------------------------
console.log('\n4. Skip the tutorial: a new sqwirl who asks for it starts in the Drey, equipped');
{
  const tutIds = quests.TUTORIAL_QUESTS.map((q) => q.id);
  // the control: no flag, the nook
  const { p: Plain } = enter(await account('Plain'));
  ok(Plain.zone === 'firsthollow' && !Plain.char.tutorialDone && Plain.char.quests.active.tutMove,
    'without the option a new sqwirl still wakes in the nook on beat one');

  const { p: Skip, sock } = enter(await account('Skipper'), { skipTutorial: true });
  ok(Skip.zone === 'drey', 'with it, the same join lands in the Great Drey');
  ok(Skip.char.tutorialDone === true && Skip.char.leftHollow === true, 'the two latches a graduate carries are set');
  ok(tutIds.every((id) => Skip.char.quests.done.includes(id)) && !tutIds.some((id) => Skip.char.quests.active[id]),
    `all ${tutIds.length} tutorial beats are done and none is active`);
  ok(Skip.char.profs.picked.includes('forage'), 'Foraging, which the first beat grants, is granted');
  ok(Skip.char.equip.weapon && BASES[Skip.char.equip.weapon.b]?.slot === 'weapon', 'a starter weapon is in the paw');
  ok(Skip.char.inv.some((it) => it && it.b === 'redBerry'), 'and a few berries are in the pack');
  const wantXp = quests.TUTORIAL_QUESTS.reduce((n, q) => n + (q.rewards?.xp || 0), 0);
  const wantAcorns = quests.TUTORIAL_QUESTS.reduce((n, q) => n + (q.rewards?.acorns || 0), 0);
  let lv = 1, xp = wantXp; while (xp >= game.nextXp(lv)) { xp -= game.nextXp(lv); lv++; }
  ok(Skip.char.level === lv && Skip.char.xp === xp, `the chain's own xp (${wantXp}) is paid on the real curve: level ${lv}`);
  ok(Skip.char.acorns >= wantAcorns, `and at least the chain's own acorns (${wantAcorns})`);
  ok(Skip.hp === Skip.maxHp && Skip.maxHp > 60, 'health is full at the new level');
  ok(Skip.char.chapter === 0 && quests.acceptQuest(Skip, 'meadow1') === true, 'chapter 1 is the next thing the story offers');
  ok(sock.got('welcome').length === 1, 'exactly one welcome was sent');
  ok(!Skip.skipTutorial, 'the request is spent');

  // a guest may ask too
  const g = persistence.makeGuestCharacter({ fur: 2 }, new Set());
  const { p: Guest } = enter(g, { skipTutorial: true });
  ok(Guest.zone === 'drey' && Guest.char.guest === true && Guest.char.tutorialDone === true, 'a guest who asks also starts in the Drey');

  // nobody else can
  const old = await account('Veteran');
  old.level = 5; old.quests.done.push('tutMove');
  const { p: Vet } = enter(old, { skipTutorial: true });
  ok(Vet.zone === 'firsthollow' && !Vet.char.tutorialDone, 'the flag does nothing for a sqwirl that has already played');

  // the wire: opt-in only, new characters only
  const index = read('server/index.js');
  ok(/auth\.created && wantsSkipTutorial\(msg\)/.test(index), 'index.js honours it for a real account only when that join CREATED the account');
  ok(/wantsSkipTutorial\(msg\)\) p\.skipTutorial = true/.test(index.replace(/\s+/g, ' ')), 'and sets it on the runtime player, never on the saved record');
  const net = read('public/js/net.js');
  ok(/if \(skipTutorial\) cred\.skipTut = 1;\s+ws\.onopen = [^\n]*withWorldPass\(\{ t: 'join', \.\.\.cred, look: c\.look \}\)/.test(net),
    'the client adds the field to the credentials that ride the one wrapped join literal, and only when the box is ticked');
  ok(/let skipTutorial = false;/.test(net), 'and it is off until the title screen says otherwise');
  const html = read('public/index.html');
  ok(/<input id="skip-tut" type="checkbox"/.test(html), 'the create screen has the checkbox');
  ok(!/id="skip-tut"[^>]*checked/.test(html), 'and it is off by default');
}

// ---------------------------------------------------------------------------
console.log('\n5. Tooltips say what a thing sells for, and appear where the pointer is');
{
  const ui = read('public/js/ui.js');
  ok(!ui.includes('Worth ~$' + '{'),'the tooltip no longer prints the full "Worth" value beside a sell button that pays a quarter of it');
  ok(ui.includes('const sells = item.larder ? larderSellPrice(item) : sellPrice(item);') && ui.includes('Sells for $' + '{sells} 🌰'),
    'it prints the sell price, from the same function the Sell buttons use');
  // The Larder sells per unit (each unit rounded, floor 1); the pack sells the stack rounded once.
  ok(ui.includes('const larderSellPrice = (item) => Math.max(1, Math.round(itemPrice({ b: item.b, q: 1 }) * 0.25)) * (item.q || 1);'),
    'a Larder stack is priced with the Larder\'s own per-unit formula (game.js handleSellLarder), not the pack\'s');
  ok((ui.match(/larder: true/g) || []).length >= 2,
    'and both Larder tooltips ask for it, so ten Nutshell Scrap read 10, the same as the Sell button beside them');
  ok(/elm\.addEventListener\('mouseenter', \(\) => \{ const it = getItem\(\); if \(it\) \{ showTip\(it, extraTip\); placeTipFor\(elm\); \} \}\);/.test(ui),
    'a tooltip is placed the moment it is shown, so it never sits in the top-left corner waiting for the mouse to move');
}

// ---------------------------------------------------------------------------
console.log('\n6. The shop\'s footer bar does not cover the keeper\'s line under it');
{
  const html = read('public/index.html');
  ok(/\.shop-body:not\(:last-child\) \.shop-pick \{ margin-bottom: 0; \}/.test(html),
    'when anything follows the shop body, the bar gives up the negative margin that pulled it over that content');
}

// ---------------------------------------------------------------------------
console.log('\n7. The mouse wheel scrolls the title screen even with the pointer on the sqwirl preview');
{
  const title = read('public/js/title.js');
  const stage = read('public/js/lookstage.js');
  ok(/wheelZoom: \(\) => titleScreen\.scrollHeight - titleScreen\.clientHeight <= 4/.test(title) && /addEventListener\('wheel', \(e\) => \{\s*if \(!wheelZoom\(\)\) return;/.test(stage),
    'the preview only takes the wheel for zoom when the title screen has nowhere to scroll');
}

console.log(failed ? `\nFIRSTSESSION FAIL (${failed})` : '\nfirstsession: all checks passed');
process.exit(failed ? 1 : 0);
