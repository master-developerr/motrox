import type { Context, Hono } from 'hono';
import { Timeout, withTimeout } from './util';

/**
 * The media library (Phase 13): staff upload photos and videos; the Worker checks them, stores them in a PRIVATE
 * R2 bucket, records them in the database and serves them.
 *
 *  - POST /api/v1/media                    upload (staff signed in with two-factor; multipart: `meta` plus the files)
 *  - GET  /api/v1/media/file/:id/:file     read a stored file (public: the website build and the admin preview use it)
 *
 * The browser prepares the sizes (it resizes photos itself, so there is no server cost); this code never trusts
 * that: every file's real type and size are read from its own bytes, names are chosen here, and a failure part
 * way removes whatever was stored.
 */
export interface MediaObject {
  body: ReadableStream | ArrayBuffer;
  contentType: string;
  size: number;
  /** present when a byte range was asked for */
  range?: { offset: number; length: number };
}

export interface MediaDeps {
  /** Asks the database, with the person's own token, whether they are active two-factor staff. */
  canUpload(token: string): Promise<boolean>;
  /** The id of the person the token belongs to (for "uploaded by"). */
  userId(token: string): Promise<string | null>;
  storage: {
    put(key: string, body: ArrayBuffer, contentType: string): Promise<void>;
    get(key: string, range?: { offset: number; length: number }): Promise<MediaObject | null>;
    delete(key: string): Promise<void>;
  };
  addMedia(row: NewMedia): Promise<void>;
  adminOrigins: string[];
}

export interface StoredFile { file: string; role: 'image' | 'video' | 'webm' | 'poster'; w?: number; h?: number; bytes: number; sha256: string; mime: string }
export interface NewMedia { id: string; kind: 'image' | 'video'; name: string; alt: string | null; width: number | null; height: number | null; files: StoredFile[]; bytes: number; by: string | null }

type Vars = { Variables: { requestId: string; outcome: string; start: number } };
const NO_STORE = { 'Cache-Control': 'no-store' };

export const LIMITS = {
  request: 48 * 1024 * 1024,
  image: 8 * 1024 * 1024,
  poster: 3 * 1024 * 1024,
  video: 40 * 1024 * 1024,
  maxImageVariants: 4,
  maxPixels: 12000,
} as const;

type Sniffed = 'image/webp' | 'image/jpeg' | 'image/png' | 'video/mp4' | 'video/webm';
const EXT: Record<Sniffed, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'video/mp4': 'mp4', 'video/webm': 'webm' };

/** What a file really is, from its first bytes. */
export function sniff(b: Uint8Array): Sniffed | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length < 12) return null;
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (ascii(4, 8) === 'ftyp') return 'video/mp4';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  return null;
}

/** Real pixel size of a PNG, JPEG or WebP, read from its header. */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length < 30) return null;
  if (dv.getUint32(0) === 0x89504e47) return { width: dv.getUint32(16), height: dv.getUint32(20) };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    const kind = ascii(12, 16);
    if (kind === 'VP8 ') return { width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff };
    if (kind === 'VP8L') return { width: 1 + (b[21]! | ((b[22]! & 0x3f) << 8)), height: 1 + (((b[22]! & 0xc0) >> 6) | (b[23]! << 2) | ((b[24]! & 0x0f) << 10)) };
    if (kind === 'VP8X') return { width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) };
    return null;
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1]!;
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: dv.getUint16(i + 5), width: dv.getUint16(i + 7) };
      i += 2 + dv.getUint16(i + 2);
    }
  }
  return null;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FILE = /^[A-Za-z0-9._-]{1,80}$/;

interface MetaFile { field: string; role: StoredFile['role']; w?: number; h?: number }
interface Meta { kind: 'image' | 'video'; name: string; alt?: string; files: MetaFile[] }

function parseMeta(raw: unknown): Meta | string {
  if (typeof raw !== 'string' || raw.length > 4000) return 'meta';
  let m: Record<string, unknown>;
  try { m = JSON.parse(raw); } catch { return 'meta'; }
  if (!m || (m.kind !== 'image' && m.kind !== 'video') || typeof m.name !== 'string' || !Array.isArray(m.files) || m.files.length < 1 || m.files.length > 6) return 'meta';
  if (m.alt !== undefined && typeof m.alt !== 'string') return 'meta';
  const files: MetaFile[] = [];
  for (const f of m.files as Record<string, unknown>[]) {
    if (!f || typeof f.field !== 'string' || !['image', 'video', 'webm', 'poster'].includes(f.role as string)) return 'meta';
    files.push({ field: f.field, role: f.role as StoredFile['role'], w: typeof f.w === 'number' ? f.w : undefined, h: typeof f.h === 'number' ? f.h : undefined });
  }
  return { kind: m.kind, name: m.name, alt: m.alt as string | undefined, files };
}

const dim = (n: number | undefined) => (Number.isInteger(n) && n! >= 1 && n! <= 20000 ? n! : null);
const cleanName = (s: string) => s.replace(/[<>"\\/\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
const cleanAlt = (s: string | undefined) => (s ?? '').replace(/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, 300) || null;

export function registerMediaRoutes(app: Hono<Vars>, deps: MediaDeps | undefined, ms: number): void {
  const fail = (c: Context<Vars>, status: number, code: string, extra: Record<string, unknown> = {}) => {
    c.set('outcome', code);
    return c.json({ ok: false, code, ...extra }, status as 400, NO_STORE);
  };

  app.get('/api/v1/media/file/:id/:file', async (c) => {
    if (!deps) return fail(c, 503, 'not_configured');
    const id = c.req.param('id');
    const file = c.req.param('file');
    if (!UUID.test(id) || !FILE.test(file) || file.includes('..')) return fail(c, 404, 'not_found');
    let range: { offset: number; length: number } | undefined;
    const rangeHeader = c.req.header('Range')?.match(/^bytes=(\d*)-(\d*)$/);
    try {
      let obj: MediaObject | null;
      if (rangeHeader && (rangeHeader[1] || rangeHeader[2])) {
        // need the size first for suffix and open ended ranges
        const head = await withTimeout(deps.storage.get(`media/${id}/${file}`, { offset: 0, length: 1 }), ms);
        if (!head) return fail(c, 404, 'not_found');
        const total = head.size;
        const start = rangeHeader[1] ? Number(rangeHeader[1]) : Math.max(0, total - Number(rangeHeader[2]));
        const end = rangeHeader[1] && rangeHeader[2] ? Math.min(Number(rangeHeader[2]), total - 1) : total - 1;
        if (start >= total || end < start) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
        range = { offset: start, length: end - start + 1 };
        obj = await withTimeout(deps.storage.get(`media/${id}/${file}`, range), ms);
      } else {
        obj = await withTimeout(deps.storage.get(`media/${id}/${file}`), ms);
      }
      if (!obj) return fail(c, 404, 'not_found');
      const headers: Record<string, string> = {
        'Content-Type': obj.contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Accept-Ranges': 'bytes',
      };
      if (range) {
        headers['Content-Range'] = `bytes ${range.offset}-${range.offset + range.length - 1}/${obj.size}`;
        headers['Content-Length'] = String(range.length);
        return new Response(obj.body as BodyInit, { status: 206, headers });
      }
      headers['Content-Length'] = String(obj.size);
      return new Response(obj.body as BodyInit, { status: 200, headers });
    } catch (e) {
      return fail(c, 503, e instanceof Timeout ? 'timeout' : 'storage_error');
    }
  });

  app.post('/api/v1/media', async (c) => {
    if (!deps) return fail(c, 503, 'not_configured');
    const origin = c.req.header('Origin');
    if (!origin || !deps.adminOrigins.includes(origin)) return fail(c, 403, 'origin_not_allowed');
    const bearer = (c.req.header('Authorization') ?? '').match(/^Bearer (.+)$/);
    if (!bearer) return fail(c, 401, 'unauthorized');
    const token = bearer[1]!;
    if (Number(c.req.header('Content-Length') ?? 0) > LIMITS.request) return fail(c, 413, 'payload_too_large');

    try {
      if (!(await withTimeout(deps.canUpload(token), ms))) return fail(c, 403, 'not_allowed');
    } catch {
      return fail(c, 503, 'auth_unavailable');
    }

    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      return fail(c, 400, 'invalid_form');
    }
    const meta = parseMeta(form.get('meta'));
    if (typeof meta === 'string') return fail(c, 422, 'validation_failed', { field: meta });
    const name = cleanName(meta.name);
    if (!name) return fail(c, 422, 'validation_failed', { field: 'name' });

    // read and check every file from its own bytes
    const prepared: { role: StoredFile['role']; mime: Sniffed; bytes: ArrayBuffer; w?: number; h?: number }[] = [];
    let total = 0;
    for (const f of meta.files) {
      const part = form.get(f.field);
      if (!part || typeof part === 'string') return fail(c, 422, 'validation_failed', { field: f.field });
      const bytes = await (part as File).arrayBuffer();
      total += bytes.byteLength;
      const mime = sniff(new Uint8Array(bytes));
      if (!mime) return fail(c, 422, 'unsupported_file', { field: f.field });
      const isImage = mime.startsWith('image/');
      if (f.role === 'image' || f.role === 'poster') {
        if (!isImage) return fail(c, 422, 'unsupported_file', { field: f.field });
        if (bytes.byteLength > (f.role === 'poster' ? LIMITS.poster : LIMITS.image)) return fail(c, 413, 'file_too_large', { field: f.field });
        const size = imageSize(new Uint8Array(bytes));
        if (!size || size.width < 1 || size.height < 1 || size.width > LIMITS.maxPixels || size.height > LIMITS.maxPixels) return fail(c, 422, 'bad_dimensions', { field: f.field });
        if ((f.w !== undefined && f.w !== size.width) || (f.h !== undefined && f.h !== size.height)) return fail(c, 422, 'dimensions_mismatch', { field: f.field });
        prepared.push({ role: f.role, mime, bytes, w: size.width, h: size.height });
      } else {
        if (isImage || bytes.byteLength > LIMITS.video || (f.role === 'video' && mime !== 'video/mp4') || (f.role === 'webm' && mime !== 'video/webm')) return fail(c, 422, 'unsupported_file', { field: f.field });
        prepared.push({ role: f.role, mime, bytes });
      }
    }
    if (total > LIMITS.request) return fail(c, 413, 'payload_too_large');
    const roles = prepared.map((p) => p.role);
    if (meta.kind === 'image') {
      if (!roles.every((r) => r === 'image') || prepared.length > LIMITS.maxImageVariants) return fail(c, 422, 'validation_failed', { field: 'files' });
    } else if (roles.filter((r) => r === 'video').length !== 1 || roles.filter((r) => r === 'webm').length > 1 || roles.filter((r) => r === 'poster').length > 1 || roles.some((r) => r === 'image')) {
      return fail(c, 422, 'validation_failed', { field: 'files' });
    }
    // the largest photo variant is the main one; the smaller ones are listed first
    const ordered = meta.kind === 'image' ? [...prepared].sort((a, b) => a.w! - b.w!) : prepared;
    const main = ordered[ordered.length - 1]!;

    const id = crypto.randomUUID();
    const files: StoredFile[] = [];
    for (const p of ordered) {
      const file = p.role === 'image' ? `${p.w}w.${EXT[p.mime]}` : p.role === 'poster' ? `poster.${EXT[p.mime]}` : `video.${EXT[p.mime]}`;
      files.push({ file, role: p.role, ...(p.w ? { w: p.w, h: p.h } : {}), bytes: p.bytes.byteLength, sha256: hex(await crypto.subtle.digest('SHA-256', p.bytes)), mime: p.mime });
    }
    if (new Set(files.map((f) => f.file)).size !== files.length) return fail(c, 422, 'validation_failed', { field: 'files' });

    const stored: string[] = [];
    try {
      for (let i = 0; i < ordered.length; i++) {
        const key = `media/${id}/${files[i]!.file}`;
        await withTimeout(deps.storage.put(key, ordered[i]!.bytes, files[i]!.mime), 30000);
        stored.push(key);
      }
      const by = await withTimeout(deps.userId(token), ms).catch(() => null);
      const row: NewMedia = {
        id, kind: meta.kind, name, alt: cleanAlt(meta.alt),
        width: meta.kind === 'image' ? main.w! : dim(meta.files.find((f) => f.role === 'video')?.w),
        height: meta.kind === 'image' ? main.h! : dim(meta.files.find((f) => f.role === 'video')?.h),
        files, bytes: total, by,
      };
      await withTimeout(deps.addMedia(row), ms);
      c.set('outcome', 'media_added');
      return c.json({ ok: true, media: { id, kind: row.kind, name, alt: row.alt, width: row.width, height: row.height, files, bytes: total } }, 201, NO_STORE);
    } catch (e) {
      await Promise.all(stored.map((k) => deps.storage.delete(k).catch(() => undefined)));
      return fail(c, 503, e instanceof Timeout ? 'timeout' : 'storage_error');
    }
  });
}
