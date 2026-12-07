#!/usr/bin/env node
// Builds the public website into _site/ (Phase 13).
//
//   node motrox-platform/scripts/build-site.mjs [--out _site] [--release-file release.json]
//
// 1. copies the public files byte for byte
// 2. reads the latest published release from the API (CONTENT_API_BASE) and applies it
//    (no CONTENT_API_BASE: the site is built exactly as it is in the repository)
// 3. runs the SEO guard; any failure stops the build, so the live site is left untouched
// 4. tells the API whether this release built (needs CONTENT_BUILD_TOKEN), so the admin can show it
//
// Built for Hostinger (--target hostinger) it also writes .htaccess and a manifest of every file into the site, and it does
// not say "ready" itself: the site is only live once the deploy step has uploaded it, so that step reports it
// (scripts/report-build.mjs). --result-file saves the release version for that step. A failed build still reports "failed".
//
// Uses only Node built-ins: the website project has no install step.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { applyRelease } from './site-build/apply.mjs';
import { downloadMedia } from './site-build/media-files.mjs';
import { addHostingFiles } from './site-build/hostinger.mjs';
import { checkSite } from './site-build/seo-guard.mjs';
import { copySite } from './site-build/site-files.mjs';

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchRelease(base, fetchImpl = fetch, { tries = 3, timeoutMs = 15000, wait = delay } = {}) {
  let last = new Error('no attempt');
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetchImpl(`${base}/content/release`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (!body || body.ok !== true || !Number.isInteger(body.version) || !body.snapshot) throw new Error('unexpected answer');
      return body;
    } catch (e) {
      last = e;
      if (attempt < tries) await wait(attempt * 1000);
    }
  }
  throw new Error(`Could not read the latest release from ${base} (${last.message}). The live site was not changed.`);
}

export async function reportBuild(base, token, version, state, message, fetchImpl = fetch) {
  try {
    await fetchImpl(`${base}/content/build-report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ version, state, message: message ? String(message).slice(0, 300) : undefined }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    // reporting is a courtesy: it must never decide whether the site builds
  }
}

export async function runBuild({ root, out, releaseFile, apiBase, token, target = 'plain', fetchImpl = fetch, log = console.log, wait = delay }) {
  if (target !== 'plain' && target !== 'hostinger') throw new Error('The build target must be hostinger (the website, with its server rules) or plain (only the site files, used by tests).');
  if (path.dirname(out) !== root || ['', '.', '..'].includes(path.basename(out))) {
    throw new Error('The output folder must be a new folder directly inside the repository.');
  }
  fs.rmSync(out, { recursive: true, force: true });
  const files = copySite(root, out);
  log(`copied ${files.length} public files`);

  let release = null;
  if (releaseFile) release = JSON.parse(fs.readFileSync(releaseFile, 'utf8'));
  else if (apiBase) release = await fetchRelease(apiBase, fetchImpl, { wait });
  else log('CONTENT_API_BASE is not set: building the site exactly as it is in the repository');

  const canReport = Boolean(release && apiBase && token);
  try {
    const applied = release ? applyRelease(out, release) : { changed: false, counts: {} };
    if (release) await downloadMedia({ dir: out, release, ids: applied.usedMedia ?? new Set(), apiBase, fetchImpl, wait, log });
    if (release) log(`release ${release.version}: ${applied.changed ? 'content applied ' + JSON.stringify(applied.counts) : 'no edits, identical to the repository'}`);
    const { errors, checked } = checkSite(out);
    if (errors.length) {
      const shown = errors.slice(0, 5).join(' | ');
      throw new Error(`The SEO check stopped the build: ${shown}${errors.length > 5 ? ` (and ${errors.length - 5} more)` : ''}`);
    }
    log(`SEO check passed on ${checked} pages`);
    const orphans = applied.orphans ?? [];
    const note = orphans.length
      ? `Built, but ${orphans.length} edit${orphans.length === 1 ? '' : 's'} no longer match a place on the pages and ${orphans.length === 1 ? 'was' : 'were'} not applied.`
      : null;
    if (note) log(note + ' ' + orphans.slice(0, 5).join(', '));
    let manifestId = null;
    if (target === 'hostinger') {
      manifestId = addHostingFiles(out).id;
      log(`hostinger: added .htaccess and the file manifest (${manifestId})`);
    } else if (canReport) {
      await reportBuild(apiBase, token, release.version, 'ready', note, fetchImpl);
    }
    return { ok: true, version: release?.version ?? null, files: files.length, changed: applied.changed, orphans, note, manifestId };
  } catch (e) {
    if (canReport) await reportBuild(apiBase, token, release.version, 'failed', e.message, fetchImpl);
    throw e;
  }
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const out = path.join(root, opt('--out') ?? '_site');
  try {
    const result = await runBuild({
      root,
      out,
      releaseFile: opt('--release-file'),
      apiBase: process.env.CONTENT_API_BASE?.replace(/\/+$/, ''),
      token: process.env.CONTENT_BUILD_TOKEN,
      target: opt('--target') ?? 'hostinger',
    });
    const resultFile = opt('--result-file');
    if (resultFile) fs.writeFileSync(resultFile, JSON.stringify({ version: result.version, note: result.note ?? null, manifestId: result.manifestId }) + '\n');
  } catch (e) {
    console.error(`BUILD FAILED: ${e.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
