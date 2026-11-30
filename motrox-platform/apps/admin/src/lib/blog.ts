// Pure helpers for the Blog screens (Phase 13). No browser or network access, so they are unit-tested.
// renderBody is a copy of the website build's (scripts/site-build/blog.mjs); a test keeps them identical, so the
// preview shows exactly what the website will show.

export interface BlogService { path: string; label: string }
export interface SrcsetEntry { src: string; w: number }
export interface BlogPost {
  id: number;
  slug: string;
  old_slugs: string[];
  status: 'draft' | 'published';
  title: string;
  seo_title: string;
  description: string;
  category: string;
  author: string;
  published_on: string;
  modified_on: string;
  read_minutes: number;
  hero_media: string | null;
  hero_src: string | null;
  hero_srcset: SrcsetEntry[] | null;
  hero_alt: string;
  services: BlogService[];
  body: string;
}
export type BlogDraft = Omit<BlogPost, 'id' | 'old_slugs' | 'modified_on'>;

export const LIMITS = { title: 140, seoTitle: 70, description: 200, category: 30, author: 60, alt: 300, body: 20000, services: 4, slug: 60 } as const;
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PLAIN = /^[^<>"\\\u0000-\u001f]+$/;
const LINK = /^(https:\/\/[^\s"<>()]+|mailto:[^\s"<>()]+|tel:\+?[0-9]+|\.\.\/[A-Za-z0-9._/-]+\.html|[A-Za-z0-9._-]+\.html)$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const todayDubai = (now = new Date()): string => new Date(now.getTime() + 4 * 3600 * 1000).toISOString().slice(0, 10);

export function dateText(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** A web address for a title: lowercase words joined by dashes, at most 60 characters. */
export function slugify(title: string): string {
  const base = title.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const cut = base.slice(0, LIMITS.slug).replace(/-+[^-]*$/, (m) => (base.length > LIMITS.slug && m.length < 20 ? '' : m));
  return (cut || base.slice(0, LIMITS.slug)).replace(/-+$/, '');
}

/** About 200 words a minute, at least one. */
export function readMinutes(body: string): number {
  const words = body.replace(/[#>*\-[\]()]/g, ' ').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.min(60, Math.round(words / 200)));
}

function inline(raw: string): string {
  const t = raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text: string, url: string) => `<a href="${url}">${text}</a>`);
}

/** Article text to the page's markup. Blank line = new block; "## " heading; "- " list; "> " highlighted note. */
export function renderBody(text: string, nl = '\n'): string {
  return text.replace(/\r\n/g, '\n').trim().split(/\n{2,}/).map((block) => {
    const lines = block.split('\n').map((l) => l.trimEnd());
    if (lines[0]!.startsWith('## ')) return `<h2>${inline(lines.join(' ').slice(3))}</h2>`;
    if (lines.every((l) => l.startsWith('- '))) return `<ul>${nl}${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join(nl)}${nl}</ul>`;
    if (lines[0]!.startsWith('> ')) return `<p class="note">${inline(lines.map((l) => l.replace(/^> ?/, '')).join(' '))}</p>`;
    return `<p>${inline(lines.join(' '))}</p>`;
  }).join(nl);
}

/** The article as it is shown in the editor: links are never live (web links open in a new tab, the rest do nothing). */
export function previewHtml(body: string): string {
  return renderBody(body).replace(/href="([^"]*)"/g, (_m, url: string) => (/^https:\/\//.test(url) && LINK.test(url) ? `href="${url}" target="_blank" rel="noopener noreferrer"` : `href="#" title="${url.replace(/"/g, '')}"`));
}

export type FieldErrors = Partial<Record<'slug' | 'title' | 'seo_title' | 'description' | 'category' | 'author' | 'published_on' | 'read_minutes' | 'hero' | 'hero_alt' | 'services' | 'body', string>>;

const plain = (s: string, max: number) => s.length >= 1 && s.length <= max && PLAIN.test(s);

/** Friendly messages per field; an empty result means the post may be saved. */
export function checkPost(p: BlogDraft): FieldErrors {
  const e: FieldErrors = {};
  if (!SLUG.test(p.slug) || p.slug.length > LIMITS.slug || p.slug === 'index') e.slug = 'Use lowercase letters, numbers and single dashes, up to 60 characters (and not "index").';
  if (!plain(p.title.trim(), LIMITS.title)) e.title = `Write a title of up to ${LIMITS.title} characters, without < > " or a backslash.`;
  if (!plain(p.seo_title.trim(), LIMITS.seoTitle)) e.seo_title = `Write a page title of up to ${LIMITS.seoTitle} characters (shown in the browser tab and on Google), without < > " or a backslash.`;
  if (!plain(p.description.trim(), LIMITS.description)) e.description = `Write a summary of up to ${LIMITS.description} characters, without < > " or a backslash. It is shown on the blog page and on Google.`;
  if (!plain(p.category.trim(), LIMITS.category)) e.category = `Choose or write a category of up to ${LIMITS.category} characters.`;
  if (!plain(p.author.trim(), LIMITS.author)) e.author = `Write who it is by (up to ${LIMITS.author} characters).`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.published_on)) e.published_on = 'Choose the date it is published.';
  if (!Number.isInteger(p.read_minutes) || p.read_minutes < 1 || p.read_minutes > 60) e.read_minutes = 'Reading time is between 1 and 60 minutes.';
  if (!p.hero_media && !p.hero_src) e.hero = 'Choose the photo shown at the top of the article.';
  if (p.hero_alt.trim().length < 1 || p.hero_alt.length > LIMITS.alt || /[<>]/.test(p.hero_alt)) e.hero_alt = 'Describe the photo (up to 300 characters, without < or >). It is read aloud to people who cannot see it.';
  if (p.services.length > LIMITS.services) e.services = `Choose at most ${LIMITS.services} related services.`;
  else if (p.services.some((s) => !plain(s.label.trim(), 60))) e.services = 'Each related service needs a short name without < > " or a backslash.';
  const body = p.body.trim();
  if (!body) e.body = 'Write the article.';
  else if (body.length > LIMITS.body) e.body = `The article is ${body.length} characters; the limit is ${LIMITS.body}.`;
  else if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(body)) e.body = 'The article contains characters that cannot be used.';
  else {
    for (const m of body.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)) {
      if (!LINK.test(m[1]!)) { e.body = `The link ${m[1]} cannot be used. Links may go to a https:// address, an email, a phone number or a page of this website.`; break; }
    }
  }
  return e;
}

/** A starting label for a service page: the page title without the city and the brand. */
export function serviceLabel(pageTitle: string): string {
  return pageTitle.split('|')[0]!.replace(/\s+in\s+(?:Al Quoz,\s*)?Dubai.*$/i, '').trim().slice(0, 60) || pageTitle.slice(0, 60);
}

export function blogErrorMessage(message: string | undefined): string {
  const m = message ?? '';
  if (m.includes('slug_taken') || m.includes('23505') || m.includes('duplicate key')) return 'Another post already uses that address (or used to, and redirects from it). Choose a different one.';
  if (m.includes('too_many_posts')) return 'There are too many posts (200). Delete some drafts first.';
  if (m.includes('not_a_photo')) return 'That file is not a photo.';
  if (m.includes('check constraint') || m.includes('23514')) return 'Something in the post is not allowed. Check the fields marked in red and try again.';
  return 'That did not work. Reload the page and try again.';
}

export const emptyDraft = (): BlogDraft => ({
  slug: '', status: 'draft', title: '', seo_title: '', description: '', category: '', author: 'By the Motrox team', published_on: todayDubai(), read_minutes: 1,
  hero_media: null, hero_src: null, hero_srcset: null, hero_alt: '', services: [], body: '',
});
