import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { applyRelease, listFiles } from './apply.mjs';
import { BASELINE } from './settings.mjs';
import { copySite } from './site-files.mjs';
import { applyTracking, parseTracking } from './tracking.mjs';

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
    expect(w.MOTROX_CONFIG.tracking.gtmId).toBe('GTM-PM725FTC'); // the other settings are untouched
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

function readConfig() {
  return fs.readFileSync(path.join(ROOT, CONFIG), 'utf8');
}
