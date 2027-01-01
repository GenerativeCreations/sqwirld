// WP-3 — the 2D inventory/tooltip/hotbar icon. Node-safe (no browser imports) so the render-fallback
// logic is unit-testable. A built-in renders its emoji/inline-SVG from ICONS; a custom item with an
// uploaded PNG renders an <img> served from /shared/itemicons/<id>.png?v=<iconV>, degrading via
// onerror to the def's chosen fallback emoji → the built-in emoji → ❓ so it NEVER shows a broken
// image (the stale-icon-flash case: a live client that hasn't fetched the new PNG yet). ui.js routes
// all four ICONS[item.b] render sites through iconHtml().
import { BASES } from './items.js';

// The built-in item icons — emoji, plus one inline SVG (the slingshot). Moved here from ui.js so the
// same table feeds the client render AND the iconHtml test.
export const ICONS = {
  twigSword: '🗡️', thornDagger: '🔪', acornMace: '🔨', pineconeFlail: '⛓️', oakCrusher: '⚒️',
  acornSling: '<svg viewBox="0 0 24 24" width="1em" height="1em" style="vertical-align:-0.15em"><g fill="none" stroke="#a06a32" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22V13"/><path d="M12 13 7 5"/><path d="M12 13 17 5"/></g><path d="M7 5Q12 9 17 5" fill="none" stroke="#d8c0a0" stroke-width="1.4"/><circle cx="12" cy="8" r="1.6" fill="#caa070"/></svg>',
  twigBow: '🏹', pineconeLobber: '🎯', boomerang: '🪃', moonpiercer: '🌙', rootpiercer: '🌑',
  amberFang: '🔶', thistleBow: '🎋', geodeMaul: '💎', emberThorn: '🔥', duskBow: '🦋', foxgloveHood: '🌷', sunpetalHelm: '🌻', emberHelm: '🐲', knightHelm: '🪖', knightPlate: '🛡️', rangerCoat: '🥻', sunpetalPlate: '🌞', emberPlate: '🐉',
  leafCap: '🍃', mossHood: '🧢', nutshellHelm: '⛑️', oakenHelm: '🪖', moonscaleHood: '🌒', rootscaleHood: '🕸️',
  mossCloak: '🧥', barkVest: '🦺', nutshellPlate: '🛡️', oakenPlate: '🪵', moonscaleMantle: '🌘', rootscaleMantle: '🪱',
  tuftCharm: '🪶', sapCharm: '💛', berryCharm: '🍒', heartOfOak: '💚', lunarCharm: '🌟', wandererCharm: '🧭', bauble: '🔮', heartrootCharm: '🖤',
  // ACT IV / THE SHADE — the T7 rung. CX-ART-5's coverage assertion (test/pngvalidate.js) is what
  // caught these: a new built-in base with no ICONS row renders ❓ in the inventory, the tooltip,
  // the hotbar and the loot list, and nothing else notices. Deliberately NOT moon phases: the T5/T6
  // rungs already spend 🌙 🌒 🌘 🌑 between them, and a fifth dark disc a row below would be four
  // identical smudges at the 1em these draw at. The Shade is a mountain range, so its rung takes
  // stone silhouettes instead, and none of the four duplicates a glyph already in this table.
  shadepiercer: '🔱', shadescaleHood: '🗿', shadescaleMantle: '🪨', shadeheartCharm: '🧿',
  // CX-ART-5 — these four are in BASES but were in neither ICONS nor `fallbackEmoji`, so iconHtml
  // resolved them to ❓ in the inventory, the tooltip, the hotbar AND the loot list. Two of them
  // (dawnstone, stormfeather) are the summit trophies the whole crown chain pays out. The coverage
  // assertion added to test/pngvalidate.js now fails the build if a fifth ever joins them, which is
  // the actual fix — four missing entries is a symptom of nothing checking.
  //
  // dawnstone takes sunrise-over-peaks rather than a generic gem because it IS the summit ritual's
  // dawn; stormfeather takes the storm rather than a second feather, since tuftCharm already owns
  // 🪶 and two feathers a row apart in the charm list would be unreadable. The two town scrolls
  // follow returnScroll2's precedent (🌀, not a second 📜): once there is more than one warp scroll,
  // the useful thing to show is the DESTINATION — a market basket for the Boughmarket, the mountain
  // for the Summit Hold. (🧾 was the first pick for the market and was rejected off the render: an
  // itemised receipt is a dense grey glyph that collapses to a smudge at the 1em these are drawn
  // at, where a basket keeps one warm readable silhouette.) All four predate Unicode 12, so they
  // render as glyphs rather than tofu on every platform the client supports, and none of the four
  // duplicates a glyph already in this table.
  dawnstone: '🌄', stormfeather: '⛈️', boughmarketScroll: '🧺', summitScroll: '🗻',
  torch: '🔥', redBerry: '🍓', brambleBerry: '🫐', emberBerry: '🔴', moonBerry: '🌕', moonbloomTonic: '🧪', hazelnutPaste: '🥜', honeycomb: '🍯', spruceSap: '🧴', toadstoolNibble: '🍄', returnScroll: '📜', returnScroll2: '🌀',
  // BGS-1 boss gear sets (stormfeather's own row is CX-ART-5's, above; it had rendered ❓ since
  // W10-B/E9) and it is Stormcrown's Regalia's charm, so it gets one here.
  bogtooth: '🔪', wartcrown: '🍄', wallowhide: '🧥', toadstone: '🟢',
  thornward: '🔨', briarhelm: '🌿', bramblevest: '🦺', thistlecharm: '🌾',
  silkspinner: '🕸️', broodmask: '🎭', silkweave: '🧵', broodcharm: '🥚',
  stormtalon: '⚡', galehood: '🌬️', thunderplume: '🪽', // stormfeather: ⛈️, the CX-ART-5 row above
  // ACT IV — Graveclaw's Shroud, the T7 apex set. Its charm gets a row here unlike stormfeather's
  // (which is a cosmetic 100%-drop trophy with its own CX-ART-5 entry): watchereye is a real T7
  // charm, because the Shroud has no trophy piece and its fourth slot has to be a piece.
  shadetooth: '🦷', shroudhelm: '💀', shroudmantle: '🪦', watchereye: '👁️',
  scrap: '🔩', fiber: '🧵', sapGlob: '🟠', shinyButton: '🔘', parcel: '📦',
};

// Cache-busted same-origin URL for a custom item's served PNG icon.
export function itemIconUrl(id, iconV) { return `/shared/itemicons/${id}.png?v=${iconV || 0}`; }

// Escape a string for safe use inside a double-quoted HTML attribute. Belt-and-suspenders — ids are
// already the sanitized custom-<n>/built-in shape and fallbackEmoji is non-ASCII-only, but the
// data-fb attribute may carry the built-in inline-SVG (which contains quotes), so escaping is real.
function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// The HTML for an item's 2D icon. Custom def with an uploaded icon (iconV) → <img> that falls back to
// the emoji via onerror; otherwise the built-in emoji/SVG, the def's fallbackEmoji, or ❓. Pure — the
// caller injects the returned string via innerHTML exactly where ICONS[item.b] used to.
export function iconHtml(item) {
  const b = item && item.b;
  const base = BASES[b];
  const fallback = (base && base.fallbackEmoji) || ICONS[b] || '❓';
  if (base && base.iconV) {
    const url = itemIconUrl(b, base.iconV);
    // SEC-XSS: this tag used to carry `onerror="this.outerHTML=this.dataset.fb"`. Inline event
    // handlers are DEAD under the hardened CSP (script-src no longer allows 'unsafe-inline', and a
    // nonce cannot whitelist an attribute handler), so the broken-icon → emoji swap now runs from
    // one delegated capture listener in public/js/ui.js, matched on `.item-icon-img` + data-fb.
    // Same behavior, no inline script. Keep the class and the data-fb payload — the listener needs
    // both (test/pngvalidate.js locks the shape).
    return `<img src="${escapeAttr(url)}" alt="" class="item-icon-img" style="width:1em;height:1em;vertical-align:-0.15em;object-fit:contain" data-fb="${escapeAttr(fallback)}">`;
  }
  return fallback;
}
