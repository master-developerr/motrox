import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { AuthShell, FormError } from '../components/AuthShell';
import { Guard } from '../components/Guard';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { clearLinkError, readLinkError } from '../lib/invite';
import { supabase } from '../lib/supabase';
import { invalidateGate } from '../providers/identity';

function LoginForm() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(readLinkError);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    clearLinkError();
    const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    invalidateGate();
    if (signInError) {
      // Same message for every failure, so the form never reveals which emails exist.
      setError('Email or password is incorrect.');
      setBusy(false);
      return;
    }
    navigate('/', { replace: true });
  }

  return (
    <AuthShell title="Sign in" description="Staff only. You will be asked for a code from your authenticator app.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <FormError message={error} />
        <Button type="submit" className="w-full" disabled={busy || !email || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </AuthShell>
  );
}

export function Login() {
  return <Guard expect="login">{() => <LoginForm />}</Guard>;
}
