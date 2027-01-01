
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TREEFORM_UNLOCK, deriveLookForm } from '../server/treeform.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function grantTreeform(pOrChar) {
  const char = pOrChar && pOrChar.char ? pOrChar.char : pOrChar;
  if (!char) return pOrChar;
  if (!Array.isArray(char.unlocks)) char.unlocks = [];
  if (!char.unlocks.includes(TREEFORM_UNLOCK)) char.unlocks.push(TREEFORM_UNLOCK);
  deriveLookForm(char);
  return pOrChar;
}

// accounts: [{ name, pass, look? }]. Returns true when every account was authored.
export function authorTreeSquirrels(dataDir, accounts) {
  const script = `
    const persistence = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'server/persistence.js')).href)});
    persistence.load();
    const accts = JSON.parse(process.env.SQW_TREE_ACCOUNTS);
    let bad = 0;
    for (const a of accts) {
      const auth = await persistence.authenticate(a.name, a.pass, a.look || { fur: 3 });
      if (!auth.ok) { console.error('author ' + a.name + ': ' + auth.reason); bad++; continue; }
      const c = auth.char;
      if (!Array.isArray(c.unlocks)) c.unlocks = [];
      if (!c.unlocks.includes('treeform')) c.unlocks.push('treeform');
    }
    persistence.markDirty();
    persistence.saveAll();
    process.exit(bad ? 1 : 0);
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT,
    env: { ...process.env, DATA_DIR: dataDir, SQW_TREE_ACCOUNTS: JSON.stringify(accounts) },
    encoding: 'utf8',
  });
  if (r.status !== 0) console.error(r.stderr || r.stdout);
  return r.status === 0;
}
