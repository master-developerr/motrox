-- Free-plan budget guards (migration 019). Run against the cloud DEV project only, after migration 019.
-- One transaction, rolled back at the end. A failing check raises an exception. It adds its own marked rows and only looks
-- at those, so real data cannot change the result, and nothing real is kept or lost (every removal below is rolled back).
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/budget.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000e2', 'staff@test.invalid'),
  ('00000000-0000-0000-0000-0000000000e3', 'stranger@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000e1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000e2', 'Staff', 'staff', true);

create table public.t_results (name text, ok boolean);
alter table public.t_results disable row level security;
grant all on public.t_results to public;

create function public.t_check(test_name text, ok boolean) returns void
  language plpgsql as $$
begin
  insert into public.t_results values (test_name, ok);
  if ok is not true then raise exception 'FAILED: %', test_name; end if;
end $$;
create function public.t_denied(stmt text) returns boolean
  language plpgsql as $$
begin
  execute stmt;
  return false;
exception when insufficient_privilege or check_violation or not_null_violation or foreign_key_violation or unique_violation then
  return true;
end $$;
create function public.t_error(stmt text) returns text
  language plpgsql as $$
begin
  execute stmt;
  return 'no error';
exception when others then
  return sqlerrm;
end $$;
create function public.t_rows(stmt text) returns bigint
  language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function public.t_check(text, boolean), public.t_denied(text), public.t_error(text), public.t_rows(text) to public;

-- fixtures: an old and a recent activity entry; 35 old releases (9001 to 9035) -------------------------------------------------
insert into public.audit_logs (actor, action, table_name, row_id, created_at) values
  (null, 'TEST', 'budget_old', '1', now() - interval '3 days'),
  (null, 'TEST', 'budget_new', '2', now());
insert into public.content_releases (version, snapshot, note, created_at, deploy_state)
  select 9000 + g, '{"settings": {"phone_display": "x"}}'::jsonb, 'budget test', now() - interval '100 days', 'superseded' from generate_series(1, 35) g;

-- the starting values (the database may hold real settings: start from the documented ones, inside this transaction) ----------
update public.retention_settings set enabled = false, audit_days = 1 where id = 1;
-- the starting values --------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('the activity log starts at one day (the column default)',
  (select column_default = '1' from information_schema.columns where table_schema = 'public' and table_name = 'retention_settings' and column_name = 'audit_days'));
select public.t_check('...and deletion is off', (select enabled = false and audit_days = 1 from public.retention_settings));
select public.t_check('an owner can change the number of days', (select public.set_audit_days(7)::text is not null));
select public.t_check('...it is saved', (select audit_days = 7 from public.retention_settings));
select public.t_check('...and back to one day', (select public.set_audit_days(1)::text is not null));
select public.t_check('a number outside 1 to 365 is refused', public.t_denied($$select public.set_audit_days(0)$$) and public.t_denied($$select public.set_audit_days(400)$$) and public.t_denied($$select public.set_audit_days(null)$$));
select public.t_check('an owner sees what is stored and what would go',
  (select (i ->> 'audit_days')::integer = 1 and (i ->> 'audit_old')::integer >= 1 and (i ->> 'releases_to_thin')::integer >= 5
      and (i ->> 'audit_total')::integer >= 2 and (i ->> 'snapshot_bytes')::bigint > 0 and (i ->> 'deletion_on')::boolean = false
   from (select public.budget_info() as i) x));
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff can neither change it nor look', public.t_error($$select public.set_audit_days(3)$$) = 'owner_only' and public.t_error($$select public.budget_info()$$) = 'owner_only');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated","aal":"aal1"}', true);
select public.t_check('an owner with a password only (no two-factor) can do neither', public.t_error($$select public.set_audit_days(3)$$) = 'owner_only' and public.t_error($$select public.budget_info()$$) = 'owner_only');
reset role;
set local role anon;
select public.t_check('visitors can do neither', public.t_denied($$select public.set_audit_days(3)$$) and public.t_denied($$select public.budget_info()$$));
reset role;

-- deletion switched off: counted, nothing removed --------------------------------------------------------------------------------
set local role service_role;
select public.t_check('the daily job runs with deletion off', (select out_removed = false from public.retention_run()));
reset role;
select public.t_check('...the old activity entry and the old release copies are all still there',
  exists (select 1 from public.audit_logs where table_name = 'budget_old')
  and (select count(*) = 35 from public.content_releases where version between 9001 and 9035 and thinned_at is null and snapshot <> '{}'::jsonb));

-- deletion switched on ---------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('an owner switches deletion on', (select public.set_retention(true, 30, 24, 30)::text is not null));
reset role;
set local role service_role;
select public.t_check('the daily job now removes', (select out_removed from public.retention_run()));
reset role;
select public.t_check('...the old activity entry is gone and the recent one is kept',
  not exists (select 1 from public.audit_logs where table_name = 'budget_old') and exists (select 1 from public.audit_logs where table_name = 'budget_new'));
select public.t_check('...the five oldest release copies were emptied and marked, with their row and note kept',
  (select count(*) = 5 and bool_and(snapshot = '{}'::jsonb and note = 'budget test') from public.content_releases where version between 9001 and 9005 and thinned_at is not null));
select public.t_check('...the newest 30 are untouched', (select count(*) = 30 from public.content_releases where version between 9006 and 9035 and thinned_at is null and snapshot <> '{}'::jsonb));
select public.t_check('...the starting point (release 1) is untouched', (select thinned_at is null and snapshot <> '{}'::jsonb from public.content_releases where version = 1));
select public.t_check('...the job recorded what it did', (select (detail ->> 'audit_logs')::integer >= 1 and (detail ->> 'releases_thinned')::integer >= 5 from public.system_heartbeats where name = 'retention'));
set local role service_role;
select public.t_check('a second daily run thins nothing more', (select out_removed from public.retention_run()));
reset role;
select public.t_check('...still exactly the same five', (select count(*) = 5 from public.content_releases where thinned_at is not null and version between 9001 and 9035));

-- restore ----------------------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('restoring a thinned release is refused with a clear reason', public.t_error($$select public.restore_release(9001)$$) = 'release_thinned');
select public.t_check('...and nothing changed because of the attempt', (select count(*) = 0 from public.content_releases where restored_from = 9001));
select public.t_check('restoring a kept release still works', (select out_version > 9035 from public.restore_release(1)));
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff still cannot restore', public.t_error($$select public.restore_release(1)$$) = 'owner_only');
reset role;
set local role anon;
select public.t_check('visitors cannot restore, and cannot reach the real restore function', public.t_denied($$select public.restore_release(1)$$) and public.t_denied($$select private.restore_release_core(1)$$));
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('not even an owner can call the real restore function directly', public.t_denied($$select private.restore_release_core(9001)$$));
reset role;

-- access requests: at most five a day -----------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e3","role":"authenticated","aal":"aal1","email":"stranger@test.invalid"}', true);
select public.t_check('request 1', public.t_rows($$insert into public.access_requests (full_name) values ('S One')$$) = 1);
select public.t_check('withdrawn 1', public.t_rows($$update public.access_requests set status = 'withdrawn' where status = 'pending'$$) = 1);
select public.t_check('request 2', public.t_rows($$insert into public.access_requests (full_name) values ('S Two')$$) = 1);
select public.t_check('withdrawn 2', public.t_rows($$update public.access_requests set status = 'withdrawn' where status = 'pending'$$) = 1);
select public.t_check('request 3', public.t_rows($$insert into public.access_requests (full_name) values ('S Three')$$) = 1);
select public.t_check('withdrawn 3', public.t_rows($$update public.access_requests set status = 'withdrawn' where status = 'pending'$$) = 1);
select public.t_check('request 4', public.t_rows($$insert into public.access_requests (full_name) values ('S Four')$$) = 1);
select public.t_check('withdrawn 4', public.t_rows($$update public.access_requests set status = 'withdrawn' where status = 'pending'$$) = 1);
select public.t_check('request 5', public.t_rows($$insert into public.access_requests (full_name) values ('S Five')$$) = 1);
select public.t_check('withdrawn 5', public.t_rows($$update public.access_requests set status = 'withdrawn' where status = 'pending'$$) = 1);
select public.t_check('the sixth request in a day is refused', public.t_error($$insert into public.access_requests (full_name) values ('S Six')$$) = 'too_many_requests');
reset role;

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
