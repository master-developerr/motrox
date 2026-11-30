// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  audienceToCsv, capturesToCsv, CAPTURE_COLUMNS, exportFileNameFor, parseExportKind, phoneDigits, sha256Hex, splitName, type AudienceRow, type CaptureExportRow,
} from './exports';

const aud = (over: Partial<AudienceRow> = {}): AudienceRow => ({ out_email: 'Sara@Example.com ', out_phone: '+971 58 588 2654', out_name: 'Sara Khan', out_last_enquiry: '2026-11-30T10:00:00Z', ...over });
const lines = (csv: string) => csv.replace(/^﻿/, '').trim().split('\r\n');

describe('export kinds', () => {
  it('reads the kind from the address, defaulting to enquiries', () => {
    expect(parseExportKind('unfinished')).toBe('unfinished');
    expect(parseExportKind('audience')).toBe('audience');
    expect(parseExportKind('enquiries')).toBe('enquiries');
    expect(parseExportKind('nonsense')).toBe('enquiries');
    expect(parseExportKind(null)).toBe('enquiries');
  });
  it('names the file by what it holds and the dates', () => {
    expect(exportFileNameFor('unfinished', '2026-11-01', '2026-11-30')).toBe('motrox-unfinished-2026-11-01-to-2026-11-30.csv');
    expect(exportFileNameFor('audience', '2026-11-01', '2026-11-30', '-meta')).toBe('motrox-audience-meta-2026-11-01-to-2026-11-30.csv');
  });
});

describe('unfinished entries CSV', () => {
  const row: CaptureExportRow = {
    out_reference: 'MX-AAAA0001', out_first_seen: '2026-11-30T09:00:00Z', out_last_seen: '2026-11-30T09:05:00Z', out_name: '=HYPERLINK("x")', out_phone: '+971500000001',
    out_email: null, out_vehicle: 'BMW X5', out_service: 'Brake service', out_message: 'Hello, "world"', out_status: 'unfinished', out_source_page: '/offer/',
    out_utm_source: null, out_utm_medium: null, out_utm_campaign: null, out_updates: 3,
  };
  it('has a header, Dubai times, a plain "Sent?" answer, and no IP column', () => {
    const l = lines(capturesToCsv([row, { ...row, out_status: 'submitted' }]));
    expect(l[0]).toBe(CAPTURE_COLUMNS.map((c) => c.header).join(','));
    expect(l[0]).not.toMatch(/IP|address/i);
    expect(l[1]).toContain('2026-11-30 13:00:00'); // 09:00 UTC is 13:00 in Dubai
    expect(l[1]).toContain(',no,');
    expect(l[2]).toContain('yes, became an enquiry');
  });
  it('never lets a typed name run as a spreadsheet formula, and quotes commas and quotes', () => {
    const l = lines(capturesToCsv([row]));
    expect(l[1]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(l[1]).toContain('"Hello, ""world"""');
  });
  it('starts with a byte-order mark and uses Windows line endings so Excel reads Arabic names', () => {
    const csv = capturesToCsv([row]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('\r\n');
  });
});

describe('phone numbers and names for audiences', () => {
  it('turns local and international UAE numbers into digits with the country code', () => {
    expect(phoneDigits('+971 58 588 2654')).toBe('971585882654');
    expect(phoneDigits('00971585882654')).toBe('971585882654');
    expect(phoneDigits('0585882654')).toBe('971585882654');
    expect(phoneDigits('+44 7700 900123')).toBe('447700900123');
  });
  it('leaves out anything that is not a real number', () => {
    expect(phoneDigits('123')).toBe('');
    expect(phoneDigits('call me')).toBe('');
    expect(phoneDigits(null)).toBe('');
    expect(phoneDigits('1'.repeat(20))).toBe('');
  });
  it('splits a name into first and last', () => {
    expect(splitName('Sara Khan')).toEqual({ first: 'Sara', last: 'Khan' });
    expect(splitName('  Mohammed   Al   Farsi ')).toEqual({ first: 'Mohammed', last: 'Al Farsi' });
    expect(splitName('Omar')).toEqual({ first: 'Omar', last: '' });
    expect(splitName(null)).toEqual({ first: '', last: '' });
  });
  it('hashes with SHA-256 (known test value)', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('audience CSV', () => {
  it('Meta, plain: lowercase email, digits-only phone, lowercase names, country ae', async () => {
    const { csv, count } = await audienceToCsv([aud()], 'meta', false);
    expect(lines(csv)).toEqual(['email,phone,fn,ln,country', 'sara@example.com,971585882654,sara,khan,ae']);
    expect(count).toBe(1);
  });
  it('Google, plain: titled columns, a leading + on the phone, country AE', async () => {
    const { csv } = await audienceToCsv([aud()], 'google', false);
    expect(lines(csv)).toEqual(['Email,Phone,First Name,Last Name,Country', 'sara@example.com,+971585882654,sara,khan,AE']);
  });
  it('hashed: every identifier is 64 lowercase hex characters, and Google keeps the country code readable', async () => {
    const meta = lines((await audienceToCsv([aud()], 'meta', true)).csv)[1]!.split(',');
    expect(meta).toHaveLength(5);
    for (const c of meta) expect(c).toMatch(/^[0-9a-f]{64}$/);
    expect(meta[0]).toBe(await sha256Hex('sara@example.com'));
    expect(meta[1]).toBe(await sha256Hex('971585882654'));
    const g = lines((await audienceToCsv([aud()], 'google', true)).csv)[1]!.split(',');
    expect(g[4]).toBe('AE');
    expect(g[1]).toBe(await sha256Hex('+971585882654'));
  });
  it('leaves out people with no usable email or phone, and says how many', async () => {
    const r = await audienceToCsv([aud(), aud({ out_email: null, out_phone: 'n/a' }), aud({ out_email: 'not an email', out_phone: '12' })], 'meta', false);
    expect(r.count).toBe(1);
    expect(r.skipped).toBe(2);
    expect(lines(r.csv)).toHaveLength(2);
  });
  it('keeps a person who has only an email or only a phone', async () => {
    const r = await audienceToCsv([aud({ out_phone: null }), aud({ out_email: null })], 'meta', false);
    expect(lines(r.csv)).toEqual(['email,phone,fn,ln,country', 'sara@example.com,,sara,khan,ae', ',971585882654,sara,khan,ae']);
  });
  it('never lets a typed name run as a spreadsheet formula', async () => {
    const r = await audienceToCsv([aud({ out_name: '=cmd|calc' })], 'meta', false);
    // formula characters are stripped by the name clean-up, and anything left is still guarded
    expect(lines(r.csv)[1]).not.toMatch(/(^|,)[=+\-@]/);
  });
});
