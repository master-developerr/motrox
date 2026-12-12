import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { AuthShell, FormError } from '../components/AuthShell';
import { Guard } from '../components/Guard';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { loadGsi, makeNonce } from '../lib/googleSignIn';
import { clearLinkError, readLinkError } from '../lib/invite';
import { supabase } from '../lib/supabase';
import { invalidateGate } from '../providers/identity';

// The Google button only appears once Google is switched on in the Supabase project.
function useGoogleEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const url = import.meta.env.VITE_SUPABASE_URL;
    const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) return;
    fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } })
      .then((r) => r.json())
      .then((s: { external?: { google?: boolean } }) => setEnabled(s.external?.google === true))
      .catch(() => setEnabled(false));
  }, []);
  return enabled;
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z" />
      <path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

// Google's own button, shown on this page (no trip through the Supabase address). If Google's script is blocked or fails,
// onUnavailable() is called and the page falls back to the standard redirect button below.
function GoogleIdButton({
  clientId,
  disabled,
  onToken,
  onUnavailable,
}: {
  clientId: string;
  disabled: boolean;
  onToken: (token: string, nonce: string) => void;
  onUnavailable: () => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const handlers = useRef({ onToken, onUnavailable });
  handlers.current = { onToken, onUnavailable };
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [api, nonce] = await Promise.all([loadGsi(), makeNonce()]);
        if (cancelled || !holder.current) return;
        api.initialize({
          client_id: clientId,
          nonce: nonce.hashed,
          ux_mode: 'popup',
          auto_select: false,
          callback: (r) => {
            if (r.credential) handlers.current.onToken(r.credential, nonce.raw);
          },
        });
        const width = Math.min(400, Math.max(200, Math.round(holder.current.getBoundingClientRect().width) || 320));
        api.renderButton(holder.current, { type: 'standard', theme: 'outline', size: 'large', text: 'continue_with', shape: 'rectangular', width, logo_alignment: 'left' });
      } catch {
        if (!cancelled) handlers.current.onUnavailable();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clientId]);
  return <div ref={holder} className={disabled ? 'pointer-events-none flex min-h-[44px] justify-center opacity-60' : 'flex min-h-[44px] justify-center'} aria-label="Continue with Google" />;
}

function LoginForm() {
  const navigate = useNavigate();
  const googleEnabled = useGoogleEnabled();
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || '';
  const [gsiFailed, setGsiFailed] = useState(false);
  const useOwnButton = googleEnabled && googleClientId !== '' && !gsiFailed;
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

  async function googleToken(token: string, nonce: string) {
    setBusy(true);
    setError(null);
    clearLinkError();
    const { error: idError } = await supabase.auth.signInWithIdToken({ provider: 'google', token, nonce });
    invalidateGate();
    if (idError) {
      setError('Google sign-in did not work. Try again, or use the standard Google sign-in below.');
      setGsiFailed(true); // show the standard redirect button as a second way in
      setBusy(false);
      return;
    }
    navigate('/', { replace: true });
  }

  async function google() {
    setBusy(true);
    setError(null);
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    });
    if (oauthError) {
      setError('Could not start Google sign-in. Try again in a moment.');
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Sign in" description="Staff only. You will be asked for a code from your authenticator app.">
      <div className="space-y-5">
        {googleEnabled ? (
          <>
            {useOwnButton ? (
              <GoogleIdButton clientId={googleClientId} disabled={busy} onToken={googleToken} onUnavailable={() => setGsiFailed(true)} />
            ) : (
              <Button type="button" variant="outline" className="w-full gap-3" onClick={google} disabled={busy}>
                <GoogleMark /> Continue with Google
              </Button>
            )}
            <div className="flex items-center gap-3 text-xs uppercase tracking-widest text-alloy">
              <span className="h-px flex-1 bg-concrete" /> or <span className="h-px flex-1 bg-concrete" />
            </div>
          </>
        ) : null}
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
            {busy ? 'Please wait…' : 'Sign in'}
          </Button>
        </form>
      </div>
    </AuthShell>
  );
}

export function Login() {
  return <Guard expect="login">{() => <LoginForm />}</Guard>;
}
