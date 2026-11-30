// The admin screen previews the opening-hours text and checks the details before saving; the website build writes
// the real text into the pages. They are two copies of the same rules, so this proves they never drift apart.
import { describe, expect, it } from 'vitest';
import { DAYS, formatHours as buildFormat, validHours } from './hours.mjs';
import { formatHours as adminFormat, checkSiteSettings } from '../../apps/admin/src/lib/content.ts';
import { validateSettings } from './settings.mjs';

const times = [['09:00', '19:00'], ['00:30', '12:00'], ['12:00', '23:59'], ['08:15', '17:45'], ['10:00', '14:00']];

function* weeks() {
  yield Object.fromEntries(DAYS.map((d) => [d, { closed: true }]));
  for (const [open, close] of times) {
    yield Object.fromEntries(DAYS.map((d) => [d, { open, close }]));
    yield Object.fromEntries(DAYS.map((d) => [d, d === 'sun' ? { closed: true } : { open, close }]));
    yield Object.fromEntries(DAYS.map((d, i) => [d, i % 3 === 0 ? { closed: true } : { open, close }]));
    for (const [open2, close2] of times) {
      yield Object.fromEntries(DAYS.map((d, i) => [d, i < 2 ? { open, close } : i === 6 ? { closed: true } : { open: open2, close: close2 }]));
      yield Object.fromEntries(DAYS.map((d, i) => [d, i === 5 ? { open: open2, close: close2 } : { open, close }]));
    }
  }
}

describe('the admin preview and the website build agree', () => {
  it('write identical opening-hours text for every combination tried', () => {
    let n = 0;
    for (const w of weeks()) {
      expect(validHours(w)).toBe(true);
      expect(adminFormat(w)).toBe(buildFormat(w));
      n++;
    }
    expect(n).toBeGreaterThan(50);
  });

  it('accept and refuse the same details', () => {
    const base = { phone_display: '+971 4 491 8009', whatsapp_display: '+971 58 588 2654', email: 'info@motroxauto.ae', address_line: '19 Street, Al Quoz Industrial Area 1', hours: null, company_legal_name: null, trade_licence: null };
    const cases = [
      {}, { phone_display: '04 491 8009' }, { phone_display: '+971' }, { phone_display: '+971 4 491 8009 ' }, { whatsapp_display: 'x' },
      { email: 'nope' }, { email: 'a@b.co' }, { address_line: 'abc' }, { address_line: 'A & B Street 1' }, { address_line: 'Quote " here' },
      { company_legal_name: 'A & B Trading' }, { company_legal_name: '<x>' }, { company_legal_name: 'A' }, { trade_licence: '123-456/7' }, { trade_licence: '<1>' },
      { hours: Object.fromEntries(DAYS.map((d) => [d, { open: '09:00', close: '19:00' }])) },
      { hours: Object.fromEntries(DAYS.map((d) => [d, { open: '19:00', close: '09:00' }])) },
    ];
    for (const c of cases) {
      const s = { ...base, ...c };
      const adminOk = Object.keys(checkSiteSettings(s)).length === 0;
      let buildOk = true;
      try { validateSettings(s); } catch { buildOk = false; }
      expect(adminOk, JSON.stringify(c)).toBe(buildOk);
    }
  });
});
