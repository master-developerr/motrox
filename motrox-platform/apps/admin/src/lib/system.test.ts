import { describe, expect, it } from 'vitest';
import {
  csvCell, dbUsage, dubaiDay, EXPORT_COLUMNS, exportFileName, exportRangeProblem, freshness, retentionProblems, retentionSummary, shortVersion, toCsv, type ExportRow,
} from './system';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const ago = (hours: number) => new Date(NOW - hours * 3600 * 1000).toISOString();

describe('how fresh each background job is', () => {
  it('a daily job is on time for a bit over a day, then late', () => {
    expect(freshness('keepalive', ago(3), NOW)).toBe('ok');
    expect(freshness('keepalive', ago(25), NOW)).toBe('ok');
    expect(freshness('keepalive', ago(27), NOW)).toBe('late');
    expect(freshness('retention', ago(50), NOW)).toBe('late');
  });
  it('the weekly backup is on time for eight days', () => {
    expect(freshness('backup', ago(7 * 24), NOW)).toBe('ok');
    expect(freshness('backup', ago(8 * 24 + 1), NOW)).toBe('late');
  });
  it('never run, or unreadable, is "missing"', () => {
    expect(freshness('backup', null, NOW)).toBe('missing');
    expect(freshness('keepalive', undefined, NOW)).toBe('missing');
    expect(freshness('keepalive', 'not a date', NOW)).toBe('missing');
  });
});

describe('database size', () => {
  it('shows the share of the free limit and warns as it fills', () => {
    expect(dbUsage(15 * 1024 * 1024, 500 * 1024 * 1024)).toEqual({ percent: 3, level: 'ok' });
    expect(dbUsage(360 * 1024 * 1024, 500 * 1024 * 1024).level).toBe('watch');
    expect(dbUsage(470 * 1024 * 1024, 500 * 1024 * 1024).level).toBe('high');
    expect(dbUsage(900, 0)).toEqual({ percent: 0, level: 'ok' });
    expect(dbUsage(10, 5).percent).toBe(100);
  });
  it('shortens a version id', () => {
    expect(shortVersion('338a2ebe-30d5-4cd9-bfeb-4526e9efc8f6')).toBe('338a2ebe');
    expect(shortVersion(undefined)).toBe('unknown');
    expect(shortVersion('')).toBe('unknown');
  });
});

describe('retention periods', () => {
  it('accepts what the database accepts and explains the rest', () => {
    expect(retentionProblems({ unfinished_days: 30, enquiries_months: 24, crm_days: 30 })).toEqual({});
    expect(retentionProblems({ unfinished_days: 7, enquiries_months: 6, crm_days: 365 })).toEqual({});
    const bad = retentionProblems({ unfinished_days: 3, enquiries_months: 500, crm_days: 30.5 });
    expect(Object.keys(bad).sort()).toEqual(['crm_days', 'enquiries_months', 'unfinished_days']);
    expect(bad.unfinished_days).toMatch(/7 to 365/);
    expect(retentionProblems({ unfinished_days: NaN, enquiries_months: 24, crm_days: 30 }).unfinished_days).toBeTruthy();
  });
  it('summarises a policy in words', () => {
    expect(retentionSummary({ unfinished_days: 30, enquiries_months: 24, crm_days: 30 })).toBe('Unfinished entries after 30 days, enquiries after 24 months, CRM events after 30 days.');
  });
});

describe('CSV', () => {
  const row = (over: Partial<ExportRow> = {}): ExportRow => ({
    out_reference: 'MX-AAAA0001', out_created_at: '2026-11-30T10:05:09Z', out_name: 'Sara', out_phone: '+971500000001', out_email: null, out_vehicle: 'BMW X5',
    out_service: 'Brake service', out_message: 'Hello', out_contact_pref: 'whatsapp', out_source_page: 'index.html', out_form_variant: 'inline', out_utm_source: null,
    out_utm_medium: null, out_utm_campaign: null, out_status: 'new', out_verification: 'verified', out_possible_duplicate: false, ...over,
  });

  it('quotes cells that need it and doubles quotes', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a, b')).toBe('"a, b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(true)).toBe('yes');
    expect(csvCell(false)).toBe('no');
    expect(csvCell(5)).toBe('5');
  });
  it('stops a spreadsheet running a customer-typed formula', () => {
    expect(csvCell('=HYPERLINK("http://evil.test","x")')).toBe(`"'=HYPERLINK(""http://evil.test"",""x"")"`);
    expect(csvCell('+971 50 000 0000')).toBe("'+971 50 000 0000");
    expect(csvCell('-2+3')).toBe("'-2+3");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\tcmd')).toBe("'\tcmd");
    expect(csvCell('safe = fine')).toBe('safe = fine');
  });
  it('writes a header, Dubai times, Windows line ends and a byte-order mark', () => {
    const csv = toCsv([row(), row({ out_reference: 'MX-AAAA0002', out_name: '=bad', out_message: 'a "q", b\nc', out_possible_duplicate: true })]);
    expect(csv.startsWith('﻿Reference,Received (Dubai time),Name,Phone,')).toBe(true);
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(4); // header, two rows (the second has a line break inside quotes, so count by rows differently)
    expect(csv).toContain('MX-AAAA0001,2026-11-30 14:05:09,Sara,');
    expect(csv).toContain(`,'=bad,`);
    expect(csv).toContain('"a ""q"", b\nc"');
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(EXPORT_COLUMNS).toHaveLength(17);
  });
  it('a file name and a range check', () => {
    expect(exportFileName('2026-01-01', '2026-06-30')).toBe('motrox-enquiries-2026-01-01-to-2026-06-30.csv');
    expect(exportRangeProblem('2026-01-01', '2026-06-30')).toBeNull();
    expect(exportRangeProblem('', '2026-06-30')).toMatch(/both dates/);
    expect(exportRangeProblem('2026-06-30', '2026-01-01')).toMatch(/not be before/);
    expect(exportRangeProblem('2000-01-01', '2026-01-01')).toMatch(/ten years/);
  });
  it('finds today in Dubai', () => {
    expect(dubaiDay(new Date('2026-12-05T21:00:00Z'))).toBe('2026-12-06');
    expect(dubaiDay(new Date('2026-12-05T10:00:00Z'), 30)).toBe('2026-11-05');
  });
});
