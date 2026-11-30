// The gallery page (Phase 13): the photo grid and the filter buttons are generated from data, so staff can add,
// caption, categorise, reorder and hide photos. The markup written here is exactly what the page has today
// (a test proves the baseline data builds the identical page), so nothing changes until someone edits.
import { decodeEntities } from './html.mjs';
import { mediaPath } from './slots.mjs';

/** How the page writes text: an apostrophe as &#x27;, and an & only escaped where it could be read as a character code. */
const esc = (s) => s.replace(/&(?=[A-Za-z0-9#]+;)/g, '&amp;').replace(/'/g, '&#x27;');
const escLabel = (s) => s.replace(/&(?=[A-Za-z0-9#]+;)/g, '&amp;');

const GRID = /<ul class="gx-grid" data-gx-grid>[\s\S]*?<\/ul>/;
const FILTERS = /<div class="filters" role="group" aria-label="Filter photos">[\s\S]*?<\/div>/;
const ITEM = /<li class="gx-t([^"]*)" data-cat="([^"]*)"><a href="([^"]*)" data-gx="\d+" aria-label="Open photo: ([^"]*)"><img src="([^"]*)" alt="([^"]*)" loading="(?:eager|lazy)" decoding="async" width="(\d+)" height="(\d+)"><span class="gx-cap"><small>[^<]*<\/small><span>([^<]*)<\/span><\/span><\/a><\/li>/g;
const CHIP = /<button class="chip" type="button" data-gf="([^"]*)" aria-pressed="(?:true|false)">([^<]*)<span class="c">\d+<\/span><\/button>/g;

export const LAYOUTS = ['', 'big', 'tall', 'wide', 'wide m-tall'];
export const EAGER = 2; // the first photos load at once, the rest as they scroll into view
export const GALLERY_LIMITS = Object.freeze({ items: 200, categories: 12, caption: 150, label: 40 });

const TEXT = /^[^<>"\\\u0000-\u001f]+$/;
const ASSET = /^assets\/[A-Za-z0-9._/-]{1,200}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Reads the gallery data out of the page as it is today (used to seed the database and to test). */
export function extractGallery(html) {
  const grid = html.match(GRID)?.[0];
  const filters = html.match(FILTERS)?.[0];
  if (!grid || !filters) throw new Error('This page has no gallery.');
  const categories = [...filters.matchAll(CHIP)].filter((m) => m[1] !== 'all').map((m) => ({ key: m[1], label: decodeEntities(m[2]) }));
  const labelToKey = new Map(categories.map((c) => [c.key, c.label]));
  const items = [...grid.matchAll(ITEM)].map((m) => {
    if (m[4] !== m[6] || m[6] !== m[9]) throw new Error('A gallery photo has a different description and caption; the gallery cannot be edited as one text.');
    return { src: m[5], full: m[3], w: Number(m[7]), h: Number(m[8]), caption: decodeEntities(m[9]), category: m[2], layout: m[1].trim(), visible: true };
  });
  for (const it of items) if (!labelToKey.has(it.category)) throw new Error(`Unknown category ${it.category}`);
  return { categories, items };
}

/** Checks gallery data from a release. Returns it, or throws listing the problem. */
export function parseGallery(raw) {
  if (raw === undefined || raw === null) return null;
  const bad = (why) => new Error(`The gallery in the release is not valid (${why}), so nothing was published.`);
  if (typeof raw !== 'object' || !Array.isArray(raw.categories) || !Array.isArray(raw.items)) throw bad('wrong shape');
  if (raw.categories.length > GALLERY_LIMITS.categories || raw.items.length > GALLERY_LIMITS.items) throw bad('too many');
  const keys = new Set();
  for (const c of raw.categories) {
    if (!c || !/^[a-z0-9-]{1,24}$/.test(c.key ?? '') || typeof c.label !== 'string' || c.label.length < 1 || c.label.length > GALLERY_LIMITS.label || !TEXT.test(c.label) || keys.has(c.key)) throw bad('a category');
    keys.add(c.key);
  }
  for (const it of raw.items) {
    if (!it || typeof it.caption !== 'string' || it.caption.length < 1 || it.caption.length > GALLERY_LIMITS.caption || !TEXT.test(it.caption)) throw bad('a caption');
    if (!keys.has(it.category) || !LAYOUTS.includes(it.layout ?? '') || typeof it.visible !== 'boolean') throw bad('an item');
    const site = it.src !== undefined || it.full !== undefined;
    if (it.media !== undefined) {
      if (site || !UUID.test(it.media)) throw bad('a photo');
    } else if (!(ASSET.test(it.src ?? '') && ASSET.test(it.full ?? '') && !it.src.includes('..') && !it.full.includes('..') && Number.isInteger(it.w) && Number.isInteger(it.h) && it.w > 0 && it.h > 0)) {
      throw bad('a photo');
    }
  }
  return raw;
}

function resolve(item, media) {
  if (!item.media) return { thumb: item.src, full: item.full, w: item.w, h: item.h };
  const rec = media.get(item.media);
  if (!rec) throw new Error(`A photo used by the gallery (${item.media}) is missing from the release, so nothing was published.`);
  const sizes = rec.files.filter((f) => f.role === 'image').sort((a, b) => a.w - b.w);
  if (rec.kind !== 'image' || sizes.length === 0) throw new Error(`The library entry ${item.media} is not a photo, so nothing was published.`);
  return { thumb: mediaPath(item.media, sizes[0].file), full: mediaPath(item.media, sizes[sizes.length - 1].file), w: sizes[0].w, h: sizes[0].h };
}

/** The new filter buttons and photo grid for these items (hidden photos and empty categories are left out). */
export function renderGallery(gallery, media = new Map()) {
  const shown = gallery.items.filter((i) => i.visible);
  const label = new Map(gallery.categories.map((c) => [c.key, c.label]));
  const count = (key) => shown.filter((i) => i.category === key).length;
  const chip = (key, text, n, pressed) => `<button class="chip" type="button" data-gf="${key}" aria-pressed="${pressed}">${escLabel(text)}<span class="c">${n}</span></button>`;
  const filters = `<div class="filters" role="group" aria-label="Filter photos">${chip('all', 'All', shown.length, true)}${gallery.categories.filter((c) => count(c.key) > 0).map((c) => chip(c.key, c.label, count(c.key), false)).join('')}</div>`;
  const grid = `<ul class="gx-grid" data-gx-grid>${shown.map((it, i) => {
    const p = resolve(it, media);
    const cls = it.layout ? `gx-t ${it.layout}` : 'gx-t';
    const cap = esc(it.caption);
    return `<li class="${cls}" data-cat="${it.category}"><a href="${p.full}" data-gx="${i}" aria-label="Open photo: ${cap}"><img src="${p.thumb}" alt="${cap}" loading="${i < EAGER ? 'eager' : 'lazy'}" decoding="async" width="${p.w}" height="${p.h}"><span class="gx-cap"><small>${escLabel(label.get(it.category))}</small><span>${cap}</span></span></a></li>`;
  }).join('')}</ul>`;
  return { filters, grid, usedMedia: new Set(shown.filter((i) => i.media).map((i) => i.media)) };
}

/** Puts the generated filter buttons and grid into the gallery page. */
export function applyGallery(html, gallery, media) {
  if (!GRID.test(html) || !FILTERS.test(html)) throw new Error('The gallery page no longer has the photo grid the build expects, so nothing was published.');
  const r = renderGallery(gallery, media);
  return { html: html.replace(FILTERS, () => r.filters).replace(GRID, () => r.grid), usedMedia: r.usedMedia };
}

const sql = (s) => `'${s.replace(/'/g, "''")}'`;

/** The INSERT statements that give the database the gallery exactly as the page has it today. */
export function seedSql(gallery) {
  const cats = gallery.categories.map((c, i) => `  (${sql(c.key)}, ${sql(c.label)}, ${i + 1})`).join(',\n');
  const items = gallery.items
    .map((it, i) => `  (${(i + 1) * 10}, ${sql(it.src)}, ${sql(it.full)}, ${it.w}, ${it.h}, ${sql(it.caption)}, ${sql(it.category)}, ${sql(it.layout)}, ${it.visible})`)
    .join(',\n');
  return `insert into public.gallery_categories (key, label, position) values\n${cats};\n\ninsert into public.gallery_items (position, src, full_src, w, h, caption, category, layout, visible) values\n${items};`;
}

export const SEED_START = '-- BEGIN GALLERY SEED (generated by scripts/gen-gallery-seed.mjs from gallery.html; a test keeps it identical)';
export const SEED_END = '-- END GALLERY SEED';
