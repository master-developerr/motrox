// SEO guard: runs on the built site and fails the build if a page would hurt how Google sees the site.
// Tuned to pass today's site exactly (see the test), then it only ever has to stop things getting worse.
import fs from 'node:fs';
import path from 'node:path';
import { listFiles } from './apply.mjs';

export const SITE_ORIGIN = 'https://www.motroxauto.ae/';
export const LIMITS = Object.freeze({ title: 70, description: 200 });

/** Files the pages point at that are not in the repository yet (the home page's background video, waiting for an upload). Listed so nothing new slips in. */
export const KNOWN_MISSING = new Set([
  'assets/hero/motrox-hero.webm',
  'assets/hero/motrox-hero.mp4',
]);

const SKIP_URL = /^(https?:|mailto:|tel:|data:|javascript:|\/\/|#)/;

function attr(tag, name) {
  const m = tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
  return m ? m[1] : null;
}

export function checkSite(dir) {
  const errors = [];
  const files = new Set(listFiles(dir));
  const exists = (rel) => files.has(rel) || files.has(rel.replace(/\/$/, '') + '/index.html') || files.has(rel + '.html') || rel === '';
  const pages = [...files].filter((f) => f.endsWith('.html'));

  for (const rel of pages) {
    const html = fs.readFileSync(path.join(dir, rel), 'utf8');
    const fail = (msg) => errors.push(`${rel}: ${msg}`);

    const h1 = (html.match(/<h1[\s>]/g) ?? []).length;
    if (h1 !== 1) fail(`has ${h1} <h1> headings, it must have exactly one`);

    const title = html.match(/<title>([^<]*)<\/title>/);
    if (!title || !title[1].trim()) fail('has no <title>');
    else if (title[1].length > LIMITS.title) fail(`title is ${title[1].length} characters, the limit is ${LIMITS.title}`);

    const metas = [...html.matchAll(/<meta\b[^>]*>/g)].map((m) => m[0]);
    const desc = metas.find((m) => attr(m, 'name') === 'description');
    const descText = desc ? attr(desc, 'content') : null;
    if (!descText || !descText.trim()) fail('has no meta description');
    else if (descText.length > LIMITS.description) fail(`meta description is ${descText.length} characters, the limit is ${LIMITS.description}`);

    for (const m of html.matchAll(/<img\b[^>]*>/g)) {
      if (attr(m[0], 'alt') === null) fail(`an image has no alt text (${attr(m[0], 'src') ?? 'unknown source'})`);
    }

    const robots = metas.find((m) => attr(m, 'name') === 'robots');
    const noindex = robots ? /noindex/i.test(attr(robots, 'content') ?? '') : false;
    const canonical = html.match(/<link rel="canonical" href="([^"]*)"/);
    if (!noindex) {
      const want = SITE_ORIGIN + (rel === 'index.html' ? '' : rel.replace(/index\.html$/, ''));
      if (!canonical) fail('has no canonical address');
      else if (canonical[1] !== want) fail(`canonical is ${canonical[1]}, expected ${want}`);
    }

    for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      try {
        JSON.parse(m[1]);
      } catch {
        fail('a structured-data block is not valid JSON');
      }
    }

    const live = html.replace(/<!--[\s\S]*?-->/g, ''); // commented-out markup is not part of the page
    const refs = [...live.matchAll(/\b(?:href|src|poster)="([^"]+)"/g)].map((m) => m[1]);
    for (const m of live.matchAll(/\bsrcset="([^"]+)"/g)) for (const part of m[1].split(',')) refs.push(part.trim().split(/\s+/)[0]);
    for (const raw of refs) {
      if (SKIP_URL.test(raw)) continue;
      const clean = raw.split('#')[0].split('?')[0];
      if (!clean) continue;
      const target = clean.startsWith('/')
        ? clean.slice(1)
        : path.posix.normalize(path.posix.join(path.posix.dirname(rel), clean));
      if (!exists(target) && !KNOWN_MISSING.has(target)) fail(`links to ${raw}, which does not exist`);
    }
  }

  if (files.has('sitemap.xml')) {
    const sitemap = fs.readFileSync(path.join(dir, 'sitemap.xml'), 'utf8');
    for (const m of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      if (!m[1].startsWith(SITE_ORIGIN)) {
        errors.push(`sitemap.xml: ${m[1]} is not on ${SITE_ORIGIN}`);
        continue;
      }
      const rel = m[1].slice(SITE_ORIGIN.length);
      if (!exists(rel)) errors.push(`sitemap.xml: ${m[1]} has no page`);
    }
  } else {
    errors.push('sitemap.xml is missing');
  }

  return { errors, checked: pages.length };
}
