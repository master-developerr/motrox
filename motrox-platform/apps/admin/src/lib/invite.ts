// Invite and password-reset emails land on the site with tokens in the URL hash.
// Supabase strips the hash once it has read it, so remember what kind of link it was first.

const NEEDS_PASSWORD = 'mx_needs_password';
const LINK_ERROR = 'mx_link_error';

export function captureLinkIntent(): void {
  const hash = window.location.hash;
  if (!hash) return;
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const type = params.get('type');
  if (params.get('access_token') && (type === 'invite' || type === 'recovery')) {
    sessionStorage.setItem(NEEDS_PASSWORD, '1');
  }
  if (params.get('error')) {
    sessionStorage.setItem(
      LINK_ERROR,
      params.get('error_code') === 'otp_expired'
        ? 'That link has expired. Ask the owner to send a new invitation.'
        : 'That link is not valid. Ask the owner to send a new invitation.',
    );
  }
  // Never strip a hash that carries tokens: Supabase reads it after this runs and clears it itself.
  if (params.get('error') && !params.get('access_token')) {
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }
}

export const needsPassword = (): boolean => sessionStorage.getItem(NEEDS_PASSWORD) === '1';
export const clearNeedsPassword = (): void => sessionStorage.removeItem(NEEDS_PASSWORD);

export const readLinkError = (): string | null => sessionStorage.getItem(LINK_ERROR);
export const clearLinkError = (): void => sessionStorage.removeItem(LINK_ERROR);
