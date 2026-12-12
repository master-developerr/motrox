import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { applyRelease, listFiles } from './apply.mjs';
import { BASELINE } from './settings.mjs';
import { copySite } from './site-files.mjs';
import { applyAnalytics, applyReviewsWidget, applyTracking, parseAnalytics, parseReviewsWidget, parseTracking } from './tracking.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const made = [];
afterAll(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const siteCopy = () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-trk-'));
  made.push(out);
  copySite(ROOT, out);
  return out;
};
const release = (tracking) => ({ ok: true, version: 5, snapshot: { schema: 1, settings: { ...BASELINE }, ...(tracking === undefined ? {} : { tracking }) } });
const CONFIG = 'assets/js/config.js';
const ON = { meta_pixel_id: '1234567890123456', meta_enabled: true, meta_wait_consent: false };

describe('parseTracking', () => {
  it('no tracking, or a pixel that is off, means no change', () => {
    expect(parseTracking(undefined)).toBeNull();
    expect(parseTracking(null)).toBeNull();
    expect(parseTracking({ meta_pixel_id: null, meta_enabled: false, meta_wait_consent: false })).toBeNull();
    expect(parseTracking({ meta_pixel_id: '1234567890123456', meta_enabled: false })).toBeNull();
  });
  it('a pixel that is on gives its id and the consent switch', () => {
    expect(parseTracking(ON)).toEqual({ pixelId: '1234567890123456', waitConsent: false });
    expect(parseTracking({ ...ON, meta_wait_consent: true })).toEqual({ pixelId: '1234567890123456', waitConsent: true });
  });
  it('refuses anything that is not a plain numeric id, so pasted code can never reach the site', () => {
    for (const bad of ["1234567890'); alert(1);//", 'abc', '123', '', null, 1234567890123456, '<script>alert(1)</script>']) {
      expect(() => parseTracking({ ...ON, meta_pixel_id: bad }), String(bad)).toThrow(/Meta Pixel id/);
    }
    expect(() => parseTracking('x')).toThrow(/not an object/);
    expect(() => parseTracking({ ...ON, meta_wait_consent: 'yes' })).toThrow(/true or false/);
  });
});

describe('applyTracking', () => {
  const text = readConfig();
  it('changes only the id and the switch', () => {
    const out = applyTracking(text, { pixelId: '1234567890123456', waitConsent: true });
    expect(out).toContain("metaPixelId: '1234567890123456'");
    expect(out).toContain('metaWaitConsent: true');
    const strip = (s) => s.replace(/metaPixelId: '[0-9]*'/, '').replace(/metaWaitConsent: (true|false)/, '');
    expect(strip(out)).toBe(strip(text));
  });
  it('no pixel leaves the text as it is', () => {
    expect(applyTracking(text, null)).toBe(text);
  });
  it('refuses when the placeholders are missing or doubled, so a pixel is never half-installed', () => {
    expect(() => applyTracking(text.replace(/metaPixelId: '',/, ''), { pixelId: '1234567890123456', waitConsent: false })).toThrow(/placeholders/);
    expect(() => applyTracking(text + "\n// metaPixelId: ''", { pixelId: '1234567890123456', waitConsent: false })).toThrow(/placeholders/);
  });
});

describe('a release with the pixel on', () => {
  it('writes the id into config.js and touches nothing else on the site', () => {
    const out = siteCopy();
    const res = applyRelease(out, release(ON));
    expect(res.changed).toBe(true);
    const cfg = fs.readFileSync(path.join(out, CONFIG), 'utf8');
    expect(cfg).toContain("metaPixelId: '1234567890123456'");
    for (const rel of listFiles(out)) {
      if (rel === CONFIG) continue;
      expect(fs.readFileSync(path.join(out, rel)).equals(fs.readFileSync(path.join(ROOT, rel))), `${rel} differs`).toBe(true);
    }
  });
  it('carries the consent switch', () => {
    const out = siteCopy();
    applyRelease(out, release({ ...ON, meta_wait_consent: true }));
    expect(fs.readFileSync(path.join(out, CONFIG), 'utf8')).toContain('metaWaitConsent: true');
  });
  it('the written config.js is still valid and holds the id for tracking.js to read', () => {
    const out = siteCopy();
    applyRelease(out, release(ON));
    const w = {};
    new Function('window', fs.readFileSync(path.join(out, CONFIG), 'utf8'))(w);
    expect(w.MOTROX_CONFIG.tracking.metaPixelId).toBe('1234567890123456');
    expect(w.MOTROX_CONFIG.tracking.gtmId).toBe('GTM-W4QLNB2W'); // the other settings are untouched
  });
});

describe('a release with the pixel off or removed', () => {
  it('leaves every file byte for byte as in the repository', () => {
    for (const tracking of [undefined, { meta_pixel_id: null, meta_enabled: false, meta_wait_consent: false }, { meta_pixel_id: '1234567890123456', meta_enabled: false, meta_wait_consent: false }]) {
      const out = siteCopy();
      const res = applyRelease(out, release(tracking));
      expect(res.changed).toBe(false);
      for (const rel of listFiles(out)) expect(fs.readFileSync(path.join(out, rel)).equals(fs.readFileSync(path.join(ROOT, rel))), `${rel} differs`).toBe(true);
    }
  });
  it('a bad pixel id stops the build before anything is published', () => {
    expect(() => applyRelease(siteCopy(), release({ ...ON, meta_pixel_id: "1');alert(1)//" }))).toThrow(/Meta Pixel id/);
  });
});

const GA_ON = { ga_measurement_id: 'G-ABC123XYZ9', ga_enabled: true, ga_wait_consent: false };

describe('parseAnalytics', () => {
  it('no settings, or Google Analytics off, means no change', () => {
    expect(parseAnalytics(undefined)).toBeNull();
    expect(parseAnalytics(null)).toBeNull();
    expect(parseAnalytics({ ga_measurement_id: null, ga_enabled: false, ga_wait_consent: false })).toBeNull();
    expect(parseAnalytics({ ga_measurement_id: 'G-ABC123XYZ9', ga_enabled: false })).toBeNull();
    expect(parseAnalytics(ON)).toBeNull(); // a release from before Google Analytics existed: only the Meta Pixel keys
  });
  it('Google Analytics on gives its id and the consent switch', () => {
    expect(parseAnalytics(GA_ON)).toEqual({ measurementId: 'G-ABC123XYZ9', waitConsent: false });
    expect(parseAnalytics({ ...GA_ON, ga_wait_consent: true })).toEqual({ measurementId: 'G-ABC123XYZ9', waitConsent: true });
  });
  it('refuses anything that is not a plain measurement id, so pasted code can never reach the site', () => {
    for (const bad of ["G-ABC123XYZ9'); alert(1);//", 'abc', 'UA-12345-1', 'G-abc', '', null, 1234567890, '<script>alert(1)</script>']) {
      expect(() => parseAnalytics({ ...GA_ON, ga_measurement_id: bad }), String(bad)).toThrow(/measurement id/);
    }
    expect(() => parseAnalytics('x')).toThrow(/not an object/);
    expect(() => parseAnalytics({ ...GA_ON, ga_wait_consent: 'yes' })).toThrow(/true or false/);
  });
});

describe('applyAnalytics', () => {
  const text = readConfig();
  it('changes only the id and the switch', () => {
    const out = applyAnalytics(text, { measurementId: 'G-ABC123XYZ9', waitConsent: true });
    expect(out).toContain("gaId: 'G-ABC123XYZ9'");
    expect(out).toContain('gaWaitConsent: true');
    const strip = (s) => s.replace(/gaId: '[A-Z0-9-]*'/, '').replace(/gaWaitConsent: (true|false)/, '');
    expect(strip(out)).toBe(strip(text));
  });
  it('none leaves the text as it is', () => {
    expect(applyAnalytics(text, null)).toBe(text);
  });
  it('refuses when the placeholders are missing or doubled', () => {
    expect(() => applyAnalytics(text.replace(/gaId: '',/, ''), { measurementId: 'G-ABC123XYZ9', waitConsent: false })).toThrow(/placeholders/);
    expect(() => applyAnalytics(text + "\n// gaId: ''", { measurementId: 'G-ABC123XYZ9', waitConsent: false })).toThrow(/placeholders/);
  });
});

describe('a release with Google Analytics on', () => {
  it('writes the id into config.js, leaves the Meta Pixel alone and touches nothing else on the site', () => {
    const out = siteCopy();
    const res = applyRelease(out, release({ ...GA_ON, meta_pixel_id: null, meta_enabled: false, meta_wait_consent: false }));
    expect(res.changed).toBe(true);
    const cfg = fs.readFileSync(path.join(out, CONFIG), 'utf8');
    expect(cfg).toContain("gaId: 'G-ABC123XYZ9'");
    expect(cfg).toContain("metaPixelId: ''");
    for (const rel of listFiles(out)) {
      if (rel === CONFIG) continue;
      expect(fs.readFileSync(path.join(out, rel)).equals(fs.readFileSync(path.join(ROOT, rel))), `${rel} differs`).toBe(true);
    }
  });
  it('both together: each lands in its own place, and the written config.js is still valid', () => {
    const out = siteCopy();
    applyRelease(out, release({ ...ON, ...GA_ON, ga_wait_consent: true }));
    const w = {};
    new Function('window', fs.readFileSync(path.join(out, CONFIG), 'utf8'))(w);
    const t = w.MOTROX_CONFIG.tracking;
    expect(t.gaId).toBe('G-ABC123XYZ9');
    expect(t.gaWaitConsent).toBe(true);
    expect(t.metaPixelId).toBe('1234567890123456');
    expect(t.gtmId).toBe('GTM-W4QLNB2W');
  });
  it('switched off leaves every file byte for byte as in the repository, and a bad id stops the build', () => {
    const out = siteCopy();
    const res = applyRelease(out, release({ ga_measurement_id: 'G-ABC123XYZ9', ga_enabled: false, ga_wait_consent: false, meta_pixel_id: null, meta_enabled: false, meta_wait_consent: false }));
    expect(res.changed).toBe(false);
    for (const rel of listFiles(out)) expect(fs.readFileSync(path.join(out, rel)).equals(fs.readFileSync(path.join(ROOT, rel))), `${rel} differs`).toBe(true);
    expect(() => applyRelease(siteCopy(), release({ ...GA_ON, ga_measurement_id: "G-X');alert(1)//" }))).toThrow(/measurement id/);
  });
});

describe('parseReviewsWidget', () => {
  it('no choice, or SociableKIT (the default), means no change', () => {
    expect(parseReviewsWidget(undefined)).toBeNull();
    expect(parseReviewsWidget(null)).toBeNull();
    expect(parseReviewsWidget({})).toBeNull();
    expect(parseReviewsWidget({ reviews_widget: 'sociablekit' })).toBeNull();
  });
  it('Trustindex is passed on', () => {
    expect(parseReviewsWidget({ reviews_widget: 'trustindex' })).toBe('trustindex');
  });
  it('anything else stops the build', () => {
    expect(() => parseReviewsWidget({ reviews_widget: 'elfsight' })).toThrow(/sociablekit or trustindex/);
    expect(() => parseReviewsWidget({ reviews_widget: 1 })).toThrow(/sociablekit or trustindex/);
    expect(() => parseReviewsWidget('x')).toThrow(/not an object/);
  });
});

describe('applyReviewsWidget', () => {
  const text = readConfig();
  it('starts on SociableKIT in the repository', () => {
    expect(text).toContain("reviewsWidget: 'sociablekit'");
  });
  it('changes only the widget word', () => {
    const out = applyReviewsWidget(text, 'trustindex');
    expect(out).toContain("reviewsWidget: 'trustindex'");
    expect(out.replace("reviewsWidget: 'trustindex'", "reviewsWidget: 'sociablekit'")).toBe(text);
  });
  it('none leaves the text as it is', () => {
    expect(applyReviewsWidget(text, null)).toBe(text);
  });
  it('refuses when the line is missing or doubled', () => {
    expect(() => applyReviewsWidget(text.replace(/reviewsWidget: '[a-z]+',/, ''), 'trustindex')).toThrow(/reviews widget line/);
    expect(() => applyReviewsWidget(text + "\n// reviewsWidget: 'sociablekit'", 'trustindex')).toThrow(/reviews widget line/);
  });
});

describe('a release with the Trustindex widget chosen', () => {
  const NONE = { meta_pixel_id: null, meta_enabled: false, meta_wait_consent: false };
  it('writes the choice into config.js, keeps it valid JavaScript and touches nothing else on the site', () => {
    const out = siteCopy();
    const res = applyRelease(out, release({ ...NONE, reviews_widget: 'trustindex' }));
    expect(res.changed).toBe(true);
    const cfg = fs.readFileSync(path.join(out, CONFIG), 'utf8');
    const w = {};
    new Function('window', cfg)(w);
    expect(w.MOTROX_CONFIG.reviewsWidget).toBe('trustindex');
    for (const rel of listFiles(out)) {
      if (rel === CONFIG) continue;
      expect(fs.readFileSync(path.join(out, rel)).equals(fs.readFileSync(path.join(ROOT, rel))), `${rel} differs`).toBe(true);
    }
  });
  it('SociableKIT chosen (or a release from before the switch existed) leaves every file as in the repository', () => {
    for (const tracking of [{ ...NONE, reviews_widget: 'sociablekit' }, NONE]) {
      const out = siteCopy();
      const res = applyRelease(out, release(tracking));
      expect(res.changed).toBe(false);
      for (const rel of listFiles(out)) expect(fs.readFileSync(path.join(out, rel)).equals(fs.readFileSync(path.join(ROOT, rel))), `${rel} differs`).toBe(true);
    }
  });
  it('works together with the Meta Pixel and Google Analytics', () => {
    const out = siteCopy();
    applyRelease(out, release({ ...ON, ...GA_ON, reviews_widget: 'trustindex' }));
    const w = {};
    new Function('window', fs.readFileSync(path.join(out, CONFIG), 'utf8'))(w);
    expect(w.MOTROX_CONFIG.reviewsWidget).toBe('trustindex');
    expect(w.MOTROX_CONFIG.tracking.metaPixelId).toBe('1234567890123456');
    expect(w.MOTROX_CONFIG.tracking.gaId).toBe('G-ABC123XYZ9');
  });
  it('a bad value stops the build', () => {
    expect(() => applyRelease(siteCopy(), release({ ...NONE, reviews_widget: 'x' }))).toThrow(/sociablekit or trustindex/);
  });
});

function readConfig() {
  return fs.readFileSync(path.join(ROOT, CONFIG), 'utf8');
}
