import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { register } from 'node:module';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-test-'));
register('./_threehook.mjs', import.meta.url); // coach.js imports the page's root-absolute /shared paths
process.on('exit', () => { try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* best effort */ } });

const shop = await import('../public/js/shop.js');
const { itemPrice } = await import('../shared/items.js');
const { SHOP_COPY, keepPick, pickActions, tilePrice, sellable, sellPriceWith } = shop;

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`  ✓ ${msg}`); else { failed++; console.log(`  ✗ ${msg}`); } };

const berry = (q) => ({ b: 'redBerry', q, s: 1 });
const stock = [{ item: { b: 'redBerry', q: 1 }, price: 5 }, { item: { b: 'hazelnutPaste', q: 1 }, price: 12 }];

// ===========================================================================
console.log('\nSHOP 1 — the pick stands while its thing does');
{
  const inv = [berry(3), null, { b: 'parcel', q: 1 }];
  const p = { side: 'sell', i: 0, b: 'redBerry' };
  ok(keepPick(p, inv, stock) === p, 'a picked stack of three stays picked');
  ok(keepPick(p, [berry(2), null], stock) === p, '…and after Sell 1 leaves two, it is still picked (a second Sell 1 is one more press)');
  ok(keepPick(p, [null, null], stock) === null, 'the slot emptied (sold out): nothing is picked');
  ok(keepPick(p, [{ b: 'acornCap', q: 1 }], stock) === null, 'the slot now holds something else: nothing is picked, the panel cannot sell it');
  const bp = { side: 'buy', idx: 1 };
  ok(keepPick(bp, inv, stock) === bp, 'a stock pick stands (her stock does not move while the window is up)');
  ok(keepPick({ side: 'buy', idx: 7 }, inv, stock) === null, '…unless it names no stock entry');
  ok(keepPick(null, inv, stock) === null && keepPick({ side: 'x' }, inv, stock) === null, 'no pick, or a malformed one, is nothing picked');
}

// ===========================================================================
console.log('\nSHOP 2 — the picked thing\'s buttons, and the price the server really pays');
{
  const inv = [berry(3), { b: 'redBerry', q: 1, s: 1 }, { b: 'parcel', q: 1 }];
  const ctx = { inv, stock, npcId: 9, acorns: 100, price: itemPrice };
  const stack = pickActions({ side: 'sell', i: 0, b: 'redBerry' }, ctx);
  ok(stack.length === 2 && stack[0].cls === 'shop-sell-go' && stack[1].cls === 'shop-sell-all', 'a stack gets Sell 1 (the lit one) then Sell all');
  ok(JSON.stringify(stack[0].msg) === JSON.stringify({ t: 'sell', i: 0, one: 1 }), 'Sell 1 sends the additive `one` (game.js sellOne)');
  ok(JSON.stringify(stack[1].msg) === JSON.stringify({ t: 'sell', i: 0 }), 'Sell all sends the plain frame (the whole slot)');
  ok(/^Sell 1 for \d+ 🌰$/.test(stack[0].label) && /^Sell all 3 for \d+ 🌰$/.test(stack[1].label), `the labels say what each sells and for how much ("${stack[0].label}", "${stack[1].label}")`);
  const single = pickActions({ side: 'sell', i: 1, b: 'redBerry' }, ctx);
  ok(single.length === 1 && single[0].cls === 'shop-sell-go' && JSON.stringify(single[0].msg) === JSON.stringify({ t: 'sell', i: 1 }), 'one thing gets one Sell, the plain frame');
  ok(pickActions({ side: 'sell', i: 2, b: 'parcel' }, ctx).length === 0 && !sellable(inv[2]), 'a parcel gets no button (the server refuses it); the panel says why');
  const buy = pickActions({ side: 'buy', idx: 1 }, ctx);
  ok(buy.length === 1 && buy[0].cls === 'shop-buy-go' && buy[0].label === 'Buy for 12 🌰' && !buy[0].disabled, 'a stock pick gets Buy for its price');
  ok(JSON.stringify(buy[0].msg) === JSON.stringify({ t: 'buy', npcId: 9, idx: 1 }), '…which sends the same buy frame the list did');
  const poor = pickActions({ side: 'buy', idx: 1 }, { ...ctx, acorns: 3 });
  ok(poor[0].disabled && /Not enough acorns/.test(poor[0].label), 'short of acorns, the Buy is disabled and says so');
  ok(pickActions(null, ctx).length === 0, 'nothing picked, no buttons');
  ok(tilePrice('buy', stock[1].item, stock[1], itemPrice) === 12, 'a stock tile wears her price');
  ok(tilePrice('sell', berry(3), null, itemPrice) === sellPriceWith(itemPrice)(berry(1)), 'a stack\'s pack tile wears what ONE fetches');
  ok(tilePrice('sell', { b: 'parcel', q: 1 }, null, itemPrice) === null, 'a parcel\'s tile wears no price');

  // The price a label promises is what the real server pays.
  const { S } = await import('../server/state.js');
  const persistence = await import('../server/persistence.js');
  const game = await import('../server/game.js');
  const loot = await import('../server/loot.js');
  class FakeSock { constructor() { this.OPEN = 1; this.readyState = 1; } send() {} close() {} }
  const auth = await persistence.authenticate('Shopwise', 'shoppass', { fur: 2 });
  const p = game.makeRuntimePlayer(auth.char);
  S.players.set(p.id, p);
  S.sockets.set(p.id, new FakeSock());
  S.zones.set(p.zone, { id: p.zone, players: new Set([p.id]), npcs: [{ id: 1, x: 0, z: 0, elev: 0, def: { kind: 'shop' } }] });
  p.x = 1; p.z = 0; p.elev = 0;
  for (const b of ['redBerry', 'hazelnutPaste']) {
    p.char.inv = p.char.inv.map(() => null);
    loot.addItem(p.char, { b, q: 4, s: 1 });
    const i = p.char.inv.findIndex((it) => it && it.b === b);
    const [one] = pickActions({ side: 'sell', i, b }, { inv: p.char.inv, stock, npcId: 1, acorns: 0, price: itemPrice });
    const promisedOne = Number(/for (\d+)/.exec(one.label)[1]);
    let a0 = p.char.acorns;
    game.handleSell(p, i, one.msg.one === 1);
    ok(p.char.acorns - a0 === promisedOne && p.char.inv[i].q === 3, `${b}: Sell 1 promised ${promisedOne} and the server paid ${p.char.acorns - a0}, leaving three`);
    const after = pickActions({ side: 'sell', i, b }, { inv: p.char.inv, stock, npcId: 1, acorns: 0, price: itemPrice })[1];
    const promisedAll = Number(/for (\d+)/.exec(after.label)[1]);
    a0 = p.char.acorns;
    game.handleSell(p, i, after.msg.one === 1);
    ok(p.char.acorns - a0 === promisedAll && !p.char.inv[i], `${b}: Sell all 3 promised ${promisedAll} and the server paid ${p.char.acorns - a0}, emptying the slot`);
  }
  for (const [k, v] of Object.entries(SHOP_COPY)) ok(!/[—–]/.test(v), `SHOP_COPY.${k} has no em or en dash`);
}

// ===========================================================================
console.log('\nSHOP 3 — the page draws what the coach lights, in the pack\'s own tile, stacked on a phone');
{
  const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
  const ui = read('../public/js/ui.js');
  const html = read('../public/index.html');
  const { COACH } = await import('../public/js/coach.js');
  const card = COACH.tutTrade.find((c) => c.id === 'trade-sell');
  const sels = card.touch.sel;
  ok(sels[0] === '#win-npc .shop-sell-go[data-base="redBerry"]' && sels[1] === '#win-npc .shop-sell[data-base="redBerry"]',
    'trade-sell lights the Red Berry\'s Sell 1 when it is picked, its pack tile before that (first visible wins)');
  ok(sels.indexOf('#win-npc .shop-buy[data-base="redBerry"]') > 1, '…and her Red Berry only when there is none of yours to light');
  ok(card.lack.within === '#win-npc .shop-sell-box' && card.lack.sel === sels[1], 'the no-berry variant reads the pack pane for a Red Berry tile');
  const shopSrc = ui.slice(ui.indexOf('function shopTile('), ui.indexOf('export function renderShop('));
  ok(/const d = slotDiv\(item,/.test(shopSrc), 'a shop tile IS a pack tile (slotDiv): the same look as the pack\'s');
  ok(shopSrc.includes("d.className = side === 'buy' ? 'inv-slot shop-buy' : 'inv-slot shop-sell';") && /d\.dataset\.base = item\.b/.test(shopSrc), 'tiles carry .shop-buy / .shop-sell and data-base');
  ok(shopSrc.includes("b.className = { 'shop-buy-go': 'gold shop-buy-go', 'shop-sell-go': 'shop-sell-go', 'shop-sell-all': 'shop-sell-all' }[a.cls] || '';") && /b\.dataset\.base = item\.b/.test(shopSrc), 'the panel\'s buttons carry the class pickActions names and data-base');
  ok(/pp\.className = 'shop-pane is-pack shop-sell-box'/.test(shopSrc), 'the pack pane is .shop-sell-box');
  ok(/shopPick = keepPick\(shopPick, inv, stock\)/.test(shopSrc), 'every redraw (a sale, a purchase) re-checks the pick');
  ok(/@media \(max-width: 560px\) \{\s*\.shop-panes \{ grid-template-columns: minmax\(0, 1fr\);/.test(html), 'a phone stacks the two grids');
  ok(/\.shop-pick \{\s*position: sticky; bottom:/.test(html), 'the panel is pinned to the window\'s foot, so a long pack never scrolls it away');
  ok(/const paper = receipt \? 'scroll' : \(cut === 'shop' \? null : cut\)/.test(ui), 'the shop window is not parchment (its tiles are the pack\'s dark)');
}

console.log(failed ? `\nSHOP FAIL (${failed})` : '\n✓ the shop is a bag: two priced grids, a pick that cannot go stale, and the coach\'s lit tile drawn');
process.exit(failed ? 1 : 0);
