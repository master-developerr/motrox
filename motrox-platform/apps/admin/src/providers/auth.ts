import type { AccessControlProvider, AuthProvider } from '@refinedev/core';
import { supabase } from '../lib/supabase';
import { GATE_ROUTE } from '../lib/gate';
import { clearNeedsPassword } from '../lib/invite';
import { canDo } from '../lib/permissions';
import { invalidateGate, resolveGate } from './identity';

export const authProvider: AuthProvider = {
  login: async ({ email, password }: { email: string; password: string }) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    invalidateGate();
    // One message for every failure, so the form never reveals which emails exist.
    if (error) return { success: false, error: { name: 'LoginError', message: 'Email or password is incorrect.' } };
    return { success: true, redirectTo: '/' };
  },

  logout: async () => {
    await supabase.auth.signOut();
    clearNeedsPassword();
    invalidateGate();
    return { success: true, redirectTo: '/login' };
  },

  check: async () => {
    const { gate } = await resolveGate();
    if (gate === 'ok') return { authenticated: true };
    return { authenticated: false, redirectTo: GATE_ROUTE[gate] };
  },

  onError: async (error) => {
    const status = (error as { status?: number; statusCode?: number } | undefined)?.status;
    if (status === 401) return { logout: true, redirectTo: '/login', error };
    return {};
  },

  getIdentity: async () => (await resolveGate()).identity ?? null,
  getPermissions: async () => (await resolveGate()).identity?.role ?? null,
};

export const accessControlProvider: AccessControlProvider = {
  can: async ({ resource, action }) => canDo((await resolveGate()).identity?.role, resource, action),
};
