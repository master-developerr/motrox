// Our own log of phone and WhatsApp taps (assets/js/tracking.js), run for real inside a simulated browser.
// What must hold: each real tap is reported once to our API, with where it was and where the visit came from, and
// never a phone number or a name; it works whatever the cookie choice or tracker setup; and it never changes the tap.
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const root = new URL('../../', import.meta.url);
const src = readFileSync(new URL('assets/js/tracking.js', root), 'utf8');
const API = 'https://api.example.test/api/v1';
const HOSTS = ['www.example-motrox.test'];
const PAGE = `<!doctype html><html><head></head><body>
<header><a id="callh" href="tel:+97144918009">Call</a><a id="wah" href="https://wa.me/971585882654?text=Hi">Book</a></header>
<main><section id="hero"><a id="wab" href="https://wa.me/971585882654">Book</a><a id="data" data-wa href="/contact">Chat</a><a id="plain" href="/about">About</a></section>
<a id="bkSend" href="https://wa.me/971585882654?text=quiz">Send</a>
<div class="form-status"><a id="back" href="https://wa.me/971585882654?text=x">Didn't open?</a></div></main>
<footer><a id="callf" href="tel:+97144918009">Call</a></footer></body></html>`;

async function open({ config = { apiBase: API, tracking: { hosts: HOSTS } }, url = 'https://www.example-motrox.test/services/major-service.html', attribution = null, fetchImpl } = {}) {
  const dom = new JSDOM(PAGE, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const fetchMock = vi.fn(fetchImpl ?? (() => Promise.resolve({ ok: true })));
  w.fetch = fetchMock;
  if (attribution) w.sessionStorage.setItem('motrox_attribution', JSON.stringify(attribution));
  w.MOTROX_CONFIG = config;
  w.eval(src);
  await new Promise((r) => setTimeout(r, 20));
  const taps = () => fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/taps')).map((c) => ({ url: c[0], init: c[1], body: JSON.parse(c[1].body) }));
  const click = (id) => w.document.getElementById(id).dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  return { w, fetchMock, taps, click };
}

describe('phone and WhatsApp taps are reported to our own API', () => {
  it('reports a phone tap with the button location, the page and where the visit came from', async () => {
    const s = await open({ attribution: { gclid: 'g123', utm_campaign: 'c1', landing_page: '/?gclid=g123' } });
    s.click('callf');
    const [t] = s.taps();
    expect(s.taps()).toHaveLength(1);
    expect(t.url).toBe(`${API}/taps`);
    expect(t.init.method).toBe('POST');
    expect(t.init.keepalive).toBe(true);
    expect(t.body).toEqual({ kind: 'phone', location: 'footer', page: 'services/major-service.html', attribution: { gclid: 'g123', utm_campaign: 'c1', landing_page: '/?gclid=g123' } });
  });

  it('reports WhatsApp taps from a wa.me link and from a data-wa link', async () => {
    const s = await open();
    s.click('wah');
    s.click('data');
    expect(s.taps().map((t) => [t.body.kind, t.body.location])).toEqual([['whatsapp', 'header'], ['whatsapp', 'hero']]);
  });

  it('names the home page index.html', async () => {
    const s = await open({ url: 'https://www.example-motrox.test/' });
    s.click('callh');
    expect(s.taps()[0].body.page).toBe('index.html');
  });

  it('does not report ordinary links, the quiz send button or the "Didn\'t open?" link', async () => {
    const s = await open();
    s.click('plain');
    s.click('bkSend');
    s.click('back');
    expect(s.taps()).toHaveLength(0);
  });

  it('never sends a phone number, a name or a message', async () => {
    const s = await open();
    s.click('callh');
    s.click('wab');
    for (const t of s.taps()) expect(JSON.stringify(t.body)).not.toMatch(/97144918009|971585882654|text=/);
  });

  it('works with no tracker ids at all and with a remembered "No thanks"', async () => {
    const s = await open();
    s.w.localStorage.setItem('mx-consent', JSON.stringify({ v: 'denied', t: Date.now() }));
    s.click('callf');
    expect(s.taps()).toHaveLength(1);
  });

  it('stays off on an address that is not listed and when no API address is set', async () => {
    const a = await open({ url: 'https://some-preview.example.test/' });
    a.click('callf');
    expect(a.taps()).toHaveLength(0);
    const b = await open({ config: { tracking: { hosts: HOSTS } } });
    b.click('callf');
    expect(b.fetchMock).not.toHaveBeenCalled();
  });

  it('never blocks or changes the tap when the report fails', async () => {
    const s = await open({ fetchImpl: () => Promise.reject(new Error('offline')) });
    const ev = new s.w.MouseEvent('click', { bubbles: true, cancelable: true });
    s.w.document.getElementById('callf').dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    const t = await open({ fetchImpl: () => { throw new Error('boom'); } });
    expect(() => t.click('callf')).not.toThrow();
  });
});
