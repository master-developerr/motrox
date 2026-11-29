// What each role may do in the UI. The database enforces the same rules (RLS); this only
// decides what to show. Staff are added by invitation, leads come from the website only.

export type Role = 'owner' | 'staff';
export interface Can {
  can: boolean;
  reason?: string;
}

export function canDo(role: Role | undefined, resource: string | undefined, action: string): Can {
  if (!role) return { can: false, reason: 'Not signed in' };
  if (action === 'create' || action === 'delete') return { can: false, reason: 'Not allowed' };
  if (resource === 'staff' && action === 'edit') {
    return role === 'owner' ? { can: true } : { can: false, reason: 'Only the owner can change staff' };
  }
  if (resource === 'audit_logs' && action === 'edit') return { can: false, reason: 'The audit log is read only' };
  return { can: true };
}
