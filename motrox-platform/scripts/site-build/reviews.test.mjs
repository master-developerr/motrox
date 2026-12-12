// Customer reviews (Phase 13, stage 13.4): the home page and the offer page keep their placeholder cards until a review
// is visible, genuine and set to show there; then the cards are generated, in each page's own markup.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { applyRelease } from './apply.mjs';
import { applyReviews, parseReviews, renderCard, reviewsFor } from './reviews.mjs';
import { BASELINE } from './settings.mjs';
import { checkSite } from './seo-guard.mjs';
import { copySite } from './site-files.mjs';
import { scan } from './slots.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const made = [];
afterAll(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const PHOTO = '11111111-1111-1111-1111-111111111111';
const VIDEO = '22222222-2222-2222-2222-222222222222';
const sha = 'a'.repeat(64);
const library = new Map([
  [PHOTO, { kind: 'image', name: 'Customer', files: [{ file: '800w.webp', role: 'image', w: 800, h: 800, bytes: 1, sha256: sha, mime: 'image/webp' }, { file: '1600w.webp', role: 'image', w: 1600, h: 1600, bytes: 1, sha256: sha, mime: 'image/webp' }] }],
  [VIDEO, { kind: 'video', name: 'Film', files: [{ file: 'video.mp4', role: 'video', bytes: 1, sha256: sha, mime: 'video/mp4' }] }],
]);
const review = (over = {}) => ({
  author: 'Sara K.', car: 'BMW X5', body: 'They found the fault two other garages missed.', rating: 5, review_date: '2026-03-14', source: 'Google',
  photo_media: null, photo_alt: null, on_home: true, on_offer: true, genuine: true, visible: true, ...over,
});
const reviews = (items = [], settings = { google_rating: null, google_review_count: null }) => ({ settings, items });
const homeLive = read('index.html');
// The home page now holds the SociableKIT widget. The build can still write our own cards, so these tests use the page as it was
// (three placeholder cards) by swapping the widget holder back for the old card row.
const STAR = '<svg aria-hidden="true"><use href="#i-star"/></svg>';
const oldCard = (n) => `<article class="review" data-glow><svg aria-hidden="true" class="q"><use href="#i-quote"/></svg><blockquote><span class="slot">selected Google review ${n}</span></blockquote><footer><span class="slot">customer name, car</span><span class="stars" role="img" aria-label="5 stars">${STAR.repeat(5)}</span></footer></article>`;
const OLD_ROW = `<div class="reviews x-swipe" data-stagger tabindex="0" role="region" aria-label="Customer reviews">${[1, 2, 3].map(oldCard).join('')}</div>`;
const WIDGET = /<div class="rev-widget" id="revWidget"[\s\S]*?<\/noscript><\/div>/;
const home = homeLive.replace(WIDGET, () => OLD_ROW);
const offer = read('landing/index.html');
const cards = (html, cls) => [...html.matchAll(new RegExp(`<article class="review" ${cls}>`, 'g'))].length;

describe('the landing page review cards', () => {
  it('shows six real Google reviews as static cards, with an initial avatar, a tick and Google links', () => {
    expect(cards(offer, 'data-review')).toBe(6);
    expect(offer).not.toContain('selected Google review');
    expect((offer.match(/class="rv-avatar"/g) ?? []).length).toBe(6);
    expect(offer).not.toContain('class="rev-more"'); // no extra buttons under the cards
    expect(offer).toContain('Read our Google reviews'); // the one button stays in the rating panel
    expect(offer).toContain('search.google.com/local/reviews?placeid=ChIJy3TVIHFpXz4RbfHEPzX0raU');
  });
  it('can still be replaced from the Admin, and a rating set there fills the panel', () => {
    const out = applyReviews(offer, 'landing/index.html', reviews([review()], { google_rating: 4.9, google_review_count: 400 })).html;
    expect(cards(out, 'data-review')).toBe(1);
    expect(out).toContain('<b>4.9</b>');
    expect(out).toContain('Google rating from 400 reviews');
  });
});

describe('the Google reviews widget on the home page', () => {
  it('holds the SociableKIT embed, loaded right after the page has loaded, and no longer the placeholder cards', () => {
    expect(WIDGET.test(homeLive)).toBe(true);
    expect(homeLive).toContain('<div class="sk-ww-google-reviews" data-embed-id="25734976"></div>');
    expect(homeLive).toContain('data-sk-src="https://widgets.sociablekit.com/google-reviews/widget.js"');
    expect(homeLive).not.toMatch(/<script[^>]+sociablekit/); // never a plain script tag: the main site script starts it after the page has loaded
    expect(homeLive).not.toContain('selected Google review');
    expect(read('assets/js/site.js')).toContain("getElementById('revWidget')");
  });
  it('starts loading on arrival (after the page load), not only when the section is scrolled near', () => {
    const js = read('assets/js/site.js');
    const block = js.slice(js.indexOf("getElementById('revWidget')"), js.indexOf('.sk_branding'));
    expect(block).toContain("d.readyState==='complete'");
    expect(block).toContain("addEventListener('load'");
    expect(block).not.toContain('IntersectionObserver');
  });
  it('can show Trustindex instead: the holder carries both embed addresses and the loader follows the config choice', () => {
    expect(homeLive).toContain('data-ti-src="https://cdn.trustindex.io/loader.js?a9852ac87e956779de66ef7a83e"');
    expect(homeLive).not.toMatch(/<script[^>]+trustindex/); // also never a plain script tag
    const cfg = read('assets/js/config.js');
    expect(cfg).toContain("reviewsWidget: 'sociablekit'"); // the repository default; the admin switch changes it at build time
    const js = read('assets/js/site.js');
    const block = js.slice(js.indexOf("getElementById('revWidget')"), js.indexOf('.sk_branding'));
    expect(block).toContain("CFG.reviewsWidget==='trustindex'");
    expect(block).toContain("getAttribute('data-ti-src')");
    expect(block).toContain("d.readyState==='complete'"); // Trustindex also waits for the page load
  });
  describe('which widget loads (the loader itself, run with stand-in page objects)', () => {
    const js = read('assets/js/site.js');
    const body = js.slice(js.indexOf("    var src=box.getAttribute('data-sk-src')"), js.indexOf('    /* Load the reviews right after the page itself has loaded'));
    // Runs the real loader code. Returns what was loaded (which script address, where), and whether the settings question was asked.
    async function run(cfg, fetchImpl, wait = 30) {
      const loaded = [];
      const placeholder = { parentNode: { removeChild: () => loaded.push('placeholder removed') } };
      const attrs = { 'data-sk-src': 'https://sk.example/widget.js', 'data-ti-src': 'https://ti.example/loader.js' };
      const box = { getAttribute: (n) => attrs[n], querySelector: () => placeholder, appendChild: (s) => loaded.push('ti:' + s.src) };
      const d = { createElement: () => ({}), body: { appendChild: (s) => loaded.push('sk:' + s.src) } };
      const calls = [];
      const win = fetchImpl ? { fetch: (...a) => { calls.push(a); return fetchImpl(...a); } } : {};
      const start = new Function('box', 'd', 'CFG', 'window', 'fetch', 'setTimeout', 'clearTimeout', body + '\nreturn load;');
      const load = start(box, d, cfg, win, win.fetch, setTimeout, clearTimeout);
      load();
      await new Promise((r) => setTimeout(r, wait));
      return { loaded, calls };
    }
    const ok = (word) => () => Promise.resolve({ ok: true, json: () => Promise.resolve(word) });
    const URLS = { reviewsWidgetUrl: 'https://db.example/rpc/public_reviews_widget', reviewsWidgetKey: 'pk' };

    it('a build that says Trustindex loads Trustindex at once and never asks, never loads SociableKIT', async () => {
      const r = await run({ reviewsWidget: 'trustindex', ...URLS }, ok('sociablekit'));
      expect(r.loaded).toEqual(['placeholder removed', 'ti:https://ti.example/loader.js']);
      expect(r.calls.length).toBe(0);
    });
    it('a build that says SociableKIT asks once; SociableKIT answers: SociableKIT loads, Trustindex does not', async () => {
      const r = await run({ reviewsWidget: 'sociablekit', ...URLS }, ok('sociablekit'));
      expect(r.loaded).toEqual(['sk:https://sk.example/widget.js']);
      expect(r.calls.length).toBe(1);
      expect(r.calls[0][0]).toBe(URLS.reviewsWidgetUrl);
      expect(r.calls[0][1].headers.apikey).toBe('pk');
    });
    it('Trustindex answers (the admin switched it, no publishing): only Trustindex loads, SociableKIT never does', async () => {
      const r = await run({ reviewsWidget: 'sociablekit', ...URLS }, ok('trustindex'));
      expect(r.loaded).toEqual(['placeholder removed', 'ti:https://ti.example/loader.js']);
      expect(r.loaded.some((x) => x.startsWith('sk:'))).toBe(false);
    });
    it('an error, a refusal or an odd answer means Trustindex (free, no view count), never SociableKIT', async () => {
      for (const f of [() => Promise.reject(new Error('offline')), () => Promise.resolve({ ok: false, json: () => Promise.resolve(null) }), ok(null), ok('<script>')]) {
        const r = await run({ reviewsWidget: 'sociablekit', ...URLS }, f);
        expect(r.loaded.some((x) => x.startsWith('sk:'))).toBe(false);
        expect(r.loaded).toContain('ti:https://ti.example/loader.js');
      }
    });
    it('an answer that never comes means Trustindex after the wait', async () => {
      const r = await run({ reviewsWidget: 'sociablekit', ...URLS }, () => new Promise(() => {}), 2800);
      expect(r.loaded).toEqual(['placeholder removed', 'ti:https://ti.example/loader.js']);
    }, 10000);
  });
  it('hides the vendor credit line with a watcher, because the vendor forces it visible inline', () => {
    const js = read('assets/js/site.js');
    expect(js).toContain('.sk_branding');
    expect(js).toContain("setProperty('display','none','important')");
  });
  it('is left alone by the build, even when reviews are set to show, and never blocks a Publish', () => {
    const r = reviews([review(), review({ author: 'Omar' })]);
    expect(() => applyReviews(homeLive, 'index.html', r)).not.toThrow();
    expect(applyReviews(homeLive, 'index.html', r).html).toBe(homeLive);
  });
  it('a page with neither the widget nor the cards still stops the build', () => {
    expect(() => applyReviews(homeLive.replace('sk-ww-google-reviews', 'x'), 'index.html', reviews([review()]))).toThrow(/not where the build expects/);
  });
});

describe('the review cards as they are today', () => {
  it('both pages have three placeholder cards, and the offer page a rating panel', () => {
    expect(cards(home, 'data-glow')).toBe(3);
    expect(cards(offer, 'data-review')).toBe(6);
    expect(offer).toContain('<b>4.8</b>');
    expect(offer).toContain('Google rating from 377 reviews</small>');
  });
  it('are found by the page editor as text managed under Reviews, not as ordinary text', () => {
    const homeSlots = scan(home, 'index.html').slots.filter((s) => s.kind === 'text' && /selected Google review|customer name/.test(s.text));
    expect(homeSlots).toHaveLength(6);
    expect(homeSlots.every((s) => s.reviews)).toBe(true);
    const offerSlots = scan(offer, 'landing/index.html').slots.filter((s) => s.kind === 'text' && /honest garage|^4\.8$|^377$/.test(s.text));
    expect(offerSlots.length).toBeGreaterThanOrEqual(1);
    expect(offerSlots.every((s) => s.reviews)).toBe(true);
  });
  it('the offer page, which has no <body> tag, is now scanned (it found nothing before)', () => {
    expect(scan(offer, 'landing/index.html').slots.filter((s) => s.kind === 'text').length).toBeGreaterThan(300);
  });
});

describe('what a release may carry', () => {
  it('accepts no reviews, an empty list and a full valid review', () => {
    expect(parseReviews(undefined)).toBeNull();
    expect(parseReviews(reviews())).toEqual(reviews());
    expect(parseReviews(reviews([review({ photo_media: PHOTO, photo_alt: 'Sara with her car' })], { google_rating: 4.9, google_review_count: 212 }))).toBeTruthy();
  });
  it('refuses anything else, so nothing wrong is ever published', () => {
    const bad = (items, settings) => expect(() => parseReviews(reviews(items, settings))).toThrow(/not valid/);
    bad([review({ author: '' })]);
    bad([review({ author: '<b>x</b>' })]);
    bad([review({ body: 'a <script> b' })]);
    bad([review({ body: 'x'.repeat(601) })]);
    bad([review({ rating: 0 })]);
    bad([review({ rating: 6 })]);
    bad([review({ rating: 4.5 })]);
    bad([review({ source: 'Yelp' })]);
    bad([review({ review_date: 'March 2026' })]);
    bad([review({ photo_media: 'not-an-id' })]);
    bad([review({ genuine: 'yes' })]);
    bad(Array.from({ length: 25 }, () => review()));
    bad([], { google_rating: 4.9, google_review_count: null });
    bad([], { google_rating: 7, google_review_count: 10 });
    bad([], { google_rating: 4.9, google_review_count: 0 });
    expect(() => parseReviews({ settings: null, items: [] })).toThrow();
    expect(() => parseReviews('x')).toThrow();
  });
});

describe('nothing changes until a review is ready to show', () => {
  it('a release with no reviews builds the identical site, and so does one whose reviews are all hidden, unconfirmed or for the other page', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-rev-'));
    made.push(dir);
    copySite(ROOT, dir);
    const items = [review({ genuine: false }), review({ visible: false }), review({ on_home: false, on_offer: false })];
    const res = applyRelease(dir, { version: 2, snapshot: { schema: 1, settings: { ...BASELINE }, overrides: {}, reviews: reviews(items), media: {} } });
    expect(res.changed).toBe(true);
    for (const f of ['index.html', 'landing/index.html', 'about.html', 'gallery.html']) expect(fs.readFileSync(path.join(dir, f), 'utf8'), f).toBe(read(f));
  });
  it('reviews for one page leave the other page alone', () => {
    const r = reviews([review({ on_offer: false })]);
    expect(applyReviews(offer, 'landing/index.html', r).html).toBe(offer);
    expect(applyReviews(home, 'index.html', r).html).not.toBe(home);
    expect(applyReviews(read('about.html'), 'about.html', r).html).toBe(read('about.html'));
  });
  it('shows only reviews that are visible, genuine and set for the page, in the order given', () => {
    const items = [review({ author: 'A' }), review({ author: 'B', genuine: false }), review({ author: 'C', visible: false }), review({ author: 'D', on_home: false }), review({ author: 'E' })];
    expect(reviewsFor(reviews(items), 'index.html').map((r) => r.author)).toEqual(['A', 'E']);
    expect(reviewsFor(reviews(items), 'landing/index.html').map((r) => r.author)).toEqual(['A', 'D', 'E']); // D is set for the offer page only
    expect(reviewsFor(reviews(items), 'about.html')).toEqual([]);
  });
});

describe('the home page', () => {
  it('replaces the placeholder cards with the real ones, in the page\'s own markup, and nothing else', () => {
    const out = applyReviews(home, 'index.html', reviews([review(), review({ author: 'Omar', car: null, rating: 4, body: 'Honest and fast.' })])).html;
    expect(cards(out, 'data-glow')).toBe(2);
    expect(out).not.toContain('selected Google review');
    expect(out).toContain('<blockquote>They found the fault two other garages missed.</blockquote>');
    expect(out).toContain('<span>Sara K., BMW X5<small class="rv-src">Google review, March 2026</small></span><span class="stars" role="img" aria-label="5 stars">');
    expect(out).toContain('<span>Omar<small class="rv-src">Google review, March 2026</small></span><span class="stars" role="img" aria-label="4 stars">');
    expect((out.match(/<use href="#i-star"\/>/g) ?? []).length - (home.match(/<use href="#i-star"\/>/g) ?? []).length).toBe(5 + 4 - 15);
    // everything before the row of cards and after it is untouched (apart from the few lines of style added to the head)
    expect(out).toContain('<style id="rv-extra">');
    const clean = out.replace(/<style id="rv-extra">[^<]*<\/style>/, '');
    const open = home.indexOf('<div class="reviews x-swipe"');
    const close = home.indexOf('</div>', open);
    expect(clean.startsWith(home.slice(0, open))).toBe(true);
    expect(clean.endsWith(home.slice(close))).toBe(true);
  });
  it('writes a photo as a small round picture beside the name', () => {
    const r = applyReviews(home, 'index.html', reviews([review({ photo_media: PHOTO, photo_alt: 'Sara with her car' })]), library);
    expect(r.html).toContain('<span class="rv-who"><img class="rv-photo" src="assets/cms/11111111-1111-1111-1111-111111111111/800w.webp" alt="Sara with her car" width="44" height="44" loading="lazy" decoding="async">');
    expect([...r.usedMedia]).toEqual([PHOTO]);
  });
  it('escapes what staff typed and never lets markup through', () => {
    const out = applyReviews(home, 'index.html', reviews([review({ author: 'A & B', car: "Audi A4 & Q7's", body: 'Fast & fair, 5 > 3? "yes"' })])).html;
    expect(out).toContain('A &amp; B, Audi A4 &amp; Q7\'s');
    expect(out).toContain('<blockquote>Fast &amp; fair, 5 &gt; 3? "yes"</blockquote>');
  });
  it('a single star reads "1 star"', () => {
    expect(renderCard(review({ rating: 1 }), false, library, 'index.html')).toContain('aria-label="1 star"');
  });
});

describe('the offer page', () => {
  it('writes cards in the offer page\'s markup (a middle dot between name and car, hidden stars, one per line)', () => {
    const out = applyReviews(offer, 'landing/index.html', reviews([review(), review({ author: 'Omar', car: null })])).html;
    expect(cards(out, 'data-review')).toBe(2);
    expect(out).toContain('<span>Sara K. · BMW X5<small class="rv-src">Google review, March 2026</small></span></span><span class="stars" aria-hidden="true"><svg><use href="#i-star"/></svg>');
    expect(out).toContain('<span class="rv-avatar" aria-hidden="true"><svg viewBox="0 0 24 24"');
    expect(out).toContain('<div class="review-row x-swipe">\n        <article class="review" data-review>');
    expect(out).not.toContain('selected Google review');
  });
  it('a photo path starts with ../ because the offer page is in a folder', () => {
    const out = applyReviews(offer, 'landing/index.html', reviews([review({ photo_media: PHOTO, photo_alt: '' })]), library).html;
    expect(out).toContain('src="../assets/cms/11111111-1111-1111-1111-111111111111/800w.webp"');
  });
  it('fills the rating panel when both numbers are set, with or without reviews', () => {
    const both = applyReviews(offer, 'landing/index.html', reviews([], { google_rating: 4.9, google_review_count: 212 })).html;
    expect(both).toContain('<b>4.9</b>');
    expect(both).toContain('Google rating from 212 reviews');
    expect(both).not.toContain('<span class="slot">rating</span>');
    expect(cards(both, 'data-review')).toBe(6); // the page's own review cards stay until a review is set to show
    expect(applyReviews(offer, 'landing/index.html', reviews([], { google_rating: 5, google_review_count: 7 })).html).toContain('<b>5.0</b>');
  });
  it('never writes rating markup for search engines (DEC-18)', () => {
    const out = applyReviews(offer, 'landing/index.html', reviews([review()], { google_rating: 4.9, google_review_count: 212 })).html;
    for (const word of ['AggregateRating', 'ratingValue', 'reviewCount', 'itemprop', 'schema.org/Review']) {
      expect((out.match(new RegExp(word, 'g')) ?? []).length, word).toBe((offer.match(new RegExp(word, 'g')) ?? []).length);
    }
    const h = applyReviews(home, 'index.html', reviews([review()])).html;
    expect((h.match(/AggregateRating|ratingValue/g) ?? []).length).toBe((home.match(/AggregateRating|ratingValue/g) ?? []).length);
  });
});

describe('a release that cannot be built stops the build', () => {
  it('a missing, wrong-kind or lost photo', () => {
    expect(() => applyReviews(home, 'index.html', reviews([review({ photo_media: PHOTO })]), new Map())).toThrow(/missing from the release/);
    expect(() => applyReviews(home, 'index.html', reviews([review({ photo_media: VIDEO })]), library)).toThrow(/not a photo/);
  });
  it('a page whose review row has moved', () => {
    expect(() => applyReviews(home.replace('class="reviews x-swipe"', 'class="reviews"'), 'index.html', reviews([review()]))).toThrow(/not where the build expects/);
    expect(() => applyReviews(offer.replace('<b>4.8</b>', ''), 'landing/index.html', reviews([], { google_rating: 4, google_review_count: 3 }))).toThrow(/rating panel/);
  });
});

describe('a built page with reviews passes the SEO check', () => {
  it('both pages, with reviews, photos and a rating, still have one h1, alt text, working links and images', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-rev2-'));
    made.push(dir);
    copySite(ROOT, dir);
    const snapshotMedia = { [PHOTO]: library.get(PHOTO) };
    applyRelease(dir, {
      version: 2,
      snapshot: { schema: 1, settings: { ...BASELINE }, overrides: {}, media: snapshotMedia, reviews: reviews([review({ photo_media: PHOTO, photo_alt: 'Sara with her car' }), review({ author: 'Omar' })], { google_rating: 4.9, google_review_count: 212 }) },
    });
    // the photo file would be copied in by the build's media step; put a stand-in there so the link check can see it
    const dst = path.join(dir, 'assets', 'cms', PHOTO);
    fs.mkdirSync(dst, { recursive: true });
    fs.writeFileSync(path.join(dst, '800w.webp'), 'x');
    fs.writeFileSync(path.join(dst, '1600w.webp'), 'x');
    expect(checkSite(dir).errors).toEqual([]);
  });
});
