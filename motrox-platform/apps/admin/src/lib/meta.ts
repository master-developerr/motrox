// Meta Pixel settings (owners only). The owner pastes the "base code" Meta gives them; only the pixel id is taken from it.
// The website loads Meta's standard pixel for that id itself, so pasted code is never put on a page.

export interface PastedPixel {
  /** The pixel id found in what was pasted, or null. */
  id: string | null;
  /** A reason to stop (nothing is saved). */
  problem: string | null;
  /** Things in the paste that are ignored, in plain words. */
  notes: string[];
}

const ID = /^[0-9]{10,20}$/;
const INIT = /fbq\(\s*['"]init['"]\s*,\s*['"]?([0-9]{10,20})['"]?/g;
const NOSCRIPT = /facebook\.com\/tr\?[^"'<>\s]*?\bid=([0-9]{10,20})/g;
// Meta access tokens (Conversions API) start with "EAA". They are secrets and must never be pasted into the admin.
const TOKEN = /\bEAA[A-Za-z0-9]{20,}/;

export function parsePixelCode(raw: string): PastedPixel {
  const text = raw.trim();
  if (!text) return { id: null, problem: null, notes: [] };
  if (TOKEN.test(text)) {
    return { id: null, problem: 'That looks like an access token, which is a secret. Do not paste it here: it is set on the server (see "Server-side events" below).', notes: [] };
  }
  if (ID.test(text)) return { id: text, problem: null, notes: [] };
  const ids = new Set<string>();
  for (const m of text.matchAll(INIT)) ids.add(m[1]!);
  for (const m of text.matchAll(NOSCRIPT)) ids.add(m[1]!);
  if (ids.size === 0) {
    return { id: null, problem: 'No Pixel ID found. Paste the whole code from Meta (Events Manager, your pixel, Set up, Install code manually), or just the Pixel ID: a number of 15 or 16 digits.', notes: [] };
  }
  if (ids.size > 1) return { id: null, problem: `The code holds ${ids.size} different Pixel IDs. Paste the code for one pixel.`, notes: [] };
  const notes: string[] = [];
  const hosts = [...text.matchAll(/<script[^>]*\ssrc\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]!);
  if (hosts.some((h) => !/^(https?:)?\/\/connect\.facebook\.net\//i.test(h))) notes.push('Scripts from other places in what you pasted are ignored.');
  notes.push('Only the Pixel ID is used. The website loads Meta’s standard pixel for it, so nothing else you pasted goes on a page.');
  return { id: [...ids][0]!, problem: null, notes };
}

export interface CapiBeat { last_at: string; detail: { ok?: boolean; status?: number; reason?: string; code?: number; test?: boolean } }

export type CapiLevel = 'none' | 'ok' | 'test' | 'bad';

/** What the owner should read about the server-side (Conversions API) events. */
export function capiStatus(beat: CapiBeat | null | undefined, now: number = Date.now()): { level: CapiLevel; text: string } {
  if (!beat) return { level: 'none', text: 'No server-side event has been sent yet. One is sent for each enquiry once the access token is set.' };
  const d = beat.detail ?? {};
  const ago = agoText(now - Date.parse(beat.last_at));
  if (d.ok) return d.test ? { level: 'test', text: `The last event reached Meta ${ago} (test mode: it shows on Meta’s Test events screen, not in reports).` } : { level: 'ok', text: `Working: the last event reached Meta ${ago}.` };
  if (d.reason === 'no_token') return { level: 'bad', text: `An enquiry came in ${ago} but the access token is not set on the server, so nothing was sent. Follow the steps below.` };
  if (d.code === 190 || d.code === 102) return { level: 'bad', text: `Meta refused the access token ${ago} (code ${d.code}). Create a new token and set it again.` };
  if (d.status && d.status >= 400) return { level: 'bad', text: `Meta refused the last event ${ago} (HTTP ${d.status}${d.code ? `, code ${d.code}` : ''}). Check the Pixel ID and the token belong to the same pixel.` };
  return { level: 'bad', text: `The last event could not reach Meta ${ago} (network problem). It is tried again with the next enquiry.` };
}

function agoText(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} ${m === 1 ? 'minute' : 'minutes'} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} ${h === 1 ? 'hour' : 'hours'} ago`;
  return `${Math.round(h / 24)} days ago`;
}

export const TEST_CODE = /^TEST[A-Z0-9]{1,20}$/;

export function metaFormProblems(v: { id: string | null; enabled: boolean; testCode: string }): string[] {
  const out: string[] = [];
  if (v.enabled && !v.id) out.push('Paste the Meta Pixel code (or its Pixel ID) before switching the pixel on.');
  const code = v.testCode.trim();
  if (code && !TEST_CODE.test(code)) out.push('The test event code looks like TEST12345 (letters and numbers, starting with TEST).');
  return out;
}

/** The events the website sends, in words, for the screen. */
export const META_EVENTS: { name: string; when: string; server?: boolean }[] = [
  { name: 'PageView', when: 'Every page, on every visit.' },
  { name: 'ViewContent', when: 'A service page is opened (which service).' },
  { name: 'Lead', when: 'An enquiry is sent (the form, or the offer page quiz with a phone number). Also sent from the server with the same id, so Meta counts it once.', server: true },
  { name: 'Contact', when: 'Someone taps a WhatsApp or phone link, or the WhatsApp button on the offer page quiz.' },
  { name: 'EnquiryFormStarted', when: 'Someone starts typing in the enquiry form (custom event).' },
  { name: 'OfferQuizStep', when: 'The offer page quiz moves to the next question (custom event).' },
  { name: 'PromotionClicked', when: 'A promotion is clicked (custom event).' },
];
