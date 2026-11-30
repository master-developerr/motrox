// The admin's security policy must let the browser open the live-update connection.
// Live updates use a WebSocket (wss://) to Supabase Realtime; "https://host" in connect-src does NOT cover it.
// This broke live updates once (Nov 29), and no Node test can notice it, so it is checked here.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const csp = config.headers
  .flatMap((h) => h.headers)
  .find((h) => h.key === 'Content-Security-Policy').value;
const connectSrc = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('connect-src')).split(/\s+/).slice(1);

describe('admin Content-Security-Policy', () => {
  it('allows the Supabase API and the live (wss) connection to the same project host', () => {
    const https = connectSrc.find((s) => /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(s));
    expect(https).toBeTruthy();
    expect(connectSrc).toContain(https.replace('https://', 'wss://'));
  });

  it('lets the page editor show the photos of the website, and only from the website', () => {
    const img = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('img-src')).split(/\s+/).slice(1);
    expect(img).toEqual(expect.arrayContaining(["'self'", 'data:', 'https://motrox.vercel.app', 'https://www.motroxauto.ae', 'https://motrox-api.motrox-api.workers.dev']));
    expect(img.filter((s) => s === '*' || s === 'https:' || s === 'http:')).toEqual([]);
  });

  it('lets the page preview use the website\'s own styles and fonts, and only those', () => {
    const part = (name) => csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(name)).split(/\s+/).slice(1);
    for (const name of ['style-src', 'font-src']) {
      expect(part(name)).toEqual(expect.arrayContaining(["'self'", 'https://motrox.vercel.app', 'https://www.motroxauto.ae']));
      expect(part(name).filter((s) => s === '*' || s === 'https:' || s === 'http:')).toEqual([]);
    }
    expect(part('script-src')).toEqual(["'self'"]); // the preview never runs the website's scripts
  });

  it('does not open connections to anywhere else', () => {
    const allowed = connectSrc.filter((s) => s !== "'self'" && !/\.supabase\.co$/.test(s));
    // the only other place the admin talks to is its own Worker (photo and video uploads)
    expect(allowed).toEqual(['https://motrox-api.motrox-api.workers.dev']);
  });
});
