// Google Analytics 4 settings (owners only). The owner pastes the Google tag Google gives them (or just the measurement id, G-XXXXXXXXXX);
// only the measurement id is taken from it. The website loads Google's standard tag for that id itself, so pasted code is never put on a page.

export interface PastedAnalytics {
  /** The measurement id found in what was pasted, or null. */
  id: string | null;
  /** A reason to stop (nothing is saved). */
  problem: string | null;
  /** Things in the paste that are ignored, in plain words. */
  notes: string[];
}

export const GA_ID = /^G-[A-Z0-9]{6,14}$/;
const FOUND = /\bG-[A-Z0-9]{6,14}\b/g;

export function parseAnalyticsCode(raw: string): PastedAnalytics {
  const text = raw.trim();
  if (!text) return { id: null, problem: null, notes: [] };
  if (GA_ID.test(text.toUpperCase())) return { id: text.toUpperCase(), problem: null, notes: [] };
  const ids = new Set<string>(text.match(FOUND) ?? []);
  if (ids.size === 0 && /\bGTM-[A-Z0-9]{4,12}\b/.test(text)) {
    return { id: null, problem: 'That is a Google Tag Manager code (GTM-…). Tag Manager is already on the website and is kept for Google Ads. Here, paste the Google Analytics measurement id: it starts with G- (Analytics, Admin, Data streams, your website).', notes: [] };
  }
  if (ids.size === 0) {
    const legacy = /\bUA-\d{4,10}-\d{1,3}\b/.test(text);
    return {
      id: null,
      problem: legacy
        ? 'That is an old Universal Analytics id (UA-…), which Google switched off in 2023. Use the Google Analytics 4 measurement id that starts with G-.'
        : 'No measurement id found. In Google Analytics open Admin, Data streams, your website, and copy the Measurement ID (it starts with G-), or paste the whole Google tag.',
      notes: [],
    };
  }
  if (ids.size > 1) return { id: null, problem: `What you pasted holds ${ids.size} different measurement ids. Paste the tag for one Google Analytics property.`, notes: [] };
  const notes: string[] = [];
  const hosts = [...text.matchAll(/<script[^>]*\ssrc\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]!);
  if (hosts.some((h) => !/^(https?:)?\/\/www\.googletagmanager\.com\//i.test(h))) notes.push('Scripts from other places in what you pasted are ignored.');
  if (/\bAW-\d{6,}\b/.test(text)) notes.push('The Google Ads id (AW-…) in what you pasted is ignored: Google Ads conversions stay in Tag Manager.');
  notes.push('Only the measurement id is used. The website loads Google’s standard tag for it, so nothing else you pasted goes on a page.');
  return { id: [...ids][0]!, problem: null, notes };
}

export function analyticsFormProblems(v: { id: string | null; enabled: boolean }): string[] {
  return v.enabled && !v.id ? ['Paste the Google Analytics tag (or its measurement id, G-…) before switching it on.'] : [];
}

/** The events the website sends to Google Analytics, in words, for the screen. */
export const GA_EVENTS: { name: string; when: string; key?: boolean }[] = [
  { name: 'page_view', when: 'Every page, on every visit (sent by the Google tag itself).' },
  { name: 'view_item', when: 'A service page is opened (which service).' },
  { name: 'generate_lead', when: 'An enquiry is sent: the enquiry form, or the offer page quiz with a phone number.', key: true },
  { name: 'whatsapp_click', when: 'Someone taps a WhatsApp link.', key: true },
  { name: 'phone_click', when: 'Someone taps a phone number.', key: true },
  { name: 'offer_whatsapp_send', when: 'Someone presses “Send on WhatsApp” in the offer page quiz.', key: true },
  { name: 'enquiry_form_started', when: 'Someone starts typing in the enquiry form.' },
  { name: 'offer_quiz_step', when: 'The offer page quiz moves to the next question.' },
  { name: 'promotion_clicked', when: 'A promotion is clicked.' },
];
