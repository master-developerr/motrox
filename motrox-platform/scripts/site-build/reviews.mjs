// Customer reviews (Phase 13, stage 13.4). The home page and the offer page each have a row of review cards that are
// dashed placeholders today. Staff add real reviews in the admin; this writes them into those rows at build time.
//
//  * Until a page has at least one review that is visible AND genuine AND set to show on that page, the page is left
//    exactly as it is (a test proves it), so nothing changes when this ships.
//  * A review with a photo or a source line needs a few lines of style; they are added to a page only when it shows such a review.
//  * No star-rating markup is ever written for Google (DEC-18): reviews are ordinary page content.
import { encodeAttr } from './html.mjs';
import { mediaPath, relFrom } from './slots.mjs';

export const REVIEW_LIMITS = Object.freeze({ items: 24, author: 80, car: 80, body: 600, alt: 200 });
export const SOURCES = ['Google', 'WhatsApp', 'Facebook', 'Instagram', 'In person', 'Other'];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const NAME = /^[^<>"\\\u0000-\u001f]+$/;
const BODY = /^[^<>\u0000-\u0008\u000b\u000c\u000e-\u001f]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The two pages that show reviews, with the part of each page that holds the cards. */
const HOME = /(<div class="reviews x-swipe"[^>]*>)((?:<article class="review" data-glow>[\s\S]*?<\/article>)+)(<\/div>)/;
const OFFER = /(<div class="review-row x-swipe">)(\s*(?:<article class="review" data-review>[\s\S]*?<\/article>\s*)+)(<\/div>)/;
const OFFER_RATING = /<b>(?:<span class="slot">rating<\/span>|\d(?:\.\d)?)<\/b>/;
const OFFER_COUNT = /(?:<span class="slot">review count<\/span>|(?<=Google rating from )\d{1,6})(?= reviews<\/small>)/;

const WIDGET_MARK = 'sk-ww-google-reviews';
export const PAGES = Object.freeze({ 'index.html': { key: 'on_home', pattern: HOME }, 'landing/index.html': { key: 'on_offer', pattern: OFFER } });

/** Checks the reviews in a release. Returns them, or throws listing the problem. Missing means "no reviews feature in this release". */
export function parseReviews(raw) {
  if (raw === undefined || raw === null) return null;
  const bad = (why) => new Error(`The reviews in the release are not valid (${why}), so nothing was published.`);
  if (typeof raw !== 'object' || !Array.isArray(raw.items) || typeof raw.settings !== 'object' || raw.settings === null) throw bad('wrong shape');
  const { google_rating: rating, google_review_count: count } = raw.settings;
  if ((rating === null) !== (count === null)) throw bad('the rating and the count go together');
  if (rating !== null && !(typeof rating === 'number' && rating >= 1 && rating <= 5)) throw bad('the rating');
  if (count !== null && !(Number.isInteger(count) && count >= 1 && count <= 100000)) throw bad('the review count');
  if (raw.items.length > REVIEW_LIMITS.items) throw bad('too many');
  for (const r of raw.items) {
    if (!r || typeof r.author !== 'string' || r.author.length < 1 || r.author.length > REVIEW_LIMITS.author || !NAME.test(r.author)) throw bad('a name');
    if (r.car !== null && r.car !== undefined && !(typeof r.car === 'string' && r.car.length >= 1 && r.car.length <= REVIEW_LIMITS.car && NAME.test(r.car))) throw bad('a car');
    if (typeof r.body !== 'string' || r.body.length < 1 || r.body.length > REVIEW_LIMITS.body || !BODY.test(r.body)) throw bad('a review text');
    if (!Number.isInteger(r.rating) || r.rating < 1 || r.rating > 5) throw bad('a rating');
    if (r.review_date !== null && r.review_date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(r.review_date)) throw bad('a date');
    if (!SOURCES.includes(r.source)) throw bad('a source');
    if (r.photo_media !== null && r.photo_media !== undefined && !UUID.test(r.photo_media)) throw bad('a photo');
    if (r.photo_alt !== null && r.photo_alt !== undefined && !(typeof r.photo_alt === 'string' && r.photo_alt.length <= REVIEW_LIMITS.alt && NAME.test(r.photo_alt))) throw bad('a photo description');
    for (const f of ['on_home', 'on_offer', 'genuine', 'visible']) if (typeof r[f] !== 'boolean') throw bad('a switch');
  }
  return raw;
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const isShown = (r, key) => r.visible && r.genuine && r[key];
export const reviewsFor = (reviews, page) => (PAGES[page] ? reviews.items.filter((r) => isShown(r, PAGES[page].key)) : []);

const when = (iso) => {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(iso ?? '');
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null;
};
const star = (offer) => (offer ? '<svg><use href="#i-star"/></svg>' : '<svg aria-hidden="true"><use href="#i-star"/></svg>');

function photo(r, media, page) {
  if (!r.photo_media) return null;
  const rec = media.get(r.photo_media);
  if (!rec) throw new Error(`A photo used by a review (${r.photo_media}) is missing from the release, so nothing was published.`);
  const sizes = rec.files.filter((f) => f.role === 'image').sort((a, b) => a.w - b.w);
  if (rec.kind !== 'image' || sizes.length === 0) throw new Error(`The library entry ${r.photo_media} is not a photo, so nothing was published.`);
  return { src: relFrom(page, mediaPath(r.photo_media, sizes[0].file)), id: r.photo_media };
}

/** A plain person icon for a review without a photo (landing page cards). */
const AVATAR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.2" r="4.2" fill="currentColor"/><path d="M3.8 21c0-4.6 3.7-7.2 8.2-7.2s8.2 2.6 8.2 7.2z" fill="currentColor"/></svg>';

/** One review card, in the markup of the page it is going on. */
export function renderCard(r, offer, media, page) {
  const meta = `<small class="rv-src">${esc(r.source)} review${when(r.review_date) ? `, ${when(r.review_date)}` : ''}</small>`;
  const name = `${esc(r.author)}${r.car ? `${offer ? ' · ' : ', '}${esc(r.car)}` : ''}`;
  const p = photo(r, media, page);
  const who = p
    ? `<span class="rv-who"><img class="rv-photo" src="${encodeAttr(p.src)}" alt="${encodeAttr(r.photo_alt ?? '')}" width="44" height="44" loading="lazy" decoding="async"><span>${name}${meta}</span></span>`
    : offer
      ? `<span class="rv-who"><span class="rv-avatar" aria-hidden="true">${AVATAR_ICON}</span><span>${name}${meta}</span></span>`
      : `<span>${name}${meta}</span>`;
  const label = r.rating === 1 ? '1 star' : `${r.rating} stars`;
  const stars = offer
    ? `<span class="stars" aria-hidden="true">${star(true).repeat(r.rating)}</span>`
    : `<span class="stars" role="img" aria-label="${label}">${star(false).repeat(r.rating)}</span>`;
  const quote = '<svg class="q" aria-hidden="true"><use href="#i-quote"/></svg>';
  return offer
    ? `<article class="review" data-review>${quote}<blockquote>${esc(r.body)}</blockquote><footer>${who}${stars}</footer></article>`
    : `<article class="review" data-glow><svg aria-hidden="true" class="q"><use href="#i-quote"/></svg><blockquote>${esc(r.body)}</blockquote><footer>${who}${stars}</footer></article>`;
}

/** The few lines of style a photo and a source line need. Added to a page only when it shows a review. */
const EXTRA_STYLE = '<style id="rv-extra">.review .rv-who{display:flex;align-items:center;gap:10px;min-width:0}.review .rv-photo{width:44px;height:44px;border-radius:50%;object-fit:cover;flex:none}.review small.rv-src{display:block;font-weight:400;opacity:.7;font-size:.8em;margin-top:2px}</style>';

/**
 * Writes the reviews into a page. Returns { html, usedMedia }. A page that shows no review is returned unchanged.
 * The offer page's rating panel also takes the Google rating and review count when both are set.
 */
export function applyReviews(html, page, reviews, media = new Map()) {
  const target = PAGES[page];
  if (!target) return { html, usedMedia: new Set() };
  const shown = reviewsFor(reviews, page);
  const { google_rating: rating, google_review_count: count } = reviews.settings;
  const offer = page === 'landing/index.html';
  const showRating = offer && rating !== null && count !== null;
  if (shown.length === 0 && !showRating) return { html, usedMedia: new Set() };
  // The home page now shows Google's own widget instead of our cards: nothing to write, and nothing to refuse.
  if (page === 'index.html' && html.includes(WIDGET_MARK) && !target.pattern.test(html)) return { html, usedMedia: new Set() };

  let out = html;
  if (shown.length > 0) {
    if (!target.pattern.test(out)) throw new Error(`The review cards on ${page} are not where the build expects them, so nothing was published.`);
    const cards = shown.map((r) => renderCard(r, offer, media, page));
    out = out.replace(target.pattern, (_m, open, _inner, close) => (offer ? `${open}\n        ${cards.join('\n        ')}\n      ${close}` : `${open}${cards.join('')}${close}`));
    if (/<\/head>/.test(out)) out = out.replace('</head>', () => `${EXTRA_STYLE}</head>`);
  }
  if (showRating) {
    if (!OFFER_RATING.test(out) || !OFFER_COUNT.test(out)) throw new Error('The rating panel on the offer page is not where the build expects it, so nothing was published.');
    out = out.replace(OFFER_RATING, () => `<b>${Number(rating).toFixed(1)}</b>`).replace(OFFER_COUNT, () => String(count));
  }
  return { html: out, usedMedia: new Set(shown.filter((r) => r.photo_media).map((r) => r.photo_media)) };
}
