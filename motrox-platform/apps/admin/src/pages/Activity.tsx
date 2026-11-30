import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { fmtDubai } from '../lib/format';
import { supabase } from '../lib/supabase';
import { useStaffNames } from '../lib/staffNames';

interface AuditRow {
  id: number;
  actor: string | null;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  table_name: string;
  row_id: string | null;
  changed_columns: string[] | null;
  created_at: string;
}

const PAGE = 50;
const COLUMN_LABEL: Record<string, string> = {
  status: 'status',
  internal_note: 'private note',
  status_changed_at: 'status time',
  status_changed_by: 'status changed by',
  is_active: 'access on or off',
  role: 'role',
  full_name: 'name',
  phone_display: 'phone number',
  whatsapp_display: 'WhatsApp number',
  email: 'email',
  address_line: 'address',
  hours: 'opening hours',
  company_legal_name: 'company name',
  trade_licence: 'trade licence',
};

const cols = (r: AuditRow) =>
  (r.changed_columns ?? []).filter((c) => c !== 'status_changed_at' && c !== 'status_changed_by').map((c) => COLUMN_LABEL[c] ?? c.replace(/_/g, ' ')).join(', ');

function describe(r: AuditRow): { text: string; to?: string } {
  if (r.table_name === 'leads') {
    return { text: `changed the ${cols(r) || 'details'} of enquiry #${r.row_id}`, to: r.row_id ? `/leads/${r.row_id}` : undefined };
  }
  if (r.table_name === 'staff') {
    if (r.action === 'INSERT') return { text: 'gave someone access to the portal' };
    if (r.action === 'DELETE') return { text: 'removed someone from the team' };
    return { text: `changed a team member (${cols(r) || 'details'})`, to: '/team' };
  }
  if (r.table_name === 'access_requests') {
    return r.action === 'INSERT' ? { text: 'sent an access request' } : { text: 'handled an access request', to: '/requests' };
  }
  if (r.table_name === 'site_settings') return { text: `changed the site details (${cols(r) || 'details'})`, to: '/content/site' };
  if (r.table_name === 'content_releases') return { text: 'published or restored a release of the website content', to: '/content' };
  return { text: `${r.action.toLowerCase()} on ${r.table_name}` };
}

function ActivityContent() {
  const names = useStaffNames();
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setRows(null);
    supabase
      .from('audit_logs')
      .select('id, actor, action, table_name, row_id, changed_columns, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range((page - 1) * PAGE, page * PAGE - 1)
      .then(({ data, count, error: loadError }) => {
        if (!live) return;
        if (loadError) return setError('Could not load the activity log.');
        setRows((data ?? []) as AuditRow[]);
        setTotal(count ?? 0);
      });
    return () => {
      live = false;
    };
  }, [page]);

  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Activity</h1>
        <p className="mt-1 text-gunmetal">Who changed what, and when. It records what was changed, never the customer&rsquo;s details. Times are Dubai time.</p>
      </div>
      <FormError message={error} />
      <Card>
        <ul className="divide-y divide-concrete">
          {rows === null && !error ? (
            <li className="px-5 py-8 text-center text-sm text-gunmetal" role="status">Loading…</li>
          ) : rows && rows.length === 0 ? (
            <li className="px-5 py-8 text-center text-sm text-gunmetal">Nothing yet.</li>
          ) : (
            (rows ?? []).map((r) => {
              const d = describe(r);
              const who = r.actor ? names[r.actor] ?? 'Someone who no longer has access' : 'The system';
              return (
                <li key={r.id} className="flex flex-col gap-1 px-5 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                  <span>
                    <strong>{who}</strong> {d.to ? <Link to={d.to} className="underline-offset-2 hover:text-red hover:underline">{d.text}</Link> : d.text}
                  </span>
                  <span className="shrink-0 text-gunmetal">{fmtDubai(r.created_at)}</span>
                </li>
              );
            })
          )}
        </ul>
        <div className="flex items-center justify-between border-t border-concrete px-5 py-3 text-sm text-gunmetal">
          <span>{total} entries</span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
            <span>Page {page} of {pages}</span>
            <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

export function Activity() {
  return <Protected>{() => <ActivityContent />}</Protected>;
}
