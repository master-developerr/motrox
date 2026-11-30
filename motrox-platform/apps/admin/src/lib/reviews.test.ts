import { describe, expect, it } from 'vitest';
import {
  checkReview, cleanDraft, draftOf, emptyDraft, isLive, monthYear, moveId, notShownReason, ratingProblem, reviewErrorMessage, starsText, whereText, type Review, type ReviewDraft,
} from './reviews';

const good = (over: Partial<ReviewDraft> = {}): ReviewDraft => ({ ...emptyDraft(), author: 'Sara K.', body: 'They found the fault two other garages missed.', ...over });

describe('checking a review before saving', () => {
  it('accepts a complete review, with the customer\'s own quotes in it', () => {
    expect(checkReview(good())).toEqual({});
    expect(checkReview(good({ body: 'They said "no problem" and it was.', car: 'BMW X5', review_date: '2026-03-14' }))).toEqual({});
  });
  it('asks for what is missing', () => {
    const e = checkReview(emptyDraft());
    expect(Object.keys(e).sort()).toEqual(['author', 'body']);
  });
  it('explains each problem', () => {
    expect(checkReview(good({ author: '<b>x</b>' })).author).toMatch(/without/);
    expect(checkReview(good({ author: 'x'.repeat(81) })).author).toMatch(/80/);
    expect(checkReview(good({ car: 'a"b' })).car).toMatch(/80 characters/);
    expect(checkReview(good({ body: 'x'.repeat(601) })).body).toMatch(/limit is 600/);
    expect(checkReview(good({ body: 'a <script> b' })).body).toMatch(/< and >/);
    expect(checkReview(good({ rating: 0 })).rating).toMatch(/1 to 5/);
    expect(checkReview(good({ rating: 4.5 })).rating).toMatch(/1 to 5/);
    expect(checkReview(good({ review_date: 'March' })).review_date).toMatch(/date/);
    expect(checkReview(good({ photo_alt: '<i>' })).photo_alt).toMatch(/200/);
    expect(checkReview(good({ on_home: false, on_offer: false })).where).toMatch(/where it shows/);
  });
  it('saves it trimmed, with empty optional fields as nothing and no description without a photo', () => {
    expect(cleanDraft(good({ author: '  Sara  ', car: '  ', body: ' Hi ', review_date: '', photo_alt: 'orphan' }))).toMatchObject({ author: 'Sara', car: null, body: 'Hi', review_date: null, photo_alt: null });
    expect(cleanDraft(good({ photo_media: '11111111-1111-1111-1111-111111111111', photo_alt: ' Sara with her car ' })).photo_alt).toBe('Sara with her car');
  });
  it('round-trips a stored review into a draft', () => {
    const r: Review = { id: 3, position: 30, ...good({ car: 'Audi', genuine: true }) };
    expect(draftOf(r)).toEqual(good({ car: 'Audi', genuine: true }));
  });
});

describe('which reviews are on the website', () => {
  const r = (over: Partial<Review> = {}): Review => ({ id: 1, position: 10, ...good({ genuine: true }), ...over });
  it('only a visible, genuine one set for a page', () => {
    expect(isLive(r())).toBe(true);
    expect(isLive(r({ genuine: false }))).toBe(false);
    expect(isLive(r({ visible: false }))).toBe(false);
    expect(isLive(r({ on_home: false, on_offer: false }))).toBe(false);
    expect(isLive(r({ on_home: false }))).toBe(true);
  });
  it('says why a review is not shown', () => {
    expect(notShownReason(r())).toBeNull();
    expect(notShownReason(r({ visible: false }))).toBe('Hidden');
    expect(notShownReason(r({ genuine: false }))).toMatch(/real customer/);
    expect(notShownReason(r({ on_home: false, on_offer: false }))).toMatch(/any page/);
  });
  it('names the pages', () => {
    expect(whereText({ on_home: true, on_offer: true })).toBe('Home page and offer page');
    expect(whereText({ on_home: true, on_offer: false })).toBe('Home page');
    expect(whereText({ on_home: false, on_offer: true })).toBe('Offer page');
    expect(whereText({ on_home: false, on_offer: false })).toBe('No page');
  });
});

describe('small helpers', () => {
  it('writes stars, months, and moves a review up or down', () => {
    expect(starsText(1)).toBe('1 star');
    expect(starsText(5)).toBe('5 stars');
    expect(monthYear('2026-03-14')).toBe('March 2026');
    expect(monthYear(null)).toBeNull();
    expect(moveId([1, 2, 3], 2, -1)).toEqual([2, 1, 3]);
    expect(moveId([1, 2, 3], 2, 1)).toEqual([1, 3, 2]);
    expect(moveId([1, 2, 3], 1, -1)).toEqual([1, 2, 3]);
    expect(moveId([1, 2, 3], 3, 1)).toEqual([1, 2, 3]);
    expect(moveId([1, 2, 3], 9, 1)).toEqual([1, 2, 3]);
  });
  it('reads the Google rating and count, both or neither', () => {
    expect(ratingProblem('', '')).toEqual({ rating: null, count: null, error: null });
    expect(ratingProblem('4.9', '212')).toEqual({ rating: 4.9, count: 212, error: null });
    expect(ratingProblem('4,8', ' 15 ')).toEqual({ rating: 4.8, count: 15, error: null });
    expect(ratingProblem('5', '1')).toEqual({ rating: 5, count: 1, error: null });
    expect(ratingProblem('4.9', '').error).toMatch(/both/);
    expect(ratingProblem('', '10').error).toMatch(/both/);
    expect(ratingProblem('5.5', '10').error).toMatch(/1 to 5/);
    expect(ratingProblem('0.5', '10').error).toMatch(/1 to 5/);
    expect(ratingProblem('abc', '10').error).toMatch(/1 to 5/);
    expect(ratingProblem('4.9', '0').error).toMatch(/whole number/);
    expect(ratingProblem('4.9', '10.5').error).toMatch(/whole number/);
    expect(ratingProblem('4.9', '100001').error).toMatch(/100000/);
  });
  it('explains database errors', () => {
    expect(reviewErrorMessage('too_many_reviews')).toMatch(/24/);
    expect(reviewErrorMessage('not_a_photo')).toMatch(/not a photo/);
    expect(reviewErrorMessage('violates check constraint')).toMatch(/not allowed/);
    expect(reviewErrorMessage(undefined)).toMatch(/did not work/);
  });
});
