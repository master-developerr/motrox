import { supabase } from '../lib/supabase';
import { decideGate, type Gate } from '../lib/gate';
import { needsPassword } from '../lib/invite';
import type { Role } from '../lib/permissions';

export interface Identity {
  id: string;
  email: string;
  name: string;
  role: Role;
}
interface StaffRow {
  full_name: string;
  role: Role;
  is_active: boolean;
}
export interface GateState {
  gate: Gate;
  identity?: Identity;
}

const TTL_MS = 30_000;
let cache: { at: number; state: GateState } | null = null;
let inflight: Promise<GateState> | null = null;

export function invalidateGate(): void {
  cache = null;
}

// Deliberately sync: calling Supabase from inside this callback can deadlock the client.
supabase.auth.onAuthStateChange(() => invalidateGate());

async function compute(): Promise<GateState> {
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) return { gate: 'login' };

  // getUser asks the server, so a deleted or banned user is caught here, not just by local token checks.
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) {
    await supabase.auth.signOut({ scope: 'local' });
    return { gate: 'login' };
  }
  const user = userData.user;

  const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const aal = { current: aalData?.currentLevel ?? null, next: aalData?.nextLevel ?? null };

  // The database only answers once the session is aal2 and the user is active staff.
  let staff: StaffRow | null = null;
  if (aal.current === 'aal2' && !needsPassword()) {
    const { data, error } = await supabase
      .from('staff')
      .select('full_name, role, is_active')
      .eq('user_id', user.id)
      .maybeSingle();
    if (error) throw error;
    staff = data as StaffRow | null;
  }

  const gate = decideGate({ hasSession: true, needsPassword: needsPassword(), aal, staff });
  if (gate !== 'ok' || !staff) return { gate };
  return { gate, identity: { id: user.id, email: user.email ?? '', name: staff.full_name, role: staff.role } };
}

export function resolveGate(): Promise<GateState> {
  if (cache && Date.now() - cache.at < TTL_MS) return Promise.resolve(cache.state);
  inflight ??= compute()
    .then((state) => {
      cache = { at: Date.now(), state };
      return state;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}
