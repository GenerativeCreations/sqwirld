// Module-resolution hook so the Node test suite can import the BROWSER client module
// public/js/actors.js unchanged — it uses the import-map specifiers the page provides
// (`three`, `three/addons/`) and root-absolute paths (`/shared/...`). We remap those to
// the vendored THREE build and the repo's shared/ dir. Registered by test/actorarms.mjs.
import { pathToFileURL } from 'node:url';

const root = pathToFileURL(process.cwd() + '/').href; // npm test runs from the repo root
const THREE = new URL('public/vendor/three/three.module.js', root).href;
const ADDONS = new URL('public/vendor/three/addons/', root).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'three') return { url: THREE, shortCircuit: true };
  if (specifier.startsWith('three/addons/')) {
    return { url: ADDONS + specifier.slice('three/addons/'.length), shortCircuit: true };
  }
  if (specifier.startsWith('/')) { // root-absolute browser import (e.g. /shared/items.js)
    return { url: new URL(specifier.slice(1), root).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
