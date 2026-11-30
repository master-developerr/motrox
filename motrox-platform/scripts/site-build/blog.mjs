// The blog (Phase 13): posts are data, and the post pages, the blog index, the "keep reading" lists and the sitemap
// entries are generated from them. The markup written here is exactly what the three existing posts have today
// (a test proves the starting data builds the identical pages), so nothing changes until someone edits.
//
// The page structure comes from a real post in the repository (the template), so the blog always looks like the
// rest of the site. Only the parts that differ from post to post are written here.
import { decodeEntities } from './html.mjs';
import { pyJson } from './hours.mjs';
import { mediaPath } from './slots.mjs';

export const TEMPLATE_PAGE = 'blog/minor-vs-major-service.html';
export const INDEX_PAGE = 'blog/index.html';
export const ORIGIN = 'https://www.motroxauto.ae/';
export const BLOG_LIMITS = Object.freeze({ posts: 200, title: 140, seoTitle: 70, description: 200, category: 30, author: 60, alt: 300, body: 20000, services: 4, related: 3 });

const SERVICE = /^services\/[a-z0-9-]+\.html$/;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ASSET = /^assets\/[A-Za-z0-9._/-]{1,200}$/;
const PLAIN = /^[^<>"\\\u0000-\u001f]+$/;
const LINK = /^(https:\/\/[^\s"<>()]+|mailto:[^\s"<>()]+|tel:\+?[0-9]+|\.\.\/[A-Za-z0-9._/-]+\.html|[A-Za-z0-9._-]+\.html)$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** How the pages write text in tags and attributes: & < > " and an apostrophe as &#x27;. */
export const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
export const dateText = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const wa = (title) => encodeURIComponent(`Hi Motrox, I read your article '${title}' and have a question.`).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/* ------------------------------------------------------------------ the article text */

/** Inline marks: **bold** and [text](address). Everything else is plain text. Quotes and apostrophes stay as typed. */
function inline(raw) {
  const t = raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return t
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text, url) => `<a href="${url.replace(/&amp;/g, '&amp;')}">${text}</a>`);
}

/** Article text to the page's markup. Blank line = new block; "## " heading; "- " list; "> " highlighted note. */
export function renderBody(text, nl = '\n') {
  return text.replace(/\r\n/g, '\n').trim().split(/\n{2,}/).map((block) => {
    const lines = block.split('\n').map((l) => l.trimEnd());
    if (lines[0].startsWith('## ')) return `<h2>${inline(lines.join(' ').slice(3))}</h2>`;
    if (lines.every((l) => l.startsWith('- '))) return `<ul>${nl}${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join(nl)}${nl}</ul>`;
    if (lines[0].startsWith('> ')) return `<p class="note">${inline(lines.map((l) => l.replace(/^> ?/, '')).join(' '))}</p>`;
    return `<p>${inline(lines.join(' '))}</p>`;
  }).join(nl);
}

/** The reverse of renderBody, for reading the three existing posts into data. */
export function htmlToBody(html) {
  const un = (s) => decodeEntities(s.replace(/<strong>([^<]*)<\/strong>/g, '**$1**').replace(/<a href="([^"]*)">([^<]*)<\/a>/g, '[$2]($1)'));
  const out = [];
  const re = /<h2>([\s\S]*?)<\/h2>|<ul>([\s\S]*?)<\/ul>|<p class="note">([\s\S]*?)<\/p>|<p>([\s\S]*?)<\/p>/g;
  let last = 0;
  let m;
  while ((m = re.exec(html)) !== null) {
    if (html.slice(last, m.index).trim() !== '') throw new Error('An article has markup the blog cannot edit.');
    last = re.lastIndex;
    if (m[1] !== undefined) out.push('## ' + un(m[1]));
    else if (m[2] !== undefined) out.push([...m[2].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((x) => '- ' + un(x[1])).join('\n'));
    else if (m[3] !== undefined) out.push('> ' + un(m[3]));
    else out.push(un(m[4]));
  }
  if (html.slice(last).trim() !== '') throw new Error('An article has markup the blog cannot edit.');
  return out.join('\n\n');
}

/* ------------------------------------------------------------------ reading the existing pages */

const SRC_ATTR = /<img src="([^"]*)" srcset="([^"]*)" sizes="[^"]*" alt="([^"]*)"/;
function parseHero(imgTag, base = '../') {
  const m = imgTag.match(SRC_ATTR);
  if (!m) throw new Error('A post has a photo the blog cannot read.');
  const root = (p) => (p.startsWith(base) ? p.slice(base.length) : p);
  return {
    src: root(m[1]),
    srcset: m[2].split(',').map((x) => { const [p, w] = x.trim().split(/\s+/); return { src: root(p), w: Number(w.replace('w', '')) }; }),
    alt: decodeEntities(m[3]),
  };
}

function readPost(html, slug, modified) {
  const grab = (re, what) => { const m = html.match(re); if (!m) throw new Error(`A post is missing its ${what}.`); return m; };
  const title = decodeEntities(grab(/<h1><span class="l" data-hero-line><span>([^<]*)<\/span><\/span><\/h1>/, 'title')[1]);
  const meta = grab(/<div class="post-meta" data-hero><span>([^<]*)<\/span><time datetime="(\d{4}-\d{2}-\d{2})">[^<]*<\/time><span>(\d+) min read<\/span><\/div>/, 'details');
  const links = [...grab(/<div class="po-links">([\s\S]*?)<\/div><\/div>/, 'services')[1].matchAll(/<a href="\.\.\/(services\/[a-z0-9-]+\.html)">([^<]*)<svg/g)];
  return {
    slug,
    old_slugs: [],
    title,
    seo_title: decodeEntities(grab(/<title>([^<]*)<\/title>/, 'page title')[1]),
    description: decodeEntities(grab(/<meta name="description" content="([^"]*)">/, 'description')[1]),
    category: decodeEntities(grab(/<span class="eyebrow" data-hero>([^<]*)<\/span>\s*<h1>/, 'category')[1]),
    author: decodeEntities(meta[1]),
    published_on: meta[2],
    modified_on: modified,
    read_minutes: Number(meta[3]),
    hero: parseHero(grab(/<figure class="po-img" data-clip>(<img [^>]*>)<\/figure>/, 'photo')[1]),
    services: links.map((l) => ({ path: l[1], label: decodeEntities(l[2]) })),
    body: htmlToBody(grab(/<article class="article">\s*([\s\S]*?)\s*<\/article>/, 'article')[1]),
  };
}

/** Reads the posts the site has today (the three post pages, their dates and when the sitemap says they changed). */
export function extractBlog(read, sitemap) {
  const modified = (slug) => sitemap.match(new RegExp(`<loc>${ORIGIN}blog/${slug}\\.html</loc><lastmod>(\\d{4}-\\d{2}-\\d{2})</lastmod>`))?.[1];
  const slugs = [...read(INDEX_PAGE).matchAll(/<a class="brow" href="([a-z0-9-]+)\.html">/g)].map((m) => m[1]);
  const posts = slugs.map((slug) => readPost(read(`blog/${slug}.html`), slug, modified(slug) ?? '2026-11-26'));
  const order = (a, b) => (a.published_on < b.published_on ? 1 : a.published_on > b.published_on ? -1 : 0);
  return { posts: posts.sort(order) };
}

/* ------------------------------------------------------------------ checking data from a release */

export function parseBlog(raw) {
  if (raw === undefined || raw === null) return null;
  const bad = (why) => new Error(`The blog in the release is not valid (${why}), so nothing was published.`);
  if (typeof raw !== 'object' || !Array.isArray(raw.posts)) throw bad('wrong shape');
  if (raw.posts.length > BLOG_LIMITS.posts) throw bad('too many posts');
  const slugs = new Set();
  const everySlug = new Set(raw.posts.map((p) => p?.slug));
  const oldSeen = new Set();
  const plain = (s, max) => typeof s === 'string' && s.length >= 1 && s.length <= max && PLAIN.test(s);
  for (const p of raw.posts) {
    if (!p || typeof p.slug !== 'string' || !SLUG.test(p.slug) || p.slug.length > 60 || p.slug === 'index' || slugs.has(p.slug)) throw bad('an address');
    slugs.add(p.slug);
    for (const o of p.old_slugs ?? []) {
      if (!SLUG.test(o) || o === 'index' || everySlug.has(o) || oldSeen.has(o)) throw bad('an old address');
      oldSeen.add(o);
    }
    if (!plain(p.title, BLOG_LIMITS.title) || !plain(p.seo_title, BLOG_LIMITS.seoTitle) || !plain(p.description, BLOG_LIMITS.description)) throw bad('a title or description');
    if (!plain(p.category, BLOG_LIMITS.category) || !plain(p.author, BLOG_LIMITS.author)) throw bad('a category or author');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.published_on) || !/^\d{4}-\d{2}-\d{2}$/.test(p.modified_on)) throw bad('a date');
    if (!Number.isInteger(p.read_minutes) || p.read_minutes < 1 || p.read_minutes > 60) throw bad('the reading time');
    if (typeof p.body !== 'string' || p.body.trim().length < 1 || p.body.length > BLOG_LIMITS.body || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(p.body)) throw bad('the article');
    for (const [, url] of p.body.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)) if (!LINK.test(url)) throw bad('a link in the article');
    const h = p.hero;
    if (!h || typeof h.alt !== 'string' || h.alt.length < 1 || h.alt.length > BLOG_LIMITS.alt || /[<>]/.test(h.alt)) throw bad('the photo description');
    if (h.media !== undefined) {
      if (!UUID.test(h.media)) throw bad('the photo');
    } else if (!ASSET.test(h.src ?? '') || h.src.includes('..') || !Array.isArray(h.srcset) || h.srcset.length > 4 || !h.srcset.every((s) => ASSET.test(s.src ?? '') && !s.src.includes('..') && Number.isInteger(s.w) && s.w > 0)) {
      throw bad('the photo');
    }
    if (!Array.isArray(p.services) || p.services.length > BLOG_LIMITS.services || !p.services.every((s) => SERVICE.test(s.path ?? '') && plain(s.label, 60))) throw bad('the related services');
  }
  return raw;
}

/* ------------------------------------------------------------------ writing the pages */

function heroOf(post, media) {
  const h = post.hero;
  if (h.media === undefined) return { src: h.src, srcset: h.srcset, alt: h.alt };
  const rec = media.get(h.media);
  if (!rec) throw new Error(`The photo of a post (${h.media}) is missing from the release, so nothing was published.`);
  const sizes = rec.files.filter((f) => f.role === 'image').sort((a, b) => a.w - b.w);
  if (rec.kind !== 'image' || sizes.length === 0) throw new Error(`The library entry ${h.media} is not a photo, so nothing was published.`);
  return { src: mediaPath(h.media, sizes[sizes.length - 1].file), srcset: sizes.map((f) => ({ src: mediaPath(h.media, f.file), w: f.w })), alt: h.alt };
}

const escList = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const imgAttrs = (hero, list = false) => `src="../${hero.src}" srcset="${hero.srcset.map((s) => `../${s.src} ${s.w}w`).join(', ')}" sizes="(max-width:760px) 100vw, 50vw" alt="${list ? escList(hero.alt) : esc(hero.alt)}"`;
const must = (ok, what) => { if (!ok) throw new Error(`The blog page no longer has ${what} the build expects, so nothing was published.`); };

function setContent(html, re, value) {
  must(re.test(html), 'a part');
  return html.replace(re, (_m, a, b) => `${a}${value}${b}`);
}

/** One post page, made from the template page. */
export function renderPost(template, post, media = new Map()) {
  const nl = template.includes('\r\n') ? '\r\n' : '\n';
  const hero = heroOf(post, media);
  const url = `${ORIGIN}blog/${post.slug}.html`;
  const image = ORIGIN + hero.src;
  let h = template;
  h = setContent(h, /(<title>)[^<]*(<\/title>)/, esc(post.seo_title));
  h = setContent(h, /(<meta name="description" content=")[^"]*(">)/, esc(post.description));
  h = setContent(h, /(<link rel="canonical" href=")[^"]*(">)/, url);
  h = setContent(h, /(<meta property="og:title" content=")[^"]*(">)/, esc(post.seo_title));
  h = setContent(h, /(<meta property="og:description" content=")[^"]*(">)/, esc(post.description));
  h = setContent(h, /(<meta property="og:image" content=")[^"]*(">)/, image);
  h = setContent(h, /(<meta property="og:url" content=")[^"]*(">)/, url);
  h = setContent(h, /(<meta name="twitter:title" content=")[^"]*(">)/, esc(post.seo_title));
  h = setContent(h, /(<meta name="twitter:description" content=")[^"]*(">)/, esc(post.description));
  h = setContent(h, /(<meta name="twitter:image" content=")[^"]*(">)/, image);
  h = setContent(h, /(<script type="application\/ld\+json">)\{"@context": "https:\/\/schema\.org", "@type": "BlogPosting"[^<]*(<\/script>)/,
    pyJson({ '@context': 'https://schema.org', '@type': 'BlogPosting', headline: post.title, datePublished: post.published_on, author: { '@type': 'Organization', name: 'Motrox Automotive' }, image }));
  must(/<span class="eyebrow" data-hero>[^<]*<\/span>\s*<h1>[\s\S]*?<\/figure>/.test(h), 'the heading');
  h = h.replace(/<span class="eyebrow" data-hero>[^<]*<\/span>\s*<h1>[\s\S]*?<\/figure>/, () => [
    `<span class="eyebrow" data-hero>${esc(post.category)}</span>`,
    `      <h1><span class="l" data-hero-line><span>${esc(post.title)}</span></span></h1>`,
    `      <div class="post-meta" data-hero><span>${esc(post.author)}</span><time datetime="${post.published_on}">${dateText(post.published_on)}</time><span>${post.read_minutes} min read</span></div>`,
    `      <figure class="po-img" data-clip><img ${imgAttrs(hero)}></figure>`,
  ].join(nl));
  h = setContent(h, /(<div class="po-links">)[\s\S]*?(<\/div><\/div>)/,
    post.services.map((s) => `<a href="../${s.path}">${esc(s.label)}<svg aria-hidden="true"><use href="#i-arrow"/></svg></a>`).join(''));
  h = setContent(h, /(<div class="po-card dark">[\s\S]*?href="https:\/\/wa\.me\/\d+\?text=)[^"]*(")/, wa(post.title));
  h = setContent(h, /(<article class="article">\s*)[\s\S]*?(\s*<\/article>)/, renderBody(post.body, nl));
  h = setContent(h, /(<input type="hidden" name="page" value=")[^"]*(">)/, `blog/${post.slug}.html`);
  return h;
}

const brow = (p, hero) =>
  `<a class="brow" href="${p.slug}.html"><time datetime="${p.published_on}">${dateText(p.published_on)}</time><span class="brow-t"><small>${esc(p.category)}</small><b>${esc(p.title)}</b></span><span class="brow-img"><img decoding="async" ${imgAttrs(hero, true)} loading="lazy"></span></a>`;

/** The "keep reading" list under a post: the most recent other posts. */
export function renderRelated(posts, self, media) {
  return posts.filter((p) => p.slug !== self.slug).slice(0, BLOG_LIMITS.related).map((p) => brow(p, heroOf(p, media))).join('');
}

/** The blog index: the latest post as the feature, the count, the category chips and every post. */
export function renderIndex(template, posts, media = new Map()) {
  const nl = template.includes('\r\n') ? '\r\n' : '\n';
  const latest = posts[0];
  let h = template;
  if (latest) {
    const hero = heroOf(latest, media);
    must(/<a class="bl-feature"[\s\S]*?<\/a>/.test(h), 'the featured post');
    h = h.replace(/<a class="bl-feature"[\s\S]*?<\/a>/, () => [
      `<a class="bl-feature" href="${latest.slug}.html" data-clip>`,
      `        <img ${imgAttrs(hero).replace(' sizes=', ' sizes=')}>`,
      `        <span class="bl-f-in"><small>Latest · ${esc(latest.category)} · ${latest.read_minutes} min read</small><b>${esc(latest.title)}</b><span class="arrow-link">Read the article<svg aria-hidden="true"><use href="#i-arrow"/></svg></span></span>`,
      `      </a>`,
    ].join(nl));
  }
  const cats = [...new Set(posts.map((p) => p.category))].sort((a, b) => a.localeCompare(b));
  h = setContent(h, /(<h2 data-split>)\d+ articles?(<\/h2>)/, `${posts.length} ${posts.length === 1 ? 'article' : 'articles'}`);
  h = setContent(h, /(<div class="row-acts">)[\s\S]*?(<\/div><\/div>)/, cats.map((c) => `<span class="chip">${esc(c)}</span>`).join(''));
  const rows = posts.map((p) => {
    const hero = heroOf(p, media);
    return `<a class="brow" href="${p.slug}.html">${nl}  <time datetime="${p.published_on}">${dateText(p.published_on)}</time>${nl}  <span class="brow-t"><small>${esc(p.category)} · ${p.read_minutes} min read</small><b>${esc(p.title)}</b><span>${esc(p.description)}</span></span>${nl}  <span class="brow-img"><img decoding="async" ${imgAttrs(hero, true)} loading="lazy"></span>${nl}</a>`;
  }).join('');
  must(/<div class="brows" data-stagger>[\s\S]*?<\/a>(?=\s*<\/div>)/.test(h), 'the list of posts');
  h = h.replace(/(<div class="brows" data-stagger>)[\s\S]*?<\/a>(?=\s*<\/div>)/, (_m, open) => open + rows);
  return h;
}

const HOME_POSTS = /(<div class="posts stairs x-swipe" data-stairs>)(?:<article class="post">[\s\S]*?<\/article>)*(<\/div>)/;

/** The home page's "Car care advice" strip: the latest three posts. */
export function renderHome(template, posts, media = new Map()) {
  const nl = template.includes('\r\n') ? '\r\n' : '\n';
  must(HOME_POSTS.test(template), 'the strip of latest articles');
  const cards = posts.slice(0, 3).map((p) => {
    const hero = heroOf(p, media);
    const img = `src="${hero.src}" srcset="${hero.srcset.map((s) => `${s.src} ${s.w}w`).join(', ')}" sizes="(max-width:760px) 100vw, 50vw" alt="${esc(hero.alt)}" loading="lazy" decoding="async"`;
    return `<article class="post">${nl}  <div class="pm"><img ${img}></div>${nl}  <div class="pb"><div class="meta"><span>${esc(p.category)}</span><i></i><time datetime="${p.published_on}">${dateText(p.published_on)}</time><i></i><span>${p.read_minutes} min read</span></div>${nl}    <h3><a href="blog/${p.slug}.html">${esc(p.title)}</a></h3><p>${esc(p.description)}</p>${nl}    <span class="arrow-link">Read the article<svg aria-hidden="true"><use href="#i-arrow"/></svg></span></div>${nl}</article>`;
  }).join('');
  return template.replace(HOME_POSTS, (_m, open, close) => open + cards + close);
}

/** A small page left at an old address so links and search results still find the post. */
export function renderRedirect(slug, newSlug) {
  const to = `${ORIGIN}blog/${newSlug}.html`;
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>This article has moved</title><meta name="robots" content="noindex"><link rel="canonical" href="${to}"><meta http-equiv="refresh" content="0; url=${newSlug}.html"></head><body><p>This article has moved to <a href="${newSlug}.html">its new address</a>.</p></body></html>\n`;
}

/** The sitemap with the blog's addresses made from the posts (the index entry is kept as it is). */
export function renderSitemap(sitemap, posts) {
  const nl = sitemap.includes('\r\n') ? '\r\n' : '\n';
  const blocks = sitemap.match(/<url>[\s\S]*?<\/url>/g) ?? [];
  const isBlog = (b) => new RegExp(`<loc>${ORIGIN}blog/`).test(b);
  const keep = blocks.filter((b) => isBlog(b) && b.includes(`<loc>${ORIGIN}blog/</loc>`));
  must(keep.length === 1, 'the blog entry in the sitemap');
  const group = [
    { key: 'blog/index.html', block: keep[0] },
    ...posts.map((p) => ({ key: `blog/${p.slug}.html`, block: `<url><loc>${ORIGIN}blog/${p.slug}.html</loc><lastmod>${p.modified_on}</lastmod><priority>0.6</priority></url>` })),
  ].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map((x) => x.block);
  const first = blocks.findIndex(isBlog);
  const rest = blocks.filter((b) => !isBlog(b));
  const all = [...rest.slice(0, first), ...group, ...rest.slice(first)];
  const start = sitemap.indexOf(blocks[0]);
  const gap = blocks.length > 1 ? sitemap.slice(start + blocks[0].length, sitemap.indexOf(blocks[1], start + blocks[0].length)) : nl;
  const end = sitemap.lastIndexOf(blocks[blocks.length - 1]) + blocks[blocks.length - 1].length;
  return sitemap.slice(0, start) + all.join(gap) + sitemap.slice(end);
}

/**
 * Makes every blog file for these posts. `read(path)` gives a page from the site copy.
 * Returns { files: Map(path -> text), usedMedia }.
 */
export function buildBlog(read, blog, media) {
  const template = read(TEMPLATE_PAGE);
  const indexTemplate = read(INDEX_PAGE);
  const posts = [...blog.posts].sort((a, b) => (a.published_on < b.published_on ? 1 : a.published_on > b.published_on ? -1 : a.slug.localeCompare(b.slug)));
  const files = new Map();
  const usedMedia = new Set();
  for (const p of posts) {
    if (p.hero.media) usedMedia.add(p.hero.media);
    let page = renderPost(template, p, media);
    const re = /(<div class="brows">)(?:<a class="brow"[^>]*>[\s\S]*?<\/a>)*(<\/div>)/;
    must(re.test(page), 'the list of other posts');
    page = page.replace(re, (_m, a, b) => a + renderRelated(posts, p, media) + b);
    files.set(`blog/${p.slug}.html`, page);
    for (const old of p.old_slugs ?? []) files.set(`blog/${old}.html`, renderRedirect(old, p.slug));
  }
  files.set(INDEX_PAGE, renderIndex(indexTemplate, posts, media));
  files.set('index.html', renderHome(read('index.html'), posts, media));
  for (const p of posts.slice(0, 3)) if (p.hero.media) usedMedia.add(p.hero.media);
  return { files, usedMedia, posts };
}

const sql = (s) => `'${s.replace(/'/g, "''")}'`;

export const SEED_START = '-- BEGIN BLOG SEED (generated by scripts/gen-blog-seed.mjs from the blog pages; a test keeps it identical)';
export const SEED_END = '-- END BLOG SEED';

/** The INSERT statement that gives the database the posts exactly as the site has them today (oldest first). */
export function seedSql(blog) {
  const rows = [...blog.posts].sort((a, b) => (a.published_on < b.published_on ? -1 : 1)).map((p) =>
    `  (${sql(p.slug)}, 'published', ${sql(p.title)}, ${sql(p.seo_title)}, ${sql(p.description)}, ${sql(p.category)}, ${sql(p.author)}, '${p.published_on}', '${p.modified_on}', ${p.read_minutes}, ${sql(p.hero.src)}, ${sql(JSON.stringify(p.hero.srcset))}::jsonb, ${sql(p.hero.alt)}, ${sql(JSON.stringify(p.services))}::jsonb, ${sql(p.body)})`);
  return `insert into public.blog_posts (slug, status, title, seo_title, description, category, author, published_on, modified_on, read_minutes, hero_src, hero_srcset, hero_alt, services, body) values\n${rows.join(',\n')};`;
}
