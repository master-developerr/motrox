-- Migration 011: let the admin panel hear about changes instead of asking every few seconds.
--
-- Supabase Realtime sends a "something changed" message for each table listed in the supabase_realtime
-- publication. The admin screens listen for it and reload only then. What each staff member may see is
-- still decided by the row rules (RLS) and the 2FA rule: Realtime checks them for every listener, so a
-- visitor or a staff member without 2FA receives nothing. The admin uses the message only as a signal and
-- then runs its normal query.
--
-- webhook_endpoints is deliberately NOT published: it holds the signing secret, and Realtime sends whole rows
-- (it does not apply column-level permissions). A test (supabase/tests/crm.sql) keeps it out.
--
-- Guarded so it also runs on a plain Postgres (the CI test database has no Realtime publication).

do $do$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'supabase_realtime publication not found; skipping';
    return;
  end if;
  foreach t in array array['leads', 'lead_captures', 'webhook_deliveries'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'webhook_endpoints') then
    alter publication supabase_realtime drop table public.webhook_endpoints;
  end if;
end
$do$;
