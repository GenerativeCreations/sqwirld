
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-treecalling-'));

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
const quests = await import('../server/quests.js');
const profs = await import('../server/professions.js');
const { addItem } = await import('../server/loot.js');
const { hollowSlots } = await import('../shared/hollow.js');
const { isTreeSquirrel, deriveLookForm, TREE_FORM } = await import('../server/treeform.js');
const { grantTreeform } = await import('./_treeform.mjs');
const { LOOK_FIELDS } = await import('../public/js/looklink.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  got(type) { return this.msgs.filter((m) => m.t === type); }
  last(type) { const a = this.got(type); return a[a.length - 1]; }
  clear() { this.msgs = []; }
  close() {}
}

async function spawnPlayer(name, setup) {
  const auth = await persistence.authenticate(name, 'treepass99', { fur: 3 });
  if (!auth.ok) throw new Error(`could not create ${name}: ${auth.reason}`);
  if (setup) setup(auth.char);
  const p = game.makeRuntimePlayer(auth.char);
  const sock = new FakeSock();
  S.players.set(p.id, p);
  S.sockets.set(p.id, sock);
  game.joinWorld(p);
  return { p, sock };
}

// Stand beside an NPC or station, on its layer, facing it.
function standAt(p, zoneId, key) {
  if (p.zone !== zoneId) game.placeInZone(p, zoneId);
  const n = S.zones.get(zoneId).npcs.find((x) => x.key === key);
  if (!n) throw new Error(`${zoneId} has no ${key}`);
  p.x = n.x + 1; p.z = n.z; p.elev = n.elev || 0;
  return n;
}

// Open a fresh airborne window, the way a real jump does, without the 450 ms rate limit biting.
function jump(p, charge = 0, dx, dz) {
  p.lastJumpAt = 0; p.stamina = p.maxStamina;
  game.handleJump(p, charge, dx, dz);
}

persistence.load();
buildZones(12345);

// ===========================================================================
console.log('TREE 1: a ground squirrel cannot glide by any message');
// ===========================================================================
{
  const { p, sock } = await spawnPlayer('GroundNut');
  game.placeInZone(p, 'drey');
  const z = S.zones.get('drey');
  p.x = z.spawnWorld.x; p.z = z.spawnWorld.z; p.elev = 0;
  ok(!isTreeSquirrel(p.char) && !p.char.unlocks?.includes('treeform'), 'a brand-new character is a GROUND squirrel (no treeform)');
  const opened = () => sock.got('ev').some((e) => e.k === 'glide' && e.on === 1 && e.id === p.id);

  jump(p);
  game.handleGlide(p, 1, 2);
  ok(!p.gliding && !opened(), 'a TAKEOFF glide after a real jump, inside the airborne window, is refused');

  jump(p, 1, 1, 0);
  game.handleGlide(p, 1, 3);
  ok(!p.gliding, 'a glide off a full CHARGED LEAP is refused');

  // The mid-air re-glide shape: an airborne descent already in progress (a carried ceiling), which
  // skips the takeoff's airborne-window gate. The tree gate stands in front of both branches.
  p.glideAnchorAt = Date.now(); p.glideCeil = 8; p.airborneUntil = Date.now() + 1000;
  game.handleGlide(p, 1, 7);
  ok(!p.gliding, 'the mid-air RE-GLIDE shape (a carried descending ceiling) is refused too');
  p.glideAnchorAt = 0; p.glideCeil = 0;

  // Spam every entry shape a modified client could send, at every altitude it could claim.
  for (const y of [NaN, -1, 0, 1, 4, 9, 999]) { jump(p); game.handleGlide(p, 1, y); game.handleGlide(p, 1, y); }
  ok(!p.gliding && !opened(), 'no claimed altitude and no repetition opens it (entry + "altitude report" shapes, 14 frames)');

  // With the wings refused, the glide's speed cap never opens: a forged far move is clamped by the
  // ordinary walking cap, exactly as for any grounded or jumping squirrel.
  jump(p);
  game.handleGlide(p, 1, 2);
  const x0 = p.x, z0 = p.z;
  game.handleMove(p, [x0 + 40, z0, 0, 1, 0, 0]);
  ok(!p.gliding && Math.hypot(p.x - x0, p.z - z0) < 10, `…and handleMove keeps the non-glide clamp (moved ${Math.hypot(p.x - x0, p.z - z0).toFixed(2)} of a forged 40)`);

  // The control: the same squirrel with the unlock glides, through the same handler.
  grantTreeform(p);
  p.x = x0; p.z = z0; p.elev = 0;
  jump(p);
  game.handleGlide(p, 1, 2);
  ok(p.gliding && opened(), 'the SAME message from a tree squirrel opens the glide (the gate is the unlock and nothing else)');
  game.handleGlide(p, 0);

  // THE ONE ENTRY POINT. A glide opening anywhere else would walk round the gate, so pin that there
  // is exactly one `p.gliding = true` in the whole server, and that the gate precedes it.
  const srcs = fs.readdirSync('server').filter((f) => f.endsWith('.js')).map((f) => [f, fs.readFileSync(path.join('server', f), 'utf8')]);
  const opens = srcs.flatMap(([f, s]) => (s.match(/\.gliding\s*=\s*true/g) || []).map(() => f));
  ok(opens.length === 1 && opens[0] === 'game.js', `exactly one place in server/ opens a glide (found ${JSON.stringify(opens)})`);
  const g = srcs.find(([f]) => f === 'game.js')[1];
  const body = g.slice(g.indexOf('export function handleGlide('), g.indexOf('function tickGlide('));
  const gate = body.indexOf('if (!isTreeSquirrel(p.char)) return;');
  ok(gate > 0 && gate < body.indexOf('p.gliding = true'), '…inside handleGlide, AFTER the treeform gate');
}

// ===========================================================================
console.log('\nTREE 2: the migration grandfathers chapter >= 9, once');
// ===========================================================================
{
  const rec = (chapter, extra = {}) => ({
    name: `M${chapter}`, chapter, questV: 2, depthsV: 1, climbV: 1, tutorialV: 1,
    quests: { active: {}, done: [] }, look: { fur: 3 }, ...extra,
  });
  const vet = persistence.migrateChar(rec(9));
  ok(vet.unlocks.includes('treeform') && vet.treeV === 1 && vet.treeAt > 0, 'chapter 9 (the Moon-Owl done): treeform granted, treeV stamped, treeAt set');
  ok(['treeOwl', 'treeLook', 'treeLeap'].every((id) => vet.quests.done.includes(id)), '…and the three calling beats are marked done, so Old Burr never offers a veteran the lesson');
  const high = persistence.migrateChar(rec(21, { unlocks: ['burrowdash', 'mastery'] }));
  ok(high.unlocks.includes('treeform') && high.unlocks.includes('burrowdash') && high.unlocks.includes('mastery'), 'chapter 21: treeform added, every other unlock kept');
  const low = persistence.migrateChar(rec(8));
  ok(!low.unlocks?.includes('treeform') && low.treeV === 1 && !low.treeAt, 'chapter 8: stays a GROUND squirrel (the owner\'s nerf, stated), and is stamped so this never runs again');
  ok(!low.quests.done.includes('treeLeap'), '…and the calling is still ahead of them');
  const nook = persistence.migrateChar(rec(0, { quests: { active: { tutClimb: { n: 1 } }, done: [] } }));
  ok(nook.quests.active.tutClimb && nook.quests.active.tutClimb.n === 0, 'a tutClimb in flight restarts at 0 under the same id (its goal moved from glide to perch)');

  // ONCE: a stamped record is never touched again, whatever it holds later.
  const at = vet.treeAt;
  vet.unlocks = vet.unlocks.filter((u) => u !== 'treeform');
  persistence.migrateChar(vet);
  ok(!vet.unlocks.includes('treeform') && vet.treeAt === at, 'a record already at treeV 1 is not migrated again (the version marker holds)');
  const again = persistence.migrateChar(rec(12));
  const snap = JSON.stringify(again);
  persistence.migrateChar(again);
  ok(JSON.stringify(again) === snap, 'running the migration twice on the same record changes nothing the second time');

  // THROUGH THE REAL LOGIN, where it actually runs: a stored chapter-9 character from before the
  // calling logs in as a tree squirrel, derived look and all, and glides; the next login is a no-op.
  const made = await persistence.authenticate('OldVeteran', 'treepass99', { fur: 5 });
  ok(made.ok, 'a character is created');
  const c = made.char;
  c.chapter = 9; delete c.treeV; delete c.unlocks; c.quests.done.push('main7');
  // A half-full pack, stored with a ground squirrel's cheek value: the level where the forms differ.
  for (let i = 0; i < Math.floor(c.inv.length / 2); i++) addItem(c, { b: 'redBerry', q: 1, s: 100 + i });
  c.look.cheeks = 4;
  persistence.markDirty(); persistence.saveAll();
  const back = await persistence.authenticate('OldVeteran', 'treepass99');
  ok(back.ok && back.char.unlocks.includes('treeform') && back.char.look.form === TREE_FORM, 'a pre-calling chapter-9 record logs in with treeform and look.form = tree');
  const vp = game.makeRuntimePlayer(back.char);
  const vs = new FakeSock();
  S.players.set(vp.id, vp); S.sockets.set(vp.id, vs);
  game.joinWorld(vp);
  ok(vs.last('welcome')?.stats?.treeForm === 1, 'the welcome says treeForm:1, so the wings work from the first frame');
  ok(vp.char.look.form === TREE_FORM && vp.char.look.cheeks === 0, `…and joins with the lean tree face, not the stored ground cheeks (form ${vp.char.look.form}, cheeks ${vp.char.look.cheeks})`);
  game.placeInZone(vp, 'drey');
  jump(vp);
  game.handleGlide(vp, 1, 2);
  ok(vp.gliding, 'the veteran keeps gliding with no interruption');
  game.handleGlide(vp, 0);
  const firstAt = back.char.treeAt;
  const third = await persistence.authenticate('OldVeteran', 'treepass99');
  ok(third.char.treeAt === firstAt && third.char.unlocks.filter((u) => u === 'treeform').length === 1, 'the next login runs nothing again (same treeAt, one treeform)');
  // And the spine is not held for them: chapter 10 is Old Burr's offer straight away.
  const burr = standAt(vp, 'oakheart', 'oldburr');
  vs.clear();
  game.handleInteract(vp, burr.id);
  ok(vs.last('dialog')?.offer?.id === 'main8', 'Old Burr offers a migrated veteran chapter 10 directly (no calling to sit through)');
}

// ===========================================================================
console.log('\nTREE 3: the tutorial is climb-only');
// ===========================================================================
{
  const beat = quests.TUTORIAL_QUESTS.find((q) => q.id === 'tutClimb');
  ok(beat && beat.goal.kind === 'drill' && beat.goal.sig === 'perch', 'tutClimb keeps its id and its goal is `drill perch`');
  ok(!quests.TUTORIAL_QUESTS.some((q) => q.goal?.sig === 'glide'), 'no tutorial beat asks for a glide any more');
  ok(/Gliding\? Not yet, fluffball\.$/.test(beat.text) && /Gliding\? Not yet, fluffball\.$/.test(beat.textTouch), 'both texts end on the tease: "Gliding? Not yet, fluffball."');
}

// ===========================================================================
console.log('\nTREE 4: Old Burr\'s calling, beats 1-3, and chapter 10 waits for it');
// ===========================================================================
{
  // Before chapter 9 the chain does not exist for you.
  const { p: young } = await spawnPlayer('YoungNut', (c) => { c.chapter = 5; c.tutorialDone = true; c.leftHollow = true; });
  ok(quests.nextChainQuest(young.char, 'oldburr') === null, 'at chapter 5 Old Burr has no calling to offer (afterChapter)');
  standAt(young, 'oakheart', 'oldburr');
  ok(quests.acceptQuest(young, 'treeOwl') === false && !young.char.quests.active.treeOwl, '…and a client that asks for treeOwl by id is refused');

  // A squirrel about to finish the Moon-Owl.
  const { p, sock } = await spawnPlayer('CallingNut', (c) => {
    c.chapter = 8; c.level = 15; c.tutorialDone = true; c.leftHollow = true;
    c.quests.active.main7 = { n: 1 }; // the Moon-Owl, slain
  });
  const burr = standAt(p, 'oakheart', 'oldburr');
  sock.clear();
  ok(game.handleTurnIn(p, 'main7', 'oldburr') === true && p.char.chapter === 9, 'chapter 9 (The Moon-Owl) turns in at Old Burr');
  const dlg = sock.last('dialog');
  ok(dlg?.offer?.id === 'treeOwl', `…and his window reopens on the calling's first beat (offer: ${dlg?.offer?.id})`);
  ok(!/—/.test(dlg?.offer?.text || '') && dlg.offer.text.split(/\s+/).length <= 25, '…in his voice, at most 25 words, no em dash');
  ok(quests.zoneQuestMarkers(p)[burr.id] === 'avail', 'his marker is the gold ! of the calling, not chapter 10');
  sock.clear();
  ok(quests.acceptQuest(p, 'main8') === false && sock.got('toast').some((t) => /something to show you first/.test(t.msg)), 'chapter 10 is REFUSED while the calling waits, with a sentence');
  ok(quests.acceptQuest(p, 'treeOwl') === true, 'treeOwl accepted at Old Burr');
  const lifetimeXp = (c) => { let t = c.xp; for (let l = 1; l < c.level; l++) t += game.nextXp(l); return t; };
  const xpAt = [lifetimeXp(p.char)];

  // Beat 1: empty your cheeks at Nibbles.
  const nib = standAt(p, 'drey', 'nibbles');
  ok(quests.zoneQuestMarkers(p)[nib.id] === 'ready', 'Nibbles wears the gold ? while treeOwl is in hand (`at: nibbles`)');
  p.char.inv[0] = null;
  addItem(p.char, { b: 'redBerry', q: 3, s: 1 });
  const slot = p.char.inv.findIndex((it) => it && it.b === 'redBerry');
  game.handleStash(p, 'wd', 0); // a withdraw is not the lesson
  ok(!!p.char.quests.active.treeOwl, 'a withdraw does not complete beat 1');
  game.handleStash(p, 'dep', slot);
  ok(p.char.quests.done.includes('treeOwl') && !!p.char.quests.active.treeLook, 'a deposit at Nibbles completes beat 1 and accepts beat 2 on the spot');
  xpAt.push(lifetimeXp(p.char));

  // Beat 1's other half, on a second squirrel: opening the Hollow with an empty pack.
  const { p: p2 } = await spawnPlayer('EmptyCheeks', (c) => { c.chapter = 9; c.tutorialDone = true; c.leftHollow = true; });
  standAt(p2, 'oakheart', 'oldburr');
  quests.acceptQuest(p2, 'treeOwl');
  const nib2 = standAt(p2, 'drey', 'nibbles');
  p2.char.inv = p2.char.inv.map(() => null);
  game.handleInteract(p2, nib2.id);
  ok(p2.char.quests.done.includes('treeOwl'), 'opening the Hollow with an EMPTY pack completes beat 1 too');

  // Beat 2: the Almanac on the Lookout Oak's porch.
  const almanac = standAt(p, 'drey', 'lookout');
  ok((almanac.elev || 0) >= 9, `the Drey Almanac stands on the porch at ${almanac.elev} u`);
  ok(quests.zoneQuestMarkers(p)[almanac.id] === 'ready', 'the Almanac wears the gold ? while treeLook is in hand');
  game.handleInteract(p, almanac.id);
  ok(p.char.quests.done.includes('treeLook') && !!p.char.quests.active.treeLeap, 'reading the Almanac completes beat 2 and accepts beat 3');
  xpAt.push(lifetimeXp(p.char));

  // Beat 3's fence: a jump from low ground, or outside the Drey, is not the leap.
  const porch = { x: p.x, z: p.z };
  p.elev = 6; jump(p);
  ok(!!p.char.quests.active.treeLeap, 'a jump from 6 u does not count (the porch is 9)');
  game.placeInZone(p, 'meadow'); p.elev = 12; jump(p);
  ok(!!p.char.quests.active.treeLeap, 'a jump from 12 u outside the Drey does not count');

  // THE TRANSFORMATION. One jump off the porch, and everything lands in the same tick.
  game.placeInZone(p, 'drey'); p.x = porch.x; p.z = porch.z; p.elev = 9;
  ok(!isTreeSquirrel(p.char), 'on the porch, still a ground squirrel');
  sock.clear();
  for (const o of S.players.values()) { const s = S.sockets.get(o.id); if (s && s !== sock && o.zone === 'drey') s.clear(); }
  jump(p);
  ok(p.char.quests.done.includes('treeLeap') && isTreeSquirrel(p.char), 'the leap off the porch completes beat 3 and grants treeform IN THE SAME CALL');
  xpAt.push(lifetimeXp(p.char));
  const paid = xpAt.slice(1).map((x, i) => x - xpAt[i]);
  ok(paid.join('/') === '300/300/600', `the three beats pay 300/300/600 XP, as written (paid ${paid.join('/')})`);
  const statsAt = sock.msgs.findIndex((m) => m.t === 'stats' && m.treeForm === 1);
  ok(statsAt !== -1, '…and the stats frame carrying treeForm:1 has already gone out (the client can open its wings in this arc)');
  game.handleGlide(p, 1, 10);
  ok(p.gliding, 'THE FIRST GLIDE OPENS IN THAT SAME JUMP: the server accepts it because the unlock landed first');
  const look = sock.got('ev').find((e) => e.k === 'look' && e.id === p.id);
  ok(look?.look?.form === TREE_FORM, 'the zone is sent the new look with form:tree, so every client redraws a tree squirrel');
  ok(sock.got('ev').some((e) => e.k === 'bell' && e.tree === 1), 'the Founding Bell tolls with tree:1');
  ok(!S.bellBuff || S.bellBuff.until < Date.now(), '…and rouses NO town buff');
  ok(sock.got('toast').some((t) => /Old Burr has your next chapter/.test(t.msg)), 'the pointer sends the new tree squirrel back to Old Burr');
  ok(p.char.treeAt > 0 && hollowSlots(p.char) === 30, 'treeAt is stamped and the Hollow is 30 slots now');
  game.handleGlide(p, 0);

  // Chapter 10 is free now.
  const b2 = standAt(p, 'oakheart', 'oldburr');
  sock.clear();
  game.handleInteract(p, b2.id);
  ok(sock.last('dialog')?.offer?.id === 'main8', 'with the calling done, Old Burr offers chapter 10');
  ok(quests.acceptQuest(p, 'main8') === true, '…and it accepts');

  // A slow round trip fails safe: the stats frame can arrive after the airborne window closed. The
  // unlock is already granted, so nothing is lost; the NEXT jump glides.
  const { p: p3 } = await spawnPlayer('SlowNut', (c) => { c.chapter = 9; c.tutorialDone = true; c.leftHollow = true; c.quests.done.push('treeOwl', 'treeLook'); c.quests.active.treeLeap = { n: 0 }; });
  const al3 = standAt(p3, 'drey', 'lookout');
  jump(p3);
  p3.airborneUntil = Date.now() - 1; // the window closed before the client could ask
  game.handleGlide(p3, 1, 10);
  ok(!p3.gliding && isTreeSquirrel(p3.char), 'a late glide request misses the window and simply falls, already a tree squirrel');
  game.handleFell(p3, 9, 0);
  p3.x = al3.x + 1; p3.z = al3.z; p3.elev = 9;
  jump(p3);
  game.handleGlide(p3, 1, 10);
  ok(p3.gliding, '…and the next jump glides');
}

// ===========================================================================
console.log('\nTREE 5: look.form is set only from the unlock');
// ===========================================================================
{
  ok(persistence.sanitizeLook({ fur: 2, form: TREE_FORM }).form === undefined, 'sanitizeLook drops a `form` (it is not a customiser field)');
  const forged = persistence.sanitizeChar({ name: 'Forger', look: { fur: 1, form: TREE_FORM }, unlocks: [] });
  ok(forged.look.form === undefined, 'a stored look claiming form:tree WITHOUT the unlock loads as a ground squirrel');
  const real = persistence.sanitizeChar({ name: 'Real', look: { fur: 1 }, unlocks: ['treeform'] });
  ok(real.look.form === TREE_FORM, 'a record WITH the unlock loads with form:tree, derived');

  // The mirror: a client posting form:tree cannot become one; a tree squirrel restyling keeps it.
  const { p: g, sock: gs } = await spawnPlayer('MirrorGround');
  const { p: t, sock: ts } = await spawnPlayer('MirrorTree');
  grantTreeform(t);
  for (const who of [g, t]) { standAt(who, 'drey', 'mirror'); who.char.acorns = 500; }
  // A half-full pack: a middle cargo level, where the two forms' cheek values differ (ground 2..8, tree 0).
  for (const who of [g, t]) for (let i = 0; i < Math.floor(who.char.inv.length / 2); i++) addItem(who.char, { b: 'redBerry', q: 1, s: 1 + i });
  game.handleSetLook(g, { fur: 4, form: TREE_FORM });
  game.handleSetLook(t, { fur: 4 });
  ok(g.char.look.form === undefined && !gs.got('ev').some((e) => e.k === 'look' && e.id === g.id && e.look?.form), 'a ground squirrel posting form:tree through the mirror stays a ground squirrel');
  ok(t.char.look.form === TREE_FORM && ts.got('ev').some((e) => e.k === 'look' && e.id === t.id && e.look?.form === TREE_FORM), 'a tree squirrel restyling at the mirror keeps form:tree');
  ok(g.char.look.cheeks > 0 && g.char.look.cheeks < 10, `a half-full ground squirrel leaves the mirror with pouch cheeks (got ${g.char.look.cheeks})`);
  ok(t.char.look.cheeks === 0, `a half-full tree squirrel leaves the mirror with the lean face, cheeks 0 (got ${t.char.look.cheeks})`);

  // deriveLookForm is idempotent and is the only writer of the field in the server.
  const c = { look: { fur: 1 }, unlocks: ['treeform'] };
  ok(deriveLookForm(c) === true && deriveLookForm(c) === false && c.look.form === TREE_FORM, 'deriveLookForm writes once and then reports no change');
  const writers = fs.readdirSync('server').filter((f) => f.endsWith('.js'))
    .filter((f) => /\.form\s*=[^=]/.test(fs.readFileSync(path.join('server', f), 'utf8')));
  ok(writers.length === 1 && writers[0] === 'treeform.js', `server/treeform.js is the only file that assigns a .form (found ${JSON.stringify(writers)})`);
  ok(!LOOK_FIELDS.includes('form'), 'the look share link (looklink.js) never carries form');
}

// ===========================================================================
console.log('\nTREE 6: copy that follows the form');
// ===========================================================================
{
  const pouch = profs.RECIPES.nutsmith.find((r) => r.id === 'cheekpouch');
  ok(profs.recipeName(pouch, { unlocks: [] }) === pouch.name && /^Cheek Pouch/.test(pouch.name), 'a ground squirrel crafts a Cheek Pouch');
  ok(profs.recipeName(pouch, { unlocks: ['treeform'] }) === 'Pack Pouch (+4 bag slots)', 'a tree squirrel crafts the same recipe as a Pack Pouch');
  const other = profs.RECIPES.nutsmith.find((r) => r.id === 'twig');
  ok(profs.recipeName(other, { unlocks: ['treeform'] }) === other.name, 'no other recipe changes its name');
  // Found by the live run (scripts/tree-calling-shots.mjs): net.js redraws the HUD with a PARTIAL
  // `updateStatsUI({})` when a snapshot moves the HP, and reading `treeForm` off that as "absent =
  // false" folded a new tree squirrel's wings after its first landing. Only a full frame decides.
  const hud = fs.readFileSync('public/js/hud.js', 'utf8');
  ok(/if \(s\.level !== undefined\) \{\s*store\.me\.treeForm = !!s\.treeForm;/.test(hud), 'hud.js reads treeForm only off a FULL stats frame, never off a partial HP redraw');
  const html = fs.readFileSync('public/index.html', 'utf8');
  ok(/<span class="ch-tree" hidden>⤴️ hold in the air to glide<br \/><\/span>/.test(html), 'the touch card\'s glide line ships hidden, shown by hud.js only for a tree squirrel');
}

fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
console.log(failed ? `\nTREE CALLING FAIL (${failed})` : '\nTREE CALLING PASS');
process.exit(failed ? 1 : 0);
