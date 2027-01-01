// Load-screen look preview (device-local, per-name). On the Load screen, typing a name
// previews that character's saved look in the sqwirl viewer — so with several characters
// you can see which one you're about to log into. The look data is a device-local cache
// only: net.js writes `squirrelLooks = { "<name>": look }` on every server-confirmed
// 'welcome', and title.js reads it. There is deliberately NO server name-lookup (that
// would be an account-enumeration oracle, working against login hardening #79), so this
// is purely client + localStorage — no PROTO bump, no server change.
//
// Two layers, same shape as test/loginflow.mjs: (1) faithful models of the cache-write and
// preview-lookup logic exercised against cases a–d; (2) source-contract checks so the
// wiring (and the no-server invariant) can't silently regress. Run: node test/loadpreview.mjs

import fs from 'node:fs';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- models (faithful mirrors of the shipped code) ------------------------------------

// Mirror of net.js 'welcome': cache the confirmed look as the legacy last-look AND into the
// per-name map, keyed by the server-vouched name. A welcome with no look writes nothing.
function writeWelcomeCache(ls, you) {
  if (you.look) {
    ls.set('squirrelLook', JSON.stringify(you.look));
    if (you.name) {
      let looks = {};
      try { looks = JSON.parse(ls.get('squirrelLooks')) || {}; } catch { looks = {}; }
      looks[you.name] = you.look;
      ls.set('squirrelLooks', JSON.stringify(looks));
    }
  }
  if (you.name) ls.set('squirrelName', you.name);
}

// Mirror of title.js previewLookForName(): hit → that name's look, no caption; miss → the
// last-known look as a neutral fallback + a "new to this device" note (only once a real name
// is typed). Returns what the viewer would render, so absence is a legible state, not blank.
function previewFor(knownLooks, savedLook, titleLook, name) {
  const n = (name || '').trim();
  if (n && Object.prototype.hasOwnProperty.call(knownLooks, n)) {
    return { look: knownLooks[n], caption: '', hit: true };
  }
  return { look: savedLook || titleLook, caption: n.length >= 2 ? 'new-to-device' : '', hit: false };
}

const LOOK_A = { fur: 1, belly: 2, eyes: 0, tail: 3 };
const LOOK_B = { fur: 5, belly: 0, eyes: 3, tail: 1 };
const RANDOM_TITLE_LOOK = { fur: 9, belly: 1 }; // stand-in for a first-timer's randomized titleLook

console.log('load-preview: device-local per-name look cache + Load-screen preview');

// --- (1) cache write on welcome stores the confirmed name→look -----------------------
{
  const ls = new Map();
  writeWelcomeCache(ls, { name: 'Acorna', look: LOOK_A });
  const map = JSON.parse(ls.get('squirrelLooks'));
  ok(eq(map.Acorna, LOOK_A), '(1) welcome caches the confirmed name→look into squirrelLooks');
  ok(eq(JSON.parse(ls.get('squirrelLook')), LOOK_A), '(1) welcome still writes the legacy squirrelLook (last-played)');
  ok(ls.get('squirrelName') === 'Acorna', '(1) welcome persists the confirmed name');

  // a second character on the same device is ADDED, not clobbered — the whole point of the map
  writeWelcomeCache(ls, { name: 'Nutkin', look: LOOK_B });
  const map2 = JSON.parse(ls.get('squirrelLooks'));
  ok(eq(map2.Acorna, LOOK_A) && eq(map2.Nutkin, LOOK_B),
    '(1) a second confirmed character is added alongside the first (no clobber)');

  // a look-less welcome (defensive) writes no map entry
  const ls2 = new Map();
  writeWelcomeCache(ls2, { name: 'Ghost' });
  ok(ls2.get('squirrelLooks') === undefined, '(1) a welcome with no look writes no look cache');
}

// --- (2) typing a known name updates the previewed look ------------------------------
{
  const knownLooks = { Acorna: LOOK_A, Nutkin: LOOK_B };
  const p1 = previewFor(knownLooks, LOOK_A, RANDOM_TITLE_LOOK, 'Acorna');
  ok(p1.hit && eq(p1.look, LOOK_A) && p1.caption === '', '(2) typing a known name previews that character, no caption');
  const p2 = previewFor(knownLooks, LOOK_A, RANDOM_TITLE_LOOK, 'Nutkin');
  ok(p2.hit && eq(p2.look, LOOK_B), '(2) switching to another known name swaps the previewed look');
  const p3 = previewFor(knownLooks, LOOK_A, RANDOM_TITLE_LOOK, '  Acorna  ');
  ok(p3.hit && eq(p3.look, LOOK_A), '(2) the typed name is trimmed before lookup');
}

// --- (3) an unknown name shows the miss-state ----------------------------------------
{
  const knownLooks = { Acorna: LOOK_A };
  const miss = previewFor(knownLooks, LOOK_A, RANDOM_TITLE_LOOK, 'Stranger');
  ok(!miss.hit, '(3) an unknown name is a miss');
  ok(miss.caption === 'new-to-device', '(3) a miss shows the "new to this device" caption');
  ok(eq(miss.look, LOOK_A), '(3) a miss falls back to the last-known look (viewer stays populated, not blank)');
  // a too-short / empty name isn't flagged as "new" — nothing meaningful typed yet
  ok(previewFor(knownLooks, LOOK_A, RANDOM_TITLE_LOOK, 'x').caption === '', '(3) a single-char name shows no caption');
  ok(previewFor(knownLooks, LOOK_A, RANDOM_TITLE_LOOK, '').caption === '', '(3) an empty name shows no caption');
  // first-timer (no saved look at all) still renders something — the randomized titleLook
  const firstTimer = previewFor({}, null, RANDOM_TITLE_LOOK, 'Newbie');
  ok(eq(firstTimer.look, RANDOM_TITLE_LOOK), '(3) with no saved look, a miss falls back to the randomized titleLook');
}

// --- (4) legacy single-look cache still works for the last-played character -----------
{
  // A device from before this feature has only squirrelLook + squirrelName (no map). The
  // legacy look must still drive the Load preview for the last-played name.
  const ls = new Map();
  ls.set('squirrelName', 'Acorna');
  ls.set('squirrelLook', JSON.stringify(LOOK_A));
  let knownLooks = {};
  try { knownLooks = JSON.parse(ls.get('squirrelLooks')) || {}; } catch { knownLooks = {}; }
  const savedLook = JSON.parse(ls.get('squirrelLook'));
  const legacy = previewFor(knownLooks, savedLook, RANDOM_TITLE_LOOK, ls.get('squirrelName'));
  ok(!legacy.hit && eq(legacy.look, LOOK_A),
    '(4) legacy device (no map) still previews the last-played look via the savedLook fallback');
  // and the very next welcome upgrades that device to the map without losing anything
  writeWelcomeCache(ls, { name: 'Acorna', look: LOOK_A });
  ok(eq(JSON.parse(ls.get('squirrelLooks')).Acorna, LOOK_A),
    '(4) the next welcome backfills the map for a legacy device');
}

// --- source contracts: wiring + the no-server invariant can't silently regress --------
{
  const net = fs.readFileSync('public/js/net.js', 'utf8');
  const title = fs.readFileSync('public/js/title.js', 'utf8');

  const looksSet = /setItem\(\s*(?:['"]squirrelLooks['"]|(?:net\.)?idKey\(\s*['"]squirrelLooks['"]\s*\))/;
  const lookSet = /setItem\(\s*(?:['"]squirrelLook['"]|(?:net\.)?idKey\(\s*['"]squirrelLook['"]\s*\))/;
  const looksGet = /getItem\(\s*(?:['"]squirrelLooks['"]|(?:net\.)?idKey\(\s*['"]squirrelLooks['"]\s*\))/;

  ok(/case 'welcome'/.test(net) && looksSet.test(net),
    'contract: net.js writes the squirrelLooks map inside the welcome handler');
  ok(lookSet.test(net),
    'contract: net.js still writes the legacy squirrelLook key (back-compat)');

  ok(looksGet.test(title),
    'contract: title.js reads the squirrelLooks map for the Load preview');
  ok(/function previewLookForName/.test(title) && /nameInput\.addEventListener\(\s*['"]input['"]/.test(title),
    'contract: title.js previews on the name input event via previewLookForName');

  // The whole point of device-local: the name-preview path must NOT hit the network. Isolate
  // previewLookForName's body and assert it never fetches or sends a socket message.
  const pf = title.slice(title.indexOf('function previewLookForName'));
  const pfBody = pf.slice(0, pf.indexOf('\n}\n') + 2);
  ok(!/fetch\(|net\.\w*[Ss]end|netSend|startConnection/.test(pfBody),
    'contract: the name-preview path is device-local only (no fetch / no socket send — no enumeration oracle)');
}

console.log(failed ? `\nLOAD-PREVIEW FAIL (${failed})` : '\n✓ load preview solid — device-local per-name cache, no server lookup');
process.exit(failed ? 1 : 0);
