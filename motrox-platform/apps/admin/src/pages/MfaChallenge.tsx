import { useNavigate } from 'react-router';
import { AuthShell } from '../components/AuthShell';
import { CodeForm } from '../components/CodeForm';
import { Guard } from '../components/Guard';
import { signOut } from '../components/AppShell';
import { Button } from '../components/ui/button';
import { supabase } from '../lib/supabase';
import { invalidateGate } from '../providers/identity';

function Challenge() {
  const navigate = useNavigate();

  async function verify(code: string): Promise<string | null> {
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const factor = factors?.totp.find((f) => f.status === 'verified');
    if (!factor) return 'No authenticator is set up for this account. Ask the owner for help.';
    const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId: factor.id });
    if (challengeError || !challenge) return 'Could not check the code. Try again.';
    const { error: verifyError } = await supabase.auth.mfa.verify({
      factorId: factor.id,
      challengeId: challenge.id,
      code,
    });
    if (verifyError) return 'That code is not right. Wait for a fresh one and try again.';
    invalidateGate();
    navigate('/', { replace: true });
    return null;
  }

  return (
    <AuthShell title="Enter your code" description="Open your authenticator app and type the 6-digit code for Motrox Admin.">
      <div className="space-y-4">
        <CodeForm onSubmit={verify} label="Continue" />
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

export function MfaChallenge() {
  return <Guard expect="mfa-challenge">{() => <Challenge />}</Guard>;
}
