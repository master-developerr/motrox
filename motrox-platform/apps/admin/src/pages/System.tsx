import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { HousekeepingCard } from '../components/HousekeepingCard';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { fmtDubai, timeAgo } from '../lib/format';
import { supabase } from '../lib/supabase';
import {
  dbUsage, FRESHNESS_TEXT, freshness, HEARTBEAT_LABEL, retentionProblems, retentionSummary, RETENTION_LIMITS, shortVersion,
  type Heartbeat, type HeartbeatName, type RetentionValues,
} from '../lib/system';
import { formatBytes } from '../lib/slots';

// System (owners only, Phase 17): is everything running, how full is the database, who signed in, and the rules for
// removing old data.

interface Status {
  db_bytes: number;
  db_limit_bytes: number;
  enquiries: number;
  enquiries_new: number;
  enquiries_unverified: number;
  enquiries_possible_duplicates: number;
  unfinished_entries: number;
  crm_pending: number;
  crm_failed: number;
  heartbeats: Heartbeat[];
  latest_release: { version: number; state: string; at: string } | null;
}
interface SignIn { out_user_id: string; out_full_name: string; out_role: string; out_is_active: boolean; out_last_sign_in: string | null }
interface Settings extends RetentionValues { enabled: boolean; updated_at: string }
interface Run { id: number; ran_at: string; dry_run: boolean; unfinished: number; enquiries: number; crm_events: number; note: string | null }

const COMMIT = (typeof __COMMIT__ === 'string' ? __COMMIT__ : 'local');
const tone = { ok: 'bg-emerald-100 text-emerald-900', late: 'bg-amber-100 text-amber-900', missing: 'bg-concrete text-gunmetal' } as const;
const barTone = { ok: 'bg-emerald-500', watch: 'bg-amber-500', high: 'bg-red' } as const;

function Tile({ label, value, to, hint }: { label: string; value: number | string; to?: string; hint?: string }) {
  const inner = (
    <>
      <span className="block text-sm text-gunmetal">{label}</span>
      <b className="block text-2xl">{value}</b>
      {hint ? <span className="block text-xs text-gunmetal">{hint}</span> : null}
    </>
  );
  return to ? <Link to={to} className="rounded-xl border border-concrete bg-white p-4 hover:bg-paper">{inner}</Link> : <div className="rounded-xl border border-concrete bg-white p-4">{inner}</div>;
}

function RetentionCard({ settings, runs, reload }: { settings: Settings; runs: Run[]; reload: () => void }) {
  const [v, setV] = useState<Record<keyof RetentionValues, number>>({ unfinished_days: settings.unfinished_days, enquiries_months: settings.enquiries_months, crm_days: settings.crm_days });
  const [enabled, setEnabled] = useState(settings.enabled);
  const [understand, setUnderstand] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ out_unfinished: number; out_enquiries: number; out_crm_events: number } | null>(null);

  const problems = retentionProblems(v);
  const turningOn = enabled && !settings.enabled;
  const dirty = enabled !== settings.enabled || (Object.keys(v) as (keyof RetentionValues)[]).some((k) => v[k] !== settings[k]);
  const canSave = dirty && Object.keys(problems).length === 0 && (!turningOn || understand) && !busy;

  async function save() {
    setBusy(true); setError(null); setMessage(null);
    const { error: e } = await supabase.rpc('set_retention', { p_enabled: enabled, p_unfinished_days: v.unfinished_days, p_enquiries_months: v.enquiries_months, p_crm_days: v.crm_days });
    setBusy(false);
    if (e) return setError(/owner_only/.test(e.message) ? 'Only an owner with a two-factor sign-in can change this.' : 'That did not work. Check the numbers and try again.');
    setUnderstand(false);
    setMessage(enabled ? 'Saved. Deletion is ON: the daily job will remove old data.' : 'Saved. Deletion is OFF: the daily job only counts.');
    reload();
  }
  async function check() {
    setBusy(true); setError(null); setPreview(null);
    const { data, error: e } = await supabase.rpc('retention_preview');
    setBusy(false);
    if (e) return setError('Could not check. Try again.');
    const r = (Array.isArray(data) ? data[0] : data) as { out_unfinished: number; out_enquiries: number; out_crm_events: number } | undefined;
    setPreview(r ?? { out_unfinished: 0, out_enquiries: 0, out_crm_events: 0 });
    reload();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Removing old data</CardTitle>
        <CardDescription>
          Customer details are kept only as long as you decide. Every day the system counts what is older than these limits. It removes it <b>only when deletion is switched on</b>, and at most 5,000 of each kind a day. Removal cannot be undone (the backups are weekly).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-3">
          {(Object.keys(RETENTION_LIMITS) as (keyof RetentionValues)[]).map((k) => (
            <div key={k} className="space-y-1">
              <Label htmlFor={`ret-${k}`}>{RETENTION_LIMITS[k].label} ({RETENTION_LIMITS[k].unit})</Label>
              <Input id={`ret-${k}`} type="number" inputMode="numeric" min={RETENTION_LIMITS[k].min} max={RETENTION_LIMITS[k].max} value={Number.isNaN(v[k]) ? '' : v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value === '' ? NaN : Number(e.target.value) })} />
              <p className={problems[k] ? 'text-sm text-red-deep' : 'text-sm text-gunmetal'}>{problems[k] ?? `Removed when older than this. ${RETENTION_LIMITS[k].min} to ${RETENTION_LIMITS[k].max}.`}</p>
            </div>
          ))}
        </div>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 accent-red" checked={enabled} onChange={(e) => { setEnabled(e.target.checked); setUnderstand(false); }} />
          <span><b>Deletion is {enabled ? 'ON' : 'OFF'}.</b> {enabled ? 'The daily job removes data older than the limits above.' : 'The daily job only counts what it would remove.'}</span>
        </label>
        {turningOn ? (
          <label className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm">
            <input type="checkbox" className="mt-1 accent-red" checked={understand} onChange={(e) => setUnderstand(e.target.checked)} />
            <span>I understand that switching this on <b>permanently deletes</b> enquiries, unfinished entries and CRM events older than these limits, starting with the next daily run. {retentionSummary(v as RetentionValues)}</span>
          </label>
        ) : null}
        <FormError message={error} />
        {message ? <p className="text-sm font-medium text-emerald-800" role="status">{message}</p> : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={!canSave} onClick={save}>{busy ? 'Working…' : 'Save'}</Button>
          <Button variant="outline" disabled={busy} onClick={check}>Check what would be removed now</Button>
          {preview ? <span className="text-sm" role="status">Right now: <b>{preview.out_enquiries}</b> enquiries, <b>{preview.out_unfinished}</b> unfinished entries and <b>{preview.out_crm_events}</b> CRM events are older than the limits. Nothing was removed.</span> : null}
        </div>
        <div>
          <h3 className="text-lg">Recent runs</h3>
          {runs.length === 0 ? <p className="mt-1 text-sm text-gunmetal">None yet. The first one is tonight.</p> : (
            <ul className="mt-2 divide-y divide-concrete rounded-xl border border-concrete text-sm">
              {runs.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                  <span><b>{r.dry_run ? 'Counted' : 'Removed'}</b>: {r.enquiries} {r.enquiries === 1 ? 'enquiry' : 'enquiries'}, {r.unfinished} unfinished {r.unfinished === 1 ? 'entry' : 'entries'}, {r.crm_events} CRM {r.crm_events === 1 ? 'event' : 'events'}{r.note && r.dry_run && r.note.startsWith('Deletion') ? <span className="text-gunmetal"> (deletion was off)</span> : null}</span>
                  <span className="text-gunmetal">{fmtDubai(r.ran_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function SystemContent() {
  const [status, setStatus] = useState<Status | null>(null);
  const [signIns, setSignIns] = useState<SignIn[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [s, who, set, r] = await Promise.all([
      supabase.rpc('system_status'),
      supabase.rpc('staff_sign_ins'),
      supabase.from('retention_settings').select('enabled, unfinished_days, enquiries_months, crm_days, updated_at').single(),
      supabase.from('retention_runs').select('id, ran_at, dry_run, unfinished, enquiries, crm_events, note').order('id', { ascending: false }).limit(8),
    ]);
    if (s.error || set.error) return setError('Could not load the system status. Reload the page.');
    setError(null);
    setStatus(s.data as Status);
    setSignIns((who.data ?? []) as SignIn[]);
    setSettings(set.data as Settings);
    setRuns((r.data ?? []) as Run[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const beat = (name: HeartbeatName) => status?.heartbeats.find((h) => h.name === name);
  const usage = status ? dbUsage(status.db_bytes, status.db_limit_bytes) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl">System</h1>
          <p className="mt-1 max-w-3xl text-gunmetal">Is everything running, how full is the database, who has signed in, and how long customer details are kept. Owners only.</p>
        </div>
        <span className="flex gap-2">
          <Link to="/export" className="inline-flex items-center rounded-full border border-concrete bg-white px-4 py-2 text-sm font-medium hover:bg-paper">Export enquiries (CSV)</Link>
          <Button variant="outline" size="sm" onClick={() => void load()}>Refresh</Button>
        </span>
      </div>
      <FormError message={error} />
      {!status || !settings ? (error ? null : <p className="text-gunmetal" role="status">Loading…</p>) : (
        <>
          <section className="space-y-3" aria-label="Background jobs">
            <h2 className="text-2xl">Background jobs</h2>
            <div className="grid gap-4 md:grid-cols-3">
              {(['keepalive', 'backup', 'retention'] as HeartbeatName[]).map((n) => {
                const b = beat(n);
                const f = freshness(n, b?.last_at);
                return (
                  <Card key={n}>
                    <CardContent className="space-y-2 pt-6">
                      <div className="flex items-center justify-between gap-2"><b>{HEARTBEAT_LABEL[n].title}</b><span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${tone[f]}`}>{FRESHNESS_TEXT[f]}</span></div>
                      <p className="text-sm">{b ? <>Last ran <b>{timeAgo(b.last_at)}</b> ({fmtDubai(b.last_at)})</> : 'No record yet.'}</p>
                      <p className="text-xs text-gunmetal">{HEARTBEAT_LABEL[n].schedule}</p>
                      {n === 'keepalive' && b ? <p className="text-xs text-gunmetal">Worker version {shortVersion(b.detail.version)}</p> : null}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
            <p className="text-sm text-gunmetal">If one is late, see the troubleshooting steps in <code>docs/operations.md</code>. The Healthchecks.io monitors also email you when a job is missed.</p>
          </section>

          <section className="space-y-3" aria-label="Database">
            <h2 className="text-2xl">Database</h2>
            <Card>
              <CardContent className="space-y-3 pt-6">
                <div className="flex items-baseline justify-between"><b>{formatBytes(status.db_bytes)}</b><span className="text-sm text-gunmetal">of {formatBytes(status.db_limit_bytes)} on the free plan ({usage?.percent}%)</span></div>
                <div className="h-3 overflow-hidden rounded-full bg-concrete" role="img" aria-label={`Database ${usage?.percent}% full`}><div className={`h-full ${barTone[usage?.level ?? 'ok']}`} style={{ width: `${Math.max(1, usage?.percent ?? 0)}%` }} /></div>
                {usage?.level !== 'ok' ? <p className="text-sm text-amber-900">The database is filling up. Consider the upgrade rule in the handover runbook (Supabase Pro) or a shorter retention period.</p> : null}
              </CardContent>
            </Card>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Tile label="Enquiries" value={status.enquiries} to="/leads" hint={`${status.enquiries_new} still new`} />
              <Tile label="Bot check not passed" value={status.enquiries_unverified} to="/leads" hint="Marked unverified; never blocked" />
              <Tile label="Possible duplicates" value={status.enquiries_possible_duplicates} to="/leads" />
              <Tile label="Unfinished entries" value={status.unfinished_entries} to="/unfinished" />
              <Tile label="CRM deliveries waiting" value={status.crm_pending} to="/integrations" />
              <Tile label="CRM deliveries failed" value={status.crm_failed} to="/integrations" hint={status.crm_failed ? 'Open Integrations to retry' : 'None'} />
              <Tile label="Website content" value={status.latest_release ? `Release ${status.latest_release.version}` : 'None'} to="/content" hint={status.latest_release ? `${status.latest_release.state}, ${fmtDubai(status.latest_release.at, false)}` : undefined} />
              <Tile label="Admin version" value={COMMIT} hint="The code this screen is running" />
            </div>
          </section>

          <section className="space-y-3" aria-label="Sign-ins">
            <h2 className="text-2xl">Who has signed in</h2>
            <Card>
              <ul className="divide-y divide-concrete text-sm">
                {signIns.map((p) => (
                  <li key={p.out_user_id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                    <span><b>{p.out_full_name}</b> <span className="text-gunmetal">· {p.out_role}{p.out_is_active ? '' : ' · access off'}</span></span>
                    <span className="text-gunmetal">{p.out_last_sign_in ? `Last signed in ${fmtDubai(p.out_last_sign_in)}` : 'Never signed in'}</span>
                  </li>
                ))}
              </ul>
              <p className="border-t border-concrete px-5 py-3 text-sm text-gunmetal">Role changes, approvals and removals are in <Link to="/activity" className="font-medium text-red hover:underline">Activity</Link>. Someone who should not be here: deactivate them in Team.</p>
            </Card>
          </section>

          <RetentionCard key={settings.updated_at} settings={settings} runs={runs} reload={() => void load()} />
          <HousekeepingCard />
        </>
      )}
    </div>
  );
}

export function System() {
  return <Protected ownerOnly>{() => <SystemContent />}</Protected>;
}
