// The admin on Hostinger (admin.motroxauto.ae): its server rules must send the security headers and load the app on any address, the deploy workflow must stay off until
// switched on and must only ever write to the admin's own folder, and the website's rules must keep the admin folder out of the website.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { run as addAdminFiles } from './add-admin-hosting-files.mjs';
import { MANIFEST_NAME, parseManifest } from './site-build/hostinger.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const ADMIN = read('../hosting/admin.htaccess');
const SITE = read('../hosting/site.htaccess');
const WORKFLOW = read('../../.github/workflows/deploy-admin.yml');
const made = [];
afterAll(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

/** `Header always set Name "value"` lines of the file, as { name: value }. */
function headers(text) {
  const out = {};
  for (const m of text.matchAll(/^Header always set (\S+) "(.*)"$/gm)) out[m[1]] = m[2];
  return out;
}
// The eight security headers the admin has always sent (they came from the old Vercel settings and are pinned here).
const EXPECTED_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups', // Google's sign-in popup needs this; "same-origin" would cut the popup off from the page
};

describe('admin server rules (hosting/admin.htaccess)', () => {
  it('sets the eight security headers: seven fixed ones and the Content-Security-Policy, and no mention of the retired host', () => {
    const mine = headers(ADMIN);
    expect(Object.keys(mine).sort()).toEqual([...Object.keys(EXPECTED_HEADERS), 'Content-Security-Policy'].sort());
    for (const [name, value] of Object.entries(EXPECTED_HEADERS)) expect(mine[name], name).toBe(value);
    expect(mine['Content-Security-Policy']).not.toContain('vercel');
    expect(ADMIN.toLowerCase()).not.toContain('vercel');
  });

  it('keeps the policy tight: scripts only from itself and Google\'s one sign-in script, connections only to Supabase, its own Worker and Google sign-in, no wildcards', () => {
    const csp = headers(ADMIN)['Content-Security-Policy'];
    const part = (name) => csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(name)).split(/\s+/).slice(1);
    expect(part('script-src')).toEqual(["'self'", 'https://accounts.google.com/gsi/client']); // the Google sign-in button, one exact file
    expect(part('frame-src')).toEqual(["'self'", 'https://accounts.google.com/gsi/']); // the page preview (own pages) and the Google button's own frame; nothing else may be framed
    const connect = part('connect-src');
    const https = connect.find((s) => /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(s));
    expect(https).toBeTruthy();
    expect(connect).toContain(https.replace('https://', 'wss://')); // live updates use a WebSocket
    expect(connect.filter((s) => s !== "'self'" && !/\.supabase\.co$/.test(s))).toEqual(['https://motrox-api.motrox-api.workers.dev', 'https://accounts.google.com/gsi/']);
    expect(part('style-src')).toContain('https://accounts.google.com/gsi/style'); // the Google button's own style file
    for (const name of ['style-src', 'img-src', 'font-src']) {
      expect(part(name), name).toContain('https://www.motroxauto.ae');
      expect(part(name).filter((s) => s === '*' || s === 'https:' || s === 'http:'), name).toEqual([]);
    }
    expect(part('frame-ancestors')).toEqual(["'none'"]);
  });

  it('loads index.html for any address that is not a real file or folder (the page-reload rule), and serves the hosting check files', () => {
    expect(ADMIN).toMatch(/RewriteCond %\{REQUEST_FILENAME\} -f \[OR\]\s*RewriteCond %\{REQUEST_FILENAME\} -d\s*RewriteRule \^ - \[L\]\s*RewriteRule \^ \/index\.html \[L\]/);
    expect(ADMIN.indexOf('^\\.deploy-manifest\\.json$')).toBeGreaterThan(-1);
    expect(ADMIN.indexOf('^\\.deploy-manifest\\.json$')).toBeLessThan(ADMIN.indexOf('(^|/)\\. - [F,L]')); // the fingerprint is allowed before hidden files are refused
    expect(ADMIN.indexOf('^\\.well-known/')).toBeLessThan(ADMIN.indexOf('(^|/)\\. - [F,L]'));
  });

  it('refuses every request that did not come in on its own address, before anything else (found live: www.motroxauto.ae/admin/ served the admin)', () => {
    const guard = ADMIN.match(/RewriteCond %\{HTTP_HOST\} !\^admin\\\. \[NC\]\s*RewriteRule \^ - \[F,L\]/);
    expect(guard).toBeTruthy();
    expect(guard.index).toBeLessThan(ADMIN.indexOf('RewriteCond %{HTTPS}'));
    expect(guard.index).toBeLessThan(ADMIN.indexOf('/index.html [L]'));
    expect(ADMIN.indexOf('RewriteEngine On')).toBeLessThan(guard.index);
  });

  it('never lets the page or the fingerprint come from a cache, and checks the app files on every visit', () => {
    expect(ADMIN).toMatch(/\(html\|json\|txt\|webmanifest\)\$">\s*Header set Cache-Control "no-store"/);
    expect(ADMIN).toMatch(/\(js\|css\|woff2\?\|svg\|png\|jpe\?g\|webp\|ico\)\$">\s*Header set Cache-Control "public, max-age=0, must-revalidate"/);
  });

  it('is https only, lists no folders, never mentions mail, and is plain LF text with every block closed', () => {
    expect(ADMIN).toMatch(/RewriteCond %\{HTTPS\} !=on\s*RewriteCond %\{HTTP:X-Forwarded-Proto\} !=https\s*RewriteRule \^ https:\/\/%\{HTTP_HOST\}%\{REQUEST_URI\} \[R=301,L\]/);
    expect(ADMIN).toContain('Options -Indexes');
    expect(ADMIN.replace(/#.*$/gm, '')).not.toMatch(/\b(MX|SPF|DKIM|DMARC|mail)\b/i);
    expect(ADMIN).not.toContain('\r');
    for (const tag of ['IfModule', 'FilesMatch']) {
      expect((ADMIN.match(new RegExp(`<${tag}[ >]`, 'g')) ?? []).length, tag).toBe((ADMIN.match(new RegExp(`</${tag}>`, 'g')) ?? []).length);
    }
  });
});

describe('the website rules keep the admin folder out of the website', () => {
  it('refuses /admin on every address except the admin\'s own, and does so before anything can serve it', () => {
    expect(SITE).toMatch(/RewriteCond %\{HTTP_HOST\} !\^admin\\\. \[NC\]\s*RewriteRule \^admin\(\/\|\$\) - \[F,L\]/);
    expect(SITE.indexOf('^admin(/|$)')).toBeLessThan(SITE.indexOf('^\\.well-known/'));
  });
});

describe('adding the server rules and the fingerprint to a built admin', () => {
  function fakeDist() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-admin-'));
    made.push(d);
    fs.mkdirSync(path.join(d, 'assets'));
    fs.writeFileSync(path.join(d, 'index.html'), '<!doctype html><title>Motrox Admin</title>');
    fs.writeFileSync(path.join(d, 'assets', 'index-abc123.js'), 'console.log(1)');
    return d;
  }
  it('writes .htaccess from admin.htaccess (not the website\'s) and a manifest that lists every file but itself', () => {
    const d = fakeDist();
    const m = addAdminFiles(d);
    expect(fs.readFileSync(path.join(d, '.htaccess'), 'utf8')).toBe(ADMIN.replace(/\r\n/g, '\n'));
    expect(fs.readFileSync(path.join(d, '.htaccess'), 'utf8')).not.toBe(SITE);
    const onDisk = parseManifest(fs.readFileSync(path.join(d, MANIFEST_NAME), 'utf8'));
    expect(onDisk.id).toBe(m.id);
    expect(Object.keys(onDisk.files).sort()).toEqual(['.htaccess', 'assets/index-abc123.js', 'index.html']);
  });
  it('refuses a folder that is not a built admin, so nothing odd can be uploaded', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-admin-'));
    made.push(empty);
    expect(() => addAdminFiles(empty)).toThrow(/build the admin first/);
  });
});

describe('the admin deploy workflow', () => {
  it('stays off until HOSTINGER_ADMIN_DEPLOY is "true", and runs only in its own GitHub Environment "admin"', () => {
    expect(WORKFLOW).toMatch(/if: vars\.HOSTINGER_ADMIN_DEPLOY == 'true'/);
    expect(WORKFLOW).toMatch(/environment: admin\s*$/m);
    expect(WORKFLOW).not.toMatch(/DEPLOY_TARGET|HOSTINGER_DEPLOY\b/); // it cannot be steered to (or started by) the website's settings
  });
  it('builds the admin, scans the build for secrets, adds the admin rules, and uploads that folder with the shared upload script', () => {
    // lastIndexOf: the two scripts also appear earlier, in the list of files that start the workflow
    const order = ['run: npm ci', 'run: npm run build -w @motrox/admin', 'run: node scripts/check-bundle.mjs', 'run: node motrox-platform/scripts/add-admin-hosting-files.mjs', 'run: node motrox-platform/scripts/deploy-hostinger.mjs'].map((s) => WORKFLOW.lastIndexOf(s));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(WORKFLOW).toContain('--dir motrox-platform/apps/admin/dist');
  });
  it('takes the folder, address and password only from the admin environment, and prints no secret', () => {
    for (const k of ['HOSTINGER_REMOTE_DIR', 'SITE_URL', 'HOSTINGER_USER', 'HOSTINGER_HOST', 'HOSTINGER_PROTOCOL']) expect(WORKFLOW).toContain(`${k}: \${{ vars.${k} }}`);
    expect(WORKFLOW).toContain('LFTP_PASSWORD: ${{ secrets.HOSTINGER_PASSWORD }}');
    expect(WORKFLOW).not.toMatch(/echo .*(PASSWORD|SECRET|TOKEN)/i);
    expect(WORKFLOW).not.toMatch(/motroxauto\.ae\/public_html(?!\/admin)/); // never the website's folder
  });
  it('can be started by hand with a dry run, and only one runs at a time', () => {
    expect(WORKFLOW).toMatch(/workflow_dispatch:[\s\S]*dry_run:/);
    expect(WORKFLOW).toMatch(/concurrency:\s*group: deploy-admin\s*cancel-in-progress: false/);
    expect(WORKFLOW).toMatch(/permissions:\s*contents: read/);
  });
});
