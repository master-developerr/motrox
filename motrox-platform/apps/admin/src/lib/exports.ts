// CSV exports other than the enquiries list (owners only): unfinished entries, and an advertising audience list.
// The enquiries export lives in system.ts. Every export is written to the Activity log by the database.
import { csvCell } from './system';

export type ExportKind = 'enquiries' | 'unfinished' | 'audience';

export const EXPORT_KINDS: Record<ExportKind, { rpc: string; title: string; noun: [string, string]; file: string }> = {
  enquiries: { rpc: 'export_leads', title: 'Sent enquiries', noun: ['enquiry', 'enquiries'], file: 'enquiries' },
  unfinished: { rpc: 'export_captures', title: 'Unfinished entries', noun: ['entry', 'entries'], file: 'unfinished' },
  audience: { rpc: 'export_audience', title: 'Advertising audience list', noun: ['person', 'people'], file: 'audience' },
};

export function parseExportKind(value: string | null | undefined): ExportKind {
  return value === 'unfinished' || value === 'audience' ? value : 'enquiries';
}

export const exportFileNameFor = (kind: ExportKind, from: string, to: string, suffix = '') =>
  `motrox-${EXPORT_KINDS[kind].file}${suffix}-${from}-to-${to}.csv`;

const dubai = (iso: string) => new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Dubai' });
const BOM_CRLF = (lines: string[]) => '﻿' + lines.join('\r\n') + '\r\n';

// ---- unfinished entries ------------------------------------------------------------------------------------------------

export interface CaptureExportRow {
  out_reference: string; out_first_seen: string; out_last_seen: string; out_name: string | null; out_phone: string | null; out_email: string | null;
  out_vehicle: string | null; out_service: string | null; out_message: string | null; out_status: string; out_source_page: string | null;
  out_utm_source: string | null; out_utm_medium: string | null; out_utm_campaign: string | null; out_updates: number;
}

export const CAPTURE_COLUMNS: { key: keyof CaptureExportRow; header: string }[] = [
  { key: 'out_reference', header: 'Reference' },
  { key: 'out_first_seen', header: 'Started (Dubai time)' },
  { key: 'out_last_seen', header: 'Last typed (Dubai time)' },
  { key: 'out_name', header: 'Name' },
  { key: 'out_phone', header: 'Phone' },
  { key: 'out_email', header: 'Email' },
  { key: 'out_vehicle', header: 'Vehicle' },
  { key: 'out_service', header: 'Service' },
  { key: 'out_message', header: 'Message' },
  { key: 'out_status', header: 'Sent?' },
  { key: 'out_source_page', header: 'Page' },
  { key: 'out_utm_source', header: 'UTM source' },
  { key: 'out_utm_medium', header: 'UTM medium' },
  { key: 'out_utm_campaign', header: 'UTM campaign' },
  { key: 'out_updates', header: 'Times updated' },
];

export function capturesToCsv(rows: CaptureExportRow[]): string {
  const lines = [CAPTURE_COLUMNS.map((c) => csvCell(c.header)).join(',')];
  for (const r of rows) {
    lines.push(CAPTURE_COLUMNS.map((c) => {
      const v = r[c.key];
      if (c.key === 'out_first_seen' || c.key === 'out_last_seen') return csvCell(dubai(String(v)));
      if (c.key === 'out_status') return csvCell(v === 'submitted' ? 'yes, became an enquiry' : 'no');
      return csvCell(v);
    }).join(','));
  }
  return BOM_CRLF(lines);
}

// ---- advertising audience list ---------------------------------------------------------------------------------------------

export type AudienceFormat = 'meta' | 'google';

export interface AudienceRow { out_email: string | null; out_phone: string | null; out_name: string | null; out_last_enquiry: string }

/** First name and the rest as the last name. A single word is a first name. */
export function splitName(full: string | null | undefined): { first: string; last: string } {
  const parts = String(full ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (parts.length === 0) return { first: '', last: '' };
  return { first: parts[0]!, last: parts.slice(1).join(' ') };
}

/**
 * A phone number as digits with the country code, no plus (UAE numbers written locally with a leading 0 get 971).
 * Returns '' when it does not look like a real number, so a bad number is left out instead of wrongly matched.
 */
export function phoneDigits(phone: string | null | undefined): string {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = '971' + d.slice(1);
  return d.length >= 8 && d.length <= 15 ? d : '';
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const lowerClean = (s: string) => s.trim().toLowerCase();
const nameKey = (s: string) => s.normalize('NFC').trim().toLowerCase().replace(/[\p{P}\p{S}]/gu, '');
const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

/**
 * The upload file for Meta (custom audience) or Google (Customer Match).
 * - Hashed: every identifier is a lowercase SHA-256 hex string, as both tools expect; they never see the plain details.
 * - Plain: the tool hashes it for you when you upload.
 * Rows with neither a usable email nor a usable phone are left out. The result also says how many rows it holds and how many were left out.
 */
export async function audienceToCsv(rows: AudienceRow[], format: AudienceFormat, hashed: boolean): Promise<{ csv: string; count: number; skipped: number }> {
  const header = format === 'meta' ? ['email', 'phone', 'fn', 'ln', 'country'] : ['Email', 'Phone', 'First Name', 'Last Name', 'Country'];
  const lines = [header.join(',')];
  const h = async (v: string) => (v && hashed ? sha256Hex(v) : v);
  let count = 0;
  let skipped = 0;
  for (const r of rows) {
    const email = r.out_email && emailOk(lowerClean(r.out_email)) ? lowerClean(r.out_email) : '';
    const digits = phoneDigits(r.out_phone);
    if (!email && !digits) { skipped++; continue; }
    const { first, last } = splitName(r.out_name);
    // Meta wants digits only, Google wants a leading +; both want lowercase names without punctuation
    const phone = format === 'meta' ? digits : digits ? `+${digits}` : '';
    const cells = [
      await h(email),
      await h(phone),
      await h(nameKey(first)),
      await h(nameKey(last)),
      format === 'meta' ? await h('ae') : 'AE', // Google takes the country code as it is, never hashed
    ];
    // customers can type anything as a name or email: never let a spreadsheet run it as a formula (a phone is only + and digits)
    lines.push(cells.map((c, i) => (i === 1 ? c : csvCell(c))).join(','));
    count++;
  }
  return { csv: BOM_CRLF(lines), count, skipped };
}
