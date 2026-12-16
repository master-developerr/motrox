import { z } from 'zod';

/**
 * Rule: the backend must accept anything the website form accepts.
 * The browser only requires a non-empty name and a phone with at least 7 digits.
 * Everything else is optional, trimmed, truncated and never rejected.
 */

const optionalText = (max: number) =>
  z
    .string()
    .catch('')
    .transform((v) => {
      const t = v.trim();
      return t === '' ? undefined : t.slice(0, max);
    })
    .optional();

export const CONTACT_PREF_MAP = {
  WhatsApp: 'whatsapp',
  Call: 'call',
  Email: 'email',
} as const;

const digits = (v: string) => v.replace(/\D/g, '');

/**
 * Shorten a phone number to the database limit (40) without ever losing the number itself.
 * Cutting at 40 characters is fine when the digits are within them. If the digits sit later
 * (a very long note before the number), keep only a leading "+" and the digits, so the
 * database rule of at least 7 digits still holds and the enquiry is never rejected.
 */
export function fitPhone(v: string): string {
  const cut = v.slice(0, 40);
  if (digits(cut).length >= 7) return cut;
  return ((v.trimStart().startsWith('+') ? '+' : '') + digits(v)).slice(0, 40);
}

export const attributionInput = z
  .object({
    landing_page: optionalText(500),
    referrer: optionalText(500),
    utm_source: optionalText(255),
    utm_medium: optionalText(255),
    utm_campaign: optionalText(255),
    utm_term: optionalText(255),
    utm_content: optionalText(255),
    gclid: optionalText(255),
    gbraid: optionalText(255),
    wbraid: optionalText(255),
    fbclid: optionalText(255),
  })
  .partial()
  .catch({});

export const leadInput = z.object({
  // field names are the website form's own names
  name: z
    .string()
    .trim()
    .min(1, 'Please add your name.')
    .transform((v) => v.slice(0, 150)),
  phone: z
    .string()
    .trim()
    .refine((v) => digits(v).length >= 7, 'Please add a number we can reach you on.')
    .transform(fitPhone),
  email: optionalText(255),
  car: optionalText(150),
  service: optionalText(120),
  message: optionalText(4000),
  contact_pref: z.enum(['WhatsApp', 'Call', 'Email']).catch('WhatsApp'),
  page: optionalText(200),
  form_variant: z.enum(['inline', 'dialog']).optional().catch(undefined),
  attribution: attributionInput,
  'bot-field': z.string().optional().catch(undefined), // honeypot
  idempotency_key: z.uuid(),
  turnstile_token: z.string().max(4096).optional().catch(undefined),
  // Meta (Facebook and Instagram) browser identifiers, sent only while the pixel runs; used for the server-side Conversions API copy
  fbp: z.string().regex(/^fb\.[0-2]\.\d{10,16}\.\d{5,20}$/).optional().catch(undefined),
  fbc: z.string().regex(/^fb\.[0-2]\.\d{10,16}\.[A-Za-z0-9_-]{10,200}$/).optional().catch(undefined),
  // true when the visitor pressed "No thanks" or sends Global Privacy Control: the enquiry is then kept out of advertising reports
  ads_denied: z.boolean().optional().catch(undefined),
});

export type LeadInput = z.infer<typeof leadInput>;

/** Reference shown to the customer and added to the WhatsApp text. Derived, never trusted from the client. */
export function referenceFromKey(idempotencyKey: string): string {
  return 'MX-' + idempotencyKey.replace(/-/g, '').slice(0, 8).toUpperCase();
}

export type Verification = 'verified' | 'unverified';

/** The exact JSON shape passed to the database function create_lead(). */
export interface LeadRow {
  client_reference: string;
  name: string;
  phone: string;
  email?: string;
  vehicle?: string;
  service_requested?: string;
  message?: string;
  contact_pref: 'whatsapp' | 'call' | 'email';
  source_page?: string;
  form_variant?: 'inline' | 'dialog';
  landing_page?: string;
  referrer?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
  fbclid?: string;
  verification: Verification;
  idempotency_key_hash: string;
}

export async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function toLeadRow(input: LeadInput, verification: Verification): Promise<LeadRow> {
  const a = input.attribution ?? {};
  const row: LeadRow = {
    client_reference: referenceFromKey(input.idempotency_key),
    name: input.name,
    phone: input.phone,
    contact_pref: CONTACT_PREF_MAP[input.contact_pref],
    verification,
    idempotency_key_hash: await sha256Hex(input.idempotency_key),
  };
  const optional: Partial<LeadRow> = {
    email: input.email,
    vehicle: input.car,
    service_requested: input.service,
    message: input.message,
    source_page: input.page,
    form_variant: input.form_variant,
    landing_page: a.landing_page,
    referrer: a.referrer,
    utm_source: a.utm_source,
    utm_medium: a.utm_medium,
    utm_campaign: a.utm_campaign,
    utm_term: a.utm_term,
    utm_content: a.utm_content,
    gclid: a.gclid,
    gbraid: a.gbraid,
    wbraid: a.wbraid,
    fbclid: a.fbclid,
  };
  for (const [k, v] of Object.entries(optional)) {
    if (v !== undefined) (row as unknown as Record<string, unknown>)[k] = v;
  }
  return row;
}

// ---------------------------------------------------------------------------------------------------------
// Live capture: what a visitor has typed so far, saved while they type (even if they never send the form).
// ---------------------------------------------------------------------------------------------------------

/** Same fields as the enquiry, but nothing is required: an entry is kept when there is a phone or an email. */
export const captureInput = z.object({
  name: optionalText(150),
  phone: optionalText(40),
  email: optionalText(255),
  car: optionalText(150),
  service: optionalText(120),
  message: optionalText(4000),
  contact_pref: z.enum(['WhatsApp', 'Call', 'Email']).catch('WhatsApp'),
  page: optionalText(200),
  form_variant: z.enum(['inline', 'dialog']).optional().catch(undefined),
  attribution: attributionInput,
  'bot-field': z.string().optional().catch(undefined),
  idempotency_key: z.uuid(),
});

export type CaptureInput = z.infer<typeof captureInput>;

/** An entry is only worth keeping when there is a way to reach the person: a real-looking phone or email. */
export function captureQualifies(i: { phone?: string; email?: string }): boolean {
  if (i.phone && digits(i.phone).length >= 7) return true;
  return !!i.email && /^\S+@\S+\.\S+$/.test(i.email);
}

/** The JSON shape passed to the database function record_capture(). */
export interface CaptureRow {
  key_hash: string;
  client_reference: string;
  status: 'unfinished' | 'submitted';
  name?: string;
  phone?: string;
  email?: string;
  vehicle?: string;
  service_requested?: string;
  message?: string;
  contact_pref?: 'whatsapp' | 'call' | 'email';
  source_page?: string;
  form_variant?: 'inline' | 'dialog';
  landing_page?: string;
  referrer?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
  fbclid?: string;
  ip_address?: string;
  country?: string;
}

/** Works for both an unfinished entry (CaptureInput) and a sent enquiry (LeadInput). */
export async function toCaptureRow(
  input: Omit<CaptureInput, 'bot-field'> | Omit<LeadInput, 'bot-field' | 'turnstile_token'>,
  meta: { status: 'unfinished' | 'submitted'; ip?: string; country?: string },
): Promise<CaptureRow> {
  const a = input.attribution ?? {};
  const row: CaptureRow = {
    key_hash: await sha256Hex(input.idempotency_key),
    client_reference: referenceFromKey(input.idempotency_key),
    status: meta.status,
  };
  const optional: Partial<CaptureRow> = {
    name: input.name,
    phone: input.phone,
    email: input.email,
    vehicle: input.car,
    service_requested: input.service,
    message: input.message,
    contact_pref: CONTACT_PREF_MAP[input.contact_pref],
    source_page: input.page,
    form_variant: input.form_variant,
    landing_page: a.landing_page,
    referrer: a.referrer,
    utm_source: a.utm_source,
    utm_medium: a.utm_medium,
    utm_campaign: a.utm_campaign,
    utm_term: a.utm_term,
    utm_content: a.utm_content,
    gclid: a.gclid,
    gbraid: a.gbraid,
    wbraid: a.wbraid,
    fbclid: a.fbclid,
    ip_address: meta.ip?.slice(0, 64),
    country: meta.country?.slice(0, 8),
  };
  for (const [k, v] of Object.entries(optional)) {
    if (v !== undefined && v !== '') (row as unknown as Record<string, unknown>)[k] = v;
  }
  return row;
}

// ---------------------------------------------------------------------------------------------------------
// Contact taps: a tap on a phone (tel:) or WhatsApp button, logged by our own server (never a name or a number).
// ---------------------------------------------------------------------------------------------------------

export const tapInput = z.object({
  kind: z.enum(['phone', 'whatsapp']),
  location: optionalText(60),
  page: optionalText(200),
  attribution: attributionInput,
});

export type TapInput = z.infer<typeof tapInput>;

/** The JSON shape passed to the database function record_tap(). */
export interface TapRow {
  kind: 'phone' | 'whatsapp';
  location?: string;
  page?: string;
  device: 'mobile' | 'desktop';
  landing_page?: string;
  referrer?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
  fbclid?: string;
  ip_address?: string;
  country?: string;
}

/** `userAgent` is only used to tell a phone from a computer; it is never stored. */
export function toTapRow(input: TapInput, meta: { ip?: string; country?: string; userAgent?: string }): TapRow {
  const a = input.attribution ?? {};
  const row: TapRow = { kind: input.kind, device: /mobi|android|iphone|ipad/i.test(meta.userAgent ?? '') ? 'mobile' : 'desktop' };
  const optional: Partial<TapRow> = {
    location: input.location,
    page: input.page,
    landing_page: a.landing_page,
    referrer: a.referrer,
    utm_source: a.utm_source,
    utm_medium: a.utm_medium,
    utm_campaign: a.utm_campaign,
    utm_term: a.utm_term,
    utm_content: a.utm_content,
    gclid: a.gclid,
    gbraid: a.gbraid,
    wbraid: a.wbraid,
    fbclid: a.fbclid,
    ip_address: meta.ip?.slice(0, 64),
    country: meta.country?.slice(0, 8),
  };
  for (const [k, v] of Object.entries(optional)) {
    if (v !== undefined && v !== '') (row as unknown as Record<string, unknown>)[k] = v;
  }
  return row;
}
