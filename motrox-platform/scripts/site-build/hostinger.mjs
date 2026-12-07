// What the website build adds when it is built for Hostinger (--target hostinger):
//  1. .htaccess: the server rules in motrox-platform/hosting/site.htaccess (redirects, https and www, cache and security headers)
//  2. .deploy-manifest.json: a fingerprint (SHA-256 and size) of every file in the site. The deploy step compares it with the one
//     already on the server, so only changed files are uploaded, only files this deploy once put there are ever removed, and the
//     upload can be checked afterwards by reading the manifest back over https.
// Nothing here runs for the plain build (--target plain, used by tests): the site there is byte for byte what it was.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MANIFEST_NAME = '.deploy-manifest.json';
const HTACCESS_SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'hosting', 'site.htaccess');
export const ADMIN_HTACCESS_SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'hosting', 'admin.htaccess');

/** Every file under `dir` (dot files included), as forward-slash paths relative to it, sorted. */
export function walkFiles(dir) {
  const out = [];
  (function walk(rel) {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r);
      else if (e.isFile()) out.push(r);
    }
  })('');
  return out.sort();
}

/** The manifest of a built site. `id` identifies the exact content (the same files always give the same id). */
export function buildManifest(dir, now = new Date()) {
  const files = {};
  for (const rel of walkFiles(dir)) {
    if (rel === MANIFEST_NAME) continue;
    const buf = fs.readFileSync(path.join(dir, rel));
    files[rel] = { sha256: crypto.createHash('sha256').update(buf).digest('hex'), size: buf.length };
  }
  const id = crypto.createHash('sha256').update(JSON.stringify(Object.entries(files))).digest('hex').slice(0, 32);
  return { version: 1, id, built_at: now.toISOString(), files };
}

/** Checks the shape of a manifest read from a file or from the server. Returns it, or null if it is not one. */
export function parseManifest(raw) {
  let m = raw;
  if (typeof raw === 'string') {
    try { m = JSON.parse(raw); } catch { return null; }
  }
  if (!m || typeof m !== 'object' || m.version !== 1 || typeof m.id !== 'string' || !m.files || typeof m.files !== 'object' || Array.isArray(m.files)) return null;
  for (const [p, f] of Object.entries(m.files)) {
    if (!f || typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256) || !Number.isInteger(f.size) || f.size < 0 || typeof p !== 'string') return null;
  }
  return m;
}

/** Adds .htaccess and the manifest to a built site folder. Returns the manifest. */
export function addHostingFiles(dir, now = new Date(), source = HTACCESS_SOURCE) {
  const rules = fs.readFileSync(source, 'utf8').replace(/\r\n/g, '\n');
  fs.writeFileSync(path.join(dir, '.htaccess'), rules);
  const manifest = buildManifest(dir, now);
  fs.writeFileSync(path.join(dir, MANIFEST_NAME), JSON.stringify(manifest) + '\n');
  return manifest;
}
