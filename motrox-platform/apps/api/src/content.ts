import type { Context, Hono } from 'hono';
import { Timeout, withTimeout } from './util';

/**
 * Content management (Phase 13). Two routes, both used by the website build, never by visitors:
 *  - GET  /api/v1/content/release       the newest published release (public by design: it is the site's own content)
 *  - POST /api/v1/content/build-report  the build says whether a release built (needs the build token)
 * Publishing, restoring and editing are NOT here: they go straight from the admin to the database, which checks
 * the owner role and two-factor itself.
 */
export interface ContentDeps {
  getLatestRelease(): Promise<{ version: number; snapshot: unknown; created_at: string } | null>;
  reportBuild(version: number, state: 'ready' | 'failed', message?: string): Promise<void>;
  /** Worker secret CONTENT_BUILD_TOKEN. Without it the report route answers 503 and nothing can be reported. */
  buildToken?: string;
  rateLimit(key: string): Promise<boolean>;
  dbTimeoutMs?: number;
}

type Vars = { Variables: { requestId: string; outcome: string; start: number } };

const NO_STORE = { 'Cache-Control': 'no-store' };
const MAX_REPORT_BYTES = 2 * 1024;

function parseReport(json: unknown): { version: number; state: 'ready' | 'failed'; message?: string } | null {
  if (!json || typeof json !== 'object') return null;
  const { version, state, message } = json as Record<string, unknown>;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > 1_000_000_000) return null;
  if (state !== 'ready' && state !== 'failed') return null;
  if (message !== undefined && (typeof message !== 'string' || message.length > 300)) return null;
  return { version, state, message };
}

/** Compares two secrets without leaking, through timing, how much of the guess was right. */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const x = new Uint8Array(da);
  const y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

export function registerContentRoutes(app: Hono<Vars>, deps: ContentDeps): void {
  const ms = () => deps.dbTimeoutMs ?? 5000;
  const fail = (c: Context<Vars>, status: number, code: string, extra: Record<string, unknown> = {}) => {
    c.set('outcome', code);
    return c.json({ ok: false, code, ...extra }, status as 400, NO_STORE);
  };

  // Not cached on purpose: its only reader is the website build, which must always see the newest release.
  app.get('/api/v1/content/release', async (c) => {
    try {
      const release = await withTimeout(deps.getLatestRelease(), ms());
      if (!release) return fail(c, 404, 'no_release');
      return c.json({ ok: true, version: release.version, created_at: release.created_at, snapshot: release.snapshot }, 200, NO_STORE);
    } catch (e) {
      return fail(c, 503, e instanceof Timeout ? 'db_timeout' : 'db_error');
    }
  });

  app.post('/api/v1/content/build-report', async (c) => {
    if (!deps.buildToken) return fail(c, 503, 'not_configured');
    const ip = c.req.header('CF-Connecting-IP') ?? undefined;
    if (!(await deps.rateLimit(`build:${ip ?? 'unknown'}`))) return fail(c, 429, 'rate_limited');

    const bearer = (c.req.header('Authorization') ?? '').match(/^Bearer (.+)$/);
    if (!bearer || !(await safeEqual(bearer[1]!, deps.buildToken))) return fail(c, 401, 'unauthorized');

    if (Number(c.req.header('Content-Length') ?? 0) > MAX_REPORT_BYTES) return fail(c, 413, 'payload_too_large');
    const text = await c.req.text();
    if (text.length > MAX_REPORT_BYTES) return fail(c, 413, 'payload_too_large');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return fail(c, 400, 'invalid_json');
    }
    const report = parseReport(json);
    if (!report) return fail(c, 422, 'validation_failed');

    try {
      await withTimeout(deps.reportBuild(report.version, report.state, report.message), ms());
      c.set('outcome', `build_${report.state}`);
      return c.json({ ok: true }, 200, NO_STORE);
    } catch (e) {
      return fail(c, 503, e instanceof Timeout ? 'db_timeout' : 'db_error');
    }
  });
}
