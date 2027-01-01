
import fs from 'node:fs';
import { decryptBackup } from '../server/offsite.js';

const [src, dest] = process.argv.slice(2);
if (!src) {
  console.error('Usage: node scripts/decrypt-backup.mjs <backup.json.enc> [export.json]');
  console.error('  Passphrase: typed at the prompt, or BACKUP_PASSPHRASE in the environment.');
  process.exit(1);
}

// Read the passphrase with the terminal echo OFF rather than taking it on argv: an argv value is
// visible in `ps` to every other process on the box and lands in shell history. Falls back to the
// environment for scripted use (and for a pipe, where there is no tty to turn echo off on).
function askPassphrase() {
  if (process.env.BACKUP_PASSPHRASE) return Promise.resolve(process.env.BACKUP_PASSPHRASE);
  if (!process.stdin.isTTY) {
    console.error('✖ No passphrase: set BACKUP_PASSPHRASE, or run this from a terminal so it can prompt.');
    process.exit(1);
  }
  return new Promise((resolve) => {
    process.stdout.write('Backup passphrase: ');
    process.stdin.setRawMode(true);
    process.stdin.resume();
    let buf = '';
    const onData = (chunk) => {
      const s = chunk.toString('utf8');
      for (const ch of s) {
        if (ch === '\r' || ch === '\n') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off('data', onData);
          process.stdout.write('\n');
          resolve(buf);
          return;
        }
        if (ch === '') { process.stdout.write('\n'); process.exit(130); }      // Ctrl-C
        if (ch === '' || ch === '\b') { buf = buf.slice(0, -1); continue; }    // backspace
        buf += ch;
      }
    };
    process.stdin.on('data', onData);
  });
}

let enc;
try {
  enc = fs.readFileSync(src);
} catch (e) {
  console.error(`✖ Cannot read ${src}: ${e.message}`);
  process.exit(1);
}

const passphrase = await askPassphrase();

let plain;
try {
  plain = await decryptBackup(enc, passphrase);
} catch (e) {
  // The message never echoes the passphrase, and GCM genuinely cannot distinguish a wrong key from
  // a corrupt file, so it says both rather than guessing.
  console.error(`✖ ${e.message}`);
  process.exit(1);
}

// Prove it is the export before claiming success: a decrypt that produced bytes nobody can restore
// from is the failure this whole feature exists to catch, and catching it here costs one parse.
let parsed;
try {
  parsed = JSON.parse(plain.toString('utf8'));
} catch {
  console.error('✖ Decrypted, but the result is not JSON. The file may be from a different tool.');
  process.exit(1);
}
const chars = Array.isArray(parsed?.characters) ? parsed.characters.length : Object.keys(parsed?.characters ?? {}).length;

if (dest) {
  fs.writeFileSync(dest, plain);
  console.log(`✓ ${src} → ${dest} (${plain.length} B, exported ${parsed.exportedAt || 'unknown date'}, ${chars} character record(s))`);
  console.log(`  Restore with: node scripts/restore-export.mjs ${dest} /path/to/DATA_DIR`);
  console.log('  That file is the plaintext credential-hash database. Delete it when you are done.');
} else {
  process.stdout.write(plain);
}
