import { describe, expect, it, vi } from 'vitest';
import type { CaptureRow, LeadRow, TapRow } from '@motrox/shared';
import { createApp, pageUrl, type Deps, type LogEvent } from './app';
import type { MetaLeadEvent } from './meta';

const ORIGIN = 'https://www.motroxauto.ae';
const KEY = '6f1c2f3a-9b1e-4c52-8f0b-2a4d1c6e7f10';

function setup(over: Partial<Deps> = {}) {
  const logs: LogEvent[] = [];
  const stored = new Map<string, { reference: string }>();
  const createLead = vi.fn(async (row: LeadRow) => {
    const existing = stored.get(row.idempotency_key_hash);
    if (existing) return { reference: existing.reference, inserted: false };
    stored.set(row.idempotency_key_hash, { reference: row.client_reference });
    return { reference: row.client_reference, inserted: true };
  });
  const recordCapture = vi.fn(async (_row: CaptureRow) => ({ inserted: true, limited: false }));
  const recordTap = vi.fn(async (_row: TapRow) => true);
  const deps: Deps = {
    allowedOrigins: [ORIGIN],
    getLatestRelease: async () => null,
    reportBuild: async () => {},
    createLead,
    verifyTurnstile: async () => 'pass',
    rateLimit: async () => true,
    captureRateLimit: async () => true,
    recordCapture,
    recordTap,
    checkDb: async () => true,
    log: (e) => logs.push(e),
    dbTimeoutMs: 50,
    ...over,
  };
  return { app: createApp(deps), createLead, recordCapture, recordTap, logs, stored };
}

const body = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ name: 'John Smith', phone: '+971501234567', idempotency_key: KEY, ...over });

const post = (app: ReturnType<typeof createApp>, b: string, headers: Record<string, string> = {}) =>
  app.request('/api/v1/leads', {
    method: 'POST',
    body: b,
    headers: { Origin: ORIGIN, 'Content-Type': 'text/plain;charset=UTF-8', ...headers },
  });

describe('POST /api/v1/leads', () => {
  it('stores a valid lead and returns the derived reference', async () => {
    const { app, createLead } = setup();
    const res = await post(app, body({ car: 'BMW X5', service: 'Brake service' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, reference: 'MX-6F1C2F3A', stored: 'database' });
    expect(createLead).toHaveBeenCalledOnce();
    expect(createLead.mock.calls[0]![0]).toMatchObject({ vehicle: 'BMW X5', service_requested: 'Brake service' });
  });

  it('accepts the minimum the browser accepts (name + phone only)', async () => {
    const { app } = setup();
    expect((await post(app, body())).status).toBe(201);
  });

  it('a retry with the same key creates one row and answers 200', async () => {
    const { app, stored } = setup();
    await post(app, body());
    const again = await post(app, body());
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ duplicate_request: true, reference: 'MX-6F1C2F3A' });
    expect(stored.size).toBe(1);
  });

  it('rejects a missing name or short phone with field names only', async () => {
    const { app } = setup();
    const r1 = await post(app, body({ name: '' }));
    expect(r1.status).toBe(422);
    expect(await r1.json()).toEqual({ ok: false, code: 'validation_failed', fields: ['name'] });
    const r2 = await post(app, body({ phone: '12' }));
    expect(((await r2.json()) as { fields: string[] }).fields).toEqual(['phone']);
  });

  it('never rejects an odd email or over-long text', async () => {
    const { app, createLead } = setup();
    const res = await post(app, body({ email: 'not-an-email', message: 'x'.repeat(9000) }));
    expect(res.status).toBe(201);
    expect(createLead.mock.calls[0]![0].message).toHaveLength(4000);
  });

  it('rejects an invalid JSON body', async () => {
    const { app } = setup();
    expect((await post(app, '{nope')).status).toBe(400);
  });

  it('rejects unknown and missing origins', async () => {
    const { app, createLead } = setup();
    expect((await post(app, body(), { Origin: 'https://evil.example' })).status).toBe(403);
    const noOrigin = await app.request('/api/v1/leads', { method: 'POST', body: body() });
    expect(noOrigin.status).toBe(403);
    expect(createLead).not.toHaveBeenCalled();
  });

  it('rejects oversized bodies', async () => {
    const { app } = setup();
    expect((await post(app, body({ message: 'x'.repeat(20000) }))).status).toBe(413);
  });

  it('returns 429 when rate limited', async () => {
    const { app, createLead } = setup({ rateLimit: async () => false });
    expect((await post(app, body())).status).toBe(429);
    expect(createLead).not.toHaveBeenCalled();
  });

  it('honeypot: looks like success but stores nothing', async () => {
    const { app, createLead } = setup();
    const res = await post(app, body({ 'bot-field': 'I am a bot' }));
    expect(res.status).toBe(201);
    expect(createLead).not.toHaveBeenCalled();
  });

  it('turnstile failure or absence still stores the lead, marked unverified', async () => {
    for (const verify of [async () => 'fail' as const, async () => 'missing' as const]) {
      const { app, createLead } = setup({ verifyTurnstile: verify });
      expect((await post(app, body())).status).toBe(201);
      expect(createLead.mock.calls[0]![0].verification).toBe('unverified');
    }
    const ok = setup();
    await post(ok.app, body({ turnstile_token: 't' }));
    expect(ok.createLead.mock.calls[0]![0].verification).toBe('verified');
  });

  it('a throwing turnstile check never blocks the lead', async () => {
    const { app } = setup({ verifyTurnstile: async () => { throw new Error('network'); } });
    expect((await post(app, body())).status).toBe(201);
  });

  it('database error returns 503 and never claims success', async () => {
    const { app } = setup({ createLead: async () => { throw new Error('boom: secret details'); } });
    const res = await post(app, body());
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).not.toContain('boom');
    expect(JSON.parse(text)).toMatchObject({ ok: false, code: 'db_error' });
  });

  it('database timeout returns 503 quickly', async () => {
    const { app } = setup({ createLead: () => new Promise(() => {}) });
    const t = Date.now();
    const res = await post(app, body());
    expect(res.status).toBe(503);
    expect(((await res.json()) as { code: string }).code).toBe('db_timeout');
    expect(Date.now() - t).toBeLessThan(1000);
  });

  it('a retry after a database error stores exactly one lead', async () => {
    let down = true;
    const { app, stored } = setup({
      createLead: async (row) => {
        if (down) throw new Error('db down');
        stored.set(row.idempotency_key_hash, { reference: row.client_reference });
        return { reference: row.client_reference, inserted: true };
      },
    });
    expect((await post(app, body())).status).toBe(503);
    expect(stored.size).toBe(0);
    down = false;
    const retry = await post(app, body());
    expect(retry.status).toBe(201);
    expect(await retry.json()).toMatchObject({ ok: true, reference: 'MX-6F1C2F3A' });
    expect(stored.size).toBe(1);
  });

  it('a retry after a timeout whose write did commit returns the same reference, no second row', async () => {
    const stored = new Map<string, string>();
    let slow = true;
    const { app } = setup({
      createLead: async (row) => {
        if (slow) {
          stored.set(row.idempotency_key_hash, row.client_reference);
          return new Promise(() => {});
        }
        const existing = stored.get(row.idempotency_key_hash);
        if (existing) return { reference: existing, inserted: false };
        stored.set(row.idempotency_key_hash, row.client_reference);
        return { reference: row.client_reference, inserted: true };
      },
    });
    expect((await post(app, body())).status).toBe(503);
    slow = false;
    const retry = await post(app, body());
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ ok: true, reference: 'MX-6F1C2F3A', duplicate_request: true });
    expect(stored.size).toBe(1);
  });

  it('failures are logged by outcome code only', async () => {
    const err = setup({ createLead: async () => { throw new Error('boom'); } });
    await post(err.app, body());
    const slow = setup({ createLead: () => new Promise(() => {}) });
    await post(slow.app, body());
    expect(err.logs.at(-1)).toMatchObject({ status: 503, outcome: 'db_error' });
    expect(slow.logs.at(-1)).toMatchObject({ status: 503, outcome: 'db_timeout' });
    expect(JSON.stringify([...err.logs, ...slow.logs])).not.toMatch(/John|971501234567|boom/);
  });

  it('logs request id and outcome only, never personal data', async () => {
    const { app, logs } = setup();
    await post(app, body({ name: 'Secret Person', phone: '+971509999999', email: 'a@b.co', message: 'private' }));
    const line = JSON.stringify(logs);
    for (const s of ['Secret Person', '509999999', 'a@b.co', 'private']) expect(line).not.toContain(s);
    expect(logs[0]).toMatchObject({ route: '/api/v1/leads', status: 201, outcome: 'created' });
    expect(Object.keys(logs[0]!).sort()).toEqual(['ms', 'outcome', 'request_id', 'route', 'status']);
  });
});

describe('health, CORS and routing', () => {
  it('health is ok with a database and 503 without', async () => {
    const up = await setup().app.request('/api/v1/health');
    expect(up.status).toBe(200);
    expect(up.headers.get('Cache-Control')).toBe('no-store');
    expect(await up.json()).toMatchObject({ ok: true, db: 'ok' });
    const down = await setup({ checkDb: async () => false }).app.request('/api/v1/health');
    expect(down.status).toBe(503);
    expect(await down.json()).toMatchObject({ ok: false, db: 'down' });
  });

  it('allows CORS for the exact origin only, never a wildcard', async () => {
    const { app } = setup();
    const ok = await app.request('/api/v1/health', { headers: { Origin: ORIGIN } });
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    const bad = await app.request('/api/v1/health', { headers: { Origin: 'https://evil.example' } });
    expect(bad.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('unknown routes return a JSON 404', async () => {
    const res = await setup().app.request('/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ ok: false, code: 'not_found' });
  });
});

describe('security headers', () => {
  it('sets them on success, errors and unknown routes', async () => {
    const { app } = setup();
    const responses = [
      await app.request('/api/v1/health'),
      await app.request('/nope'),
      await post(app, '{not json'),
      await app.request('/api/v1/leads', { method: 'POST', body: body(), headers: { Origin: 'https://evil.example' } }),
    ];
    for (const res of responses) {
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('X-Frame-Options')).toBe('DENY');
      expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
      expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
      expect(res.headers.get('Strict-Transport-Security')).toContain('max-age=');
    }
  });
});

const CAP = (app: ReturnType<typeof createApp>, b: Record<string, unknown>, headers: Record<string, string> = {}) =>
  app.request('/api/v1/captures', {
    method: 'POST',
    body: JSON.stringify({ idempotency_key: KEY, ...b }),
    headers: { Origin: ORIGIN, 'Content-Type': 'text/plain;charset=UTF-8', ...headers },
  });

describe('POST /api/v1/captures (live capture)', () => {
  it('stores a phone typed so far, with the visitor IP and country', async () => {
    const { app, recordCapture } = setup();
    const res = await CAP(app, { phone: '+971 50 123 4567' }, { 'CF-Connecting-IP': '203.0.113.7', 'CF-IPCountry': 'AE' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, stored: 'capture' });
    expect(recordCapture.mock.calls[0]![0]).toMatchObject({
      status: 'unfinished',
      phone: '+971 50 123 4567',
      ip_address: '203.0.113.7',
      country: 'AE',
      client_reference: 'MX-6F1C2F3A',
    });
    expect('email' in recordCapture.mock.calls[0]![0]).toBe(false);
  });

  it('stores an email alone, and phone plus email together', async () => {
    const { app, recordCapture } = setup();
    expect((await CAP(app, { email: 'a@b.co' })).status).toBe(201);
    expect((await CAP(app, { email: 'a@b.co', phone: '+971501234567' })).status).toBe(201);
    expect(recordCapture).toHaveBeenCalledTimes(2);
  });

  it('answers 200 for an update to an existing entry', async () => {
    const { app } = setup({ recordCapture: async () => ({ inserted: false, limited: false }) });
    expect((await CAP(app, { phone: '+971501234567', name: 'Jo' })).status).toBe(200);
  });

  it('keeps nothing until there is a reachable phone or email', async () => {
    const { app, recordCapture } = setup();
    for (const b of [{}, { name: 'Jo' }, { phone: '12345' }, { email: 'nope' }]) {
      const res = await CAP(app, b);
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ ok: true, stored: 'skipped' });
    }
    expect(recordCapture).not.toHaveBeenCalled();
  });

  it('ignores a filled honeypot', async () => {
    const { app, recordCapture } = setup();
    expect((await CAP(app, { phone: '+971501234567', 'bot-field': 'x' })).status).toBe(202);
    expect(recordCapture).not.toHaveBeenCalled();
  });

  it('refuses another origin, bad JSON, a missing key, and over-limit callers', async () => {
    const { app } = setup();
    expect((await CAP(app, { phone: '+971501234567' }, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await app.request('/api/v1/captures', { method: 'POST', body: '{nope', headers: { Origin: ORIGIN } })).status).toBe(400);
    const noKey = await app.request('/api/v1/captures', { method: 'POST', body: JSON.stringify({ phone: '+971501234567' }), headers: { Origin: ORIGIN } });
    expect(noKey.status).toBe(422);
    expect((await CAP(setup({ captureRateLimit: async () => false }).app, { phone: '+971501234567' })).status).toBe(429);
    expect((await CAP(setup({ recordCapture: async () => ({ inserted: false, limited: true }) }).app, { phone: '+971501234567' })).status).toBe(429);
  });

  it('answers 503 when the database fails, and never leaks details', async () => {
    const { app } = setup({ recordCapture: async () => { throw new Error('secret table detail'); } });
    const res = await CAP(app, { phone: '+971501234567' });
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain('secret');
  });

  it('logs no personal data', async () => {
    const { app, logs } = setup();
    await CAP(app, { phone: '+971501234567', email: 'a@b.co' }, { 'CF-Connecting-IP': '203.0.113.7' });
    expect(Object.keys(logs[0]!).sort()).toEqual(['ms', 'outcome', 'request_id', 'route', 'status']);
    expect(JSON.stringify(logs)).not.toContain('203.0.113.7');
  });
});

describe('a sent enquiry also marks its live-capture entry as submitted', () => {
  it('records the IP with status submitted', async () => {
    const { app, recordCapture } = setup();
    const res = await post(app, body({ email: 'a@b.co' }), { 'CF-Connecting-IP': '198.51.100.9', 'CF-IPCountry': 'AE' });
    expect(res.status).toBe(201);
    expect(recordCapture.mock.calls[0]![0]).toMatchObject({ status: 'submitted', ip_address: '198.51.100.9', name: 'John Smith', email: 'a@b.co' });
  });

  it('never changes the answer when recording fails or is slow', async () => {
    const failing = setup({ recordCapture: async () => { throw new Error('boom'); } });
    expect((await post(failing.app, body())).status).toBe(201);
    const slow = setup({ recordCapture: () => new Promise(() => {}) });
    expect((await post(slow.app, body())).status).toBe(201);
  });
});

describe('when the database cannot take an enquiry (there is no second copy)', () => {
  const down = async (): Promise<{ reference: string; inserted: boolean }> => { throw new Error('boom: secret details'); };

  it('answers 503 honestly, never claims it was saved, and leaks no detail', async () => {
    const { app, logs } = setup({ createLead: down });
    const res = await post(app, body({ car: 'BMW X5' }));
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).not.toContain('secret details');
    expect(JSON.parse(text)).toMatchObject({ ok: false, code: 'db_error' });
    expect(text).not.toMatch(/stored|inbox/i);
    expect(logs.at(-1)).toMatchObject({ status: 503 });
    expect(JSON.stringify(logs)).not.toContain('John');
  });

  it('answers 503 when the database hangs', async () => {
    const { app } = setup({ createLead: () => new Promise(() => {}) });
    const res = await post(app, body());
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, code: 'db_timeout' });
  });

  it('a honeypot is still answered as a success, without needing the database', async () => {
    const { app } = setup({ createLead: down });
    expect((await post(app, body({ 'bot-field': 'x' }))).status).toBe(201);
  });
});

describe('Meta Conversions API from an enquiry', () => {
  const lead = vi.fn(async (_e: MetaLeadEvent) => 'sent');
  const withMeta = (over: Partial<Deps> = {}) => {
    lead.mockClear();
    return setup({ meta: { lead }, ...over });
  };
  const bodyWith = (over: Record<string, unknown> = {}) => body({ email: 'sara@example.com', car: 'BMW X5', service: 'Brake service', page: 'offer/index.html', fbp: 'fb.1.1700000000000.1234567890', fbc: 'fb.1.1700000000000.AbCdEf1234567890', ...over });
  const send = (app: ReturnType<typeof createApp>, b: string) => post(app, b, { 'CF-Connecting-IP': '203.0.113.9', 'User-Agent': 'TestBrowser/1.0' });

  it('a new enquiry sends a Lead whose event id is the enquiry reference, with the browser details and the page it came from', async () => {
    const { app } = withMeta();
    expect((await send(app, bodyWith())).status).toBe(201);
    expect(lead).toHaveBeenCalledOnce();
    expect(lead.mock.calls[0]![0]).toMatchObject({
      eventId: 'MX-6F1C2F3A', name: 'John Smith', phone: '+971501234567', email: 'sara@example.com', service: 'Brake service', ip: '203.0.113.9', userAgent: 'TestBrowser/1.0',
      fbp: 'fb.1.1700000000000.1234567890', fbc: 'fb.1.1700000000000.AbCdEf1234567890', sourceUrl: 'https://www.motroxauto.ae/offer/',
    });
    expect(Math.abs(lead.mock.calls[0]![0].eventTime - Date.now() / 1000)).toBeLessThan(5);
  });

  it('a repeat of the same enquiry never sends again (the database says it already has it)', async () => {
    const { app } = withMeta();
    await send(app, bodyWith());
    const res = await send(app, bodyWith());
    expect(res.status).toBe(200);
    expect(lead).toHaveBeenCalledOnce();
  });

  it('a visitor who said no to advertising measurement is not sent', async () => {
    const { app } = withMeta();
    expect((await send(app, bodyWith({ ads_denied: true }))).status).toBe(201);
    expect(lead).not.toHaveBeenCalled();
  });

  it('malformed browser ids are dropped, and everything else still works', async () => {
    const { app } = withMeta();
    expect((await send(app, bodyWith({ fbp: 'hacked<script>', fbc: 'nope' }))).status).toBe(201);
    expect(lead.mock.calls[0]![0].fbp).toBeUndefined();
    expect(lead.mock.calls[0]![0].fbc).toBeUndefined();
  });

  it('a Meta failure or hang never changes the answer to the browser', async () => {
    const bad = setup({ meta: { lead: async () => { throw new Error('graph down'); } } });
    expect((await send(bad.app, bodyWith())).status).toBe(201);
    const hang = setup({ meta: { lead: () => new Promise(() => {}) } });
    const t = Date.now();
    expect((await send(hang.app, bodyWith())).status).toBe(201);
    expect(Date.now() - t).toBeLessThan(1000);
  });

  it('nothing is sent to Meta when the database is down (503: nothing was saved)', async () => {
    const { app } = withMeta({ createLead: async () => { throw new Error('db'); } });
    expect((await send(app, bodyWith())).status).toBe(503);
    expect(lead).not.toHaveBeenCalled();
  });

  it('a honeypot or an invalid enquiry is never sent', async () => {
    const { app } = withMeta();
    await send(app, bodyWith({ 'bot-field': 'x' }));
    await send(app, JSON.stringify({ name: 'x', idempotency_key: KEY }));
    expect(lead).not.toHaveBeenCalled();
  });

  it('without Meta configured the enquiry works exactly as before', async () => {
    const { app } = setup();
    expect((await send(app, bodyWith())).status).toBe(201);
  });

  it('the log never holds the customer, the browser ids or the page', async () => {
    const { app, logs } = withMeta();
    await send(app, bodyWith());
    const text = JSON.stringify(logs);
    for (const bad of ['John', 'sara@', '501234567', 'fb.1.', 'offer']) expect(text, bad).not.toContain(bad);
  });
});

const TAP = (app: ReturnType<typeof createApp>, b: Record<string, unknown>, headers: Record<string, string> = {}) =>
  app.request('/api/v1/taps', {
    method: 'POST',
    body: JSON.stringify(b),
    headers: { Origin: ORIGIN, 'Content-Type': 'text/plain;charset=UTF-8', ...headers },
  });

describe('POST /api/v1/taps (phone and WhatsApp taps)', () => {
  it('stores a phone tap with the visitor IP, country and device', async () => {
    const { app, recordTap } = setup();
    const res = await TAP(
      app,
      { kind: 'phone', location: 'mobile_bar', page: 'index.html', attribution: { gclid: 'abc', utm_campaign: 'c1' } },
      { 'CF-Connecting-IP': '203.0.113.7', 'CF-IPCountry': 'AE', 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Mobile Safari' },
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, stored: 'tap' });
    expect(recordTap.mock.calls[0]![0]).toMatchObject({
      kind: 'phone', location: 'mobile_bar', page: 'index.html', device: 'mobile', gclid: 'abc', utm_campaign: 'c1',
      ip_address: '203.0.113.7', country: 'AE',
    });
  });

  it('answers 200 when the database says it was a repeat or over the limit', async () => {
    const { app } = setup({ recordTap: async () => false });
    const res = await TAP(app, { kind: 'whatsapp' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, stored: 'ignored' });
  });

  it('refuses a stranger origin, a bad kind and broken JSON, and stores nothing', async () => {
    const { app, recordTap } = setup();
    expect((await TAP(app, { kind: 'phone' }, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await app.request('/api/v1/taps', { method: 'POST', body: JSON.stringify({ kind: 'phone' }) })).status).toBe(403);
    expect((await TAP(app, { kind: 'email' })).status).toBe(422);
    expect((await app.request('/api/v1/taps', { method: 'POST', body: '{nope', headers: { Origin: ORIGIN } })).status).toBe(400);
    expect(recordTap).not.toHaveBeenCalled();
  });

  it('is rate limited, and a database failure is a plain 503 with no details', async () => {
    expect((await TAP(setup({ captureRateLimit: async () => false }).app, { kind: 'phone' })).status).toBe(429);
    const { app } = setup({ recordTap: async () => { throw new Error('secret table detail'); } });
    const res = await TAP(app, { kind: 'phone' });
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain('secret');
  });
});

describe('pageUrl', () => {
  it('turns the form\'s page into the address it was sent from, and falls back to the site root for anything odd', () => {
    const o = 'https://www.motroxauto.ae';
    expect(pageUrl(o, 'index.html')).toBe(`${o}/`);
    expect(pageUrl(o, 'offer/index.html')).toBe(`${o}/offer/`);
    expect(pageUrl(o, 'contact.html')).toBe(`${o}/contact.html`);
    expect(pageUrl(o, 'services/brake-service.html')).toBe(`${o}/services/brake-service.html`);
    expect(pageUrl(o, undefined)).toBe(`${o}/`);
    expect(pageUrl(o, '../../etc/passwd')).toBe(`${o}/`);
    expect(pageUrl(o, 'a b?x=<script>')).toBe(`${o}/`);
  });
});
