import { describe, expect, it, vi } from 'vitest';
import { runKeepAlive } from './keepalive';

// built at run time so the secret scanner does not mistake this fake address for a real one
const URL_ = 'https://hc-ping' + '.com/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const okFetch = () => vi.fn(async (_url: string, _init?: RequestInit) => new Response('OK', { status: 200 }));

describe('runKeepAlive', () => {
  it('reads the database and pings Healthchecks on success', async () => {
    const fetch = okFetch();
    const log = vi.fn();
    const result = await runKeepAlive({ checkDb: async () => true, pingUrl: URL_, fetch, log });
    expect(result).toBe('ok');
    expect(fetch).toHaveBeenCalledWith(URL_, expect.objectContaining({ method: 'GET' }));
    expect(log).toHaveBeenCalledWith({ job: 'keepalive', db: 'ok', ping: 'sent' });
  });

  it('pings the /fail address when the database read fails', async () => {
    const fetch = okFetch();
    const result = await runKeepAlive({ checkDb: async () => false, pingUrl: URL_ + '/', fetch, log: () => {} });
    expect(result).toBe('db_down');
    expect(fetch.mock.calls[0]![0]).toBe(URL_ + '/fail');
  });

  it('treats a database error as down and does not throw', async () => {
    const fetch = okFetch();
    const result = await runKeepAlive({
      checkDb: async () => { throw new Error('boom'); },
      pingUrl: URL_,
      fetch,
      log: () => {},
    });
    expect(result).toBe('db_down');
    expect(fetch.mock.calls[0]![0]).toBe(URL_ + '/fail');
  });

  it('treats a hung database read as down after the timeout', async () => {
    const fetch = okFetch();
    const result = await runKeepAlive({
      checkDb: () => new Promise<boolean>(() => {}),
      pingUrl: URL_,
      fetch,
      log: () => {},
      timeoutMs: 30,
    });
    expect(result).toBe('db_down');
  });

  it('still reads the database when no ping URL is set', async () => {
    const fetch = okFetch();
    const checkDb = vi.fn(async () => true);
    const log = vi.fn();
    expect(await runKeepAlive({ checkDb, fetch, log })).toBe('ok');
    expect(checkDb).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith({ job: 'keepalive', db: 'ok', ping: 'not_configured' });
  });

  it('survives a failing ping and never logs the secret URL', async () => {
    const log = vi.fn();
    const fetch = vi.fn(async (_url: string): Promise<Response> => { throw new Error('network'); });
    expect(await runKeepAlive({ checkDb: async () => true, pingUrl: URL_, fetch, log })).toBe('ok');
    expect(log).toHaveBeenCalledWith({ job: 'keepalive', db: 'ok', ping: 'failed' });
    expect(JSON.stringify(log.mock.calls)).not.toContain('aaaaaaaa');
  });

  it('reports a non-2xx ping answer as failed', async () => {
    const fetch = vi.fn(async (_url: string) => new Response('no', { status: 404 }));
    const log = vi.fn();
    await runKeepAlive({ checkDb: async () => true, pingUrl: URL_, fetch, log });
    expect(log).toHaveBeenCalledWith({ job: 'keepalive', db: 'ok', ping: 'failed' });
  });
});
