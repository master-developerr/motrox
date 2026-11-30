import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { Protected } from '../components/Protected';
import { StatusBadge } from '../components/StatusBadge';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { fmtDubai, type LeadStatus } from '../lib/format';
import { supabase } from '../lib/supabase';
import { useLiveRefresh } from '../lib/useLiveRefresh';

interface Stats {
  total: number;
  new_count: number;
  contacted_count: number;
  closed_count: number;
  today_count: number;
}
interface Latest {
  id: number;
  client_reference: string;
  name: string;
  service_requested: string | null;
  vehicle: string | null;
  status: LeadStatus;
  created_at: string;
}

const TILES: { key: keyof Stats; label: string; to: string }[] = [
  { key: 'new_count', label: 'New', to: '/leads?status=new' },
  { key: 'contacted_count', label: 'Contacted', to: '/leads?status=contacted' },
  { key: 'closed_count', label: 'Closed', to: '/leads?status=closed' },
  { key: 'today_count', label: 'Today', to: '/leads' },
  { key: 'total', label: 'All time', to: '/leads' },
];

// not a lead: people who typed a phone or email in the last 24 hours and have not sent the form
const UNFINISHED_TILE = { label: 'Unfinished (24 h)', to: '/unfinished' };

function DashboardContent({ name }: { name: string }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [latest, setLatest] = useState<Latest[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [unfinished, setUnfinished] = useState<number | null>(null);

  const load = useCallback(() => {
    supabase
      .from('lead_stats')
      .select('total, new_count, contacted_count, closed_count, today_count')
      .single()
      .then(({ data, error }) => (error || !data ? setFailed(true) : setStats(data as Stats)));
    supabase
      .from('lead_captures')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'unfinished')
      .gte('last_seen_at', new Date(Date.now() - 864e5).toISOString())
      .then(({ count }) => setUnfinished(count ?? 0));
    supabase
      .from('leads')
      .select('id, client_reference, name, service_requested, vehicle, status, created_at')
      .order('created_at', { ascending: false })
      .limit(20)
      .then(({ data, error }) => (error ? setFailed(true) : setLatest((data ?? []) as Latest[])));
  }, []);
  // numbers and the latest list follow the database: nothing is asked until something changes
  useLiveRefresh(['leads', 'lead_captures'], load);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Welcome, {name.split(' ')[0]}</h1>
        <p className="mt-1 text-gunmetal">Enquiries from the website, newest first.</p>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {TILES.map((t) => (
          <Link key={t.key} to={t.to} className="rounded-2xl focus-visible:outline-red">
            <Card className="transition-colors hover:border-red">
              <CardContent className="p-5">
                <div className="font-display text-3xl font-semibold">{stats ? Number(stats[t.key]) : failed ? '–' : '…'}</div>
                <div className="mt-1 text-sm text-gunmetal">{t.label}</div>
              </CardContent>
            </Card>
          </Link>
        ))}
        <Link to={UNFINISHED_TILE.to} className="rounded-2xl focus-visible:outline-red">
          <Card className="transition-colors hover:border-red">
            <CardContent className="p-5">
              <div className="font-display text-3xl font-semibold">{unfinished ?? '…'}</div>
              <div className="mt-1 text-sm text-gunmetal">{UNFINISHED_TILE.label}</div>
            </CardContent>
          </Card>
        </Link>
      </div>
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Latest enquiries</CardTitle>
          <Link to="/leads" className="text-sm font-medium text-red hover:underline">See all</Link>
        </CardHeader>
        <CardContent>
          {latest === null && !failed ? (
            <p className="text-sm text-gunmetal" role="status">Loading…</p>
          ) : !latest || latest.length === 0 ? (
            <p className="text-sm text-gunmetal">No enquiries yet. They appear here as soon as someone sends the form on the website.</p>
          ) : (
            <ul className="divide-y divide-concrete">
              {latest.map((l) => (
                <li key={l.id}>
                  <Link to={`/leads/${l.id}`} className="flex flex-col gap-1 py-3 hover:text-red sm:flex-row sm:items-center sm:justify-between">
                    <span className="min-w-0">
                      <span className="font-medium">{l.name}</span>
                      <span className="ml-2 text-sm text-gunmetal">{[l.service_requested, l.vehicle].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-3 text-sm text-gunmetal">
                      {fmtDubai(l.created_at)} <StatusBadge status={l.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function Dashboard() {
  return <Protected>{(identity) => <DashboardContent name={identity.name} />}</Protected>;
}
