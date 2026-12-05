// Decides what to upload to Hostinger, and writes the lftp commands for it. Pure functions: nothing here touches the network.
//
// The rules that keep a deploy safe:
//  * only files whose fingerprint differs from the manifest already on the server are uploaded;
//  * only files that the previous deploy put there (listed in that manifest) are ever removed. Anything else on the server,
//    a file someone added by hand or part of the old website, is left alone;
//  * the very first deploy (no manifest on the server) refuses to run if the folder holds anything but the few files a new
//    Hostinger site starts with, so the old website is never half overwritten. Names in `keep` are allowed to stay;
//  * every path is checked: plain characters only, no "..", nothing absolute.
import path from 'node:path';
import { MANIFEST_NAME } from './hostinger.mjs';

/** Files a brand new Hostinger site folder may hold before the first deploy. */
export const FRESH_SITE_NAMES = ['.well-known', 'cgi-bin', 'default.php', '.ftpquota'];

const SAFE_PATH = /^[A-Za-z0-9._@+%~-]+(\/[A-Za-z0-9._@+%~-]+)*$/;

export function assertSafePath(p) {
  if (typeof p !== 'string' || !SAFE_PATH.test(p) || p.split('/').some((s) => s === '..' || s === '.')) {
    throw new Error(`Refusing a file name that is not plain: ${JSON.stringify(String(p).slice(0, 80))}`);
  }
  return p;
}

const rank = (p) => {
  if (p === MANIFEST_NAME) return 3; // last: the site only claims to be this version once everything else is there
  if (p === '.htaccess') return 2;   // after the pages it redirects to exist
  if (p.endsWith('.html')) return 1;
  return 0;                          // pictures, styles and scripts first
};

/**
 * @param local   the manifest of the site that was just built
 * @param remote  the manifest found on the server, or null when there is none
 * @param remoteNames  top-level names on the server (only needed when `remote` is null)
 * @param keep    extra top-level names allowed to stay on a first deploy
 * @returns { upload: string[], remove: string[], dirs: string[], unchanged: number, first: boolean }
 */
export function planDeploy({ local, remote, remoteNames = [], keep = [] }) {
  const first = remote === null;
  if (first) {
    const allowed = new Set([...FRESH_SITE_NAMES, ...keep]);
    const extra = remoteNames.filter((n) => n && !allowed.has(n));
    if (extra.length) {
      throw new Error(
        `The server folder is not empty (${extra.slice(0, 8).join(', ')}${extra.length > 8 ? ', ...' : ''}) and no earlier deploy left a manifest there, ` +
        'so nothing was uploaded. Back up and empty the folder first, or name what may stay with HOSTINGER_KEEP.',
      );
    }
  }
  const upload = [];
  let unchanged = 0;
  for (const [p, f] of Object.entries(local.files)) {
    assertSafePath(p);
    const was = remote?.files?.[p];
    if (was && was.sha256 === f.sha256 && was.size === f.size) unchanged++;
    else upload.push(p);
  }
  upload.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  upload.push(MANIFEST_NAME);

  const remove = [];
  if (remote) {
    for (const p of Object.keys(remote.files)) {
      if (p === MANIFEST_NAME || p in local.files) continue;
      try { assertSafePath(p); } catch { continue; } // a strange name in an old manifest is left alone, never passed to the server
      remove.push(p);
    }
    remove.sort();
  }
  const dirs = [...new Set(upload.map((p) => path.posix.dirname(p)).filter((d) => d !== '.'))].sort();
  return { upload, remove, dirs, unchanged, first };
}

const q = (s) => `"${String(s).replace(/(["\\])/g, '\\$1')}"`;

/**
 * lftp commands for a plan. The password is never written here: lftp reads it from the LFTP_PASSWORD environment variable.
 * @param conn  { protocol: 'sftp'|'ftps', host, port, user, remoteDir, knownHostsFile? }
 */
export function lftpScript({ plan, conn, localDir }) {
  const lines = ['set cmd:fail-exit yes', 'set net:max-retries 3', 'set net:timeout 30', 'set net:reconnect-interval-base 5', 'set xfer:use-temp-file yes', 'set xfer:temp-file-name ".in.*"'];
  lines.push(...connectLines(conn));
  lines.push(`cd ${q(conn.remoteDir)}`);
  for (const d of plan.dirs) lines.push(`mkdir -p -f ${q(d)}`);
  for (const p of plan.upload) {
    const dir = path.posix.dirname(p);
    lines.push(`put ${dir === '.' ? '' : `-O ${q(dir)} `}${q(path.join(localDir, ...p.split('/')))}`);
  }
  for (const p of plan.remove) lines.push(`rm -f ${q(p)}`);
  lines.push('bye');
  return lines.join('\n') + '\n';
}

/** lftp commands that only list the top-level names in the server folder (to check a first deploy is going into an empty site). */
export function listScript({ conn }) {
  return [...['set cmd:fail-exit yes', 'set net:max-retries 2', 'set net:timeout 30'], ...connectLines(conn), `cd ${q(conn.remoteDir)}`, 'cls -1 -a', 'bye'].join('\n') + '\n';
}

function connectLines(conn) {
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(conn.host) || !/^[A-Za-z0-9._@-]{1,100}$/.test(conn.user) || !Number.isInteger(conn.port) || conn.port < 1 || conn.port > 65535) {
    throw new Error('The server address, user name or port is not valid.');
  }
  if (!/^\/?[A-Za-z0-9._@+%~/-]+$/.test(conn.remoteDir) || conn.remoteDir.split('/').includes('..')) throw new Error('The server folder is not a plain path.');
  if (conn.protocol === 'sftp') {
    if (!conn.knownHostsFile) throw new Error('SFTP needs the server\'s host key (HOSTINGER_KNOWN_HOSTS), so the server is checked on every connection.');
    return [
      `set sftp:connect-program ${q(`ssh -a -x -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${conn.knownHostsFile} -o PreferredAuthentications=password`)}`,
      'set sftp:auto-confirm no',
      `open -u ${q(conn.user)} -p ${conn.port} sftp://${conn.host}`,
    ];
  }
  if (conn.protocol === 'ftps') {
    return [
      'set ftp:ssl-force yes', 'set ftp:ssl-protect-data yes', 'set ftp:ssl-protect-list yes',
      'set ssl:verify-certificate yes', 'set ssl:check-hostname yes',
      `open -u ${q(conn.user)} -p ${conn.port} ftp://${conn.host}`,
    ];
  }
  throw new Error('HOSTINGER_PROTOCOL must be sftp or ftps.');
}

/** Top-level names from `cls -1 -a` output (no "." or ".."; trailing slashes of folders removed). */
export function parseListing(text) {
  return String(text).split(/\r?\n/).map((l) => l.trim().replace(/\/+$/, '')).filter((l) => l && l !== '.' && l !== '..').map((l) => l.split('/').pop());
}
