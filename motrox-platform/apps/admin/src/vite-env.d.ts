/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  /** where the public website is served, so the admin can show its photos (default https://motrox.vercel.app) */
  readonly VITE_SITE_BASE?: string;
}
