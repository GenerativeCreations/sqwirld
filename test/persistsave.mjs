// PERF-3 — the character-flush regression suite.
//
// The 20 s autosave loop now calls the ASYNC flush (persistence.saveAllAsync) so the write + fsync
// of the whole store — a cost that grows with the number of accounts EVER created and was measured
// at ~126 ms per flush at 20k accounts, i.e. 1-2 dropped ticks every 20 s, forever — no longer
// lands on the event loop the tick shares. The SIGTERM path deliberately still calls the
// SYNCHRONOUS saveAll(), because a shutdown flush that returns an unawaited promise is a
// data-loss bug.
//
// Making a durable write async is only safe if three things hold, and this file locks all three:
//   1. DURABILITY — the tmp → fsync → .bak → rename → dir-fsync chain is unchanged, so a crash or
//      an ENOSPC can never leave a torn characters.json. Proven by round-tripping the store
//      through a REAL fresh process (not just re-reading our own in-memory copy).
//   2. RETRY, NEVER DROP — a failed write re-marks the store dirty instead of silently losing it,
//      and leaves the previous good file completely untouched.
//   3. NO INTERLEAVING — two saves can never race each other into a corrupt or stale file. Both
//      directions are covered: a second async save while one is in flight, and (the dangerous one)
//      a synchronous shutdown flush landing in the middle of an async save.
//
// Run: node test/persistsave.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'persistsave-'));
process.env.DATA_DIR = DATA_DIR;

const persistence = await import('../server/persistence.js');

const FILE = path.join(DATA_DIR, 'characters.json');
const BAK = FILE + '.bak';
const ASYNC_TMP = FILE + '.atmp'; // mirrors persistence.js's ASYNC_TMP — deliberately a DIFFERENT
// path from atomicWrite's `${file}.tmp`, so the sync and async writers can never share a temp file.

let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failures++; };
const storeText = () => JSON.stringify([...persistence.allCharacters()]);
const onDisk = () => fs.readFileSync(FILE, 'utf8');

persistence.load();
await persistence.authenticate('Saveone', 'savepass-1', {});
await persistence.authenticate('Savetwo', 'savepass-2', {});
await persistence.authenticate('Savethree', 'savepass-3', {});

// ---------------------------------------------------------------------------
console.log('\n— durability: an async save is a complete, reloadable store —');
// ---------------------------------------------------------------------------
{
  persistence.markDirty();
  ok((await persistence.saveAllAsync()) === true, 'saveAllAsync reports a committed write');
  ok(persistence.saveState().dirty === false, '…and clears the dirty flag');
  ok(onDisk() === storeText(), 'the on-disk file is byte-identical to the live store');
  ok(!fs.existsSync(ASYNC_TMP), 'no temp file is left behind after a successful commit');

  // The real proof of durability: a SEPARATE process, with nothing in memory, loads the file back
  // and sees exactly the same accounts. This is what a redeploy actually does.
  const out = path.join(DATA_DIR, 'reload-probe.json'); // load() logs to stdout, so hand back a file
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    const p = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'server', 'persistence.js')).href)});
    p.load();
    fs.writeFileSync(${JSON.stringify(out)}, JSON.stringify([...p.allCharacters()].map((c) => [c.name, c.passHash, c.acorns])));
  `], { encoding: 'utf8', env: { ...process.env, DATA_DIR }, stdio: 'pipe' });
  const reloaded = fs.readFileSync(out, 'utf8');
  fs.unlinkSync(out);
  const expected = JSON.stringify([...persistence.allCharacters()].map((c) => [c.name, c.passHash, c.acorns]));
  ok(reloaded === expected, 'a FRESH process reloads the identical roster (names + passHashes + acorns)');

  // A second save must lay down the .bak of the previous good file — the fallback load() uses when
  // the live file is ever unreadable.
  persistence.markDirty();
  await persistence.saveAllAsync();
  ok(fs.existsSync(BAK), 'a subsequent save keeps a .bak of the previous good file');
  ok(JSON.parse(fs.readFileSync(BAK, 'utf8')).length === 3, '…and the .bak is itself a complete, parseable store');
}

// ---------------------------------------------------------------------------
console.log('\n— failure: retry, never drop; and never damage the good file —');
// ---------------------------------------------------------------------------
{
  const good = onDisk();
  // Force the tmp-file open to fail deterministically (EISDIR) — no chmod, so this behaves the same
  // for a root CI container as for a laptop.
  fs.mkdirSync(ASYNC_TMP);
  const target = [...persistence.allCharacters()][0];
  target.acorns = 4242;
  persistence.markDirty();
  ok((await persistence.saveAllAsync()) === false, 'a failed async save reports failure');
  ok(persistence.saveState().dirty === true, '…re-marks the store dirty so the next flush RETRIES it (never a silent drop)');
  ok(onDisk() === good, '…and leaves the previous good characters.json completely untouched');
  fs.rmdirSync(ASYNC_TMP);

  ok((await persistence.saveAllAsync()) === true, 'the retry on the next flush succeeds');
  ok(JSON.parse(onDisk()).some((c) => c.acorns === 4242), '…and the change that failed the first time is now persisted');
}

// ---------------------------------------------------------------------------
console.log('\n— no interleaving: the write-in-flight guard —');
// ---------------------------------------------------------------------------
{
  persistence.markDirty();
  const first = persistence.saveAllAsync(); // suspended at its first await (the tmp open)
  persistence.markDirty();                  // something changes mid-write
  const second = persistence.saveAllAsync();
  ok((await second) === false, 'a second async save is REFUSED while one is in flight (no two writers)');
  ok((await first) === true, 'the in-flight save completes normally');
  ok(persistence.saveState().dirty === true, 'the refused save leaves the store dirty, so the next 20s flush picks it up');
  ok(persistence.saveState().asyncSaveRunning === false, 'the in-flight guard is released once the save settles');
}

// ---------------------------------------------------------------------------
console.log('\n— no interleaving: a SYNCHRONOUS flush supersedes an in-flight async save —');
// ---------------------------------------------------------------------------
{
  // This is the dangerous ordering, and the reason the async save performs its rename inside ONE
  // uninterrupted synchronous block: SIGTERM arrives while a periodic save is mid-write, the
  // shutdown handler flushes synchronously, and the async save must NOT then commit its older
  // snapshot on top of the newer one.
  const target = [...persistence.allCharacters()][0];
  target.acorns = 100;
  persistence.markDirty();
  const inFlight = persistence.saveAllAsync(); // snapshots acorns=100, suspends at the tmp open

  target.acorns = 999;                         // newer state…
  persistence.markDirty();
  persistence.saveAll();                       // …committed synchronously, exactly like gracefulShutdown

  ok((await inFlight) === false, 'the in-flight async save stands down when a sync flush superseded it');
  const disk = JSON.parse(onDisk());
  ok(disk.find((c) => c.name === target.name).acorns === 999,
    'the file holds the NEWER synchronous write — the older async snapshot never lands on top of it');
  ok(!fs.existsSync(ASYNC_TMP), 'the superseded save cleans up its temp file');

  // …and the reverse ordering is a plain no-op rather than a double write: with nothing dirty, the
  // synchronous shutdown flush writes nothing at all.
  const before = onDisk();
  persistence.saveAll();
  ok(onDisk() === before, 'a sync flush with nothing dirty is a no-op (unchanged semantics)');
}

// ---------------------------------------------------------------------------
console.log('\n— the shutdown path still works exactly as index.js drives it —');
// ---------------------------------------------------------------------------
{
  // index.js's gracefulShutdown does markDirty() → saveAll() → saveWorld(), all synchronously,
  // because process.exit fires SHUTDOWN_GRACE_MS later. saveAll must therefore remain sync and
  // must still be complete by the time it returns.
  const target = [...persistence.allCharacters()][1];
  target.acorns = 777;
  persistence.markDirty();
  persistence.saveAll(); // returns only once the bytes are fsynced + renamed
  ok(JSON.parse(onDisk()).find((c) => c.name === target.name).acorns === 777,
    'saveAll() is fully synchronous — the data is on disk the instant it returns');
  ok(typeof persistence.saveAll() === 'undefined', 'saveAll() returns nothing to await (a shutdown flush must not be a promise)');
}

// ---------------------------------------------------------------------------
console.log('\n— O4: diskStats is memoized and never throws —');
// ---------------------------------------------------------------------------
{
  const d = await persistence.diskStats();
  ok(d === null || (typeof d.freeMb === 'number' && typeof d.pctFree === 'number'),
    `diskStats returns free/total/pct or null on an unsupported FS (got ${JSON.stringify(d)})`);
  ok((await persistence.diskStats()) === d, 'a repeat call inside the TTL returns the memoized object (no statfs amplification from /healthz)');
}

// ---------------------------------------------------------------------------
console.log('\n— PHASE 1D: the credential boundary partitions the record TOTALLY —');
// ---------------------------------------------------------------------------
//
// Shared login means moving the account half of a character record to a central store and leaving
// the game save per-world. The claim 1D makes is that the two halves are cleanly separable TODAY,
// in-process, with the on-disk shape unchanged — and the property that claim rests on is
// TOTALITY: every key of every record belongs to exactly one half, so nothing is dropped and
// nothing is duplicated when they are pulled apart and pushed back together.
//
// This is asserted rather than asserted-in-a-comment because the failure mode is silent. A new
// gameplay field lands on the save side automatically (anything not in CREDENTIAL_FIELDS is save,
// by definition), but a new CREDENTIAL added to a record without being added to the list would
// travel with the save half to every world — which is precisely the leak shared login exists to
// prevent, and nothing else in the suite would notice.
{
  const { splitRecord, mergeRecord, CREDENTIAL_FIELDS, CREDENTIAL_SECRETS } = persistence;

  // Round-trip every live record, including one carrying every optional credential field.
  const withEverything = persistence.getCharacter('Saveone');
  persistence.issueResumeToken(withEverything);           // → resumeHash
  persistence.issueResetCode('Saveone', 'Saveone');       // → resetCodeHash + resetCodeExpiresAt

  // Canonical form: sort the keys, so this compares CONTENT and not the order it happens to be
  // written in. Order is handled separately, immediately below, because the two claims are
  // different and only one of them is a correctness claim.
  const canon = (o) => JSON.stringify(Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]])));
  let allTotal = true;
  for (const c of persistence.allCharacters()) {
    const { credentials, save } = splitRecord(c);
    if (canon(mergeRecord(credentials, save)) !== canon(c)) allTotal = false;
  }
  ok(allTotal, 'split → merge reproduces every record exactly — no field dropped, none duplicated (the partition is TOTAL)');

  // KEY ORDER is normalized, not preserved, and that is a deliberate accepted cost rather than an
  // oversight. A record that gained a credential AFTER creation (issueResumeToken appends
  // resumeHash; a reset appends resetCodeHash) has that key at the END of the object; merging puts
  // the credentials back at the front, where a freshly-created record has always had them. So the
  // first boot after this change rewrites characters.json with credentials-first key order on
  // those records — once, then stable forever.
  //
  // Harmless because nothing reads this file positionally: load() parses it, exportAll spreads it,
  // restore writes it back. The alternative — threading the original key order through the split
  // — would buy byte-stability on one boot at the cost of making the boundary carry state, which
  // is exactly the kind of complexity that stops a refactor from being cheap.
  const { credentials, save } = splitRecord(withEverything);
  const fresh = persistence.getCharacter('Savethree'); // never had a resume token or a reset
  const { credentials: fc, save: fs2 } = splitRecord(fresh);
  ok(JSON.stringify(mergeRecord(fc, fs2)) === JSON.stringify(fresh),
    'a record whose credentials were all set at creation round-trips BYTE-identically (key order and all)');
  ok(Object.keys(mergeRecord(credentials, save)).slice(0, 4).join(',') === 'name,salt,passHash,pv',
    '…and one that gained a credential later is NORMALIZED to credentials-first, the same order creation produces');

  ok(CREDENTIAL_FIELDS.every((f) => !(f in save) || f === 'name'),
    'no credential field leaks into the save half…');
  ok(Object.keys(save).every((k) => k === 'name' || !CREDENTIAL_FIELDS.includes(k))
     && Object.keys(credentials).every((k) => CREDENTIAL_FIELDS.includes(k)),
    '…and the account half holds nothing but credentials');
  ok('name' in credentials && 'name' in save,
    '`name` is deliberately on BOTH sides — it is the account key AND the save\'s display name');
  ok(credentials.passHash && credentials.salt && credentials.resumeHash && credentials.resetCodeHash,
    'a record carrying every optional credential puts all of them on the account side');
  ok(save.acorns !== undefined && save.inv && save.quests && save.zone !== undefined,
    'the game save keeps everything the world needs');
  ok(CREDENTIAL_SECRETS.every((k) => CREDENTIAL_FIELDS.includes(k)),
    'CREDENTIAL_SECRETS (never exported) is a subset of the credential half, not a second list that can drift');

  // The boundary is exercised on every boot: load() sanitizes the SAVE half alone. If sanitizeChar
  // ever needed a credential, this would be where it showed up.
  const src = fs.readFileSync(path.join(ROOT, 'server', 'persistence.js'), 'utf8');
  ok(/splitRecord\(rec\)[\s\S]{0,200}sanitizeChar\(save\)/.test(src),
    'contract: load() runs sanitizeChar over the save half only — the split is exercised on every boot, not merely declared');
}

try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* best-effort */ }
if (failures) { console.log(`\nPERSISTSAVE: ${failures} failure(s)`); process.exit(1); }
console.log('\nPERSISTSAVE PASS');
