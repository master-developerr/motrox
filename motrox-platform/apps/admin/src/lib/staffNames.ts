import { useEffect, useState } from 'react';
import { supabase } from './supabase';

// user id -> display name, for "changed by" labels. Loaded once per page load.
let pending: Promise<Record<string, string>> | null = null;

function load(): Promise<Record<string, string>> {
  pending ??= Promise.resolve(supabase.from('staff').select('user_id, full_name')).then(({ data }) =>
    Object.fromEntries((data ?? []).map((s: { user_id: string; full_name: string }) => [s.user_id, s.full_name])),
  );
  return pending;
}

export function useStaffNames(): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    void load().then((n) => live && setNames(n));
    return () => {
      live = false;
    };
  }, []);
  return names;
}
