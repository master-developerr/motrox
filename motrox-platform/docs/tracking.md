# Tracking (Phase 10)

How visitor measurement works on the Motrox website. The code is `assets/js/tracking.js`; its settings are in `assets/js/config.js`. The admin never loads any of it.

## The rules it follows

1. **No cookies and no visitor id until the visitor presses Accept.** Clarity, PostHog and the cookie-based tools wait for Accept; a remembered "No thanks" and the browser's Global Privacy Control signal are both treated as no. **Exception (`gtmWaitConsent: false`, the default since Dec 9, 2026): Google Tag Manager starts on every visit, including after "No thanks" and with Global Privacy Control, but with all four Google consent signals `denied`.** Google tags inside it then send only cookieless signals (Google models the missing conversions); Accept switches the signals to `granted`. The banner says so. Set `gtmWaitConsent: true` to go back to "nothing loads before Accept".
2. **No personal data ever leaves.** Every event goes through `mxTrack(event, props)`, which keeps only the allow-listed properties below and drops anything that looks like an email, a phone number or an advertising click id. Names, phones, emails, car details, messages, IP addresses and click ids are never sent to an analytics tool.
3. **Tracking can never break the site.** The form code calls `mxTrack` inside a try block; if tracking is off or broken the form behaves exactly as before.
4. **Off by default.** A tool with an empty id does not load. A tool only runs on the addresses listed in the config.

## Settings (`window.MOTROX_CONFIG.tracking`)

| Setting | Meaning |
| --- | --- |
| `googleConsentDefault` | `'granted'` (default since Dec 9, 2026, owner's choice): the four Google consent signals start **granted**, so Google's tags set cookies and count every visit from the first page, until the visitor presses "No thanks" or sends Global Privacy Control (a remembered "no" also starts them denied). "No thanks" and Global Privacy Control also remove the Google cookies (`_ga*`, `_gid`, `_gat*`, `_gcl_*`). With `'granted'`, **Google Analytics, Google Ads conversions (via Tag Manager) and Tag Manager also stay active after "No thanks" and with Global Privacy Control, but with all four signals denied: no cookies, anonymous signals only (Google models the rest). Meta, Clarity and PostHog still stop.** `'denied'` (or missing) = they start denied until Accept, and Analytics switches off after "No thanks" (see `gtmWaitConsent`). This changes rule 1 above for Google's tags: the banner and the privacy policy must say that Google's tags start at once and may set cookies. |
| `gtmWaitConsent` | `false` (default): Tag Manager starts at once with consent denied and stays on after "No thanks" (see rule 1). `true`: it waits for Accept. |
| `gtmId` | Google Tag Manager container (`GTM-W4QLNB2W`, the client's new container for Google Ads, set Dec 7, 2026; the old site's `GTM-PM725FTC` is retired). It is kept for **Google Ads**. Google Analytics 4 comes from the admin (see "Google Analytics" below), so its tags must not also be in the container. |
| `gaId`, `gaWaitConsent`, `gaHosts`, `gaTestHosts` | Google Analytics 4 measurement id (`G-…`) and its consent switch, written by the website build from the admin (Content, Google Analytics). `gaHosts` are the addresses it runs on; visits to a `gaTestHosts` address are marked as developer traffic. |
| `posthogKey`, `posthogHost` | PostHog project key (`phc_...`, public) and region host (`https://eu.i.posthog.com` or `https://us.i.posthog.com`). |
| `clarityId` | Microsoft Clarity project id (public). |
| `gtmHosts` | Addresses where Google tags run. **Only the real domain**, so test visits never reach the Analytics or Ads numbers. |
| `hosts` | Addresses where PostHog and Clarity run (the real domain). |

All values are public. Putting a key in `config.js` is safe.

## What the visitor sees

A small bar at the bottom of the page, shown once: "Accept" and "No thanks" with equal weight, a link to the privacy policy, remembered for 12 months. It only appears when at least one tool is configured for the current address. The choice can be reopened from any link to `#cookie-settings` (the privacy page and footer can use this once you approve adding the link).

## The events

| Event | When | Properties |
| --- | --- | --- |
| `page_view` | Every page, after Accept | `page_type` |
| `service_view` | A page under `/services/` | `service_slug`, `page_type` |
| `enquiry_form_started` | First typing in an enquiry form (once per form per page) | `form_variant` (`inline` or `dialog`), `page_type` |
| `enquiry_form_validation_error` | The form is sent with a missing or invalid field | `fields` (field names only), `form_variant` |
| `generate_lead` | A valid form is sent and WhatsApp opens | `form_variant`, `service_label`, `contact_pref` |
| `enquiry_saved` / `enquiry_save_failed` | The copy was stored / was not (`slow`, `http_500`, `network`...) | `outcome`, `form_variant` |
| `whatsapp_click` | A WhatsApp button outside the form | `location` |
| `phone_click` | Any `tel:` link | `location` |
| `offer_quiz_step` | A new question shown on the offer page | `step`, `service_label`, `page_type` |
| `offer_whatsapp_send` | "Send on WhatsApp" on the offer page | `service_label`, `page_type` |
| `promotion_clicked` | A link with a `data-promo="id"` attribute | `promotion_id` |

`location` is one of `header`, `footer`, `mobile_bar`, or the id of the section. `page_type` is one of `home`, `service_index`, `service`, `blog_index`, `blog_post`, `offer`, `about`, `contact`, `gallery`, `social`, `legal`, `thank_you`, `not_found`, `other`.

There are currently no promotion links on the site; add `data-promo="spring-offer"` to a link when you run one.

## Meta Pixel and the Conversions API

Set from the admin, **Content, Meta Pixel** (owners only). The owner pastes the base code Meta gives them; **only the Pixel ID is kept**. Press **Save and publish** and the website is rebuilt: the build writes the id (and the consent switch) into `assets/js/config.js` (`metaPixelId`, `metaWaitConsent`), and `assets/js/tracking.js` loads Meta's standard pixel for it. Pasting new code later replaces the pixel on every page, the offer page included, with no developer. With no pixel the site is byte for byte as before.

- **Consent.** The owner chooses (default: do not wait). *Not waiting*: the pixel loads on every visit, except for a visitor who pressed "No thanks" earlier or whose browser sends Global Privacy Control; a "No thanks" pressed later revokes it. The cookie banner says so (its text changes). *Waiting*: it loads only after Accept, like GTM, PostHog and Clarity. The privacy policy must describe whichever is chosen.
- **Addresses.** It runs on `metaHosts` in `config.js` (the real domain and the preview, so it can be tested with Meta's Test events). Automatic button and form events are switched off (`autoConfig` false); only the events below are sent.
- **Events.** `page_view` is Meta's PageView on every page; `service_view` is ViewContent; `generate_lead` is **Lead**; `whatsapp_click` and `phone_click` are **Contact**; `offer_whatsapp_send` is Contact; `enquiry_form_started`, `offer_quiz_step` and `promotion_clicked` are custom events. Only the same allow-listed properties as the other tools are passed: never a name, phone, email, message or click id.
- **Conversions API and deduplication.** When an enquiry is saved, the Worker also sends Meta a server-side **Lead** (`apps/api/src/meta.ts`). Both copies carry the same **event id, the enquiry reference** ("MX-XXXXXXXX", worked out from the enquiry's key in the browser and on the server), so Meta counts the pair once. The server copy is sent after the visitor's answer, only for a new enquiry (a repeat never sends again), with the email, phone and name scrambled (SHA-256), the visitor's IP address and browser, and Meta's `_fbp` and `_fbc` identifiers (sent by the browser only while the pixel runs). A visitor who said no (`ads_denied`) is not sent. If the database is down the visitor gets an honest "try again" (503) and nothing is sent, because nothing was saved.
- **The access token** is a secret: `npx wrangler secret put META_CAPI_TOKEN` (from `apps/api`), never in the admin, the database or chat. The pixel id and the optional test event code come from the admin's settings. The admin screen shows whether the last server-side send worked (a heartbeat named `meta_capi`) and explains a failure in plain words.
- **Testing.** Set a Test event code in the admin (from Meta's Test events screen), save, send an enquiry from the website: the Lead appears once from the Browser and once from the Server, marked as deduplicated. Clear the code afterwards.

## Google Analytics 4

Set from the admin, **Content, Google Analytics** (owners only), the same way as the Meta Pixel. The owner pastes the Google tag from Analytics (or just the measurement id, `G-…`); **only the id is kept**. **Save and publish** rebuilds the website: the build writes the id and the consent switch into `assets/js/config.js` (`gaId`, `gaWaitConsent`) and `assets/js/tracking.js` loads Google's standard tag for it. Pasting a new tag later replaces it on every page, the offer page included. With no id the site is byte for byte as before. There is no secret and no server part.

- **Consent.** The owner chooses (default: do not wait). *Not waiting*: the tag loads on every visit with **analytics storage granted and advertising storage, ad user data and ad personalization denied**, except for a visitor who pressed "No thanks" earlier or whose browser sends Global Privacy Control; "Accept" grants all four; a later "No thanks" denies all four and switches the tag off (`ga-disable-G-…`). *Waiting*: it loads only after Accept. The banner text names Google Analytics when it starts at once (and the Meta Pixel when that does too). The privacy policy must describe whichever is chosen.
- **Events.** `page_view` is sent by the Google tag itself (the site does not send it a second time). `service_view` is `view_item` (which service). `generate_lead`, `whatsapp_click`, `phone_click`, `offer_whatsapp_send`, `enquiry_form_started`, `offer_quiz_step` and `promotion_clicked` go with the same names and the same allow-listed properties as every other tool: never a name, phone, email, message or click id. In GA4, mark `generate_lead`, `whatsapp_click`, `phone_click` and `offer_whatsapp_send` as **key events** (Admin, Events).
- **No double counting.** Tag Manager stays on the site for Google Ads conversions. Its container must **not** also hold a GA4 Configuration or GA4 Event tag for the same property, or every visit and event is counted twice. The admin screen says so.
- **Testing.** An address listed in `gaTestHosts` (none today) has every visit marked `traffic_type: developer` with debug mode on, so it appears in Analytics, Admin, **DebugView**, and can be excluded from reports with GA4's *Developer traffic* data filter. On the real address nothing is marked.
- **Not built (yet).** Server-side (Measurement Protocol) events and Google Ads enhanced conversions: the enquiry reaches Google Ads through the browser event in Tag Manager only.

## Google Tag Manager setup (done in the container, not in code)

Every event is pushed to `dataLayer` as `{ event: "<name>", ...properties }`. In GTM:

1. **Do not put Google Analytics 4 in the container** any more (no GA4 Configuration tag, no GA4 Event tags): it comes from the admin screen above, and a second copy would double count. If the container already has them, pause or delete them.
2. One **Custom Event trigger** per event above that a Google Ads conversion needs.
3. **Google Ads conversions** (`AW-10884387454`): attach the primary "Lead form" conversion to the `generate_lead` trigger and the primary offer conversion to `offer_whatsapp_send`; "WhatsApp click" and "Call click" are secondary. Remove the old conversions tied to `contactpage.php`.
4. Turn on **Consent Mode** checks in the container's tags (built-in consent settings). The site sets all four signals to `denied` before anything loads and updates them to `granted` on Accept.
5. GA4 audiences (build in GA4, not in code; they work once GA4 is on): viewed a service but did not submit; started the form but did not submit; visited the offer page; submitted in the last 30 days (exclusion).

## PostHog

The site sends events directly to PostHog's capture address (no PostHog script is loaded, so there is no autocapture, no cookie and nothing to mask). Events are anonymous: a random id kept in the browser after Accept and `$process_person_profile: false`. In the PostHog project settings, switch on **Discard client IP data** so PostHog does not keep visitors' IP addresses.

## Microsoft Clarity

Clarity loads only after Accept and is told consent is granted. Every form, input, the form status message and the offer quiz are marked `data-clarity-mask="True"`, so they are hidden from recordings whatever the project masking setting is. Also set **Masking mode: Strict** in the Clarity project settings.

## Going live

1. Add the PostHog key and the Clarity id to `config.js` (a pull request, merged by you).
2. Check on the preview address that the bar appears, Accept loads the tools, and a test recording shows the form hidden.
3. Approve the privacy page changes (the tools, what they collect, how long, how to withdraw), and have your advisor review them (UAE data-protection law and the ad-platform terms).
4. Point the real domain at the site. Google tags start working there automatically because `gtmHosts` lists it.

## Tests

`scripts/tracking.test.mjs` and `scripts/tracking-site.test.mjs` run the real files in a simulated browser: nothing loads before Accept, "No thanks" and Global Privacy Control load nothing, personal data is dropped, every event fires with the right properties, and the enquiry form works unchanged with tracking on, off or broken.
