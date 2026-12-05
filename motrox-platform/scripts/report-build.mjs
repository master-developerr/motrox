#!/usr/bin/env node
// Tells the API how a website build ended, so the admin's Content screen can show "Live" or the reason it failed.
//
//   node motrox-platform/scripts/report-build.mjs ready  --result-file build-result.json
//   node motrox-platform/scripts/report-build.mjs failed --result-file build-result.json --message "text"
//
// Needs CONTENT_API_BASE and CONTENT_BUILD_TOKEN. With no release version (a build that did not read a release) it does nothing.
// Reporting is a courtesy: it never makes the workflow fail.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { reportBuild } from './build-site.mjs';

export async function run({ state, resultFile, message, apiBase, token, fetchImpl = fetch, log = console.log }) {
  if (state !== 'ready' && state !== 'failed') throw new Error('The first argument must be ready or failed.');
  let result = null;
  try { result = JSON.parse(fs.readFileSync(resultFile, 'utf8')); } catch { /* no result file: the build stopped before it wrote one */ }
  const version = result?.version;
  if (!Number.isInteger(version) || !apiBase || !token) {
    log('report-build: nothing to report (no release version, or no API address or token)');
    return false;
  }
  await reportBuild(apiBase, token, version, state, state === 'ready' ? result.note ?? null : message ?? null, fetchImpl);
  log(`report-build: release ${version} reported as ${state}`);
  return true;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  await run({
    state: args[0],
    resultFile: opt('--result-file') ?? 'build-result.json',
    message: opt('--message'),
    apiBase: process.env.CONTENT_API_BASE?.replace(/\/+$/, ''),
    token: process.env.CONTENT_BUILD_TOKEN,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(`report-build: ${e.message}`); process.exit(0); });
}
