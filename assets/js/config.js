/* Public settings for the website. Nothing in this file is secret: no keys that can read or change data. */
window.MOTROX_CONFIG = {
  /* Where a copy of each enquiry is sent. At launch this becomes '/api/v1' (same address as the site). */
  apiBase: 'https://motrox-api.motrox-api.workers.dev/api/v1',
  /* Cloudflare Turnstile site key (public). Sending never depends on it: a missing or failed check only marks the enquiry "unverified". */
  turnstileSiteKey: '0x4AAAAAAGZzaFKRM_SWLwbv',
  /* Save what a visitor has typed (phone or email, plus the rest) as they type, even if they never press send.
     Set to false to switch it off. The privacy policy must say this is done (see FINAL BUILD PLAN, Phase 9b). */
  liveCapture: true,
  /* Visitor measurement (assets/js/tracking.js). Everything here is public. A tool with an empty id is simply off.
     Nothing loads until the visitor presses Accept on the cookie choice. */
  tracking: {
    gtmId: 'GTM-PM725FTC',        /* Google Tag Manager: loads Google Analytics and Google Ads from inside the container */
    posthogKey: 'phc_x4TZd9af5t9obfqPJRppnGXCcEDjH9MSdKhNt6ATBuuV',            /* PostHog project key (starts with phc_) */
    posthogHost: 'https://eu.i.posthog.com', /* use https://us.i.posthog.com if the project is in the US region */
    /* Meta Pixel (Facebook and Instagram ads). Set from the admin (Content, Meta Pixel): the website build writes the next two lines. */
    metaPixelId: '',
    metaWaitConsent: false,       /* true: the Meta Pixel waits for Accept like the other tools; false: only a "No thanks" or Global Privacy Control stops it */
    /* Google Analytics 4 (the measurement id, G-XXXXXXXXXX). Set from the admin (Content, Google Analytics): the website build writes the next two lines. */
    gaId: '',
    gaWaitConsent: false,         /* true: Google Analytics waits for Accept; false: only a "No thanks" or Global Privacy Control stops it */
    clarityId: 'zla8lbx717',                /* Microsoft Clarity project id */
    /* Google tags run only on the real address, so test visits never reach the Analytics or Ads numbers. */
    gtmHosts: ['www.motroxauto.ae', 'motroxauto.ae'],
    /* PostHog and Clarity may also run on the preview address while testing. */
    hosts: ['www.motroxauto.ae', 'motroxauto.ae', 'motrox.vercel.app'],
    /* The Meta Pixel runs on these addresses only (the preview too, so it can be tested with Meta's Test Events screen). */
    metaHosts: ['www.motroxauto.ae', 'motroxauto.ae', 'motrox.vercel.app'],
    /* Google Analytics (from the admin) runs on these addresses. Visits to a "test" address are marked as developer traffic, so they can be left out of reports. */
    gaHosts: ['www.motroxauto.ae', 'motroxauto.ae', 'motrox.vercel.app'],
    gaTestHosts: ['motrox.vercel.app']
  }
};
