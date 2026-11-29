import { describe, expect, it, vi } from 'vitest';
import { Webhook } from 'standardwebhooks'; // the official reference implementation, used here only to check ours
import { deliverBatch, isSafeWebhookUrl, messageId, signStandard, type ClaimedDelivery, type DeliverDeps } from './webhooks';

// A secret in the standard format: "whsec_" + base64 of the key bytes.
const SECRET = 'whsec_bW90cm94LXRlc3Qta2V5LTAxMjM0NTY3ODlhYmNkZWY=';
const EVENT = '6f1c2f3a-9b1e-4c52-8f0b-2a4d1c6e7f10';

const delivery = (over: Partial<ClaimedDelivery> = {}): ClaimedDelivery => ({
  out_delivery_id: 1,
  out_attempts: 0,
  out_url: 'https://crm.example.com/hooks/motrox',
  out_secret: SECRET,
  out_event_uuid: EVENT,
  out_event_type: 'lead.created',
  out_payload: { id: EVENT, type: 'lead.created', created_at: '2026-11-29T10:00:00.000Z', data: { reference: 'MX-6F1C2F3A', name: 'Jo' } },
  ...over,
});

function setup(items: ClaimedDelivery[], send: (url: string, init: RequestInit) => Promise<Response> | Response, over: Partial<DeliverDeps> = {}) {
  const completed: { id: number; ok: boolean; status: number | null; error: string | null }[] = [];
  const logs: Record<string, unknown>[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => send(url, init));
  const deps: DeliverDeps = {
    claim: async () => items,
    complete: async (id, ok, status, error) => { completed.push({ id, ok, status, error }); },
    fetch: fetchMock,
    now: () => Date.now(), // real time: the official verifier rejects old timestamps
    log: (e) => logs.push(e),
    timeoutMs: 50,
    ...over,
  };
  return { deps, completed, logs, fetchMock };
}

const headersOf = (init: RequestInit) => init.headers as Record<string, string>;

describe('signature (Standard Webhooks v1)', () => {
  it('matches a fixed vector made independently with Node crypto', async () => {
    expect(await signStandard(SECRET, 'msg_abc', 1_800_000_000, '{"a":1}')).toBe('v1,D0ZQ+FWlSWpN4P9T95Mx4WH2u/yMCzNwJN3wPTEBBU4=');
  });
  it('changes when the secret, id, time or body changes', async () => {
    const base = await signStandard(SECRET, 'msg_a', 1, 'b');
    expect(await signStandard('whsec_' + btoa('another-key-another-key-12345678'), 'msg_a', 1, 'b')).not.toBe(base);
    expect(await signStandard(SECRET, 'msg_b', 1, 'b')).not.toBe(base);
    expect(await signStandard(SECRET, 'msg_a', 2, 'b')).not.toBe(base);
    expect(await signStandard(SECRET, 'msg_a', 1, 'b2')).not.toBe(base);
  });
  it('the message id is "msg_" plus the event id, so it is the same on every retry', () => {
    expect(messageId(EVENT)).toBe('msg_6f1c2f3a9b1e4c528f0b2a4d1c6e7f10');
  });
});

describe('what is actually sent', () => {
  it('is accepted by the official Standard Webhooks verifier', async () => {
    const { deps, fetchMock } = setup([delivery()], () => new Response('ok', { status: 200 }));
    await deliverBatch(deps);
    const [, init] = fetchMock.mock.calls[0]!;
    const verified = new Webhook(SECRET).verify(init.body as string, headersOf(init)) as { type: string; timestamp: string; data: { reference: string } };
    expect(verified.type).toBe('lead.created');
    expect(verified.timestamp).toBe('2026-11-29T10:00:00.000Z');
    expect(verified.data.reference).toBe('MX-6F1C2F3A');
  });

  it('uses exactly the three standard headers, a JSON body of type, timestamp and data, and no redirects', async () => {
    const { deps, fetchMock } = setup([delivery()], () => new Response('ok'));
    await deliverBatch(deps);
    const [url, init] = fetchMock.mock.calls[0]!;
    const h = headersOf(init);
    expect(url).toBe('https://crm.example.com/hooks/motrox');
    expect(h['webhook-id']).toBe('msg_6f1c2f3a9b1e4c528f0b2a4d1c6e7f10');
    expect(h['webhook-timestamp']).toMatch(/^\d{10}$/);
    expect(h['webhook-signature']).toMatch(/^v1,[A-Za-z0-9+/]+=*$/);
    expect(h['Content-Type']).toBe('application/json');
    expect(Object.keys(JSON.parse(init.body as string)).sort()).toEqual(['data', 'timestamp', 'type']);
    expect(init.redirect).toBe('manual');
    expect(h['X-Motrox-Signature']).toBeUndefined(); // the old, non-standard header is gone
  });

  it('a tampered body or an old timestamp is rejected by the official verifier', async () => {
    const { deps, fetchMock } = setup([delivery()], () => new Response('ok'));
    await deliverBatch(deps);
    const [, init] = fetchMock.mock.calls[0]!;
    expect(() => new Webhook(SECRET).verify((init.body as string).replace('Jo', 'Al'), headersOf(init))).toThrow();
    const old = { ...headersOf(init), 'webhook-timestamp': String(Math.floor(Date.now() / 1000) - 3600) };
    expect(() => new Webhook(SECRET).verify(init.body as string, old)).toThrow();
  });

  it('still works for secrets made before the standard format (hex text), which the standard libraries decode the same way', async () => {
    const legacy = 'whsec_' + 'ab12'.repeat(16);
    const { deps, fetchMock } = setup([delivery({ out_secret: legacy })], () => new Response('ok'));
    await deliverBatch(deps);
    const [, init] = fetchMock.mock.calls[0]!;
    expect(() => new Webhook(legacy).verify(init.body as string, headersOf(init))).not.toThrow();
  });

  it('a retry carries the same message id', async () => {
    const a = setup([delivery()], () => new Response('ok'));
    const b = setup([delivery({ out_attempts: 3 })], () => new Response('ok'));
    await deliverBatch(a.deps);
    await deliverBatch(b.deps);
    expect(headersOf(a.fetchMock.mock.calls[0]![1])['webhook-id']).toBe(headersOf(b.fetchMock.mock.calls[0]![1])['webhook-id']);
  });

  it('refuses to send with a secret that is not valid base64, and says so without leaking it', async () => {
    const { deps, completed, fetchMock } = setup([delivery({ out_secret: 'whsec_***not base64***' })], () => new Response('ok'));
    await deliverBatch(deps);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(completed[0]).toEqual({ id: 1, ok: false, status: null, error: 'invalid signing secret' });
  });
});

describe('isSafeWebhookUrl', () => {
  it('allows ordinary https addresses', () => {
    expect(isSafeWebhookUrl('https://hooks.zapier.com/hooks/catch/1/abc/')).toBe(true);
    expect(isSafeWebhookUrl('https://crm.example.com:8443/in?x=1')).toBe(true);
  });
  it('refuses http, local names, IP addresses, credentials and junk', () => {
    for (const u of [
      'http://crm.example.com/x', 'https://localhost/x', 'https://crm.local/x', 'https://db.internal/x',
      'https://127.0.0.1/x', 'https://10.0.0.5/x', 'https://[::1]/x', 'https://192.168.1.1:8080/x',
      'https://user:pass@crm.example.com/x', 'ftp://crm.example.com', 'not a url', 'https://intranet/x',
    ]) expect(isSafeWebhookUrl(u), u).toBe(false);
  });
});

describe('deliverBatch', () => {
  it('records success for 2xx', async () => {
    const { deps, completed } = setup([delivery()], () => new Response(null, { status: 204 }));
    expect(await deliverBatch(deps)).toEqual({ claimed: 1, delivered: 1, failed: 0 });
    expect(completed).toEqual([{ id: 1, ok: true, status: 204, error: null }]);
  });

  it('treats every non-2xx answer as a failure and records the status (410 is handled by the database)', async () => {
    for (const status of [301, 400, 404, 410, 429, 500, 503]) {
      const { deps, completed } = setup([delivery()], () => new Response('no', { status }));
      expect((await deliverBatch(deps)).failed).toBe(1);
      expect(completed[0]).toEqual({ id: 1, ok: false, status, error: `HTTP ${status}` });
    }
  });

  it('treats a network error and a timeout as failures without leaking details', async () => {
    const down = setup([delivery()], () => { throw new TypeError('getaddrinfo ENOTFOUND crm.example.com'); });
    await deliverBatch(down.deps);
    expect(down.completed[0]).toEqual({ id: 1, ok: false, status: null, error: 'connection failed' });
    const slow = setup([delivery()], (_u, init) => new Promise((_res, rej) => {
      (init.signal as AbortSignal).addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'TimeoutError' })));
    }));
    await deliverBatch(slow.deps);
    expect(slow.completed[0]).toEqual({ id: 1, ok: false, status: null, error: 'timeout' });
  });

  it('blocks an unsafe address without calling it', async () => {
    const { deps, completed, fetchMock } = setup([delivery({ out_url: 'https://127.0.0.1/x' })], () => new Response('ok'));
    await deliverBatch(deps);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(completed[0]).toMatchObject({ ok: false, error: 'blocked: address not allowed' });
  });

  it('one failing receiver does not stop the others', async () => {
    const items = [delivery({ out_delivery_id: 1, out_url: 'https://bad.example.com/x' }), delivery({ out_delivery_id: 2 }), delivery({ out_delivery_id: 3 })];
    const { deps, completed } = setup(items, (url) => (url.includes('bad') ? new Response('', { status: 500 }) : new Response('ok')));
    expect(await deliverBatch(deps)).toEqual({ claimed: 3, delivered: 2, failed: 1 });
    expect(completed.map((c) => c.id).sort()).toEqual([1, 2, 3]);
  });

  it('handles more than five deliveries in one run', async () => {
    const items = Array.from({ length: 12 }, (_, i) => delivery({ out_delivery_id: i + 1 }));
    const { deps, completed } = setup(items, () => new Response('ok'));
    expect(await deliverBatch(deps)).toMatchObject({ claimed: 12, delivered: 12 });
    expect(completed).toHaveLength(12);
  });

  it('does nothing and does not throw when there is nothing due or the claim fails', async () => {
    expect(await deliverBatch(setup([], () => new Response('ok')).deps)).toEqual({ claimed: 0, delivered: 0, failed: 0 });
    const broken = setup([], () => new Response('ok'), { claim: async () => { throw new Error('db down'); } });
    expect(await deliverBatch(broken.deps)).toEqual({ claimed: 0, delivered: 0, failed: 0 });
    expect(broken.logs[0]).toEqual({ job: 'webhooks', outcome: 'claim_failed' });
  });

  it('never logs addresses, secrets or customer details', async () => {
    const { deps, logs } = setup([delivery()], () => new Response('ok'));
    await deliverBatch(deps);
    const text = JSON.stringify(logs);
    for (const s of ['crm.example.com', 'whsec_', 'MX-6F1C2F3A', 'Jo']) expect(text).not.toContain(s);
  });

  it('still records an outcome when the sender throws unexpectedly', async () => {
    const { deps, completed } = setup([delivery()], () => new Response('ok'), { fetch: async () => { throw new Error('boom'); } });
    await deliverBatch(deps);
    expect(completed).toHaveLength(1);
    expect(completed[0]!.ok).toBe(false);
  });
});
