// Joins every migration, in order, into one file so a new (test) Supabase project can be set up with one paste into its SQL Editor.
// Usage: node motrox-platform/scripts/join-migrations.mjs [output-file]   (default: all-migrations.sql in the current folder)
// The output is never committed: it only contains the table definitions, but keep it out of the repository anyway.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'migrations');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const out = process.argv[2] ?? 'all-migrations.sql';
const text = files.map((f) => `-- ===== ${f} =====\n${readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n')}`).join('\n\n');
writeFileSync(out, text);
console.log(`${files.length} migrations written to ${out} (${text.length} characters). Paste it into the test project's SQL Editor.`);
