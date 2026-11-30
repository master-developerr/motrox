// Staff edits ("overrides") as the website build receives them. The same rules are enforced by the database
// (migration 013) and by the admin editor: three layers, one rule.

const PAGE = '[A-Za-z0-9._/-]{1,112}\\.html';
const KEY = new RegExp(
  `^(g:[tiv]:[0-9a-f]{10}|p:${PAGE}:[tiv]:[0-9a-f]{10}:[0-9]{1,3}|p:${PAGE}:m:(title|description|og_title|og_description|tw_title|tw_description))$`,
);
const KIND_OF = { t: 'text', i: 'image', v: 'video', m: 'meta' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ASSET = /^assets\/[A-Za-z0-9._/-]{1,200}$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;

export const LIMITS = Object.freeze({ text: 2000, meta: 300, alt: 300 });

const plain = (s, max) => typeof s === 'string' && s.length >= 1 && s.length <= max && !/[<>]/.test(s) && !CONTROL.test(s);
const onlyKeys = (o, allowed) => Object.keys(o).every((k) => allowed.includes(k));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function kindOfKey(key) {
  if (!KEY.test(key) || key.includes('..')) return null;
  const letter = key.startsWith('g:') ? key[2] : key.match(/:([tivm]):/)[1];
  return KIND_OF[letter];
}

/** Returns an error message, or null when the edit is acceptable. */
export function overrideProblem(key, ov) {
  const kind = kindOfKey(key);
  if (!kind) return 'not a valid edit key';
  if (!isObj(ov) || ov.kind !== kind || !isObj(ov.value)) return 'kind does not match the key';
  const v = ov.value;
  if (kind === 'text' || kind === 'meta') {
    if (!onlyKeys(v, ['text']) || !plain(v.text, kind === 'meta' ? LIMITS.meta : LIMITS.text)) return 'text must be 1 to ' + (kind === 'meta' ? LIMITS.meta : LIMITS.text) + ' characters with no < or >';
    return null;
  }
  if (kind === 'image') {
    if (!onlyKeys(v, ['src', 'srcset', 'width', 'height', 'alt', 'media'])) return 'unknown image field';
    if (v.src !== undefined && !(typeof v.src === 'string' && ASSET.test(v.src) && !v.src.includes('..'))) return 'src must be a file under assets/';
    if (v.media !== undefined && !(typeof v.media === 'string' && UUID.test(v.media))) return 'media must be an id';
    if (v.src !== undefined && v.media !== undefined) return 'use src or media, not both';
    if (v.srcset !== undefined) {
      if (!Array.isArray(v.srcset) || v.srcset.length > 6) return 'srcset must list at most 6 sizes';
      for (const s of v.srcset) {
        if (!isObj(s) || !onlyKeys(s, ['src', 'w']) || !ASSET.test(s.src ?? '') || s.src.includes('..') || !Number.isInteger(s.w) || s.w < 1 || s.w > 10000) return 'bad srcset entry';
      }
    }
    for (const dim of ['width', 'height']) {
      if (v[dim] !== undefined && !(Number.isInteger(v[dim]) && v[dim] >= 1 && v[dim] <= 10000)) return `${dim} must be a whole number`;
    }
    if (v.alt !== undefined && !(typeof v.alt === 'string' && v.alt.length <= LIMITS.alt && !/[<>]/.test(v.alt) && !CONTROL.test(v.alt))) return 'alt text must be at most ' + LIMITS.alt + ' characters with no < or >';
    if (Object.keys(v).length === 0) return 'an image edit must change something';
    return null;
  }
  if (kind === 'video') {
    if (!onlyKeys(v, ['media']) || !(typeof v.media === 'string' && UUID.test(v.media))) return 'a video edit must name one library video';
    return null;
  }
  return 'this kind of edit is not supported';
}

const FILE = /^[A-Za-z0-9._-]{1,80}$/;
const MIMES = ['image/webp', 'image/jpeg', 'image/png', 'video/mp4', 'video/webm'];

/** Checks the library entries a release carries. Returns a Map id -> entry, or throws. */
export function parseMedia(raw) {
  if (raw === undefined || raw === null) return new Map();
  if (!isObj(raw)) throw new Error('The release has library files in a format this build does not understand.');
  const map = new Map();
  for (const [id, rec] of Object.entries(raw)) {
    const ok = UUID.test(id) && isObj(rec) && (rec.kind === 'image' || rec.kind === 'video') && Array.isArray(rec.files) && rec.files.length >= 1 && rec.files.length <= 8
      && rec.files.every((f) => isObj(f) && FILE.test(f.file ?? '') && !String(f.file).includes('..') && ['image', 'video', 'webm', 'poster'].includes(f.role)
        && /^[0-9a-f]{64}$/.test(f.sha256 ?? '') && MIMES.includes(f.mime) && Number.isInteger(f.bytes) && f.bytes > 0
        && (f.role !== 'image' || (Number.isInteger(f.w) && Number.isInteger(f.h))));
    if (!ok) throw new Error(`A photo or video in the release (${id}) is not valid, so nothing was published.`);
    map.set(id, rec);
  }
  return map;
}

/** Checks every edit in a release. Returns a Map, or throws listing the problems. */
export function parseOverrides(raw) {
  if (raw === undefined || raw === null) return new Map();
  if (!isObj(raw)) throw new Error('The release has edits in a format this build does not understand.');
  const map = new Map();
  const problems = [];
  for (const [key, ov] of Object.entries(raw)) {
    const p = overrideProblem(key, ov);
    if (p) problems.push(`${key}: ${p}`);
    else map.set(key, ov);
  }
  if (problems.length) {
    throw new Error(`Some edits in the release are not valid, so nothing was published (${problems.slice(0, 3).join('; ')}${problems.length > 3 ? `; and ${problems.length - 3} more` : ''}).`);
  }
  return map;
}
