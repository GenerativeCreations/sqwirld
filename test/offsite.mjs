// OFFSITE BACKUP DRILL — the in-process nightly backup (server/offsite.js), proven without a
// network, a bucket, or a secret.
//
// The feature it guards replaced a GitHub Actions cron that stopped running for four months without
// anybody noticing. So the checks here are aimed at the ways THIS one could rot silently:
//
//   1. THE CIPHER. A backup nobody can decrypt is the failure the whole feature exists to prevent,
//      and it only shows up on the day of the restore. So the round trip is proven against a real
//      exportAll()-shaped fixture, and the refusals are proven too: a wrong passphrase, a flipped
//      ciphertext byte, and a TAMPERED HEADER (the scrypt cost lowered in the file) must all fail
//      rather than hand back plausible bytes.
//   2. THE SIGNATURE. SigV4 is hand-rolled here (no SDK — the repo has one dependency and this is
//      not the feature that changes that), and a wrong signature is a 403 from R2 at 06:17 UTC that
//      nobody is awake for. It is checked against AWS's OWN PUBLISHED VECTORS, both the GET and the
//      PUT example from the Signature Version 4 documentation, so the numbers are not ours to get
//      subtly wrong. Then the exact CANONICAL REQUEST for this job's real R2 virtual-host PUT is
//      asserted byte for byte, because when a signature mismatches, the canonical request is the
//      only artifact that says why.
//   3. THE CLOCK. The daily slot is one setTimeout computed from the next 06:17 UTC. The arithmetic
//      is checked across a UTC day boundary, at the boundary instant, and across a month and year
//      rollover, because "next 06:17" computed as "now + 24 h" drifts and "today at 06:17" fires in
//      the past.
//   4. THE BOOT PATH. A world with no backup configuration must still boot. A real server/index.js
//      is spawned with none of the five variables set, and /healthz must answer 200 with
//      backup.ok === false — not a missing key, not a crash.
//   5. THE JOB. A tiny local http server stands in for R2, recording every PUT / ListObjectsV2 /
//      DELETE it is handed. The whole job runs against it: the object lands, its bytes DECRYPT back
//      to the export, the bucket is pruned to the last 30 of this world's dailies, another world's
//      objects and the old gpg-era names are left alone, and the state file says so.
//
// No real network calls: every request goes to 127.0.0.1 on this suite's own port, and the only
// credentials are obvious fakes.
//
// Run: node test/offsite.mjs

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startServer, waitReady, healthz, reap } from './_server.mjs';
import * as offsite from '../server/offsite.js';

let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failures++; };
const eq = (a, b, msg) => ok(a === b, `${msg}${a === b ? '' : `  (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'offsite-'));
const PASSPHRASE = 'test-passphrase-not-a-real-one-0123456789abcdef';

// An exportAll()-shaped fixture: the keys the real payload carries, including the credential
// material that is the reason the file is encrypted at all.
const FIXTURE = {
  exportedAt: '2026-09-12T06:17:00.000Z',
  characters: [
    { name: 'Acorna', passHash: 'deadbeef', salt: 'c0ffee', x: 1.5, z: -2.25, zone: 'drey' },
    { name: 'Nutkin', passHash: 'feedface', salt: 'bada55', x: 0, z: 0, zone: 'oakheart' },
  ],
  devs: ['Acorna'],
  founder: { founder: 'Acorna' },
  levels: { testzone: { id: 'testzone', gen: 'custom' } },
  items: { items: [{ id: 'custom-1', name: 'Test Blade' }] },
  materials: { floor: [], struct: [] },
  assets: { assets: [] },
  itemicons: { 'custom-1': Buffer.from('not really a png').toString('base64') },
  metrics: [{ day: '2026-09-11', born: 3 }],
};
const FIXTURE_JSON = Buffer.from(JSON.stringify(FIXTURE), 'utf8');

// ---------------------------------------------------------------------------
console.log('\n1) encrypt / decrypt round trip');
// ---------------------------------------------------------------------------
{
  const enc = await offsite.encryptExport(FIXTURE_JSON, PASSPHRASE);
  ok(enc.subarray(0, 8).toString('ascii') === 'SQWIRLD1', 'the file starts with the SQWIRLD1 magic');
  eq(enc[8], 1, 'format version byte is 1');
  eq(enc.readUInt32BE(9), offsite.SCRYPT_N, 'the scrypt N used is written into the header');
  eq(enc.readUInt32BE(13), offsite.SCRYPT_R, 'the scrypt r used is written into the header');
  eq(enc.readUInt32BE(17), offsite.SCRYPT_P, 'the scrypt p used is written into the header');
  eq(enc.length, offsite.HEADER_LEN + FIXTURE_JSON.length, 'ciphertext is header + plaintext length (GCM is a stream cipher, no padding)');
  ok(!enc.subarray(offsite.HEADER_LEN).includes(Buffer.from('passHash')), 'the ciphertext does not contain "passHash" in the clear');
  ok(!enc.includes(Buffer.from(PASSPHRASE)), 'the file does not contain the passphrase anywhere');

  const back = await offsite.decryptBackup(enc, PASSPHRASE);
  ok(back.equals(FIXTURE_JSON), 'decrypt returns the exact plaintext bytes');
  const reparsed = JSON.parse(back.toString('utf8'));
  ok(JSON.stringify(reparsed) === JSON.stringify(FIXTURE), 'the decrypted JSON deep-equals the fixture export');
  eq(reparsed.characters[0].passHash, 'deadbeef', 'login continuity survives: passHash comes back intact');

  // Two backups of the SAME data must not be the same bytes — a reused salt or IV would be a real
  // cryptographic break, and it is the kind that looks like everything working.
  const enc2 = await offsite.encryptExport(FIXTURE_JSON, PASSPHRASE);
  ok(!enc.subarray(21, 49).equals(enc2.subarray(21, 49)), 'salt and IV are fresh per backup');
  ok(!enc.subarray(offsite.HEADER_LEN).equals(enc2.subarray(offsite.HEADER_LEN)), 'the same export encrypts to different ciphertext twice');

  const refuses = async (mutate, what) => {
    const bad = Buffer.from(enc);
    mutate(bad);
    try { await offsite.decryptBackup(bad, PASSPHRASE); ok(false, `refuses ${what}`); }
    catch { ok(true, `refuses ${what}`); }
  };
  await refuses((b) => { b[b.length - 1] ^= 0xff; }, 'a flipped ciphertext byte');
  await refuses((b) => { b[60] ^= 0xff; }, 'a flipped authentication tag');
  await refuses((b) => { b.writeUInt32BE(1024, 9); }, 'a tampered header (scrypt cost lowered in the file)');
  await refuses((b) => { b[25] ^= 0xff; }, 'a tampered salt');
  await refuses((b) => { b[0] = 0x58; }, 'a file with the wrong magic');
  await refuses((b) => { b[8] = 9; }, 'an unknown format version');
  try { await offsite.decryptBackup(enc.subarray(0, 40), PASSPHRASE); ok(false, 'refuses a truncated file'); }
  catch { ok(true, 'refuses a truncated file'); }
  try { await offsite.decryptBackup(enc, 'the-wrong-passphrase'); ok(false, 'refuses the wrong passphrase'); }
  catch (e) { ok(/wrong passphrase/.test(e.message), 'refuses the wrong passphrase, and says so'); }
  try { await offsite.encryptExport(FIXTURE_JSON, ''); ok(false, 'refuses to encrypt with an empty passphrase'); }
  catch (e) { ok(/BACKUP_PASSPHRASE/.test(e.message), 'refuses to encrypt with an empty passphrase'); }
}

// ---------------------------------------------------------------------------
console.log('\n2) SigV4 — AWS published vectors, then this job\'s real canonical request');
// ---------------------------------------------------------------------------
{
  // AWS Signature Version 4 documentation, "Examples: Signature calculations", GET Object.
  const get = offsite.signRequest({
    method: 'GET',
    host: 'examplebucket.s3.amazonaws.com',
    canonicalUri: '/test.txt',
    headers: { range: 'bytes=0-9' },
    payloadSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    service: 's3',
    amzDate: '20130524T000000Z',
  });
  eq(get.signature, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41', 'AWS GET Object vector: signature matches the published answer');
  eq(get.signedHeaders, 'host;range;x-amz-content-sha256;x-amz-date', 'AWS GET Object vector: signed headers match');

  // Same documentation, PUT Object — the operation this job actually performs.
  const put = offsite.signRequest({
    method: 'PUT',
    host: 'examplebucket.s3.amazonaws.com',
    canonicalUri: '/test%24file.text',
    headers: { date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' },
    payloadSha256: '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    service: 's3',
    amzDate: '20130524T000000Z',
  });
  eq(put.signature, '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd', 'AWS PUT Object vector: signature matches the published answer');

  // RFC 3986 encoding is not encodeURIComponent, and the signature covers the encoded form.
  eq(offsite.uriEncode('a b~c.d_e-f'), 'a%20b~c.d_e-f', 'uriEncode leaves the unreserved set alone and percent-encodes the rest');
  eq(offsite.uriEncode('a/b'), 'a%2Fb', 'uriEncode encodes a slash by default');
  eq(offsite.uriEncode('a/b', false), 'a/b', 'uriEncode keeps slashes in a path when told to');
  eq(offsite.uriEncode('é'), '%C3%A9', 'uriEncode percent-encodes UTF-8 bytes, uppercase hex');
  eq(offsite.canonicalQuery({ prefix: 'sqwirld-world1-', 'list-type': '2', 'max-keys': '1000' }), 'list-type=2&max-keys=1000&prefix=sqwirld-world1-', 'canonical query string is sorted by encoded name');

  // THE REAL ONE: the canonical request for a daily upload, against R2's VIRTUAL-HOST url
  // (https://<bucket>.<account>.r2.cloudflarestorage.com/<key>), so the canonical URI is the key
  // alone and the bucket rides in Host. Region `auto`, service `s3`, payload hashed (R2 requires
  // x-amz-content-sha256). Asserted as a whole string because every newline in it is load-bearing.
  const cfg = { accountId: 'abc123account', bucket: 'sqwirld-backups', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'SECRETEXAMPLE', worldId: 'world1' };
  eq(offsite.r2Host(cfg), 'sqwirld-backups.abc123account.r2.cloudflarestorage.com', 'R2 virtual-host name is <bucket>.<account>.r2.cloudflarestorage.com');
  const body = Buffer.from('ciphertext');
  const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
  const real = offsite.signRequest({
    method: 'PUT',
    host: offsite.r2Host(cfg),
    canonicalUri: '/sqwirld-world1-2026-09-12.json.enc',
    headers: { 'content-type': 'application/octet-stream' },
    payloadSha256: bodyHash,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    amzDate: '20260912T061700Z',
  });
  const expected = [
    'PUT',
    '/sqwirld-world1-2026-09-12.json.enc',
    '',
    'content-type:application/octet-stream',
    'host:sqwirld-backups.abc123account.r2.cloudflarestorage.com',
    `x-amz-content-sha256:${bodyHash}`,
    'x-amz-date:20260912T061700Z',
    '',
    'content-type;host;x-amz-content-sha256;x-amz-date',
    bodyHash,
  ].join('\n');
  eq(real.canonicalRequest, expected, 'the daily PUT canonical request is exactly right');
  ok(real.authorization.includes('Credential=AKIDEXAMPLE/20260912/auto/s3/aws4_request'), 'the credential scope is <date>/auto/s3/aws4_request');
  ok(!real.authorization.includes('SECRETEXAMPLE'), 'the Authorization header never contains the secret key');

  // Self-consistency, written from the spec independently of server/offsite.js: if both agree AND
  // both agree with AWS's numbers above, the chain is right for the reason rather than by luck.
  const h = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const sha = (d) => crypto.createHash('sha256').update(d).digest('hex');
  const scope = '20260912/auto/s3/aws4_request';
  const sts = `AWS4-HMAC-SHA256\n20260912T061700Z\n${scope}\n${sha(expected)}`;
  const mine = h(h(h(h(`AWS4${cfg.secretAccessKey}`, '20260912'), 'auto'), 's3'), 'aws4_request');
  eq(real.signature, h(mine, sts).toString('hex'), 'an independent re-derivation of the signing key and string-to-sign agrees');
  eq(real.stringToSign, sts, 'the string-to-sign is AWS4-HMAC-SHA256 / date / scope / hash(canonical request)');
  eq(offsite.amzDateNow(Date.parse('2026-09-12T06:17:00.000Z')), '20260912T061700Z', 'the x-amz-date stamp drops the dashes, colons and milliseconds');
}

// ---------------------------------------------------------------------------
console.log('\n3) the scheduler picks the right next 06:17 UTC');
// ---------------------------------------------------------------------------
{
  const at = (iso) => new Date(offsite.nextRunAt(Date.parse(iso))).toISOString();
  eq(offsite.RUN_HOUR_UTC, 6, 'the slot is the 06:xx UTC hour backup.yml used');
  eq(offsite.RUN_MIN_UTC, 17, 'the slot is the xx:17 minute backup.yml used');
  eq(at('2026-09-12T00:00:00.000Z'), '2026-09-12T06:17:00.000Z', 'just after midnight: later the same day');
  eq(at('2026-09-12T06:16:59.999Z'), '2026-09-12T06:17:00.000Z', 'one millisecond before the slot: today');
  // ACROSS A UTC DAY BOUNDARY — the case "today at 06:17" gets wrong by firing in the past.
  eq(at('2026-09-12T23:50:00.000Z'), '2026-09-13T06:17:00.000Z', 'late evening: the NEXT day, not a time already gone');
  eq(at('2026-09-12T06:17:00.000Z'), '2026-09-13T06:17:00.000Z', 'exactly at the slot: the next day, never a zero-delay re-run');
  eq(at('2026-09-12T06:17:00.001Z'), '2026-09-13T06:17:00.000Z', 'one millisecond after the slot: the next day');
  eq(at('2026-09-30T22:00:00.000Z'), '2026-10-01T06:17:00.000Z', 'across a month boundary');
  eq(at('2026-12-31T23:59:59.000Z'), '2027-01-01T06:17:00.000Z', 'across a year boundary');
  eq(at('2028-02-28T12:00:00.000Z'), '2028-02-29T06:17:00.000Z', 'across a leap day');
  // The delay handed to setTimeout is always a positive sub-day interval. A negative or zero delay
  // would fire immediately and then immediately again — a backup loop, not a backup.
  for (let i = 0; i < 24 * 4; i++) {
    const now = Date.parse('2026-09-12T00:00:00.000Z') + i * 15 * 60000;
    const delay = offsite.nextRunAt(now) - now;
    if (delay <= 0 || delay > 86400000) { ok(false, `delay from ${new Date(now).toISOString()} is ${delay} ms`); break; }
    if (i === 24 * 4 - 1) ok(true, 'every quarter-hour across a day yields a delay in (0, 24 h]');
  }
  eq(offsite.dayStamp(Date.parse('2026-09-12T06:17:00.000Z')), '2026-09-12', 'the object name stamps the UTC date');
  eq(offsite.dayStamp(Date.parse('2026-09-12T23:59:59.000Z')), '2026-09-12', 'the stamp is UTC, not local, so a late-evening run is still its own day');
  eq(offsite.STALE_AFTER_MS, 26 * 3600000, 'the boot catch-up window is 26 h, not 24, so a redeploy right after a run does not duplicate it');
}

// ---------------------------------------------------------------------------
console.log('\n4) configuration read, and the refusal to do anything without it');
// ---------------------------------------------------------------------------
{
  const full = {
    R2_ACCOUNT_ID: 'acct', R2_ACCESS_KEY_ID: 'akid', R2_SECRET_ACCESS_KEY: 'secret',
    R2_BUCKET: 'sqwirld-backups', BACKUP_PASSPHRASE: 'pp',
  };
  eq(offsite.REQUIRED_ENV.join(','), 'R2_ACCOUNT_ID,R2_ACCESS_KEY_ID,R2_SECRET_ACCESS_KEY,R2_BUCKET,BACKUP_PASSPHRASE', 'the five required env names are unchanged from backup.yml');
  ok(offsite.readConfig(full, 'world1').ok, 'a complete environment reads as configured');
  eq(offsite.readConfig({}, 'world1').missing.length, 5, 'an empty environment names all five as missing');
  for (const k of offsite.REQUIRED_ENV) {
    const partial = { ...full };
    delete partial[k];
    const r = offsite.readConfig(partial, 'world1');
    ok(!r.ok && r.missing.length === 1 && r.missing[0] === k, `${k} missing alone is refused, and named`);
  }
  ok(!offsite.readConfig({ ...full, R2_BUCKET: '   ' }, 'world1').ok, 'a whitespace-only value counts as unset');
  eq(offsite.readConfig(full, 'world2').cfg.worldId, 'world2', 'the world id travels into the config (it is in the object name)');
  eq(offsite.readConfig(full, 'world1').cfg.endpoint, null, 'R2_ENDPOINT is null unless explicitly overridden (production never sets it)');

  const logged = [];
  const armed = offsite.startOffsiteBackup({ env: {}, worldId: 'world1', dataDir: TMP, exportAll: () => FIXTURE, log: (m) => logged.push(m) });
  ok(armed.enabled === false, 'with nothing configured, startOffsiteBackup reports disabled');
  eq(logged.length, 1, 'it logs exactly ONE line, not one per missing variable');
  ok(/Offsite backup OFF/.test(logged[0]) && offsite.REQUIRED_ENV.every((k) => logged[0].includes(k)), 'that line names every missing variable and points at the docs');
  ok(!offsite.isConfigured(), 'the job is not armed');
  const ran = await offsite.runNow();
  ok(ran.ok === false && /not configured/.test(ran.error), 'runNow with nothing configured does nothing and says why');
  ok(!fs.existsSync(offsite.statePath(TMP)), 'a disabled job writes no state file at all');
  const snap = offsite.healthSnapshot(TMP);
  ok(snap.last === null && snap.ok === false && snap.objects === 0, 'healthSnapshot with no state file is {last:null, ok:false, objects:0}');
  offsite.stopOffsiteBackup();
}

// ---------------------------------------------------------------------------
console.log('\n5) a real server with no backup env boots, and /healthz says backup.ok false');
// ---------------------------------------------------------------------------
{
  const dataDir = fs.mkdtempSync(path.join(TMP, 'srv-'));
  // Explicitly blanked rather than merely absent: the developer running this suite may well have
  // the real values exported in their shell, and this check is about the UNCONFIGURED world.
  const state = await startServer({
    dataDir,
    env: { R2_ACCOUNT_ID: '', R2_ACCESS_KEY_ID: '', R2_SECRET_ACCESS_KEY: '', R2_BUCKET: '', BACKUP_PASSPHRASE: '', R2_ENDPOINT: '' },
  });
  const up = await waitReady(state);
  ok(up, 'the server boots with every backup variable unset');
  if (up) {
    const r = await healthz(state.port);
    eq(r?.status, 200, '/healthz answers 200');
    const j = JSON.parse(r.body);
    ok(j.backup && typeof j.backup === 'object', '/healthz carries a backup object');
    eq(j.backup.ok, false, 'backup.ok is false');
    eq(j.backup.last, null, 'backup.last is null');
    eq(j.backup.objects, 0, 'backup.objects is 0');
    ok(!JSON.stringify(j).includes('R2_') && !/passphrase/i.test(r.body), '/healthz leaks no credential names or secrets');
    ok(/Offsite backup OFF/.test(state.out + state.err), 'the boot log carries the one OFF warning');
    ok(j.ok === true && typeof j.players === 'number' && typeof j.proto === 'number', 'the rest of the /healthz contract is unchanged');
  }
  reap(state);
}

// ---------------------------------------------------------------------------
console.log('\n6) the whole job against a fake S3 endpoint: upload, verify, prune to 30');
// ---------------------------------------------------------------------------
{
  // A stand-in for R2 that speaks the three calls this job makes and RECORDS them. Deliberately
  // minimal: it is not an S3 emulator, it is a tape recorder with a Map behind it.
  const store = new Map();        // key -> ciphertext Buffer
  const calls = [];               // { method, key, query }
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://r2.test');
    const key = decodeURIComponent(u.pathname.slice(1));
    const auth = req.headers['authorization'] || '';
    // Every request must be signed the same way. A route that answers an unsigned request would let
    // a signing regression pass this suite.
    if (!/^AWS4-HMAC-SHA256 Credential=[^/]+\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=\S+, Signature=[0-9a-f]{64}$/.test(auth)
        || !req.headers['x-amz-content-sha256'] || !req.headers['x-amz-date']) {
      res.writeHead(403).end('<Error><Code>SignatureDoesNotMatch</Code></Error>');
      return;
    }
    if (req.method === 'GET' && u.searchParams.get('list-type') === '2') {
      const prefix = u.searchParams.get('prefix') || '';
      calls.push({ method: 'LIST', prefix });
      const rows = [...store.entries()].filter(([k]) => k.startsWith(prefix)).sort()
        .map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.length}</Size><LastModified>2026-09-12T06:17:00.000Z</LastModified></Contents>`).join('');
      res.writeHead(200, { 'content-type': 'application/xml' })
        .end(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>sqwirld-backups</Name><Prefix>${prefix}</Prefix><KeyCount>${store.size}</KeyCount><IsTruncated>false</IsTruncated>${rows}</ListBucketResult>`);
      return;
    }
    if (req.method === 'PUT') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        store.set(key, Buffer.concat(chunks));
        calls.push({ method: 'PUT', key, contentType: req.headers['content-type'] });
        res.writeHead(200, { etag: '"fake"' }).end();
      });
      return;
    }
    if (req.method === 'DELETE') {
      store.delete(key);
      calls.push({ method: 'DELETE', key });
      res.writeHead(204).end();
      return;
    }
    res.writeHead(400).end('<Error><Code>NotImplemented</Code></Error>');
  });

  // This suite's own port range (9740-9759), walked up if something already holds the first one, so
  // a parallel run of the wider suite cannot collide with it.
  const port = await new Promise((resolve, reject) => {
    let p = 9743;
    const tryNext = () => {
      server.removeAllListeners('error');
      server.once('error', (e) => { if (e.code === 'EADDRINUSE' && p < 9759) { p++; tryNext(); } else reject(e); });
      server.listen(p, '127.0.0.1', () => resolve(p));
    };
    tryNext();
  });
  const endpoint = `http://127.0.0.1:${port}`;
  const dataDir = fs.mkdtempSync(path.join(TMP, 'job-'));
  const cfg = {
    accountId: 'abc123account', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'SECRETEXAMPLE',
    bucket: 'sqwirld-backups', passphrase: PASSPHRASE, endpoint, worldId: 'world1',
  };
  const NOW = Date.parse('2026-09-12T06:17:00.000Z');

  // --- a single clean run -----------------------------------------------------------------------
  const logs = [];
  const st = await offsite.runBackup({ cfg, exportAll: () => FIXTURE, dataDir, now: NOW, log: (m) => logs.push(m) });
  eq(st.ok, true, 'the job reports success');
  eq(st.key, 'sqwirld-world1-2026-09-12.json.enc', 'the object is named sqwirld-<worldId>-<YYYY-MM-DD>.json.enc');
  eq(calls.filter((c) => c.method === 'PUT').length, 1, 'exactly one PUT');
  eq(calls.find((c) => c.method === 'PUT').contentType, 'application/octet-stream', 'the ciphertext is uploaded as octet-stream, not as json');
  eq(calls.find((c) => c.method === 'LIST').prefix, 'sqwirld-world1-', 'the listing is scoped to this world\'s prefix');
  ok(store.has(st.key), 'the object is in the bucket');
  eq(store.get(st.key).length, st.bytes, 'the recorded byte size is the stored size');

  // THE RESTORE, end to end: what landed in the bucket decrypts to the export and nothing else.
  const fetched = store.get(st.key);
  const plain = await offsite.decryptBackup(fetched, PASSPHRASE);
  ok(JSON.stringify(JSON.parse(plain.toString('utf8'))) === JSON.stringify(FIXTURE), 'the bytes in the bucket decrypt back to the exact export');
  ok(!fetched.includes(Buffer.from('Acorna')), 'no character name appears in the clear in the stored object');
  ok(!fetched.includes(Buffer.from('deadbeef')), 'no passHash appears in the clear in the stored object');

  // THE LOG, which is the only thing an operator sees on a good day: the object, the size, the
  // duration, the count. Never the passphrase, the keys or a byte of the export.
  eq(logs.length, 1, 'one log line per run');
  ok(logs[0].includes(st.key) && /\d+ B/.test(logs[0]) && /\d+ ms/.test(logs[0]), 'the log line carries the object name, the byte size and the duration');
  ok(!logs[0].includes(PASSPHRASE) && !logs[0].includes(cfg.secretAccessKey) && !logs[0].includes('Acorna'), 'the log line carries no secret and no export content');

  // THE STATE FILE, which is what /healthz reads.
  const onDisk = JSON.parse(fs.readFileSync(offsite.statePath(dataDir), 'utf8'));
  eq(onDisk.last, '2026-09-12T06:17:00.000Z', 'the state file records the run time');
  eq(onDisk.ok, true, 'the state file records success');
  eq(onDisk.objects, 1, 'the state file records the copy count');
  eq(onDisk.characters, 2, 'the state file records how many character records rode along');
  ok(!JSON.stringify(onDisk).includes(PASSPHRASE) && !JSON.stringify(onDisk).includes(cfg.secretAccessKey) && !JSON.stringify(onDisk).includes(cfg.bucket), 'the state file holds no passphrase, key or bucket name');
  const snap = offsite.healthSnapshot(dataDir);
  ok(snap.ok === true && snap.last === onDisk.last && snap.objects === 1, 'healthSnapshot reads it back for /healthz');
  eq(Object.keys(snap).sort().join(','), 'last,objects,ok', 'healthSnapshot exposes exactly last, ok and objects');

  // --- the prune ---------------------------------------------------------------------------------
  // Seed 40 older dailies for this world, plus objects that MUST survive: another world's copies,
  // and the gpg-era names the old Actions job wrote.
  for (let i = 1; i <= 40; i++) {
    const d = new Date(NOW - i * 86400000).toISOString().slice(0, 10);
    store.set(`sqwirld-world1-${d}.json.enc`, Buffer.from(`old-${i}`));
  }
  store.set('sqwirld-world2-2026-09-12.json.enc', Buffer.from('another world'));
  store.set('sqwirld-world2-2026-01-01.json.enc', Buffer.from('another world, long ago'));
  store.set('sqwirld-export-2026-05-01.json.gpg', Buffer.from('the gpg era'));
  store.set('notes.txt', Buffer.from('somebody else put this here'));
  eq(store.size, 45, 'bucket seeded with 41 of this world\'s dailies plus four objects that must survive');

  calls.length = 0;
  const st2 = await offsite.runBackup({ cfg, exportAll: () => FIXTURE, dataDir, now: NOW, log: () => {} });
  const mine = [...store.keys()].filter((k) => /^sqwirld-world1-\d{4}-\d{2}-\d{2}\.json\.enc$/.test(k)).sort();
  eq(mine.length, offsite.KEEP_DAILY, `pruned to the last ${offsite.KEEP_DAILY} dailies`);
  eq(st2.objects, offsite.KEEP_DAILY, 'the state file records 30 copies kept');
  eq(mine[mine.length - 1], 'sqwirld-world1-2026-09-12.json.enc', 'today\'s copy is the newest kept');
  eq(mine[0], 'sqwirld-world1-2026-08-14.json.enc', 'the oldest kept is 29 days back');
  eq(calls.filter((c) => c.method === 'DELETE').length, 11, 'exactly the 11 surplus copies were deleted');
  ok(calls.filter((c) => c.method === 'DELETE').every((c) => /^sqwirld-world1-/.test(c.key)), 'every DELETE was scoped to this world');
  ok(store.has('sqwirld-world2-2026-01-01.json.enc') && store.has('sqwirld-world2-2026-09-12.json.enc'), 'another world\'s copies are untouched, however old');
  ok(store.has('sqwirld-export-2026-05-01.json.gpg'), 'the gpg-era objects from the Actions job are untouched');
  ok(store.has('notes.txt'), 'an unrelated object is untouched');
  ok(store.get('sqwirld-world1-2026-09-12.json.enc').length === st2.bytes, 'today\'s copy was overwritten by the second run, not duplicated');

  // A second run on the same day is idempotent in count: the day has one object, not two.
  eq([...store.keys()].filter((k) => k === st2.key).length, 1, 'a re-run on the same day overwrites that day rather than adding one');

  // --- failure is recorded, not thrown -----------------------------------------------------------
  // The live wiring path (runNow) with a bucket that refuses everything: the state file must flip
  // ok to false, KEEP the last successful timestamp (it is what the boot catch-up reads), and the
  // process must not take an unhandled rejection.
  offsite.startOffsiteBackup({
    env: {
      R2_ACCOUNT_ID: cfg.accountId, R2_ACCESS_KEY_ID: cfg.accessKeyId, R2_SECRET_ACCESS_KEY: cfg.secretAccessKey,
      R2_BUCKET: cfg.bucket, BACKUP_PASSPHRASE: cfg.passphrase, R2_ENDPOINT: `http://127.0.0.1:${port + 900}`,
    },
    worldId: 'world1',
    dataDir,
    exportAll: () => FIXTURE,
    log: () => {},
    bootDelayMs: 1e9, // never fire the catch-up inside the suite; this checks the explicit run
  });
  ok(offsite.isConfigured(), 'a complete environment arms the job');
  const errLog = console.error;
  console.error = () => {};
  const bad = await offsite.runNow({ now: NOW + 86400000 });
  console.error = errLog;
  eq(bad.ok, false, 'an unreachable bucket is a recorded failure, not a throw');
  eq(bad.last, '2026-09-12T06:17:00.000Z', 'the last SUCCESSFUL timestamp survives a failed run (the catch-up check reads it)');
  ok(typeof bad.error === 'string' && bad.error.length > 0, 'the failure records a reason');
  ok(!bad.error.includes(PASSPHRASE) && !bad.error.includes(cfg.secretAccessKey), 'the recorded reason carries no secret');
  const afterFail = offsite.healthSnapshot(dataDir);
  ok(afterFail.ok === false && afterFail.last === '2026-09-12T06:17:00.000Z', '/healthz reports ok:false while still showing the last good backup');
  offsite.stopOffsiteBackup();

  await new Promise((r) => server.close(r));
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(failures ? `\nOFFSITE FAIL (${failures})` : '\n✓ offsite backup: cipher, signature, schedule, boot and the whole job all hold');
process.exit(failures ? 1 : 0);
