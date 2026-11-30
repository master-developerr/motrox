// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { applyEdits, EDITOR_CSS, elementFor, hitAt, markSelected, MAX_PHOTO_BYTES, photoFrom, previewDoc } from './preview';
import { siteUrl, type ImageSlot, type OverrideMap, type PageManifest, type TextSlot } from './slots';

const text = (key: string, t: string): TextSlot => ({ key, gkey: 'g:' + key, text: t, label: 'Paragraph', region: 'Page', pages: 1, places: 1 });
const image = (key: string, src: string, extra: Partial<ImageSlot> = {}): ImageSlot => ({ key, gkey: 'g:' + key, src, srcset: null, hasSizes: false, alt: 'Original alt', width: 800, height: 600, region: 'Page', places: 1, ...extra });
const page = (texts: TextSlot[], images: ImageSlot[] = []): PageManifest => ({ page: 'about.html', title: 'About', meta: {}, texts, images, videos: [] });
const docOf = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const edits = (o: Record<string, { kind: 'text' | 'image'; value: Record<string, unknown> }>): OverrideMap => new Map(Object.entries(o).map(([key, v]) => [key, { key, ...v }]));
const none = () => null;

describe('previewDoc', () => {
  it('adds the editor styles, and never a <base> (the admin security policy forbids one)', () => {
    const root = previewDoc('<html><head><title>T</title></head><body>x</body></html>', 'about.html');
    expect(root).toContain('<head><style id="mx-style">');
    expect(root).not.toContain('<base');
    expect(previewDoc('<p>no head</p>', 'a.html').startsWith('<style id="mx-style">')).toBe(true);
  });
  it('turns relative addresses into website addresses, from the folder the page is in', () => {
    const sub = previewDoc('<head><link rel="stylesheet" href="../assets/css/site.css"><link rel=preload href=\'../assets/f.woff2\'></head><body><a href="brake-service.html">x</a><img src="../assets/a.webp" srcset="../assets/a-800.webp 800w, ../assets/a.webp 1500w"></body>', 'services/brake-service.html');
    expect(sub).toContain(`href="${siteUrl('assets/css/site.css')}"`);
    expect(sub).toContain(`href="${siteUrl('assets/f.woff2')}"`);
    expect(sub).toContain(`href="${siteUrl('services/brake-service.html')}"`);
    expect(sub).toContain(`srcset="${siteUrl('assets/a-800.webp')} 800w, ${siteUrl('assets/a.webp')} 1500w"`);
    const top = previewDoc('<img src="assets/a.webp">', 'about.html');
    expect(top).toContain(`src="${siteUrl('assets/a.webp')}"`);
  });
  it('leaves addresses that are already complete, anchors, phone and email links alone', () => {
    const html = '<a href="#top">a</a><a href="tel:+97144918009">b</a><a href="mailto:a@b.co">c</a><a href="https://wa.me/1">d</a><a href="//cdn.test/x.js">e</a><img src="data:image/gif;base64,AAA="><a href="">f</a>';
    const out = previewDoc(html, 'services/x.html');
    for (const keep of ['href="#top"', 'href="tel:+97144918009"', 'href="mailto:a@b.co"', 'href="https://wa.me/1"', 'href="//cdn.test/x.js"', 'src="data:image/gif;base64,AAA="', 'href=""']) expect(out).toContain(keep);
  });
});

describe('showing edits in the preview', () => {
  const html = '<body><p><mx-t data-k="t1"> Hello world </mx-t></p><img data-mx-i="i1" src="../assets/a.webp" srcset="../assets/a-800.webp 800w" alt="Orig"></body>';

  it('shows a saved text edit, keeps the spaces around it, and goes back when the edit is removed', () => {
    const d = docOf(html);
    const p = page([text('t1', 'Hello world')]);
    applyEdits(d, p, edits({ t1: { kind: 'text', value: { text: 'Welcome & <b>' } } }), none);
    expect(d.querySelector('mx-t')?.textContent).toBe(' Welcome & <b> ');
    expect(d.querySelector('b')).toBeNull(); // typed markup is only ever text
    applyEdits(d, p, edits({}), none);
    expect(d.querySelector('mx-t')?.innerHTML).toBe(' Hello world ');
  });

  it('shows the text as it is being typed, before it is saved', () => {
    const d = docOf(html);
    const p = page([text('t1', 'Hello world')]);
    applyEdits(d, p, edits({}), none, { key: 't1', text: 'Typing…' });
    expect(d.querySelector('mx-t')?.textContent).toBe(' Typing… ');
    applyEdits(d, p, edits({}), none, null);
    expect(d.querySelector('mx-t')?.textContent).toBe(' Hello world ');
  });

  it('an edit for everywhere reaches this place, and an edit for this place beats it', () => {
    const d = docOf(html);
    const p = page([text('t1', 'Hello world')]);
    applyEdits(d, p, edits({ 'g:t1': { kind: 'text', value: { text: 'Everywhere' } } }), none);
    expect(d.querySelector('mx-t')?.textContent?.trim()).toBe('Everywhere');
    applyEdits(d, p, edits({ 'g:t1': { kind: 'text', value: { text: 'Everywhere' } }, t1: { kind: 'text', value: { text: 'Here' } } }), none);
    expect(d.querySelector('mx-t')?.textContent?.trim()).toBe('Here');
  });

  it('shows a changed description of a photo without touching its file, and a replaced photo with its sizes', () => {
    const d = docOf(html);
    const p = page([], [image('i1', 'assets/a.webp', { srcset: [{ src: 'assets/a-800.webp', w: 800 }] })]);
    applyEdits(d, p, edits({ i1: { kind: 'image', value: { alt: 'New alt' } } }), none);
    const img = d.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('alt')).toBe('New alt');
    expect(img.getAttribute('src')).toBe(siteUrl('assets/a.webp'));
    applyEdits(d, p, edits({ i1: { kind: 'image', value: { src: 'assets/b.webp', srcset: [{ src: 'assets/b-800.webp', w: 800 }, { src: 'assets/b.webp', w: 1500 }] } } }), none);
    expect(img.getAttribute('src')).toBe(siteUrl('assets/b.webp'));
    expect(img.getAttribute('srcset')).toBe(`${siteUrl('assets/b-800.webp')} 800w, ${siteUrl('assets/b.webp')} 1500w`);
    applyEdits(d, p, edits({}), none);
    expect(img.getAttribute('src')).toBe('../assets/a.webp');
    expect(img.getAttribute('srcset')).toBe('../assets/a-800.webp 800w');
    expect(img.getAttribute('alt')).toBe('Orig');
  });

  it('shows an uploaded photo (and drops the old sizes), or keeps the old one until its address is known', () => {
    const d = docOf(html);
    const p = page([], [image('i1', 'assets/a.webp', { srcset: [{ src: 'assets/a-800.webp', w: 800 }] })]);
    const e = edits({ i1: { kind: 'image', value: { media: '11111111-1111-1111-1111-111111111111', alt: 'Mine' } } });
    applyEdits(d, p, e, none);
    const img = d.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('../assets/a.webp'); // unknown yet: no broken picture
    applyEdits(d, p, e, (id) => `https://api.test/media/${id}/1600.webp`);
    expect(img.getAttribute('src')).toBe('https://api.test/media/11111111-1111-1111-1111-111111111111/1600.webp');
    expect(img.hasAttribute('srcset')).toBe(false);
    expect(img.getAttribute('alt')).toBe('Mine');
  });

  it('leaves unknown markers and pieces alone', () => {
    const d = docOf('<body><mx-t data-k="other">Keep</mx-t><img data-mx-i="nope" src="x.webp"></body>');
    applyEdits(d, page([text('t1', 'a')], [image('i1', 'a')]), edits({}), none);
    expect(d.querySelector('mx-t')?.textContent).toBe('Keep');
    expect(d.querySelector('img')?.getAttribute('src')).toBe('x.webp');
  });
});

describe('pointing at the preview', () => {
  const d = docOf('<body><a href="/x"><mx-t data-k="t1">Link</mx-t></a><div class="card"><img data-mx-i="i1" src="a.webp"><span class="shade"></span></div></body>');

  it('finds the text that was clicked, even inside a link', () => {
    const t = d.querySelector('mx-t') as Element;
    expect(hitAt(d, 0, 0, t)).toMatchObject({ kind: 'text', key: 't1' });
    expect(hitAt(d, 0, 0, d.querySelector('a'))).toBeNull();
  });
  it('finds a photo under a shade that is laid over it', () => {
    const img = d.querySelector('img') as Element;
    const shade = d.querySelector('.shade') as Element;
    (d as Document).elementsFromPoint = () => [shade, img, d.body];
    expect(hitAt(d, 5, 5, shade)).toMatchObject({ kind: 'image', key: 'i1' });
  });
  it('marks one piece as selected and finds a piece by key', () => {
    const t = d.querySelector('mx-t') as Element;
    const img = d.querySelector('img') as Element;
    markSelected(d, t);
    markSelected(d, img);
    expect(d.querySelectorAll('.mx-sel')).toHaveLength(1);
    expect(img.classList.contains('mx-sel')).toBe(true);
    expect(elementFor(d, 't1')).toBe(t);
    expect(elementFor(d, 'i1')).toBe(img);
    expect(elementFor(d, 'missing')).toBeNull();
    markSelected(d, null);
    expect(d.querySelectorAll('.mx-sel')).toHaveLength(0);
  });
});

describe('dropping a photo file onto the page', () => {
  const file = (type: string, size = 1000) => ({ type, size, name: 'x' }) as unknown as File;
  it('takes the first file when it is a JPEG, PNG or WebP photo within the limit', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
      const f = file(type);
      expect(photoFrom({ files: [f, file('image/png')] })).toEqual({ file: f, problem: null });
    }
    expect(photoFrom({ files: [file('image/webp', MAX_PHOTO_BYTES)] }).file).not.toBeNull();
  });
  it('explains a file that cannot be used, and says nothing when no file was dropped', () => {
    expect(photoFrom({ files: [file('application/pdf')] })).toMatchObject({ file: null, problem: expect.stringMatching(/not a JPEG, PNG or WebP/) });
    expect(photoFrom({ files: [file('image/gif')] }).problem).toBeTruthy();
    expect(photoFrom({ files: [file('video/mp4')] }).problem).toMatch(/Photo library/);
    expect(photoFrom({ files: [file('image/jpeg', MAX_PHOTO_BYTES + 1)] }).problem).toMatch(/limit is 20 MB/);
    expect(photoFrom({ files: [] })).toEqual({ file: null, problem: null });
    expect(photoFrom(null)).toEqual({ file: null, problem: null });
    expect(photoFrom({})).toEqual({ file: null, problem: null });
  });
  it('outlines the photo a file is dragged over', () => {
    expect(EDITOR_CSS).toContain('.mx-drop');
  });
});
