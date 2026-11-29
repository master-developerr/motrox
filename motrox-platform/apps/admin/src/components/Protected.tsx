import type { ReactNode } from 'react';
import { Navigate } from 'react-router';
import type { Identity } from '../providers/identity';
import { AppShell } from './AppShell';
import { Guard } from './Guard';

// A signed-in, active, two-factor staff page inside the app shell. ownerOnly pages send staff home.
export function Protected({ ownerOnly = false, children }: { ownerOnly?: boolean; children: (identity: Identity) => ReactNode }) {
  return (
    <Guard expect="ok">
      {(s) => {
        const identity = s.identity;
        if (!identity) return null;
        if (ownerOnly && identity.role !== 'owner') return <Navigate to="/" replace />;
        return <AppShell identity={identity}>{children(identity)}</AppShell>;
      }}
    </Guard>
  );
}
