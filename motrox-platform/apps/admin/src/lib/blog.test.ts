import { describe, expect, it } from 'vitest';
import { blogErrorMessage, checkPost, dateText, emptyDraft, previewHtml, readMinutes, renderBody, serviceLabel, slugify, todayDubai, type BlogDraft } from './blog';

const good = (): BlogDraft => ({
  ...emptyDraft(), slug: 'a-good-post', title: 'A good post', seo_title: 'A good post | Motrox', description: 'About the post.', category: 'Servicing',
  hero_src: 'assets/workshop/g2.webp', hero_srcset: [{ src: 'assets/workshop/g2.webp', w: 1300 }], hero_alt: 'Engine bay', body: 'Some text.',
});

describe('addresses, dates and reading time', () => {
  it('makes an address from a title', () => {
    expect(slugify('Five quick tyre checks before a long drive')).toBe('five-quick-tyre-checks-before-a-long-drive');
    expect(slugify("What Dubai's heat does to your car & how to cope")).toBe('what-dubai-s-heat-does-to-your-car-and-how-to-cope');
    expect(slugify('  !!!  ')).toBe('');
    expect(slugify('x'.repeat(100))).toHaveLength(60);
    expect(slugify('A '.repeat(40)).length).toBeLessThanOrEqual(60);
    expect(slugify('Hello, World')).toBe('hello-world');
  });
  it('writes dates the way the website does and finds today in Dubai', () => {
    expect(dateText('2026-11-04')).toBe('4 November 2026');
    expect(todayDubai(new Date('2026-12-05T21:00:00Z'))).toBe('2026-12-06');
    expect(todayDubai(new Date('2026-12-05T10:00:00Z'))).toBe('2026-12-05');
  });
  it('suggests a reading time of about 200 words a minute', () => {
    expect(readMinutes('short')).toBe(1);
    expect(readMinutes(Array(900).fill('word').join(' '))).toBe(5);
    expect(readMinutes(Array(100000).fill('word').join(' '))).toBe(60);
    expect(readMinutes('## Heading\n\n- one\n- two\n\n> note')).toBe(1);
  });
});

describe('the article preview', () => {
  it('writes paragraphs, headings, lists, notes, bold and links like the website', () => {
    expect(renderBody("Hello & welcome <b>.\nSecond line.\n\n## A heading\n\n- one **two**\n- [three](../services/brake-service.html)\n\n> A note", '\n'))
      .toBe('<p>Hello &amp; welcome &lt;b&gt;. Second line.</p>\n<h2>A heading</h2>\n<ul>\n<li>one <strong>two</strong></li>\n<li><a href="../services/brake-service.html">three</a></li>\n</ul>\n<p class="note">A note</p>');
    expect(renderBody('Quotes "stay" and it\'s fine.')).toBe('<p>Quotes "stay" and it\'s fine.</p>');
  });
  it('can never produce a script, whatever is typed', () => {
    const out = renderBody('<script>alert(1)</script> [x](javascript:alert(1)) **<img src=x onerror=alert(1)>**');
    expect(out).not.toMatch(/<script|<img/);
  });
});

describe('the preview in the editor', () => {
  it('never has a live link except to a web address, which opens in a new tab', () => {
    const out = previewHtml('[web](https://www.motroxauto.ae/) [page](../services/brake-service.html) [bad](javascript:alert(1)) [mail](mailto:a@b.co)');
    expect(out).toContain('href="https://www.motroxauto.ae/" target="_blank" rel="noopener noreferrer"');
    expect(out).not.toMatch(/href="(\.\.|javascript|mailto)/);
    expect(out.match(/href="#"/g)).toHaveLength(3);
  });
});

describe('checking a post before saving', () => {
  it('accepts a complete post', () => expect(checkPost(good())).toEqual({}));
  it('asks for what is missing', () => {
    const e = checkPost(emptyDraft());
    expect(Object.keys(e).sort()).toEqual(['body', 'category', 'description', 'hero', 'hero_alt', 'seo_title', 'slug', 'title']);
  });
  it('explains each problem', () => {
    expect(checkPost({ ...good(), slug: 'Bad Slug' }).slug).toMatch(/lowercase/);
    expect(checkPost({ ...good(), slug: 'index' }).slug).toMatch(/lowercase/);
    expect(checkPost({ ...good(), title: '<b>x</b>' }).title).toMatch(/without/);
    expect(checkPost({ ...good(), seo_title: 'x'.repeat(71) }).seo_title).toMatch(/70/);
    expect(checkPost({ ...good(), description: 'x'.repeat(201) }).description).toMatch(/200/);
    expect(checkPost({ ...good(), read_minutes: 0 }).read_minutes).toMatch(/between 1 and 60/);
    expect(checkPost({ ...good(), hero_src: null, hero_srcset: null }).hero).toMatch(/Choose the photo/);
    expect(checkPost({ ...good(), hero_alt: ' ' }).hero_alt).toMatch(/Describe/);
    expect(checkPost({ ...good(), services: Array.from({ length: 5 }, () => ({ path: 'services/a.html', label: 'x' })) }).services).toMatch(/at most 4/);
    expect(checkPost({ ...good(), services: [{ path: 'services/a.html', label: '<x>' }] }).services).toMatch(/short name/);
    expect(checkPost({ ...good(), body: 'x'.repeat(20001) }).body).toMatch(/limit is 20000/);
    expect(checkPost({ ...good(), body: 'bell \u0007' }).body).toMatch(/cannot be used/);
  });
  it('allows web, email, phone and site links, and refuses the rest', () => {
    for (const ok of ['https://www.motroxauto.ae/', 'mailto:info@motroxauto.ae', 'tel:+97144918009', '../services/brake-service.html', 'index.html']) {
      expect(checkPost({ ...good(), body: `See [this](${ok}).` }).body, ok).toBeUndefined();
    }
    for (const bad of ['javascript:alert(1)', 'http://insecure.test', 'data:text/html,x', '//evil.test', '/etc/passwd']) {
      expect(checkPost({ ...good(), body: `See [this](${bad}).` }).body, bad).toMatch(/cannot be used/);
    }
  });
});

describe('names and messages', () => {
  it('shortens a service page title into a label', () => {
    expect(serviceLabel('Brake service in Dubai | Motrox Automotive')).toBe('Brake service');
    expect(serviceLabel('Car inspections in Al Quoz, Dubai | Motrox')).toBe('Car inspections');
    expect(serviceLabel('Major service')).toBe('Major service');
  });
  it('explains a clash of addresses and the limits', () => {
    expect(blogErrorMessage('slug_taken')).toMatch(/Another post/);
    expect(blogErrorMessage('duplicate key value violates unique constraint')).toMatch(/Another post/);
    expect(blogErrorMessage('too_many_posts')).toMatch(/200/);
    expect(blogErrorMessage('violates check constraint')).toMatch(/not allowed/);
    expect(blogErrorMessage(undefined)).toMatch(/did not work/);
  });
});
