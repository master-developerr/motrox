// Hosting on Hostinger: the server rules, the build for it, the upload plan and the upload itself (with a fake server).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { runBuild } from './build-site.mjs';
import { deploy, runLftp, verifyDeploy } from './deploy-hostinger.mjs';
import { run as reportRun } from './report-build.mjs';
import { lftpScript, listScript, parseListing, planDeploy } from './site-build/deploy-plan.mjs';
import { MANIFEST_NAME, buildManifest, parseManifest, walkFiles } from './site-build/hostinger.mjs';
import { BASELINE } from './site-build/settings.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const HTACCESS = fs.readFileSync(new URL('../hosting/site.htaccess', import.meta.url), 'utf8');
const made = [];
afterAll(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const tmp = (p = 'mx-host-') => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); made.push(d); return d; };

// ---- a small interpreter for the rewrite rules in the file, enough to prove the redirects -----------------------------
function parseRules(text) {
  const rules = [];
  let conds = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    let m = line.match(/^RewriteCond\s+(\S+)\s+(\S+)(?:\s+\[(.*)\])?$/);
    if (m) { conds.push({ test: m[1], pattern: m[2], flags: (m[3] ?? '').split(',') }); continue; }
    m = line.match(/^RewriteRule\s+(\S+)\s+(\S+)(?:\s+\[(.*)\])?$/);
    if (m) { rules.push({ pattern: m[1], target: m[2], flags: (m[3] ?? '').split(','), conds }); conds = []; }
  }
  return rules;
}
const RULES = parseRules(HTACCESS);

function condOk(c, req) {
  const value = c.test
    .replace('%{HTTPS}', req.scheme === 'https' ? 'on' : 'off')
    .replace('%{HTTP_HOST}', req.host)
    .replace('%{HTTP:X-Forwarded-Proto}', req.forwardedProto ?? '')
    .replace('%{THE_REQUEST}', `GET ${req.path}${req.query ? '?' + req.query : ''} HTTP/1.1`);
  let pattern = c.pattern;
  const negate = pattern.startsWith('!');
  if (negate) pattern = pattern.slice(1);
  const ok = pattern.startsWith('=') ? value === pattern.slice(1) : new RegExp(pattern, c.flags.includes('NC') ? 'i' : '').test(value);
  return negate ? !ok : ok;
}

/** One request through the rules: either a redirect, a refusal, or "served as it is". */
function step(req) {
  for (const r of RULES) {
    if (!new RegExp(r.pattern).test(req.path.replace(/^\//, ''))) continue;
    if (!r.conds.every((c) => condOk(c, req))) continue;
    if (r.flags.includes('F')) return { status: 403 };
    if (r.target === '-') return { status: 200 }; // matched and left alone: no later rule applies (L)
    const redirect = r.flags.find((f) => f.startsWith('R'));
    if (redirect) {
      const code = Number(redirect.split('=')[1] ?? 302);
      let to = r.target.replace('%{REQUEST_URI}', req.path).replace('%{HTTP_HOST}', req.host);
      if (to.startsWith('/')) to = `${req.scheme}://${req.host}${to}`;
      if (req.query && !to.includes('?')) to += `?${req.query}`;
      return { status: code, location: to };
    }
  }
  return { status: 200 };
}

/** Follows redirects the way a browser does. */
function visit(url, { forwardedProto } = {}) {
  const chain = [];
  let current = url;
  for (let hop = 0; hop < 6; hop++) {
    const u = new URL(current);
    const res = step({ scheme: u.protocol.slice(0, -1), host: u.host, path: u.pathname, query: u.search.slice(1), forwardedProto });
    chain.push({ url: current, status: res.status });
    if (!res.location) return { final: current, status: res.status, chain };
    current = res.location;
  }
  throw new Error(`redirect loop: ${chain.map((c) => c.url).join(' -> ')}`);
}

describe('the server rules: addresses', () => {
  it('sends http and the bare domain to https://www in one hop, keeping the query (advert tags are never lost)', () => {
    expect(visit('http://motroxauto.ae/services/brake-service.html?utm_source=google&gclid=abc').final).toBe('https://www.motroxauto.ae/services/brake-service.html?utm_source=google&gclid=abc');
    expect(visit('http://www.motroxauto.ae/').final).toBe('https://www.motroxauto.ae/');
    expect(visit('https://motroxauto.ae/about.html').final).toBe('https://www.motroxauto.ae/about.html');
    expect(visit('http://motroxauto.ae/').chain).toHaveLength(2);
  });
  it('does not loop when the CDN in front says the visit was https', () => {
    expect(visit('http://www.motroxauto.ae/about.html', { forwardedProto: 'https' }).chain).toHaveLength(1);
  });
  it('the staging address keeps its own name and only gets https', () => {
    expect(visit('http://staging.motroxauto.ae/brakes.html').final).toBe('https://staging.motroxauto.ae/services/brake-service.html');
  });
  it('serves the site as it is: pages, scripts, and the hosting check files', () => {
    for (const p of ['/', '/about.html', '/services/', '/services/brake-service.html', '/assets/js/tracking.js', '/landing/', '/robots.txt', '/.well-known/acme-challenge/abc', `/${MANIFEST_NAME}`]) {
      const v = visit(`https://www.motroxauto.ae${p}`);
      expect(v, p).toMatchObject({ status: 200, final: `https://www.motroxauto.ae${p}` });
    }
  });
  it('sends the old landing page address /offer/ to /landing/ in one 301, keeping the advert tags', () => {
    for (const from of ['/offer/', '/offer', '/offer/index.html']) {
      const v = visit(`https://www.motroxauto.ae${from}?utm_source=google&gclid=abc`);
      expect(v.final, from).toBe('https://www.motroxauto.ae/landing/?utm_source=google&gclid=abc');
      expect(v.chain.map((c) => c.status), from).toEqual([301, 200]);
    }
    expect(visit('https://www.motroxauto.ae/landing/').status).toBe(200);
    expect(visit('https://www.motroxauto.ae/offers.html').status).toBe(200); // only the folder, not any name that starts with "offer"
  });
  it('never serves hidden files or folders', () => {
    for (const p of ['/.env', '/.git/config', '/.htpasswd', '/assets/.DS_Store', '/blog/.hidden']) expect(visit(`https://www.motroxauto.ae${p}`).status, p).toBe(403);
  });
  it('keeps the admin folder out of the website: /admin is refused on the website addresses, and only on them', () => {
    for (const u of ['https://www.motroxauto.ae/admin/', 'https://www.motroxauto.ae/admin', 'https://www.motroxauto.ae/admin/assets/index.js', 'https://staging.motroxauto.ae/admin/']) {
      expect(visit(u).status, u).toBe(403);
    }
    expect(visit('https://motroxauto.ae/admin/').status).toBe(403); // the bare domain goes to www first, then is refused
    expect(visit('https://admin.motroxauto.ae/admin/x').status).toBe(200); // the admin's own address is never refused by the website's rule
    expect(visit('https://www.motroxauto.ae/administration.html').status).toBe(200); // only the folder, not any name that starts with "admin"
  });
  it('every address in the sitemap is served directly: no redirect, no loop', () => {
    const urls = [...fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(40);
    for (const u of urls) expect(visit(u), u).toMatchObject({ status: 200, final: u });
  });
});

describe('the server rules: the old website’s addresses (plan section 12)', () => {
  const MAP = [
    ['/index.html', '/'], ['/contactpage.php', '/contact.html'], ['/blog.html', '/blog/'], ['/batterys.html', '/services/battery-replacement.html'],
    ['/brakes.html', '/services/brake-service.html'], ['/steering.html', '/services/steering-repair.html'], ['/suspension.html', '/services/suspension-repair.html'],
    ['/detailing.html', '/services/car-detailing.html'], ['/air-conditionning.html', '/services/ac-service-repair.html'],
    ['/emission-testing.html', '/services/car-inspection.html'], ['/mobile-vehicle.html', '/services/'], ['/tinting.html', '/services/'],
  ];
  it.each(MAP)('%s goes to %s with one permanent redirect', (from, to) => {
    const v = visit(`https://www.motroxauto.ae${from}`);
    expect(v.chain).toHaveLength(2);
    expect(v.chain[0].status).toBe(301);
    expect(v.final).toBe(`https://www.motroxauto.ae${to}`);
    expect(v.status).toBe(200);
  });
  it('every new address in the map is a page that exists on the new site', () => {
    for (const [, to] of MAP) {
      const rel = to === '/' ? 'index.html' : to.endsWith('/') ? `${to.slice(1)}index.html` : to.slice(1);
      expect(fs.existsSync(path.join(ROOT, rel)), to).toBe(true);
    }
  });
  it('keeps the visit’s query on the way (an old advert link keeps its tags)', () => {
    expect(visit('https://www.motroxauto.ae/brakes.html?gclid=xyz').final).toBe('https://www.motroxauto.ae/services/brake-service.html?gclid=xyz');
    expect(visit('https://www.motroxauto.ae/index.html?utm_campaign=a').final).toBe('https://www.motroxauto.ae/?utm_campaign=a');
  });
  it('the home page itself (which the server answers with index.html) does not loop', () => {
    expect(visit('https://www.motroxauto.ae/').chain).toHaveLength(1);
    expect(visit('https://www.motroxauto.ae/services/').chain).toHaveLength(1);
  });
  it('leaves the other index pages alone', () => {
    expect(visit('https://www.motroxauto.ae/services/index.html').chain).toHaveLength(1);
  });
});

describe('the server rules: headers and caching', () => {
  it('sets the safe security headers, and no policy that could silently stop the tracking tools', () => {
    for (const h of ['X-Content-Type-Options "nosniff"', 'X-Frame-Options "SAMEORIGIN"', 'Referrer-Policy "strict-origin-when-cross-origin"', 'Strict-Transport-Security "max-age=31536000"', 'Permissions-Policy']) expect(HTACCESS).toContain(h);
    expect(HTACCESS).not.toMatch(/^\s*Header .*Content-Security-Policy/m);
    expect(HTACCESS).not.toMatch(/includeSubDomains|preload/);
  });
  it('keeps the staging address out of Google', () => {
    expect(HTACCESS).toMatch(/SetEnvIfNoCase Host \^staging\\\. is_staging=1/);
    expect(HTACCESS).toMatch(/X-Robots-Tag "noindex, nofollow, noarchive" env=is_staging/);
  });
  it("keeps Hostinger's free temporary address (*.hostingersite.com) out of Google, and only that kind of host", () => {
    expect(HTACCESS).toMatch(/SetEnvIfNoCase Host \\\.hostingersite\\\.com\$ is_staging=1/);
    const re = /\.hostingersite\.com$/i;
    expect(re.test('happy-cornflowerblue-parrot-64.hostingersite.com')).toBe(true);
    for (const real of ['www.motroxauto.ae', 'motroxauto.ae', 'hostingersite.com.evil.test']) expect(re.test(real)).toBe(false);
  });
  it('the workflow maps the FTP name to its address only when HOSTINGER_HOST_IP is set, and validates both', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy-site.yml'), 'utf8');
    const step = wf.slice(wf.indexOf('- name: Point the Hostinger FTP name at its address'), wf.indexOf('- name: Upload to Hostinger'));
    expect(step).toContain("if: vars.HOSTINGER_HOST_IP != ''");
    expect(step).toContain('HOST_IP: ${{ vars.HOSTINGER_HOST_IP }}');
    expect(step).toContain('HOST_NAME: ${{ vars.HOSTINGER_HOST }}');
    expect(step).toMatch(/hstgr\\\.io/);
    expect(step).not.toMatch(/\$\{\{[^}]*\}\}[^\n]*\|\s*sudo/); // values reach the shell only through env, never pasted into the command
    expect(step.indexOf('sudo tee -a /etc/hosts')).toBeGreaterThan(step.indexOf('exit 1'));
  });
  it('pages are checked on every visit, pictures may be kept a week, and the fingerprint is never cached', () => {
    expect(HTACCESS).toMatch(/\(html\|css\|js\|json\|xml\|txt\|webmanifest\)\$">\s*Header set Cache-Control "public, max-age=0, must-revalidate"/);
    expect(HTACCESS).toMatch(/\(jpe\?g\|png\|webp\|avif\|gif\|svg\|ico\|woff2\?\|mp4\|webm\)\$">\s*Header set Cache-Control "public, max-age=604800"/);
    expect(HTACCESS).toMatch(/\\\.deploy-manifest\\\.json\$">\s*Header set Cache-Control "no-store"/);
    expect(HTACCESS.indexOf('no-store')).toBeGreaterThan(HTACCESS.indexOf('max-age=0, must-revalidate'));
  });
  it('lists no directories, serves 404.html for a missing page, and never mentions mail', () => {
    expect(HTACCESS).toContain('Options -Indexes');
    expect(HTACCESS).toContain('ErrorDocument 404 /404.html');
    expect(HTACCESS.replace(/#.*$/gm, '')).not.toMatch(/\b(MX|SPF|DKIM|DMARC|mail)\b/i);
  });
  it('is plain LF text with every block opened and closed', () => {
    expect(HTACCESS).not.toContain('\r');
    for (const tag of ['IfModule', 'FilesMatch']) {
      expect((HTACCESS.match(new RegExp(`<${tag}[ >]`, 'g')) ?? []).length, tag).toBe((HTACCESS.match(new RegExp(`</${tag}>`, 'g')) ?? []).length);
    }
  });
});

describe('building for Hostinger', () => {
  const quiet = () => {};
  it('adds .htaccess and a manifest, changes no other file, and does not say "ready" itself', async () => {
    const plainOut = path.join(ROOT, '_t_plain_' + process.pid);
    const hostOut = path.join(ROOT, '_t_host_' + process.pid);
    made.push(plainOut, hostOut);
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    const a = await runBuild({ root: ROOT, out: plainOut, target: 'plain', log: quiet });
    const b = await runBuild({ root: ROOT, out: hostOut, target: 'hostinger', log: quiet, fetchImpl });
    expect(a.manifestId).toBeNull();
    expect(fs.existsSync(path.join(plainOut, '.htaccess'))).toBe(false);
    const plainFiles = walkFiles(plainOut);
    const hostFiles = walkFiles(hostOut);
    expect(hostFiles.filter((f) => !plainFiles.includes(f)).sort()).toEqual(['.deploy-manifest.json', '.htaccess']);
    for (const f of plainFiles) expect(fs.readFileSync(path.join(hostOut, f)).equals(fs.readFileSync(path.join(plainOut, f))), f).toBe(true);
    const m = parseManifest(fs.readFileSync(path.join(hostOut, MANIFEST_NAME), 'utf8'));
    expect(m.id).toBe(b.manifestId);
    expect(Object.keys(m.files)).toContain('.htaccess');
    expect(Object.keys(m.files)).not.toContain(MANIFEST_NAME);
    expect(Object.keys(m.files)).toHaveLength(hostFiles.length - 1);
    expect(fetchImpl).not.toHaveBeenCalled();
  }, 60000);
  it('refuses an unknown target', async () => {
    await expect(runBuild({ root: ROOT, out: path.join(ROOT, '_t_x_' + process.pid), target: 'netlify', log: quiet })).rejects.toThrow(/hostinger .* or plain/);
  });
  it('with a release, it reports "failed" if the build fails, but never "ready" (the upload does that)', async () => {
    const out = path.join(ROOT, '_t_rep_' + process.pid);
    made.push(out);
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push(JSON.parse(init.body)); return new Response('{}'); };
    const release = path.join(tmp(), 'release.json');
    fs.writeFileSync(release, JSON.stringify({ ok: true, version: 9, snapshot: { schema: 1, settings: { ...BASELINE } } }));
    await runBuild({ root: ROOT, out, releaseFile: release, apiBase: 'https://api.test/api/v1', token: 't'.repeat(40), target: 'hostinger', log: quiet, fetchImpl });
    expect(calls).toEqual([]);
    fs.writeFileSync(release, JSON.stringify({ ok: true, version: 9, snapshot: { schema: 1, settings: { ...BASELINE }, tracking: { meta_enabled: true, meta_pixel_id: 'bad' } } }));
    await expect(runBuild({ root: ROOT, out, releaseFile: release, apiBase: 'https://api.test/api/v1', token: 't'.repeat(40), target: 'hostinger', log: quiet, fetchImpl })).rejects.toThrow();
    expect(calls).toEqual([{ version: 9, state: 'failed', message: expect.stringContaining('Meta Pixel id') }]);
  }, 60000);
});

describe('the manifest', () => {
  it('is the same for the same files, and changes when one byte does', () => {
    const d = tmp();
    fs.mkdirSync(path.join(d, 'a'));
    fs.writeFileSync(path.join(d, 'a', 'x.txt'), 'one');
    fs.writeFileSync(path.join(d, 'y.html'), 'two');
    const m1 = buildManifest(d, new Date(0));
    const m2 = buildManifest(d, new Date(5000));
    expect(m1.id).toBe(m2.id);
    fs.writeFileSync(path.join(d, 'a', 'x.txt'), 'onE');
    expect(buildManifest(d).id).not.toBe(m1.id);
  });
  it('rejects anything that is not a manifest', () => {
    for (const bad of [null, '', 'nope', '{}', '[]', JSON.stringify({ version: 2, id: 'a', files: {} }), JSON.stringify({ version: 1, id: 'a', files: { 'x': { sha256: 'zz', size: 1 } } }), JSON.stringify({ version: 1, id: 'a', files: [] })]) {
      expect(parseManifest(bad), String(bad)).toBeNull();
    }
  });
});

const H = (c) => String(c).repeat(64);
const manifest = (files) => ({ version: 1, id: 'm', built_at: '', files: Object.fromEntries(Object.entries(files).map(([p, c]) => [p, { sha256: H(c), size: 1 }])) });

describe('planDeploy', () => {
  it('first deploy into a new, empty folder: everything is uploaded, in a safe order, with the manifest last', () => {
    const local = manifest({ 'index.html': 'a', '.htaccess': 'b', 'assets/js/x.js': 'c', 'assets/img/p.webp': 'd', 'about.html': 'e', '.well-known/security.txt': 'f' });
    const plan = planDeploy({ local, remote: null, remoteNames: ['.well-known', 'cgi-bin', 'default.php'] });
    expect(plan.first).toBe(true);
    expect(plan.remove).toEqual([]);
    const order = plan.upload;
    expect(order.at(-1)).toBe(MANIFEST_NAME);
    expect(order.at(-2)).toBe('.htaccess');
    expect(order.indexOf('assets/img/p.webp')).toBeLessThan(order.indexOf('about.html'));
    expect(order.indexOf('assets/js/x.js')).toBeLessThan(order.indexOf('index.html'));
    expect(plan.dirs).toEqual(['.well-known', 'assets/img', 'assets/js']);
  });
  it('refuses a first deploy into a folder that holds the old website, and says what it saw', () => {
    const local = manifest({ 'index.html': 'a' });
    expect(() => planDeploy({ local, remote: null, remoteNames: ['index.html', 'contactpage.php', '.htaccess', 'images'] })).toThrow(/not empty \(index\.html, contactpage\.php, \.htaccess, images\)/);
    expect(() => planDeploy({ local, remote: null, remoteNames: ['old-site'], keep: ['old-site'] })).not.toThrow();
  });
  it('later deploys send only what changed, and remove only what an earlier deploy put there', () => {
    const remote = manifest({ 'index.html': 'a', 'about.html': 'b', 'gone.html': 'c' });
    const local = manifest({ 'index.html': 'a', 'about.html': 'X', 'new.html': 'd' });
    const plan = planDeploy({ local, remote, remoteNames: ['something-added-by-hand.php', 'index.html'] });
    expect(plan.first).toBe(false);
    expect(plan.upload).toEqual(['about.html', 'new.html', MANIFEST_NAME]);
    expect(plan.remove).toEqual(['gone.html']);
    expect(plan.unchanged).toBe(1);
  });
  it('a file that changed size but not hash, or hash but not size, is still sent', () => {
    const remote = { version: 1, id: 'm', files: { 'a.html': { sha256: H('a'), size: 1 }, 'b.html': { sha256: H('b'), size: 1 } } };
    const local = { version: 1, id: 'n', files: { 'a.html': { sha256: H('a'), size: 2 }, 'b.html': { sha256: H('c'), size: 1 } } };
    expect(planDeploy({ local, remote }).upload.slice(0, 2).sort()).toEqual(['a.html', 'b.html']);
  });
  it('refuses odd file names, and never passes one from an old manifest to the server', () => {
    for (const bad of ['../x.html', '/etc/passwd', 'a b.html', 'a"b.html', 'a;rm.html', 'a\\b.html', 'a/./b.html']) {
      expect(() => planDeploy({ local: manifest({ [bad]: 'a' }), remote: null }), bad).toThrow(/not plain/);
    }
    const plan = planDeploy({ local: manifest({ 'ok.html': 'a' }), remote: manifest({ '../../etc/x': 'a', 'a b.html': 'a', 'old.html': 'a' }) });
    expect(plan.remove).toEqual(['old.html']);
  });
});

describe('the lftp commands', () => {
  const conn = { protocol: 'sftp', host: 'ssh.example-host.test', port: 65002, user: 'u123456789', remoteDir: 'domains/motroxauto.ae/public_html', knownHostsFile: '/tmp/kh' };
  const plan = planDeploy({ local: manifest({ 'index.html': 'a', 'assets/js/x.js': 'b' }), remote: manifest({ 'old.html': 'c' }) });
  it('connect with a pinned host key, upload changed files, remove old ones, and never contain a password', () => {
    const s = lftpScript({ plan, conn, localDir: '/work/_site' });
    expect(s).toContain('StrictHostKeyChecking=yes');
    expect(s).toContain('UserKnownHostsFile=/tmp/kh');
    expect(s).toContain('open -u "u123456789" -p 65002 sftp://ssh.example-host.test');
    expect(s).toContain('cd "domains/motroxauto.ae/public_html"');
    expect(s).toContain('mkdir -p -f "assets/js"');
    expect(s).toMatch(/put -O "assets\/js" "[^"]*x\.js"/);
    expect(s).toContain('rm -f "old.html"');
    expect(s).toContain('set cmd:fail-exit yes');
    expect(s).not.toMatch(/LFTP_PASSWORD|secret/i);
    expect(s).not.toMatch(/open -u "[^"]*",/); // no password after the user name
    expect(s.trim().endsWith('bye')).toBe(true);
    expect(s.trim().split('\n').filter((l) => l.startsWith('put ')).at(-1)).toContain(MANIFEST_NAME);
  });
  it('ftps checks the certificate and the name', () => {
    const s = lftpScript({ plan, conn: { ...conn, protocol: 'ftps', port: 21 }, localDir: '/w' });
    expect(s).toContain('ssl:verify-certificate yes');
    expect(s).toContain('ssl:check-hostname yes');
    expect(s).toContain('ftp:ssl-force yes');
  });
  it('refuses sftp without a host key, an unknown protocol, and addresses, users or folders that are not plain', () => {
    expect(() => lftpScript({ plan, conn: { ...conn, knownHostsFile: undefined }, localDir: '/w' })).toThrow(/host key/);
    expect(() => lftpScript({ plan, conn: { ...conn, protocol: 'ftp' }, localDir: '/w' })).toThrow(/sftp or ftps/);
    for (const bad of [{ host: 'a b' }, { host: 'x;rm' }, { user: 'u"x' }, { port: 0 }, { port: 'x' }, { remoteDir: '../x' }, { remoteDir: 'a b' }, { remoteDir: 'a;b' }]) {
      expect(() => lftpScript({ plan, conn: { ...conn, ...bad }, localDir: '/w' }), JSON.stringify(bad)).toThrow();
    }
  });
  it('lists the folder with a read-only command and parses the answer', () => {
    const s = listScript({ conn });
    expect(s).toContain('cls -1 -a');
    expect(s).not.toMatch(/\b(put|rm|mkdir)\b/);
    expect(parseListing('./\n../\n.well-known/\ncgi-bin/\ndefault.php\n\n')).toEqual(['.well-known', 'cgi-bin', 'default.php']);
  });
});

describe('handing the password to lftp', () => {
  const conn = { protocol: 'ftps', host: 'motrox-ftp.hstgr.io', port: 21, user: 'u639833454', remoteDir: 'domains/x.test/public_html' };
  const script = listScript({ conn });
  function fakeLftp(result = { status: 0, stdout: '', stderr: '' }) {
    const seen = {};
    const spawn = (cmd, args, opts) => {
      seen.cmd = cmd; seen.args = args; seen.env = opts.env;
      seen.file = args[1]; seen.text = fs.readFileSync(args[1], 'utf8');
      if (process.platform !== 'win32') seen.mode = fs.statSync(args[1]).mode & 0o777;
      return typeof result === 'function' ? result(seen) : result;
    };
    return { seen, spawn };
  }
  it('puts the login on the open line of a private temporary file, never on the command line, and deletes the file', () => {
    const { seen, spawn } = fakeLftp();
    runLftp(script, { password: 'pw-SECRET-123', spawn });
    expect(seen.cmd).toBe('lftp');
    expect(seen.args).toEqual(['-f', seen.file]);
    expect(seen.args.join(' ')).not.toContain('pw-SECRET-123');
    expect(seen.text).toContain('open -u "u639833454,pw-SECRET-123" -p 21 ftp://motrox-ftp.hstgr.io');
    if (seen.mode !== undefined) expect(seen.mode).toBe(0o600);
    expect(fs.existsSync(seen.file)).toBe(false);
    expect(fs.existsSync(path.dirname(seen.file))).toBe(false);
  });
  it('escapes quotes and backslashes, and ignores a trailing line break from pasting', () => {
    const { seen, spawn } = fakeLftp();
    runLftp(script, { password: 'a"b\\c,d e\n', spawn });
    expect(seen.text).toContain('open -u "u639833454,a\\"b\\\\c,d e" -p 21');
  });
  it('refuses an empty password or one with a control character, and a script with no login line', () => {
    const { spawn } = fakeLftp();
    for (const bad of ['', undefined, '\n', 'a\nb', 'a\u0000b']) expect(() => runLftp(script, { password: bad, spawn }), JSON.stringify(bad)).toThrow(/password/);
    expect(() => runLftp('cd x\nbye\n', { password: 'pw', spawn })).toThrow(/open -u/);
  });
  it('scrubs the password from anything lftp prints, and still deletes the file when lftp fails to start', () => {
    const loud = fakeLftp({ status: 1, stdout: 'login pw-SECRET-123 ok', stderr: 'bad pw-SECRET-123 here' });
    const r = runLftp(script, { password: 'pw-SECRET-123', spawn: loud.spawn });
    expect(r).toEqual({ status: 1, stdout: 'login *** ok', stderr: 'bad *** here' });
    const broken = fakeLftp({ error: new Error('ENOENT') });
    expect(() => runLftp(script, { password: 'pw', spawn: broken.spawn })).toThrow(/lftp could not be started/);
    expect(fs.existsSync(broken.seen.file)).toBe(false);
  });
});

describe('deploy (with a pretend server)', () => {
  const ENV = { HOSTINGER_PROTOCOL: 'ftps', HOSTINGER_HOST: 'ftp.example-host.test', HOSTINGER_USER: 'u1', LFTP_PASSWORD: 'pw-SECRET-123', HOSTINGER_REMOTE_DIR: 'public_html', SITE_URL: 'https://staging.motroxauto.ae' };
  function site(files) {
    const d = tmp('mx-site-');
    for (const [p, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true }); fs.writeFileSync(path.join(d, p), c); }
    fs.writeFileSync(path.join(d, MANIFEST_NAME), JSON.stringify(buildManifest(d)));
    return d;
  }
  /** A pretend server: serves the manifest that the pretend upload "stored". */
  function server({ listing = '', exit = 0, stored = null, stale = false } = {}) {
    const state = { stored, scripts: [], passwords: [] };
    const fetchImpl = async (url) => {
      if (String(url).includes(MANIFEST_NAME)) return state.stored ? new Response(JSON.stringify(state.stored), { status: 200 }) : new Response('', { status: 404 });
      return new Response('<html><title>Motrox</title></html>', { status: 200 });
    };
    const run = (text, { password }) => {
      state.scripts.push(text);
      state.passwords.push(password);
      if (text.includes('cls -1')) return { status: 0, stdout: listing, stderr: '' };
      if (exit) return { status: exit, stdout: '', stderr: 'boom' };
      if (!stale) state.upload = true;
      return { status: 0, stdout: '', stderr: '' };
    };
    return { state, fetchImpl, run };
  }

  it('first deploy into an empty folder uploads everything and verifies it; the password goes only to lftp’s environment', async () => {
    const dir = site({ 'index.html': '<title>x</title>', 'assets/a.js': '1' });
    const s = server({ listing: '.well-known/\ncgi-bin/\n' });
    const run = (t, o) => { const r = s.run(t, o); if (s.state.upload) s.state.stored = parseManifest(fs.readFileSync(path.join(dir, MANIFEST_NAME), 'utf8')); return r; };
    const logs = [];
    const res = await deploy({ dir, env: ENV, fetchImpl: s.fetchImpl, run, wait: async () => {}, log: (l) => logs.push(l) });
    expect(res.plan.first).toBe(true);
    expect(res.plan.upload).toContain('index.html');
    expect(s.state.passwords.every((p) => p === 'pw-SECRET-123')).toBe(true);
    expect(s.state.scripts.join('\n')).not.toContain('pw-SECRET-123');
    expect(logs.join('\n')).not.toContain('pw-SECRET-123');
    expect(logs.join('\n')).toMatch(/deployed:/);
  });
  it('stops, without sending anything, when the first deploy would land on top of the old website', async () => {
    const dir = site({ 'index.html': 'x' });
    const s = server({ listing: 'index.html\ncontactpage.php\n.htaccess\n' });
    await expect(deploy({ dir, env: ENV, fetchImpl: s.fetchImpl, run: s.run, wait: async () => {} })).rejects.toThrow(/not empty/);
    expect(s.state.scripts.every((t) => t.includes('cls -1'))).toBe(true);
  });
  it('a dry run lists the plan and sends nothing', async () => {
    const dir = site({ 'index.html': 'x' });
    const s = server({ listing: '' });
    const res = await deploy({ dir, env: ENV, dryRun: true, fetchImpl: s.fetchImpl, run: s.run, log: () => {} });
    expect(res.dryRun).toBe(true);
    expect(s.state.scripts.some((t) => t.includes('put '))).toBe(false);
  });
  it('a later deploy needs no folder listing and sends only the change', async () => {
    const before = site({ 'index.html': 'one', 'keep.html': 'k', 'gone.html': 'g' });
    const after = site({ 'index.html': 'two', 'keep.html': 'k' });
    const s = server({ stored: parseManifest(fs.readFileSync(path.join(before, MANIFEST_NAME), 'utf8')) });
    const run = (t, o) => { const r = s.run(t, o); s.state.stored = parseManifest(fs.readFileSync(path.join(after, MANIFEST_NAME), 'utf8')); return r; };
    const res = await deploy({ dir: after, env: ENV, fetchImpl: s.fetchImpl, run, wait: async () => {}, log: () => {} });
    expect(res.plan.upload).toEqual(['index.html', MANIFEST_NAME]);
    expect(res.plan.remove).toEqual(['gone.html']);
    expect(s.state.scripts.some((t) => t.includes('cls -1'))).toBe(false);
  });
  it('fails, with the reason, when the upload stops or the site does not show the new build', async () => {
    const dir = site({ 'index.html': 'x' });
    const bad = server({ listing: '', exit: 3 });
    await expect(deploy({ dir, env: ENV, fetchImpl: bad.fetchImpl, run: bad.run, wait: async () => {}, log: () => {} })).rejects.toThrow(/upload stopped \(lftp exit 3\)/);
    const stale = server({ listing: '', stale: true });
    await expect(deploy({ dir, env: ENV, fetchImpl: stale.fetchImpl, run: stale.run, wait: async () => {}, log: () => {} })).rejects.toThrow(/does not show this build/);
  });
  it('refuses to run without its settings, with a clear message', async () => {
    const dir = site({ 'index.html': 'x' });
    for (const k of ['HOSTINGER_HOST', 'HOSTINGER_USER', 'LFTP_PASSWORD', 'HOSTINGER_REMOTE_DIR', 'SITE_URL', 'HOSTINGER_PROTOCOL']) {
      const env = { ...ENV }; delete env[k];
      await expect(deploy({ dir, env, fetchImpl: async () => new Response('', { status: 404 }), run: () => ({ status: 0, stdout: '' }), log: () => {} }), k).rejects.toThrow(k);
    }
    await expect(deploy({ dir, env: { ...ENV, SITE_URL: 'http://x.test/path' }, run: () => ({ status: 0, stdout: '' }), log: () => {} })).rejects.toThrow(/https address/);
  });
  it('verifyDeploy waits for a CDN to catch up, and gives up after the tries', async () => {
    let n = 0;
    const m = { version: 1, id: 'want', files: {} };
    const fetchImpl = async (url) => (String(url).includes(MANIFEST_NAME) ? (++n >= 3 ? new Response(JSON.stringify(m)) : new Response(JSON.stringify({ ...m, id: 'old' }))) : new Response('<title>ok</title>'));
    expect(await verifyDeploy({ siteUrl: 'https://x.test', manifestId: 'want', fetchImpl, wait: async () => {}, log: () => {} })).toBe(true);
    expect(await verifyDeploy({ siteUrl: 'https://x.test', manifestId: 'never', fetchImpl, tries: 2, wait: async () => {}, log: () => {} })).toBe(false);
  });
});

describe('report-build', () => {
  const file = () => { const f = path.join(tmp(), 'r.json'); fs.writeFileSync(f, JSON.stringify({ version: 12, note: 'a note' })); return f; };
  it('reports the release as ready or failed to the API', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push({ url, body: JSON.parse(init.body), auth: init.headers.authorization }); return new Response('{}'); };
    expect(await reportRun({ state: 'ready', resultFile: file(), apiBase: 'https://api.test/api/v1', token: 'tok', fetchImpl, log: () => {} })).toBe(true);
    expect(await reportRun({ state: 'failed', resultFile: file(), message: 'upload stopped', apiBase: 'https://api.test/api/v1', token: 'tok', fetchImpl, log: () => {} })).toBe(true);
    expect(calls[0]).toEqual({ url: 'https://api.test/api/v1/content/build-report', body: { version: 12, state: 'ready', message: 'a note' }, auth: 'Bearer tok' });
    expect(calls[1].body).toEqual({ version: 12, state: 'failed', message: 'upload stopped' });
  });
  it('does nothing without a release version, an address or a token, and rejects any other state', async () => {
    const fetchImpl = vi.fn();
    expect(await reportRun({ state: 'ready', resultFile: '/nope.json', apiBase: 'https://a', token: 't', fetchImpl, log: () => {} })).toBe(false);
    expect(await reportRun({ state: 'ready', resultFile: file(), apiBase: undefined, token: 't', fetchImpl, log: () => {} })).toBe(false);
    expect(await reportRun({ state: 'ready', resultFile: file(), apiBase: 'https://a', token: undefined, fetchImpl, log: () => {} })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(reportRun({ state: 'done', resultFile: file(), apiBase: 'https://a', token: 't' })).rejects.toThrow(/ready or failed/);
  });
});
