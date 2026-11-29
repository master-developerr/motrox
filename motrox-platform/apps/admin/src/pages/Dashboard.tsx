import { useEffect, useState } from 'react';
import { Protected } from '../components/Protected';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { supabase } from '../lib/supabase';

interface Stats {
  total: number;
  new_count: number;
  contacted_count: number;
  closed_count: number;
  today_count: number;
}

const TILES: { key: keyof Stats; label: string }[] = [
  { key: 'new_count', label: 'New' },
  { key: 'contacted_count', label: 'Contacted' },
  { key: 'closed_count', label: 'Closed' },
  { key: 'today_count', label: 'Today' },
  { key: 'total', label: 'All time' },
];

function DashboardContent({ name }: { name: string }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    supabase
      .from('lead_stats')
      .select('*')
      .single()
      .then(({ data, error }) => (error || !data ? setFailed(true) : setStats(data as Stats)));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Welcome, {name.split(' ')[0]}</h1>
        <p className="mt-1 text-gunmetal">Enquiries from the website will appear here.</p>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {TILES.map((t) => (
          <Card key={t.key}>
            <CardContent className="p-5">
              <div className="font-display text-3xl font-semibold">{stats ? Number(stats[t.key]) : failed ? '–' : '…'}</div>
              <div className="mt-1 text-sm text-gunmetal">{t.label}</div>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Lead list and search</CardTitle>
          <CardDescription>Coming next: find a lead by name, phone or reference, mark it contacted, and see who changed what.</CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}

export function Dashboard() {
  return <Protected>{(identity) => <DashboardContent name={identity.name} />}</Protected>;
}
