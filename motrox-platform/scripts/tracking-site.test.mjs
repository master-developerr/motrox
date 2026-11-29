// The real home page, the real site.js and the real tracking.js together: the enquiry form still works the same,
// and the right events leave (and nothing personal).
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const html = read('index.html');
const siteJs = read('assets/js/site.js');
const trackingJs = read('assets/js/tracking.js');
const PH_KEY = 'phc_' + 'b'.repeat(40);

async function boot({ apiStatus = 200, apiSlow = false } = {}) {
  const dom = new JSDOM(html, { url: 'https://www.example-motrox.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const api = [];
  const ph = [];
  w.fetch = vi.fn((url, init) => {
    if (!init || !init.body) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}), text: () => Promise.resolve('') });
    if (String(url).includes('posthog.com')) { ph.push(JSON.parse(init.body)); return Promise.resolve({ ok: true }); }
    api.push({ url: String(url), body: JSON.parse(init.body) });
    if (apiSlow) return new Promise(() => {});
    return Promise.resolve({ ok: apiStatus < 400, status: apiStatus });
  });
  w.matchMedia = w.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  w.IntersectionObserver = w.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.ResizeObserver = w.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new w.Event('close')); };
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.open = vi.fn(() => ({}));
  w.localStorage.setItem('mx-consent', JSON.stringify({ v: 'granted', t: Date.now() }));
  w.eval(read('assets/js/config.js').replace("gtmHosts: ['www.motroxauto.ae', 'motroxauto.ae']", "gtmHosts: ['www.example-motrox.test']")
    .replace("posthogKey: ''", `posthogKey: '${PH_KEY}'`).replace("hosts: ['www.motroxauto.ae', 'motroxauto.ae', 'motrox.vercel.app']", "hosts: ['www.example-motrox.test']"));
  w.eval(trackingJs);
  w.eval(siteJs);
  await new Promise((r) => setTimeout(r, 30));
  return { w, d: w.document, api, ph, events: () => ph.map((p) => p.event) };
}
const fill = (form, vals) => { for (const [k, v] of Object.entries(vals)) { const el = form.querySelector(`[name="${k}"]`); el.value = v; el.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles: true })); } };
const submit = (form) => form.dispatchEvent(new form.ownerDocument.defaultView.Event('submit', { bubbles: true, cancelable: true }));
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

describe('the real enquiry form with tracking switched on', () => {
  it('an empty send reports only which fields were missing, and nothing is saved', async () => {
    const s = await boot();
    const form = s.d.querySelector('main form[data-inquiry], form[data-inquiry]');
    submit(form);
    await tick();
    const ev = s.ph.find((p) => p.event === 'enquiry_form_validation_error');
    expect(ev.properties.fields).toEqual(expect.arrayContaining(['name', 'phone']));
    expect(s.api.filter((a) => a.url.endsWith('/leads'))).toHaveLength(0);
    expect(s.events()).not.toContain('generate_lead');
  });

  it('a good send reports the lead and the save, with no personal details anywhere', async () => {
    const s = await boot();
    const form = s.d.querySelector('form[data-inquiry]');
    form.dispatchEvent(new s.w.FocusEvent('focusin', { bubbles: true }));
    fill(form, { name: 'Khalid Al Mansoori', phone: '+971 50 123 4567', email: 'khalid@example.com', car: 'BMW X5 2019', message: 'brake noise' });
    form.querySelector('select[name="service"]').value = 'Brake service';
    submit(form);
    await tick(200);
    expect(s.events()).toEqual(expect.arrayContaining(['enquiry_form_started', 'generate_lead', 'enquiry_saved']));
    const lead = s.ph.find((p) => p.event === 'generate_lead').properties;
    expect(lead).toMatchObject({ service_label: 'Brake service', contact_pref: 'WhatsApp' });
    expect(['inline', 'dialog']).toContain(lead.form_variant);
    const everything = JSON.stringify(s.ph) + JSON.stringify([...(s.w.dataLayer || [])]);
    for (const bad of ['Khalid', 'Mansoori', '4567', 'khalid@', 'BMW', 'brake noise']) expect(everything).not.toContain(bad);
    expect(s.api.some((a) => a.url.endsWith('/leads') && a.body.phone === '+971 50 123 4567')).toBe(true); /* the copy still reaches the Motrox API */
    expect(s.w.open).toHaveBeenCalled(); /* WhatsApp still opens */
  });

  it('a refused save is reported by code, and WhatsApp still opens', async () => {
    const s = await boot({ apiStatus: 500 });
    const form = s.d.querySelector('form[data-inquiry]');
    fill(form, { name: 'A B', phone: '+971 50 123 4567' });
    submit(form);
    await tick(200);
    expect(s.ph.find((p) => p.event === 'enquiry_save_failed').properties.outcome).toBe('http_500');
    expect(s.w.open).toHaveBeenCalled();
  });

  it('the form works exactly the same when tracking is not configured at all', async () => {
    const dom = new JSDOM(html, { url: 'https://www.example-motrox.test/', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const api = [];
    w.fetch = vi.fn((u, i) => { if (!i || !i.body) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) }); api.push(JSON.parse(i.body)); return Promise.resolve({ ok: true, status: 201 }); });
    w.matchMedia = w.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    w.IntersectionObserver = w.IntersectionObserver || class { observe() {} disconnect() {} };
    w.HTMLElement.prototype.scrollIntoView = function () {};
    w.open = vi.fn(() => ({}));
    w.eval(read('assets/js/config.js').replace("gtmId: 'GTM-PM725FTC'", "gtmId: ''"));
    w.eval(trackingJs);
    w.eval(siteJs);
    const form = w.document.querySelector('form[data-inquiry]');
    fill(form, { name: 'A B', phone: '+971 50 123 4567' });
    submit(form);
    await tick(200);
    expect(api.some((b) => b.phone)).toBe(true);
    expect(w.open).toHaveBeenCalled();
    expect(w.document.querySelector('.mx-consent')).toBeNull();
  });

  it('a broken tracking call can never break the form', async () => {
    const s = await boot();
    s.w.mxTrack = () => { throw new Error('boom'); };
    const form = s.d.querySelector('form[data-inquiry]');
    fill(form, { name: 'A B', phone: '+971 50 123 4567' });
    submit(form);
    await tick(200);
    expect(s.w.open).toHaveBeenCalled();
  });
});
