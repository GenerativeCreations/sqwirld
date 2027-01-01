// THE ACTS — the one table that says where the story's big beats begin.
//
// WHY THIS FILE EXISTS AT ALL, AND WHY IT IS THE ONLY TABLE. server/quests.js owns the
// CHAPTERS (MAIN_QUESTS, one row per chapter, `chapter` === index + 1). It does NOT own the
// acts: nothing on the wire and nothing in the save carries an act number, and nothing should,
// because an act is a piece of PRESENTATION - the moment the screen is allowed to stop and say
// "ACT II" - not a piece of state the server has to agree about. So the act boundaries live
// here, in shared/, as data:
//
//   · shared/, not public/js/, because both halves of the repo may want to read it (the client
//     card today; a server-side chapter re-number or a docs generator tomorrow) and because
//     shared/ is the one directory both can import without a cycle.
//   · ONE table, so the story worker who re-numbers chapters in server/quests.js can move an
//     act by editing a single integer here, and never has to open public/js/titlecard.js.
//   · No import of server/quests.js. This module must load in a browser, and MAIN_QUESTS drags
//     in loot, items, the dungeon and the quest store. test/titlecard.mjs is where the two are
//     cross-checked, which is the right place for a claim about two files to live.
//
// ---------------------------------------------------------------------------------------------
// WHERE THE BOUNDARIES COME FROM (read this before moving a number)
// ---------------------------------------------------------------------------------------------
// They are not invented here. They are read off two things the codebase already asserts:
//
//   1. server/enemies.js labels its own zone blocks. The Hollow Deep block is commented
//      "The Hollow Deep (Act II, L15-21)", and every block below it (the Rotheart, the Sunless
//      Root) carries the same "Act II" tag. Nothing above the Hollow Deep carries an Act tag at
//      all. That is the codebase's own, pre-existing statement of where Act II starts: the first
//      zone whose fodder is Act II fodder.
//
//   2. The chapter that sends you there. `main8` ("Into the Deep", chapter 10) is the rotgrub
//      chapter, rotgrub is the Hollow Deep's opening mob, and the quest text is literally the
//      instruction to descend: "Go down, young one." Chapter 9 (`main7`, The Moon-Owl) ends
//      ABOVE the clouds in the High Canopy; chapter 10 is the first step below. The descent
//      starts at chapter 10, so Act II starts at chapter 10.
//
//   Act III is the Elderwood ascent, and it USED to be the one boundary that pointed past the end
//   of the table: the Elderwood was Old Mast's giver chain (ELDERWOOD_QUESTS) rather than a run of
//   MAIN_QUESTS rows, so it had no `chapter` to key on, and `firstChapter: 13` was one past the
//   last chapter that existed (12, `main10` The Heartrot). The note here used to argue at length
//   that this was fine because "reached chapter" lands on 13 the moment the Heartrot dies.
//
//   THAT ARGUMENT IS RETIRED, because the thing it was waiting for happened. The story fold
//   promoted the Elderwood chain into MAIN_QUESTS (server/quests.js: the rows gained `chapter`
//   and kept `giver`, ids and text verbatim; ELDERWOOD_QUESTS survives there as a derived view),
//   and Act III is now authored end to end. Chapters run 1..21, so every firstChapter in this
//   table indexes a chapter that exists:
//
//     Act I    1..9    The Hollowing
//     Act II   10..12  Into the Depths
//     Act III  13..17  The Crooked Climb   - 13 is `legsBoughs`, "Legs for the Boughs"
//     Act IV   18..21  Under the Shade     - 18 is `spur1`, "The Bough Into Stone"
//
//   The integer did not move; what changed is that it now names a real row instead of standing
//   one past the end of the list, which is what the paragraph above was written to excuse.
//
// A NOTE ON THE ALTERNATIVE that was considered and rejected: Act I could plausibly END at
// chapter 8 (`main6`, The Shining Thief - "Take back the Heart of the Oak. Take back our home."
// is unmistakably a curtain line) with the Moon-Owl as an Act II opener. It was rejected because
// enemies.js does not agree: the High Canopy carries no Act tag and the Hollow Deep does, and a
// table that contradicts the file it was derived from is a table nobody will trust in six weeks.
// Moving it is one integer if the story worker decides otherwise.
// ---------------------------------------------------------------------------------------------

// n            the act number, 1-based, and the numeral the card prints.
// name         the act's title, in Old Burr's voice. Player-facing: no em dashes (test/noemdash
//              audits this table by name), short enough to sit under a numeral at 390px wide.
// firstChapter the FIRST chapter that belongs to this act. The rows are in ascending order and
//              the ranges are contiguous by construction: an act runs from its own firstChapter
//              up to the next act's firstChapter minus one, and the last act runs to the end.
export const ACTS = [
  { n: 1, name: 'The Hollowing', firstChapter: 1 },
  { n: 2, name: 'Into the Depths', firstChapter: 10 },
  { n: 3, name: 'The Crooked Climb', firstChapter: 13 },
  // ACT SCALING §3.1 — THIS ROW MOVED FROM 18 TO 22, AND IT IS THE ONE INTEGER THAT SQUARES THE
  // ACT TABLE. Measured before the move, the acts were 15, 14, 8 and 5 levels wide. After it, with
  // not one chapter `lvl` touched and not one shipped zone re-banded: 15, 14, 12 and 14.
  //
  // What it folds: chapters 18-21 climb a mountain hung off the world tree's crown and chapters
  // 13-17 climb the tree. Those are one act by any reading except the accident of when they were
  // authored, and folding them makes Act III nine chapters long, the same as Act I. Act IV is then
  // free to be authored at its proper width as a new region at levels 45-60, which is chapters
  // 22-25 in server/quests.js.
  //
  // It also RESOLVES the act3 plan's own R5 rather than inheriting it. R5's risk was that the
  // altitude climax (chapter 17, the Sunthrone) precedes the level climax (chapter 21, the Aerie),
  // so Act IV read as anticlimax. Once the Aerie closes Act III, Act IV's climax is its own.
  //
  // WHY IT LANDS IN THIS COMMIT AND NOT WITH THE XP KNEE, where the plan scoped it: it cannot ship
  // before chapter 22 exists. test/titlecard.mjs:241 asserts
  // `MAIN_QUESTS.some((m) => m.chapter >= last.firstChapter)` — that the LAST act owns chapters of
  // its own. The plan read :98 (no MIDDLE act may be empty) and concluded an empty last act was
  // permitted, but :241 was added when chapters 18-21 landed and closes exactly that hole. So the
  // integer travels with the chapters, and both tests stay green unmodified.
  //
  // It costs nothing else: no act number is on the wire or in the save (see the header above), so
  // an act is presentation and moving a boundary needs no migration and no questV bump.
  { n: 4, name: 'Under the Shade', firstChapter: 22 },  // was 18
];

// Roman numerals, small and total. The card never prints a number this cannot spell (acts stop
// at 4, chapters at 21), but a `roman(0)` or a `roman(-1)` returns '' rather than throwing or
// looping forever, because the input is ultimately a field off the wire.
const NUMERALS = [
  [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
  [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
];
export function roman(n) {
  let v = Math.floor(Number(n));
  if (!Number.isFinite(v) || v < 1 || v > 3999) return '';
  let out = '';
  for (const [value, glyph] of NUMERALS) {
    while (v >= value) { out += glyph; v -= value; }
  }
  return out;
}

/**
 * Which act does this chapter belong to? Returns the ACTS row, or null for a chapter number
 * below the first act (0, a fresh character's "nothing completed yet", or anything malformed).
 *
 * Total by construction: the rows are ascending, so the LAST row whose firstChapter is at or
 * below `chapter` is the answer, and a chapter past the last boundary belongs to the last act.
 */
export function actForChapter(chapter) {
  const ch = Math.floor(Number(chapter));
  if (!Number.isFinite(ch)) return null;
  let found = null;
  for (const a of ACTS) { if (ch >= a.firstChapter) found = a; }
  return found;
}

/** The ACTS row for an act NUMBER (what `titlecard.show(2)` and `?titlecard=2` are given). */
export function actByNumber(n) {
  const v = Math.floor(Number(n));
  return ACTS.find((a) => a.n === v) || null;
}

/**
 * THE CHAPTER THE PLAYER IS ON, from the only act-relevant field the wire carries.
 *
 * `publicQuests` (server/quests.js) sends `chapter` = the last chapter COMPLETED, so a fresh
 * character reads 0 and the chapter they are actually working is one higher. The client has no
 * other signal: the `active` rows carry no chapter field, and adding one would be a server
 * change this feature deliberately does not make.
 *
 * Deliberately NOT clamped to the number of chapters that exist. Completing the last chapter
 * (12) must read 13, because 13 is what crosses into Act III - see the header.
 */
export function reachedChapter(quests) {
  const ch = Math.floor(Number(quests?.chapter));
  if (!Number.isFinite(ch) || ch < 0) return 1;
  return ch + 1;
}

// server/quests.js (the chapter spine) reads the act by this name; same lookup, one table.
export function actOfChapter(ch) {
  // Never null: a fresh character (chapter 0, or no chapter at all) is in the first act. The card's
  // own lookup above returns null for "not a number" because it must not fire on garbage off the
  // wire; the journal header just needs a name to print.
  return actForChapter(ch) || ACTS[0];
}
