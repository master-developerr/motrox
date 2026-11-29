import { describe, expect, it } from 'vitest';
import { leadInput, referenceFromKey, toLeadRow } from './lead';

const KEY = '6f1c2f3a-9b1e-4c52-8f0b-2a4d1c6e7f10';
const base = { name: 'John Smith', phone: '+971 50 123 4567', idempotency_key: KEY };

describe('leadInput accepts everything the website form accepts', () => {
  it('accepts the minimum: name, phone and key', () => {
    const r = leadInput.safeParse(base);
    expect(r.success).toBe(true);
  });

  it('rejects an empty name and a phone with fewer than 7 digits', () => {
    expect(leadInput.safeParse({ ...base, name: '  ' }).success).toBe(false);
    expect(leadInput.safeParse({ ...base, phone: '12-34' }).success).toBe(false);
  });

  it('keeps an odd-looking email as typed and treats empty optional fields as absent', () => {
    const r = leadInput.parse({ ...base, email: 'not-an-email', car: '', message: '   ' });
    expect(r.email).toBe('not-an-email');
    expect(r.car).toBeUndefined();
    expect(r.message).toBeUndefined();
  });

  it('truncates over-long text instead of rejecting it', () => {
    const r = leadInput.parse({ ...base, name: 'x'.repeat(500), message: 'm'.repeat(9000) });
    expect(r.name).toHaveLength(150);
    expect(r.message).toHaveLength(4000);
  });

  it('falls back on a bad contact_pref, form_variant and attribution', () => {
    const r = leadInput.parse({ ...base, contact_pref: 'Pigeon', form_variant: 'x', attribution: 'oops' });
    expect(r.contact_pref).toBe('WhatsApp');
    expect(r.form_variant).toBeUndefined();
    expect(r.attribution).toEqual({});
  });

  it('requires a UUID idempotency key', () => {
    expect(leadInput.safeParse({ ...base, idempotency_key: 'abc' }).success).toBe(false);
  });
});

describe('very long phone numbers are shortened without losing the number', () => {
  it('keeps the first 40 characters when the digits are inside them', () => {
    const r = leadInput.parse({ ...base, phone: '+971 50 123 4567 ' + 'x'.repeat(60) });
    expect(r.phone).toHaveLength(40);
    expect(r.phone.startsWith('+971 50 123 4567')).toBe(true);
  });
  it('keeps the digits when they come after the first 40 characters', () => {
    const r = leadInput.parse({ ...base, phone: 'call me on my other line: '.repeat(3) + '+971501234567' });
    expect(r.phone.replace(/\D/g, '').length).toBeGreaterThanOrEqual(7);
    expect(r.phone.length).toBeLessThanOrEqual(40);
    expect(r.phone.startsWith('+')).toBe(false); // the "+" is only kept when the text starts with it
  });
  it('never ends with fewer than 7 digits, even with many "+" signs first', () => {
    const r = leadInput.parse({ ...base, phone: '+'.repeat(60) + '1234567' });
    expect(r.phone.replace(/\D/g, '').length).toBeGreaterThanOrEqual(7);
  });
});

describe('reference and row mapping', () => {
  it('derives MX-XXXXXXXX from the key', () => {
    expect(referenceFromKey(KEY)).toBe('MX-6F1C2F3A');
  });

  it('maps form names to database columns and hashes the key', async () => {
    const input = leadInput.parse({
      ...base,
      car: 'BMW X5 2019',
      service: 'Brake service',
      contact_pref: 'Call',
      page: 'services/brake-service.html',
      attribution: { utm_source: 'google', gclid: 'abc' },
    });
    const row = await toLeadRow(input, 'verified');
    expect(row).toMatchObject({
      client_reference: 'MX-6F1C2F3A',
      vehicle: 'BMW X5 2019',
      service_requested: 'Brake service',
      contact_pref: 'call',
      source_page: 'services/brake-service.html',
      utm_source: 'google',
      gclid: 'abc',
      verification: 'verified',
    });
    expect(row.idempotency_key_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.idempotency_key_hash).not.toContain(KEY);
    expect('email' in row).toBe(false);
  });
});

import { captureInput, captureQualifies, toCaptureRow } from './lead';

describe('live capture', () => {
  const key = '6f1c2f3a-9b1e-4c52-8f0b-2a4d1c6e7f10';
  it('accepts an entry with only a phone, only an email, or neither', () => {
    expect(captureInput.safeParse({ idempotency_key: key, phone: '+971 50 123 4567' }).success).toBe(true);
    expect(captureInput.safeParse({ idempotency_key: key, email: 'a@b.co' }).success).toBe(true);
    expect(captureInput.safeParse({ idempotency_key: key }).success).toBe(true);
    expect(captureInput.safeParse({ phone: '+971501234567' }).success).toBe(false); // key is required
  });
  it('keeps an entry only when there is a reachable phone or email', () => {
    expect(captureQualifies({ phone: '+971 50 123 4567' })).toBe(true);
    expect(captureQualifies({ phone: '12345' })).toBe(false);
    expect(captureQualifies({ email: 'a@b.co' })).toBe(true);
    expect(captureQualifies({ email: 'not-an-email' })).toBe(false);
    expect(captureQualifies({})).toBe(false);
  });
  it('maps to the database shape with the same key hash as the enquiry, and adds the IP', async () => {
    const lead = leadInput.parse({ name: 'A', phone: '+971501234567', idempotency_key: key });
    const asLead = await toLeadRow(lead, 'unverified');
    const cap = await toCaptureRow(captureInput.parse({ idempotency_key: key, phone: '+971 50 123 4567', car: 'BMW' }), {
      status: 'unfinished',
      ip: '203.0.113.7',
      country: 'AE',
    });
    expect(cap.key_hash).toBe(asLead.idempotency_key_hash);
    expect(cap).toMatchObject({ status: 'unfinished', vehicle: 'BMW', ip_address: '203.0.113.7', country: 'AE', client_reference: 'MX-6F1C2F3A' });
    expect('email' in cap).toBe(false);
  });
});
