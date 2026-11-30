// The Blog screen previews the article and checks it before saving; the website build writes the real page.
// They are two copies of the same rules, so this proves they never drift apart.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderBody as buildBody, extractBlog, parseBlog } from './blog.mjs';
import { renderBody as adminBody, checkPost } from '../../apps/admin/src/lib/blog.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const samples = [
  'Plain paragraph.',
  'Two\nlines in one paragraph.\n\nSecond paragraph.',
  '## Heading\n\nText after.',
  '- one\n- two\n- three',
  '> A note\n> on two lines',
  'Mixed **bold** and [a link](../services/brake-service.html) and & ampersand < less > more.',
  '"Quotes" and it\'s apostrophes stay.',
  '## One\n\n- a\n- b **c**\n\n> n\n\nEnd.',
  '   \n\nLeading blank lines.\n\n\n\nExtra blank lines.',
];

describe('the Blog preview and the website build agree', () => {
  it('write identical markup for every sample, with either line ending', () => {
    for (const s of samples) {
      expect(adminBody(s)).toBe(buildBody(s));
      expect(adminBody(s, '\r\n')).toBe(buildBody(s, '\r\n'));
    }
  });
  it('write identical markup for the real posts', () => {
    for (const p of extractBlog(read, read('sitemap.xml')).posts) expect(adminBody(p.body)).toBe(buildBody(p.body));
  });
  it('accept and refuse the same posts', () => {
    const base = extractBlog(read, read('sitemap.xml')).posts[0];
    const draft = (over) => ({ slug: base.slug, status: 'published', title: base.title, seo_title: base.seo_title, description: base.description, category: base.category, author: base.author,
      published_on: base.published_on, read_minutes: base.read_minutes, hero_media: null, hero_src: base.hero.src, hero_srcset: base.hero.srcset, hero_alt: base.hero.alt, services: base.services, body: base.body, ...over });
    const cases = [{}, { slug: 'Bad' }, { slug: 'index' }, { title: '<b>' }, { seo_title: 'x'.repeat(71) }, { description: 'x'.repeat(201) }, { category: '' }, { read_minutes: 0 }, { read_minutes: 61 },
      { hero_alt: '' }, { hero_alt: '<x>' }, { body: '' }, { body: 'a [x](javascript:alert(1))' }, { body: 'a [x](http://insecure.test)' }, { body: 'ok [x](https://www.motroxauto.ae/)' },
      { services: [{ path: 'services/a.html', label: 'x' }] }, { author: 'x'.repeat(61) }];
    for (const c of cases) {
      const d = draft(c);
      const adminOk = Object.keys(checkPost(d)).length === 0;
      let buildOk = true;
      try {
        parseBlog({ posts: [{ slug: d.slug, old_slugs: [], title: d.title, seo_title: d.seo_title, description: d.description, category: d.category, author: d.author,
          published_on: d.published_on, modified_on: d.published_on, read_minutes: d.read_minutes, hero: { src: d.hero_src, srcset: d.hero_srcset, alt: d.hero_alt }, services: d.services, body: d.body }] });
      } catch { buildOk = false; }
      expect(adminOk, JSON.stringify(c).slice(0, 80)).toBe(buildOk);
    }
  });
});
