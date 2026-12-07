// What the page editor works with (Phase 13): the catalogue of every piece of text and every photo on the website,
// the staff edits laid over it, and the rules for saving an edit. Pure helpers, so they are unit-tested.
// The catalogue is generated from the website's own pages (npm run slots) and the website build applies the edits.

export interface TextSlot {
  key: string;
  gkey: string;
  text: string;
  label: string;
  region: string;
  /** on how many pages this exact text appears */
  pages: number;
  places: number;
  /** changed somewhere else: phone numbers, email and address under Site details; the photo grid under Gallery */
  managed?: 'settings' | 'gallery' | 'blog' | 'reviews';
}
export interface SrcsetEntry { src: string; w: number }
export interface ImageSlot {
  key: string;
  gkey: string;
  src: string;
  srcset: SrcsetEntry[] | null;
  hasSizes: boolean;
  alt: string;
  width: number | null;
  height: number | null;
  region: string;
  /** in how many places the photo file is used on the whole site */
  places: number;
  /** the gallery's own photos are changed under Gallery */
  managed?: 'gallery' | 'blog';
  /** the logo and other photos repeated on many pages: changed once under Shared sections */
  shared?: boolean;
}
export interface VideoSlot {
  key: string;
  gkey: string;
  sources: { src: string; type: string }[];
  poster: string | null;
  region: string;
  /** the page points at a video file that is not on the website yet */
  missing: boolean;
}
export interface MetaSlot { key: string; text: string }
export type MetaName = 'title' | 'description' | 'og_title' | 'og_description' | 'tw_title' | 'tw_description';
export interface PageManifest {
  page: string;
  title: string;
  meta: Partial<Record<MetaName, MetaSlot>>;
  texts: TextSlot[];
  images: ImageSlot[];
  videos: VideoSlot[];
  /** the page is generated from the Blog screen */
  managedBy?: 'blog';
}
/** A piece of text that is the same on many pages (menu, footer, enquiry form), listed once. */
export interface SharedText { gkey: string; text: string; label: string; region: string; pages: number }
/** A photo used on many pages, or in the top bar or footer, listed once. */
export interface SharedImage {
  gkey: string; src: string; srcset: SrcsetEntry[] | null; hasSizes: boolean; alt: string; width: number | null; height: number | null;
  region: string; places: number; pages: number;
  /** the parts of the pages it is in (Header, Footer, Page, ...) */
  regions: string[];
}
export interface SharedManifest { texts: SharedText[]; images: SharedImage[] }
export interface PageIndexEntry { page: string; title: string; texts: number; images: number; videos: number; group: string }

export interface UploadedFile { file: string; role: 'image' | 'video' | 'webm' | 'poster'; w?: number; h?: number; bytes: number; sha256: string; mime: string }
/** A photo or video staff uploaded (the library table). */
export interface UploadedMedia {
  id: string;
  kind: 'image' | 'video';
  name: string;
  alt: string | null;
  width: number | null;
  height: number | null;
  files: UploadedFile[];
  bytes: number;
  created_at: string;
  archived_at: string | null;
}
/** What was chosen in the photo picker: a photo already on the website, or one that was uploaded. */
export type Pick = { type: 'site'; entry: MediaEntry } | { type: 'upload'; media: UploadedMedia };
export interface MediaEntry {
  src: string;
  /** the edit key that replaces this photo file everywhere it is used */
  gkey: string;
  folder: string;
  width: number | null;
  height: number | null;
  bytes: number;
  srcset: SrcsetEntry[] | null;
  alts: string[];
  uses: { page: string; key: string }[];
}

export type OverrideKind = 'text' | 'image' | 'meta' | 'video';
export interface Override { key: string; kind: OverrideKind; value: Record<string, unknown>; updated_at?: string; updated_by?: string | null }
export type OverrideMap = Map<string, Override>;

export const SITE_BASE = (import.meta.env.VITE_SITE_BASE ?? 'https://www.motroxauto.ae').replace(/\/+$/, '');
export const siteUrl = (path: string) => `${SITE_BASE}/${path.replace(/^\/+/, '')}`;
export const manifestFileName = (page: string) => page.replace(/\//g, '__') + '.json';
/** The visual editor's copy of a page (made by npm run slots) */
export const previewFileName = (page: string) => page.replace(/\//g, '__');

export type Scope = 'place' | 'everywhere';
export type Source = 'place' | 'everywhere' | 'original';

/** Text that appears on many pages (menus, footer, the enquiry form) is edited everywhere by default. */
export const SHARED_PAGES = 5;
export const defaultScope = (slot: { pages?: number }): Scope => ((slot.pages ?? 0) >= SHARED_PAGES ? 'everywhere' : 'place');

export function effectiveText(slot: TextSlot, edits: OverrideMap): { text: string; source: Source } {
  const here = edits.get(slot.key);
  if (here) return { text: String(here.value.text ?? slot.text), source: 'place' };
  const all = edits.get(slot.gkey);
  if (all) return { text: String(all.value.text ?? slot.text), source: 'everywhere' };
  return { text: slot.text, source: 'original' };
}

export function effectiveMeta(slot: MetaSlot, edits: OverrideMap): { text: string; edited: boolean } {
  const e = edits.get(slot.key);
  return e ? { text: String(e.value.text ?? slot.text), edited: true } : { text: slot.text, edited: false };
}

export interface ImageView {
  src: string;
  /** set when the photo comes from the uploads library (then `src` is empty) */
  mediaId: string | null;
  srcset: SrcsetEntry[] | null;
  width: number | null;
  height: number | null;
  alt: string;
  source: Source;
  /** the edit that is in force, if any */
  edit: Override | undefined;
}

export function effectiveImage(slot: ImageSlot, edits: OverrideMap): ImageView {
  const here = edits.get(slot.key);
  const all = edits.get(slot.gkey);
  const edit = here ?? all;
  const v = (edit?.value ?? {}) as { src?: string; media?: string; srcset?: SrcsetEntry[]; width?: number; height?: number; alt?: string };
  const uploaded = typeof v.media === 'string';
  const replaced = typeof v.src === 'string';
  return {
    src: uploaded ? '' : replaced ? v.src! : slot.src,
    mediaId: uploaded ? v.media! : null,
    srcset: uploaded ? null : replaced ? (v.srcset ?? null) : slot.srcset,
    width: uploaded ? null : replaced ? (v.width ?? null) : slot.width,
    height: uploaded ? null : replaced ? (v.height ?? null) : slot.height,
    alt: typeof v.alt === 'string' ? v.alt : slot.alt,
    source: here ? 'place' : all ? 'everywhere' : 'original',
    edit,
  };
}

/** What gets saved when a library photo is picked. */
export function mediaValue(entry: MediaEntry): { src: string; srcset?: SrcsetEntry[]; width?: number; height?: number } {
  return {
    src: entry.src,
    ...(entry.srcset && entry.srcset.length ? { srcset: entry.srcset } : {}),
    ...(entry.width ? { width: entry.width } : {}),
    ...(entry.height ? { height: entry.height } : {}),
  };
}

/**
 * The value to save for a photo edit. An edit for one place hides an edit for "everywhere" completely, so the
 * everywhere edit's fields are carried into it; otherwise changing only the description here would bring the old
 * photo back on this page.
 */
export function imageEditValue(opts: {
  picked: Pick | null;
  altChanged: boolean;
  alt: string;
  scope: Scope;
  slot: ImageSlot;
  edits: OverrideMap;
}): Record<string, unknown> {
  const { picked, altChanged, alt, scope, slot, edits } = opts;
  const carried = scope === 'place' ? { ...(edits.get(slot.gkey)?.value ?? {}), ...(edits.get(slot.key)?.value ?? {}) } : { ...(edits.get(slot.gkey)?.value ?? {}) };
  const value: Record<string, unknown> = { ...carried };
  if (picked) {
    delete value.media;
    delete value.src;
    delete value.srcset;
    delete value.width;
    delete value.height;
    Object.assign(value, picked.type === 'site' ? mediaValue(picked.entry) : { media: picked.media.id });
  }
  if (altChanged) value.alt = alt.trim();
  return value;
}

/** A warning when a replacement photo has a clearly different shape from the one it replaces. */
export function shapeWarning(current: { width: number | null; height: number | null }, entry: { width: number | null; height: number | null }): string | null {
  if (!current.width || !current.height || !entry.width || !entry.height) return null;
  const a = current.width / current.height;
  const b = entry.width / entry.height;
  const diff = Math.abs(a - b) / a;
  if (diff < 0.12) return null;
  return `This photo is ${b > a ? 'wider' : 'taller'} than the one it replaces (${entry.width} x ${entry.height} instead of ${current.width} x ${current.height}), so it will be cropped to fit.`;
}

export function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', year: 'numeric' });
}

export function fileName(path: string): string {
  return path.split('/').pop() ?? path;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const FORBIDDEN = /[<>]/;
export function textProblem(text: string, kind: 'text' | 'meta' | 'alt'): string | null {
  const max = kind === 'text' ? 2000 : 300;
  const t = text.trim();
  if (kind !== 'alt' && t.length === 0) return 'This cannot be empty.';
  if (t.length > max) return `This is ${t.length} characters; the limit is ${max}.`;
  if (FORBIDDEN.test(t)) return 'The characters < and > cannot be used.';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(t)) return 'This contains characters that cannot be used.';
  return null;
}

/** Search-result length guidance for titles and descriptions. */
export function seoHint(name: 'title' | 'description', text: string): string | null {
  const n = text.trim().length;
  if (name === 'title') return n > 60 ? `${n} characters: Google may cut it off after about 60.` : n < 20 ? 'Short titles do less for search results; 30 to 60 characters works best.' : null;
  return n > 160 ? `${n} characters: Google may cut it off after about 160.` : n < 70 ? 'A description of 70 to 160 characters works best.' : null;
}

/** Text on this many pages or more is the same piece everywhere, so it is edited once (the website catalogue uses the same number). */
export const isSharedText = (t: { pages: number; managed?: string }) => t.pages >= SHARED_PAGES && (!t.managed || t.managed === 'settings');

/** A shared piece as an edit card works with it. The key is never saved: shared pieces are only ever edited everywhere. */
export const sharedTextSlot = (t: SharedText): TextSlot => ({ key: `shared:${t.gkey}`, gkey: t.gkey, text: t.text, label: t.label, region: t.region, pages: t.pages, places: 1 });
export const sharedImageSlot = (i: SharedImage): ImageSlot => ({
  key: `shared:${i.gkey}`, gkey: i.gkey, src: i.src, srcset: i.srcset, hasSizes: i.hasSizes, alt: i.alt, width: i.width, height: i.height, region: i.region, places: 1,
});

export const regionOrder = ['Page', 'Header', 'Side panel', 'Menu', 'Footer', 'Form'];
