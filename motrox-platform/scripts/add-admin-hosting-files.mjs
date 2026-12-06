#!/usr/bin/env node
// Adds the server rules (.htaccess) and the deploy fingerprint (.deploy-manifest.json) to the BUILT admin app, so it can be
// uploaded to Hostinger with the same upload script as the website (scripts/deploy-hostinger.mjs).
//
//   node motrox-platform/scripts/add-admin-hosting-files.mjs --dir motrox-platform/apps/admin/dist
//
// The rules come from motrox-platform/hosting/admin.htaccess. Run it after `npm run build -w @motrox/admin`.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ADMIN_HTACCESS_SOURCE, MANIFEST_NAME, addHostingFiles } from './site-build/hostinger.mjs';

export function run(dir) {
  if (!fs.existsSync(path.join(dir, 'index.html'))) throw new Error(`${dir}/index.html not found: build the admin first (npm run build -w @motrox/admin).`);
  return addHostingFiles(dir, new Date(), ADMIN_HTACCESS_SOURCE);
}

function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--dir');
  const dir = path.resolve(i >= 0 ? args[i + 1] : 'motrox-platform/apps/admin/dist');
  try {
    const m = run(dir);
    console.log(`admin hosting files added to ${dir}: .htaccess and ${MANIFEST_NAME} (${Object.keys(m.files).length} files, id ${m.id})`);
  } catch (e) {
    console.error(`ADMIN HOSTING FILES FAILED: ${e.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
