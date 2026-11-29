/* Public settings for the website. Nothing in this file is secret: no keys that can read or change data. */
window.MOTROX_CONFIG = {
  /* Where a copy of each enquiry is sent. At launch this becomes '/api/v1' (same address as the site). */
  apiBase: 'https://motrox-api.motrox-api.workers.dev/api/v1',
  /* Cloudflare Turnstile site key (public). Leave empty until the widget is created; sending never depends on it. */
  turnstileSiteKey: '',
  /* Save what a visitor has typed (phone or email, plus the rest) as they type, even if they never press send.
     Set to false to switch it off. The privacy policy must say this is done (see FINAL BUILD PLAN, Phase 9b). */
  liveCapture: true
};
