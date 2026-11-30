import { describe, expect, it } from 'vitest';
import {
  checkSiteSettings, defaultHours, formatHours, liveVersion, normaliseSettings, publishErrorMessage, stateHint, STATE_LABEL,
  type Hours, type SiteSettings,
} from './content';

const today: SiteSettings = {
  phone_display: '+971 4 491 8009',
  whatsapp_display: '+971 58 588 2654',
  email: 'info@motroxauto.ae',
  address_line: '19 Street, Al Quoz Industrial Area 1',
  hours: null,
  company_legal_name: null,
  trade_licence: null,
};

describe('checkSiteSettings', () => {
  it("accepts today's values and a full set of optional ones", () => {
    expect(checkSiteSettings(today)).toEqual({});
    expect(checkSiteSettings({ ...today, hours: defaultHours(), company_legal_name: 'Motrox Automotive & Co L.L.C', trade_licence: '123456' })).toEqual({});
  });

  it('explains a phone number that is not in international format', () => {
    for (const bad of ['04 491 8009', '+971', '+971-4-491-8009', 'call us', '+971 4 491 800x']) {
      expect(checkSiteSettings({ ...today, phone_display: bad }).phone_display, bad).toMatch(/international format/);
    }
    expect(checkSiteSettings({ ...today, whatsapp_display: '0585882654' }).whatsapp_display).toMatch(/international format/);
  });

  it('checks the email, address, company and licence', () => {
    expect(checkSiteSettings({ ...today, email: 'not an email' }).email).toMatch(/valid email/);
    expect(checkSiteSettings({ ...today, address_line: 'abc' }).address_line).toMatch(/5 to 160/);
    expect(checkSiteSettings({ ...today, address_line: 'A & B Street 1' }).address_line).toMatch(/cannot contain/);
    expect(checkSiteSettings({ ...today, company_legal_name: '<b>x</b> company' }).company_legal_name).toMatch(/cannot contain/);
    expect(checkSiteSettings({ ...today, company_legal_name: 'A' }).company_legal_name).toMatch(/2 to 160/);
    expect(checkSiteSettings({ ...today, trade_licence: '<1>' }).trade_licence).toMatch(/letters, numbers/);
  });

  it('names the day whose closing time is not after its opening time', () => {
    const hours: Hours = { ...defaultHours(), wed: { open: '18:00', close: '09:00' } };
    expect(checkSiteSettings({ ...today, hours }).hours).toMatch(/Wednesday/);
    expect(checkSiteSettings({ ...today, hours: { ...defaultHours(), tue: { open: '09:00', close: '09:00' } } }).hours).toMatch(/Tuesday/);
  });
});

describe('normaliseSettings', () => {
  it('trims, tidies spaces and stores empty optional fields as nothing', () => {
    expect(normaliseSettings({ ...today, phone_display: '  +971  4 491 8009 ', email: ' info@motroxauto.ae ', address_line: '19  Street,   Al Quoz', company_legal_name: '   ', trade_licence: '' }))
      .toMatchObject({ phone_display: '+971 4 491 8009', email: 'info@motroxauto.ae', address_line: '19 Street, Al Quoz', company_legal_name: null, trade_licence: null });
  });
});

describe('formatHours', () => {
  it('writes the text the website shows', () => {
    expect(formatHours(null)).toBe('');
    expect(formatHours(defaultHours())).toBe('Mon–Sat 9:00 am–7:00 pm, Sun closed');
    expect(formatHours({ ...defaultHours(), sat: { open: '10:00', close: '14:00' } })).toBe('Mon–Fri 9:00 am–7:00 pm, Sat 10:00 am–2:00 pm, Sun closed');
  });
});

describe('releases', () => {
  const rel = (version: number, deploy_state: 'pending' | 'requested' | 'ready' | 'failed' | 'superseded') => ({ version, deploy_state });
  it('the live release is the newest one that finished building', () => {
    expect(liveVersion([rel(4, 'pending'), rel(3, 'failed'), rel(2, 'ready'), rel(1, 'ready')])).toBe(2);
    expect(liveVersion([rel(1, 'ready')])).toBe(1);
    expect(liveVersion([rel(1, 'failed')])).toBeNull();
    expect(liveVersion([])).toBeNull();
  });

  it('every state has a label and a hint', () => {
    for (const s of ['pending', 'requested', 'ready', 'failed', 'superseded'] as const) {
      expect(STATE_LABEL[s]).toBeTruthy();
      expect(stateHint(s).length).toBeGreaterThan(10);
    }
  });

  it('turns database errors into sentences', () => {
    expect(publishErrorMessage('owner_only')).toMatch(/Only an owner/);
    expect(publishErrorMessage('publish_rate_limited')).toMatch(/Too many/);
    expect(publishErrorMessage('release_not_found')).toMatch(/no longer exists/);
    expect(publishErrorMessage('release_thinned')).toMatch(/too old to restore/);
    expect(publishErrorMessage(undefined)).toMatch(/did not work/);
    expect(publishErrorMessage('canceling statement due to timeout')).toMatch(/did not work \(canceling statement due to timeout\)/);
    expect(publishErrorMessage('DELETE requires a WHERE clause')).toMatch(/DELETE requires a WHERE clause/);
    expect(publishErrorMessage('x'.repeat(500)).length).toBeLessThan(260);
  });
});
