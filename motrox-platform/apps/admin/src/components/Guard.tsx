import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Navigate } from 'react-router';
import { GATE_ROUTE, type Gate } from '../lib/gate';
import { supabase } from '../lib/supabase';
import { resolveGate, type GateState } from '../providers/identity';
import { Button } from './ui/button';

type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; value: GateState };

// Every page sits inside a Guard that names the one gate it belongs to. Anyone whose real
// state is different is sent to the right place, so no page can be opened out of order.
export function Guard({ expect, children }: { expect: Gate; children: (s: GateState) => ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' });

  const load = useCallback((silent: boolean) => {
    if (!silent) setState({ status: 'loading' });
    resolveGate().then(
      (value) => setState({ status: 'ready', value }),
      () => setState({ status: 'error' }),
    );
  }, []);

  useEffect(() => {
    load(false);
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT' || event === 'USER_UPDATED' || event === 'MFA_CHALLENGE_VERIFIED') {
        setTimeout(() => load(true), 0);
      }
    });
    return () => data.subscription.unsubscribe();
  }, [load]);

  if (state.status === 'loading') {
    return (
      <div className="grid min-h-screen place-items-center bg-carbon text-alloy" role="status">
        Loading…
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="grid min-h-screen place-items-center bg-carbon p-6 text-center text-white">
        <div className="space-y-4">
          <p>Could not reach the server. Check your connection and try again.</p>
          <Button onClick={() => load(false)}>Try again</Button>
        </div>
      </div>
    );
  }
  if (state.value.gate !== expect) return <Navigate to={GATE_ROUTE[state.value.gate]} replace />;
  return <>{children(state.value)}</>;
}
