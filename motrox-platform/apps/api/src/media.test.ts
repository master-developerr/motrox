import { describe, expect, it, vi } from 'vitest';
import { createApp, type Deps } from './app';
import { imageSize, LIMITS, sniff, type MediaDeps, type NewMedia } from './media';

const ADMIN = 'https://admin.motroxauto.ae';

// tiny files that carry just what the checks read: the type signature and the size header
const ascii = (b: Uint8Array, at: number, s: string) => [...s].forEach((c, i) => (b[at + i] = c.charCodeAt(0)));
function webp(w: number, h: number, pad = 0) {
  const b = new Uint8Array(40 + pad);
  ascii(b, 0, 'RIFF'); ascii(b, 8, 'WEBP'); ascii(b, 12, 'VP8 ');
  const dv = new DataView(b.buffer);
  dv.setUint16(26, w, true); dv.setUint16(28, h, true);
  return b;
}
function png(w: number, h: number) {
  const b = new Uint8Array(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); ascii(b, 12, 'IHDR');
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w); dv.setUint32(20, h);
  return b;
}
function jpeg(w: number, h: number) {
  const b = new Uint8Array(40);
  b.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]);
  const dv = new DataView(b.buffer);
  dv.setUint16(7, h); dv.setUint16(9, w);
  return b;
}
const mp4 = (n = 64) => { const b = new Uint8Array(n); ascii(b, 4, 'ftypisom'); return b; };
const webm = () => { const b = new Uint8Array(64); b.set([0x1a, 0x45, 0xdf, 0xa3]); return b; };

function setup(over: Partial<MediaDeps> = {}, withMedia = true) {
  const store = new Map<string, { bytes: ArrayBuffer; contentType: string }>();
  const added: NewMedia[] = [];
  const media: MediaDeps = {
    adminOrigins: [ADMIN],
    canUpload: async () => true,
    userId: async () => 'user-1',
    storage: {
      put: async (key, body, contentType) => { store.set(key, { bytes: body, contentType }); },
      get: async (key, range) => {
        const o = store.get(key);
        if (!o) return null;
        const bytes = range ? o.bytes.slice(range.offset, range.offset + range.length) : o.bytes;
        return { body: bytes, contentType: o.contentType, size: o.bytes.byteLength, range };
      },
      delete: async (key) => { store.delete(key); },
    },
    addMedia: async (row) => { added.push(row); },
    ...over,
  };
  const deps: Deps = {
    allowedOrigins: ['https://www.motroxauto.ae'],
    createLead: async () => ({ reference: 'MX-00000000', inserted: true }),
    verifyTurnstile: async () => 'pass',
    rateLimit: async () => true,
    captureRateLimit: async () => true,
    recordCapture: async () => ({ inserted: true, limited: false }),
    recordTap: async () => true,
    checkDb: async () => true,
    getLatestRelease: async () => null,
    reportBuild: async () => {},
    log: () => {},
    dbTimeoutMs: 100,
    ...(withMedia ? { media } : {}),
  };
  return { app: createApp(deps), store, added };
}

type Part = { field: string; role: string; bytes: Uint8Array; w?: number; h?: number };
function upload(app: ReturnType<typeof createApp>, opts: { kind?: string; name?: string; alt?: string; parts: Part[]; headers?: Record<string, string>; rawMeta?: string }) {
  const form = new FormData();
  form.set('meta', opts.rawMeta ?? JSON.stringify({ kind: opts.kind ?? 'image', name: opts.name ?? 'Workshop front', alt: opts.alt, files: opts.parts.map((p) => ({ field: p.field, role: p.role, w: p.w, h: p.h })) }));
  for (const p of opts.parts) form.set(p.field, new File([p.bytes as unknown as BlobPart], 'x'));
  return app.request('/api/v1/media', { method: 'POST', body: form, headers: { Origin: ADMIN, Authorization: 'Bearer good-token', ...opts.headers } });
}
const twoPhotos = (): Part[] => [{ field: 'a', role: 'image', bytes: webp(1600, 1000), w: 1600, h: 1000 }, { field: 'b', role: 'image', bytes: webp(800, 500), w: 800, h: 500 }];

describe('reading what a file really is', () => {
  it('recognises photos and videos by their first bytes', () => {
    expect(sniff(webp(1, 1))).toBe('image/webp');
    expect(sniff(png(1, 1))).toBe('image/png');
    expect(sniff(jpeg(1, 1))).toBe('image/jpeg');
    expect(sniff(mp4())).toBe('video/mp4');
    expect(sniff(webm())).toBe('video/webm');
    expect(sniff(new TextEncoder().encode('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(sniff(new Uint8Array(3))).toBeNull();
    expect(sniff(new TextEncoder().encode('MZ......exe file contents here'))).toBeNull();
  });
  it('reads real pixel sizes', () => {
    expect(imageSize(webp(1100, 785))).toEqual({ width: 1100, height: 785 });
    expect(imageSize(png(640, 480))).toEqual({ width: 640, height: 480 });
    expect(imageSize(jpeg(1200, 630))).toEqual({ width: 1200, height: 630 });
    expect(imageSize(new Uint8Array(10))).toBeNull();
  });
});

describe('POST /api/v1/media', () => {
  it('stores a photo in two sizes, names the files itself, and records it', async () => {
    const { app, store, added } = setup();
    const res = await upload(app, { name: '  <b>Workshop</b> "front"/\\ ', alt: 'The workshop <front>', parts: twoPhotos() });
    expect(res.status).toBe(201);
    const body = await res.json() as { ok: boolean; media: { id: string; files: { file: string }[] } };
    expect(body.ok).toBe(true);
    const id = body.media.id;
    expect([...store.keys()].sort()).toEqual([`media/${id}/1600w.webp`, `media/${id}/800w.webp`]);
    expect(store.get(`media/${id}/800w.webp`)!.contentType).toBe('image/webp');
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ id, kind: 'image', name: 'bWorkshopb front', alt: 'The workshop front', width: 1600, height: 1000, by: 'user-1' });
    expect(added[0]!.files.map((f) => f.file)).toEqual(['800w.webp', '1600w.webp']);
    const digest = await crypto.subtle.digest('SHA-256', store.get(`media/${id}/800w.webp`)!.bytes);
    expect(added[0]!.files[0]!.sha256).toBe([...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join(''));
  });

  it('accepts png and jpeg sources too', async () => {
    const { app, added } = setup();
    expect((await upload(app, { parts: [{ field: 'a', role: 'image', bytes: png(500, 400), w: 500, h: 400 }] })).status).toBe(201);
    expect((await upload(app, { parts: [{ field: 'a', role: 'image', bytes: jpeg(500, 400), w: 500, h: 400 }] })).status).toBe(201);
    expect(added.map((a) => a.files[0]!.file)).toEqual(['500w.png', '500w.jpg']);
  });

  it('stores a video with its poster', async () => {
    const { app, store, added } = setup();
    const res = await upload(app, { kind: 'video', name: 'Hero', parts: [
      { field: 'v', role: 'video', bytes: mp4(), w: 1920, h: 1080 },
      { field: 'p', role: 'poster', bytes: webp(1920, 1080), w: 1920, h: 1080 },
      { field: 'w', role: 'webm', bytes: webm() },
    ] });
    expect(res.status).toBe(201);
    expect(added[0]).toMatchObject({ kind: 'video', width: 1920, height: 1080 });
    expect(added[0]!.files.map((f) => f.file).sort()).toEqual(['poster.webp', 'video.mp4', 'video.webm']);
    expect(store.size).toBe(3);
  });

  it('only accepts uploads from the admin, from a signed-in staff member', async () => {
    const { app, store } = setup();
    expect((await upload(app, { parts: twoPhotos(), headers: { Origin: 'https://evil.test' } })).status).toBe(403);
    expect((await upload(app, { parts: twoPhotos(), headers: { Origin: 'https://www.motroxauto.ae' } })).status).toBe(403);
    expect((await upload(app, { parts: twoPhotos(), headers: { Authorization: '' } })).status).toBe(401);
    const denied = setup({ canUpload: async () => false });
    expect((await upload(denied.app, { parts: twoPhotos() })).status).toBe(403);
    const down = setup({ canUpload: async () => { throw new Error('db'); } });
    expect((await upload(down.app, { parts: twoPhotos() })).status).toBe(503);
    expect(store.size + denied.store.size + down.store.size).toBe(0);
  });

  it('checks the staff member with their own token', async () => {
    const canUpload = vi.fn(async () => true);
    const { app } = setup({ canUpload });
    await upload(app, { parts: twoPhotos() });
    expect(canUpload).toHaveBeenCalledWith('good-token');
  });

  it('refuses a file that is not a photo or video, whatever it says it is', async () => {
    const { app, store } = setup();
    const html = new TextEncoder().encode('<html><script>alert(1)</script></html> padding padding');
    const res = await upload(app, { parts: [{ field: 'a', role: 'image', bytes: html, w: 10, h: 10 }] });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'unsupported_file' });
    expect((await upload(app, { kind: 'video', parts: [{ field: 'v', role: 'video', bytes: webp(10, 10) }] })).status).toBe(422);
    expect((await upload(app, { kind: 'video', parts: [{ field: 'v', role: 'video', bytes: webm() }] })).status).toBe(422);
    expect((await upload(app, { parts: [{ field: 'a', role: 'image', bytes: mp4(), w: 10, h: 10 }] })).status).toBe(422);
    expect(store.size).toBe(0);
  });

  it('checks the sizes it was told against the real ones', async () => {
    const { app } = setup();
    const res = await upload(app, { parts: [{ field: 'a', role: 'image', bytes: webp(800, 500), w: 1600, h: 1000 }] });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'dimensions_mismatch' });
    expect((await upload(app, { parts: [{ field: 'a', role: 'image', bytes: webp(LIMITS.maxPixels + 1, 100) }] })).status).toBe(422);
    expect((await upload(app, { parts: [{ field: 'a', role: 'image', bytes: webp(0, 0) }] })).status).toBe(422);
  });

  it('refuses files that are too big', async () => {
    const { app, store } = setup();
    const res = await upload(app, { parts: [{ field: 'a', role: 'image', bytes: webp(100, 100, LIMITS.image) }] });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ code: 'file_too_large' });
    expect(store.size).toBe(0);
  });

  it('refuses a malformed request: bad details, missing file, wrong mix of files', async () => {
    const { app } = setup();
    expect((await upload(app, { parts: twoPhotos(), rawMeta: 'not json' })).status).toBe(422);
    expect((await upload(app, { parts: twoPhotos(), rawMeta: JSON.stringify({ kind: 'document', name: 'x', files: [] }) })).status).toBe(422);
    expect((await upload(app, { parts: twoPhotos(), rawMeta: JSON.stringify({ kind: 'image', name: 'x', files: [{ field: 'missing', role: 'image' }] }) })).status).toBe(422);
    expect((await upload(app, { name: '<>', parts: twoPhotos() })).status).toBe(422);
    const five = [1, 2, 3, 4, 5].map((n) => ({ field: `f${n}`, role: 'image', bytes: webp(100 * n, 100), w: 100 * n, h: 100 }));
    expect((await upload(app, { parts: five })).status).toBe(422);
    expect((await upload(app, { parts: [{ field: 'v', role: 'video', bytes: mp4() }] })).status).toBe(422);
    expect((await upload(app, { kind: 'video', parts: [{ field: 'a', role: 'video', bytes: mp4() }, { field: 'b', role: 'video', bytes: mp4() }] })).status).toBe(422);
    expect((await upload(app, { kind: 'video', parts: [{ field: 'a', role: 'image', bytes: webp(10, 10) }] })).status).toBe(422);
    const res = await app.request('/api/v1/media', { method: 'POST', body: 'not a form', headers: { Origin: ADMIN, Authorization: 'Bearer t', 'Content-Type': 'text/plain' } });
    expect(res.status).toBe(400);
  });

  it('removes what it stored if the database cannot record it', async () => {
    const { app, store } = setup({ addMedia: async () => { throw new Error('db'); } });
    expect((await upload(app, { parts: twoPhotos() })).status).toBe(503);
    expect(store.size).toBe(0);
  });

  it('removes what it stored if the bucket fails part way', async () => {
    let n = 0;
    const store = new Map<string, unknown>();
    const { app } = setup({
      storage: {
        put: async (key, body) => { if (++n === 2) throw new Error('r2'); store.set(key, body); },
        get: async () => null,
        delete: async (key) => { store.delete(key); },
      },
    });
    expect((await upload(app, { parts: twoPhotos() })).status).toBe(503);
    expect(store.size).toBe(0);
  });

  it('refuses an upload that is announced as too large', async () => {
    const { app } = setup();
    const res = await app.request('/api/v1/media', { method: 'POST', body: 'x', headers: { Origin: ADMIN, Authorization: 'Bearer t', 'Content-Length': String(LIMITS.request + 1) } });
    expect(res.status).toBe(413);
  });

  it('is off until the bucket is connected', async () => {
    const { app } = setup({}, false);
    expect((await upload(app, { parts: twoPhotos() })).status).toBe(503);
    const id = '11111111-1111-1111-1111-111111111111';
    expect((await app.request(`/api/v1/media/file/${id}/800w.webp`)).status).toBe(503);
  });
});

describe('GET /api/v1/media/file/:id/:file', () => {
  const id = '11111111-1111-1111-1111-111111111111';
  async function withFile() {
    const s = setup();
    await s.app.request('/api/v1/media', { method: 'OPTIONS', headers: { Origin: ADMIN } });
    s.store.set(`media/${id}/video.mp4`, { bytes: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]).buffer, contentType: 'video/mp4' });
    return s;
  }

  it('serves a stored file, cached for good, with its own type', async () => {
    const { app } = await withFile();
    const res = await app.request(`/api/v1/media/file/${id}/video.mp4`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('video/mp4');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Accept-Ranges')).toBe('bytes');
    expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');
    expect(new Uint8Array(await res.arrayBuffer())).toHaveLength(10);
  });

  it('serves byte ranges so a video can be played and skipped around in', async () => {
    const { app } = await withFile();
    const part = await app.request(`/api/v1/media/file/${id}/video.mp4`, { headers: { Range: 'bytes=2-5' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('Content-Range')).toBe('bytes 2-5/10');
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([2, 3, 4, 5]);
    const tail = await app.request(`/api/v1/media/file/${id}/video.mp4`, { headers: { Range: 'bytes=7-' } });
    expect([...new Uint8Array(await tail.arrayBuffer())]).toEqual([7, 8, 9]);
    const suffix = await app.request(`/api/v1/media/file/${id}/video.mp4`, { headers: { Range: 'bytes=-3' } });
    expect([...new Uint8Array(await suffix.arrayBuffer())]).toEqual([7, 8, 9]);
    expect((await app.request(`/api/v1/media/file/${id}/video.mp4`, { headers: { Range: 'bytes=50-60' } })).status).toBe(416);
  });

  it('answers 404 for anything that is not a stored file, and never reads other paths', async () => {
    const { app } = await withFile();
    expect((await app.request(`/api/v1/media/file/${id}/missing.mp4`)).status).toBe(404);
    expect((await app.request(`/api/v1/media/file/not-an-id/video.mp4`)).status).toBe(404);
    expect((await app.request(`/api/v1/media/file/${id}/..%2F..%2Fsecret`)).status).toBe(404);
    expect((await app.request(`/api/v1/media/file/${id}/a%20b.mp4`)).status).toBe(404);
  });

  it('answers 503 when the bucket fails', async () => {
    const { app } = setup({ storage: { put: async () => {}, get: async () => { throw new Error('r2'); }, delete: async () => {} } });
    expect((await app.request(`/api/v1/media/file/${id}/video.mp4`)).status).toBe(503);
  });
});

describe('who the browser lets upload', () => {
  it('lets the admin (and only the admin) call the media routes from a browser, with its sign-in', async () => {
    const { app } = setup();
    const ok = await app.request('/api/v1/media', { method: 'OPTIONS', headers: { Origin: ADMIN } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(ADMIN);
    expect(ok.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
    const other = await app.request('/api/v1/media', { method: 'OPTIONS', headers: { Origin: 'https://evil.test' } });
    expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const leads = await app.request('/api/v1/leads', { method: 'OPTIONS', headers: { Origin: ADMIN } });
    expect(leads.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});
