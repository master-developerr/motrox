import { useState } from 'react';
import { Link } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { supabase } from '../lib/supabase';
import { dubaiDay, exportFileName, exportRangeProblem, toCsv, type ExportRow } from '../lib/system';

// Export enquiries as a CSV file (owners only, Phase 17). Every export is written to the Activity log.

const PAGE = 1000; // the API never returns more rows than this in one request
const MAX_PAGES = 50; // 50,000 rows: the most the database will hand out for one export

function ExportContent() {
  const [from, setFrom] = useState(dubaiDay(new Date(), 30));
  const [to, setTo] = useState(dubaiDay());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const problem = exportRangeProblem(from, to);

  async function run() {
    setBusy(true); setError(null); setDone(null);
    const rows: ExportRow[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const { data, error: e } = await supabase.rpc('export_leads', { p_from: from, p_to: to, p_offset: page * PAGE });
      if (e) {
        setBusy(false);
        return setError(/owner_only/.test(e.message) ? 'Only an owner with a two-factor sign-in can export.' : /bad_range/.test(e.message) ? 'Choose a valid range of dates.' : 'The export did not work. Try again.');
      }
      const chunk = (data ?? []) as ExportRow[];
      rows.push(...chunk);
      if (chunk.length < PAGE) break;
    }
    const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportFileName(from, to);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    setBusy(false);
    setDone(rows.length === 0 ? 'There are no enquiries in that range, so the file only has the column names.' : `Downloaded ${rows.length} ${rows.length === 1 ? 'enquiry' : 'enquiries'}.${rows.length >= MAX_PAGES * PAGE ? ' That is the most one export holds: choose a shorter range for the rest.' : ''}`);
  }

  return (
    <div className="space-y-6">
      <div>
        <Link to="/system" className="text-sm font-medium text-red hover:underline">← System</Link>
        <h1 className="mt-1 text-3xl">Export enquiries</h1>
        <p className="mt-1 max-w-3xl text-gunmetal">A spreadsheet (CSV) of the enquiries received between two dates. It opens in Excel or Google Sheets.</p>
      </div>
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
          <p className="max-w-3xl rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm">
            The file holds customers&rsquo; <b>names, phone numbers, emails and messages</b>. Keep it safe, do not send it by email or chat, and delete it when you are done. This export is recorded in <Link to="/activity" className="font-medium text-red hover:underline">Activity</Link> (who, the dates and how many, never the details).
          </p>
          {problem ? <p className="text-sm text-red-deep" role="alert">{problem}</p> : null}
          <FormError message={error} />
          {done ? <p className="text-sm font-medium text-emerald-800" role="status">{done}</p> : null}
          <Button disabled={busy || !!problem} onClick={run}>{busy ? 'Preparing the file…' : 'Download CSV'}</Button>
        </CardContent>
      </Card>
    </div>
  );
}

export function Export() {
  return <Protected ownerOnly>{() => <ExportContent />}</Protected>;
}
