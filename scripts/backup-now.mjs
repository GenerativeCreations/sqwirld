// Run the offsite backup ONCE, right now, from a shell. Node built-ins only.
//
// Usage:
//   DATA_DIR=/path/to/volume \
//   R2_ACCOUNT_ID=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… R2_BUCKET=… BACKUP_PASSPHRASE=… \
//   node scripts/backup-now.mjs
//
// WHY IT EXISTS. The scheduled job inside the server is the real one, and a manual trigger that
// took a different code path would prove nothing about it — so this script calls exactly the same
// server/offsite.js `runBackup` against exactly the same env names, with the export read by the
// same persistence.exportAll(). It is the local proof that the credentials, the bucket, the
// passphrase and the whole encrypt-prove-upload-prune chain work, available before a world is ever
// deployed and without waiting until 06:17 UTC to find out.
//
// It does NOT start a game server, bind a port or touch the world state: it reads the DATA_DIR it
// is pointed at, writes one object to the bucket, prunes that world's old copies and records the
// result in <DATA_DIR>/offsite-backup.json (the same file /healthz reports from).
//
// The sibling of this script is POST /admin/backup, which does the same thing over HTTP against a
// RUNNING world behind the ADMIN_TOKEN contract. Use this one locally or from a one-off shell; use
// that one against production when you do not have the bucket credentials in front of you.
//
// Never pass the passphrase as an argv value — it would be visible to every other process on the
// box and can surface in shell history. This script reads BACKUP_PASSPHRASE from the environment
// only, and never prints it, the derived key, or any part of the export.

import path from 'node:path';
import * as offsite from '../server/offsite.js';
import { sanitizeWorldId } from '../server/world.js';

// persistence.js captures DATA_DIR at import time, so the env must already be set (it is: the
// caller's shell set it). Imported dynamically for clarity about that ordering rather than need.
const persistence = await import('../server/persistence.js');

const worldId = sanitizeWorldId(process.env.WORLD_ID);
const { ok, missing, cfg } = offsite.readConfig(process.env, worldId);
if (!ok) {
  console.error(`✖ Cannot back up: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set.`);
  console.error('  The names are identical to the old GitHub Actions secrets; see docs/OPS-BACKUP.md.');
  process.exit(1);
}

console.log(`World: ${worldId}`);
console.log(`DATA_DIR: ${persistence.DATA_DIR}`);
console.log(`Bucket: r2://${cfg.bucket}${cfg.endpoint ? ` (endpoint override ${cfg.endpoint})` : ''}`);

try {
  const state = await offsite.runBackup({
    cfg,
    exportAll: persistence.exportAll,
    dataDir: persistence.DATA_DIR,
  });
  console.log(`✓ ${state.key} — ${state.bytes} B, ${state.characters} character record(s), ${state.objects} copies kept, ${state.ms} ms`);
  console.log(`  state written to ${path.join(persistence.DATA_DIR, offsite.STATE_FILE)}`);
  console.log('  To read it back: node scripts/decrypt-backup.mjs <file>.json.enc export.json');
  process.exit(0);
} catch (e) {
  console.error(`✖ Backup failed: ${e?.message || e}`);
  process.exit(1);
}
