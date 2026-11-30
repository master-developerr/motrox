// The visual editor's page preview (Phase 13). A preview is a copy of the website page made by `npm run slots`, where
// each editable piece of text is wrapped in <mx-t data-k="key"> and each editable photo carries data-mx-i="key".
// Everything here works on the preview's document, so it can be unit-tested with a fake browser and never touches the
// real website.
import { effectiveImage, effectiveText, siteUrl, type OverrideMap, type PageManifest } from './slots';

/** The editor's own look inside the preview: what can be clicked, and what is selected. */
export const EDITOR_CSS = `
mx-t:hover, img[data-mx-i]:hover, .mx-hover { outline: 2px dashed #c60c20 !important; outline-offset: 2px; cursor: pointer; }
.mx-sel { outline: 3px solid #c60c20 !important; outline-offset: 2px; }
.mx-drop { outline: 4px dashed #c60c20 !important; outline-offset: -4px; opacity: .7; }
a, button, summary, label { cursor: pointer; }
`;

const HAS_SCHEME = /^([a-z][a-z0-9+.-]*:|\/\/|#)/i;
const absolute = (value: string, base: string): string => (value === '' || HAS_SCHEME.test(value) ? value : new URL(value, base).href);

/**
 * The preview page ready to show: every relative address (styles, fonts, photos, links) is turned into the full
 * address on the website, and the editor's styles are added. (A <base> tag would be simpler, but the admin's
 * security policy rightly forbids one.)
 */
export function previewDoc(html: string, page: string): string {
  const dir = page.includes('/') ? page.slice(0, page.lastIndexOf('/') + 1) : '';
  const base = siteUrl(dir);
  const fixed = html.replace(/(\s(?:src|href|poster|srcset))\s*=\s*("([^"]*)"|'([^']*)')/gi, (_m, name: string, _q: string, dq: string | undefined, sq: string | undefined) => {
    const value = dq ?? sq ?? '';
    const next = name.trim().toLowerCase() === 'srcset'
      ? value.split(',').map((part) => { const [u, ...rest] = part.trim().split(/\s+/); return [absolute(u ?? '', base), ...rest].join(' '); }).join(', ')
      : absolute(value, base);
    return `${name}="${next.replace(/"/g, '&quot;')}"`;
  });
  const style = `<style id="mx-style">${EDITOR_CSS}</style>`;
  return /<head[^>]*>/i.test(fixed) ? fixed.replace(/<head[^>]*>/i, (m) => m + style) : style + fixed;
}

/** What the upload accepts for a photo (the same limits as the Photo library: 20 MB, JPEG, PNG or WebP). */
export const ACCEPTED_PHOTOS = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

/**
 * The photo in a dragged-in set of files. `file` is null when nothing usable was dropped; `problem` explains why when
 * the person did drop a file that cannot be used. Only the first file is used.
 */
export function photoFrom(dt: { files?: ArrayLike<File> } | null | undefined): { file: File | null; problem: string | null } {
  const first = dt?.files && dt.files.length > 0 ? dt.files[0] : undefined;
  if (!first) return { file: null, problem: null };
  if (!ACCEPTED_PHOTOS.includes(first.type)) return { file: null, problem: 'That file is not a JPEG, PNG or WebP photo. (Videos are added from the Photo library.)' };
  if (first.size > MAX_PHOTO_BYTES) return { file: null, problem: `That photo is ${(first.size / 1024 / 1024).toFixed(1)} MB. The limit is 20 MB: export it smaller and try again.` };
  return { file: first, problem: null };
}

/** What was clicked or pointed at in the preview. */
export interface Hit { kind: 'text' | 'image'; key: string; el: Element }

const asHit = (el: Element): Hit | null => {
  const text = el.closest('mx-t[data-k]');
  if (text) return { kind: 'text', key: text.getAttribute('data-k') as string, el: text };
  if (el.matches('img[data-mx-i]')) return { kind: 'image', key: el.getAttribute('data-mx-i') as string, el };
  return null;
};

/**
 * The piece under the pointer. Text is found from what was clicked; a photo is found by position too, because
 * the design often lays a shade or a label over it.
 */
export function hitAt(doc: Document, x: number, y: number, target: EventTarget | null): Hit | null {
  const el = target as Element | null;
  if (el && typeof el.closest === 'function') {
    const own = el.closest('mx-t[data-k]');
    if (own) return asHit(own);
  }
  const stack = typeof doc.elementsFromPoint === 'function' ? doc.elementsFromPoint(x, y) : [];
  for (const e of stack) {
    const h = asHit(e);
    if (h) return h;
  }
  return el && typeof el.matches === 'function' ? asHit(el) : null;
}

/** Marks one piece as selected and clears the mark from the others. */
export function markSelected(doc: Document, el: Element | null): void {
  doc.querySelectorAll('.mx-sel').forEach((e) => e.classList.remove('mx-sel'));
  el?.classList.add('mx-sel');
}

/** The preview element for a key, if the page has one. */
export function elementFor(doc: Document, key: string): Element | null {
  return Array.from(doc.querySelectorAll('mx-t[data-k], img[data-mx-i]')).find((e) => (e.getAttribute('data-k') ?? e.getAttribute('data-mx-i')) === key) ?? null;
}

const restore = (el: Element, name: string, value: string | undefined) => {
  if (value) el.setAttribute(name, value);
  else el.removeAttribute(name);
};

/**
 * Shows the saved edits (and the text being typed, as `draft`) in the preview. Safe to run again and again: the
 * first run remembers what each piece said originally, and a piece with no edit goes back to that.
 * `imageUrl` gives the address of an uploaded photo (or null while it is not known yet).
 */
export function applyEdits(
  doc: Document,
  page: PageManifest,
  edits: OverrideMap,
  imageUrl: (mediaId: string) => string | null,
  draft?: { key: string; text: string } | null,
): void {
  const texts = new Map(page.texts.map((t) => [t.key, t]));
  doc.querySelectorAll<HTMLElement>('mx-t[data-k]').forEach((el) => {
    const slot = texts.get(el.dataset.k as string);
    if (!slot) return;
    if (el.dataset.mxOrig === undefined) el.dataset.mxOrig = el.innerHTML;
    const original = el.dataset.mxOrig;
    const text = draft && draft.key === slot.key ? draft.text : effectiveText(slot, edits).text;
    if (text === slot.text) {
      if (el.innerHTML !== original) el.innerHTML = original;
    } else {
      // keep the spaces around the piece the page had, so it sits where it did
      el.textContent = (/^\s*/.exec(original) as RegExpExecArray)[0] + text + (/\s*$/.exec(original) as RegExpExecArray)[0];
    }
  });

  const images = new Map(page.images.map((i) => [i.key, i]));
  doc.querySelectorAll<HTMLImageElement>('img[data-mx-i]').forEach((img) => {
    const slot = images.get(img.dataset.mxI as string);
    if (!slot) return;
    if (img.dataset.mxOrigSrc === undefined) {
      img.dataset.mxOrigSrc = img.getAttribute('src') ?? '';
      img.dataset.mxOrigSrcset = img.getAttribute('srcset') ?? '';
      img.dataset.mxOrigAlt = img.getAttribute('alt') ?? '';
    }
    const view = effectiveImage(slot, edits);
    if (view.source === 'original') {
      restore(img, 'src', img.dataset.mxOrigSrc);
      restore(img, 'srcset', img.dataset.mxOrigSrcset);
      img.setAttribute('alt', img.dataset.mxOrigAlt ?? '');
      return;
    }
    const url = view.mediaId ? imageUrl(view.mediaId) : siteUrl(view.src);
    if (url) img.setAttribute('src', url);
    if (view.mediaId || (view.src !== slot.src && !(view.srcset && view.srcset.length))) img.removeAttribute('srcset');
    else if (view.srcset && view.srcset.length) img.setAttribute('srcset', view.srcset.map((s) => `${siteUrl(s.src)} ${s.w}w`).join(', '));
    img.setAttribute('alt', view.alt);
  });
}
