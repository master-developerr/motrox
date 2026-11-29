# Operations runbook

What keeps the platform running, how you find out when it stops, and how to get the data back.

| Job | Where it runs | When | Who is told if it fails |
|---|---|---|---|
| Keep-alive (reads the database so the free project never pauses) | Cloudflare Worker cron | daily 07:17 Dubai | Healthchecks.io emails you if the ping stops |
| Uptime check of `/api/v1/health` (reads the database) | UptimeRobot | every 5 minutes | UptimeRobot emails you |
| Encrypted database backup (each kept 7 days, then deleted automatically) | GitHub Actions `Daily backup` | daily 06:40 Dubai | Healthchecks.io, plus GitHub emails the repo owner |
| Backup freshness check | GitHub Actions `Monthly backup check` | 1st of the month | Healthchecks.io, plus GitHub email |
| Backup tooling proof (dump, encrypt, restore, compare) | GitHub Actions `Platform CI`, job `backup-selftest` | every code change, weekly | the CI result |
| Row-security tests against the database | GitHub Actions `Platform CI`, job `database-tests` | every code change | the CI result |
| Dependency audit and Dependabot pull requests | GitHub | weekly | the CI result, pull requests |

## Secrets and where they live

Nothing here goes in the repository (it is public). Add them under GitHub, Settings, Secrets and variables, Actions, or with `wrangler secret put` for the Worker.

| Secret | Where | What it is |
|---|---|---|
| `SUPABASE_DB_URL` | GitHub | Session pooler connection string. Used by backups and database tests. |
| `AGE_PUBLIC_KEY` | GitHub | The **public** half of the backup key (`age1...`). Safe to leak; useless for decrypting. |
| `HC_BACKUP_URL` | GitHub | Healthchecks.io address for the backup check. |
| `HC_VERIFY_URL` | GitHub | Healthchecks.io address for the monthly check. |
| `HEALTHCHECK_KEEPALIVE_URL` | Worker secret | Healthchecks.io address for the keep-alive. |

The **private** backup key (`AGE-SECRET-KEY-...`) is never given to GitHub, Cloudflare, Vercel or any tool. You keep it offline: a password manager entry plus a printed copy somewhere safe. **If it is lost, the backups cannot be opened.**

### Make the backup key (once, on your own computer)

```
age-keygen -o motrox-backup-private.key
```

It prints `Public key: age1...`. Put that line in the GitHub secret `AGE_PUBLIC_KEY`. Store `motrox-backup-private.key` offline, then delete it from Downloads. Install `age` with `winget install FiloSottile.age` (Windows) or from <https://github.com/FiloSottile/age>.

## Healthchecks.io setup

Create three checks (free plan allows 20) with the email that should get alerts:

1. **keepalive**: period 1 day, grace 3 hours. Copy its ping address into the Worker: `npx wrangler secret put HEALTHCHECK_KEEPALIVE_URL` (from `apps/api`).
2. **backup**: period 1 day, grace 3 hours. Ping address into GitHub secret `HC_BACKUP_URL`.
3. **backup-monthly**: period 1 month, grace 1 day. Ping address into GitHub secret `HC_VERIFY_URL`.

## UptimeRobot setup

New monitor, type HTTP(s), URL `https://motrox-api.motrox-api.workers.dev/api/v1/health` (change to `https://motroxauto.ae/api/v1/health` at launch), interval 5 minutes, alert contact your email. Optionally add keyword `"ok":true`. The health route answers 503 when the database is unreachable, so an outage of either one alerts you.

## Testing the alerts on purpose

Do each once, and confirm the email arrives:

- **Keep-alive:** in Healthchecks.io open the keepalive check, set its period to 1 minute and its grace time to 1 minute, wait for the "down" email (the real keep-alive only pings once a day), then set the real values back.
- **Backup failure:** in GitHub, Actions, **Daily backup**, Run workflow (it runs immediately). To force a failure, temporarily change the `SUPABASE_DB_URL` secret to a wrong password, run, confirm the "failed" email from Healthchecks.io and GitHub, then restore the real value and run again to confirm success.
- **Uptime:** in UptimeRobot, edit the monitor URL to a path that returns an error, wait for the email, then change it back.

## Restore drill (do this once now, then every few months)

The point: prove a backup can really be opened and rebuilt, before you need it.

1. Download a backup: GitHub, Actions, **Daily backup**, a finished run, **Artifacts**, `db-backup-...`. Unzip it to get `motrox-....dump.age`.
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

## About the backup artifacts

GitHub Actions artifacts of a public repository can be downloaded by any signed-in GitHub user. The backup files are encrypted with your public key, so they are unreadable without your private key. That is strong, but not the same as private: it is the interim arrangement until backups move to a private Cloudflare R2 bucket (Phase 14). Making the repository private would remove this exposure and is worth doing once the website source no longer needs to be public.

## How long backups are kept, where they live, and moving them

**Rule: a backup is kept for 7 days and then deleted automatically.** A new one is made every day, so at any moment you hold the last 7 days. Anything older is gone, on purpose.

- **Today:** the encrypted file is a GitHub Actions artifact with a 7-day retention (`retention-days: 7` in `.github/workflows/backup.yml`). GitHub deletes it by itself.
- **Next (Phase 14):** a private Cloudflare R2 bucket. A **lifecycle rule** on the bucket deletes objects older than 7 days, so nothing in the code has to clean up. R2 speaks the standard S3 protocol.
- **Later, a hosting provider:** possible without redesign. The backup is one encrypted file made by `scripts/backup.sh`; nothing about it belongs to GitHub or Cloudflare, and `scripts/restore.sh` restores it from wherever you put it. Only the **upload step** and its credentials change.

### Moving the backups to another place (for example your hosting provider)

1. On the new place, make a private folder or bucket and switch on automatic deletion after 7 days (or add a small cleanup job if the provider has none).
2. Add its address and credentials as GitHub secrets (never in the repository).
3. Change the upload step in `.github/workflows/backup.yml` to send the file there (any S3-compatible address, SFTP or rsync works).
4. Run `Daily backup` once by hand. Download that file from the new place and do the **Restore drill** above from it. Only a backup you have restored counts.
5. Let both places run side by side for 7 days, then turn the old upload off and delete the old files.
6. Update the Healthchecks check if the schedule changed, and the table above.

### What 7 days means in practice

- You can go back to any day in the last week. A mistake noticed after 8 days cannot be undone from a backup.
- If a backup fails, you have until the oldest one expires to fix it. The Healthchecks alert tells you the same day.
- The backup encryption key (the private half, kept offline) must outlive the backups: without it none of them can be opened.

## Idle test (Phase 8 exit check)

Leave the dev project untouched for 8 days with the daily keep-alive running. Supabase pauses free projects after 7 days without activity; if the admin still loads on day 8 and the keepalive check in Healthchecks.io shows eight green days, the keep-alive works.
