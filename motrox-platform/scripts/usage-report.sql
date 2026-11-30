-- Weekly usage report for the Supabase Free plan. Paste into the Supabase SQL Editor and run. Read only.
-- Compare with docs/SUPABASE_BUDGET.md. Limits: database 500 MB, storage 1 GB, 50,000 monthly users.

-- 1. Database size against the 500 MB limit
select pg_size_pretty(pg_database_size(current_database())) as database_size,
       round(100.0 * pg_database_size(current_database()) / 524288000, 1) as percent_of_500_mb;

-- 2. The 15 largest tables (data plus indexes)
select n.nspname || '.' || c.relname as table_name,
       pg_size_pretty(pg_total_relation_size(c.oid)) as total_size,
       pg_size_pretty(pg_relation_size(c.oid)) as table_only,
       c.reltuples::bigint as approx_rows
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname in ('public', 'auth', 'storage', 'private')
order by pg_total_relation_size(c.oid) desc
limit 15;

-- 3. The tables that grow with use: how many rows, and how old the oldest is
select 'audit_logs' as what, count(*) as rows, min(created_at) as oldest from public.audit_logs
union all select 'content_releases', count(*), min(created_at) from public.content_releases
union all select 'content_overrides', count(*), min(updated_at) from public.content_overrides
union all select 'leads', count(*), min(created_at) from public.leads
union all select 'lead_captures', count(*), min(first_seen_at) from public.lead_captures
union all select 'outbox_events', count(*), min(created_at) from public.outbox_events
union all select 'webhook_deliveries', count(*), min(created_at) from public.webhook_deliveries
union all select 'retention_runs', count(*), min(ran_at) from public.retention_runs;

-- 4. Release copies: how much space, how many already emptied
select count(*) as releases,
       count(*) filter (where thinned_at is not null) as emptied,
       pg_size_pretty(coalesce(sum(pg_column_size(snapshot)), 0)::bigint) as snapshot_size,
       pg_size_pretty(coalesce(max(pg_column_size(snapshot)), 0)::bigint) as biggest_snapshot
from public.content_releases;

-- 5. Deletion rules: switched on or off, and the last runs
select enabled as deletion_on, unfinished_days, enquiries_months, crm_days, audit_days from public.retention_settings;
select ran_at, dry_run, unfinished, enquiries, crm_events, note from public.retention_runs order by id desc limit 5;

-- 6. Storage buckets (the platform keeps files in Cloudflare R2, so this should be empty)
select bucket_id, count(*) as files, pg_size_pretty(coalesce(sum((metadata ->> 'size')::bigint), 0)) as size
from storage.objects group by bucket_id;

-- 7. Users and sessions (staff only; the limit is 50,000)
select (select count(*) from auth.users) as users, (select count(*) from auth.sessions) as sessions;

-- 8. Background jobs: when each last ran (keep-alive, backup, retention)
select name, last_at, now() - last_at as ago from public.system_heartbeats order by name;
