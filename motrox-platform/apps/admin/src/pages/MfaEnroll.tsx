import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { AuthShell, FormError } from '../components/AuthShell';
import { CodeForm } from '../components/CodeForm';
import { Guard } from '../components/Guard';
import { signOut } from '../components/AppShell';
import { Button } from '../components/ui/button';
import { supabase } from '../lib/supabase';
import { invalidateGate } from '../providers/identity';

interface Pending {
  factorId: string;
  qr: string;
  secret: string;
}

function Enroll() {
  const navigate = useNavigate();
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Drop any half-finished enrolment from an earlier visit so factors do not pile up.
      const { data: list } = await supabase.auth.mfa.listFactors();
      for (const f of list?.all ?? []) {
        if (f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id });
      }
      if (cancelled) return;
      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        issuer: 'Motrox Admin',
        friendlyName: 'Authenticator app',
      });
      if (cancelled) return;
      if (enrollError || !data) return setError('Could not start two-factor setup. Reload the page to try again.');
      setPending({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function verify(code: string): Promise<string | null> {
    if (!pending) return 'Setup is not ready yet.';
    const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId: pending.factorId });
    if (challengeError || !challenge) return 'Could not check the code. Try again.';
    const { error: verifyError } = await supabase.auth.mfa.verify({
      factorId: pending.factorId,
      challengeId: challenge.id,
      code,
    });
    if (verifyError) return 'That code is not right. Wait for a fresh one and try again.';
    invalidateGate();
    navigate('/', { replace: true });
    return null;
  }

  return (
    <AuthShell
      title="Set up two-factor sign-in"
      description="Staff accounts need a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy)."
    >
      <div className="space-y-5">
        <FormError message={error} />
        {pending ? (
          <>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-gunmetal">
              <li>Open your authenticator app and add an account.</li>
              <li>Scan this QR code, or type the key below.</li>
              <li>Enter the 6-digit code the app shows.</li>
            </ol>
            <div className="flex justify-center rounded-xl border border-concrete bg-white p-3">
              <img src={pending.qr} alt="QR code for your authenticator app" className="h-44 w-44" />
            </div>
            <p className="break-all rounded-xl bg-paper px-4 py-3 text-center font-mono text-sm tracking-wider">{pending.secret}</p>
            <CodeForm onSubmit={verify} label="Turn on two-factor" />
          </>
        ) : error ? null : (
          <p className="text-sm text-gunmetal" role="status">Preparing your code…</p>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="w-full"
          onClick={async () => {
            await signOut();
            navigate('/login', { replace: true });
          }}
        >
          Use a different account
        </Button>
      </div>
    </AuthShell>
  );
}

export function MfaEnroll() {
  return <Guard expect="mfa-enroll">{() => <Enroll />}</Guard>;
}
