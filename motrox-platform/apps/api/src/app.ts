import { Hono } from 'hono';
import {
  captureInput,
  captureQualifies,
  leadInput,
  referenceFromKey,
  tapInput,
  toCaptureRow,
  toLeadRow,
  toTapRow,
  type CaptureRow,
  type LeadRow,
  type TapRow,
} from '@motrox/shared';
import { registerContentRoutes, type ContentDeps } from './content';
import { registerMediaRoutes, type MediaDeps } from './media';
import type { MetaLeadEvent } from './meta';
import { Timeout, withTimeout } from './util';

/** Everything the app needs from the outside world, so tests can replace it. */
export interface Deps extends ContentDeps {
  /** The photo and video library (Phase 13). Absent until the storage bucket is connected. */
  media?: MediaDeps;
  allowedOrigins: string[];
  /** Calls the database function create_lead(). Throws on database failure. */
  createLead(row: LeadRow): Promise<{ reference: string; inserted: boolean }>;
  /** 'pass' | 'fail' | 'missing'. Soft check: never blocks a lead. */
  verifyTurnstile(token: string | undefined, ip: string | undefined): Promise<'pass' | 'fail' | 'missing'>;
  /** true = request allowed. */
  rateLimit(key: string): Promise<boolean>;
  /** Separate, roomier limit for live-capture updates (a person typing sends several). true = allowed. */
  captureRateLimit(key: string): Promise<boolean>;
  /** Meta Conversions API (server-side Lead event). Absent until configured. Best effort: it never delays or changes an enquiry's answer. */
  meta?: { lead(event: MetaLeadEvent): Promise<unknown> };
  /** Calls the database function record_capture(). Throws on database failure. */
  recordCapture(row: CaptureRow): Promise<{ inserted: boolean; limited: boolean }>;
  /** Calls the database function record_tap(). Returns true when a row was added (false = a repeat or over the hourly limit). Throws on database failure. */
  recordTap(row: TapRow): Promise<boolean>;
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

/** The address of the page an enquiry was sent from, for Meta's event source. Only a plain page path is used. */
export function pageUrl(origin: string, page: string | undefined): string {
  const p = (page ?? '').replace(/(^|\/)index\.html$/, '$1');
  return /^[A-Za-z0-9._/-]{0,200}$/.test(p) && !p.includes('..') ? `${origin}/${p.replace(/^\//, '')}` : `${origin}/`;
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
    const isMedia = c.req.path.startsWith('/api/v1/media');
    if (origin && (deps.allowedOrigins.includes(origin) || (isMedia && (deps.media?.adminOrigins ?? []).includes(origin)))) {
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Vary', 'Origin');
      c.header('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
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

    // 2. rate limit per IP (the IP is a limiter key; it is also stored with the entry, see record_capture)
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

    // The server-side copy for Meta's Conversions API, after the answer is on its way. The event id is the enquiry reference, the same one
    // the browser pixel uses, so Meta counts the pair once. Skipped for a visitor who said no to advertising measurement.
    const sendToMeta = (reference: string) => {
      if (!deps.meta || input.ads_denied) return;
      const sent = deps.meta
        .lead({
          eventId: reference,
          eventTime: Math.floor(Date.now() / 1000),
          sourceUrl: pageUrl(origin, input.page),
          name: input.name,
          phone: input.phone,
          email: input.email,
          service: input.service,
          formVariant: input.form_variant,
          ip,
          userAgent: c.req.header('User-Agent') ?? undefined,
          fbp: input.fbp,
          fbc: input.fbc,
        })
        .catch(() => undefined);
      try {
        c.executionCtx.waitUntil(sent);
      } catch {
        /* no execution context (tests, local runs) */
      }
    };
    try {
      const res = await withTimeout(deps.createLead(row), deps.dbTimeoutMs ?? 5000);
      // Mark the matching live-capture entry as sent and keep the visitor's IP with it. Best effort: it can
      // never change the answer to the browser, and it runs after the response where the platform allows.
      const mark = toCaptureRow(input, { status: 'submitted', ip, country: c.req.header('CF-IPCountry') ?? undefined })
        .then((r) => withTimeout(deps.recordCapture(r), deps.dbTimeoutMs ?? 5000))
        .catch(() => undefined);
      try {
        c.executionCtx.waitUntil(mark);
      } catch {
        await mark; // no execution context (tests, local runs)
      }
      if (res.inserted) {
        sendToMeta(res.reference); /* only a new enquiry: a repeat of the same one never sends again */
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
      // The database could not take it. There is no second copy (the lead inbox was removed on Dec 5, 2026): answer with an
      // honest failure and never claim it was saved. The website keeps the typed details and the visitor can try again.
      return fail(c, 503, e instanceof Timeout ? 'db_timeout' : 'db_error', {
        message: 'temporarily_unavailable',
      });
    }
  });

  // Live capture: the website sends what has been typed so far (debounced), even if the form is never sent.
  // Best effort and silent for the visitor: it never blocks, delays or changes the WhatsApp hand-off.
  app.post('/api/v1/captures', async (c) => {
    const origin = c.req.header('Origin');
    if (!origin || !deps.allowedOrigins.includes(origin)) return fail(c, 403, 'origin_not_allowed');
    if (Number(c.req.header('Content-Length') ?? 0) > MAX_BODY_BYTES) return fail(c, 413, 'payload_too_large');

    const ip = c.req.header('CF-Connecting-IP') ?? undefined;
    if (!(await deps.captureRateLimit(ip ?? 'unknown'))) return fail(c, 429, 'rate_limited');

    const text = await c.req.text();
    if (text.length > MAX_BODY_BYTES) return fail(c, 413, 'payload_too_large');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return fail(c, 400, 'invalid_json');
    }
    const parsed = captureInput.safeParse(json);
    if (!parsed.success) return fail(c, 422, 'validation_failed', { fields: ['idempotency_key'] });
    const input = parsed.data;

    // honeypot, or nothing reachable typed yet: acknowledge and keep nothing
    if (input['bot-field'] || !captureQualifies(input)) {
      c.set('outcome', input['bot-field'] ? 'honeypot' : 'capture_skipped');
      return c.json({ ok: true, stored: 'skipped' }, 202, NO_STORE);
    }

    try {
      const row = await toCaptureRow(input, { status: 'unfinished', ip, country: c.req.header('CF-IPCountry') ?? undefined });
      const res = await withTimeout(deps.recordCapture(row), deps.dbTimeoutMs ?? 5000);
      if (res.limited) return fail(c, 429, 'rate_limited');
      c.set('outcome', res.inserted ? 'capture_created' : 'capture_updated');
      return c.json({ ok: true, stored: 'capture' }, res.inserted ? 201 : 200, NO_STORE);
    } catch (e) {
      return fail(c, 503, e instanceof Timeout ? 'db_timeout' : 'db_error', { message: 'temporarily_unavailable' });
    }
  });

  // Contact taps: the website reports a tap on a phone or WhatsApp button, so our own database can count them.
  // Best effort and silent for the visitor: it never blocks or delays the call or the WhatsApp hand-off.
  app.post('/api/v1/taps', async (c) => {
    const origin = c.req.header('Origin');
    if (!origin || !deps.allowedOrigins.includes(origin)) return fail(c, 403, 'origin_not_allowed');
    if (Number(c.req.header('Content-Length') ?? 0) > MAX_BODY_BYTES) return fail(c, 413, 'payload_too_large');

    const ip = c.req.header('CF-Connecting-IP') ?? undefined;
    if (!(await deps.captureRateLimit(ip ?? 'unknown'))) return fail(c, 429, 'rate_limited');

    const text = await c.req.text();
    if (text.length > MAX_BODY_BYTES) return fail(c, 413, 'payload_too_large');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return fail(c, 400, 'invalid_json');
    }
    const parsed = tapInput.safeParse(json);
    if (!parsed.success) return fail(c, 422, 'validation_failed', { fields: ['kind'] });

    try {
      const row = toTapRow(parsed.data, {
        ip,
        country: c.req.header('CF-IPCountry') ?? undefined,
        userAgent: c.req.header('User-Agent') ?? undefined,
      });
      const added = await withTimeout(deps.recordTap(row), deps.dbTimeoutMs ?? 5000);
      c.set('outcome', added ? 'tap_created' : 'tap_ignored');
      return c.json({ ok: true, stored: added ? 'tap' : 'ignored' }, added ? 201 : 200, NO_STORE);
    } catch (e) {
      return fail(c, 503, e instanceof Timeout ? 'db_timeout' : 'db_error', { message: 'temporarily_unavailable' });
    }
  });

  registerContentRoutes(app, deps);
  registerMediaRoutes(app, deps.media, deps.dbTimeoutMs ?? 5000);

  app.notFound((c) => c.json({ ok: false, code: 'not_found' }, 404, NO_STORE));
  app.onError((_err, c) => {
    c.set('outcome', 'internal_error');
    return c.json({ ok: false, code: 'internal_error' }, 500, NO_STORE);
  });

  return app;
}
