import { describe, expect, it, vi } from 'vitest';
import { cleanSecret, SENT_HEADERS, UNFINISHED_HEADERS, dubaiTime, isSheetsUrl, runSheetsSync, sentCells, unfinishedCells, type PendingRow, type SheetKind, type SheetsDeps } from './sheets';

const URL_OK = 'https://script.google.com/macros/s/AKfycbxExampleExampleExample123/exec';
const lead = (id: number, over: Record<string, unknown> = {}): PendingRow => ({
  id,
  changedAt: `2026-12-16T12:00:0${id}.000000+00:00`,
  sent: false,
  row: { reference: `MX-0000000${id}`, received: '2026-12-16T11:54:00+00:00', name: 'Jo Smith', phone: '+971501234567', email: 'jo@example.com', vehicle: 'BMW 320i', service: 'Major service', message: 'Hello', contact_pref: 'whatsapp', page: 'index.html', status: 'new', verified: 'verified', source: 'Google ad', ip: '203.0.113.5', country: 'AE', ...over },
});
const capture = (id: number, sent = false): PendingRow => ({
  id,
  changedAt: `2026-12-16T12:10:0${id}.000000+00:00`,
  sent,
  row: { reference: `MX-1111111${id}`, started: '2026-12-16T12:00:00+00:00', last_typed: '2026-12-16T12:05:00+00:00', name: 'Al', phone: '+971509999999', source: 'Direct', updates: 4, ip: '198.51.100.2', country: 'AE' },
});

function setup(over: Partial<SheetsDeps> = {}, queue: Partial<Record<SheetKind, PendingRow[][]>> = {}) {
  const q: Record<SheetKind, PendingRow[][]> = { leads: [...(queue.leads ?? [])], captures: [...(queue.captures ?? [])] };
  const logs: Record<string, unknown>[] = [];
  const fetchMock = vi.fn(async (_u: string, _i: RequestInit) => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  const advance = vi.fn(async () => {});
  const failed = vi.fn(async () => {});
  const deps: SheetsDeps = {
    url: URL_OK,
    token: 'secret-token',
    pending: async (kind) => q[kind].shift() ?? [],
    advance,
    failed,
    fetch: fetchMock,
    log: (e) => logs.push(e),
    ...over,
  };
  return { deps, fetchMock, advance, failed, logs };
}
const sentBody = (m: ReturnType<typeof vi.fn>, n = 0) => JSON.parse((m.mock.calls[n]![1] as RequestInit).body as string);

describe('sheet sync: a pasted secret with stray characters', () => {
  it('removes spaces, new lines and quotes around the address and the password before using them', async () => {
    expect(cleanSecret(' \r\n"abc"\n')).toBe('abc');
    expect(cleanSecret(undefined)).toBeUndefined();
    const s = setup({ url: URL_OK + '\r\n', token: ' secret-token\n' }, { leads: [[lead(1)]] });
    expect((await runSheetsSync(s.deps)).pushed).toBe(1);
    const [url] = s.fetchMock.mock.calls[0]!;
    expect(url).toBe(URL_OK);
    expect(sentBody(s.fetchMock).token).toBe('secret-token');
  });

  it('still refuses an address that is wrong once cleaned', async () => {
    const s = setup({ url: ' https://evil.example/exec \n' }, { leads: [[lead(1)]] });
    expect((await runSheetsSync(s.deps)).failed).toBe(true);
    expect(s.fetchMock).not.toHaveBeenCalled();
  });
});

describe('sheet sync: when it does nothing', () => {
  it('does nothing and touches nothing until both the address and the secret are set', async () => {
    const s = setup({ url: undefined });
    expect(await runSheetsSync(s.deps)).toEqual({ configured: false, pushed: 0, failed: false });
    const s2 = setup({ token: undefined });
    expect((await runSheetsSync(s2.deps)).configured).toBe(false);
    expect(s.fetchMock).not.toHaveBeenCalled();
    expect(s2.fetchMock).not.toHaveBeenCalled();
  });

  it('refuses an address that is not a Google Apps Script address, and sends nothing', async () => {
    for (const bad of ['https://evil.example/exec', 'http://script.google.com/macros/s/AKfycbxExampleExample1234/exec', 'https://script.google.com.evil.example/macros/s/AKfycbxExampleExample1234/exec', 'https://script.google.com/macros/s/AKfycbx/exec?x=1']) {
      expect(isSheetsUrl(bad)).toBe(false);
      const s = setup({ url: bad }, { leads: [[lead(1)]] });
      const r = await runSheetsSync(s.deps);
      expect(r.failed).toBe(true);
      expect(s.fetchMock).not.toHaveBeenCalled();
    }
    expect(isSheetsUrl(URL_OK)).toBe(true);
  });

  it('does not call the sheet when nothing changed', async () => {
    const s = setup();
    expect(await runSheetsSync(s.deps)).toEqual({ configured: true, pushed: 0, failed: false });
    expect(s.fetchMock).not.toHaveBeenCalled();
    expect(s.advance).not.toHaveBeenCalled();
  });
});

describe('sheet sync: sending', () => {
  it('sends changed enquiries to the "sent" tab with the secret in the body, then moves the marker to the last row', async () => {
    const s = setup({}, { leads: [[lead(1), lead(2)]] });
    expect(await runSheetsSync(s.deps)).toEqual({ configured: true, pushed: 2, failed: false });
    expect(s.fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = s.fetchMock.mock.calls[0]!;
    expect(url).toBe(URL_OK);
    expect((init as RequestInit).method).toBe('POST');
    const body = sentBody(s.fetchMock);
    expect(body.token).toBe('secret-token');
    expect(body.tab).toBe('sent');
    expect(body.headers).toEqual(SENT_HEADERS);
    expect(body.rows).toHaveLength(2);
    expect(body.rows[0]).toHaveLength(SENT_HEADERS.length);
    expect(s.advance).toHaveBeenCalledWith('leads', '2026-12-16T12:00:02.000000+00:00', 2, 2);
  });

  it('puts unfinished entries on their own tab, and removes one that has since been sent', async () => {
    const s = setup({}, { captures: [[capture(1), capture(2, true)]] });
    await runSheetsSync(s.deps);
    const body = sentBody(s.fetchMock);
    expect(body.tab).toBe('unfinished');
    expect(body.headers).toEqual(UNFINISHED_HEADERS);
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0][0]).toBe('MX-11111111');
    expect(body.remove).toEqual(['MX-11111112']);
    expect(s.advance).toHaveBeenCalledWith('captures', '2026-12-16T12:10:02.000000+00:00', 2, 2);
  });

  it('keeps going while a full batch comes back, up to 3 batches per kind', async () => {
    const full = (start: number) => Array.from({ length: 100 }, (_, i) => lead(start + i));
    const s = setup({}, { leads: [full(1), full(101), full(201), full(301)] });
    const r = await runSheetsSync(s.deps);
    expect(r.pushed).toBe(300);
    expect(s.fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('sheet sync: when it goes wrong', () => {
  it('keeps the marker where it was when the sheet answers an error, and records only a short code', async () => {
    const s = setup({ fetch: async () => new Response('nope', { status: 500 }) }, { leads: [[lead(1)]] });
    const r = await runSheetsSync(s.deps);
    expect(r.failed).toBe(true);
    expect(s.advance).not.toHaveBeenCalled();
    expect(s.failed).toHaveBeenCalledWith('leads', 'http_500');
  });

  it('treats a refusal, an unreadable answer, a timeout and a network failure as failures', async () => {
    const cases: [() => Promise<Response>, string][] = [
      [async () => new Response(JSON.stringify({ ok: false, error: 'bad_token' }), { status: 200 }), 'sheet_bad_token'],
      [async () => new Response('<html>', { status: 200 }), 'bad_reply'],
      [async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); }, 'timeout'],
      [async () => { throw new Error('offline'); }, 'network'],
    ];
    for (const [fetch, code] of cases) {
      const s = setup({ fetch }, { leads: [[lead(1)]] });
      await runSheetsSync(s.deps);
      expect(s.failed).toHaveBeenCalledWith('leads', code);
      expect(s.advance).not.toHaveBeenCalled();
    }
  });

  it('never throws, even if reading the database fails, and still tries the other list', async () => {
    const s = setup({ pending: async (kind) => { if (kind === 'leads') throw new Error('db'); return [capture(1)]; } });
    const r = await runSheetsSync(s.deps);
    expect(r.failed).toBe(true);
    expect(sentBody(s.fetchMock).tab).toBe('unfinished');
  });

  it('never writes a name, phone, email, message or IP address to the log', async () => {
    const s = setup({}, { leads: [[lead(1)]], captures: [[capture(1)]] });
    await runSheetsSync(s.deps);
    const logged = JSON.stringify(s.logs);
    for (const secret of ['Jo Smith', '+971501234567', 'jo@example.com', 'Hello', '203.0.113.5', 'secret-token']) expect(logged).not.toContain(secret);
  });
});

describe('what goes in the cells', () => {
  it('shows Dubai time, readable words, and nothing for an empty value', () => {
    expect(dubaiTime('2026-12-16T11:54:00+00:00')).toBe('2026-12-16 15:54');
    expect(dubaiTime(null)).toBe('');
    expect(dubaiTime('nonsense')).toBe('');
    const c = sentCells({ ...lead(1).row, email: null, vehicle: undefined });
    expect(c[1]).toBe('2026-12-16 15:54');
    expect(c[4]).toBe('');
    expect(c[5]).toBe('');
    expect(c[8]).toBe('WhatsApp');
    expect(c[10]).toBe('New');
    expect(c[11]).toBe('Verified');
    expect(c).toHaveLength(SENT_HEADERS.length);
    expect(unfinishedCells(capture(1).row)).toHaveLength(UNFINISHED_HEADERS.length);
  });

  it('never sends the internal staff note', () => {
    expect(JSON.stringify(sentCells({ ...lead(1).row, internal_note: 'private note' }))).not.toContain('private note');
  });
});
