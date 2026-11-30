# Operations runbook

What keeps the platform running, how you find out when it stops, and how to get the data back.

| Job | Where it runs | When | Who is told if it fails |
|---|---|---|---|
| Keep-alive (reads the database so the free project never pauses) | Cloudflare Worker cron | daily 07:17 Dubai | Healthchecks.io emails you if the ping stops |
| Uptime check of `/api/v1/health` (reads the database) | UptimeRobot | every 5 minutes | UptimeRobot emails you |
| Encrypted database backup to a private Cloudflare R2 bucket (one kept; the previous one is deleted after the new one is checked) | GitHub Actions `Weekly backup` | Sundays 06:40 Dubai | Healthchecks.io, plus GitHub emails the repo owner |
| Backup check (is it in the bucket, recent, the only one, a real encrypted file) | GitHub Actions `Monthly backup check` | 1st of the month | Healthchecks.io, plus GitHub email |
| Lead inbox replay (enquiries saved while the database was down are sent again, then removed) | Cloudflare Worker cron | every 2 minutes | Healthchecks.io "keepalive" check goes down if an enquiry waits over an hour |
| Backup tooling proof (dump, encrypt, restore, compare) | GitHub Actions `Platform CI`, job `backup-selftest` | every code change, weekly | the CI result |
| Row-security tests against the database | GitHub Actions `Platform CI`, job `database-tests` | every code change | the CI result |
| Dependency audit and Dependabot pull requests | GitHub | weekly | the CI result, pull requests |

## Secrets and where they live

Nothing here goes in the repository (it is public). Add them under GitHub, Settings, Secrets and variables, Actions, or with `wrangler secret put` for the Worker.

| Secret | Where | What it is |
|---|---|---|
| `SUPABASE_DB_URL` | GitHub | Session pooler connection string. Used by backups and database tests. |
| `AGE_PUBLIC_KEY` | GitHub | The **public** half of the backup key (`age1...`). Safe to leak; useless for decrypting. |
| `BACKUP_S3_ENDPOINT` | GitHub | Where the backups are stored. For R2: `https://<your Cloudflare account id>.r2.cloudflarestorage.com`. |
| `BACKUP_S3_BUCKET` | GitHub | The private bucket name: `motrox-backups`. |
| `BACKUP_S3_ACCESS_KEY_ID` | GitHub | The R2 access key made for that one bucket (see below). |
| `BACKUP_S3_SECRET_ACCESS_KEY` | GitHub | Its secret. Shown once by Cloudflare. |
| `HC_BACKUP_URL` | GitHub | Healthchecks.io address for the backup check. |
| `HC_VERIFY_URL` | GitHub | Healthchecks.io address for the monthly check. |
| `HEALTHCHECK_KEEPALIVE_URL` | Worker secret | Healthchecks.io address for the keep-alive. |
| `META_CAPI_TOKEN` | Worker secret | Meta Conversions API access token (Events Manager, your pixel, Settings, Conversions API, Generate access token). Set with `npx wrangler secret put META_CAPI_TOKEN`. Without it the pixel still works in the browser and the admin says the server-side copy is not being sent. |

The **private** backup key (`AGE-SECRET-KEY-...`) is never given to GitHub, Cloudflare, Vercel or any tool. You keep it offline: a password manager entry plus a printed copy somewhere safe. **If it is lost, the backups cannot be opened.**

### Make the backup key (once, on your own computer)

```
age-keygen -o motrox-backup-private.key
```

It prints `Public key: age1...`. Put that line in the GitHub secret `AGE_PUBLIC_KEY`. Store `motrox-backup-private.key` offline, then delete it from Downloads. Install `age` with `winget install FiloSottile.age` (Windows) or from <https://github.com/FiloSottile/age>.

## Healthchecks.io setup

Create three checks (free plan allows 20) with the email that should get alerts:

1. **keepalive**: period 1 day, grace 3 hours. Copy its ping address into the Worker: `npx wrangler secret put HEALTHCHECK_KEEPALIVE_URL` (from `apps/api`).
2. **backup**: period 7 days, grace 1 day. Ping address into GitHub secret `HC_BACKUP_URL`.
3. **backup-monthly**: period 1 month, grace 1 day. Ping address into GitHub secret `HC_VERIFY_URL`.

## UptimeRobot setup

New monitor, type HTTP(s), URL `https://motrox-api.motrox-api.workers.dev/api/v1/health` (change to `https://motroxauto.ae/api/v1/health` at launch), interval 5 minutes, alert contact your email. Optionally add keyword `"ok":true`. The health route answers 503 when the database is unreachable, so an outage of either one alerts you.

## Testing the alerts on purpose

Do each once, and confirm the email arrives:

- **Keep-alive:** in Healthchecks.io open the keepalive check, set its period to 1 minute and its grace time to 1 minute, wait for the "down" email (the real keep-alive only pings once a day), then set the real values back.
- **Backup failure:** in GitHub, Actions, **Weekly backup**, Run workflow (it runs immediately). To force a failure, temporarily change the `SUPABASE_DB_URL` secret to a wrong password, run, confirm the "failed" email from Healthchecks.io and GitHub, then restore the real value and run again to confirm success.
- **Uptime:** in UptimeRobot, edit the monitor URL to a path that returns an error, wait for the email, then change it back.

## Restore drill (do this once now, then every few months)

The point: prove a backup can really be opened and rebuilt, before you need it.

1. Download the backup: Cloudflare dashboard, R2, bucket `motrox-backups`, folder `weekly`, the one file `motrox-....dump.age`, Download.
2. Make an empty scratch database. Easiest options: a free Neon or Supabase project made only for this drill, or a local PostgreSQL 17. Never use the live project as the target: `restore.sh` refuses any database that already has tables, and any Supabase address unless you set `I_AM_USING_A_SCRATCH_PROJECT=yes`.
3. Install the tools: PostgreSQL 17 client (`psql`, `pg_restore`) and `age`.
4. Run:

   ```
   bash scripts/restore.sh motrox-YYYYMMDDTHHMMZ.dump.age /path/to/motrox-backup-private.key "$RESTORED_URL"   # the scratch database address, set in your shell first
   ```
5. Compare row counts, on the live database and on the restored one:

   ```
   psql "$SUPABASE_DB_URL" -At -F ' | ' -f scripts/row-counts.sql
   psql "$RESTORED_URL"    -At -F ' | ' -f scripts/row-counts.sql
   ```

   Small differences are normal if enquiries arrived after the backup was taken. Large or whole-table differences are not.
6. Delete the scratch database and the decrypted files.

The tools were proven on a stand-in database by `backup-selftest` on every code change. The drill proves it on the real data, with your key.

### What a backup contains

The `public` schema (enquiries, staff, access requests, invites, activity log), the `private` schema (security functions), and the sign-in users and identities from the `auth` schema. It does **not** hold sessions, one-time tokens or two-factor secrets, so after a full rebuild everyone signs in again and sets up the authenticator again.

### If the live project is ever lost

1. Create a new Supabase project and re-apply `supabase/migrations/001` to `007` in order (SQL Editor).
2. Restore the data into it from the newest backup (ask for help; this is a data-only restore of the `public` tables and `auth.users`).
3. Re-set Auth settings (Google provider, redirect URLs, password length), the Worker secrets, and the Vercel variables with the new project's URL and keys.

## Where backups live, how long they are kept, and moving them

**Rule (your decision, Nov 29): one backup a week, and the previous one is deleted.** Every Sunday the `Weekly backup` job makes a new encrypted file, uploads it to the private R2 bucket `motrox-backups` (folder `weekly`), checks that the stored file is the same size as the one it sent, and **only then** deletes the older one. So the bucket holds one backup, normally under a week old, and a failed or damaged upload never costs you the backup you already have. If a run fails, the old backup stays and Healthchecks.io emails you.

- **The bucket is private.** Public access is off. Only the key you create below can read or write it. The files are also encrypted with your public key, so they cannot be opened without your private key.
- **No lifecycle rule on the bucket, on purpose.** A "delete after N days" rule would delete your only backup if one weekly run failed. The job does the clean-up itself, after the new backup is proven. It only ever deletes files named `motrox-*.dump.age` inside the `weekly` folder.
- **What one a week means:** you can go back to the last Sunday, not to any day. Data entered since the last Sunday is not in the backup. If you want a shorter gap, say so (the job can run daily and still keep only one file).
- **Run it now:** GitHub, Actions, **Weekly backup**, Run workflow. A manual run replaces the previous backup the same way.
- **Later, a hosting provider:** the backup is one encrypted file made by `scripts/backup.sh`, uploaded by `scripts/backup-upload.sh` using the standard S3 protocol, and restored by `scripts/restore.sh` from wherever it is. Moving means changing the four `BACKUP_S3_*` secrets, nothing else.

### Create the R2 access key (once, about two minutes, in the Cloudflare dashboard)

1. Cloudflare dashboard, **R2 Object Storage**, **Manage API tokens** (on the R2 overview page), **Create API token**.
2. Name: `motrox-backup-github`. Permission: **Object Read & Write**. Under **Specify bucket(s)**, pick **only** `motrox-backups`. TTL: forever (or a year, and put a reminder in your calendar). Create.
3. Cloudflare shows the **Access Key ID** and **Secret Access Key** once. Copy them straight into the GitHub secrets `BACKUP_S3_ACCESS_KEY_ID` and `BACKUP_S3_SECRET_ACCESS_KEY`. Do not paste them into chat. The page also shows the S3 address (`https://<account id>.r2.cloudflarestorage.com`): that goes into `BACKUP_S3_ENDPOINT`. `BACKUP_S3_BUCKET` is `motrox-backups`.
4. Then run **Weekly backup** once by hand and check that the file appears in the bucket.

### Moving the backups to another place (for example your hosting provider)

1. On the new place, make a private bucket or folder that speaks the S3 protocol, and an access key limited to it.
2. Replace the four `BACKUP_S3_*` GitHub secrets with the new address, bucket and key.
3. Run `Weekly backup` by hand. Download that file from the new place and do the **Restore drill** above from it. Only a backup you have restored counts.
4. Delete the old bucket's file and revoke its key. The monthly check and the weekly job use the same four secrets, so they follow automatically.
5. If the new place is not S3-compatible (SFTP, rsync), only `scripts/backup-upload.sh` needs rewriting; its tests show what it must do: upload, confirm the size, then delete the older file.

### What one backup a week means in practice

- If a backup fails, the previous one stays and you are emailed. You have up to a week of exposure while you fix it, so do not ignore the email.
- A damaged backup replaces a good one. That is why the **monthly check** and the **restore drill** matter: do the drill after setting this up and then every few months.
- The backup encryption key (the private half, kept offline) must outlive the backup: without it the file cannot be opened.

## Idle test (Phase 8 exit check)

Leave the dev project untouched for 8 days with the daily keep-alive running. Supabase pauses free projects after 7 days without activity; if the admin still loads on day 8 and the keepalive check in Healthchecks.io shows eight green days, the keep-alive works.

## System screen, removing old data, and export (Phase 17)

**Admin, System** (owners only) shows whether the background jobs ran on time, how full the database is against the free 500 MB, the counts that need a look (bot check not passed, possible duplicates, CRM deliveries failed), who has signed in, and the rules for removing old data. **Export enquiries (CSV)** is linked from it.

### The three heartbeats
| Job | Recorded by | On time means |
| --- | --- | --- |
| Keep-alive | the Worker's daily timer (07:17 Dubai), with the Worker version | within 26 hours |
| Backup | the weekly backup workflow (a last step that cannot fail the backup) | within 8 days |
| Old-data clean-up | the same daily timer, after the keep-alive | within 26 hours |

"Late: check it" does not replace the Healthchecks.io emails; it is the same signal in the admin. If keep-alive is late: open the Worker's logs (`wrangler tail`) and check the database is reachable. If backup is late: Actions, Weekly backup, read the last run. If the clean-up is late but keep-alive is on time: the retention function failed; run `select * from retention_runs order by id desc limit 3;` in the SQL Editor.

### Removing old data
- Defaults: unfinished entries **30 days**, enquiries **24 months**, CRM events and deliveries **30 days**. Deletion is **off** until an owner switches it on in System; while off, the daily job only counts what it would remove (and the System screen shows the count).
- When on, each day removes at most 5,000 of each kind, oldest first: CRM events (their delivery records go with them), then unfinished entries, then enquiries. It cannot be undone; the backups are weekly, so do not switch it on without having decided the periods (B8).
- "Check what would be removed now" counts without removing. Every run is listed under Recent runs.
- Changing the rules is written to the Activity log. Only an owner with a two-factor sign-in can change them (enforced in the database).
- Retargeting list exports (Google Customer Match, Meta custom audiences) are **not** built: they need the consent decision for live capture (B9) first.

### Export
Owners choose what to export and two Dubai dates, and download a CSV (opens in Excel or Google Sheets), up to 50,000 rows. There is an **Export CSV** button on both Enquiries screens (Sent enquiries and Unfinished entries; it carries the date filter across), and the same page is linked from System. Three kinds: **Sent enquiries**; **Unfinished entries** (what people typed, including entries never sent; the visitor's IP address is not exported); and an **Advertising audience list** (one row per person from the enquiries in the range, as a Meta custom audience file or a Google Customer Match file, scrambled with SHA-256 by default; the owner must tick that the people may be advertised to, and the privacy policy must say so). Every export is written to the Activity log (who, the dates, how many; never the customers' details). Cells that start with `=`, `+`, `-` or `@` are written as text so a spreadsheet never runs a formula a customer typed. The file holds personal data: keep it safe and delete it when done.

### Who has signed in
System lists each person's last sign-in (names only). Role changes, approvals and removals are in Activity, which can be narrowed by person, area and what happened.

## The lead inbox: a database outage never loses an enquiry (Phase 14)

**What happens.** When the database cannot take an enquiry (it is down, paused or too slow), the Worker saves the enquiry as one small file in the private R2 bucket `motrox-inbox` (folder `lead-inbox/`) and tells the website "accepted" (HTTP 202, `stored: "inbox"`). The website treats that as sent. If the inbox cannot be written either, the visitor gets the same honest "try again" (503) as before, and the browser's own retry still applies.

**How it comes back.** Every 2 minutes the Worker looks in the folder. If it holds files it sends each one to the database, and removes a file only after the database has accepted it. The database function is safe to repeat (keyed on the enquiry's own fingerprint), so an enquiry can never be saved twice, even if a run stops half way. If the database is still down, nothing is removed and the next run tries again. At most 25 files are tried per run.

**What you see.** When the database is back, the enquiry appears in the admin like any other, with its CRM delivery as usual. Two things differ: its time is the time it was sent from the inbox (the original arrival time is kept inside the file), and its "verified" label is the one it got when it arrived.

**The alert.** If any file has waited **more than an hour** (the database is still down, or a file cannot be read), the Worker calls the "keepalive" check's `/fail` address, so Healthchecks.io emails you. The next successful daily keep-alive turns it green again. The Worker log shows only counts: how many were sent, how many wait, how many are older than an hour.

**Privacy.** The bucket holds names and phone numbers. Public access is **off** and no token exists for it: only the Worker is bound to it. Nothing in it is ever deleted automatically, except by a successful send.

**Set up (done Nov 30).** Bucket `motrox-inbox` (private, APAC). The Worker binding is `INBOX` in `apps/api/wrangler.toml`. The bucket must exist before the Worker is deployed. No secret is needed.

**Test it on purpose (once, after deploying).**
1. In the Supabase dashboard, pause the dev project (or, in a safe moment, set `SUPABASE_SECRET_KEY` on the Worker to a wrong value).
2. Send an enquiry from the website form. It should show the normal thank-you.
3. In the Cloudflare dashboard, R2, `motrox-inbox`, open `lead-inbox/`: one file is there.
4. Restore the project (or the key). Within about 2 minutes the file disappears and the enquiry is in the admin.

**If a file is stuck** (the alert fired and the database is fine): the file is probably not a valid enquiry. Open it in the R2 dashboard. If it is damaged, copy the customer's details out of it into the admin by hand if you can read them, then delete the file. Do not delete a readable file before the enquiry is in the admin.
