import type { User } from '@supabase/supabase-js';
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
/** Who is signed in, whether or not they are staff (used by the request access page). */
export interface Person {
  id: string;
  email: string;
  name: string;
}
interface StaffRow {
  full_name: string;
  role: Role;
  is_active: boolean;
}
export interface GateState {
  gate: Gate;
  identity?: Identity;
  person?: Person;
  deactivated?: boolean;
}

const TTL_MS = 30_000;
let cache: { at: number; state: GateState } | null = null;
let inflight: Promise<GateState> | null = null;

export function invalidateGate(): void {
  cache = null;
}

// Deliberately sync: calling Supabase from inside this callback can deadlock the client.
supabase.auth.onAuthStateChange(() => invalidateGate());

function displayName(user: User): string {
  const meta = user.user_metadata as { full_name?: string; name?: string } | undefined;
  return (meta?.full_name || meta?.name || (user.email ?? '').split('@')[0] || 'Unknown').slice(0, 120);
}

// A person can always read their own staff row, at any sign-in level.
async function loadStaff(userId: string): Promise<StaffRow | null> {
  const { data, error } = await supabase
    .from('staff')
    .select('full_name, role, is_active')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data as StaffRow | null;
}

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
  const person: Person = { id: user.id, email: user.email ?? '', name: displayName(user) };

  let staff: StaffRow | null = null;
  if (!needsPassword()) {
    staff = await loadStaff(user.id);
    if (!staff) {
      // An owner may have added this email in advance; if so this turns the invite into access.
      const { data: claimed } = await supabase.rpc('claim_staff_invite');
      if (claimed === true) staff = await loadStaff(user.id);
    }
  }

  const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const aal = { current: aalData?.currentLevel ?? null, next: aalData?.nextLevel ?? null };

  const gate = decideGate({ hasSession: true, needsPassword: needsPassword(), aal, staff });
  if (gate === 'ok' && staff) {
    return { gate, person, identity: { ...person, name: staff.full_name, role: staff.role } };
  }
  return { gate, person, deactivated: staff !== null && !staff.is_active };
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
