// Shared by check-secrets.mjs (source files) and check-bundle.mjs (the built admin app).
// Each rule names something that must never be in a public repo or in browser code.
export const rules = [
  ['Supabase secret key', /sb_secret_[A-Za-z0-9_-]{16,}/],
  ['Supabase service_role JWT', /eyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]*"?role"?\s*[:=]\s*"?service_role/],
  ['Postgres URL with password', /postgres(?:ql)?:\/\/[^:\s/@]+:[^@\s]{6,}@/],
  ['Private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Cloudflare API token', /\bcfut_[A-Za-z0-9]{20,}/],
  ['age secret key', /AGE-SECRET-KEY-[A-Z0-9]{20,}/],
  ['Healthchecks.io ping address', /hc-ping\.com\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/],
  ['Turnstile secret key', /\b0x4[A-Za-z0-9_-]{30,}/],
  ['Meta access token', /\bEAA[A-Za-z0-9]{40,}/],
];

/** Decodes JWT payloads so a service_role key is caught even though it is base64. */
export function jwtRoles(text) {
  const out = [];
  for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g)) {
    try {
      const payload = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
      if (payload.role === 'service_role') out.push('Supabase service_role JWT');
    } catch {
      /* not a JWT */
    }
  }
  return out;
}

/** Names of every rule the text breaks (empty when clean). */
export function findSecrets(text) {
  return [...new Set([...rules.filter(([, re]) => re.test(text)).map(([n]) => n), ...jwtRoles(text)])];
}
