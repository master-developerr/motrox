// Page previews for the admin's visual editor (Phase 13): a copy of every page where each editable piece of text is
// wrapped in <mx-t data-k="key"> and each editable photo carries data-mx-i="key". The keys are the same ones the
// catalogue and the edits use, so clicking something in the preview opens exactly that piece in the editor.
//
// This is a copy for the admin only. The website's own pages are never changed. Scripts and noscript blocks are
// removed so the copy cannot track a visit, start animations or load anything else; the page's styles still apply.
import fs from 'node:fs';
import path from 'node:path';
import { encodeAttr, setAttr } from './html.mjs';
import { scan } from './slots.mjs';
import { siteFiles } from './site-files.mjs';

export const previewFileName = (page) => page.replace(/\//g, '__');

/** The preview of one page. */
export function buildPreview(html, page) {
  const { tokens, slots } = scan(html, page);
  const textAt = new Map();
  const imageAt = new Map();
  for (const s of slots) {
    if (s.kind === 'text') textAt.set(s.token, s.key);
    else if (s.kind === 'image') imageAt.set(s.token, s.key);
  }
  return tokens.map((t, i) => {
    if (t.type === 'skip' && (t.tag === 'script' || t.tag === 'noscript')) return '';
    if (t.type === 'text' && textAt.has(i)) return `<mx-t data-k="${encodeAttr(textAt.get(i))}">${t.raw}</mx-t>`;
    if (t.type === 'void' && imageAt.has(i)) return setAttr(t.raw, 'data-mx-i', imageAt.get(i));
    return t.raw;
  }).join('');
}

/** A preview for every page of the website: { 'services/brake-service.html': '<html>...' } */
export function buildPreviews(root) {
  const out = {};
  for (const page of siteFiles(root).filter((f) => f.endsWith('.html'))) {
    out[page] = buildPreview(fs.readFileSync(path.join(root, page), 'utf8'), page);
  }
  return out;
}

export function writePreviews(previews, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const [page, html] of Object.entries(previews)) fs.writeFileSync(path.join(dir, previewFileName(page)), html);
}
