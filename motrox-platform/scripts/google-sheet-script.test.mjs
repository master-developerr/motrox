// The Google Apps Script that keeps the Motrox sheet up to date (docs/google-sheet-script.gs), run against a stand-in for
// Google Sheets. What must hold: a wrong password writes nothing; a row is found by its reference so a repeat never
// duplicates; unfinished rows leave their tab when sent; everything is written as plain text (never a formula).
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../docs/google-sheet-script.gs', import.meta.url), 'utf8');
const SENT = ['Reference', 'Received', 'Name'];

function fakeSheet(name) {
  const grid = []; // grid[r][c], zero based
  let maxRows = 1000;
  let frozen = 0;
  const formats = [];
  const sh = {
    name, grid, formats,
    get frozen() { return frozen; },
    getLastRow() { let n = 0; grid.forEach((r, i) => { if (r && r.some((v) => v !== '' && v !== undefined)) n = i + 1; }); return n; },
    getMaxRows: () => maxRows,
    insertRowsAfter(_at, n) { maxRows += n; },
    setFrozenRows(n) { frozen = n; },
    deleteRow(r) { grid.splice(r - 1, 1); maxRows -= 1; },
    getRange(r, c, nr, nc) {
      return {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (grid[r - 1 + i] && grid[r - 1 + i][c - 1 + j]) ?? '')),
        setValues(v) {
          if (r - 1 + nr > maxRows) throw new Error('outside the sheet');
          v.forEach((row, i) => row.forEach((val, j) => { (grid[r - 1 + i] ||= [])[c - 1 + j] = val; }));
          return this;
        },
        setNumberFormat(f) { formats.push({ r, c, nr, nc, f, at: grid.length }); return this; },
        setFontWeight() { return this; },
      };
    },
  };
  return sh;
}

function load({ token = 'secret' } = {}) {
  const sheets = {};
  const ss = {
    getSheetByName: (n) => sheets[n] ?? null,
    insertSheet: (n) => (sheets[n] = fakeSheet(n)),
  };
  const out = (o) => ({ body: JSON.parse(o), setMimeType() { return this; } });
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'TOKEN' ? token : null) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { createTextOutput: (s) => ({ text: s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  const post = (payload) => JSON.parse(ctx.doPost({ postData: { contents: typeof payload === 'string' ? payload : JSON.stringify(payload) } }).text);
  return { post, sheets, ctx, out };
}
const sent = (rows, extra = {}) => ({ token: 'secret', tab: 'sent', headers: SENT, rows, remove: [], ...extra });
const col = (sh, c) => sh.grid.map((r) => (r ? r[c] : undefined));

describe('the Motrox sheet script', () => {
  it('refuses a wrong or missing password and writes nothing', () => {
    const s = load();
    expect(s.post({ ...sent([['MX-1', 't', 'Jo']]), token: 'wrong' })).toEqual({ ok: false, error: 'bad_token' });
    expect(s.post({ tab: 'sent', headers: SENT, rows: [['MX-1', 't', 'Jo']] })).toEqual({ ok: false, error: 'bad_token' });
    expect(Object.keys(s.sheets)).toHaveLength(0);
    const noToken = load({ token: null });
    expect(noToken.post(sent([['MX-1', 't', 'Jo']]))).toEqual({ ok: false, error: 'bad_token' });
  });

  it('refuses an unknown tab, a broken request and broken JSON without writing', () => {
    const s = load();
    expect(s.post(sent([['MX-1']], { tab: 'secrets' }))).toEqual({ ok: false, error: 'bad_request' });
    expect(s.post({ token: 'secret', tab: 'sent' })).toEqual({ ok: false, error: 'bad_request' });
    expect(s.post('{nope')).toEqual({ ok: false, error: 'script_error' });
    expect(Object.keys(s.sheets)).toHaveLength(0);
  });

  it('creates the tab with a bold, frozen header and adds the rows under it', () => {
    const s = load();
    expect(s.post(sent([['MX-1', '2026-12-16 15:54', 'Jo'], ['MX-2', '2026-12-16 16:00', 'Al']]))).toEqual({ ok: true });
    const sh = s.sheets['Sent enquiries'];
    expect(sh.grid[0]).toEqual(SENT);
    expect(col(sh, 0)).toEqual(['Reference', 'MX-1', 'MX-2']);
    expect(sh.frozen).toBe(1);
  });

  it('updates a row found by its reference instead of adding a second one', () => {
    const s = load();
    s.post(sent([['MX-1', 't1', 'Jo'], ['MX-2', 't2', 'Al']]));
    s.post(sent([['MX-1', 't1', 'Jo Smith']]));
    s.post(sent([['MX-1', 't1', 'Jo Smith']]));
    const sh = s.sheets['Sent enquiries'];
    expect(col(sh, 0)).toEqual(['Reference', 'MX-1', 'MX-2']);
    expect(sh.grid[1][2]).toBe('Jo Smith');
  });

  it('a reference repeated inside one batch becomes one row, the later one winning', () => {
    const s = load();
    s.post(sent([['MX-9', 't', 'First'], ['MX-9', 't', 'Second']]));
    const sh = s.sheets['Sent enquiries'];
    expect(col(sh, 0)).toEqual(['Reference', 'MX-9']);
    expect(sh.grid[1][2]).toBe('Second');
  });

  it('removes the rows asked for (an unfinished entry that was sent) and keeps the others', () => {
    const s = load();
    const unfinished = (rows, remove = []) => ({ token: 'secret', tab: 'unfinished', headers: SENT, rows, remove });
    s.post(unfinished([['MX-1', 't', 'A'], ['MX-2', 't', 'B'], ['MX-3', 't', 'C']]));
    s.post(unfinished([], ['MX-1', 'MX-3', 'MX-404']));
    const sh = s.sheets['Unfinished entries'];
    expect(col(sh, 0)).toEqual(['Reference', 'MX-2']);
  });

  it('writes everything as plain text first, so a value starting with = + - or @ is never a formula', () => {
    const s = load();
    s.post(sent([['MX-1', 't', '=HYPERLINK("http://evil.example","x")'], ['MX-2', 't', '+971501234567']]));
    const sh = s.sheets['Sent enquiries'];
    expect(sh.formats.length).toBeGreaterThan(0);
    expect(sh.formats.every((f) => f.f === '@')).toBe(true);
    const data = sh.formats.find((f) => f.r === 2 && f.nr === 2);
    expect(data).toBeTruthy();
    expect(sh.grid[1][2]).toBe('=HYPERLINK("http://evil.example","x")');
    expect(sh.grid[2][2]).toBe('+971501234567');
  });

  it('pads short rows, turns nothing into "undefined", and makes room when the sheet is full', () => {
    const s = load();
    s.post(sent([['MX-1']]));
    const sh = s.sheets['Sent enquiries'];
    expect(sh.grid[1]).toEqual(['MX-1', '', '']);
    const many = Array.from({ length: 1200 }, (_, i) => [`MX-${i + 10}`, 't', 'n']);
    expect(s.post(sent(many))).toEqual({ ok: true });
    expect(sh.getLastRow()).toBe(1202);
  });

  it('rewrites the header row when the columns change, keeping the rows', () => {
    const s = load();
    s.post(sent([['MX-1', 't', 'Jo']]));
    s.post({ ...sent([]), headers: ['Reference', 'Received (Dubai time)', 'Name'] });
    const sh = s.sheets['Sent enquiries'];
    expect(sh.grid[0][1]).toBe('Received (Dubai time)');
    expect(col(sh, 0)).toEqual(['Reference', 'MX-1']);
  });

  it('answers a plain page load without showing any data', () => {
    const s = load();
    const r = JSON.parse(s.ctx.doGet().text);
    expect(r).toEqual({ ok: true, message: 'Motrox sheet script is running' });
  });
});
