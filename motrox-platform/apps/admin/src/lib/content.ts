// Pure helpers for the Content screens (Phase 13). No browser or network access, so they are unit-tested.
// The rules mirror the database (migration 012) and the website build (scripts/site-build); a test in
// scripts/site-build keeps the opening-hours text identical to what the build writes into the pages.

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Day = (typeof DAYS)[number];
export type DayHours = { closed: true } | { open: string; close: string };
export type Hours = Record<Day, DayHours>;

export interface SiteSettings {
  phone_display: string;
  whatsapp_display: string;
  email: string;
  address_line: string;
  hours: Hours | null;
  company_legal_name: string | null;
  trade_licence: string | null;
}

export const DAY_NAME: Record<Day, string> = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday',
};
const SHORT: Record<Day, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** A sensible starting point when hours are first switched on; the person edits it. */
export function defaultHours(): Hours {
  const open = { open: '09:00', close: '19:00' };
  return { mon: open, tue: open, wed: open, thu: open, fri: open, sat: open, sun: { closed: true } };
}

function time12(t: string): string {
  const [hh, mm] = t.split(':').map(Number) as [number, number];
  return `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'am' : 'pm'}`;
}
const keyOf = (v: DayHours) => ('closed' in v ? 'closed' : `${v.open}-${v.close}`);

/** "Mon–Fri 9:00 am–7:00 pm, Sat 9:00 am–5:00 pm, Sun closed": the text the website shows. */
export function formatHours(h: Hours | null): string {
  if (!h) return '';
  const groups: { key: string; days: Day[]; value: DayHours }[] = [];
  for (const d of DAYS) {
    const k = keyOf(h[d]);
    const last = groups[groups.length - 1];
    if (last && last.key === k) last.days.push(d);
    else groups.push({ key: k, days: [d], value: h[d] });
  }
  if (groups.length === 1) {
    const v = groups[0]!.value;
    return 'closed' in v ? 'Closed' : `Every day ${time12(v.open)}–${time12(v.close)}`;
  }
  return groups
    .map((g) => {
      const first = g.days[0]!;
      const last = g.days[g.days.length - 1]!;
      const days = g.days.length === 1 ? SHORT[first] : `${SHORT[first]}–${SHORT[last]}`;
      return 'closed' in g.value ? `${days} closed` : `${days} ${time12(g.value.open)}–${time12(g.value.close)}`;
    })
    .join(', ');
}

export type FieldErrors = Partial<Record<keyof SiteSettings, string>>;

const digitCount = (s: string) => s.replace(/\D/g, '').length;
const phoneOk = (s: string) => /^\+[0-9][0-9 ]{6,18}[0-9]$/.test(s) && digitCount(s) >= 8 && digitCount(s) <= 15;

/** Trims text and turns empty optional fields into null, the way they are stored. */
export function normaliseSettings(s: SiteSettings): SiteSettings {
  const opt = (v: string | null) => {
    const t = (v ?? '').trim();
    return t === '' ? null : t;
  };
  return {
    phone_display: s.phone_display.trim().replace(/\s+/g, ' '),
    whatsapp_display: s.whatsapp_display.trim().replace(/\s+/g, ' '),
    email: s.email.trim(),
    address_line: s.address_line.trim().replace(/\s+/g, ' '),
    hours: s.hours,
    company_legal_name: opt(s.company_legal_name),
    trade_licence: opt(s.trade_licence),
  };
}

/** Friendly messages per field; an empty result means the settings may be saved. Expects normalised settings. */
export function checkSiteSettings(s: SiteSettings): FieldErrors {
  const e: FieldErrors = {};
  if (!phoneOk(s.phone_display)) e.phone_display = 'Use the international format with spaces, for example +971 4 491 8009.';
  if (!phoneOk(s.whatsapp_display)) e.whatsapp_display = 'Use the international format with spaces, for example +971 58 588 2654.';
  if (s.email.length > 120 || !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(s.email)) e.email = 'Enter a valid email address, for example info@motroxauto.ae.';
  if (s.address_line.length < 5 || s.address_line.length > 160) e.address_line = 'The address must be 5 to 160 characters.';
  else if (/[<>"&\\]/.test(s.address_line)) e.address_line = 'The address cannot contain < > " & or a backslash.';
  if (s.company_legal_name !== null) {
    if (s.company_legal_name.length < 2 || s.company_legal_name.length > 160) e.company_legal_name = 'The company name must be 2 to 160 characters.';
    else if (/[<>"\\]/.test(s.company_legal_name)) e.company_legal_name = 'The company name cannot contain < > " or a backslash.';
  }
  if (s.trade_licence !== null && !/^[A-Za-z0-9 ./-]{2,60}$/.test(s.trade_licence)) e.trade_licence = 'Use letters, numbers, spaces and . / - only (2 to 60 characters).';
  if (s.hours) {
    const bad = DAYS.find((d) => {
      const v = s.hours![d];
      return !('closed' in v) && (!TIME.test(v.open) || !TIME.test(v.close) || v.open >= v.close);
    });
    if (bad) e.hours = `${DAY_NAME[bad]}: the closing time must be after the opening time.`;
  }
  return e;
}

export type ReleaseState = 'pending' | 'requested' | 'ready' | 'failed' | 'superseded';

export interface ReleaseRow {
  version: number;
  deploy_state: ReleaseState;
}

/** The release the live website was last built from: the highest one that finished building. */
export function liveVersion(releases: ReleaseRow[]): number | null {
  const ready = releases.filter((r) => r.deploy_state === 'ready').map((r) => r.version);
  return ready.length ? Math.max(...ready) : null;
}

export const STATE_LABEL: Record<ReleaseState, string> = {
  pending: 'Waiting to build',
  requested: 'Building',
  ready: 'Built',
  failed: 'Failed',
  superseded: 'Skipped',
};

export function stateHint(state: ReleaseState): string {
  switch (state) {
    case 'pending': return 'Queued. The website build starts within about two minutes.';
    case 'requested': return 'The website is being built. This usually takes a few minutes.';
    case 'ready': return 'Built and live (unless a newer release replaced it).';
    case 'failed': return 'The website was not changed. See the reason and try again.';
    case 'superseded': return 'A newer release was published before this one was built.';
  }
}

/** Turns a database error from publishing or restoring into a sentence a person can act on. */
export function publishErrorMessage(message: string | undefined): string {
  const m = message ?? '';
  if (m.includes('owner_only')) return 'Only an owner can publish or restore. Ask an owner to do it.';
  if (m.includes('publish_rate_limited')) return 'Too many releases in the last hour. Wait a little and try again.';
  if (m.includes('release_not_found')) return 'That release no longer exists. Reload the page.';
  if (m.includes('release_thinned')) return 'That release is too old to restore: its saved copy was removed to keep the database small. Restore a newer release.';
  // show the database's own words too, so a developer can see the cause (this once hid "DELETE requires a WHERE clause")
  const detail = m.replace(/\s+/g, ' ').trim().slice(0, 160);
  return detail ? `That did not work (${detail}). Reload the page and try again; if it keeps happening, tell the developer.` : 'That did not work. Reload the page and try again.';
}
