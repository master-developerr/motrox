#!/usr/bin/env node
// Uploads a built website (from build-site.mjs --target hostinger) to Hostinger and checks that it arrived.
//
//   node motrox-platform/scripts/deploy-hostinger.mjs --dir _site [--dry-run]
//
// Settings (environment):
//   HOSTINGER_PROTOCOL     sftp (recommended: the server is checked by its host key) or ftps
//   HOSTINGER_HOST         server name or address from hPanel
//   HOSTINGER_PORT         sftp is 65002 on Hostinger, ftps is 21
//   HOSTINGER_USER         the FTP/SSH user, limited to the website folder
//   LFTP_PASSWORD          its password (a secret; put into a private temporary command file that is deleted straight after, never on the command line or in a log)
//   HOSTINGER_REMOTE_DIR   the website folder on the server, e.g. domains/motroxauto.ae/public_html (production) or the staging folder
//   SITE_URL               the public address of that folder, e.g. https://www.motroxauto.ae
//   HOSTINGER_KNOWN_HOSTS  (sftp) the server's host key line(s), as ssh-keyscan prints them
//   HOSTINGER_KEEP         (optional) comma-separated names allowed to stay in a folder on the first deploy
//
// Safe by design (see site-build/deploy-plan.mjs): only changed files are sent; only files an earlier deploy put there are removed;
// the first deploy into a folder that holds anything else stops without sending a byte; the manifest goes last; afterwards the
// manifest is read back over https and must match. --dry-run shows the plan and changes nothing.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { lftpScript, listScript, parseListing, planDeploy } from './site-build/deploy-plan.mjs';
import { MANIFEST_NAME, parseManifest } from './site-build/hostinger.mjs';

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchRemoteManifest(siteUrl, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`${siteUrl}/${MANIFEST_NAME}?t=${Date.now()}`, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return null;
    return parseManifest(await res.text());
  } catch {
    return null;
  }
}

/** After the upload: the site must now serve this build's manifest. Retries, because a CDN may hold the old one for a moment. */
export async function verifyDeploy({ siteUrl, manifestId, fetchImpl = fetch, tries = 12, wait = delay, log = console.log }) {
  for (let i = 1; i <= tries; i++) {
    const m = await fetchRemoteManifest(siteUrl, fetchImpl);
    if (m?.id === manifestId) {
      try {
        const home = await fetchImpl(`${siteUrl}/?t=${Date.now()}`, { signal: AbortSignal.timeout(20000) });
        if (home.ok && /<title>[^<]+<\/title>/.test(await home.text())) return true;
      } catch { /* fall through and try again */ }
    }
    log(`verify: the site does not show this build yet (try ${i} of ${tries})`);
    if (i < tries) await wait(10000);
  }
  return false;
}

/**
 * Run lftp with a command script. lftp's LFTP_PASSWORD variable is NOT used by `open -u user` in a script (first real run, Dec 6:
 * "GetPass() failed -- assume anonymous login", 530), so the password is put into the `open` line of a private temporary file
 * (mode 0600, own folder) that is deleted straight after lftp exits. It is never in the command line, the logs or the plan, and
 * anything lftp prints is scrubbed of it before it is returned.
 */
export function runLftp(scriptText, { password, spawn = spawnSync } = {}) {
  // A password pasted into a form often carries a trailing line break; that is never part of it. Other control characters
  // would break (or inject into) the command file, so they are refused.
  const pass = String(password ?? '').replace(/[\r\n]+$/, '');
  if (!pass || /[\u0000-\u001f\u007f]/.test(pass)) throw new Error('The FTP password is empty or contains a control character. Set it again in the GitHub environment secret.');
  const quoted = `"${pass.replace(/(["\\])/g, '\\$1')}"`;
  let withPassword = false;
  const text = scriptText.replace(/^open -u "((?:[^"\\]|\\.)*)" /m, (_all, user) => { withPassword = true; return `open -u "${user},${quoted.slice(1, -1)}" `; });
  if (!withPassword) throw new Error('The lftp script has no "open -u" line to put the login on.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-lftp-'));
  const file = path.join(dir, 'commands.lftp');
  fs.writeFileSync(file, text, { mode: 0o600 });
  try {
    const r = spawn('lftp', ['-f', file], { env: { ...process.env }, encoding: 'utf8' });
    if (r.error) throw new Error(`lftp could not be started (${r.error.message}). On the build machine: sudo apt-get install lftp.`);
    const scrub = (s) => String(s ?? '').split(pass).join('***');
    return { status: r.status, stdout: scrub(r.stdout), stderr: scrub(r.stderr) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function deploy({ dir, env = process.env, dryRun = false, fetchImpl = fetch, run = runLftp, wait = delay, log = console.log }) {
  const need = (k) => { const v = env[k]; if (!v) throw new Error(`${k} is not set.`); return v; };
  const siteUrl = need('SITE_URL').replace(/\/+$/, '');
  if (!/^https:\/\/[A-Za-z0-9.-]+$/.test(siteUrl)) throw new Error('SITE_URL must be an https address with no path, e.g. https://www.motroxauto.ae');
  const local = parseManifest(fs.readFileSync(path.join(dir, MANIFEST_NAME), 'utf8'));
  if (!local) throw new Error(`${dir}/${MANIFEST_NAME} is missing or damaged: build with --target hostinger first.`);

  const protocol = need('HOSTINGER_PROTOCOL');
  const knownHostsDir = protocol === 'sftp' ? fs.mkdtempSync(path.join(os.tmpdir(), 'mx-known-')) : null;
  let knownHostsFile;
  if (knownHostsDir) {
    knownHostsFile = path.join(knownHostsDir, 'known_hosts');
    fs.writeFileSync(knownHostsFile, need('HOSTINGER_KNOWN_HOSTS').trim() + '\n', { mode: 0o600 });
  }
  const conn = { protocol, host: need('HOSTINGER_HOST'), port: Number(env.HOSTINGER_PORT || (protocol === 'sftp' ? 65002 : 21)), user: need('HOSTINGER_USER'), remoteDir: need('HOSTINGER_REMOTE_DIR'), knownHostsFile };
  const password = need('LFTP_PASSWORD');
  const keep = (env.HOSTINGER_KEEP ?? '').split(',').map((s) => s.trim()).filter(Boolean);

  try {
    const remote = await fetchRemoteManifest(siteUrl, fetchImpl);
    let remoteNames = [];
    if (remote === null) {
      const listed = run(listScript({ conn }), { password });
      if (listed.status !== 0) throw new Error(`Could not read the server folder (lftp exit ${listed.status}): ${listed.stderr.trim().split('\n').slice(-3).join(' | ')}`);
      remoteNames = parseListing(listed.stdout);
    }
    const plan = planDeploy({ local, remote, remoteNames, keep });
    log(`plan: ${plan.upload.length} to upload, ${plan.remove.length} to remove, ${plan.unchanged} unchanged${plan.first ? ' (first deploy into this folder)' : ''}`);
    if (dryRun) {
      for (const p of plan.upload.slice(0, 40)) log(`  upload ${p}`);
      if (plan.upload.length > 40) log(`  ... and ${plan.upload.length - 40} more`);
      for (const p of plan.remove) log(`  remove ${p}`);
      return { ok: true, dryRun: true, plan };
    }
    const sent = run(lftpScript({ plan, conn, localDir: path.resolve(dir) }), { password });
    if (sent.status !== 0) throw new Error(`The upload stopped (lftp exit ${sent.status}): ${sent.stderr.trim().split('\n').slice(-3).join(' | ')}`);
    if (!(await verifyDeploy({ siteUrl, manifestId: local.id, fetchImpl, wait, log }))) {
      throw new Error('The files were uploaded but the website does not show this build yet. Check the hosting CDN cache (hPanel) and the address in SITE_URL.');
    }
    log(`deployed: ${plan.upload.length} uploaded, ${plan.remove.length} removed, verified at ${siteUrl}`);
    return { ok: true, dryRun: false, plan };
  } finally {
    if (knownHostsDir) fs.rmSync(knownHostsDir, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  try {
    await deploy({ dir: path.resolve(opt('--dir') ?? '_site'), dryRun: args.includes('--dry-run') });
  } catch (e) {
    console.error(`DEPLOY FAILED: ${e.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
