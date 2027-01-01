// WP-1/2 — the global custom-ITEM store. Covers: the shared BASES merge (applyCustomItems —
// NEW/OVERRIDE/idempotent-reset/in-place), the unknown-base desync-safety audit (every data-layer
// touchpoint degrades safely), the bounded stat clamp (customStatCaps — DPS/eHP ±15% envelope,
// fixedAffix 'all' banned), server sanitization + id allocation, the delete-guard inventory scan,
// disk round-trip persistence, the owner-gated handleItemEdit create/override/update/delete path
// against a fake socket, and — the load-bearing gate — the HZ-Persist regression: a custom item
// equipped on a character SURVIVES sanitizeChar only because the store is merged into BASES first.
// Run: node test/items-store.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'items-test-'));

const items = await import('../shared/items.js');
const persistence = await import('../server/persistence.js');
const store = await import('../server/items-store.js');
const loot = await import('../server/loot.js');
const game = await import('../server/game.js');
const leveledit = await import('../shared/leveledit.js');
const { S } = await import('../server/state.js');

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } else { console.log(`  ✓ ${msg}`); } };

const {
  BASES, applyCustomItems, itemStats, itemName, itemPrice, isEquippable, gearTotals, maxStack,
  customStatCaps, DPS_LADDER, BASE_SWING_SECS, isBuiltinBase, builtinBaseDef,
} = items;
const { sanitizeStore, sanitizeItemDef, sanitizeEmoji, allocId, referencedBy, MAX_CUSTOM_ITEMS, _setStore } = store._internal;

// --- shared merge: NEW appends, OVERRIDE shadows, reset is idempotent, mutation is in place ------
{
  applyCustomItems([{ id: 'custom-1', slot: 'weapon', name: 'Test Blade', tier: 2, dmg: 12, spd: 1.0 }]);
  ok(!!BASES['custom-1'] && BASES['custom-1'].custom === true, 'applyCustomItems merges a NEW custom base into BASES (tagged custom:true)');
  ok(BASES['custom-1'].dmg === 12 && BASES['custom-1'].slot === 'weapon', 'the merged NEW base carries its def fields');
  ok(itemStats({ b: 'custom-1', r: 0, s: 1 })?.slot === 'weapon', 'a merged custom base round-trips through itemStats (combat math sees it)');

  const twigDmg = BASES.twigSword.dmg;
  applyCustomItems([{ id: 'twigSword', slot: 'weapon', name: 'Sharper Twig', tier: 1, dmg: 11, spd: 1.0 }]);
  ok(BASES.twigSword.dmg === 11 && BASES.twigSword.custom === true, 'applyCustomItems OVERRIDE shadows a built-in id');
  ok(!BASES['custom-1'], 'a fresh apply drops the previously-merged NEW custom (idempotent, no accumulation)');

  applyCustomItems([]); // reset to pristine
  ok(BASES.twigSword.dmg === twigDmg && !BASES.twigSword.custom, 'applyCustomItems([]) restores the pristine built-in (OVERRIDE reset baseline)');
  ok(isBuiltinBase('twigSword') && !isBuiltinBase('custom-1'), 'isBuiltinBase distinguishes built-in vs custom NEW ids');
}

// --- unknown-base fallback (the desync-proofing): every data-layer touchpoint degrades safely -----
{
  applyCustomItems([]); // nothing merged — 'ghost' is an unknown base a stale client hasn't fetched
  ok(itemStats({ b: 'ghost', r: 0, s: 1 }) === null, 'touchpoint 2: itemStats(unknown) → null (safe)');
  ok(itemName({ b: 'ghost', r: 0, s: 1 }) === '???', "touchpoint 3: itemName(unknown) → '???' (safe)");
  ok(itemPrice({ b: 'ghost', r: 0, s: 1 }) === 0, 'touchpoint 4: itemPrice(unknown) → 0 (safe)');
  ok(maxStack('ghost') === 1, 'touchpoint 5: maxStack(unknown) → 1 (safe)');
  ok(isEquippable({ b: 'ghost' }) === false, 'touchpoint 6: isEquippable(unknown) → false (safe)');
  const t = gearTotals({ weapon: { b: 'ghost', r: 0, s: 1 }, head: { b: 'leafCap', r: 0, s: 1 } });
  ok(t.dmgMin === 0 && t.hp > 0, 'touchpoint 7: gearTotals skips a null-stat unknown, still sums the known piece');
}

// --- WP-2 stat caps: derived from the shipped ladder / built-in representatives, ±15% ------------
{
  const w1 = customStatCaps('weapon', 1);
  ok(Math.abs(w1.dpsMax - DPS_LADDER[1] * 1.15) < 1e-9, 'weapon DPS cap = DPS_LADDER[tier] * 1.15');
  ok(w1.spdMin === 0.5 && w1.spdMax === 1.5, 'weapon spd window is 0.5–1.5');
  const h3 = customStatCaps('head', 3);
  ok(h3.hpMax === Math.round(BASES.nutshellHelm.hp * 1.15), 'head hp cap = tier-3 built-in representative (nutshellHelm) * 1.15');
  ok(h3.defMax === Math.round(BASES.nutshellHelm.def * 1.15), 'head def cap = tier-3 built-in representative * 1.15');
}

// --- sanitizeItemDef: the trust boundary CLAMPS (it doesn't advise) ------------------------------
{
  const w = sanitizeItemDef({ slot: 'weapon', name: 'OP Blade', tier: 1, dmg: 9999, spd: 5 }, 'custom-x');
  ok(w.spd === 1.5, 'over-max spd clamps to 1.5');
  ok(w.dmg < 9999 && (w.dmg * w.spd) / BASE_SWING_SECS <= customStatCaps('weapon', 1).dpsMax + 1e-9, 'dmg 9999 clamps to the tier-1 DPS ceiling');
  const h = sanitizeItemDef({ slot: 'head', name: 'God Helm', tier: 2, hp: 9999, def: 9999 }, 'custom-y');
  const hc = customStatCaps('head', 2);
  ok(h.hp === hc.hpMax && h.def === hc.defMax, 'head hp/def clamp to the tier-2 eHP band');
  ok(sanitizeItemDef({ slot: 'charm', name: 'Cheat Charm', tier: 1, fixedAffix: 'all' }, 'custom-z').fixedAffix === undefined, "fixedAffix:'all' is refused on a custom item (banned)");
  ok(sanitizeItemDef({ slot: 'charm', name: 'Wind Charm', tier: 1, fixedAffix: 'ms' }, 'custom-z').fixedAffix === 'ms', 'a valid fixedAffix from the allowlist is kept');
  ok(sanitizeItemDef({ slot: 'weapon', name: 'W', tier: 1, dmg: 5, spd: 1, archetype: 'moonpiercer' }, 'custom-a').archetype === 'moonpiercer', 'a valid archetype from the allowlist is kept');
  ok(sanitizeItemDef({ slot: 'weapon', name: 'W', tier: 1, dmg: 5, spd: 1, archetype: 'notAThing' }, 'custom-a').archetype === undefined, 'an off-allowlist archetype is dropped (applyGear falls through safely)');
  ok(sanitizeItemDef({ slot: 'sneaky', name: 'X', tier: 1 }, 'custom-a').slot === 'weapon', 'an off-allowlist slot defaults to weapon (never free-form)');
  // The ceiling is the live top rung, not a literal 6: the sanitizer clamps to shared/items.js's
  // TOP_TIER, so this reads the same constant the clamp does. A hardcoded 6 here would have gone red
  // the moment the T7 rung landed and taught the next author to "fix" the test instead of noticing
  // that a clamp somewhere else had NOT moved, which is precisely the T5 regression story.
  ok(sanitizeItemDef({ slot: 'weapon', name: '   ', tier: 99, dmg: 1, spd: 1 }, 'custom-a').tier === items.TOP_TIER, `tier clamps to 1–${items.TOP_TIER}`);
  ok(sanitizeEmoji('<img src=x>') === undefined && sanitizeEmoji('⚔️') === '⚔️', 'fallback emoji keeps only non-ASCII code points (no HTML metacharacters)');
}

// --- sanitizeStore: drops malformed/dupes, caps the store, pins an OVERRIDE to the built-in slot --
{
  const cleaned = sanitizeStore([
    { id: 'custom-1', slot: 'weapon', name: 'ok', tier: 1, dmg: 5, spd: 1 },
    { id: 'custom-1', slot: 'head', name: 'dupe', tier: 1 },     // duplicate id → dropped
    { slot: 'weapon', name: 'no id' },                            // no id → dropped
    { id: 'twigSword', slot: 'charm', name: 'slot swap attempt', tier: 1 }, // OVERRIDE: slot pinned to built-in
  ]);
  ok(cleaned.length === 2, 'sanitizeStore drops duplicate + id-less entries');
  ok(cleaned.find((e) => e.id === 'twigSword').slot === 'weapon', 'an OVERRIDE is pinned to the built-in slot (weapon), not the requested charm');

  const many = [];
  for (let i = 0; i < MAX_CUSTOM_ITEMS + 20; i++) many.push({ id: `custom-${i}`, slot: 'weapon', name: 'm' + i, tier: 1, dmg: 1, spd: 1 });
  ok(sanitizeStore(many).length === MAX_CUSTOM_ITEMS, `sanitizeStore caps the store at ${MAX_CUSTOM_ITEMS}`);
}

// --- id allocation: custom-<n>, fills gaps, never a built-in key --------------------------------
{
  _setStore([{ id: 'custom-1' }, { id: 'custom-3' }]);
  ok(allocId() === 'custom-2', 'allocId fills the lowest free gap');
  _setStore([]);
  ok(allocId() === 'custom-1', 'allocId starts at custom-1 on an empty store');
}

// --- delete-guard reference scan: an unheld id returns null (the held path is proven below) -------
{
  applyCustomItems([]);
  ok(referencedBy('custom-999') === null, 'referencedBy returns null for an unheld id');
}

// --- disk round-trip + loadItems merges the persisted store over the built-ins -------------------
{
  const wanted = [{ id: 'custom-1', slot: 'weapon', name: 'Persisted Blade', tier: 3, dmg: 20, spd: 0.65 }];
  persistence.saveCustomItems(wanted);
  const back = persistence.loadCustomItems();
  ok(JSON.stringify(back) === JSON.stringify(wanted), 'saveCustomItems → loadCustomItems round-trips');
  ok(fs.existsSync(path.join(process.env.DATA_DIR, 'items.json')), 'the store is written to DATA_DIR/items.json');
  store.loadItems();
  ok(!!BASES['custom-1'] && store.getCustomItems().some((e) => e.id === 'custom-1'), 'loadItems merges the persisted custom item into live BASES');
}

// --- HZ-Persist regression (THE GATE): a custom item survives sanitizeChar iff the merge is live ---
{
  applyCustomItems([{ id: 'custom-1', slot: 'weapon', name: 'Heirloom Blade', tier: 2, dmg: 12, spd: 1.0 }]);
  const char = () => ({
    name: 'QAcorn', acorns: 5, xp: 0, level: 3,
    inv: [{ b: 'custom-1', r: 1, s: 7 }, { b: 'redBerry', r: 0, s: 1, q: 3 }],
    stash: [], equip: { weapon: { b: 'custom-1', r: 2, s: 9 }, head: null, body: null, charm: null },
  });
  const c1 = persistence.sanitizeChar(char());
  ok(c1.inv[0] && c1.inv[0].b === 'custom-1', 'HZ-Persist: with the store merged, a custom item in the inventory SURVIVES sanitizeChar');
  ok(c1.equip.weapon && c1.equip.weapon.b === 'custom-1', 'HZ-Persist: an EQUIPPED custom weapon survives sanitizeChar');

  applyCustomItems([]); // simulate loading characters BEFORE the store merged (the boot-order bug)
  const c2 = persistence.sanitizeChar(char());
  ok(c2.inv[0] === null && c2.equip.weapon === null, 'HZ-Persist: WITHOUT the merge, cleanItem DROPS the custom item — proving loadItems() must run before persistence.load()');
  applyCustomItems([]); // leave BASES pristine for the next block
}

// --- end-to-end owner-gated edits via handleItemEdit + a fake socket -----------------------------
{
  const sent = [];
  const sock = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s) => sent.push(JSON.parse(s)) };
  const owner = { id: 'p-owner', isOwner: true, char: { name: 'QAcorn' } };
  const stranger = { id: 'p-str', isOwner: false, char: { name: 'Rando' } };
  S.sockets.set(owner.id, sock);
  S.sockets.set(stranger.id, sock);
  _setStore([]);
  persistence.saveCustomItems([]);
  applyCustomItems([]);

  // non-owner refused
  sent.length = 0;
  store.handleItemEdit(stranger, { action: 'create', def: { slot: 'weapon', name: 'Nope', tier: 1, dmg: 5, spd: 1 } });
  ok(sent[0] && sent[0].t === 'items' && sent[0].ok === false, 'a non-owner create is refused');

  // owner create
  sent.length = 0;
  store.handleItemEdit(owner, { action: 'create', def: { slot: 'weapon', name: 'Ranger Blade', tier: 2, dmg: 12, spd: 1.0, archetype: 'acornMace' } });
  const created = store.getCustomItems()[0];
  ok(created && created.id === 'custom-1' && created.name === 'Ranger Blade', 'owner create allocates custom-1 with the sanitized def');
  ok(sent.some((m) => m.ok === true), 'owner create replies ok:true');
  ok(!!BASES['custom-1'] && BASES['custom-1'].custom, 'owner create is merged live into BASES');

  // owner override a built-in
  sent.length = 0;
  store.handleItemEdit(owner, { action: 'override', id: 'twigSword', def: { name: 'Buffed Twig', tier: 1, dmg: 11, spd: 1.0 } });
  ok(BASES.twigSword.custom === true && BASES.twigSword.name === 'Buffed Twig', 'owner override shadows the built-in twigSword');
  ok(store.getCustomItems().find((e) => e.id === 'twigSword').slot === 'weapon', 'the override keeps the built-in slot');

  // update the custom item
  store.handleItemEdit(owner, { action: 'update', id: 'custom-1', def: { slot: 'weapon', name: 'Ranger Blade II', tier: 2, dmg: 9, spd: 1.0 } });
  ok(BASES['custom-1'].name === 'Ranger Blade II' && BASES['custom-1'].dmg === 9, 'owner update re-sanitizes the custom def in place');

  // delete the OVERRIDE → built-in restored
  const pristineTwig = builtinBaseDef('twigSword');
  store.handleItemEdit(owner, { action: 'delete', id: 'twigSword' });
  ok(BASES.twigSword.dmg === pristineTwig.dmg && !BASES.twigSword.custom, 'deleting an OVERRIDE restores the pristine built-in');

  // delete the NEW custom → gone
  store.handleItemEdit(owner, { action: 'delete', id: 'custom-1' });
  ok(!BASES['custom-1'] && !store.getCustomItems().some((e) => e.id === 'custom-1'), 'deleting a NEW custom removes it from BASES + the store');

  // it persisted through the round-trips
  ok(persistence.loadCustomItems().length === 0, 'the deletions persisted to disk');

  // --- PERF-2: the SERVED json is memoized, not re-stringified per request ---------------------
  // Same proof as palette.js/assets.js: OBJECT IDENTITY. GET /shared/items-custom.json used to run
  // JSON.stringify over the whole store on every unauthenticated request.
  const memoA = store.getCustomItemsJson();
  ok(memoA === store.getCustomItemsJson(), 'PERF-2: getCustomItemsJson returns the SAME memo object on a repeat call (no per-request stringify)');
  ok(Array.isArray(JSON.parse(memoA.json)) && /^W\/"/.test(memoA.etag), 'PERF-2: the memo carries the serialized store + a weak content ETag');
  store.handleItemEdit(owner, { action: 'create', def: { slot: 'weapon', name: 'Memo Blade', tier: 1, dmg: 5, spd: 1.0 } });
  const memoB = store.getCustomItemsJson();
  ok(memoB !== memoA && memoB.etag !== memoA.etag, 'PERF-2: an owner edit invalidates the memo (fresh object + fresh ETag)');
  ok(JSON.parse(memoB.json).some((e) => e.name === 'Memo Blade'), 'PERF-2: the refreshed memo reflects the edit — a stale store can never be served');
  store.handleItemEdit(owner, { action: 'delete', id: JSON.parse(memoB.json).find((e) => e.name === 'Memo Blade').id });

  S.sockets.delete(owner.id);
  S.sockets.delete(stranger.id);
  applyCustomItems([]);
}

// --- delete-guard END-TO-END: a NEW custom id HELD by a real (loaded) character refuses deletion --
// Also a second HZ-Persist proof: the holder's custom item only survives persistence.load()'s
// sanitizeChar because the store is merged into BASES first (applyCustomItems before load()).
{
  const sentBox = [];
  const sock = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s) => sentBox.push(JSON.parse(s)) };
  const owner = { id: 'p-owner2', isOwner: true, char: { name: 'QAcorn' } };
  S.sockets.set(owner.id, sock);

  // Merge the held item FIRST (HZ-Persist), then load a character who is carrying it.
  applyCustomItems([{ id: 'custom-held', slot: 'weapon', name: 'Held Blade', tier: 2, dmg: 10, spd: 1.0 }]);
  _setStore([{ id: 'custom-held', slot: 'weapon', name: 'Held Blade', tier: 2, dmg: 10, spd: 1.0 }]);
  persistence.saveCustomItems(store.getCustomItems());
  fs.writeFileSync(path.join(process.env.DATA_DIR, 'characters.json'), JSON.stringify([
    { name: 'Holder', acorns: 0, xp: 0, level: 2, inv: [{ b: 'custom-held', r: 0, s: 3 }], stash: [], equip: { weapon: null, head: null, body: null, charm: null } },
  ]));
  persistence.load();
  const holder = persistence.getCharacter('Holder');
  ok(holder && holder.inv[0] && holder.inv[0].b === 'custom-held', 'a loaded character keeps a held custom item (merge-before-load)');
  ok(referencedBy('custom-held') === 'Holder', 'referencedBy finds the holder of a NEW custom id');

  sentBox.length = 0;
  store.handleItemEdit(owner, { action: 'delete', id: 'custom-held' });
  ok(sentBox[0] && sentBox[0].ok === false && /Holder/.test(sentBox[0].reason), 'delete is refused while a character still holds the NEW custom id');
  ok(!!BASES['custom-held'], 'the held custom base survives the refused delete');

  S.sockets.delete(owner.id);
  applyCustomItems([]);
}

// --- WP-2 leaderboard exclusion (LEAD DECISION): a NEW custom base taints; an OVERRIDE does not ----
{
  // Merge BOTH a NEW custom base (custom-1) AND an OVERRIDE of a built-in (twigSword). Both carry
  // custom:true after the merge, but only the NEW base is un-CI-vetted content — an override is a
  // tuned built-in (isBuiltinBase('twigSword') stays true) and must NOT exclude from the boards.
  applyCustomItems([
    { id: 'custom-1', slot: 'weapon', name: 'Sandbox Blade', tier: 2, dmg: 10, spd: 1.0 },
    { id: 'twigSword', slot: 'weapon', name: 'Tuned Twig', tier: 1, dmg: 11, spd: 1.0 },
  ]);
  ok(BASES['custom-1'].custom === true && !isBuiltinBase('custom-1'), 'setup: custom-1 is a NEW custom base (custom + not a built-in id)');
  ok(BASES.twigSword.custom === true && isBuiltinBase('twigSword'), 'setup: twigSword is an OVERRIDE of a built-in (custom + still a built-in id)');

  // flagCustomUse: a pristine built-in never taints; a NEW custom taints; an OVERRIDE of a built-in does NOT.
  const clean = { name: 'C', inv: [{ b: 'acornMace', r: 0, s: 1 }], stash: [], equip: { weapon: null, head: null, body: null, charm: null } };
  ok(loot.flagCustomUse(clean) === false && !clean.usedCustom, 'flagCustomUse leaves a clean (built-in-only) character unflagged');
  const dirty = { name: 'D', inv: [], stash: [{ b: 'custom-1', r: 0, s: 1 }], equip: { weapon: null, head: null, body: null, charm: null } };
  ok(loot.flagCustomUse(dirty) === true && dirty.usedCustom === true, 'flagCustomUse flags a character carrying a NEW custom item');
  const eq = { name: 'E', inv: [], stash: [], equip: { weapon: { b: 'custom-1', r: 0, s: 1 }, head: null, body: null, charm: null } };
  loot.flagCustomUse(eq);
  ok(eq.usedCustom === true, 'flagCustomUse flags a character with a NEW custom item EQUIPPED');
  // LEAD DECISION: an OVERRIDE of a built-in (twigSword — custom:true but a built-in id) does NOT taint.
  const over = { name: 'O', inv: [{ b: 'twigSword', r: 0, s: 1 }], stash: [], equip: { weapon: { b: 'twigSword', r: 0, s: 1 }, head: null, body: null, charm: null } };
  ok(loot.flagCustomUse(over) === false && !over.usedCustom, 'flagCustomUse does NOT flag a holder of an OVERRIDE of a built-in (the lead decision)');
  // sticky: dropping the NEW custom does not clear the flag.
  dirty.stash = [];
  ok(loot.flagCustomUse(dirty) === false && dirty.usedCustom === true, 'usedCustom is sticky — clearing the inventory does not launder the record');

  // addItem taints on a NEW custom carry, but NOT on an override of a built-in.
  const carry = { usedCustom: false, inv: new Array(20).fill(null), stash: [], equip: {} };
  loot.addItem(carry, { b: 'custom-1', r: 0, s: 1 });
  ok(carry.usedCustom === true, 'addItem flags usedCustom the moment a NEW custom item enters the inventory');
  const carryOver = { usedCustom: false, inv: new Array(20).fill(null), stash: [], equip: {} };
  loot.addItem(carryOver, { b: 'twigSword', r: 0, s: 1 });
  ok(!carryOver.usedCustom, 'addItem does NOT flag usedCustom for an OVERRIDE of a built-in (the lead decision)');

  // tier→ladder coverage invariant: every tier the sanitizer can emit (1–TOP_TIER) maps to a
  // DPS_LADDER entry. Read off items.TOP_TIER rather than a literal, so the day a T8 rung lands this
  // assertion widens with it instead of quietly testing one rung less than the game ships.
  let coverageOk = true;
  for (let t = 1; t <= items.TOP_TIER; t++) if (!(items.DPS_LADDER[t] > 0) || !(customStatCaps('weapon', t).dpsMax > 0)) coverageOk = false;
  ok(coverageOk, `every clamped tier 1–${items.TOP_TIER} maps to a DPS_LADDER entry (the coverage invariant)`);

  // END-TO-END: handleLeaderboard omits a NEW-custom holder but KEEPS an override holder. Seed three
  // chars (merge BEFORE load so the custom-holder survives sanitizeChar, which then flags it), then
  // read the board over a socket. CleanNut holds a pristine built-in; TunedNut holds the OVERRIDDEN
  // built-in (still a built-in id → not excluded); CheatNut holds the NEW custom (→ excluded).
  _setStore([
    { id: 'custom-1', slot: 'weapon', name: 'Sandbox Blade', tier: 2, dmg: 10, spd: 1.0 },
    { id: 'twigSword', slot: 'weapon', name: 'Tuned Twig', tier: 1, dmg: 11, spd: 1.0 },
  ]);
  persistence.saveCustomItems(store.getCustomItems());
  fs.writeFileSync(path.join(process.env.DATA_DIR, 'characters.json'), JSON.stringify([
    { name: 'CleanNut', acorns: 0, xp: 100, level: 5, kills: 3, inv: [{ b: 'acornMace', r: 0, s: 1 }], stash: [], equip: { weapon: null, head: null, body: null, charm: null } },
    { name: 'CheatNut', acorns: 0, xp: 999, level: 9, kills: 9, inv: [{ b: 'custom-1', r: 1, s: 1 }], stash: [], equip: { weapon: null, head: null, body: null, charm: null } },
    { name: 'TunedNut', acorns: 0, xp: 500, level: 7, kills: 5, inv: [{ b: 'twigSword', r: 0, s: 1 }], stash: [], equip: { weapon: null, head: null, body: null, charm: null } },
  ]));
  persistence.load();
  ok(persistence.getCharacter('CheatNut').usedCustom === true, 'sanitizeChar flags a loaded NEW-custom holder as usedCustom');
  ok(!persistence.getCharacter('CleanNut').usedCustom, 'sanitizeChar leaves a clean loaded character unflagged');
  ok(!persistence.getCharacter('TunedNut').usedCustom, 'sanitizeChar does NOT flag a holder of an OVERRIDE of a built-in (the lead decision)');

  const boardSent = [];
  const boardSock = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s) => boardSent.push(JSON.parse(s)) };
  const requester = { id: 'p-board' };
  S.sockets.set(requester.id, boardSock);
  game.handleLeaderboard(requester);
  const rows = boardSent.find((m) => m.t === 'leaderboard')?.rows || [];
  ok(rows.some((r) => r.name === 'CleanNut'), 'the leaderboard includes a clean character');
  ok(rows.some((r) => r.name === 'TunedNut'), 'the leaderboard INCLUDES an override-of-built-in holder (the lead decision)');
  ok(!rows.some((r) => r.name === 'CheatNut'), 'the leaderboard EXCLUDES the NEW-custom holder');
  S.sockets.delete(requester.id);
  applyCustomItems([]);
}

// --- WP-5A: owner /give mints an item into the owner's pack --------------------------------------
{
  applyCustomItems([
    { id: 'custom-1', slot: 'weapon', name: 'Gift Blade', tier: 2, dmg: 10, spd: 1.0 },
    { id: 'acornMace', slot: 'weapon', name: 'Tuned Mace', tier: 2, dmg: 13, spd: 1.0 }, // OVERRIDE of a built-in
  ]);
  const sent = [];
  const sock = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s) => sent.push(JSON.parse(s)) };
  const mkPlayer = (isOwner) => ({ id: 'p-give', isOwner, zone: 'nowhere', char: { name: 'QAcorn', acorns: 0, inv: new Array(20).fill(null), equip: { weapon: null, head: null, body: null, charm: null } } });
  S.sockets.set('p-give', sock);

  // non-owner refused
  let p = mkPlayer(false); sent.length = 0;
  ok(game.handleChatCommand(p, '/give twigSword') === true, '/give is consumed (never shouted as chat)');
  ok(p.char.inv.every((s) => !s) && sent.some((m) => /Only owners/.test(m.msg || '')), 'a non-owner /give is refused and mints nothing');

  // unknown base refused
  p = mkPlayer(true); sent.length = 0;
  game.handleChatCommand(p, '/give definitelyNotAnItem');
  ok(p.char.inv.every((s) => !s) && sent.some((m) => /unknown item/i.test(m.msg || '')), 'an unknown base is refused with a clear toast');

  // owner mints a built-in
  p = mkPlayer(true); sent.length = 0;
  game.handleChatCommand(p, '/give twigSword 2 1');
  ok(p.char.inv.some((s) => s && s.b === 'twigSword' && s.r === 2), 'owner /give mints the built-in item at the requested rarity');

  // owner mints a CUSTOM item (proves custom bases are giveable) — and it taints usedCustom (WP-2)
  p = mkPlayer(true); sent.length = 0;
  game.handleChatCommand(p, '/give custom-1');
  ok(p.char.inv.some((s) => s && s.b === 'custom-1'), 'owner /give mints a custom item');
  ok(p.char.usedCustom === true, '/give a NEW custom item taints the ranked record (WP-2 sticky flag)');

  // LEAD DECISION: /give an OVERRIDE of a built-in mints it but does NOT taint (acornMace is a built-in id)
  p = mkPlayer(true); sent.length = 0;
  game.handleChatCommand(p, '/give acornMace');
  ok(p.char.inv.some((s) => s && s.b === 'acornMace'), 'owner /give mints an overridden built-in');
  ok(!p.char.usedCustom, '/give an OVERRIDE of a built-in does NOT taint the ranked record (the lead decision)');

  S.sockets.delete('p-give');
  applyCustomItems([]);
}

// --- WP-5B: authored loot anchors — the leveledit op writes the pois.loot list -------------------
{
  const d = { pois: {} };
  leveledit.addLootAnchor(d, 5, 7, { b: 'custom-1', r: 3 });
  ok(Array.isArray(d.pois.loot) && d.pois.loot[0].tx === 5 && d.pois.loot[0].item.b === 'custom-1' && d.pois.loot[0].item.r === 3, 'addLootAnchor writes a {tx,ty,item} entry into pois.loot');
  leveledit.addLootAnchor(d, 5, 7, { b: 'twigSword', r: 0 }); // same tile → replaces
  ok(d.pois.loot.length === 1 && d.pois.loot[0].item.b === 'twigSword', 'placing on an occupied tile replaces that tile’s anchor');
  leveledit.addLootAnchor(d, 6, 7, { b: 'redBerry', r: 0 });
  leveledit.removeLootAnchorAt(d, 5, 7);
  ok(d.pois.loot.length === 1 && d.pois.loot[0].tx === 6, 'removeLootAnchorAt drops only the targeted tile’s anchor');
}

if (failures) { console.log(`\nITEMS: ${failures} failure(s)`); process.exit(1); }
console.log('\nITEMS PASS');
