// The offer page quiz sends what the visitor chose to the API (assets/js/offer.js). Name and phone are required to send;
// a half-finished quiz is saved as an unfinished entry once there is a phone number.
// The page itself is checked too: the fields exist, they sit in the scrolling area, and the script is loaded.
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const root = new URL('../../', import.meta.url);
const SCRIPT = readFileSync(new URL('assets/js/offer.js', root), 'utf8');
const PAGE = readFileSync(new URL('landing/index.html', root), 'utf8');

const QUIZ = `<form id="bkb"><section class="bkq-pane">
  <button type="button" class="bkc" data-g="svc" data-v="Brake service" aria-pressed="true"></button>
  <button type="button" class="bkc" data-g="svc" data-v="AC service" aria-pressed="true"></button>
  <button type="button" class="bkc" data-g="make" data-v="BMW" aria-pressed="true"></button>
  <button type="button" class="bkc" data-g="day" data-v="Tomorrow" aria-pressed="true"></button>
  <button type="button" class="bkc" data-g="time" data-v="Morning" aria-pressed="true"></button>
  <input id="bkModel" value="X5 2019">
  <input id="bkName" name="name"><input id="bkPhone" name="phone"><p id="bkErr" hidden></p>
  <a id="bkSend" href="https://wa.me/971585882654">Send</a></section></form>`;

function setup({ config = { apiBase: 'https://api.test/api/v1' }, pending = '' } = {}) {
  const dom = new JSDOM(`<!doctype html><body>${QUIZ}</body>`, { url: 'https://www.motroxauto.ae/landing/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const calls = [];
  w.MOTROX_CONFIG = config;
  w.fetch = vi.fn(async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return { ok: true, status: 201, json: async () => ({ ok: true, reference: 'MX-12345678' }) };
  });
  if (pending) w.localStorage.setItem('motrox_pending_leads', pending);
  const tracked = [];
  w.mxTrack = (...a) => tracked.push(a);
  w.eval(SCRIPT);
  const $ = (id) => w.document.getElementById(id);
  const type = (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event('input', { bubbles: true })); };
  const send = () => $('bkSend').dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  return { w, calls, tracked, $, type, send };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('offer page quiz sends to the API', () => {
  it('saves an enquiry when a phone is given: the quiz answers, the name, a key, and the offer page as the source', async () => {
    const { calls, type, send, tracked } = setup();
    type('bkName', 'Sara');
    type('bkPhone', '+971 50 123 4567');
    send();
    await flush();
    const lead = calls.find((c) => c.url.endsWith('/leads'));
    expect(lead).toBeTruthy();
    expect(lead.body).toMatchObject({
      name: 'Sara', phone: '+971 50 123 4567', car: 'BMW X5 2019', service: 'Brake service, AC service', contact_pref: 'WhatsApp', page: 'landing/index.html',
    });
    expect(lead.body.message).toBe('Booking quiz on the offer page.\nService: Brake service, AC service\nCar: BMW X5 2019\nWhen: Tomorrow, morning');
    expect(lead.body.idempotency_key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(tracked.map((t) => t[0])).toEqual(['generate_lead', 'enquiry_saved']);
    expect(tracked[1][2]).toBe('MX-12345678'); // the reference, so the ad platforms can match this lead
    // the Lead event id is the enquiry reference worked out from the key, the same one the server uses for Meta's Conversions API
    expect(tracked[0][2]).toBe('MX-' + lead.body.idempotency_key.replace(/-/g, '').slice(0, 8).toUpperCase());
  });

  it('blocks the send when the name or the phone is missing or wrong: nothing saved, nothing tracked, WhatsApp does not open, and it says what to fix', async () => {
    const cases = [
      ['', '', 'Please add your name and a number we can reach you on.'],
      ['', '+971 50 123 4567', 'Please add your name.'],
      ['S', '+971 50 123 4567', 'Please enter your name, using letters.'],
      ['12345', '+971 50 123 4567', 'Please enter your name, using letters.'],
      ['www.spam.com', '+971 50 123 4567', 'Please enter just your name.'],
      ['Sara', '', 'Please add a number we can reach you on.'],
      ['Sara', '12345', 'Please add a number we can reach you on.'],
      ['Sara', '050-abc-1234', 'Use digits only, for example +971 50 123 4567.'],
      ['Sara', '1234567890123456', 'That number is too long. Please check it.'],
    ];
    for (const [name, phone, message] of cases) {
      const { w, calls, tracked, type, $ } = setup();
      let reachedPage = 0;
      w.document.addEventListener('click', () => { reachedPage += 1; });
      if (name) type('bkName', name);
      if (phone) type('bkPhone', phone);
      const ev = new w.MouseEvent('click', { bubbles: true, cancelable: true });
      $('bkSend').dispatchEvent(ev);
      await flush();
      expect(ev.defaultPrevented, `${name} / ${phone}`).toBe(true);
      expect(reachedPage, 'the tracking script never sees a blocked press').toBe(0);
      expect(calls).toHaveLength(0);
      expect(tracked).toHaveLength(0);
      expect($('bkErr').hidden).toBe(false);
      expect($('bkErr').textContent).toBe(message);
      expect($('bkSend').getAttribute('aria-disabled')).toBe('true');
      expect($('bkSend').getAttribute('href')).toBe('https://wa.me/971585882654');
    }
  });

  it('blocks the send even when no API address is configured, and a middle-click is blocked too', async () => {
    const { w, calls, type, $ } = setup({ config: { apiBase: '' } });
    type('bkPhone', '+971501234567');
    const ev = new w.MouseEvent('click', { bubbles: true, cancelable: true });
    $('bkSend').dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    const aux = new w.MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 });
    $('bkSend').dispatchEvent(aux);
    expect(aux.defaultPrevented).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('marks the fields and clears the message as soon as both are fixed, then lets the press through to the page', async () => {
    const { w, type, $ } = setup();
    let reachedPage = 0;
    w.document.addEventListener('click', () => { reachedPage += 1; });
    $('bkSend').dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect($('bkName').getAttribute('aria-invalid')).toBe('true');
    expect($('bkPhone').getAttribute('aria-invalid')).toBe('true');
    type('bkName', 'Sara');
    expect($('bkName').getAttribute('aria-invalid')).toBe('false');
    expect($('bkErr').textContent).toBe('Please add a number we can reach you on.');
    type('bkPhone', '+971 50 123 4567');
    expect($('bkErr').hidden).toBe(true);
    expect($('bkSend').getAttribute('aria-disabled')).toBe('false');
    const ev = new w.MouseEvent('click', { bubbles: true, cancelable: true });
    $('bkSend').dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(reachedPage).toBe(1);
  });

  it('never stops the click once name and phone are given: WhatsApp opens even when saving fails', async () => {
    const { w, type, $ } = setup();
    w.fetch = vi.fn(async () => { throw new Error('offline'); });
    type('bkName', 'Sara');
    type('bkPhone', '+971501234567');
    const ev = new w.MouseEvent('click', { bubbles: true, cancelable: true });
    $('bkSend').dispatchEvent(ev);
    await flush();
    expect(ev.defaultPrevented).toBe(false);
    // the unsent copy is kept for a retry on the next page load
    expect(JSON.parse(w.localStorage.getItem('motrox_pending_leads'))).toHaveLength(1);
  });

  it('saves a half-finished quiz as an unfinished entry a moment after typing stops, only once there is a phone', async () => {
    vi.useFakeTimers();
    try {
      const { calls, type } = setup();
      type('bkName', 'Sara');
      vi.advanceTimersByTime(2000);
      expect(calls).toHaveLength(0); // no way to reach them yet
      type('bkPhone', '+971501234567');
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
      expect(calls.map((c) => c.url)).toEqual(['https://api.test/api/v1/captures']);
      expect(calls[0].body.name).toBe('Sara');
      type('bkPhone', '+971501234567');
      vi.advanceTimersByTime(2000);
      expect(calls).toHaveLength(1); // nothing new: not sent again
    } finally {
      vi.useRealTimers();
    }
  });

  it('still saves an unfinished entry when the visitor typed a phone but left before giving a name', async () => {
    vi.useFakeTimers();
    try {
      const { calls, type } = setup();
      type('bkPhone', '0501234567');
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
      expect(calls.map((c) => c.url.split('/').pop())).toEqual(['captures']);
      expect(calls[0].body.name).toBe('Offer page visitor (no name given)');
      expect(calls[0].body.page).toBe('landing/index.html');
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses one key for the unfinished entry and the final send, so one person never appears twice', async () => {
    vi.useFakeTimers();
    try {
      const { calls, type, send } = setup();
      type('bkPhone', '+971501234567');
      vi.advanceTimersByTime(2000);
      type('bkName', 'Sara');
      send();
      await Promise.resolve();
      const keys = calls.map((c) => c.body.idempotency_key);
      expect(calls.map((c) => c.url.split('/').pop())).toEqual(['captures', 'leads']);
      expect(keys[0]).toBe(keys[1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does nothing at all when no API address is configured, or live capture is off', async () => {
    const off = setup({ config: { apiBase: '' } });
    off.type('bkPhone', '+971501234567'); off.send(); await flush();
    expect(off.calls).toHaveLength(0);
    vi.useFakeTimers();
    try {
      const noLive = setup({ config: { apiBase: 'https://api.test/api/v1', liveCapture: false } });
      noLive.type('bkName', 'Sara');
      noLive.type('bkPhone', '+971501234567');
      vi.advanceTimersByTime(2000);
      expect(noLive.calls).toHaveLength(0); // no live capture ...
      noLive.send();
      await Promise.resolve();
      expect(noLive.calls.map((c) => c.url.split('/').pop())).toEqual(['leads']); // ... but the send is still saved
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries a copy the browser could not send earlier', async () => {
    const item = { key: 'k1', t: Date.now(), payload: { idempotency_key: 'k1', name: 'Old', phone: '+971501111111' } };
    const { calls } = setup({ pending: JSON.stringify([item]) });
    await flush();
    expect(calls.map((c) => c.body.idempotency_key)).toEqual(['k1']);
  });
});

describe('the offer page', () => {
  it('has the name and phone inside the scrolling area of the last step, and loads the script after the tracking script', () => {
    expect(PAGE).toContain('id="bkName"');
    expect(PAGE).toContain('id="bkPhone"');
    expect(PAGE).toMatch(/<div class="bkq-scroll">\s*<div class="bkq-contact">[\s\S]*?id="bkPhone"[\s\S]*?id="bkMsg"[\s\S]*?<\/section>/);
    expect(PAGE.indexOf('assets/js/tracking.js')).toBeGreaterThan(-1);
    expect(PAGE.indexOf('assets/js/offer.js')).toBeGreaterThan(PAGE.indexOf('assets/js/tracking.js'));
  });
  it('marks the name and phone as required, has the message box, and links to the privacy policy', () => {
    expect(PAGE).toMatch(/id="bkName"[^>]*placeholder="Your name" aria-label="Your name, required" required aria-required="true"/);
    expect(PAGE).toMatch(/id="bkPhone"[^>]*placeholder="Phone number" aria-label="Phone number, required" required aria-required="true"/);
    expect(PAGE).not.toMatch(/aria-label="(Your name|Phone number), optional"|Optional\. We keep your answers/);
    expect(PAGE).toContain('id="bkErr" role="alert" hidden');
    expect(PAGE).toMatch(/Your name and phone number are needed so we can confirm your booking\. We keep your answers and number only to follow up on this request\. <a href="\.\.\/privacy\.html">Privacy policy<\/a>/);
  });
});
