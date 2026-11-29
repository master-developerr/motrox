import { describe, expect, it, vi } from 'vitest';
import { deliverBatch, isSafeWebhookUrl, signPayload, type ClaimedDelivery, type DeliverDeps } from './webhooks';

const delivery = (over: Partial<ClaimedDelivery> = {}): ClaimedDelivery => ({
  out_delivery_id: 1,
  out_attempts: 0,
  out_url: 'https://crm.example.com/hooks/motrox',
  out_secret: 'whsec_testsecret',
  out_event_uuid: '6f1c2f3a-9b1e-4c52-8f0b-2a4d1c6e7f10',
  out_event_type: 'lead.created',
  out_payload: { id: '6f1c2f3a-9b1e-4c52-8f0b-2a4d1c6e7f10', type: 'lead.created', data: { reference: 'MX-6F1C2F3A', name: 'Jo' } },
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
    now: () => 1_800_000_000_000,
    log: (e) => logs.push(e),
    timeoutMs: 50,
    ...over,
  };
  return { deps, completed, logs, fetchMock };
}

describe('signature', () => {
  it('is HMAC-SHA256 of "timestamp.body" with the endpoint secret (fixed vector made with Node\'s crypto)', async () => {
    expect(await signPayload('whsec_x', 1_800_000_000, '{"a":1}')).toBe('f20d18d08da09ed70c7d90a4cc6242e6c8fd59c4145ce0c03a09fb20e01ef470');
  });
  it('changes when the secret, time or body changes', async () => {
    const base = await signPayload('s', 1, 'b');
    expect(await signPayload('s2', 1, 'b')).not.toBe(base);
    expect(await signPayload('s', 2, 'b')).not.toBe(base);
    expect(await signPayload('s', 1, 'b2')).not.toBe(base);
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
  it('sends a signed POST and records success', async () => {
    const { deps, completed, fetchMock } = setup([delivery()], () => new Response('ok', { status: 200 }));
    const r = await deliverBatch(deps);
    expect(r).toEqual({ claimed: 1, delivered: 1, failed: 0 });
    expect(completed).toEqual([{ id: 1, ok: true, status: 200, error: null }]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://crm.example.com/hooks/motrox');
    const h = init.headers as Record<string, string>;
    expect(h['X-Motrox-Event']).toBe('lead.created');
    expect(h['X-Motrox-Event-Id']).toBe('6f1c2f3a-9b1e-4c52-8f0b-2a4d1c6e7f10');
    expect(h['X-Motrox-Delivery']).toBe('1');
    expect(h['X-Motrox-Timestamp']).toBe('1800000000');
    // fixed vector: HMAC-SHA256("whsec_testsecret", "1800000000." + body), made with Node's crypto
    expect(h['X-Motrox-Signature']).toBe('v1=b38d309cc636a1b4fff429305d3a00e32a25dc7642cd4a26b40b964488c28d24');
    expect(init.redirect).toBe('manual');
    expect(JSON.parse(init.body as string).data.reference).toBe('MX-6F1C2F3A');
  });

  it('treats any non-2xx answer as a failure to retry, and records the status', async () => {
    for (const status of [301, 400, 404, 500, 503]) {
      const { deps, completed } = setup([delivery()], () => new Response('no', { status }));
      const r = await deliverBatch(deps);
      expect(r.failed).toBe(1);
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
    expect(text).not.toContain('crm.example.com');
    expect(text).not.toContain('whsec_');
    expect(text).not.toContain('MX-6F1C2F3A');
    expect(text).not.toContain('Jo');
  });

  it('still records an outcome when the sender throws unexpectedly', async () => {
    const { deps, completed } = setup([delivery()], () => new Response('ok'), {
      fetch: async () => { throw new Error('boom'); },
    });
    await deliverBatch(deps);
    expect(completed).toHaveLength(1);
    expect(completed[0]!.ok).toBe(false);
  });
});
