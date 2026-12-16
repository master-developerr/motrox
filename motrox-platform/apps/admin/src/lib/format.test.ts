import { describe, expect, it } from 'vitest';
import { buildSearchOr, buildSourceOr, cleanTerm, dubaiRange, fmtDubai, whatsappNumber, buildCaptureSearchOr, timeAgo, isOfferPage, tapSource, buildTapSearchOr } from './format';

describe('search', () => {
  it('searches name, email and reference for a plain word', () => {
    expect(buildSearchOr('smith')).toBe('name.ilike.%smith%,email.ilike.%smith%,client_reference.ilike.%smith%');
  });

  it('adds phone digits when the text looks like a phone number', () => {
    const q = buildSearchOr('+971 50 123');
    expect(q).toContain('phone_digits.ilike.%97150123%');
  });

  it('does not search phone digits for a name that contains a few digits', () => {
    expect(buildSearchOr('bmw x5')).not.toContain('phone_digits');
  });

  it('finds a reference typed as MX-...', () => {
    expect(buildSearchOr('mx-95755289')).toContain('client_reference.ilike.%mx-95755289%');
  });

  it('returns null for empty or whitespace-only input', () => {
    expect(buildSearchOr('   ')).toBeNull();
    expect(buildSearchOr('')).toBeNull();
  });

  it('strips characters that could break out of the filter', () => {
    const q = buildSearchOr('a),status.eq.closed,(b')!;
    expect(q.split(',').length).toBe(3);
    expect(cleanTerm('a),status.eq.closed,(b')).not.toMatch(/[(),]/);
    // what is left is plain text inside one value, not a new filter
    expect(q.startsWith('name.ilike.%a status.eq.closed b%,')).toBe(true);
  });

  it('caps the length of the search text', () => {
    expect(cleanTerm('x'.repeat(500)).length).toBe(60);
  });

  it('builds a source filter over campaign, source and medium', () => {
    expect(buildSourceOr('google')).toBe('utm_campaign.ilike.%google%,utm_source.ilike.%google%,utm_medium.ilike.%google%');
    expect(buildSourceOr('')).toBeNull();
  });
});

describe('whatsappNumber', () => {
  it('keeps an international number', () => {
    expect(whatsappNumber('+971 50 123 4567')).toBe('971501234567');
  });
  it('turns a UAE local number into an international one', () => {
    expect(whatsappNumber('050 123 4567')).toBe('971501234567');
  });
  it('handles a 00 prefix', () => {
    expect(whatsappNumber('00971501234567')).toBe('971501234567');
  });
  it('returns null for something that is not a phone number', () => {
    expect(whatsappNumber('abc')).toBeNull();
    expect(whatsappNumber('12-34')).toBeNull();
  });
});

describe('dubaiRange', () => {
  it('uses Dubai midnight for the start and the day after the end', () => {
    expect(dubaiRange('2026-11-29', '2026-11-30')).toEqual({
      gte: '2026-11-29T00:00:00+04:00',
      lt: '2026-12-01T00:00:00+04:00',
    });
  });
  it('rolls over a month and a year end', () => {
    expect(dubaiRange(null, '2026-12-31').lt).toBe('2027-01-01T00:00:00+04:00');
  });
  it('ignores anything that is not a plain date', () => {
    expect(dubaiRange('29/11/2026', "2026-11-30'; drop table")).toEqual({});
    expect(dubaiRange()).toEqual({});
  });
});

describe('fmtDubai', () => {
  it('shows Dubai time (UTC+4)', () => {
    expect(fmtDubai('2026-11-29T20:30:00Z')).toContain('30 Nov 2026');
    expect(fmtDubai('2026-11-29T20:30:00Z')).toContain('00:30');
  });
  it('shows a dash when there is no time', () => {
    expect(fmtDubai(null)).toBe('–');
  });
});

describe('timeAgo', () => {
  const now = Date.parse('2026-11-29T10:00:00Z');
  it('speaks in seconds, minutes, hours and days', () => {
    expect(timeAgo('2026-11-29T09:59:58Z', now)).toBe('just now');
    expect(timeAgo('2026-11-29T09:59:30Z', now)).toBe('30 s ago');
    expect(timeAgo('2026-11-29T09:55:00Z', now)).toBe('5 min ago');
    expect(timeAgo('2026-11-29T07:00:00Z', now)).toBe('3 h ago');
    expect(timeAgo('2026-11-26T10:00:00Z', now)).toBe('3 d ago');
  });
  it('never shows a negative time when the clocks differ a little', () => {
    expect(timeAgo('2026-11-29T10:00:05Z', now)).toBe('just now');
  });
});

describe('buildCaptureSearchOr', () => {
  it('searches name, email, reference and IP, plus phone digits for number-like text', () => {
    const or = buildCaptureSearchOr('+971 50 111')!;
    expect(or).toContain('ip_address.ilike.');
    expect(or).toContain('phone_digits.ilike.%97150111%');
  });
  it('is empty for blank input and strips characters that could break the filter', () => {
    expect(buildCaptureSearchOr('   ')).toBeNull();
    expect(buildCaptureSearchOr('a),status.eq.sent,(b')).not.toMatch(/[()]/);
  });
});

describe('isOfferPage', () => {
  it('recognises enquiries from the offer page quiz, and nothing else', () => {
    expect(isOfferPage('offer/index.html')).toBe(true);
    expect(isOfferPage('landing/index.html')).toBe(true);
    expect(isOfferPage('/landing/')).toBe(true);
    expect(isOfferPage('/offer/')).toBe(true);
    expect(isOfferPage('index.html')).toBe(false);
    expect(isOfferPage('services/offer-x.html')).toBe(false);
    expect(isOfferPage(null)).toBe(false);
  });
});

describe('phone and WhatsApp taps', () => {
  it('says Google ad for any Google click id, otherwise the campaign, the source or Direct', () => {
    expect(tapSource({ gclid: 'abc' })).toBe('Google ad');
    expect(tapSource({ wbraid: 'abc', utm_campaign: 'c1' })).toBe('Google ad');
    expect(tapSource({ utm_campaign: 'spring', utm_source: 'meta' })).toBe('spring');
    expect(tapSource({ utm_source: 'meta' })).toBe('meta');
    expect(tapSource({})).toBe('Direct');
  });

  it('searches IP address, page and campaign, and strips characters that could break the filter', () => {
    expect(buildTapSearchOr('203.0.113')).toBe('ip_address.ilike.%203.0.113%,page.ilike.%203.0.113%,utm_campaign.ilike.%203.0.113%');
    expect(buildTapSearchOr('a,b)')).not.toMatch(/[,)](?!ip_address|page|utm)/);
    expect(buildTapSearchOr('   ')).toBeNull();
  });
});
