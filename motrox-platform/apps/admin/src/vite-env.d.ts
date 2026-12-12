/// <reference types="vite/client" />

/** short id of the code this admin was built from (set in vite.config.ts) */
declare const __COMMIT__: string;

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  /** where the public website is served, so the admin can show its photos (default https://www.motroxauto.ae) */
  readonly VITE_SITE_BASE?: string;
  /** public Google OAuth client ID (ends in .apps.googleusercontent.com). Empty = the standard redirect sign-in only. */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
}
