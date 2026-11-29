// What each role may do in the UI. The database enforces the same rules (RLS and the owner-only
// functions); this only decides what to show. Leads come from the website only; people are added
// through approved requests or invites, never created directly.

export type Role = 'owner' | 'staff';
export interface Can {
  can: boolean;
  reason?: string;
}

export function canDo(role: Role | undefined, resource: string | undefined, action: string): Can {
  if (!role) return { can: false, reason: 'Not signed in' };
  if (action === 'create' || action === 'delete') return { can: false, reason: 'Not allowed' };
  if ((resource === 'staff' || resource === 'access_requests') && role !== 'owner') {
    if (resource === 'staff' && action !== 'edit') return { can: true };
    return { can: false, reason: 'Only an owner can do this' };
  }
  if (resource === 'audit_logs' && action === 'edit') return { can: false, reason: 'The audit log is read only' };
  return { can: true };
}
