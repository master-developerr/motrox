/* Public settings for the website. Nothing in this file is secret: no keys that can read or change data. */
window.MOTROX_CONFIG = {
  /* Where a copy of each enquiry is sent. At launch this becomes '/api/v1' (same address as the site). */
  apiBase: 'https://motrox-api.motrox-api.workers.dev/api/v1',
  /* Cloudflare Turnstile site key (public). Leave empty until the widget is created; sending never depends on it. */
  turnstileSiteKey: ''
};
