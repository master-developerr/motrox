// Scans the BUILT admin app (what every visitor can download) for secrets and leftovers.
// Run after `npm run build -w @motrox/admin`. Fails the build if anything is found.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findSecrets } from './secret-rules.mjs';

const dist = fileURLToPath(new URL('../apps/admin/dist', import.meta.url));

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

let files;
try {
  files = walk(dist);
} catch {
  console.error(`check-bundle: ${dist} not found. Build the admin app first.`);
  process.exit(1);
}

const TEXT = new Set(['.js', '.mjs', '.css', '.html', '.json', '.txt', '.map', '.svg', '.webmanifest']);
let bad = 0;
const fail = (msg) => {
  console.error(`BUNDLE: ${msg}`);
  bad++;
};

for (const f of files) {
  const rel = relative(dist, f).replaceAll('\\', '/');
  if (extname(f) === '.map') fail(`source map published (${rel}): it exposes the original source code`);
  if (!TEXT.has(extname(f))) continue;
  const text = readFileSync(f, 'utf8');
  for (const h of findSecrets(text)) fail(`${h} in ${rel}`);
  // the only Supabase key allowed in the browser is the publishable (or legacy anon) one
  for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g)) {
    try {
      const role = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')).role;
      if (role && role !== 'anon') fail(`a JWT with role "${role}" in ${rel}`);
    } catch {
      /* not a JWT */
    }
  }
}

if (bad) {
  console.error(`\n${bad} problem(s) in the admin bundle. Do not deploy.`);
  process.exit(1);
}
console.log(`check-bundle: ${files.length} built files clean`);
