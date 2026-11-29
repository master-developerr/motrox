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
