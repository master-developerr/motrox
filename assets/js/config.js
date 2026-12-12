/* Public settings for the website. Nothing in this file is secret: no keys that can read or change data. */
window.MOTROX_CONFIG = {
  /* Where a copy of each enquiry is sent. At launch this becomes '/api/v1' (same address as the site). */
  apiBase: 'https://motrox-api.motrox-api.workers.dev/api/v1',
  /* Cloudflare Turnstile site key (public). Sending never depends on it: a missing or failed check only marks the enquiry "unverified". */
  turnstileSiteKey: '0x4AAAAAAGZzaFKRM_SWLwbv',
  /* Save what a visitor has typed (phone or email, plus the rest) as they type, even if they never press send.
     Set to false to switch it off. The privacy policy must say this is done (see FINAL BUILD PLAN, Phase 9b). */
  liveCapture: true,
  /* Which Google reviews widget the home page shows: 'sociablekit' or 'trustindex'. Switched from the admin (Reviews, one click): the website build writes this line. */
  reviewsWidget: 'sociablekit',
  /* While the built copy above still says 'sociablekit', the home page asks this public address which widget to show, so switching TO Trustindex in the admin is instant (no publishing).
     Both values are public by design (the key can only run this one read-only question). If the question gets no answer, Trustindex is shown (it is free and counts no views). */
  reviewsWidgetUrl: 'https://gfiwhndaaepcvmpvvwcr.supabase.co/rest/v1/rpc/public_reviews_widget',
  reviewsWidgetKey: 'sb_publishable_w4RCroQGDkJ0kbMZmmtvKw__dDj4DsD',
  /* Visitor measurement (assets/js/tracking.js). Everything here is public. A tool with an empty id is simply off.
     Nothing loads until the visitor presses Accept on the cookie choice. */
  tracking: {
    gtmId: 'GTM-W4QLNB2W',        /* Google Tag Manager: holds the Google Ads tags (changed Dec 7, 2026 from the old site's GTM-PM725FTC to the client's new container) */
    googleConsentDefault: 'granted', /* 'granted': Google's tags start with all four consent signals granted (cookies from the first visit) until "No thanks" or Global Privacy Control; 'denied': they start denied until Accept (cookieless signals only) */
    gtmWaitConsent: false,       /* true: Tag Manager waits for Accept; false: it starts at once with Google consent denied (no cookies) and stays on after "No thanks" */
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
    /* PostHog and Clarity run on these addresses only. */
    hosts: ['www.motroxauto.ae', 'motroxauto.ae'],
    /* The Meta Pixel runs on these addresses only. (To test it, use Meta's Test Events screen with a test event code.) */
    metaHosts: ['www.motroxauto.ae', 'motroxauto.ae'],
    /* Google Analytics (from the admin) runs on these addresses. An address listed in gaTestHosts (none today) is marked as developer traffic, so it can be left out of reports. */
    gaHosts: ['www.motroxauto.ae', 'motroxauto.ae'],
    gaTestHosts: []
  }
};
