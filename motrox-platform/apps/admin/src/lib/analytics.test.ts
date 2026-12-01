import { describe, expect, it } from 'vitest';
import { analyticsFormProblems, GA_EVENTS, parseAnalyticsCode } from './analytics';

const GOOGLE_TAG = `<!-- Google tag (gtag.js) -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-ABC123XYZ9"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', 'G-ABC123XYZ9');
</script>`;

describe('parseAnalyticsCode', () => {
  it('nothing pasted is not a problem', () => {
    expect(parseAnalyticsCode('  ')).toEqual({ id: null, problem: null, notes: [] });
  });
  it('takes the measurement id from the whole Google tag', () => {
    const r = parseAnalyticsCode(GOOGLE_TAG);
    expect(r.id).toBe('G-ABC123XYZ9');
    expect(r.problem).toBeNull();
    expect(r.notes.join(' ')).toContain('Only the measurement id is used');
  });
  it('accepts the id on its own, in any letter case', () => {
    expect(parseAnalyticsCode('G-ABC123XYZ9').id).toBe('G-ABC123XYZ9');
    expect(parseAnalyticsCode(' g-abc123xyz9 ').id).toBe('G-ABC123XYZ9');
  });
  it('says what is wrong with a Tag Manager code, an old UA id, or something else', () => {
    expect(parseAnalyticsCode('GTM-PM725FTC').problem).toMatch(/Tag Manager/);
    expect(parseAnalyticsCode('UA-12345678-1').problem).toMatch(/Universal Analytics/);
    expect(parseAnalyticsCode('hello').problem).toMatch(/No measurement id/);
    expect(parseAnalyticsCode('G-123').problem).toMatch(/No measurement id/);
  });
  it('refuses two different measurement ids', () => {
    expect(parseAnalyticsCode("gtag('config','G-AAAAAA1111'); gtag('config','G-BBBBBB2222');").problem).toMatch(/2 different/);
    expect(parseAnalyticsCode('G-AAAAAA1111 G-AAAAAA1111').id).toBe('G-AAAAAA1111');
  });
  it('ignores a Google Ads id and scripts from other places, and says so', () => {
    const r = parseAnalyticsCode(`${GOOGLE_TAG}\n<script src="https://evil.example/x.js"></script>\ngtag('config', 'AW-10884387454');`);
    expect(r.id).toBe('G-ABC123XYZ9');
    expect(r.notes.join(' ')).toMatch(/Google Ads id/);
    expect(r.notes.join(' ')).toMatch(/other places/);
  });
  it('never takes anything but the id from a paste that tries to carry code', () => {
    const r = parseAnalyticsCode("G-ABC123XYZ9'); alert(1);//");
    expect(r.id).toBe('G-ABC123XYZ9');
    expect(JSON.stringify(r)).not.toContain('alert');
  });
});

describe('analyticsFormProblems', () => {
  it('switching on needs an id', () => {
    expect(analyticsFormProblems({ id: null, enabled: true })).toHaveLength(1);
    expect(analyticsFormProblems({ id: null, enabled: false })).toEqual([]);
    expect(analyticsFormProblems({ id: 'G-ABC123XYZ9', enabled: true })).toEqual([]);
  });
});

describe('GA_EVENTS', () => {
  it('lists the conversions to mark as key events', () => {
    expect(GA_EVENTS.filter((e) => e.key).map((e) => e.name)).toEqual(['generate_lead', 'whatsapp_click', 'phone_click', 'offer_whatsapp_send']);
  });
});
