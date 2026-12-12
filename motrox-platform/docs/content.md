# Content management (Phase 13)

Staff change the website from the admin: every photo (with its description), every piece of text, every page title and search description, the phone, WhatsApp, email, address, opening hours and company details, and they can upload new photos and videos. An owner presses **Publish**; the website is rebuilt and goes live. Nothing here changes how visitors browse: the content is baked into plain HTML at build time, and the website never calls the platform while someone is on it.

**Built so far:** the foundation and site details (stages 13.0 and 13.1), editing every photo, text and title, photo and video uploads, the gallery and the blog. Still to come: promotions banner (needs a design decision first).

## What staff can change (Content in the admin menu)

| Screen | What it does |
| --- | --- |
| **Pages** | All 52 pages. Open one to **click any text or photo on the page itself** and change it (see "Editing on the page" below), or choose "Edit as a list" to see everything in order. Also the page's **title and Google description**, and the **background video** of the home page |
| **Shared sections** | The logo, top bar, menu, footer and enquiry form: the same on every page, so each is listed once and changed once. The page editor leaves these out so a page only lists what is its own |
| **Photo library** | Every photo file on the website (97) and everything you upload. Upload photos and videos, see where each photo is used, **replace a photo everywhere** it appears, remove an upload from the library |
| **Gallery** | Add photos to the gallery page, caption them, change their alt text, reorder them and hide them without deleting. The gallery page is built from this list |
| **Blog** | Write articles with a photo, summary, related services and search title; keep drafts; publish. Published posts appear on the blog page, in the home page's latest three and in the sitemap. Changing a post's address leaves a redirect from the old one |
| **Reviews** | Customer reviews for the home page and the offer page: name, car, what they said, stars, date, where it was written, an optional photo, which pages it shows on, and the Google rating and review count for the offer page. A review shows only when it is visible **and** ticked as a real customer review |
| **Site details** | Phone, WhatsApp number, email, address, opening hours, company name and trade licence: change once, updates every page, the business details Google reads, `llms.txt` and the enquiry form's WhatsApp number |

**Only here, or everywhere:** text and photos that appear on five or more pages (menu items, the footer, the enquiry form, the logo) are listed once under Shared sections and always change everywhere. Content that repeats on a few pages (a photo used in two places) keeps a choice on its card. A change *only here* beats a change everywhere. Text that Site details manages (phone, email, address) is read only in the page editor.

**What cannot be changed** from here: layout, colours and design; the pre-written WhatsApp messages in each button; the map link; adding new sections or pages (blog posts and gallery items have their own screens). Formatting inside a sentence (bold, a link, a coloured word) stays as designed; only the words change. A sentence that has a link or bold part in the middle appears as separate boxes.

## Editing on the page

Content, then Pages, then a page opens the page itself with a panel beside it. Move the pointer over the page: text and photos that can be changed get a dashed red outline. **Click one** and it opens in the panel: type new words and the page changes as you type; for a photo, choose "Replace the photo" (pick one already on the website, or upload a new one), and change its description. Save puts the change in the draft. The switch at the top shows the page at computer, tablet or phone width, so you can see how a change looks on a phone.

- Things that are the same on every page (the menu, footer, enquiry form, logo) say so when clicked: a change there changes every page.
- The page shown is a copy made for the admin (its scripts are removed, so nothing animates or tracks anything). The layout, colours and design are exactly the website's; nothing here can move or add a block.
- The copy loads the website's styles, fonts and photos from the website, so the preview needs the website to be reachable.
- Blog posts show their page too, but their text and photo are changed under Blog.

## Reviews

Content, then Reviews. Each review has the customer's name, an optional car, their words, stars, an optional date, where it was written (Google, WhatsApp, ...) and an optional photo (a small round picture beside the name). Choose whether it shows on the home page, the offer page or both, and use the arrows to put them in order.

- **A review goes on the website only when it is visible and "This is a real review from a real customer, and I may show it" is ticked.** That box is the rule that keeps made-up praise off the site; never tick it for words someone else wrote or changed. Until a page has at least one such review, it keeps its dashed placeholder cards exactly as they are.
- The **Google rating** and **number of reviews** (offer page only) fill the big number and "Google rating from N reviews" at the top of the offer page's reviews. Type the real figures from your Google Business profile. They show only when both are filled in.
- Reviews are written as ordinary page content. **No star-rating markup for Google is ever added** (search engines penalise self-published ratings), so these reviews never show as stars in search results.
- Up to 24 reviews. Everything is a draft until an owner publishes; Restore brings the reviews back to how they were in that release.
- Photos are uploaded like any other photo (resized in the browser, checked by the Worker) and copied into the site at build.

### Home page Google reviews widget (SociableKIT or Trustindex)

The home page shows the Google reviews with an outside widget. At the top of the Reviews screen the card "Home page Google reviews widget" shows which one is on and has one button to switch to the other. Only an **owner signed in with two-factor** can switch.

- **To Trustindex: instant, no publishing.** The button saves the choice. The home page asks one public question when it loads and then loads only Trustindex, so SociableKIT is never loaded and counts no views. Trustindex is free with no view limit.
- **Back to SociableKIT: publishes** (and rebuilds the website, about 3 minutes). A build that says Trustindex loads Trustindex without asking, so going back needs the rebuild. If other unpublished edits exist, the screen asks first, because publishing sends all of them live.
- The choice is stored in `tracking_settings.reviews_widget` (migrations 023 and 024). The build writes it into `assets/js/config.js` (`reviewsWidget`). The public question is the database function `public_reviews_widget()`, called from the page with the public project key (`reviewsWidgetUrl` / `reviewsWidgetKey` in config.js). It returns one word and nothing else.
- If the question gets no answer within 2.5 seconds (or fails), the page shows Trustindex.
- The two embed addresses are on the home page holder (`data-sk-src`, `data-ti-src`). Both widgets load right after the page has loaded. The privacy page names both providers and Supabase.
- The landing page uses fixed review cards and is not affected.

## Who can do what

| | Staff | Owner |
| --- | --- | --- |
| Edit text, photos, titles, site details (drafts) | yes | yes |
| Upload photos and videos, remove them from the library | yes | yes |
| See releases and build progress | yes | yes |
| Publish, restore, retry a failed build | no | **yes** |

Enforced in the database (row security and owner-only functions that also demand two-factor), not just on the screen. Uploads are checked by the Worker with the person's own sign-in. Every change is in the Activity log (what kind of change, never the text itself).

## How a change reaches the website

> **Hosting (Dec 2026).** The website is built by a GitHub Actions workflow and uploaded to Hostinger. When an owner presses Publish, the Worker asks GitHub to run that workflow (it holds a GitHub token that can do nothing else). The steps are in [hostinger.md](hostinger.md).

```
staff save an edit                    -> a draft (nothing public changes)
owner presses Publish                 -> a numbered release (a frozen copy of every edit), state "Waiting to build"
Worker timer (every 2 minutes)        -> claims the newest waiting release, asks GitHub to run the "Deploy website" workflow, state "Building"
the build on GitHub Actions            -> reads the release from GET /api/v1/content/release
                                      -> applies the edits to a copy of the pages (text, photos, titles, details)
                                      -> fetches the uploaded photos and videos the release uses and checks each one's fingerprint
                                      -> runs the SEO check
                                      -> reports ready or failed to POST /api/v1/content/build-report
the upload to Hostinger                -> puts the new site live; if the build failed, the old site stays live
```

- A release with no edits builds the site **byte for byte as it is in the repository** (a test proves this on every change). The 52 page files are never changed by the CMS: pieces are found by what they say today, not by markers.
- If a developer later edits a page so that an edit no longer matches a place on it, the build still succeeds and the release shows "Built, but N edits no longer match a place on the pages". Nothing is silently lost.
- **Restore** puts an earlier release's edits and details back as the draft and publishes it as a new release, so history stays in order.
- Plain text only (no `<` or `>`); structured data (FAQ and service markup) is kept in step with edited text; a new page title also updates the social-sharing titles that matched it.
- At most 6 releases (publish or restore) per hour.

## Uploading photos and videos

- **Photos:** JPEG, PNG or WebP up to 20 MB. The browser resizes them into the sizes the website uses (800 px and up to 1600 px wide, WebP) and removes camera location data; the Worker re-checks every file from its own bytes.
- **Videos:** MP4 (H.264) up to 40 MB. A still picture is taken from the video to show before it plays.
- Files live in a **private** R2 bucket (`motrox-media`); the Worker serves them. When a release is built the files it uses are copied into the website (`assets/cms/<id>/`), so the live site never depends on the bucket while serving. A damaged or swapped file fails its fingerprint check and stops the build.
- Give every photo a **description** (alt text) when you upload it or use it: it is read aloud to people who cannot see the photo and helps Google.
- Removing an upload from the library never deletes it: releases that already used it can still be restored.

## The offer page

The offer page's source has no `<body>` tag (the browser adds one), which an earlier version of the editor did not account for: **nothing on the offer page was listed until this was fixed (Nov 30)**. Its text is now editable like any other page. The page's booking quiz (service, car, day and time, then WhatsApp) also reports to the admin: the last step has an optional name and phone number. With a number, a half-finished quiz appears under **Unfinished entries** and pressing "Send on WhatsApp" creates a normal enquiry marked **Offer page**; without a number nothing is saved. The script is `assets/js/offer.js`; WhatsApp still opens exactly as before. Its **photos are embedded in the page itself** (as data, not as files), so they cannot be swapped from the admin; changing one means changing the page file.

## The SEO check (runs on every build)

The build fails, and the live site is left untouched, if any page has: not exactly one `h1`; a missing or over-long title (70) or description (200); an image without `alt`; a wrong or missing canonical address (pages marked noindex are exempt); invalid structured data; a link, image, `srcset` or poster pointing at a file that does not exist; or a sitemap address with no page. Two files are listed in the code as known missing (`assets/hero/motrox-hero.webm` and `.mp4`): the home page's background video is waiting for an upload.

## Switching it on (once, in this order)

Nothing below changes the live website until the last step.

1. **Apply migrations 012 to 016** (`supabase/migrations/`, in order) in the Supabase SQL Editor, then run the tests `supabase/tests/content.sql`, `overrides.sql`, `media.sql`, `gallery.sql` and `blog.sql` there (each rolls back and reports its checks). The admin Content screens work as soon as this is done, but Publish only queues a build.
2. **Create the media bucket** in Cloudflare: R2, create bucket `motrox-media`, **leave public access off**. (Do this before deploying the Worker: it is connected to the bucket.)
3. **Set the Worker secrets** from `apps/api`: `npx wrangler secret put SUPABASE_PUBLISHABLE_KEY` (the public `sb_publishable_...` key from Supabase, the same one the admin uses), then **deploy the Worker** (`npx wrangler deploy`) so the new routes, uploads and the build trigger exist.
4. **Connect GitHub:** make a fine-grained GitHub token for the one repository with only "Actions: Read and write", and set it as the Worker secret: from `apps/api` run `npx wrangler secret put GITHUB_DISPATCH_TOKEN` and paste it at the prompt (a secret: never in chat or Git). Details in [hostinger.md](hostinger.md).
5. **Make a build token**: any random string of 32 or more characters. Set it twice: `npx wrangler secret put CONTENT_BUILD_TOKEN` (Worker), and as the GitHub repository secret `CONTENT_BUILD_TOKEN`. Also set the GitHub repository variable `CONTENT_API_BASE` = `https://motrox-api.motrox-api.workers.dev/api/v1` (not secret).
6. **Admin settings:** the admin shows the website's photos and styles from the address in `VITE_SITE_BASE` (set in the GitHub environment `admin`, `https://www.motroxauto.ae`). That address must also be in the admin's `img-src`, `style-src` and `font-src` in `hosting/admin.htaccess`.
7. **Switch the website deploy on** (the one step that changes how the site is served): set the repository variable `HOSTINGER_DEPLOY` to `true` as described in [hostinger.md](hostinger.md). The first build has no edits, so the site must be identical; check a few pages.
8. **First real test**: change a sentence and a photo description on a page, Publish, and watch the release go Waiting, Building, Built; check the website; restore the previous release.

**Rollback at any time:** restore an earlier release in the admin (it publishes it again), or run "Deploy website" from an earlier commit. The admin and the database are untouched by this.

## For developers

- The catalogue the admin edits from is generated from the pages: after editing any page, run `npm run slots` (a test fails until you do). The same command regenerates `apps/admin/public/preview/`, the copy of each page the visual editor shows (each editable text wrapped in `<mx-t data-k="key">`, each photo marked `data-mx-i="key"`, scripts removed). A test proves that taking the markers out gives back the original page. Edits are matched by a hash of what each piece said when it was last generated; if you change a sentence in a page file, edits made to the old sentence are reported as "no longer match".
- The HTML files in the repository always hold today's values; the build only swaps what differs. Do not put a phone number, email or address in a page in a way the build cannot find (see `scripts/site-build/apply.mjs`).
- Tests: `scripts/site-build/*.test.mjs` (engine, build, uploads, guard), `apps/api/src/{content,deploy,media}.test.ts`, `apps/admin/src/lib/*.test.ts`, and the database suites in `supabase/tests/`.

## Troubleshooting

| What you see | Meaning | Do |
| --- | --- | --- |
| Release stays "Waiting to build" | The Worker timer has not run yet (2 minutes), or the Worker was not deployed | Wait; check the Worker is deployed |
| "Failed: The website build is not connected yet: the GitHub connection..." | `GITHUB_DISPATCH_TOKEN` or the repository name is missing on the Worker | Step 4, then **Try the build again** |
| Stays "Building" for over 15 minutes | The build is not reporting back, or the GitHub run is stuck | Check `CONTENT_BUILD_TOKEN` matches on both sides; open the "Deploy website" run in GitHub, Actions |
| "Failed: The SEO check stopped the build: ..." | A page would hurt search results; the message names it | Fix the page or the value, then publish again. The live site was not changed |
| "Failed: the pages no longer match the starting content" | Someone edited a page so a phone number, email or address is no longer where the build expects it | A developer fixes the page; see `scripts/site-build/apply.mjs` |
| "Failed: ... does not match what was uploaded" | An uploaded file was damaged or replaced in the bucket | Upload the photo or video again and use the new one |
| "Built, but N edits no longer match a place on the pages" | A page was changed after those edits were made | Open the page in the editor and make the edit again, or reset it |
| "Uploads are not switched on yet" | The bucket or `SUPABASE_PUBLISHABLE_KEY` is not set up on the Worker | Steps 2 and 3 |
| The page preview shows plain, unstyled text | The admin could not reach the website to load its styles (website down or address changed) | Check the website is up; if the website address changed, set `VITE_SITE_BASE` and update the admin's security policy in `hosting/admin.htaccess` |
| "Could not read the latest release" in the build log | The API was unreachable at build time. The live site was not changed | Rebuild when the API is back |

## Developer notes: gallery and blog seeds

Migrations 015 and 016 start the gallery and blog tables with what the pages say today. Those seed blocks (between `BEGIN ... SEED` and `END ... SEED` comments) are generated from the real pages by `node scripts/gen-gallery-seed.mjs` and `node scripts/gen-blog-seed.mjs`, and tests fail if they drift. A release with no gallery or blog edits regenerates `gallery.html`, every blog page, the blog index, the home page's latest-posts strip and the sitemap byte for byte; `blog-parity.test.mjs` proves it. The article renderer is duplicated in the admin (`apps/admin/src/lib/blog.ts`) so the editor's preview matches the site; a test keeps the two identical.
