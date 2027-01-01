
// Every player-facing line the window draws. One table so the no-em-dash rule can be checked
// against it (test/hollow.mjs) and so the copy reads as one voice.
export const HOLLOW_COPY = Object.freeze({
  title: 'YOUR HOLLOW',
  sub: 'Click an item to move it across. Shift-click takes just one from a stack.',
  subTouch: 'Tap an item to move it across. Hold to take just one from a stack.',
  pack: 'Your pack',
  hoard: 'Your Hollow',
  tabHoard: 'Hoard',
  tabLarder: 'Larder',
  tabCaches: 'Caches',
  empty: 'Empty your cheeks',
  unpack: 'Unpack',
  pins: 'Pins',
  pinsDone: 'Done',
  pinNote: 'What is on your hotbar, and anything pinned, stays in your pack.',
  pinHint: 'Click pack items to pin or unpin them. Pinned things stay in your pack.',
  pinHintTouch: 'Tap pack items to pin or unpin them. Pinned things stay in your pack.',
  nothingToMove: 'Nothing to tuck away.',
  larderSub: 'The same Larder you carry everywhere. Benches and vendors still reach it from anywhere.',
  cachesTitle: 'Caches come with the tree calling.',
  cachesNote: 'Once you are a tree squirrel you can bury things out in the woods, and they will be listed here.',
  backTitle: 'The back shelf',
  backNote: 'Things that rolled home from your caches. Take them whenever you like.',
  take: 'Take',
  hotbarTip: 'On your hotbar, so Empty your cheeks leaves it be',
});

// The header always names who you are talking to (plan §1.4 step 5: the old reply to a deposit
// carried no name, so Filbert's window turned into "NIBBLES: STASH" after one click). A keeper's
// name leads; a door with no keeper (the Summit Hold's) is simply "YOUR HOLLOW". When a message
// carries no name at all the caller keeps the header it opened with, which is what `prev` is for.
export function hollowHeader(msg, prev = HOLLOW_COPY.title) {
  if (!msg) return prev;
  if (msg.door) return HOLLOW_COPY.title;
  if (typeof msg.name === 'string' && msg.name) return `${msg.name.toUpperCase()}: ${HOLLOW_COPY.title}`;
  return prev;
}

// The line under the title follows the tab: how to move things on the Hoard, what the Larder tab
// is on the Larder (it is the same ledger, and nothing about it moved), what will appear on Caches.
export function hollowSubtitle(tab, touch) {
  if (tab === 'larder') return HOLLOW_COPY.larderSub;
  if (tab === 'caches') return ''; // the tab's own note says it
  return touch ? HOLLOW_COPY.subTouch : HOLLOW_COPY.sub;
}

// "Empty your cheeks" for a ground squirrel; "Unpack" once the tree calling has happened.
export const emptyLabel = (treeForm) => (treeForm ? HOLLOW_COPY.unpack : HOLLOW_COPY.empty);

export const usedSlots = (arr) => (Array.isArray(arr) ? arr.reduce((n, s) => n + (s ? 1 : 0), 0) : 0);

// ---- pins ---------------------------------------------------------------------------------
const PIN_PREFIX = 'sqw.hollowPins.';
export const pinsKey = (name) => PIN_PREFIX + String(name || '').toLowerCase();

// The pinned pack slots for this character, as a Set of indices inside the pack. Anything odd in
// storage (not JSON, not an array, a slot past the pack) is ignored rather than trusted.
export function loadPins(storage, name, packLen) {
  const out = new Set();
  try {
    const raw = storage && storage.getItem(pinsKey(name));
    const arr = raw ? JSON.parse(raw) : [];
    if (Array.isArray(arr)) {
      for (const i of arr) if (Number.isInteger(i) && i >= 0 && i < packLen) out.add(i);
    }
  } catch { /* storage refused or junk: no pins */ }
  return out;
}

export function savePins(storage, name, pins) {
  try {
    if (!storage) return false;
    const arr = [...pins].filter((i) => Number.isInteger(i) && i >= 0).sort((a, b) => a - b);
    if (arr.length) storage.setItem(pinsKey(name), JSON.stringify(arr));
    else storage.removeItem(pinsKey(name));
    return true;
  } catch { return false; } // storage refused: the pin still holds for this session
}

// The one message "Empty your cheeks" sends: every filled pack slot that is not pinned, not a
// quest parcel and not on the hotbar (`hotbar`: the slots shared/hotbar.js names, passed in so
// this module stays import-free). The server skips parcels and the hotbar again on its own, so
// this list is what makes the button honest (disabled when nothing would move), not the gate.
export function slotsToEmpty(inv, pins, hotbar = []) {
  const keep = new Set(hotbar);
  const out = [];
  (inv || []).forEach((it, i) => { if (it && it.b !== 'parcel' && !pins.has(i) && !keep.has(i)) out.push(i); });
  return out;
}

export function hollowMove(a, i, { single = false, stack = false } = {}) {
  return single && stack ? { t: 'stash', a, i, one: 1 } : { t: 'stash', a, i };
}
