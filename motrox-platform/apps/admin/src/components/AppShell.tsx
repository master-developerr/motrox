import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { LogOut } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { clearNeedsPassword } from '../lib/invite';
import { useNewVersion } from '../lib/newVersion';
import { cn } from '../lib/utils';
import { invalidateGate, type Identity } from '../providers/identity';
import { Button } from './ui/button';

export function signOut(): Promise<unknown> {
  clearNeedsPassword();
  return supabase.auth.signOut().finally(invalidateGate);
}

function usePendingRequests(isOwner: boolean): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!isOwner) return;
    supabase
      .from('access_requests')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending')
      .then(({ count: n }) => setCount(n ?? 0));
  }, [isOwner]);
  return count;
}

const link = ({ isActive }: { isActive: boolean }) =>
  cn('rounded-full px-4 py-2 text-sm font-medium transition-colors', isActive ? 'bg-steel text-white' : 'text-alloy hover:text-white');

export function AppShell({ identity, children }: { identity: Identity; children: ReactNode }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [busy, setBusy] = useState(false);
  const isOwner = identity.role === 'owner';
  const pending = usePendingRequests(isOwner);
  const newVersion = useNewVersion();

  return (
    <div className="min-h-screen bg-paper">
      <header className="bg-carbon text-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-3">
              <img src="/logo-reversed.webp" alt="Motrox" className="h-7 w-auto" />
              <span className="hidden font-display text-xs font-semibold uppercase tracking-[.3em] text-alloy sm:inline">Admin</span>
            </div>
            <nav className="flex items-center gap-1 overflow-x-auto" aria-label="Main">
              <NavLink to="/" end className={link}>Dashboard</NavLink>
              <NavLink to="/leads" className={() => link({ isActive: pathname.startsWith('/leads') || pathname.startsWith('/unfinished') || pathname.startsWith('/taps') })}>Enquiries</NavLink>
              {isOwner ? (
                <NavLink to="/requests" className={link}>
                  Requests
                  {pending > 0 ? (
                    <span className="ml-2 rounded-full bg-red px-2 py-0.5 text-xs font-semibold text-white" aria-label={`${pending} waiting`}>
                      {pending}
                    </span>
                  ) : null}
                </NavLink>
              ) : null}
              <NavLink to="/content" className={link}>Content</NavLink>
              <NavLink to="/team" className={link}>Team</NavLink>
              {isOwner ? <NavLink to="/integrations" className={link}>Integrations</NavLink> : null}
              {isOwner ? <NavLink to="/system" className={() => link({ isActive: pathname.startsWith('/system') || pathname.startsWith('/export') })}>System</NavLink> : null}
              <NavLink to="/activity" className={link}>Activity</NavLink>
            </nav>
          </div>
          <div className="flex items-center gap-4">
            <div className="hidden text-right text-sm md:block">
              <div className="font-medium">{identity.name}</div>
              <div className="text-xs capitalize text-alloy">{identity.role}</div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="text-alloy hover:bg-steel hover:text-white"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await signOut();
                navigate('/login', { replace: true });
              }}
            >
              <LogOut className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>
      {newVersion ? (
        <div className="bg-amber-100 text-sm text-carbon" role="status">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2">
            <span>A newer version of the admin is online. This page is still running the old one, so a button may behave the old way.</span>
            <Button size="sm" onClick={() => window.location.reload()}>Reload now</Button>
          </div>
        </div>
      ) : null}
      <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
    </div>
  );
}
