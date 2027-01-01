
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { register } from 'node:module';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'forage-test-'));
register('./_threehook.mjs', import.meta.url);

const THREE = await import('three');
const actors = await import('../public/js/actors.js');
const props = await import('../public/js/props.js');
const coach = await import('../public/js/coach.js');
const dungeon = await import('../shared/dungeon.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// ===========================================================================
// 1 · RIPE AND BARE
// ===========================================================================
console.log('FORAGE 1 — a ripe bush carries a handful of berries and stands still; a picked one stands bare');
{
  const { createNodeMesh, poseBush, BUSH_GROW_MS, BUSH_PLUCK_MS, BUSH_RUSTLE_MS, BUSH_BERRIES_MIN, BUSH_BERRIES_MAX, bushHandful, bushBerrySpots } = actors;
  const counts = [];
  for (let id = 1; id <= 40; id++) counts.push(bushHandful(bushBerrySpots(), id).length);
  ok(Math.min(...counts) >= BUSH_BERRIES_MIN && Math.max(...counts) <= BUSH_BERRIES_MAX && BUSH_BERRIES_MAX <= 12,
    `a ripe bush carries ${Math.min(...counts)} to ${Math.max(...counts)} berries, a handful (it was a coat of 30 to 79)`);
  ok(new Set(counts).size >= 4, `…varied bush to bush (${[...new Set(counts)].sort((a, b) => a - b).join(', ')})`);
  ok(JSON.stringify(bushHandful(bushBerrySpots(), 7)) === JSON.stringify(bushHandful(bushBerrySpots(), 7)), '…and the same bush draws the same berries every time, for every player (seeded by the node)');
  const g = createNodeMesh('berrybush');
  const f = g.userData.forage;
  ok(!!f && !!f.berries && !!f.body && f.berries !== f.body, 'the berries are their own mesh, apart from the leaves, so they can come and go on their own');
  ok(g.children.includes(f.berries) && g.children.includes(f.body), '…and both hang off the node, so its position and layer still reach them');

  const ripe = { ripe: true, since: -1e9, phase: 0, grew: false };
  poseBush(g, ripe, 1000);
  ok(f.berries.visible && f.berries.scale.x > 0.9, 'ripe: the berries show at full size');
  ok(f.rings[0].material.opacity === f.ringOpacity[0] && f.rings[1].material.opacity === f.ringOpacity[1], 'ripe: both harvest rings at full strength');
  const sizes = []; for (let t = 0; t < 3000; t += 50) { poseBush(g, ripe, t); sizes.push(f.berries.scale.x); }
  ok(Math.max(...sizes) === 1 && Math.min(...sizes) === 1, 'ripe: it stands still (no breathing, no pulse)');

  const picked = { ripe: false, since: 10000, phase: 0, grew: false };
  poseBush(g, picked, 10000 + BUSH_PLUCK_MS / 2);
  ok(f.berries.visible && f.berries.scale.x < 0.6 && f.berries.scale.x > 0.4, 'just picked: the berries shrink away rather than blink out');
  poseBush(g, picked, 10000 + BUSH_RUSTLE_MS / 4);
  ok(Math.abs(f.body.scale.y - 1) > 0.05, '…and the leaves rustle');
  poseBush(g, picked, 10000 + 5000);
  ok(!f.berries.visible, 'picked: no berries');
  ok(g.visible !== false && f.body.scale.y === 1, '…but the bush STANDS, still, where it grew: the patch can be found again');
  ok(f.rings[0].material.opacity < f.ringOpacity[0] && f.rings[1].material.opacity === 0, '…its leaf ring dimmed and its berry ring out: plainly empty');

  const regrown = { ripe: true, since: 20000, phase: 0, grew: true };
  poseBush(g, regrown, 20000);
  ok(f.berries.scale.x < 0.05, 'regrown: the berries start from nothing…');
  let peak = 0; for (let t = 0; t <= BUSH_GROW_MS; t += 10) { poseBush(g, regrown, 20000 + t); peak = Math.max(peak, f.berries.scale.x); }
  ok(peak > 1.02 && peak < 1.2, `…swell in with a small overshoot (peak ${peak.toFixed(2)})…`);
  poseBush(g, regrown, 20000 + BUSH_GROW_MS + 1);
  ok(Math.abs(f.berries.scale.x - 1) < 0.04, '…and settle at full size');

  // Every berry is on the OUTSIDE of the bush, above the dirt: none buried in a neighbouring ball.
  const spots = actors.bushBerrySpots();
  ok(spots.every((s) => s.p[1] >= 0.14), 'no berry sits in the dirt');
  const other = createNodeMesh('mushroom');
  ok(!other.userData.forage, 'a toadstool ring or a sap node keeps the old rule (no berry state of its own)');
}

// ===========================================================================
// 2 · THE DECOR BUSH IS THE BUSH
// ===========================================================================
console.log('\nFORAGE 2 — a node standing in a decor bush wears its berries on that bush');
{
  const seed = 810502026;
  const d = dungeon.generateFirstHollow(seed);
  const forage = d.pois.forage || [];
  ok(forage.length === 3, `the nook pins three berry nodes (${forage.length})`);
  for (const t of forage) {
    const prop = (d.props || []).find((p) => p.kind === 'bush' && p.tx === t.tx && p.ty === t.ty);
    ok(!!prop, `a decor bush stands on the pinned node at (${t.tx},${t.ty}), so the node must wear it, not hide in it`);
    if (!prop) continue;
    const centre = dungeon.tileToWorld(t.tx, t.ty);
    // The node can sit off the tile centre; put it there to exercise the offset as well.
    const nx = centre.x + 0.3, nz = centre.z - 0.2;
    const host = actors.bushHostFrom(prop, nx, nz, centre);
    // buildProp's OWN bush, placed as world.js places it, read back sphere by sphere.
    const obj = props.buildProp(prop);
    obj.position.set(centre.x, 0, centre.z);
    obj.updateMatrixWorld(true);
    const balls = [];
    obj.traverse((m) => {
      if (!m.isMesh || !m.geometry || m.geometry.type !== 'SphereGeometry') return;
      const w = new THREE.Vector3(); m.getWorldPosition(w);
      const sc = new THREE.Vector3(); m.getWorldScale(sc);
      balls.push({ x: w.x - nx, y: w.y, z: w.z - nz, r: m.geometry.parameters.radius * sc.x });
    });
    const err = Math.max(...host.balls.map((h, i) => Math.hypot(h.c[0] - balls[i].x, h.c[1] - balls[i].y, h.c[2] - balls[i].z) + Math.abs(h.r - balls[i].r)));
    ok(balls.length === host.balls.length && err < 1e-6, `…and the berries' host is exactly buildProp's bush (${balls.length} balls, error ${err.toExponential(1)})`);
    const g = actors.createNodeMesh('berrybush', host);
    const f = g.userData.forage;
    ok(!f.body, '…with no leaves of its own inside it');
    const n = f.berries.geometry.attributes.position.count;
    const one = actors.createNodeMesh('berrybush', host, 3).userData.forage.berries.geometry.attributes.position.count;
    ok(one > 0 && n > 0, '…its berries on its outside, a handful of them (the count is the seeded handful above)');
    const ext = Math.max(...host.balls.map((b) => Math.hypot(b.c[0], b.c[2]) + b.r));
    ok(f.rings[0].geometry.parameters.innerRadius > ext - 0.05, '…its harvest ring drawn round the big bush, not under it');
  }
}

// ===========================================================================
// 3 · THE PROMPT
// ===========================================================================
console.log('\nFORAGE 3 — passing a ripe bush prompts F Forage (✋ Forage on touch)');
{
  const main = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const ent = fs.readFileSync(new URL('../public/js/entities.js', import.meta.url), 'utf8');
  const net = fs.readFileSync(new URL('../public/js/net.js', import.meta.url), 'utf8');
  ok(/kind: 'node', id: n\.data\.id, label: 'Forage'/.test(main), 'the interact prompt over a forage node reads Forage (the hint writes "F: " or "✋ " before it)');
  ok(/for \(const n of store\.nodes\.values\(\)\) \{\s*if \(!n\.data\.active/.test(main), '…and only a RIPE node is offered: a picked bush never prompts');
  ok(/entities\.setNodeActive\(n, ev\.active\)/.test(net) && !/n\.mesh\.visible = ev\.active/.test(net), "the `node` event goes through setNodeActive: a picked berry bush keeps its leaves");
  ok(/createNodeMesh\(n\.type, bushHost\(n\), n\.id\)/.test(ent), 'spawnNode hands a berry node its decor host');
}

// ===========================================================================
// 4 · THE WALK-OVER ASIDE
// ===========================================================================
console.log('\nFORAGE 4 — the walk-over lesson comes when there is something to walk over, after the first mouse');
{
  const { asideWants, ASIDE, ASIDE_SHOW_U, ASIDE_HIDE_U } = coach;
  const acorn = (d) => ({ kind: 'acorn', id: 7, x: 0, z: 0, d });
  const base = { beat: 'tutHunt', n: 1, latched: false, windowOpen: false, fighting: false, thing: acorn(3), showing: false };
  ok(asideWants(base)?.kind === 'acorn', 'first mouse bonked, an acorn three units off: the aside shows');
  ok(asideWants({ ...base, n: 0 }) === null, 'before the first mouse: never (the owner: "after you bonk the first mouse")');
  ok(asideWants({ ...base, beat: 'tutDummy' }) === null && asideWants({ ...base, beat: 'tutLook' }) === null, '…nor on any beat before the mice');
  ok(asideWants({ ...base, beat: 'tutForage', n: 0 }) !== null && asideWants({ ...base, beat: 'tutTrade', n: null }) !== null, 'on every later beat, including a held post-beat card');
  ok(asideWants({ ...base, beat: null }) === null, 'and never outside the chain');
  ok(asideWants({ ...base, thing: null }) === null, 'nothing on the ground in reach: nothing to say (the old card asked for it anyway)');
  ok(asideWants({ ...base, thing: acorn(ASIDE_SHOW_U + 0.5) }) === null, `an acorn past ${ASIDE_SHOW_U} u does not raise it`);
  ok(asideWants({ ...base, showing: true, thing: acorn(ASIDE_SHOW_U + 2) }) !== null && asideWants({ ...base, showing: true, thing: acorn(ASIDE_HIDE_U + 0.5) }) === null,
    `…but once up it holds to ${ASIDE_HIDE_U} u, so it does not flicker at the edge`);
  ok(asideWants({ ...base, fighting: true }) === null, 'never mid-fight: the swing card wins');
  ok(asideWants({ ...base, windowOpen: true }) === null, 'never over a window');
  ok(asideWants({ ...base, latched: true }) === null, 'and once learned, never again for this character');
  ok(asideWants({ ...base, thing: { kind: 'loot', id: 3, x: 0, z: 0, d: 1, name: 'Red Berry' } })?.kind === 'loot', "a mouse's drop counts too (the owner: \"walk over items to pick them up as well\")");
  const words = (t) => t.trim().split(/\s+/).length;
  for (const k of ['acorn', 'loot']) ok(words(ASIDE[k].line) <= 6 && !/[.!?]$/.test(ASIDE[k].line), `the ${k} line is ≤ 6 words and imperative ("${ASIDE[k].line}")`);
  ok(ASIDE.done.includes('acorn') && ASIDE.done.includes('pickup'), 'it completes on pocketing an acorn or picking up a drop');
  const coachSrc = fs.readFileSync(new URL('../public/js/coach.js', import.meta.url), 'utf8');
  ok(coach.ASIDE_GRACE_MS >= 3000 && /performance\.now\(\) - asideHiddenAt < ASIDE_GRACE_MS/.test(coachSrc),
    `…including just after a mouse came close and hid it (${coach.ASIDE_GRACE_MS} ms): the player read it, then walked over the acorn`);
  // Its signals have producers in the shipped client (the 8b rule, for the aside).
  const src = ['main.js', 'net.js'].map((f) => fs.readFileSync(new URL(`../public/js/${f}`, import.meta.url), 'utf8')).join('\n');
  for (const sig of ASIDE.done) ok(new RegExp(`\\bnote\\(\\s*'${sig}'`).test(src), `'${sig}' is noted in the client`);
  ok(/coach\.setAside\(\{ thing, fighting: coachFighting, windowOpen: ui\.anyWindowOpen\(\) \}\)/.test(src), 'main.js hands the aside the nearest walk-over thing on the 4 Hz poll');
}

// ===========================================================================
// 5 · SELL ONE OFF A STACK
// ===========================================================================
console.log('\nFORAGE 5 — "keep one for the road": a stack sells one at a time');
{
  const { S } = await import('../server/state.js');
  const persistence = await import('../server/persistence.js');
  const game = await import('../server/game.js');
  const loot = await import('../server/loot.js');
  class FakeSock { constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; } send(m) { this.msgs.push(JSON.parse(m)); } close() {} }
  const auth = await persistence.authenticate('Berrywise', 'foragepass', { fur: 3 });
  const p = game.makeRuntimePlayer(auth.char);
  S.players.set(p.id, p);
  S.sockets.set(p.id, new FakeSock());
  S.zones.set(p.zone, { id: p.zone, players: new Set([p.id]), npcs: [{ id: 1, x: 0, z: 0, elev: 0, def: { kind: 'shop' } }] });
  p.x = 1; p.z = 0; p.elev = 0;
  p.char.inv = p.char.inv.map(() => null);
  loot.addItem(p.char, { b: 'redBerry', q: 3, s: 1 });
  const slot = p.char.inv.findIndex((it) => it && it.b === 'redBerry');
  const acorns0 = p.char.acorns;
  game.handleSell(p, slot, true);
  ok(p.char.inv[slot] && p.char.inv[slot].q === 2, 'Sell 1 on a stack of three leaves two');
  ok(p.char.acorns - acorns0 === 1, '…for one berry\'s price (1 acorn: max(1, round(5 x 0.25)))');
  ok(p.buyback[0] && p.buyback[0].item.q === 1 && p.buyback[0].price === 1, '…and buy-back holds that one berry at what it fetched');
  game.handleSell(p, slot, true);
  game.handleSell(p, slot, true);
  ok(!p.char.inv[slot], 'the last one sells like any single item: the slot empties');
  loot.addItem(p.char, { b: 'redBerry', q: 4, s: 1 });
  const s2 = p.char.inv.findIndex((it) => it && it.b === 'redBerry');
  game.handleSell(p, s2);
  ok(!p.char.inv[s2], 'a sale without `one` still sells the whole slot (the pack, and any older client)');
  p.x = 40;
  loot.addItem(p.char, { b: 'redBerry', q: 2, s: 1 });
  const s3 = p.char.inv.findIndex((it) => it && it.b === 'redBerry');
  game.handleSell(p, s3, true);
  ok(p.char.inv[s3] && p.char.inv[s3].q === 2, 'and nothing sells away from a shop');
  const idx = fs.readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
  ok(/case 'sell': game\.handleSell\(p, Number\(msg\.i\), msg\.one === 1 \|\| msg\.one === true\)/.test(idx), 'the dispatcher reads the additive `one` and nothing else from it');
  const shopLeaf = fs.readFileSync(new URL('../public/js/shop.js', import.meta.url), 'utf8');
  ok(/msg: \{ t: 'sell', i: pick\.i, one: 1 \}/.test(shopLeaf), "the shop's Sell 1 sends it (shop.js pickActions; the coach lights that button, `.shop-sell-go`), and Sell all sells the stack (test/shop.mjs)");
}

console.log(failed ? `\nFORAGE FAIL (${failed})` : '\n✓ the forage lesson: ripe bushes show a handful of berries, the prompt says Forage, the walk-over lesson waits for its moment, and one berry sells alone');
process.exit(failed ? 1 : 0);
