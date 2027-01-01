// THE CRAFT ACCENTS, IN ONE PLACE. Each craft window carries a palette, and two things
// OUTSIDE a window have to speak the same colour: the harvest ring drawn on the ground under
// a forage node (actors.js) and the Gather prompt over it (a CSS rule in index.html). When a
// craft's accent lived as three separate literals - a `:root` declaration in the stylesheet,
// a CRAFT_DOT table in ui.js, and a 0x hex in actors.js - "the ring and the window are one
// craft" was a promise kept only by whoever remembered to edit all three. This module is that
// promise as code: one table, and every consumer derives from it.
//
// WHY THE SOURCE IS JS AND NOT CSS. The 3D layer cannot read a CSS custom property it can
// trust: the art harness pages render actors.js without ever loading index.html's stylesheet,
// so getComputedStyle would hand back an empty string there. So the value lives in JS and the
// CSS tokens are SET from it: applyCraftAccents() declares --craft-forage, --craft-tinker and
// --craft-nutsmith on :root at boot (ui.js calls it once at import time), which is why the
// stylesheet has no `:root` rule for them. Every `var(--craft-*)` usage keeps working; it now
// reads a value that cannot drift from the ring's.
//
// WHY A '#rrggbb' STRING SUITS BOTH. three.js's Color constructor accepts a CSS hex string
// (Color.setStyle in the vendored build), so MeshBasicMaterial({ color: '#8ec95c' }) is the
// same material as { color: 0x8ec95c } - the one spelling feeds the stylesheet, the DOM dots
// and the mesh without conversion.
//
// NO TOP-LEVEL DOM ACCESS HERE. The node test suite imports ui.js and actors.js with no
// document at all, so applyCraftAccents() is a guarded no-op when there is nothing to style.

// These are the LIT variants, tuned to sit on a DARK ground (the world floor, the Larder's
// shelf, the Gather prompt). A craft's own window ground differs, so `--cw-accent` inside a
// data-craft block in index.html is tuned separately for it and is NOT one of these.
export const CRAFT_ACCENT = Object.freeze({
  forage: '#8ec95c',
  tinker: '#e0c163',
  nutsmith: '#f08a44',
});

// Declare the --craft-* tokens on an element (the document root, by default). Returns the
// element it styled, or null when there is no DOM to style - callers treat that as "nothing
// to do" rather than as a failure.
export function applyCraftAccents(root) {
  const target = root !== undefined
    ? root
    : (typeof document !== 'undefined' ? document.documentElement : null);
  if (!target) return null;
  for (const [name, hex] of Object.entries(CRAFT_ACCENT)) {
    target.style.setProperty('--craft-' + name, hex);
  }
  return target;
}
