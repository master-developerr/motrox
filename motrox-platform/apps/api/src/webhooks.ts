/**
 * CRM connectivity: sends queued events to the webhook addresses owners have added.
 *
 * Runs on a timer (see wrangler.toml). It never touches the enquiry path: a slow or dead CRM only delays
 * its own deliveries. Each delivery is signed, so the receiver can prove it came from Motrox.
 *
 *   X-Motrox-Signature: v1=<hex>   where <hex> = HMAC-SHA256(secret, `${timestamp}.${body}`)
 *   X-Motrox-Timestamp: <unix seconds>   (reject anything older than a few minutes, to stop replays)
 *   X-Motrox-Event / X-Motrox-Event-Id / X-Motrox-Delivery
 *
 * Event ids are stable across retries, so a receiver that stores them never records one twice.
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
  /** Records the outcome (the database decides when to retry and when to give up). */
  complete(id: number, ok: boolean, status: number | null, error: string | null): Promise<void>;
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** Current time in milliseconds. */
  now(): number;
  /** Counts and ids only. Never addresses, secrets or customer details. */
  log(event: Record<string, unknown>): void;
  timeoutMs?: number;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function signPayload(secret: string, timestamp: number, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`));
  return hex(sig);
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

async function sendOne(deps: DeliverDeps, d: ClaimedDelivery): Promise<boolean> {
  if (!isSafeWebhookUrl(d.out_url)) {
    await deps.complete(d.out_delivery_id, false, null, 'blocked: address not allowed');
    return false;
  }
  const body = JSON.stringify(d.out_payload);
  const t = Math.floor(deps.now() / 1000);
  let status: number | null = null;
  let error: string | null = null;
  try {
    const signature = await signPayload(d.out_secret, t, body);
    const res = await deps.fetch(d.out_url, {
      method: 'POST',
      redirect: 'manual', // a redirect could point somewhere we never vetted
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Motrox-Webhooks/1',
        'X-Motrox-Event': d.out_event_type,
        'X-Motrox-Event-Id': d.out_event_uuid,
        'X-Motrox-Delivery': String(d.out_delivery_id),
        'X-Motrox-Timestamp': String(t),
        'X-Motrox-Signature': `v1=${signature}`,
      },
      body,
      signal: AbortSignal.timeout(deps.timeoutMs ?? 8000),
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
    const results = await Promise.all(
      batch.slice(i, i + 5).map((d) => sendOne(deps, d).catch(() => false)),
    );
    for (const ok of results) ok ? delivered++ : failed++;
  }
  if (batch.length > 0) deps.log({ job: 'webhooks', claimed: batch.length, delivered, failed });
  return { claimed: batch.length, delivered, failed };
}
