import { describe, expect, it, vi } from 'vitest';
import { buildPayload, phoneDigits, sendLead, sha256Hex, type MetaDeps, type MetaLeadEvent } from './meta';

const EV: MetaLeadEvent = {
  eventId: 'MX-ABCD1234', eventTime: 1_764_500_000, sourceUrl: 'https://www.motroxauto.ae/contact.html', name: 'Sara Khan', phone: '+971 50 123 4567',
  email: 'Sara@Example.com ', service: 'Brake service', formVariant: 'inline', ip: '203.0.113.9', userAgent: 'Mozilla/5.0 Test', fbp: 'fb.1.1700000000000.1234567890',
  fbc: 'fb.1.1700000000000.AbCdEf1234567890',
};

function setup(over: Partial<MetaDeps> = {}) {
  const calls: { url: string; init: RequestInit; body: any }[] = [];
  const beats: Record<string, unknown>[] = [];
  const logs: Record<string, unknown>[] = [];
  const deps: MetaDeps = {
    token: 'SECRET-TOKEN-XYZ',
    config: async () => ({ pixelId: '1234567890123456' }),
    fetch: vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url, init: init!, body: JSON.parse(String(init!.body)) }); return new Response('{}', { status: 200 }); }),
    heartbeat: async (d) => { beats.push(d); },
    log: (e) => { logs.push(e); },
    now: () => Date.UTC(2026, 11, 1, 12, 0, 0),
    ...over,
  };
  return { deps, calls, beats, logs };
}

describe('hashing and phone numbers', () => {
  it('SHA-256, as Meta expects (known test value)', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('turns UAE and international numbers into digits with the country code', () => {
    expect(phoneDigits('+971 50 123 4567')).toBe('971501234567');
    expect(phoneDigits('00971501234567')).toBe('971501234567');
    expect(phoneDigits('0501234567')).toBe('971501234567');
    expect(phoneDigits('+44 7700 900123')).toBe('447700900123');
    expect(phoneDigits('123')).toBe('');
    expect(phoneDigits(undefined)).toBe('');
  });
});

describe('the Lead event', () => {
  it('has the same name and event id the browser pixel uses, so Meta counts the pair once', async () => {
    const p = (await buildPayload(EV, { pixelId: '1234567890123456' })) as any;
    expect(p.data).toHaveLength(1);
    expect(p.data[0]).toMatchObject({ event_name: 'Lead', event_id: 'MX-ABCD1234', event_time: 1_764_500_000, action_source: 'website', event_source_url: 'https://www.motroxauto.ae/contact.html' });
  });
  it('hashes the customer: lowercase email, digits-only phone, lowercase first and last name, country and an id', async () => {
    const u = ((await buildPayload(EV, { pixelId: '1' })) as any).data[0].user_data;
    expect(u.em).toEqual([await sha256Hex('sara@example.com')]);
    expect(u.ph).toEqual([await sha256Hex('971501234567')]);
    expect(u.fn).toEqual([await sha256Hex('sara')]);
    expect(u.ln).toEqual([await sha256Hex('khan')]);
    expect(u.country).toEqual([await sha256Hex('ae')]);
    expect(u.external_id).toEqual([await sha256Hex('MX-ABCD1234')]);
  });
  it('sends the browser details Meta needs as they are, and nothing personal in the clear', async () => {
    const p = await buildPayload(EV, { pixelId: '1' });
    const u = (p as any).data[0].user_data;
    expect(u).toMatchObject({ client_ip_address: '203.0.113.9', client_user_agent: 'Mozilla/5.0 Test', fbp: EV.fbp, fbc: EV.fbc });
    const text = JSON.stringify(p);
    for (const bad of ['Sara', 'Khan', 'Example.com', '50 123', '+971']) expect(text, bad).not.toContain(bad);
  });
  it('leaves out what is missing or not real instead of sending junk', async () => {
    const u = ((await buildPayload({ ...EV, email: undefined, phone: '12', name: 'Omar', fbp: undefined, fbc: undefined, ip: undefined, userAgent: undefined }, { pixelId: '1' })) as any).data[0].user_data;
    expect(u.em).toBeUndefined();
    expect(u.ph).toBeUndefined();
    expect(u.ln).toBeUndefined();
    expect(u.fn).toHaveLength(1);
    expect(u.fbp).toBeUndefined();
    expect(u.client_ip_address).toBeUndefined();
    const bad = ((await buildPayload({ ...EV, email: 'not an email' }, { pixelId: '1' })) as any).data[0].user_data;
    expect(bad.em).toBeUndefined();
  });
  it('does not send the offer page placeholder as a name', async () => {
    const u = ((await buildPayload({ ...EV, name: 'Offer page visitor (no name given)' }, { pixelId: '1' })) as any).data[0].user_data;
    expect(u.fn).toBeUndefined();
    expect(u.ln).toBeUndefined();
  });
  it('carries the service and form as custom data, and the test event code only when set', async () => {
    const p = (await buildPayload(EV, { pixelId: '1' })) as any;
    expect(p.data[0].custom_data).toEqual({ content_category: 'enquiry', content_name: 'Brake service', form_variant: 'inline' });
    expect(p.test_event_code).toBeUndefined();
    expect(((await buildPayload(EV, { pixelId: '1', testEventCode: 'TEST123' })) as any).test_event_code).toBe('TEST123');
  });
});

describe('sending', () => {
  it('posts to the pixel\'s events address with the token in the body, and records success for the admin', async () => {
    const { deps, calls, beats } = setup();
    expect(await sendLead(deps, EV)).toBe('sent');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://graph.facebook.com/v21.0/1234567890123456/events');
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.body.access_token).toBe('SECRET-TOKEN-XYZ');
    expect(calls[0]!.body.data[0].event_id).toBe('MX-ABCD1234');
    expect(beats).toEqual([{ ok: true, status: 200, test: false, at: '2026-12-01T12:00:00.000Z' }]);
  });
  it('does nothing and records nothing when Meta is not set up in the admin', async () => {
    const { deps, calls, beats } = setup({ config: async () => null });
    expect(await sendLead(deps, EV)).toBe('not_configured');
    expect(calls).toHaveLength(0);
    expect(beats).toHaveLength(0);
  });
  it('says so (for the admin) when the pixel is on but the access token was never set', async () => {
    const { deps, calls, beats } = setup({ token: undefined });
    expect(await sendLead(deps, EV)).toBe('no_token');
    expect(calls).toHaveLength(0);
    expect(beats[0]).toMatchObject({ ok: false, reason: 'no_token' });
  });
  it('a refusal from Meta is recorded with its numeric code only, and never throws', async () => {
    const { deps, beats, logs } = setup({ fetch: async () => new Response(JSON.stringify({ error: { code: 190, message: 'Invalid OAuth access token SECRET-TOKEN-XYZ' } }), { status: 400 }) });
    expect(await sendLead(deps, EV)).toBe('failed');
    expect(beats[0]).toMatchObject({ ok: false, status: 400, reason: 'http_400', code: 190 });
    expect(JSON.stringify([beats, logs])).not.toContain('SECRET-TOKEN');
  });
  it('a network failure or a hang is recorded and never throws', async () => {
    const net = setup({ fetch: async () => { throw new Error('offline'); } });
    expect(await sendLead(net.deps, EV)).toBe('failed');
    expect(net.beats[0]).toMatchObject({ ok: false, reason: 'network' });
    const slow = setup({ timeoutMs: 20, fetch: (_u, init) => new Promise((_r, rej) => init!.signal!.addEventListener('abort', () => rej(new Error('aborted')))) });
    expect(await sendLead(slow.deps, EV)).toBe('failed');
  });
  it('survives a configuration lookup that fails, and a heartbeat that fails', async () => {
    expect(await sendLead(setup({ config: async () => { throw new Error('db'); } }).deps, EV)).toBe('not_configured');
    expect(await sendLead(setup({ heartbeat: async () => { throw new Error('db'); } }).deps, EV)).toBe('sent');
  });
  it('logs only outcomes and codes: no name, phone, email, id, token or address', async () => {
    const ok = setup();
    await sendLead(ok.deps, EV);
    const fail = setup({ fetch: async () => new Response('{}', { status: 500 }) });
    await sendLead(fail.deps, EV);
    const text = JSON.stringify([ok.logs, fail.logs, ok.beats, fail.beats]);
    for (const bad of ['Sara', 'Example', '4567', 'MX-ABCD', 'SECRET', 'facebook.com', '203.0.113', '1234567890123456']) expect(text, bad).not.toContain(bad);
  });
  it('marks test sends, so the admin can tell them from real ones', async () => {
    const { deps, beats } = setup({ config: async () => ({ pixelId: '1234567890123456', testEventCode: 'TEST123' }) });
    await sendLead(deps, EV);
    expect(beats[0]).toMatchObject({ ok: true, test: true });
  });
});
