// Pure access decision for the admin app. No network, no browser APIs, so it is unit-tested.
// Order matters: sign in, set a password (invite), staff membership, then the second factor.
// Not staff comes before 2FA so a stranger can ask for access without setting up an authenticator.
// The database still refuses all data until the session has passed the second factor.

export type Gate = 'login' | 'set-password' | 'mfa-enroll' | 'mfa-challenge' | 'no-access' | 'ok';
export type Aal = string | null;

export interface GateInput {
  hasSession: boolean;
  needsPassword: boolean;
  aal: { current: Aal; next: Aal };
  staff: { is_active: boolean } | null;
}

export function decideGate(i: GateInput): Gate {
  if (!i.hasSession) return 'login';
  if (i.needsPassword) return 'set-password';
  if (!i.staff || !i.staff.is_active) return 'no-access';
  if (i.aal.current !== 'aal2') return i.aal.next === 'aal2' ? 'mfa-challenge' : 'mfa-enroll';
  return 'ok';
}

export const GATE_ROUTE: Record<Gate, string> = {
  login: '/login',
  'set-password': '/set-password',
  'mfa-enroll': '/mfa/enroll',
  'mfa-challenge': '/mfa',
  'no-access': '/no-access',
  ok: '/',
};
