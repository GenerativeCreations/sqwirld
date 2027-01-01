import { store, charState as state } from './state.js';
import { BIND, keyName } from './keybinds.js';
import { escapeHtml } from './escape.js';
import { HUD_SURFACES, HUD_GAP, phoneCoachDock, playerBox } from './hudlayout.js';
import { createStallClock, questStallTarget } from './stall.js';

// ---------------------------------------------------------------------------
// THE KEYS/TOUCH SEAM
// ---------------------------------------------------------------------------
// `body.touch`, NOT `matchMedia('(pointer: coarse)')`, and the distinction is deliberate — the
// codebase already draws it: `body.touch` tracks the LAST INPUT DEVICE USED, the media query
// tracks the PRIMARY pointer. A coach line is read at the moment of an action, so "what did you
// just touch" is the correct question. Resolving at DISPLAY time (not at authoring time) means a
// hybrid device that switches mid-session gets the right words on the very next card.
//
// A third, optional variant, `phone`, is for the PHONE HUD (phonehud.js, behind ?phonehud=new),
// which moves a control a touch line names: with that HUD on, a card that carries a `phone` string
// says it; every other card, and every phone without the flag, reads `touch` exactly as before.
export const pickVariant = (t) => (typeof t === 'string' ? t
  : (typeof document !== 'undefined' && document.body.classList.contains('touch')
    ? (t.phone && document.body.classList.contains('phone-hud') ? t.phone : t.touch) : t.keys));

// `{key}` in a `keys` string is substituted with the player's ACTUAL bind at render time, so a
// rebound control is never lied about (keybinds.js keyName). Touch strings never carry one.
function keyToken(text, action) {
  if (typeof text !== 'string' || !text.includes('{key}')) return text;
  const label = action ? keyName(BIND[action]) : 'None';
  return text.replace(/\{key\}/g, label);
}

// ---------------------------------------------------------------------------
// CARD SHAPE
// ---------------------------------------------------------------------------
//   line     the instruction. ≤ 6 words, imperative, NO lore. The quest's own text (Burrnip's
//            voice, the WHY) lives in the tracker and the journal; this is the HOW. The two
//            never say the same thing — `Lore ≠ instruction`. It may be a {keys, touch} pair
//            where the two devices do the lesson with different gestures (`look-zoom`: a wheel
//            is not a pinch), resolved on the same seam as every other string here, each half
//            held to the same six words.
//   hint     an optional directional aside drawn above the line ("The door by Burrnip's den…").
//   arrow    true on a WAYPOINT card: a place to go rather than a control to press. Waypoint
//            cards carry NO cap and NO touch target, which is the one legal way to have neither.
//   cap      the desktop affordance:
//              {kind:'cross', dir}          the WASD cross + its ↑↓←→ twin, one arm lit
//              {kind:'key', action|label}   a single cap; `action` reads keybinds so a rebind shows
//              {kind:'hold', action|label}  a cap with a filled progress rim (held controls)
//              {kind:'mouse', mode}         a mouse glyph ('left' | 'rdrag' | 'wheel')
//              {kind:'ui', label}           a control that is a BUTTON in a window (Accept, Sell)
//   touch    { sel: [css…], wedge? } — the FIRST matching visible selector gets `.coach-lit`;
//            `wedge` paints the joystick wedge instead. The chain ['#btn-drawer', '#touch-menu…']
//            is how "☰ lit → 🎒 lit" is expressed: light the handle while the drawer is shut,
//            the item once it is open.
//   tglyph   the TOUCH clothes, where the touch target cannot name them: a glyph string, or the
//            sentinel 'drag' for the one card whose control is the whole screen. Everything else
//            derives its glyph from `touch` itself, so a card cannot draw one control and light
//            another (`touchGlyphHtml`).
//   far      {npc, tiles, line} — a SECOND set of clothes for the same predicate, worn while the
//            target is further than `tiles` away: an arrow and a place instead of a keycap and a
//            control, because there is no key that gets you across a room. `look-talk` is the
//            only user. It never changes what completes the card (`dock`'s neighbour, `farFor`).
//   lack     {within, sel, line} — a THIRD set of clothes, the window-side twin of `far`: while the
//            box `within` is on screen and nothing visible matches `sel`, the card reads `line`.
//            `trade-sell` is the only user: Tansy's pack pane with no Red Berry tile in it says
//            "Buy a berry, then sell it". Never changes what completes the card (`lackFor`).
//   done     the predicate — {sig, …}. See `matches()`.
//   again    the ONE stuck rephrase, {keys, touch}, or null (a card with null just pulses).
//   optional true for a sub-card the player may simply walk past; it is skipped as soon as a
//            LATER card in the same beat completes.
//
// A cap may also carry `also` — a second TRUE home for the same control, drawn beside the cap
// and never lit (the attack beat: key 1, or a left click, and both really work).
// ---------------------------------------------------------------------------

// WHERE A BEAT HAPPENS. `at` is a PLACE in the world, and it is the answer to the owner's
// question about beats 6 and 7: "When it says jump the gap, where? When it says up the bark,
// where? What trunk or bark?" main.js hands the live card's place to minimap.js, which stands the
// world beacon on it and blinks a marker on the minimap at the same spot, and turns the card's
// arrow toward it. The tiles are the nook's own teaching structure (shared/dungeon.js
// generateFirstHollow) and test/coach.mjs checks each one against the generated zone, so a
// re-authored nook fails there rather than pointing a player at a patch of grass.
const nook = (tx, ty) => ({ zone: 'firsthollow', tile: [tx, ty] });
const drey = (tx, ty) => ({ zone: 'drey', tile: [tx, ty] });

const cross = (dir) => ({ kind: 'cross', dir });
const key = (action) => ({ kind: 'key', action });
const lit = (...sel) => ({ sel });
const wedge = (dir) => ({ sel: ['#joy-base'], wedge: dir });

export const COACH = {
  // 1 · PAWS UNDER YOU — movement. Four caps, four headings. The server credits four headings
  // ≥60° apart (it cannot see which KEY you pressed — the wire carries the heading of MOTION),
  // so the caps are the lesson and the count is the proof.
  tutMove: [
    {
      id: 'move-up',
      line: 'Scamper forward',
      cap: cross('up'),
      touch: wedge('up'),
      done: { sig: 'move', dir: 'up' },
      again: { keys: 'Hold {key} to walk', touch: 'Push the stick up' },
      againKey: 'moveUp',
    },
    {
      id: 'move-down',
      line: 'Back up',
      cap: cross('down'),
      touch: wedge('down'),
      done: { sig: 'move', dir: 'down' },
      again: { keys: 'Hold {key} to back up', touch: 'Pull the stick down' },
      againKey: 'moveDown',
    },
    {
      id: 'move-left',
      line: 'Sidestep left',
      cap: cross('left'),
      touch: wedge('left'),
      done: { sig: 'move', dir: 'left' },
      again: { keys: 'Hold {key} to step left', touch: 'Push the stick left' },
      againKey: 'moveLeft',
    },
    {
      id: 'move-right',
      line: 'Sidestep right',
      cap: cross('right'),
      touch: wedge('right'),
      done: { sig: 'move', dir: 'right' },
      again: { keys: 'Hold {key} to step right', touch: 'Push the stick right' },
      againKey: 'moveRight',
    },
  ],

  // 2 · LOOK AROUND — camera. The ONE client-reported beat (nothing about a camera turn ever
  // reaches the server), fenced by making it a real quest goal: main.js sends {t:'coach',
  // step:'look'} exactly once while this card is live, and the server only credits it if this
  // beat is the active one. The Accept card is the ONE place a new player learns "Accept" —
  // it lives PAST the beat's end, which is why it is marked `postBeat`.
  // The zoom card between the drag and the turn-in sends NO frame, deliberately: the beat's one
  // server goal is still the turn, so zooming is taught here without becoming a second thing the
  // server has to take a client's word for.
  tutLook: [
    {
      id: 'look-drag',
      line: 'Look around',
      cap: { kind: 'mouse', mode: 'rdrag' },
      // ON TOUCH THIS IS THE ONE CARD WITH NO DISCRETE CONTROL TO LIGHT, and that is the honest
      // shape of the lesson rather than a gap in it: the whole non-UI screen IS the look-drag
      // surface, which is precisely why the camera reads as MISSING on a phone and why it earns
      // a beat of its own. `#rot-strip` is lit for the players who have the camera rail turned
      // on; for everyone else the line and its rephrase ("Drag the world to turn") carry it.
      // #joy-zone was in this chain and had to come out — lighting the STICK for "look around"
      // teaches the wrong control, which is the exact failure this channel exists to prevent.
      touch: lit('#rot-strip'),
      // …and the CARD says so on a phone, which it could not before: the one-shot drag glyph
      // (a finger over a ↔) is the only honest picture of "the whole screen is the control".
      tglyph: 'drag',
      done: { sig: 'cam' },
      step: 'look',
      again: { keys: 'Right-drag to turn the camera', touch: 'Drag the world to turn' },
    },
    {
      id: 'look-zoom',
      line: { keys: 'Scroll to zoom', touch: 'Pinch to zoom' },
      cap: { kind: 'mouse', mode: 'wheel' },
      // On touch the + button lights WHERE IT LIVES whenever it is on screen (applyLit only lights
      // a selector that has a box). Where it is not, nothing is lit and the pinch glyph carries the
      // card: the same shape look-drag has with #rot-strip. The words never name + or −, because
      // on a phone that has not turned the camera buttons on there is nothing there to press.
      touch: lit('#zoom-in'),
      tglyph: '🤏',
      // A REAL change, past a small threshold. main.js reports every zoom write as the size of the
      // step it actually made, |ln(after/before)| on the player's own zoom AFTER the clamp, and the
      // machine sums those for THIS card only (`zoomTravel`). 0.1 is a ~10% zoom: two wheel notches,
      // one +/− tap, or any deliberate pinch, and never one stray tick. A wheel rolled against a
      // stop adds nothing, and the intro sweep and the chase pull-in never report at all.
      done: { sig: 'zoom', min: 0.1 },
      // OPTIONAL, because the beat does not wait for it: tutLook is turned in at Burrnip by
      // proximity, and a player who walks over before zooming must land on the Accept card rather
      // than be pinned here while the beat ends underneath them.
      optional: true,
      again: { keys: 'Scroll over the world to zoom', touch: 'Pinch the world with two fingers' },
    },
    {
      id: 'look-talk',
      line: 'Talk to Burrnip',
      // OWNER, LIVE: "look around 1/1 part of quest unclear how to complete". The camera goal is
      // met the instant you turn — 1/1 — and then the beat sits there, because it is turned in AT
      // BURRNIP by proximity and nothing said so. Three layers answer it: the tracker's ready
      // state (`✓ Talk to Burrnip`, ui.js renderTracker), Burrnip's own gold ? (already emitted
      // by the server's zoneQuestMarkers — verified, not changed), and this card. The hint names
      // WHERE, because "Talk to Burrnip" is useless to a player who has not met him yet.
      hint: 'The one in the apron, by his den',
      cap: key('interact'),
      touch: lit('#interact-hint', '#btn-interact'),
      // ONE CARD, TWO DISTANCES — not two cards, because the beat ids and the sub-card cursor are
      // a contract (test/coach.mjs walks them) and because it is one lesson. Beyond `tiles` the
      // instruction is a PLACE and the card wears its waypoint clothes (arrow, no cap: there is
      // no key that gets you across a room); inside interact range it is a KEY and wears the cap.
      // The predicate is untouched either way — this is what the card LOOKS like, not what
      // completes it.
      far: { npc: 'burrnip', tiles: 6, line: 'Go find Burrnip' },
      done: { sig: 'beat' },
      again: { keys: 'Stand close, then {key}', touch: 'Stand close, then tap ✋' },
      againKey: 'interact',
    },
    {
      id: 'look-accept',
      line: 'Take the job',
      postBeat: true,
      cap: { kind: 'ui', label: 'Accept' },
      // `.q-accept` is the offer's own button (ui.js appendQuestRows). It used to be a class nothing
      // drew, and the fallback here, '#win-npc button', lit the window's FIRST button: the Close in
      // its header (scripts/tutorial-walk-proof.mjs pressed it, as a player trusting the ring would,
      // and the job was never taken). No fallback now: a selector that can match the wrong control
      // is worse than one that lights nothing, and test/coach.mjs 8c holds this one to a producer.
      touch: lit('#win-npc .q-accept'),
      done: { sig: 'accept', id: 'tutDummy' },
      again: { keys: 'Press Accept in his window', touch: 'Tap Accept in his window' },
    },
  ],

  tutDummy: [
    {
      id: 'dummy-swing',
      line: 'Swing at the dummy',
      // `also` — the swing has TWO true homes on a keyboard, the `1` key and a left click, and
      // naming only one of them is a lie by omission. The `1` cap is the lit thing; the mouse
      // rides beside it, unlit, so there is still exactly one instruction.
      cap: { kind: 'key', label: '1', also: 'or click' },
      touch: lit('#btn-attack', '#hotbar .attack-slot'),
      done: { sig: 'beat' },
      again: { keys: 'Get close, then 1', touch: 'Get close, then tap ⚔️' },
    },
  ],

  // 3b · BONK THE MICE — the same swing, on something that bites. The waypoint card is what
  // carries the player east without a marker; inside 8 u of a mouse it is already done, and the
  // swing card is the one on screen.
  tutHunt: [
    {
      id: 'hunt-go',
      line: 'Up the runway east',
      arrow: true,
      cap: null,
      touch: null,
      done: { sig: 'near', type: 'fieldmouse' },
      again: null,
    },
    {
      id: 'hunt-swing',
      line: 'Swing',
      cap: { kind: 'key', label: '1', also: 'or click' },   // see dummy-swing
      touch: lit('#btn-attack', '#hotbar .attack-slot'),
      done: { sig: 'beat' },
      again: { keys: 'Walk right up, then 1', touch: 'Walk right up, then tap ⚔️' },
    },
  ],

  // 4 · RAISE YOUR GUARD — block. The strongest signal in the game: the server proves the
  // mitigation inside damagePlayer, so this cannot be faked by holding the key in an empty room.
  tutGuard: [
    {
      id: 'guard-hold',
      line: 'Guard up when it bites',
      // THE CAP TEACHES THE DIGIT, the way the hunt beat teaches `1`: block has a home a player
      // can SEE now (panel slot 2), so the card names that rather than a letter they had to be
      // told about. It stays a `hold` cap — the rim and the "hold" sublabel are the one thing a
      // bare keycap cannot say, and block is the beat where that matters most. `B` still blocks
      // and is deliberately not named, exactly as the hunt beat does not name the spare Attack
      // bind: one instruction per card. (Pinned to keybinds.HOTBAR_BLOCK_KEY in test/coach.mjs,
      // so the literal here cannot drift from the key the strip actually dispatches.)
      cap: { kind: 'hold', label: '2' },
      // …and it lights WHERE IT LIVES on each device: 🛡️ #btn-block on touch, which is visible
      // there and so wins the chain first, and `#hotbar .block-slot` on desktop, which is
      // permanent desktop chrome (the same argument that lets the hunt beat light the attack
      // slot). The slot is display:none under body.touch, so a phone can never light it even
      // though both selectors are listed here.
      touch: lit('#btn-block', '#hotbar .block-slot'),
      done: { sig: 'beat' },
      again: { keys: 'Hold 2 while it swings', touch: 'Hold 🛡️ while it swings' },
    },
  ],

  // 5 · WEAR IT — loot + equip. The T1 charm already dropped unannounced at the old chain's
  // turn-in; making the WEARING a beat is the cheapest version of the Diablo hook, and it is the
  // one beat whose quest text names no key on either device (the device split lives HERE).
  tutWear: [
    {
      id: 'wear-open',
      line: 'Open your pack',
      cap: key('bag'),
      // The last two are the PHONE HUD's route to the same 🎒 (its ☰ is the one menu and the pack
      // is a tab on that menu's rail). First VISIBLE wins, and without the flag the drawer's pair is
      // always visible first, so the shipped chain is unchanged.
      touch: lit('#touch-menu [data-win="inv"]', '#btn-drawer', '#char-rail [data-tab="win-inventory"]', '#btn-menu'),
      done: { sig: 'window', id: 'win-inventory' },
      again: { keys: 'Press {key} for your pack', touch: 'tap ☰ then 🎒' },
      againKey: 'bag',
    },
    {
      id: 'wear-equip',
      line: 'Wear the new piece',
      cap: { kind: 'mouse', mode: 'left' },
      // The piece in the pack grid that can be WORN (ui.js renderInventory marks it `data-equip`),
      // and once it is selected, its Equip button. This lit `.inv-slot.is-new`, a class nothing
      // drew, and fell back to the window's first `.inv-slot`: the equip row's weapon slot, where a
      // click takes off what you wear.
      touch: lit('#win-inventory .inv-equip', '#win-inventory .inv-grid .inv-slot[data-equip]'),
      done: { sig: 'beat' },
      again: { keys: 'Click the new charm to wear it', touch: 'Tap the new charm to wear it' },
    },
  ],

  // 6 · HOP THE GAP — jumping. The deck's 1-tile slot at x=39 is the excuse; the KEY is the
  // lesson, so the beat completes on any jump (the server's `jump` sig fires past the dead /
  // latched / 450 ms / stamina gates). A player who hops early is carried to the same place by
  // beat 7's first card — the slot is on the way.
  tutHop: [
    {
      id: 'hop-go',
      line: 'Head east to the earthen deck',
      // The first place-card of the chain, so it is the one that teaches what the gold marker is.
      hint: 'Follow the gold marker east',
      at: nook(39, 13),
      arrow: true,
      cap: null,
      touch: null,
      done: { sig: 'atSlot' },
      again: null,
    },
    {
      id: 'hop-jump',
      line: 'Jump the gap in the deck',
      hint: 'The slot cut clean through it',
      at: nook(39, 13),
      arrow: true,
      cap: key('jump'),
      touch: lit('#btn-jump'),
      done: { sig: 'beat' },
      again: { keys: 'Press {key} at the edge', touch: 'Tap ⤴️ at the edge' },
      againKey: 'jump',
    },
  ],

  // 7 · UP THE BARK, OFF THE PERCH — climbing. The perch is climb-only, so standing on it proves
  // the climb; the server credits the beat (`drill perch`) the first time the player is back down
  // at deck level. THE TREE CALLING took the glide out of this beat (it is the tree squirrel's
  // now, earned after chapter 9), so the third card is the way down, not the glide.
  tutClimb: [
    {
      // THE CARD THAT NAMES THE COMMAND. It used to read "Walk into the trunk" over a lit W, which
      // is the auto-latch and not a command a player can be told: W walks you forward everywhere
      // else. Interact latches now (main.js climbCommandTarget), so the cap is the Interact key on
      // a keyboard and the ✋ pill on touch, and the place is the deck tile at the trunk's foot, the
      // one the grab tops out from. Pushing into the bark still works; it is simply not the thing
      // the card has to teach.
      id: 'climb-latch',
      line: 'Grab the trunk by the perch',
      hint: 'The scratched bark past the gap',
      // (41,13), the deck tile SOUTH of the trunk's corner that tops out (fix/climbing: the tree
      // stands free at 40..41, 11..12 so a climber can go all the way round it, and the perch is
      // diagonal to that corner at 42,13; shared/dungeon.js generateFirstHollow). It was (42,13),
      // which is the perch itself now.
      at: nook(41, 13),
      arrow: true,
      cap: key('interact'),
      touch: lit('#interact-hint', '#btn-interact'),
      done: { sig: 'climb', on: 1 },
      again: { keys: 'Stand at the bark, then {key}', touch: 'Stand at the bark, then tap ✋' },
      againKey: 'interact',
    },
    {
      id: 'climb-up',
      line: 'Climb up onto the perch',
      hint: 'The flat top above the deck',
      // The cell the grab from (41,13) actually tops out onto. test/coach.mjs derives it from the
      // column rather than trusting this number, so the two cannot drift.
      at: nook(42, 13),
      arrow: true,
      cap: cross('up'),
      touch: wedge('up'),
      done: { sig: 'climb', on: 0, minElev: 4 },
      // THE REPHRASE NAMES THE LAST MOVE (fix/climbing). Holding up climbs to the top and stops
      // at the lip, hands on the edge: nothing carries a climber onto the perch by itself any more
      // (owner, live: "forcing you to dismount onto the platform"). Getting off is the player's own
      // move, jump at the lip, and the climb cue stands that key on the perch while you hang there
      // (climbcue.js setClimbLip). So the card's second try says exactly that.
      again: { keys: 'At the top, press {key} to pull yourself up', touch: 'At the top, tap ⤴️ to pull yourself up' },
      againKey: 'jump',
    },
    {
      // THE WAY DOWN. The plan (§2.5) wrote this card as "Climb back down the bark" on the down
      // key, and the engine cannot do that from here: a latch needs headroom above the feet
      // (server latchClimb, `col.top > feet + STEP_MAX`), and on the perch the feet ARE the
      // column's top, so a climber can go up this trunk but never grab it from above. The one way
      // off is the hop the old glide card already taught, minus the hold: a 3 u drop onto the deck,
      // billed by the non-lethal fall formula. So the card teaches that, honestly, and the id says
      // what it is for. `at` is the deck cell beside the perch, back toward the nook, the nearest landing.
      id: 'climb-down',
      line: 'Hop back down to the deck',
      hint: 'The deck below the perch',
      at: nook(41, 13),
      arrow: true,
      cap: key('jump'),
      touch: lit('#btn-jump'),
      done: { sig: 'beat' },
      again: { keys: 'Step toward the deck and press {key}', touch: 'Push toward the deck and tap ⤴️' },
      againKey: 'jump',
    },
  ],

  // 8 · MANNERS — emotes. Emotes ride /chat slash commands, so the server parses the signal out
  // of the command; on this side the two cards are simply "open the palette" and "press wave".
  tutWave: [
    {
      id: 'wave-open',
      line: 'Open the emotes',
      cap: { kind: 'ui', label: '😊' },
      touch: lit('#btn-emote', '#btn-drawer'),
      done: { sig: 'window', id: 'emote-palette' },
      again: { keys: 'Click 😊 by the hotbar', touch: 'tap ☰ then 😊', phone: 'tap 😊 by the 💬' },
    },
    {
      id: 'wave-do',
      line: 'Wave',
      cap: { kind: 'ui', label: '👋' },
      touch: lit('#emote-palette [data-emote="wave"]'),
      done: { sig: 'beat' },
      again: { keys: 'Pick 👋 Wave from the list', touch: 'Pick 👋 Wave from the list' },
    },
  ],

  tutForage: [
    {
      id: 'forage-pick',
      line: 'Pick berries from the bush',
      cap: key('interact'),
      touch: lit('#interact-hint', '#btn-interact'),
      done: { sig: 'beat' },
      again: { keys: 'Stand at a bush, then {key}', touch: 'Stand at a bush, then tap ✋' },
      againKey: 'interact',
    },
  ],

  tutTrade: [
    {
      id: 'trade-talk',
      line: 'Talk to Tansy',
      // OPTIONAL, because talking is the way to the lesson, not the lesson: the beat is the sale,
      // and a player who sells from the pack (I, at her barrow) without opening her window has done
      // it. Without this they lost the send-off card, because the beat ended under this one.
      optional: true,
      cap: key('interact'),
      touch: lit('#interact-hint', '#btn-interact'),
      done: { sig: 'shop', key: 'tansy' },
      again: { keys: 'Stand at her barrow, then {key}', touch: 'Stand at her barrow, then tap ✋' },
      againKey: 'interact',
    },
    {
      id: 'trade-sell',
      line: 'Sell a berry',
      cap: { kind: 'mouse', mode: 'left' },
      // Her window is a bag (ui.js renderShop): the Red Berry's tile in YOUR PACK lights first, and
      // once it is picked, the Sell 1 under the grids (first visible wins, applyLit, so one card
      // walks the two presses). With no berry left to sell, the Red Berry in HER stock, then its
      // Buy. With her window shut, the ✋ that reopens it (touch only).
      touch: lit('#win-npc .shop-sell-go[data-base="redBerry"]', '#win-npc .shop-sell[data-base="redBerry"]',
        '#win-npc .shop-buy-go[data-base="redBerry"]', '#win-npc .shop-buy[data-base="redBerry"]',
        '#interact-hint', '#btn-interact'),
      // NO BERRY, NOT STUCK. A squirrel who ate theirs in the mouse fight, or sold them before this
      // beat began, opens her window to find no Red Berry in their pack. While the pack pane is on
      // screen without one, the card says what to do instead (`lack`, see render): buy one from her
      // and sell it back. Any sale at all completes the beat on the server (game.js handleSell).
      lack: { within: '#win-npc .shop-sell-box', sel: '#win-npc .shop-sell[data-base="redBerry"]', line: 'Buy a berry, then sell it' },
      done: { sig: 'beat' },
      again: { keys: 'Click the Red Berry in your pack, then Sell 1', touch: 'Tap the Red Berry in your pack, then Sell 1' },
    },
  ],

  tutChest: [
    {
      id: 'chest-open',
      line: 'Open the chest',
      hint: 'By the path back to Burrnip',
      at: nook(11, 26),
      arrow: true,
      cap: key('interact'),
      touch: lit('#interact-hint', '#btn-interact'),
      done: { sig: 'beat' },
      again: { keys: 'Stand at the chest, then {key}', touch: 'Stand at the chest, then tap ✋' },
      againKey: 'interact',
    },
  ],

  tutStash: [
    {
      id: 'stash-open',
      line: 'Open the knothole',
      hint: "By Burrnip's den: your Hollow",
      at: nook(13, 13),
      arrow: true,
      // OPTIONAL for the same reason as "Talk to Tansy": the lesson is the tuck, and a deposit made
      // some other way (the pack's Deposit button at the door) must still count.
      optional: true,
      cap: key('interact'),
      touch: lit('#interact-hint', '#btn-interact'),
      done: { sig: 'hollow' },
      again: { keys: 'Stand at the knothole, then {key}', touch: 'Stand at the knothole, then tap ✋' },
      againKey: 'interact',
    },
    {
      id: 'stash-tuck',
      line: 'Tuck your loot away',
      cap: { kind: 'ui', label: 'Empty your cheeks' },
      // "Empty your cheeks" (ui.js drawHollowHoard), and with nothing it would move (everything on the
      // hotbar or pinned) a filled pack tile, which tucks that one thing away on a click or a tap.
      touch: lit('#win-npc .hollow-empty:not([disabled])', '#win-npc .hollow-pane.is-pack .inv-slot[data-filled]',
        '#interact-hint', '#btn-interact'),
      done: { sig: 'beat' },
      again: { keys: 'Click Empty your cheeks', touch: 'Tap Empty your cheeks' },
    },
  ],

  tutBoard: [
    {
      id: 'board-door',
      line: 'Go through the portal',
      hint: "By Burrnip's den: it's open now",
      at: nook(8, 13),
      arrow: true,
      cap: key('interact'),
      touch: lit('#interact-hint', '#btn-interact'),
      done: { sig: 'left' },   // main.js: standing in any place that is not the nook
      again: { keys: 'Stand in the ring, then {key}', touch: 'Stand in the ring, then tap ✋' },
      againKey: 'interact',
    },
    {
      id: 'board-find',
      line: 'Find the job board',
      hint: 'In the Great Drey, near where you arrive',
      at: drey(62, 72),
      arrow: true,
      // OPTIONAL like "Talk to Tansy": the lesson is the job, however the board came to be open.
      optional: true,
      cap: key('interact'),
      touch: lit('#interact-hint', '#btn-interact'),
      done: { sig: 'board' },
      again: { keys: 'Stand at the board, then {key}', touch: 'Stand at the board, then tap ✋' },
      againKey: 'interact',
    },
    {
      id: 'board-take',
      line: 'Take a job',
      beside: true,            // every notice has its own Accept: the card stands beside the board, not on a job
      at: drey(62, 72),
      cap: { kind: 'ui', label: 'Accept' },
      touch: lit('#win-npc .job-accept:not([disabled])', '#interact-hint', '#btn-interact'),
      done: { sig: 'beat' },
      again: { keys: 'Click Accept on any job', touch: 'Tap Accept on any job' },
    },
  ],
};

// The order the chain runs in. Used to resolve "which beat is the coach on" when the server
// reports more than one active quest (a board job taken alongside the chain).
export const BEAT_ORDER = ['tutMove', 'tutLook', 'tutDummy', 'tutHunt', 'tutGuard', 'tutWear',
  'tutHop', 'tutClimb', 'tutWave', 'tutForage', 'tutTrade', 'tutChest', 'tutStash', 'tutBoard'];

// ---------------------------------------------------------------------------
// FIELD CARDS — the eleven contextual tips that SURVIVE the retirement (plan §2.6).
// ---------------------------------------------------------------------------
// Same renderer, same dock, same one-at-a-time rule. Where a signal exists the card completes on
// it; otherwise the ✕ dismisses it. They are one-shot per player, latched under the SAME
// `sqTut_<id>` localStorage keys the tips used, so a returning player is not re-taught.
//
// Every entry ships a {keys, touch} pair, and no touch string may name a key, a click or a
// modifier — test/tiptouch.mjs audits this table the way it used to audit the tip call sites.
export const FIELD = {
  heal: {
    keys: '❤️ Low health! Press 3–5 to eat a berry from your hotbar.',
    touch: '❤️ Low health! Tap a berry slot on your hotbar to eat.',
  },
  hotbar: {
    keys: '🍓 Berries go on your hotbar. Drag one to a slot, then press 3–5 to eat it.',
    touch: '🍓 Berries go on your hotbar. Tap ☰ then 🎒, drag one to a slot, then tap it to eat.',
  },
  professions: {
    keys: '⚒️ A crafting material! Open your professions tab to see what it makes.',
    touch: '⚒️ A crafting material! Tap ☰ then ⚒️ to see what it makes.',
  },
  // TREEHOUSE DREY: the arrival card now teaches the verb the town is built around. A player
  // reaching the Drey has just climbed a bark column in the nook, and the first thing in front
  // of them here is the Welcome Tree's trunk, three units up onto Sorrel's ring. The line also
  // promises the walker a way, because every service in town still has stairs to it.
  dreyarrive: {
    keys: '🌳 The Drey lives in the trees. Press F at any trunk to climb it. Every stair still leads up, if you would rather walk.',
    touch: '🌳 The Drey lives in the trees. Steer into any trunk to climb it. Every stair still leads up, if you would rather walk.',
  },
  shrine: {
    keys: '⛲ A shrine. Offer acorns here for a blessing that helps the whole world.',
    touch: '⛲ A shrine. Offer acorns here for a blessing that helps the whole world.',
  },
  social: {
    keys: '🐿️ Another sqwirl! Party up to share kill XP and quest credit.',
    touch: '🐿️ Another sqwirl! Party up to share kill XP and quest credit.',
  },
  death: {
    keys: '💀 Down but not out. You respawn back in town and keep all your gear.',
    touch: '💀 Down but not out. You respawn back in town and keep all your gear.',
  },
  boss: {
    keys: '👑 A boss! Watch for the red telegraph rings on the ground and step out of them.',
    touch: '👑 A boss! Watch for the red telegraph rings on the ground and step out of them.',
  },
  dash: {
    keys: '🕳️ Burrow Dash: a short burst the way you face. Great for closing a gap.',
    touch: '🕳️ Burrow Dash: a short burst the way you face. Great for closing a gap.',
  },
  flip: {
    keys: '🤸 Jump again in the air to flip. It takes you up a ledge a jump cannot reach.',
    touch: '🤸 Jump again in the air to flip. It takes you up a ledge a jump cannot reach.',
  },
  walljump: {
    keys: '🧗 Wall-jump! Kick between close climbable trunks to chimney-climb upward.',
    touch: '🧗 Wall-jump! Kick between close climbable trunks to chimney-climb upward.',
  },
  // The sprint lesson has TWO call sites (the touch ring and the keyboard bind) carrying one
  // lesson — before the {keys,touch} seam existed they were two ids in two vocabularies and a
  // hybrid device could burn both. One id, two strings, resolved at display time.
  sprint: {
    keys: '💨 Holding sprint drains the stamina bar. Let it refill or you\'ll slow down.',
    touch: '💨 Sprinting! Push the stick to the edge of its ring to run, ease back in to walk. It drains the stamina bar.',
  },
  periscope: {
    keys: '🔭 Pick a zone you have visited, then Travel to fast-warp there.',
    touch: '🔭 Pick a zone you have visited, then Travel to fast-warp there.',
  },
};

export const ASIDE = {
  id: 'walkover',
  acorn: { line: 'Walk over acorns to pocket them', hint: 'Acorns are coin' },
  loot: { line: 'Walk over drops to grab them' },   // hint: the item's name, "Red Berry on the ground"
  done: ['acorn', 'pickup'],
};
export const ASIDE_SHOW_U = 6;   // three tiles: close enough that walking over it is the obvious move
export const ASIDE_HIDE_U = 9;   // …and it stays up until the thing is well behind you (no flicker at the edge)
export const ASIDE_FIGHT_U = 4;  // a live enemy this close is a fight, and the fight's card wins
// Pure, for test/coach.mjs: what the aside should show right now, or null.
//   beat, n     the coach's beat and the server's count for it (null when unknown or held)
//   latched     this character has had the lesson
//   thing       the nearest walk-over thing {kind:'acorn'|'loot', d, …} or null
//   showing     the aside is on screen now (the hide distance applies)
export function asideWants({ beat, n, latched, windowOpen, fighting, thing, showing }) {
  if (latched || windowOpen || fighting || !thing || !beat) return null;
  const at = BEAT_ORDER.indexOf(beat), hunt = BEAT_ORDER.indexOf('tutHunt');
  if (at < 0 || at < hunt || (at === hunt && !((Number(n) || 0) >= 1))) return null;
  return thing.d <= (showing ? ASIDE_HIDE_U : ASIDE_SHOW_U) ? thing : null;
}

// ---------------------------------------------------------------------------
// THE PREDICATE BUS
// ---------------------------------------------------------------------------
// `matches(done, sig, data)` is the whole of "did the player do the thing". It is a pure
// function over plain data so the ten beats can be walked in a test without a browser, a
// socket, or a clock.
export function matches(done, sig, data = {}) {
  if (!done || done.sig !== sig) return false;
  switch (sig) {
    case 'move': return done.dir === data.dir;
    case 'near': return !done.type || done.type === data.type;
    case 'window': return done.id === data.id;
    // A shopkeeper's window opening (net.js, on the `shop` frame): whose shop, by NPC key.
    case 'shop': return !done.key || done.key === data.key;
    // The Hollow window opening (net.js, on the `bank` frame), at any door.
    case 'hollow': return true;
    case 'climb':
      if (done.on !== undefined && Number(done.on) !== Number(data.on)) return false;
      if (done.minElev !== undefined && !((data.elev || 0) >= done.minElev)) return false;
      return true;
    case 'accept': return !done.id || done.id === data.id;
    // A zoom is a DISTANCE, not a moment: `travel` is the machine's running total for the live
    // card (see `note`), so a slow scroll gets there as surely as one big pinch.
    case 'zoom': return (Number(data.travel) || 0) >= (Number(done.min) || 0);
    default: return true;
  }
}

export const STUCK_MS = 60000; // 60 s of FOCUSED play — see `tick`

export function resumeIndex(list, saved, progress) {
  const cards = Array.isArray(list) ? list : [];
  let i = Math.max(0, Math.min(Number(saved) || 0, Math.max(0, cards.length - 1)));
  if (progress && (Number(progress.n) || 0) < (Number(progress.need) || 1)) {
    const proof = cards.findIndex((c) => c && c.step);
    if (proof >= 0 && i > proof) i = proof;
  }
  return i;
}

// How long the look frame waits before it is asked for AGAIN from a later card while the server's
// count is still short: long enough that a frame already in flight is answered first (the server
// replies in one round trip), short enough that a player who turns the camera again is heard.
export const STEP_RESEND_MS = 2000;

export const INTRO_BEAT = 'tutMove';
export function createIntroGate({ read = () => false, write = () => {} } = {}) {
  let open = false;
  let settled = false; // this session has already decided — shown, or found already-seen
  return {
    get open() { return open; },
    // The `quests` sync. Returns the quest to show, ONCE, or null every other time.
    sync(q) {
      if (settled || open) return null;
      const quest = ((q && q.active) || []).find((a) => a && a.id === INTRO_BEAT);
      if (!quest) return null;                 // not carrying it: a returning player, mid-chain
      settled = true;
      if (read()) return null;                 // this character has been given it before
      write();                                 // latch BEFORE showing: a crash mid-read is not a re-teach
      open = true;
      return quest;
    },
    // "Got it", Enter/Space, a tap — or the first step the player takes. True only if this call
    // is what closed it, so the caller can close the window without tracking that itself.
    dismiss() {
      if (!open) return false;
      open = false;
      return true;
    },
  };
}

// ---------------------------------------------------------------------------
// createCoach() — the state machine. No DOM, no storage, no network, no clock of its own.
// ---------------------------------------------------------------------------
export function createCoach({ table = COACH, order = BEAT_ORDER } = {}) {
  let beat = null;         // the beat id whose cards we are on
  let idx = 0;             // sub-card cursor within that beat
  let beatDone = false;    // the server has moved this beat to done
  let stuckMs = 0;         // focused-play milliseconds on the CURRENT card
  let again = false;       // the one rephrase has been swapped in
  let flash = 0;           // ms left on the ✓ flip
  let flashCard = null;    // the card the ✓ belongs to — the one just COMPLETED, not the next one
  let stepSent = null;     // the coach-frame step already sent for the live card
  let stepAt = -Infinity;  // when a coach frame last went out for this beat (caller's clock)
  let progress = null;     // the server's {n, need} for this beat, or null (unknown / done)
  const stall = createStallClock(); // the beat-level "no progress for 60 s" clock (stall.js)
  let zoomTravel = 0;      // zoom steps summed on the live card (see `note`, and matches' 'zoom')

  const cards = () => (beat && table[beat]) || [];
  const cur = () => {
    const list = cards();
    return idx < list.length ? list[idx] : null;
  };

  function resetCard() { stuckMs = 0; again = false; stepSent = null; zoomTravel = 0; }

  function advance() {
    // THE ✓ BELONGS TO THE CARD THE PLAYER JUST FINISHED. Flipping the NEXT card's cap to a ✓
    // for 600 ms — which is what happens if you only bump the cursor — congratulates the player
    // on a control they have not touched yet, and reads as the strip glitching. So the completed
    // card is held for the flash and the renderer draws THAT, ticked; the cursor has already
    // moved underneath, so every predicate is live the whole time and nothing can be missed.
    flashCard = cards()[idx] || null;
    idx += 1;
    resetCard();
    flash = 600;
  }

  return {
    // ── introspection ──────────────────────────────────────────────────────
    get beat() { return beat; },
    get index() { return idx; },
    get stuck() { return again; },
    get flashing() { return flash > 0; },
    // The card the ✓ is for, while the flash lasts. Null once it has expired.
    get flashCard() { return flash > 0 ? flashCard : null; },
    get done() { return beatDone && !cur(); },
    card: cur,
    cards,
    // The line as it should read RIGHT NOW: the card's own line, or its one rephrase once the
    // stuck timer has fired. Device resolution happens in the renderer, not here.
    text() {
      const c = cur();
      if (!c) return null;
      if (again && c.again) return c.again;
      return c.line;
    },

    // ── the server's `quests` sync is the only thing that moves the BEAT ───
    // `activeIds` is what the sync says is active; `doneIds` the beats it reports finished.
    // A beat that vanishes from `active` while its last card is `postBeat` keeps showing that
    // card (the Accept and the send-off both live past their beat's end, by design).
    setBeat(id) {
      if (id === beat) return false;
      if (!id && cur()?.postBeat) return false; // hold the post-beat card
      beat = id && table[id] ? id : null;
      idx = 0;
      beatDone = false;
      progress = null;
      stepAt = -Infinity;
      flash = 0;
      flashCard = null;
      resetCard();
      return true;
    },
    // A DIFFERENT CHARACTER. Everything the cursor knows belongs to the squirrel it was walking,
    // so a new one starts from nothing: no beat, and in particular no `beat` note for the old
    // squirrel's beat leaving `active`, which is not a completion (syncQuests' character check).
    drop() {
      beat = null;
      idx = 0;
      beatDone = false;
      flash = 0;
      flashCard = null;
      progress = null;
      stepAt = -Infinity;
      resetCard();
    },
    // Restore a sub-card cursor (a reload resumes at the first un-done card of the CURRENT beat
    // rather than restarting it — worst case a player re-presses W/S/A/D).
    // The saved value is RECONCILED against the server's count (`resumeIndex`), so a stale or
    // foreign cursor can never skip the card that proves the beat.
    resume(i) {
      idx = resumeIndex(cards(), i, progress);
      resetCard();
    },
    // The server's count for the live beat, off every quests sync: {n, need}, or null when the
    // beat is not in `active` (done and held for a post-beat card) or not known yet.
    setProgress(p) {
      progress = p && Number.isFinite(Number(p.n)) ? { n: Number(p.n), need: Number(p.need) || 1 } : null;
    },
    get progress() { return progress; },

    // ── the predicate bus ──────────────────────────────────────────────────
    // Returns true when THIS signal completed the live card. `sig === 'beat'` also latches
    // beatDone, so a card whose predicate is the beat's own completion is satisfied by the
    // server and by nothing else.
    note(sig, data = {}) {
      if (sig === 'beat') beatDone = true;
      // ZOOM ACCUMULATES PER CARD. resetCard clears the total on every advance, so zooming done
      // while an earlier card was live can never pre-fill the zoom card: the player sees the card,
      // and then zooms.
      if (sig === 'zoom') {
        zoomTravel += Math.abs(Number(data.step) || 0);
        data = { ...data, travel: zoomTravel };
      }
      const c = cur();
      if (!c) return false;
      if (matches(c.done, sig, data)) { advance(); return true; }
      // An OPTIONAL sub-card is skipped the moment a LATER card in this beat is satisfied —
      // a player who walked past the dummy should not be pinned to it.
      if (c.optional) {
        const list = cards();
        for (let j = idx + 1; j < list.length; j++) {
          if (matches(list[j].done, sig, data)) { idx = j; advance(); return true; }
        }
      }
      return false;
    },

    // ── the stuck timer ────────────────────────────────────────────────────
    // `dt` is FOCUSED milliseconds: the caller withholds time while a window is open, the tab
    // is hidden or the player is dead. Nothing here can ever advance a card — the only thing
    // 60 s buys is a harder pulse and one rephrase.
    tick(dt, paused = false) {
      let changed = false;
      if (flash > 0) {
        flash = Math.max(0, flash - dt);
        if (flash === 0) { flashCard = null; changed = true; } // the ✓ expiring is a render, too
      }
      // THE STALL CLOCK (stall.js). Its progress signature is the beat, the card and the server's
      // count, so finishing a card or landing a kill restarts it; it runs on the same focused time
      // as the rephrase below and is paused by the same things. Crossing 60 s puts up the card's
      // quiet "Stuck?" line (render) and changes nothing else.
      if (stall.observe(cur() ? `${beat}|${idx}|${progress ? progress.n : '-'}` : null)) changed = true;
      if (stall.tick(dt, paused)) changed = true;
      if (paused || again || !cur()) return changed;
      stuckMs += dt;
      if (stuckMs >= STUCK_MS) { again = true; return true; }
      return changed;
    },
    // True once the live beat has seen no progress for STALL_MS of focused play.
    get stalled() { return stall.stalled && !!cur(); },
    get stallMs() { return stall.ms; },

    // ── RESET THIS STEP — the stall hint's one action ──────────────────────
    // Tutorial beats cannot be abandoned (the nook's door is bolted until the chain is done), so a
    // stuck player is offered this instead: the beat is re-armed from its first card, and the
    // caller asks the server to re-issue the beat's quest state ({t:'qreset'}, quests.js
    // resetTutorialStep). A beat the server already reports DONE, held only for its post-beat card
    // (the Accept), has nothing left on the server to re-issue, so it re-arms at that card.
    // Returns {beat, held} for the caller, or null when there is no beat to reset.
    reset() {
      if (!beat) return null;
      const list = cards();
      const held = !progress && !!cur()?.postBeat;
      idx = held ? Math.max(0, list.findIndex((c) => c.postBeat)) : 0;
      if (!held) beatDone = false;
      flash = 0;
      flashCard = null;
      stepAt = -Infinity;
      resetCard();
      stall.observe(`${beat}|${idx}|reset`);
      stall.restart();
      return { beat, held };
    },

    // ── the one client→server frame (main.js sends it; this module never imports net) ──
    // True at most ONCE per live card while that card is the one that proves the beat, so a look
    // card cannot spam the wire. AND, past that card, true again (no more than every
    // STEP_RESEND_MS on the caller's clock) for as long as the server's count is KNOWN to be
    // short: a frame lost in flight, or a cursor that got past the card some other way, must not
    // be able to strand the beat. Unknown progress keeps the strict once-per-card rule.
    wantsStep(step, now = 0) {
      const c = cur();
      if (!c) return false;
      if (c.step === step) {
        if (stepSent === step) return false;
        stepSent = step;
        stepAt = now;
        return true;
      }
      const list = cards();
      const proof = list.findIndex((x) => x && x.step === step);
      if (proof < 0 || idx < proof) return false;
      if (!progress || progress.n >= progress.need) return false;
      if (now - stepAt < STEP_RESEND_MS) return false;
      stepAt = now;
      return true;
    },

    // The chain position, for the tracker/journal and for the tests.
    position() { return beat ? order.indexOf(beat) : -1; },
  };
}

// ===========================================================================
// THE RENDERER — everything below this line is DOM, and every entry point is
// guarded so the module can be imported headlessly by test/coach.mjs.
// ===========================================================================
const hasDom = () => typeof document !== 'undefined' && !!document.body;
const el = (id) => (hasDom() ? document.getElementById(id) : null);

const machine = createCoach();
let litNodes = [];
let fieldCard = null;      // {id, text} while a field card is on screen
let lastTickAt = 0;
const SUB_KEY = (name, id) => `sqCoach_${name}_${id}`;

// Restore the sub-card cursor for a beat this character is re-entering this session.
function readSub(id) {
  const name = store.me?.name;
  if (!name) return 0;
  try { return Number(sessionStorage.getItem(SUB_KEY(name, id))) || 0; } catch { return 0; }
}
function writeSub(id, i) {
  const name = store.me?.name;
  if (!name) return;
  try { sessionStorage.setItem(SUB_KEY(name, id), String(i)); } catch { /* private mode — this session only */ }
}

// ── the lit control on touch ────────────────────────────────────────────────
// ONE class, `.coach-lit`, added and removed by this module and by nothing else. The HUD's own
// layout registry never moves for it: lighting a control is a paint, not a reflow.
function clearLit() {
  for (const n of litNodes) {
    n.classList.remove('coach-lit');
    n.removeAttribute('data-coach-wedge');
  }
  litNodes = [];
}
const BOTH_DEVICES = ['#win-', '#emote-palette', '#hotbar '];
const litsOnDesktop = (sel) => BOTH_DEVICES.some((p) => sel.startsWith(p));

// A lit control below the fold of its own scrolling box is not lit for anybody: on a phone held sideways 👋 Wave
// sat 100 px under the emote menu's foot. It is brought into view ONCE as it lights, by the box's own scroll and
// never the page's; after that the scroll is the player's.
let broughtIn = null;
function bringIn(node) {
  if (broughtIn === node) return;
  broughtIn = node;
  for (let box = node.parentElement; box && box !== document.body; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
    const b = box.getBoundingClientRect(), r = node.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += (r.top + r.bottom - b.top - b.bottom) / 2;
    return;
  }
}
function applyLit(card) {
  clearLit();
  if (!hasDom() || !card || !card.touch) return;
  const touch = document.body.classList.contains('touch');
  // The first VISIBLE selector wins. That is how "☰ lit → 🎒 lit" is one card: while the drawer
  // is shut the 🎒 has no box, so the handle lights; once it is open the item does.
  for (const sel of card.touch.sel) {
    if (!touch && !litsOnDesktop(sel)) continue;
    let node = null;
    try { node = document.querySelector(sel); } catch { node = null; }
    if (!node || !node.offsetParent) continue;
    node.classList.add('coach-lit');
    if (card.touch.wedge) node.setAttribute('data-coach-wedge', card.touch.wedge);
    litNodes.push(node);
    bringIn(node);
    return;
  }
  broughtIn = null;
}

const ARROW = { up: '↑', down: '↓', left: '←', right: '→' };
const CROSS_ACTION = { up: 'moveUp', down: 'moveDown', left: 'moveLeft', right: 'moveRight' };
const CROSS_ORDER = [['up'], ['left', 'down', 'right']];

function capHtml(cap, ticked) {
  if (!cap) return '';
  const on = ticked ? ' is-done' : '';
  if (cap.kind === 'cross') {
    const rows = CROSS_ORDER.map((row) => `<div class="cc-row">${row.map((d) => {
      const label = keyName(BIND[CROSS_ACTION[d]]);
      const hot = d === cap.dir ? ' is-lit' : '';
      return `<span class="ccap${hot}">${escapeHtml(ticked && hot ? '✓' : label)}</span>`;
    }).join('')}</div>`).join('');
    const twin = CROSS_ORDER.map((row) => `<div class="cc-row">${row.map((d) => {
      const hot = d === cap.dir ? ' is-lit' : '';
      return `<span class="ccap is-arrow${hot}">${ARROW[d]}</span>`;
    }).join('')}</div>`).join('');
    return `<div class="coach-cross${on}">${rows}</div><div class="coach-cross is-twin${on}">${twin}</div>`;
  }
  const label = cap.label !== undefined ? cap.label : keyName(BIND[cap.action]);
  if (cap.kind === 'hold') {
    // The one thing a keycap cannot say by itself is HOW LONG. The rim draws it; the sublabel
    // states it, so the distinction survives prefers-reduced-motion and a 34px strip alike.
    return `<span class="ccap is-single is-hold is-lit${on}">${escapeHtml(ticked ? '✓' : label)}`
      + '<span class="ccap-sub">hold</span><span class="ccap-rim"></span></span>';
  }
  if (cap.kind === 'mouse') {
    const glyph = cap.mode === 'rdrag' ? '🖱' : '🖱';
    const sub = cap.mode === 'rdrag' ? 'right-drag' : (cap.mode === 'wheel' ? 'scroll' : 'click');
    return `<span class="ccap is-single is-mouse is-lit${on}">${ticked ? '✓' : glyph}<span class="ccap-sub">${sub}</span></span>`;
  }
  // `cap.also` — a SECOND true home for the same control, drawn beside the cap rather than as a
  // second cap. The attack beat is the only user: key 1 and a left click both swing, both are on
  // screen (the hotbar's slot 1 is lit in place), and telling a player only one of them is a lie
  // by omission. It is deliberately NOT a `.ccap.is-lit` — there is still exactly ONE lit thing.
  const also = cap.also && !ticked
    ? `<span class="ccap-also" aria-hidden="true">🖱<span class="ccap-sub">${escapeHtml(cap.also)}</span></span>`
    : '';
  return `<span class="ccap is-single is-lit${on}">${escapeHtml(ticked ? '✓' : label)}</span>${also}`;
}

// ── the touch glyph ─────────────────────────────────────────────────────────
// THE PHONE HALF OF THE SEAM, and it used to be nothing at all: `body.touch #coach .coach-caps`
// was display:none, so a phone card was a bare line of words and the only thing carrying WHICH
// control was a wedge on a stick the player had not looked at yet. The card now draws a PICTURE
// OF THE REAL CONTROL — the stick with the required heading filled in, or the face of the button
// that is blinking — so the card and the lit control on screen are visibly one instruction.
//
// The glyph is DERIVED from the card's own touch target wherever it can be (the wedge direction,
// or the button's own emoji, which is the same character the button wears in index.html), so a
// card cannot end up with a glyph that disagrees with the control it lights. `tglyph` is the
// explicit override for the handful the selector cannot name — and for `look-drag`, the one card
// whose control is the whole screen.
const TOUCH_GLYPH = [
  ['#btn-attack', '⚔️'], ['#btn-block', '🛡️'], ['#btn-jump', '⤴️'], ['#btn-dash', '🕳️'],
  ['#btn-lock', '🎯'], ['#btn-interact', '✋'], ['#interact-hint', '✋'],
  ['#btn-emote', '😊'], ['#emote-palette', '👋'],
  ['#touch-menu', '🎒'], ['#btn-drawer', '☰'],
  ['#win-inventory', '🎒'], ['#win-npc .shop-', '💰'], ['#win-npc .hollow-', '🎒'], ['#win-npc', '📜'],
  ['#rot-strip', '🔄'],
];
function touchGlyphHtml(card, ticked) {
  if (!card) return '';
  if (ticked) return '<span class="ctouch" aria-hidden="true">✓</span>';
  // `look-drag` is the one card whose control is the WHOLE non-UI screen, so there is nothing to
  // point at. The drag glyph is a finger over a ↔ — a picture of the gesture rather than of a
  // control — and it is drawn from a sentinel rather than a class name off the card, so nothing
  // from the table can ever reach a class attribute.
  if (card.tglyph === 'drag') return '<span class="ctouch is-drag" aria-hidden="true">👆</span>';
  if (card.tglyph) return `<span class="ctouch" aria-hidden="true">${escapeHtml(card.tglyph)}</span>`;
  const t = card.touch;
  if (!t) return '';
  if (t.wedge) {
    const deg = { up: 0, right: 90, down: 180, left: 270 }[t.wedge] ?? 0;
    return `<span class="ctouch is-stick" aria-hidden="true" style="--wedge:${deg}deg"></span>`;
  }
  for (const sel of t.sel) {
    const hit = TOUCH_GLYPH.find(([p]) => sel.startsWith(p));
    if (hit) return `<span class="ctouch" aria-hidden="true">${hit[1]}</span>`;
  }
  return '';
}

// ── the distance variant ────────────────────────────────────────────────────
// A card with a `far` block has TWO sets of clothes for ONE predicate: past `far.tiles` from
// `far.npc` the instruction is a PLACE (arrow, no cap — there is no key that gets you across a
// room), inside it the instruction is a KEY. `look-talk` is the only user, and it is the fix for
// "look around 1/1 — unclear how to complete": the card that used to say "Talk to Burrnip" while
// he was forty tiles away and out of frame now says "Go find Burrnip" with an arrow until you
// are standing at him.
//
// The distance is read HERE rather than pushed in by main.js because coach.js already imports
// state.js and reads `store.me` for the stuck clock — one reader, no new seam. `store.npcs` is
// keyed by server id and carries the flat `key` on `data`, the same lookup minimap.js's
// findNpcByKey does (not imported: minimap.js imports ui.js, and this module stays a leaf).
const TILE_UNITS = 2; // shared/dungeon.js TILE. Copied rather than imported to keep the leaf.
let farNow = false;
function farFor(card) {
  if (!card || !card.far || !hasDom()) return false;
  const me = store.me;
  if (!me || typeof me.x !== 'number') return false;
  for (const rec of store.npcs.values()) {
    if (rec?.data?.key !== card.far.npc) continue;
    const p = rec.entity?.group?.position;
    if (!p) return false;
    return Math.hypot(p.x - me.x, p.z - me.z) > (card.far.tiles || 6) * TILE_UNITS;
  }
  return false; // he is not in this zone / not spawned yet — say nothing rather than guess
}

// ── the lacking variant ─────────────────────────────────────────────────────
// A card with a `lack` block reads `lack.line` while its window section (`within`) is on screen and
// the thing it would light (`sel`) is not in it. Read off the DOM for the same reason `farFor` reads
// the store: it is a state, polled on the coach's 4 Hz clock, and only a CHANGE re-renders.
const visibleSel = (sel) => { try { const n = document.querySelector(sel); return !!(n && n.offsetParent); } catch { return false; } };
let lackNow = false;
function lackFor(card) {
  if (!card || !card.lack || !hasDom()) return false;
  return visibleSel(card.lack.within) && !visibleSel(card.lack.sel);
}

// ── WHAT A SCREEN READER HEARS ──────────────────────────────────────────────
// The strip is `role="status" aria-live="polite" aria-atomic="true"`, so every card change is
// announced in full and never interrupts — "polite" is always the right urgency here because the
// card only ever changes on the player's OWN action.
//
// The KEYCAPS are `aria-hidden`. A cross read literally is "W A S D up down left right Scamper
// forward", which is the shape of the control announced as if it were the instruction — the exact
// mistake the visual design avoids by dimming the unlit caps. Instead the caps are silent and the
// line carries a short spoken clause after it: "Scamper forward. Press W." Device-resolved, so a
// phone hears the gesture rather than a key it does not have.
function spoken(card) {
  if (!card) return '';
  if (typeof document !== 'undefined' && document.body?.classList.contains('touch')) {
    if (card.touch?.wedge) return `Push the stick ${card.touch.wedge}.`;
    if (!card.touch) return '';
    // The card's own touch REPHRASE is the device-correct restatement of the instruction, so it
    // is what a screen reader hears — "Walk right up, then tap ⚔️", not "use the highlighted
    // control", which is worse than nothing on the one card (beat 2's look) where the drag
    // surface is the whole screen and there is no discrete control to highlight at all.
    const said = card.again ? pickVariant(card.again) : '';
    return said ? `${said}.` : 'Use the highlighted control.';
  }
  const cap = card.cap;
  if (!cap) return '';
  if (cap.kind === 'cross') return `Press ${keyName(BIND[CROSS_ACTION[cap.dir]])}, or the ${cap.dir} arrow.`;
  if (cap.kind === 'mouse') {
    if (cap.mode === 'wheel') return 'Scroll the mouse wheel.';
    return cap.mode === 'rdrag' ? 'Right-drag the mouse.' : 'Left-click.';
  }
  const label = cap.label !== undefined ? cap.label : keyName(BIND[cap.action]);
  if (cap.kind === 'hold') return `Hold ${label}.`;
  if (cap.kind === 'ui') return `Use the ${label} button.`;
  return `Press ${label}.`;
}

const FLOOR_GAP = 18;
const rectOf = (id) => {
  const n = el(id);
  if (!n || !n.offsetParent) return null;
  const r = n.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
};
// hudlayout.js is the ONE registry (see its header). Reading the cluster from it rather than
// from a literal here is what stops this pass going stale the day a surface is added.
function floorTop(card) {
  const touch = document.body.classList.contains('touch');
  const ids = touch
    ? [...HUD_SURFACES.bottomCentre, ...HUD_SURFACES.thumbCluster, ...HUD_SURFACES.thumbStick]
    : HUD_SURFACES.bottomCentre;
  const tops = ids.map(rectOf).filter(Boolean)
    .filter((r) => r.left < card.right && card.left < r.right)   // …in the card's own column
    .map((r) => r.top);
  return tops.length ? Math.min(...tops) : window.innerHeight;
}
// The phone HUD's three docks (hudlayout.js phoneCoachDock). Measuring only: the pill (a floor
// only where it shares the card's column), the lowest edge of the top chrome in that column (the
// tutorial tip's band), and the squirrel. The chat preview is deliberately NOT chrome here: it is
// transient and dodges the card itself (phonehud.js peekBox), so counting it would make the card
// hop every time a line arrived.
function phoneDock(own, h, bottomA) {
  const vh = window.innerHeight;
  const col = (r) => r && r.left < own.right && own.left < r.right;
  const pill = rectOf('interact-hint');
  const bottomPill = col(pill) ? Math.round(vh - pill.top) + FLOOR_GAP : NaN;
  const chrome = [...HUD_SURFACES.upperLeft, ...HUD_SURFACES.topRight, 'compass', 'btn-menu']
    .map(rectOf).filter(Boolean);
  const inCol = chrome.filter(col);
  const chromeBottom = inCol.length ? Math.max(...inCol.map((r) => r.bottom)) : NaN;
  // Every control the card must not land on, wherever it docks. The ability SLOTS rather than
  // #ability-bar: on the arc that element is only the slots' bounding box, and a box that spans
  // half a landscape screen would veto a dock that clears every actual button.
  const controls = [...HUD_SURFACES.thumbCluster, ...HUD_SURFACES.thumbStick, 'hotbar', 'emote-btn']
    .map(rectOf).filter(Boolean);
  for (const n of document.querySelectorAll('#ability-bar .hotslot')) {
    const r = n.offsetParent ? n.getBoundingClientRect() : null;
    if (r && r.width > 0 && r.height > 0) controls.push(r);
  }
  const card = { left: own.left, right: own.right };
  return phoneCoachDock({
    vh, cardH: h, gap: FLOOR_GAP, bottomA, bottomPill, chromeBottom, card,
    player: playerBox({ vw: window.innerWidth, vh }), pill, chrome: [...chrome, ...controls],
  }).bottom;
}

// THE INTERACT PROMPT (#interact-hint: "F: Forage" on a keyboard, the ✋ pill on touch). Every F/✋
// card ("Talk to Burrnip", "Grab the trunk", "Pick berries from the bush", "Talk to Tansy") points at
// it, and the card printed over it: on a 390x844 phone the card at y474-544 and the pill at x267-378
// y506-554, 32 to 48% of the pill (its ✋ included) under the card; on a 1280x720 desktop the centred
// "F: Forage" line (y552-582) all but hidden under the card's foot. The prompt is not part of the
// bottom cluster, so the floor pass never saw it. Now, while it shows in the card's column and the
// card would touch it, the card's foot sits PILL_GAP above it. That is hudlayout.js
// phoneCoachDock's A' dock (the phone HUD's answer to the same overlap) and it inherits that dock's
// priority: the control the card points at outranks the squirrel. The cost is small: on the phone the
// card's top lands at y432, 5 px over the squirrel's feet (meScreen 373-437); on the desktop it clears
// the squirrel. A landscape phone keeps the pill out of the card's column, so nothing there moves.
const PILL_GAP = 6;
function clearPill(own, h, bottom) {
  const pill = rectOf('interact-hint');
  if (!pill || !(pill.left < own.right && own.left < pill.right)) return bottom;
  const vh = window.innerHeight;
  if (vh - bottom <= pill.top || vh - bottom - h >= pill.bottom) return bottom;  // no vertical overlap
  return Math.max(bottom, Math.round(vh - pill.top) + PILL_GAP);
}

// THE WINDOW THE CARD IS ABOUT. "Take the job", "Wear the new piece" and "Sell a berry" light a
// control INSIDE a window, and a window (z 20) covers the card (z 14) by design: the quest-received
// sheet and Burrnip's dialog must be able to. On a phone that hid the card's words completely
// (Tansy's window y249-596 over the card at y474-544 at 390x844). So while the live card's control
// is in an open window that covers the card, the card moves OUT FROM UNDER it: below the window when
// it fits above the controls, else above it when it fits below the top chrome. When neither fits (a
// phone with the ability row up: Tansy's window ends at y600 and the abilities start at y620; a
// desktop where her Sell section has grown three rows) the card is drawn OVER the window
// (`over-window`, z 21) at the first spot that leaves the lit control clear: on the floor (the
// window's foot), just under the lit control, just over it (windowDock, pure, and walked at every
// window height by test/coach.mjs §12). Only with none of those clear, or over the character panel,
// does the card stay under, and the lit control carries the instruction. Below the window the floor is the hotbar rows and the thumb
// buttons only: the stick moves nobody while a window is open (main.js stops the run while
// ui.anyWindowOpen()), so the card may sit over it until the window closes.
const WINDOW_GAP = 6;
let overWindow = false;
function cardWindow() {
  const c = machine.card();
  for (const sel of (c && c.touch && c.touch.sel) || []) {
    const m = /^#(win-[\w-]+|emote-palette)/.exec(sel);
    if (!m) continue;
    const n = el(m[1]);
    if (!n || !n.offsetParent) continue;
    const frame = n.closest('#char-panel') || n;          // the pack is a tab inside the character panel
    const r = frame.getBoundingClientRect();
    // The character panel is the player's own big window, its rail a column of controls top to
    // bottom: the card may move out from under it, never over it (`panel` stops the fallback).
    if (r.width > 0 && r.height > 0) return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, panel: frame !== n };
  }
  if (c) for (const n of document.querySelectorAll('.window')) {
    if (!n.offsetParent) continue;
    const frame = n.closest('#char-panel') || n, r = frame.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, panel: frame !== n };
  }
  return null;
}
// THE DECISION, PURE (test/coach.mjs §12 walks it at every window height). All in viewport px, y
// down. `card` is the card's column {left, right} and `h` its height; `win` the window's box; `floor`
// the top of the controls under the card's column (minus the gap) and `ceil` the bottom of the
// chrome over it (plus the gap); `lit` the lit control's box or null; `panel` true for the
// character panel. Returns {top, over} for the card's box (over: drawn above the window), or null
// to leave the card where it was. In order:
//   below the window, when it fits above the floor;
//   above the window, when it fits under the ceiling;
//   along the FOOT of the panel, on a desk (`foot`, the lowest line a card may end on): the hotbar it covers
//   does nothing while the pack is up, and the card was hidden behind the pack whole;
//   OVER the window (never the panel), at the first of these that leaves the lit control clear:
//   on the floor (the window's foot), just under the lit control, just over it.
// The v45 release run that found the last rung: Tansy's window grows a row per thing in your pack,
// and at 1280x720 with three rows it ran from y160 to y561, leaving no room above or below.
export function windowDock({ card, h, win, floor, ceil, lit = null, panel = false, foot = null, gap = WINDOW_GAP }) {
  if (win.bottom + gap + h <= floor) return { top: win.bottom + gap, over: false };
  if (win.top - gap - h >= ceil) return { top: win.top - gap - h, over: false };
  if (panel) {
    const top = foot === null ? NaN : Math.min(win.bottom + gap, foot - h);
    return top >= win.bottom - 36 && !(lit && lit.top < top + h && top < lit.bottom && lit.left < card.right && card.left < lit.right) ? { top, over: true } : null;
  }
  const clear = (top) => top >= ceil && top + h <= floor
    && !(lit && lit.left < card.right && card.left < lit.right && lit.top < top + h && top < lit.bottom);
  for (const top of [floor - h, lit ? lit.bottom + gap : NaN, lit ? lit.top - gap - h : NaN]) {
    if (Number.isFinite(top) && clear(top)) return { top, over: true };
  }
  return null;
}
function clearWindow(own, h, bottom) {
  overWindow = false;
  const win = cardWindow();
  if (!win) return bottom;
  const vh = window.innerHeight;
  const col = (r) => r && r.left < own.right && own.left < r.right;
  const top = vh - bottom - h;
  if (!col(win) || top >= win.bottom || vh - bottom <= win.top) return bottom;     // not covered
  // A thumb button whose edge only grazes the card's column (the phone's right-hand stack reaches
  // 9 px into it) is not under the card; the card's clipped corner passes it.
  const graze = (r) => Math.min(r.right, own.right) - Math.max(r.left, own.left) < 24;
  const under = [...HUD_SURFACES.bottomCentre.map(rectOf).filter(col),
    ...HUD_SURFACES.thumbCluster.map(rectOf).filter(col).filter((r) => !graze(r))];
  const floor = under.length ? Math.min(...under.map((r) => r.top)) - WINDOW_GAP : vh - WINDOW_GAP;
  const over = [...HUD_SURFACES.upperLeft, ...HUD_SURFACES.topRight].map(rectOf).filter(col);
  const ceil = over.length ? Math.max(...over.map((r) => r.bottom)) + WINDOW_GAP : WINDOW_GAP;
  const lit = litNodes[0] ? litNodes[0].getBoundingClientRect() : null;
  const at = windowDock({ card: own, h, win, floor, ceil, lit, panel: win.panel, foot: document.body.classList.contains('touch') ? null : vh - WINDOW_GAP });
  if (!at) return bottom;
  overWindow = at.over;
  return Math.round(vh - (at.top + h));
}

// The last answer written, so the 4 Hz caller below can be as cheap as a few rect reads: writing
// an unchanged inline style every 250 ms would invalidate layout four times a second forever.
// It memoises `bottom` AND the card's height, because `--coach-top` depends on both — a waypoint
// card growing a hint line moves the toast stack without moving the card's foot.
let lastDock = '';
function dock() {
  const node = el('coach');
  if (!node) return;
  node.style.removeProperty('top'); // the old under-the-tracker offset, and any hud.js wrote
  if (node.style.display === 'none') {
    lastDock = '';
    document.body.style.removeProperty('--coach-top');
    return;
  }
  // Hand back last pass's nudge before measuring — idempotence, the rule every pass in this lane
  // follows. Guarded on there BEING one so the 4 Hz poll does not invalidate layout for nothing.
  if (node.style.transform) node.style.removeProperty('transform');
  const own = node.getBoundingClientRect();
  const h = Math.round(node.offsetHeight);
  let bottom = Math.max(FLOOR_GAP, Math.round(window.innerHeight - floorTop(own)) + FLOOR_GAP);
  // THE PHONE HUD (`?phonehud=new`) weighs the pill, the squirrel and the top band too; the
  // decision is hudlayout.js phoneCoachDock. Without that flag this line is never true.
  if (document.body.classList.contains('phone-hud')) bottom = phoneDock(own, h, bottom);
  else bottom = clearPill(own, h, bottom);
  bottom = clearWindow(own, h, bottom);

  // THE CARD ALSO HAS TO CLEAR WHAT IS ABOVE IT, and until the compact tier it never had to: at
  // 1280x800 the card's top lands at y564 and the quest tracker's foot at y269, so nothing in the
  // upper-left column was ever within 300px of it. Shorten the viewport and the two do meet, and
  // a teaching card over the live objective is the same mistake one row down that put the card on
  // the player's head.
  //
  // THE FIX IS SIDEWAYS, NOT UPWARDS, and that is forced rather than chosen. The card is
  // bottom-anchored with its foot already parked as low as it is allowed to go (`bottom` above is
  // a MINIMUM — the clearance over the controls the player is being told to press), so the only
  // way to move it away from the tracker is to move it away from the tracker's COLUMN. That is
  // the nudge hud.js's layoutCentreBars performs for the hotbar against the thumb buttons, and it
  // is applied here with the same three guards: only obstacles that actually overlap this box
  // count, the travel is exactly the overlap and no more, and it stops at the viewport edge
  // rather than solving one overlap by creating another.
  //
  // The inline transform REPLACES the stylesheet's `translateX(-50%)` rather than composing with
  // it (the trap layoutCentreBars documents), so the nudge is written as a calc off -50%. `rotate`
  // is its own property on #coach, so the quarter-degree tilt survives untouched.
  //
  // DESKTOP ONLY, and that is a scope line rather than a geometry one. `bottom` above is measured
  // from the card's UN-NUDGED column, and on touch the columns either side of centre are the
  // thumb cluster and the stick — so a card pushed sideways there would be standing on a floor
  // computed for where it used to be. The touch arrangement is a shipped, separately-verified
  // layout that this lane is not changing; the tier that needed the nudge (compact) never
  // activates on touch, so gating it here costs that tier nothing.
  const top = window.innerHeight - bottom - h;
  const above = document.body.classList.contains('touch') ? [] : HUD_SURFACES.upperLeft.map(rectOf).filter(Boolean)
    .filter((r) => r.bottom + HUD_GAP > top && r.top < top + h)   // …only what shares this ROW
    .filter((r) => r.left < own.right && own.left < r.right);     // …and only in its own column
  let nudge = 0;
  if (above.length) {
    const want = Math.max(...above.map((r) => r.right)) + HUD_GAP - own.left;
    const room = window.innerWidth - HUD_GAP - own.right;
    nudge = Math.max(0, Math.min(Math.round(want), Math.round(room)));
  }
  if (overWindow && machine.card()?.beside && !document.body.classList.contains('touch')) {
    const win = cardWindow(), want = win ? Math.round(win.left - WINDOW_GAP - own.right) : 0;
    if (want < 0 && own.left + want >= HUD_GAP) { nudge = want; overWindow = false; }
  }

  // THE NUDGE IS RE-ASSERTED BEFORE THE MEMO IS CONSULTED, and that ordering is the whole of a
  // bug this shipped with for one sweep: the measurement above CLEARS the transform, so an early
  // return on "nothing moved" returned with the card un-nudged and left it on the tracker until
  // something else happened to move. A memo may skip a WRITE; it may never skip a RESTORE.
  // …and the over-window class likewise: render() rewrites className, so it is re-asserted here.
  node.classList.toggle('over-window', overWindow);
  if (nudge > 0) node.style.transform = `translateX(calc(-50% + ${nudge}px))`;
  else if (nudge < 0) node.style.transform = `translateX(calc(-50% - ${-nudge}px))`;   // beside the board
  if (`${bottom}/${h}/${nudge}/${overWindow}` === lastDock) return;
  lastDock = `${bottom}/${h}/${nudge}/${overWindow}`;
  node.style.bottom = `${bottom}px`;
  document.body.style.setProperty('--coach-top', `${bottom + h + FLOOR_GAP}px`);
}
// THE CLUSTER MOVES WITHOUT THE CARD CHANGING, in three different ways, and each needs its own
// hook: a resize/rotate (the listener), a box that changes SHAPE (the observer — the ability row
// revealing at a level gate, the hotbar re-rendering when consumables change), and a box that
// merely MOVES (hud.js's layoutTouchRight writes new `bottom`s on the thumb column, which is a
// position change no ResizeObserver ever fires for). The third is why `dock()` also runs on the
// coach's own 4 Hz poll — see syncQuests, where it sits beside `applyLit` for the same reason.
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', dock);
if (typeof ResizeObserver === 'function' && typeof document !== 'undefined' && document.body) {
  const ro = new ResizeObserver(() => dock());
  for (const id of [...HUD_SURFACES.bottomCentre, ...HUD_SURFACES.thumbStick]) {
    const n = el(id);
    if (n) ro.observe(n);
  }
}

// Re-dock now, for a box the card clears that moved outside the coach's own poll (main.js calls it
// when the interact prompt appears or goes). dock() writes nothing when its answer has not changed.
export function redock() { if (hasDom()) dock(); }

// ── the stall line ──────────────────────────────────────────────────────────
// A static string: nothing in it comes from the table or the wire. "Stuck?" is the question and the
// button is the answer; the rephrase above it (which fires on the same 60 s) still says what to do.
const STALL_LINE = '<div class="coach-stall"><span class="coach-stall-q">Stuck?</span>'
  + '<button class="coach-reset" type="button">Reset this step</button></div>';
// Enter and Space are the game's (chat and jump: main.js's window keydown handler takes both and
// prevents their default), so a focused button would never see them. The reset answers them itself,
// before they bubble up to the window.
function wireReset(btn) {
  if (!btn) return;
  btn.addEventListener('click', (e) => { e.stopPropagation(); resetStep(); });
  btn.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ' && e.code !== 'Space') return;
    e.preventDefault();
    e.stopPropagation();
    resetStep();
  });
}

// ── the walk-over aside ─────────────────────────────────────────────────────
// State for ASIDE (its rules and its pure decision, asideWants, live up by the table). main.js hands
// in the nearest walk-over thing on its 4 Hz poll (setAside); this decides, draws and latches.
let aside = null;          // the thing the aside is about while it is up: {kind, id, x, z, d, name}
let asideLast = null;      // the last one shown, for its ✓
let asideTickUntil = 0;    // the ✓ flash's end (performance.now() ms)
let asideTimer = null;
let asideHiddenAt = -Infinity; // when it last went down without being done (a fight came near, say)
// A player who read the aside, then had it hidden by a mouse coming close, then walked over the acorn
// anyway has done the lesson: it still counts for this long after the aside went down.
export const ASIDE_GRACE_MS = 5000;
const ASIDE_KEY = (name) => `sqCoachAside_${name || ''}_${ASIDE.id}`;
function asideLatched() {
  try { return !!store.me?.name && !!localStorage.getItem(ASIDE_KEY(store.me.name)); } catch { return false; }
}
const ARROW_SVG = ' <span class="coach-dir" aria-hidden="true"><svg viewBox="0 0 12 12"><path d="M6 0.6 L10.6 11 L6 8.4 L1.4 11 Z"/></svg></span>';
function renderAside(node) {
  const a = aside || asideLast;
  const ticked = !aside;
  const words = a.kind === 'acorn' ? ASIDE.acorn : ASIDE.loot;
  const hintText = a.kind === 'acorn' ? words.hint : (a.name ? `${a.name} on the ground` : '');
  const dir = ticked ? '' : ARROW_SVG;
  const touch = document.body.classList.contains('touch');
  // No control to light: the lesson is a place to walk to, the waypoint rule (cap and touch null).
  // Its one mark is the ✓ when it is done, in the same clothes a beat card's ✓ wears.
  const caps = !ticked ? '' : (touch ? '<span class="ctouch" aria-hidden="true">✓</span>'
    : '<span class="ccap is-single is-lit is-done">✓</span>');
  node.className = 'is-aside' + (ticked ? ' is-done' : '');
  node.innerHTML = (hintText ? `<div class="coach-hint">${escapeHtml(hintText)}${dir}</div>` : '')
    + '<div class="coach-body">'
    + `<div class="coach-caps" aria-hidden="true">${caps}</div>`
    + `<div class="coach-line">${escapeHtml(words.line)}${hintText ? '' : dir}`
    + `<span class="coach-sr"> ${ticked ? 'Done.' : 'Walk over it.'}</span>`
    + '</div></div>';
  clearLit();
  dock();
}
function completeAside() {
  if (!aside && !asideLast) return;
  try { if (store.me?.name) localStorage.setItem(ASIDE_KEY(store.me.name), '1'); } catch { /* private mode: shown, not remembered */ }
  asideLast = aside || asideLast;
  aside = null;
  asideTickUntil = performance.now() + 600;
  render();
  clearTimeout(asideTimer);
  asideTimer = setTimeout(render, 620);
}
// main.js, 4 Hz: the nearest thing this squirrel can walk over (or null), whether it is in a fight,
// and whether a window is up. Only a CHANGE re-renders.
export function setAside({ thing = null, fighting = false, windowOpen = false } = {}) {
  if (!hasDom()) return;
  const want = asideWants({
    beat: machine.beat, n: machine.progress ? machine.progress.n : null, latched: asideLatched(),
    windowOpen, fighting, thing, showing: !!aside,
  });
  const key = (t) => (t ? `${t.kind}:${t.id}` : '');
  const changed = key(want) !== key(aside);
  if (aside && !want) asideHiddenAt = performance.now();
  aside = want;
  if (want) asideLast = want;
  if (changed) render();
}
// Read-only, for the proof harness and the tests: what the aside is showing, or null.
export function asideState() {
  return aside ? { kind: aside.kind, id: aside.id, x: aside.x, z: aside.z, d: aside.d, line: (aside.kind === 'acorn' ? ASIDE.acorn : ASIDE.loot).line }
    : (performance.now() < asideTickUntil ? { done: true } : null);
}

// ── the strip ───────────────────────────────────────────────────────────────
export function render() {
  const node = el('coach');
  if (!node) return;
  const card = machine.card();

  if (!card && !fieldCard) {
    node.style.display = 'none';
    node.innerHTML = '';
    clearLit();
    return;
  }
  node.style.display = 'block';

  if (!card && fieldCard) {
    // FIELD CARD: same dock, same one-at-a-time rule. ✕ dismisses; there is no timer.
    node.className = 'is-field';
    node.innerHTML = `<div class="coach-body"><div class="coach-line">${escapeHtml(fieldCard.text)}</div></div>`
      + '<button class="coach-x" type="button" title="Got it" aria-label="Dismiss this tip">×</button>';
    node.querySelector('.coach-x')?.addEventListener('click', dismissField);
    clearLit();
    dock();
    return;
  }

  // THE WALK-OVER ASIDE (see ASIDE): drawn INSTEAD of the beat card while its moment lasts, and for
  // 600 ms after it completes (its own ✓). Never over a beat card's ✓, which belongs to that card.
  if (!machine.flashCard && (aside || performance.now() < asideTickUntil)) { renderAside(node); return; }

  // THE ✓ FLIP. For 600 ms after a card completes the strip shows THAT card with a ✓ where its
  // cap was — the player's own action, acknowledged — and only then does the next card slide in.
  // The cursor has already moved underneath, so the next card's predicate is live throughout and
  // a fast player can never lose an action to the animation.
  const done = machine.flashCard;
  const shown = done || card;
  const ticked = !!done;
  // THE DISTANCE VARIANT — waypoint clothes while the target is across the room, keycap clothes
  // once you are standing at it. Never while the ✓ is up (the tick belongs to the card the player
  // just finished) and never once the stuck rephrase has fired (that line is the last word).
  const far = !ticked && !machine.stuck && farNow && !!shown.far;
  // THE LACKING VARIANT, read fresh here (a render follows the window opening) and re-checked on the
  // 4 Hz tick. Unlike `far` it outranks the stuck rephrase: "Click the Red Berry in your pack" is no
  // help when there is no Red Berry in it.
  lackNow = !ticked && lackFor(card);
  const raw = ticked ? shown.line : (far ? shown.far.line : (lackNow ? shown.lack.line : machine.text()));
  const line = keyToken(pickVariant(raw), shown.againKey);
  const showArrow = far || shown.arrow;
  // THE STALL HINT: 60 s of focused play with no progress on this beat (stall.js) grows the card a
  // quiet second line offering to reset the step. Never on the ✓ flip, which is progress.
  const stalled = !ticked && machine.stalled;
  node.className = (machine.stuck && !ticked ? 'is-stuck' : '') + (ticked ? ' is-done' : '') + (stalled ? ' is-stalled' : '');
  // A card with a PLACE gets the real arrow, which main.js turns toward it (aimArrow); one with
  // none keeps the old glyph, which only ever meant "onward".
  const dir = showArrow
    ? (shown.at ? ' <span class="coach-dir" aria-hidden="true"><svg viewBox="0 0 12 12"><path d="M6 0.6 L10.6 11 L6 8.4 L1.4 11 Z"/></svg></span>' : ' ⇢')
    : '';
  const hint = shown.hint ? `<div class="coach-hint">${escapeHtml(shown.hint)}${dir}</div>` : '';
  const arrow = !shown.hint ? dir : '';
  const say = ticked ? 'Done.' : (far ? 'Walk over to them.' : spoken(shown));
  // THE CLOTHES ARE PICKED AT DISPLAY TIME, on the same `body.touch` seam `pickVariant` resolves
  // the WORDS on — a keycap on desktop, a picture of the real control on a phone. Rendering both
  // and hiding one in CSS is what used to leave a phone card with no direction in it at all.
  // A FAR card carries neither: a place is not a control, which is the waypoint rule the table
  // already uses for `hunt-go` and `hop-go`.
  const caps = far ? '' : (document.body.classList.contains('touch')
    ? touchGlyphHtml(shown, ticked)
    : capHtml(shown.cap, ticked));
  node.innerHTML = `${hint}<div class="coach-body">`
    + `<div class="coach-caps" aria-hidden="true">${caps}</div>`
    + `<div class="coach-line">${escapeHtml(line)}${arrow}`
    + (say ? `<span class="coach-sr"> ${escapeHtml(say)}</span>` : '')
    + '</div></div>'
    + (stalled ? STALL_LINE : '');
  if (stalled) wireReset(node.querySelector('.coach-reset'));
  // …but the LIT control is always the live card's. A player who is already pushing the stick at
  // the next direction must see it lit, ✓ on screen or not.
  applyLit(card);
  dock();
}

// ---------------------------------------------------------------------------
// PUBLIC API — what main.js, hud.js and (after W3) net.js call.
// ---------------------------------------------------------------------------

// The predicate bus. Every caller is a REAL event: a local displacement, a camera input, the
// server's own `ev`/`quests`/`inv` frames. Nothing here is a timer.
let flashTimer = null;
export function note(sig, data) {
  // The aside listens on the same bus: walking over the thing it is about (or any acorn or drop
  // while it is up) is its completion. The beat card underneath hears the signal too.
  if (ASIDE.done.includes(sig) && (aside || (asideLast && hasDom() && performance.now() - asideHiddenAt < ASIDE_GRACE_MS && !asideLatched()))) completeAside();
  const before = machine.card();
  const hit = machine.note(sig, data);
  if (hit && machine.beat) writeSub(machine.beat, machine.index);
  if (hit || machine.card() !== before) render();
  // The ✓ lasts 600 ms and the coach's clock is the 4 Hz proximity poll, which would hold it for
  // anywhere between 600 and 850 ms. One timer, replaced on every advance, takes it down on time.
  if (hit && hasDom()) {
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { machine.tick(1000, true); render(); }, 620);
  }
  return hit;
}

// The `quests` sync — the ONLY thing that moves the beat. Reads whatever the client already
// holds in charState (net.js writes it), so this module needs no wire hook of its own.
// The character the live cursor belongs to. A sync for anybody else drops the machine first, so
// the old squirrel's beat vanishing from `active` is never read as that beat COMPLETING (which
// would tick its card and save its cursor under the new name). The one legitimate rename, a guest
// claiming their sqwirl, carries the cursor across (carryCursor, called from net.js).
let cursorOwner = null;
// The quest ids the last sync carried for this character, or null before the first one.
let knownIds = null;
export function syncQuests(q = state.quests) {
  const who = store.me?.name || null;
  if (who && who !== cursorOwner) {
    if (cursorOwner !== null) machine.drop();
    cursorOwner = who;
    knownIds = null;
  }
  const active = (q && q.active) || [];
  const ids = new Set(active.map((a) => a.id));
  // THE ACCEPT, as the server tells it. A quest id that was not in the last sync and is in this one
  // is a job the player just took (an Accept, or a beat the chain accepted for them), so it is
  // noted as `accept` with the quest's id: the producer the two Accept cards waited on and never
  // had (look-accept, trade-send; test/coach.mjs 8b listed `accept` as dead). The FIRST sync of a
  // character is a load, not an Accept, so it only records what is there.
  if (knownIds) for (const id of ids) if (!knownIds.has(id)) note('accept', { id });
  knownIds = ids;
  const next = BEAT_ORDER.find((id) => ids.has(id)) || null;
  const was = machine.beat;
  // The server's own count for a beat, which `resume` and `wantsStep` reconcile against. Null when
  // the beat is not active, which is exactly the held post-beat case.
  const progressOf = (id) => {
    const a = id ? active.find((x) => x && x.id === id) : null;
    return a ? { n: a.n, need: a.need } : null;
  };
  if (next === was) {
    machine.setProgress(progressOf(was));
    // NOTHING CHANGED, so nothing is re-rendered. This runs on the 4 Hz proximity poll, and a
    // full innerHTML rewrite four times a second would drop the strip's own animations back to
    // frame zero forever — the pulse would never breathe and the ✓ would never land. What DOES
    // re-run is the lit resolve, because it is cheap and because visibility changes underneath
    // it: the 🎒 has no box until the drawer opens, and that is how "☰ lit → 🎒 lit" is one card.
    applyLit(machine.card());
    // …and the DOCK re-runs beside it, for the same class of reason and with the same guard: the
    // thumb column is repositioned by inline `bottom`s (hud.js layoutTouchRight), which changes
    // where the floor is without changing any box's SIZE, so no ResizeObserver fires for it.
    // dock() writes nothing when the answer has not moved, so this costs a handful of rect reads.
    dock();
    return;
  }
  // The old beat leaving `active` IS its completion — feed the machine the beat signal first so
  // a card whose predicate is `{sig:'beat'}` ticks ✓ before the next beat slides in.
  if (was && !ids.has(was)) note('beat', { id: was });
  if (machine.setBeat(next) && next) {
    machine.setProgress(progressOf(next)); // BEFORE resume: the cursor is reconciled against it
    machine.resume(readSub(next));
  } else machine.setProgress(progressOf(machine.beat));
  render();
}

// A FIELD card. `text` is optional: the eleven survivors live in FIELD above, so a call site can
// simply name its id. One-shot per player under the tip system's own localStorage key, so a
// returning player is never re-taught something they already dismissed.
export function field(id, text) {
  if (!hasDom()) return;
  if (machine.card()) return;              // a live beat card outranks every field card
  try { if (localStorage.getItem('sqTut_' + id)) return; } catch { /* private mode — show it */ }
  const body = text || FIELD[id];
  if (!body) return;
  try { localStorage.setItem('sqTut_' + id, '1'); } catch { /* unsaved, still shown */ }
  fieldCard = { id, text: pickVariant(body) };
  render();
}
export function dismissField() { fieldCard = null; render(); }

export function leaveNook(q = state.quests) {
  if (!machine.card()?.postBeat) return false;
  const active = (q && q.active) || [];
  if (active.some((a) => a && BEAT_ORDER.includes(a.id))) return false;
  machine.drop();
  render();
  return true;
}

// ── the quest you are GIVEN ─────────────────────────────────────────────────
// The live gate, latched per CHARACTER rather than per browser: `store.me.name` is the client's
// only stable character identity (net.js writes it off the `you` frame), and two squirrels on
// one machine are two first sessions. A name we do not have yet cannot be latched, so the gate
// simply says "not yet" — the sync runs at 4 Hz and the name arrives long before the quests do.
// One source for the key's SHAPE, taking the name rather than reading it, so the rename carry
// below cannot drift from the gate that writes it.
const INTRO_KEY = (name) => `sqCoachGiven_${name || ''}`;
const introGate = createIntroGate({
  read: () => { try { return !!store.me?.name && !!localStorage.getItem(INTRO_KEY(store.me.name)); } catch { return false; } },
  write: () => { try { localStorage.setItem(INTRO_KEY(store.me?.name), '1'); } catch { /* private mode — shown, not remembered */ } },
});
// Announced here, OPENED by main.js — the same rule as `wantsStep`: this module never imports
// ui.js or net.js, so the caller that owns those does the side effect. Returns the quest once.
export function wantsIntro(q = state.quests) {
  if (!hasDom() || !store.me?.name) return null;
  return introGate.sync(q);
}
export function dismissIntro() { return introGate.dismiss(); }
export function introOpen() { return introGate.open; }
// READ-ONLY: has this character been given the quest-received window on this device? The latch
// the gate above writes, read and never written. arrival.js's first-session test is built on it,
// so "a first arrival" and "a first quest-received window" can never disagree about who is new.
export function introGiven(name = store.me?.name) {
  if (!name) return false;
  try { return !!localStorage.getItem(INTRO_KEY(name)); } catch { return false; }
}

// THE LATCH FOLLOWS THE CHARACTER, NOT THE NAME IT HAPPENED TO HAVE.
//
// The key above is the character's NAME, because the name is the client's only stable character
// identity. "Save this sqwirl" breaks that assumption exactly once: net.js's 'claimed' case
// renames a guest in place, and the squirrel that just latched under its guest name is now
// called something else. Nothing about that player changed — they were given the quest, they
// dismissed the card — but on their next load the gate reads a key nobody ever wrote and gives
// them their first quest for the second time. The latch has to travel with them.
//
// WHY THIS AND NOT A STABLE ID. A stable id would be the better fix and it is not ours to invent
// here: `store.me.name` is what every other per-character key in this client is built on
// (squirrelLooks, sqTut_*), so a new identity would have to migrate all of them or sit alongside
// them as a second, disagreeing notion of "who". One copy on the one event that renames is the
// whole of this defect.
//
// IT ONLY EVER COPIES A LATCH THAT EXISTS. A rename by a player who has NOT been given the quest
// yet must leave the new name unlatched, or claiming early would silently cost them the card.
// Returns whether it carried one, so a caller can assert on it; net.js ignores the result.
export function carryIntroLatch(oldName, newName) {
  if (!oldName || !newName || oldName === newName) return false;
  try {
    if (!localStorage.getItem(INTRO_KEY(oldName))) return false;
    if (localStorage.getItem(INTRO_KEY(newName))) return false;
    localStorage.setItem(INTRO_KEY(newName), '1');
    return true;
  } catch { return false; } // private mode: nothing was latched, so nothing can be carried
}

// …and the same carry for the sub-card cursors, which are keyed by name for the same reason (see
// SUB_KEY). A claim renames the squirrel mid-beat; without this, the next sync would read the new
// name as a different character and restart the beat it is standing in.
export function carryCursor(oldName, newName) {
  if (!oldName || !newName || oldName === newName) return false;
  if (cursorOwner === oldName) cursorOwner = newName;
  let carried = false;
  try {
    const prefix = `sqCoach_${oldName}_`;
    const keys = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
    for (const k of keys) {
      sessionStorage.setItem(SUB_KEY(newName, k.slice(prefix.length)), sessionStorage.getItem(k));
      carried = true;
    }
  } catch { /* private mode: nothing was saved, so nothing to carry */ }
  return carried;
}

// ── RESET THIS STEP, and the non-tutorial stall ─────────────────────────────
// main.js owns the socket and the tracker (this module imports neither net.js nor ui.js), so it
// hands in the two side effects once, at boot:
//   sendReset(beatId)        → {t:'qreset', id} — the server re-issues the beat's quest state
//   questStallChanged(id)    → the tracker re-renders its quiet "Stuck?" line (or takes it down)
let hooks = { sendReset: null, questStallChanged: null };
export function setHooks(h = {}) { hooks = { ...hooks, ...h }; }

// The stall hint's one action. Re-arms the live beat (machine.reset), saves the new cursor so a
// reload agrees with it, and asks the server to re-issue the step. True if there was one to reset.
export function resetStep() {
  const r = machine.reset();
  if (!r) return false;
  writeSub(r.beat, machine.index);
  try { hooks.sendReset?.(r.beat); } catch { /* a hook failure must not strand the card */ }
  render();
  return true;
}

// OUTSIDE THE TUTORIAL the same 60 s of focused play with no progress, on the TRACKED quest, shows
// the retry the game already has: the journal's Abandon (ui.js renderTracker draws the line; the
// journal marks the page). Watched on the coach's own focused clock, so it is paused by exactly
// the same things. `questStallTarget` refuses tutorial beats (they have the reset) and any quest
// whose count is already met (that one only needs handing in).
const questStall = createStallClock();
let questStallId = null;
function tickQuestStall(dt, paused) {
  const target = questStallTarget(state.quests?.active, store.trackedQuestId, BEAT_ORDER);
  questStall.observe(target ? target.key : null);
  questStall.tick(dt, paused);
  const id = questStall.stalled && target ? target.id : null;
  if (id === questStallId) return;
  questStallId = id;
  try { hooks.questStallChanged?.(id); } catch { /* the tracker redraws on its next sync anyway */ }
}
export function stalledQuestId() { return questStallId; }

// The one client→server step (main.js owns the send — this module never imports net.js).
export function wantsStep(step) {
  return machine.wantsStep(step, typeof performance !== 'undefined' ? performance.now() : Date.now());
}

// ── WHERE THE LIVE CARD IS ABOUT ─────────────────────────────────────────────
// The card's own `at`, or null. main.js reads it on the 4 Hz poll and hands it to minimap.js,
// which owns both the world beacon and the minimap's objective layer. The coach does not touch
// either: it says WHERE, and the module that draws places draws it.
export function cardTarget() {
  // While the aside is up, the beacon, the minimap's blink and the card's arrow are on the thing to
  // walk over, at its exact spot (x/z), not a tile's centre.
  if (aside) return { zone: store.currentZoneId, tile: [Math.floor(aside.x / TILE_UNITS), Math.floor(aside.z / TILE_UNITS)], x: aside.x, z: aside.z };
  const c = machine.card();
  return (c && c.at) || null;
}

// The minimap's objective marker BLINKS: on and off, not a sine fade, because the owner asked for
// blinking and a fade at 3 px reads as ambience. Under prefers-reduced-motion it is simply ON, the
// same rule the climb cue's rim follows (climbcue.js cuePulse). Pure, so minimap.js can call it per
// frame and test/coach.mjs can walk it without a clock.
export const OBJECTIVE_BLINK_MS = 420;
export function objectiveBlink(nowMs, reduced) {
  return !!reduced || Math.floor(nowMs / OBJECTIVE_BLINK_MS) % 2 === 0;
}

// THE DIRECTION ARROW. A waypoint card's arrow used to be a ⇢ glyph, which points east whatever
// the beat is about; with a place to aim at, main.js hands this the bearing from the squirrel to
// that place IN SCREEN TERMS each frame (camera-relative, so it stays true as the camera swings),
// or null when there is nothing to point at or the player is standing on it. Written as a CSS
// variable on the card rather than re-rendered, so the strip's own animations are never restarted.
let arrowDeg = null;
export function aimArrow(deg) {
  const d = deg === null || deg === undefined ? null : Math.round(deg);
  if (d === arrowDeg) return;
  arrowDeg = d;
  const node = el('coach');
  if (!node) return;
  node.classList.toggle('no-aim', d === null);
  if (d !== null) node.style.setProperty('--coach-dir', `${d}deg`);
}

// The focused-play clock. PAUSED while a window is open, the tab is hidden or the player is
// dead: a player reading their pack is not stuck, and 60 s of a dialog is not 60 s of trying.
export function tick(nowMs, windowOpen = false) {
  if (!lastTickAt) { lastTickAt = nowMs; return; }
  const dt = Math.min(1000, nowMs - lastTickAt);
  lastTickAt = nowMs;
  const paused = windowOpen
    || (typeof document !== 'undefined' && document.hidden)
    || !!store.me.dead
    || !!aside; // the beat card is not on screen while the aside is, so it is not being stuck on
  // THE DISTANCE VARIANT rides this same 4 Hz clock — it is a state, not an event, exactly like
  // the climb/acorn/proximity watchers main.js already polls here. Only a CHANGE re-renders: a
  // full innerHTML rewrite four times a second would reset the blink to frame zero forever.
  const wasFar = farNow;
  farNow = farFor(machine.card());
  if (farNow !== wasFar) render();
  // …and the lacking variant, on the same clock: a berry bought, sold or eaten with the window open.
  else if (lackFor(machine.card()) !== lackNow) render();
  if (machine.tick(dt, paused)) render();
  else if (machine.flashing) render();
  tickQuestStall(dt, paused);
}

// Test/debug seam: the live machine, so test/coach.mjs and the artshot harness can drive the
// real cursor rather than a copy of it.
export const state_ = machine;
export function _setBeatForRender(id, i = 0) {
  machine.setBeat(null);
  machine.setBeat(id);
  machine.resume(i);
  render();
}
