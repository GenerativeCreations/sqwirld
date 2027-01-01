
export const SHOP_COPY = Object.freeze({
  stock: 'For sale',
  pack: 'Your pack',
  pickNone: 'Click something to buy it or sell it.',
  pickNoneTouch: 'Tap something to buy it or sell it.',
  noSale: 'Parcels are for delivering. Nobody buys them.',
  emptyPack: 'Nothing in your pack to sell. Anything you buy here can be sold back.',
  short: 'Not enough acorns',
});

// game.js sellSlot: max(1, round(itemPrice * 0.25)), where itemPrice counts the whole stack.
export const sellPriceWith = (itemPrice) => (item) => Math.max(1, Math.round(itemPrice(item) * 0.25));

// The server refuses a parcel (game.js handleSell); every other pack slot sells.
export const sellable = (item) => !!item && item.b !== 'parcel';

// THE PICK, after the pack has moved under it. A pick is { side: 'buy', idx } or { side: 'sell', i, b }.
// The stock never moves while the window is up, so a buy pick stands while its index does. A sell
// pick names a pack SLOT and the thing that was in it: it stands while that slot still holds the
// same kind of thing (Sell 1 on a stack of three leaves two, still picked, so a second Sell 1 is one
// more press), and goes when the slot empties or now holds something else (sold out, or the pack
// re-sorted), so a stale panel can never sell what the player did not pick.
export function keepPick(pick, inv, stock) {
  if (!pick) return null;
  if (pick.side === 'buy') return Number.isInteger(pick.idx) && stock && stock[pick.idx] ? pick : null;
  if (pick.side === 'sell') {
    const it = inv && inv[pick.i];
    return it && it.b === pick.b ? pick : null;
  }
  return null;
}

// The picked thing's buttons: [{ cls, label, msg, disabled? }], drawn in this order. `cls` is the
// coach's hook (coach.js trade-sell lights `.shop-sell-go`, the ONE-unit button), `msg` the frame.
//   buy               one button, Buy for N 🌰; disabled (and saying why) when the acorns are short
//   sell, one thing   one button, Sell for N 🌰
//   sell, a stack     Sell 1 for N 🌰 (the additive `one`, game.js sellOne) and Sell all Q for M 🌰
//   sell, a parcel    nothing: the panel says why instead (SHOP_COPY.noSale)
export function pickActions(pick, { inv, stock, npcId, acorns, price }) {
  const sp = sellPriceWith(price);
  if (pick && pick.side === 'buy') {
    const entry = stock && stock[pick.idx];
    if (!entry) return [];
    const short = Number.isFinite(acorns) && acorns < entry.price;
    return [{ cls: 'shop-buy-go', label: short ? `${SHOP_COPY.short} (${entry.price} 🌰)` : `Buy for ${entry.price} 🌰`, msg: { t: 'buy', npcId, idx: pick.idx }, disabled: short }];
  }
  if (pick && pick.side === 'sell') {
    const item = inv && inv[pick.i];
    if (!sellable(item)) return [];
    const q = item.q || 1;
    if (q <= 1) return [{ cls: 'shop-sell-go', label: `Sell for ${sp(item)} 🌰`, msg: { t: 'sell', i: pick.i } }];
    return [
      { cls: 'shop-sell-go', label: `Sell 1 for ${sp({ ...item, q: 1 })} 🌰`, msg: { t: 'sell', i: pick.i, one: 1 } },
      { cls: 'shop-sell-all', label: `Sell all ${q} for ${sp(item)} 🌰`, msg: { t: 'sell', i: pick.i } },
    ];
  }
  return [];
}

// The price printed on a tile: what ONE of it fetches or costs (a stack sells one at a time by
// default). The panel spells out both prices for a stack.
export function tilePrice(side, item, entry, price) {
  if (side === 'buy') return entry ? entry.price : null;
  if (!sellable(item)) return null;
  return sellPriceWith(price)({ ...item, q: 1 });
}
