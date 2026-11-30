import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Badge, Select } from '../components/ui/select';
import { supabase } from '../lib/supabase';
import type { Identity } from '../providers/identity';

interface StaffRow {
  user_id: string;
  full_name: string;
  role: 'owner' | 'staff';
  is_active: boolean;
}
interface InviteRow {
  email: string;
  role: 'owner' | 'staff';
  created_at: string;
}

function TeamContent({ me }: { me: Identity }) {
  const isOwner = me.role === 'owner';
  const [staff, setStaff] = useState<StaffRow[] | null>(null);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('staff');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase
      .from('staff')
      .select('user_id, full_name, role, is_active')
      .order('created_at', { ascending: true })
      .limit(200);
    if (loadError) return setError('Could not load the team. Reload the page.');
    setStaff((data ?? []) as StaffRow[]);
    if (isOwner) {
      const { data: inv } = await supabase.from('staff_invites').select('email, role, created_at').order('created_at', { ascending: false }).limit(200);
      setInvites((inv ?? []) as InviteRow[]);
    }
  }, [isOwner]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(key: string, action: () => PromiseLike<{ error: unknown }>, failure: string) {
    setBusy(key);
    setError(null);
    setNotice(null);
    const { error: actionError } = await action();
    if (actionError) setError(failure);
    await load();
    setBusy(null);
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy('add');
    setError(null);
    setNotice(null);
    const { data, error: addError } = await supabase.rpc('add_staff_by_email', { p_email: email, p_role: role });
    if (addError) {
      setError('Could not add that person. Check the email address.');
    } else {
      setNotice(
        data === 'added'
          ? `${email.trim()} already had an account and now has access. They will be asked to set up two-factor.`
          : `${email.trim()} will get access the first time they sign in with that email.`,
      );
      setEmail('');
    }
    await load();
    setBusy(null);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Team</h1>
        <p className="mt-1 text-gunmetal">
          {isOwner ? 'Add people, change roles and turn access on or off.' : 'Everyone with access to this portal.'}
        </p>
      </div>
      <FormError message={error} />
      {notice ? <p role="status" className="rounded-xl bg-green-50 px-4 py-3 text-sm font-medium text-green-900">{notice}</p> : null}

      {isOwner ? (
        <Card>
          <CardHeader>
            <CardTitle>Add someone by email</CardTitle>
            <CardDescription>They sign in with Google (or email) using this address. No request needed.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={add} className="flex flex-col gap-3 sm:flex-row sm:items-end" noValidate>
              <div className="flex-1 space-y-2">
                <Label htmlFor="add-email">Email</Label>
                <Input id="add-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="add-role">Role</Label>
                <Select id="add-role" className="h-12 w-full" value={role} onChange={(e) => setRole(e.target.value)}>
                  <option value="staff">Staff</option>
                  <option value="owner">Owner</option>
                </Select>
              </div>
              <Button type="submit" disabled={busy === 'add' || !email.trim()}>Add</Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>People with access</CardTitle>
        </CardHeader>
        <CardContent>
          {staff === null ? (
            <p className="text-sm text-gunmetal" role="status">Loading…</p>
          ) : (
            <ul className="divide-y divide-concrete">
              {staff.map((p) => {
                const self = p.user_id === me.id;
                return (
                  <li key={p.user_id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3">
                      <span className="font-medium">{p.full_name}</span>
                      {self ? <Badge>You</Badge> : null}
                      <Badge className={p.role === 'owner' ? 'bg-carbon text-white' : ''}>{p.role}</Badge>
                      {!p.is_active ? <Badge className="bg-red/10 text-red-deep">Turned off</Badge> : null}
                    </div>
                    {isOwner && !self ? (
                      <div className="flex items-center gap-2">
                        <Select
                          aria-label={`Role for ${p.full_name}`}
                          value={p.role}
                          disabled={busy === p.user_id}
                          onChange={(e) =>
                            run(p.user_id, () => supabase.rpc('change_staff_role', { p_user: p.user_id, p_role: e.target.value }), 'Could not change that role.')
                          }
                        >
                          <option value="staff">Staff</option>
                          <option value="owner">Owner</option>
                        </Select>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy === p.user_id}
                          onClick={() =>
                            run(p.user_id, () => supabase.from('staff').update({ is_active: !p.is_active }).eq('user_id', p.user_id), 'Could not change access.')
                          }
                        >
                          {p.is_active ? 'Turn off' : 'Turn on'}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {isOwner && invites.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Waiting to sign in for the first time</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-concrete">
              {invites.map((i) => (
                <li key={i.email} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0 truncate">
                    {i.email} <Badge className="ml-2">{i.role}</Badge>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy === i.email}
                    onClick={() => run(i.email, () => supabase.rpc('cancel_staff_invite', { p_email: i.email }), 'Could not cancel that invite.')}
                  >
                    Cancel
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

export function Team() {
  return <Protected>{(identity) => <TeamContent me={identity} />}</Protected>;
}
