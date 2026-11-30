// Pure helpers for the Gallery screen (Phase 13). No browser or network access, so they are unit-tested.
import type { MediaEntry } from './slots';

export interface GalleryCategory { key: string; label: string; position: number }
export interface GalleryItem {
  id: number;
  position: number;
  src: string | null;
  full_src: string | null;
  w: number | null;
  h: number | null;
  media: string | null;
  caption: string;
  category: string;
  layout: string;
  visible: boolean;
}

export const LAYOUT_OPTIONS = [
  { value: '', label: 'Normal' },
  { value: 'wide', label: 'Wide' },
  { value: 'tall', label: 'Tall' },
  { value: 'big', label: 'Big (large tile)' },
  { value: 'wide m-tall', label: 'Wide (tall on phones)' },
] as const;

export const CAPTION_MAX = 150;
export const LABEL_MAX = 40;
export const MAX_PHOTOS = 200;
export const MAX_CATEGORIES = 12;

/** A sensible tile shape for a photo: tall for portrait photos, wide for panoramas. Staff can change it. */
export function suggestLayout(w: number | null | undefined, h: number | null | undefined): string {
  if (!w || !h) return '';
  if (h / w > 1.3) return 'tall';
  if (w / h > 1.6) return 'wide';
  return '';
}

/** The small picture shown in the grid and the large one shown in the viewer, for a photo already on the website. */
export function fromWebsitePhoto(entry: MediaEntry): { src: string; full_src: string; w: number; h: number } {
  if (!entry.width || !entry.height) throw new Error('This file cannot be used in the gallery. Choose a photo.');
  const small = entry.srcset?.[0];
  if (small && small.src !== entry.src) return { src: small.src, full_src: entry.src, w: small.w, h: Math.max(1, Math.round((entry.height * small.w) / entry.width)) };
  return { src: entry.src, full_src: entry.src, w: entry.width, h: entry.height };
}

/** A first caption for a new photo: its description if it has one, otherwise a readable version of its name. */
export function startingCaption(alt: string | null | undefined, name: string): string {
  const text = (alt && alt.trim()) || name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim() || 'Workshop photo';
  return text.replace(/[<>"\\\u0000-\u001f]/g, '').slice(0, CAPTION_MAX).trim() || 'Workshop photo';
}

export function captionProblem(text: string): string | null {
  const t = text.trim();
  if (!t) return 'Write a caption. It is also the description read aloud to people who cannot see the photo.';
  if (t.length > CAPTION_MAX) return `The caption is ${t.length} characters; the limit is ${CAPTION_MAX}.`;
  if (/[<>"\\]/.test(t)) return 'The caption cannot contain < > " or a backslash.';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(t)) return 'The caption contains characters that cannot be used.';
  return null;
}

export function labelProblem(text: string): string | null {
  const t = text.trim();
  if (!t) return 'Give the category a name.';
  if (t.length > LABEL_MAX) return `The name is ${t.length} characters; the limit is ${LABEL_MAX}.`;
  if (/[<>"\\]/.test(t)) return 'The name cannot contain < > " or a backslash.';
  return null;
}

/** A short lowercase word for a category's key, different from the keys already used. */
export function categoryKey(label: string, taken: string[]): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'category';
  if (!taken.includes(base)) return base;
  for (let n = 2; n < 100; n++) {
    const k = `${base}-${n}`;
    if (!taken.includes(k)) return k;
  }
  return `${base}-${Date.now() % 1000}`;
}

/** Moves one id a place up (-1) or down (+1) in a list of ids. */
export function moveId(ids: number[], id: number, delta: -1 | 1): number[] {
  const i = ids.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const out = [...ids];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

export function sortItems(items: GalleryItem[]): GalleryItem[] {
  return [...items].sort((a, b) => a.position - b.position || a.id - b.id);
}

export function nextPosition(items: GalleryItem[]): number {
  return items.reduce((m, i) => Math.max(m, i.position), 0) + 10;
}

export function galleryErrorMessage(message: string | undefined): string {
  const m = message ?? '';
  if (m.includes('too_many_photos')) return `The gallery is full (${MAX_PHOTOS} photos). Remove some first.`;
  if (m.includes('too_many_categories')) return `There are already ${MAX_CATEGORIES} categories. Remove an empty one first.`;
  if (m.includes('not_a_photo')) return 'That file is not a photo.';
  if (/foreign key|23503|violates/.test(m)) return 'That category still has photos. Move or remove them first.';
  return 'That did not work. Reload the page and try again.';
}
