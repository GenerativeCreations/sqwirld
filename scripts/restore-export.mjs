// B8: restore a /admin/export snapshot into a DATA_DIR. Node built-ins only (global rule 1).
// Usage: node scripts/restore-export.mjs <export.json> <target-data-dir> [--force]
//
// Writes characters.json from .characters, devs.json from .devs, levels/<id>.json for each key of
// .levels, and — the export-gap fix — the custom-content stores + uploaded item icons that were
// added in later waves and live only on the volume:
//   .items     -> items.json      (raw {items:[…]} wrapper, exactly what loadCustomItems reads)
//   .materials -> materials.json  (raw {floor,struct} wrapper, exactly what loadCustomMaterials reads)
//   .assets    -> assets.json     (raw {assets:[…]} wrapper, exactly what loadCustomAssets reads)
//   .itemicons -> itemicons/<id>.png  (base64-decoded back to the binary PNG per item id)
// Custom NPCs need no special handling: they live inside level-draft POIs, restored via .levels.
// Filenames/paths match the server's boot loaders EXACTLY so a restored volume boots consistent
// (in particular items.json is where loadItems() reads the custom bases before persistence.load()).
//
// REFUSES to clobber a non-empty live store (any of the above) unless --force is given, and exits
// non-zero on a malformed export. The B8 restore drill is its test (test/exportrestore.mjs).
import fs from 'node:fs';
import path from 'node:path';

const [src, targetDir, ...rest] = process.argv.slice(2);
const force = rest.includes('--force');
if (!src || !targetDir) {
  console.error('Usage: node scripts/restore-export.mjs <export.json> <target-data-dir> [--force]');
  process.exit(1);
}

let data;
try {
  data = JSON.parse(fs.readFileSync(src, 'utf8'));
} catch (e) {
  console.error(`✖ Cannot read/parse export JSON (${src}): ${e.message}`);
  process.exit(1);
}
if (!data || typeof data !== 'object' || !('characters' in data)) {
  console.error('✖ Export JSON is missing the expected shape ({ characters, devs, levels }).');
  process.exit(1);
}
// Malformed new-wave keys are a hard fail (not silently skipped): if the offsite copy carries them
// they must be well-formed, or the "restore" would quietly drop custom content. Absent keys are
// fine — a legacy export predating this fix restores its subset.
const ICON_ID_RE = /^[A-Za-z0-9_-]{1,64}$/; // mirrors persistence.iconPath's id shape
if ('itemicons' in data && data.itemicons != null) {
  if (typeof data.itemicons !== 'object' || Array.isArray(data.itemicons)) {
    console.error('✖ Export JSON .itemicons is malformed (expected an { id: base64 } object).');
    process.exit(1);
  }
  for (const [id, b64] of Object.entries(data.itemicons)) {
    if (!ICON_ID_RE.test(id) || typeof b64 !== 'string') {
      console.error(`✖ Export JSON .itemicons has a malformed entry (${id}).`);
      process.exit(1);
    }
  }
}

fs.mkdirSync(targetDir, { recursive: true });

// --- clobber guard: a restore must NEVER silently overwrite a non-empty LIVE store. Generalised
// across every store this script writes (was characters-only). Collect the non-empty ones and,
// unless --force, refuse before writing anything.
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const nonEmpty = [];
{
  const chars = readJson(path.join(targetDir, 'characters.json'));
  if (Array.isArray(chars) && chars.length > 0) nonEmpty.push('characters.json');
  const items = readJson(path.join(targetDir, 'items.json'));
  if (items && Array.isArray(items.items) && items.items.length > 0) nonEmpty.push('items.json');
  const mats = readJson(path.join(targetDir, 'materials.json'));
  if (mats && ((Array.isArray(mats.floor) && mats.floor.length) || (Array.isArray(mats.struct) && mats.struct.length))) nonEmpty.push('materials.json');
  const assets = readJson(path.join(targetDir, 'assets.json'));
  if (assets && Array.isArray(assets.assets) && assets.assets.length > 0) nonEmpty.push('assets.json');
  try {
    if (fs.readdirSync(path.join(targetDir, 'itemicons')).some((f) => f.endsWith('.png'))) nonEmpty.push('itemicons/');
  } catch { /* no icons dir */ }
}
if (nonEmpty.length && !force) {
  console.error(`✖ Refusing to overwrite non-empty live store(s) without --force: ${nonEmpty.join(', ')}.`);
  process.exit(1);
}

const wrote = [];
if (Array.isArray(data.characters)) {
  fs.writeFileSync(path.join(targetDir, 'characters.json'), JSON.stringify(data.characters));
  wrote.push(`characters.json (${data.characters.length})`);
}
if (Array.isArray(data.devs)) {
  fs.writeFileSync(path.join(targetDir, 'devs.json'), JSON.stringify(data.devs, null, 2));
  wrote.push(`devs.json (${data.devs.length})`);
}
if (data.founder && typeof data.founder === 'object' && 'founder' in data.founder) {
  fs.writeFileSync(path.join(targetDir, 'founder.json'), JSON.stringify({ founder: data.founder.founder ?? null }, null, 2));
  wrote.push(`founder.json (${data.founder.founder || 'none'})`);
}
if (data.levels && typeof data.levels === 'object') {
  const levelsDir = path.join(targetDir, 'levels');
  fs.mkdirSync(levelsDir, { recursive: true });
  let n = 0;
  for (const [id, lvl] of Object.entries(data.levels)) {
    if (lvl == null) continue;
    fs.writeFileSync(path.join(levelsDir, `${id}.json`), typeof lvl === 'string' ? lvl : JSON.stringify(lvl));
    n++;
  }
  if (n) wrote.push(`levels/ (${n})`);
}
// Custom-content JSON stores — written verbatim to the exact filenames the boot loaders read.
if (data.items != null) {
  fs.writeFileSync(path.join(targetDir, 'items.json'), JSON.stringify(data.items));
  wrote.push(`items.json (${Array.isArray(data.items.items) ? data.items.items.length : '?'})`);
}
if (data.materials != null) {
  fs.writeFileSync(path.join(targetDir, 'materials.json'), JSON.stringify(data.materials));
  const mc = (Array.isArray(data.materials.floor) ? data.materials.floor.length : 0) + (Array.isArray(data.materials.struct) ? data.materials.struct.length : 0);
  wrote.push(`materials.json (${mc})`);
}
if (data.assets != null) {
  fs.writeFileSync(path.join(targetDir, 'assets.json'), JSON.stringify(data.assets));
  wrote.push(`assets.json (${Array.isArray(data.assets.assets) ? data.assets.assets.length : '?'})`);
}
// Item icons — base64-decoded back to binary PNGs, one file per id under itemicons/.
if (data.itemicons && typeof data.itemicons === 'object') {
  const iconsDir = path.join(targetDir, 'itemicons');
  const entries = Object.entries(data.itemicons);
  if (entries.length) fs.mkdirSync(iconsDir, { recursive: true });
  let n = 0;
  for (const [id, b64] of entries) {
    fs.writeFileSync(path.join(iconsDir, `${id}.png`), Buffer.from(b64, 'base64'));
    n++;
  }
  if (n) wrote.push(`itemicons/ (${n})`);
}

console.log(`✓ Restored into ${targetDir}: ${wrote.join(', ') || '(nothing)'}`);
