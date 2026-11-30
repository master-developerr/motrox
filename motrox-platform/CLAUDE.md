# Rules for working on the Motrox platform

## Supabase free-plan budget (read `docs/SUPABASE_BUDGET.md` first)

The platform must stay on the Supabase Free plan: 500 MB database, 5 GB egress a month, 1 GB storage, no automatic backups. Every change must respect that.

- **Always paginate.** Every list uses `.range()` or `.limit()`. Never fetch "all rows" unless the table is capped by a database rule.
- **Never `select('*')`.** Name the columns you use.
- **Always unsubscribe.** Realtime channels are removed on cleanup (use `useLiveRefresh`); filter by table; no new channel without a reason written in the PR.
- **Compress and cap uploads.** Photos are resized in the browser (under about 200 kB per size), with a size and type limit checked again by the Worker. Never store files or base64 in Postgres. Photos and videos belong in R2, not Supabase Storage.
- **No new Edge Function.** The API is the Cloudflare Worker. If you think you need a Supabase Edge Function or a new scheduled job, justify it against the budget (invocations, egress, DB calls a day) in the PR.
- **One Supabase client.** Import `supabase` from `lib/supabase.ts`. Never create a client in a loop, a component or a request.
- **Cache short, forget on change.** Repeated reads of the same slow-changing list use `lib/memo.ts`; anything that writes calls `forget()`.
- **Debounce search and typeahead inputs.** No polling with `setInterval` for data; use `useLiveRefresh`.
- **Anything that grows needs a ceiling.** A new table that grows with use needs an index on what it is filtered or sorted by, a cleanup rule (retention) that is off until an owner switches it on, and a line in `docs/SUPABASE_BUDGET.md`.
- **Do not use paid Supabase features:** no image transformations, no branching, no point-in-time recovery, no read replicas.
- **Tests and development never touch the live project once it holds real data.** Use the test project (`SUPABASE_TEST_DB_URL`) or a local Supabase.

## Database changes

- Migrations are applied by the owner in the SQL Editor; never write secrets into a migration.
- A `DELETE` or `UPDATE` always has a `WHERE` (use `where true`): Supabase's API refuses it otherwise. A test enforces this.
- Every new table has row security, an owner or staff policy, and a database test in `supabase/tests/`.
- A check function used in a table check must return true or false, never null.

## Never commit

Secrets, tokens, database URLs, `.env` files, planning files (`FINAL BUILD PLAN*.md`). The repository is public.
