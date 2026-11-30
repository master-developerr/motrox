/**
 * The lead inbox (Phase 14). When the database cannot take an enquiry, the Worker writes it to a PRIVATE R2 bucket
 * and answers 202 instead of failing. Every two minutes a job tries the saved enquiries again and removes each one
 * only after the database has accepted it. create_lead() is safe to repeat (it is keyed on the idempotency hash), so
 * a retry can never create a second enquiry. A file that waits more than an hour pings the failure address.
 *
 * The bucket holds customer names and phone numbers: it is never public and only the Worker can read it.
 */
import type { LeadRow } from '@motrox/shared';
import { withTimeout } from './util';

export const INBOX_PREFIX = 'lead-inbox/';
const STALE_MS = 60 * 60 * 1000;

export interface InboxObject {
  key: string;
  /** When the file was written, in milliseconds. */
  uploaded: number;
}

/** The bucket, as the inbox needs it (tests replace this). */
export interface InboxStore {
  put(key: string, body: string): Promise<void>;
  list(limit: number): Promise<InboxObject[]>;
  get(key: string): Promise<string | null>;
  delete(key: string): Promise<void>;
}

/** One file per enquiry, named by its idempotency hash: saving the same enquiry twice overwrites, never duplicates. */
export function inboxKey(row: Pick<LeadRow, 'idempotency_key_hash'>): string {
  return `${INBOX_PREFIX}${row.idempotency_key_hash.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 128)}.json`;
}

export async function saveToInbox(store: InboxStore, row: LeadRow, now: number): Promise<void> {
  await store.put(inboxKey(row), JSON.stringify({ v: 1, received_at: new Date(now).toISOString(), row }));
}

function isLeadRow(x: unknown): x is LeadRow {
  if (!x || typeof x !== 'object') return false;
  const r = x as Record<string, unknown>;
  return (
    typeof r.client_reference === 'string' &&
    typeof r.name === 'string' &&
    typeof r.phone === 'string' &&
    typeof r.idempotency_key_hash === 'string' &&
    r.idempotency_key_hash.length > 0
  );
}

export interface ReplayDeps {
  store: InboxStore;
  /** Calls create_lead(). Throws when the database cannot take it. */
  createLead(row: LeadRow): Promise<{ reference: string; inserted: boolean }>;
  /** Healthchecks.io address of the keep-alive check. "/fail" is added to raise the alert. */
  alertUrl?: string;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  now: () => number;
  log(event: Record<string, unknown>): void;
  /** At most this many enquiries are tried per run. */
  batch?: number;
  dbTimeoutMs?: number;
}

export interface ReplayResult {
  /** Enquiries the database accepted and that were removed from the inbox. */
  replayed: number;
  /** Files still waiting after this run. */
  waiting: number;
  /** Files that could not be read as an enquiry. They are never deleted. */
  unreadable: number;
  /** Files older than an hour. */
  stale: number;
  db: 'ok' | 'down' | 'not_needed';
}

export async function runReplay(deps: ReplayDeps): Promise<ReplayResult> {
  const batch = deps.batch ?? 25;
  const result: ReplayResult = { replayed: 0, waiting: 0, unreadable: 0, stale: 0, db: 'not_needed' };

  let files: InboxObject[];
  try {
    files = await deps.store.list(batch);
  } catch {
    deps.log({ job: 'inbox', outcome: 'list_failed' });
    return result;
  }
  if (files.length === 0) return result;

  result.db = 'ok';
  const remaining = new Map(files.map((f) => [f.key, f]));
  for (const file of files) {
    let row: LeadRow | null = null;
    try {
      const text = await deps.store.get(file.key);
      if (text === null) {
        remaining.delete(file.key); // another run took it
        continue;
      }
      const parsed = JSON.parse(text) as { row?: unknown };
      row = isLeadRow(parsed.row) ? parsed.row : null;
    } catch {
      row = null;
    }
    if (!row) {
      result.unreadable++;
      deps.log({ job: 'inbox', outcome: 'unreadable_file' });
      continue;
    }
    try {
      await withTimeout(deps.createLead(row), deps.dbTimeoutMs ?? 5000);
    } catch {
      result.db = 'down';
      deps.log({ job: 'inbox', outcome: 'db_down' });
      break; // the database is still unavailable: stop here and try again next time
    }
    try {
      await deps.store.delete(file.key);
      remaining.delete(file.key);
      result.replayed++;
    } catch {
      // saved in the database but the file stayed: harmless, the next run sees it as a repeat and removes it
      deps.log({ job: 'inbox', outcome: 'delete_failed' });
    }
  }

  result.waiting = remaining.size;
  const now = deps.now();
  result.stale = [...remaining.values()].filter((f) => now - f.uploaded > STALE_MS).length;

  if (result.stale > 0 && deps.alertUrl) {
    try {
      await deps.fetch(`${deps.alertUrl.replace(/\/+$/, '')}/fail`, { method: 'GET', signal: AbortSignal.timeout(8000) });
    } catch {
      /* the log line below is the fallback */
    }
  }
  // Counts only: never a name, a phone number, a file name or the alert address.
  deps.log({ job: 'inbox', replayed: result.replayed, waiting: result.waiting, unreadable: result.unreadable, stale: result.stale, db: result.db });
  return result;
}
