/**
 * CRM connectivity: sends queued events to the webhook addresses owners have added.
 *
 * Built on the Standard Webhooks specification v1.0.0 (https://www.standardwebhooks.com), so any
 * compatible library, gateway or automation tool can verify it:
 *
 *   webhook-id         msg_<event id>      same on every retry of one event: use it to ignore duplicates
 *   webhook-timestamp  unix seconds        reject anything older than a few minutes (replay protection)
 *   webhook-signature  v1,<base64>         base64( HMAC-SHA256( key, `${id}.${timestamp}.${body}` ) )
 *                                          key = the secret after "whsec_", base64-decoded
 *   body               {"type":"lead.created","timestamp":"2026-11-29T…Z","data":{…}}
 *
 * It runs on a timer (see wrangler.toml) and never touches the enquiry path: a slow or dead CRM only
 * delays its own deliveries.
 */

export interface ClaimedDelivery {
  out_delivery_id: number;
  out_attempts: number;
  out_url: string;
  out_secret: string;
  out_event_uuid: string;
  out_event_type: string;
  out_payload: unknown;
}

export interface DeliverDeps {
  /** Takes up to `limit` due deliveries and leases them. */
  claim(limit: number): Promise<ClaimedDelivery[]>;
  /** Records the outcome (the database decides when to retry, when to give up and when to switch an address off). */
  complete(id: number, ok: boolean, status: number | null, error: string | null): Promise<void>;
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** Current time in milliseconds. */
  now(): number;
  /** Counts only. Never addresses, secrets or customer details. */
  log(event: Record<string, unknown>): void;
  timeoutMs?: number;
}

const PREFIX = 'whsec_';

function secretKeyBytes(secret: string): Uint8Array<ArrayBuffer> {
  const b64 = secret.startsWith(PREFIX) ? secret.slice(PREFIX.length) : secret;
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toBase64(buf: ArrayBuffer): string {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
}

/** The Standard Webhooks v1 signature: "v1," + base64(HMAC-SHA256(key, "id.timestamp.body")). */
export async function signStandard(secret: string, msgId: string, timestamp: number, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', secretKeyBytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${msgId}.${timestamp}.${body}`));
  return `v1,${toBase64(sig)}`;
}

/** https only, and never a local, private or bare-IP target. The database checks this too; this is the second lock. */
export function isSafeWebhookUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || h === 'localhost' || /\.(local|internal|localhost)$/.test(h)) return false;
  if (h.startsWith('[') || /^[0-9.]+$/.test(h)) return false; // IPv6 or IPv4 literal
  return true;
}

interface StoredPayload {
  type?: string;
  created_at?: string;
  data?: unknown;
}

/** The message id is the event id, so every retry carries the same one. */
export const messageId = (eventUuid: string) => 'msg_' + eventUuid.replace(/-/g, '');

async function sendOne(deps: DeliverDeps, d: ClaimedDelivery): Promise<boolean> {
  if (!isSafeWebhookUrl(d.out_url)) {
    await deps.complete(d.out_delivery_id, false, null, 'blocked: address not allowed');
    return false;
  }
  const stored = (d.out_payload ?? {}) as StoredPayload;
  const body = JSON.stringify({
    type: stored.type ?? d.out_event_type,
    timestamp: stored.created_at ?? new Date(deps.now()).toISOString(),
    data: stored.data ?? {},
  });
  const id = messageId(d.out_event_uuid);
  const t = Math.floor(deps.now() / 1000);

  let signature: string;
  try {
    signature = await signStandard(d.out_secret, id, t, body);
  } catch {
    await deps.complete(d.out_delivery_id, false, null, 'invalid signing secret');
    return false;
  }

  let status: number | null = null;
  let error: string | null = null;
  try {
    const res = await deps.fetch(d.out_url, {
      method: 'POST',
      redirect: 'manual', // the standard treats a redirect as a failure; update the address instead
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Motrox-Webhooks/1',
        'webhook-id': id,
        'webhook-timestamp': String(t),
        'webhook-signature': signature,
        'X-Motrox-Event': d.out_event_type,
        'X-Motrox-Delivery': String(d.out_delivery_id),
      },
      body,
      signal: AbortSignal.timeout(deps.timeoutMs ?? 15000),
    });
    status = res.status;
    if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status}`;
  } catch (e) {
    error = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'connection failed';
  }
  const ok = error === null;
  await deps.complete(d.out_delivery_id, ok, status, error);
  return ok;
}

export async function deliverBatch(deps: DeliverDeps, limit = 20): Promise<{ claimed: number; delivered: number; failed: number }> {
  let batch: ClaimedDelivery[];
  try {
    batch = await deps.claim(limit);
  } catch {
    deps.log({ job: 'webhooks', outcome: 'claim_failed' });
    return { claimed: 0, delivered: 0, failed: 0 };
  }
  let delivered = 0;
  let failed = 0;
  // a few at a time: one slow receiver must not hold up the others
  for (let i = 0; i < batch.length; i += 5) {
    const results = await Promise.all(batch.slice(i, i + 5).map((d) => sendOne(deps, d).catch(() => false)));
    for (const ok of results) ok ? delivered++ : failed++;
  }
  if (batch.length > 0) deps.log({ job: 'webhooks', claimed: batch.length, delivered, failed });
  return { claimed: batch.length, delivered, failed };
}
