/**
 * Google Sheet copy (F-218). Every 2 minutes the Worker sends the enquiries and unfinished entries that changed to a small
 * Google Apps Script that belongs to one Google Sheet (two tabs). The script updates a row by its reference, so sending the
 * same row twice never makes a duplicate.
 *
 * Safe by construction:
 *  - It does nothing until the sheet's address and secret are set (Worker secrets SHEETS_WEBHOOK_URL, SHEETS_WEBHOOK_TOKEN).
 *  - The address must be a Google Apps Script address, so a wrong or tampered value cannot send data anywhere else.
 *  - The marker only moves forward after the sheet has said "ok", so a failed push is simply tried again.
 *  - It never throws (a failure must not stop the other timer jobs) and it logs counts and short codes only, never a name or number.
 */

export type SheetKind = 'leads' | 'captures';

export interface PendingRow {
  id: number;
  changedAt: string;
  /** For an unfinished entry: it has since been sent, so its row leaves the "Unfinished entries" tab. */
  sent: boolean;
  row: Record<string, unknown>;
}

export interface SheetsDeps {
  url?: string;
  token?: string;
  pending(kind: SheetKind, limit: number): Promise<PendingRow[]>;
  advance(kind: SheetKind, changedAt: string, id: number, pushed: number): Promise<void>;
  failed(kind: SheetKind, code: string): Promise<void>;
  fetch(url: string, init: RequestInit): Promise<Response>;
  log(event: Record<string, unknown>): void;
}

export const SENT_HEADERS = [
  'Reference', 'Received (Dubai time)', 'Name', 'Phone', 'Email', 'Car', 'Service', 'Message', 'Contact preference',
  'Page', 'Status', 'Verified', 'Source', 'IP address', 'Country',
];
export const UNFINISHED_HEADERS = [
  'Reference', 'Started (Dubai time)', 'Last typed (Dubai time)', 'Name', 'Phone', 'Email', 'Car', 'Service', 'Message',
  'Page', 'Source', 'Times updated', 'IP address', 'Country',
];

const SCRIPT_URL = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{10,200}\/exec$/;
/** A pasted secret often carries a stray space, new line or quote; they are removed before use. */
export const cleanSecret = (v: string | undefined): string | undefined => v?.trim().replace(/^["']+|["']+$/g, '').trim();

export const isSheetsUrl = (u: string | undefined): u is string => !!u && SCRIPT_URL.test(u);

const BATCH = 100;
const MAX_BATCHES = 3;
const PUSH_TIMEOUT_MS = 20_000;

/** "2026-12-16 15:54" in Dubai time. */
export function dubaiTime(iso: unknown): string {
  if (typeof iso !== 'string' || !iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('sv-SE', { timeZone: 'Asia/Dubai' }).slice(0, 16);
}

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const label = (v: unknown): string => {
  const s = text(v);
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
};
const PREF: Record<string, string> = { whatsapp: 'WhatsApp', call: 'Call', email: 'Email' };

export function sentCells(r: Record<string, unknown>): string[] {
  return [
    text(r.reference), dubaiTime(r.received), text(r.name), text(r.phone), text(r.email), text(r.vehicle), text(r.service),
    text(r.message), PREF[text(r.contact_pref)] ?? text(r.contact_pref), text(r.page), label(r.status), label(r.verified),
    text(r.source), text(r.ip), text(r.country),
  ];
}

export function unfinishedCells(r: Record<string, unknown>): string[] {
  return [
    text(r.reference), dubaiTime(r.started), dubaiTime(r.last_typed), text(r.name), text(r.phone), text(r.email),
    text(r.vehicle), text(r.service), text(r.message), text(r.page), text(r.source), text(r.updates), text(r.ip), text(r.country),
  ];
}

async function push(deps: SheetsDeps, url: string, token: string, payload: Record<string, unknown>): Promise<string | null> {
  try {
    const res = await deps.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ token, ...payload }),
      redirect: 'follow',
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
    });
    if (!res.ok) return `http_${res.status}`;
    const reply = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (!reply) return 'bad_reply';
    return reply.ok ? null : /^[a-z_]{1,40}$/.test(reply.error ?? '') ? `sheet_${reply.error}` : 'sheet_refused';
  } catch (e) {
    return e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network';
  }
}

export async function runSheetsSync(deps: SheetsDeps): Promise<{ configured: boolean; pushed: number; failed: boolean }> {
  const url = cleanSecret(deps.url);
  const token = cleanSecret(deps.token);
  if (!url || !token) return { configured: false, pushed: 0, failed: false };
  if (!isSheetsUrl(url)) {
    deps.log({ job: 'sheets_sync', result: 'bad_url' });
    return { configured: false, pushed: 0, failed: true };
  }
  let pushed = 0;
  let failed = false;
  for (const kind of ['leads', 'captures'] as SheetKind[]) {
    for (let i = 0; i < MAX_BATCHES; i++) {
      let rows: PendingRow[];
      try {
        rows = await deps.pending(kind, BATCH);
      } catch {
        deps.log({ job: 'sheets_sync', kind, result: 'read_failed' });
        failed = true;
        break;
      }
      if (rows.length === 0) break;

      const payload =
        kind === 'leads'
          ? { tab: 'sent', headers: SENT_HEADERS, rows: rows.map((r) => sentCells(r.row)), remove: [] as string[] }
          : {
              tab: 'unfinished',
              headers: UNFINISHED_HEADERS,
              rows: rows.filter((r) => !r.sent).map((r) => unfinishedCells(r.row)),
              remove: rows.filter((r) => r.sent).map((r) => text(r.row.reference)),
            };
      const problem = await push(deps, url, token, payload);
      const last = rows[rows.length - 1]!;
      if (problem) {
        failed = true;
        deps.log({ job: 'sheets_sync', kind, result: 'failed', code: problem });
        await deps.failed(kind, problem).catch(() => {});
        break;
      }
      try {
        await deps.advance(kind, last.changedAt, last.id, rows.length);
      } catch {
        deps.log({ job: 'sheets_sync', kind, result: 'marker_failed' });
        failed = true;
        break;
      }
      pushed += rows.length;
      deps.log({ job: 'sheets_sync', kind, result: 'pushed', count: rows.length });
      if (rows.length < BATCH) break;
    }
  }
  return { configured: true, pushed, failed };
}
