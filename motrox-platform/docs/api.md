# API reference

The Motrox API is a small Cloudflare Worker (Hono and Zod). It is the **only** way a website visitor's enquiry enters the database. Staff use the admin app, which talks to Supabase directly under row-level security and never calls this API.

- Today: `https://motrox-api.motrox-api.workers.dev`
- At launch: same address as the website, under `/api/*`
- All answers are JSON with `Cache-Control: no-store` and security headers. Every answer carries an `X-Request-Id` header (quote it when reporting a problem).
- Only the exact origins listed in `ALLOWED_ORIGINS` (`apps/api/wrangler.toml`) may call the write endpoints. Anything else gets `403 origin_not_allowed`. There is no wildcard.
- Request bodies are capped at 16 KB.

## Design rule

**The server accepts everything the website form accepts.** The browser only requires a non-empty name and a phone with at least 7 digits. Over-long text is shortened, an odd-looking email is stored as typed, and unknown values fall back to defaults. A fuzz test (`apps/api/src/fuzz.test.ts`) generates thousands of inputs to prove it.

## `GET /api/v1/health`

Does one real database read.

| Answer | Meaning |
|---|---|
| `200 {"ok":true,"db":"ok","time":"…"}` | API and database are up |
| `503 {"ok":false,"db":"down","time":"…"}` | Database unreachable or slower than 5 seconds |

## `POST /api/v1/leads`: save an enquiry

Called by the website when the form is sent. Content type is `text/plain;charset=UTF-8` with a JSON body (a "simple" request, so no preflight and `keepalive` works while the page hands over to WhatsApp).

| Field | Required | Limit | Notes |
|---|---|---|---|
| `name` | yes | 150 | trimmed; must not be empty |
| `phone` | yes | 40 | at least 7 digits; longer values are shortened without losing the digits |
| `email` | no | 255 | stored as typed |
| `car` | no | 150 | saved as `vehicle` |
| `service` | no | 120 | the label chosen in the dropdown; saved as `service_requested` |
| `message` | no | 4000 | |
| `contact_pref` | no | | `WhatsApp`, `Call` or `Email`; anything else becomes `WhatsApp` |
| `page` | no | 200 | page path; saved as `source_page` |
| `form_variant` | no | | `inline` or `dialog` |
| `attribution` | no | | `landing_page`, `referrer`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`, `gclid`, `gbraid`, `wbraid`, `fbclid` (each up to 255, pages up to 500). A malformed object is ignored |
| `bot-field` | no | | honeypot: must be empty. If filled, the answer looks like success and nothing is stored |
| `idempotency_key` | yes | | a UUID made by the browser per enquiry |
| `turnstile_token` | no | | soft check: a missing or failed token marks the lead `unverified`, never rejects it |
| `fbp`, `fbc` | no | | Meta browser identifiers (`fb.1.<time>.<number>`), sent only while the Meta Pixel runs; used for the server-side Conversions API copy. A malformed value is dropped |
| `ads_denied` | no | | `true` when the visitor pressed "No thanks" or sends Global Privacy Control: the enquiry is not reported to Meta |

The reference shown to the customer (`MX-XXXXXXXX`) is derived from the key: `MX-` plus the first 8 hex characters, upper case. The server never trusts a reference sent by the browser.

| Status | Body | When |
|---|---|---|
| `201` | `{"ok":true,"reference":"MX-6F1C2F3A","stored":"database"}` | stored |
| `200` | same, plus `"duplicate_request":true` | the same key was sent before (a retry): nothing new stored |
| `400` | `{"ok":false,"code":"invalid_json"}` | body is not JSON |
| `403` | `origin_not_allowed` | origin not on the list |
| `413` | `payload_too_large` | over 16 KB |
| `422` | `validation_failed` with `"fields":[…]` | empty name, fewer than 7 digits, or a key that is not a UUID. The browser prevents the first two |
| `429` | `rate_limited` | more than 10 enquiries a minute from one IP (soft limit) |
| `503` | `db_timeout` or `db_error` | the database failed or took over 5 seconds. The browser keeps the copy and retries on the next page load |

After the enquiry is stored, the server also marks its live-capture entry (below) as sent and records the visitor's IP address. That step is best effort and never changes the answer.

## `POST /api/v1/captures`: save what is being typed

Called by the website while a visitor types, so a phone number or email is kept even if the form is never sent. Same content type and origin rules as above. Fields are the same as the enquiry, but **nothing is required except `idempotency_key`**. The key is the one the enquiry will use if it is sent, so an entry that is sent becomes "sent" instead of appearing twice.

The server records the visitor's IP address (`CF-Connecting-IP`) and country (`CF-IPCountry`). The browser never sends these.

| Status | Body | When |
|---|---|---|
| `201` | `{"ok":true,"stored":"capture"}` | new entry saved |
| `200` | same | existing entry updated (later values replace earlier ones; a field the visitor clears keeps its last value) |
| `202` | `{"ok":true,"stored":"skipped"}` | nothing reachable yet (no phone of 7+ digits and no valid-looking email), or the honeypot was filled. Nothing is kept |
| `403`, `413`, `400` | as above | |
| `422` | `validation_failed` | missing or invalid key |
| `429` | `rate_limited` | over 60 updates a minute from one IP, or one IP started more than 60 new entries in an hour |
| `503` | `db_timeout` or `db_error` | the database failed. The browser does not retry captures |

## Other paths

Anything else returns `404 {"ok":false,"code":"not_found"}`, including `/api/social` (the website's own fallback handles that).

## Logging

Each request writes one line: request id, route, status, outcome and time taken. Never names, phones, emails, IP addresses, messages or keys.

## Where the code is

| What | Where |
|---|---|
| Routes and order of checks | `apps/api/src/app.ts` |
| Database and rate-limit wiring, keep-alive cron | `apps/api/src/index.ts`, `keepalive.ts` |
| Field rules, reference, row mapping | `packages/shared/src/lead.ts` |
| Database functions | `supabase/migrations/` (`create_lead`, `record_capture`) |
