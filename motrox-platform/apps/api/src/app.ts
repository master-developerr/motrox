import { Hono } from 'hono';
import { leadInput, referenceFromKey, toLeadRow, type LeadRow } from '@motrox/shared';

/** Everything the app needs from the outside world, so tests can replace it. */
export interface Deps {
  allowedOrigins: string[];
  /** Calls the database function create_lead(). Throws on database failure. */
  createLead(row: LeadRow): Promise<{ reference: string; inserted: boolean }>;
  /** 'pass' | 'fail' | 'missing'. Soft check: never blocks a lead. */
  verifyTurnstile(token: string | undefined, ip: string | undefined): Promise<'pass' | 'fail' | 'missing'>;
  /** true = request allowed. */
  rateLimit(key: string): Promise<boolean>;
  /** A real one-row database read. */
  checkDb(): Promise<boolean>;
  /** Log sink. Receives request id, route, outcome and latency only. Never personal data. */
  log(event: LogEvent): void;
  dbTimeoutMs?: number;
}

export interface LogEvent {
  request_id: string;
  route: string;
  status: number;
  outcome: string;
  ms: number;
}

const MAX_BODY_BYTES = 16 * 1024;
const NO_STORE = { 'Cache-Control': 'no-store' };

class Timeout extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Timeout('timeout')), ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });
}

export function createApp(deps: Deps) {
  const app = new Hono<{ Variables: { requestId: string; outcome: string; start: number } }>();

  // request id, timing and a safe log line for every request
  app.use('*', async (c, next) => {
    c.set('requestId', crypto.randomUUID());
    c.set('start', Date.now());
    c.set('outcome', 'ok');
    await next();
    c.header('X-Request-Id', c.get('requestId'));
    // The API only ever returns JSON: forbid sniffing, framing, scripts and referrers outright.
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    c.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    c.header('Cross-Origin-Resource-Policy', 'cross-origin'); // the website calls this from another origin
    deps.log({
      request_id: c.get('requestId'),
      route: new URL(c.req.url).pathname,
      status: c.res.status,
      outcome: c.get('outcome'),
      ms: Date.now() - c.get('start'),
    });
  });

  // exact-origin CORS for allowed origins only (production is same-origin and needs none)
  app.use('/api/*', async (c, next) => {
    const origin = c.req.header('Origin');
    if (origin && deps.allowedOrigins.includes(origin)) {
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Vary', 'Origin');
      c.header('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type');
      c.header('Access-Control-Max-Age', '600');
    }
    if (c.req.method === 'OPTIONS') return c.body(null, 204);
    await next();
  });

  const fail = (
    c: { json: (b: unknown, s: number, h?: Record<string, string>) => Response; set: (k: 'outcome', v: string) => void },
    status: number,
    code: string,
    extra: Record<string, unknown> = {},
  ) => {
    c.set('outcome', code);
    return c.json({ ok: false, code, ...extra }, status, NO_STORE);
  };

  app.get('/api/v1/health', async (c) => {
    let db = false;
    try {
      db = await withTimeout(deps.checkDb(), deps.dbTimeoutMs ?? 5000);
    } catch {
      db = false;
    }
    if (!db) c.set('outcome', 'db_down');
    return c.json({ ok: db, db: db ? 'ok' : 'down', time: new Date().toISOString() }, db ? 200 : 503, NO_STORE);
  });

  app.post('/api/v1/leads', async (c) => {
    // 1. exact origin, size cap
    const origin = c.req.header('Origin');
    if (!origin || !deps.allowedOrigins.includes(origin)) return fail(c, 403, 'origin_not_allowed');

    const declared = Number(c.req.header('Content-Length') ?? 0);
    if (declared > MAX_BODY_BYTES) return fail(c, 413, 'payload_too_large');

    // 2. rate limit per IP (the IP is only a limiter key, never stored or logged)
    const ip = c.req.header('CF-Connecting-IP') ?? undefined;
    if (!(await deps.rateLimit(ip ?? 'unknown'))) return fail(c, 429, 'rate_limited');

    // 3. parse and validate
    const text = await c.req.text();
    if (text.length > MAX_BODY_BYTES) return fail(c, 413, 'payload_too_large');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return fail(c, 400, 'invalid_json');
    }
    const parsed = leadInput.safeParse(json);
    if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? 'body')))];
      return fail(c, 422, 'validation_failed', { fields });
    }
    const input = parsed.data;

    // 4. honeypot: pretend success, store nothing
    if (input['bot-field']) {
      c.set('outcome', 'honeypot');
      return c.json(
        { ok: true, reference: referenceFromKey(input.idempotency_key), stored: 'database' },
        201,
        NO_STORE,
      );
    }

    // 5. soft Turnstile check: only labels the lead, never blocks it
    let verification: 'verified' | 'unverified' = 'unverified';
    try {
      verification = (await deps.verifyTurnstile(input.turnstile_token, ip)) === 'pass' ? 'verified' : 'unverified';
    } catch {
      verification = 'unverified';
    }

    // 6 and 7. map and store
    const row = await toLeadRow(input, verification);
    try {
      const res = await withTimeout(deps.createLead(row), deps.dbTimeoutMs ?? 5000);
      if (res.inserted) {
        c.set('outcome', verification === 'verified' ? 'created' : 'created_unverified');
        return c.json({ ok: true, reference: res.reference, stored: 'database' }, 201, NO_STORE);
      }
      c.set('outcome', 'duplicate_request');
      return c.json(
        { ok: true, reference: res.reference, stored: 'database', duplicate_request: true },
        200,
        NO_STORE,
      );
    } catch (e) {
      // honest failure: never claim it was saved
      return fail(c, 503, e instanceof Timeout ? 'db_timeout' : 'db_error', {
        message: 'temporarily_unavailable',
      });
    }
  });

  app.notFound((c) => c.json({ ok: false, code: 'not_found' }, 404, NO_STORE));
  app.onError((_err, c) => {
    c.set('outcome', 'internal_error');
    return c.json({ ok: false, code: 'internal_error' }, 500, NO_STORE);
  });

  return app;
}
