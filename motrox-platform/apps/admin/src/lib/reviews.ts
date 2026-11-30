// Pure helpers for the Reviews screen (Phase 13, stage 13.4). No browser or network access, so they are unit-tested.
// The limits match the database (migration 018) and the website build (scripts/site-build/reviews.mjs).

export const SOURCES = ['Google', 'WhatsApp', 'Facebook', 'Instagram', 'In person', 'Other'] as const;
export type Source = (typeof SOURCES)[number];
export const LIMITS = { author: 80, car: 80, body: 600, alt: 200, reviews: 24 } as const;

export interface Review {
  id: number;
  position: number;
  author: string;
  car: string | null;
  body: string;
  rating: number;
  review_date: string | null;
  source: Source;
  photo_media: string | null;
  photo_alt: string | null;
  on_home: boolean;
  on_offer: boolean;
  genuine: boolean;
  visible: boolean;
}
export type ReviewDraft = Omit<Review, 'id' | 'position'>;
export type FieldErrors = Partial<Record<'author' | 'car' | 'body' | 'rating' | 'review_date' | 'photo_alt' | 'where', string>>;

const NAME = /^[^<>"\\\u0000-\u001f]+$/;
// eslint-disable-next-line no-control-regex
const BODY = /^[^<>\u0000-\u0008\u000b\u000c\u000e-\u001f]+$/;

export const emptyDraft = (): ReviewDraft => ({
  author: '', car: null, body: '', rating: 5, review_date: null, source: 'Google', photo_media: null, photo_alt: null, on_home: true, on_offer: true, genuine: false, visible: true,
});
export const draftOf = (r: Review): ReviewDraft => ({
  author: r.author, car: r.car, body: r.body, rating: r.rating, review_date: r.review_date, source: r.source, photo_media: r.photo_media, photo_alt: r.photo_alt,
  on_home: r.on_home, on_offer: r.on_offer, genuine: r.genuine, visible: r.visible,
});

/** Friendly messages per field; an empty result means the review may be saved. */
export function checkReview(d: ReviewDraft): FieldErrors {
  const e: FieldErrors = {};
  const author = d.author.trim();
  if (author.length < 1 || author.length > LIMITS.author || !NAME.test(author)) e.author = `Write the customer's name (up to ${LIMITS.author} characters, without < > " or a backslash). A first name and initial is fine.`;
  const car = (d.car ?? '').trim();
  if (car && (car.length > LIMITS.car || !NAME.test(car))) e.car = `The car is up to ${LIMITS.car} characters, without < > " or a backslash.`;
  const body = d.body.trim();
  if (body.length < 1) e.body = 'Write what the customer said.';
  else if (body.length > LIMITS.body) e.body = `The review is ${body.length} characters; the limit is ${LIMITS.body}. Use the most useful part.`;
  else if (!BODY.test(body)) e.body = 'The characters < and > cannot be used.';
  if (!Number.isInteger(d.rating) || d.rating < 1 || d.rating > 5) e.rating = 'Choose from 1 to 5 stars.';
  if (d.review_date && !/^\d{4}-\d{2}-\d{2}$/.test(d.review_date)) e.review_date = 'Choose the date of the review.';
  const alt = (d.photo_alt ?? '').trim();
  if (alt && (alt.length > LIMITS.alt || !NAME.test(alt))) e.photo_alt = `Describe the photo in up to ${LIMITS.alt} characters, without < > " or a backslash.`;
  if (!d.on_home && !d.on_offer) e.where = 'Choose where it shows: the home page, the offer page, or both. (Or leave it hidden.)';
  return e;
}

/** What gets saved: trimmed, empty optional fields as null, and a photo description only when there is a photo. */
export function cleanDraft(d: ReviewDraft): ReviewDraft {
  const car = (d.car ?? '').trim();
  const alt = (d.photo_alt ?? '').trim();
  return { ...d, author: d.author.trim(), car: car || null, body: d.body.trim(), review_date: d.review_date || null, photo_alt: d.photo_media && alt ? alt : null };
}

/** Shown on the website: visible, marked genuine, and set for at least one page. */
export const isLive = (r: Pick<Review, 'visible' | 'genuine' | 'on_home' | 'on_offer'>) => r.visible && r.genuine && (r.on_home || r.on_offer);

export function whereText(r: Pick<Review, 'on_home' | 'on_offer'>): string {
  return r.on_home && r.on_offer ? 'Home page and offer page' : r.on_home ? 'Home page' : r.on_offer ? 'Offer page' : 'No page';
}

/** Why a review is not on the website, in a sentence; null when it is live (once published). */
export function notShownReason(r: Pick<Review, 'visible' | 'genuine' | 'on_home' | 'on_offer'>): string | null {
  if (!r.visible) return 'Hidden';
  if (!r.genuine) return 'Not confirmed as a real customer review, so it is not shown';
  if (!r.on_home && !r.on_offer) return 'Not set for any page';
  return null;
}

export const starsText = (n: number) => `${n} ${n === 1 ? 'star' : 'stars'}`;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function monthYear(iso: string | null): string | null {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(iso ?? '');
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null;
}

/** Moves one id a place up or down in a list of ids; returns the new order (the same list when it cannot move). */
export function moveId(ids: number[], id: number, dir: -1 | 1): number[] {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const next = [...ids];
  [next[i], next[j]] = [next[j] as number, next[i] as number];
  return next;
}

/** The Google rating and count as typed: both or neither. */
export function ratingProblem(ratingText: string, countText: string): { rating: number | null; count: number | null; error: string | null } {
  const r = ratingText.trim();
  const c = countText.trim();
  if (!r && !c) return { rating: null, count: null, error: null };
  if (!r || !c) return { rating: null, count: null, error: 'Fill in both the rating and the number of reviews, or leave both empty.' };
  const rating = Number(r.replace(',', '.'));
  if (!Number.isFinite(rating) || rating < 1 || rating > 5 || Math.round(rating * 10) !== rating * 10 && Math.abs(Math.round(rating * 10) / 10 - rating) > 1e-9) {
    return { rating: null, count: null, error: 'The rating is a number from 1 to 5 with one decimal, such as 4.9.' };
  }
  const count = Number(c);
  if (!Number.isInteger(count) || count < 1 || count > 100000) return { rating: null, count: null, error: 'The number of reviews is a whole number from 1 to 100000.' };
  return { rating: Math.round(rating * 10) / 10, count, error: null };
}

export function reviewErrorMessage(message: string | undefined): string {
  const m = message ?? '';
  if (m.includes('too_many_reviews')) return `There are already ${LIMITS.reviews} reviews. Delete one before adding another.`;
  if (m.includes('not_a_photo')) return 'That file is not a photo. Choose an uploaded photo.';
  if (m.includes('bad_order')) return 'The order could not be saved. Reload the page and try again.';
  if (m.includes('check constraint') || m.includes('23514')) return 'Something in the review is not allowed. Check the fields marked in red and try again.';
  return 'That did not work. Reload the page and try again.';
}
