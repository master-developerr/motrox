// Uploaded photos and videos in the website build (Phase 13): finding videos, using library files in place of the
// old ones, fetching and checking the files, and what stops a damaged one.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { applyRelease } from './apply.mjs';
import { getAttr } from './html.mjs';
import { downloadMedia } from './media-files.mjs';
import { overrideProblem, parseMedia } from './overrides.mjs';
import { checkSite } from './seo-guard.mjs';
import { BASELINE } from './settings.mjs';
import { copySite } from './site-files.mjs';
import { applyOverrides, imageFromMedia, mediaPath, scan, videoFiles } from './slots.mjs';
import { runBuild } from '../build-site.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const made = [];
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-media-')); made.push(d); return d; };
afterAll(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const PHOTO = '11111111-1111-1111-1111-111111111111';
const VIDEO = '22222222-2222-2222-2222-222222222222';
const bytes = { '800w.webp': Buffer.from('small photo bytes'), '1600w.webp': Buffer.from('large photo bytes!!'), 'video.mp4': Buffer.from('mp4 bytes'), 'video.webm': Buffer.from('webm bytes'), 'poster.webp': Buffer.from('poster bytes') };
const entry = (file, role, extra = {}) => ({ file, role, bytes: bytes[file].length, sha256: sha(bytes[file]), mime: file.endsWith('.mp4') ? 'video/mp4' : file.endsWith('.webm') ? 'video/webm' : 'image/webp', ...extra });
const library = {
  [PHOTO]: { kind: 'image', name: 'Front', alt: null, width: 1600, height: 1000, files: [entry('800w.webp', 'image', { w: 800, h: 500 }), entry('1600w.webp', 'image', { w: 1600, h: 1000 })] },
  [VIDEO]: { kind: 'video', name: 'Hero', alt: null, width: 1920, height: 1080, files: [entry('video.mp4', 'video'), entry('video.webm', 'webm'), entry('poster.webp', 'poster', { w: 1920, h: 1080 })] },
};
const MP4_ONLY = '33333333-3333-3333-3333-333333333333';
library[MP4_ONLY] = { kind: 'video', name: 'Mp4 only', alt: null, width: 1280, height: 720, files: [entry('video.mp4', 'video')] };
const ov = (entries) => new Map(Object.entries(entries));
const release = (overrides, media = library) => ({ version: 2, snapshot: { schema: 1, settings: { ...BASELINE }, overrides, media } });
const fetchFrom = (files = bytes) => vi.fn(async (url) => {
  const m = String(url).match(/\/media\/file\/[^/]+\/([^/]+)$/);
  return m && files[m[1]] ? { ok: true, status: 200, arrayBuffer: async () => files[m[1]].buffer.slice(files[m[1]].byteOffset, files[m[1]].byteOffset + files[m[1]].length) } : { ok: false, status: 404 };
});

describe('finding videos', () => {
  it('finds the home page background video, which is waiting for a file, with its sources and poster', () => {
    const home = scan(read('index.html'), 'index.html').slots.filter((s) => s.kind === 'video');
    expect(home).toHaveLength(1);
    expect(home[0].sources.map((s) => s.type)).toEqual(['video/webm', 'video/mp4']);
    expect(home[0].poster).toBe('assets/hero/poster.webp');
    expect(home[0].srcRoot).toBe('assets/hero/motrox-hero.webm');
    expect(home[0].key).toMatch(/^p:index\.html:v:[0-9a-f]{10}:0$/);
    expect(home[0].gkey).toMatch(/^g:v:[0-9a-f]{10}$/);
  });
});

describe('using library photos and videos', () => {
  it('replaces a photo with an uploaded one: its largest size, all sizes, real dimensions, and the description', () => {
    const page = 'blog/minor-vs-major-service.html';
    const html = read(page);
    const slot = scan(html, page).slots.find((s) => s.kind === 'image' && s.srcRoot === 'assets/workshop/g2.webp');
    const res = applyOverrides(html, page, ov({ [slot.key]: { kind: 'image', value: { media: PHOTO, alt: 'The front of the workshop' } } }), { media: parseMedia(library) });
    const tag = res.html.match(/<img[^>]*alt="The front of the workshop"[^>]*>/)[0];
    expect(getAttr(tag, 'src')).toBe(`../${mediaPath(PHOTO, '1600w.webp')}`);
    expect(getAttr(tag, 'srcset')).toBe(`../${mediaPath(PHOTO, '800w.webp')} 800w, ../${mediaPath(PHOTO, '1600w.webp')} 1600w`);
    expect(getAttr(tag, 'width')).toBe('1600');
    expect(getAttr(tag, 'height')).toBe('1000');
    expect([...res.usedMedia]).toEqual([PHOTO]);
  });

  it('replaces the hero video: both sources, the poster, and removes the webm source when the upload has none', () => {
    const page = 'index.html';
    const html = read(page);
    const slot = scan(html, page).slots.find((s) => s.kind === 'video');
    const media = parseMedia(library);
    const both = applyOverrides(html, page, ov({ [slot.key]: { kind: 'video', value: { media: VIDEO } } }), { media });
    expect(both.html).toContain(`<source src="${mediaPath(VIDEO, 'video.mp4')}" type="video/mp4">`);
    expect(both.html).toContain(`<source src="${mediaPath(VIDEO, 'video.webm')}" type="video/webm">`);
    expect(both.html).toContain(`poster="${mediaPath(VIDEO, 'poster.webp')}"`);
    expect(both.html.match(/<source[^>]*>/g).join('')).not.toContain('assets/hero/motrox-hero');
    const mp4 = applyOverrides(html, page, ov({ [slot.key]: { kind: 'video', value: { media: MP4_ONLY } } }), { media });
    expect(mp4.html).toContain(mediaPath(MP4_ONLY, 'video.mp4'));
    expect(mp4.html).not.toContain('type="video/webm"');
    expect(mp4.html).toContain('poster="assets/hero/poster.webp"');
  });

  it('paths are right from a page in a sub-folder', () => {
    const page = 'offer/x.html';
    const html = '<body><video poster="p.jpg"><source src="v.mp4" type="video/mp4"></video></body>';
    const slot = scan(html, page).slots.find((s) => s.kind === 'video');
    const res = applyOverrides(html, page, ov({ [slot.key]: { kind: 'video', value: { media: VIDEO } } }), { media: parseMedia(library) });
    expect(res.html).toContain(`src="../${mediaPath(VIDEO, 'video.mp4')}"`);
    expect(res.html).toContain(`poster="../${mediaPath(VIDEO, 'poster.webp')}"`);
  });

  it('an edit that names a file missing from the release, or the wrong kind of file, stops the build', () => {
    const page = 'index.html';
    const html = read(page);
    const slot = scan(html, page).slots.find((s) => s.kind === 'video');
    expect(() => applyOverrides(html, page, ov({ [slot.key]: { kind: 'video', value: { media: VIDEO } } }), { media: new Map() })).toThrow(/missing from the release/);
    expect(() => applyOverrides(html, page, ov({ [slot.key]: { kind: 'video', value: { media: PHOTO } } }), { media: parseMedia(library) })).toThrow(/not a video/);
    const img = scan(html, page).slots.find((s) => s.kind === 'image');
    expect(() => applyOverrides(html, page, ov({ [img.key]: { kind: 'image', value: { media: VIDEO } } }), { media: parseMedia(library) })).toThrow(/not a photo/);
  });

  it('describes a library entry as an image edit or a set of video files', () => {
    expect(imageFromMedia(PHOTO, library[PHOTO])).toEqual({
      src: mediaPath(PHOTO, '1600w.webp'), srcset: [{ src: mediaPath(PHOTO, '800w.webp'), w: 800 }, { src: mediaPath(PHOTO, '1600w.webp'), w: 1600 }], width: 1600, height: 1000,
    });
    expect(videoFiles(VIDEO, library[VIDEO])).toEqual({ mp4: mediaPath(VIDEO, 'video.mp4'), webm: mediaPath(VIDEO, 'video.webm'), poster: mediaPath(VIDEO, 'poster.webp') });
  });
});

describe('rules for video edits and the library list a release carries', () => {
  const h = 'abcdef0123';
  it('a video edit names one library video and nothing else', () => {
    expect(overrideProblem(`g:v:${h}`, { kind: 'video', value: { media: VIDEO } })).toBeNull();
    expect(overrideProblem(`g:v:${h}`, { kind: 'video', value: { media: 'nope' } })).toMatch(/library video/);
    expect(overrideProblem(`g:v:${h}`, { kind: 'video', value: { media: VIDEO, src: 'assets/x.mp4' } })).toMatch(/library video/);
    expect(overrideProblem(`g:v:${h}`, { kind: 'video', value: {} })).toMatch(/library video/);
  });
  it('accepts a good library list and refuses a bad one', () => {
    expect(parseMedia(library).size).toBe(3);
    expect(parseMedia(undefined).size).toBe(0);
    const bad = (mut) => { const m = structuredClone(library); mut(m); return () => parseMedia(m); };
    expect(bad((m) => { m[PHOTO].files[0].file = '../x.webp'; })).toThrow(/not valid/);
    expect(bad((m) => { m[PHOTO].files[0].sha256 = 'zz'; })).toThrow(/not valid/);
    expect(bad((m) => { m[PHOTO].files[0].mime = 'text/html'; })).toThrow(/not valid/);
    expect(bad((m) => { m[PHOTO].files = []; })).toThrow(/not valid/);
    expect(bad((m) => { m[PHOTO].kind = 'audio'; })).toThrow(/not valid/);
    expect(bad((m) => { m['not-an-id'] = m[PHOTO]; })).toThrow(/not valid/);
    expect(() => parseMedia([])).toThrow(/format/);
  });
});

describe('fetching the uploaded files', () => {
  it('writes each file into the site and checks its size and fingerprint', async () => {
    const dir = mk();
    const fetchImpl = fetchFrom();
    const n = await downloadMedia({ dir, release: release({}), ids: new Set([PHOTO]), apiBase: 'https://api.test/v1', fetchImpl });
    expect(n).toBe(2);
    expect(fs.readFileSync(path.join(dir, mediaPath(PHOTO, '800w.webp')))).toEqual(bytes['800w.webp']);
    expect(String(fetchImpl.mock.calls[0][0])).toBe(`https://api.test/v1/media/file/${PHOTO}/800w.webp`);
    expect(await downloadMedia({ dir, release: release({}), ids: new Set(), apiBase: 'https://api.test/v1', fetchImpl })).toBe(0);
  });

  it('stops if a file does not match what was uploaded', async () => {
    const dir = mk();
    const tampered = { ...bytes, '1600w.webp': Buffer.from('large photo bytes!?') };
    await expect(downloadMedia({ dir, release: release({}), ids: new Set([PHOTO]), apiBase: 'https://api.test/v1', fetchImpl: fetchFrom(tampered) })).rejects.toThrow(/does not match/);
    const shorter = { ...bytes, '800w.webp': Buffer.from('short') };
    await expect(downloadMedia({ dir, release: release({}), ids: new Set([PHOTO]), apiBase: 'https://api.test/v1', fetchImpl: fetchFrom(shorter) })).rejects.toThrow(/does not match/);
  });

  it('retries, then says the live site was not changed', async () => {
    const dir = mk();
    const wait = async () => {};
    const flaky = vi.fn().mockRejectedValueOnce(new Error('net')).mockImplementation(fetchFrom());
    await expect(downloadMedia({ dir, release: release({}), ids: new Set([PHOTO]), apiBase: 'https://api.test/v1', fetchImpl: flaky, wait })).resolves.toBe(2);
    const dead = vi.fn().mockResolvedValue({ ok: false, status: 503 });
    await expect(downloadMedia({ dir, release: release({}), ids: new Set([PHOTO]), apiBase: 'https://api.test/v1', fetchImpl: dead, wait })).rejects.toThrow(/live site was not changed/);
    expect(dead).toHaveBeenCalledTimes(3);
  });

  it('needs somewhere to fetch from, and a library entry for every file', async () => {
    const dir = mk();
    await expect(downloadMedia({ dir, release: release({}), ids: new Set([PHOTO]), apiBase: undefined })).rejects.toThrow(/CONTENT_API_BASE/);
    await expect(downloadMedia({ dir, release: release({}, {}), ids: new Set([PHOTO]), apiBase: 'https://api.test/v1', fetchImpl: fetchFrom() })).rejects.toThrow(/missing from the release/);
  });
});

describe('a whole build with uploaded files', () => {
  it('replaces the hero video and a photo, fetches the files, and still passes the SEO check', async () => {
    const dir = mk();
    copySite(ROOT, dir);
    const home = scan(read('index.html'), 'index.html').slots;
    const about = scan(read('about.html'), 'about.html').slots.find((s) => s.kind === 'image');
    const rel = release({
      [home.find((s) => s.kind === 'video').key]: { kind: 'video', value: { media: VIDEO } },
      [about.key]: { kind: 'image', value: { media: PHOTO, alt: 'New photo' } },
    });
    const applied = applyRelease(dir, rel);
    expect([...applied.usedMedia].sort()).toEqual([PHOTO, VIDEO]);
    await downloadMedia({ dir, release: rel, ids: applied.usedMedia, apiBase: 'https://api.test/v1', fetchImpl: fetchFrom() });
    expect(checkSite(dir).errors).toEqual([]);
    expect(fs.existsSync(path.join(dir, mediaPath(VIDEO, 'video.mp4')))).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'index.html'), 'utf8')).toContain(mediaPath(VIDEO, 'video.mp4'));
  });

  it('the build command fetches files for a release that uses them, and reports a damaged file as a failed build', async () => {
    const root = mk();
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>Home</title><meta name="description" content="A page."><link rel="canonical" href="https://www.motroxauto.ae/"><body><h1>Hi</h1><img src="a.webp" alt="x" width="10" height="10"></body>');
    fs.writeFileSync(path.join(root, 'sitemap.xml'), '<urlset><url><loc>https://www.motroxauto.ae/</loc></url></urlset>');
    fs.mkdirSync(path.join(root, 'assets'));
    fs.writeFileSync(path.join(root, 'a.webp'), 'x');
    const key = scan(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), 'index.html').slots.find((s) => s.kind === 'image').key;
    const rel = { ok: true, version: 9, snapshot: release({ [key]: { kind: 'image', value: { media: PHOTO } } }).snapshot };
    const calls = [];
    const make = (files) => vi.fn(async (url, init) => {
      calls.push(String(url));
      if (String(url).endsWith('/content/release')) return { ok: true, status: 200, json: async () => rel };
      if (String(url).includes('/media/file/')) return fetchFrom(files)(url);
      return { ok: true, status: 200, json: async () => ({}) };
    });
    const ok = await runBuild({ root, out: path.join(root, '_site'), apiBase: 'https://api.test/v1', token: 't', fetchImpl: make(bytes), log: () => {}, wait: async () => {} });
    expect(ok.ok).toBe(true);
    expect(fs.existsSync(path.join(root, '_site', mediaPath(PHOTO, '1600w.webp')))).toBe(true);
    expect(fs.readFileSync(path.join(root, '_site', 'index.html'), 'utf8')).toContain(mediaPath(PHOTO, '1600w.webp'));

    const reports = [];
    const bad = vi.fn(async (url, init) => {
      if (String(url).endsWith('/build-report')) { reports.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({}) }; }
      return make({ ...bytes, '1600w.webp': Buffer.from('tampered'.padEnd(19, '!')) })(url, init);
    });
    await expect(runBuild({ root, out: path.join(root, '_site'), apiBase: 'https://api.test/v1', token: 't', fetchImpl: bad, log: () => {}, wait: async () => {} })).rejects.toThrow(/does not match/);
    expect(reports[0]).toMatchObject({ version: 9, state: 'failed' });
  });
});
