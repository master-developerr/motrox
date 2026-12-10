// Which files make up the public website. Everything else in the repository (the platform code, planning files,
// workflows) is never served.
import fs from 'node:fs';
import path from 'node:path';

export const SITE_DIRS = ['assets', 'blog', 'landing', 'services', '.well-known'];
export const ROOT_EXTENSIONS = new Set(['.html', '.txt', '.xml', '.webmanifest', '.ico', '.png', '.jpg', '.jpeg', '.svg', '.webp']);

/** Paths (relative, forward slashes) of every public file under `root`. */
export function siteFiles(root) {
  const out = [];
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (e.isFile() && !e.name.startsWith('.') && ROOT_EXTENSIONS.has(path.extname(e.name).toLowerCase())) out.push(e.name);
    if (e.isDirectory() && SITE_DIRS.includes(e.name)) {
      (function walk(rel) {
        for (const c of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
          const r = `${rel}/${c.name}`;
          if (c.isDirectory()) walk(r);
          else out.push(r);
        }
      })(e.name);
    }
  }
  return out.sort();
}

/** Copies the public files, byte for byte, into `out` (which must not exist yet or must be empty). */
export function copySite(root, out) {
  fs.mkdirSync(out, { recursive: true });
  const files = siteFiles(root);
  for (const rel of files) {
    const to = path.join(out, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(root, rel), to);
  }
  return files;
}
