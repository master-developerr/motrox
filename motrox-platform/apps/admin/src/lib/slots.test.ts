import { describe, expect, it } from 'vitest';
import {
  defaultScope, effectiveImage, effectiveMeta, effectiveText, fileName, formatBytes, imageEditValue, isSharedText, manifestFileName, mediaValue, seoHint,
  sharedImageSlot, sharedTextSlot, shapeWarning, siteUrl, textProblem, type ImageSlot, type MediaEntry, type OverrideMap, type Pick, type TextSlot, type UploadedMedia,
} from './slots';

const text: TextSlot = { key: 'p:about.html:t:aaaaaaaaaa:0', gkey: 'g:t:aaaaaaaaaa', text: 'Original', label: 'Paragraph', region: 'Page', pages: 1, places: 1 };
const image: ImageSlot = {
  key: 'p:about.html:i:bbbbbbbbbb:0', gkey: 'g:i:bbbbbbbbbb', src: 'assets/workshop/g1.webp', srcset: [{ src: 'assets/workshop/g1-800.webp', w: 800 }, { src: 'assets/workshop/g1.webp', w: 1500 }],
  hasSizes: true, alt: 'Old description', width: 1500, height: 1000, region: 'Page', places: 3,
};
const entry: MediaEntry = {
  src: 'assets/workshop/g5.webp', gkey: 'g:i:cccccccccc', folder: 'workshop', width: 1100, height: 785, bytes: 90000,
  srcset: [{ src: 'assets/workshop/g5-800.webp', w: 800 }, { src: 'assets/workshop/g5.webp', w: 1100 }], alts: [], uses: [],
};
const edits = (...rows: [string, 'text' | 'image' | 'meta', Record<string, unknown>][]): OverrideMap => new Map(rows.map(([key, kind, value]) => [key, { key, kind, value }]));

describe('what is shown for a piece of text', () => {
  it('is the original until it is edited', () => {
    expect(effectiveText(text, edits())).toEqual({ text: 'Original', source: 'original' });
  });
  it('an edit for everywhere applies, and an edit for this place beats it', () => {
    expect(effectiveText(text, edits([text.gkey, 'text', { text: 'Everywhere' }]))).toEqual({ text: 'Everywhere', source: 'everywhere' });
    expect(effectiveText(text, edits([text.gkey, 'text', { text: 'Everywhere' }], [text.key, 'text', { text: 'Here' }]))).toEqual({ text: 'Here', source: 'place' });
  });
  it('titles show their edit', () => {
    const slot = { key: 'p:about.html:m:title', text: 'About' };
    expect(effectiveMeta(slot, edits())).toEqual({ text: 'About', edited: false });
    expect(effectiveMeta(slot, edits([slot.key, 'meta', { text: 'About us' }]))).toEqual({ text: 'About us', edited: true });
  });
  it('shares text that appears on many pages by default', () => {
    expect(defaultScope({ pages: 1 })).toBe('place');
    expect(defaultScope({ pages: 4 })).toBe('place');
    expect(defaultScope({ pages: 5 })).toBe('everywhere');
    expect(defaultScope({ pages: 52 })).toBe('everywhere');
  });
});

describe('what is shown for a photo', () => {
  it('is the original until it is edited', () => {
    const v = effectiveImage(image, edits());
    expect(v).toMatchObject({ src: image.src, alt: 'Old description', source: 'original', width: 1500 });
  });
  it('shows a new description without touching the photo', () => {
    const v = effectiveImage(image, edits([image.key, 'image', { alt: 'New description' }]));
    expect(v).toMatchObject({ src: image.src, alt: 'New description', source: 'place' });
  });
  it('shows a replacement photo with its own sizes', () => {
    const v = effectiveImage(image, edits([image.gkey, 'image', mediaValue(entry)]));
    expect(v).toMatchObject({ src: 'assets/workshop/g5.webp', width: 1100, height: 785, source: 'everywhere', alt: 'Old description' });
    expect(v.srcset).toHaveLength(2);
  });
});

describe('saving a photo edit', () => {
  const base = { slot: image, alt: 'x', altChanged: false, picked: null as Pick | null };
  const site = (entry: MediaEntry): Pick => ({ type: 'site', entry });
  const upload: UploadedMedia = { id: '33333333-3333-3333-3333-333333333333', kind: 'image', name: 'Front', alt: 'The front', width: 1600, height: 1000, files: [], bytes: 1, created_at: '', archived_at: null };
  it('saves a picked photo with its sizes', () => {
    expect(imageEditValue({ ...base, picked: site(entry), scope: 'place', edits: edits() })).toEqual({
      src: 'assets/workshop/g5.webp', srcset: entry.srcset, width: 1100, height: 785,
    });
  });
  it('saves a changed description, trimmed', () => {
    expect(imageEditValue({ ...base, altChanged: true, alt: '  Better  ', scope: 'place', edits: edits() })).toEqual({ alt: 'Better' });
  });
  it('an edit for this place keeps the photo chosen for everywhere, so it does not come back', () => {
    const e = edits([image.gkey, 'image', mediaValue(entry)]);
    expect(imageEditValue({ ...base, altChanged: true, alt: 'Only here', scope: 'place', edits: e })).toMatchObject({ src: 'assets/workshop/g5.webp', alt: 'Only here' });
  });
  it('choosing another photo replaces the earlier one completely (no leftover sizes)', () => {
    const small: MediaEntry = { ...entry, src: 'assets/brands/audi.webp', srcset: null, width: 720, height: 374 };
    const e = edits([image.key, 'image', mediaValue(entry)]);
    const v = imageEditValue({ ...base, picked: site(small), scope: 'place', edits: e });
    expect(v).toEqual({ src: 'assets/brands/audi.webp', width: 720, height: 374 });
  });
  it('an edit for everywhere does not drag along a place-only edit', () => {
    const e = edits([image.key, 'image', { alt: 'place alt' }]);
    expect(imageEditValue({ ...base, picked: site(entry), scope: 'everywhere', edits: e })).not.toHaveProperty('alt');
  });
  it('saves an uploaded photo by its id, with no leftover website file or sizes', () => {
    const e = edits([image.key, 'image', mediaValue(entry)]);
    expect(imageEditValue({ ...base, picked: { type: 'upload', media: upload }, altChanged: true, alt: 'The front of the workshop', scope: 'place', edits: e })).toEqual({
      media: upload.id, alt: 'The front of the workshop',
    });
  });
  it('shows an uploaded photo as an edit that points at the library', () => {
    const v = effectiveImage(image, edits([image.key, 'image', { media: upload.id, alt: 'x' }]));
    expect(v).toMatchObject({ mediaId: upload.id, src: '', source: 'place', alt: 'x' });
  });
});

describe('helpers', () => {
  it('warns when the new photo has a clearly different shape', () => {
    expect(shapeWarning({ width: 1500, height: 1000 }, { ...entry, width: 1500, height: 1050 })).toBeNull();
    expect(shapeWarning({ width: 1500, height: 1000 }, { ...entry, width: 1100, height: 1100 })).toMatch(/taller/);
    expect(shapeWarning({ width: 1000, height: 1000 }, { ...entry, width: 2000, height: 1000 })).toMatch(/wider/);
    expect(shapeWarning({ width: null, height: null }, entry)).toBeNull();
  });
  it('checks text before saving', () => {
    expect(textProblem('Fine', 'text')).toBeNull();
    expect(textProblem('   ', 'text')).toMatch(/empty/);
    expect(textProblem('', 'alt')).toBeNull();
    expect(textProblem('a <b>', 'text')).toMatch(/< and >/);
    expect(textProblem('x'.repeat(2001), 'text')).toMatch(/limit is 2000/);
    expect(textProblem('x'.repeat(301), 'meta')).toMatch(/limit is 300/);
    expect(textProblem('x'.repeat(301), 'alt')).toMatch(/limit is 300/);
    expect(textProblem('bell \u0007', 'text')).toMatch(/cannot be used/);
  });
  it('gives search-result length guidance', () => {
    expect(seoHint('title', 'x'.repeat(30))).toBeNull();
    expect(seoHint('title', 'x'.repeat(70))).toMatch(/cut it off/);
    expect(seoHint('title', 'Short')).toMatch(/Short titles/);
    expect(seoHint('description', 'x'.repeat(100))).toBeNull();
    expect(seoHint('description', 'x'.repeat(200))).toMatch(/cut it off/);
    expect(seoHint('description', 'short')).toMatch(/70 to 160/);
  });
  it('builds addresses and names', () => {
    expect(siteUrl('assets/a.webp')).toMatch(/^https:\/\/[^/]+\/assets\/a\.webp$/);
    expect(siteUrl('/assets/a.webp')).toBe(siteUrl('assets/a.webp'));
    expect(manifestFileName('services/brake-service.html')).toBe('services__brake-service.html.json');
    expect(fileName('assets/workshop/g5.webp')).toBe('g5.webp');
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});

describe('shared sections', () => {
  it('treats text on five or more pages as shared, except what other screens manage', () => {
    expect(isSharedText({ pages: 51 })).toBe(true);
    expect(isSharedText({ pages: 5 })).toBe(true);
    expect(isSharedText({ pages: 4 })).toBe(false);
    expect(isSharedText({ pages: 51, managed: 'settings' })).toBe(true); // the phone number is not listed on every page either
    expect(isSharedText({ pages: 51, managed: 'blog' })).toBe(false);
    expect(isSharedText({ pages: 6, managed: 'gallery' })).toBe(false);
  });
  it('makes a card slot whose edits always go to everywhere', () => {
    const slot = sharedTextSlot({ gkey: 'g:t:aaaaaaaaaa', text: 'Services', label: 'Link', region: 'Menu', pages: 51 });
    expect(slot).toMatchObject({ gkey: 'g:t:aaaaaaaaaa', text: 'Services', pages: 51, places: 1 });
    expect(slot.key).toBe('shared:g:t:aaaaaaaaaa'); // not a saveable key: a "here only" save is impossible
    expect(defaultScope(slot)).toBe('everywhere');
    const edits: OverrideMap = new Map([['g:t:aaaaaaaaaa', { key: 'g:t:aaaaaaaaaa', kind: 'text', value: { text: 'Our services' } }]]);
    expect(effectiveText(slot, edits)).toEqual({ text: 'Our services', source: 'everywhere' });
  });
  it('shows a shared photo with its everywhere edit', () => {
    const slot = sharedImageSlot({ gkey: 'g:i:bbbbbbbbbb', src: 'assets/logo-reversed.webp', srcset: null, hasSizes: false, alt: 'Motrox', width: 300, height: 80, region: 'Page', places: 153, pages: 51, regions: ['Footer', 'Header', 'Page'] });
    expect(slot.key).toBe('shared:g:i:bbbbbbbbbb');
    const edits: OverrideMap = new Map([['g:i:bbbbbbbbbb', { key: 'g:i:bbbbbbbbbb', kind: 'image', value: { alt: 'Motrox logo' } }]]);
    expect(effectiveImage(slot, edits)).toMatchObject({ alt: 'Motrox logo', source: 'everywhere', src: 'assets/logo-reversed.webp' });
  });
});
