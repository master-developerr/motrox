// Input validation on the website's enquiry form, run against the real home page and the real site.js.
// Two promises: obvious mistakes are caught before anything is sent, and anything the form lets through
// is accepted by the server (a real enquiry is never turned away after WhatsApp has opened).
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { leadInput } from '../packages/shared/src/lead.ts';

const root = new URL('../../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const siteJs = readFileSync(new URL('assets/js/site.js', root), 'utf8');
const configJs = readFileSync(new URL('assets/js/config.js', root), 'utf8');
const tick = (ms = 2) => new Promise((r) => setTimeout(r, ms));

async function boot() {
  const dom = new JSDOM(html, { url: 'https://motrox.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const posts = [];
  w.fetch = vi.fn((url, init) => {
    if (init && init.body) posts.push({ url: String(url), body: JSON.parse(init.body) });
    return Promise.resolve({ ok: true, status: 201, json: () => Promise.resolve({}), text: () => Promise.resolve('') });
  });
  w.matchMedia = w.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  w.IntersectionObserver = w.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.open = vi.fn(() => ({}));
  const focused = [];
  const realFocus = w.HTMLElement.prototype.focus;
  w.HTMLElement.prototype.focus = function (...a) { focused.push(this.name); return realFocus.apply(this, a); };
  w.eval(configJs);
  w.eval(siteJs);
  const form = w.document.querySelector('form[data-inquiry]');
  const set = (name, value) => { form.querySelector(`[name="${name}"]`).value = value; };
  const pref = (v) => { const r = form.querySelector(`input[name="contact_pref"][value="${v}"]`); r.checked = true; r.dispatchEvent(new w.Event('change', { bubbles: true })); };
  const submit = async () => {
    const before = posts.filter((p) => p.url.endsWith('/leads')).length;
    form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    return posts.filter((p) => p.url.endsWith('/leads')).slice(before);
  };
  const bad = () => [...form.querySelectorAll('.field.bad')].map((f) => f.querySelector('[name]').name);
  const msg = (name) => form.querySelector(`[name="${name}"]`).closest('.field').querySelector('.err').textContent;
  const fill = (v) => { form.reset(); for (const [k, x] of Object.entries({ name: 'Ali Khan', phone: '+971 50 123 4567', email: '', car: '', message: '', ...v })) set(k, x); };
  return { w, form, posts, set, pref, submit, bad, msg, fill, focused };
}

describe('name', () => {
  it.each([
    ['Ali Khan'], ['Zoë O\'Brien-Smith'], ['محمد الكعبي'], ['李小龍'], ['Al'], ['  Ali   Khan  '], ['J. R. R. Tolkien']
  ])('accepts %s', async (name) => {
    const s = await boot(); s.fill({ name });
    expect(await s.submit()).toHaveLength(1);
  });
  it.each([
    ['', 'Please add your name.'], ['   ', 'Please add your name.'], ['A', 'Please enter your name, using letters.'],
    ['12345', 'Please enter your name, using letters.'], ['!!!', 'Please enter your name, using letters.'],
    ['<script>alert(1)</script>', 'Please enter just your name.'], ['Ali https://spam.example', 'Please enter just your name.'], ['www.spam.example Ali', 'Please enter just your name.']
  ])('rejects %j', async (name, message) => {
    const s = await boot(); s.fill({ name });
    expect(await s.submit()).toHaveLength(0);
    expect(s.bad()).toEqual(['name']);
    expect(s.msg('name')).toBe(message);
  });
});

describe('phone', () => {
  it.each([['+971 50 123 4567'], ['0501234567'], ['(04) 491-8009'], ['00971501234567'], ['+44 20 7946 0958'], ['050.123.4567'], ['1234567']])('accepts %s', async (phone) => {
    const s = await boot(); s.fill({ phone });
    expect(await s.submit()).toHaveLength(1);
  });
  it.each([
    ['', 'Please add a number we can reach you on.'], ['12345', 'Please add a number we can reach you on.'], ['123456', 'Please add a number we can reach you on.'],
    ['abcdefghij', 'Please add a number we can reach you on.'], ['+971 50 123 4567 ext 2', 'Use digits only, for example +971 50 123 4567.'],
    ['050-123-4567x', 'Use digits only, for example +971 50 123 4567.'], ['+971+50 123 4567', 'Use digits only, for example +971 50 123 4567.'],
    ['+971 50 123 4567 890 123', 'That number is too long. Please check it.'], ['0501234567; DROP TABLE leads', 'Use digits only, for example +971 50 123 4567.']
  ])('rejects %j', async (phone, message) => {
    const s = await boot(); s.fill({ phone });
    expect(await s.submit()).toHaveLength(0);
    expect(s.bad()).toEqual(['phone']);
    expect(s.msg('phone')).toBe(message);
  });
});

describe('email, car and message', () => {
  it('email is optional', async () => {
    const s = await boot(); s.fill({ email: '' });
    expect(await s.submit()).toHaveLength(1);
  });
  it.each([['a@b.co'], ['first.last+tag@sub.example.com'], ['  ali@example.com  ']])('accepts email %j', async (email) => {
    const s = await boot(); s.fill({ email });
    expect(await s.submit()).toHaveLength(1);
  });
  it.each([['a@b'], ['a b@c.co'], ['a@@b.co'], ['a@b..co'], ['@b.co'], ['a@.co'], ['a@b.c'], ['"a"@b.co'], ['<a@b.co>']])('rejects email %j', async (email) => {
    const s = await boot(); s.fill({ email });
    expect(await s.submit()).toHaveLength(0);
    expect(s.bad()).toEqual(['email']);
    expect(s.msg('email')).toBe('Please check your email address.');
  });
  it('choosing "Email" as the way to reach you requires an email, and fixing either clears it', async () => {
    const s = await boot(); s.fill({ email: '' });
    s.pref('Email');
    expect(s.bad()).toEqual(['email']);
    expect(await s.submit()).toHaveLength(0);
    s.pref('WhatsApp');
    expect(s.bad()).toEqual([]);
    expect(await s.submit()).toHaveLength(1);
  });
  it('rejects markup in the car field and an over-long car or message', async () => {
    let s = await boot(); s.fill({ car: '<b>BMW</b>' });
    expect(await s.submit()).toHaveLength(0); expect(s.bad()).toEqual(['car']);
    s = await boot(); s.fill({ car: 'x'.repeat(151) });
    expect(await s.submit()).toHaveLength(0);
    s = await boot(); s.fill({ message: 'm'.repeat(4001) });
    expect(await s.submit()).toHaveLength(0); expect(s.bad()).toEqual(['message']);
  });
  it('a message may contain symbols, new lines and angle brackets (it is only ever shown as text)', async () => {
    const s = await boot(); s.fill({ message: 'Noise at <40 km/h\nSteering pulls left & shakes' });
    const [p] = await s.submit();
    expect(p.body.message).toBe('Noise at <40 km/h\nSteering pulls left & shakes');
  });
});

describe('what the screen does', () => {
  it('marks every bad field, tells screen readers, focuses the first, and clears as the person types', async () => {
    const s = await boot(); s.fill({ name: '', phone: '12', email: 'nope' });
    await s.submit();
    expect(s.bad()).toEqual(['name', 'phone', 'email']);
    for (const n of ['name', 'phone', 'email']) {
      const inp = s.form.querySelector(`[name="${n}"]`);
      expect(inp.getAttribute('aria-invalid')).toBe('true');
      expect(s.form.ownerDocument.getElementById(inp.getAttribute('aria-describedby')).textContent.length).toBeGreaterThan(5);
    }
    expect(s.focused[0]).toBe('name');
    const ph = s.form.querySelector('[name="phone"]');
    ph.value = '+971 50 123 4567'; ph.dispatchEvent(new s.w.Event('input', { bubbles: true }));
    expect(s.bad()).toEqual(['name', 'email']);
  });
  it('checks a filled field when the person leaves it, but never nags an empty one', async () => {
    const s = await boot(); s.fill({ email: '', phone: '' });
    const email = s.form.querySelector('[name="email"]'), phone = s.form.querySelector('[name="phone"]');
    email.value = 'oops@'; email.dispatchEvent(new s.w.FocusEvent('focusout', { bubbles: true }));
    expect(s.bad()).toEqual(['email']);
    phone.dispatchEvent(new s.w.FocusEvent('focusout', { bubbles: true }));
    expect(s.bad()).toEqual(['email']);
  });
  it('sends nothing and does not open WhatsApp when the form is invalid', async () => {
    const s = await boot(); s.fill({ phone: 'abc' });
    await s.submit();
    expect(s.posts.filter((p) => p.url.endsWith('/leads'))).toHaveLength(0);
    expect(s.w.open).not.toHaveBeenCalled();
  });
});

describe('cleaning', () => {
  it('trims, collapses spaces in the name, and removes control and invisible characters', async () => {
    const s = await boot();
    s.fill({ name: '  Ali​   ‮Khan\u0007 ', phone: ' +971 50 123 4567\u0000 ', email: ' A@Example.com ', car: ' BMW‏ X5 ', message: ' hi\u0001 ' });
    const [p] = await s.submit();
    expect(p.body).toMatchObject({ name: 'Ali Khan', phone: '+971 50 123 4567', email: 'A@Example.com', car: 'BMW X5', message: 'hi' });
  });
  it('an unknown service value (a tampered dropdown) is dropped, a real one is kept', async () => {
    let s = await boot(); s.fill({});
    const sel = s.form.querySelector('select[name="service"]');
    const o = s.w.document.createElement('option'); o.value = 'Free iPhone'; o.text = 'Free iPhone'; sel.appendChild(o); sel.value = 'Free iPhone'; sel.removeChild(o);
    let [p] = await s.submit();
    expect(p.body.service ?? '').toBe('');
    s = await boot(); s.fill({});
    s.form.querySelector('select[name="service"]').value = 'Brake service';
    [p] = await s.submit();
    expect(p.body.service).toBe('Brake service');
  });
  it('a missing or tampered "how to reach you" falls back to WhatsApp', async () => {
    const s = await boot(); s.fill({});
    s.form.querySelectorAll('input[name="contact_pref"]').forEach((r) => { r.checked = false; });
    const [p] = await s.submit();
    expect(p.body.contact_pref).toBe('WhatsApp');
  });
});

describe('live capture only saves what can reach the person', () => {
  async function typed(v) {
    const s = await boot(); s.fill(v);
    s.form.querySelector('[name="phone"]').dispatchEvent(new s.w.FocusEvent('focusout', { bubbles: true }));
    await tick();
    return s.posts.filter((p) => p.url.endsWith('/captures'));
  }
  it('saves a usable phone number', async () => { expect(await typed({ phone: '+971 50 123 4567' })).toHaveLength(1); });
  it('saves a valid email even without a phone', async () => { expect(await typed({ phone: '', email: 'ali@example.com' })).toHaveLength(1); });
  it('ignores letters, short numbers and half-typed emails', async () => {
    expect(await typed({ phone: 'abcdefghij' })).toHaveLength(0);
    expect(await typed({ phone: '12345' })).toHaveLength(0);
    expect(await typed({ phone: '', email: 'ali@' })).toHaveLength(0);
  });
  it('saves the cleaned text, not hidden characters', async () => {
    const [c] = await typed({ name: 'Ali​ Khan', phone: '+971 50 123 4567\u0000' });
    expect(c.body.name).toBe('Ali Khan');
    expect(c.body.phone).toBe('+971 50 123 4567');
  });
});

describe('the server accepts everything the form lets through (2000 random enquiries)', () => {
  const rng = (() => { let a = 0x9e3779b9; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  const pick = (a) => a[Math.floor(rng() * a.length)];
  const pool = ['Ali', 'Khan', 'محمد', 'الكعبي', 'Zoë', '李', "O'Brien", '-', '.', ' ', '  ', '1', '23', '+', '(', ')', '<', '>', '"', '\\', '@', 'a@b.co', 'x@y', 'www.', 'http://', '​', '‮', '\u0000', '\u0007', '\n', '😀', '%', ';', '--', "'; DROP TABLE leads;--", 'ﷺ', '0501234567', '+971 50 123 4567', '9'.repeat(20)];
  const text = (max) => { let s = ''; const n = Math.floor(rng() * 8); for (let i = 0; i < n; i++) s += pick(pool); return s.slice(0, max); };
  const damage = (v, max) => (rng() < 0.45 ? v : (v + text(12)).slice(0, max));
  const names = ['Ali Khan', 'محمد الكعبي', "Zoë O'Brien-Smith", '李小龍', 'Maria da Silva'];
  const phones = ['+971 50 123 4567', '0501234567', '(04) 491-8009', '+44 20 7946 0958', '00971501234567'];
  const emails = ['', '', 'ali@example.com', 'first.last+tag@sub.example.com', 'bad@'];
  it('never posts something the server would refuse, and never posts invisible characters', async () => {
    const s = await boot();
    let posted = 0, held = 0;
    for (let i = 0; i < 2000; i++) {
      s.fill({ name: damage(pick(names), 160), phone: damage(pick(phones), 60), email: damage(pick(emails), 300), car: damage(pick(['', 'BMW X5 2019', 'Range Rover']), 160), message: rng() < 0.2 ? 'm'.repeat(Math.floor(rng() * 4200)) : text(80) });
      s.pref(pick(['WhatsApp', 'Call', 'Email']));
      const sent = await s.submit();
      if (!sent.length) { held++; continue; }
      posted++;
      const parsed = leadInput.safeParse(sent[0].body);
      expect(parsed.success, JSON.stringify(sent[0].body)).toBe(true);
      expect(JSON.stringify(sent[0].body)).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F​-‏‪-‮⁦-⁩﻿]/);
      expect(parsed.data.name).toBe(sent[0].body.name); /* nothing the server had to cut */
      expect(parsed.data.phone).toBe(sent[0].body.phone);
    }
    expect(posted).toBeGreaterThan(50);
    expect(held).toBeGreaterThan(500);
  }, 60000);
});
