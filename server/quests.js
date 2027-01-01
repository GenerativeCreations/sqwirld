// Quests: the 6-chapter main line ("The Hollowing") given by Old Burr,
// plus procedural side quests on the Drey noticeboard.

import { S, sendTo, nid } from './state.js';
import { markDirty, clampQuestRewards, setQuestDefResolver } from './persistence.js';
import { addItem, dropLoot, removeQty, countOf, rollQuestGear } from './loot.js';
import { ENEMY_TYPES } from './enemies.js';
import { BASES } from '../shared/items.js';
import { ZONE_DEFS } from '../shared/dungeon.js';
// ACT III FOLD — the act table the journal header and the client's Act card BOTH read, so the two
// can never name different acts for the same chapter. See shared/acts.js for the contract.
import { actOfChapter } from '../shared/acts.js';
// P12-1 — the in-game quest editor's store. A BENIGN CYCLE (the depths.js↔zones.js precedent):
// quests-store.js imports the code quest bodies from here for its catalogue and its reward-band
// curve, and both sides only touch the other's exports at CALL time, never at module-evaluation
// time. Read server/quests-store.js's header for the override/tombstone/invariant contract.
import {
  customQuestDef, authoredChainFor, authoredGiverKeys, authoredBoardQuests, giverOverrides,
  // W14 FOLD — aliased, because two DIFFERENT clamps legitimately share this name and both are
  // pinned by tests. persistence's is the type/bounds clamp (NaN, Infinity, unknown unlock);
  // this one is the store's level-BAND clamp (an authored quest may not out-pay its level; a
  // code id passes through). See rewardsFor below, which is the single rail that runs both.
  clampQuestRewards as bandAuthoredRewards,
  questTitleOf,
} from './quests-store.js';

export const MAIN_QUESTS = [
  {
    id: 'meadow1', chapter: 1, name: 'Find Your Feet', lvl: 1,
    // W12-A / atlas F5: this said "north through the hedge" — the WRONG way. The Drey's
    // meadow gate is pois.meadowGate at {cx, cy+28}, "down at the southern border"
    // (shared/dungeon.js), and ZONE_MAP_POS draws the meadow below the Drey.
    //
    // ZONE REORDER D3 rewrote the JUSTIFICATION: the old reason ran "the northern gate is the
    // Mossy Cellar's — a L3-6 zone a green chapter-1 squirrel should not find", and the Drey has
    // no northern cellar gate any more (D3 retired that tunnel to a bolted hatch in the NE
    // corner). The DIRECTION is unchanged and now true for a stronger reason: the Drey's only
    // field gate is the southern one, so "south through the hedge" is the only thing this line
    // could say. test/wayfinding.mjs's F5 precondition asserts exactly that.
    //
    // LENGTH: 41 words → 22. This text is the last thing a new player reads before their first
    // fight, and the onboarding funnel measured 231 words-before-first-mouse against a ~210
    // target — the whole remaining gap lived here. Two clauses carried the cut:
    //   · "Before the dark below swallows you whole" — foreshadowed the Cellar as the next stop.
    //     Under D2 it ISN'T: the road runs Meadow → Bramblewood → Cellar, and meadow2 now carries
    //     the brambles breadcrumb. Cutting it is a correctness fix that happens to be free words.
    //   · "down past the burrow ring" — a landmark the meadow generator does not author, so it
    //     was scenery a player could not navigate by.
    // What survives is everything load-bearing: the zone name, the direction, the count, and the
    // come-back-to-me that makes Old Burr the turn-in.
    text: 'Green as a spring shoot. Cut your teeth in the Sunlit Meadow, south through the hedge. Eight field mice, then report back.',
    goal: { kind: 'kill', type: 'fieldmouse', n: 8 },
    rewards: { xp: 80, acorns: 25, item: { b: 'leafCap', r: 1 } },
  },
  {
    id: 'meadow2', chapter: 2, name: 'The Old Warthopper', lvl: 4,
    text: 'A surly old toad lords over the meadow pond. Warthopper, the sqwirls name him. Show him a young paw\'s mettle. Down him, and you will be ready for the cellar dark, though the way to it runs through the brambles at the meadow\'s south end now.',
    goal: { kind: 'kill', type: 'toadking', n: 1 },
    rewards: { xp: 180, acorns: 60, gearTier: 1 },
  },
  {
    id: 'main1', chapter: 3, name: 'Rumblings Below', lvl: 6,
    text: 'Rats gnaw at our stores from the Mossy Cellar, down past the Bramblewood, where the thorns give out to old stone. Thin their numbers, young one. Eight should send a message.',
    goal: { kind: 'kill', type: 'rat', n: 8 },
    rewards: { xp: 120, acorns: 50, item: { b: 'twigSword', r: 1 } },
  },
  {
    id: 'main2', chapter: 4, name: 'The Rat King', lvl: 8,
    text: 'There is a king beneath the moss, fat on stolen grain. No more crowns in my cellar. Topple him.',
    goal: { kind: 'kill', type: 'ratking', n: 1 },
    rewards: { xp: 300, acorns: 150, gearTier: 2 },
  },
  {
    id: 'main3', chapter: 5, name: 'Into the Tangle', lvl: 9,
    text: 'The Hollowing spreads past the cellar into the Tangled Warren. Bring me five silk fibers. I must bind the old wards.',
    goal: { kind: 'gather', base: 'fiber', n: 5 },
    rewards: { xp: 350, acorns: 100, item: { b: 'sapCharm', r: 1 } },
  },
  {
    id: 'main4', chapter: 6, name: 'The Broodmother', lvl: 11,
    text: 'The wards held, barely. The webs all lead to one great spinner. End the Broodmother before her brood ends us.',
    goal: { kind: 'kill', type: 'broodmother', n: 1 },
    rewards: { xp: 700, acorns: 250, gearTier: 3 },
  },
  {
    id: 'main5', chapter: 7, name: 'The Hollowing', lvl: 12,
    text: 'Now you have seen it: the rot walks. Twelve rootlings stand between us and the heart of the Hollowed Roots.',
    goal: { kind: 'kill', type: 'rootling', n: 12 },
    rewards: { xp: 900, acorns: 300, item: { b: 'honeycomb', q: 3 } },
  },
  {
    id: 'main6', chapter: 8, name: 'The Shining Thief', lvl: 14,
    text: 'At the heart of it all: a Magpie, hoarding the Oak\'s stolen light. Take back the Heart of the Oak. Take back our home.',
    goal: { kind: 'kill', type: 'magpie', n: 1 },
    rewards: { xp: 1800, acorns: 500, item: { b: 'heartOfOak', r: 2 } },
  },
  {
    id: 'main7', chapter: 9, name: 'The Moon-Owl', lvl: 15,
    text: 'The Hollowing is broken below, but the Oak is not yet whole. Far above the clouds, in the High Canopy, the Moon-Owl screeches at the stars: oldest and coldest of the boughs. Climb the Hollowed Roots to the canopy and still its wings, before the rot learns to fly.',
    goal: { kind: 'kill', type: 'moonowl', n: 1 },
    // GEAR BALANCE (decision 4): Heroic, was Legendary, so L15 is not a 165%-of-the-sheet cliff.
    rewards: { xp: 2500, acorns: 800, item: { b: 'moonpiercer', r: 3 } },
  },
  {
    id: 'main8', chapter: 10, name: 'Into the Deep', lvl: 16,
    text: 'The Moon-Owl\'s fall shook something loose past her own perch: behind the High Canopy a burrow cracked open where no burrow should be. Rotgrubs boil up from the dark. Go down, young one. Thin them, and see how deep the rot truly goes.',
    goal: { kind: 'kill', type: 'rotgrub', n: 10 },
    rewards: { xp: 3200, acorns: 900, gearTier: 5 },
  },
  // WP-4D: Act II zones 2-3 (Rotheart, Sunless Root) get their own chapters, same
  // established pattern as chapters 5/7 — a mob-count chapter that introduces the new
  // zone's signature fodder, THEN a boss-kill finale chapter. Neither of Zone 2's or
  // Zone 3's bosses (heartofhollowing, heartrot) is gated by main9 — only heartrot, the
  // Act II finale, is a boss-kill chapter, matching the precedent that hollowdeep's own
  // boss (the Gnarl) isn't main-quest-gated either.
  {
    id: 'main9', chapter: 11, name: 'The Rotheart', lvl: 22,
    text: 'Past the Deep the tunnels widen into something older, and the diggers have taken to calling it the Rotheart, though none who pushed far in came back to argue the name. What walks there wears a sqwirl\'s shape gone hollow, rot where the marrow ought to be. Twelve of them, young one. Whatever answers to a blow out there isn\'t kin anymore. Treat it as such.',
    goal: { kind: 'kill', type: 'hollowed', n: 12 },
    rewards: { xp: 4200, acorns: 1100, gearTier: 5 },
  },
  {
    id: 'main10', chapter: 12, name: 'The Heartrot', lvl: 29,
    text: "Deeper than the Rotheart, where the roots turn black and the air forgets how to move: that's where it lives. The Heartrot, the very source of the rot that's plagued this Oak since before you dropped from the nest. End it, and you end the Hollowing for good. Do this, and I think you'll come back changed. The deep roots leave their mark on those who beat them.",
    goal: { kind: 'kill', type: 'heartrot', n: 1 },
    // GEAR BALANCE (decision 4): Heroic, was Legendary; weapon luck matters again from L29.
    rewards: { xp: 6800, acorns: 1800, item: { b: 'rootpiercer', r: 3 }, unlock: 'burrowdash' },
    // ACT III FOLD — THE ACT II → ACT III HAND-OFF, and it costs no wire change: turnInQuest
    // already toasts `↪ ${def.pointer}` for any quest carrying one (built for the drill relay).
    // Held to the drill-pointer discipline of six words or fewer. This is the line that stops a
    // giver change reading as the story stopping: the finished giver names who is next, the WoW
    // campaign-chapter doctrine that the plan's §2.1 argues for.
    pointer: 'Old Mast waits at the Summit Hold.',
  },
  // -------------------------------------------------------------------------
  // ACT III, "The Crooked Climb" (chapters 13-17) — THE FIRST DREY questline (W10-B/E8): Old Mast,
  // Last Warden of the High Boughs, at the Summit Hold hearth. One beat per Elderwood tier,
  // carrying the climb from the Roothold to the Sunthrone, which is the literal top of the world
  // tree (ASCENT_SUMMIT_Y, shared/dungeon.js). The lore anchor rides the text: the carved
  // GALLERIES above are the FIRST DREY, the ancestral home the Redtail emptied; the Drey below is
  // only the refugee settlement that forgot.
  //
  // These five were `ELDERWOOD_QUESTS`, a flat giver-keyed chain walked by nextChainQuest. The
  // fold changed exactly two things about them: they gained `chapter` and they kept `giver`.
  // Ids, names, levels, goals, rewards and text are unchanged, verbatim. ELDERWOOD_QUESTS itself
  // survives as a derived view below, so every importer keeps working.
  // -------------------------------------------------------------------------
  {
    id: 'legsBoughs', chapter: 13, giver: 'oldmast', name: 'Legs for the Boughs', lvl: 33,
    text: "So you mean to climb. The boughs do not forgive a ground-runner's legs, so first: LEGS. Take my old climbing-iron up through the knothole and set it in the Underbough, where the first windings begin, then bring me word. Mind the great snake at the ascent. The Coilmother has claimed the Roothold past the knothole, and the way up will not open while she coils. When you stand inside the trunk and look up, little one, know what you are looking at: the road to the First Drey. Our TRUE home, before the Drey below, before the Redtail.",
    goal: { kind: 'deliverzone', zone: 'elderwood2' },
    rewards: { xp: 5200, acorns: 1300, gearTier: 6 },
  },
  {
    id: 'darkWindings', chapter: 14, giver: 'oldmast', name: 'The Dark Windings', lvl: 36,
    text: "Word came back darker than I feared. Something hunts the Underbough's windings: a pine marten, quick as spilled shadow. Sable, the wardens named him, back when there were wardens to do the naming. Understand: the squirrels below call their Drey home, but it was only ever our haven-in-exile. Home is ABOVE: the carved Galleries, the First Drey, every hall of it emptied the year the Redtail came. I will not have the road home stalked. Go into the windings and finish Sable, and when he melts up the trunk to drop on you from the dark, watch the bark, not the floor.",
    goal: { kind: 'kill', type: 'sable', n: 1 },
    rewards: { xp: 7400, acorns: 1900, gearTier: 6 },
  },
  {
    id: 'honeyedRoad', chapter: 15, giver: 'oldmast', name: 'The Honeyed Road', lvl: 38,
    text: "Above the windings the Spiral climbs the open sky, and the hive has waxed the old knothole passages shut. Their Queen sits a waxen throne where our lamplighters once walked, and her drones seal the road with honey and wax. Break the Waxen Queen, and the honeyed road lies open to the Firstbranch Overlook. Stand there and LOOK UP: the trunk climbs past all sight, and somewhere above waits the First Drey: the Galleries our kind carved, every cradle empty since the Redtail's shadow first swept these boughs. You have felt that shadow cross the bark. Remember, when it passes: that is what stands between us and home.",
    goal: { kind: 'kill', type: 'waxenqueen', n: 1 },
    rewards: { xp: 9200, acorns: 2400, gearTier: 6, item: { b: 'honeycomb', q: 5 } },
  },
  // The CROWN beats (E8, levels 4-5) — the questline's climax at the top of the world.
  {
    id: 'larderThorns', chapter: 16, giver: 'oldmast', name: 'The Larder of Thorns', lvl: 39,
    text: "You have stood on the Overlook and looked up. Now climb into it. Above the honeyed road the branches go storm-bare and thin, and a SHRIKE has made a king of himself up there. Thornbeak, they'd have called him, in the naming-years. He larders his kills on the thorns, and he'll thorn you the same: he SNATCHES you off the boughs and drops you to the winds below. Do not fight where you cannot fall. Break Thornbeak and clear the crown. The First Drey is one climb higher, and I would see its lamps lit before I die.",
    goal: { kind: 'kill', type: 'thornbeak', n: 1 },
    rewards: { xp: 11200, acorns: 3000, gearTier: 6 },
  },
  {
    id: 'firstDrey', chapter: 17, giver: 'oldmast', name: 'The First Drey', lvl: 40,
    text: "This is the last climb, little one, to the Sunthrone, where the boughs touch the dawn and the cloud sea lies open below. She waits there: SKYREAVER, the Redtail, whose shadow you have felt cross every branch since the Roothold. It was her kind that emptied the First Drey, the carved Galleries above, our TRUE home, every cradle cold since. Break the Redtail and the shadow lifts from the boughs for good. Then come and tell me, and the BEACON on the summit will burn again, so every sqwirl in the Drey below looks up and knows the road home is open. You will have climbed the whole of the Eldertree. The Dawnstone comes from that fire. Carry it, and let them see it.",
    goal: { kind: 'kill', type: 'skyreaver', n: 1 },
    rewards: { xp: 14000, acorns: 4200, gearTier: 6, item: { b: 'dawnstone' } },
    // The Act III → Act IV hand-off. Chapters 18-21 (the Stonebough Spur) are a separate brief;
    // this pointer is the breadcrumb they land behind, and it is deliberately about the MOUNTAIN
    // rather than about height. Chapter 17 IS the altitude climax; the Aerie is the top of the
    // stone beside the tree, and the story never claims otherwise.
    pointer: 'Something on the mountain answered.',
  },
  // -------------------------------------------------------------------------
  // ACT IV, "Under the Shade" (chapters 18-21), THE STONEBOUGH SPUR. The last three zones in the
  // game carried no story at all: a player who finished chapter 17 at the Sunthrone was told the
  // tale was over with five levels and three zones still above them. These four chapters carry the
  // spine out onto the stone and finish on Stormcrown in the Aerie, at L44.
  //
  // THE PREMISE USES ONLY SHIPPED LORE, which is why it needed no new content anywhere else:
  //   · Skyreaver's death silences the shadow-passes region-wide (server/enemies.js, the
  //     shadowHush handling in game.js). The Redtail was the tree's terror AND the thing keeping
  //     the mountain off it.
  //   · Chapter 17's turn-in lights the Dawnstone and the Answering Beacon on the summit
  //     (server/game.js, the summit ritual). A fire on the crown can be seen from the mountain.
  //   · Stormcrown already ships written as "the mountain king even Skyreaver fears"
  //     (server/enemies.js). He is the thing that answers the beacon.
  // So Act IV is not "higher" than Act III. Chapter 17 is and remains the ALTITUDE climax (the
  // Sunthrone is the literal top of the world tree, ASCENT_SUMMIT_Y, policed by travelgates EW-4);
  // Act IV is the thing that was watching the tree from the rock next to it.
  //
  // TWO GIVERS, ONE SPINE. Chapter 18 is Old Mast's, spoken at the Summit Hold with the beacon
  // burning behind him: he is the one who names the old crossing and sends you to Rowan. Chapters
  // 19-21 are Rowan's, at the Stonebough Crossing, because the Spur has NO safe zone: turning three
  // chapters in at the Summit Hold would be three walks back down four Elderwood tiers. The
  // Crossing is the Spur's only boss-free zone and the catch deck both other spur zones fall to,
  // so every player up here lands at her feet already. This is the WoW forward-camp pattern, and it
  // is the whole reason Rowan exists.
  //
  // NO `talk` GOAL ON A CHAPTER, EVER. completeTalkQuest never advances char.chapter (see its
  // comment below), so a talk chapter would freeze the spine permanently at that number. Chapter 18
  // is a `deliverzone` for exactly this reason: it is the "get onto the new tier and report" beat,
  // the same shape chapter 13 uses to open the Elderwood, and it turns in at its giver.
  // -------------------------------------------------------------------------
  {
    id: 'spur1', chapter: 18, giver: 'oldmast', name: 'The Bough Into Stone', lvl: 40,
    text: "The beacon has not gone out since you lit it, and that is the trouble. A fire on the crown can be seen from a long way off, and the mountain has been watching this tree for longer than our kind has lived in it. There is a bough out east that runs clean into the rock, the old crossing. Nobody has needed it since the naming years. Carry my mark out along it and set it where the bark gives way to stone. Rowan keeps the crossing camp, if she is still alive to keep it. Tell her the boughs are quiet again and that the Warden sent you. Then come back and tell me she lives.",
    goal: { kind: 'deliverzone', zone: 'stonebough' },
    rewards: { xp: 15500, acorns: 4600, gearTier: 6 },
  },
  {
    id: 'spur2', chapter: 19, giver: 'rowan', name: 'Wind and Carrion', lvl: 41,
    text: "So the Warden is still breathing, and he sends me a squirrel who climbed the Sunthrone. Good. You will need to have. Look up. Those are condors, and they do not hunt, they wait; they have been circling lower every day since your fire went up on the crown. Four of them off the Scarp face will tell me whether they are drifting or gathering. Keep your paws on stone and your back to the rock. Out here the wind is the thing that kills you, and the birds only finish it.",
    goal: { kind: 'kill', type: 'condor', n: 4 },
    rewards: { xp: 17500, acorns: 5200, gearTier: 6 },
  },
  {
    id: 'spur3', chapter: 20, giver: 'rowan', name: 'The Ghost of the Scarp', lvl: 42,
    text: "The condors were gathering. They gather for one reason, and it is not you. There is a cat on this cliff. We call him Longshadow because that is all anyone sees of him: the shadow stretching down the stone a heartbeat before he lands on you. He comes from above, always from above, and he pushes you toward the drop because the drop does his work for him. Break him and the way up the shelves opens. I have wanted that road for eleven years and I have never once had the legs for it.",
    goal: { kind: 'kill', type: 'longshadow', n: 1 },
    rewards: { xp: 20000, acorns: 6000, gearTier: 6 },
  },
  {
    id: 'spur4', chapter: 21, giver: 'rowan', name: 'The Crown of the Storm', lvl: 44,
    text: "Up past the shelves there is a nest built of bones, and the bones are ours. That is the Aerie. Stormcrown holds it: a golden eagle, the king this mountain answers to, and the one thing the Redtail herself gave a wide berth. While he sits that nest, every shadow that ever crossed the boughs came from here, and your beacon has been calling to him all this time. Go up and take the crown off him. Then the tree is ours, the stone is ours, and there is nothing left above either of them.",
    goal: { kind: 'kill', type: 'stormcrown', n: 1 },
    // NO ITEM, DELIBERATELY, and this is the one reward line that will look like an omission to the
    // next author: Stormcrown already drops the Stormfeather at 100% (server/enemies.js), so an
    // item here would hand the same trophy out twice for the same corpse. Recorded rather than
    // left to be "fixed".
    rewards: { xp: 26000, acorns: 7500, gearTier: 6 },
    // The last word on the SPUR belongs to Old Burr. He narrated the whole story from the bottom
    // of the tree and he never leaves it, so the act's close points back down to him rather than
    // forward at nothing. Same free channel every other hand-off rides (turnInQuest's `↪ pointer`).
    //
    // ACT IV amends only the second half of that. Chapter 21 now CLOSES ACT III (the act boundary
    // moved to chapter 22, below), so this is a curtain line and not the end of the story, and the
    // pointer has to say both: hear it from Burr, then go back to Rowan, who is the one standing on
    // the mountain the next act happens on. Six words or fewer is the drill-pointer discipline, so
    // this is two sentences rather than one long one.
    pointer: 'Old Burr will want to hear this. Then see Rowan.',
  },
  {
    id: 'shadeRoad', chapter: 22, giver: 'rowan', name: 'The Road West', lvl: 47,
    text: "You took the crown off the mountain and I watched you do it, and now I will tell you the thing I did not tell you before. The condors were never coming down off the Aerie. They were coming down off the OTHER side. There is a west face to this range and the sun does not reach it, and everything that has ever come at this tree came around that way first. The old crossing runs on past my camp. Nobody has walked it in my lifetime. Walk it, and stand where the light stops, and come back and tell me what is standing there.",
    goal: { kind: 'deliverzone', zone: 'shadegate' },
    rewards: { xp: 36000, acorns: 8500, gearTier: 7 },
  },
  {
    id: 'coldMarrow', chapter: 23, giver: 'rowan', name: 'What the Mountain Grew', lvl: 52,
    text: "Flintmaw. That is a name I have not said out loud since I was a kit, and I had hoped never to. It keeps the gate, which means there is something worth keeping a gate on. The way in goes down, into the rock itself, and there is no sky in there at all. Whatever the mountain has been growing in its own bones has had a long quiet time to do it. Find the deep chamber. Whatever is sitting at the bottom of it is the reason this range has been watching the tree, and I would rather you ended it than met it twice.",
    goal: { kind: 'kill', type: 'marrowmother', n: 1 },
    rewards: { xp: 44000, acorns: 10500, gearTier: 7 },
  },
  {
    id: 'longWatch', chapter: 24, giver: 'rowan', name: 'The Long Watch', lvl: 57,
    text: "There is a stair above the marrow chamber, and it goes up. That should not be possible. We are already through the range; there is nothing left to climb into except the far side of the sky, and the far side of the sky is where the stair comes out. I have seen the light from that place twice in my life, both times on the night something terrible happened in the boughs. Get up onto it. Do not fight what is there yet. Just stand on it and let me know it is real, because I have spent eleven years hoping it was not.",
    goal: { kind: 'deliverzone', zone: 'watchthrone' },
    rewards: { xp: 56000, acorns: 13000, gearTier: 7 },
  },
  {
    id: 'theWatcher', chapter: 25, giver: 'rowan', name: 'The Thing That Was Watching', lvl: 60,
    text: "A throne, you said. Under a sky with no stars in it. Then we have the whole of it at last: the rot in the roots, the shadow on the boughs, the birds coming down off the west face, and one thing sitting above all of it keeping count. Graveclaw. It watched the Hollowing take the deep places and it watched the beacon go up on the crown and it has not moved once, because it has never needed to. Go up and take the watch off it. After that there is nothing above the tree, nothing above the stone, and nothing above you.",
    goal: { kind: 'kill', type: 'graveclaw', n: 1 },
    // NO ITEM, on the same reasoning chapter 21 records: Graveclaw's own table already pays a
    // guaranteed T7 boss roll plus a chance at Graveclaw's Shroud, so an item line here would hand
    // out a second reward for one corpse. gearTier 7 is the class reward, which is what sets the
    // top of the reward curve (see the band note in the commit message).
    rewards: { xp: 80000, acorns: 17000, gearTier: 7 },
    // The story ends where it started. Burr sent the first squirrel down a hole in chapter one and
    // he is still at the bottom of the tree; the capstone points back at him, not at nothing.
    pointer: 'Go home. Old Burr is waiting.',
  },
];

// Intro quest from Sprig: find + speak to Old Burr (a 'talk' objective that
// completes on interacting with him), which kicks off the main line.
export const SEEK_ELDER = {
  id: 'seekElder', name: 'Seek the Elder',
  text: 'Old Burr keeps to the Heart of the Oak, through the great door at the foot of the south trunk. Go and hear what troubles him.',
  goal: { kind: 'talk', npc: 'oldburr' },
  rewards: { xp: 25, acorns: 15 },
};

export const TUTORIAL_QUESTS = [
  {
    id: 'tutMove', giver: 'burrnip', name: 'Paws Under You',
    text: "Up you get, fluffball. Get your paws under you. A few steps each way.",
    goal: { kind: 'drill', sig: 'move', n: 4 },
    auto: true, next: 'auto',
    rewards: { xp: 25, acorns: 5, prof: 'forage' },
  },
  // ── 2 · CAMERA ──────────────────────────────────────────────────────────────────────────
  // The ONE client-reported goal in the game ({t:'coach', step:'look'}), and the only beat that
  // is neither `auto` nor `next:'auto'`: it is turned in AT Burrnip by proximity, and his dialog
  // then offers tutDummy with an Accept button — the one place a new player learns "Accept".
  {
    id: 'tutLook', giver: 'burrnip', name: 'Look Around',
    text: "Now take a look round the Hollow. Turn your head, then come find me. I'm the one in the apron.",
    goal: { kind: 'coach', sig: 'look', n: 1 },
    rewards: { xp: 10 },
  },
  {
    id: 'tutDummy', giver: 'burrnip', name: 'Bonk the Dummy',
    text: "Claws next. Give the dummy a bonk, right here. It won't bite back.",
    goal: { kind: 'drill', sig: 'dummy', n: 1 },
    auto: true, next: 'auto',
    rewards: { xp: 5 },
  },
  // …THEN ON THE MICE. mouse0 (18,14) and mouse1 (23,15) — anchored, first tiles past the r=10
  // safe bubble. 7 and 11 BFS tiles east of Burrnip along the runway. "Good swing!" answers the
  // dummy beat that hands this one over.
  {
    id: 'tutHunt', giver: 'burrnip', name: 'Bonk the Mice',
    text: "Good swing! Two field mice graze up the runway east. Get close and bonk them.",
    goal: { kind: 'kill', type: 'fieldmouse', n: 2 },
    auto: true, next: 'auto',
    rewards: { xp: 15, acorns: 8, gearTier: 1 },
  },
  // ── 4 · BLOCK (addition) ────────────────────────────────────────────────────────────────
  // mouse2 (27,14) is authored for this beat: 20.6 t from spawn, on the runway between the
  // hunt pair and the deck, so the third mouse is ON the way rather than a detour. The signal is
  // damagePlayer's mitigated branch — the strongest in the game; an enemy must actually swing.
  {
    id: 'tutGuard', giver: 'burrnip', name: 'Raise Your Guard',
    text: "One more mouse up the runway. Let it bite with your guard up.",
    goal: { kind: 'drill', sig: 'block', n: 1 },
    auto: true, next: 'auto',
    rewards: { xp: 12, acorns: 4 },
  },
  // ── 5 · LOOT + EQUIP (addition) ─────────────────────────────────────────────────────────
  // tutHunt's gearTier:1 roll landed in the pack one beat ago, unannounced. This is the lesson
  // attached to it. Device-NEUTRAL by construction: the text names no key on either device (the
  // desktop cap and the touch target live in the client's coach card), so there is no textTouch.
  {
    id: 'tutWear', giver: 'burrnip', name: 'Wear It',
    text: "Something fell in your pack off that fight. Wear it. The Hollow's cold.",
    goal: { kind: 'drill', sig: 'equip', n: 1 },
    auto: true, next: 'auto',
    rewards: { xp: 10 },
  },
  // ── 6 · JUMPING ─────────────────────────────────────────────────────────────────────────
  // The deck's 1-tile slot at x=39 (tops 1.5 = 2×STEP_MAX, so walking off is bumpered and a hop
  // clears it). The sig is ANY jump: the slot is the excuse, the key is the lesson.
  {
    id: 'tutHop', giver: 'burrnip', name: 'Hop the Gap',
    text: "Keep east to the earthen deck. There's a slot cut clean through it. Hop across.",
    goal: { kind: 'drill', sig: 'jump', n: 1 },
    auto: true, next: 'auto',
    rewards: { xp: 12, acorns: 4 },
  },
  {
    id: 'tutClimb', giver: 'burrnip', name: 'Up the Bark, Off the Perch',
    // The line names the COMMAND (Interact latches from anywhere the latch can reach), and
    // `textTouch` names the same command in the touch vocabulary, because the one rule teaching
    // copy has here is that no lesson may name a control a phone does not have.
    text: "Past the slot, a bark trunk. Press F at it and climb to the perch. Gliding? Not yet, fluffball.",
    textTouch: "Past the slot, a bark trunk. Tap the hand at it and climb to the perch. Gliding? Not yet, fluffball.",
    goal: { kind: 'drill', sig: 'perch', n: 1 },
    auto: true, next: 'auto',
    rewards: { xp: 20, acorns: 6 },
  },
  // ── 8 · EMOTES ──────────────────────────────────────────────────────────────────────────
  // Emotes ride /chat slash commands (there is no {t:'emote'}), so the sig is fired inside the
  // three emote branches of handleChatCommand — never off the generic `chat` drill, which a
  // consumed command never reaches.
  {
    id: 'tutWave', giver: 'burrnip', name: 'Manners',
    text: "Tansy keeps a barrow down the south path. Give her a wave before you go rummaging. We're not beasts.",
    goal: { kind: 'drill', sig: 'emote', n: 1 },
    auto: true, next: 'auto',
    rewards: { xp: 10 },
  },
  // ── 9 · INTERACTING WITH STUFF ──────────────────────────────────────────────────────────
  // `sinceAccept` is the fix for the shipped bug where questReady counted the PACK (quests.js
  // questReady), so this beat could be accepted and turned in without ever visiting a bush —
  // the passive loot sweep had already filled it. Counting from accept makes the PICKING the
  // lesson.
  // Berries at (28,32)/(31,34)/(33,32), ≤ 4 t from Tansy's barrow at (30,33).
  //
  // `keepGoods` — THE PLAYER KEEPS WHAT THEY PICKED, and this beat is the one place in the game
  // that is true. Every other gather quest is a FETCH: someone wants the goods, so the turn-in
  // takes them. This one is a lesson about picking, turned in by nobody — `auto`, on the spot, in
  // the bushes, with Burrnip four hundred tiles away. Taking the berries there would break the
  // very next beat in two ways at once. Its copy — "Sell Tansy a berry, KEEP ONE for when you're
  // hurt" — would be a lie the moment it was read; and the pack would be empty of the only thing
  // the player has to sell, so `drill sell` (the beat that latches `tutorialDone` and unbolts the
  // door) would have nothing to fire on and the chain would stall on its last step with the
  // player standing at the counter. Two berries picked, one sold, one carried out as the nook's
  // only heal — which is the shape both lines of copy already describe. Counts and words are
  // unchanged; what changed is that the words are now true.
  {
    id: 'tutForage', giver: 'burrnip', name: 'A Snack for the Road',
    text: "Berries grow by Tansy's barrow. Pick a couple.",
    goal: { kind: 'gather', base: 'redBerry', n: 2, sinceAccept: true },
    auto: true, next: 'auto', keepGoods: true,
    rewards: { xp: 15, acorns: 8 },
  },
  // ── 10 · TRADING ────────────────────────────────────────────────────────────────────────
  // Player-to-player trade cannot be a tutorial (it needs a second player, and guests are refused
  // both directions — trade.js), so the trade beat is a SHOP interaction, which every Drey and
  // Boughmarket vendor generalises to. `flag: 'tutorialDone'` is the reward key that unbolts the
  // exit: granted ONLY here, on the reward rail, off a server-verified sell. No `next` — the chain
  // ends and tutBoard, the job board, is the last beat.
  {
    id: 'tutTrade', giver: 'burrnip', at: 'tansy', name: 'Berry Money',
    text: "Sell Tansy a berry, keep one for when you're hurt.",
    goal: { kind: 'drill', sig: 'sell', n: 1 },
    auto: true, next: 'auto',
    rewards: { xp: 20, acorns: 10 },
  },
  {
    id: 'tutChest', giver: 'burrnip', name: 'Something Shiny',
    text: "A chest sits by the path back. Pop it open.",
    goal: { kind: 'drill', sig: 'chest', n: 1 },
    auto: true, next: 'auto',
    rewards: { xp: 15 },
  },
  {
    id: 'tutStash', giver: 'burrnip', name: 'Stuffed Cheeks',
    text: "My, what stuffed cheeks, sqwirly! Tuck your loot in my den's knothole. Then the door opens.",
    goal: { kind: 'drill', sig: 'stash', n: 1 },
    auto: true, next: 'auto',
    rewards: { xp: 20, acorns: 5, flag: 'tutorialDone' },
  },
  {
    id: 'tutBoard', giver: 'burrnip', at: 'noticeboard', name: 'A Real Job',
    text: "Door's open, graduate! Take it to the Great Drey and pick a job off the board by the market.",
    goal: { kind: 'drill', sig: 'board', n: 1 },
    auto: true, then: 'seekElder',
    rewards: { xp: 20, acorns: 10 },
  },
];

// THE CHAIN LINT, at module load, because the two properties below are the ones that rot silently.
// A word cap can be re-read from a diff; ALTERNATION cannot — a well-meant edit that turns tutGuard
// into a second kill beat reads fine in review and quietly hands the player two identical lessons
// in a row. test/questschool.mjs pins the same numbers from the outside; this throws at boot, which
// is the faster of the two answers and the one an owner editing content in-tree will actually hit.
//
// It runs over TUTORIAL_QUESTS only. DRILL_QUESTS are optional, unordered practice and have their
// own (looser) fences in the school test; authored store quests are clamped by persistence.
{
  const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
  let prev = null;
  for (const q of TUTORIAL_QUESTS) {
    const g = q.goal || {};
    const w = words(q.text);
    if (w > 25) throw new Error(`tutorial chain: ${q.id} is ${w} words (cap 25)`);
    if (String(q.text || '').length > 400) throw new Error(`tutorial chain: ${q.id} is over 400 chars`);
    const sig = `${g.kind}:${g.sig || g.type || g.base || ''}`;
    if (sig === prev) throw new Error(`tutorial chain: ${q.id} repeats the previous goal (${sig}) — beats must alternate`);
    prev = sig;
  }
}

export const DRILL_QUESTS = {
  // BURRNIP — COMBAT. Run in the nook against the field mice tutHunt already walks the player to
  // (the r=10 safe bubble keeps the den itself quiet), or — for a graduate who skipped them —
  // relayed by Sprig and run in the Meadow. See note 4 above.
  burrnip: [
    {
      id: 'drillGuard', giver: 'burrnip', drill: true, name: 'Raise Your Guard', relay: 'sprig',
      text: "Claws aren't everything. Hold 2 and let a mouse swing at you. You'll feel the blow glance off.",
      textTouch: "Claws aren't everything. Hold 🛡️ and let a mouse swing at you. You'll feel the blow glance off.",
      textRelay: 'Burrnip sent word. He wants your guard drilled out here. Hold 2 while something swings at you.',
      textRelayTouch: 'Burrnip sent word. He wants your guard drilled out here. Hold 🛡️ while something swings at you.',
      // Proven by damagePlayer actually mitigating a hit (p.blocking && !pierce), not by the client
      // claiming to hold block — the strongest signal of the eight, and unforgeable by construction.
      // OUTSIDE THE NOOK: damagePlayer is zone-agnostic, so all this needs is something that swings
      // back — which the Drey does not have and the Meadow does.
      goal: { kind: 'drill', sig: 'block', n: 1 },
      rewards: { xp: 15, acorns: 5 },
      pointerAt: { sprig: "Old Burr's had questions." },
    },
    {
      id: 'drillThrow', giver: 'burrnip', drill: true, name: 'Acorns Away', relay: 'sprig',
      text: 'Not everything lets you close. Press 8 to sling an acorn, twice. It costs an acorn a throw, so aim.',
      textTouch: 'Not everything lets you close. Tap the acorn on your ability bar, twice. It costs an acorn a throw, so aim.',
      textRelay: "Same list. Press 8 to sling two acorns, anywhere will do. Come back and I'll strike it off.",
      textRelayTouch: "Same list. Tap the acorn on your ability bar twice, anywhere will do. Come back and I'll strike it off.",
      // acorn-throw is the one ABILITIES entry available at level 1, which is the only level a nook
      // player can be — tailsweep is 3 and bellyflop 6, so neither could be a Burrnip drill.
      // OUTSIDE THE NOOK: needs no target at all — handleAbility fires on its own gates (level /
      // cooldown / ammo / stamina) — so this one is completable standing in the Drey.
      goal: { kind: 'drill', sig: 'ability', n: 2 },
      rewards: { xp: 15, acorns: 5 },
    },
    {
      id: 'drillLock', giver: 'burrnip', drill: true, name: 'Pick Your Mouse', relay: 'sprig',
      text: 'Crowds muddle a throw. Press Tab to lock a mouse, then sling. The acorn goes where you chose.',
      textTouch: 'Crowds muddle a throw. Tap 🎯 to lock a mouse, then sling. The acorn goes where you chose.',
      textRelay: "Last of the Warden's. Out in the meadow, press Tab to lock a mouse, then sling.",
      textRelayTouch: "Last of the Warden's. Out in the meadow, tap 🎯 to lock a mouse, then sling.",
      // The lock only CHANGES anything for a ranged shot (melee sweeps the aimed arc), so the drill
      // is deliberately a locked THROW: it fires when pickRangedTarget honoured the client's `tid`,
      // i.e. the named target passed every legality test the nearest-in-cone sweep applies.
      // OUTSIDE THE NOOK: pickRangedTarget is zone-agnostic but needs a live enemy in the cone. The
      // relayed copy names the Meadow because that is where the player is already headed — though
      // the Drey's three PRACTICE DUMMIES are lockable too (they pass every shootable() test), so
      // this drill has a second venue right at Sprig's feet if a player would rather not travel.
      goal: { kind: 'drill', sig: 'lock', n: 1 },
      rewards: { xp: 15, acorns: 5 },
      pointer: 'Sprig will test your legs.',
      pointerAt: { sprig: 'Then the Elder wants words.' },
    },
  ],
  // SPRIG, MOVEMENT, in the Drey. Nothing here needs authored terrain, which is the point: his
  // drills all work on the flat lawn he stands on. (The TREEHOUSE DREY did give the town 147
  // climbable columns on seven trunks, the nearest of them the Welcome Tree one tile from his
  // post, so a climb drill is now AUTHORABLE here. None of the drills below became one: that is
  // a design call for whoever wants it, not a consequence of the relayout.)
  sprig: [
    {
      id: 'drillHop', giver: 'sprig', drill: true, name: 'Find Your Spring',
      text: "Warden's graduate, are you? Show me three hops on Space. A sqwirl who can't leave the ground is a very slow sqwirl.",
      textTouch: "Warden's graduate, are you? Show me three hops on ⤴️. A sqwirl who can't leave the ground is a very slow sqwirl.",
      goal: { kind: 'drill', sig: 'jump', n: 3 },
      rewards: { xp: 15, acorns: 5 },
      pointer: 'Old Burr has questions too.',
    },
    {
      id: 'drillSprint', giver: 'sprig', drill: true, name: 'Legs Under You',
      text: "Now run. Hold Shift, three seconds flat out. Watch the stamina bar drain; it's the only thing that stops you.",
      textTouch: "Now run. Push the stick to the edge of its ring, three seconds flat out. Watch the stamina bar drain.",
      // DERIVED, not reported: the tick accumulates real sprinting seconds off `p.sprinting`, which
      // handleMove only sets when the player is genuinely moving with stamina left. A client that
      // pins the sprint flag on still has to move, and still runs the bar dry.
      goal: { kind: 'drill', sig: 'sprint', n: 3 },
      rewards: { xp: 15, acorns: 5 },
    },
    {
      id: 'drillLeap', giver: 'sprig', drill: true, name: 'The Long Hop',
      text: 'One more. Keep Space held as you jump, with a direction. The longer you hold, the farther you leap.',
      textTouch: 'One more. Keep ⤴️ held as you jump, with the stick pushed. The longer you hold, the farther you leap.',
      // A held jump tells the server how long it was held ({t:'jump', more}: game.js handleJumpHold).
      goal: { kind: 'drill', sig: 'leap', n: 1 },
      rewards: { xp: 15, acorns: 5 },
      pointer: "The Elder's asking after you.",
    },
  ],
  // OLD BURR — THE WORLD AND ITS PANELS, in the Heart of the Oak. The Elder already owns the
  // "here is how the Drey works" voice, so the UI lane is his without a change of character.
  oldburr: [
    {
      id: 'drillWord', giver: 'oldburr', drill: true, name: 'Say Something',
      text: 'The Drey is not empty, young one. Press Enter and say one thing where the others can hear it.',
      textTouch: 'The Drey is not empty, young one. Tap ☰ then 💬, and say one thing where the others can hear it.',
      goal: { kind: 'drill', sig: 'chat', n: 1 },
      rewards: { xp: 15, acorns: 5 },
      // Deliberately vague about WHAT Sprig wants: post-graduation his lane may be his own legs
      // drills or Burrnip's relayed combat ones, and a pointer that names the wrong lane is worse
      // than one that names none.
      pointer: 'Sprig has more for you.',
    },
    {
      id: 'drillPack', giver: 'oldburr', drill: true, name: "What's In Your Cheeks",
      text: 'Press I to open your pack, and eat something. A berry costs nothing here and everything in the dark.',
      textTouch: 'Tap ☰ then 🎒 to open your pack, and eat something. A berry costs nothing here and everything in the dark.',
      // Opening the bag is client state and unobservable; EATING out of it is {t:'useitem'} and is
      // the lesson that actually matters. Berries are two paces away at any bush and one acorn at
      // Maple's stall, so the drill can never dead-end a player who took it with an empty pack.
      goal: { kind: 'drill', sig: 'bag', n: 1 },
      rewards: { xp: 15, acorns: 5 },
    },
    {
      id: 'drillBoard', giver: 'oldburr', drill: true, name: 'Read the Board',
      text: 'The board by the market posts work for anyone. Press F at it and take a job. The Drey pays in acorns.',
      textTouch: 'The board by the market posts work for anyone. Tap ✋ at it and take a job. The Drey pays in acorns.',
      goal: { kind: 'drill', sig: 'board', n: 1 },
      rewards: { xp: 15, acorns: 5 },
      pointer: "Sprig, when you've a moment.",
    },
  ],
};

// Flat view of every drill, for questDef's lookup.
const ALL_DRILLS = Object.values(DRILL_QUESTS).flat();

// The list a giver actually offers: any lane RELAYED to them, then their own.
//
// RELAYED FIRST, and the order is a decision rather than an accident. It is the RECOVERED content —
// the drills the player nearly lost by graduating promptly — so surfacing it on first contact is
// the whole point of the relay; a courier delivers his message when he meets you, not after three
// errands of his own; and it preserves the school's designed teaching order (combat → movement →
// world) for the graduate who skipped the nook entirely.
//
// The relay is gated on `leftHollow` — the latch that means "the nook is behind you", which is the
// exact and only reason the relay exists. Before it, Burrnip is still standing there and Sprig is
// unreachable anyway; after it, Burrnip is gone forever. One condition, in one place, and it stays
// honest for the edge case of a player who walked straight out without ever meeting him: the copy
// says "you left before the guard lesson", which is precisely what they did.
export function drillLaneFor(char, giverKey) {
  const own = DRILL_QUESTS[giverKey] || [];
  if (!char?.leftHollow) return own;
  const relayed = ALL_DRILLS.filter((q) => q.relay === giverKey);
  return relayed.length ? relayed.concat(own) : own;
}

// Which of a drill's givers is the player actually standing at — its home giver, or the one it is
// relayed to? Returns the key so the caller can both AUTHORIZE the action and pick the right
// per-giver pointer. Null means "neither", which is the rejection every gate below wants.
function drillGiverNear(p, def) {
  for (const key of [def.giver, def.relay]) {
    if (key && nearEntity(p, key)) return key;
  }
  return null;
}

// The next drill this character should be offered at this giver — or null, which is the answer for
// every player who has not finished that giver's mandatory business. The two guards below are the
// whole "drills are optional" contract, so read them as one statement:
//   · a giver with a CHAIN offers no drill while that chain still has a beat to give or a beat in
//     flight (Burrnip's tutorial), and
//   · Burrnip's last beat (tutBoard) is carried out of the nook, so while he can be spoken to his
//     drills stay shut; Sprig relays them in the Drey (note 4 above).
// Together they mean the drill list is unreachable until the player is already holding everything
// graduation requires — so the mandatory critical path cannot grow by so much as a click.
// Within the list, strictly in order, exactly like nextChainQuest: abandoning a drill re-offers it
// rather than skipping ahead, and only one drill per giver is ever in flight.
export const DRILL_LEVEL_MAX = 10;
export function nextDrillQuest(char, giverKey) {
  const list = drillLaneFor(char, giverKey);
  if (!list.length || (char.level || 1) > DRILL_LEVEL_MAX) return null; // nobody teaches a level 20 to hop
  const chain = giverChainsFor(giverKey); // P12-1: derived — authored content outranks a drill too
  if (chain.length && (nextChainQuest(char, giverKey) || chain.some((q) => char.quests.active[q.id]))) return null;
  for (const q of list) {
    if (char.quests.active[q.id]) return null; // already carrying one from this giver's lane
    // A drill already completed — in the nook or anywhere else — is simply not offered again.
    // `done` is the single source of truth, so the relay can never re-offer finished homework.
    if (!char.quests.done.includes(q.id)) return q;
  }
  return null; // school's out at this giver
}

// The marker state for a giver's DRILLS alone — folded in as the lowest-priority fallback at each
// of the three givers (zoneQuestMarkers), so a drill never hides a chapter or a chain beat.
function drillMarker(char, giverKey) {
  const list = drillLaneFor(char, giverKey);
  if (!list.length) return null;
  const active = list.find((q) => char.quests.active[q.id]);
  if (active) return questReady(char, active.id, char.quests.active[active.id]) ? 'ready' : 'active';
  return nextDrillQuest(char, giverKey) ? 'avail' : null;
}

// Record one command-school signal. A thin, named wrapper over questProgress so every call site in
// game.js reads as the lesson it proves rather than as a string pair — and so the `drill` kind has
// exactly one entry point.
export function drillProgress(p, sig, amount = 1) {
  questProgress(p, 'drill', sig, amount);
}

// Is a drill for this signal actually in flight? The sprint drill is fed from the per-tick stamina
// loop, which runs for every player on every tick forever; this keeps that hot path to one property
// lookup for the 99.9% of players who are not currently in Sprig's class.
//
// TUTORIAL CHAIN: five of the ten beats carry a `drill` goal too (move/equip/glide/emote/sell), and
// `move` is derived on the HOTTEST path in the server — handleMove, called tens of times a second
// per player. So the chain's drill goals are scanned here as well; without them drillWanted would
// answer "no" for a beat that is very much in flight and the lesson would silently never fire.
// Two tiny fixed arrays, scanned only for the sigs a caller actually guards on.
export function drillWanted(char, sig) {
  for (const q of ALL_DRILLS) {
    if (q.goal.sig === sig && char.quests.active[q.id]) return true;
  }
  for (const q of TUTORIAL_QUESTS) {
    if (q.goal?.sig === sig && char.quests.active[q.id]) return true;
  }
  for (const q of TREE_QUESTS) {
    if (q.goal.sig === sig && char.quests.active[q.id]) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// THE COACH CHANNEL — the ONE client-reported goal kind in the game.
//
// `{t:'coach', step}` is the only frame in this codebase where the client asserts a lesson rather
// than the server concluding one, and it exists for exactly one verb: the camera. camYaw/camPitch
// never leave main.js, and the `rot` in an `m` frame is the heading of MOTION, not of the camera —
// so there is nothing to derive. A client-only card and this message are BOTH client-asserted, so
// trust is a wash; what differs is that a BEAT is visible in the tracker, survives a reload out of
// quests.active, counts toward the chain for free, and is replayable over the wire by a test.
//
// The fence is structural, not a trust check: questProgress advances only an ACTIVE beat whose goal
// is {kind:'coach', sig:step}, so a `coach` frame naming a step that is not current is a no-op and
// can never advance anything else. Worst-case forgery is 10 XP, once per character.
//
// Named `coach`, NOT `drill`, deliberately: the DRILL_QUESTS header's rule is that every drill reads
// a server-side conclusion, and this exception has to be VISIBLE IN THE DATA rather than hidden
// inside the drill kind. `map` is reserved on the same shape (opening the world map sends nothing
// today — worldmap.js has no netSend) and is used by nothing.
export const COACH_STEPS = new Set(['look', 'map']);
export function coachProgress(p, step) {
  questProgress(p, 'coach', step, 1);
}

// ---------------------------------------------------------------------------
// THE FIRST DREY questline (W10-B/E8), NOW CHAPTERS 13-17 — a DERIVED VIEW, not a second table.
//
// ACT III FOLD: the five defs live in MAIN_QUESTS above, where the spine can count them. This
// export survives so that every existing importer keeps working unchanged: quests-store.js's code
// catalogue and reward curve, test/quests-sanitize.mjs's reward walk, test/noemdash.mjs's quest
// audit, and test/flows.js's lore check. It is the ONLY place "which chapters are Old Mast's" is
// written down as a filter rather than a hard-coded id list, so adding a sixth Warden chapter is
// one MAIN_QUESTS entry and nothing else.
//
// Rewards sit on the chapter-reward curve at L33+ (past main10's 6800/1800 at L29), stepping with
// the tiers, which is why the fold needed no re-tuning: they were already priced as chapters.
// ---------------------------------------------------------------------------
export const ELDERWOOD_QUESTS = MAIN_QUESTS.filter((q) => q.giver === 'oldmast');

export const MASTERY_QUESTS = [
  {
    id: 'masterIntro', giver: 'guildmaster', name: "A Master's Introduction", lvl: 33, quietUntilLvl: true,
    text: "You want the mastery road? Every master in this market walked it first, and none by asking nicely. The coilruns nest thick in the boughs above the Roothold, choking the old climbing-lines the guild depends on. Clear six of them and bring me word. Do that, and I'll strike your name in the guild book. The ceiling on your craft lifts, and the truly fine work begins.",
    goal: { kind: 'kill', type: 'coilrun', n: 6 },
    rewards: { xp: 6000, acorns: 1500, unlock: 'mastery', item: { b: 'heartrootCharm', r: 2 } },
  },
];

export const TREE_CALLING_CHAPTER = 9;       // The Moon-Owl: completing it opens the calling
export const TREE_CALLING_GATE = 'treeLeap'; // the beat chapter 10 waits on (beats 4-5 never block)
export const TREE_QUESTS = [
  {
    id: 'treeOwl', giver: 'oldburr', at: 'nibbles', name: 'What the Owl Kept', afterChapter: TREE_CALLING_CHAPTER,
    text: 'Before the Moon-Owl, our kind rode the air. She hunted every glider, so we hid our lives in our cheeks. Go empty yours at Nibbles.',
    goal: { kind: 'drill', sig: 'hollow', n: 1 },
    auto: true, next: 'auto',
    rewards: { xp: 300 },
  },
  {
    id: 'treeLook', giver: 'oldburr', at: 'lookout', name: 'Up the Lookout Oak', afterChapter: TREE_CALLING_CHAPTER,
    text: 'Now climb the Lookout Oak to its porch and look out. A tree squirrel knows its tree from the top down.',
    goal: { kind: 'drill', sig: 'lookout', n: 1 },
    auto: true, next: 'auto',
    rewards: { xp: 300 },
  },
  {
    id: 'treeLeap', giver: 'oldburr', at: 'lookout', name: 'Ride the Air', afterChapter: TREE_CALLING_CHAPTER,
    text: 'Step off the porch and hold on to the air. It remembers you, even if the Drey forgot.',
    goal: { kind: 'drill', sig: 'treeleap', n: 1 },
    auto: true,
    rewards: { xp: 600, unlock: 'treeform' },
    // The calling (for now) ends here, so the next step is the spine again, and Old Burr is not in
    // the Drey: say so, on the toast channel turn-ins already use (autoTurnIn honours `pointer`).
    pointer: 'Old Burr has your next chapter.',
  },
];

// Is this chapter held behind the tree calling for this character? Only chapter 10, and only
// until the calling's last blocking beat is done. One predicate for the offer (game.js
// questWindow), the marker (zoneQuestMarkers) and the accept (acceptQuest), so the three agree.
export function spineHeld(char, def) {
  return !!def && def.chapter === TREE_CALLING_CHAPTER + 1 && !char.quests.done.includes(TREE_CALLING_GATE);
}

// Has a chain beat's chapter been reached? A beat with no `afterChapter` is always open.
function chainBeatOpen(char, q) {
  return !(q.afterChapter > (char.chapter || 0)) && !(q.quietUntilLvl && (char.level || 1) < q.lvl); // (not offered, then refused)
}

// The same copy lint the tutorial chain runs, over the calling: ≤ 25 words, ≤ 400 chars, and no
// two consecutive beats with the same goal.
{
  const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
  let prev = null;
  for (const q of TREE_QUESTS) {
    const w = words(q.text);
    if (w > 25) throw new Error(`tree calling: ${q.id} is ${w} words (cap 25)`);
    if (String(q.text || '').length > 400) throw new Error(`tree calling: ${q.id} is over 400 chars`);
    const sig = `${q.goal.kind}:${q.goal.sig}`;
    if (sig === prev) throw new Error(`tree calling: ${q.id} repeats the previous goal (${sig})`);
    prev = sig;
  }
}

// Giver-keyed quest chains: every chain that offers + turns in through its own NPC's
// dialog (the Burrnip tech, now shared by Old Mast + Master Wren). nextChainQuest walks a
// chain strictly in order; acceptQuest + the markers + game.js's dialog all key off this map,
// so a new chain is one more entry here + an NPC def.
//
// ACT III FOLD — `oldmast` IS NOW AN EMPTY CODE CHAIN, and the key deliberately stays. His five
// beats moved onto the chapter spine, which has its own ordering (`chapter === char.chapter + 1`)
// and its own offer and turn-in rungs, so walking him as a flat chain as well would offer every
// beat through two mechanisms at once. Keeping the KEY is what lets an owner still hang a side
// quest on the Warden without a deploy: getGiverChains rebuilds from this map and codeGiverKeys
// validates authored givers against it. An empty array is the honest statement of "he has no code
// beats of his own any more"; test/quests-store.mjs pins that an authored quest still lands on him.
//
// ACT IV adds `rowan` on exactly the same terms, and for the same one reason: she runs chapters
// 19-21, which are spine rows with their own ordering and their own offer and turn-in rungs, so she
// has no code chain of her own either. The KEY is what an owner needs to hang an authored side
// quest on the Warden of the Crossing without a deploy (codeGiverKeys would accept her anyway now
// that chapters name her, but getGiverChains is what the dialog and the markers actually read, and
// an absent key there is the difference between "no beats" and "no such giver").
//
// THE TREE CALLING adds `oldburr`, whose code chain is the calling. His chapters stay on the spine
// (their own ordering, their own rungs); only the three calling beats walk as a flat chain, and
// only once chapter 9 is done (`afterChapter`, see TREE_QUESTS).
export const GIVER_CHAINS = { burrnip: TUTORIAL_QUESTS, oldburr: TREE_QUESTS, oldmast: [], rowan: [], guildmaster: MASTERY_QUESTS };

// ---------------------------------------------------------------------------
// Side quests (noticeboard)
// ---------------------------------------------------------------------------

// Exported for test/wayfinding.mjs (atlas F14): the board's level coverage is an
// invariant now, not an incidental — every template must resolve, and the curve must
// reach the L33+ tiers the Boughmarket noticeboard serves.
export const SIDE_TEMPLATES = [
  { kind: 'kill', type: 'fieldmouse', n: 12, xp: 50, acorns: 25 },
  { kind: 'kill', type: 'dungbeetle', n: 8, xp: 60, acorns: 28 },
  { kind: 'kill', type: 'hornet', n: 6, xp: 380, acorns: 140 },
  { kind: 'kill', type: 'shrike', n: 5, xp: 420, acorns: 160 },
  { kind: 'kill', type: 'rat', n: 10, xp: 80, acorns: 35 },
  { kind: 'kill', type: 'spider', n: 6, xp: 120, acorns: 50 },
  { kind: 'kill', type: 'spiderling', n: 10, xp: 150, acorns: 60 },
  { kind: 'kill', type: 'bat', n: 6, xp: 180, acorns: 70 },
  { kind: 'kill', type: 'broodspider', n: 5, xp: 200, acorns: 80 },
  { kind: 'kill', type: 'rootling', n: 8, xp: 320, acorns: 120 },
  { kind: 'gather', base: 'scrap', n: 8, xp: 90, acorns: 40 },
  { kind: 'gather', base: 'fiber', n: 6, xp: 120, acorns: 55 },
  { kind: 'gather', base: 'sapGlob', n: 4, xp: 200, acorns: 80 },
  { kind: 'deliver', npc: 'maple', xp: 70, acorns: 30 },
  { kind: 'deliver', npc: 'hazel', xp: 70, acorns: 30 },
  { kind: 'deliver', npc: 'nibbles', xp: 70, acorns: 30 },
  // deliver-to-zone: carry the parcel into the zone, then report back
  { kind: 'kill', type: 'rotgrub', n: 10, xp: 620, acorns: 220 },
  { kind: 'kill', type: 'gloomcrawler', n: 6, xp: 720, acorns: 260 },
  { kind: 'deliverzone', zone: 'hollowdeep', n: 1, xp: 550, acorns: 200 },
  { kind: 'deliverzone', zone: 'meadow', n: 1, xp: 60, acorns: 25 },
  // ZONE REORDER: the Bramblewood carried ZERO quest coverage — fine while it was an optional
  // leaf, wrong now that D2 puts it on the spine between the meadow and the cellar. Covered with
  // a SIDE_TEMPLATES row rather than a new chapter, deliberately: inserting a chapter between
  // ch2 and ch3 would renumber every MAIN_QUESTS index and force a chapter-shifting save migration
  // for every in-flight character — the exact expensive, irreversible operation migrateChar's
  // questV: 1 block exists to record from the last time. (The ACT III FOLD is the counter-example
  // that proves the rule: it APPENDED chapters 13-17, renumbered nothing, and its questV: 2 pass
  // only ever raises char.chapter for a save that was mid-Elderwood.) Priced between
  // the meadow's row and the cellar's, matching its new [4,7] band.
  // (There is deliberately NO glade row: you do not run supply errands into a sanctuary.)
  { kind: 'deliverzone', zone: 'bramblewood', n: 1, xp: 75, acorns: 32 },
  { kind: 'deliverzone', zone: 'cellar', n: 1, xp: 90, acorns: 40 },
  { kind: 'deliverzone', zone: 'warren', n: 1, xp: 160, acorns: 65 },
  { kind: 'deliverzone', zone: 'roots', n: 1, xp: 260, acorns: 100 },
  { kind: 'deliverzone', zone: 'canopy', n: 1, xp: 400, acorns: 150 },
  // WP-4B: The Rotheart (L21-27) side-jobs.
  { kind: 'kill', type: 'hollowed', n: 10, xp: 780, acorns: 300 },
  { kind: 'kill', type: 'blightspawn', n: 6, xp: 880, acorns: 340 },
  { kind: 'deliverzone', zone: 'rotheart', n: 1, xp: 700, acorns: 260 },
  // WP-4C: The Sunless Root (L27-33) side-jobs.
  { kind: 'kill', type: 'gravecap', n: 6, xp: 1020, acorns: 400 },
  { kind: 'kill', type: 'rootwyrm', n: 8, xp: 1150, acorns: 460 },
  { kind: 'deliverzone', zone: 'sunlessroot', n: 1, xp: 900, acorns: 340 },
  // W12-A / atlas F14 — the board topped out at the Sunless Root (L27-33), so the
  // BOUGHMARKET's own noticeboard (a L33+ master-crafting hub) posted nothing but field-mice
  // culls. These rows carry the curve up the Elderwood ascent and out onto the Stonebough
  // Spur, keeping the established shape: a cull for each tier's fodder + a supply run per
  // landmark, priced above the tier below. Culls use the real spawn tables (zones.js
  // POPULATIONS): coilruns in elderwood1/2/3/4, peckwardens in elderwood3/4/5, condors on
  // the whole Spur (stonebough/scarp/aerie).
  // The Elderwood ascent (L33-40).
  { kind: 'kill', type: 'coilrun', n: 10, xp: 1300, acorns: 520 },
  { kind: 'kill', type: 'peckwarden', n: 8, xp: 1500, acorns: 600 },
  { kind: 'deliverzone', zone: 'elderwood1', n: 1, xp: 1100, acorns: 420 },
  { kind: 'deliverzone', zone: 'elderwood3', n: 1, xp: 1350, acorns: 520 },
  { kind: 'deliverzone', zone: 'elderwood5', n: 1, xp: 1600, acorns: 620 },
  // The Stonebough Spur (L40-45) — the game's hardest walk; the condors are ELITES on the
  // Scarp and in the Aerie, so the cull count stays low and the pay stays top of the board.
  { kind: 'kill', type: 'condor', n: 6, xp: 1900, acorns: 760 },
  { kind: 'deliverzone', zone: 'stonebough', n: 1, xp: 1750, acorns: 680 },
];

export const board = []; // the posted side quests, one for each stretch of levels, shared across the server

// Pluralize an enemy name for quest copy (handles the mouse -> mice irregular).
function pluralName(nm) {
  if (/^Hollowed$|spawn$/i.test(nm)) return nm; // already plural: "Cull: Hollowed", "Cull: Blight-spawn"
  return /mouse$/i.test(nm) ? nm.replace(/mouse$/i, 'Mice') : `${nm}s`;
}

// A quest can outlive the zone it names: a board job is persisted on the character, so a save
// carrying an in-flight supply run to a zone that has since been renamed, retired or authored
// away would crash the journal on `.name` of undefined — and it would crash on RENDER, i.e. for
// a player who did nothing wrong and cannot clear the quest without opening the journal. Falling
// back to the id keeps the row readable and abandonable. (ZONE REORDER retires no ids, so nothing
// here is load-bearing today; it is cheap hardening the plan flagged while this file was open.)
const zoneName = (id) => ZONE_DEFS[id]?.name || id;

function questTitle(q) {
  if (q.kind === 'kill') return `Cull: ${pluralName(ENEMY_TYPES[q.type].name)}`;
  if (q.kind === 'gather') return `Forage: ${BASES[q.base].name}`;
  if (q.kind === 'deliverzone') return `Supply run: ${zoneName(q.zone)}`;
  return `Delivery for ${q.npc[0].toUpperCase()}${q.npc.slice(1)}`;
}

function questText(q) {
  if (q.kind === 'kill') return `The board asks for ${q.n} ${pluralName(ENEMY_TYPES[q.type].name)} dealt with. Signed, "a concerned sqwirl."`;
  if (q.kind === 'gather') return `Wanted: ${q.n}x ${BASES[q.base].name}. Payment on delivery to the board.`;
  if (q.kind === 'deliverzone') return `Carry this parcel into ${zoneName(q.zone)}, then report back to the board. Mind the locals.`;
  return `A sealed parcel needs to reach ${q.npc[0].toUpperCase()}${q.npc.slice(1)}. No sniffing the contents.`;
}

// Jobs a sqwirl straight out of the First Hollow can finish. The tutorial ends on "take a job", so one posting is always one of these.
export const isStarterJob = (q) => q.kind === 'deliver' || q.zone === 'meadow' || (q.kind === 'kill' && ['fieldmouse', 'dungbeetle'].includes(q.type));
// One posting for each stretch of levels, so there is always a job near yours. The oldest comes down every five minutes.
const JOB_BANDS = [0, 5, 9, 15, 25, 34];
export const BOARD_SIZE = JOB_BANDS.length, BOARD_TURN_MS = 5 * 60e3;
export function jobLevel(q) {
  const g = q.goal || q;
  if (q.lvl) return q.lvl;
  if (g.kind === 'kill') return ENEMY_TYPES[g.type]?.lv || 1;
  if (g.kind === 'deliverzone') { const l = ZONE_DEFS[g.zone]?.level; return l ? (l[0] + l[1]) / 2 : 1; }
  return { scrap: 5, fiber: 7, sapGlob: 10 }[g.base] || 1;
}
const bandOf = (q) => { if (isStarterJob(q)) return 0; const l = jobLevel(q); let b = 1; while (b + 1 < JOB_BANDS.length && l >= JOB_BANDS[b + 1]) b++; return b; };
let turnedAt = Date.now();
export function refillBoard(now = Date.now()) {
  const gone = [];
  for (; now - turnedAt >= BOARD_TURN_MS && board.length && gone.length < BOARD_SIZE; turnedAt += BOARD_TURN_MS) gone.push(board.shift());
  if (now - turnedAt >= BOARD_TURN_MS) turnedAt = now;
  for (let band = 0; band < BOARD_SIZE && board.length < BOARD_SIZE; band++) {
    if (board.some((b) => bandOf(b) === band)) continue;
    // Not the job that just came down, unless it is the only one of its kind.
    const all = SIDE_TEMPLATES.filter((t) => bandOf(t) === band), fresh = all.filter((t) => !gone.some((g) => questTitle(g) === questTitle(t)));
    const pool = fresh.length ? fresh : all, tpl = pool[Math.floor(Math.random() * pool.length)];
    board.push({ ...tpl, id: `side${nid()}`, name: questTitle(tpl), text: questText(tpl), repeatable: true });
  }
}

export function questDef(id) {
  // P12-1 — OVERRIDE-OVER-BASE, and it is the FIRST thing this function does. The store holds both
  // owner-authored quests (`cq-<n>`, resolvable nowhere else) and overrides shadowing a code quest
  // by id, exactly as an items-store entry shadows a built-in base. A store entry is already
  // sanitized and clamped, and a disabled one still resolves — `disabled` stops a quest being
  // OFFERED, it must never orphan a holder mid-flight.
  const custom = customQuestDef(id);
  if (custom) return custom;
  if (id === 'seekElder') return SEEK_ELDER;
  // ACT III FOLD: no ELDERWOOD_QUESTS clause any more, and its absence is not an omission — the
  // five beats ARE MAIN_QUESTS entries now, so the first clause already resolves them. A second
  // pass over the derived view would only ever return the same objects.
  return MAIN_QUESTS.find((q) => q.id === id) || TUTORIAL_QUESTS.find((q) => q.id === id)
    || MASTERY_QUESTS.find((q) => q.id === id)
    || TREE_QUESTS.find((q) => q.id === id) // THE TREE CALLING: Old Burr's three beats
    || ALL_DRILLS.find((q) => q.id === id) // ONBOARDING P2: the command-school drills
    || board.find((q) => q.id === id)
    || authoredBoardQuests().find((q) => q.id === id);
}

// P12-1 — GIVER_CHAINS AS A DERIVED VIEW. The literal above is still the code truth; this is what
// every OFFER and MARKER path reads, so that an owner can hang a quest on an NPC without a deploy.
// Three rules, in this order:
//   1. A code beat whose override REASSIGNS its giver leaves its old chain and joins the new one.
//      (Chapters and drills can never be reassigned — quests-store.js refuses it — so the two
//      chains whose machinery is keyed to their giver in code cannot be pulled apart.)
//   2. Code beats keep their code order and come FIRST, so an authored quest can never insert
//      itself into the middle of Burrnip's tutorial line.
//   3. Authored quests for that giver follow, in `order`.
// Cheap on the empty store (the shipping default and every test's world): `moved` and
// `authoredGiverKeys` are both empty, so this is a shallow rebuild of the three code chains.
export function getGiverChains() {
  const moved = giverOverrides();
  const out = {};
  for (const [giver, chain] of Object.entries(GIVER_CHAINS)) {
    // A beat with an override resolves through questDef (the edited terms); a beat reassigned AWAY
    // drops out here and reappears under its new giver below.
    out[giver] = chain.filter((q) => !moved.has(q.id) || moved.get(q.id) === giver).map((q) => questDef(q.id) || q);
  }
  for (const [qid, giver] of moved) {
    if (!giver || out[giver]?.some((q) => q.id === qid)) continue;
    (out[giver] ||= []).push(questDef(qid));
  }
  for (const key of authoredGiverKeys()) (out[key] ||= []).push(...authoredChainFor(key));
  return out;
}

// The chain THIS npc walks: its own key, or — for an author-placed NPC escalated by the store — the
// same key (zones.js escalates by key, so there is one namespace). Kept as a function rather than a
// map lookup so the two call sites (the dialog and the markers) can never drift.
export function giverChainsFor(npcOrKey) {
  const key = typeof npcOrKey === 'string' ? npcOrKey : npcOrKey?.key;
  return getGiverChains()[key] || [];
}

// The noticeboard's posted jobs: the three rotating SIDE_TEMPLATES side-jobs plus every authored
// board quest (an authored quest with no giver). One function so sendBoard and the board marker
// read the same list.
export function boardQuests() {
  return board.concat(authoredBoardQuests());
}

// P12-1 — THE DEF AN ACTIVE QUEST IS JUDGED BY, and the ONE place the precedence is decided. Every
// read site used to write `questDef(id) || st.def` inline; they now all call this, because the
// answer stopped being uniform the moment quests became editable mid-flight.
//
//   · AN AUTHORED QUEST (`cq-<n>`) IS SNAPSHOT-ON-ACCEPT. `acceptQuest` already copies the def onto
//     the character (`if (!def.chapter) st.def = def`), and here that snapshot WINS. So an owner
//     retuning a live quest — changing its count, its target, even its goal kind — cannot move the
//     goalposts under a squirrel who is halfway through it, or strand one holding a `kill` quest
//     that has become a `deliver` with no parcel. New takers get the new terms; that is the whole
//     versioning story, with no migration and no `questV` bump.
//   · EVERYTHING ELSE PREFERS THE LIVE DEF, exactly as before. A code quest's snapshot must never
//     shadow a shipped fix across a redeploy, and an override REVERT has to reach its holders
//     immediately — that is what makes "revert restores the original for everyone" true.
//   · Either way `st.def` remains the safety net for an id that resolves to nothing at all (a
//     deleted authored quest, a board job whose id was reminted by a restart).
const isAuthoredId = (id) => /^cq-\d+$/.test(id);
export function activeDef(id, st) {
  if (st?.def && isAuthoredId(id)) return st.def;
  return questDef(id) || st?.def;
}

// P2 — PREREQUISITES. `def.requires` is a list of quest ids that must be FINISHED (in
// `char.quests.done`) before this one can be taken. Returns null when the quest is open, or the
// sentence the offer/board row shows and the accept refusal toasts — ONE function, so what the
// player is told and what the server enforces are the same string by construction.
//
// Deliberately keyed on `done` and not on "is it in the store": a prerequisite that was deleted
// after the fact stays unmet forever for anyone who never finished it, which is the honest
// outcome — the alternative is a gate that quietly opens because the author tidied up. The editor
// refuses to author a prerequisite that does not resolve, so this only bites content that was
// dismantled underneath live players, and it bites visibly.
export function questLock(char, def) {
  const need = (def?.requires || []).filter((rid) => !char.quests.done.includes(rid));
  if (!need.length) return null;
  const names = need.map((rid) => `"${questTitleOf(rid)}"`);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return { needs: need, text: `Finish ${list} first.` };
}

// The next beat of a giver-keyed chain this character should be offered: the first one
// they haven't done and aren't already carrying, walking the chain strictly in order (so
// abandoning a beat re-offers it rather than skipping ahead). Shared by Burrnip's tutorial
// chain and Old Mast's First Drey chain (W10-B/E8).
export function nextChainQuest(char, giverKey) {
  // P12-1: the DERIVED chain (code beats, then anything the owner authored or reassigned onto this
  // giver) rather than the GIVER_CHAINS literal. Identical output on an empty store.
  for (const q of giverChainsFor(giverKey)) {
    if (char.quests.active[q.id]) return null; // already carrying a beat — nothing new to offer
    // THE TREE CALLING: a beat whose chapter has not been reached is not part of the walk yet
    // (`afterChapter`), so it is SKIPPED rather than blocking: an owner-authored quest on the same
    // giver is offered exactly as it was before the calling existed.
    if (!chainBeatOpen(char, q)) continue;
    if (!char.quests.done.includes(q.id)) return q;
  }
  return null; // chain complete (or unknown giver)
}

// Back-compat name for the Burrnip chain's walker (game.js + older call sites).
export function nextTutorialQuest(char) {
  return nextChainQuest(char, 'burrnip');
}

// ---------------------------------------------------------------------------
// THE REWARD CHOKE-POINT. Every quest reward in the game is handed out here and nowhere
// else, and every number is clamped AT AWARD TIME rather than only where it was stored.
//
// WHY BOTH LAYERS. persistence.sanitizeQuests already clamps a persisted `st.def` snapshot
// on load, so this looks redundant — and it deliberately is. The W12-D chest-tier bug (the
// NaN-acorn bug, test/chesttier.mjs) happened for exactly one reason: authored data that
// reaches a BALANCE had a single rail, and the crafted `savezone` path went round it. The
// general form of the lesson is written into that test's header — clamp where the value is
// applied, not only where it is stored. Anything that reaches `char.acorns +=` or rollGear
// without a load in between (an in-session edit, a future in-game quest editor, a def merged
// in from a store after boot) is covered by this layer and by no other.
//
// `allowUnlock` is the one asymmetry, and it is pre-existing content design, not hardening:
// completeTalkQuest has never granted `unlock`, and MASTERY_QUESTS' 'mastery' flag exploits
// that on purpose (a kill beat, not a talk beat — see the comment above MASTERY_QUESTS), so
// the split has to survive the extraction.
// THE ONE REWARD RAIL, and the wave-14 fold of two lanes that arrived at the same problem from
// opposite ends. Order is load-bearing: the store's level-BAND clamp runs FIRST (content policy —
// an authored quest may not out-pay its level; a code id is returned untouched, so every shipped
// reward is unchanged), then persistence's type/bounds clamp runs LAST (safety — whatever the
// content layer produced, what reaches `char.acorns +=` and rollGear is a finite, allowlisted,
// boring number). feat/quest-editor shipped its clamp with a MERGE DEPENDENCY note calling itself
// "the minimal inline stand-in … when grantRewards arrives, fold this call INTO it and delete the
// two call sites in quests.js"; this is that fold, and those two sites are gone.
// What the board posted is what it pays. A held board job is a saved copy, so its numbers are read from the job list here and
// never from the copy: a save edited by hand pays the list's price, and a level 45 job is not cut down to a level 1 one.
function jobPay(def) {
  if (!def || !/^side/.test(def.id || '') || !Number.isFinite(def.xp) || !Number.isFinite(def.acorns)) return null; // (a spoiled copy pays nothing)
  const t = SIDE_TEMPLATES.find((q) => q.kind === def.kind && q.type === def.type && q.base === def.base && q.npc === def.npc && q.zone === def.zone && (def.n ?? 1) >= (q.n ?? 1));
  return t ? { xp: t.xp, acorns: t.acorns } : null;
}
function rewardsFor(def) {
  const job = jobPay(def); if (job) return clampQuestRewards(job);
  return clampQuestRewards(bandAuthoredRewards(def)); // board jobs are flat; chains nest under `rewards`
}

export function grantRewards(p, def, { allowUnlock = true } = {}) {
  const char = p.char;
  const r = rewardsFor(def);
  if (r.acorns) char.acorns += r.acorns;
  // A full pack never eats a reward: what does not fit lands at your feet, and only you can take it for a while.
  const hand = (item) => {
    const had = countOf(char, item.b);
    if (addItem(char, item)) return;
    const zone = S.zones.get(p.zone), left = (item.q || 1) - Math.max(0, item.q ? countOf(char, item.b) - had : 0);
    if (zone && left > 0) { dropLoot(zone, item.q ? { ...item, q: left } : item, p.x, p.z, p.id, p.elev); sendTo(p.id, { t: 'toast', msg: `Your pack is full. ${BASES[item.b]?.name || 'Your reward'} is at your feet.` }); }
  };
  if (r.item) hand({ s: (Math.random() * 0xffffffff) >>> 0, r: 0, ...r.item });
  // GEAR BALANCE (decisions 5 and 6): tier-exact, on the quest rarity table (server/loot.js), so
  // a "tier N" reward is tier N and the tutorial's first piece is Sturdy or Fine, never Heroic+.
  if (r.gearTier) hand(rollQuestGear(r.gearTier));
  // WP-4D/WP-4F contract: a generic persistent-unlock reward. `char.unlocks` is a flat
  // array of short string keys (e.g. 'burrowdash' from main10) — created lazily, no
  // duplicates, so a quest that could theoretically be re-granted (it can't today; main
  // chapters are one-shot) never double-pushes. WP-4F's dash handler is the first reader
  // (`char.unlocks?.includes('burrowdash')`). clampQuestRewards ALLOWLISTS the key rather
  // than clamping it: an unlock is a capability (mastery lifts every profession cap to 30),
  // so an unrecognised one is dropped, never granted.
  if (allowUnlock && r.unlock) {
    if (!Array.isArray(char.unlocks)) char.unlocks = [];
    if (!char.unlocks.includes(r.unlock)) {
      char.unlocks.push(r.unlock);
      // THE TREE CALLING: a capability that has a LIVE consequence beyond its own reader (the
      // tree form: the look, the bell) is told the moment it lands. game.js owns what happens.
      hooks.onUnlock(p, r.unlock);
    }
  }
  if (r.prof) hooks.grantStarterProf(p, r.prof);
  // TUTORIAL ONBOARDING §2.8 — A STICKY CHAR FLAG AS A REWARD. `flag` latches a top-level boolean
  // on the character record, against persistence's QUEST_FLAGS allowlist (clampQuestRewards drops
  // anything else, exactly as it does for `unlock`). ONE user today: tutTrade's `tutorialDone`,
  // which the nook's exit portal reads as its `flagGate` — so the door that has been visible and
  // bolted since the first second unbolts on the last beat's reward, and NOT on arrival, NOT on a
  // talk path, and NOT on any client message. That placement is the whole security posture: this
  // door gates CONTENT (the entire game, with no long way round), unlike the Drey's cellar hatch
  // which only gates the LENGTH OF A WALK — so the flag is treated like leftHollow, not cellarFound.
  // Strict `true` so it survives sanitizeChar's strict-true-or-absent block unchanged.
  if (r.flag) { char[r.flag] = true; markDirty(); }
  if (r.xp) hooks.awardXp(p, r.xp, true);
  return r;
}

// Talking to an NPC completes any active 'talk' quest that targets them.
export function completeTalkQuest(p, npcKey) {
  const char = p.char;
  for (const [id, st] of Object.entries(char.quests.active)) {
    const def = activeDef(id, st);
    const goal = def?.goal || def;
    if (goal?.kind !== 'talk' || goal.npc !== npcKey) continue;
    const r = rewardsFor(def);
    if (r.item && char.inv.findIndex((s) => s === null) === -1) {
      sendTo(p.id, { t: 'toast', msg: 'Your pack is full. Make room and talk to me again.' });
      continue;
    }
    delete char.quests.active[id];
    char.quests.done.push(id);
    // No `unlock` on the talk path — see grantRewards' allowUnlock note.
    grantRewards(p, def, { allowUnlock: false });
    markDirty();
    hooks.sendStats(p);
    hooks.sendInv(p);
    syncQuests(p);
    sendTo(p.id, { t: 'toast', msg: `Quest complete: ${def.name}` });
  }
}

// ---------------------------------------------------------------------------
// Player quest API
// ---------------------------------------------------------------------------

const heldCount = (char, def, st) => { const g = def.goal || def; return g.kind === 'gather' && !g.sinceAccept ? Math.min(countOf(char, g.base), g.n ?? 1) : st.n; };
export function publicQuests(char) {
  const active = Object.entries(char.quests.active).map(([id, st]) => {
    const def = activeDef(id, st); // board quests keep a def snapshot
    // A gather job is done with what is in the pack (questReady), so that is the number it shows.
    // `giver` rides along so the client can route its own-NPC turn-ins (e.g. Burrnip's
    // tutorial chain) instead of assuming the noticeboard — not a WS shape change any
    // existing client cares about, just a new optional field, so no extra PROTO bump.
    // ONBOARDING P1 §5c: `textTouch` rides along the same way — an OPTIONAL touch-vocabulary
    // twin of `text`, resolved client-side against body.touch (ui.js). Undefined on every quest
    // that doesn't need one, which is all but tutReturn, so this is a no-op for the rest.
    return def ? { id, name: def.name, text: def.text, textTouch: def.textTouch, goal: def.goal || def, n: heldCount(char, def, st), need: def.goal?.n ?? def.n ?? 1, kind: def.goal?.kind ?? def.kind, lvl: def.lvl, giver: def.giver } : null;
  }).filter(Boolean);
  // ACT III FOLD — `act` is the third optional additive field on this frame, resolved SERVER-SIDE
  // from the act table (shared/acts.js) rather than from a client-side copy of the boundaries. A
  // stale client simply never reads it and renders its own fallback subtitle, so this is not a
  // PROTO bump, exactly as `giver` and `textTouch` above were not. `chapters` was already
  // MAIN_QUESTS.length, which is why the header goes from "Chapter 12/12" to "Chapter 12/21" with
  // no client change at all: the counter told the truth the moment the spine grew.
  return { active, done: char.quests.done.length, chapter: char.chapter, chapters: MAIN_QUESTS.length, act: actOfChapter(char.chapter).name };
}

// Can this active quest be turned in right now? Gather quests are ready only when
// you actually hold the materials (they have no in-progress counter); everything
// else compares its progress counter to the goal. Shared by the markers AND the
// turn-in buttons so "ready" means the same thing in both places.
export function questReady(char, id, st) {
  const d = activeDef(id, st);
  if (!d) return false;
  const goal = d.goal || d;
  // TUTORIAL ONBOARDING §2.2 — `sinceAccept` is the fix for a real shipped bug, not a new mode.
  // A gather goal is normally satisfied by what is IN THE PACK, which is right for a board job
  // ("bring me eight scraps") and wrong for a lesson ("go and pick a berry"): the nook's passive
  // loot sweep drops a Red Berry into the pack on its own, so the forage beat arrived already
  // complete and could be accepted and turned in without ever walking to a bush (the recorded walk,
  // frame 22). With `sinceAccept` the counter — advanced by onGain from accept onward — is what
  // decides readiness, so the PICKING is what completes it. The turn-in still consumes the berries,
  // so the pack must hold them; only the meaning of "ready" moves. Board jobs are untouched.
  if (goal.kind === 'gather' && !goal.sinceAccept) return countOf(char, goal.base) >= (goal.n ?? 1);
  return (st.n || 0) >= (goal.n ?? 1);
}

// Per-NPC quest-marker state for the player's CURRENT zone, so the client can
// show the right glyph over each giver: 'avail' (gold !), 'active' (grey ?, in
// progress), 'ready' (gold ?, turn it in). Anything not listed shows no marker.
export function zoneQuestMarkers(p) {
  const zone = S.zones.get(p.zone);
  if (!zone) return {};
  const q = p.char.quests;
  const out = {};
  // P12-1 — THE PRIORITY LADDER, WRITTEN OUT. This used to be an if/else-if chain keyed on
  // `npc.key`, which could not express "Old Burr who ALSO has an authored quest" and hardcoded the
  // set of chain givers. It is now one ordered ladder, each rung guarded by `!st`, and the ORDER IS
  // THE INVARIANT (test/questschool.mjs is its referee): a legacy errand, then the story spine
  // (chapters), then a giver's chain — code beats and anything the owner authored onto them — then
  // Burrnip's send-off, then the board, and the optional command-school DRILLS dead last, so a
  // drill can never disguise a chapter turn-in or an authored quest. On an empty store every rung
  // resolves exactly as the old else-chain did.
  for (const npc of zone.npcs || []) {
    let st = null;
    const chain = giverChainsFor(npc); // derived: [] for an NPC nothing is hung on
    // ONBOARDING P1 §6: Sprig's `seekElder` OFFER is retired — the player now arrives in the Drey
    // already carrying "Seek the Elder" from the board job, so a gold ❗ here would point at a
    // second, redundant errand. He keeps a marker only while a legacy save is still carrying the
    // quest, so an in-flight `seekElder` can still be seen through to Old Burr and finished. (The
    // def itself stays resolvable in questDef for exactly that reason.)
    if (npc.key === 'sprig' && q.active.seekElder) st = 'active';
    // ACT III FOLD — THE SPINE RUNG IS KEYED ON THE CHAPTER'S GIVER, not on the string 'oldburr'.
    // Old Mast now runs chapters 13-17, so a rung that only knew Old Burr would leave him with no
    // glyph at all (his flat chain is empty), and the invariant questWindow's header states — the
    // marker and the window agree — would break in the most visible way possible: a giver with
    // nothing over his head who nonetheless hands out the story. `isMineChapter` is the single
    // definition of "this NPC's chapter", used by all three of the tests below so they cannot
    // drift, and every question is scoped to THIS npc: standing at Old Burr while carrying
    // chapter 13 must not light him up for a quest he cannot take in.
    if (!st && (npc.key === 'oldburr' || MAIN_QUESTS.some((m) => m.giver === npc.key))) {
      const isMineChapter = (id) => { const d = questDef(id); return !!d?.chapter && (d.giver || 'oldburr') === npc.key; };
      const readyMain = Object.entries(q.active).some(([id, s]) => isMineChapter(id) && questReady(p.char, id, s));
      // seekElder is Old Burr's and only Old Burr's: it is a 'talk' quest that completes ON him.
      const seekActive = npc.key === 'oldburr' && !!q.active.seekElder;
      const activeMain = Object.keys(q.active).some((id) => isMineChapter(id));
      const nextMain = MAIN_QUESTS.find((m) => m.chapter === p.char.chapter + 1);
      const availMain = nextMain && (nextMain.giver || 'oldburr') === npc.key
        && !q.active[nextMain.id] && !q.done.includes(nextMain.id)
        && !spineHeld(p.char, nextMain); // THE TREE CALLING: chapter 10 waits, so the calling's own rung shows
      if (readyMain || seekActive) st = 'ready';
      else if (availMain) st = 'avail';
      else if (activeMain) st = 'active';
    }
    if (!st && chain.length) {
      // A giver-keyed chain NPC (Burrnip's tutorial, Old Mast's First Drey chain, or any NPC the
      // owner has hung a quest on): same avail/active/ready pattern as Old Burr, but walking the
      // flat giver chain instead of chapters. A 'talk' beat targeting the giver — like SEEK_ELDER
      // at Old Burr — completes on the next interaction, so it reads as immediately 'ready' rather
      // than waiting on a progress counter.
      const activeBeat = Object.entries(q.active).find(([id]) => chain.some((t) => t.id === id));
      const next = nextChainQuest(p.char, npc.key);
      if (activeBeat) {
        const d = questDef(activeBeat[0]);
        const talksToHim = d?.goal?.kind === 'talk' && d.goal.npc === npc.key;
        st = (talksToHim || questReady(p.char, activeBeat[0], activeBeat[1])) ? 'ready' : 'active';
      } else if (next) st = 'avail';
    }
    if (!st && npc.key === 'noticeboard') {
      // side jobs are repeatable, so a posted job you haven't taken is acceptable
      // (giver-having quests, e.g. the tutorial chain, are someone ELSE's dialog —
      // they don't count as a board job here even though they're also flat/non-chapter defs)
      const activeSide = Object.entries(q.active).filter(([id, s]) => { const d = activeDef(id, s); return d && !d.chapter && !d.giver; });
      const readySide = activeSide.some(([id, s]) => questReady(p.char, id, s));
      const hasUntaken = boardQuests().some((bq) => !q.active[bq.id]); // a posted job you haven't taken yet
      if (readySide) st = 'ready';                 // gold ? — a job is done, turn it in
      else if (hasUntaken) st = 'avail';           // gold ! — a job you can still take
      else if (activeSide.length) st = 'active';   // grey ? — all jobs taken, none ready yet
    }
    // THE BEAT'S DESTINATION GETS THE GLYPH — `at`, the rung the ladder was missing.
    //
    // THE REPORT (owner, playing the prologue): "Tansy is missing a golden question mark above her
    // head for the quest turn in." She was, and by construction: every rung above is keyed on a
    // quest GIVER, and Tansy gives nothing. She is where the tenth beat HAPPENS. The player is
    // holding "Sell Tansy a berry", they walk 25 tiles to her barrow, and the one surface in the
    // game that says "what you are carrying finishes here" was blank over her head while a GREY ?
    // sat over Burrnip, back the way they came.
    //
    // `at` is a quest's own statement of where its goal is performed, so this is DATA rather than a
    // second ladder: any beat may name any NPC and the marker follows the words. It reads 'ready'
    // (gold ?) rather than 'active' because from the player's side that is what it is: everything
    // the beat needs is already in the pack and this counter is the last step.
    //
    // It does not make a shop a quest giver. The rung is guarded by `!st` like every other, so a
    // shopkeeper who also holds a chain or a chapter still shows THAT glyph first, and a vendor no
    // active beat names carries nothing at all — which is the whole of what "a shop never competes
    // with the guide for the glyph" was ever protecting.
    if (!st && Object.keys(q.active).some((id) => questDef(id)?.at === npc.key)) st = 'ready';
    // ONBOARDING P2: the optional drills are the LOWEST-priority glyph any giver can show — the
    // story spine (and now authored content) always wins the marker.
    if (!st) st = drillMarker(p.char, npc.key);
    if (st) out[npc.id] = st;
  }
  return out;
}

export function syncQuests(p) {
  sendTo(p.id, { t: 'quests', ...publicQuests(p.char), markers: zoneQuestMarkers(p) });
}

export function acceptQuest(p, id) {
  const char = p.char;
  const def = questDef(id);
  // Every failure now tells the player WHY — a silent false felt like "I clicked
  // Accept and nothing happened."
  if (!def) {
    // Almost always: the server restarted and the board rolled fresh ids while
    // this client still showed the old ones. qAccept re-sends the live board.
    sendTo(p.id, { t: 'toast', msg: 'That job is no longer posted. Refreshing the board.' });
    return false;
  }
  if (char.quests.active[id]) {
    sendTo(p.id, { t: 'toast', msg: `You're already on "${def.name}".` });
    return false;
  }
  // Story quests (and one-off intros) are completed once; board side-jobs repeat,
  // so a finished side-job can be taken again and never dead-ends the board.
  if (!def.repeatable && char.quests.done.includes(id)) {
    sendTo(p.id, { t: 'toast', msg: 'You have already completed that.' });
    return false;
  }
  // P12-1 (owner decision 3) — `lvl` IS NOW ENFORCED, EXCEPT ON THE MAIN STORY SPINE. It was
  // advisory: displayed in the journal and checked nowhere, so a Lv3 squirrel could accept a Lv40
  // quest and then be unable to survive its target. That was tolerable while every quest was
  // CI-vetted content taken in a fixed order; it stops being tolerable the moment an owner can hang
  // a Lv40 kill on the NPC standing next to the tutorial gate. The refusal rides the EXISTING toast
  // shape — no new wire message — and it sits BEFORE the chain order gate so the player is told the
  // useful thing ("come back at Lv12") rather than the structural one.
  //
  // THE CHAPTER EXEMPTION (`!def.chapter`) is the whole of the owner's amendment, and it is the
  // narrower reading of "enforce lvl". A chaptered quest accepts at any level and its `lvl` stays
  // what it has always been: a recommendation printed in the journal so players self-pace. Two
  // reasons the line is drawn here rather than everywhere:
  //   · The spine is ALREADY gated, by `chapter === char.chapter + 1` — a stricter ordering than a
  //     level check, and one that cannot be jumped. A second gate on top buys no safety and can
  //     only take content away from a player who is deliberately under-levelling.
  //   · The hazard this decision exists for is AUTHORED content: an owner hanging a Lv40 kill where
  //     a green squirrel will walk into it. Chapters are CI-vetted content whose difficulty curve
  //     is the very thing those level numbers were tuned against.
  // Everything else is enforced — authored quests, overrides, giver chains, and any board job that
  // carries a level. The procedural SIDE_TEMPLATES jobs carry no `lvl` at all, so they stay the
  // always-available grind path and an under-levelled player is never without something to do.
  if (def.lvl && !def.chapter && (char.level || 1) < def.lvl) {
    sendTo(p.id, { t: 'toast', msg: `"${def.name}" is for Lv${def.lvl}+. Come back when you're ready.` });
    return false;
  }
  // P2 — PREREQUISITES, enforced HERE and nowhere else. The offer and board rows carry the same
  // sentence so the player is told before they click, but this is the gate: a modified client that
  // qaccepts a locked id straight off the wire hits exactly this line. Placed after the level check
  // and before the chain-order check for the same reason the level check sits where it does — the
  // player gets the useful sentence ("finish X first") rather than a silent structural refusal.
  const lock = questLock(char, def);
  if (lock) {
    sendTo(p.id, { t: 'toast', msg: `"${def.name}" is locked. ${lock.text}` });
    return false;
  }
  // The story starts in the Drey. Nobody in the First Hollow hands out chapter 1 (tutBoard above), so a
  // client that asks for it there, a page left open from before that was true, is told where to go.
  if (def.chapter === 1 && p.zone === 'firsthollow') {
    sendTo(p.id, { t: 'toast', msg: 'Old Burr gives that one, in the Great Drey.' });
    return false;
  }
  // main quests must be taken in order
  if (def.chapter && def.chapter !== char.chapter + 1) {
    sendTo(p.id, { t: 'toast', msg: 'Finish your current story quest first.' });
    return false;
  }
  // THE TREE CALLING: chapter 10 waits for Old Burr's calling. The honest client is never offered
  // it (questWindow), so this is the wire's answer to a client that asks anyway.
  if (spineHeld(char, def)) {
    sendTo(p.id, { t: 'toast', msg: 'Old Burr has something to show you first.' });
    return false;
  }
  // Chains with their own `giver` (the Burrnip tutorial + Old Mast's First Drey chain)
  // must likewise be taken in order, and only from the giver in person — otherwise a
  // modified client could qaccept any beat's id from anywhere and skip straight to the
  // reward. A legitimate client only ever offers the in-order beat, so only a hacked
  // one hits this — no toast needed.
  // ONBOARDING P2: a DRILL is gated identically, against its own walker — in-order within that
  // giver's drill list, and only from the giver in person. nextDrillQuest additionally refuses to
  // name any drill until the giver's mandatory content is exhausted, so a modified client cannot
  // qaccept a drill id to jump the tutorial chain or to conjure a second in-flight drill either.
  // ACT III FOLD — A CHAPTER WITH A GIVER IS ORDERED BY THE SPINE, NOT BY THE CHAIN WALKER. This
  // branch is the one place the fold could have silently bricked the story: chapters 13-17 carry
  // `giver: 'oldmast'` and GIVER_CHAINS.oldmast is now empty, so nextChainQuest(char, 'oldmast')
  // returns null and the old `?.id !== id` test would have refused EVERY Warden chapter forever.
  // The ordering they get instead is the stricter one they already passed above
  // (`chapter === char.chapter + 1`); what survives from this branch is the PROXIMITY half, which
  // is the part that stops a modified client qaccepting a beat's id from the other end of the map.
  if (def.giver) {
    if (def.drill) {
      // A relayed drill has TWO legitimate counters, so the order check has to be made against the
      // one the player is actually standing at — checking `def.giver`'s lane would let a client
      // accept a drill at Sprig that only Burrnip's ordering permits, and vice versa.
      const at = drillGiverNear(p, def);
      if (!at || nextDrillQuest(char, at)?.id !== id) return false;
    } else if (def.chapter) {
      if (!nearEntity(p, def.giver)) return false;
    } else if (nextChainQuest(char, def.giver)?.id !== id || !nearEntity(p, def.giver)) {
      return false;
    }
  }
  if (Object.keys(char.quests.active).length >= 8) {
    sendTo(p.id, { t: 'toast', msg: 'Your journal is full (8 quests).' });
    return false;
  }
  // A delivery hands over a parcel, and a full pack cannot take one. The quest used to be accepted all the
  // same with the parcel lost, and then it could never be finished: ask for room first.
  const carries = ['deliver', 'deliverzone'].includes(def.kind || def.goal?.kind);
  if (carries && !char.inv.includes(null)) {
    sendTo(p.id, { t: 'toast', msg: 'Your pack is full! Make room for the parcel first.' });
    return false;
  }
  const st = { n: 0 };
  if (!def.chapter) st.def = def; // snapshot board quests (board rotates)
  char.quests.active[id] = st;
  const acceptKind = def.kind || def.goal?.kind;
  if (acceptKind === 'deliver' || acceptKind === 'deliverzone') {
    addItem(char, { b: 'parcel', q: 1, s: 1 });
    // CHEEK CARGO audit: the parcel occupies a real bag slot, so accepting a delivery IS an
    // inventory settle — and it was the only one with no `inv` push (abandonQuest, which takes the
    // parcel back, has always had one). Same refresh as its mirror image, which also derives cargo.
    hooks.sendInv(p);
  }
  markDirty();
  syncQuests(p);
  sendTo(p.id, { t: 'toast', msg: `Quest accepted: ${def.name}` });
  // ONBOARDING P2 — Old Burr's `drillBoard` proof: taking a NOTICEBOARD job. Board quests are the
  // only ones that carry `repeatable` and neither a chapter nor a giver, which is exactly the
  // definition zoneQuestMarkers already uses for "a board job" — so a chain beat or a chapter can
  // never satisfy it, and the drill cannot complete itself (a drill has a giver).
  if (def.repeatable && !def.chapter && !def.giver) drillProgress(p, 'board');
  // Board quests are SHARED: they stay on the board so other squirrels can take
  // the same job. Progress + turn-in are per-character (char.quests); the board's
  // per-player "taken" flag hides it for whoever has already accepted it.
  return true;
}

export function resetTutorialStep(p, id) {
  const def = TUTORIAL_QUESTS.find((q) => q.id === id);
  if (!def) return false;
  const st = p.char.quests.active[id];
  if (st) {
    p.char.quests.active[id] = { n: 0 };
    markDirty();
  }
  syncQuests(p);
  return !!st;
}

// Drop an active quest. Delivery quests surrender their parcel.
export function abandonQuest(p, id) {
  const st = p.char.quests.active[id];
  if (!st) return false;
  const def = activeDef(id, st);
  const goal = def?.goal || def;
  if (goal && (goal.kind === 'deliver' || goal.kind === 'deliverzone')) {
    removeQty(p.char, 'parcel', 1);
  }
  delete p.char.quests.active[id];
  markDirty();
  syncQuests(p);
  hooks.sendInv(p);
  sendTo(p.id, { t: 'toast', msg: `Abandoned: ${def?.name || 'quest'}` });
  if (def?.then && !p.char.chapter && !p.char.quests.done.includes(def.then) && !p.char.quests.active[def.then]) acceptChainBeat(p, questDef(def.then)); // never left with nothing to do
  return true;
}

function goalOf(st, id) {
  const def = activeDef(id, st);
  if (!def) return null;
  return def.goal || def; // board quests are flat
}

// TUTORIAL ONBOARDING §2.2 — ACCEPT A CHAIN BEAT WITHOUT A CONVERSATION.
//
// acceptQuest's body minus exactly one clause: the `nearEntity(def.giver)` proximity gate. Every
// OTHER guard acceptQuest applies is either structurally impossible here or preserved below,
// because the only two callers hand this function `nextChainQuest(char, giver)` — the walker that
// by construction returns the in-order, not-yet-done, not-in-flight beat and nothing else:
//   · joinWorld, to put the first outstanding beat in a fresh player's hands at spawn (their
//     lesson IS the key they would need to reach an Accept button), and
//   · autoTurnIn below, for a beat carrying `next: 'auto'`.
// It is deliberately NOT exported to the dispatcher: no client message reaches it, so there is no
// forgery surface to gate. `silent` skips the accept toast for a beat whose completion toast has
// just landed in the same frame.
export function acceptChainBeat(p, def, { silent = false } = {}) {
  if (!def) return false;
  const char = p.char;
  if (char.quests.active[def.id] || char.quests.done.includes(def.id)) return false;
  char.quests.active[def.id] = { n: 0 };
  markDirty();
  if (!silent) sendTo(p.id, { t: 'toast', msg: `Quest accepted: ${def.name}` });
  return true;
}

// TUTORIAL ONBOARDING §2.2 — THE `auto` TURN-IN. Same reward rail turnInQuest uses (grantRewards,
// with unlocks allowed), same toast, same done-list bookkeeping — minus the giver-proximity check,
// which is the entire point: the shipped chain made a new player walk back to Burrnip three times
// in the first minute, and the walk taught nothing.
//
// The gather CONSUME survives the move by default, deliberately. `sinceAccept` changes what makes
// a gather beat READY (the picking, not the pack); it does not make the goods free. A player who
// picked two berries and then ate them both is held at the goal until they pick another — the same
// sentence turnInQuest sends, from the same rail.
//
// `def.keepGoods` is the one authored exception, and it is a property of the DEF so the rule stays
// readable at the place the beat is written rather than special-cased here by id. Today exactly
// one def carries it (tutForage — see its comment for why); a board job or a fetch quest that
// tried to would simply be wrong, which is why it is opt-in rather than a mode.
//
// Returns true if the beat closed. Caller syncs.
function autoTurnIn(p, id, def) {
  const char = p.char;
  const goal = def.goal || def;
  if (goal.kind === 'gather' && !def.keepGoods) {
    if (!removeQty(char, goal.base, goal.n ?? 1)) {
      sendTo(p.id, { t: 'toast', msg: `You need ${goal.n}x ${BASES[goal.base].name} in your pack.` });
      return false;
    }
  }
  delete char.quests.active[id];
  char.quests.done.push(id);
  grantRewards(p, def);
  markDirty();
  hooks.sendStats(p);
  hooks.sendInv(p);
  sendTo(p.id, { t: 'toast', msg: `Quest complete: ${def.name}!` });
  // THE TREE CALLING: an auto beat may carry a `pointer` too, on the same toast turnInQuest sends
  // one on. One user: treeLeap, the calling's last beat for now, whose next step is back at Old Burr.
  if (def.pointer) sendTo(p.id, { t: 'toast', msg: `↪ ${def.pointer}` });
  // …and the chain flows on. `next: 'auto'` is the beat saying "no dialog between me and the next
  // lesson"; a beat without it (tutLook, tutTrade) ends the run of automatic beats and hands the
  // player back to Burrnip, which is where the two Accept clicks in the whole tutorial live.
  if (def.next === 'auto' && def.giver) acceptChainBeat(p, nextChainQuest(char, def.giver));
  // `then`: a quest outside the chain that follows it. One user: tutBoard hands on to SEEK_ELDER, so a
  // graduate leaves the board with an arrow to Old Burr and chapter 1. Not for a sqwirl already in the story.
  if (def.then && !char.chapter && !MAIN_QUESTS.some((m) => char.quests.active[m.id])) acceptChainBeat(p, questDef(def.then));
  return true;
}

export function questProgress(p, kind, key, amount = 1) {
  const char = p.char;
  let changed = false;
  for (const [id, st] of Object.entries(char.quests.active)) {
    const goal = goalOf(st, id);
    if (!goal || goal.kind !== kind) continue;
    // ONBOARDING P2: `sig` joins type/base/zone as the key a goal is matched on — the drill kind's
    // equivalent of "which mouse", i.e. which command the lesson is about. TUTORIAL ONBOARDING:
    // the new `coach` kind is matched on `sig` too, so nothing here had to change for it.
    const wanted = goal.type || goal.base || goal.zone || goal.sig;
    if (wanted !== key) continue;
    const need = goal.n ?? 1, inPack = kind === 'gather' && !goal.sinceAccept; // counted by what is held, like questReady
    const was = st.n; st.n = inPack ? Math.min(need, countOf(char, goal.base)) : Math.min(need, was + amount);
    if (st.n === was) continue;
    changed = true;
    if (st.n >= need) {
      const def = activeDef(id, st);
      // TUTORIAL ONBOARDING §2.2: an `auto` beat turns itself in HERE and never sends the
      // "turn it in!" toast — there is nothing to turn in. `Quest complete:` still goes out; it
      // is what the client's quest-complete burst keys on (net.js). A failed auto turn-in (the
      // gather consume above) leaves the beat sitting at n === need, so the next pick retries it.
      if (def?.auto) { autoTurnIn(p, id, def); continue; }
      sendTo(p.id, { t: 'toast', msg: `Quest goal complete: ${def.name}. Turn it in!` });
    }
  }
  if (changed) {
    markDirty();
    syncQuests(p);
  }
}

// awardXp/sendStats are injected by game.js (circular import avoidance)
const NO_HOOKS = { awardXp: () => {}, sendStats: () => {}, sendInv: () => {}, grantStarterProf: () => {}, onUnlock: () => {} };
let hooks = NO_HOOKS;
export function setQuestHooks(h) {
  hooks = { ...NO_HOOKS, ...h }; // a caller that predates a hook (onUnlock) gets its no-op, never a throw
}

// Is the player standing near the named NPC/station, on the same layer?
// (all quest entities live in the Drey)
function nearEntity(p, key) {
  // search the player's CURRENT zone — Old Burr now lives inside the Heart of the
  // Oak, while the noticeboard + delivery NPCs are in the Drey.
  const zone = S.zones.get(p.zone);
  if (!zone) return false;
  const ent = zone.npcs.find((n) => n.key === key);
  return !!ent && Math.hypot(ent.x - p.x, ent.z - p.z) <= 5 &&
    Math.abs((p.elev || 0) - (ent.elev || 0)) < 2;
}

// where: 'oldburr' | 'board' | npc key (deliveries).
//
// A chain with its own `giver` (e.g. Burrnip's tutorial kill/gather beats) turns
// in at the giver regardless of `where`: the dialog turn-in button (ui.js
// renderDialog) sends the same `{ t:'qturnin', where:'oldburr' }` no matter which
// quest NPC's window is open — it's never had to distinguish, because Old Burr
// was the only quest NPC that ever populated `turnins`. Rather than touch that
// shared client code for one new NPC, trust proximity to `def.giver` instead of
// the client-supplied `where` for these — strictly more correct (an authoritative
// proximity check), and every other turn-in path (main chapters, deliveries, the
// board) keeps checking `where` exactly as before.
//
// ACT III FOLD extends that rail rather than replacing it: a CHAPTER that carries a `giver` (13-17,
// Old Mast) is judged the same authoritative way, and a chapter with no giver (1-12, Old Burr)
// keeps its `where === 'oldburr'` string check untouched. So the fold only ever tightens the
// story's single security anchor; nothing that used to require a string now requires less.
export function turnInQuest(p, id, where) {
  const char = p.char;
  const st = char.quests.active[id];
  if (!st) return false;
  const def = activeDef(id, st);
  if (!def) return false;
  const goal = def.goal || def;
  const isMain = !!def.chapter;
  const hasGiver = !isMain && !!def.giver && goal.kind !== 'deliver';
  // ACT III FOLD — WHO TAKES A CHAPTER IN. `chapter` is the spine position; `giver` (default
  // 'oldburr') is who runs it. This one expression is the whole routing change on the turn-in
  // side, and the security posture gets STRONGER, not weaker:
  //   · A chapter with NO giver (1-12) is untouched, bit for bit: still `where === 'oldburr'`
  //     from the client PLUS proximity to Old Burr, the two checks it has always had.
  //   · A chapter WITH a giver (13-17) ignores `where` entirely and rides authoritative
  //     proximity to its own giver — the same rail Old Mast's beats already rode as a chain, and
  //     strictly better than trusting a client-supplied string. The shared dialog turn-in button
  //     sends `where: 'oldburr'` from every quest window (see the note above), so trusting it here
  //     would mean trusting a constant.
  const chapterGiver = isMain ? (def.giver || 'oldburr') : null;
  // Turns in at its own giver rather than at the noticeboard: any chain beat, and now any chapter.
  const atOwnGiver = hasGiver || isMain;

  // ONBOARDING P2: `atGiver` is WHICH of the quest's givers the player is standing at — its home
  // giver or, for a relayed drill, the one holding it in the home giver's absence. Everything else
  // is unchanged: still an authoritative proximity check, still ignoring the client's `where`.
  const atGiver = hasGiver ? drillGiverNear(p, def) : null;
  if (isMain) {
    // Kept verbatim for the giver-less chapters, and ONLY for them: the string check is what
    // chapters 1-12 have always been gated by, and loosening it was never part of the fold.
    if (!def.giver && where !== 'oldburr') return false;
    if (!nearEntity(p, chapterGiver)) return false;
  } else if (hasGiver ? !atGiver : !nearEntity(p, where === 'board' ? 'noticeboard' : where)) return false;
  if (!isMain && goal.kind !== 'deliver' && !hasGiver && where !== 'board') return false;
  if (goal.kind === 'deliver') {
    if (where !== goal.npc) return false;
    if (!removeQty(char, 'parcel', 1)) return false;
    st.n = 1;
  }
  if (goal.kind === 'deliverzone') {
    // A giver-chain deliverzone beat, and now a CHAPTER deliverzone (Old Mast's climb trial is
    // chapter 13 after the fold), turns in at ITS GIVER — proximity already proven above — not at
    // the noticeboard; board side-jobs keep requiring the board exactly as before. `atOwnGiver`
    // rather than `hasGiver` is load-bearing here: `hasGiver` is false for a chapter by
    // construction, so leaving it would have refused chapter 13's turn-in outright.
    if (where !== 'board' && !atOwnGiver) return false;
    if ((st.n || 0) < 1) {
      sendTo(p.id, { t: 'toast', msg: `The parcel hasn't reached ${zoneName(goal.zone)} yet.` });
      return false;
    }
    if (!removeQty(char, 'parcel', 1)) {
      sendTo(p.id, { t: 'toast', msg: 'You no longer have the parcel. Abandon this job, then take it again for a new one.' });
      return false;
    }
  }
  if (goal.kind === 'gather') {
    // gather quests consume the goods at turn-in — unless the def says the player keeps what they
    // picked (`keepGoods`, see autoTurnIn). No def carries BOTH `keepGoods` and a manual turn-in
    // today; the branch is here so the flag means the same thing on both rails rather than being
    // a property of which rail happened to run.
    if (!def.keepGoods && !removeQty(char, goal.base, goal.n)) {
      sendTo(p.id, { t: 'toast', msg: `You need ${goal.n}x ${BASES[goal.base].name} in your pack.` });
      return false;
    }
    st.n = goal.n;
  }
  if ((st.n || 0) < (goal.n ?? 1)) return false;

  delete char.quests.active[id];
  char.quests.done.push(id);
  if (isMain) char.chapter = def.chapter;

  // The full reward set (unlocks included — this is the path MASTERY_QUESTS' 'mastery' rides).
  grantRewards(p, def);
  markDirty();
  hooks.sendStats(p);
  hooks.sendInv(p);
  syncQuests(p);
  sendTo(p.id, { t: 'toast', msg: `Quest complete: ${def.name}!` });
  // ONBOARDING P2 — THE JUGGLE. A drill that names another giver says so on completion, on the
  // toast channel every quest already uses (no wire change, nothing for a stale client to miss).
  // Kept to ≤6 words each and deliberately sparse.
  // `pointerAt` picks the line for the counter this was actually handed in at, which the relay
  // makes necessary rather than merely nice: drillLock turned in at BURRNIP points forward to
  // Sprig, but the same quest turned in at SPRIG must point at the Elder instead — a pointer that
  // names the NPC you are already standing in front of is worse than no pointer at all.
  const pointer = (atGiver && def.pointerAt?.[atGiver]) || def.pointer;
  if (pointer) sendTo(p.id, { t: 'toast', msg: `↪ ${pointer}` });
  return true;
}

// Gather progress also counts loot pickups & node gathers of the right base.
export function onGain(p, baseId, qty) {
  questProgress(p, 'gather', baseId, qty);
}

// Is this sqwirl on a quest that still wants one of these slain?
export function wantsSlain(char, type) {
  return Object.entries(char.quests.active).some(([id, st]) => { const d = activeDef(id, st), g = d && (d.goal || d); return !!g && g.kind === 'kill' && g.type === type && (st.n || 0) < (g.n ?? 1); });
}
export function onKill(p, type) {
  questProgress(p, 'kill', type, 1);
}

// Deliver-to-zone: carrying the parcel into the target zone completes the leg.
export function onZoneEnter(p, zoneId) {
  if (countOf(p.char, 'parcel') > 0) {
    questProgress(p, 'deliverzone', zoneId, 1);
  }
  syncQuests(p); // refresh quest markers for the NPCs in the zone you just entered
}

// QUEST HARDENING: hand persistence.sanitizeQuests the code-def lookup so it can tell an
// active entry that names a REAL quest (a chapter, a chain beat, a drill — none of which
// need a snapshot) from one that names nothing at all. A registration rather than an import
// because the edge already runs the other way (this file imports markDirty), and closing the
// cycle for one lookup is what the profs.auto comment in persistence.js argues against.
// Registered at module scope so it is wired before index.js's body calls persistence.load().
setQuestDefResolver(questDef);
