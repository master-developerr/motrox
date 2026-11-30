// Editable text, photos and titles (Phase 13): found by what the pages say today, changed one at a time,
// never touching anything else. These run against the real site.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { applyRelease, EXPECTED_MIN } from './apply.mjs';
import { decodeEntities, encodeText, getAttr, removeClass, setAttr, tokenize } from './html.mjs';
import { imageSize } from './image-size.mjs';
import { buildManifest, manifestFileName, SHARED_PAGES } from './manifest.mjs';
import { buildPreview, buildPreviews, previewFileName } from './preview.mjs';
import { kindOfKey, overrideProblem, parseOverrides } from './overrides.mjs';
import { applyOverrides, hash10, normText, scan, slotKeys } from './slots.mjs';
import { BASELINE } from './settings.mjs';
import { copySite, siteFiles } from './site-files.mjs';
import { checkSite } from './seo-guard.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const pages = siteFiles(ROOT).filter((f) => f.endsWith('.html'));
const made = [];
afterAll(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const ov = (entries) => new Map(Object.entries(entries));
const text = (value) => ({ kind: 'text', value: { text: value } });

describe('the HTML scanner', () => {
  it('gives every page back byte for byte', () => {
    for (const page of pages) {
      const html = read(page);
      expect(tokenize(html).map((t) => t.raw).join(''), page).toBe(html);
    }
  });

  it('reads and writes attributes and entities safely', () => {
    const tag = '<img data-src="x" src="a.webp" alt="Car&#x27;s &amp; more" width=10>';
    expect(getAttr(tag, 'src')).toBe('a.webp');
    expect(getAttr(tag, 'alt')).toBe("Car's & more");
    expect(getAttr(tag, 'width')).toBe('10');
    expect(getAttr(tag, 'missing')).toBeNull();
    expect(setAttr(tag, 'alt', 'A "new" <one> & co')).toContain('alt="A &quot;new&quot; &lt;one&gt; &amp; co"');
    expect(setAttr('<img src="a">', 'alt', 'x')).toBe('<img src="a" alt="x">');
    expect(setAttr('<img src="a" />', 'alt', 'x')).toBe('<img src="a" alt="x" />');
    expect(removeClass('<span class="slot big">', 'slot')).toBe('<span class="big">');
    expect(removeClass('<span class="slot">', 'slot')).toBe('<span>');
    expect(decodeEntities('Dubai&#x27;s &amp; &nbsp;x &lt;b&gt; &#65;')).toBe("Dubai's &  x <b> A");
    expect(encodeText('A & B <c>  ')).toBe('A &amp; B &lt;c&gt; &nbsp;');
  });
});

describe('finding slots', () => {
  it('finds text, photos and titles on every page, with a unique key each', () => {
    let texts = 0;
    let images = 0;
    for (const page of pages) {
      const { slots } = scan(read(page), page);
      const keys = slots.map((s) => s.key);
      expect(new Set(keys).size, page).toBe(keys.length);
      expect(slots.some((s) => s.kind === 'meta' && s.name === 'title'), page).toBe(true);
      expect(slots.some((s) => s.kind === 'meta' && s.name === 'description'), page).toBe(true);
      texts += slots.filter((s) => s.kind === 'text').length;
      images += slots.filter((s) => s.kind === 'image').length;
    }
    expect(texts).toBeGreaterThan(9000);
    expect(images).toBeGreaterThan(450);
  });

  it('keys follow what the text says, so adding other text to a page does not move them', () => {
    const html = '<body><p>Hello world</p><p>Other</p><p>Hello world</p></body>';
    const a = scan(html, 'x.html').slots;
    expect(a.map((s) => s.key)).toEqual([`p:x.html:t:${hash10('Hello world')}:0`, `p:x.html:t:${hash10('Other')}:0`, `p:x.html:t:${hash10('Hello world')}:1`]);
    const b = scan('<body><p>New first</p>' + html.slice(6), 'x.html').slots.map((s) => s.key);
    expect(b).toContain(`p:x.html:t:${hash10('Hello world')}:1`);
    expect(b).toContain(`p:x.html:t:${hash10('Other')}:0`);
  });

  it('ignores scripts, styles, icons and punctuation-only text', () => {
    const html = '<head><title>T</title><style>.a{}</style></head><body><script>var a = "words";</script><svg><title>icon</title></svg><p>·</p><p>Real words</p><noscript>no js</noscript></body>';
    const slots = scan(html, 'x.html').slots;
    expect(slots.filter((s) => s.kind === 'text').map((s) => s.text)).toEqual(['Real words']);
  });

  it('describes where a piece of text sits', () => {
    const html = '<body><nav><a href="/">Home</a></nav><main><h1>Big title</h1></main><footer><p>Foot</p></footer></body>';
    const t = scan(html, 'x.html').slots.filter((s) => s.kind === 'text').map((s) => `${s.region}/${s.label}/${s.text}`);
    expect(t).toEqual(['Menu/Link/Home', 'Page/Heading/Big title', 'Footer/Paragraph/Foot']);
  });

  it('a photo used on a page in a sub-folder has the same "everywhere" key as on the main pages', () => {
    const byFile = new Map();
    for (const page of pages) {
      for (const s of scan(read(page), page).slots.filter((x) => x.kind === 'image')) {
        const set = byFile.get(s.srcRoot) ?? new Map();
        set.set(page.includes('/') ? 'sub' : 'root', s.gkey);
        byFile.set(s.srcRoot, set);
      }
    }
    const both = [...byFile.entries()].filter(([, m]) => m.has('sub') && m.has('root'));
    expect(both.length).toBeGreaterThan(0);
    for (const [file, m] of both) expect(m.get('sub'), file).toBe(m.get('root'));
  });

  it('only lists photos the site itself serves', () => {
    const html = '<body><img src="a.webp" alt="x"><img src="https://cdn.test/b.png" alt="y"><img src="data:image/png;base64,AAA" alt="z"></body>';
    expect(scan(html, 'x.html').slots.filter((s) => s.kind === 'image').map((s) => s.src)).toEqual(['a.webp']);
  });
});

describe('applying edits', () => {
  it('with no edits every page comes out identical', () => {
    for (const page of pages) {
      const html = read(page);
      expect(applyOverrides(html, page, new Map()).html, page).toBe(html);
    }
  });

  it('changes one piece of text and nothing else', () => {
    const page = 'about.html';
    const html = read(page);
    const slot = scan(html, page).slots.find((s) => s.kind === 'text' && s.region === 'Page' && s.label === 'Paragraph' && s.text.length > 40);
    const res = applyOverrides(html, page, ov({ [slot.key]: text('A brand new sentence & more.') }));
    expect(res.matched.has(slot.key)).toBe(true);
    expect(res.html).toContain('A brand new sentence &amp; more.');
    expect(res.html.length).not.toBe(html.length);
    const before = tokenize(html);
    const after = tokenize(res.html);
    expect(after.length).toBe(before.length);
    const changed = before.filter((t, i) => t.raw !== after[i].raw);
    expect(changed).toHaveLength(1);
    expect(normText(changed[0].raw)).toBe(slot.text);
  });

  it('keeps the spaces around the text so the layout does not shift', () => {
    const html = '<body><p>\n  Old words\n</p></body>';
    const key = scan(html, 'x.html').slots[0].key;
    expect(applyOverrides(html, 'x.html', ov({ [key]: text('New') })).html).toBe('<body><p>\n  New\n</p></body>');
  });

  it('an "everywhere" edit changes every place the same text appears, on every page; an edit in one place beats it', () => {
    const slot = scan(read('index.html'), 'index.html').slots.find((s) => s.kind === 'text' && s.region === 'Menu' && s.text === 'Services');
    expect(slot).toBeTruthy();
    for (const page of ['index.html', 'about.html', 'services/brake-service.html']) {
      const res = applyOverrides(read(page), page, ov({ [slot.gkey]: text('Our services') }));
      expect(res.html, page).toContain('Our services');
      expect(res.matched.has(slot.gkey)).toBe(true);
    }
    const page = 'index.html';
    const here = applyOverrides(read(page), page, ov({ [slot.gkey]: text('Our services'), [slot.key]: text('Only here') }));
    expect(here.html).toContain('Only here');
    expect(here.html.split('Our services').length - 1).toBeGreaterThan(0);
    expect(here.html.split('Only here').length - 1).toBe(1);
  });

  it('replacing a placeholder removes its dashed placeholder look', () => {
    const page = 'contact.html';
    const html = read(page);
    const slot = scan(html, page).slots.find((s) => s.text === 'opening hours, every day');
    const res = applyOverrides(html, page, ov({ [slot.key]: text('Mon to Sat, 9 to 7') }));
    expect(res.html).toContain('<b>Mon to Sat, 9 to 7</b>');
    expect(res.removed.hours_slot).toBe(1);
  });

  it('keeps structured data in step with visible text it repeats', () => {
    let done = false;
    for (const page of pages.filter((p) => p.startsWith('services/'))) {
      const html = read(page);
      const { slots } = scan(html, page);
      const slot = slots.find((s) => s.kind === 'text' && s.text.length > 30 && html.includes(JSON.stringify(s.text)));
      if (!slot) continue;
      const res = applyOverrides(html, page, ov({ [slot.key]: text('Rewritten answer for search engines.') }));
      expect(res.html).not.toContain(JSON.stringify(slot.text));
      expect(res.html).toContain('"Rewritten answer for search engines."');
      for (const m of res.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(m[1]);
      done = true;
      break;
    }
    expect(done).toBe(true);
  });

  it('changes the page title and search description, and the social versions that matched them', () => {
    const page = 'gallery.html';
    const html = read(page);
    const { slots } = scan(html, page);
    const title = slots.find((s) => s.name === 'title');
    expect(slots.find((s) => s.name === 'og_title').text).toBe(title.text);
    const res = applyOverrides(html, page, ov({ [title.key]: { kind: 'meta', value: { text: 'New gallery title' } } }));
    expect(res.html).toContain('<title>New gallery title</title>');
    expect(res.html).toContain('<meta property="og:title" content="New gallery title">');
    expect(res.html).toContain('<meta name="twitter:title" content="New gallery title">');
    const desc = slots.find((s) => s.name === 'description');
    const res2 = applyOverrides(html, page, ov({ [desc.key]: { kind: 'meta', value: { text: 'A new search description' } } }));
    expect(res2.html).toContain('content="A new search description"');
  });

  it('changes a photo description (alt text) only', () => {
    const page = 'index.html';
    const html = read(page);
    const slot = scan(html, page).slots.find((s) => s.kind === 'image' && s.src === 'assets/services/02-major.webp');
    const res = applyOverrides(html, page, ov({ [slot.key]: { kind: 'image', value: { alt: 'A "better" description' } } }));
    expect(res.html).toContain('alt="A &quot;better&quot; description"');
    expect(res.html).toContain('src="assets/services/02-major.webp"');
    expect(res.html).toContain('srcset="assets/services/02-major-480.webp 480w, assets/services/02-major.webp 640w"');
  });

  it('replaces a photo with another one from the library, with the right paths from any page', () => {
    const value = {
      src: 'assets/workshop/g5.webp',
      srcset: [{ src: 'assets/workshop/g5-800.webp', w: 800 }, { src: 'assets/workshop/g5.webp', w: 1100 }],
      width: 1100, height: 785, alt: 'Technicians at work',
    };
    const page = 'blog/minor-vs-major-service.html';
    const html = read(page);
    const slot = scan(html, page).slots.find((s) => s.kind === 'image' && s.srcRoot === 'assets/workshop/g2.webp');
    const res = applyOverrides(html, page, ov({ [slot.key]: { kind: 'image', value } }));
    const tag = res.html.match(/<img[^>]*alt="Technicians at work"[^>]*>/)[0];
    expect(getAttr(tag, 'src')).toBe('../assets/workshop/g5.webp');
    expect(getAttr(tag, 'srcset')).toBe('../assets/workshop/g5-800.webp 800w, ../assets/workshop/g5.webp 1100w');
    expect(getAttr(tag, 'width')).toBe('1100');
    expect(getAttr(tag, 'height')).toBe('785');
    expect(getAttr(tag, 'sizes')).toBe('(max-width:760px) 100vw, 50vw');
  });

  it('a photo without its own sizes gets a plain src, so the browser never picks the wrong size', () => {
    const page = 'index.html';
    const html = read(page);
    const slot = scan(html, page).slots.find((s) => s.kind === 'image' && s.srcset === null && !s.hasSizes);
    const res = applyOverrides(html, page, ov({ [slot.key]: { kind: 'image', value: { src: 'assets/workshop/g5.webp', srcset: [{ src: 'assets/workshop/g5-800.webp', w: 800 }], width: 1100, height: 785 } } }));
    const tag = res.html.match(/<img[^>]*src="assets\/workshop\/g5\.webp"[^>]*>/)[0];
    expect(getAttr(tag, 'srcset')).toBeNull();
  });

  it('pages stay valid after edits: the SEO guard still passes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-slots-'));
    made.push(dir);
    copySite(ROOT, dir);
    const page = 'about.html';
    const slots = scan(read(page), page).slots;
    const t = slots.find((s) => s.kind === 'text' && s.label === 'Paragraph' && s.region === 'Page');
    const i = slots.find((s) => s.kind === 'image');
    const release = {
      version: 3,
      snapshot: {
        schema: 1,
        settings: { ...BASELINE },
        overrides: {
          [t.key]: text('Edited paragraph.'),
          [i.key]: { kind: 'image', value: { alt: 'Edited description' } },
          'p:about.html:m:title': { kind: 'meta', value: { text: 'About us, edited' } },
        },
      },
    };
    const res = applyRelease(dir, release);
    expect(res.changed).toBe(true);
    expect(res.orphans).toEqual([]);
    expect(res.edits).toBe(3);
    expect(checkSite(dir).errors).toEqual([]);
    expect(fs.readFileSync(path.join(dir, page), 'utf8')).toContain('Edited paragraph.');
  });
});

describe('edits that no longer match, and edits next to site details', () => {
  const build = (overrides, settings = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-slots-'));
    made.push(dir);
    copySite(ROOT, dir);
    return { dir, ...applyRelease(dir, { version: 2, snapshot: { schema: 1, settings: { ...BASELINE, ...settings }, overrides } }) };
  };

  it('reports edits that match nothing instead of dropping them silently', () => {
    const { orphans } = build({
      [`p:about.html:t:${hash10('Text that is not on the page')}:0`]: text('x'),
      [`g:t:${hash10('Also not anywhere')}`]: text('y'),
      [`p:gone.html:m:title`]: { kind: 'meta', value: { text: 'z' } },
    });
    expect(orphans).toHaveLength(3);
  });

  it('a text edit that removes a phone number from a page does not trip the site-details safety check', () => {
    const page = 'contact.html';
    const slot = scan(read(page), page).slots.find((s) => s.kind === 'text' && s.text.includes('+971 4 491 8009'));
    expect(slot).toBeTruthy();
    const { dir } = build({ [slot.key]: text('Call the workshop') }, { phone_display: '+971 4 555 0100' });
    expect(fs.readFileSync(path.join(dir, page), 'utf8')).toContain('Call the workshop');
    expect(fs.readFileSync(path.join(dir, 'index.html'), 'utf8')).toContain('+971 4 555 0100');
  });

  it('editing the hours or company placeholder by hand does not trip the safety check either', () => {
    const page = 'contact.html';
    const slot = scan(read(page), page).slots.find((s) => s.text === 'opening hours, every day');
    const hours = { mon: { open: '09:00', close: '19:00' }, tue: { open: '09:00', close: '19:00' }, wed: { open: '09:00', close: '19:00' }, thu: { open: '09:00', close: '19:00' }, fri: { open: '09:00', close: '19:00' }, sat: { open: '09:00', close: '19:00' }, sun: { closed: true } };
    const { dir } = build({ [slot.key]: text('By appointment') }, { hours });
    expect(fs.readFileSync(path.join(dir, page), 'utf8')).toContain('By appointment');
  });

  it('refuses an invalid edit before touching any page', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-slots-'));
    made.push(dir);
    copySite(ROOT, dir);
    const bad = { 'p:about.html:m:title': { kind: 'meta', value: { text: '<script>x</script>' } } };
    expect(() => applyRelease(dir, { version: 2, snapshot: { schema: 1, settings: { ...BASELINE }, overrides: bad } })).toThrow(/not valid/);
    expect(fs.readFileSync(path.join(dir, 'about.html'), 'utf8')).toBe(read('about.html'));
  });
});

describe('edit rules (the same ones the database enforces)', () => {
  const h = hash10('x');
  it('knows what kind each key is for', () => {
    expect(kindOfKey(`g:t:${h}`)).toBe('text');
    expect(kindOfKey(`g:i:${h}`)).toBe('image');
    expect(kindOfKey(`p:services/a.html:t:${h}:0`)).toBe('text');
    expect(kindOfKey(`p:a.html:i:${h}:12`)).toBe('image');
    expect(kindOfKey('p:a.html:m:title')).toBe('meta');
    for (const bad of ['', 'x', 'g:t:xyz', `g:z:${h}`, `p:../a.html:t:${h}:0`, `p:a/../b.html:i:${h}:0`, 'p:a.html:m:other', `p:a.html:t:${h}`]) expect(kindOfKey(bad), bad).toBeNull();
  });

  it('checks text, titles and photo edits', () => {
    const t = `g:t:${h}`;
    expect(overrideProblem(t, text('Fine text'))).toBeNull();
    expect(overrideProblem(t, text(''))).toMatch(/text must be/);
    expect(overrideProblem(t, text('has <b>'))).toMatch(/no < or >/);
    expect(overrideProblem(t, text('x'.repeat(2001)))).toMatch(/text must be/);
    expect(overrideProblem(t, { kind: 'image', value: { text: 'x' } })).toMatch(/kind/);
    expect(overrideProblem('p:a.html:m:title', { kind: 'meta', value: { text: 'x'.repeat(301) } })).toMatch(/text must be/);
    const i = `g:i:${h}`;
    expect(overrideProblem(i, { kind: 'image', value: { alt: 'Fine' } })).toBeNull();
    expect(overrideProblem(i, { kind: 'image', value: {} })).toMatch(/must change/);
    expect(overrideProblem(i, { kind: 'image', value: { src: 'assets/a/b.webp', width: 10, height: 10 } })).toBeNull();
    expect(overrideProblem(i, { kind: 'image', value: { src: 'http://evil.test/x.png' } })).toMatch(/assets/);
    expect(overrideProblem(i, { kind: 'image', value: { src: 'assets/../secret.png' } })).toMatch(/assets/);
    expect(overrideProblem(i, { kind: 'image', value: { src: 'assets/a.webp', media: 'a0a0a0a0-a0a0-a0a0-a0a0-a0a0a0a0a0a0' } })).toMatch(/not both/);
    expect(overrideProblem(i, { kind: 'image', value: { alt: 'x'.repeat(301) } })).toMatch(/alt text/);
    expect(overrideProblem(i, { kind: 'image', value: { width: 0, src: 'assets/a.webp' } })).toMatch(/width/);
    expect(overrideProblem(i, { kind: 'image', value: { onerror: 'x' } })).toMatch(/unknown/);
    expect(overrideProblem(i, { kind: 'image', value: { src: 'assets/a.webp', srcset: [{ src: 'http://x', w: 1 }] } })).toMatch(/srcset/);
  });

  it('parses a whole release or refuses it', () => {
    expect(parseOverrides(undefined).size).toBe(0);
    expect(parseOverrides({ [`g:t:${h}`]: text('ok') }).size).toBe(1);
    expect(() => parseOverrides({ [`g:t:${h}`]: text('<'), nope: text('x') })).toThrow(/2 edits|not valid/);
    expect(() => parseOverrides([])).toThrow(/format/);
  });
});

describe('the catalogue the admin reads', () => {
  it('reads the real size of photos', () => {
    expect(imageSize(fs.readFileSync(path.join(ROOT, 'assets/services/02-major.webp')))).toEqual({ width: 640, height: 480 });
    expect(imageSize(fs.readFileSync(path.join(ROOT, 'assets/og.jpg')))).toEqual(expect.objectContaining({ width: expect.any(Number) }));
    expect(imageSize(fs.readFileSync(path.join(ROOT, 'assets/logo-dark.png')))).toEqual(expect.objectContaining({ height: expect.any(Number) }));
    expect(imageSize(Buffer.from('not an image at all, just some text of enough length'))).toBeNull();
  });

  it('lists every page and every photo file, and marks text the site details manage', () => {
    const m = buildManifest(ROOT);
    expect(m.index.map((p) => p.page).sort()).toEqual([...pages].sort());
    expect(m.media.length).toBeGreaterThan(90);
    expect(m.media.find((x) => x.src === 'assets/workshop/g5.webp')).toMatchObject({ width: 1100, height: 785 });
    expect(m.media.every((x) => x.src.startsWith('assets/'))).toBe(true);
    const contact = m.pages['contact.html'];
    expect(contact.texts.some((t) => t.managed && t.text.includes('+971 4 491 8009'))).toBe(true);
    expect(contact.texts.some((t) => t.text === 'opening hours, every day' && t.managed)).toBe(true);
    expect(contact.images.length).toBeGreaterThan(0);
    expect(m.pages['index.html'].meta.title.text).toContain('Motrox');
  });

  it('matches the files the admin ships (run "npm run slots" if this fails)', () => {
    const dir = path.join(ROOT, 'motrox-platform', 'apps', 'admin', 'public', 'slots');
    const m = buildManifest(ROOT);
    const load = (name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    expect(load('index.json')).toEqual(m.index);
    expect(load('media.json')).toEqual(m.media);
    for (const [page, data] of Object.entries(m.pages)) expect(load(manifestFileName(page)), page).toEqual(data);
    expect(load('shared.json')).toEqual(m.shared);
    expect(fs.readdirSync(dir).length).toBe(Object.keys(m.pages).length + 3);
  });

  it('lists what is shared across pages once: the menu, footer, enquiry form and the logo', () => {
    const m = buildManifest(ROOT);
    const { texts, images } = m.shared;
    expect(texts.length).toBeGreaterThan(100);
    expect(new Set(texts.map((t) => t.gkey)).size).toBe(texts.length);
    expect(texts.every((t) => t.pages >= SHARED_PAGES)).toBe(true);
    expect(texts.some((t) => t.region === 'Menu') && texts.some((t) => t.region === 'Footer') && texts.some((t) => t.region === 'Form')).toBe(true);
    // phone numbers, email and address are changed under Site details, never here
    expect(texts.some((t) => /491 8009|info@motroxauto/.test(t.text))).toBe(false);
    // the logo is one photo used in the menu panel, the top bar and the footer
    const logo = images.find((i) => i.src === 'assets/logo-reversed.webp');
    expect(logo?.regions).toEqual(expect.arrayContaining(['Footer', 'Header']));
    expect(logo?.pages).toBeGreaterThan(40);
    expect(new Set(images.map((i) => i.gkey)).size).toBe(images.length);
    // the page lists leave shared pieces out: counts are what is specific to the page
    const about = m.pages['about.html'];
    expect(about.images.some((i) => i.shared)).toBe(true);
    expect(m.index.find((p) => p.page === 'about.html').images).toBe(about.images.filter((i) => !i.shared).length);
    expect(m.index.find((p) => p.page === 'about.html').texts).toBe(about.texts.filter((t) => !t.managed && t.pages < SHARED_PAGES).length);
  });

  it('has a preview of every page, marking each editable text and photo with its key, and nothing else changed', () => {
    const dir = path.join(ROOT, 'motrox-platform', 'apps', 'admin', 'public', 'preview');
    const previews = buildPreviews(ROOT);
    expect(Object.keys(previews).length).toBe(52);
    expect(fs.readdirSync(dir).length).toBe(52);
    for (const [page, html] of Object.entries(previews)) {
      expect(fs.readFileSync(path.join(dir, previewFileName(page)), 'utf8'), `${page}: run "npm run slots"`).toBe(html);
      const original = read(page);
      const { slots } = scan(original, page);
      const texts = slots.filter((s) => s.kind === 'text');
      const images = slots.filter((s) => s.kind === 'image');
      // every piece has one marker, with the key the catalogue uses
      expect([...html.matchAll(/<mx-t data-k="([^"]+)">/g)].map((m) => m[1])).toEqual(texts.map((s) => s.key));
      expect([...html.matchAll(/ data-mx-i="([^"]+)"/g)].map((m) => m[1])).toEqual(images.map((s) => s.key));
      // no script or noscript can run or load in a preview
      expect(html, page).not.toMatch(/<script|<noscript/i);
      // take the markers out again and the page is the original (less its scripts)
      const unmarked = html.replace(/<mx-t data-k="[^"]*">/g, '').replace(/<\/mx-t>/g, '').replace(/ data-mx-i="[^"]*"/g, '');
      const withoutScripts = original.replace(/<(script|noscript)\b(?:"[^"]*"|'[^']*'|[^>"'])*>[\s\S]*?<\/\1\s*>/gi, '');
      expect(unmarked, page).toBe(withoutScripts);
    }
  });

  it('marks a small page exactly', () => {
    const html = buildPreview('<html><head><title>T</title><script>x()</script></head><body><h1>Hello <b>big</b> world</h1><img src="assets/a.webp" alt="A"><noscript><img src="t.gif"></noscript></body></html>', 'a.html');
    const k = (s) => 'p:a.html:t:' + hash10(s) + ':0';
    expect(html).toBe('<html><head><title>T</title></head><body><h1><mx-t data-k="' + k('Hello') + '">Hello </mx-t><b><mx-t data-k="' + k('big') + '">big</mx-t></b><mx-t data-k="' + k('world') + '"> world</mx-t></h1><img src="assets/a.webp" alt="A" data-mx-i="p:a.html:i:' + hash10('assets/a.webp') + ':0"></body></html>');
  });

  it('every key in the admin files is one the database accepts', () => {
    const m = buildManifest(ROOT);
    for (const p of Object.values(m.pages)) {
      for (const t of p.texts) { expect(kindOfKey(t.key)).toBe('text'); expect(kindOfKey(t.gkey)).toBe('text'); }
      for (const i of p.images) { expect(kindOfKey(i.key)).toBe('image'); expect(kindOfKey(i.gkey)).toBe('image'); }
      for (const mt of Object.values(p.meta)) expect(kindOfKey(mt.key)).toBe('meta');
    }
  });

  it('slotKeys lists what could apply on a page', () => {
    const keys = slotKeys(read('about.html'), 'about.html');
    expect(keys.size).toBeGreaterThan(100);
    expect([...keys].every((k) => kindOfKey(k))).toBe(true);
  });

  it('the settings floors are untouched by this feature', () => {
    expect(EXPECTED_MIN.phone_digits).toBe(337);
  });
});
