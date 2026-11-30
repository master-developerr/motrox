/**
 * Meta Conversions API (server-side events). When an enquiry is saved, the Worker also tells Meta about it, so ad results stay
 * accurate when a browser blocks the pixel. The browser's pixel sends the same Lead with the same event id (the enquiry
 * reference, "MX-XXXXXXXX"); Meta counts the pair once (deduplication on event name + event id).
 *
 *  - Best effort: it runs after the answer to the browser, with a short timeout, and can never delay, change or fail an enquiry.
 *  - Customer details are scrambled (SHA-256, as Meta requires) before they leave; nothing personal is logged.
 *  - The access token is a Worker secret (META_CAPI_TOKEN). The pixel id and test event code come from the admin's settings.
 *  - An enquiry from a visitor who pressed "No thanks" (or sends Global Privacy Control) is not sent.
 */

export interface MetaConfig {
  pixelId: string;
  /** From Meta's Test Events screen; makes events show up there instead of in reports. Absent in normal use. */
  testEventCode?: string;
}

export interface MetaLeadEvent {
  /** The enquiry reference: the event id shared with the browser pixel. */
  eventId: string;
  /** Unix seconds. */
  eventTime: number;
  /** The page the enquiry was sent from. */
  sourceUrl?: string;
  name: string;
  phone: string;
  email?: string;
  service?: string;
  formVariant?: string;
  ip?: string;
  userAgent?: string;
  fbp?: string;
  fbc?: string;
}

export interface MetaDeps {
  /** Worker secret META_CAPI_TOKEN. */
  token?: string;
  config(): Promise<MetaConfig | null>;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** Records the result for the admin (system_heartbeats 'meta_capi'). */
  heartbeat(detail: Record<string, unknown>): Promise<void>;
  log(event: Record<string, unknown>): void;
  now?: () => number;
  timeoutMs?: number;
  apiVersion?: string;
}

export type MetaResult = 'sent' | 'not_configured' | 'no_token' | 'failed';

export async function sha256Hex(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Digits with the country code and no plus (UAE numbers written with a leading 0 get 971); '' when it is not a real number. */
export function phoneDigits(phone: string | null | undefined): string {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = '971' + d.slice(1);
  return d.length >= 8 && d.length <= 15 ? d : '';
}

const nameKey = (s: string) => s.normalize('NFC').trim().toLowerCase().replace(/[\p{P}\p{S}]/gu, '');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** The offer page fills this in when the visitor gave a number but no name: it is not a name, so it is not sent. */
const PLACEHOLDER_NAME = /^offer page visitor/i;

/** The body of one Conversions API request. Everything about the customer is hashed, except what Meta needs as it is (IP, browser, fbp, fbc). */
export async function buildPayload(ev: MetaLeadEvent, cfg: MetaConfig): Promise<Record<string, unknown>> {
  const user: Record<string, unknown> = {};
  const email = ev.email?.trim().toLowerCase();
  if (email && EMAIL.test(email)) user.em = [await sha256Hex(email)];
  const phone = phoneDigits(ev.phone);
  if (phone) user.ph = [await sha256Hex(phone)];
  if (ev.name && !PLACEHOLDER_NAME.test(ev.name.trim())) {
    const parts = ev.name.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    const first = nameKey(parts[0] ?? '');
    const last = nameKey(parts.slice(1).join(' '));
    if (first) user.fn = [await sha256Hex(first)];
    if (last) user.ln = [await sha256Hex(last)];
  }
  user.country = [await sha256Hex('ae')];
  user.external_id = [await sha256Hex(ev.eventId)];
  if (ev.ip) user.client_ip_address = ev.ip;
  if (ev.userAgent) user.client_user_agent = ev.userAgent.slice(0, 500);
  if (ev.fbp) user.fbp = ev.fbp;
  if (ev.fbc) user.fbc = ev.fbc;

  const custom: Record<string, unknown> = { content_category: 'enquiry' };
  if (ev.service) custom.content_name = ev.service.slice(0, 120);
  if (ev.formVariant) custom.form_variant = ev.formVariant;

  const event: Record<string, unknown> = {
    event_name: 'Lead',
    event_time: ev.eventTime,
    event_id: ev.eventId,
    action_source: 'website',
    user_data: user,
    custom_data: custom,
  };
  if (ev.sourceUrl) event.event_source_url = ev.sourceUrl;
  return { data: [event], ...(cfg.testEventCode ? { test_event_code: cfg.testEventCode } : {}) };
}

/** Sends one Lead. Never throws. */
export async function sendLead(deps: MetaDeps, ev: MetaLeadEvent): Promise<MetaResult> {
  const now = deps.now ?? Date.now;
  let cfg: MetaConfig | null = null;
  try {
    cfg = await deps.config();
  } catch {
    cfg = null;
  }
  if (!cfg) return 'not_configured';

  const record = async (detail: Record<string, unknown>) => {
    try {
      await deps.heartbeat({ ...detail, at: new Date(now()).toISOString() });
    } catch {
      /* the log line below is the fallback */
    }
  };
  if (!deps.token) {
    await record({ ok: false, reason: 'no_token' });
    deps.log({ job: 'meta_capi', outcome: 'no_token' });
    return 'no_token';
  }

  try {
    const body = { ...(await buildPayload(ev, cfg)), access_token: deps.token };
    const res = await deps.fetch(`https://graph.facebook.com/${deps.apiVersion ?? 'v21.0'}/${cfg.pixelId}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(deps.timeoutMs ?? 5000),
    });
    if (res.ok) {
      await record({ ok: true, status: res.status, test: !!cfg.testEventCode });
      deps.log({ job: 'meta_capi', outcome: 'sent', status: res.status });
      return 'sent';
    }
    // Meta says why in its error: keep only its numeric code, never the text or anything we sent
    let code: number | undefined;
    try {
      const j = (await res.json()) as { error?: { code?: unknown } };
      if (typeof j.error?.code === 'number') code = j.error.code;
    } catch {
      /* no body */
    }
    await record({ ok: false, status: res.status, reason: `http_${res.status}`, ...(code !== undefined ? { code } : {}) });
    deps.log({ job: 'meta_capi', outcome: 'http_error', status: res.status, code });
    return 'failed';
  } catch {
    await record({ ok: false, reason: 'network' });
    deps.log({ job: 'meta_capi', outcome: 'network' });
    return 'failed';
  }
}
