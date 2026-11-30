# Content management (Phase 13)

Staff change the website's details from the admin. An owner presses **Publish**; the website is rebuilt and goes live. Nothing here changes how visitors browse: the content is baked into plain HTML at build time, and the website never calls the platform while someone is on it.

**Built so far: stages 13.0 (foundation) and 13.1 (site details).** Later stages (promotions banner, media and gallery, offer page, service pages, blog) add their own content tables to the same release.

## What staff can change today (Content, then Site details)

| Field | Where it appears |
| --- | --- |
| Phone number | Every call button and text on every page, the business details Google reads, `llms.txt` |
| WhatsApp number | Every "Chat on WhatsApp" link, the text, and the enquiry form's hand-off (`assets/js/site.js`) |
| Email | Every `mailto:` link, copy button and text |
| Workshop address | Page text and the business details Google reads (not the map link) |
| Opening hours | The placeholder on the Contact and offer pages, the business details Google reads, `llms.txt`. Until switched on, the pages keep today's placeholder |
| Company name and trade licence | The placeholder in the privacy policy and the website terms |

Not changed: the pre-written WhatsApp messages on each page, the map link, prices, page text, images. Those belong to later stages.

## Who can do what

| | Staff | Owner |
| --- | --- | --- |
| Edit the draft (Site details) | yes | yes |
| See releases and build progress | yes | yes |
| Publish, restore, retry a failed build | no | **yes** |

This is enforced in the database (row security and owner-only functions that also demand two-factor), not just on the screen. Every edit and every release is in the Activity log (column names only, never the values).

## How a change reaches the website

```
staff save the draft                  -> site_settings (the draft; nothing public changes)
owner presses Publish                 -> a numbered release (a frozen copy), build state "Waiting to build"
Worker timer (every 2 minutes)        -> claims the newest waiting release, calls the Vercel deploy hook, state "Building"
website build on Vercel               -> reads the release from GET /api/v1/content/release
                                      -> applies it, runs the SEO check
                                      -> reports ready or failed to POST /api/v1/content/build-report
Vercel                                -> publishes the new site; if the build failed, the old site stays live
```

- A release with no edits builds the site **byte for byte as it is in the repository** (a test proves this on every change).
- The HTML files in the repository always hold today's values. The build swaps a value only when the release differs. If a page no longer holds the expected value, the build stops instead of half-updating a number.
- **Restore** makes the draft equal to an earlier release and publishes it as a new release, so history stays in order.
- At most 6 releases (publish or restore) per hour; a few builds an hour is plenty and keeps the free hosting limits safe.

## The SEO check (runs on every build)

The build fails, and the live site is left untouched, if any page has: not exactly one `h1`; a missing or over-long title (70) or description (200); an image without `alt`; a wrong or missing canonical address (pages marked noindex are exempt); invalid structured data; a link to a file that does not exist; or a sitemap address with no page. Three videos are named in the code as known missing (`motrox-hero.webm`, `motrox-hero.mp4`, `offer/motrox-workshop.mp4`): they are linked from pages but not in the repository yet.

## Switching it on (once, in this order)

Nothing below changes the live website until the last step.

1. **Apply migration 012** (`supabase/migrations/20261130000012_content_foundation.sql`) in the Supabase SQL Editor, then run `supabase/tests/content.sql` there once (it rolls back and reports 55 of 55). The admin Content screens work as soon as this is done, but Publish only queues a build.
2. **Deploy the Worker** (`npx wrangler deploy` from `apps/api`) so the two new routes and the build trigger exist.
3. **Make a deploy hook** in the website's Vercel project: Settings, Git, Deploy Hooks, name `content-publish`, branch `main`. Copy its address. From `apps/api` run `npx wrangler secret put VERCEL_DEPLOY_HOOK_URL` and paste it at the prompt (it is a secret: never in chat or Git).
4. **Make a build token**: any random string of 32 or more characters. Set it twice: `npx wrangler secret put CONTENT_BUILD_TOKEN` (Worker), and as an environment variable `CONTENT_BUILD_TOKEN` on the **website** Vercel project. Also add `CONTENT_API_BASE` = `https://motrox-api.motrox-api.workers.dev/api/v1` there (not secret).
5. **Switch the website project to the build** (the one step that changes how the site is served). Website Vercel project, Settings, Build and Deployment: Build Command `node motrox-platform/scripts/build-site.mjs`, Output Directory `_site`, Install Command empty (the build uses only Node built-ins). Redeploy. The first build has no edits, so the site must be identical; check a few pages.
6. **First real test**: change a value in Site details, Publish, and watch the release go Waiting, Building, Built; check the website; restore the previous release.

**Rollback at any time:** in the website's Vercel project clear the Build Command and Output Directory (back to serving the repository as static files) and redeploy, or promote an earlier deployment. The admin and the database are untouched by this.

## Troubleshooting

| What you see | Meaning | Do |
| --- | --- | --- |
| Release stays "Waiting to build" | The Worker timer has not run yet (2 minutes), or the Worker was not deployed | Wait; check the Worker is deployed |
| "Failed: the deploy hook is not set up" | `VERCEL_DEPLOY_HOOK_URL` is missing | Step 3, then **Try the build again** |
| Stays "Building" for over 15 minutes | The build is not reporting back, or the Vercel build is stuck | Check `CONTENT_BUILD_TOKEN` matches on both sides; look at the Vercel build log |
| "Failed: The SEO check stopped the build: ..." | A page would hurt search results; the message names it | Fix the page or the value, then publish again. The live site was not changed |
| "Failed: the pages no longer match the starting content" | Someone edited a page so a phone number, email or address is no longer where the build expects it | A developer fixes the page; see `scripts/site-build/apply.mjs` |
| "Could not read the latest release" in the Vercel log | The API was unreachable at build time. The live site was not changed | Rebuild when the API is back |
