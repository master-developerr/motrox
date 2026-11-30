import { useCallback, useEffect, useState } from 'react';
import { FormError } from './AuthShell';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { formatBytes } from '../lib/slots';
import { supabase } from '../lib/supabase';

// System, owners only: the activity log and the saved copies of old releases. Both are kept small so the database stays
// well inside the free plan. They are removed only when deletion is switched on in "Removing old data" above.

interface Info {
  audit_days: number;
  audit_total: number;
  audit_old: number;
  releases_total: number;
  releases_thinned: number;
  releases_to_thin: number;
  snapshot_bytes: number;
  deletion_on: boolean;
}

export function HousekeepingCard() {
  const [info, setInfo] = useState<Info | null>(null);
  const [days, setDays] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('budget_info');
    // before migration 019 is applied the function does not exist: show nothing rather than an error
    if (e || !data) return setInfo(null);
    setInfo(data as Info);
    setDays((data as Info).audit_days);
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!info) return null;
  const valid = Number.isInteger(days) && days >= 1 && days <= 365;

  async function save() {
    setBusy(true); setError(null); setMessage(null);
    const { error: e } = await supabase.rpc('set_audit_days', { p_days: days });
    setBusy(false);
    if (e) return setError(/owner_only/.test(e.message) ? 'Only an owner with a two-factor sign-in can change this.' : 'That did not work. Use a whole number from 1 to 365.');
    setMessage('Saved.');
    await load();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Activity log and old release copies</CardTitle>
        <CardDescription>
          These two grow with every change, so they are kept small to stay inside the free database. Nothing here is removed unless <b>deletion is switched on</b> in “Removing old data” above.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          <h3 className="text-lg">Activity log</h3>
          <p className="text-sm">
            <b>{info.audit_total}</b> {info.audit_total === 1 ? 'entry' : 'entries'} (who changed what, never the content). <b>{info.audit_old}</b> {info.audit_old === 1 ? 'is' : 'are'} older than {info.audit_days} {info.audit_days === 1 ? 'day' : 'days'}
            {info.deletion_on ? ' and will be removed by the next daily run.' : '; they are kept while deletion is off.'}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="audit-days">Keep the activity log for (days)</Label>
              <Input id="audit-days" type="number" inputMode="numeric" min={1} max={365} className="w-32" value={Number.isNaN(days) ? '' : days} onChange={(e) => setDays(e.target.value === '' ? NaN : Number(e.target.value))} />
            </div>
            <Button disabled={busy || !valid || days === info.audit_days} onClick={save}>{busy ? 'Working…' : 'Save'}</Button>
          </div>
          <p className="text-sm text-gunmetal">With a short period, a change older than this can no longer be looked up in Activity. Pick the longest you are comfortable with (1 to 365).</p>
          <FormError message={error} />
          {message ? <p className="text-sm font-medium text-emerald-800" role="status">{message}</p> : null}
        </div>
        <div className="space-y-2">
          <h3 className="text-lg">Release copies</h3>
          <p className="text-sm">
            <b>{info.releases_total}</b> {info.releases_total === 1 ? 'release uses' : 'releases use'} <b>{formatBytes(info.snapshot_bytes)}</b>. Release 1 and the newest 30 are always kept in full. A copy older than 90 days is emptied to save space, and that release can then no longer be restored (its row, date and note stay).
            {' '}<b>{info.releases_thinned}</b> already emptied; <b>{info.releases_to_thin}</b> {info.deletion_on ? 'will be emptied by the next daily run.' : 'would be emptied if deletion were on.'}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
