import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { LogOut } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { clearNeedsPassword } from '../lib/invite';
import { invalidateGate, type Identity } from '../providers/identity';
import { Button } from './ui/button';

export function signOut(): Promise<unknown> {
  clearNeedsPassword();
  return supabase.auth.signOut().finally(invalidateGate);
}

export function AppShell({ identity, children }: { identity: Identity; children: ReactNode }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  return (
    <div className="min-h-screen bg-paper">
      <header className="bg-carbon text-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <div className="flex items-center gap-3">
            <img src="/logo-reversed.webp" alt="Motrox" className="h-7 w-auto" />
            <span className="font-display text-xs font-semibold uppercase tracking-[.3em] text-alloy">Admin</span>
          </div>
          <div className="flex items-center gap-4">
            <div className="hidden text-right text-sm sm:block">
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
              <LogOut className="h-4 w-4" aria-hidden /> Sign out
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
    </div>
  );
}
