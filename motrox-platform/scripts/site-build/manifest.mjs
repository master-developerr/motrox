// The catalogue the admin editor shows: for every page, its editable text, photos, title and description, and a
// library of every photo file on the site. Generated from the pages themselves (npm run slots) and checked by a
// test, so it can never drift from the HTML. Everything in it is already public on the website.
import fs from 'node:fs';
import path from 'node:path';
import { imageSize } from './image-size.mjs';
import { hash10, scan, settingTokenCounts } from './slots.mjs';
import { siteFiles } from './site-files.mjs';

const IMAGE_EXT = new Set(['.webp', '.jpg', '.jpeg', '.png', '.gif', '.svg']);

export const manifestFileName = (page) => page.replace(/\//g, '__') + '.json';

/** Text or a photo that appears on this many pages or more is "shared": the menu, footer, enquiry form, logo. The admin edits it once. */
export const SHARED_PAGES = 5;

/** The blog's pages are generated from the Blog screen: their own text and photos are changed there (the menu and footer stay shared). */
const blogOwned = (page, region) => page.startsWith('blog/') && (region === 'Page' || region === 'Side panel');

const managedBySettings = (text) => Object.keys(settingTokenCounts(text)).length > 0;

export function buildManifest(root) {
  const present = new Set(siteFiles(root));
  const pages = [...present].filter((f) => f.endsWith('.html'));
  const scanned = pages.map((page) => ({ page, ...scan(fs.readFileSync(path.join(root, page), 'utf8'), page) }));

  // how widely each text and each photo file is used across the whole site
  const textUse = new Map();
  const fileUse = new Map();
  const imagePages = new Map(); // photo edit key -> pages it is on
  const imageRegions = new Map(); // photo edit key -> parts of the pages it is in (Header, Footer, Page, ...)
  for (const { page, slots } of scanned) {
    for (const s of slots) {
      if (s.kind === 'text') {
        const u = textUse.get(s.hash) ?? { total: 0, pages: new Set() };
        u.total++;
        u.pages.add(page);
        textUse.set(s.hash, u);
      } else if (s.kind === 'image') {
        fileUse.set(s.srcRoot, (fileUse.get(s.srcRoot) ?? 0) + 1);
        if (!imagePages.has(s.gkey)) imagePages.set(s.gkey, new Set());
        imagePages.get(s.gkey).add(page);
        if (!imageRegions.has(s.gkey)) imageRegions.set(s.gkey, new Set());
        imageRegions.get(s.gkey).add(s.region);
      }
    }
  }

  const out = { index: [], pages: {}, media: [], shared: { texts: [], images: [] } };
  const sharedSeen = new Set();
  const uses = new Map(); // photo file -> placements
  const entries = new Map(); // photo file -> best description of it

  for (const { page, slots } of scanned) {
    const texts = [];
    const images = [];
    const videos = [];
    const meta = {};
    for (const s of slots) {
      if (s.kind === 'text') {
        const u = textUse.get(s.hash);
        const managed = s.gallery ? 'gallery' : s.reviews ? 'reviews' : s.blogList || blogOwned(page, s.region) ? 'blog' : managedBySettings(s.rawText) ? 'settings' : null;
        texts.push({
          key: s.key, gkey: s.gkey, text: s.text, label: s.label, region: s.region,
          pages: u.pages.size, places: u.total, ...(managed ? { managed } : {}),
        });
        if (!managed && u.pages.size >= SHARED_PAGES && !sharedSeen.has(s.gkey)) {
          sharedSeen.add(s.gkey);
          out.shared.texts.push({ gkey: s.gkey, text: s.text, label: s.label, region: s.region, pages: u.pages.size });
        }
      } else if (s.kind === 'image') {
        const imgManaged = s.gallery ? 'gallery' : s.blogList || blogOwned(page, s.region) ? 'blog' : null;
        const shared = !imgManaged && (imageRegions.get(s.gkey).has('Header') || imageRegions.get(s.gkey).has('Footer') || imagePages.get(s.gkey).size >= SHARED_PAGES);
        images.push({
          key: s.key, gkey: s.gkey, src: s.srcRoot, srcset: s.srcset, hasSizes: s.hasSizes, alt: s.alt,
          width: s.width, height: s.height, region: s.region, places: fileUse.get(s.srcRoot), ...(imgManaged ? { managed: imgManaged } : {}), ...(shared ? { shared: true } : {}),
        });
        if (shared && !sharedSeen.has(s.gkey)) {
          sharedSeen.add(s.gkey);
          out.shared.images.push({
            gkey: s.gkey, src: s.srcRoot, srcset: s.srcset, hasSizes: s.hasSizes, alt: s.alt, width: s.width, height: s.height, region: s.region,
            places: fileUse.get(s.srcRoot), pages: imagePages.get(s.gkey).size, regions: [...imageRegions.get(s.gkey)].sort(),
          });
        }
        if (!uses.has(s.srcRoot)) uses.set(s.srcRoot, []);
        uses.get(s.srcRoot).push({ page, key: s.key });
        const e = entries.get(s.srcRoot) ?? { srcset: null, alts: new Set() };
        if (!e.srcset && s.srcset) e.srcset = s.srcset;
        if (s.alt) e.alts.add(s.alt);
        entries.set(s.srcRoot, e);
      } else if (s.kind === 'video') {
        videos.push({
          key: s.key, gkey: s.gkey, sources: s.sources.filter((x) => x.srcRoot).map((x) => ({ src: x.srcRoot, type: x.type })), poster: s.poster, region: s.region,
          missing: s.sources.filter((x) => x.srcRoot).every((x) => !present.has(x.srcRoot)),
        });
      } else if (s.kind === 'meta') {
        meta[s.name] = { key: s.key, text: s.text };
      }
    }
    out.pages[page] = { page, title: meta.title?.text ?? page, meta, texts, images, videos, ...(page.startsWith('blog/') ? { managedBy: 'blog' } : {}) };
    out.index.push({
      // what is specific to this page: the shared menu, footer, form and repeated photos are edited under Shared sections
      page, title: meta.title?.text ?? page, texts: texts.filter((t) => !t.managed && t.pages < SHARED_PAGES).length, images: images.filter((i) => !i.shared).length, videos: videos.length,
      group: page.includes('/') ? page.split('/')[0] : 'pages',
    });
  }

  // every photo file in assets/, not only the ones a page uses today
  const all = siteFiles(root).filter((f) => f.startsWith('assets/') && IMAGE_EXT.has(path.extname(f).toLowerCase()));
  const variants = new Set();
  for (const e of entries.values()) for (const v of e.srcset ?? []) variants.add(v.src);
  for (const file of all) {
    if (variants.has(file) && !entries.has(file)) continue; // a smaller size of another photo
    const e = entries.get(file);
    const size = imageSize(fs.readFileSync(path.join(root, file)));
    out.media.push({
      src: file,
      gkey: `g:i:${hash10(file)}`,
      folder: file.split('/').length > 2 ? file.split('/')[1] : 'other',
      width: size?.width ?? null,
      height: size?.height ?? null,
      bytes: sizeInGit(path.join(root, file)),
      srcset: e?.srcset ?? null,
      alts: e ? [...e.alts].slice(0, 3) : [],
      uses: uses.get(file) ?? [],
    });
  }
  out.media.sort((a, b) => a.src.localeCompare(b.src));
  return out;
}

/** File size as stored in git: a text file (an SVG) has Windows line endings on some disks, which must not change the number. */
function sizeInGit(file) {
  const size = fs.statSync(file).size;
  if (path.extname(file).toLowerCase() !== '.svg') return size;
  return fs.readFileSync(file).filter((c) => c !== 13).length;
}

/** Writes the catalogue as small files the admin loads one page at a time. */
export function writeManifest(manifest, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const write = (name, data) => fs.writeFileSync(path.join(dir, name), JSON.stringify(data) + '\n');
  write('index.json', manifest.index);
  write('media.json', manifest.media);
  write('shared.json', manifest.shared);
  for (const [page, data] of Object.entries(manifest.pages)) write(manifestFileName(page), data);
}
