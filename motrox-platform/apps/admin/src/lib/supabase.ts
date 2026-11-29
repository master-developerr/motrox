import { createClient } from '@supabase/supabase-js';

// Only the project URL and the publishable key ever reach the browser. Both are public by design;
// what the key can do is decided by the database rules (RLS). The secret key must never be used here.
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const configError: string | null =
  url && key ? null : 'This app is missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY.';

export const supabase = createClient(url ?? 'https://config-missing.invalid', key ?? 'config-missing', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
