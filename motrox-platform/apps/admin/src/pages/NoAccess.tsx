import { useNavigate } from 'react-router';
import { AuthShell } from '../components/AuthShell';
import { Guard } from '../components/Guard';
import { signOut } from '../components/AppShell';
import { Button } from '../components/ui/button';

function Blocked() {
  const navigate = useNavigate();
  return (
    <AuthShell title="No access" description="This account is not active staff at Motrox, or it has been turned off.">
      <div className="space-y-4">
        <p className="text-sm text-gunmetal">If you think this is a mistake, ask the owner to check your account.</p>
        <Button
          variant="outline"
          className="w-full"
          onClick={async () => {
            await signOut();
            navigate('/login', { replace: true });
          }}
        >
          Sign out
        </Button>
      </div>
    </AuthShell>
  );
}

export function NoAccess() {
  return <Guard expect="no-access">{() => <Blocked />}</Guard>;
}
