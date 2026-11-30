import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Select } from '../components/ui/select';
import { supabase } from '../lib/supabase';
import { cn } from '../lib/utils';
import {
  audienceToCsv, capturesToCsv, EXPORT_KINDS, exportFileNameFor, parseExportKind, type AudienceFormat, type AudienceRow, type CaptureExportRow, type ExportKind,
} from '../lib/exports';
import { dubaiDay, exportRangeProblem, toCsv, type ExportRow } from '../lib/system';

// Export as a CSV file (owners only): sent enquiries, unfinished entries, and an advertising audience list.
// Every export is written to the Activity log by the database (who, the dates and how many, never the details).

const PAGE = 1000; // the API never returns more rows than this in one request
const MAX_PAGES = 50; // 50,000 rows: the most the database will hand out for one export
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const KIND_TEXT: Record<ExportKind, { intro: string; warning: string }> = {
  enquiries: {
    intro: 'A spreadsheet (CSV) of the enquiries received between two dates. It opens in Excel or Google Sheets.',
    warning: 'names, phone numbers, emails and messages',
  },
  unfinished: {
    intro: 'A spreadsheet (CSV) of what people typed into the website forms between two dates, including entries that were never sent. The visitor’s IP address is not included.',
    warning: 'phone numbers, emails, names and messages of people who may never have pressed send',
  },
  audience: {
    intro: 'A list of the people who sent an enquiry between two dates (each person once), formatted for an advertising tool: a Meta (Facebook and Instagram) custom audience, or Google Customer Match.',
    warning: 'names, phone numbers and emails',
  },
};

async function fetchAll<T>(rpc: string, from: string, to: string): Promise<{ rows: T[]; error: string | null }> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await supabase.rpc(rpc, { p_from: from, p_to: to, p_offset: page * PAGE });
    if (error) {
      return { rows, error: /owner_only/.test(error.message) ? 'Only an owner with a two-factor sign-in can export.' : /bad_range/.test(error.message) ? 'Choose a valid range of dates.' : 'The export did not work. Try again.' };
    }
    const chunk = (data ?? []) as T[];
    rows.push(...chunk);
    if (chunk.length < PAGE) break;
  }
  return { rows, error: null };
}

function download(csv: string, name: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function ExportContent() {
  const [params, setParams] = useSearchParams();
  const kind = parseExportKind(params.get('type'));
  const dayParam = (k: string, fallback: string) => (ISO_DAY.test(params.get(k) ?? '') ? (params.get(k) as string) : fallback);
  const [from, setFrom] = useState(dayParam('from', dubaiDay(new Date(), 30)));
  const [to, setTo] = useState(dayParam('to', dubaiDay()));
  const [format, setFormat] = useState<AudienceFormat>('meta');
  const [hashed, setHashed] = useState(true);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const problem = exportRangeProblem(from, to);
  const [one, many] = EXPORT_KINDS[kind].noun;

  function pick(next: ExportKind) {
    const p = new URLSearchParams(params);
    p.set('type', next);
    setParams(p, { replace: true });
    setError(null); setDone(null); setConfirmed(false);
  }

  async function run() {
    setBusy(true); setError(null); setDone(null);
    const { rows, error: e } = await fetchAll<ExportRow | CaptureExportRow | AudienceRow>(EXPORT_KINDS[kind].rpc, from, to);
    if (e) { setBusy(false); return setError(e); }
    const capped = rows.length >= MAX_PAGES * PAGE ? ' That is the most one export holds: choose a shorter range for the rest.' : '';
    if (kind === 'audience') {
      const r = await audienceToCsv(rows as AudienceRow[], format, hashed);
      download(r.csv, exportFileNameFor('audience', from, to, `-${format}${hashed ? '-hashed' : ''}`));
      setBusy(false);
      return setDone(`Downloaded ${r.count} ${r.count === 1 ? one : many}.${r.skipped ? ` ${r.skipped} left out because they have no usable email or phone number.` : ''}${capped}`);
    }
    download(kind === 'unfinished' ? capturesToCsv(rows as CaptureExportRow[]) : toCsv(rows as ExportRow[]), exportFileNameFor(kind, from, to));
    setBusy(false);
    setDone(rows.length === 0 ? `There are no ${many} in that range, so the file only has the column names.` : `Downloaded ${rows.length} ${rows.length === 1 ? one : many}.${capped}`);
  }

  const tab = (k: ExportKind) =>
    cn('rounded-full px-4 py-2 text-sm font-medium transition-colors', kind === k ? 'bg-carbon text-white' : 'bg-white text-gunmetal hover:text-carbon');

  return (
    <div className="space-y-6">
      <div>
        <Link to="/system" className="text-sm font-medium text-red hover:underline">← System</Link>
        <h1 className="mt-1 text-3xl">Export to a spreadsheet</h1>
        <p className="mt-1 max-w-3xl text-gunmetal">{KIND_TEXT[kind].intro}</p>
      </div>
      <nav className="flex flex-wrap gap-2" aria-label="What to export">
        {(Object.keys(EXPORT_KINDS) as ExportKind[]).map((k) => (
          <button key={k} type="button" className={tab(k)} aria-pressed={kind === k} onClick={() => pick(k)}>{EXPORT_KINDS[k].title}</button>
        ))}
      </nav>
      <Card>
        <CardHeader>
          <CardTitle>Choose the dates</CardTitle>
          <CardDescription>Both days are included. Dates are Dubai time.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:max-w-md sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="exp-from">From</Label><Input id="exp-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="exp-to">To</Label><Input id="exp-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
          </div>

          {kind === 'audience' ? (
            <div className="space-y-4">
              <div className="grid gap-4 sm:max-w-xl sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="exp-format">For</Label>
                  <Select id="exp-format" className="h-12 w-full" value={format} onChange={(e) => setFormat(e.target.value as AudienceFormat)}>
                    <option value="meta">Meta custom audience (Facebook, Instagram)</option>
                    <option value="google">Google Ads Customer Match</option>
                  </Select>
                </div>
              </div>
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" className="mt-1 accent-red" checked={hashed} onChange={(e) => setHashed(e.target.checked)} />
                <span><b>Scramble the details (SHA-256)</b> before they are written to the file. The ad tool matches people without ever seeing their phone number or email. Recommended.</span>
              </label>
              <label className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm">
                <input type="checkbox" className="mt-1 accent-red" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span>I confirm these people may be contacted or advertised to (they agreed, or the law allows it). The privacy policy must say their details are used for advertising.</span>
              </label>
            </div>
          ) : null}

          <p className="max-w-3xl rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm">
            The file holds customers&rsquo; <b>{KIND_TEXT[kind].warning}</b>. Keep it safe, do not send it by email or chat, and delete it when you are done. This export is recorded in <Link to="/activity" className="font-medium text-red hover:underline">Activity</Link> (who, the dates and how many, never the details).
          </p>
          {problem ? <p className="text-sm text-red-deep" role="alert">{problem}</p> : null}
          <FormError message={error} />
          {done ? <p className="text-sm font-medium text-emerald-800" role="status">{done}</p> : null}
          <Button disabled={busy || !!problem || (kind === 'audience' && !confirmed)} onClick={run}>{busy ? 'Preparing the file…' : 'Download CSV'}</Button>
        </CardContent>
      </Card>
    </div>
  );
}

export function Export() {
  return <Protected ownerOnly>{() => <ExportContent />}</Protected>;
}
