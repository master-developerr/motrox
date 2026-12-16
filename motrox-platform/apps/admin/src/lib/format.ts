// Pure helpers for the lead screens. No browser or network access, so they are unit-tested.

export type LeadStatus = 'new' | 'contacted' | 'closed';
export const STATUSES: LeadStatus[] = ['new', 'contacted', 'closed'];
export const STATUS_LABEL: Record<LeadStatus, string> = { new: 'New', contacted: 'Contacted', closed: 'Closed' };

const TZ = 'Asia/Dubai';

export function fmtDubai(iso: string | null | undefined, withTime = true): string {
  if (!iso) return '–';
  return new Date(iso).toLocaleString('en-GB', {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
}

// Characters that would break out of a PostgREST "or" filter, or act as wildcards, are removed
// before the search text is put into the query.
export function cleanTerm(raw: string): string {
  return raw.replace(/[,()*%\\"'`;:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

// One search box for name, email, reference (MX-...) and phone digits.
export function buildSearchOr(raw: string): string | null {
  const term = cleanTerm(raw);
  if (!term) return null;
  const parts = [`name.ilike.%${term}%`, `email.ilike.%${term}%`, `client_reference.ilike.%${term}%`];
  const digits = term.replace(/\D/g, '');
  if (digits.length >= 3 && /^[\d\s+()-]+$/.test(raw.trim())) parts.push(`phone_digits.ilike.%${digits}%`);
  return parts.join(',');
}

// "3 min ago" for the live list. Pure (takes the clock), so it is unit-tested.
export function timeAgo(iso: string, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

// Search box for unfinished entries: name, email, reference, IP (IPv4) and phone digits.
export function buildCaptureSearchOr(raw: string): string | null {
  const term = cleanTerm(raw);
  if (!term) return null;
  const parts = [`name.ilike.%${term}%`, `email.ilike.%${term}%`, `client_reference.ilike.%${term}%`, `ip_address.ilike.%${term}%`];
  const digits = term.replace(/\D/g, '');
  if (digits.length >= 3 && /^[\d\s+()-]+$/.test(raw.trim())) parts.push(`phone_digits.ilike.%${digits}%`);
  return parts.join(',');
}

/** The enquiry came from the offer page's booking quiz (its page is stored as "landing/index.html"; before Dec 10 2026 it was "offer/index.html", so both count). */
export const isOfferPage = (page: string | null | undefined): boolean => /^\/?(offer|landing)(\/|$)/.test(page ?? '');

export function buildSourceOr(raw: string): string | null {
  const term = cleanTerm(raw);
  if (!term) return null;
  return [`utm_campaign.ilike.%${term}%`, `utm_source.ilike.%${term}%`, `utm_medium.ilike.%${term}%`].join(',');
}

// Number for wa.me links: international digits only. A UAE local number (05x...) gets 971.
export function whatsappNumber(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return null;
  const t = phone.trim();
  if (t.startsWith('+')) return digits;
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('0')) return `971${digits.slice(1)}`;
  return digits;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

// A date range picked in Dubai time, as UTC-safe bounds: from 00:00 of the first day up to
// (not including) 00:00 of the day after the last.
export function dubaiRange(from?: string | null, to?: string | null): { gte?: string; lt?: string } {
  const out: { gte?: string; lt?: string } = {};
  if (from && ISO_DAY.test(from)) out.gte = `${from}T00:00:00+04:00`;
  if (to && ISO_DAY.test(to)) {
    const [y, m, d] = to.split('-').map(Number) as [number, number, number];
    const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    out.lt = `${next}T00:00:00+04:00`;
  }
  return out;
}

export const PAGE_SIZE = 25;

// Phone and WhatsApp taps (screen "Phone and WhatsApp taps").
export const TAP_KIND_LABEL: Record<string, string> = { phone: 'Phone call', whatsapp: 'WhatsApp' };

/** Where a tap's visitor came from: a Google ad click, else the campaign or source, else direct. */
export function tapSource(r: { gclid?: string | null; gbraid?: string | null; wbraid?: string | null; utm_campaign?: string | null; utm_source?: string | null }): string {
  if (r.gclid || r.gbraid || r.wbraid) return 'Google ad';
  return r.utm_campaign || r.utm_source || 'Direct';
}

// One search box for IP address and page.
export function buildTapSearchOr(raw: string): string | null {
  const term = cleanTerm(raw);
  if (!term) return null;
  return [`ip_address.ilike.%${term}%`, `page.ilike.%${term}%`, `utm_campaign.ilike.%${term}%`].join(',');
}
