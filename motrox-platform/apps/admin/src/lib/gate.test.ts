import { describe, expect, it } from 'vitest';
import { decideGate, GATE_ROUTE, type GateInput } from './gate';
import { canDo } from './permissions';

const active = { is_active: true };
const base: GateInput = {
  hasSession: true,
  needsPassword: false,
  aal: { current: 'aal2', next: 'aal2' },
  staff: active,
};
const g = (over: Partial<GateInput>) => decideGate({ ...base, ...over });

describe('decideGate', () => {
  it('signed-out users go to login', () => {
    expect(g({ hasSession: false })).toBe('login');
  });

  it('an invited user must set a password before anything else', () => {
    expect(g({ needsPassword: true, aal: { current: 'aal1', next: 'aal1' } })).toBe('set-password');
  });

  it('password only, no second factor yet: enroll', () => {
    expect(g({ aal: { current: 'aal1', next: 'aal1' } })).toBe('mfa-enroll');
  });

  it('password only, factor already enrolled: challenge', () => {
    expect(g({ aal: { current: 'aal1', next: 'aal2' } })).toBe('mfa-challenge');
  });

  it('no-2FA staff never reach the app even with a staff row', () => {
    expect(g({ aal: { current: 'aal1', next: 'aal1' }, staff: active })).not.toBe('ok');
  });

  it('a deactivated staff member is blocked', () => {
    expect(g({ staff: { is_active: false } })).toBe('no-access');
  });

  it('a signed-in user who is not staff is blocked', () => {
    expect(g({ staff: null })).toBe('no-access');
  });

  it('active staff with a second factor get in', () => {
    expect(g({})).toBe('ok');
  });

  it('every gate has exactly one route', () => {
    const routes = Object.values(GATE_ROUTE);
    expect(new Set(routes).size).toBe(routes.length);
  });
});

describe('canDo', () => {
  it('signed-out role can do nothing', () => {
    expect(canDo(undefined, 'leads', 'list').can).toBe(false);
  });

  it('staff can read and edit leads but never create or delete', () => {
    expect(canDo('staff', 'leads', 'list').can).toBe(true);
    expect(canDo('staff', 'leads', 'edit').can).toBe(true);
    expect(canDo('staff', 'leads', 'create').can).toBe(false);
    expect(canDo('staff', 'leads', 'delete').can).toBe(false);
  });

  it('only the owner can change staff', () => {
    expect(canDo('staff', 'staff', 'edit').can).toBe(false);
    expect(canDo('owner', 'staff', 'edit').can).toBe(true);
    expect(canDo('staff', 'staff', 'list').can).toBe(true);
  });

  it('the audit log is read only for everyone', () => {
    expect(canDo('owner', 'audit_logs', 'edit').can).toBe(false);
    expect(canDo('owner', 'audit_logs', 'list').can).toBe(true);
  });
});
