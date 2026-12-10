// Phase 13 website build: a release with no edits builds the site byte for byte as it is today, every edit lands
// everywhere it should and nowhere else, the build refuses to half-update, and the SEO guard stops weak pages.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { applyRelease, buildPlan, EXPECTED_MIN, isTextTarget, listFiles } from './apply.mjs';
import { BASELINE, validateSettings } from './settings.mjs';
import { DAYS, formatHours, pyJson, schemaHours, validHours } from './hours.mjs';
import { checkSite } from './seo-guard.mjs';
import { copySite, siteFiles } from './site-files.mjs';
import { fetchRelease, reportBuild, runBuild } from '../build-site.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const made = [];
const mk = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-site-'));
  made.push(d);
  return d;
};
afterAll(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const release = (settings, version = 2) => ({ ok: true, version, snapshot: { schema: 1, settings: { ...BASELINE, ...settings } } });
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const textTargets = (dir) => listFiles(dir).filter(isTextTarget);
const countIn = (dir, token) => textTargets(dir).reduce((n, rel) => n + (read(dir, rel).split(token).length - 1), 0);

function siteCopy() {
  const out = mk();
  copySite(ROOT, out);
  return out;
}
function build(settings) {
  const out = siteCopy();
  const result = applyRelease(out, release(settings));
  return { out, ...result };
}

const week = (open, close, sun = { closed: true }) => ({
  mon: { open, close }, tue: { open, close }, wed: { open, close }, thu: { open, close }, fri: { open, close },
  sat: { open, close }, sun,
});

describe('day one: nothing changes until something is edited', () => {
  it('only the public files are copied, never the platform code or planning files', () => {
    const files = siteFiles(ROOT);
    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain('index.html');
    expect(files).toContain('llms.txt');
    expect(files).toContain('assets/js/site.js');
    expect(files.filter((f) => f.startsWith('motrox-platform') || f.startsWith('.github') || f.endsWith('.md') || f.includes('node_modules'))).toEqual([]);
    for (const page of fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'))) expect(files).toContain(page);
  });

  it('a release with no edits builds every file byte for byte as it is in the repository', () => {
    const { out, changed } = build({});
    expect(changed).toBe(false);
    const files = siteFiles(ROOT);
    expect(listFiles(out)).toEqual(files);
    for (const rel of files) {
      expect(fs.readFileSync(path.join(out, rel)).equals(fs.readFileSync(path.join(ROOT, rel))), `${rel} differs`).toBe(true);
    }
  });

  it("the guard passes on today's site", () => {
    const out = siteCopy();
    const { errors, checked } = checkSite(out);
    expect(errors).toEqual([]);
    expect(checked).toBe(52);
  });

  it('every value the build swaps is found at least as often as the build expects (the pages still match the starting content)', () => {
    const out = siteCopy();
    const found = {
      phone_display: countIn(out, '+971 4 491 8009'),
      phone_dashed: countIn(out, '+971-4-491-8009'),
      phone_digits: countIn(out, '97144918009'),
      whatsapp_display: countIn(out, '+971 58 588 2654'),
      whatsapp_digits: countIn(out, '971585882654'),
      email: countIn(out, 'info@motroxauto.ae'),
      address_line: countIn(out, '19 Street, Al Quoz Industrial Area 1'),
    };
    for (const [key, n] of Object.entries(found)) expect(n, key).toBeGreaterThanOrEqual(EXPECTED_MIN[key]);
    expect(countIn(out, '>opening hours, every day<')).toBeGreaterThanOrEqual(EXPECTED_MIN.hours_slot);
    expect(countIn(out, '>registered company name and trade licence number<')).toBeGreaterThanOrEqual(EXPECTED_MIN.company_slot);
    expect(countIn(out, '"telephone": "')).toBeGreaterThanOrEqual(EXPECTED_MIN.schema_telephone);
    expect(read(out, 'llms.txt')).toMatch(/or phone \([^)]*\)\./);
  });
});

describe('editing phone, WhatsApp, email and address', () => {
  it('a new phone number replaces the old one everywhere: links, text, structured data', () => {
    const { out, counts } = build({ phone_display: '+971 4 555 0100' });
    expect(countIn(out, '+971 4 491 8009')).toBe(0);
    expect(countIn(out, '+971-4-491-8009')).toBe(0);
    expect(countIn(out, '97144918009')).toBe(0);
    expect(countIn(out, '+971 4 555 0100')).toBe(counts.phone_display);
    expect(countIn(out, 'tel:+97145550100')).toBeGreaterThanOrEqual(250);
    expect(read(out, 'index.html')).toContain('"telephone": "+971-4-555-0100"');
    expect(read(out, 'services/brake-service.html')).toContain('"telephone": "+97145550100"');
    expect(read(out, 'llms.txt')).toContain('phone (+971 4 555 0100)');
    expect(countIn(out, '971585882654')).toBeGreaterThanOrEqual(EXPECTED_MIN.whatsapp_digits);
  });

  it('a new WhatsApp number changes the links, the text and the form hand-off in site.js, and nothing else', () => {
    const { out } = build({ whatsapp_display: '+971 50 111 2233' });
    expect(countIn(out, '971585882654')).toBe(0);
    expect(countIn(out, '+971 58 588 2654')).toBe(0);
    expect(read(out, 'assets/js/site.js')).toContain("WA='971501112233'");
    expect(read(out, 'contact.html')).toContain('https://wa.me/971501112233?text=');
    expect(countIn(out, '97144918009')).toBeGreaterThanOrEqual(EXPECTED_MIN.phone_digits);
  });

  it('swapping the phone and WhatsApp numbers swaps them cleanly (one pass, no value is changed twice)', () => {
    const { out } = build({ phone_display: '+971 58 588 2654', whatsapp_display: '+971 4 491 8009' });
    expect(countIn(out, '+971 58 588 2654')).toBe(EXPECTED_MIN.phone_display);
    expect(countIn(out, '+971 4 491 8009')).toBe(EXPECTED_MIN.whatsapp_display);
    expect(read(out, 'contact.html')).toContain('href="tel:+971585882654"');
    expect(read(out, 'contact.html')).toContain('https://wa.me/97144918009?text=');
  });

  it('email and address change in links, copy buttons, text and structured data', () => {
    const { out } = build({ email: 'hello@motroxauto.ae', address_line: '5 Street, Al Quoz Industrial Area 3' });
    expect(countIn(out, 'info@motroxauto.ae')).toBe(0);
    expect(countIn(out, '19 Street, Al Quoz Industrial Area 1')).toBe(0);
    expect(read(out, 'contact.html')).toContain('href="mailto:hello@motroxauto.ae"');
    expect(read(out, 'contact.html')).toContain('data-copy="hello@motroxauto.ae"');
    expect(read(out, 'index.html')).toContain('"streetAddress": "5 Street, Al Quoz Industrial Area 3"');
  });

  it('pages stay valid after an edit: the guard still passes and structured data still parses', () => {
    const { out } = build({ phone_display: '+971 4 555 0100', email: 'hello@motroxauto.ae' });
    expect(checkSite(out).errors).toEqual([]);
  });

  it('files that carry none of the values are left untouched', () => {
    const { out } = build({ phone_display: '+971 4 555 0100' });
    for (const rel of ['assets/css/site.css', 'robots.txt', 'sitemap.xml', 'site.webmanifest', 'assets/js/tracking.js']) {
      expect(fs.readFileSync(path.join(out, rel)).equals(fs.readFileSync(path.join(ROOT, rel))), rel).toBe(true);
    }
  });
});

describe('opening hours', () => {
  const hours = week('09:00', '19:00');
  const text = 'Mon–Sat 9:00 am–7:00 pm, Sun closed';

  it('fill the contact and offer page placeholders, the structured data on every page, and llms.txt', () => {
    const { out, counts } = build({ hours });
    expect(countIn(out, 'opening hours, every day')).toBe(0);
    expect(read(out, 'contact.html')).toContain(`<b>${text}</b>`);
    expect(read(out, 'landing/index.html')).toContain(`<span>${text}</span>`);
    expect(counts.schema_telephone).toBe(38);
    expect(countIn(out, '"openingHoursSpecification": [')).toBe(38);
    expect(read(out, 'index.html')).toContain('"openingHoursSpecification": [{"@type": "OpeningHoursSpecification", "dayOfWeek": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], "opens": "09:00", "closes": "19:00"}]');
    expect(read(out, 'llms.txt')).toContain(`phone (+971 4 491 8009). Open ${text}.`);
    expect(checkSite(out).errors).toEqual([]);
  });

  it('with no hours set, the placeholders stay exactly as they are today', () => {
    const { out } = build({ hours: null });
    expect(countIn(out, 'opening hours, every day')).toBe(2);
  });
});

describe('company and trade licence', () => {
  it('fill the privacy and terms placeholders, with & made safe', () => {
    const { out } = build({ company_legal_name: 'Motrox Automotive & Co L.L.C', trade_licence: '123456' });
    for (const page of ['privacy.html', 'terms.html']) {
      expect(read(out, page)).toContain('Motrox Automotive &amp; Co L.L.C, trade licence 123456');
      expect(read(out, page)).not.toContain('registered company name and trade licence number');
    }
  });

  it('a licence alone is shown as the licence', () => {
    const { out } = build({ trade_licence: '123456' });
    expect(read(out, 'terms.html')).toContain('(trade licence 123456)');
  });
});

describe('the build refuses to half-update', () => {
  it('stops, and says why, if the pages no longer hold the starting content', () => {
    const dir = mk();
    fs.writeFileSync(path.join(dir, 'index.html'), '<p>+971 4 491 8009</p>');
    expect(() => applyRelease(dir, release({ phone_display: '+971 4 555 0100' }))).toThrow(/no longer match the starting content/);
  });

  it('refuses invalid settings, so a bad value never reaches a page', () => {
    const dir = siteCopy();
    expect(() => applyRelease(dir, release({ phone_display: 'call us' }))).toThrow(/Invalid site settings/);
    expect(() => applyRelease(dir, release({ address_line: '<script>x</script>' }))).toThrow(/address_line/);
    expect(() => applyRelease(dir, release({ email: 'nope' }))).toThrow(/email/);
    expect(() => applyRelease(dir, release({ hours: { mon: { closed: true } } }))).toThrow(/hours/);
    expect(() => applyRelease(dir, release({ trade_licence: '<1>' }))).toThrow(/trade_licence/);
  });

  it('refuses a release from a newer, unknown format', () => {
    const dir = siteCopy();
    expect(() => applyRelease(dir, { version: 9, snapshot: { schema: 2, settings: BASELINE } })).toThrow(/format/);
    expect(() => applyRelease(dir, null)).toThrow(/format/);
  });

  it('plans nothing for the baseline', () => {
    expect(buildPlan(BASELINE).tokens).toEqual([]);
  });
});

describe('settings validation matches the database rules', () => {
  const ok = { ...BASELINE };
  it('accepts today\'s values', () => expect(validateSettings(ok)).toEqual(ok));
  it('phone numbers need a +, 8 to 15 digits and only digits and spaces', () => {
    for (const bad of ['04 491 8009', '+971', '+971-4-491-8009', '+971 4 491 800x', '+ 971 4 491 8009', '+9714918009123456789']) {
      expect(() => validateSettings({ ...ok, phone_display: bad }), bad).toThrow();
    }
  });
  it('markup and quotes are refused in text fields', () => {
    for (const field of ['address_line', 'company_legal_name']) {
      for (const bad of ['a<b>c company', 'say "hi" ok', 'back\\slash']) expect(() => validateSettings({ ...ok, [field]: bad }), `${field} ${bad}`).toThrow();
    }
    expect(() => validateSettings({ ...ok, address_line: 'A & B Street 1' })).toThrow();
    expect(validateSettings({ ...ok, company_legal_name: 'A & B Trading' }).company_legal_name).toBe('A & B Trading');
  });
});

describe('opening hours text and structured data', () => {
  it('validates', () => {
    expect(validHours(null)).toBe(true);
    expect(validHours(week('09:00', '19:00'))).toBe(true);
    expect(validHours(week('19:00', '09:00'))).toBe(false);
    expect(validHours(week('9am', '6pm'))).toBe(false);
    expect(validHours({ mon: { closed: true } })).toBe(false);
    expect(validHours({ ...week('09:00', '19:00'), extra: { closed: true } })).toBe(false);
    expect(validHours({ ...week('09:00', '19:00'), sun: { closed: false } })).toBe(false);
    expect(validHours('open')).toBe(false);
  });

  it('writes friendly text, joining consecutive days with the same hours', () => {
    expect(formatHours(null)).toBe('');
    expect(formatHours(week('09:00', '19:00'))).toBe('Mon–Sat 9:00 am–7:00 pm, Sun closed');
    expect(formatHours(week('09:00', '19:00', { open: '09:00', close: '19:00' }))).toBe('Every day 9:00 am–7:00 pm');
    expect(formatHours(Object.fromEntries(DAYS.map((d) => [d, { closed: true }])))).toBe('Closed');
    const mixed = { ...week('08:30', '17:00'), sat: { open: '10:00', close: '14:00' }, wed: { closed: true } };
    expect(formatHours(mixed)).toBe('Mon–Tue 8:30 am–5:00 pm, Wed closed, Thu–Fri 8:30 am–5:00 pm, Sat 10:00 am–2:00 pm, Sun closed');
    expect(formatHours({ ...week('00:30', '12:00') })).toBe('Mon–Sat 12:30 am–12:00 pm, Sun closed');
  });

  it('describes the days for Google, grouping equal hours and skipping closed days', () => {
    const spec = schemaHours({ ...week('09:00', '19:00'), sat: { open: '10:00', close: '14:00' }, wed: { closed: true } });
    expect(spec).toEqual([
      { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday', 'Thursday', 'Friday'], opens: '09:00', closes: '19:00' },
      { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Saturday'], opens: '10:00', closes: '14:00' },
    ]);
    expect(schemaHours(null)).toEqual([]);
  });

  it('writes JSON the way the existing pages do, so a block read and written again is unchanged', () => {
    const html = read(ROOT, 'index.html');
    const block = html.match(/<script type="application\/ld\+json">(\{"@context": "https:\/\/schema\.org", "@type": "AutoRepair"[\s\S]*?)<\/script>/)[1];
    expect(pyJson(JSON.parse(block))).toBe(block);
  });
});

describe('SEO guard', () => {
  const page = (o = {}) =>
    `<!doctype html><html><head><title>${o.title ?? 'A good title'}</title>` +
    `${o.noDesc ? '' : `<meta name="description" content="${o.desc ?? 'A fine description of the page.'}">`}` +
    `${o.canonical === null ? '' : `<link rel="canonical" href="${o.canonical ?? 'https://www.motroxauto.ae/'}">`}` +
    `${o.head ?? ''}</head><body>${o.h1 ?? '<h1>Hello</h1>'}${o.body ?? ''}</body></html>`;
  const site = (pageHtml, extra = {}) => {
    const dir = mk();
    fs.writeFileSync(path.join(dir, 'index.html'), pageHtml);
    fs.writeFileSync(path.join(dir, 'sitemap.xml'), extra.sitemap ?? '<urlset><url><loc>https://www.motroxauto.ae/</loc></url></urlset>');
    return dir;
  };

  it('passes a clean page', () => expect(checkSite(site(page())).errors).toEqual([]));
  it('requires exactly one h1', () => {
    expect(checkSite(site(page({ h1: '' }))).errors.join()).toMatch(/0 <h1>/);
    expect(checkSite(site(page({ h1: '<h1>a</h1><h1>b</h1>' }))).errors.join()).toMatch(/2 <h1>/);
  });
  it('requires a title and a meta description within sensible lengths', () => {
    expect(checkSite(site(page({ title: '' }))).errors.join()).toMatch(/no <title>/);
    expect(checkSite(site(page({ title: 'x'.repeat(71) }))).errors.join()).toMatch(/title is 71/);
    expect(checkSite(site(page({ noDesc: true }))).errors.join()).toMatch(/no meta description/);
    expect(checkSite(site(page({ desc: 'x'.repeat(201) }))).errors.join()).toMatch(/description is 201/);
  });
  it('requires alt text on every image', () => {
    expect(checkSite(site(page({ body: '<img src="https://a.test/x.png">' }))).errors.join()).toMatch(/no alt text/);
    expect(checkSite(site(page({ body: '<img src="https://a.test/x.png" alt="">' }))).errors).toEqual([]);
    expect(checkSite(site(page({ body: '<img data-alt="x" src="https://a.test/x.png">' }))).errors.join()).toMatch(/no alt text/);
  });
  it('requires the canonical address to match the page, unless the page is noindex', () => {
    expect(checkSite(site(page({ canonical: null }))).errors.join()).toMatch(/no canonical/);
    expect(checkSite(site(page({ canonical: 'https://www.motroxauto.ae/other' }))).errors.join()).toMatch(/canonical is/);
    expect(checkSite(site(page({ canonical: null, head: '<meta name="robots" content="noindex, nofollow">' }))).errors).toEqual([]);
  });
  it('requires structured data to be valid JSON', () => {
    expect(checkSite(site(page({ head: '<script type="application/ld+json">{"a": }</script>' }))).errors.join()).toMatch(/not valid JSON/);
    expect(checkSite(site(page({ head: '<script type="application/ld+json">{"a": 1}</script>' }))).errors).toEqual([]);
  });
  it('finds links to pages and files that do not exist', () => {
    expect(checkSite(site(page({ body: '<a href="missing.html">x</a><img src="/nope.png" alt="">' }))).errors.join()).toMatch(/missing\.html[\s\S]*nope\.png/);
    expect(checkSite(site(page({ body: '<a href="https://example.com/x">x</a><a href="#top">y</a><a href="tel:+971">z</a>' }))).errors).toEqual([]);
  });
  it('checks every address in the sitemap has a page', () => {
    const errors = checkSite(site(page(), { sitemap: '<urlset><url><loc>https://www.motroxauto.ae/gone.html</loc></url></urlset>' })).errors;
    expect(errors.join()).toMatch(/gone\.html has no page/);
    expect(checkSite(site(page(), { sitemap: '<urlset><url><loc>https://evil.test/</loc></url></urlset>' })).errors.join()).toMatch(/not on https:\/\/www\.motroxauto\.ae/);
  });
});

describe('the build command', () => {
  function miniRoot() {
    const dir = mk();
    fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><title>Home</title><meta name="description" content="A page."><link rel="canonical" href="https://www.motroxauto.ae/"><h1>Hi</h1><a href="tel:+97144918009">+971 4 491 8009</a>`);
    fs.writeFileSync(path.join(dir, 'sitemap.xml'), '<urlset><url><loc>https://www.motroxauto.ae/</loc></url></urlset>');
    fs.mkdirSync(path.join(dir, 'motrox-platform'));
    fs.writeFileSync(path.join(dir, 'motrox-platform', 'secret.md'), 'not public');
    return dir;
  }
  const quiet = { log: () => {}, wait: async () => {} };
  const jsonResponse = (body, ok = true, status = 200) => ({ ok, status, json: async () => body });

  it('builds the site as it is when no release source is set', async () => {
    const root = miniRoot();
    const r = await runBuild({ root, out: path.join(root, '_site'), ...quiet });
    expect(r).toMatchObject({ ok: true, version: null, changed: false });
    expect(listFiles(path.join(root, '_site'))).toEqual(['index.html', 'sitemap.xml']);
  });

  it('reports a failed build, with the reason, when the pages do not hold the starting content', async () => {
    const root = miniRoot();
    const calls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith('/content/release')) return jsonResponse(release({ phone_display: '+971 4 555 0100' }, 7));
      return jsonResponse({ ok: true });
    });
    // the mini page has far fewer places than the real site, so the build must refuse rather than half-update
    const r =await runBuild({ root, out: path.join(root, '_site'), apiBase: 'https://api.test/v1', token: 't0ken', fetchImpl, ...quiet }).catch((e) => e);
    expect(r).toBeInstanceOf(Error);
    expect(r.message).toMatch(/no longer match the starting content/);
    const report = calls.find((c) => c.url.endsWith('/content/build-report'));
    expect(JSON.parse(report.init.body)).toMatchObject({ version: 7, state: 'failed' });
    expect(report.init.headers.authorization).toBe('Bearer t0ken');
  });

  it('reports a successful build of an unedited release', async () => {
    const root = miniRoot();
    const calls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      calls.push({ url: String(url), init });
      return String(url).endsWith('/content/release') ? jsonResponse(release({}, 5)) : jsonResponse({ ok: true });
    });
    const r = await runBuild({ root, out: path.join(root, '_site'), apiBase: 'https://api.test/v1', token: 't0ken', fetchImpl, ...quiet });
    expect(r).toMatchObject({ ok: true, version: 5, changed: false });
    expect(JSON.parse(calls.find((c) => c.url.endsWith('/build-report')).init.body)).toMatchObject({ version: 5, state: 'ready' });
  });

  it('a page that fails the SEO guard stops the build and the failure is reported with the reason', async () => {
    const root = miniRoot();
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>Home</title><h1>Hi</h1><h1>Again</h1>');
    const calls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      calls.push({ url: String(url), init });
      return String(url).endsWith('/content/release') ? jsonResponse(release({}, 6)) : jsonResponse({ ok: true });
    });
    await expect(runBuild({ root, out: path.join(root, '_site'), apiBase: 'https://api.test/v1', token: 't', fetchImpl, ...quiet })).rejects.toThrow(/SEO check stopped the build/);
    const body = JSON.parse(calls.find((c) => c.url.endsWith('/build-report')).init.body);
    expect(body.state).toBe('failed');
    expect(body.message).toMatch(/2 <h1>/);
  });

  it('does not report when there is no token, and a failed report never fails the build', async () => {
    const root = miniRoot();
    const fetchImpl = vi.fn(async (url) => (String(url).endsWith('/content/release') ? jsonResponse(release({}, 5)) : Promise.reject(new Error('down'))));
    await expect(runBuild({ root, out: path.join(root, '_site'), apiBase: 'https://api.test/v1', token: 't', fetchImpl, ...quiet })).resolves.toMatchObject({ ok: true });
    const noToken = vi.fn(async () => jsonResponse(release({}, 5)));
    await runBuild({ root, out: path.join(root, '_site'), apiBase: 'https://api.test/v1', fetchImpl: noToken, ...quiet });
    expect(noToken).toHaveBeenCalledTimes(1);
  });

  it('refuses an output folder that is not a new folder inside the repository', async () => {
    const root = miniRoot();
    await expect(runBuild({ root, out: root, ...quiet })).rejects.toThrow(/output folder/);
    await expect(runBuild({ root, out: path.join(root, 'a', 'b'), ...quiet })).rejects.toThrow(/output folder/);
    await expect(runBuild({ root, out: path.dirname(root), ...quiet })).rejects.toThrow(/output folder/);
  });

  it('retries reading the release, then gives up with a clear message', async () => {
    const flaky = vi.fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(jsonResponse({}, false, 503))
      .mockResolvedValueOnce(jsonResponse(release({}, 3)));
    await expect(fetchRelease('https://api.test/v1', flaky, { wait: async () => {} })).resolves.toMatchObject({ version: 3 });
    expect(flaky).toHaveBeenCalledTimes(3);
    const dead = vi.fn().mockRejectedValue(new Error('down'));
    await expect(fetchRelease('https://api.test/v1', dead, { wait: async () => {} })).rejects.toThrow(/Could not read the latest release.*live site was not changed/);
    expect(dead).toHaveBeenCalledTimes(3);
    const odd = vi.fn().mockResolvedValue(jsonResponse({ ok: false }));
    await expect(fetchRelease('https://api.test/v1', odd, { wait: async () => {} })).rejects.toThrow(/unexpected answer/);
  });

  it('a failed report call is swallowed', async () => {
    await expect(reportBuild('https://api.test/v1', 't', 1, 'ready', null, vi.fn().mockRejectedValue(new Error('x')))).resolves.toBeUndefined();
  });
});
