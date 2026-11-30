import { describe, expect, it } from 'vitest';
import { findSecrets } from './secret-rules.mjs';

// Fake values built at run time so this file never contains a real-looking secret itself.
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (role) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ role, iss: 'supabase' })}.${'a'.repeat(30)}`;

describe('findSecrets', () => {
  it('flags a Supabase secret key', () => {
    expect(findSecrets('key=' + 'sb_secret_' + 'x'.repeat(24))).toContain('Supabase secret key');
  });
  it('flags a service_role JWT but not an anon one', () => {
    expect(findSecrets(jwt('service_role'))).toContain('Supabase service_role JWT');
    expect(findSecrets(jwt('anon'))).toEqual([]);
  });
  it('flags a database URL with a password but not one without', () => {
    expect(findSecrets('postgresql://postgres:hunter22xx@db.example.com:5432/postgres')).toContain('Postgres URL with password');
    expect(findSecrets('postgresql://db.example.com:5432/postgres')).toEqual([]);
  });
  it('flags a private key block and an age secret key', () => {
    expect(findSecrets('-----BEGIN ' + 'PRIVATE KEY-----')).toContain('Private key block');
    expect(findSecrets('AGE-SECRET-KEY-' + '1'.repeat(30))).toContain('age secret key');
  });
  it('flags a Healthchecks ping address, which is a secret', () => {
    expect(findSecrets('https://hc-ping.com/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')).toContain('Healthchecks.io ping address');
  });
  it('flags a Meta (Conversions API) access token but not a pixel id or a short word', () => {
    expect(findSecrets('token=' + 'EAA' + 'B'.repeat(60))).toContain('Meta access token');
    expect(findSecrets("fbq('init', '1234567890123456')")).toEqual([]);
    expect(findSecrets('EAAB')).toEqual([]);
  });
  it('flags a Turnstile secret key but not a public site key', () => {
    expect(findSecrets('0x4' + 'A'.repeat(32))).toContain('Turnstile secret key');
    expect(findSecrets('0x4AAAAAAAABkMYinukE8nzY')).toEqual([]);
  });
  it('leaves the publishable key and ordinary text alone', () => {
    expect(findSecrets('sb_publishable_' + 'x'.repeat(24) + ' hello world')).toEqual([]);
  });
});
