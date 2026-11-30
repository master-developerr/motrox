import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { AuthShell, FormError } from '../components/AuthShell';
import { Guard } from '../components/Guard';
import { signOut } from '../components/AppShell';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { supabase } from '../lib/supabase';
import { invalidateGate, type GateState } from '../providers/identity';

interface RequestRow {
  id: number;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  created_at: string;
  decided_at: string | null;
}

const WAIT_DAYS = 7;
const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', year: 'numeric' });
const addDays = (iso: string, days: number) => new Date(new Date(iso).getTime() + days * 86_400_000).toISOString();

function Blocked({ state }: { state: GateState }) {
  const navigate = useNavigate();
  const person = state.person!;
  const [request, setRequest] = useState<RequestRow | null | undefined>(undefined);
  const [name, setName] = useState(person.name);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('access_requests')
      .select('id, status, created_at, decided_at')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    setRequest((data as RequestRow | null) ?? null);
  }, []);

  useEffect(() => {
    if (!state.deactivated) void load();
  }, [load, state.deactivated]);

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: insertError } = await supabase
      .from('access_requests')
      .insert({ full_name: name.trim(), message: note.trim() || null });
    if (insertError) {
      setError(
        insertError.code === '23505'
          ? 'You already have a request waiting.'
          : insertError.code === '42501'
            ? `A recent request was declined. You can ask again ${WAIT_DAYS} days after it.`
            : insertError.code === '54000'
              ? 'You have sent several requests today. Try again tomorrow.'
              : 'Could not send your request. Try again in a moment.',
      );
    } else {
      await load();
    }
    setBusy(false);
  }

  async function withdraw() {
    if (!request) return;
    setBusy(true);
    await supabase.from('access_requests').update({ status: 'withdrawn' }).eq('id', request.id);
    await load();
    setBusy(false);
  }

  async function checkAgain() {
    invalidateGate();
    navigate('/', { replace: true });
  }

  async function leave() {
    await signOut();
    navigate('/login', { replace: true });
  }

  const rejectedRecently =
    request?.status === 'rejected' && request.decided_at && new Date(addDays(request.decided_at, WAIT_DAYS)) > new Date();

  let body;
  if (state.deactivated) {
    body = (
      <p className="text-sm text-gunmetal">
        This account has been turned off. If you think this is a mistake, ask an owner at Motrox.
      </p>
    );
  } else if (request === undefined) {
    body = <p className="text-sm text-gunmetal" role="status">Loading…</p>;
  } else if (request?.status === 'pending') {
    body = (
      <div className="space-y-4">
        <p className="rounded-xl bg-paper px-4 py-3 text-sm">
          <strong>Request sent on {fmt(request.created_at)}.</strong> An owner will review it. You will get in the next
          time you sign in after it is approved.
        </p>
        <div className="flex gap-3">
          <Button className="flex-1" onClick={checkAgain}>Check again</Button>
          <Button variant="outline" className="flex-1" onClick={withdraw} disabled={busy}>Withdraw</Button>
        </div>
      </div>
    );
  } else if (rejectedRecently && request?.decided_at) {
    body = (
      <p className="rounded-xl bg-paper px-4 py-3 text-sm">
        Your request was declined on {fmt(request.decided_at)}. You can ask again after {fmt(addDays(request.decided_at, WAIT_DAYS))}.
      </p>
    );
  } else {
    body = (
      <form onSubmit={send} className="space-y-4" noValidate>
        <p className="text-sm text-gunmetal">
          Signed in as <strong>{person.email}</strong>. Send a request and an owner will look at it.
        </p>
        <div className="space-y-2">
          <Label htmlFor="req-name">Your name</Label>
          <Input id="req-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="req-note">Note for the owner (optional)</Label>
          <Input id="req-note" value={note} maxLength={500} placeholder="For example: I work at the front desk" onChange={(e) => setNote(e.target.value)} />
        </div>
        <FormError message={error} />
        <Button type="submit" className="w-full" disabled={busy || !name.trim()}>
          {busy ? 'Sending…' : 'Request access'}
        </Button>
      </form>
    );
  }

  return (
    <AuthShell title="You don't have access to this page" description="Admin is for Motrox staff. You can ask an owner to let you in.">
      <div className="space-y-5">
        {body}
        <Button variant="ghost" size="sm" className="w-full" onClick={leave}>
          Sign out
        </Button>
      </div>
    </AuthShell>
  );
}

export function NoAccess() {
  return <Guard expect="no-access">{(s) => <Blocked state={s} />}</Guard>;
}
