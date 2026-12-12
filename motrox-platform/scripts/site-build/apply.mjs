// Applies a published release to a copy of the website.
//
// The HTML files in the repository always hold today's values (BASELINE). The build swaps a value only when the
// release differs from the baseline, so a release with no edits produces files identical to the repository's.
// All swaps happen in ONE pass over the text, so a new value can never be swapped again by a later rule.
import fs from 'node:fs';
import path from 'node:path';
import { BASELINE, validateSettings, digitsOf, dashedOf } from './settings.mjs';
import { formatHours, schemaHours, pyJson } from './hours.mjs';
import { buildBlog, parseBlog, renderSitemap } from './blog.mjs';
import { applyGallery, parseGallery } from './gallery.mjs';
import { applyReviews, parseReviews, PAGES as REVIEW_PAGES } from './reviews.mjs';
import { parseMedia, parseOverrides } from './overrides.mjs';
import { applyOverrides } from './slots.mjs';
import { applyAnalytics, applyReviewsWidget, applyTracking, parseAnalytics, parseReviewsWidget, parseTracking } from './tracking.mjs';

/** Files whose text may carry site details. Everything else is copied untouched. */
export const isTextTarget = (rel) => rel.endsWith('.html') || rel === 'llms.txt' || rel === 'assets/js/site.js';

/**
 * The fewest places each value must be found. Fewer means a page was edited and no longer matches the starting
 * content, so the build stops instead of half-updating a number. (Found more is fine: new pages are covered too.)
 */
export const EXPECTED_MIN = Object.freeze({
  phone_display: 213,
  phone_dashed: 1,
  phone_digits: 337,
  whatsapp_display: 109,
  whatsapp_digits: 434,
  email: 117,
  address_line: 150,
  hours_slot: 2,
  schema_telephone: 38,
  llms_phone_line: 1,
  company_slot: 2,
});

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const HOURS_SLOT = /<(b|span) class="slot">opening hours, every day<\/\1>/g;
const COMPANY_SLOT = /<span class="slot">registered company name and trade licence number<\/span>/g;
const SCHEMA_PHONE = /("telephone": "[^"]*")/g;
const LLMS_PHONE_LINE = /(or phone \([^)]*\))\./;

/** Works out what has to change for these settings. Throws if the settings are invalid. */
export function buildPlan(rawSettings) {
  const s = validateSettings(rawSettings);
  const tokens = [];
  const add = (key, from, to) => tokens.push({ key, from, to });
  if (s.phone_display !== BASELINE.phone_display) {
    add('phone_display', BASELINE.phone_display, s.phone_display);
    add('phone_dashed', dashedOf(BASELINE.phone_display), dashedOf(s.phone_display));
    add('phone_digits', digitsOf(BASELINE.phone_display), digitsOf(s.phone_display));
  }
  if (s.whatsapp_display !== BASELINE.whatsapp_display) {
    add('whatsapp_display', BASELINE.whatsapp_display, s.whatsapp_display);
    add('whatsapp_digits', digitsOf(BASELINE.whatsapp_display), digitsOf(s.whatsapp_display));
  }
  if (s.email !== BASELINE.email) add('email', BASELINE.email, s.email);
  if (s.address_line !== BASELINE.address_line) add('address_line', BASELINE.address_line, s.address_line);

  const hoursText = s.hours ? formatHours(s.hours) : null;
  const hoursSchema = s.hours ? pyJson(schemaHours(s.hours)) : null;
  let companyText = null;
  if (s.company_legal_name) {
    companyText = escapeHtml(s.company_legal_name) + (s.trade_licence ? `, trade licence ${escapeHtml(s.trade_licence)}` : '');
  } else if (s.trade_licence) {
    companyText = `trade licence ${escapeHtml(s.trade_licence)}`;
  }
  const regex = tokens.length
    ? new RegExp([...tokens].sort((a, b) => b.from.length - a.from.length).map((t) => escapeRe(t.from)).join('|'), 'g')
    : null;
  const byFrom = new Map(tokens.map((t) => [t.from, t]));
  return { settings: s, tokens, regex, byFrom, hoursText, hoursSchema, companyText };
}

export const planIsEmpty = (plan) => !plan.tokens.length && !plan.hoursText && !plan.companyText;

function expectedKeys(plan) {
  const keys = plan.tokens.map((t) => t.key);
  if (plan.hoursText) keys.push('hours_slot', 'schema_telephone', 'llms_phone_line');
  if (plan.companyText) keys.push('company_slot');
  return keys;
}

/** Rewrites one file's text. `counts` is filled with how many places were changed, per rule. */
export function transformText(rel, text, plan, counts) {
  const bump = (k) => { counts[k] = (counts[k] ?? 0) + 1; };
  let out = text;
  if (plan.regex) {
    out = out.replace(plan.regex, (m) => {
      const t = plan.byFrom.get(m);
      bump(t.key);
      return t.to;
    });
  }
  if (plan.hoursText && rel.endsWith('.html')) {
    out = out.replace(HOURS_SLOT, (_m, tag) => { bump('hours_slot'); return `<${tag}>${escapeHtml(plan.hoursText)}</${tag}>`; });
    out = out.replace(SCHEMA_PHONE, (m) => { bump('schema_telephone'); return `${m}, "openingHoursSpecification": ${plan.hoursSchema}`; });
  }
  if (plan.hoursText && rel === 'llms.txt') {
    out = out.replace(LLMS_PHONE_LINE, (_m, head) => { bump('llms_phone_line'); return `${head}. Open ${plan.hoursText}.`; });
  }
  if (plan.companyText && rel.endsWith('.html')) {
    out = out.replace(COMPANY_SLOT, () => { bump('company_slot'); return plan.companyText; });
  }
  return out;
}

export function listFiles(dir) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(path.relative(dir, p).split(path.sep).join('/'));
    }
  })(dir);
  return out.sort();
}

/**
 * Applies a release (as returned by the API) to the site copy in `dir`.
 * Returns { changed, counts }. Throws, leaving the copy unfinished, if anything does not line up.
 */
export function applyRelease(dir, release) {
  if (!release || typeof release !== 'object' || release.snapshot?.schema !== 1) {
    throw new Error('The release is not in a format this build understands (expected snapshot schema 1).');
  }
  const plan = buildPlan(release.snapshot.settings);
  const overrides = parseOverrides(release.snapshot.overrides);
  const media = parseMedia(release.snapshot.media);
  const gallery = parseGallery(release.snapshot.gallery);
  const blog = parseBlog(release.snapshot.blog);
  const reviews = parseReviews(release.snapshot.reviews);
  const tracking = parseTracking(release.snapshot.tracking);
  const analytics = parseAnalytics(release.snapshot.tracking);
  const reviewsWidget = parseReviewsWidget(release.snapshot.tracking);
  const counts = {};
  const orphans = [];
  const usedMedia = new Set();
  if (planIsEmpty(plan) && overrides.size === 0 && !gallery && !blog && !reviews && !tracking && !analytics && !reviewsWidget) return { changed: false, counts, orphans, usedMedia };

  // 0d. the Meta Pixel and Google Analytics ids and their consent switches, written into the one public settings file (left alone when there is none)
  if (tracking || analytics || reviewsWidget) {
    const file = path.join(dir, 'assets', 'js', 'config.js');
    const before = fs.readFileSync(file, 'utf8');
    const after = applyReviewsWidget(applyAnalytics(applyTracking(before, tracking), analytics), reviewsWidget);
    if (after !== before) fs.writeFileSync(file, after);
  }

  // 0. the gallery page's photo grid and filter buttons, generated from the gallery data
  if (gallery) {
    const file = path.join(dir, 'gallery.html');
    const before = fs.readFileSync(file, 'utf8');
    const res = applyGallery(before, gallery, media);
    for (const id of res.usedMedia) usedMedia.add(id);
    if (res.html !== before) fs.writeFileSync(file, res.html);
  }

  // 0b. the blog: every post page, the blog index and the blog's sitemap entries, generated from the posts
  if (blog) {
    const readSite = (rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
    const built = buildBlog(readSite, blog, media);
    // a post that is not published must not be served, even though its page is in the repository
    for (const rel of listFiles(dir).filter((f) => /^blog\/[^/]+\.html$/.test(f) && f !== 'blog/index.html')) {
      if (!built.files.has(rel)) fs.rmSync(path.join(dir, rel));
    }
    for (const [rel, text] of built.files) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      const file = path.join(dir, rel);
      if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text);
    }
    const sitemap = readSite('sitemap.xml');
    const nextMap = renderSitemap(sitemap, built.posts);
    if (nextMap !== sitemap) fs.writeFileSync(path.join(dir, 'sitemap.xml'), nextMap);
    for (const id of built.usedMedia) usedMedia.add(id);
  }

  // 0c. customer reviews on the home page and the offer page (left untouched until a review is visible, genuine and set to show)
  if (reviews) {
    for (const rel of Object.keys(REVIEW_PAGES)) {
      const file = path.join(dir, rel);
      const before = fs.readFileSync(file, 'utf8');
      const res = applyReviews(before, rel, reviews, media);
      for (const id of res.usedMedia) usedMedia.add(id);
      if (res.html !== before) fs.writeFileSync(file, res.html);
    }
  }

  // 1. staff edits to text, photos and titles (found by what the page says today)
  const removed = {};
  if (overrides.size > 0) {
    const used = new Set();
    for (const rel of listFiles(dir).filter((f) => f.endsWith('.html'))) {
      const file = path.join(dir, rel);
      const before = fs.readFileSync(file, 'utf8');
      const res = applyOverrides(before, rel, overrides, { media });
      for (const k of res.matched) used.add(k);
      for (const id of res.usedMedia) usedMedia.add(id);
      for (const [k, n] of Object.entries(res.removed)) removed[k] = (removed[k] ?? 0) + n;
      if (res.html !== before) fs.writeFileSync(file, res.html);
    }
    for (const key of overrides.keys()) if (!used.has(key)) orphans.push(key);
  }

  // 2. site-wide details (phone, WhatsApp, email, address, hours, company)
  if (!planIsEmpty(plan)) {
    for (const rel of listFiles(dir)) {
      if (!isTextTarget(rel)) continue;
      const file = path.join(dir, rel);
      const before = fs.readFileSync(file, 'utf8');
      const after = transformText(rel, before, plan, counts);
      if (after !== before) fs.writeFileSync(file, after);
    }

    const problems = [];
    for (const key of expectedKeys(plan)) {
      const found = counts[key] ?? 0;
      const floor = EXPECTED_MIN[key] - (removed[key] ?? 0);
      if (found < floor) problems.push(`${key}: found in ${found} places, expected at least ${floor}`);
    }
    if (problems.length) {
      throw new Error('The pages no longer match the starting content, so nothing was published (' + problems.join('; ') + ').');
    }
  }
  return { changed: true, counts, orphans, edits: overrides.size, usedMedia };
}
