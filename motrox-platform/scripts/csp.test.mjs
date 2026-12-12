// The admin's security policy must let the browser open the live-update connection.
// Live updates use a WebSocket (wss://) to Supabase Realtime; "https://host" in connect-src does NOT cover it.
// This broke live updates once (Nov 29), and no Node test can notice it, so it is checked here.
// The policy lives in the admin's server rules (hosting/admin.htaccess), which the admin deploy copies to admin.motroxauto.ae.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const rules = readFileSync(new URL('../hosting/admin.htaccess', import.meta.url), 'utf8');
const csp = rules.match(/^Header always set Content-Security-Policy "(.*)"$/m)[1];
const part = (name) => csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(name)).split(/\s+/).slice(1);
const connectSrc = part('connect-src');

describe('admin Content-Security-Policy', () => {
  it('allows the Supabase API and the live (wss) connection to the same project host', () => {
    const https = connectSrc.find((s) => /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(s));
    expect(https).toBeTruthy();
    expect(connectSrc).toContain(https.replace('https://', 'wss://'));
  });

  it('lets the page editor show the photos of the website, and only from the website', () => {
    const img = part('img-src');
    expect(img).toEqual(expect.arrayContaining(["'self'", 'data:', 'https://www.motroxauto.ae', 'https://motrox-api.motrox-api.workers.dev']));
    expect(img.filter((s) => s === '*' || s === 'https:' || s === 'http:')).toEqual([]);
  });

  it('lets the page preview use the website\'s own styles and fonts, and only those', () => {
    for (const name of ['style-src', 'font-src']) {
      expect(part(name)).toEqual(expect.arrayContaining(["'self'", 'https://www.motroxauto.ae']));
      expect(part(name).filter((s) => s === '*' || s === 'https:' || s === 'http:')).toEqual([]);
    }
    expect(part('script-src')).toEqual(["'self'", 'https://accounts.google.com/gsi/client']); // the preview never runs the website's scripts; the only outside script is Google's sign-in button
  });

  it('does not open connections to anywhere else', () => {
    const allowed = connectSrc.filter((s) => s !== "'self'" && !/\.supabase\.co$/.test(s));
    // the only other places the admin talks to are its own Worker (photo and video uploads) and Google's sign-in button
    expect(allowed).toEqual(['https://motrox-api.motrox-api.workers.dev', 'https://accounts.google.com/gsi/']);
  });
});
