// Google Analytics 4 in assets/js/tracking.js: when it loads, what it sends, what it never sends, and how consent is handled.
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const trackingJs = read('assets/js/tracking.js');
const ID = 'G-ABC123XYZ9';
const HOST = 'www.example-motrox.test';
const FOUR_DENIED = { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', wait_for_update: 500 };
const FOUR_GRANTED = { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' };

function boot({ cfg = {}, url = `https://${HOST}/`, saved, gpc = false } = {}) {
  const dom = new JSDOM('<!doctype html><body><main></main></body>', { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.fetch = vi.fn(() => Promise.resolve({ ok: true, status: 200 }));
  if (gpc) Object.defineProperty(w.navigator, 'globalPrivacyControl', { value: true });
  if (saved) w.localStorage.setItem('mx-consent', JSON.stringify({ v: saved, t: Date.now() }));
  w.MOTROX_CONFIG = { tracking: { gaId: ID, gaWaitConsent: false, gaHosts: [HOST], gaTestHosts: [], metaPixelId: '', metaHosts: [], gtmHosts: [], hosts: [], gtmId: '', posthogKey: '', clarityId: '', ...cfg } };
  w.eval(trackingJs);
  const layer = () => Array.from(w.dataLayer || [], (a) => (a && typeof a.length === 'number' && !Array.isArray(a) ? Array.from(a) : a));
  const calls = () => layer().filter(Array.isArray).map((a) => a.map((x) => (x instanceof w.Date ? 'DATE' : x)));
  const events = () => calls().filter((c) => c[0] === 'event');
  const scripts = () => [...w.document.querySelectorAll('script[src]')].map((s) => s.src);
  const press = (what) => w.document.querySelector(`button[data-mx="${what}"]`).click();
  return { w, calls, events, scripts, press, d: w.document };
}

describe('when Google Analytics loads', () => {
  it('does nothing without an id, with a bad id, or on an address that is not listed', () => {
    const a = boot({ cfg: { gaId: '' } });
    expect(a.w.dataLayer).toBeUndefined();
    expect(a.scripts()).toEqual([]);
    for (const bad of ['abc', 'UA-12345-1', "G-ABC123XYZ9'); alert(1);//", 'G-abc', 'GTM-ABCD123']) expect(boot({ cfg: { gaId: bad } }).scripts(), bad).toEqual([]);
    expect(boot({ url: 'https://other.example/' }).scripts()).toEqual([]);
  });
  it('set not to wait: loads at once, allows measurement only (not advertising), and sends the page view through the tag', () => {
    const s = boot();
    expect(s.scripts()).toEqual([`https://www.googletagmanager.com/gtag/js?id=${ID}`]);
    expect(s.calls()).toEqual([
      ['consent', 'default', FOUR_DENIED],
      ['consent', 'update', { analytics_storage: 'granted' }],
      ['js', 'DATE'],
      ['config', ID, { send_page_view: true }],
    ]);
  });
  it('visits to a test address are marked as developer traffic with debugging on; the real address is not', () => {
    const t = boot({ cfg: { gaTestHosts: [HOST] } });
    expect(t.calls().at(-1)).toEqual(['config', ID, { send_page_view: true, debug_mode: true, traffic_type: 'developer' }]);
    expect(boot().calls().at(-1)[2]).toEqual({ send_page_view: true });
  });
  it('set not to wait: it still stays off for a visitor who said No thanks earlier, or sends Global Privacy Control', () => {
    expect(boot({ saved: 'denied' }).scripts()).toEqual([]);
    expect(boot({ gpc: true }).scripts()).toEqual([]);
  });
  it('a visitor who accepted earlier gets everything granted, and it loads once', () => {
    const s = boot({ saved: 'granted' });
    expect(s.scripts()).toHaveLength(1);
    expect(s.calls().filter((c) => c[0] === 'config')).toHaveLength(1);
    expect(s.calls()).toContainEqual(['consent', 'update', FOUR_GRANTED]);
  });
  it('set to wait: nothing loads until Accept, then the tag loads with all signals granted', () => {
    const s = boot({ cfg: { gaWaitConsent: true } });
    expect(s.scripts()).toEqual([]);
    expect(s.calls()).toEqual([['consent', 'default', FOUR_DENIED]]);
    s.press('yes');
    expect(s.scripts()).toHaveLength(1);
    expect(s.calls().filter((c) => c[0] === 'config')).toEqual([['config', ID, { send_page_view: true }]]);
    expect(s.calls()).toContainEqual(['consent', 'update', FOUR_GRANTED]);
  });
  it('set to wait: No thanks means it never loads', () => {
    const s = boot({ cfg: { gaWaitConsent: true } });
    s.press('no');
    expect(s.scripts()).toEqual([]);
    expect(s.calls().filter((c) => c[0] === 'config')).toEqual([]);
  });
  it('a service page also sends view_item for that service', () => {
    const s = boot({ url: `https://${HOST}/services/brake-service.html` });
    expect(s.events()).toEqual([['event', 'view_item', { items: [{ item_id: 'brake-service', item_name: 'brake-service', item_category: 'service' }] }]]);
  });
  it('alongside Tag Manager that waits for Accept the consent defaults are set once and only Analytics loads', () => {
    const s = boot({ cfg: { gtmId: 'GTM-ABCD123', gtmHosts: [HOST], gtmWaitConsent: true } });
    expect(s.calls().filter((c) => c[0] === 'consent' && c[1] === 'default')).toHaveLength(1);
    expect(s.scripts().sort()).toEqual([`https://www.googletagmanager.com/gtag/js?id=${ID}`]);
  });
  it('alongside Tag Manager that starts at once (the default) the consent defaults are still set once, before either loads', () => {
    const s = boot({ cfg: { gtmId: 'GTM-ABCD123', gtmHosts: [HOST] } });
    expect(s.calls().filter((c) => c[0] === 'consent' && c[1] === 'default')).toHaveLength(1);
    expect(s.scripts().sort()).toEqual(['https://www.googletagmanager.com/gtag/js?id=' + ID, 'https://www.googletagmanager.com/gtm.js?id=GTM-ABCD123'].sort());
  });
});

describe('googleConsentDefault "granted": Analytics stays active after No thanks, without cookies', () => {
  const OPEN = { googleConsentDefault: 'granted' };
  const FOUR_DENIED_NOW = { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
  it('starts with all four signals granted and loads at once', () => {
    const s = boot({ cfg: OPEN });
    expect(s.calls()[0]).toEqual(['consent', 'default', FOUR_GRANTED]);
    expect(s.scripts()).toHaveLength(1);
    expect(s.calls().filter((c) => c[0] === 'config')).toHaveLength(1);
  });
  it('No thanks denies all four but keeps Analytics running and counting events', () => {
    const s = boot({ cfg: OPEN });
    s.w.document.cookie = '_ga=GA1.1.1.1; path=/';
    s.press('no');
    expect(s.calls()).toContainEqual(['consent', 'update', FOUR_DENIED_NOW]);
    expect(s.w['ga-disable-' + ID]).toBeFalsy();
    expect(s.w.document.cookie).not.toMatch(/_ga=/);
    s.w.mxTrack('phone_click', { location: 'footer' });
    expect(s.events()).toContainEqual(['event', 'phone_click', { location: 'footer' }]);
  });
  it('Global Privacy Control and a remembered no: Analytics still loads, consent stays denied, no cookie permission is granted', () => {
    for (const s of [boot({ cfg: OPEN, gpc: true }), boot({ cfg: OPEN, saved: 'denied' })]) {
      expect(s.calls()[0]).toEqual(['consent', 'default', FOUR_DENIED]);
      expect(s.scripts()).toHaveLength(1);
      expect(s.calls().filter((c) => c[0] === 'config')).toHaveLength(1);
      expect(s.calls().some((c) => c[0] === 'consent' && c[1] === 'update')).toBe(false);
      s.w.mxTrack('whatsapp_click', { location: 'header' });
      expect(s.events()).toContainEqual(['event', 'whatsapp_click', { location: 'header' }]);
    }
  });
  it('without the setting, No thanks still switches Analytics off (the previous behaviour)', () => {
    const s = boot();
    s.press('no');
    expect(s.w['ga-disable-' + ID]).toBe(true);
    s.w.mxTrack('phone_click', { location: 'footer' });
    expect(s.events().some((e) => e[1] === 'phone_click')).toBe(false);
  });
});

describe('the events', () => {
  it('sends the enquiry and contact events with only harmless properties', () => {
    const s = boot();
    s.w.mxTrack('generate_lead', { service_label: 'Brake service', form_variant: 'inline', contact_pref: 'WhatsApp' }, 'MX-ABCD1234');
    s.w.mxTrack('whatsapp_click', { location: 'header' });
    s.w.mxTrack('phone_click', { location: 'footer' });
    s.w.mxTrack('offer_whatsapp_send', { service_label: 'AC service' });
    s.w.mxTrack('offer_quiz_step', { step: 3, service_label: 'AC service' });
    s.w.mxTrack('enquiry_form_started', { form_variant: 'dialog' });
    s.w.mxTrack('promotion_clicked', { promotion_id: 'ramadan' });
    expect(s.events()).toEqual([
      ['event', 'generate_lead', { service_label: 'Brake service', form_variant: 'inline', contact_pref: 'WhatsApp' }],
      ['event', 'whatsapp_click', { location: 'header' }],
      ['event', 'phone_click', { location: 'footer' }],
      ['event', 'offer_whatsapp_send', { service_label: 'AC service' }],
      ['event', 'offer_quiz_step', { step: 3, service_label: 'AC service' }],
      ['event', 'enquiry_form_started', { form_variant: 'dialog' }],
      ['event', 'promotion_clicked', { promotion_id: 'ramadan' }],
    ]);
  });
  it('events that are not on the list, or that would double count the page view, send nothing', () => {
    const s = boot();
    s.w.mxTrack('page_view', {});
    s.w.mxTrack('enquiry_saved', { outcome: 'saved' });
    s.w.mxTrack('enquiry_save_failed', { outcome: 'network' });
    s.w.mxTrack('something_else', {});
    expect(s.events()).toEqual([]);
  });
  it('never sends a name, phone, email or click id, even if one is passed in', () => {
    const s = boot();
    s.w.mxTrack('generate_lead', { service_label: 'a@b.co', location: '+971 50 123 4567', form_variant: 'gclid=abc', name: 'Sara', email: 'a@b.co' }, 'MX-ABCD1234');
    const sent = JSON.stringify(s.events());
    for (const bad of ['a@b.co', '+971', 'gclid', 'Sara']) expect(sent).not.toContain(bad);
  });
  it('before any choice (set not to wait) events go at once and are not sent again after Accept', () => {
    const s = boot();
    s.w.mxTrack('whatsapp_click', { location: 'header' });
    s.press('yes');
    expect(s.events()).toHaveLength(1);
  });
  it('set to wait: events before Accept are kept and sent once after it', () => {
    const s = boot({ cfg: { gaWaitConsent: true } });
    s.w.mxTrack('whatsapp_click', { location: 'header' });
    expect(s.events()).toEqual([]);
    s.press('yes');
    expect(s.events()).toEqual([['event', 'whatsapp_click', { location: 'header' }]]);
  });
});

describe('changing your mind', () => {
  it('No thanks after it loaded denies every signal, switches Google Analytics off and stops further events', () => {
    const s = boot();
    s.press('no');
    expect(s.calls().at(-1)).toEqual(['consent', 'update', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' }]);
    expect(s.w[`ga-disable-${ID}`]).toBe(true);
    s.w.mxTrack('whatsapp_click', { location: 'header' });
    expect(s.events()).toEqual([]);
  });
  it('accepting again later switches it back on', () => {
    const s = boot();
    s.press('no');
    s.w.mxConsentOpen();
    s.press('yes');
    expect(s.w[`ga-disable-${ID}`]).toBe(false);
    expect(s.calls().at(-1)).toEqual(['consent', 'update', FOUR_GRANTED]);
    s.w.mxTrack('phone_click', { location: 'footer' });
    expect(s.events().at(-1)).toEqual(['event', 'phone_click', { location: 'footer' }]);
    expect(s.calls().filter((c) => c[0] === 'config')).toHaveLength(1);
  });
});

describe('the cookie banner tells the truth', () => {
  const text = (s) => s.d.querySelector('.mx-consent p').textContent;
  it('says measurement starts at once when Google Analytics does not wait, and keeps the original promise when it waits', () => {
    expect(text(boot())).toContain('Counting visits with Google Analytics starts as soon as you visit');
    expect(text(boot({ cfg: { gaWaitConsent: true } }))).toContain('Nothing is switched on unless you say yes');
  });
  it('names both when the Meta Pixel and Google Analytics both start at once', () => {
    expect(text(boot({ cfg: { metaPixelId: '1234567890123456', metaHosts: [HOST] } }))).toContain('Counting visits with Google Analytics and measuring our Facebook and Instagram adverts starts as soon as you visit');
  });
});

describe('the shipped configuration', () => {
  it('has Google Analytics switched off, a place for the build to write the id, and the right addresses', () => {
    const w = {};
    new Function('window', read('assets/js/config.js'))(w);
    const t = w.MOTROX_CONFIG.tracking;
    expect(t.gaId).toBe('');
    expect(t.gaWaitConsent).toBe(false);
    expect(t.gaHosts).toEqual(['www.motroxauto.ae', 'motroxauto.ae']);
    expect(t.gaTestHosts).toEqual([]);
  });
});
