import { describe, expect, it, vi } from 'vitest';
import type { LeadRow } from '@motrox/shared';
import { INBOX_PREFIX, inboxKey, runReplay, saveToInbox, type InboxStore } from './inbox';

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const row = (n: number, over: Partial<LeadRow> = {}): LeadRow => ({
  client_reference: `MX-0000000${n}`,
  name: `Customer ${n}`,
  phone: `+97150000000${n}`,
  contact_pref: 'whatsapp',
  verification: 'verified',
  idempotency_key_hash: `hash${n}`,
  ...over,
});

/** An in-memory bucket. */
function bucket() {
  const files = new Map<string, { text: string; uploaded: number }>();
  const store: InboxStore = {
    async put(key, body) { files.set(key, { text: body, uploaded: NOW }); },
    async list(limit) { return [...files].slice(0, limit).map(([key, f]) => ({ key, uploaded: f.uploaded })); },
    async get(key) { return files.get(key)?.text ?? null; },
    async delete(key) { files.delete(key); },
  };
  return { files, store };
}

function setup(over: Partial<Parameters<typeof runReplay>[0]> = {}) {
  const b = bucket();
  const created: LeadRow[] = [];
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('ok'));
  const logs: Record<string, unknown>[] = [];
  const deps: Parameters<typeof runReplay>[0] = {
    store: b.store,
    createLead: async (r: LeadRow) => { created.push(r); return { reference: r.client_reference, inserted: true }; },
    alertUrl: 'https://hc-ping.com/secret-uuid',
    fetch: fetchMock,
    now: () => NOW,
    log: (e: Record<string, unknown>) => { logs.push(e); },
    dbTimeoutMs: 50,
    ...over,
  };
  return { ...b, created, fetchMock, logs, run: () => runReplay(deps), deps };
}

describe('saving to the inbox', () => {
  it('writes one file per enquiry under lead-inbox/, named by its hash, holding the enquiry and when it arrived', async () => {
    const { files, store } = bucket();
    await saveToInbox(store, row(1), NOW);
    expect([...files.keys()]).toEqual([`${INBOX_PREFIX}hash1.json`]);
    const saved = JSON.parse(files.get(`${INBOX_PREFIX}hash1.json`)!.text);
    expect(saved).toMatchObject({ v: 1, received_at: '2026-12-01T12:00:00.000Z', row: { name: 'Customer 1', phone: '+971500000001' } });
  });

  it('saving the same enquiry twice leaves one file', async () => {
    const { files, store } = bucket();
    await saveToInbox(store, row(1), NOW);
    await saveToInbox(store, row(1), NOW + 1000);
    expect(files.size).toBe(1);
  });

  it('a hash can never escape the inbox folder', () => {
    expect(inboxKey({ idempotency_key_hash: '../../media/x' })).toBe(`${INBOX_PREFIX}mediax.json`);
    expect(inboxKey({ idempotency_key_hash: 'a'.repeat(300) }).length).toBeLessThan(160);
  });
});

describe('replaying the inbox', () => {
  it('does nothing and asks nothing of the database when the inbox is empty', async () => {
    const t = setup();
    const createLead = vi.fn(t.deps.createLead);
    const res = await runReplay({ ...t.deps, createLead });
    expect(res).toMatchObject({ replayed: 0, waiting: 0, db: 'not_needed' });
    expect(createLead).not.toHaveBeenCalled();
    expect(t.fetchMock).not.toHaveBeenCalled();
  });

  it('sends each saved enquiry to the database, then removes it', async () => {
    const t = setup();
    await saveToInbox(t.store, row(1), NOW);
    await saveToInbox(t.store, row(2), NOW);
    const res = await t.run();
    expect(res).toMatchObject({ replayed: 2, waiting: 0, stale: 0, db: 'ok' });
    expect(t.created.map((r) => r.client_reference)).toEqual(['MX-00000001', 'MX-00000002']);
    expect(t.files.size).toBe(0);
    expect(t.fetchMock).not.toHaveBeenCalled();
  });

  it('keeps everything when the database is still down, stops at the first failure, and says so', async () => {
    const createLead = vi.fn(async (_r: LeadRow): Promise<{ reference: string; inserted: boolean }> => { throw new Error('down'); });
    const t = setup({ createLead });
    await saveToInbox(t.store, row(1), NOW);
    await saveToInbox(t.store, row(2), NOW);
    const res = await t.run();
    expect(res).toMatchObject({ replayed: 0, waiting: 2, db: 'down' });
    expect(createLead).toHaveBeenCalledTimes(1);
    expect(t.files.size).toBe(2);
  });

  it('treats a database that hangs as down', async () => {
    const t = setup({ createLead: () => new Promise(() => {}) });
    await saveToInbox(t.store, row(1), NOW);
    expect((await t.run()).db).toBe('down');
    expect(t.files.size).toBe(1);
  });

  it('a repeat of an enquiry the database already has is still removed from the inbox', async () => {
    const t = setup({ createLead: async (r: LeadRow) => ({ reference: r.client_reference, inserted: false }) });
    await saveToInbox(t.store, row(1), NOW);
    expect((await t.run()).replayed).toBe(1);
    expect(t.files.size).toBe(0);
  });

  it('keeps the file when the database accepted it but the file could not be deleted, and does not count it', async () => {
    const t = setup();
    await saveToInbox(t.store, row(1), NOW);
    t.deps.store = { ...t.store, delete: async () => { throw new Error('r2'); } };
    const res = await runReplay(t.deps);
    expect(res).toMatchObject({ replayed: 0, waiting: 1 });
    expect(t.created).toHaveLength(1);
  });

  it('never deletes a file it cannot read, and counts it', async () => {
    const t = setup();
    t.files.set(`${INBOX_PREFIX}broken.json`, { text: '{not json', uploaded: NOW });
    t.files.set(`${INBOX_PREFIX}empty.json`, { text: '{"v":1,"row":{"name":"x"}}', uploaded: NOW });
    await saveToInbox(t.store, row(1), NOW);
    const res = await t.run();
    expect(res).toMatchObject({ replayed: 1, unreadable: 2, waiting: 2 });
    expect(t.files.size).toBe(2);
    expect(t.created).toHaveLength(1);
  });

  it('sends only a limited batch each time', async () => {
    const t = setup({ batch: 2 });
    for (let i = 1; i <= 5; i++) await saveToInbox(t.store, row(i), NOW);
    expect((await t.run()).replayed).toBe(2);
    expect(t.files.size).toBe(3);
  });

  it('survives a bucket that cannot be listed', async () => {
    const t = setup();
    t.deps.store = { ...t.store, list: async () => { throw new Error('r2'); } };
    expect(await runReplay(t.deps)).toMatchObject({ replayed: 0, db: 'not_needed' });
  });
});

describe('the one-hour alert', () => {
  const OLD = NOW - 61 * 60 * 1000;
  const down = async (_r: LeadRow): Promise<{ reference: string; inserted: boolean }> => { throw new Error('down'); };

  it('raises the failure alert when an enquiry has waited more than an hour', async () => {
    const t = setup({ createLead: down });
    await saveToInbox(t.store, row(1), NOW);
    t.files.get(`${INBOX_PREFIX}hash1.json`)!.uploaded = OLD;
    const res = await t.run();
    expect(res.stale).toBe(1);
    expect(t.fetchMock).toHaveBeenCalledWith('https://hc-ping.com/secret-uuid/fail', expect.anything());
  });

  it('is quiet while everything waiting is under an hour old', async () => {
    const t = setup({ createLead: down });
    await saveToInbox(t.store, row(1), NOW);
    expect((await t.run()).stale).toBe(0);
    expect(t.fetchMock).not.toHaveBeenCalled();
  });

  it('counts an unreadable file that has been stuck an hour', async () => {
    const t = setup();
    t.files.set(`${INBOX_PREFIX}broken.json`, { text: 'x', uploaded: OLD });
    expect((await t.run()).stale).toBe(1);
    expect(t.fetchMock).toHaveBeenCalledOnce();
  });

  it('is quiet when the old enquiry was delivered this run', async () => {
    const t = setup();
    await saveToInbox(t.store, row(1), NOW);
    t.files.get(`${INBOX_PREFIX}hash1.json`)!.uploaded = OLD;
    const res = await t.run();
    expect(res).toMatchObject({ replayed: 1, stale: 0 });
    expect(t.fetchMock).not.toHaveBeenCalled();
  });

  it('works without an alert address, and a failing alert does not break the run', async () => {
    const quiet = setup({ alertUrl: undefined, createLead: down });
    await saveToInbox(quiet.store, row(1), NOW);
    quiet.files.get(`${INBOX_PREFIX}hash1.json`)!.uploaded = OLD;
    expect((await quiet.run()).stale).toBe(1);
    expect(quiet.fetchMock).not.toHaveBeenCalled();

    const broken = setup({ fetch: async () => { throw new Error('net'); }, createLead: down });
    await saveToInbox(broken.store, row(1), NOW);
    broken.files.get(`${INBOX_PREFIX}hash1.json`)!.uploaded = OLD;
    expect((await broken.run()).stale).toBe(1);
  });

  it('logs counts only: no names, phones, file names or the alert address', async () => {
    const t = setup({ createLead: down });
    await saveToInbox(t.store, row(1), NOW);
    t.files.get(`${INBOX_PREFIX}hash1.json`)!.uploaded = OLD;
    await t.run();
    const text = JSON.stringify(t.logs);
    for (const secret of ['Customer', '+97150', 'hash1', 'secret-uuid', 'hc-ping']) expect(text).not.toContain(secret);
  });
});
