import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GSI_SCRIPT, makeNonce } from './googleSignIn';

describe('Google sign-in helpers', () => {
  it('gives Google the SHA-256 hash of the value that Supabase gets', async () => {
    const { raw, hashed } = await makeNonce();
    expect(raw).toMatch(/^[0-9a-f]{64}$/);
    expect(hashed).toBe(createHash('sha256').update(raw).digest('hex'));
    expect(hashed).not.toBe(raw);
  });

  it('makes a new one-time value every time', async () => {
    const a = await makeNonce();
    const b = await makeNonce();
    expect(a.raw).not.toBe(b.raw);
  });

  it('loads Google\'s script only from the one address the security policy allows', () => {
    expect(GSI_SCRIPT).toBe('https://accounts.google.com/gsi/client');
  });
});
