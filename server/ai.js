import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { S, send } from './state.js';
import { EDITOR_ENABLED } from './game.js';
import { sanitizeAssetSpec, assetSpecSystemPrompt } from '../shared/assetspec.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REQ_DIR = path.join(__dirname, '..', 'docs', 'requests');
// B7 (M11): the AI editor tracks (the PAID Anthropic 'aigen' + the 'aireq' file writer) require a
// SEPARATE explicit flag beyond the editor/owner gate. Default OFF, so the paid external path
// can't fire in prod even if the editor is left on — a founder must deliberately opt in.
const AI_EDITOR_ENABLED = process.env.AI_EDITOR_ENABLED === '1';
const ok = (p) => EDITOR_ENABLED && p.isOwner && AI_EDITOR_ENABLED;
const slugify = (s) => String(s || 'asset').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'asset';
let reqSeq = 0;

export function handleAiRequest(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!ok(p)) { send(sock, { t: 'airesult', ok: false, reason: 'Not authorized.' }); return; }
  try {
    fs.mkdirSync(REQ_DIR, { recursive: true });
    const stamp = (msg.stamp ? String(msg.stamp) : 'req').replace(/[^0-9a-zA-Z-]/g, '').slice(0, 24) || 'req';
    const base = `${stamp}-${slugify(msg.title || msg.prompt)}-${reqSeq++}`;
    let imgRef = '';
    const m = typeof msg.img === 'string' && msg.img.match(/^data:image\/(png|jpeg);base64,/);
    if (m) {
      const buf = Buffer.from(msg.img.slice(m[0].length), 'base64');
      if (buf.length > 0 && buf.length < 4 * 1024 * 1024) { imgRef = `${base}.${m[1] === 'jpeg' ? 'jpg' : 'png'}`; fs.writeFileSync(path.join(REQ_DIR, imgRef), buf); }
    }
    fs.writeFileSync(path.join(REQ_DIR, `${base}.md`), renderRequestMd(msg, imgRef));
    send(sock, { t: 'airesult', ok: true, mode: 'request', file: `docs/requests/${base}.md` });
  } catch (err) {
    send(sock, { t: 'airesult', ok: false, reason: 'Could not write request: ' + err.message });
  }
}

function renderRequestMd(msg, imgRef) {
  const out = [
    `# Asset request — ${msg.title || 'custom asset'}`, '',
    `- **zone:** ${msg.zone || '?'}`,
    `- **kind:** ${msg.improve ? 'improve an existing asset' : 'new asset'}`, '',
    '## What I want', '', msg.prompt || '(no description)', '',
  ];
  if (imgRef) out.push('## Screenshot', '', `![screenshot](${imgRef})`, '');
  out.push('## Selection context', '', '```json', JSON.stringify(msg.selection || null, null, 2), '```', '');
  out.push(
    '## Contract (for your agent)', '',
    'Produce a `shared/assetspec.js` spec — `{name,parts:[{prim,pos,size,rot,color}]}` —',
    'and/or a procedural builder in `public/js/props.js` / `public/js/decor.js`. Validate with',
    '`validateAssetSpec`, then add it to the catalog so it shows up in the editor palette.', '',
  );
  return out.join('\n');
}

export async function handleAiGen(p, msg) {
  const sock = S.sockets.get(p.id);
  if (!ok(p)) { send(sock, { t: 'airesult', ok: false, reason: 'Not authorized.' }); return; }
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) { send(sock, { t: 'airesult', ok: false, mode: 'gen', reason: 'No ANTHROPIC_API_KEY set — use 📤 Request (the coding agent) instead.' }); return; }
  try {
    const spec = sanitizeAssetSpec(await generateSpec(key, msg.prompt, msg.improve ? msg.selection : null));
    send(sock, { t: 'airesult', ok: true, mode: 'gen', spec, prompt: msg.prompt || '' });
  } catch (err) {
    send(sock, { t: 'airesult', ok: false, mode: 'gen', reason: 'AI error: ' + err.message });
  }
}

async function generateSpec(key, prompt, context) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || 'claude-opus-4-8',
      max_tokens: 1500,
      system: assetSpecSystemPrompt(),
      messages: [{ role: 'user', content: `Design: ${prompt || 'a charming little prop'}.` + (context ? ' Improve on this existing spec: ' + JSON.stringify(context).slice(0, 2000) : '') }],
    }),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  const text = (data.content || []).map((c) => c.text || '').join('');
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('no JSON in model reply');
  return JSON.parse(match[0]);
}
