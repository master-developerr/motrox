import { describe, expect, it, vi } from 'vitest';
import { createApp, type Deps, type LogEvent } from './app';
import { safeEqual } from './content';

const TOKEN = 'build-token-0123456789abcdef';
const SNAPSHOT = { schema: 1, settings: { phone_display: '+971 4 491 8009' } };

function setup(over: Partial<Deps> = {}) {
  const logs: LogEvent[] = [];
  const reportBuild = vi.fn(async () => {});
  const deps: Deps = {
    allowedOrigins: ['https://www.motroxauto.ae'],
    createLead: async () => ({ reference: 'MX-00000000', inserted: true }),
    verifyTurnstile: async () => 'pass',
    rateLimit: async () => true,
    captureRateLimit: async () => true,
    recordCapture: async () => ({ inserted: true, limited: false }),
    recordTap: async () => true,
    checkDb: async () => true,
    getLatestRelease: async () => ({ version: 4, snapshot: SNAPSHOT, created_at: '2026-11-30T08:00:00Z' }),
    reportBuild,
    buildToken: TOKEN,
    log: (e) => logs.push(e),
    dbTimeoutMs: 30,
    ...over,
  };
  return { app: createApp(deps), reportBuild, logs };
}

const report = (app: ReturnType<typeof createApp>, body: unknown, headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}` }) =>
  app.request('/api/v1/content/build-report', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...headers },
  });

describe('GET /api/v1/content/release', () => {
  it('gives the website build the newest release, uncached, with no sign-in or origin needed', async () => {
    const { app } = setup();
    const res = await app.request('/api/v1/content/release');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true, version: 4, created_at: '2026-11-30T08:00:00Z', snapshot: SNAPSHOT });
  });

  it('says so when nothing has been published', async () => {
    const { app } = setup({ getLatestRelease: async () => null });
    const res = await app.request('/api/v1/content/release');
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ ok: false, code: 'no_release' });
  });

  it('answers 503 when the database fails or is slow, never a half answer', async () => {
    const down = setup({ getLatestRelease: async () => { throw new Error('boom'); } });
    expect((await down.app.request('/api/v1/content/release')).status).toBe(503);
    const slow = setup({ getLatestRelease: () => new Promise(() => {}) });
    const res = await slow.app.request('/api/v1/content/release');
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'db_timeout' });
  });

  it('is read only', async () => {
    const { app } = setup();
    expect((await app.request('/api/v1/content/release', { method: 'POST' })).status).toBe(404);
  });
});

describe('POST /api/v1/content/build-report', () => {
  it('records a finished build', async () => {
    const { app, reportBuild } = setup();
    const res = await report(app, { version: 4, state: 'ready' });
    expect(res.status).toBe(200);
    expect(reportBuild).toHaveBeenCalledWith(4, 'ready', undefined);
  });

  it('records a failed build with its reason', async () => {
    const { app, reportBuild } = setup();
    expect((await report(app, { version: 4, state: 'failed', message: 'The SEO check stopped the build' })).status).toBe(200);
    expect(reportBuild).toHaveBeenCalledWith(4, 'failed', 'The SEO check stopped the build');
  });

  it('is off until a build token is set', async () => {
    const { app, reportBuild } = setup({ buildToken: undefined });
    const res = await report(app, { version: 4, state: 'ready' });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'not_configured' });
    expect(reportBuild).not.toHaveBeenCalled();
  });

  it('refuses a missing, wrong or malformed token', async () => {
    const { app, reportBuild } = setup();
    for (const headers of [{} as Record<string, string>, { Authorization: 'Bearer wrong' }, { Authorization: TOKEN }, { Authorization: `Basic ${TOKEN}` }, { Authorization: `Bearer ${TOKEN}x` }, { Authorization: 'Bearer ' }]) {
      const res = await report(app, { version: 4, state: 'ready' }, headers);
      expect(res.status, JSON.stringify(headers)).toBe(401);
    }
    expect(reportBuild).not.toHaveBeenCalled();
  });

  it('is rate limited per caller, before the token is even checked', async () => {
    const rateLimit = vi.fn(async () => false);
    const { app, reportBuild } = setup({ rateLimit });
    const res = await report(app, { version: 4, state: 'ready' }, { Authorization: 'Bearer wrong', 'CF-Connecting-IP': '203.0.113.9' });
    expect(res.status).toBe(429);
    expect(rateLimit).toHaveBeenCalledWith('build:203.0.113.9');
    expect(reportBuild).not.toHaveBeenCalled();
  });

  it('refuses anything that is not a version number and ready or failed', async () => {
    const { app, reportBuild } = setup();
    for (const bad of [{}, { version: 0, state: 'ready' }, { version: '4', state: 'ready' }, { version: 1.5, state: 'ready' }, { version: 4, state: 'pending' },
      { version: 4, state: 'ready', message: 'x'.repeat(301) }, { version: 4, state: 'ready', message: 5 }, [], null]) {
      const res = await report(app, bad as never);
      expect(res.status, JSON.stringify(bad)).toBe(422);
    }
    expect((await report(app, '{not json')).status).toBe(400);
    expect((await report(app, 'x'.repeat(3000))).status).toBe(413);
    expect(reportBuild).not.toHaveBeenCalled();
  });

  it('answers 503 when the database cannot take the report', async () => {
    const { app } = setup({ reportBuild: async () => { throw new Error('boom'); } });
    expect((await report(app, { version: 4, state: 'ready' })).status).toBe(503);
  });

  it('never writes the token to the log', async () => {
    const { app, logs } = setup();
    await report(app, { version: 4, state: 'ready' });
    await report(app, { version: 4, state: 'ready' }, { Authorization: 'Bearer wrong' });
    expect(JSON.stringify(logs)).not.toContain(TOKEN);
    expect(logs.map((l) => l.outcome)).toEqual(['build_ready', 'unauthorized']);
  });
});

describe('safeEqual', () => {
  it('matches only identical text', async () => {
    expect(await safeEqual('abc', 'abc')).toBe(true);
    expect(await safeEqual('abc', 'abd')).toBe(false);
    expect(await safeEqual('abc', 'abcd')).toBe(false);
    expect(await safeEqual('', 'a')).toBe(false);
    expect(await safeEqual('', '')).toBe(true);
  });
});
