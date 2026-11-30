// The blog (Phase 13): posts are data and every blog page is generated. The posts the site has today build the
// identical pages, and every edit changes exactly what it should.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { applyRelease } from './apply.mjs';
import {
  buildBlog, dateText, esc, extractBlog, htmlToBody, parseBlog, renderBody, renderRedirect, renderSitemap, SEED_END, SEED_START, seedSql,
} from './blog.mjs';
import { buildManifest } from './manifest.mjs';
import { BASELINE } from './settings.mjs';
import { checkSite } from './seo-guard.mjs';
import { copySite } from './site-files.mjs';
import { mediaPath } from './slots.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const made = [];
afterAll(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const sitemap = read('sitemap.xml');
const baseline = () => structuredClone(extractBlog(read, sitemap));
const newPost = (over = {}) => ({
  slug: 'winter-tyre-checks', old_slugs: [], title: 'Five quick tyre checks before a long drive', seo_title: 'Tyre checks before a long drive | Motrox Dubai',
  description: "What to look at on your tyres before a road trip, and when it's time to replace them.", category: 'Tyres', author: 'By the Motrox team',
  published_on: '2026-12-05', modified_on: '2026-12-05', read_minutes: 3,
  hero: { src: 'assets/workshop/g4.webp', srcset: [{ src: 'assets/workshop/g4-800.webp', w: 800 }, { src: 'assets/workshop/g4.webp', w: 1100 }], alt: "A technician's view of a wheel on the lift" },
  services: [{ path: 'services/wheel-alignment-balancing.html', label: 'Wheel alignment and balancing' }],
  body: "Tyres are the only part of your car that touches the road.\n\n## 1. Pressure\n\nCheck it cold, and **every month**.\n\n- Use the figure on the door sticker\n- Not the one on the tyre wall\n\n> Not sure? Send us a photo of the sticker on WhatsApp and we'll tell you.\n\nSee our [brake service](../services/brake-service.html) too.",
  ...over,
});
const withPosts = (...extra) => ({ posts: [...baseline().posts, ...extra] });
const build = (blog, media = new Map()) => buildBlog(read, blog, media);

describe('the blog as it is today', () => {
  it('reads three posts, newest first, from the real pages', () => {
    const b = baseline();
    expect(b.posts.map((p) => p.slug)).toEqual(['dubai-heat-and-your-car', 'minor-vs-major-service', 'signs-your-brakes-need-attention']);
    expect(b.posts[1]).toMatchObject({ category: 'Servicing', published_on: '2026-11-12', read_minutes: 5, author: 'By the Motrox team', modified_on: '2026-11-26' });
    expect(b.posts[1].services.map((s) => s.path)).toEqual(['services/engine-oil-filter-change.html', 'services/major-service.html', 'services/car-inspection.html']);
    expect(b.posts[0].title).toBe("What Dubai's summer heat does to your car, and how to stay ahead of it");
    expect(b.posts[1].body.startsWith('"Minor", "major"')).toBe(true);
    expect(b.posts[1].body).toContain('- **Check the dashboard.** Most BMW');
    expect(b.posts[1].body).toContain('> Not sure what your car is due?');
  });

  it('builds every blog page, the index and the sitemap byte for byte as they are', () => {
    const built = build(baseline());
    expect([...built.files.keys()].sort()).toEqual(['blog/dubai-heat-and-your-car.html', 'blog/index.html', 'blog/minor-vs-major-service.html', 'blog/signs-your-brakes-need-attention.html', 'index.html']);
    for (const [rel, text] of built.files) expect(text, rel).toBe(read(rel));
    expect(renderSitemap(sitemap, built.posts)).toBe(sitemap);
  });

  it('the data the database starts with is the data the pages have (run "node scripts/gen-blog-seed.mjs" if this fails)', () => {
    const sql = read('motrox-platform/supabase/migrations/20261130000016_blog.sql').replace(/\r\n/g, '\n');
    const block = sql.slice(sql.indexOf(SEED_START) + SEED_START.length + 1, sql.indexOf(SEED_END) - 1);
    expect(block).toBe(seedSql(baseline()));
  });

  it('a release with the starting blog and nothing else still builds the identical site', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-blog-'));
    made.push(dir);
    copySite(ROOT, dir);
    applyRelease(dir, { version: 2, snapshot: { schema: 1, settings: { ...BASELINE }, overrides: {}, blog: baseline(), media: {} } });
    for (const f of ['blog/index.html', 'blog/minor-vs-major-service.html', 'sitemap.xml', 'index.html']) expect(fs.readFileSync(path.join(dir, f), 'utf8'), f).toBe(read(f));
    expect(read('index.html')).toContain('<div class="posts stairs x-swipe" data-stairs>');
  });

  it('the blog pages are managed by the Blog screen, and the menu and footer stay shared', () => {
    const m = buildManifest(ROOT);
    const post = m.pages['blog/minor-vs-major-service.html'];
    expect(post.managedBy).toBe('blog');
    expect(post.texts.filter((t) => t.region === 'Page').every((t) => t.managed === 'blog')).toBe(true);
    expect(post.images.filter((i) => i.region === 'Page').every((i) => i.managed === 'blog')).toBe(true);
    expect(post.texts.some((t) => t.region === 'Menu' && !t.managed)).toBe(true);
    const home = m.pages['index.html'];
    expect(home.texts.filter((t) => t.managed === 'blog').length).toBeGreaterThan(8); // the strip of latest articles
    expect(home.images.filter((i) => i.managed === 'blog')).toHaveLength(3);
    expect(home.texts.some((t) => t.region === 'Page' && !t.managed)).toBe(true);
    expect(m.pages['about.html'].managedBy).toBeUndefined();
  });
});

describe('the article text', () => {
  it('writes paragraphs, headings, lists, notes, bold and links', () => {
    const html = renderBody("Hello & welcome <b>.\nSecond line.\n\n## A heading\n\n- one **two**\n- [three](../services/brake-service.html)\n\n> A note", '\n');
    expect(html).toBe('<p>Hello &amp; welcome &lt;b&gt;. Second line.</p>\n<h2>A heading</h2>\n<ul>\n<li>one <strong>two</strong></li>\n<li><a href="../services/brake-service.html">three</a></li>\n</ul>\n<p class="note">A note</p>');
    expect(renderBody('Quotes "stay" and it\'s fine.')).toBe('<p>Quotes "stay" and it\'s fine.</p>');
    expect(renderBody('a\r\n\r\nb', '\r\n')).toBe('<p>a</p>\r\n<p>b</p>');
  });
  it('reads the page markup back into the same text', () => {
    const text = "Intro with **bold**.\n\n## Heading\n\n- first\n- second **x**\n\n> A note\n\nA [link](https://www.motroxauto.ae/) here & there.";
    expect(htmlToBody(renderBody(text))).toBe(text);
  });
  it('refuses markup it cannot edit', () => {
    expect(() => htmlToBody('<p>x</p><div>other</div>')).toThrow(/cannot edit/);
    expect(() => htmlToBody('<p>x</p>\n<img src="a">')).toThrow(/cannot edit/);
  });
  it('writes dates and escapes the way the pages do', () => {
    expect(dateText('2026-11-04')).toBe('4 November 2026');
    expect(dateText('2026-12-25')).toBe('25 December 2026');
    expect(esc(`It's "a" & <b>`)).toBe('It&#x27;s &quot;a&quot; &amp; &lt;b&gt;');
  });
});

describe('writing a new post', () => {
  it('makes its page: title, address, sharing details, structured data, heading, services, WhatsApp link and article', () => {
    const built = build(withPosts(newPost()));
    const page = built.files.get('blog/winter-tyre-checks.html');
    expect(page).toContain('<title>Tyre checks before a long drive | Motrox Dubai</title>');
    expect(page).toContain('<link rel="canonical" href="https://www.motroxauto.ae/blog/winter-tyre-checks.html">');
    expect(page).toContain('<meta property="og:image" content="https://www.motroxauto.ae/assets/workshop/g4.webp">');
    expect(page).toContain('<meta name="description" content="What to look at on your tyres before a road trip, and when it&#x27;s time to replace them.">');
    expect(page).toContain('"@type": "BlogPosting", "headline": "Five quick tyre checks before a long drive", "datePublished": "2026-12-05"');
    expect(page).toContain('<span class="eyebrow" data-hero>Tyres</span>');
    expect(page).toContain('<time datetime="2026-12-05">5 December 2026</time><span>3 min read</span>');
    expect(page).toContain('alt="A technician&#x27;s view of a wheel on the lift"');
    expect(page).toContain('<a href="../services/wheel-alignment-balancing.html">Wheel alignment and balancing<svg');
    expect(page).toContain('text=Hi%20Motrox%2C%20I%20read%20your%20article%20%27Five%20quick%20tyre%20checks%20before%20a%20long%20drive%27%20and%20have%20a%20question.');
    expect(page).toContain('<input type="hidden" name="page" value="blog/winter-tyre-checks.html">');
    expect(page).toContain('<h2>1. Pressure</h2>');
    expect(page).toContain('<p class="note">Not sure? Send us a photo of the sticker on WhatsApp and we\'ll tell you.</p>');
    expect(page).not.toContain('<h1><span class="l" data-hero-line><span>Minor service');
    expect(page.match(/<h1/g)).toHaveLength(1);
  });

  it('the home page shows the three latest posts, newest first, in its own markup', () => {
    const home = build(withPosts(newPost())).files.get('index.html');
    expect(home.match(/<article class="post">/g)).toHaveLength(3);
    expect(home).toContain('<h3><a href="blog/winter-tyre-checks.html">Five quick tyre checks before a long drive</a></h3>');
    expect(home).toContain('<span>Tyres</span><i></i><time datetime="2026-12-05">5 December 2026</time><i></i><span>3 min read</span>');
    expect(home).toContain('src="assets/workshop/g4.webp" srcset="assets/workshop/g4-800.webp 800w, assets/workshop/g4.webp 1100w"');
    expect(home).not.toContain('blog/signs-your-brakes-need-attention.html');
    expect(home.indexOf('winter-tyre-checks.html')).toBeLessThan(home.indexOf('dubai-heat-and-your-car.html'));
  });

  it('the other posts and the index pick it up: count, latest, categories, lists', () => {
    const built = build(withPosts(newPost()));
    const index = built.files.get('blog/index.html');
    expect(index).toContain('<h2 data-split>4 articles</h2>');
    expect(index).toContain('<span class="chip">Maintenance</span><span class="chip">Safety</span><span class="chip">Servicing</span><span class="chip">Tyres</span>');
    expect(index).toMatch(/<a class="bl-feature" href="winter-tyre-checks\.html" data-clip>[\s\S]*<small>Latest · Tyres · 3 min read<\/small><b>Five quick tyre checks/);
    expect(index.match(/<a class="brow" href="/g)).toHaveLength(4);
    expect(index.indexOf('winter-tyre-checks.html">')).toBeLessThan(index.indexOf('dubai-heat-and-your-car.html">'));
    const heat = built.files.get('blog/dubai-heat-and-your-car.html');
    expect(heat.match(/<a class="brow" href="/g)).toHaveLength(3);
    expect(heat).toContain('<a class="brow" href="winter-tyre-checks.html">');
    expect(heat.indexOf('winter-tyre-checks.html')).toBeLessThan(heat.indexOf('minor-vs-major-service.html'));
  });

  it('the keep-reading list shows at most the three newest other posts', () => {
    const many = withPosts(newPost(), newPost({ slug: 'second', published_on: '2026-12-06' }), newPost({ slug: 'third', published_on: '2026-12-07' }));
    const heat = build(many).files.get('blog/dubai-heat-and-your-car.html');
    expect(heat.match(/<a class="brow" href="/g)).toHaveLength(3);
    expect(heat).not.toContain('signs-your-brakes-need-attention.html"><time');
  });

  it('adds it to the sitemap in the right place and leaves everything else', () => {
    const map = renderSitemap(sitemap, build(withPosts(newPost({ modified_on: '2026-12-06' }))).posts);
    expect(map).toContain('<url><loc>https://www.motroxauto.ae/blog/winter-tyre-checks.html</loc><lastmod>2026-12-06</lastmod><priority>0.6</priority></url>');
    const locs = [...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs.filter((l) => l.includes('/blog/'))).toEqual([
      'https://www.motroxauto.ae/blog/dubai-heat-and-your-car.html', 'https://www.motroxauto.ae/blog/', 'https://www.motroxauto.ae/blog/minor-vs-major-service.html',
      'https://www.motroxauto.ae/blog/signs-your-brakes-need-attention.html', 'https://www.motroxauto.ae/blog/winter-tyre-checks.html',
    ]);
    expect(locs).toHaveLength([...sitemap.matchAll(/<loc>/g)].length + 1);
  });

  it('uses an uploaded photo: its largest size, all sizes, in the page, the sharing image and the lists', () => {
    const sha = 'a'.repeat(64);
    const media = new Map([['11111111-1111-1111-1111-111111111111', { kind: 'image', name: 'Up', files: [
      { file: '800w.webp', role: 'image', w: 800, h: 500, bytes: 1, sha256: sha, mime: 'image/webp' }, { file: '1600w.webp', role: 'image', w: 1600, h: 1000, bytes: 1, sha256: sha, mime: 'image/webp' }] }]]);
    const post = newPost({ hero: { media: '11111111-1111-1111-1111-111111111111', alt: 'Uploaded view' } });
    const built = build(withPosts(post), media);
    const id = '11111111-1111-1111-1111-111111111111';
    expect(built.files.get('blog/winter-tyre-checks.html')).toContain(`<img src="../${mediaPath(id, '1600w.webp')}" srcset="../${mediaPath(id, '800w.webp')} 800w, ../${mediaPath(id, '1600w.webp')} 1600w"`);
    expect(built.files.get('blog/winter-tyre-checks.html')).toContain(`<meta property="og:image" content="https://www.motroxauto.ae/${mediaPath(id, '1600w.webp')}">`);
    expect(built.files.get('blog/index.html')).toContain(mediaPath(id, '800w.webp'));
    expect([...built.usedMedia]).toEqual([id]);
    expect(() => build(withPosts(post), new Map())).toThrow(/missing from the release/);
    expect(() => build(withPosts(post), new Map([[id, { kind: 'video', files: [] }]]))).toThrow(/not a photo/);
  });

  it('leaves a small page at an old address that points to the new one', () => {
    const built = build({ posts: baseline().posts.map((p) => (p.slug === 'minor-vs-major-service' ? { ...p, slug: 'minor-or-major', old_slugs: ['minor-vs-major-service'] } : p)) });
    const redirect = built.files.get('blog/minor-vs-major-service.html');
    expect(redirect).toBe(renderRedirect('minor-vs-major-service', 'minor-or-major'));
    expect(redirect).toContain('<link rel="canonical" href="https://www.motroxauto.ae/blog/minor-or-major.html">');
    expect(redirect).toContain('content="0; url=minor-or-major.html"');
    expect(redirect).toContain('noindex');
    expect(built.files.get('blog/minor-or-major.html')).toContain('<title>Minor vs major car service');
    expect(renderSitemap(sitemap, built.posts)).not.toContain('minor-vs-major-service.html');
  });

  it('a whole build with a new post, an unpublished post and a changed one passes the SEO check', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-blog-'));
    made.push(dir);
    copySite(ROOT, dir);
    const posts = baseline().posts.filter((p) => p.slug !== 'signs-your-brakes-need-attention');
    posts[0].body += '\n\nOne more paragraph.';
    const res = applyRelease(dir, { version: 3, snapshot: { schema: 1, settings: { ...BASELINE }, overrides: {}, blog: { posts: [...posts, newPost()] }, media: {} } });
    expect(res.changed).toBe(true);
    const out = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
    expect(fs.existsSync(path.join(dir, 'blog/winter-tyre-checks.html'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'blog/signs-your-brakes-need-attention.html'))).toBe(false);
    expect(out('blog/dubai-heat-and-your-car.html')).toContain('One more paragraph.');
    expect(out('blog/index.html')).toContain('3 articles');
    expect(out('sitemap.xml')).not.toContain('signs-your-brakes-need-attention');
    expect(out('sitemap.xml')).toContain('winter-tyre-checks.html');
    expect(out('blog/index.html')).not.toContain('signs-your-brakes-need-attention');
    expect(out('index.html')).not.toContain('signs-your-brakes-need-attention');
    expect(checkSite(dir).errors).toEqual([]);
  });

  it('unpublishing every post leaves an index with no posts, not a broken page', () => {
    const built = build({ posts: [] });
    expect([...built.files.keys()].sort()).toEqual(['blog/index.html', 'index.html']);
    expect(built.files.get('blog/index.html')).toContain('<h2 data-split>0 articles</h2>');
  });
});

describe('the rules for blog data in a release', () => {
  const bad = (mut) => { const b = baseline(); mut(b.posts[0], b); return () => parseBlog(b); };
  it('accepts the starting blog and a missing one', () => {
    expect(parseBlog(baseline()).posts).toHaveLength(3);
    expect(parseBlog(withPosts(newPost())).posts).toHaveLength(4);
    expect(parseBlog(undefined)).toBeNull();
  });
  it('refuses a post that is not valid', () => {
    expect(bad((p) => { p.slug = 'Bad Slug'; })).toThrow(/address/);
    expect(bad((p) => { p.slug = 'index'; })).toThrow(/address/);
    expect(bad((p, b) => { b.posts[1].slug = p.slug; })).toThrow(/address/);
    expect(bad((p) => { p.old_slugs = ['minor-vs-major-service']; })).toThrow(/old address/);
    expect(bad((p) => { p.title = '<b>x</b>'; })).toThrow(/title/);
    expect(bad((p) => { p.seo_title = 'x'.repeat(71); })).toThrow(/title/);
    expect(bad((p) => { p.description = 'x'.repeat(201); })).toThrow(/title or description/);
    expect(bad((p) => { p.category = ''; })).toThrow(/category/);
    expect(bad((p) => { p.published_on = '12 Nov'; })).toThrow(/date/);
    expect(bad((p) => { p.read_minutes = 0; })).toThrow(/reading time/);
    expect(bad((p) => { p.body = ''; })).toThrow(/article/);
    expect(bad((p) => { p.body = 'a [x](javascript:alert(1))'; })).toThrow(/link/);
    expect(bad((p) => { p.body = 'a [x](http://insecure.test)'; })).toThrow(/link/);
    expect(bad((p) => { p.hero.alt = ''; })).toThrow(/photo description/);
    expect(bad((p) => { p.hero.src = 'https://evil.test/a.png'; })).toThrow(/photo/);
    expect(bad((p) => { p.hero = { media: 'nope', alt: 'x' }; })).toThrow(/photo/);
    expect(bad((p) => { p.services = [{ path: 'https://evil.test', label: 'x' }]; })).toThrow(/services/);
    expect(bad((p) => { p.services = Array.from({ length: 5 }, () => ({ path: 'services/a.html', label: 'x' })); })).toThrow(/services/);
    expect(() => parseBlog({ posts: 'x' })).toThrow(/wrong shape/);
  });
  it('refuses a page that has lost its structure', () => {
    expect(() => buildBlog((p) => (p.endsWith('index.html') ? '<p>no list</p>' : read(p)), baseline(), new Map())).toThrow(/no longer has/);
    expect(() => buildBlog((p) => (p.endsWith('index.html') ? read(p) : '<p>no post</p>'), baseline(), new Map())).toThrow(/no longer has/);
  });
});
