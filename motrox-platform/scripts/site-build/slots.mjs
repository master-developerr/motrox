// Editable "slots": every piece of text, every photo and every page title/description on the website.
//
// A slot is found by what it says TODAY (its baseline), not by a marker in the page. So no page file has to change,
// and the HTML in the repository stays the baseline the build starts from. A slot's key is built from a short hash
// of its baseline plus its page and how many times that baseline already appeared on the page:
//
//   p:<page>:t:<hash>:<n>     this piece of text, in this place          g:t:<hash>   this text, everywhere it appears
//   p:<page>:i:<hash>:<n>     this photo, in this place                  g:i:<hash>   this photo file, everywhere it is used
//   p:<page>:m:<name>         the page title / search description / social titles
//
// An edit in this place beats an edit "everywhere". An edit that no longer matches anything (the page was changed by
// a developer) is reported, never silently dropped.
import crypto from 'node:crypto';
import path from 'node:path';
import {
  decodeEntities, encodeText, getAttr, hasClass, removeAttr, removeClass, setAttr, tokenize,
} from './html.mjs';
import { BASELINE_TOKENS } from './settings.mjs';

export const hash10 = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 10);
export const normText = (raw) => decodeEntities(raw).replace(/\s+/g, ' ').trim();

const LABELS = {
  h1: 'Heading', h2: 'Heading', h3: 'Heading', h4: 'Heading', h5: 'Heading', h6: 'Heading', p: 'Paragraph', li: 'List item',
  a: 'Link', button: 'Button', summary: 'Question', figcaption: 'Caption', time: 'Date', small: 'Small text', label: 'Form label',
  blockquote: 'Quote', td: 'Table cell', th: 'Table heading', dt: 'Term', dd: 'Description',
};
const REGIONS = { nav: 'Menu', footer: 'Footer', header: 'Header', form: 'Form', dialog: 'Form', aside: 'Side panel' };

const META_NAMES = {
  description: ['name', 'description'],
  og_title: ['property', 'og:title'],
  og_description: ['property', 'og:description'],
  tw_title: ['name', 'twitter:title'],
  tw_description: ['name', 'twitter:description'],
};

export const relFrom = (page, rootPath) => path.posix.relative(path.posix.dirname(page), rootPath);
const rootOf = (page, src) => path.posix.normalize(path.posix.join(path.posix.dirname(page), src));
const isLocal = (src) => !!src && !/^([a-z]+:|\/\/|data:|#)/i.test(src);

function parseSrcset(value, page) {
  if (!value) return null;
  const out = [];
  for (const part of value.split(',')) {
    const m = part.trim().match(/^(\S+)\s+(\d+)w$/);
    if (!m) return null;
    out.push({ src: rootOf(page, m[1]), w: Number(m[2]) });
  }
  return out.length ? out : null;
}

// What can sit in a page's head. The first other element starts the body, which is how a browser reads a page that leaves
// out <body> and </head> (the offer page does: without this rule nothing on it was found).
const HEAD_ONLY = new Set(['html', 'head', 'title', 'meta', 'link', 'style', 'script', 'base', 'noscript', 'template']);

/** Walks a page and lists its slots, each with the position of what it would change. */
export function scan(html, page) {
  const tokens = tokenize(html);
  const stack = [];
  const slots = [];
  const seen = new Map();
  const next = (kind, h) => {
    const k = `${kind}:${h}`;
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    return n;
  };
  let inBody = false;
  let video = null;

  tokens.forEach((t, i) => {
    if (!inBody && (t.type === 'open' || t.type === 'void') && !HEAD_ONLY.has(t.tag)) inBody = true;
    if (t.type === 'open') {
      stack.push({ tag: t.tag, idx: i, gal: /\sdata-gx-grid(\s|>|=)/.test(t.raw) || /class="filters"/.test(t.raw), blogList: /class="posts stairs/.test(t.raw), rev: /class="(?:reviews x-swipe|review-row x-swipe|g-score)"/.test(t.raw) });
      if (t.tag === 'body') inBody = true;
      if (t.tag === 'video' && inBody) video = { token: i, sources: [] };
    } else if (t.type === 'close') {
      if (t.tag === 'video' && video) {
        const first = video.sources.find((s) => isLocal(s.src))?.src ?? getAttr(tokens[video.token].raw, 'src') ?? getAttr(tokens[video.token].raw, 'poster');
        if (isLocal(first)) {
          const h = hash10(rootOf(page, first));
          const n = next('v', h);
          const poster = getAttr(tokens[video.token].raw, 'poster');
          slots.push({
            kind: 'video', key: `p:${page}:v:${h}:${n}`, gkey: `g:v:${h}`, token: video.token, hash: h, occ: n, region: 'Page',
            sources: video.sources, src: getAttr(tokens[video.token].raw, 'src'), poster: poster && isLocal(poster) ? rootOf(page, poster) : null,
            srcRoot: rootOf(page, first),
          });
        }
        video = null;
      }
      for (let j = stack.length - 1; j >= 0; j--) {
        if (stack[j].tag === t.tag) { stack.length = j; break; }
      }
    } else if (t.type === 'void') {
      if (t.tag === 'source' && video) {
        const src = getAttr(t.raw, 'src');
        video.sources.push({ token: i, type: getAttr(t.raw, 'type') ?? '', src, srcRoot: isLocal(src) ? rootOf(page, src) : null });
      } else if (t.tag === 'img' && inBody) {
        const src = getAttr(t.raw, 'src');
        if (!isLocal(src)) return;
        const h = hash10(rootOf(page, src)); // the file's real path, so "everywhere" also reaches pages in sub-folders
        const n = next('i', h);
        const region = REGIONS[[...stack].reverse().map((s) => s.tag).find((tag) => REGIONS[tag])] ?? 'Page';
        slots.push({
          kind: 'image', key: `p:${page}:i:${h}:${n}`, gkey: `g:i:${h}`, token: i, hash: h, occ: n, region,
          src, srcRoot: rootOf(page, src), srcset: parseSrcset(getAttr(t.raw, 'srcset'), page), hasSizes: getAttr(t.raw, 'sizes') !== null,
          alt: getAttr(t.raw, 'alt') ?? '', width: Number(getAttr(t.raw, 'width')) || null, height: Number(getAttr(t.raw, 'height')) || null,
          gallery: stack.some((s) => s.gal), blogList: stack.some((s) => s.blogList),
        });
      } else if (t.tag === 'meta') {
        for (const [name, [attrName, attrValue]] of Object.entries(META_NAMES)) {
          if (getAttr(t.raw, attrName) === attrValue && getAttr(t.raw, 'content') !== null) {
            slots.push({ kind: 'meta', key: `p:${page}:m:${name}`, name, token: i, text: decodeEntities(getAttr(t.raw, 'content')) });
          }
        }
      }
    } else if (t.type === 'text') {
      const parent = stack[stack.length - 1];
      if (!parent) return;
      if (parent.tag === 'title') {
        slots.push({ kind: 'meta', key: `p:${page}:m:title`, name: 'title', token: i, text: normText(t.raw), rawText: t.raw });
        return;
      }
      if (!inBody) return;
      const text = normText(t.raw);
      if (!text || !/[\p{L}\p{N}]/u.test(text)) return;
      const h = hash10(text);
      const n = next('t', h);
      const names = [...stack].reverse().map((s) => s.tag);
      const label = LABELS[names.find((tag) => LABELS[tag])] ?? 'Text';
      const region = REGIONS[names.find((tag) => REGIONS[tag])] ?? 'Page';
      slots.push({
        kind: 'text', key: `p:${page}:t:${h}:${n}`, gkey: `g:t:${h}`, token: i, parent: parent.idx, hash: h, occ: n,
        text, rawText: t.raw, label, region, gallery: stack.some((s) => s.gal), blogList: stack.some((s) => s.blogList), reviews: stack.some((s) => s.rev),
      });
    }
  });
  return { tokens, slots };
}

/** How many times each value the site-wide settings swap appears in a piece of text (used to keep their floors honest). */
export function settingTokenCounts(raw) {
  const out = {};
  const plain = normText(raw);
  if (plain === 'opening hours, every day') out.hours_slot = 1;
  if (plain === 'registered company name and trade licence number') out.company_slot = 1;
  for (const { key, from } of BASELINE_TOKENS) {
    const n = raw.split(from).length - 1;
    if (n) out[key] = n;
  }
  return out;
}

const pyAscii = (s) => JSON.stringify(s).replace(/[\u0080-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

function syncJsonLd(raw, pairs) {
  let out = raw;
  for (const [from, to] of pairs) {
    for (const enc of [(s) => JSON.stringify(s), pyAscii]) {
      const a = enc(from);
      if (out.includes(a)) out = out.split(a).join(enc(to));
    }
  }
  if (out !== raw) {
    const inner = out.replace(/^<script[^>]*>/i, '').replace(/<\/script\s*>$/i, '');
    JSON.parse(inner);
  }
  return out;
}

export const mediaPath = (id, file) => `assets/cms/${id}/${file}`;

/** A library photo as an image edit: the largest size is the main file, every size goes in the srcset. */
export function imageFromMedia(id, rec) {
  const sizes = rec.files.filter((f) => f.role === 'image').sort((a, b) => a.w - b.w);
  if (rec.kind !== 'image' || sizes.length === 0) throw new Error(`The library entry ${id} is not a photo, so nothing was published.`);
  const main = sizes[sizes.length - 1];
  return {
    src: mediaPath(id, main.file),
    ...(sizes.length > 1 ? { srcset: sizes.map((f) => ({ src: mediaPath(id, f.file), w: f.w })) } : {}),
    width: main.w, height: main.h,
  };
}

export function videoFiles(id, rec) {
  const mp4 = rec.files.find((f) => f.role === 'video');
  if (rec.kind !== 'video' || !mp4) throw new Error(`The library entry ${id} is not a video, so nothing was published.`);
  const webm = rec.files.find((f) => f.role === 'webm');
  const poster = rec.files.find((f) => f.role === 'poster');
  return { mp4: mediaPath(id, mp4.file), webm: webm ? mediaPath(id, webm.file) : null, poster: poster ? mediaPath(id, poster.file) : null };
}

function applyImage(tagRaw, slot, value, page) {
  let raw = tagRaw;
  if (value.src) {
    raw = setAttr(raw, 'src', relFrom(page, value.src));
    if (Array.isArray(value.srcset) && value.srcset.length && (slot.srcset !== null || slot.hasSizes)) {
      raw = setAttr(raw, 'srcset', value.srcset.map((s) => `${relFrom(page, s.src)} ${s.w}w`).join(', '));
    } else {
      raw = removeAttr(raw, 'srcset');
    }
    if (value.width) raw = setAttr(raw, 'width', String(value.width));
    if (value.height) raw = setAttr(raw, 'height', String(value.height));
  }
  if (typeof value.alt === 'string') raw = setAttr(raw, 'alt', value.alt);
  return raw;
}

/**
 * Applies staff edits to one page. `overrides` maps a key to { kind, value }.
 * Returns the new page plus which keys were used and how many settings values sat inside replaced text.
 */
export function applyOverrides(html, page, overrides, ctx = {}) {
  const get = (k) => (k ? overrides.get(k) : undefined);
  const mediaMap = ctx.media ?? new Map();
  const usedMedia = new Set();
  const lookup = (id) => {
    const rec = mediaMap.get(id);
    if (!rec) throw new Error(`A photo or video used by an edit (${id}) is missing from the release, so nothing was published.`);
    usedMedia.add(id);
    return rec;
  };
  const { tokens, slots } = scan(html, page);
  const out = tokens.map((t) => t.raw);
  const matched = new Set();
  const removed = {};
  const jsonPairs = [];
  const metaText = {};

  const noteRemoved = (raw) => {
    for (const [k, n] of Object.entries(settingTokenCounts(raw))) removed[k] = (removed[k] ?? 0) + n;
  };

  for (const slot of slots) {
    if (slot.kind === 'text') {
      const used = get(slot.key) ? slot.key : get(slot.gkey) ? slot.gkey : null;
      if (!used) continue;
      const { value } = overrides.get(used);
      matched.add(used);
      if (value.text === slot.text) continue;
      const raw = tokens[slot.token].raw;
      out[slot.token] = raw.match(/^\s*/)[0] + encodeText(value.text) + raw.match(/\s*$/)[0];
      if (hasClass(out[slot.parent], 'slot')) out[slot.parent] = removeClass(out[slot.parent], 'slot');
      noteRemoved(slot.rawText);
      jsonPairs.push([slot.text, value.text]);
    } else if (slot.kind === 'image') {
      const used = get(slot.key) ? slot.key : get(slot.gkey) ? slot.gkey : null;
      if (!used) continue;
      matched.add(used);
      let value = overrides.get(used).value;
      if (value.media) value = { ...imageFromMedia(value.media, lookup(value.media)), ...(value.alt !== undefined ? { alt: value.alt } : {}) };
      out[slot.token] = applyImage(tokens[slot.token].raw, slot, value, page);
      if (typeof value.alt === 'string') noteRemoved(slot.alt);
    } else if (slot.kind === 'video') {
      const used = get(slot.key) ? slot.key : get(slot.gkey) ? slot.gkey : null;
      if (!used) continue;
      matched.add(used);
      const id = overrides.get(used).value.media;
      const files = videoFiles(id, lookup(id));
      for (const s of slot.sources) {
        if (/webm/i.test(s.type)) out[s.token] = files.webm ? setAttr(tokens[s.token].raw, 'src', relFrom(page, files.webm)) : '';
        else out[s.token] = setAttr(tokens[s.token].raw, 'src', relFrom(page, files.mp4));
      }
      let open = tokens[slot.token].raw;
      if (slot.sources.length === 0 && slot.src) open = setAttr(open, 'src', relFrom(page, files.mp4));
      if (files.poster) open = setAttr(open, 'poster', relFrom(page, files.poster));
      out[slot.token] = open;
    } else if (slot.kind === 'meta') {
      metaText[slot.name] = slot;
      const ov = get(slot.key);
      if (!ov) continue;
      matched.add(slot.key);
      slot.new = ov.value.text;
    }
  }

  // A new page title or search description is also used for the social-sharing versions when they matched before.
  for (const [group, base] of [[['og_title', 'tw_title'], 'title'], [['og_description', 'tw_description'], 'description']]) {
    const src = metaText[base];
    if (!src || src.new === undefined) continue;
    for (const name of group) {
      const follower = metaText[name];
      if (follower && follower.new === undefined && follower.text === src.text) follower.new = src.new;
    }
  }
  for (const slot of Object.values(metaText)) {
    if (slot.new === undefined || slot.new === slot.text) continue;
    if (slot.name === 'title') {
      const raw = tokens[slot.token].raw;
      out[slot.token] = raw.match(/^\s*/)[0] + encodeText(slot.new) + raw.match(/\s*$/)[0];
    } else {
      out[slot.token] = setAttr(tokens[slot.token].raw, 'content', slot.new);
    }
    noteRemoved(slot.text);
    if (slot.name === 'title' || slot.name === 'description') jsonPairs.push([slot.text, slot.new]);
  }

  if (jsonPairs.length) {
    tokens.forEach((t, i) => {
      if (t.type === 'skip' && t.tag === 'script' && /application\/ld\+json/i.test(t.raw.slice(0, 200))) out[i] = syncJsonLd(out[i], jsonPairs);
    });
  }
  return { html: out.join(''), matched, removed, usedMedia };
}

/** Which edit keys could apply on this page (used to find edits that no longer match anything). */
export function slotKeys(html, page) {
  const keys = new Set();
  for (const s of scan(html, page).slots) {
    keys.add(s.key);
    if (s.gkey) keys.add(s.gkey);
  }
  return keys;
}
