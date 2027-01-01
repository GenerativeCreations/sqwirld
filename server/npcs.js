// NPC definitions: shopkeepers, the quest giver, the banker, and interactive
// stations in The Great Drey. NPC entity ids are assigned at zone build time.

import { checkName, checkChat } from './namefilter.js';
import { tuftsOf } from '../shared/facegeom.js';

export const NPC_DEFS = {
  oldburr: {
    name: 'Old Burr',
    title: 'Elder of the Drey',
    kind: 'quest',
    look: { fur: 5, belly: 0, eyes: 0, eyeShape: 3, ears: 1, tail: 2, patch: 1, hat: 'hood' },
    idle: 'The roots whisper, young one. Something dark is hollowing our Oak.',
  },
  maple: {
    name: 'Maple',
    title: 'General Goods',
    kind: 'shop',
    look: { fur: 8, belly: 1, eyes: 1, eyeShape: 2, ears: 0, tail: 0, patch: 0, hat: 'apron' },
    idle: 'Fresh berries! Sticky paste! Everything a dungeon sqwirl needs!',
    stock: [
      { b: 'redBerry', q: 1 },
      { b: 'hazelnutPaste', q: 1 },
      { b: 'torch', q: 1 },
      { b: 'spruceSap', q: 1 },
      { b: 'toadstoolNibble', q: 1 },
      { b: 'honeycomb', q: 1 },
      { b: 'returnScroll', q: 1 },
    ],
  },
  hazel: {
    name: 'Hazel',
    title: 'Sqwirlsmith',
    kind: 'shop',
    look: { fur: 3, belly: 2, eyes: 2, ears: 2, tail: 1, patch: 2, hat: 'apron' },
    idle: 'Bark and shell, sharpened well. What are you after?',
    stock: [
      { b: 'twigSword', r: 0 },
      { b: 'thornDagger', r: 0 },
      { b: 'acornSling', r: 0 },
      { b: 'leafCap', r: 0 },
      { b: 'mossCloak', r: 0 },
      { b: 'acornMace', r: 1 },
      { b: 'barkVest', r: 1 },
    ],
  },
  // THE HOLLOW (lane H): the tellers are Keepers of the Hollows now. The great trunks hold every
  // family's hollow and they keep the keys, which is why the same Hollow opens at every door.
  // (The old line promised to keep your acorns safe, and acorns were never in the stash.)
  nibbles: {
    name: 'Nibbles',
    title: 'Keeper of the Hollows',
    kind: 'bank',
    look: { fur: 11, belly: 0, eyes: 0, ears: 0, tail: 0, patch: 0, hat: 'monocle' },
    idle: "Every family's hollow is in these trunks. I just keep the keys.",
  },
  // Greeter by the spawn — the first face in town, and the signpost to everything in it.
  //
  // ONBOARDING P1 §6: Sprig used to hand out `seekElder`, a pure go-here-and-talk errand that
  // spent the player's graduation moment on a second conversation in a second zone. That offer is
  // retired (quests.js) — the player now walks in already carrying chapter 1 from Burrnip's
  // send-off — so his line shrinks to the ONE job a greeter should have: name the town's landmarks
  // and point at where the player is already going. Shops/Elder/gate, in that order, one sentence.
  sprig: {
    name: 'Sprig', title: 'Drey Page', kind: 'quest',
    look: { fur: 1, belly: 1, eyes: 1, eyeShape: 1, ears: 1, tail: 2, patch: 2 },
    idle: "Shops and the board are here, the Elder keeps the Heart of the Oak, and your field's through the south gate.",
  },
  burrnip: {
    name: 'Burrnip', title: 'Nook Warden', kind: 'quest',
    look: { fur: 7, belly: 2, eyes: 2, ears: 0, tail: 1, patch: 0, hat: 'apron' },
    // ONBOARDING P2 (2.4): the old line said "up the runway and out to the field before the big
    // wide Drey" — a description of the pre-Phase-2 nook, where the runway was 20 tiles of empty
    // corridor you ran to the end of, toward a "field" this zone does not contain. The required
    // leg is now 10 tiles with the two anchored mice standing on it (shared/dungeon.js
    // generateFirstHollow), so the direction is true again and worth naming; what changed is that
    // it is a short run to a fight rather than a commute. Same 34 words as the line it replaces —
    // the plan's §11.7 copy ratchet only turns one way.
    //
    // TUTORIAL ONBOARDING §2.5 — RE-CUT, 35 words → 21, and the cut is structural rather than
    // cosmetic. The auto-opening greeter is retired (game.js maybeGreetNewcomer), so this line is
    // no longer the first thing on screen: the first thing on screen is the tracker with tutMove
    // already in it and one lit key. This is now the line a player reads on their SECOND meeting
    // with him, at tutLook's turn-in, immediately above tutHunt's offer — and the pair of them is
    // what test/tutorialisland.mjs budgets at ≤ 36 words (22 + 14 = 36). Everything the old line
    // did that the chain now does better is gone: "get your paws under you" IS tutMove's text and
    // "a short run up the runway to the mice" IS tutHunt's, so repeating either here was the exact
    // "teaching them twice, once uselessly" the greeter's own comment diagnosed. What is kept is
    // the only thing lore should carry: you are safe here, and there is a way out.
    //
    // TRUTHFULNESS FIX: the line used to promise "nothing bites in the den", which the very next
    // beats falsify. tutHunt walks the player up the runway to bonk two field mice and tutGuard
    // has a third one BITE them, all inside this zone. The promise is now scoped to where it is
    // actually true (the r=10 safe bubble around the den) and the runway is named as the part
    // that is not, which is also the honest set-up for the two beats that follow.
    idle: "Easy, fluffball. Let me show you the ropes.",
  },
  tansy: {
    name: 'Tansy', title: 'Hollow Peddler', kind: 'shop',
    look: { fur: 4, belly: 1, eyes: 1, eyeShape: 2, ears: 2, tail: 0, patch: 1, hat: 'apron' },
    idle: "Barrow's open, little one. Berries in, acorns out. That's the whole of trade.",
    // Her SECOND line — the shop window's footnote (renderShop's appendNote, which today prints a
    // hardcoded "Open your pack (I) near a shop to sell." for every vendor in the game). A per-NPC
    // `note` overrides it, and Tansy's is the only one authored: it is the line that tells a new
    // player to KEEP one, because a berry is the nook's only heal. Rides the `shop` frame as an
    // ADDITIVE optional field — a client with no reader for it draws the generic footnote exactly
    // as it does today, which is the correct degrade and the same rule welcome.guest ships under.
    note: "Sell me what you picked and keep one for the road. A berry's worth more in your cheeks than in my barrow.",
    stock: [{ b: 'redBerry', q: 1 }, { b: 'hazelnutPaste', q: 1 }],
  },
  // THE ELDERWOOD (W10-B/E8) — Old Mast, Last Warden of the High Boughs: the First Drey
  // questline's giver, holding his lonely post at the Summit Hold hearth (zones: ['summithold'];
// he was at the Roothold's rest den before P13-2 put a town at the foot of the climb). Same giver-chain
  // tech as Burrnip (kind 'quest' + a GIVER_CHAINS entry in quests.js — offer/turn-in through
  // his own dialog, chain walked strictly in order). A grizzled old squirrel in a warden's hood.
  oldmast: {
    name: 'Old Mast', title: 'Last Warden of the High Boughs', kind: 'quest',
    look: { fur: 9, belly: 2, eyes: 0, eyeShape: 3, ears: 2, tail: 1, patch: 2, hat: 'hood' },
    idle: "You hear it too, don't you? How quiet the boughs are. It wasn't always so. The Galleries above were carved by our kind, before the Redtail came. I am the last who remembers the way up.",
  },
  rowan: {
    name: 'Rowan', title: 'Warden of the Crossing', kind: 'quest',
    look: { fur: 4, belly: 0, eyes: 2, eyeShape: 4, ears: 1, tail: 1, patch: 2, hat: 'hood' },
    // HER IDLE FOLLOWED THE COMMENT INTO BEING WRONG. "Sit if you like. The wind up here does most
  // of the talking" is what you write for a giver with nothing to give: it is an invitation to
  // linger, which is the correct line for scenery and the worst possible line for the only warden
  // on a tier with no safe zone, no periscope and three chapters hanging off her. A player who
  // lands on her catch deck mid-fall and reads "sit if you like" walks on.
  //
  // Kept verbatim: the first clause, including ELEVEN YEARS, because spur3 says the same number
  // ("I have wanted that road for eleven years") and two numbers that must agree should not be
  // invented twice. Replaced: the invitation, with the Spur's own premise in her voice. "The
  // mountain is watching it" is not new lore - it is chapter 18's opening sentence ("the mountain
  // has been watching this tree for longer than our kind has lived in it"), which is what makes it
  // the thing she would actually say while standing on the bough between the two.
  idle: 'Eleven years I have watched that tree from this rock, and it never once looked back. Now the mountain is watching it. Speak to me before you go further up the stone.',
  },
  // Market townsfolk — flavor only; a friendly line when you talk to them.
  pip: {
    name: 'Pip', title: 'Forager', kind: 'townsfolk',
    look: { fur: 2, belly: 1, eyes: 1, eyeShape: 1, ears: 1, tail: 0, patch: 1 },
    idle: "Best berries this side of the brook, when Maple isn't looking!",
  },
  nutmeg: {
    name: 'Old Nutmeg', title: 'Whittler', kind: 'townsfolk',
    look: { fur: 9, belly: 0, eyes: 0, eyeShape: 3, ears: 2, tail: 2, patch: 0, hat: 'monocle' },
    idle: 'Mind the stalls, young one. And mind the depths more.',
  },
  // Sqwarriors (#43): the Mercenary Captain — hire a companion sqwirl for acorns. `kind:'merc'`
  // is handled in game.js handleInteract (sendMercDialog) exactly like shop/quest/bank kinds.
  captain: {
    name: 'Captain Bracken',
    title: 'Sqwarrior Captain',
    kind: 'merc',
    look: { fur: 4, belly: 1, eyes: 2, eyeShape: 4, ears: 1, tail: 1, patch: 1, hat: 'hood' },
    idle: "Need steel at your side, little one? My sqwarriors fight for acorns, and fight well. A band of two or fewer only; I'll not send my own into a mob.",
  },
  // The Drey Watch (#3) — two guard sqwirls who walk slow patrol loops through the
  // town for ambient life. Purely flavor: kind 'townsfolk' (a friendly line when
  // talked to — never a shop/bank/quest), not pushable, walk-through like any NPC.
  // Sturdy build (belly 3) armored in a nutshell helm + plate (eq → applyGear on the
  // client). Their waypoint paths are hand-authored in the drey zone data
  // (shared/dungeon.js d.pois.npcs[key].path); the server walks them (zones.js
  // tickPatrols) and streams positions on the existing snapshot (game.js `np`).
  // When talked to they pick a random line from `idlePool` (game.js townsfolk path).
  bramble: {
    name: 'Bramble', title: 'Drey Watch', kind: 'townsfolk',
    look: { fur: 4, belly: 3, eyes: 2, ears: 2, tail: 1, patch: 2 },
    eq: { h: ['nutshellHelm', 1], b: ['nutshellPlate', 1] },
    idle: 'All quiet in the boughs.',
    idlePool: [
      'All quiet in the boughs.',
      'Move along, little nut. Nothing amiss on my rounds.',
      'The Drey sleeps easy while the Watch walks.',
      'Owls been circling the north border. Keep your tail low out there.',
      'Acorns counted, gates checked. A good day to be a sqwirl.',
    ],
    barkPool: [
      'Third lap. Same acorn shell by the kerb.',
      'Wind is turning. Smell that?',
      'Someone left a barrow across the lane again.',
      'Quiet week. I do not trust a quiet week.',
    ],
    emotes: ['lookabout', 'point'],
  },
  thistle: {
    name: 'Thistle', title: 'Drey Watch', kind: 'townsfolk',
    look: { fur: 6, belly: 3, eyes: 0, ears: 0, tail: 2, patch: 1 },
    eq: { h: ['nutshellHelm', 1], b: ['nutshellPlate', 1] },
    idle: 'Eyes on the treeline, always.',
    idlePool: [
      'Eyes on the treeline, always.',
      'Not on my watch, whatever it is.',
      'Mind the depths, friend. That is where trouble roots.',
      'A thousand laps of this plaza, and I would not trade a one.',
      'Ring the Founding Bell if you are ever in a fix. We come running.',
      'Stay in the light, and you will stay in one piece.',
    ],
    barkPool: [
      'Boards on the south gate have gone soft again.',
      'Counted the stalls twice. Still three.',
      'My knee says rain before the bell.',
      'Nothing to report. Long may it last.',
    ],
    emotes: ['lookabout', 'shrug'],
  },
  // ---- LIVING DREY P1 — three ground-level STROLLERS ----
  // Ordinary townsfolk going about their day, joining the two Watch guards above on the
  // same shipped patrol substrate (poi.path/dwell → zones.js buildOneZone → tickPatrols →
  // the `np` snapshot field). Pure data: no wire change, no client change, no new system.
  //
  // Their loops are hand-authored in the drey level (shared/levels/drey.json pois.npcs,
  // mirrored in shared/dungeon.js generateDrey) and are PROVEN CLEAN by test/patrolpaths.mjs,
  // which walks every authored loop in every zone at the real 0.15u tick step against real
  // collision. Do not hand-edit a `path` without re-running that test.
  //
  // LEGIBILITY (the affordance, not decoration): a player who runs across the plaza to a
  // walking sqwirl and gets a one-line toast has been cheated unless the NPC READS as a
  // passer-by at a glance. The Watch do it with nutshell armor; these three do it with a
  // silhouette + palette each — an aproned forager in moss, a hooded runner in ginger, a
  // bare-headed cream youngling. All three are kind:'townsfolk' — flavor only, never a
  // shop/bank/quest, and never a source of anything a player needs.
  //
  // Their idle lines follow the Watch's rule: observation and complaint, never information.
  // A line that says "the bank is upstairs" turns ambient life into a tooltip and rots the
  // day the town changes.
  //
  // LIVING DREY P2 adds two optional fields to a code NPC, both of them flavor and neither
  // reachable from client data (a CUSTOM npc gets its own sanitized `barks` — see
  // sanitizeCustomNpc at the bottom of this file):
  //   · barkPool — lines the NPC says UNPROMPTED, over its head, when a player is near enough
  //     to read them (game.js maybeBark). Same authoring rule as idlePool, one size shorter:
  //     under ~90 characters reads best in a bubble. Never informational; roughly 60%
  //     observation, 30% complaint, 10% lore. A bark budget is spent ZONE-WIDE, so these pools
  //     are read from rarely — write few, good lines rather than many.
  //   · emotes — the poses rolled at a post, from NPC_EMOTES below. Chosen for WHERE the walker
  //     stops: `lookabout` at a gate, `facerub`/`tailfluff` at a bench, `flex` for a youngling
  //     imagining itself grown.
  cobb: {
    name: 'Cobb', title: 'Market Forager', kind: 'townsfolk',
    look: { fur: 16, belly: 0, eyes: 1, ears: 1, tail: 1, patch: 0, hat: 'apron' }, // 16 = moss — basket-green
    idle: 'Half a morning on my paws and not one decent hazelnut.',
    idlePool: [
      'Half a morning on my paws and not one decent hazelnut.',
      'Rain in the night. The stall boards will be swollen till noon.',
      'You want the soft-shelled ones. Everyone reaches for the big ones. Everyone is wrong.',
      'My grandmother walked this same lane. Same stalls. Fewer puddles.',
      'Mind the well kerb, friend. It has had three of us this week.',
      'One more round and then I sit down. That is what I said two rounds ago.',
    ],
    barkPool: [
      'Puddle. Every morning, same flagstone.',
      'These shells would not fool my grandmother.',
      'Ah, that is a nut worth carrying home.',
      'Whole lane smells of sap today.',
      'One more round. One.',
    ],
    emotes: ['facerub', 'lookabout', 'shrug'],
  },
  rill: {
    name: 'Rill', title: 'Gate Runner', kind: 'townsfolk',
    look: { fur: 14, belly: 1, eyes: 0, eyeShape: 1, ears: 0, tail: 3, patch: 1, hat: 'hood' }, // 14 = ginger — quick and bright
    idle: 'Gate to board, board to gate. Somebody has to.',
    idlePool: [
      'Gate to board, board to gate. Somebody has to.',
      'Meadow road is soft today. My paws will be filthy by dusk.',
      'Everything anyone tells me is urgent. Nothing anyone tells me is.',
      'Nailed a notice up this morning and it was gone by second bell. Someone wanted it badly.',
      'I have run this stretch so often I could do it with my eyes shut. I have. Do not.',
    ],
    barkPool: [
      'Coming through, mind the tail.',
      'Board first, then the gate. Board first.',
      'Somebody pinned a notice upside down again.',
      'Paws like bark by dusk, every day of my life.',
    ],
    emotes: ['lookabout', 'tailfluff'],
  },
  sorrel: {
    name: 'Sorrel', title: 'Drey Youngling', kind: 'townsfolk',
    look: { fur: 17, belly: 1, eyes: 3, eyeShape: 5, ears: 2, tail: 0, patch: 2 }, // 17 = apricot cream, no hat — reads young
    idle: 'I am not loitering. I am waiting. There is a difference.',
    idlePool: [
      'I am not loitering. I am waiting. There is a difference.',
      'The smith lets me watch if I stand right here and do not say anything.',
      'I have counted the mirror nine times today. It is still a mirror.',
      'When I am grown I am going down the cellar hatch. All the way down.',
      'The Captain says I ask too many questions. That is a question, is it not?',
      'Nobody ever comes back up that hatch looking the same as they went down.',
    ],
    barkPool: [
      'Ten. Ten times I have counted the mirror.',
      'Sparks came off the anvil that high. This high.',
      'I could carry a pack. I have got a pack.',
      'Nobody tells me anything.',
      'When I am grown nobody will say wait here.',
    ],
    emotes: ['lookabout', 'shrug', 'flex'],
  },
  // ---- SECOND TOWN P1 — THE BOUGHMARKET (endgame master-crafting hub) ----
  // The Guildmaster runs the Master's Introduction (a giver-chain quest, like Old Mast /
  // Burrnip — kind:'quest' + a GIVER_CHAINS entry in quests.js). Completing it grants the
  // 'mastery' unlock that opens the profession mastery band (levels 21–30).
  guildmaster: {
    name: 'Master Wren', title: 'Guildmaster of the Boughmarket', kind: 'quest',
    look: { fur: 10, belly: 1, eyes: 0, ears: 1, tail: 4, patch: 2, hat: 'monocle' },
    idle: "So the boughs let you climb this high. The Guild of Masters keeps this market: forager, tinker, nutsmith, all sharpened past the journeyman's ceiling. Come to me at level 33 and I'll open the mastery road to you.",
  },
  // The Boughmarket's Hollow door: the SAME Hollow as Nibbles' (it is keyed on the character, not
  // the teller), just a second keeper up here so masters needn't run back to the Drey.
  filbert: {
    name: 'Filbert', title: 'Keeper of the Hollows', kind: 'bank',
    look: { fur: 12, belly: 1, eyes: 1, ears: 0, tail: 1, patch: 0, hat: 'monocle' },
    idle: 'Your hollow reaches even up here, friend. Same hollow, higher branch.',
  },
  // The master provisioner — sells endgame consumables + the Boughmarket return scroll (the
  // portal-scroll target for the new town), so once discovered you can always warp home to it.
  //
  // P13-2 WP-2C adds the GREATER return scroll. The market used to be a destination you chose
  // to visit; since the surfacing it is the first roof a player sees after finishing the
  // Heartrot, and what they need at that moment is a way back DOWN to the Rotheart for cleanup
  // and back up again. returnScroll2 (twoWay: it opens a return portal where you left) is
  // exactly that tool. It is the ONLY stock change — the master benches, not the shelf, are
  // what the town is for.
  wick: {
    name: 'Wick', title: 'Master Provisioner', kind: 'shop',
    look: { fur: 3, belly: 2, eyes: 2, ears: 2, tail: 2, patch: 1, hat: 'apron' },
    idle: 'Only the good stuff this high up: tonics, scrolls, and a way back to my counter.',
    stock: [
      { b: 'moonBerry', q: 1 },
      { b: 'honeycomb', q: 1 },
      { b: 'moonbloomTonic', q: 1 },
      { b: 'returnScroll', q: 1 },
      { b: 'returnScroll2', q: 1 },
      { b: 'boughmarketScroll', q: 1 },
    ],
  },
  // Canopy townsfolk — flavor only (a friendly line when talked to).
  linden: {
    name: 'Linden', title: 'Canopy Weaver', kind: 'townsfolk',
    look: { fur: 7, belly: 1, eyes: 1, eyeShape: 2, ears: 2, tail: 4, patch: 0 },
    idle: 'Silk spun from the high boughs holds a charm better than any lowland fiber, they say.',
  },
  marrow: {
    name: 'Old Marrow', title: 'Retired Master', kind: 'townsfolk',
    look: { fur: 9, belly: 3, eyes: 0, eyeShape: 3, ears: 0, tail: 2, patch: 2, hat: 'hood' },
    idle: 'Climbed my last bough years ago. Now I just watch the young ones master theirs.',
  },
  // ---- P13-2 WP-3G — THE SUMMIT HOLD'S ONE SHOPKEEPER ----
  // An expedition quartermaster, not a second Wick. NO GEAR AND NO REPAIRS: gear is the
  // Boughmarket's job and it is one door below, so stocking a blade here would turn the last
  // roof before the climb into a smaller version of the town you just left. What he sells is
  // what you consume on a climb you may not come back from — food, and the three ways home.
  // The Summit Hold Scroll is sold NOWHERE ELSE, so owning one is proof you got here on foot.
  outfitter: {
    name: 'Quill', title: 'Hold Outfitter', kind: 'shop',
    look: { fur: 13, belly: 1, eyes: 2, eyeShape: 4, ears: 1, tail: 3, patch: 1, hat: 'hood' },
    idle: "No blades, no mending. The market below does both better. I sell what runs out up there, and three different ways back down.",
    stock: [
      { b: 'moonBerry', q: 1 },
      { b: 'honeycomb', q: 1 },
      { b: 'returnScroll', q: 1 },
      { b: 'returnScroll2', q: 1 },
      { b: 'summitScroll', q: 1 },
    ],
  },
  oakrest: {
    name: 'Thimble', title: 'Oakrest Keeper', kind: 'shop',
    look: { fur: 6, belly: 1, eyes: 1, eyeShape: 2, ears: 1, tail: 1, patch: 0, hat: 'apron' },
    idle: "You climbed all the way up! Kettle's on. Berries, sap and a scroll home, and the perch is round the side.",
    note: 'Sell me what you found on the road. The glide perch on the deck takes you home.',
    stock: [
      { b: 'redBerry', q: 1 },
      { b: 'brambleBerry', q: 1 },
      { b: 'spruceSap', q: 1 },
      { b: 'honeycomb', q: 1 },
      { b: 'returnScroll', q: 1 },
    ],
  },
  thornrest: {
    name: 'Sloe', title: 'Thornrest Keeper', kind: 'shop',
    look: { fur: 9, belly: 2, eyes: 0, eyeShape: 3, ears: 2, tail: 3, patch: 1, hat: 'hood' },
    idle: "Mind the thorns on the way up. Going down to the Cellar? Take a torch. Two, if you like the dark less than I do.",
    note: 'Sell me what the brambles gave you. The glide perch on the deck takes you home, or to any perch you have found.',
    stock: [
      { b: 'brambleBerry', q: 1 },
      { b: 'emberBerry', q: 1 },
      { b: 'torch', q: 1 },
      { b: 'spruceSap', q: 1 },
      { b: 'toadstoolNibble', q: 1 },
      { b: 'returnScroll', q: 1 },
    ],
  },
  // Gloamrest, in the High Canopy's great giant co0, the last roof before the Hollow Deep.
  gloamrest: {
    name: 'Lumen', title: 'Gloamrest Keeper', kind: 'shop',
    look: { fur: 12, belly: 1, eyes: 2, eyeShape: 5, ears: 0, tail: 2, patch: 2, hat: 'hood' },
    idle: "It is always dusk up here, so the lamps stay lit. Rest a while. The Hollow Deep is no place to arrive hungry.",
    note: 'Sell me what the canopy gave you. The glide perch on the deck takes you to any perch you have found.',
    stock: [
      { b: 'emberBerry', q: 1 },
      { b: 'moonBerry', q: 1 },
      { b: 'hazelnutPaste', q: 1 },
      { b: 'spruceSap', q: 1 },
      { b: 'honeycomb', q: 1 },
      { b: 'returnScroll', q: 1 },
    ],
  },
  // Windward Camp, on Crownreach's top ledge beside the Sunthrone's gate: a tent of a house with its back to
  // the wind. No Summit Hold Scroll (Quill sells it and nobody else, by design).
  windward: {
    name: 'Gale', title: 'Windward Camp Keeper', kind: 'shop',
    look: { fur: 13, belly: 3, eyes: 1, eyeShape: 4, ears: 1, tail: 4, patch: 0, hat: 'hood' },
    idle: "You made Crownreach. Sit out of the wind a moment. The Sunthrone is one stair up, and nothing up there sells berries.",
    note: 'Sell me what the climb gave you. The glide perch takes you down to any perch you have found.',
    stock: [
      { b: 'moonBerry', q: 1 },
      { b: 'hazelnutPaste', q: 1 },
      { b: 'honeycomb', q: 1 },
      { b: 'returnScroll', q: 1 },
      { b: 'returnScroll2', q: 1 },
    ],
  },
  // Traveling merchant — only in town some days; stock rotates daily (see game.js).
  merchant: {
    name: 'Pemberton',
    title: 'Traveling Merchant',
    kind: 'shop',
    look: { fur: 6, belly: 3, eyes: 1, ears: 2, tail: 1, patch: 0, hat: 'hood' },
    idle: 'Wares from far roads, friend. Different every time I pass through!',
  },
  // ---- THE SKYWARD DOOR (the Endless Climb's entrance, plan §2.2, brief 2) ----
  //
  // An NPC_DEFS entry with its own `kind` and one branch in game.js's handleInteract, and nothing
  // else. STATION_DEFS.beacon (the Answering Beacon, below) is the precedent for an interactable
  // that is a kind and a sentence rather than a system. This one is not read-only, it TRAVELS you,
  // which is why both the story gate and the destination live on the server side of that branch and
  // neither is ever sent to the client (HZ-Vertical: no field anywhere names an UP target).
  //
  // It is NOT authored into shared/levels/elderwood5.json. server/zones.js injects it at the
  // Sunthrone's EXISTING `pois.beacon` tile, so shipping the sky costs no re-bake of the one zone
  // EW-3, EW-4 and EW-5 all pin. It is ABSENT from the zone payload entirely for a player who has
  // not finished Old Mast's 'firstDrey', so the summit stays purely an ending until the story says
  // otherwise and the first arrival is untouched.
  //
  // `look` is deliberately omitted: this is a door in the air, not a squirrel. The client renders an
  // unknown npc with its default body today, which is the right degrade (a visible, interactable
  // thing standing at the brazier) and is brief 3's to dress. `idle` is carried though the 'skyward'
  // branch sends its own copy, because every other def has one and a def with a missing field is how
  // a future refactor earns a crash. No em dashes: test/noemdash walks NPC_DEFS as a table.
  skyward: {
    name: 'The Skyward Door',
    title: 'the way above the crown',
    kind: 'skyward',
    idle: 'The beacon light goes up, and it does not stop.',
  },
};

// LIVING DREY P2 — the poses an ambient NPC may play at a post.
//
// A DELIBERATE SUBSET of the client's animateSquirrel branches, not the player roster: no
// dances, no flips, no persistent poses (sit/sleep/curlnap would leave a walker stuck in a
// pose the moment its dwell ended, because nothing ever sends a townsfolk an emote:null), and
// nothing that reads as a player showing off. What is left is idle life — glancing around,
// grooming, a greeting wave, a small bow. `wave` is here because the pair-greeting beat
// (game.js) is the single most "living world" thing two townsfolk can do.
//
// It is also the ALLOWLIST for an authored `emotes` array on a poi, so a level document can
// choose from these and nothing else — an unknown string is dropped, never forwarded.
export const NPC_EMOTES = new Set([
  'wave', 'bow', 'point', 'shrug', 'cheer', 'flex',
  'facerub', 'tailfluff', 'earscratch', 'lookabout',
]);

export const STATION_DEFS = {
  tinker: { name: 'Tinker Bench', kind: 'craft', prof: 'tinker' },
  nutsmith: { name: 'Nutsmith Anvil', kind: 'craft', prof: 'nutsmith' },
  // SECOND TOWN P1 — the three MASTER TRAINERS (one per profession), craft stations flagged
  // master:true. They teach the master-gated Masterwork recipes (professions.js) and read the
  // mastery band cap; a bench without master:true (the Drey's) stays journeyman-only. The Master
  // Forager has no craft recipes today (foraging levels by gathering, not crafting) — his stall
  // still opens the craft window so a forager can read their mastery-band level and status.
  mastertinker: { name: 'Master Tinkerer', kind: 'craft', prof: 'tinker', master: true },
  masternutsmith: { name: 'Master Nutsmith', kind: 'craft', prof: 'nutsmith', master: true },
  masterforage: { name: 'Master Forager', kind: 'craft', prof: 'forage', master: true },
  mirror: { name: 'Preening Mirror', kind: 'mirror', cost: 25 },
  noticeboard: { name: 'Noticeboard', kind: 'board' },
  vista: { name: 'The Vista', kind: 'vista' },           // the periscope: survey every zone you have visited
  bell: { name: 'The Founding Bell', kind: 'bell' },      // Crown: ring it for all of town
  lookout: { name: 'The Drey Almanac', kind: 'lookout' }, // Crown: daily acorns + dungeon of the day
  carve: { name: 'Carve a Mark', kind: 'carve', cost: 5 }, // base of the Oak: leave a message
  shrine: { name: 'The Acorn Shrine', kind: 'shrine' },    // plaza: communal acorn-sink world goal
  relic: { name: 'The First Acorn', kind: 'relic' },       // Heart of the Oak gallery: founding lore + a one-time gift
  // ---- P13-2 WP-3H / WP-3I — THE SUMMIT HOLD'S TWO READING STATIONS ----
  // Both are read-only by design: they send a line and change NOTHING. That is the point of
  // putting them in a town whose only service is a view — a station that paid out would make
  // the Hold a stop on a farm route, and a station that stored state would need persistence,
  // sanitization and a migration for a sentence. The beacon reads `char.summited`, a flag that
  // already exists (game.js's summit ritual), so the crown chain gets a persistent, visible
  // payoff for exactly zero new character state.
  beacon: { name: 'The Answering Beacon', kind: 'beacon' },
  nameswall: { name: 'The Names Wall', kind: 'nameswall' },
  // THE HOLLOW (lane H, plan §5.3): the third Hollow door, a knothole by Old Mast's hearth in the
  // Summit Hold, so the town where Act III and IV players live has one. No keeper stands at it,
  // and its kind is 'hollow' rather than 'bank' on purpose: the quest store offers every 'bank'
  // it can find as a place to hang a quest (server/quests-store.js GIVER_KINDS), and a station has
  // no voice to offer one with. game.js treats both kinds as a Hollow door.
  hollowdoor: { name: 'Your Hollow', kind: 'hollow' },
  // cozy treehouses: a crown outpost's GLIDE PERCH, the smallest honest flight path. Using it once
  // DISCOVERS it (char.perches); from it you glide to any zone you have visited, even out of the
  // unsafe wild (it is a perch, not a combat escape: the same arrival lock and seal gates hold), and a
  // periscope or perch trip TO a zone whose perch you have found lands you on that perch. game.js.
  glideperch: { name: 'Glide Perch', kind: 'flight' },
  // THE DREY PLAYGROUND: an ACORN CACHE, a small reward up high. It pays the first time each
  // character finds it each day (char.caches, keyed by zone and cache id; game.js kind 'cache'),
  // and is otherwise an empty basket until tomorrow, so a cache in a safe town is a reason to come
  // back and never a loot pump. Placed from pois.caches (server/zones.js), not pois.stations,
  // because a town has several.
  cache: { name: 'Acorn Cache', kind: 'cache', acorns: 12 },
};

// ---------------------------------------------------------------------------
// WP-F — author-defined custom NPCs (HZ-5).
//
// The level editor may write pois.npcs[key] = { tx, ty, custom: {...} } for an NPC
// that has no NPC_DEFS entry. buildOneZone spawns it via NPC_DEFS[key] ||
// sanitizeCustomNpc(poi.custom), so the def now originates from CLIENT DATA, not code.
// This sanitizer is the hard trust boundary:
//
//  - kind is FORCED to 'townsfolk' — never read from input. A custom NPC is flavor +
//    one idle line and NOTHING else: it can never become a shop, bank, or quest-giver
//    (those carry real economy/progression behaviour keyed off `kind` in game.js). Any
//    attempt to smuggle kind:'shop'/'bank'/'quest', stock, prof, or quest wiring is
//    simply not copied out — only the six fields below survive.
//  - name/title/idle run through server/namefilter.js (checkName/checkChat), are stripped
//    of control chars, whitespace-collapsed, and length-capped.
//  - look fields are clamped to valid ranges, mirroring sanitizeChar/sanitizeLook.
//  - anything malformed degrades to a safe, mute-ish townsfolk — never a crash, never an
//    escalation.
const CUSTOM_NAME_MAX = 24;
const CUSTOM_TITLE_MAX = 24;
const CUSTOM_IDLE_MAX = 160;
// LIVING DREY P2 — author-defined BARKS. Shorter than idle (160) on purpose: a bark is a
// bubble over a head, not a paragraph, and 120 characters is already two lines of it.
const CUSTOM_BARK_MAX = 120;
// The ARRAY cap, and the reason it is a separate constant with its own paragraph: barks are the
// first custom-NPC field that is a LIST, and a list is a multiplier on per-item work. cleanText
// runs the moderation gate (checkChat) on every entry, at every zone build, forever. An authored
// `barks` of 100 000 entries must therefore cost O(8), not O(100 000) — which is a property of
// WHERE the cap is applied, not that one exists: `.map(clean).slice(8)` is the same code with
// none of the protection. SLICE FIRST, MAP SECOND. (The NaN-acorn lesson from W12-D in a
// different suit: authored data is hostile until clamped, and clamped means clamped BEFORE the
// expensive part.) The per-ENTRY byte cost is bounded separately, by the level document's own
// payload ceiling (WS_MAX_PAYLOAD / MAX_LEVEL_CELLS in server/index.js + leveledit.js).
const CUSTOM_BARKS_MAX = 8;
const NPC_HATS = new Set(['apron', 'hood', 'monocle']);
const DEFAULT_CUSTOM_NAME = 'Townsfolk';
const DEFAULT_CUSTOM_IDLE = '...';

const clampLook = (v, max) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));

// SEC-XSS (defense in depth): a custom NPC's name/title/idle is rendered by the client in the NPC
// window header, the idle-quote line, and — with NO click at all — the proximity interact hint. The
// moderation gate below is NOT a markup filter: namefilter.js's normalize() discards everything
// except a-z, so `<img src=x onerror=alert(1)>` normalizes to `imgsrcxonerror` and passes clean.
// Strip the characters that can open a tag or break out of a quoted attribute; apostrophes,
// ampersands and normal punctuation stay (an `&lt;` entity decodes to text, never to a tag), so
// "Rowan's" and "Nuts & Bolts" still read correctly.
const stripMarkup = (s) => s.replace(/[<>"]/g, '');

// Trim → strip control chars → strip markup → collapse whitespace → cap length → moderation gate.
// Returns `fallback` for anything empty, non-string, or that trips the chat filter.
function cleanText(s, max, fallback) {
  if (typeof s !== 'string') return fallback;
  // Drop control chars (incl. newlines/tabs), collapse runs of whitespace, trim, cap length.
  let out = '';
  for (const ch of s) { const cc = ch.codePointAt(0); out += (cc < 0x20 || cc === 0x7f) ? ' ' : ch; }
  const t = stripMarkup(out).replace(/\s+/g, ' ').trim().slice(0, max);
  if (!t) return fallback;
  return checkChat(t).ok ? t : fallback;
}

export function sanitizeCustomNpc(custom) {
  const c = (custom && typeof custom === 'object' && !Array.isArray(custom)) ? custom : {};
  const look = (c.look && typeof c.look === 'object' && !Array.isArray(c.look)) ? c.look : {};
  const nameRaw = cleanText(c.name, CUSTOM_NAME_MAX, DEFAULT_CUSTOM_NAME);
  // The name additionally passes the stricter NAME filter (reserved-word / staff-impersonation
  // guard) on top of the chat filter cleanText already applied.
  const name = checkName(nameRaw).ok ? nameRaw : DEFAULT_CUSTOM_NAME;
  const def = {
    name,
    title: cleanText(c.title, CUSTOM_TITLE_MAX, ''),
    kind: 'townsfolk', // FORCED — the allowlist. Never sourced from input (HZ-5).
    idle: cleanText(c.idle, CUSTOM_IDLE_MAX, DEFAULT_CUSTOM_IDLE),
    look: {
      fur: clampLook(look.fur, 17), // #49: mirrors FUR_COLORS.length (0..17) in public/js/actors.js

      belly: clampLook(look.belly, 3),
      eyes: clampLook(look.eyes, 11),
      eyeShape: clampLook(look.eyeShape, 5),
      eyes2: clampLook(look.eyes2, 12),
      ears: clampLook(look.ears, 3),
      tufts: tuftsOf({ ears: clampLook(look.ears, 3), tufts: look.tufts }),
      tail: clampLook(look.tail, 5), // 0..5 (adds curved) — mirrors sanitizeLook + TAIL_STYLES in public/js/actors.js
      patch: clampLook(look.patch, 2),
    },
    custom: true, // marks this runtime def as author-defined (never a code NPC)
  };
  if (NPC_HATS.has(look.hat)) def.look.hat = look.hat;
  // LIVING DREY P2 — BARKS. The cap lands BEFORE the map (see CUSTOM_BARKS_MAX). Everything
  // else comes free by reusing cleanText verbatim: control chars stripped, `<`/`>`/`"` stripped
  // (stripMarkup — load-bearing here, because a bark is rendered into a canvas sprite AND may
  // reach a DOM path), whitespace collapsed, length capped, checkChat moderation applied, and
  // anything that trips the filter dropped rather than rendered. `.filter(Boolean)` is what
  // turns a rejected line into a shorter pool instead of a run of empty bubbles.
  //
  // Note what is NOT here: nothing about barks re-opens the `kind` gate above. A custom NPC
  // with barks is still a townsfolk and still nothing else. And there is no inbound bark
  // message anywhere in this design — the server picks from THIS sanitized pool by index and
  // never accepts bark text from a client frame.
  const barks = Array.isArray(c.barks) ? c.barks.slice(0, CUSTOM_BARKS_MAX) : [];
  def.barks = barks.map((b) => cleanText(b, CUSTOM_BARK_MAX, '')).filter(Boolean);
  return def;
}
