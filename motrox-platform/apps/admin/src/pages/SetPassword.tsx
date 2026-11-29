import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { AuthShell, FormError } from '../components/AuthShell';
import { Guard } from '../components/Guard';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { clearNeedsPassword } from '../lib/invite';
import { supabase } from '../lib/supabase';
import { invalidateGate } from '../providers/identity';

export const MIN_PASSWORD = 12;

function SetPasswordForm() {
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    setError(null);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      setError(updateError.message || 'Could not set the password. Try a longer or less common one.');
      setBusy(false);
      return;
    }
    clearNeedsPassword();
    invalidateGate();
    navigate('/', { replace: true });
  }

  return (
    <AuthShell title="Choose your password" description={`At least ${MIN_PASSWORD} characters. A password manager is the easiest way.`}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="new-password">New password</Label>
          <Input id="new-password" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirm-password">Repeat password</Label>
          <Input id="confirm-password" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        <FormError message={error} />
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? 'Saving…' : 'Save password'}
        </Button>
      </form>
    </AuthShell>
  );
}

export function SetPassword() {
  return <Guard expect="set-password">{() => <SetPasswordForm />}</Guard>;
}
