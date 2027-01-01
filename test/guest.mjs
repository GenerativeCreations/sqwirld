// GUEST PLAY — the regression suite for "just jump in".
//
// The feature's promise is a NEGATIVE one: a guest plays the real game and leaves NOTHING behind.
// A negative promise is only as good as the test that tries to break it, so every claim here is
// asserted in both directions, and the ones that exist to stop a specific naive implementation
// carry a PROVEN-FAIL sibling that shows the naive version losing.
//
// Nine contracts, in the order they can break:
//
//   1. THE NAME          — minted server-side out of shared/guestnames.js as "FirstSecond[N]"
//                          ("MossyAcorn"), never supplied by the client, never a name a real
//                          account holds, and marked to humans by the 🍃 leaf rather than by a
//                          prefix. Contract 1 changed shape when the owner asked for real sqwirl
//                          names; what did NOT change is the half that does the security work —
//                          the guest branch never reads msg.name, and the minter never hands out
//                          a name (or a look-alike of one) the store already holds. What DID
//                          change is deliberate and is argued at that section: a real player may
//                          now register a name a guest is currently using.
//   2. ZERO PERSISTENCE  — characters.json is BYTE-IDENTICAL across a full guest session, and the
//                          in-process character count never moves. Both, because the file proves
//                          what shipped and the count proves why.
//   3. THE REAL GAME     — same spawn (the tutorial nook), same level-1 record, same first quests:
//                          a guest moves, chats and accepts a quest.
//   4. SAVE IS REFUSED   — {t:'save'} from a guest never reaches markDirty. The client is told not
//                          to send it; that is a courtesy, and this is the boundary.
//   5. THE CAP           — a guest occupies a MAX_PLAYERS slot exactly like anyone else. "No
//                          account required" must never become "a way past capacity".
//   6. THE LOCKED WORLD  — SERVER_PASSWORD gates guests too. A door key everyone but the anonymous
//                          has to present is not a door key.
//   7. THE BUDGET        — guest joins are charged against the SAME shared pre-auth attempt budget
//                          as logins and resets, so a guest flood costs what a login flood costs
//                          and rotating between the surfaces buys nothing.
//   8. CLEAN DISCONNECT  — the players map, the zone roster and party state are all released.
//   9. THE SOCIAL VERBS  — chat and whisper yes; trade no, in both directions; party invites out
//                          no, invites in yes; carving the Oak no; /tpto and the editor never.
//
// Run: node test/guest.mjs

import { tmpdir as sqwTmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { allocate, waitReady } from './_server.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const P = await import('../server/persistence.js');
const { checkName } = await import('../server/namefilter.js');
const G = await import('../shared/guestnames.js');

// The minted shape, built from the real tables rather than typed out: "FirstSecond" with an
// OPTIONAL number. Optional is the owner's rule ("Number [if necessary…]") — a name with a
// gratuitous digit on an empty world is as much a bug as a duplicate.
const MINTED = new RegExp(`^(${G.GUEST_FIRST.join('|')})(${G.GUEST_SECOND.join('|')})\\d*$`);

// ===========================================================================
// 1. THE NAME — pure, so every branch is reachable in one process
// ===========================================================================
console.log('\n— the guest NAME: minted, never supplied, never a real account\'s —');
{
  const n = P.makeGuestName();
  ok(MINTED.test(n), `a minted name reads as a sqwirl and not as a serial number — "FirstWord"+"SecondWord" (got "${n}")`);
  ok(!/\d/.test(n), '…with NO number on it, because nothing collided: the owner asked for a digit only "if necessary", and an empty world never needs one');
  ok(n.length <= 16, `…and fits normalizeName's 16-char ceiling (${n.length} chars), so the wire never truncates it into something else`);
  ok(checkName(n).ok, `THE CHANGE: the minted name is now a NORMAL name that passes the filter ("${n}") — it is no longer in the reserved namespace, because it no longer says "Guest"`);

  // The reserved namespace is still reserved, and still does two jobs: the fallback names, and
  // stopping anybody calling themselves "Guest".
  ok(!checkName('Guest').ok && !checkName('guesthazel').ok && !checkName('GUEST Larch').ok,
    'nobody may still register a name that READS as a guest, in any case, with or without the space — matched on the NORMALIZED name');
  ok(!checkName('Gu3st Hazel').ok && !checkName('G.u.e.s.t').ok,
    '…and through the leet folding and punctuation stripping the filter already does, so the obvious evasions land in the same branch');
  ok(P.isGuestName('Guest 4821') && !P.isGuestName(n),
    'isGuestName now describes the reserved FALLBACK namespace only — the ordinary minted name is deliberately not in it, so nothing may route on the name to decide who is a guest');
  ok(checkName('Nutkin').ok && checkName('Hazel').ok,
    'a normal name is untouched — reserving a prefix must not cost the names people actually want');

  // Direction 2: a guest cannot wear a real player's name, because a guest never SUPPLIES one.
  // Asserted against the source rather than by round trip: the claim is that the field does not
  // exist on this path at all, and an absent read is invisible to a behavioural test.
  const src = read('server/index.js');
  const branch = src.slice(src.indexOf('if (msg.guest) {'), src.indexOf('const name = normalizeName(msg.name);'));
  ok(branch.length > 0 && !/msg\.name/.test(branch) && !/msg\.pass/.test(branch),
    'THE POINT: the guest branch never reads msg.name or msg.pass — a client that sends {guest:true, name:"Nutkin"} does not get to be Nutkin, because that field is never looked at');
  ok(/chargePreAuthAttempt\(nowMs, 'joinfail'\)/.test(branch),
    'the guest branch charges the SHARED pre-auth budget (contract 7, pinned here at the source too)');
  ok(!/game\.shouldFound\(/.test(branch) && !/game\.grantDev\(/.test(branch),
    'the guest branch never CALLS the founder grant — an anonymous stranger must never inherit editor powers on an ownerless world');

  // Uniqueness under repetition, and the exhaustion path.
  const seen = new Set();
  for (let i = 0; i < 200; i++) seen.add(P.makeGuestName(seen));
  ok(seen.size === 200 && !seen.has(''),
    '200 names minted in a row are all distinct — makeGuestName honours the `taken` set rather than trusting the dice');
  ok([...seen].every((x) => MINTED.test(x) && x.length <= 16),
    '…and all 200 are the minted shape and inside the 16-char ceiling, suffixed ones included');
}

console.log('\n— makeGuestCharacter does not touch the store (the whole feature, in one assertion) —');
{
  const before = P.characterCount();
  const g = P.makeGuestCharacter({ fur: 3 });
  const after = P.characterCount();
  ok(after === before, `THE POINT: minting a guest leaves characterCount unchanged (${before} → ${after}) — characters.json is JSON.stringify of that very map, so a record that is not in it cannot be written by ANY flush path`);
  ok(!P.getCharacter(g.name), '…and the name cannot be looked up afterwards — there is nothing there to find');
  ok(g.guest === true, 'the record is flagged guest:true, so every downstream gate reads a boolean rather than parsing the name');
  ok(!('passHash' in g) && !('salt' in g) && !('pv' in g),
    'it carries NO credential half at all — that is the structural reason it can never be mistaken for a loginnable account');

  // Same starting character as a real new account — asserted field by field, because "a guest
  // plays the real first hour" is the product claim and a drifted default would break it silently.
  ok(g.zone === 'firsthollow', 'spawns in the tutorial nook, exactly like a new account');
  ok(g.level === 1 && g.xp === 0 && g.acorns === 0 && g.chapter === 0,
    'level 1, no xp, no acorns, chapter 0 — the same first quests are offered');
  // ACT III FOLD bumped the freshSave stamp to questV 2 (Old Mast's chain became chapters 13-17).
  // A guest is a freshSave that never persists, so "current" is the only correct value here: a
  // guest stamped 1 would be re-migrated on every socket for a fold that cannot apply to them.
  ok(g.questV === 2 && g.depthsV === 1,
    'carries the current save-migration stamps, so nothing mistakes a guest for a legacy record mid-session');
  ok(Array.isArray(g.inv) && g.inv.length === 20 && g.bagSlots === 20,
    'and the same starting bag');
  ok(typeof g.look === 'object' && g.look.fur === 3,
    'the look the client rolled is sanitized and kept — one randomizer (title.js randomLook), not a second server-side RNG');

  // PROVEN FAIL — the obvious implementation, and why it is not this one.
  const naiveBefore = P.characterCount();
  await P.authenticate('Throwawayx1', 'longenough1', { fur: 1 });
  ok(P.characterCount() === naiveBefore + 1,
    'PROVEN FAIL: the naive "just make a random throwaway ACCOUNT" approach adds a record to the store — that record is in characters.json forever, and a world would accrete one per curious visitor');
}

// ===========================================================================
// The real-server half. Free ports from test/_server.mjs (this suite used to march up from 8950).
// ===========================================================================
const servers = [];
async function startServer(extraEnv = {}, tag = '') {
  const { port, nonce, env: portEnv } = await allocate();
  const dataDir = extraEnv.DATA_DIR || `${sqwTmpdir()}/sqw-guest-${process.pid}-${port}`;
  if (!extraEnv.DATA_DIR) {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const srv = spawn('node', ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, ...portEnv, ...extraEnv, DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { port, nonce, dataDir, srv, tag, err: '', out: '', exit: null };
  srv.stderr.on('data', (d) => { state.err += d; });
  srv.stdout.on('data', (d) => { state.out += d; });
  srv.on('exit', (code) => { state.exit = code; });
  servers.push(state);
  return state;
}
function cleanup(s, { keepData = false } = {}) {
  try { s.srv.kill(); } catch { /* already gone */ }
  if (!keepData) { try { fs.rmSync(s.dataDir, { recursive: true, force: true }); } catch { /* best-effort */ } }
}
const GET = (port, p) => new Promise((res) => {
  http.get({ host: '127.0.0.1', port, path: p }, (r) => {
    let b = '';
    r.on('data', (c) => (b += c));
    r.on('end', () => { let json = null; try { json = JSON.parse(b); } catch { /* not JSON */ } res({ status: r.statusCode, body: b, json }); });
  }).on('error', () => res({ status: 0, body: '', json: null }));
});
// The boot wait lives in test/_server.mjs now, because it is the one place that can tell OUR child
// from anything else that happens to be listening: the helper hands the child a per-run TEST_NONCE,
// server/index.js echoes it on /healthz, and a response without it is refused by name. "A /healthz
// answered" was never enough on its own, which is what PR #136 cost us on port 9000.

// A live session held open, so a test can play as a guest rather than merely join as one.
// `frames` keeps everything received; helpers wait for a specific type with a deadline.
function openSession(port, joinPayload) {
  const s = {
    ws: new WebSocket(`ws://127.0.0.1:${port}`),
    frames: [],
    closed: null,
    send(o) { try { s.ws.send(JSON.stringify(o)); } catch { /* closing */ } },
    seen(pred) { return s.frames.filter(pred); },
    async wait(pred, ms = 6000) {
      for (let i = 0; i < ms / 50; i++) {
        const hit = s.frames.find(pred);
        if (hit) return hit;
        if (s.closed !== null) return null;
        await sleep(50);
      }
      return null;
    },
    close() { try { s.ws.close(); } catch { /* already closing */ } },
  };
  s.ws.on('open', () => s.send(joinPayload));
  s.ws.on('message', (raw) => { try { s.frames.push(JSON.parse(raw.toString())); } catch { /* non-JSON */ } });
  s.ws.on('close', (code) => { s.closed = code; });
  s.ws.on('error', () => { s.closed = s.closed ?? -1; });
  return s;
}
const joinGuest = (port, extra = {}) => openSession(port, { t: 'join', guest: true, look: { fur: 2 }, ...extra });
const joinReal = (port, name, pass, extra = {}) => openSession(port, { t: 'join', name, pass, look: { fur: 1 }, ...extra });

// One pre-auth round trip — the first terminal frame, whatever it is, so a refusal and a success
// are compared on equal terms.
function preAuth(port, payload, { waitMs = 8000 } = {}) {
  return new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    let settled = false;
    const done = (v) => { if (settled) return; settled = true; clearTimeout(timer); try { ws.close(); } catch { /* closing */ } res(v); };
    const timer = setTimeout(() => done({ t: 'TIMEOUT' }), waitMs);
    ws.on('open', () => ws.send(JSON.stringify(payload)));
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t === 'welcome' || m.t === 'joinfail') done(m);
    });
    ws.on('close', (code) => done({ t: 'CLOSED', code }));
    ws.on('error', () => done({ t: 'ERROR' }));
  });
}

// A guest FLOOD, in the shape it actually takes: connect → join → disconnect, over and over, one
// socket per guest. That is the only shape available — a socket that has joined has a playerId, so
// the `msg.t === 'join' && !playerId` branch is closed to it and a second join down the same
// socket is simply ignored. Which means the per-SOCKET half of the budget is unreachable by a
// successful guest, and the window that actually bounds this attack is the per-IP one (H2b) —
// exactly the churn guard it was written for.
async function guestFlood(port, n) {
  const results = [];
  for (let i = 0; i < n; i++) results.push(await preAuth(port, { t: 'join', guest: true, look: {} }, { waitMs: 5000 }));
  return results;
}

// ===========================================================================
// 2 + 3 + 4. THE MAIN WORLD — zero persistence, real play, save refused
// ===========================================================================
console.log('\n— a guest plays the real game (an ordinary open world) —');
const W = await startServer({ ADMIN_TOKEN: '', CAP_LOOPBACK: '0' }, 'main');
if (!(await waitReady(W))) { console.log('GUEST FAIL (the main server never came up)'); servers.forEach((s) => cleanup(s)); process.exit(1); }

const CHARS = path.join(W.dataDir, 'characters.json');
let baselineBytes = null;
{
  // A REAL account first, so characters.json exists and is non-empty. A byte-comparison against an
  // absent file would pass for the wrong reason — "nothing was written" is trivially true when
  // there was never anything to write. This is the honest version: a populated store, untouched.
  const real = joinReal(W.port, 'Nutkin', 'longenough1');
  const w = await real.wait((m) => m.t === 'welcome');
  ok(!!w && w.you.name === 'Nutkin', 'a REAL account joins normally — the existing login path is untouched');
  ok(w && w.guest === undefined,
    'a real player\'s welcome carries NO `guest` field at all (undefined is dropped by JSON.stringify), so the frame is byte-identical to the one this server sent before the feature existed');
  real.send({ t: 'save' });
  await sleep(400);
  real.close();
  await sleep(600);
}
// Force the store to disk so there is a settled file to compare against. The 20s autosave is too
// slow for a test's lifetime; /save + a leaveWorld flush plus a moment is what actually lands it.
for (let i = 0; i < 60 && !fs.existsSync(CHARS); i++) await sleep(100);
ok(fs.existsSync(CHARS), 'characters.json exists and holds the real account — the baseline is a POPULATED store, not an absent file');
baselineBytes = fs.readFileSync(CHARS);
const baselineCount = ((await GET(W.port, '/healthz')).json || {}).characterCount;

let guestName = '';
let guestOffer = null;
{
  const g = joinGuest(W.port);
  const w = await g.wait((m) => m.t === 'welcome');
  ok(!!w, 'THE POINT: a guest joins with NO name and NO password — one message, no form, no account');
  guestName = w ? w.you.name : '';
  ok(w && w.guest === true, 'the welcome says `guest:true` — the client learns its state from the SERVER, never from what it asked for');
  ok(MINTED.test(guestName), `…under a server-minted sqwirl name ("${guestName}") — two words, and a number only if one was needed`);
  ok(w && w.zone && w.zone.id === 'firsthollow', 'and lands in the tutorial nook — the same start a new account gets');
  ok(w && w.stats.level === 1 && w.stats.acorns === 0, 'at level 1 with an empty purse — no shortcuts, it is the real first hour');
  ok(w && w.you.look && typeof w.you.look.fur === 'number', 'wearing the randomized look the client rolled through the creator\'s own randomizer');
  ok(w && (!w.editor || !w.editor.owner), 'and with NO editor access — an anonymous stranger never gets the level editor');

  let gx = w ? w.you.x : 0;
  const gz = w ? w.you.z : 0;
  for (let i = 0; i < 8; i++) {
    gx += 0.6;
    g.send({ t: 'm', d: [gx, gz, 0, 1, 0, 0] });
    await sleep(80);
  }
  const moved = await g.wait((m) => m.t === 'quests' && (m.active || []).some((q) => q.id === 'tutMove' && q.n >= 1));
  ok(!!moved, 'MOVEMENT WORKS, and the server saw it: a real {t:\'m\'} leg advances the movement beat to 1/4 over the wire');
  await sleep(300);
  g.send({ t: 'chat', text: 'hello from a guest', scope: 'local' });
  const chat = await g.wait((m) => m.t === 'chat' && m.text === 'hello from a guest');
  ok(!!chat && chat.name === guestName,
    'CHAT WORKS — the line comes back under the minted name');
  // THE NAMEPLATE'S HALF of the same fact. The plate over a guest's head is drawn by every OTHER
  // client, off publicPlayer — so the flag has to be on that payload, not only on the welcome
  // (which describes you). Without this the leaf would be invisible on exactly the squirrels it
  // exists to mark. Read off the guest's OWN welcome.you, which is the same publicPlayer shape.
  ok(!!w && w.you && w.you.guest === true,
    'THE NAMEPLATE: publicPlayer carries `guest:true` — that payload is what every other client spawns a remote squirrel from, so it is the only thing that can put the 🍃 leaf on the plate above their head');
  ok(!!chat && chat.guest === true,
    '…and it CARRIES `guest:true` on the wire, which is what the 🍃 leaf beside the name is drawn from. It has to ride the message rather than be looked up locally, because a global line crosses zones and the receiver may never have spawned the sender');
  // QUESTS. The claim worth pinning is "the same first quests as a new account", and the honest
  // way to pin it is a COMPARISON rather than a single accept: the tutorial quest is handed over
  // through Burrnip's proximity-gated dialogue, and a brand-new REAL account behaves identically
  // to a guest when a bare {t:'qaccept'} is thrown at it from across the nook (verified — the
  // no-op is the quest flow, not the guest flow). So the guest's offer is compared to a fresh
  // account's offer, field for field, which is a stronger statement than "an accept succeeded":
  // it fails if a guest is ever routed to a different quest, a different giver, or none at all.
  // TUTORIAL ONBOARDING §2.2: there is no unprompted dialog any more — the chain's first beat is
  // force-accepted at spawn, so what a guest is handed is an OBJECTIVE, not a window. The
  // comparison below is re-pointed at the frame that now carries it: the active ids plus the
  // chapter position. That is a stronger statement than the old one for the same reason it was
  // written as a comparison in the first place — it fails the moment a guest is routed to a
  // different chain, a different beat, or none at all.
  const qframe = await g.wait((m) => m.t === 'quests' && m.markers && Object.keys(m.markers).length > 0
    && (m.active || []).some((q) => q.id === 'tutMove'));
  ok(!!qframe && (qframe.active || []).some((q) => q.id === 'tutMove'),
    'the nook hands the guest the FIRST TUTORIAL BEAT unprompted, exactly as it does a new account');
  ok(!!qframe && Object.values(qframe.markers).includes('active') && !Object.values(qframe.markers).includes('avail'),
    '…with a live quest marker on the warden, so the guest is playing the game rather than a demo of it');
  guestOffer = qframe ? { active: (qframe.active || []).map((q) => q.id).sort(), chapter: qframe.chapter, chapters: qframe.chapters } : null;

  // SAVE IS REFUSED.
  const toastsBefore = g.seen((m) => m.t === 'toast').length;
  g.send({ t: 'save' });
  await sleep(500);
  const refusal = g.seen((m) => m.t === 'toast' && /guest/i.test(m.msg || '')).pop();
  ok(!!refusal && !/Progress saved/i.test(refusal.msg || ''),
    `THE POINT: {t:'save'} from a guest is REFUSED with an honest explanation, never confirmed ("${refusal ? refusal.msg : 'no toast'}")`);
  ok(g.seen((m) => m.t === 'toast' && /Progress saved/i.test(m.msg || '')).length === 0 && g.seen((m) => m.t === 'toast').length > toastsBefore,
    '…and the "💾 Progress saved" confirmation is never sent — a guest must not be told a lie that reads exactly like success');

  g.close();
  await sleep(800);
}


console.log('\n— ZERO PERSISTENCE: the byte-identical proof —');
{
  const afterBytes = fs.readFileSync(CHARS);
  ok(afterBytes.equals(baselineBytes),
    'THE POINT: characters.json is BYTE-IDENTICAL before and after a full guest session — joined, moved, chatted, took a quest, disconnected, and the store on disk did not change by one byte');
  const h = (await GET(W.port, '/healthz')).json || {};
  ok(h.characterCount === baselineCount,
    `…and the in-process character count is unchanged (${baselineCount} → ${h.characterCount}) — the file proves what shipped, the count proves why: the record was never in the map the file is stringified from`);
  // Searched for the ACTUAL minted name rather than for a prefix: the name is now an ordinary
  // sqwirl name, so "no 'Guest ' in the file" would pass vacuously and prove nothing.
  ok(!!guestName && !afterBytes.toString('utf8').includes(guestName),
    `…and the guest's own name ("${guestName}") appears nowhere in the store, so no export, backup or /admin listing can carry it either`);
  ok(!fs.existsSync(CHARS + '.bak') || !fs.readFileSync(CHARS + '.bak', 'utf8').includes(guestName),
    'nor in the .bak the atomic write keeps beside it — the one place a "we only checked the main file" bug would hide');

  // …and the AUTOSAVE LOOP, which is the one that would have got away with it. It marks the store
  // dirty whenever anyone is online and then stringifies + fsyncs the whole file — so a world
  // whose only occupants are guests would have paid a full store write every 20 s on behalf of a
  // population that contributes nothing to it, driven by a surface that needs no credential.
  // Asserted at the source rather than by waiting out a 20 s interval in a test.
  const idx = read('server/index.js');
  ok(!/if \(S\.players\.size > 0\) persistence\.markDirty\(\);/.test(idx) && /if \(persistentOnline > 0\) persistence\.markDirty\(\);/.test(idx),
    'THE POINT: the 20s autosave marks the store dirty only when a NON-GUEST is online — an anonymous visitor cannot schedule disk work at all, which is the same rule as leaveWorld\'s skipped flush and the reason a guest-only world writes nothing');
}

console.log('\n— the CONTROL, and the SAME first quests a brand-new account gets —');
{
  // Run AFTER the byte comparison, deliberately. A real new account on this very server must make
  // the store move — otherwise "the file did not change for a guest" would be a claim about a
  // frozen test harness rather than about guest play, and it would pass for the wrong reason.
  const fresh = joinReal(W.port, 'Freshleaf', 'longenough1');
  const fw = await fresh.wait((m) => m.t === 'welcome');
  const fq = await fresh.wait((m) => m.t === 'quests' && m.markers && Object.keys(m.markers).length > 0
    && (m.active || []).some((q) => q.id === 'tutMove'));
  const freshOffer = fq ? { active: (fq.active || []).map((q) => q.id).sort(), chapter: fq.chapter, chapters: fq.chapters } : null;
  ok(!!fw && fw.zone.id === 'firsthollow', 'a brand-new REAL account is the control: same nook, same start');
  ok(guestOffer !== null && JSON.stringify(freshOffer) === JSON.stringify(guestOffer),
    `THE POINT: the guest's first objective is IDENTICAL to a new account's — same beat, same chapter position (${JSON.stringify(guestOffer)}). "Just jump in" means the real game, and this line fails the moment a guest is routed anywhere else`);
  const h = (await GET(W.port, '/healthz')).json || {};
  ok(h.characterCount === baselineCount + 1,
    `CONTROL: the real account DID grow the store (${baselineCount} → ${h.characterCount}) — so "byte-identical for a guest" is a fact about guests, not about a test harness that never writes`);
  fresh.close();
  // leaveWorld marks dirty and calls scheduleSave, which coalesces to one write 2s later — so the
  // poll has to outlast that, not merely the socket close.
  // Watched by its size and time, and read only once it has changed: on Windows a file that is open for reading cannot be
  // renamed over, so a poll that READ it ten times a second now and then made the server's own save fail (EPERM).
  const stamp = () => { try { const q = fs.statSync(CHARS); return `${q.mtimeMs}:${q.size}`; } catch { return ''; } };
  let seen = '';
  for (let i = 0; i < 80; i++) {
    const now = stamp();
    if (now && now !== seen) { seen = now; if (fs.readFileSync(CHARS, 'utf8').includes('Freshleaf')) break; }
    await sleep(100);
  }
  ok(fs.readFileSync(CHARS, 'utf8').includes('Freshleaf'),
    '…and reached the FILE, on the same server, in the same test — the exact thing the guest provably did not do');
}

console.log('\n— REGISTRATION WINS: a guest name is claimable, a real name is not guestable —');
{
  // THE DECISION, recorded here because it REVERSED when the names stopped being namespaced.
  // Under the old "Guest Hazel47" scheme a guest name could never be registered, because the
  // whole namespace was reserved. Under "MossyAcorn" it can be, and that is deliberate:
  //   · refusing it would make guest sessions a SQUATTING TOOL. Joining as a guest costs nothing
  //     and needs no name, so anyone could cycle sessions and hold names hostage.
  //   · the pool is FINITE (3600 bases). Live guests would make a slice of the nicest names in
  //     the game randomly, invisibly unregisterable.
  //   · there is nothing durable to defend. A guest record is not in `characters`; the ACCOUNT is
  //     the accountable, permanent thing and it should win.
  // What stops the impersonation going the other way is unchanged and is asserted below: a later
  // guest can never be handed a registered name, because the minter checks the store.
  const claim = await preAuth(W.port, { t: 'join', name: guestName, pass: 'longenough1', look: {} });
  ok(claim.t === 'welcome' && claim.you && claim.you.name === guestName,
    `THE DECISION: "${guestName}" — a name a guest was using this session — CAN be registered as a real account. Registration wins; the guest keeps their session name, and nothing of theirs persists anyway`);

  // The loop that closes it — "once it is an account, the minter never hands it out again" — is
  // asserted in test/guestnames.mjs, in-process, against a store this process actually owns. It
  // cannot be asserted from here: makeGuestName reads THIS process's `characters` map, and the
  // account above was created inside the spawned server's.

  const impostor = await preAuth(W.port, { t: 'join', guest: true, name: 'Nutkin', pass: 'longenough1', look: {} });
  ok(impostor.t === 'welcome' && impostor.you.name !== 'Nutkin' && MINTED.test(impostor.you.name),
    `THE POINT (the other direction): a guest join carrying name:"Nutkin" is served a MINTED name ("${impostor.you && impostor.you.name}") — the real account's name is not readable on this path, so it cannot be worn`);
}

console.log('\n— the social verbs a guest does not get —');
{
  const real = joinReal(W.port, 'Nutkin', 'longenough1');
  const rw = await real.wait((m) => m.t === 'welcome');
  const g = joinGuest(W.port);
  const gw = await g.wait((m) => m.t === 'welcome');
  ok(!!rw && !!gw, 'a real player and a guest are both in the world');

  // TRADE — refused in BOTH directions, which is two separate gates and needs two assertions.
  g.send({ t: 'trade', a: 'req', name: 'Nutkin' });
  const gTrade = await g.wait((m) => m.t === 'toast' && /trade/i.test(m.msg || ''), 2500);
  ok(!!gTrade && !real.seen((m) => m.t === 'trade').length,
    'a guest cannot OPEN a trade — items would move permanently into a character that evaporates, which is a one-way sink wearing the clothes of an exchange');
  real.send({ t: 'trade', a: 'req', name: gw.you.name });
  const rTrade = await real.wait((m) => m.t === 'toast' && /guest/i.test(m.msg || ''), 2500);
  ok(!!rTrade && !g.seen((m) => m.t === 'trade' && m.k === 'req').length,
    '…and a real player cannot open one AT a guest either — without this the guest is sent an invite the server will refuse, which reads to both players as a bug rather than a rule');

  // PARTY — asymmetric on purpose: no invites OUT, invites IN are honoured.
  g.send({ t: 'party', a: 'invite', name: 'Nutkin' });
  const gParty = await g.wait((m) => m.t === 'toast' && /invite/i.test(m.msg || ''), 2500);
  ok(!!gParty && !real.seen((m) => m.t === 'party' && m.k === 'invite').length,
    'a guest cannot PUSH a party invite at a stranger — an unsolicited message from a consequence-free identity is exactly the lever to withhold');
  real.send({ t: 'party', a: 'invite', name: gw.you.name });
  const inv = await g.wait((m) => m.t === 'party' && m.k === 'invite', 3000);
  ok(!!inv,
    'THE ASYMMETRY: a REAL player CAN invite a guest — that is consent freely given, and blocking it would make guests unable to do the one thing the game is for');
  g.send({ t: 'party', a: 'accept' });
  const st = await g.wait((m) => m.t === 'party' && m.k === 'state', 3000);
  ok(!!st && st.members.length === 2, '…and the guest can accept and play in the party');

  // CARVING — the one authoring surface refused, because it is the one that outlives the session.
  g.send({ t: 'carveDo', text: 'a guest was here' });
  const carve = await g.wait((m) => m.t === 'toast' && /carve/i.test(m.msg || ''), 2500);
  ok(!!carve, 'a guest cannot carve the Oak — a 24-slot ring in drey.json, read by everyone, signed by a name that will not exist in ten minutes');

  // WHISPER — allowed, deliberately.
  g.send({ t: 'whisper', to: 'Nutkin', text: 'psst' });
  const heard = await real.wait((m) => m.t === 'whisper' && m.text === 'psst', 3000);
  ok(!!heard && heard.name === gw.you.name,
    'WHISPER IS ALLOWED: it runs the same word filter, the same 600ms budget and the same mute list public chat does, and blocking it would only push the same conversation into global chat');

  // ADMIN — never.
  g.send({ t: 'admintp', name: 'Nutkin' });
  await sleep(600);
  const tp = g.seen((m) => m.t === 'toast' && /teleport/i.test(m.msg || ''));
  ok(tp.length === 0 || /Only the world owner/i.test(tp[0].msg),
    '/tpto is never a guest\'s to use — canAdminTeleport refuses on the explicit guest flag, not on a name-string check');

  // CLEAN DISCONNECT — the players map, the zone roster and the party all release.
  const before = ((await GET(W.port, '/healthz')).json || {}).players;
  g.close();
  await sleep(1200);
  const after = ((await GET(W.port, '/healthz')).json || {}).players;
  ok(after === before - 1, `the players map releases the slot on disconnect (${before} → ${after})`);
  ok(!!real.seen((m) => m.t === 'pl' && m.id === gw.id).length,
    '…the zone roster drops them too — every other player in the zone is told to remove the actor, so no ghost is left standing in the nook');
  ok(!!real.seen((m) => m.t === 'party' && m.k === 'left').length,
    '…and the party is torn down rather than left holding a dead member id');
  const afterBytes = fs.readFileSync(CHARS);
  ok(afterBytes.equals(baselineBytes) || afterBytes.toString('utf8').indexOf(gw.you.name) === -1,
    'and after all of that — a party, a whisper, a refused trade — the store still carries no trace of the guest');

  real.close();
  await sleep(400);
}

// ===========================================================================
// 5. THE CAP — a guest is a player, and pays a player's rent
// ===========================================================================
console.log('\n— guests count toward MAX_PLAYERS (no back door around capacity) —');
{
  // MAX_SOCKETS and MAX_UNAUTH_SOCKETS are pinned, not left to derive. Both default off
  // MAX_PLAYERS (`MAX_SOCKETS || MAX_PLAYERS * 2`, then `MAX_UNAUTH_SOCKETS || ceil/2`), so the
  // MAX_PLAYERS=1 this section needs in order to fill a world with one guest also collapses the
  // socket ceiling to 2 and the unauthenticated ceiling to 1 — and THAT is a different gate, one
  // zone earlier in the join path (server/index.js:935, at 'connection', before a byte is read).
  //
  // The refusals below arrive on separate sockets that each close as soon as they are answered,
  // and a WebSocket close is a handshake: the socket stays in `wss.clients` until the close frame
  // round-trips. So with a ceiling of 2 the NEXT attempt raced the previous one's drain and was
  // shed at the door with 4029 'server full' instead of reaching the capacity check at all — a
  // CLOSED frame where the assertion wanted a joinfail. Measured 8 fails / 12 on a loaded box.
  //
  // The server is right: MAX_SOCKETS is deliberate load-shedding with headroom PROPORTIONAL to
  // MAX_PLAYERS (2x, "for login screens + reconnect races"), which at the real default of 100 is
  // 100 spare sockets. It is this section's artificially tiny world that makes the proportion
  // absurd. So pin the two socket ceilings out of the way and let the only cap under test be the
  // one this section is about. The socket ceilings have their own coverage — smoke.mjs's DOS-2b
  // block drives them directly with MAX_UNAUTH_SOCKETS=2 — and scripts/soak.mjs pins the same two
  // env vars for the same reason.
  const cap = await startServer({ MAX_PLAYERS: '1', MAX_SOCKETS: '64', MAX_UNAUTH_SOCKETS: '64', ADMIN_TOKEN: '' }, 'cap');
  if (await waitReady(cap)) {
    const first = joinGuest(cap.port);
    ok(!!(await first.wait((m) => m.t === 'welcome')), 'the first guest takes the world\'s only slot');
    const second = await preAuth(cap.port, { t: 'join', guest: true, look: {} });
    ok(second.t === 'joinfail' && /full/i.test(second.reason || ''),
      'THE POINT: a second guest is refused for CAPACITY — "no account required" is not a way past MAX_PLAYERS');
    const realToo = await preAuth(cap.port, { t: 'join', name: 'Latecomer', pass: 'longenough1', look: {} });
    ok(realToo.t === 'joinfail' && /full/i.test(realToo.reason || ''),
      '…and the guest occupying it blocks a REAL login exactly as another player would — one slot is one slot, whoever is standing in it');
    const h = (await GET(cap.port, '/healthz')).json || {};
    ok(h.players === 1 && h.cap === 1,
      '/healthz counts the guest in `players` — the population a host reads, and the number a monitor pages on, includes them');
    first.close();
    await sleep(800);
    const nowFree = await preAuth(cap.port, { t: 'join', name: 'Latecomer', pass: 'longenough1', look: {} });
    ok(nowFree.t === 'welcome', '…and the slot is genuinely released when they leave, not merely leaked');
  } else { ok(false, 'the capacity server never came up'); }
  cleanup(cap);
}

// ===========================================================================
// 6. THE LOCKED WORLD
// ===========================================================================
console.log('\n— a locked world admits no guests —');
{
  const locked = await startServer({ SERVER_PASSWORD: 'acorns', ADMIN_TOKEN: '' }, 'locked');
  if (await waitReady(locked)) {
    const barred = await preAuth(locked.port, { t: 'join', guest: true, look: {} });
    ok(barred.t === 'joinfail' && barred.code === 'worldpass',
      'THE POINT: a guest join with no world password is refused by the WORLD gate — a door key that everyone except the anonymous has to present is not a door key');
    const wrong = await preAuth(locked.port, { t: 'join', guest: true, wp: 'hazel', look: {} });
    ok(wrong.t === 'joinfail' && wrong.code === 'worldpass',
      '…and a wrong one is refused identically, with the same code the client re-prompts on');
    const inWith = await preAuth(locked.port, { t: 'join', guest: true, wp: 'acorns', look: {} });
    ok(inWith.t === 'welcome' && MINTED.test(inWith.you.name),
      'and a guest who HAS the password plays — a private world can still say "bring a friend, they don\'t need an account"');
    // The ordering claim, at the source: capacity and the world gate both precede the guest branch.
    const src = read('server/index.js');
    const joinIdx = src.indexOf("if (msg.t === 'join' && !playerId)");
    const capIdx = src.indexOf('S.players.size >= MAX_PLAYERS', joinIdx);
    const wpIdx = src.indexOf('WORLD_PASSWORDED && !checkWorldPass(msg.wp)', joinIdx);
    const guestIdx = src.indexOf('if (msg.guest) {', joinIdx);
    ok(capIdx > joinIdx && wpIdx > capIdx && guestIdx > wpIdx,
      'ORDER PINNED AT THE SOURCE: capacity, then the world password, THEN the guest branch — moving the guest branch above either of those would silently reopen both holes, and this line is what fails if anyone does');
  } else { ok(false, 'the locked server never came up'); }
  cleanup(locked);
}

// ===========================================================================
// 7. THE SHARED PRE-AUTH BUDGET
// ===========================================================================
console.log('\n— guest creation is throttled on the SAME budget a login flood spends —');
{
  // Tiny limits + CAP_LOOPBACK=1 so the per-IP window applies to 127.0.0.1 and the refusals land
  // inside a test's lifetime rather than after a real 60s window (the AD-4 discipline).
  const thr = await startServer({ JOIN_ATTEMPTS_PER_IP_MIN: '4', CAP_LOOPBACK: '1', MAX_CONN_PER_IP: '40', ADMIN_TOKEN: '' }, 'throttle');
  if (await waitReady(thr)) {
    const flood = await guestFlood(thr.port, 8);
    const admitted = flood.filter((m) => m.t === 'welcome').length;
    const refused = flood.filter((m) => m.t === 'joinfail' && /Too many attempts/i.test(m.reason || ''));
    ok(admitted > 0, `the first few guests are admitted normally (${admitted} of 8) — the throttle is a bound, not a wall`);
    ok(refused.length > 0,
      `THE POINT: a per-IP guest flood is REFUSED once the window is spent (${refused.length} of 8 turned away) — the connect→join→disconnect churn that resets every per-socket counter is exactly what the H2b per-IP window exists to catch, and a guest join pays into it`);

    // The claim that makes it ONE budget rather than two: having spent the window on GUESTS, a
    // LOGIN from the same address is refused too. Two counters would leave this one wide open, and
    // that is precisely the "rotate between the surfaces" attack the shared budget exists to stop.
    const login = await preAuth(thr.port, { t: 'join', name: 'Sneaky', pass: 'longenough1', look: {} });
    ok(login.t === 'joinfail' && /Too many attempts/i.test(login.reason || ''),
      `THE POINT: after a guest flood spends the window, a LOGIN from the same address is refused too ("${login.reason}") — that is what proves ONE shared budget rather than two, so rotating between the surfaces buys an attacker nothing`);

    // …and the converse, on a fresh world: a LOGIN flood closes the door on guests.
    const thr2 = await startServer({ JOIN_ATTEMPTS_PER_IP_MIN: '4', CAP_LOOPBACK: '1', ADMIN_TOKEN: '' }, 'throttle2');
    if (await waitReady(thr2)) {
      for (let i = 0; i < 6; i++) await preAuth(thr2.port, { t: 'join', name: `Wrongun${i}`, pass: 'x', look: {} }, { waitMs: 4000 });
      const guestAfter = await preAuth(thr2.port, { t: 'join', guest: true, look: {} });
      ok(guestAfter.t === 'joinfail' && /Too many attempts/i.test(guestAfter.reason || ''),
        '…and symmetrically: a LOGIN flood closes the door on guests too. The budget is shared in BOTH directions, which is the only version of "shared" that means anything');
    } else { ok(false, 'the second throttle server never came up'); }
    cleanup(thr2);

    const src = read('server/index.js');
    ok(!/guestCreations|guestAttempts|guestsByIp/.test(src),
      'and there is no separate guest counter anywhere in the file — a second window would BE the second free allowance this whole section exists to rule out');
    ok(!/acctCreations\.(get|set)[\s\S]{0,200}msg\.guest/.test(src),
      '…nor is a guest charged to the H5 new-ACCOUNT-per-hour bucket: that window is priced for a record write plus a scrypt, and a guest does neither — sharing it would let a guest flood lock a whole CGNAT out of making real accounts');
  } else { ok(false, 'the throttle server never came up'); }
  cleanup(thr);
}

// ===========================================================================
// The client half, pinned against the source (a DOM flow, like loginflow/worldpass do it)
// ===========================================================================
console.log('\n— the client contract —');
{
  const net = read('public/js/net.js');
  ok(/const cred = c\.guest \? \{ guest: true \} : \{ name: c\.name, pass: c\.pass \};/.test(net),
    'the guest join sends NO name and NO pass field at all — empty strings would be a real join attempt at a 0-character name, which is a different and failing server path');
  ok(/withWorldPass\(\{ t: 'join', \.\.\.cred, look: c\.look \}\)/.test(net),
    '…spread into the SAME `withWorldPass({ t: \'join\' …})` literal test/worldpass.mjs counts, so `wp` still rides a guest join AND that suite\'s "both pre-auth sockets carry it" check still has something to find');
  ok(/isGuest = !!msg\.guest/.test(net),
    'the session\'s guest state is latched off the SERVER\'s welcome, never off what the client asked for — only the server knows whether it honoured the request');
  ok(/if \(isGuest && obj && obj\.t === 'save'\) return;/.test(net),
    'the client drops {t:\'save\'} in netSend — the one chokepoint every caller funnels through, including the ⚙ menu item that lives in another module');
  ok(/if \(msg\.you\.look && !isGuest\)/.test(net) && /msg\.you\.name && !isGuest/.test(net),
    'and writes NOTHING device-local for a guest — a junk `squirrelLooks` entry per visit, or a `squirrelName` with no account behind it, would strand a returning player on a login form that can never succeed');
  const guestClose = net.slice(net.indexOf('if (isGuest) {'), net.indexOf('if (isGuest) {') + 700);
  ok(/creds = null/.test(guestClose) && !/scheduleReconnect/.test(guestClose),
    'a dropped guest session NEVER auto-reconnects: there is no credential to reconnect with, and a retry would mint a DIFFERENT guest — silently swapping somebody\'s sqwirl mid-session is worse than saying what happened');
  ok(net.indexOf('if (isGuest) {') < net.indexOf('if (ev && ev.code === 4100 && creds)'),
    '…and that branch sits ABOVE every reconnect path including the deploy-drain one, because it is a correctness rule and not a judgement call about whether a retry is worth it');

  const title = read('public/js/title.js');
  // The look is randomLook() — the SAME function the 🎲 Randomize button and a first-timer's
  // starting look call — UNLESS the visitor arrived on a `?look=` link from the landing site's
  // designer, in which case it is the sqwirl they already built (test/titlelook.mjs owns that
  // decoder and its clamping). Both branches, and only these two: the requirement was never
  // "always roll", it was "never a SECOND randomizer" — and a guest who designed a squirrel one
  // click ago wants that squirrel, not dice.
  ok(/net\.startConnection\(\{ guest: true, look: linkLook \? \{ \.\.\.linkLook \} : randomLook\(\) \}\)/.test(title),
    'the look is the arrival ?look= when there is one, else randomLook() — the same roll every other door uses, so a guest can never drift into looking like a different species');
  ok(/const linkLook = lookFromSearch\(/.test(title),
    '…and that arrival look is the decoder\'s clamped output, never the raw query string');
  ok(!/function randomGuestLook|Math\.random\(\) \* FUR_COLORS/.test(title),
    '…and there is no second randomizer anywhere in the file, which was the actual requirement');
  ok(/el\('mode-guest'\)\.addEventListener/.test(title) && /el\('guest-link'\)\.addEventListener/.test(title),
    'there are TWO doors — the chooser card and a link inside the creator — because chooseBootMode() sends a FIRST-TIME visitor straight past the chooser into `new` mode, which is exactly the player guest mode is for');
  ok(/el\('guest-link'\)\.style\.display = mode === 'new'/.test(title),
    '…and the creator\'s link shows in `new` only: the chooser already has the card, and a returning player in `load` has a real sqwirl');
  ok(!/passwordError\(.*guest|nameInput\.value/.test(title.slice(title.indexOf('async function startGuestGame'), title.indexOf('el(\'mode-guest\').addEventListener'))),
    'the guest path does not read the name or password fields — a player who was halfway through designing a sqwirl finds their work untouched when they come back');

  const html = read('public/index.html');
  ok(/id="mode-guest"/.test(html) && /id="guest-link"/.test(html) && /id="guest-badge"/.test(html),
    'the three elements exist in the served document');
  ok(/#guest-badge \{[\s\S]*?display: none;/.test(html),
    'the in-world badge is display:none in the STYLESHEET, so it can never flash for a normal player on a slow boot');
  ok(!/onclick=/.test(html.slice(html.indexOf('id="mode-guest"') - 400, html.indexOf('id="mode-guest"') + 400)),
    'and carries no inline handler — test/xss.mjs enforces zero of those repo-wide');
}

// ===========================================================================
console.log('');
servers.forEach((s) => cleanup(s));
if (failed) { console.log(`GUEST FAIL — ${failed} assertion(s)`); process.exit(1); }
console.log('GUEST OK');
process.exit(0);
