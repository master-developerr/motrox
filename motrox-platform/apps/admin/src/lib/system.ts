// Pure helpers for the System and Export screens (Phase 17). No browser or network access, so they are unit-tested.

export type HeartbeatName = 'keepalive' | 'backup' | 'retention';
export interface Heartbeat { name: HeartbeatName; last_at: string; detail: Record<string, unknown> }
export type Freshness = 'ok' | 'late' | 'missing';

const HOUR = 3600 * 1000;
/** How old a heartbeat may be before it is "late": a bit more than its schedule (keep-alive and retention daily, backup weekly). */
export const MAX_AGE_HOURS: Record<HeartbeatName, number> = { keepalive: 26, retention: 26, backup: 8 * 24 };

export const HEARTBEAT_LABEL: Record<HeartbeatName, { title: string; schedule: string }> = {
  keepalive: { title: 'Keep-alive', schedule: 'Every day at 07:17 Dubai time. Keeps the database from pausing.' },
  backup: { title: 'Backup', schedule: 'Every Sunday at 06:40 Dubai time. An encrypted copy of the database.' },
  retention: { title: 'Old-data clean-up', schedule: 'Every day after the keep-alive. Counts old data, and removes it only when deletion is switched on.' },
};

export function freshness(name: HeartbeatName, lastAt: string | null | undefined, now: number = Date.now()): Freshness {
  if (!lastAt) return 'missing';
  const t = Date.parse(lastAt);
  if (!Number.isFinite(t)) return 'missing';
  return now - t <= MAX_AGE_HOURS[name] * HOUR ? 'ok' : 'late';
}

export const FRESHNESS_TEXT: Record<Freshness, string> = {
  ok: 'On time',
  late: 'Late: check it',
  missing: 'Has not run yet',
};

/** The database against the free plan's limit. */
export function dbUsage(bytes: number, limitBytes: number): { percent: number; level: 'ok' | 'watch' | 'high' } {
  const percent = limitBytes > 0 ? Math.min(100, Math.round((bytes / limitBytes) * 1000) / 10) : 0;
  return { percent, level: percent >= 90 ? 'high' : percent >= 70 ? 'watch' : 'ok' };
}

export const shortVersion = (id: unknown): string => (typeof id === 'string' && id ? id.slice(0, 8) : 'unknown');

// ---- retention -------------------------------------------------------------------------------------------------------

export interface RetentionValues { unfinished_days: number; enquiries_months: number; crm_days: number }
export const RETENTION_LIMITS = {
  unfinished_days: { min: 7, max: 365, label: 'Unfinished entries', unit: 'days' },
  enquiries_months: { min: 6, max: 120, label: 'Enquiries', unit: 'months' },
  crm_days: { min: 7, max: 365, label: 'CRM events and deliveries', unit: 'days' },
} as const;

/** A friendly message per field that is outside what the database accepts; an empty result means it can be saved. */
export function retentionProblems(v: Record<keyof RetentionValues, number>): Partial<Record<keyof RetentionValues, string>> {
  const out: Partial<Record<keyof RetentionValues, string>> = {};
  for (const key of Object.keys(RETENTION_LIMITS) as (keyof RetentionValues)[]) {
    const { min, max, label, unit } = RETENTION_LIMITS[key];
    const n = v[key];
    if (!Number.isInteger(n) || n < min || n > max) out[key] = `${label}: choose a whole number of ${unit} from ${min} to ${max}.`;
  }
  return out;
}

export function retentionSummary(v: RetentionValues): string {
  return `Unfinished entries after ${v.unfinished_days} days, enquiries after ${v.enquiries_months} months, CRM events after ${v.crm_days} days.`;
}

// ---- CSV export ------------------------------------------------------------------------------------------------------

export interface ExportRow {
  out_reference: string; out_created_at: string; out_name: string; out_phone: string; out_email: string | null; out_vehicle: string | null;
  out_service: string | null; out_message: string | null; out_contact_pref: string; out_source_page: string | null; out_form_variant: string | null;
  out_utm_source: string | null; out_utm_medium: string | null; out_utm_campaign: string | null; out_status: string; out_verification: string; out_possible_duplicate: boolean;
}

export const EXPORT_COLUMNS: { key: keyof ExportRow; header: string }[] = [
  { key: 'out_reference', header: 'Reference' },
  { key: 'out_created_at', header: 'Received (Dubai time)' },
  { key: 'out_name', header: 'Name' },
  { key: 'out_phone', header: 'Phone' },
  { key: 'out_email', header: 'Email' },
  { key: 'out_vehicle', header: 'Vehicle' },
  { key: 'out_service', header: 'Service' },
  { key: 'out_message', header: 'Message' },
  { key: 'out_contact_pref', header: 'Preferred contact' },
  { key: 'out_source_page', header: 'Page' },
  { key: 'out_form_variant', header: 'Form' },
  { key: 'out_utm_source', header: 'UTM source' },
  { key: 'out_utm_medium', header: 'UTM medium' },
  { key: 'out_utm_campaign', header: 'UTM campaign' },
  { key: 'out_status', header: 'Status' },
  { key: 'out_verification', header: 'Bot check' },
  { key: 'out_possible_duplicate', header: 'Possible duplicate' },
];

/**
 * One CSV cell. Quoted when it holds a comma, quote or line break. A cell that starts with = + - @ (or a tab or
 * carriage return) is prefixed with an apostrophe so a spreadsheet shows it as text and never runs it as a formula
 * ("CSV injection": a customer could type =HYPERLINK(...) as their name).
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const dubai = (iso: string) => new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Dubai' }); // 2026-11-30 14:05:09

export function toCsv(rows: ExportRow[]): string {
  const lines = [EXPORT_COLUMNS.map((c) => csvCell(c.header)).join(',')];
  for (const r of rows) {
    lines.push(EXPORT_COLUMNS.map((c) => csvCell(c.key === 'out_created_at' ? dubai(r.out_created_at) : r[c.key])).join(','));
  }
  // Windows line endings, and a byte-order mark so Excel reads Arabic and other non-English names correctly
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export const exportFileName = (from: string, to: string) => `motrox-enquiries-${from}-to-${to}.csv`;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
export function exportRangeProblem(from: string, to: string): string | null {
  if (!ISO_DAY.test(from) || !ISO_DAY.test(to)) return 'Choose both dates.';
  if (to < from) return 'The last day must not be before the first day.';
  const days = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (days > 3660) return 'Choose a range of at most ten years.';
  return null;
}

/** Dubai's "today" and a day N days earlier, as YYYY-MM-DD. */
export function dubaiDay(now: Date = new Date(), minusDays = 0): string {
  return new Date(now.getTime() + 4 * 3600 * 1000 - minusDays * 86400000).toISOString().slice(0, 10);
}
