// The Meta Pixel in assets/js/tracking.js: when it loads, what it sends, what it never sends, and the shared event id.
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const trackingJs = read('assets/js/tracking.js');
const siteJs = read('assets/js/site.js');
const homeHtml = read('index.html');
const ID = '1234567890123456';

function boot({ cfg = {}, url = 'https://www.example-motrox.test/', saved, gpc = false, cookies = '', html = '<!doctype html><body><main></main></body>' } = {}) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.fetch = vi.fn(() => Promise.resolve({ ok: true, status: 200 }));
  if (gpc) Object.defineProperty(w.navigator, 'globalPrivacyControl', { value: true });
  if (saved) w.localStorage.setItem('mx-consent', JSON.stringify({ v: saved, t: Date.now() }));
  if (cookies) for (const c of cookies.split(';')) w.document.cookie = c.trim();
  const config = { tracking: { metaPixelId: ID, metaWaitConsent: false, metaHosts: ['www.example-motrox.test'], gtmHosts: [], hosts: [], gtmId: '', posthogKey: '', clarityId: '', ...cfg } };
  w.MOTROX_CONFIG = config;
  w.eval(trackingJs);
  const calls = () => (w.fbq && w.fbq.queue ? Array.from(w.fbq.queue, (a) => Array.from(a)) : []);
  const scripts = () => [...w.document.querySelectorAll('script[src]')].map((s) => s.src);
  const press = (what) => w.document.querySelector(`button[data-mx="${what}"]`).click();
  return { w, calls, scripts, press, d: w.document };
}

describe('when the pixel loads', () => {
  it('does nothing without a pixel id, or on an address that is not listed', () => {
    const a = boot({ cfg: { metaPixelId: '' } });
    expect(a.w.fbq).toBeUndefined();
    const b = boot({ url: 'https://other.example/' });
    expect(b.w.fbq).toBeUndefined();
    expect(b.scripts()).toEqual([]);
  });
  it('ignores an id that is not 10 to 20 digits (nothing pasted can become code)', () => {
    for (const bad of ['abc', '123', "1234567890'); alert(1);//", '1'.repeat(21)]) expect(boot({ cfg: { metaPixelId: bad } }).w.fbq).toBeUndefined();
  });
  it('set not to wait: loads at once, with no automatic events, and sends the page view', () => {
    const s = boot();
    expect(s.scripts()).toEqual(['https://connect.facebook.net/en_US/fbevents.js']);
    expect(s.calls()).toEqual([['set', 'autoConfig', false, ID], ['init', ID], ['track', 'PageView']]);
  });
  it('set not to wait: it still stays off for a visitor who said No thanks earlier, or sends Global Privacy Control', () => {
    expect(boot({ saved: 'denied' }).w.fbq).toBeUndefined();
    expect(boot({ gpc: true }).w.fbq).toBeUndefined();
  });
  it('set not to wait: a visitor who accepted earlier gets it too (once)', () => {
    const s = boot({ saved: 'granted' });
    expect(s.calls().filter((c) => c[0] === 'init')).toHaveLength(1);
    expect(s.scripts()).toHaveLength(1);
  });
  it('set to wait: nothing loads until Accept, then it loads and sends the page view', () => {
    const s = boot({ cfg: { metaWaitConsent: true } });
    expect(s.w.fbq).toBeUndefined();
    expect(s.scripts()).toEqual([]);
    s.press('yes');
    expect(s.calls()).toEqual([['set', 'autoConfig', false, ID], ['init', ID], ['track', 'PageView']]);
  });
  it('set to wait: No thanks means it never loads', () => {
    const s = boot({ cfg: { metaWaitConsent: true } });
    s.press('no');
    expect(s.w.fbq).toBeUndefined();
  });
  it('a service page also sends ViewContent for that service', () => {
    const s = boot({ url: 'https://www.example-motrox.test/services/brake-service.html' });
    expect(s.calls()).toContainEqual(['track', 'ViewContent', { content_name: 'brake-service', content_category: 'service' }]);
  });
});

describe('the events', () => {
  it('a Lead carries the enquiry reference as its event id, so the server copy is counted once', () => {
    const s = boot();
    s.w.mxTrack('generate_lead', { service_label: 'Brake service', form_variant: 'inline', contact_pref: 'WhatsApp' }, 'MX-ABCD1234');
    expect(s.calls().at(-1)).toEqual(['track', 'Lead', { content_name: 'Brake service', content_category: 'enquiry', form_variant: 'inline' }, { eventID: 'MX-ABCD1234' }]);
  });
  it('a bad or missing event id is dropped rather than sent', () => {
    const s = boot();
    s.w.mxTrack('generate_lead', { service_label: 'x' }, 'a b<script>');
    expect(s.calls().at(-1)[3]).toBeUndefined();
    s.w.mxTrack('generate_lead', { service_label: 'x' });
    expect(s.calls().at(-1)[3]).toBeUndefined();
  });
  it('WhatsApp and phone clicks are Contact events; the offer quiz and form start are custom events', () => {
    const s = boot();
    s.w.mxTrack('whatsapp_click', { location: 'header' });
    s.w.mxTrack('phone_click', { location: 'footer' });
    s.w.mxTrack('offer_whatsapp_send', { service_label: 'AC service' });
    s.w.mxTrack('offer_quiz_step', { step: 3, service_label: 'AC service' });
    s.w.mxTrack('enquiry_form_started', { form_variant: 'dialog' });
    s.w.mxTrack('promotion_clicked', { promotion_id: 'ramadan' });
    expect(s.calls().slice(3)).toEqual([
      ['track', 'Contact', { content_category: 'whatsapp', location: 'header' }],
      ['track', 'Contact', { content_category: 'phone', location: 'footer' }],
      ['track', 'Contact', { content_category: 'whatsapp', content_name: 'AC service', location: 'offer_quiz' }],
      ['trackCustom', 'OfferQuizStep', { step: 3, content_name: 'AC service' }],
      ['trackCustom', 'EnquiryFormStarted', { form_variant: 'dialog' }],
      ['trackCustom', 'PromotionClicked', { promotion_id: 'ramadan' }],
    ]);
  });
  it('events that are not on the list, or that would be a duplicate of the page view, send nothing', () => {
    const s = boot();
    const before = s.calls().length;
    s.w.mxTrack('page_view', {});
    s.w.mxTrack('enquiry_saved', { outcome: 'saved' }, 'MX-ABCD1234');
    s.w.mxTrack('enquiry_save_failed', { outcome: 'network' });
    s.w.mxTrack('something_else', {});
    expect(s.calls()).toHaveLength(before);
  });
  it('never sends a name, phone, email or click id, even if one is passed in', () => {
    const s = boot();
    s.w.mxTrack('generate_lead', { service_label: 'a@b.co', location: '+971 50 123 4567', form_variant: 'fbclid=abc', name: 'Sara', email: 'a@b.co' }, 'MX-ABCD1234');
    const sent = JSON.stringify(s.calls());
    for (const bad of ['a@b.co', '+971', 'fbclid', 'Sara']) expect(sent).not.toContain(bad);
  });
  it('before any choice (set not to wait) events reach Meta at once and are not sent to it again after Accept', () => {
    const s = boot();
    s.w.mxTrack('whatsapp_click', { location: 'header' });
    const n = s.calls().length;
    s.press('yes');
    expect(s.calls()).toHaveLength(n);
  });
  it('set to wait: events before Accept are kept and sent once after it', () => {
    const s = boot({ cfg: { metaWaitConsent: true } });
    s.w.mxTrack('whatsapp_click', { location: 'header' });
    expect(s.w.fbq).toBeUndefined();
    s.press('yes');
    expect(s.calls().filter((c) => c[1] === 'Contact')).toEqual([['track', 'Contact', { content_category: 'whatsapp', location: 'header' }]]);
  });
  it('No thanks after it loaded revokes consent and stops further events', () => {
    const s = boot();
    s.press('no');
    expect(s.calls().at(-1)).toEqual(['consent', 'revoke']);
    const n = s.calls().length;
    s.w.mxTrack('whatsapp_click', { location: 'header' });
    expect(s.calls()).toHaveLength(n);
  });
});

describe('the identifiers for the server-side copy', () => {
  it('returns Meta\'s browser id (and one built from a click id) only while the pixel runs, and only in the right shape', () => {
    const s = boot({ cookies: '_fbp=fb.1.1700000000000.1234567890', url: 'https://www.example-motrox.test/?fbclid=AbCdEf1234567890xyz' });
    const m = s.w.mxMeta();
    expect(m.fbp).toBe('fb.1.1700000000000.1234567890');
    expect(m.fbc).toMatch(/^fb\.1\.\d{13}\.AbCdEf1234567890xyz$/);
  });
  it('uses the click-id cookie when Meta has already set it, and drops anything malformed', () => {
    const s = boot({ cookies: '_fbp=hacked; _fbc=fb.1.1700000000000.AbCdEf1234567890' });
    expect(s.w.mxMeta()).toEqual({ fbc: 'fb.1.1700000000000.AbCdEf1234567890' });
  });
  it('returns nothing when the pixel is not running, and says whether the visitor said no', () => {
    const off = boot({ cfg: { metaWaitConsent: true }, cookies: '_fbp=fb.1.1700000000000.1234567890' });
    expect(off.w.mxMeta()).toEqual({});
    expect(off.w.mxAdsDenied()).toBe(false);
    off.press('no');
    expect(off.w.mxAdsDenied()).toBe(true);
    expect(boot({ gpc: true }).w.mxAdsDenied()).toBe(true);
  });
});

describe('the cookie banner tells the truth', () => {
  it('when the pixel starts before a choice, the banner says so; otherwise it keeps the original promise', () => {
    expect(boot().d.querySelector('.mx-consent p').textContent).toContain('Facebook and Instagram adverts starts as soon as you visit');
    expect(boot({ cfg: { metaWaitConsent: true } }).d.querySelector('.mx-consent p').textContent).toContain('Nothing is switched on unless you say yes');
  });
});

describe('with the real home page and enquiry form', () => {
  it('the Lead event id is the enquiry reference, and the server copy gets the same reference, the browser ids and the visitor\'s choice', async () => {
    const dom = new JSDOM(homeHtml, { url: 'https://www.example-motrox.test/', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const api = [];
    w.fetch = vi.fn((url, init) => { if (init && init.body) api.push({ url: String(url), body: JSON.parse(init.body) }); return Promise.resolve({ ok: true, status: 201, json: () => Promise.resolve({}) }); });
    w.matchMedia = w.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    w.IntersectionObserver = w.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} };
    w.ResizeObserver = w.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
    w.HTMLElement.prototype.scrollIntoView = function () {};
    w.open = vi.fn(() => ({}));
    w.document.cookie = '_fbp=fb.1.1700000000000.1234567890';
    w.eval(read('assets/js/config.js').replace("metaPixelId: ''", `metaPixelId: '${ID}'`).replace("metaHosts: ['www.motroxauto.ae', 'motroxauto.ae', 'motrox.vercel.app']", "metaHosts: ['www.example-motrox.test']"));
    w.eval(trackingJs);
    w.eval(siteJs);
    const form = w.document.querySelector('form[data-inquiry]');
    for (const [k, v] of Object.entries({ name: 'Khalid Al Mansoori', phone: '+971 50 123 4567' })) { const el = form.querySelector(`[name="${k}"]`); el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); }
    form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 200));
    const lead = api.find((a) => a.url.endsWith('/leads')).body;
    const ref = 'MX-' + lead.idempotency_key.replace(/-/g, '').slice(0, 8).toUpperCase();
    const calls = Array.from(w.fbq.queue, (a) => Array.from(a));
    const metaLead = calls.find((c) => c[1] === 'Lead');
    expect(metaLead[3]).toEqual({ eventID: ref });
    expect(lead.fbp).toBe('fb.1.1700000000000.1234567890');
    expect(lead.ads_denied).toBeUndefined();
    expect(JSON.stringify(calls)).not.toMatch(/Khalid|Mansoori|\+971|50 123/);
  });
});

describe('the shipped configuration', () => {
  it('has the pixel switched off, a place for the build to write the id, and the same addresses as the other tools', () => {
    const w = {};
    new Function('window', read('assets/js/config.js'))(w);
    const t = w.MOTROX_CONFIG.tracking;
    expect(t.metaPixelId).toBe('');
    expect(t.metaWaitConsent).toBe(false);
    expect(t.metaHosts).toEqual(['www.motroxauto.ae', 'motroxauto.ae', 'motrox.vercel.app']);
  });
});
