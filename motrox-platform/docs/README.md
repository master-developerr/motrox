# Motrox platform docs

Added as each phase lands:


- `operations.md` (Phase 8): keep-alive, uptime checks, encrypted backups, restore drill, alert tests
- `api.md`: endpoints, error codes, field rules (written Nov 29, 2026)
- `runbook.md` (Phase 12): deploy, rollback, rotate keys, restore
- `tracking.md` (Phase 10): tags, events, conversions
- `content.md` (Phase 13): content management, publishing, the website build, how to switch it on and roll back

## Working rules

- The repository is **public**. Never commit secrets. Real values live in `motrox-platform/.env.local` (git-ignored), Cloudflare Worker secrets and GitHub Actions secrets.
- `npm run check:secrets` scans for keys and database URLs. CI runs it too.
- Schema changes only through numbered files in `supabase/migrations/`, applied to the dev project first.
- The Supabase **secret key** is read only by the Worker and local scripts. The admin app only ever gets the URL and publishable key.
