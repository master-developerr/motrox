import { describe, expect, it } from 'vitest';
import {
  captionProblem, categoryKey, fromWebsitePhoto, galleryErrorMessage, labelProblem, moveId, nextPosition, sortItems, startingCaption, suggestLayout,
  type GalleryItem,
} from './gallery';
import type { MediaEntry } from './slots';

const entry = (over: Partial<MediaEntry> = {}): MediaEntry => ({
  src: 'assets/workshop/g5.webp', gkey: 'g:i:aaaaaaaaaa', folder: 'workshop', width: 1100, height: 785, bytes: 1,
  srcset: [{ src: 'assets/workshop/g5-800.webp', w: 800 }, { src: 'assets/workshop/g5.webp', w: 1100 }], alts: [], uses: [], ...over,
});
const item = (id: number, position: number): GalleryItem => ({ id, position, src: 'assets/a.webp', full_src: 'assets/b.webp', w: 1, h: 1, media: null, caption: 'x', category: 'ac', layout: '', visible: true });

describe('tile shapes and photos from the website', () => {
  it('suggests a shape from the photo', () => {
    expect(suggestLayout(1067, 1600)).toBe('tall');
    expect(suggestLayout(1600, 800)).toBe('wide');
    expect(suggestLayout(1100, 785)).toBe('');
    expect(suggestLayout(null, 100)).toBe('');
  });
  it('uses the smaller size in the grid and the full photo in the viewer', () => {
    expect(fromWebsitePhoto(entry())).toEqual({ src: 'assets/workshop/g5-800.webp', full_src: 'assets/workshop/g5.webp', w: 800, h: 571 });
    expect(fromWebsitePhoto(entry({ srcset: null }))).toEqual({ src: 'assets/workshop/g5.webp', full_src: 'assets/workshop/g5.webp', w: 1100, h: 785 });
    expect(() => fromWebsitePhoto(entry({ width: null, height: null }))).toThrow(/cannot be used/);
  });
});

describe('captions and names', () => {
  it('makes a first caption from the description or the file name, always plain and short', () => {
    expect(startingCaption('A brake job', 'x.webp')).toBe('A brake job');
    expect(startingCaption(null, 'workshop-front_01.webp')).toBe('workshop front 01');
    expect(startingCaption('', '')).toBe('Workshop photo');
    expect(startingCaption('<b>"x"</b>', 'a')).toBe('bx/b');
    expect(startingCaption('y'.repeat(300), 'a')).toHaveLength(150);
  });
  it('checks a caption', () => {
    expect(captionProblem('Fine caption')).toBeNull();
    expect(captionProblem('  ')).toMatch(/Write a caption/);
    expect(captionProblem('x'.repeat(151))).toMatch(/limit is 150/);
    expect(captionProblem('say "hi"')).toMatch(/cannot contain/);
    expect(captionProblem('a <b>')).toMatch(/cannot contain/);
    expect(captionProblem('bell \u0007')).toMatch(/cannot be used/);
  });
  it('checks a category name and makes a unique key', () => {
    expect(labelProblem('Paint & body')).toBeNull();
    expect(labelProblem('')).toMatch(/Give/);
    expect(labelProblem('x'.repeat(41))).toMatch(/limit is 40/);
    expect(labelProblem('<x>')).toMatch(/cannot contain/);
    expect(categoryKey('Paint & body', [])).toBe('paint-body');
    expect(categoryKey('Paint & body', ['paint-body'])).toBe('paint-body-2');
    expect(categoryKey('!!!', [])).toBe('category');
    expect(categoryKey('A very long category name indeed', [])).toHaveLength(20);
  });
});

describe('ordering', () => {
  it('moves a photo one place', () => {
    expect(moveId([1, 2, 3], 2, -1)).toEqual([2, 1, 3]);
    expect(moveId([1, 2, 3], 2, 1)).toEqual([1, 3, 2]);
    expect(moveId([1, 2, 3], 1, -1)).toEqual([1, 2, 3]);
    expect(moveId([1, 2, 3], 3, 1)).toEqual([1, 2, 3]);
    expect(moveId([1, 2, 3], 9, 1)).toEqual([1, 2, 3]);
  });
  it('sorts by position then id and finds the next position', () => {
    const items = [item(3, 20), item(1, 20), item(2, 10)];
    expect(sortItems(items).map((i) => i.id)).toEqual([2, 1, 3]);
    expect(nextPosition(items)).toBe(30);
    expect(nextPosition([])).toBe(10);
  });
});

describe('error messages', () => {
  it('explains the limits and a category in use', () => {
    expect(galleryErrorMessage('too_many_photos')).toMatch(/gallery is full/);
    expect(galleryErrorMessage('too_many_categories')).toMatch(/12 categories/);
    expect(galleryErrorMessage('not_a_photo')).toMatch(/not a photo/);
    expect(galleryErrorMessage('update or delete on table violates foreign key constraint')).toMatch(/still has photos/);
    expect(galleryErrorMessage(undefined)).toMatch(/did not work/);
  });
});
