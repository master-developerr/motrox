// Google sign-in without leaving the page (Google Identity Services).
// The page shows Google's own button; Google hands back a signed ID token, and Supabase checks it.
// Nothing here is secret: the client ID is public by design (it is also visible in every Google sign-in address).

export const GSI_SCRIPT = 'https://accounts.google.com/gsi/client';

export interface GsiCredentialResponse {
  credential?: string;
}

interface GsiApi {
  initialize(config: {
    client_id: string;
    callback: (r: GsiCredentialResponse) => void;
    nonce: string;
    ux_mode: 'popup';
    use_fedcm_for_button?: boolean;
    auto_select?: false;
    cancel_on_tap_outside?: boolean;
  }): void;
  renderButton(
    parent: HTMLElement,
    options: { type: 'standard'; theme: 'outline' | 'filled_black'; size: 'large'; text: 'continue_with'; shape: 'rectangular'; width: number; logo_alignment: 'left' },
  ): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GsiApi } };
  }
}

let loading: Promise<GsiApi> | null = null;

/** Loads Google's script once. Rejects if it is blocked or offline, so the caller can keep the normal button. */
export function loadGsi(): Promise<GsiApi> {
  if (loading) return loading;
  loading = new Promise<GsiApi>((resolve, reject) => {
    const ready = () => {
      const api = window.google?.accounts?.id;
      if (api) resolve(api);
      else reject(new Error('Google sign-in did not load.'));
    };
    if (window.google?.accounts?.id) return ready();
    const s = document.createElement('script');
    s.src = GSI_SCRIPT;
    s.async = true;
    s.onload = ready;
    s.onerror = () => reject(new Error('Google sign-in did not load.'));
    document.head.appendChild(s);
  }).catch((e: unknown) => {
    loading = null; // allow another try on the next visit to the page
    throw e;
  });
  return loading;
}

/** A random one-time value. Google gets its SHA-256 hash; Supabase gets the original, so a stolen token cannot be replayed. */
export async function makeNonce(): Promise<{ raw: string; hashed: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const raw = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  const hashed = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return { raw, hashed };
}
