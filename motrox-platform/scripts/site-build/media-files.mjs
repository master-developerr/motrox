// Fetches the uploaded photos and videos a release uses and writes them into the site copy (assets/cms/<id>/).
// Every file is checked against the size and fingerprint recorded when it was uploaded, so a damaged or swapped
// file stops the build instead of reaching the website.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseMedia } from './overrides.mjs';
import { mediaPath } from './slots.mjs';

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

export async function downloadMedia({ dir, release, ids, apiBase, fetchImpl = fetch, wait = delay, log = () => {} }) {
  if (ids.size === 0) return 0;
  if (!apiBase) throw new Error('The release uses uploaded photos or videos, but CONTENT_API_BASE is not set, so they cannot be fetched.');
  const media = parseMedia(release.snapshot.media);
  let count = 0;
  for (const id of ids) {
    const rec = media.get(id);
    if (!rec) throw new Error(`A photo or video used by an edit (${id}) is missing from the release, so nothing was published.`);
    for (const f of rec.files) {
      let buf;
      let last = new Error('no attempt');
      for (let attempt = 1; attempt <= 3 && !buf; attempt++) {
        try {
          const res = await fetchImpl(`${apiBase}/media/file/${id}/${f.file}`, { signal: AbortSignal.timeout(120000) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          buf = Buffer.from(await res.arrayBuffer());
        } catch (e) {
          last = e;
          if (attempt < 3) await wait(attempt * 1000);
        }
      }
      if (!buf) throw new Error(`Could not fetch the uploaded file ${id}/${f.file} (${last.message}). The live site was not changed.`);
      if (buf.length !== f.bytes || crypto.createHash('sha256').update(buf).digest('hex') !== f.sha256) {
        throw new Error(`The uploaded file ${id}/${f.file} does not match what was uploaded (size or fingerprint), so nothing was published.`);
      }
      const target = path.join(dir, mediaPath(id, f.file));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buf);
      count++;
    }
  }
  log(`downloaded ${count} uploaded files`);
  return count;
}
