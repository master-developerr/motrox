# Supabase free-plan budget

The platform is built to stay on the Supabase **Free** plan. This page lists the limits, how the platform uses each one today, a rough monthly estimate with its assumptions, and what to check every week. Last reviewed: Nov 30, 2026.

## The limits (treat each as a hard budget)

| Limit (Free plan) | How the platform uses it | Today | Rough month (see assumptions) |
| --- | --- | --- | --- |
| Database size **500 MB** | Enquiries, unfinished entries, CRM events, content (edits, releases, gallery, blog, reviews), the activity log, auth | **16 MB** (3%) | 40 to 120 MB after a year, then flat (see "What keeps it flat") |
| Egress **5 GB / month** (+5 GB cached) | Admin screens, the Worker's 2-minute timer, enquiry saves, the weekly backup, CI | tiny | **0.3 to 1.5 GB** |
| File storage **1 GB**, 50 MB per upload | **Not used.** Photos and videos live in Cloudflare R2 (`motrox-media`); backups in R2 (`motrox-backups`); the lead inbox in R2 (`motrox-inbox`) | 0 | 0 |
| Auth **50,000 MAU** | Staff only (Google sign-in plus two-factor, owner approval) | 2 | under 10 |
| Edge Function invocations **500,000** | **None.** The API is a Cloudflare Worker | 0 | 0 |
| Realtime **200 connections, 2M messages** | Five admin screens each open one filtered-by-table channel while visible; closed when you leave | 0 to 5 | well under 1,000 messages |
| Image transformations | **Not used** (not available on Free). Photos are resized in the browser before upload | 0 | 0 |
| Backups | **None on Free.** A weekly encrypted `pg_dump` to R2 replaces them (one kept) | weekly | see "Things you must do" |
| Log retention **1 day** | Cannot be changed on Free. The activity log in the admin is our own, in the database | n/a | n/a |
| Pauses after **1 week** idle; **2 active projects** | A daily keep-alive read (Worker, 07:17 Dubai) and the 2-minute timer keep the project active | active | see "Keep-alive" |

## Assumptions behind the estimate

- 5 staff, about 20 admin page loads a day in total, with heavy editing days of 100.
- 30 website enquiries a day; each enquiry also sends about 5 "unfinished entry" updates while the person types.
- The saved-edits list is up to 300 kB when a site has been heavily edited; the photo library list is capped at 500 rows (about 500 kB).
- One publish a day on a busy day, each release copy 6 kB today and up to 300 kB for a fully edited site.
- Every request costs about 1.5 kB of headers plus its body.

| Flow | Calculation | Per month |
| --- | --- | --- |
| Worker 2-minute timer | 720 runs x 2 calls x 1.5 kB x 30 | about 65 MB |
| Enquiries | 30 x 6 calls x 1.5 kB x 30 | about 8 MB |
| Admin, worst case | 100 loads x up to 0.8 MB x 30 (the shared 20-second cache cuts repeats) | up to about 1 GB; realistic 150 MB |
| Weekly backup | about 4 dumps x database size (compressed) | 0.1 to 0.4 GB at 100 MB |
| CI database tests | about 20 runs x 0.5 MB | 10 MB |
| **Total** | | **about 0.3 to 1.5 GB of 5 GB** |

## What keeps the database small

- **Retention** (System screen, owners): unfinished entries 30 days, enquiries 24 months, CRM events 30 days, **activity log 1 day**. All **off until an owner switches deletion on**, then run by the daily job, at most 5,000 of each kind a day.
- **Release copies:** every Publish and Restore stores a full copy of the content. Release 1 and the newest 30 are always kept in full; older than 90 days, the copy is emptied (the row, date and note stay) and that release can no longer be restored. Also only when deletion is on.
- **No files in Postgres.** Photos and videos are in R2; the database holds names and sizes only.
- **Pagination everywhere:** lists load 20 to 100 rows a page, never "all". The saved-edits list pages through 1,000 at a time.
- **Explicit columns:** no `select('*')`.
- **A short shared cache** (`lib/memo.ts`, 20 seconds) for the saved-edits list and the photo library, forgotten the moment something changes.
- **Limits in the database:** at most 24 reviews, a cap on saved edits, upload size caps, 5 access requests per person per day.

## Weekly check

Open the Supabase SQL Editor, paste `motrox-platform/scripts/usage-report.sql`, and run it. It shows the database size, the largest tables, the tables that grow, storage buckets (should be empty) and user counts. Compare with this page. The **System** screen in the admin shows the database bar too.

## Things you must do (dashboard only; code cannot do them)

1. **Usage alerts:** Supabase dashboard, Organization, Billing/Usage (or Settings, Usage): turn on email alerts for database size, egress and auth users at 80%.
2. **Check Auth settings:** Authentication, Sign In / Providers: **anonymous sign-ins OFF**, only Google ON, email signups OFF if you do not use them; turn on **CAPTCHA protection** (Cloudflare Turnstile) for Auth if it is offered on your plan.
3. **Manual backups:** the weekly `Weekly backup` GitHub workflow writes an encrypted dump to R2 every Sunday. Free has no automatic backups, so also take a manual dump before any risky change (`pg_dump` steps in `docs/operations.md`).
4. **Second project for tests (recommended before launch):** see below.

## Keep-alive

Free projects pause after a week with no activity. Two things keep this one awake: the Worker's 2-minute timer (it reads the database) and the daily keep-alive (07:17 Dubai) that pings Healthchecks.io. If you ever turn the Worker timer off, keep the daily keep-alive, or add a weekly scheduled ping. Healthchecks.io emails you if the daily ping stops.

## Tests and development must not use the live project

The database tests run in a rolled-back transaction, but they still run against whatever `SUPABASE_DB_URL` points at, and they use up the project's sequences and connections. Before real customer data is in the project:

1. Create a second free Supabase project (the Free plan allows two active ones), for example "motrox-test".
2. Apply the migrations to it in order: run `node motrox-platform/scripts/join-migrations.mjs` to write one combined file, then paste it into that project's SQL Editor.
3. In GitHub, Settings, Secrets, add `SUPABASE_TEST_DB_URL` (the test project's session-pooler connection string). CI then uses it automatically and keeps `SUPABASE_DB_URL` for the weekly backup only. Never paste the string into chat.

## Cannot be solved on the Free plan

- The admin's public (publishable) key is in the page, so anyone could send requests to the database's REST address. Row security refuses everything they are not allowed, and empty answers cost almost nothing, but the requests still count toward limits. The only fix is a paid plan or putting the database behind the Worker.
- Logs are kept for 1 day; there are no automatic backups; the project pauses after a week of no activity. The keep-alive and weekly backup above are the workarounds.
- Point-in-time recovery needs a paid plan. The weekly backup means a restore goes back to the last Sunday at worst.
