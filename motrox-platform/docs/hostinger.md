# Hosting the website on Hostinger (Phase 11)

The domain `motroxauto.ae` is registered at Tasjeel, its DNS and business email are at Hostinger, and the website is hosted on Hostinger shared hosting. The old website is still the one served there. This page is how the new website gets there, stays there, and how to go back.

**What this covers.** The website is built by GitHub Actions and served from Hostinger; the admin is served from Hostinger too (see "The admin on Hostinger" below). The database (Supabase), the API (Cloudflare Worker), the backups and the email are separate. No DNS record changes are needed, because `www.motroxauto.ae` already points at Hostinger: publishing replaces the files in the website folder.

## How a change reaches the website now

```
owner presses Publish            -> a numbered release, "Waiting to build"            (unchanged)
Worker timer (every 2 minutes)   -> claims the release, asks GitHub to run "Deploy website"
GitHub Actions                   -> node motrox-platform/scripts/build-site.mjs --target hostinger   (the same build as before, plus .htaccess and a file manifest)
                                 -> deploy-hostinger.mjs uploads only the files that changed (SFTP, or FTPS)
                                 -> reads the manifest back over https and checks it is this build
                                 -> report-build.mjs tells the admin "ready" (or "failed" with the reason)
Hostinger                        -> serves the new files; if the build or upload failed, the old files stay live
```

A push to `main` that changes the website itself (a page, `assets/`, the build scripts) runs the same workflow.

**Safety rules built into the upload** (`scripts/site-build/deploy-plan.mjs`, 50 tests):

- Only files whose SHA-256 changed are sent. The fingerprint list (`.deploy-manifest.json`) is read back from the live site, so it needs no login.
- Only files that an earlier deploy put on the server are ever removed. A file added by hand, or part of the old website, is never touched.
- The first deploy into a folder refuses to run, and sends nothing, if the folder holds anything but a fresh Hostinger site's few files. This is what protects the old website from being half overwritten.
- Pictures, styles and scripts go first, pages next, `.htaccess` after them, and the manifest last: the site only claims to be the new build once everything is there.
- The server is checked on every connection (SFTP host key pinned, or FTPS certificate and name verified). The password is put into a private temporary command file (mode 600) that is deleted as soon as `lftp` exits; it is never on a command line, in the plan or in a log (anything `lftp` prints is scrubbed of it). A line break pasted after the password is ignored.

## The server rules (`hosting/site.htaccess`)

Built into the site as `.htaccess`. It does, in this order:

1. **One address:** the bare domain goes to `https://www.motroxauto.ae` and http goes to https, in one step, keeping the query (so `utm_`, `gclid` and `fbclid` are never lost). The staging address keeps its own name.
2. **Hidden files are never served** (`.env`, `.git`), except `.well-known` (Hostinger's SSL checks) and the deploy fingerprint.
3. **The old website's addresses** (plan section 12) get one permanent redirect each: `/brakes.html`, `/batterys.html`, `/contactpage.php` and so on; `emission-testing` goes to car inspection, `mobile-vehicle` and `tinting` to the services page (confirmed Nov 30).
4. **Caching:** pages, styles and scripts are checked on every visit (a quick "not changed" answer), so a published edit shows at once; pictures, fonts and video are kept a week (uploaded photos always get a new address, so a new photo is never hidden by an old one); the fingerprint file is never cached.
5. **Safe security headers** (no sniffing, no framing by other sites, HSTS for a year without subdomains). A strict Content-Security-Policy is **deliberately not set**: the site loads Google, Meta, Microsoft and PostHog tools, and a wrong policy would silently stop them. It is its own step: a report-only policy first.
6. **The staging address is never indexed** (`X-Robots-Tag: noindex`).

It never touches email: mail records live in DNS.

## One-time setup

You do the steps in Hostinger and GitHub (they are your logins). Never paste a password or token in a chat. Tell me the non-secret values (host name, port, user name, folder, address) and I do the rest.

### A. The staging copy (a test website that nobody can find)

1. **hPanel, Domains, Subdomains:** create `staging.motroxauto.ae`. If hPanel offers a **custom folder**, choose one **outside** `public_html` (for example `domains/motroxauto.ae/staging`). If it forces a folder inside `public_html`, tell me: it then needs one extra setting at cutover.
2. Turn on **SSL** for the subdomain (hPanel, Security, SSL). The staging address must open with the padlock before the first deploy.
3. **Make an SFTP/FTP account for that folder only.** SFTP is better when your plan has SSH (hPanel, Advanced, SSH Access: on; the port is usually 65002). Otherwise use an FTP account (hPanel, Files, FTP Accounts) restricted to the staging folder. Note the host name, port, user name and the folder path as File Manager shows it.
4. **Send me the host name and port.** I read the server's host key from my side (`ssh-keyscan`) and give you the line to store, so the server is checked on every upload.

### B. GitHub

Repository **Settings, Secrets and variables, Actions**:

| Where | Name | Value |
| --- | --- | --- |
| Repository variable | `HOSTINGER_DEPLOY` | `true` (the switch: nothing runs until this is set) |
| Repository variable | `DEPLOY_TARGET` | `staging` now; `production` at cutover |
| Repository variable | `CONTENT_API_BASE` | `https://motrox-api.motrox-api.workers.dev/api/v1` |
| Repository secret | `CONTENT_BUILD_TOKEN` | the same value as on the Worker |

Then **Settings, Environments, New environment** named `staging` (and later `production`), each with its own:

| Where | Name | Value |
| --- | --- | --- |
| Environment variable | `HOSTINGER_PROTOCOL` | `sftp` (or `ftps`) |
| Environment variable | `HOSTINGER_HOST` | the host name |
| Environment variable | `HOSTINGER_PORT` | `65002` for SFTP, `21` for FTPS |
| Environment variable | `HOSTINGER_HOST_IP` | **FTPS only, optional.** The server's IP address from hPanel (FTP Accounts). Hostinger's FTP certificate is issued to `*.hstgr.io` and cannot match a bare IP, so with FTPS set `HOSTINGER_HOST` to a name under `hstgr.io` (for example `motrox-ftp.hstgr.io`) and put the IP here: the workflow makes that name point at the IP on its own runner, and the certificate is still checked. Leave it empty for SFTP. |
| Environment variable | `HOSTINGER_USER` | the account's user name |
| Environment variable | `HOSTINGER_REMOTE_DIR` | the folder, as a path from where that account logs in |
| Environment variable | `SITE_URL` | `https://staging.motroxauto.ae` (production: `https://www.motroxauto.ae`) |
| Environment variable | `HOSTINGER_KEEP` | optional: names allowed to stay in the folder on a first deploy |
| Environment secret | `HOSTINGER_PASSWORD` | the account's password |
| Environment secret | `HOSTINGER_KNOWN_HOSTS` | the host key line I give you (SFTP only) |

### C. The Worker (so Publish starts this workflow)

1. Make a **fine-grained token**: GitHub, Settings, Developer settings, Personal access tokens, Fine-grained. Only this repository; permission **Actions: Read and write** and nothing else; expiry 1 year (put the date in your calendar).
2. From `apps/api`: `npx wrangler secret put GITHUB_DISPATCH_TOKEN` and paste the token **before pressing Enter**.
3. `wrangler.toml` holds the repository, workflow and branch names (`GITHUB_REPO`, `GITHUB_DEPLOY_WORKFLOW`, `GITHUB_DEPLOY_REF`); change them only in a pull request, and after you say "merge" I deploy the Worker.

Until step 2 is done, Publish marks the release failed with a plain message and nothing about the live site changes.

### D. First runs

1. GitHub, **Actions, Deploy website, Run workflow**, tick **dry run**. It builds the site and prints what it would upload, and sends nothing. Check the list.
2. Run it again with dry run off. The first run uploads everything (about 270 files plus photos); later runs send only what changed.
3. Open `https://staging.motroxauto.ae`: padlock, pages, photos, the enquiry form. Check `https://staging.motroxauto.ae/brakes.html` goes to `/services/brake-service.html`, and that `curl -I https://staging.motroxauto.ae` shows `x-robots-tag: noindex, nofollow, noarchive`.
4. In the admin make a small edit, press Publish: within about 3 minutes the Content screen shows the release as live and the edit is on staging.

## Cutover to the real address (Phase 11)

Do this only after staging has passed, in a quiet hour. DNS does not change.

1. **Back up the old website.** hPanel, File Manager, `public_html`: select everything, **Compress** to a zip, download it, keep it 30 days (this is the rollback). Also note any `.htaccess` rules in it that the new file does not have (redirects you may need).
2. **Empty `public_html`** (leave `.well-known` and `cgi-bin`). Anything else left there stops the first deploy, on purpose.
3. Create the `production` environment in GitHub (same table as staging; `SITE_URL` is `https://www.motroxauto.ae`; `HOSTINGER_REMOTE_DIR` is the `public_html` folder).
4. Set `DEPLOY_TARGET` to `production` and run the workflow once by hand (**dry run** first).
5. **Purge the Hostinger CDN cache** (hPanel, the website, CDN, Purge). The old site was cached for a week.
6. **Smoke test** (blueprint C8): the home page, a service page, the offer page, a blog post; five old addresses redirect once; send a test enquiry and see it in the admin; Google Tag Assistant / DebugView shows the tags; email sent and received; admin sign-in with two-factor.
7. Tell me: I update the plan, and you add the real addresses to the Turnstile widget's allowed hostnames list (in the Cloudflare dashboard) and submit the sitemap in Search Console (you add the property).

**Rollback (any time in the first 30 days):** hPanel, File Manager, `public_html`: delete everything, upload the zip from step 1 and **Extract**. Set `DEPLOY_TARGET` back to `staging` (or `HOSTINGER_DEPLOY` to `false`) so a publish does not put the new site back. The admin, database and email are not affected. For a content mistake you do not need this: restore the previous release in the admin (Content, Releases, Restore) and publish.

## The admin on Hostinger (admin.motroxauto.ae)

The admin is built and uploaded by its own workflow, **Deploy admin** (`.github/workflows/deploy-admin.yml`), to its own address. It uses the same upload script as the website and has its **own GitHub Environment, `admin`**, so an admin run can never write to the website folder and the other way round.

| Part | Where |
| --- | --- |
| Address | `https://admin.motroxauto.ae` (a subdomain of the website's hosting, made in hPanel; Hostinger puts its folder inside `public_html`) |
| Folder | `domains/motroxauto.ae/public_html/admin` |
| Server rules | `hosting/admin.htaccess` (copied into the folder as `.htaccess` by `scripts/add-admin-hosting-files.mjs`): page-reload rule, eight security headers and a Content-Security-Policy, no-index, no caching of the page |
| The website's own rules | `hosting/site.htaccess` refuses `/admin` on every address except `admin.`, so the admin is never served as a page of the public website |
| Switch | repository variable `HOSTINGER_ADMIN_DEPLOY` = `true` (off until then: the workflow does nothing) |

**GitHub Environment `admin`** (Settings, Environments, New environment):

| Name | Kind | Value |
| --- | --- | --- |
| `HOSTINGER_PROTOCOL`, `HOSTINGER_HOST`, `HOSTINGER_HOST_IP`, `HOSTINGER_PORT`, `HOSTINGER_USER` | variables | the same as in the website's environment |
| `HOSTINGER_REMOTE_DIR` | variable | `domains/motroxauto.ae/public_html/admin` |
| `SITE_URL` | variable | `https://admin.motroxauto.ae` |
| `VITE_SUPABASE_URL` | variable | the project address (public) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | variable | the `sb_publishable_...` key (public; never the secret key) |
| `VITE_SITE_BASE` | variable | `https://www.motroxauto.ae` (the editor loads the website's styles and pictures from it) |
| `VITE_GOOGLE_CLIENT_ID` | variable (optional) | the Google OAuth client ID (public, ends in `.apps.googleusercontent.com`). With it the sign-in page shows Google's own button (popup, no trip through the Supabase address); without it, or if Google's script is blocked, the page shows the standard redirect button. `https://admin.motroxauto.ae` must be an authorised JavaScript origin of that client. |
| `HOSTINGER_PASSWORD` | **secret** | the FTP password (same account) |

**Steps:** (1) create the environment and its settings; (2) run the workflow by hand with **dry run** ticked and read the plan (the first run uploads every file; the folder's Hostinger placeholder is allowed to stay with `HOSTINGER_KEEP`); (3) set `HOSTINGER_ADMIN_DEPLOY` to `true` and run it for real; (4) add `https://admin.motroxauto.ae` and `https://admin.motroxauto.ae/**` to the Supabase Redirect URLs (both: the admin sends the bare address), the address to the Google sign-in origins, and to the Worker's `ADMIN_ORIGINS`; (5) sign in, open Enquiries, Content, the photo library, publish an edit and restore it; (6) set the Supabase Site URL to the new address. After each deploy, if an old page shows, purge the CDN in hPanel.

## Things to know

- **Plan limits.** Shared hosting has limits on processes and inodes (files). A site of about 270 files plus photos is far from them. If the host reports "resource limit" errors, tell me.
- **Hostinger's CDN** sits in front of `www`. The server rules ask for pages to be re-checked on every visit; if a published change does not show, purge the CDN (hPanel). The deploy verifies the live manifest and retries for two minutes before it calls an upload failed.
- **Uploaded photos** are always stored under a new address, so the week-long picture cache never hides a new photo.
- **Vercel is retired** (Dec 2026): nothing is built or served there any more.
- **Not tested against a real server yet.** The upload logic, the plan and the redirect rules are tested here; the connection to your Hostinger account is proven only by the first dry run and the first real run on staging, which is why staging comes first.

## If something goes wrong

| What you see | Likely cause | What to do |
| --- | --- | --- |
| The admin says "The website build is not connected yet: the GitHub connection..." | `GITHUB_DISPATCH_TOKEN` or `GITHUB_REPO` missing | Set the secret (C.2); check `GITHUB_REPO` in `wrangler.toml` |
| "The build service refused to start the build (HTTP 403 / 404)" | The token cannot run workflows, expired, or the workflow file is not on `main` | Make a new token with Actions: Read and write; check `deploy-site.yml` is on `main` |
| The Content screen stays "Building" | The workflow did not run (HOSTINGER_DEPLOY not `true`) or was queued behind another | Open GitHub, Actions; set the variable; wait for the running one |
| "The server folder is not empty ... nothing was uploaded" | First deploy into a folder that holds the old website | Back up and empty it (cutover step 2), or name what may stay with `HOSTINGER_KEEP` |
| "lftp could not be started" | Not expected on GitHub's runner | Tell me; the install step failed |
| "Could not read the server folder (lftp exit ...)" | Wrong host, port, user, password or folder; SFTP host key mismatch | Check the environment values; for a host key mismatch ask me for the key again |
| "uploaded but the website does not show this build yet" | A CDN or cache still serves the old fingerprint, or `SITE_URL` is wrong | Purge the CDN in hPanel and run the workflow again (it sends nothing it does not need to) |
| Old page still shows after publish | Browser or CDN cache | Hard refresh; purge the CDN |
| `/something.html` gives the old site's 404 | A file the old website left in the folder | Delete it in File Manager; the deploy never removes files it did not put there |
