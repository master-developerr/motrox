// Fails if a tracked or untracked-but-not-ignored file contains something that looks like a real secret.
// The repo is public, so this runs locally (npm run check:secrets) and in CI. Rules: secret-rules.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { findSecrets } from './secret-rules.mjs';

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
  encoding: 'utf8',
  cwd: new URL('..', import.meta.url),
})
  .split('\0')
  .filter(Boolean);

let bad = 0;
for (const f of files) {
  // the rules file and its test hold example patterns on purpose
  if (f.endsWith('package-lock.json') || /^scripts\/(check-secrets|secret-rules)/.test(f)) continue;
  let text;
  try {
    text = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  } catch {
    continue;
  }
  for (const h of findSecrets(text)) {
    console.error(`SECRET? ${h} in ${f}`);
    bad++;
  }
}
if (bad) {
  console.error(`\n${bad} possible secret(s) found. Remove them and rotate the key if it was ever committed.`);
  process.exit(1);
}
console.log(`check-secrets: ${files.length} files clean`);
