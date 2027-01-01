// OFFSITE BACKUP, IN PROCESS (O1, second generation).
//
// WHY THIS FILE EXISTS. The first generation lived in .github/workflows/backup.yml: a nightly
// GitHub Actions job that curled the token-gated /admin/export, encrypted the JSON with gpg and
// pushed the ciphertext to Cloudflare R2. It worked, and then it stopped working for a reason that
// has nothing to do with backups: Actions on this account will not start jobs (billing), so the
// nightly run has not fired since early September and both workflows are now disabled in the repo.
// A backup whose schedule lives on somebody else's free tier is a backup with a second, invisible
// dependency. This module moves the whole job inside the game server, where the only thing it needs
// in order to run is the process that is already running.
//
// WHAT CHANGED, AND WHAT DELIBERATELY DID NOT.
//   · The export is read IN PROCESS via persistence.exportAll(). No HTTP hop, so no ADMIN_TOKEN,
//     no EXPORT_URL, and no public route in the path of the backup at all.
//   · gpg is gone (it is not on the Railway image and is not a dependency we are adding). The
//     ciphertext is AES-256-GCM from node:crypto with a scrypt-derived key, and the file carries a
//     self-describing header so the passphrase alone is enough to read it back. See HEADER below
//     and scripts/decrypt-backup.mjs.
//   · The env var NAMES and the bucket/key conventions are IDENTICAL to backup.yml, so the same
//     four R2 secrets plus BACKUP_PASSPHRASE that were already set on GitHub work here unchanged:
//     R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, BACKUP_PASSPHRASE.
//   · The discipline is unchanged: encrypt, PROVE the round trip before the upload (a backup you
//     cannot restore is worse than none, because it fails only on the day you need it), never let
//     the plaintext leave this function, and verify the stored object's size after the write.
//   · The S3 calls are SigV4 signed with node:crypto and global fetch. No SDK: the repo has exactly
//     one dependency (ws) and this is not the feature that changes that. R2 speaks enough of the S3
//     API that PUT / ListObjectsV2 / DELETE are three small signed requests.
//
// THE KEY NAME now carries the world id: `sqwirld-<worldId>-<YYYY-MM-DD>.json.enc`. The workflow
// wrote `sqwirld-export-<date>.json.gpg` from a single origin; the job now runs inside each world,
// and two worlds sharing a bucket must not overwrite each other's day. Old `sqwirld-export-*`
// objects are left strictly alone — the prune below only ever considers this world's own prefix.
//
// WHAT IS STILL NOT IN THE EXPORT. Guests are not in the character store (persistence.js keeps
// them out of `characters` on purpose), so nothing about guest play changes here.
//
// FAILURE POSTURE. The server must never fail to start over a backup. Missing configuration is ONE
// clear line in the boot log and then silence; a failed run is recorded in the state file (so
// /healthz reports backup.ok false) and retried on the next schedule. Nothing here can throw into
// the boot path or the tick.
//
// SECRET HYGIENE. The passphrase, the derived key and the plaintext are never logged, never put in
// an error message, and never written anywhere but memory. The log line is the object name, its
// byte size, the duration and the object count.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// ---------------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------------

// The same wall-clock slot backup.yml used (`cron: '17 6 * * *'`), kept so the backup keeps landing
// at the hour the owner already expects it and so a day's object name does not shift if the job
// ever moves back to Actions. 06:17 rather than 06:00 for the usual reason a cron is offset: the
// top of the hour is where everybody else's jobs are.
export const RUN_HOUR_UTC = 6;
export const RUN_MIN_UTC = 17;
const DAY_MS = 86400000;

// Next 06:17 UTC strictly after `nowMs`. Computed ONCE per run and handed to a single setTimeout —
// never a per-tick "is it time yet?" test, which would put a clock comparison on the 10 Hz path to
// answer a question that changes once a day. All arithmetic is UTC, so there is no DST edge: the
// slot does not move twice a year and neither does the date stamp in the object name.
export function nextRunAt(nowMs) {
  const d = new Date(nowMs);
  const today = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), RUN_HOUR_UTC, RUN_MIN_UTC, 0, 0);
  return today > nowMs ? today : today + DAY_MS;
}

// Boot catch-up window. A Railway redeploy, a crash loop or a long outage can walk straight past
// 06:17, and "the process was not running at 06:17" must not mean "that day has no backup". 26 h
// rather than 24 h: a redeploy that happens to land a few minutes after a successful run should not
// immediately take a second copy of the same data.
export const STALE_AFTER_MS = 26 * 60 * 60 * 1000;

// A short delay before the catch-up run so a cold boot spends its first seconds serving players
// rather than stringifying the whole store. Unref'd, like the daily timer, so a script or a test
// that imports this module is never held open by a pending backup.
const BOOT_DELAY_MS = 5000;

export function dayStamp(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export const REQUIRED_ENV = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'BACKUP_PASSPHRASE'];

// R2 is regionless but SigV4 demands a region in the credential scope; every R2 client uses `auto`.
export const R2_REGION = 'auto';
export const R2_SERVICE = 's3';

// Daily copies kept. 30 is the workflow's posture made explicit: the old job never pruned (R2's
// free tier is 10 GB and the export is tens of KB), but an unbounded bucket is an unbounded bill
// eventually, and a month of daily restore points is far past the window in which anyone notices
// they need one.
export const KEEP_DAILY = 30;

// scrypt parameters. N=16384/r=8/p=1 is ~100 ms and 16 MB — deliberately modest, because this runs
// on the box that is also serving the game, and the secret being stretched is a 32+ char random
// passphrase rather than a human password. The values are WRITTEN INTO THE FILE HEADER, so raising
// them later does not orphan a single existing backup: the decryptor reads the parameters it needs
// out of the file it was handed.
export const SCRYPT_N = 16384;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const KEY_LEN = 32;   // AES-256
const SALT_LEN = 16;
const IV_LEN = 12;    // GCM's native nonce length
const TAG_LEN = 16;

// THE FILE HEADER — 65 fixed bytes, then the ciphertext. Self-describing on purpose: the one
// failure mode this whole feature exists to prevent is "we have the file and the passphrase and
// cannot read it", so nothing a decryptor needs is allowed to live only in this repo's history.
//
//   offset  len  field
//   0       8    magic "SQWIRLD1" (ASCII)
//   8       1    format version (1)
//   9       4    scrypt N   (uint32 big-endian)
//   13      4    scrypt r   (uint32 big-endian)
//   17      4    scrypt p   (uint32 big-endian)
//   21      16   scrypt salt (random per backup)
//   37      12   AES-256-GCM IV (random per backup)
//   49      16   GCM authentication tag
//   65      ..   AES-256-GCM ciphertext of the UTF-8 JSON export
//
// The tag sits in the header rather than trailing the ciphertext so a decryptor can set it before
// streaming, and bytes 0..48 (everything up to the tag) are fed to the cipher as ADDITIONAL
// AUTHENTICATED DATA, which makes the KDF parameters and the IV part of what the tag covers. An
// attacker cannot hand the decryptor a file with weakened scrypt parameters without the tag check
// failing.
export const MAGIC = Buffer.from('SQWIRLD1', 'ascii');
export const HEADER_LEN = 65;
const AAD_LEN = 49;

function deriveKey(passphrase, salt, N, r, p) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(passphrase, salt, KEY_LEN, { N, r, p, maxmem: SCRYPT_MAXMEM }, (err, key) => {
      // The error is re-wrapped without the passphrase anywhere near it.
      if (err) reject(new Error(`key derivation failed: ${err.code || err.message}`));
      else resolve(key);
    });
  });
}

// plaintext Buffer -> the .enc Buffer described above.
export async function encryptExport(plaintext, passphrase) {
  if (!Buffer.isBuffer(plaintext)) throw new TypeError('encryptExport wants a Buffer');
  if (!passphrase) throw new Error('BACKUP_PASSPHRASE is empty — refusing to write an unencrypted credential-hash database.');
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const header = Buffer.alloc(HEADER_LEN);
  MAGIC.copy(header, 0);
  header[8] = 1;
  header.writeUInt32BE(SCRYPT_N, 9);
  header.writeUInt32BE(SCRYPT_R, 13);
  header.writeUInt32BE(SCRYPT_P, 17);
  salt.copy(header, 21);
  iv.copy(header, 37);
  const key = await deriveKey(passphrase, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(header.subarray(0, AAD_LEN));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  cipher.getAuthTag().copy(header, 49);
  return Buffer.concat([header, body]);
}

// The inverse, and the thing scripts/decrypt-backup.mjs is a 20-line wrapper around. Throws on a
// wrong passphrase, a truncated file or a flipped bit — GCM cannot tell those apart and should not
// pretend to, so the message says all three.
export async function decryptBackup(buf, passphrase) {
  if (!Buffer.isBuffer(buf)) throw new TypeError('decryptBackup wants a Buffer');
  if (buf.length < HEADER_LEN) throw new Error('not a SQWIRLD backup: file is shorter than the header');
  if (!buf.subarray(0, 8).equals(MAGIC)) throw new Error('not a SQWIRLD backup: bad magic (expected SQWIRLD1)');
  const version = buf[8];
  if (version !== 1) throw new Error(`unsupported backup format version ${version} (this build reads version 1)`);
  const N = buf.readUInt32BE(9);
  const r = buf.readUInt32BE(13);
  const p = buf.readUInt32BE(17);
  const salt = buf.subarray(21, 37);
  const iv = buf.subarray(37, 49);
  const tag = buf.subarray(49, 65);
  const body = buf.subarray(HEADER_LEN);
  const key = await deriveKey(passphrase, salt, N, r, p);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(buf.subarray(0, AAD_LEN));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    throw new Error('decryption failed — wrong passphrase, or the file is truncated or corrupt');
  }
}

// ---------------------------------------------------------------------------
// AWS SigV4, the subset R2 needs
// ---------------------------------------------------------------------------

const sha256hex = (d) => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
export const EMPTY_SHA256 = sha256hex('');

// RFC 3986 percent-encoding, which is NOT encodeURIComponent: the unreserved set is exactly
// A-Z a-z 0-9 - _ . ~ and everything else is encoded with UPPERCASE hex. Getting this wrong is the
// classic SigV4 mismatch, because the signature covers the encoded form.
export function uriEncode(str, encodeSlash = true) {
  let out = '';
  for (const byte of Buffer.from(String(str), 'utf8')) {
    const c = String.fromCharCode(byte);
    if (/[A-Za-z0-9\-_.~]/.test(c)) out += c;
    else if (c === '/' && !encodeSlash) out += c;
    else out += '%' + byte.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

// Query strings are signed sorted by ENCODED name, values encoded, `=` present even when empty.
export function canonicalQuery(query = {}) {
  return Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => [uriEncode(k), uriEncode(v)])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

// The whole signature, returned with its intermediate strings so a test can assert the CANONICAL
// REQUEST itself rather than only the hex at the end. When a signature mismatches, the canonical
// request is the only artifact that says why.
export function signRequest({
  method, host, canonicalUri, query = {}, headers = {}, payloadSha256,
  accessKeyId, secretAccessKey, region = R2_REGION, service = R2_SERVICE, amzDate,
}) {
  const dateStamp = amzDate.slice(0, 8);
  const all = { ...headers, host, 'x-amz-content-sha256': payloadSha256, 'x-amz-date': amzDate };
  const lower = {};
  for (const [k, v] of Object.entries(all)) lower[k.toLowerCase()] = String(v).trim().replace(/\s+/g, ' ');
  const names = Object.keys(lower).sort();
  const canonicalHeaders = names.map((n) => `${n}:${lower[n]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery(query),
    canonicalHeaders,
    signedHeaders,
    payloadSha256,
  ].join('\n');
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');
  let k = hmac(`AWS4${secretAccessKey}`, dateStamp);
  k = hmac(k, region);
  k = hmac(k, service);
  k = hmac(k, 'aws4_request');
  const signature = hmac(k, stringToSign).toString('hex');
  return {
    canonicalRequest,
    stringToSign,
    signature,
    signedHeaders,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    headers: { ...all, Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` },
  };
}

export function amzDateNow(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

// ---------------------------------------------------------------------------
// The three R2 calls
// ---------------------------------------------------------------------------

// VIRTUAL-HOST addressing: `https://<bucket>.<account>.r2.cloudflarestorage.com/<key>`, so the
// canonical URI is the key alone and the bucket rides in Host. R2 supports the path-style form too,
// but the virtual-host form is what Cloudflare documents and what every S3 client defaults to, and
// mixing the two is how a canonical URI ends up with the bucket in it twice.
export function r2Host(cfg) {
  return `${cfg.bucket}.${cfg.accountId}.r2.cloudflarestorage.com`;
}

// `endpoint` exists for ONE reason: test/offsite.mjs points the job at a tiny local http server
// that records PUT / LIST / DELETE, so the whole job can be proven without a network. Production
// leaves R2_ENDPOINT unset and this returns the real https origin. The signature is computed
// against r2Host(cfg) either way, so an override cannot quietly change what is signed.
function originFor(cfg) {
  return cfg.endpoint || `https://${r2Host(cfg)}`;
}

async function r2Fetch(cfg, { method, key = '', query = {}, body = null, headers = {}, nowMs = Date.now() }) {
  const canonicalUri = `/${uriEncode(key, false)}`;
  const payloadSha256 = body ? sha256hex(body) : EMPTY_SHA256;
  const amzDate = amzDateNow(nowMs);
  const signed = signRequest({
    method,
    host: r2Host(cfg),
    canonicalUri,
    query,
    headers,
    payloadSha256,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    amzDate,
  });
  const qs = canonicalQuery(query);
  const url = `${originFor(cfg)}${canonicalUri}${qs ? `?${qs}` : ''}`;
  const res = await fetch(url, { method, headers: signed.headers, body });
  const text = res.ok && method === 'GET' ? await res.text() : (res.ok ? '' : await res.text().catch(() => ''));
  if (!res.ok) {
    // R2's error body is XML and carries no credential material, but it is truncated anyway: an
    // error path is not the place to discover what a provider decided to echo back.
    throw new Error(`R2 ${method} ${canonicalUri} failed: HTTP ${res.status} ${String(text).slice(0, 300)}`);
  }
  return { status: res.status, text, headers: res.headers };
}

export async function putObject(cfg, key, body, nowMs = Date.now()) {
  await r2Fetch(cfg, {
    method: 'PUT',
    key,
    body,
    // Not application/json: the bytes are ciphertext, and a content type that invites a browser or
    // a tool to parse them would be a lie. No x-amz-checksum-* header, for the reason backup.yml
    // had to switch the AWS CLI off them — R2 rejects some of those with an opaque 400.
    headers: { 'content-type': 'application/octet-stream' },
    nowMs,
  });
  return { key, bytes: body.length };
}

// ListObjectsV2, following continuation tokens. Scoped to THIS world's prefix so a bucket shared by
// two worlds (or still holding the old `sqwirld-export-*` objects) never has one world's prune
// considering another world's copies.
export async function listBackups(cfg, nowMs = Date.now()) {
  const prefix = `sqwirld-${cfg.worldId}-`;
  const out = [];
  let token;
  for (let page = 0; page < 50; page++) {
    const query = { 'list-type': '2', prefix, 'max-keys': '1000' };
    if (token) query['continuation-token'] = token;
    const { text } = await r2Fetch(cfg, { method: 'GET', key: '', query, nowMs });
    for (const m of text.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const chunk = m[1];
      const key = (chunk.match(/<Key>([\s\S]*?)<\/Key>/) || [])[1];
      const size = Number((chunk.match(/<Size>(\d+)<\/Size>/) || [])[1] || 0);
      if (key) out.push({ key: xmlDecode(key), size });
    }
    const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(text);
    token = (text.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/) || [])[1];
    if (!truncated || !token) break;
  }
  return out;
}

function xmlDecode(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

export async function deleteObject(cfg, key, nowMs = Date.now()) {
  await r2Fetch(cfg, { method: 'DELETE', key, nowMs });
}

// Keep the newest KEEP_DAILY dated copies of THIS world and delete the rest, oldest first. The date
// is read out of the name rather than from the object's mtime: the name is the day the backup is
// OF, and a re-upload (a catch-up run after a redeploy) must not make yesterday's copy look new.
// A name that does not match the dated shape is left alone entirely rather than guessed at.
export async function pruneOld(cfg, listed, keep = KEEP_DAILY, nowMs = Date.now()) {
  const re = new RegExp(`^sqwirld-${cfg.worldId}-(\\d{4}-\\d{2}-\\d{2})\\.json\\.enc$`);
  const dated = listed.filter((o) => re.test(o.key)).sort((a, b) => (a.key < b.key ? -1 : 1));
  const doomed = dated.slice(0, Math.max(0, dated.length - keep));
  for (const o of doomed) await deleteObject(cfg, o.key, nowMs);
  return { deleted: doomed.map((o) => o.key), kept: dated.length - doomed.length };
}

// ---------------------------------------------------------------------------
// State file
// ---------------------------------------------------------------------------

// One small JSON file on the volume, beside the stores it backs up. It answers two questions: "is
// the last backup older than the catch-up window" (at boot) and "did it run" (to /healthz). It
// holds NO secrets — not the bucket credentials, not the passphrase, not the endpoint.
export const STATE_FILE = 'offsite-backup.json';

export function statePath(dataDir) {
  return path.join(dataDir, STATE_FILE);
}

export function readState(dataDir) {
  try {
    const j = JSON.parse(fs.readFileSync(statePath(dataDir), 'utf8'));
    if (j && typeof j === 'object') return j;
  } catch { /* no state yet, or unreadable — both mean "never ran" */ }
  return null;
}

function writeState(dataDir, state) {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${statePath(dataDir)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, statePath(dataDir));
  } catch (e) {
    console.error(`offsite backup: could not record state: ${e?.message || e}`);
  }
}

// THE /healthz SHAPE, and the only thing index.js reads from this module for that route. Additive
// and always present: an unconfigured world answers `{last:null, ok:false, objects:0}` rather than
// omitting the key, because "no backup configured" and "old server that cannot report" must not
// look the same to an uptime monitor.
export function healthSnapshot(dataDir) {
  const s = readState(dataDir);
  return {
    last: typeof s?.last === 'string' ? s.last : null,
    ok: s?.ok === true,
    objects: Number.isFinite(s?.objects) ? s.objects : 0,
  };
}

// ---------------------------------------------------------------------------
// Configuration read
// ---------------------------------------------------------------------------

export function readConfig(env = process.env, worldId = 'world1') {
  const missing = REQUIRED_ENV.filter((k) => !String(env[k] || '').trim());
  const cfg = {
    accountId: String(env.R2_ACCOUNT_ID || '').trim(),
    accessKeyId: String(env.R2_ACCESS_KEY_ID || '').trim(),
    secretAccessKey: String(env.R2_SECRET_ACCESS_KEY || '').trim(),
    bucket: String(env.R2_BUCKET || '').trim(),
    passphrase: String(env.BACKUP_PASSPHRASE || ''),
    endpoint: String(env.R2_ENDPOINT || '').trim() || null,
    worldId,
  };
  return { ok: missing.length === 0, missing, cfg };
}

// ---------------------------------------------------------------------------
// The job
// ---------------------------------------------------------------------------

// Export -> encrypt -> PROVE the round trip -> upload -> verify the stored size -> prune -> record.
// The order is the point. The round trip happens against the bytes that are about to be uploaded,
// in memory, before the upload, so a broken cipher path fails TODAY rather than on the day of the
// restore. The plaintext never reaches a file, a log or the wire.
export async function runBackup({ cfg, exportAll, dataDir, now = Date.now(), log = console.log, keep = KEEP_DAILY }) {
  const t0 = Date.now();
  const key = `sqwirld-${cfg.worldId}-${dayStamp(now)}.json.enc`;
  const plaintext = Buffer.from(JSON.stringify(exportAll()), 'utf8');
  const enc = await encryptExport(plaintext, cfg.passphrase);

  // Proof of restorability, in memory.
  const back = await decryptBackup(enc, cfg.passphrase);
  if (!back.equals(plaintext)) throw new Error('round-trip proof failed: decrypted bytes differ from the export');
  const reparsed = JSON.parse(back.toString('utf8'));
  const chars = Array.isArray(reparsed?.characters) ? reparsed.characters.length : Object.keys(reparsed?.characters ?? {}).length;

  await putObject(cfg, key, enc, now);

  // A write that is not read back is a hope, not a backup. The list call the prune needs anyway is
  // also the read-back: the object must be there and its size must match the ciphertext.
  const listed = await listBackups(cfg, now);
  const mine = listed.find((o) => o.key === key);
  if (!mine) throw new Error(`uploaded ${key} but it is not in the bucket listing`);
  if (mine.size && mine.size !== enc.length) throw new Error(`stored size ${mine.size} B does not match the ciphertext (${enc.length} B)`);

  const { deleted, kept } = await pruneOld(cfg, listed, keep, now);
  const ms = Date.now() - t0;
  const state = {
    last: new Date(now).toISOString(),
    ok: true,
    objects: kept,
    key,
    bytes: enc.length,
    characters: chars,
    ms,
    pruned: deleted.length,
    error: null,
  };
  writeState(dataDir, state);
  log(`☁️  offsite backup: ${key} — ${enc.length} B, ${chars} character record(s), ${kept} copies kept${deleted.length ? `, pruned ${deleted.length}` : ''}, ${ms} ms`);
  return state;
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

let timer = null;
let running = false;
let live = null; // { cfg, exportAll, dataDir } once configured

// One at a time. The daily timer, the boot catch-up and POST /admin/backup can all arrive at once,
// and two concurrent runs would race on the same object name and the state file for no benefit.
export async function runNow({ now = Date.now() } = {}) {
  if (!live) return { ok: false, error: 'Offsite backup is not configured on this world.', last: null, objects: 0 };
  if (running) return { ok: false, error: 'A backup is already running.', last: readState(live.dataDir)?.last ?? null, objects: 0 };
  running = true;
  try {
    return await runBackup({ ...live, now });
  } catch (e) {
    const msg = String(e?.message || e);
    const prev = readState(live.dataDir);
    const state = {
      last: prev?.last ?? null,     // `last` stays the last SUCCESS — it is what the staleness check reads
      ok: false,
      objects: prev?.objects ?? 0,
      lastAttempt: new Date(now).toISOString(),
      error: msg,
    };
    writeState(live.dataDir, state);
    console.error(`offsite backup FAILED: ${msg}`);
    return state;
  } finally {
    running = false;
  }
}

export function isConfigured() {
  return live !== null;
}

// Called once from server/index.js at boot. Returns `{ enabled }` and NEVER throws: a world with no
// backup configuration is a world that boots normally and says so in one line.
export function startOffsiteBackup({ env = process.env, worldId, exportAll, dataDir, now = Date.now(), log = console.log, bootDelayMs = BOOT_DELAY_MS } = {}) {
  const { ok, missing, cfg } = readConfig(env, worldId);
  if (!ok) {
    // ONE line, naming exactly what is missing and where the instructions are. Not a warning per
    // missing variable, not a repeat on every schedule tick, and not an exception: a world that was
    // never meant to back up offsite (every self-host, every test, every local dev run) must not be
    // nagged, and a world that WAS meant to must be told once, loudly, at the moment someone reads
    // the boot log.
    log(`   ⚠️  Offsite backup OFF — unset: ${missing.join(', ')}. Nothing will be backed up to R2. See docs/OPS-BACKUP.md.`);
    live = null;
    return { enabled: false, missing };
  }
  live = { cfg, exportAll, dataDir };
  log(`   ☁️  Offsite backup ON — daily ${String(RUN_HOUR_UTC).padStart(2, '0')}:${String(RUN_MIN_UTC).padStart(2, '0')} UTC to r2://${cfg.bucket}/sqwirld-${cfg.worldId}-<date>.json.enc (keeps ${KEEP_DAILY})`);

  const schedule = (from) => {
    const at = nextRunAt(from);
    timer = setTimeout(() => {
      const fired = Date.now();
      runNow({ now: fired }).finally(() => schedule(Date.now()));
    }, Math.max(1, at - from));
    timer.unref?.();
  };
  schedule(now);

  // Catch-up: a redeploy or an outage that walked past 06:17 must not cost the day its copy.
  const last = readState(dataDir)?.last;
  const lastMs = last ? Date.parse(last) : NaN;
  const stale = !Number.isFinite(lastMs) || now - lastMs > STALE_AFTER_MS;
  if (stale) {
    log(`   ☁️  Last offsite backup ${last ? `was ${last}` : 'never ran'} — taking one shortly.`);
    const t = setTimeout(() => { runNow({ now: Date.now() }); }, bootDelayMs);
    t.unref?.();
  }
  return { enabled: true, nextRunAt: nextRunAt(now), catchUp: stale };
}

// Test/script hygiene: drop the daily timer so an importing process can exit when it means to.
export function stopOffsiteBackup() {
  if (timer) { clearTimeout(timer); timer = null; }
  live = null;
}
