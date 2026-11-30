// The gallery (Phase 13): the photo grid and filter buttons are generated from data. The data the page has today
// builds the identical page, and every edit changes exactly what it should.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { applyRelease } from './apply.mjs';
import { applyGallery, extractGallery, LAYOUTS, parseGallery, renderGallery, SEED_END, SEED_START, seedSql } from './gallery.mjs';
import { BASELINE } from './settings.mjs';
import { checkSite } from './seo-guard.mjs';
import { copySite } from './site-files.mjs';
import { mediaPath, scan } from './slots.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const made = [];
afterAll(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const page = read('gallery.html');
const baseline = () => structuredClone(extractGallery(page));
const PHOTO = '11111111-1111-1111-1111-111111111111';
const VIDEO = '22222222-2222-2222-2222-222222222222';
const sha = 'a'.repeat(64);
const library = new Map([
  [PHOTO, { kind: 'image', name: 'Upload', files: [{ file: '800w.webp', role: 'image', w: 800, h: 500, bytes: 1, sha256: sha, mime: 'image/webp' }, { file: '1600w.webp', role: 'image', w: 1600, h: 1000, bytes: 1, sha256: sha, mime: 'image/webp' }] }],
  [VIDEO, { kind: 'video', name: 'Film', files: [{ file: 'video.mp4', role: 'video', bytes: 1, sha256: sha, mime: 'video/mp4' }] }],
]);
const itemsOf = (html) => [...html.matchAll(/<li class="gx-t[^"]*" data-cat/g)].length;

describe('the gallery as it is today', () => {
  it('reads 15 photos and 4 categories from the page', () => {
    const g = baseline();
    expect(g.items).toHaveLength(15);
    expect(g.categories.map((c) => c.key)).toEqual(['engine', 'ac', 'under', 'team']);
    expect(g.categories[0].label).toBe('Engine & diagnostics');
    expect(g.items.find((i) => i.full.endsWith('w08.webp')).caption).toBe("Technician filming the underside of a car for the customer's video report");
  });

  it('builds the identical page from that data', () => {
    expect(applyGallery(page, baseline(), new Map()).html).toBe(page);
  });

  it('the data the database starts with is the data the page has (run "node scripts/gen-gallery-seed.mjs" if this fails)', () => {
    const sql = read('motrox-platform/supabase/migrations/20261130000015_gallery.sql').replace(/\r\n/g, '\n');
    const block = sql.slice(sql.indexOf(SEED_START) + SEED_START.length + 1, sql.indexOf(SEED_END) - 1);
    expect(block).toBe(seedSql(baseline()));
  });

  it('a release with the starting gallery and nothing else still builds the identical site', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-gal-'));
    made.push(dir);
    copySite(ROOT, dir);
    const res = applyRelease(dir, { version: 2, snapshot: { schema: 1, settings: { ...BASELINE }, overrides: {}, gallery: baseline(), media: {} } });
    expect(res.changed).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'gallery.html'), 'utf8')).toBe(page);
    for (const f of ['index.html', 'about.html', 'assets/js/site.js']) expect(fs.readFileSync(path.join(dir, f), 'utf8')).toBe(read(f));
  });

  it('keeps the gallery grid out of the page editor: its photos and captions are managed by the Gallery screen', () => {
    const slots = scan(page, 'gallery.html').slots;
    expect(slots.filter((s) => s.kind === 'image' && s.gallery)).toHaveLength(15);
    expect(slots.filter((s) => s.kind === 'text' && s.gallery).length).toBeGreaterThanOrEqual(40);
    expect(slots.filter((s) => s.kind === 'image' && !s.gallery).length).toBeGreaterThan(0); // the strip of photos at the top stays editable
    expect(slots.some((s) => s.kind === 'text' && !s.gallery && s.text.includes('Inside the'))).toBe(true);
  });
});

describe('editing the gallery', () => {
  it('hides a photo: it disappears, the others are renumbered, and the filter counts follow', () => {
    const g = baseline();
    g.items[0].visible = false; // the one big team photo
    const html = applyGallery(page, g, new Map()).html;
    expect(itemsOf(html)).toBe(14);
    expect(html).toContain('>All<span class="c">14</span>');
    expect(html).toContain('>The team<span class="c">3</span>');
    expect(html).toContain('data-gx="0"');
    expect(html).not.toContain('data-gx="14"');
    expect(html).not.toContain('Two Motrox technicians working on a car together</span>');
    expect(html).toMatch(/<li class="gx-t tall" data-cat="engine"><a href="assets\/gallery\/w01\.webp" data-gx="0"[^>]*><img[^>]*loading="eager"/);
  });

  it('a category with no visible photos has no filter button', () => {
    const g = baseline();
    for (const i of g.items) if (i.category === 'ac') i.visible = false;
    const html = applyGallery(page, g, new Map()).html;
    expect(html).not.toContain('data-gf="ac"');
    expect(html).toContain('data-gf="engine"');
  });

  it('changes a caption (used for the description too), a category and a layout, with the page\'s own escaping', () => {
    const g = baseline();
    g.items[1].caption = "Workshop's \"best\" bay & lift";
    g.items[1].caption = "Workshop's best bay & lift";
    g.items[1].category = 'team';
    g.items[1].layout = 'big';
    const html = applyGallery(page, g, new Map()).html;
    expect(html).toContain('aria-label="Open photo: Workshop&#x27;s best bay & lift"');
    expect(html).toContain('alt="Workshop&#x27;s best bay & lift"');
    expect(html).toContain('<span>Workshop&#x27;s best bay & lift</span>');
    expect(html).toContain('<li class="gx-t big" data-cat="team"><a href="assets/gallery/w01.webp"');
    expect(html).toContain('<small>The team</small>');
    g.items[1].caption = 'Fish &amp; chips &#x27; here';
    expect(applyGallery(page, g, new Map()).html).toContain('Fish &amp;amp; chips &amp;#x27; here');
  });

  it('adds a website photo at the end and moves another to the front', () => {
    const g = baseline();
    g.items.push({ src: 'assets/gallery/g1-s.webp', full: 'assets/workshop/g1.webp', w: 750, h: 625, caption: 'Added photo', category: 'ac', layout: '', visible: true });
    g.items.unshift(g.items.splice(5, 1)[0]);
    const html = applyGallery(page, g, new Map()).html;
    expect(itemsOf(html)).toBe(16);
    expect(html).toContain('<li class="gx-t" data-cat="ac"><a href="assets/workshop/g1.webp" data-gx="15"');
    expect(html).toContain('width="750" height="625"');
    expect(html).toMatch(/data-gx="0"[^>]*aria-label="Open photo: Brake work on the lift"/);
  });

  it('shows an uploaded photo: its smallest size in the grid, its largest in the viewer, its real size', () => {
    const g = baseline();
    g.items.push({ media: PHOTO, caption: 'Uploaded', category: 'team', layout: 'wide', visible: true });
    const r = applyGallery(page, g, library);
    expect(r.html).toContain(`<li class="gx-t wide" data-cat="team"><a href="${mediaPath(PHOTO, '1600w.webp')}" data-gx="15"`);
    expect(r.html).toContain(`<img src="${mediaPath(PHOTO, '800w.webp')}" alt="Uploaded" loading="lazy" decoding="async" width="800" height="500">`);
    expect([...r.usedMedia]).toEqual([PHOTO]);
  });

  it('a hidden uploaded photo needs no file', () => {
    const g = baseline();
    g.items.push({ media: PHOTO, caption: 'Uploaded', category: 'team', layout: '', visible: false });
    expect(renderGallery(g, library).usedMedia.size).toBe(0);
  });

  it('refuses an uploaded photo that is missing or is not a photo', () => {
    const g = baseline();
    g.items.push({ media: PHOTO, caption: 'x', category: 'team', layout: '', visible: true });
    expect(() => applyGallery(page, g, new Map())).toThrow(/missing from the release/);
    g.items[15].media = VIDEO;
    expect(() => applyGallery(page, g, library)).toThrow(/not a photo/);
  });

  it('refuses a page that has lost its gallery', () => {
    expect(() => applyGallery('<p>nothing here</p>', baseline(), new Map())).toThrow(/no longer has the photo grid/);
    expect(() => extractGallery('<p>nothing</p>')).toThrow(/no gallery/);
  });

  it('a whole build with edited gallery data changes the page and still passes the SEO check', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-gal-'));
    made.push(dir);
    copySite(ROOT, dir);
    const g = baseline();
    g.items[2].visible = false;
    g.items[3].caption = 'A better caption';
    const res = applyRelease(dir, { version: 3, snapshot: { schema: 1, settings: { ...BASELINE }, overrides: {}, gallery: g, media: {} } });
    expect(res.changed).toBe(true);
    const out = fs.readFileSync(path.join(dir, 'gallery.html'), 'utf8');
    expect(itemsOf(out)).toBe(14);
    expect(out).toContain('A better caption');
    expect(checkSite(dir).errors).toEqual([]);
  });
});

describe('the rules for gallery data in a release', () => {
  const ok = () => baseline();
  const bad = (mut) => { const g = ok(); mut(g); return () => parseGallery(g); };
  it('accepts the starting gallery and a missing one', () => {
    expect(parseGallery(ok()).items).toHaveLength(15);
    expect(parseGallery(undefined)).toBeNull();
  });
  it('refuses a gallery that is not valid', () => {
    expect(bad((g) => { g.items[0].caption = '<b>x</b>'; })).toThrow(/caption/);
    expect(bad((g) => { g.items[0].caption = 'say "hi"'; })).toThrow(/caption/);
    expect(bad((g) => { g.items[0].caption = ''; })).toThrow(/caption/);
    expect(bad((g) => { g.items[0].caption = 'x'.repeat(151); })).toThrow(/caption/);
    expect(bad((g) => { g.items[0].category = 'nope'; })).toThrow(/item/);
    expect(bad((g) => { g.items[0].layout = 'huge'; })).toThrow(/item/);
    expect(bad((g) => { g.items[0].visible = 'yes'; })).toThrow(/item/);
    expect(bad((g) => { g.items[0].src = 'https://evil.test/a.png'; })).toThrow(/photo/);
    expect(bad((g) => { g.items[0].full = 'assets/../x.png'; })).toThrow(/photo/);
    expect(bad((g) => { g.items[0].media = PHOTO; })).toThrow(/photo/);
    expect(bad((g) => { g.items[0] = { media: 'nope', caption: 'x', category: 'ac', layout: '', visible: true }; })).toThrow(/photo/);
    expect(bad((g) => { g.categories[0].key = 'Bad Key'; })).toThrow(/category/);
    expect(bad((g) => { g.categories[0].label = '<x>'; })).toThrow(/category/);
    expect(bad((g) => { g.categories.push({ ...g.categories[0] }); })).toThrow(/category/);
    expect(bad((g) => { g.items = Array.from({ length: 201 }, () => g.items[0]); })).toThrow(/too many/);
    expect(() => parseGallery({ categories: 'x', items: [] })).toThrow(/wrong shape/);
  });
  it('knows the layouts the page styles', () => {
    expect(LAYOUTS).toEqual(['', 'big', 'tall', 'wide', 'wide m-tall']);
    expect(read('assets/css/site.css')).toMatch(/\.gx-t\.big/);
    expect(read('assets/css/site.css')).toMatch(/\.gx-t\.tall/);
    expect(read('assets/css/site.css')).toMatch(/\.gx-t\.wide/);
  });
});
