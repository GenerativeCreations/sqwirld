// Client module-link check: a missing named import (e.g. importing a function a
// module forgot to export) is a hard ESM link error that blanks the whole page —
// but `node --check` is single-file and can't see it, and the server smoke test
// never imports the client bundle. This greps every relative `import { ... }` and
// asserts the target actually exports each name. Cheap, no bundler needed.

import fs from 'node:fs';
import path from 'node:path';

const dir = 'public/js';
let problems = 0;

for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  const re = /import\s*\{([^}]+)\}\s*from\s*['"](\.\/[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(src))) {
    const names = m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);
    const target = path.join(dir, m[2]);
    if (!fs.existsSync(target)) { console.log(`  ✗ ${f}: missing file ${m[2]}`); problems++; continue; }
    const tsrc = fs.readFileSync(target, 'utf8');
    for (const n of names) {
      const exported = new RegExp(`export\\s+(function|const|let|var|class)\\s+${n}\\b|export\\s*\\{[^}]*\\b${n}\\b`).test(tsrc);
      if (!exported) { console.log(`  ✗ ${f} imports '${n}' from ${m[2]} — NOT EXPORTED`); problems++; }
    }
  }
}

console.log(problems ? `\nIMPORTS FAIL (${problems})` : '\n✓ all client named imports resolve');
process.exit(problems ? 1 : 0);
