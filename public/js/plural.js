// COUNT NOUNS: "1 sqwirl online", never "1 sqwirls online".
//
// THE ONE A PLAYER SEES MOST. The online pill printed "1 sqwirls online" for every session spent
// alone, which on a quiet world is the first number the HUD shows and the last one it changes. The
// count came off the wire and the noun was frozen in the markup, so the two could never agree.
//
// The same "1 ...s" rode three more strings a player reads: the journal header ("1 quests
// completed", true the moment the first quest is in the book), the leaderboard row ("1 kills"),
// and the crafting bench's shortage line ("1 more acorns"). That line carried the MIRROR of the
// bug as well, since material names are singular in shared/items.js: "3 more Silk Fiber".
//
// ONE RULE, IN ONE PLACE, rather than a ternary per call site. English takes the singular for
// exactly 1 and the plural for everything else, zero included ("0 quests completed"), so that is
// what this is. `many` is only needed for a noun that does not take a plain -s; every noun these
// call sites use today does.
//
// A LEAF: no imports, no DOM, no state. net.js and ui.js both call it, and test/countnoun.mjs
// imports it directly and runs it headless.
export function pluralNoun(n, one, many = `${one}s`) {
  return Number(n) === 1 ? one : many;
}

// The number and its noun together, for the call sites that write both: countNoun(1, 'quest') is
// "1 quest", countNoun(0, 'quest') is "0 quests".
export function countNoun(n, one, many) {
  return `${n} ${pluralNoun(n, one, many)}`;
}
