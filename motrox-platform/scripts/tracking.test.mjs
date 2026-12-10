// The website's visitor measurement (assets/js/tracking.js), run for real inside a simulated browser.
// What must always hold: nothing loads before "Accept", no personal data ever leaves, and the site works without it.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const root = new URL('../../', import.meta.url);
const src = readFileSync(new URL('assets/js/tracking.js', root), 'utf8');
const PH_KEY = 'phc_' + 'a'.repeat(40);
const BASE = {
  gtmId: 'GTM-TEST123',
  gtmWaitConsent: true, /* these tests cover the "everything waits for Accept" setting; the default (starts at once, denied) has its own block below */
  posthogKey: PH_KEY,
  posthogHost: 'https://eu.i.posthog.com',
  clarityId: 'abcd1234ef',
  gtmHosts: ['www.example-motrox.test'],
  hosts: ['www.example-motrox.test']
};
const PAGE = `<!doctype html><html><head></head><body>
<header><a id="callh" href="tel:+97144918009">Call</a><a id="wah" href="https://wa.me/971585882654?text=Hi">Book</a></header>
<main><section id="hero"><a id="wab" href="https://wa.me/971585882654">Book</a><a id="promo" data-promo="spring-offer" href="/offer/">Offer</a></section>
<form id="f1" data-inquiry><input name="name"><input name="phone"></form>
<div class="form-status"><a id="back" href="https://wa.me/971585882654?text=x">Didn't open?</a></div></main>
<footer><a id="callf" href="tel:+97144918009">Call</a></footer></body></html>`;

async function open({ tracking = BASE, url = 'https://www.example-motrox.test/', stored = null, gpc = false, html = PAGE } = {}) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const fetchMock = vi.fn(() => Promise.resolve({ ok: true }));
  w.fetch = fetchMock;
  if (gpc) Object.defineProperty(w.navigator, 'globalPrivacyControl', { value: true });
  if (stored) w.localStorage.setItem('mx-consent', JSON.stringify(stored));
  w.MOTROX_CONFIG = { tracking };
  w.eval(src);
  await new Promise((r) => setTimeout(r, 20));
  const sent = () => fetchMock.mock.calls.map((c) => JSON.parse(c[1].body));
  const dl = () => [...(w.dataLayer || [])].map((x) => (x && x.length !== undefined && typeof x !== 'string' && !Array.isArray(x) && x[0] ? [...x] : x));
  const events = () => dl().filter((x) => x && !Array.isArray(x) && x.event && x.event !== 'gtm.js').map((x) => x.event);
  const click = (id) => w.document.getElementById(id).dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  const accept = () => { w.document.querySelector('button[data-mx="yes"]').click(); };
  const decline = () => { w.document.querySelector('button[data-mx="no"]').click(); };
  return { w, d: w.document, fetchMock, sent, dl, events, click, accept, decline };
}

describe('tracking is off unless it is configured and the address is listed', () => {
  it('does nothing without any ids', async () => {
    const s = await open({ tracking: { hosts: ['www.example-motrox.test'] } });
    expect(s.d.querySelector('.mx-consent')).toBeNull();
    s.w.mxTrack('page_view', {});
    expect(s.fetchMock).not.toHaveBeenCalled();
    expect(s.w.dataLayer).toBeUndefined();
  });
  it('does nothing on an address that is not listed (for example a test preview)', async () => {
    const s = await open({ url: 'https://some-preview.example.test/' });
    expect(s.d.querySelector('.mx-consent')).toBeNull();
    expect(s.w.dataLayer).toBeUndefined();
  });
  it('keeps Google tags to the real address even where PostHog and Clarity are allowed', async () => {
    const s = await open({ tracking: { ...BASE, gtmHosts: ['www.other.test'] } });
    s.accept();
    expect(s.d.querySelector('script[src*="googletagmanager"]')).toBeNull();
    expect(s.d.querySelector('script[src*="clarity.ms"]')).not.toBeNull();
  });
  it('ignores malformed ids instead of loading something odd', async () => {
    const s = await open({ tracking: { ...BASE, gtmId: 'GTM-x"><script>', posthogKey: 'nope', clarityId: '../evil' } });
    expect(s.d.querySelector('.mx-consent')).toBeNull();
  });
});

describe('before a choice, nothing runs and nothing is stored', () => {
  it('shows the choice with an equally easy way to say no', async () => {
    const s = await open();
    expect(s.d.querySelector('.mx-consent')).not.toBeNull();
    expect(s.d.querySelector('button[data-mx="yes"]')).not.toBeNull();
    expect(s.d.querySelector('button[data-mx="no"]')).not.toBeNull();
  });
  it('loads no scripts, sends nothing, stores nothing, and sets Google consent to denied', async () => {
    const s = await open();
    s.click('callh');
    expect(s.d.querySelector('script[src*="googletagmanager"]')).toBeNull();
    expect(s.d.querySelector('script[src*="clarity"]')).toBeNull();
    expect(s.fetchMock).not.toHaveBeenCalled();
    expect(s.w.localStorage.getItem('mx-vid')).toBeNull();
    expect(s.w.localStorage.getItem('mx-consent')).toBeNull();
    const consentDefault = [...s.w.dataLayer].find((x) => x && x[0] === 'consent' && x[1] === 'default');
    expect(consentDefault[2]).toMatchObject({ ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    expect(s.events()).toEqual([]);
  });
});

describe('after Accept', () => {
  it('loads the three tools, grants consent, and sends the page view and anything waiting', async () => {
    const s = await open({ url: 'https://www.example-motrox.test/services/brake-service.html' });
    s.click('callh'); /* happened before the choice: kept, then sent */
    s.accept();
    expect(s.d.querySelector('.mx-consent')).toBeNull();
    expect(s.d.querySelector('script[src="https://www.googletagmanager.com/gtm.js?id=GTM-TEST123"]')).not.toBeNull();
    expect(s.d.querySelector('script[src="https://www.clarity.ms/tag/abcd1234ef"]')).not.toBeNull();
    const update = [...s.w.dataLayer].find((x) => x && x[0] === 'consent' && x[1] === 'update');
    expect(update[2]).toMatchObject({ analytics_storage: 'granted', ad_storage: 'granted' });
    expect(s.events()).toEqual(['page_view', 'service_view', 'phone_click']);
    const ph = s.sent();
    expect(ph.map((p) => p.event)).toEqual(['page_view', 'service_view', 'phone_click']);
    expect(ph[0]).toMatchObject({ api_key: PH_KEY });
    expect(ph[0].properties).toMatchObject({ page_type: 'service', $process_person_profile: false, $current_url: 'https://www.example-motrox.test/services/brake-service.html' });
    expect(ph[1].properties.service_slug).toBe('brake-service');
    expect(s.fetchMock.mock.calls[0][0]).toBe('https://eu.i.posthog.com/capture/');
    expect(JSON.parse(s.w.localStorage.getItem('mx-consent')).v).toBe('granted');
  });
  it('hides every form area from Clarity', async () => {
    const s = await open();
    s.accept();
    expect(s.d.getElementById('f1').getAttribute('data-clarity-mask')).toBe('True');
    expect(s.d.querySelector('#f1 input[name="phone"]').getAttribute('data-clarity-mask')).toBe('True');
    expect(s.d.querySelector('.form-status').getAttribute('data-clarity-mask')).toBe('True');
    const late = s.d.createElement('textarea'); s.d.body.appendChild(late);
    await new Promise((r) => setTimeout(r, 20));
    expect(late.getAttribute('data-clarity-mask')).toBe('True');
  });
  it('remembers the choice and does not ask again', async () => {
    const s = await open({ stored: { v: 'granted', t: Date.now() } });
    expect(s.d.querySelector('.mx-consent')).toBeNull();
    expect(s.events()).toEqual(['page_view']);
  });
  it('asks again after a year', async () => {
    const s = await open({ stored: { v: 'granted', t: Date.now() - 400 * 864e5 } });
    expect(s.d.querySelector('.mx-consent')).not.toBeNull();
    expect(s.events()).toEqual([]);
  });
});

describe('after No thanks, or with Global Privacy Control', () => {
  it('declining loads nothing, drops later events and keeps no visitor id', async () => {
    const s = await open();
    s.click('callh');
    s.decline();
    s.click('callf');
    expect(s.d.querySelector('script[src*="googletagmanager"]')).toBeNull();
    expect(s.d.querySelector('script[src*="clarity"]')).toBeNull();
    expect(s.fetchMock).not.toHaveBeenCalled();
    expect(s.events()).toEqual([]);
    expect(s.w.localStorage.getItem('mx-vid')).toBeNull();
    expect(JSON.parse(s.w.localStorage.getItem('mx-consent')).v).toBe('denied');
  });
  it('a remembered "no" is respected without showing the banner', async () => {
    const s = await open({ stored: { v: 'denied', t: Date.now() } });
    expect(s.d.querySelector('.mx-consent')).toBeNull();
    s.click('callh');
    expect(s.fetchMock).not.toHaveBeenCalled();
  });
  it('Global Privacy Control counts as no, even over an earlier yes', async () => {
    const s = await open({ gpc: true, stored: { v: 'granted', t: Date.now() } });
    expect(s.d.querySelector('.mx-consent')).toBeNull();
    s.click('callh');
    expect(s.fetchMock).not.toHaveBeenCalled();
    expect(s.d.querySelector('script[src*="googletagmanager"]')).toBeNull();
  });
  it('the choice can be reopened from #cookie-settings', async () => {
    const s = await open({ stored: { v: 'denied', t: Date.now() } });
    s.w.mxConsentOpen();
    expect(s.d.querySelector('.mx-consent')).not.toBeNull();
    s.accept();
    expect(s.events()).toContain('page_view');
  });
});

describe('Tag Manager that starts at once (gtmWaitConsent false, the default): consent stays denied until Accept', () => {
  const EARLY = { ...BASE, gtmWaitConsent: false };
  const updates = (s) => [...s.w.dataLayer].filter((x) => x && x[0] === 'consent' && x[1] === 'update').map((x) => x[2]);
  const gtmScripts = (s) => s.d.querySelectorAll('script[src*="gtm.js"]').length;
  it('loads before any choice with consent denied, and only Tag Manager runs', async () => {
    const s = await open({ tracking: EARLY });
    expect(gtmScripts(s)).toBe(1);
    expect(s.w.dataLayer.findIndex((x) => x && x[0] === 'consent' && x[1] === 'default')).toBeLessThan(s.w.dataLayer.findIndex((x) => x && x.event === 'gtm.js'));
    expect(updates(s)).toEqual([]);
    expect(s.d.querySelector('script[src*="clarity"]')).toBeNull();
    expect(s.fetchMock).not.toHaveBeenCalled();
    expect(s.w.localStorage.getItem('mx-vid')).toBeNull();
    expect(s.w.localStorage.getItem('mx-consent')).toBeNull();
    expect(s.d.querySelector('.mx-consent')).not.toBeNull();
  });
  it('hands enquiry and contact events to Tag Manager at once, and only once after Accept', async () => {
    const s = await open({ tracking: EARLY });
    s.click('callh');
    expect(s.events()).toEqual(['phone_click']);
    s.accept();
    expect(updates(s)).toEqual([{ ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' }]);
    expect(s.events()).toEqual(['phone_click', 'page_view']);
    expect(gtmScripts(s)).toBe(1);
    expect(s.sent().map((p) => p.event)).toEqual(['page_view', 'phone_click']);
  });
  it('after No thanks it stays on with consent denied, passes events on, and everything else stays off', async () => {
    const s = await open({ tracking: EARLY });
    s.decline();
    s.click('callf');
    expect(gtmScripts(s)).toBe(1);
    expect(updates(s)).toEqual([{ ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' }]);
    expect(s.events()).toEqual(['phone_click']);
    expect(s.d.querySelector('script[src*="clarity"]')).toBeNull();
    expect(s.fetchMock).not.toHaveBeenCalled();
    expect(s.w.localStorage.getItem('mx-vid')).toBeNull();
  });
  it('with Global Privacy Control it still loads, never grants consent, and passes events on', async () => {
    const s = await open({ tracking: EARLY, gpc: true, stored: { v: 'granted', t: Date.now() } });
    s.click('callh');
    expect(gtmScripts(s)).toBe(1);
    expect(updates(s)).toEqual([]);
    expect(s.events()).toEqual(['phone_click']);
    expect(s.fetchMock).not.toHaveBeenCalled();
  });
  it('a remembered yes starts it once, granted', async () => {
    const s = await open({ tracking: EARLY, stored: { v: 'granted', t: Date.now() } });
    expect(gtmScripts(s)).toBe(1);
    expect(updates(s)).toHaveLength(1);
    expect(s.events()).toEqual(['page_view']);
  });
  it('the banner tells the visitor the limited mode runs even after No thanks', async () => {
    const s = await open({ tracking: EARLY });
    const text = s.d.querySelector('.mx-consent p').textContent;
    expect(text).toMatch(/without cookies, even if you say No thanks/);
    expect(text).not.toMatch(/Nothing is switched on unless you say yes/);
  });
  it('the waiting setting keeps the old banner wording', async () => {
    const s = await open({ tracking: BASE });
    expect(s.d.querySelector('.mx-consent p').textContent).toMatch(/Nothing is switched on unless you say yes/);
  });
});

describe('googleConsentDefault "granted": Google starts granted until No thanks or Global Privacy Control', () => {
  const OPEN = { ...BASE, gtmWaitConsent: false, googleConsentDefault: 'granted' };
  const consentDefault = (s) => [...s.w.dataLayer].find((x) => x && x[0] === 'consent' && x[1] === 'default')[2];
  const updates = (s) => [...s.w.dataLayer].filter((x) => x && x[0] === 'consent' && x[1] === 'update').map((x) => x[2]);
  const ALL = (v) => ({ ad_storage: v, analytics_storage: v, ad_user_data: v, ad_personalization: v });
  it('starts all four signals granted before any choice, with Tag Manager already loading', async () => {
    const s = await open({ tracking: OPEN });
    expect(consentDefault(s)).toEqual(ALL('granted'));
    expect(s.d.querySelectorAll('script[src*="gtm.js"]')).toHaveLength(1);
    expect(updates(s)).toEqual([]);
    expect(s.d.querySelector('script[src*="clarity"]')).toBeNull();
    expect(s.fetchMock).not.toHaveBeenCalled();
  });
  it('No thanks switches all four to denied and removes the Google cookies, keeping other cookies', async () => {
    const s = await open({ tracking: OPEN });
    s.d.cookie = '_ga=GA1.1.1.1; path=/';
    s.d.cookie = '_gcl_au=1.1.2; path=/';
    s.d.cookie = 'keep=yes; path=/';
    s.decline();
    expect(updates(s)).toEqual([ALL('denied')]);
    expect(s.d.cookie).not.toMatch(/_ga=|_gcl_au=/);
    expect(s.d.cookie).toMatch(/keep=yes/);
    s.click('callf');
    expect(s.events()).toEqual(['phone_click']);
  });
  it('Global Privacy Control and a remembered no start denied', async () => {
    const g = await open({ tracking: OPEN, gpc: true });
    expect(consentDefault(g)).toMatchObject(ALL('denied'));
    expect(updates(g)).toEqual([]);
    const r = await open({ tracking: OPEN, stored: { v: 'denied', t: Date.now() } });
    expect(consentDefault(r)).toMatchObject(ALL('denied'));
    expect(updates(r)).toEqual([]);
  });
  it('a remembered yes starts granted and is not asked again', async () => {
    const s = await open({ tracking: OPEN, stored: { v: 'granted', t: Date.now() } });
    expect(consentDefault(s)).toEqual(ALL('granted'));
    expect(s.d.querySelector('.mx-consent')).toBeNull();
  });
  it('Accept keeps everything granted and sends the page view once', async () => {
    const s = await open({ tracking: OPEN });
    s.accept();
    expect(updates(s).every((u) => u.ad_storage === 'granted')).toBe(true);
    expect(s.events().filter((e) => e === 'page_view')).toHaveLength(1);
  });
  it('without the setting, or set to "denied", Google starts denied', async () => {
    const a = await open({ tracking: { ...BASE, gtmWaitConsent: false } });
    expect(consentDefault(a)).toMatchObject(ALL('denied'));
    const b = await open({ tracking: { ...BASE, gtmWaitConsent: false, googleConsentDefault: 'denied' } });
    expect(consentDefault(b)).toMatchObject(ALL('denied'));
  });
  it('the banner says Google tags start at once and may set cookies, and how to stop them', async () => {
    const s = await open({ tracking: OPEN });
    const text = s.d.querySelector('.mx-consent p').textContent;
    expect(text).toMatch(/may set cookies; choose No thanks to stop the cookies/);
    expect(text).not.toMatch(/Nothing is switched on unless you say yes/);
  });
});

describe('what is sent is only ever the allow-listed facts', () => {
  async function granted() { const s = await open({ stored: { v: 'granted', t: Date.now() } }); s.fetchMock.mockClear(); return s; }
  it('drops unknown properties, emails, phone numbers and click ids', async () => {
    const s = await granted();
    s.w.mxTrack('generate_lead', {
      form_variant: 'dialog', service_label: 'Brake service', contact_pref: 'WhatsApp',
      name: 'Ali', phone: '+971 50 123 4567', email: 'a@b.co', car: 'BMW X5', message: 'hello', gclid: 'abc', ip: '1.2.3.4'
    });
    s.w.mxTrack('generate_lead', { service_label: 'call me on +971 50 123 4567', contact_pref: 'me@example.com', outcome: 'gclid=Cj0KCQ' });
    const [a, b] = s.sent();
    expect(Object.keys(a.properties).filter((k) => !k.startsWith('$')).sort()).toEqual(['contact_pref', 'form_variant', 'page_type', 'service_label']);
    expect(Object.keys(b.properties).filter((k) => !k.startsWith('$'))).toEqual(['page_type']);
    const blob = JSON.stringify([s.sent(), s.dl()]);
    for (const bad of ['Ali', '4567', 'a@b.co', 'BMW', 'hello', 'Cj0KCQ', '1.2.3.4']) expect(blob).not.toContain(bad);
  });
  it('accepts only the named events', async () => {
    const s = await granted();
    s.w.mxTrack('purchase', {});
    s.w.mxTrack('__proto__', {});
    expect(s.fetchMock).not.toHaveBeenCalled();
  });
  it('field names are listed but never values', async () => {
    const s = await granted();
    s.w.mxTrack('enquiry_form_validation_error', { fields: ['phone', 'name', 'bad value!', 42, 'x'.repeat(40)], form_variant: 'inline' });
    expect(s.sent()[0].properties.fields).toEqual(['phone', 'name']);
  });
  it('step numbers must be small numbers', async () => {
    const s = await granted();
    s.w.mxTrack('offer_quiz_step', { step: 99 });
    s.w.mxTrack('offer_quiz_step', { step: '2' });
    s.w.mxTrack('offer_quiz_step', { step: 3 });
    expect(s.sent().map((p) => p.properties.step)).toEqual([undefined, undefined, 3]);
  });
  it('sends no personal identifiers of its own: no cookies, an anonymous random id, no person profile', async () => {
    const s = await granted();
    s.w.mxTrack('phone_click', { location: 'header' });
    const p = s.sent()[0];
    expect(p.properties.$process_person_profile).toBe(false);
    expect(p.distinct_id).toMatch(/^[0-9a-f-]{20,}$/i);
    expect(s.d.cookie).toBe('');
  });
});

describe('clicks', () => {
  async function granted(url) { const s = await open({ url, stored: { v: 'granted', t: Date.now() } }); s.fetchMock.mockClear(); return s; }
  it('phone and WhatsApp clicks say where on the page, and never change the click', async () => {
    const s = await granted();
    s.click('callh'); s.click('callf'); s.click('wah'); s.click('wab');
    const got = s.sent().map((p) => [p.event, p.properties.location]);
    expect(got).toEqual([['phone_click', 'header'], ['phone_click', 'footer'], ['whatsapp_click', 'header'], ['whatsapp_click', 'hero']]);
    const ev = new s.w.MouseEvent('click', { bubbles: true, cancelable: true });
    s.d.getElementById('callh').dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });
  it('the "didn\'t open? tap here" link inside the form is not counted as a new click', async () => {
    const s = await granted();
    s.click('back');
    expect(s.fetchMock).not.toHaveBeenCalled();
  });
  it('promotion links are counted by their id', async () => {
    const s = await granted();
    s.click('promo');
    expect(s.sent()[0]).toMatchObject({ event: 'promotion_clicked', properties: { promotion_id: 'spring-offer' } });
  });
  it('the first typing in a form is counted once', async () => {
    const s = await granted();
    const f = s.d.getElementById('f1');
    f.querySelector('input').dispatchEvent(new s.w.FocusEvent('focusin', { bubbles: true }));
    f.querySelector('input[name="phone"]').dispatchEvent(new s.w.FocusEvent('focusin', { bubbles: true }));
    expect(s.sent().map((p) => p.event)).toEqual(['enquiry_form_started']);
    expect(s.sent()[0].properties).toMatchObject({ form_variant: 'inline' });
  });
});

describe('page types', () => {
  const cases = [
    ['/', 'home'], ['/index.html', 'home'], ['/services/', 'service_index'], ['/services/index.html', 'service_index'],
    ['/services/ceramic-coating.html', 'service'], ['/services/ceramic-coating', 'service'], ['/blog/', 'blog_index'],
    ['/blog/minor-vs-major-service.html', 'blog_post'], ['/offer/', 'offer'], ['/landing/', 'offer'], ['/about.html', 'about'], ['/contact.html', 'contact'],
    ['/privacy.html', 'legal'], ['/thank-you.html', 'thank_you'], ['/404.html', 'not_found'], ['/whatever', 'other']
  ];
  for (const [path, type] of cases) {
    it(`${path} is ${type}`, async () => {
      const s = await open({ url: 'https://www.example-motrox.test' + path, stored: { v: 'granted', t: Date.now() } });
      expect(s.sent()[0].properties.page_type).toBe(type);
    });
  }
  it('only service pages send service_view', async () => {
    const a = await open({ url: 'https://www.example-motrox.test/services/', stored: { v: 'granted', t: Date.now() } });
    expect(a.sent().map((p) => p.event)).toEqual(['page_view']);
  });
});

describe('the offer page quiz', () => {
  const quiz = `<!doctype html><body><form id="bkb">
    <section class="bkq-pane on" data-step="0"><button class="bkc" data-g="svc" data-v="Brake service" aria-pressed="true"></button></section>
    <section class="bkq-pane" data-step="1" hidden></section><section class="bkq-pane" data-step="2" hidden></section><section class="bkq-pane" data-step="3" hidden></section>
    <a id="bkSend" href="https://wa.me/971585882654" hidden>Send</a></form></body>`;
  it('counts each new question and the final send, with only the service label', async () => {
    const s = await open({ url: 'https://www.example-motrox.test/landing/', stored: { v: 'granted', t: Date.now() }, html: quiz });
    s.fetchMock.mockClear();
    const panes = [...s.d.querySelectorAll('.bkq-pane')];
    panes[1].hidden = false; panes[0].hidden = true;
    await new Promise((r) => setTimeout(r, 20));
    panes[2].hidden = false; panes[1].hidden = true;
    await new Promise((r) => setTimeout(r, 20));
    s.click('bkSend');
    const got = s.sent().map((p) => [p.event, p.properties.step ?? null, p.properties.service_label ?? null]);
    expect(got).toEqual([['offer_quiz_step', 2, 'Brake service'], ['offer_quiz_step', 3, 'Brake service'], ['offer_whatsapp_send', null, 'Brake service']]);
  });
});

describe('the pages themselves', () => {
  const pages = execSync('git ls-files "*.html"', { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => f && !f.startsWith('motrox-platform/'));
  it('every public page loads tracking.js right after config.js and before site.js', () => {
    expect(pages.length).toBeGreaterThanOrEqual(50);
    for (const f of pages) {
      const html = readFileSync(new URL(f, root), 'utf8');
      const c = html.indexOf('assets/js/config.js'), t = html.indexOf('assets/js/tracking.js'), site = html.indexOf('assets/js/site.js');
      expect(c, f + ' config.js').toBeGreaterThan(-1);
      expect(t, f + ' tracking.js').toBeGreaterThan(c);
      if (site > -1) expect(t, f + ' order').toBeLessThan(site);
      expect(html.split('assets/js/tracking.js').length - 1, f + ' once').toBe(1);
    }
  });
  it('the admin never loads tracking', () => {
    const admin = readFileSync(new URL('motrox-platform/apps/admin/index.html', root), 'utf8');
    expect(admin).not.toMatch(/tracking|posthog|clarity|googletagmanager/i);
  });
  it('the shipped config has valid ids and only lists known addresses', () => {
    const cfg = readFileSync(new URL('assets/js/config.js', root), 'utf8');
    const w = { };
    new Function('window', cfg)(w);
    const t = w.MOTROX_CONFIG.tracking;
    expect(t.gtmId).toBe('GTM-W4QLNB2W');
    expect(t.posthogKey).toMatch(/^phc_[A-Za-z0-9]{20,80}$/);
    expect(t.posthogHost).toBe('https://eu.i.posthog.com');
    expect(t.clarityId).toMatch(/^[a-z0-9]{6,20}$/);
    for (const h of [...t.gtmHosts, ...t.hosts]) expect(h).toMatch(/^(www\.)?motroxauto\.ae$/);
    expect(t.gtmHosts).toEqual(['www.motroxauto.ae', 'motroxauto.ae']);
  });
});
