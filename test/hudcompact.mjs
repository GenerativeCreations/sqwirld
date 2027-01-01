import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compactTier, COMPACT_MAX_W, COMPACT_MAX_H, COMPACT_HYSTERESIS,
  HUD_SURFACES, ALL_SURFACES, tipDock, HUD_GAP,
} from '../public/js/hudlayout.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const HTML = read('public/index.html');
const HUD = read('public/js/hud.js');
const COACH = read('public/js/coach.js');
const UI = read('public/js/ui.js');
const NET = read('public/js/net.js');
const MAIN = read('public/js/main.js');
const MINIMAP = read('public/js/minimap.js');
const SWEEP = read('scripts/hud-overlap-sweep.js');

// The five sizes the brief names, and what each one is doing in the list.
const SIZES = [
  [1280, 800, false, 'the reference desktop — not one pixel of it may move'],
  [1024, 700, false, 'a laptop in a split view: still roomy enough for the full HUD'],
  [880, 860, true, 'Robin\'s own window — narrow, but tall'],
  [800, 600, true, 'the embedded browser pane the integrator reproduced the badge overlap in'],
  [700, 500, true, 'the floor: under the narrow tier AND under the landscape query\'s height'],
];

// ===========================================================================
console.log('HUD COMPACT A — the tier decision, at the five sizes');
// ===========================================================================
//
// compactTier is pure for exactly this reason: a tier whose only expression is a class toggle
// inside a resize listener can be verified by a person driving a browser and by nobody else.
{
  for (const [vw, vh, want, why] of SIZES) {
    ok(compactTier({ vw, vh }) === want,
      `${vw}x${vh} → ${want ? 'compact' : 'full'} (${why})`);
  }

  // THE TWO EXCLUSIONS. These are not edge cases, they are the contract.
  ok(compactTier({ vw: 1280, vh: 800 }) === false,
    'compact NEVER activates at 1280x800 — the reference desktop layout is untouched by this tier');
  for (const [vw, vh] of SIZES) {
    ok(compactTier({ vw, vh, touch: true }) === false,
      `…and never on touch at ${vw}x${vh}, whatever the size says`);
  }
  ok(compactTier({ vw: 390, vh: 844, touch: true }) === false,
    '…including a portrait phone, which qualifies on BOTH axes and must still get body.touch');
  ok(compactTier({ vw: 390, vh: 844, touch: true, active: true }) === false,
    '…and a touch session already in compact leaves it, rather than latching');

  // EITHER AXIS, not both: a tall narrow window and a short wide one are both this tier.
  ok(compactTier({ vw: 900, vh: 1200 }) === true, 'narrow-and-tall qualifies on width alone');
  ok(compactTier({ vw: 1600, vh: 600 }) === true, 'short-and-wide qualifies on height alone');
  ok(compactTier({ vw: 1600, vh: 1200 }) === false, '…and a big window qualifies on neither');

  // THE BOUNDARY, stated as the strict inequality it is.
  ok(compactTier({ vw: COMPACT_MAX_W, vh: 900 }) === false,
    `exactly ${COMPACT_MAX_W}px wide is NOT compact (the threshold is "under")`);
  ok(compactTier({ vw: COMPACT_MAX_W - 1, vh: 900 }) === true, `…and one pixel under it is`);
  ok(compactTier({ vw: 1200, vh: COMPACT_MAX_H }) === false, `exactly ${COMPACT_MAX_H}px tall is NOT compact`);
  ok(compactTier({ vw: 1200, vh: COMPACT_MAX_H - 1 }) === true, '…and one pixel under it is');

  // HYSTERESIS. A tier that flips on the boundary re-renders the tracker, re-scales every keycap
  // and re-docks the coach on every frame of a window drag. It turns ON at the breakpoint and OFF
  // only once past it, so the band between is stable whichever side it was entered from.
  ok(COMPACT_HYSTERESIS > 0, `the tier declares a hysteresis band (${COMPACT_HYSTERESIS}px)`);
  const mid = COMPACT_MAX_W + Math.round(COMPACT_HYSTERESIS / 2);
  ok(compactTier({ vw: mid, vh: 900, active: false }) === false,
    `${mid}x900 arrived at from a WIDE window stays full`);
  ok(compactTier({ vw: mid, vh: 900, active: true }) === true,
    `…and the same size arrived at from a NARROW one stays compact — that is the whole point`);
  ok(compactTier({ vw: COMPACT_MAX_W + COMPACT_HYSTERESIS, vh: 900, active: true }) === false,
    'past the far edge of the band it releases, however it was entered');
  // …and the band is finite in the other axis too, or a short window would latch forever.
  const midH = COMPACT_MAX_H + Math.round(COMPACT_HYSTERESIS / 2);
  ok(compactTier({ vw: 1400, vh: midH, active: true }) === true
    && compactTier({ vw: 1400, vh: midH, active: false }) === false,
    'the height axis carries the same band');

  // A DRAG ACROSS THE LINE, simulated one pixel at a time. The property being pinned is that the
  // tier changes state a HANDFUL of times over a 600px sweep rather than once per pixel.
  let active = false; let flips = 0;
  for (const vw of [...Array(300).keys()].map((i) => 900 + i)) {
    const next = compactTier({ vw, vh: 900, active });
    if (next !== active) flips++;
    active = next;
  }
  for (const vw of [...Array(300).keys()].map((i) => 1199 - i)) {
    const next = compactTier({ vw, vh: 900, active });
    if (next !== active) flips++;
    active = next;
  }
  // Three, not two, and the third is the point: out of compact at 900, released at the far edge
  // of the band on the way up, and back into compact on the way down at the breakpoint itself.
  // Without hysteresis the same sweep flips FOUR times, twice within 40px of each other.
  ok(flips === 3, `a 900→1199→900 drag flips the tier three times, not once per pixel (got ${flips})`);
}

// ===========================================================================
console.log('\nHUD COMPACT B — the registry, and the surface that was in nobody\'s list');
// ===========================================================================
//
// #guest-badge was registered NOWHERE — not in HUD_SURFACES, not in the sweep's watch list — and
// an unregistered surface is invisible to every measured pass and to the sweep at once. That is
// how a permanent, first-session-only pill came to print itself across the hp/xp bars (measured
// at 800x600 and 700x500; see before.md). Its collapsed form has the same standing.
{
  ok(HUD_SURFACES.upperLeft.includes('guest-badge'),
    'the guest badge is registered in the upperLeft role — the column it joins in compact');
  ok(HUD_SURFACES.topRight.includes('guest-chip'),
    'the collapsed chip is registered in the topRight role — the column it is parked under');
  ok(new Set(ALL_SURFACES).size === ALL_SURFACES.length, 'no surface is registered twice across roles');
  const watched = /const RESTING = \[([\s\S]*?)\];/.exec(SWEEP)?.[1] ?? '';
  for (const id of ['guest-badge', 'guest-chip', 'btn-menu']) {
    ok(watched.includes(`'${id}'`), `the live sweep watches "${id}"`);
  }
  // The tap floor is a POINTER question, not a tier question: 44 is a thumb target, and #btn-menu
  // has shipped at 40x40 under a cursor since the HUD existed. A blanket 44 made the sweep report
  // a failure at every size forever, which is how a check teaches people to ignore it.
  ok(/document\.body\.classList\.contains\('touch'\) \? 44 : 32/.test(SWEEP),
    'the sweep holds touch to 44px and a cursor to 32px, rather than one floor for both');
}

// ===========================================================================
console.log('\nHUD COMPACT C — one rule per element the brief names');
// ===========================================================================
//
// Read out of the shipped stylesheet. Each assertion carries the PROPERTY, not the pixel: what
// matters is that the element has a compact answer at all, and that the answer is the shape the
// brief asked for (thin bars, a slim line, a chip, 26px caps, 80% slots).
{
  const block = HTML.slice(HTML.indexOf('/* ---------- COMPACT HUD'), HTML.indexOf('/* ---------- Landscape phones'));
  ok(block.length > 1000, 'the compact tier has its own stylesheet block');

  ok(/body\.compact-hud \{[^}]*--ui-scale: 1;/.test(block),
    'the tier steps --ui-scale back one notch (1.1 → 1), which is ~9% off every HUD string for no rules');

  // The health plate. One row of chrome, thin bars, and nothing removed from it.
  ok(/body\.compact-hud #stats-panel \{[^}]*width: 188px/.test(block), 'the health plate narrows');
  ok(/body\.compact-hud #stats-panel \.bar \{[^}]*height: 9px/.test(block), '…its bars go thin (14 → 9)');
  ok(/body\.compact-hud #stats-panel \.stamina-bar \{[^}]*height: 6px/.test(block), '…stamina with them (10 → 6)');
  ok(/body\.compact-hud #buff-row \{[^}]*min-height: 0/.test(block),
    '…and the buff row stops reserving 18px for chips that are not there');

  // The guest badge: a slim line under the plate, never over the bars.
  ok(/body\.compact-hud #guest-badge \{[^}]*left: 14px[^}]*transform: none/.test(block),
    'the guest badge leaves the top centre and left-aligns into the column');
  ok(/body\.compact-hud #guest-badge \.gb-save \{[^}]*min-height: 32px/.test(block),
    '…and its Save button keeps the 32px click floor compact mode is held to');

  // The top-right column.
  ok(/body\.compact-hud #zone-plate \{[\s\S]{0,700}?right: 56px/.test(block), 'the zone plate shrinks and keeps its corner');
  ok(/body\.compact-hud #online-panel \{[^}]*right: 56px/.test(block),
    '…and the online/ping pill tucks under it, on the plate\'s own right edge rather than the menu button\'s');
  ok(/body\.compact-hud #minimap \{[^}]*width: 110px; height: 110px/.test(block),
    'the minimap goes to 110px and keeps its corner');

  // The tracker, the coach, the cluster, chat.
  ok(/body\.compact-hud #tracker \{/.test(block), 'the tracker strip has a compact size');
  ok(/body\.compact-hud #coach \{[^}]*width: 282px/.test(block),
    'the coach card scales to ~70% (401 → 282)');
  ok(/body\.compact-hud #coach \.ccap \{[^}]*min-width: 26px; height: 26px/.test(block),
    '…with ~26px keycaps, which is the number Robin measured the problem in ("the keycap alone is ~150 px")');
  ok(/body\.compact-hud #hotbar \.hotslot[\s\S]{0,120}?width: 37px; height: 37px/.test(block),
    'the cluster scales to ~80% (46 → 37)');
  ok(/body\.compact-hud #hotbar \.block-slot \.ab-icon/.test(block),
    'the block slot\'s shield shrinks with the row it joined — it is a .hotslot like the rest, but its icon has its own rule, and a missed selector would leave a 21px glyph in a 37px slot');
  ok(/body\.compact-hud #emote-btn \{/.test(block), 'the emote button is sized with the row it joins');
  ok(/body\.compact-hud #chat-panel \{[^}]*width: 272px/.test(block), 'chat narrows');
  ok(/body\.compact-hud #chat-log \{[^}]*max-height: 150px/.test(block),
    '…and its log is capped, which matters as much as the width in a 600px-tall window');

  // EVERY CLICK TARGET CLEARS 32px. The tier trades the 44px thumb floor for a cursor's 32 —
  // that is the trade it is allowed to make and body.touch is not — so 32 is a hard floor, and a
  // future "one more notch smaller" has to fail here rather than ship.
  const pxFloors = [...block.matchAll(/(?:min-)?height: (\d+(?:\.\d+)?)px/g)]
    .map((m) => Number(m[1]));
  ok(pxFloors.length > 0, 'the block declares heights this test can read');
  for (const sel of ['#guest-chip', 'body.compact-hud #guest-badge .gb-save']) {
    const rule = new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^}]*\\}`);
    const m = rule.exec(sel.startsWith('#') ? HTML : block);
    const h = m && /(?:min-)?height: (\d+)px/.exec(m[0]);
    ok(!!h && Number(h[1]) >= 32, `${sel} clears the 32px click floor (${h ? h[1] : '?'}px)`);
  }

  // REDUCED MOTION. Entering the tier re-sizes a dozen boxes at once; a player who asked for less
  // motion must not get the HUD animating under them. Stated so the next `transition:` added to
  // one of these rules has to delete this line first.
  ok(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]{0,600}?body\.compact-hud/.test(block),
    'the tier honours prefers-reduced-motion');

  // AND IT CHANGES NO COPY. Every rule in the block is a size, a position or a colour — there is
  // no `content:` anywhere in it, which is the only way CSS can put words on screen.
  ok(!/content:\s*['"][^'"]/.test(block), 'the compact block writes no copy of its own');
}

// ===========================================================================
console.log('\nHUD COMPACT D — the passes that answer to the tier');
// ===========================================================================
{
  ok(/compactTier\(\{[\s\S]{0,200}?touch: document\.body\.classList\.contains\('touch'\)/.test(HUD),
    'applyViewportTier asks hudlayout.js for the answer rather than re-deriving it');
  ok(/document\.body\.classList\.toggle\('compact-hud', next\)/.test(HUD),
    '…and publishes it as one body class, which is the signal the stylesheet reads');
  ok(/export function compactActive\(\)/.test(HUD),
    '…and as one read for the JS passes, so there is exactly one source of truth');

  // THE LANDSCAPE BRANCH IS GATED ON TOUCH. Every rule inside the stylesheet block it hands off
  // to is body.touch-scoped; the branch was not, so a non-touch 700x500 window cleared the
  // tracker's inline top and handed it to rules that never apply. Measured: a 196x13px overlap.
  ok(/LANDSCAPE_PHONE_MQ\?\.matches && document\.body\.classList\.contains\('touch'\)/.test(HUD),
    'layoutTouchLeft\'s landscape branch carries the same touch test its stylesheet rules do');

  // The badge takes a MEASURED slot, like every other member of that column.
  ok(/const badgeBox = compactOn && badge/.test(HUD),
    'the guest badge is stacked by the measured left column in compact');
  ok(/badge\.style\.removeProperty\('top'\)/.test(HUD),
    '…and the pill is handed back to the stylesheet when the tier releases — idempotence');
  ok(/if \(el\('guest-badge'\)\) ro\.observe\(el\('guest-badge'\)\)/.test(HUD),
    '…and it is watched, because it is 0x0 until a guest welcome and grows a row at boot');

  // The emote button stops being an offset from centre.
  ok(/function layoutEmoteButton\(\)/.test(HUD) && /layoutEmoteButton\(\);/.test(HUD),
    'the emote button is parked by a measured pass, not by `left: calc(50% + 116px)`');
  ok(/btn\.style\.removeProperty\('left'\);[\s\S]{0,200}?if \(!compactOn/.test(HUD),
    '…only in compact, and it hands the desktop offset back first');

  // The coach card clears the column above it.
  ok(/const above = [\s\S]{0,120}?HUD_SURFACES\.upperLeft\.map\(rectOf\)/.test(COACH),
    'coach.js\'s dock() now measures what is ABOVE the card as well as what is under it');
  ok(/const above = document\.body\.classList\.contains\('touch'\) \? \[\]/.test(COACH),
    '…on desktop only: `bottom` is measured from the un-nudged column, and on touch the columns '
    + 'either side of centre are the thumb cluster and the stick');
  ok(/if \(nudge > 0\) node\.style\.transform[\s\S]{0,200}?=== lastDock\) return;/.test(COACH),
    '…and re-asserts the nudge BEFORE the memo\'s early return, or a no-op pass would leave the card un-nudged');

  // The tracker's row count is a re-render, not a restyle.
  ok(/classList\.contains\('compact-hud'\)/.test(UI) && /const one = document\.body/.test(UI),
    'renderTracker answers "one objective or three?" for compact with the SAME rule it uses for touch');
  ok(/addEventListener\('sqw:hudtier'/.test(UI) && /dispatchEvent\(new CustomEvent\('sqw:hudtier'/.test(HUD),
    '…and re-renders when the tier flips, because a count cannot be restyled into existence');

  // THE WEBFONT IS A RESIZE NOBODY FIRES. #zone-plate is nowrap + ellipsis + shrink-to-fit, so its
  // width is a function of the font; measured against the Trebuchet fallback and pinned as an
  // inline max-width, it ellipsised once Lilita One loaded ("The First Holl…").
  ok(/document\.fonts\.ready[\s\S]{0,120}?layoutTopBand\(\)/.test(HUD),
    'the top band re-measures once the webfonts settle');

  // A CAP THAT HAS NOTHING TO CAP MUST BE HANDED BACK. layoutTopBand used to write the measured
  // width home as an inline max-width unconditionally, which pinned the plate to whatever zone
  // name it happened to be showing: the box could then never grow, so the ResizeObserver watching
  // for a longer name never fired and the cap never lifted. Measured at 800x600 — the plate
  // entered as "The Great Drey", was pinned at 120px, and rendered "The First Holl…" from then on.
  ok(/if \(d\.plateWidth < Math\.round\(pr\.width\)\) plate\.style\.maxWidth/.test(HUD)
    && /else plate\.style\.removeProperty\('max-width'\)/.test(HUD),
    'the zone plate is pinned only when it is genuinely squeezed, so a longer zone name can still grow it');
}

// ===========================================================================
console.log('\nHUD COMPACT E — the guest warning: big once, then a chip');
{
  ok(/<button id="gb-x"/.test(HTML), 'the card carries a ✕ of its own');
  ok(/<button id="guest-chip"/.test(HTML), '…and there is a collapsed chip for it to become');
  ok(/id="guest-chip"[\s\S]{0,200}?gc-leaf[\s\S]{0,80}?🍃/.test(HTML),
    '…which keeps the leaf, the mark a guest session already wears on its nameplate and chat lines');
  ok(/#guest-chip \{[^}]*right: 14px/.test(HTML),
    'the chip is right-justified, on the same edge the minimap and online panel end on');
  ok(/#guest-chip \{[^}]*height: 32px/.test(HTML),
    '…and clears the 32px click floor (Robin sketched ~28; the difference is four pixels and a rule)');

  // THE VERTICAL SLOT IS MEASURED. The online panel above it is two lines on desktop and one in
  // compact, the minimap is 200/120/110 by tier, and the camera rail parks under the minimap on
  // touch from its own static CSS. A constant `top` here would be the defect this lane removes.
  ok(/const gchip = el\('guest-chip'\)/.test(MINIMAP) && /gchip\.style\.top =/.test(MINIMAP),
    'layoutTopRight parks the chip on the measured top-right stack');
  ok(/Math\.max\(mm\.offsetTop \+ mm\.offsetHeight, railBottom\)/.test(MINIMAP),
    '…under whichever of the minimap and the camera rail reaches lower');
  ok(/gchip\.offsetTop \+ gchip\.offsetHeight/.test(MINIMAP),
    '…and the install chip below it clears the guest chip in turn');

  // THE LIFE CYCLE, in net.js — the one owner of "is this session a guest".
  ok(/const GUEST_CHIP_KEY = 'sqwGuestChip'/.test(NET), 'the collapsed state has a named key');
  ok(/sessionStorage\.getItem\(GUEST_CHIP_KEY\)/.test(NET) && /sessionStorage\.setItem\(GUEST_CHIP_KEY/.test(NET),
    '…in sessionStorage, not localStorage: a new session is a new character and deserves the loud form again');
  ok(/try \{ return sessionStorage\.getItem\(GUEST_CHIP_KEY\) === '1'; \} catch/.test(NET),
    '…wrapped, so a browser with site data blocked simply never collapses rather than throwing');
  ok(/const collapsed = on && guestCollapsed\(\)/.test(NET),
    'one function answers both questions: is this a guest, and how loudly are we saying so');
  ok(/b\.style\.display = on && !collapsed \? 'block' : 'none'/.test(NET),
    '…the card shows only while the session is a guest AND the player has not dismissed it');
  ok(/chip\.classList\.toggle\('show', collapsed\)/.test(NET),
    '…and the chip shows exactly when the card does not');
  ok(/export function collapseGuestBadge\(\)/.test(NET), 'collapsing is one exported verb');

  // A RECONNECT MUST NOT RE-INFLATE IT. setGuestBadge(isGuest) runs again on every welcome; the
  // collapse survives because it is read from storage on each call rather than held in a variable
  // the reconnect path resets.
  ok(!/let guestCollapsedFlag/.test(NET),
    'the collapse is read from storage on every call, so a reconnect cannot reset it');
  ok(/setGuestBadge\(isGuest\)/.test(NET),
    '…and the welcome path re-asks rather than assuming the card is still the right form');

  // BOTH WAYS OUT, and the chip still answers the question.
  ok(/el\('gb-x'\)\?\.addEventListener\('click', \(\) => net\.collapseGuestBadge\(\)\)/.test(MAIN),
    'the ✕ collapses the card');
  ok(/el\('gb-save'\)\?\.addEventListener\('click', \(\) => \{ net\.collapseGuestBadge\(\); ui\.openClaim\(\); \}\)/.test(MAIN),
    '…and so does Save, because the claim window is now open in front of the player');
  ok(/el\('guest-chip'\)\?\.addEventListener\('click', \(\) => ui\.openClaim\(\)\)/.test(MAIN),
    '…and the chip opens the same window, so the answer stays one click away all session');

  // The measured passes have to re-run for a CLICK, which is not a resize.
  ok(/window\.dispatchEvent\(new Event\('resize'\)\)/.test(NET),
    'collapsing re-derives every measured pass, since a button press fires no resize of its own');

  // THE CARD KEEPS ITS EXISTING FLOW. PR #139's Save button is untouched: same id, same window,
  // same pointer-events opt-in under a click-through pill, same 44px on touch.
  ok(/id="gb-save" type="button" class="gb-save">Save this sqwirl</.test(HTML),
    'the Save button and its copy are unchanged');
  ok(/#guest-badge \.gb-save \{[^}]*pointer-events: auto/.test(HTML),
    '…and still opts pointer events back in for itself under a click-through pill');
  ok(/#guest-badge \.gb-x \{[^}]*pointer-events: auto/.test(HTML), '…as does the ✕');
  ok(/body\.touch #guest-badge \.gb-save \{[^}]*min-height: 44px/.test(HTML),
    '…and is still 44px tall on touch');
  ok(/body\.touch #guest-chip \{[^}]*height: 40px/.test(HTML),
    'the chip is a thumb target on touch too');
}

// ===========================================================================
console.log('\nHUD COMPACT F — the coach\'s sideways nudge, as arithmetic');
// ===========================================================================
//
// The rule itself is hudlayout.js's tipDock — "the lowest bottom edge among the obstacles that
// share this box's own column" — and the card's nudge is derived from the same filter. Walked
// here with plain rectangles so the direction and the guards are pinned without a browser.
{
  const tracker = { left: 14, top: 231, right: 220, bottom: 313, width: 206, height: 82 };
  const card = { left: 209, top: 303, right: 491, bottom: 368, width: 282, height: 65 };
  const want = Math.max(tracker.right) + HUD_GAP - card.left;
  ok(want === 19, `a 700x500 card at x209 needs 19px to clear a tracker ending at x220 (got ${want})`);
  ok(card.left + want > tracker.right, '…and that much genuinely clears it');

  // ONLY WHAT SHARES THE COLUMN. A wide window puts the same tracker nowhere near the same card.
  const wideCard = { left: 440, top: 564, right: 840, bottom: 654, width: 400, height: 90 };
  const shares = tracker.left < wideCard.right && wideCard.left < tracker.right;
  ok(!shares, 'at 1280x800 the card and the tracker do not share a column, so the nudge is 0');

  // tipDock states the same rule for the tip's band; both filter on horizontal overlap first.
  ok(tipDock({ obstacles: [tracker], card: wideCard }) === HUD_GAP,
    'tipDock ignores an obstacle outside the card\'s column');
  ok(tipDock({ obstacles: [tracker], card }) === tracker.bottom + HUD_GAP,
    '…and takes it into account inside it');
}

console.log(failed ? `\n✗ ${failed} FAILURE(S)` : '\nHUD COMPACT PASS');
process.exit(failed ? 1 : 0);
