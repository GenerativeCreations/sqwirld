// P12-1 — THE IN-GAME QUEST EDITOR's store: the owner/dev-gated custom-QUEST store, built on the
// exact spine server/items-store.js established (which is itself palette.js/assets.js generalised):
// ONE store at DATA_DIR/customquests.json (volume-is-truth) → sanitize/clamp on write → atomicWrite
// + .bak → broadcastAll(`questsupdated`) → boot-load BEFORE persistence.load() → safe unknown-id
// fallback. Read items-store.js's header first; everything that is the same is the same on purpose.
//
// THREE THINGS ARE DIFFERENT, and all three live here.
//
// 1. IT IS AN OVERRIDE STORE, NOT A NEW-CONTENT STORE (the owner's amendment: "any quest in the
//    game should be editable and assigned to any npc or object"). Code-defined quests remain the
//    base; a store entry whose id matches a code quest SHADOWS it (questDef resolves store-over-
//    code), exactly as an items-store entry whose id is a built-in base shadows that base. A store
//    entry with a `cq-<n>` id is brand-new authored content. One array, two meanings, one
//    resolution rule — the items precedent, verbatim.
//
// 2. THE ID ALLOCATOR IS MONOTONIC, DELIBERATELY DIVERGING FROM items-store.js's allocId, WHICH
//    FILLS GAPS. `char.quests.done` holds completed quest ids FOREVER, and acceptQuest refuses a
//    non-repeatable id already in `done`. So recycling `cq-3` after deleting it would mint a quest
//    that is permanently un-takeable by every veteran and takeable by every newcomer — a silent,
//    un-debuggable content bug with no error anywhere. Retired numbers are therefore TOMBSTONED in
//    the store file and never reissued. (Safe for items because an item id is not a completion
//    record; unsafe here for exactly that reason.)
//
// 3. THREE HARD INVARIANTS ARE MACHINE-ENFORCED, and the editor REFUSES an edit that would break
//    one rather than clamping it into something that silently means something else:
//      (i)   A CHAPTER QUEST KEEPS ITS SPINE POSITION AND ITS GIVER. `chapter` MUST equal
//            (MAIN_QUESTS index + 1) — acceptQuest gates on `chapter === char.chapter + 1`,
//            turnInQuest sets `char.chapter = def.chapter`, and persistence.migrateChar's questV:1
//            block is the scar tissue from the last time that numbering moved. Content
//            (name/text/lvl/goal/rewards) is fully editable; `chapter` is forced from the base and
//            GIVER REASSIGNMENT IS REFUSED. ACT III FOLD sharpened what that second half means: a
//            chapter's giver is no longer always Old Burr (13-17 are Old Mast's), so the rule is
//            not "there is no giver" but "the giver is FORCED FROM THE BASE, absent or not". Every
//            spine rung — the offer, the marker and the turn-in proximity check — reads
//            `def.giver || 'oldburr'`, so a reassigned chapter would be accept-able at one NPC and
//            turn-in-able at none.
//      (ii)  THE ONBOARDING LANE'S BUDGETS HOLD. test/questschool.mjs pins drill text at ≤25 words
//            and the five mandatory-path texts at ≤128 words total ("a fence, not a target: this
//            number may only ever go down"). An override on those quests is refused above budget,
//            with the two numbers in the message. Drill machinery (`drill`, `relay`, `sig`,
//            `pointer`, `textRelay`) is carried from the base and not authorable, so the marker
//            priority the drill lane depends on cannot be edited out from under it.
//      (iii) AN OVERRIDE IS ALWAYS REVERTIBLE. Deleting an override restores the code base def for
//            everyone (no tombstone — the id belongs to code). Deleting an AUTHORED quest is
//            refused while any character still holds it (the items-store referencedBy shape) and
//            otherwise tombstones the number.
//
// PROTO-FREE, on the items-store argument plus the greeter precedent. Inbound `{t:'quests',
// action, …}` is a NEW client→server type an old server has no case for, and the owner is its only
// sender. Outbound `{t:'questsedit'}` / `{t:'questsupdated'}` are new server→client types, and
// public/js/net.js's dispatch has NO `default:` case, so a stale client ignores them. Player-facing
// quest content still rides the UNCHANGED `{t:'quests'}` journal sync and `{t:'dialog'}` — both
// already carry name/text/goal/lvl/giver — so nothing on the wire changes shape. PROTO stays put.
//
// CYCLE NOTE (the depths.js↔zones.js precedent, stated here because it is load-bearing): this
// module forms import cycles with server/quests.js and server/zones.js. EVERY access across those
// edges is at CALL time — never at module-evaluation time — which is what keeps them benign. The
// reward-band curve is derived from MAIN_QUESTS and is therefore built LAZILY on first use for
// exactly that reason; do not hoist it to a top-level const. The one edge that could NOT be made
// benign was game.js's EDITOR_ENABLED (game.js runs `setQuestHooks(...)` at module scope, which
// blew up on quests.js's `let hooks` still in its TDZ), so that constant now lives in its own
// module — see server/editorgate.js.
import { S, send, broadcastAll } from './state.js';
import { loadCustomQuests, saveCustomQuests, allCharacters } from './persistence.js';
import { checkName, checkChat } from './namefilter.js';
import { ENEMY_TYPES } from './enemies.js';
import { BASES, TOP_TIER } from '../shared/items.js';
import { ZONE_DEFS } from '../shared/dungeon.js';
import { NPC_DEFS } from './npcs.js';
import { POPULATIONS, refreshQuestGivers } from './zones.js';
import { NODE_TYPES, RECIPES } from './professions.js';
import { EDITOR_ENABLED } from './editorgate.js'; // NOT from game.js — see editorgate.js's header
import {
  MAIN_QUESTS, TUTORIAL_QUESTS, ELDERWOOD_QUESTS, MASTERY_QUESTS, DRILL_QUESTS, SEEK_ELDER, TREE_QUESTS,
} from './quests.js';

export const MAX_CUSTOM_QUESTS = 64; // the store + wire cap, matching every sibling store
const NAME_MAX = 48;
const TEXT_MAX = 600;
// P2 — DIALOG BEATS. A quest offer may be written as up to four PAGES of prose the player clicks
// through before the Accept button (plan P3). Four is the cap because the beat runner is a
// Next/Accept pager, not a cutscene engine: past four pages an author is writing a script, and the
// thing they actually want is several quests. Each page is a full TEXT_MAX so a beat is never the
// thinner surface. `text` is ALWAYS set to beats[0] — see sanitizeQuestDef — so every reader that
// predates beats (the journal, a stale client, publicQuests) shows page one and works.
const BEATS_MAX = 4;
// P2 — PREREQUISITES. Four is likewise a shape, not a budget: `requires` is a GATE, and a gate that
// names five things is a chain that should have been authored with `order`.
const REQUIRES_MAX = 4;
const GOAL_KINDS = ['talk', 'kill', 'gather', 'deliver', 'deliverzone']; // 'drill' is code-only (§ii)
// The onboarding budgets test/questschool.mjs pins. Named here so the refusal message can cite them.
const DRILL_TEXT_WORDS = 25;
// The five texts questschool.mjs sums to ≤128. An override may only ever SHORTEN one of them, which
// is strictly stronger than the sum and needs no cross-quest bookkeeping.
const MANDATORY_PATH = ['tutGreet', 'tutHunt', 'tutForage', 'tutReturn', 'meadow1'];

// The live, sanitized store. Entries are either an OVERRIDE (id === a code quest id) or an AUTHORED
// quest (id === `cq-<n>`). Loaded once at boot; the single source of truth (clients never mutate
// optimistically — every edit round-trips through handleQuestEdit).
let store = [];
let tombstones = []; // retired `cq-<n>` NUMBERS, never reissued (see header §2)
let byId = new Map(); // id -> entry, rebuilt on every store mutation (questDef is a hot path)

const clampInt = (v, lo, hi) => { const n = Math.floor(Number(v)); return !Number.isFinite(n) ? lo : n < lo ? lo : n > hi ? hi : n; };
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;

// SEC-XSS layer 1 of 3 (npcs.js cleanText, verbatim rationale): namefilter's normalize() keeps a-z
// only, so `<img src=x onerror=…>` reads clean to the moderation gate. Strip the three characters
// that can open a tag or break out of an attribute; apostrophes and ampersands stay, because
// "Rowan's Acorn" and "Nuts & Bolts" have to remain writable.
const stripMarkup = (s) => s.replace(/[<>"]/g, '');

// Trim → drop control chars → strip markup → collapse whitespace → cap → moderation gate.
// Returns null (not a fallback) when the result is empty or trips the filter, so the CALLER decides
// whether that is a refusal (a name) or a carry-forward (a text edit that was left blank).
// Deliberately single-paragraph, matching every quest in the game today (plan §6's fallback).
function cleanText(s, max) {
  if (typeof s !== 'string') return null;
  let out = '';
  for (const ch of s) { const cc = ch.codePointAt(0); out += (cc < 0x20 || cc === 0x7f) ? ' ' : ch; }
  const t = stripMarkup(out).replace(/\s+/g, ' ').trim().slice(0, max);
  if (!t) return null;
  return checkChat(t).ok ? t : null;
}

// ---------------------------------------------------------------------------
// The code catalogue (CALL-TIME only — see the cycle note in the header)
// ---------------------------------------------------------------------------

// Every code-defined quest that can be OVERRIDDEN, with the class that decides which fields are
// authorable. Board side-jobs are deliberately absent: their ids are minted fresh every boot
// (`side<nid()>`, quests.js refillBoard), so there is no stable id to hang an override on.
function codeCatalogue() {
  const out = new Map();
  for (const q of MAIN_QUESTS) out.set(q.id, { def: q, cls: 'chapter' });
  out.set(SEEK_ELDER.id, { def: SEEK_ELDER, cls: 'flat' });
  for (const q of TUTORIAL_QUESTS) out.set(q.id, { def: q, cls: 'nook' });
  // ACT III FOLD — THE ELDERWOOD LOOP IS GONE, and its removal is a fix rather than tidying. This
  // Map is keyed by id and these lines OVERWRITE, so once ELDERWOOD_QUESTS became a derived view of
  // MAIN_QUESTS, a `cls: 'chain'` pass over it would have re-labelled chapters 13-17 as chain
  // beats one line after the chapter pass labelled them correctly. Nothing security-critical rides
  // on `cls` (validateQuestDef and sanitizeQuestDef both read `base.chapter`, which is still
  // right), but the EDITOR does: the lock hint it shows and its Lv-band advice both key on
  // `cls === 'chapter'`, so the Warden's chapters would have been described to the author as
  // freely reassignable chain beats and then refused by the server when they tried it.
  for (const q of MASTERY_QUESTS) out.set(q.id, { def: q, cls: 'chain' });
  // THE TREE CALLING: Old Burr's three beats are a giver chain like the Guildmaster's. Left out of
  // this Map, they read as authored content and clampQuestRewards re-banded them at level 1, which
  // paid 120 XP a beat instead of the 300/300/600 they are written with (test/treecalling.mjs).
  for (const q of TREE_QUESTS) out.set(q.id, { def: q, cls: 'chain' });
  for (const q of Object.values(DRILL_QUESTS).flat()) out.set(q.id, { def: q, cls: 'drill' });
  return out;
}
export function codeQuestEntry(id) { return codeCatalogue().get(String(id)); }
export const isCodeQuestId = (id) => codeCatalogue().has(String(id));

// The reward band, DERIVED from the shipped reward curve rather than invented — the discipline
// shared/items.js customStatCaps uses. Rows are (level → chapter-class reward) from MAIN_QUESTS,
// ELDERWOOD_QUESTS and MASTERY_QUESTS, folded into a MONOTONE ENVELOPE (the raw curve dips —
// main1 at L6 pays less than meadow2 at L4 — and a cap that dips would refuse a perfectly ordinary
// reward), then interpolated and multiplied by 1.5. Flat above the top authored level: content
// stops at L40 and extrapolating a cap into empty space is how a faucet gets built by accident.
//
// ACT III FOLD: ELDERWOOD_QUESTS is now a derived view of MAIN_QUESTS, so those five rows are read
// TWICE here. Left as it is on purpose, and it is safe by construction rather than by luck: the
// fold is a monotone envelope over max(), so a duplicated row cannot move the curve by a single
// point. Keeping the spread verbatim also keeps this line honest about its intent, which is "every
// chapter-class reward the game ships", and it will keep meaning that if a future wave gives the
// Warden a chain of his own again.
let curveMemo = null;
function rewardCurve() {
  if (curveMemo) return curveMemo;
  const rows = [...MAIN_QUESTS, ...ELDERWOOD_QUESTS, ...MASTERY_QUESTS]
    .filter((q) => q.lvl && q.rewards)
    .map((q) => ({ lvl: q.lvl, xp: q.rewards.xp || 0, ac: q.rewards.acorns || 0 }))
    .sort((a, b) => a.lvl - b.lvl);
  let xp = 0; let ac = 0;
  curveMemo = rows.map((r) => { xp = Math.max(xp, r.xp); ac = Math.max(ac, r.ac); return { lvl: r.lvl, xp, ac }; });
  return curveMemo;
}
function bandAt(lvl) {
  const c = rewardCurve();
  const l = clampInt(lvl, 1, 99);
  if (l <= c[0].lvl) return { xp: Math.round(c[0].xp * 1.5), acorns: Math.round(c[0].ac * 1.5) };
  for (let i = 1; i < c.length; i++) {
    if (l > c[i].lvl) continue;
    const a = c[i - 1]; const b = c[i];
    const f = (l - a.lvl) / (b.lvl - a.lvl);
    return { xp: Math.round((a.xp + (b.xp - a.xp) * f) * 1.5), acorns: Math.round((a.ac + (b.ac - a.ac) * f) * 1.5) };
  }
  const top = c[c.length - 1];
  return { xp: Math.round(top.xp * 1.5), acorns: Math.round(top.ac * 1.5) };
}
export { bandAt as rewardBandAt };

// The drill band, from test/questschool.mjs's own assertion ("a drill is a lesson, not a loot
// source": xp ≤ 40, acorns ≤ 15, and no item/gearTier/unlock at all).
const DRILL_BAND = { xp: 40, acorns: 15 };

// ---------------------------------------------------------------------------
// The world catalogue the validator (and the editor's live warnings) read
// ---------------------------------------------------------------------------

// Every enemy type that ACTUALLY SPAWNS somewhere: declared in a zone's population mix/packs, named
// as a zone boss, or standing in a live zone right now (which is what picks up authored `pois.spawns`
// anchors without re-parsing a single level file). A kill quest for anything else can never be
// completed and is refused at author time.
export function spawnableTypes() {
  const out = new Set();
  for (const pop of Object.values(POPULATIONS)) {
    for (const m of pop.mix || []) out.add(m.type || m);
    for (const pk of pop.packs || []) out.add(pk.type || pk);
    if (pop.boss) out.add(pop.boss);
  }
  for (const z of Object.values(ZONE_DEFS)) if (z.boss) out.add(z.boss);
  for (const zone of S.zones.values()) for (const e of zone.enemies || []) out.add(e.type);
  return new Set([...out].filter((t) => ENEMY_TYPES[t] && !ENEMY_TYPES[t].training));
}

// Every base a player can actually come by: a forage node's yield, an enemy drop, shop stock, or a
// craft output. A gather quest for anything else is soft-locked forever with no error anywhere.
export function obtainableBases() {
  const out = new Set();
  for (const n of Object.values(NODE_TYPES)) for (const g of n.gives || []) out.add(g.b);
  for (const e of Object.values(ENEMY_TYPES)) for (const d of e.drops || []) if (d.base) out.add(d.base);
  for (const npc of Object.values(NPC_DEFS)) for (const s of npc.stock || []) out.add(s.b);
  for (const list of Object.values(RECIPES)) for (const r of list || []) if (r.out?.b) out.add(r.out.b);
  for (const zone of S.zones.values()) for (const l of zone.loot || []) if (l.item?.b) out.add(l.item.b);
  return new Set([...out].filter((b) => BASES[b]));
}

// Every NPC standing in a live zone, with the def kind the interact dispatch will see. Stations
// (the noticeboard and friends) come through as their own kind. `custom` marks an author-placed NPC.
export function placedNpcs() {
  const out = new Map();
  for (const zone of S.zones.values()) {
    for (const n of zone.npcs || []) {
      if (out.has(n.key)) continue;
      out.set(n.key, { key: n.key, name: n.def?.name || n.key, kind: n.def?.kind || 'townsfolk', zone: zone.id, custom: !!n.def?.custom });
    }
  }
  return out;
}

// Can a quest be HUNG on this NPC? Any NPC whose interact opens (or can be escalated to open) a
// window with room for an offer: a code quest-giver, any townsfolk — code or author-placed — which
// zones.js escalates to kind:'quest' when and only when this store names it (the cross-store
// escalation, plan §5.2), and, as of P2, SHOPKEEPERS AND BANKERS.
//
// P2 — THE DEFERRED WIRE CHANGE, now taken. P1 refused shops and banks because `{t:'shop'}` and
// `{t:'bank'}` carried no `offer` field and no client renderer for one, and growing them is a PROTO
// bump. That bump is spent (PROTO 26 (A), where the argument is written out in full): both messages
// now carry the same optional `offer`/`turnins` pair `{t:'dialog'}` has always carried, and
// game.js computes all three from ONE helper so the three windows cannot drift.
//
// Nothing was relaxed to get here. A shop is still a shop — npcs.js still forces kind:'townsfolk'
// on every authored NPC and zones.js still escalates only a townsfolk — and a shopkeeper offering a
// quest gains no capability it did not have: the quest came from this store, through this
// sanitizer, clamped at write, at load and at award.
//
// THE MERC CAPTAIN IS STILL REFUSED, and now for a reason that is a design call rather than a wire
// shape: `sendMercDialog` is a hiring TRANSACTION panel (tiers, costs, a party-size gate) built
// around a single decision, and layering an unrelated quest offer into it makes both harder to
// read. Deliveries already reach them and are unaffected. Stations (the noticeboard, benches, the
// bell) are likewise out: the board IS the giverless surface, and the rest have no dialog at all.
const GIVER_KINDS = new Set(['quest', 'townsfolk', 'shop', 'bank']);

// Which windows can COMPLETE a `talk` goal: the ones that reach completeTalkQuest in game.js.
// Same set as GIVER_KINDS by construction — a window that can hand a quest over can also be the
// answer to "go and speak to them".
const TALK_KINDS = GIVER_KINDS;

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

export function getCustomQuests() { return store; }
export function getTombstones() { return tombstones; }

// The resolved def for an id, or undefined — an OVERRIDE of a code quest or an AUTHORED quest. Read
// by quests.js questDef BEFORE any code lookup, which is the whole override-over-base rule. Returns
// disabled entries too: `disabled` stops a quest being OFFERED, it never orphans a holder.
export function customQuestDef(id) { return byId.get(String(id)); }

function reindex() { byId = new Map(store.map((e) => [e.id, e])); }

// MONOTONIC (header §2): max(live cq numbers ∪ tombstones) + 1. Never fills a gap.
function allocId() {
  let n = 0;
  for (const e of store) { const m = /^cq-(\d+)$/.exec(e.id); if (m) n = Math.max(n, Number(m[1])); }
  for (const t of tombstones) n = Math.max(n, Number(t) || 0);
  return `cq-${n + 1}`;
}

// ---------------------------------------------------------------------------
// The sanitizer — the trust boundary. It CLAMPS silently where a value has a safe nearest
// neighbour, and the HANDLER refuses where a value means something the game cannot honour.
// ---------------------------------------------------------------------------

function sanitizeGoal(raw, base) {
  // A code quest's goal KIND is editable, but a DRILL's is not: drillWanted/drillProgress match on
  // `goal.sig` read from the CODE list, so an edited drill goal would silently stop scoring.
  if (base?.goal?.kind === 'drill') return { ...base.goal };
  const r = raw && typeof raw === 'object' ? raw : {};
  const kind = GOAL_KINDS.includes(r.kind) ? r.kind : (base?.goal?.kind || base?.kind || 'kill');
  if (kind === 'kill') return { kind, type: String(r.type ?? base?.goal?.type ?? ''), n: clampInt(r.n ?? base?.goal?.n ?? 1, 1, 99) };
  if (kind === 'gather') return { kind, base: String(r.base ?? base?.goal?.base ?? ''), n: clampInt(r.n ?? base?.goal?.n ?? 1, 1, 99) };
  if (kind === 'deliverzone') return { kind, zone: String(r.zone ?? base?.goal?.zone ?? ''), n: 1 };
  if (kind === 'deliver') return { kind, npc: String(r.npc ?? base?.goal?.npc ?? '') };
  return { kind: 'talk', npc: String(r.npc ?? base?.goal?.npc ?? '') };
}

function sanitizeRewards(raw, lvl, { base, drill } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const cap = drill ? DRILL_BAND : bandAt(lvl);
  const out = {};
  const xp = clampInt(r.xp ?? 0, 0, cap.xp); if (xp) out.xp = xp;
  const acorns = clampInt(r.acorns ?? 0, 0, cap.acorns); if (acorns) out.acorns = acorns;
  if (!drill) {
    if (r.item && typeof r.item === 'object' && BASES[r.item.b]) {
      const item = { b: r.item.b };
      const rar = clampInt(r.item.r ?? 0, 0, 4); if (rar) item.r = rar;
      const q = clampInt(r.item.q ?? 1, 1, Math.max(1, BASES[r.item.b].stack ?? 1)); if (q > 1) item.q = q;
      out.item = item;
    }
    const gt = clampInt(r.gearTier ?? 0, 0, TOP_TIER); if (gt) out.gearTier = gt; // 0 = no gear; ceiling tracks the live top rung
  }
  if (base?.rewards?.unlock) out.unlock = base.rewards.unlock; // carried, never authored
  if (base?.rewards?.prof) out.prof = base.rewards.prof;       // carried, never authored
  return out;
}

// Clean + BOUND one def into a canonical store entry (WITHOUT the id). `base` is the code def when
// this is an override. Fields the mechanism owns are carried from the base verbatim: `chapter`
// (§i), and every drill/onboarding key (`drill`, `relay`, `sig` via goal, `pointer`, `pointerAt`,
// `textRelay`, `textTouch`) — see §ii.
function sanitizeQuestDef(rawDef, id, { base, prev } = {}) {
  const raw = rawDef && typeof rawDef === 'object' ? rawDef : {};
  const drill = !!base?.drill;
  const name = cleanText(raw.name, NAME_MAX) || base?.name || prev?.name || `Quest ${id}`;
  // P2 — BEATS, resolved BEFORE `text`, because page one IS the text. A submitted `beats` array is
  // authoritative (an empty one means "back to a single page"); an edit that mentions neither beats
  // nor text carries the previous pages forward. A drill never has beats: its whole content is one
  // ≤25-word line, and a pager over a single sentence is worse than no pager.
  let beats = null;
  if (Array.isArray(raw.beats)) beats = raw.beats.map((b) => cleanText(b, TEXT_MAX)).filter(Boolean).slice(0, BEATS_MAX);
  else if (typeof raw.text !== 'string' && Array.isArray(prev?.beats)) beats = prev.beats.slice(0, BEATS_MAX);
  if (drill || !beats?.length) beats = null;
  const text = (beats && beats[0]) || cleanText(raw.text, TEXT_MAX) || base?.text || prev?.text || '';
  const lvl = clampInt(raw.lvl ?? base?.lvl ?? prev?.lvl ?? 1, 1, 99);
  const def = { id, v: clampInt(prev?.v ?? 0, 0, 1e9) + 1, name, text, lvl };
  // Stored only when it is actually a pager. One "page" is a plain quest, and carrying a
  // single-element array would put a Next button in front of every offer in the game.
  if (beats && beats.length > 1) def.beats = beats;
  def.goal = sanitizeGoal(raw.goal, base);
  def.rewards = sanitizeRewards(raw.rewards, lvl, { base, drill });

  // GIVER. Absent => a noticeboard job. A chapter or a drill keeps the base's routing (§i/§ii);
  // everything else may be hung on any NPC the handler's validator accepts.
  if (base?.chapter) {
    def.chapter = base.chapter; // FORCED — the spine position is not authorable
    // FORCED from the base too, and after the ACT III FOLD that is doing real work rather than
    // being a no-op: a chapter may now legitimately CARRY a giver (13-17 are Old Mast's). Written
    // as "carry the base's, whatever it is" so an author's submitted `giver` can never survive
    // here, whether the base has one or not. validateQuestDef refuses the attempt out loud.
    if (base.giver) def.giver = base.giver;
  } else if (drill) {
    def.drill = true;
    if (base.giver) def.giver = base.giver;
    if (base.relay) def.relay = base.relay;
  } else {
    const g = typeof raw.giver === 'string' ? raw.giver.trim().slice(0, 48) : '';
    if (g && g !== 'board') def.giver = g;
  }
  // Carried-from-base onboarding copy the mechanism reads directly (never authorable in v1).
  for (const k of ['textTouch', 'textRelay', 'textRelayTouch', 'pointer', 'pointerAt']) if (base?.[k] !== undefined) def[k] = base[k];

  // P2 — PREREQUISITES. Never on a chapter (the spine's ordering IS `chapter === char.chapter + 1`,
  // a stricter gate than any prerequisite, and a second one could only strand the story) and never
  // on a drill (the drill lane's own walker already refuses to name a drill before the giver's
  // mandatory content is done). Everywhere else: a deduped, capped list of quest ids the handler
  // then proves resolvable and acyclic.
  if (!base?.chapter && !drill) {
    const rq = Array.isArray(raw.requires) ? raw.requires
      : (raw.requires === undefined ? (prev?.requires || []) : []);
    const list = [...new Set(rq.filter((x) => typeof x === 'string').map((x) => x.trim().slice(0, 64)).filter(Boolean))].slice(0, REQUIRES_MAX);
    if (list.length) def.requires = list;
  }

  if (base) {
    // An override of a code quest is never "disabled" (the spine has to stay offerable) and never
    // changes its repeatability (board-job semantics are keyed off it in three places).
    if (base.repeatable) def.repeatable = true;
  } else {
    if (raw.repeatable) def.repeatable = true;
    if (raw.disabled) def.disabled = true;
    def.order = clampInt(raw.order ?? prev?.order ?? 0, 0, 999);
  }
  return def;
}

// Re-sanitize an entire on-disk store. Drops malformed / duplicate ids, re-clamps every def, caps
// the store. An entry naming a code quest is re-seeded from that code def so a base that has since
// been retuned still pins the fields the mechanism owns.
function sanitizeStore(raw, rawTombs) {
  const clean = [];
  const seen = new Set();
  for (const e of Array.isArray(raw) ? raw : []) {
    if (!e || typeof e.id !== 'string' || !e.id || seen.has(e.id)) continue;
    if (!/^cq-\d+$/.test(e.id) && !isCodeQuestId(e.id)) continue; // neither an authored id nor a live code id
    seen.add(e.id);
    const base = codeQuestEntry(e.id)?.def;
    clean.push(sanitizeQuestDef(e, e.id, { base, prev: { ...e, v: (Number(e.v) || 1) - 1 } }));
    if (clean.length >= MAX_CUSTOM_QUESTS) break;
  }
  const tombs = [...new Set((Array.isArray(rawTombs) ? rawTombs : []).map((t) => clampInt(t, 0, 1e9)).filter(Boolean))].sort((a, b) => a - b).slice(0, 4096);
  return { clean, tombs };
}

// Load + sanitize the on-disk store. Called once from index.js at boot — CRITICALLY BEFORE
// persistence.load(), the HZ-Persist order items-store.js established, for the same class of
// reason: a character record can carry an active custom quest id, and whatever sanitizer runs over
// `char.quests` needs the store present to resolve it (an unresolvable active entry is an invisible
// journal slot). Ordering this line after load() is a silent data bug, not a crash.
export function loadQuests() {
  const raw = loadCustomQuests();
  const { clean, tombs } = sanitizeStore(raw.quests, raw.tombstones);
  store = clean; tombstones = tombs; reindex();
  const n = store.length;
  if (n) console.log(`   Loaded ${n} custom quest${n === 1 ? '' : 's'}`);
}

function persistAndBroadcast() {
  reindex();
  saveCustomQuests(store, tombstones);
  // Re-run the townsfolk→quest-giver escalation over the live world, so "hang a quest on Rowan,
  // press ~, walk over and take it" works without a restart. zones.js owns the de-escalation too.
  refreshQuestGivers();
  broadcastAll({ t: 'questsupdated', quests: store });
}

// Is this quest currently in some character's journal (live or offline)? The items-store
// referencedBy twin. Returns the holder count — the editor shows it as a live "held by N" badge,
// which is genuinely useful authoring feedback and is also the delete refusal's evidence.
export function heldBy(id) {
  let n = 0;
  for (const c of allCharacters()) {
    if (c?.quests?.active && Object.prototype.hasOwnProperty.call(c.quests.active, id)) n++;
  }
  return n;
}

// ---------------------------------------------------------------------------
// The offer surfaces quests.js reads
// ---------------------------------------------------------------------------

const offerable = (e) => !e.disabled;

// Authored quests hung on this giver, in `order` then id order. Merged into the giver's chain by
// quests.js getGiverChains — code beats first, so an authored quest can never insert itself into
// the middle of Burrnip's tutorial line.
export function authoredChainFor(giverKey) {
  return store
    .filter((e) => !isCodeQuestId(e.id) && e.giver === giverKey && offerable(e))
    .sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id));
}

// Every NPC key authored quests are hung on. The authored half of quests.js's derived chain map.
export function authoredGiverKeys() {
  const keys = new Set();
  for (const e of store) if (!isCodeQuestId(e.id) && e.giver && offerable(e)) keys.add(e.giver);
  return keys;
}

// Authored noticeboard jobs — an authored quest with no giver. Always posted (alongside the three
// rotating SIDE_TEMPLATES jobs), because an authored job the owner cannot reliably find on the
// board is an authoring tool that does not work.
export function authoredBoardQuests() {
  return store.filter((e) => !isCodeQuestId(e.id) && !e.giver && offerable(e))
    .sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id));
}

// Overrides that MOVE a code quest between givers, as a {questId -> giverKey|null} map. quests.js
// uses it to subtract a reassigned beat from its old chain and add it to its new one.
export function giverOverrides() {
  const out = new Map();
  for (const e of store) {
    if (!isCodeQuestId(e.id)) continue;
    const base = codeQuestEntry(e.id).def;
    if ((e.giver || null) !== (base.giver || null)) out.set(e.id, e.giver || null);
  }
  return out;
}

// P2 — THE PREREQUISITE GRAPH. Edges are `requires`, which only a store entry can carry (a code
// quest has none unless an override gave it one), so the graph is exactly the store plus whatever
// def is being saved right now — `pending` substitutes for its own id so a cycle is caught BEFORE
// anything is written, which is the whole point of refusing rather than clamping.
function requiresGraph(pending) {
  const g = new Map();
  for (const e of store) if (e.requires?.length) g.set(e.id, e.requires);
  if (pending) { if (pending.requires?.length) g.set(pending.id, pending.requires); else g.delete(pending.id); }
  return g;
}

// The first cycle reachable from `startId`, as the id path that closes it, or null. Depth-first
// with an on-stack set: the store caps at 64 entries with ≤4 edges each, so recursion depth is
// bounded by the store cap. It is written as a real cycle FIND rather than a depth counter because
// the refusal has to be able to NAME the loop — "A requires B requires A" is actionable, "too
// deep" is not.
function findRequiresCycle(startId, pending) {
  const g = requiresGraph(pending);
  const onStack = new Set();
  const done = new Set();
  const path = [];
  const walk = (id) => {
    if (onStack.has(id)) { path.push(id); return true; }
    if (done.has(id)) return false;
    onStack.add(id); path.push(id);
    for (const next of g.get(id) || []) if (walk(next)) return true;
    onStack.delete(id); done.add(id); path.pop();
    return false;
  };
  return walk(String(startId)) ? path.slice(path.indexOf(path[path.length - 1])) : null;
}

// Does this id name a quest that exists at all — code, override or authored? The prerequisite
// resolver, and deliberately NOT `questDef` (that lives in quests.js and would deepen the cycle).
function questExists(id, pending) {
  return !!(pending && pending.id === id) || isCodeQuestId(id) || store.some((e) => e.id === id);
}
// Store first, then code — the same override-over-base order questDef resolves in, so a refusal
// names the quest by the title the author actually gave it.
const nameOfQuest = (id) => store.find((e) => e.id === id)?.name || codeQuestEntry(id)?.def?.name || id;
export function questTitleOf(id) { return nameOfQuest(String(id)); }

// THE CROSS-STORE ESCALATION PREDICATE (plan §5.2, generalised). zones.js asks this at NPC spawn:
// does the owner-gated, sanitized quest store name this NPC as a giver? It is a REFERENCE CHECK,
// never a capability read from a level draft — a hostile draft claiming `questGiver:'guildmaster'`
// resolves against THIS store or resolves to nothing, and an unresolvable reference leaves the NPC
// a mute townsfolk. Code chains are unaffected either way.
export function questStoreHasGiver(key) {
  if (!key) return false;
  const k = String(key);
  if (store.some((e) => e.giver === k && offerable(e))) return true;
  // …and an override that MOVED a code quest onto this NPC counts too.
  for (const [, g] of giverOverrides()) if (g === k) return true;
  return false;
}

// AWARD-TIME reward clamp — the third of the three clamps (write / load / award) the chest-tier NaN
// bug taught us to have, applied to the def as it is about to be paid out.
//
// MERGE DEPENDENCY: branch fix/quest-data-hardening is extracting a `grantRewards(p, def)`
// choke-point that both reward paths (turnInQuest, completeTalkQuest) will call. This function is
// the minimal inline stand-in so the quest editor is not shipping an unclamped authored reward
// while that lands; when grantRewards arrives, fold this call INTO it and delete the two call
// sites in quests.js. Deliberately shaped as "def in, rewards out" so that fold is mechanical.
export function clampQuestRewards(def) {
  const r = (def && (def.rewards || def)) || {};
  // A CODE quest's rewards are CI-vetted content and pass through untouched. Everything else —
  // a store entry, an override, and crucially an `st.def` SNAPSHOT of an authored quest that has
  // since been deleted from the store — is re-clamped here. Keying on "is this a code id" rather
  // than "is this currently in the store" is deliberate: the orphaned snapshot is exactly the
  // record a hand-edited save could poison, and it is the one case a store lookup would miss.
  if (!def || !def.id || isCodeQuestId(def.id)) return r;
  return sanitizeRewards(r, def.lvl ?? 1, { base: { rewards: r }, drill: !!def.drill });
}

// ---------------------------------------------------------------------------
// Validation — SHARED by the server handler and (over the wire, as a catalogue) by the editor's
// live warnings, so the two can never drift. The handler is the enforcement; the editor is advice.
// The reachability precedent is leveledit.js's checkZoneReachable: the same idea applied to content
// instead of to geometry.
// ---------------------------------------------------------------------------

// `raw` is the def AS SUBMITTED, before the sanitizer forced the fields the mechanism owns. It is
// passed in so a refusal can name what the author ASKED FOR rather than what the clamp left behind:
// the sanitizer pins a chapter's giver back to the base, so comparing the sanitized def against the
// base would silently succeed and the author would never learn why their reassignment vanished.
export function validateQuestDef(def, { id, base, raw } = {}) {
  const warn = [];
  const bad = (reason) => ({ ok: false, reason, warnings: warn });
  // undefined = the author did not mention the giver at all (an unchanged edit); null = they asked
  // for the noticeboard; a string = they asked for that NPC. Only a stated intent can be refused.
  const asked = (raw && typeof raw === 'object' && raw.giver !== undefined)
    ? ((typeof raw.giver === 'string' && raw.giver && raw.giver !== 'board') ? raw.giver : null)
    : undefined;

  if (!def.name) return bad('Give the quest a name.');
  const nc = checkName(def.name);
  if (!nc.ok) return bad(nc.reason || 'Please pick a friendlier quest name.');
  if (!def.text) return bad('Write the quest some flavor text — it is what the giver says.');

  // §ii — the onboarding budgets, cited with both numbers so the refusal is actionable. Counted
  // over ALL the prose, not just page one: beats would otherwise be a hole straight through the
  // word budgets (write 25 words, then four more pages of them).
  const prose = (def.beats?.length ? def.beats : [def.text]).join(' ');
  if (base?.drill) {
    const w = words(prose);
    if (w > DRILL_TEXT_WORDS) return bad(`Command-school drills are held to ${DRILL_TEXT_WORDS} words — this is ${w}. (test/questschool.mjs pins the budget.)`);
  }
  if (base && MANDATORY_PATH.includes(id)) {
    const w = words(prose); const bw = words(base.text);
    if (w > bw) return bad(`"${base.name}" is on the mandatory onboarding path: its text may only get shorter (${bw} words today, this is ${w}). The 128-word budget is a fence, not a target.`);
  }

  // §i — the chapter spine.
  if (base?.chapter) {
    if (def.chapter !== base.chapter) return bad('A chapter\'s position in the story is not editable — `chapter` must equal its MAIN_QUESTS index + 1.');
    if (asked !== undefined && asked !== (base.giver || null)) {
      // ACT III FOLD — the refusal names the chapter's OWN giver. It is no longer true that every
      // chapter is Old Burr's (13-17 are Old Mast's), but it is still true that a chapter's giver
      // is code and not content: the offer rung, the marker rung and the turn-in proximity check
      // all read `def.giver || 'oldburr'` FROM THE BASE, so a reassigned chapter would be
      // accept-able at one NPC and turn-in-able at none.
      return bad(`"${base.name}" is chapter ${base.chapter} of the main story, and its giver (${base.giver || 'oldburr'}) is wired in code. Reassigning it would leave the chapter accept-able and never turn-in-able. Edit its text, goal and rewards freely.`);
    }
  }
  if (base?.drill && asked !== undefined && asked !== (base.giver || null)) {
    return bad(`"${base.name}" is a command-school drill. Its giver and relay are wired to the drill lane's marker priority, so they are not reassignable — its text, level and rewards are.`);
  }

  const goal = def.goal || {};
  if (!GOAL_KINDS.includes(goal.kind) && goal.kind !== 'drill') return bad('Unknown quest type.');

  const npcs = placedNpcs();
  if (goal.kind === 'kill') {
    if (!ENEMY_TYPES[goal.type]) return bad('No such enemy.');
    if (!spawnableTypes().has(goal.type)) return bad(`Nothing spawns ${ENEMY_TYPES[goal.type].name} — this quest could never be completed.`);
    if (ENEMY_TYPES[goal.type].boss && goal.n > 1) warn.push(`${ENEMY_TYPES[goal.type].name} is a boss and respawns slowly — ${goal.n} kills is a long grind.`);
  } else if (goal.kind === 'gather') {
    if (!BASES[goal.base]) return bad('No such item.');
    if (!obtainableBases().has(goal.base)) return bad(`Nothing drops, grows or sells ${BASES[goal.base].name} — this quest could never be completed.`);
  } else if (goal.kind === 'deliver') {
    const t = npcs.get(goal.npc);
    if (!t) return bad('That delivery target isn\'t placed on any map.');
    if (!['shop', 'bank', 'quest'].includes(t.kind)) return bad('Deliveries can only be addressed to a shopkeeper, banker, or quest-giver — nobody else\'s window renders a parcel.');
  } else if (goal.kind === 'deliverzone') {
    if (!Object.prototype.hasOwnProperty.call(ZONE_DEFS, goal.zone)) return bad('No such map.');
    const zl = ZONE_DEFS[goal.zone].level;
    if (Array.isArray(zl) && zl[0] > def.lvl) warn.push(`${ZONE_DEFS[goal.zone].name} is Lv${zl[0]}+ but this quest reads Lv${def.lvl}.`);
  } else if (goal.kind === 'talk') {
    const t = npcs.get(goal.npc);
    if (!t) return bad('That NPC isn\'t placed on any map.');
    // P2: a shopkeeper or a banker completes a `talk` goal now — game.js runs completeTalkQuest on
    // their branch too, for the same reason it grew an offer. A townsfolk still needs a quest hung
    // on them first (that is what escalates them into a window that reaches the call at all).
    if (!TALK_KINDS.has(t.kind)) return bad('A "talk to" quest only completes at someone with a window to open — a quest-giver, a shopkeeper, a banker, or a townsfolk you have hung a quest on.');
    if (t.kind === 'townsfolk' && !questStoreHasGiver(goal.npc) && goal.npc !== def.giver) {
      return bad('A "talk to" quest only completes at a quest-giver — pick one, or hang a quest on that NPC first.');
    }
  }

  // P2 — PREREQUISITES: refused, never clamped. A prerequisite that silently vanished would be a
  // gate the author believes is there and the game does not have, which is the worst of the three
  // outcomes (refuse / clamp / drop) for a rule whose entire job is to be load-bearing.
  for (const rid of def.requires || []) {
    if (rid === id) return bad('A quest cannot require itself.');
    if (!questExists(rid, def)) return bad(`"${rid}" isn't a quest — pick a prerequisite from the list.`);
    const req = store.find((e) => e.id === rid);
    if (req?.disabled) return bad(`"${nameOfQuest(rid)}" is disabled, so nothing can ever finish it — this quest would be locked forever. Enable it first, or pick another prerequisite.`);
    if (req?.repeatable) warn.push(`"${nameOfQuest(rid)}" is repeatable, so it only has to be finished once for this gate to open.`);
  }
  if (def.requires?.length) {
    const cycle = findRequiresCycle(id, def);
    if (cycle) {
      return bad(`That would make a loop nothing can start: ${cycle.map((c) => `"${nameOfQuest(c)}"`).join(' → ')}. Break the chain somewhere.`);
    }
  }

  // The giver.
  if (def.giver) {
    if (def.giver === 'oldburr' && !base?.chapter) {
      return bad('Old Burr runs the main story — pick another giver, or post it on the noticeboard.');
    }
    const g = npcs.get(def.giver);
    if (!g && !codeGiverKeys().has(def.giver)) return bad('That quest-giver isn\'t placed on any map.');
    if (g && !GIVER_KINDS.has(g.kind)) {
      return bad(`${g.name} is a ${g.kind === 'merc' ? 'mercenary captain' : g.kind}, and that window is a single transaction — quest-givers, townsfolk, shopkeepers and bankers can all hold a quest, but not them. Deliveries can still be addressed to them.`);
    }
    if (['burrnip', 'sprig'].includes(def.giver)) {
      warn.push('This giver runs a command-school lane — their optional drills are offered only after this quest is finished.');
    }
    if (def.giver === 'burrnip') warn.push('Burrnip\'s nook is ONE-WAY: a player who has left the First Hollow can never come back for this.');
  }
  return { ok: true, warnings: warn };
}

// The code-defined giver keys (a chain giver is a legal target even before the world is built).
function codeGiverKeys() {
  const out = new Set();
  for (const [, e] of codeCatalogue()) if (e.def.giver) out.add(e.def.giver);
  return out;
}

// ---------------------------------------------------------------------------
// The owner/dev-gated route
// ---------------------------------------------------------------------------

function reply(sock, ok, reason, extra) {
  send(sock, { t: 'questsedit', ok, reason: reason || undefined, quests: store, ...(extra || {}) });
}

// The authoring CATALOGUE: everything the editor's dropdowns and live warnings need, derived from
// live server state so the client can never offer a target the server would refuse. Sent on
// `action:'list'` only (it is a few KB and nothing but the editor ever asks).
function catalogue() {
  const code = [];
  for (const [id, e] of codeCatalogue()) {
    code.push({
      id, cls: e.cls, name: e.def.name, text: e.def.text, lvl: e.def.lvl ?? 1,
      goal: e.def.goal || null, rewards: e.def.rewards || {}, giver: e.def.giver || null, chapter: e.def.chapter || null,
      textWords: words(e.def.text),
    });
  }
  const npcs = [...placedNpcs().values()];
  return {
    code,
    givers: npcs.filter((n) => GIVER_KINDS.has(n.kind)),
    deliverTargets: npcs.filter((n) => ['shop', 'bank', 'quest'].includes(n.kind)),
    talkTargets: npcs.filter((n) => TALK_KINDS.has(n.kind) && (n.kind !== 'townsfolk' || questStoreHasGiver(n.key))),
    enemies: [...spawnableTypes()].sort().map((t) => ({ id: t, name: ENEMY_TYPES[t].name, boss: !!ENEMY_TYPES[t].boss })),
    bases: [...obtainableBases()].sort().map((b) => ({ id: b, name: BASES[b].name })),
    zones: Object.values(ZONE_DEFS).map((z) => ({ id: z.id, name: z.name, level: z.level || null })),
    held: Object.fromEntries(store.map((e) => [e.id, heldBy(e.id)])),
    max: MAX_CUSTOM_QUESTS,
    drillWords: DRILL_TEXT_WORDS,
    mandatory: MANDATORY_PATH,
    beatsMax: BEATS_MAX,
    requiresMax: REQUIRES_MAX,
  };
}

export function handleQuestEdit(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!EDITOR_ENABLED || !p.isOwner) { reply(sock, false, 'Not authorized to edit quests.'); return; }
  const action = String(msg.action || '');

  if (action === 'list') { reply(sock, true, undefined, { catalog: catalogue() }); return; }

  const id = String(msg.id || '');

  if (action === 'save') {
    // ONE write action for both meanings, because they are one operation with two sources of the
    // base: an existing store entry, a code quest (→ this is an override), or nothing (→ authored).
    const codeEntry = id ? codeQuestEntry(id) : null;
    const prev = id ? store.find((e) => e.id === id) : null;
    if (id && !codeEntry && !prev && !/^cq-\d+$/.test(id)) { reply(sock, false, 'No such quest.'); return; }
    const newId = prev ? prev.id : (codeEntry ? id : allocId());
    if (!prev && store.length >= MAX_CUSTOM_QUESTS) { reply(sock, false, `Reached the ${MAX_CUSTOM_QUESTS}-quest limit.`); return; }
    const base = codeEntry?.def;
    const clean = sanitizeQuestDef(msg.def, newId, { base, prev });
    const v = validateQuestDef(clean, { id: newId, base, raw: msg.def });
    if (!v.ok) { reply(sock, false, v.reason); return; }
    store = prev ? store.map((e) => (e.id === newId ? clean : e)) : store.concat([clean]);
    persistAndBroadcast();
    reply(sock, true, undefined, { savedId: newId, warnings: v.warnings, catalog: catalogue() });
    return;
  }

  const entry = store.find((e) => e.id === id);
  if (!entry) { reply(sock, false, 'No such custom quest.'); return; }

  if (action === 'disable') {
    if (isCodeQuestId(id)) { reply(sock, false, 'A code-defined quest can be retuned but not switched off — the story spine has to stay offerable. Revert the override instead.'); return; }
    if (msg.on) entry.disabled = true; else delete entry.disabled;
    persistAndBroadcast();
    // P2 — the same dangling-prerequisite warning delete carries. The validator REFUSES authoring a
    // prerequisite that is already switched off; switching one off afterwards is the back door into
    // the same state, so it says so rather than letting the author discover it in play.
    const blocked = msg.on ? store.filter((e) => e.requires?.includes(id)).map((e) => e.name) : [];
    reply(sock, true, undefined, {
      catalog: catalogue(),
      warnings: blocked.length
        ? [`${blocked.map((n) => `"${n}"`).join(', ')} require${blocked.length === 1 ? 's' : ''} this quest, so switching it off locks ${blocked.length === 1 ? 'it' : 'them'} for anyone who hasn't finished it yet.`]
        : undefined,
    });
    return;
  }

  if (action === 'delete') {
    if (isCodeQuestId(id)) {
      // §iii — reverting an override restores the code base def for everyone, so it is always
      // allowed even while held: every holder still resolves the id, just to the original terms.
      store = store.filter((e) => e.id !== id);
      persistAndBroadcast();
      reply(sock, true, undefined, { reverted: id, catalog: catalogue() });
      return;
    }
    const held = heldBy(id);
    if (held) { reply(sock, false, `Can't delete — ${held} squirrel${held === 1 ? '' : 's'} ${held === 1 ? 'is' : 'are'} carrying it. Disable it instead, and they can still finish.`); return; }
    // P2 — a deleted quest that OTHER quests require does not un-gate them: questLock keys on
    // `char.quests.done`, so a prerequisite nobody has finished stays unmet forever (the honest
    // outcome — the alternative is a gate that quietly opens because the author tidied up). That is
    // a real content decision, so it is WARNED rather than silently done, in the same spirit as the
    // held-quest refusal above; it is a warning and not a refusal because a dangling prerequisite
    // is recoverable in one edit and a locked store is not.
    const dependents = store.filter((e) => e.id !== id && e.requires?.includes(id)).map((e) => e.name);
    store = store.filter((e) => e.id !== id);
    const m = /^cq-(\d+)$/.exec(id);
    if (m && !tombstones.includes(Number(m[1]))) tombstones.push(Number(m[1])); // §2 — the number is retired forever
    persistAndBroadcast();
    reply(sock, true, undefined, {
      catalog: catalogue(),
      warnings: dependents.length
        ? [`${dependents.map((n) => `"${n}"`).join(', ')} still require${dependents.length === 1 ? 's' : ''} it, so ${dependents.length === 1 ? 'it is' : 'they are'} now locked for anyone who never finished it. Edit ${dependents.length === 1 ? 'its' : 'their'} prerequisites.`]
        : undefined,
    });
    return;
  }

  reply(sock, false, 'Unknown quest action.');
}

// Exposed for tests: the sanitizer / validator / id allocation / holder scan without a live socket.
export const _internal = {
  sanitizeQuestDef, sanitizeStore, sanitizeRewards, allocId, cleanText, words, bandAt,
  codeCatalogue, catalogue, DRILL_BAND, MANDATORY_PATH, DRILL_TEXT_WORDS,
  findRequiresCycle, requiresGraph, GIVER_KINDS, BEATS_MAX, REQUIRES_MAX,
  _setStore: (s, t) => { store = s || []; tombstones = t || []; reindex(); },
};
