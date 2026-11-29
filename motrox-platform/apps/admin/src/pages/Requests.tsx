import { useCallback, useEffect, useState } from 'react';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Badge, Select } from '../components/ui/select';
import { supabase } from '../lib/supabase';

interface RequestRow {
  id: number;
  email: string;
  full_name: string;
  message: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  created_at: string;
  decided_at: string | null;
  decision_role: string | null;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function RequestsContent() {
  const [rows, setRows] = useState<RequestRow[] | null>(null);
  const [roles, setRoles] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase
      .from('access_requests')
      .select('id, email, full_name, message, status, created_at, decided_at, decision_role')
      .order('created_at', { ascending: false })
      .limit(100);
    if (loadError) setError('Could not load requests. Reload the page.');
    else setRows((data ?? []) as RequestRow[]);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(id: number, action: 'approve' | 'reject') {
    setBusyId(id);
    setError(null);
    const { error: rpcError } =
      action === 'approve'
        ? await supabase.rpc('approve_access_request', { p_id: id, p_role: roles[id] ?? 'staff' })
        : await supabase.rpc('reject_access_request', { p_id: id });
    if (rpcError) setError('That did not work. The request may already have been handled; the list has been refreshed.');
    await load();
    setBusyId(null);
  }

  const pending = rows?.filter((r) => r.status === 'pending') ?? [];
  const decided = rows?.filter((r) => r.status !== 'pending') ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Access requests</h1>
        <p className="mt-1 text-gunmetal">People who signed in and asked to join. Approving gives them access once they set up two-factor.</p>
      </div>
      <FormError message={error} />

      <Card>
        <CardHeader>
          <CardTitle>Waiting for you {pending.length ? `(${pending.length})` : ''}</CardTitle>
        </CardHeader>
        <CardContent>
          {rows === null ? (
            <p className="text-sm text-gunmetal" role="status">Loading…</p>
          ) : pending.length === 0 ? (
            <p className="text-sm text-gunmetal">No one is waiting.</p>
          ) : (
            <ul className="divide-y divide-concrete">
              {pending.map((r) => (
                <li key={r.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="font-medium">{r.full_name}</div>
                    <div className="truncate text-sm text-gunmetal">{r.email} · {when(r.created_at)}</div>
                    {r.message ? <p className="mt-1 text-sm">&ldquo;{r.message}&rdquo;</p> : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Select
                      aria-label={`Role for ${r.full_name}`}
                      value={roles[r.id] ?? 'staff'}
                      onChange={(e) => setRoles((cur) => ({ ...cur, [r.id]: e.target.value }))}
                    >
                      <option value="staff">Staff</option>
                      <option value="owner">Owner</option>
                    </Select>
                    <Button size="sm" disabled={busyId === r.id} onClick={() => decide(r.id, 'approve')}>Approve</Button>
                    <Button size="sm" variant="outline" disabled={busyId === r.id} onClick={() => decide(r.id, 'reject')}>Reject</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {decided.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Earlier</CardTitle>
            <CardDescription>The most recent 100 requests.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-concrete">
              {decided.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <span className="font-medium">{r.full_name}</span>{' '}
                    <span className="truncate text-gunmetal">{r.email}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge className={r.status === 'approved' ? 'bg-green-100 text-green-900' : r.status === 'rejected' ? 'bg-red/10 text-red-deep' : ''}>
                      {r.status}{r.status === 'approved' && r.decision_role ? ` as ${r.decision_role}` : ''}
                    </Badge>
                    <span className="text-gunmetal">{when(r.decided_at ?? r.created_at)}</span>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

export function Requests() {
  return <Protected ownerOnly>{() => <RequestsContent />}</Protected>;
}
