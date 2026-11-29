// Fails if a tracked or untracked-but-not-ignored file contains something that looks like a real secret.
// The repo is public, so this runs locally (npm run check:secrets) and in CI.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
  encoding: 'utf8',
  cwd: new URL('..', import.meta.url),
})
  .split('\0')
  .filter(Boolean);

const rules = [
  ['Supabase secret key', /sb_secret_[A-Za-z0-9_-]{16,}/],
  ['Supabase service_role JWT', /eyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]*"?role"?\s*[:=]\s*"?service_role/],
  ['Postgres URL with password', /postgres(?:ql)?:\/\/[^:\s/@]+:[^@\s]{6,}@/],
  ['Private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Cloudflare API token', /\bcfut_[A-Za-z0-9]{20,}/],
  ['age secret key', /AGE-SECRET-KEY-[A-Z0-9]{20,}/],
];

// Decode JWT payloads so a service_role key is caught even though it is base64.
function jwtRoles(text) {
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

let bad = 0;
for (const f of files) {
  if (f.endsWith('package-lock.json') || f.startsWith('scripts/check-secrets')) continue;
  let text;
  try {
    text = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  } catch {
    continue;
  }
  const hits = [...rules.filter(([, re]) => re.test(text)).map(([n]) => n), ...jwtRoles(text)];
  for (const h of new Set(hits)) {
    console.error(`SECRET? ${h} in ${f}`);
    bad++;
  }
}
if (bad) {
  console.error(`\n${bad} possible secret(s) found. Remove them and rotate the key if it was ever committed.`);
  process.exit(1);
}
console.log(`check-secrets: ${files.length} files clean`);
