// SEC-XSS — the one HTML-escape helper for the whole client.
//
// WHY THIS EXISTS: most player/author text (custom ITEM names, custom NPC name/title/idle, custom
// ZONE names + rumors, player names in the leaderboard / party panel / trade header / party invite)
// reaches the DOM through `innerHTML` template literals. Before this module the ONLY thing standing
// between an author-typed `<img src=x onerror=…>` and script execution was the server's join-time
// name regex — a single point of failure that the item/NPC/zone editors quietly routed around
// (their sanitizers stripped control characters, not markup). Escape at every render sink, so a
// regression in ANY server-side sanitizer degrades to ugly text instead of code execution.
//
// Node-safe (no DOM, no imports) so the unit tests can import it directly — see test/xss.mjs.
//
// PREFER `textContent` / createElement where the surrounding code is already building real nodes
// (renderCarve + renderShrine in ui.js are the model). Use escapeHtml only where a template literal
// is genuinely the simpler expression of the markup.

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

// Escape &, <, >, " and ' so the value is inert in BOTH element-content and quoted-attribute
// positions. `null`/`undefined` render as '' (not the string "undefined") — the sinks below
// interpolate optional server fields all over the place.
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}
