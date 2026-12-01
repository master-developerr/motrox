-- System status, retention and export tests (Phase 17). Run against the cloud DEV project only, after migration 017.
-- One transaction, rolled back at the end. A failing check raises an exception. It uses its own marked rows and never
-- counts whole tables, so real enquiries in the database cannot change the result (and nothing real is kept or lost:
-- everything below, including the removals, is rolled back).
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/system.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000c2', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000c1', 'Owner Test', 'owner', true),
  ('00000000-0000-0000-0000-0000000000c2', 'Staff Test', 'staff', true);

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
grant execute on function public.t_check(text, boolean), public.t_denied(text), public.t_error(text) to public;

-- fixtures: one old and one recent enquiry, entry and CRM event ------------------------------------------------------
insert into public.leads (client_reference, name, phone, idempotency_key_hash, created_at) values
  ('MX-AAAA0001', 'RET old', '+971500000001', 'ret-test-key-1', now() - interval '30 months'),
  ('MX-AAAA0002', 'RET new', '+971500000002', 'ret-test-key-2', now() - interval '2 days');
insert into public.lead_captures (key_hash, client_reference, phone, first_seen_at, last_seen_at) values
  ('ret-test-cap-1', 'MX-BBBB0001', '+971500000011', now() - interval '60 days', now() - interval '60 days'),
  ('ret-test-cap-2', 'MX-BBBB0002', '+971500000012', now() - interval '1 day', now() - interval '1 day');
insert into public.outbox_events (event_type, payload, created_at) values
  ('lead.created', '{"marker":"ret-old"}', now() - interval '90 days'),
  ('lead.created', '{"marker":"ret-new"}', now() - interval '1 day');

-- heartbeats -------------------------------------------------------------------------------------------------------
set local role service_role;
select public.t_check('the Worker and the backup can record that they ran', (select public.record_heartbeat('keepalive', '{"version":"abc"}')::text is not null));
select public.t_check('...and a second time replaces the first', (select public.record_heartbeat('keepalive', '{"version":"def"}')::text is not null));
reset role;
select public.t_check('there is one row per kind, holding the latest', (select count(*) = 1 and bool_and(detail ->> 'version' = 'def') from public.system_heartbeats where name = 'keepalive'));
select public.t_check('an unknown kind is refused', public.t_denied($$select public.record_heartbeat('other', '{}')$$) or public.t_error($$select public.record_heartbeat('other', '{}')$$) like '%check constraint%');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('nobody signed in can write a heartbeat (not even an owner)', public.t_denied($$select public.record_heartbeat('backup', '{}')$$));
select public.t_check('an owner can read the heartbeats', (select count(*) >= 1 from public.system_heartbeats where name = 'keepalive'));
reset role;

-- settings -----------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
-- the table's built-in defaults, not the saved values: an owner may already have chosen other periods in the System screen
select public.t_check('retention is built to start as: 30 days, 24 months, 30 days, and switched off',
  (select count(*) = 4 from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
    where d.adrelid = 'public.retention_settings'::regclass
      and ((a.attname = 'enabled' and pg_get_expr(d.adbin, d.adrelid) = 'false')
        or (a.attname = 'unfinished_days' and pg_get_expr(d.adbin, d.adrelid) = '30')
        or (a.attname = 'enquiries_months' and pg_get_expr(d.adbin, d.adrelid) = '24')
        or (a.attname = 'crm_days' and pg_get_expr(d.adbin, d.adrelid) = '30'))));
select public.t_check('an owner can change the periods', (select public.set_retention(false, 45, 18, 20)::text is not null));
select public.t_check('...they are saved, with who changed them',
  (select unfinished_days = 45 and enquiries_months = 18 and crm_days = 20 and updated_by = '00000000-0000-0000-0000-0000000000c1' from public.retention_settings));
select public.t_check('a period outside the allowed range is refused',
  public.t_denied($$select public.set_retention(false, 3, 24, 30)$$) and public.t_denied($$select public.set_retention(false, 30, 2, 30)$$)
  and public.t_denied($$select public.set_retention(false, 30, 24, 1000)$$) and public.t_denied($$select public.set_retention(false, 30, 500, 30)$$));
select public.t_check('an owner puts the starting periods back', (select public.set_retention(false, 30, 24, 30)::text is not null));
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff cannot change them, see them, or ask what would be removed',
  public.t_error($$select public.set_retention(true, 30, 24, 30)$$) = 'owner_only'
  and (select count(*) = 0 from public.retention_settings) and (select count(*) = 0 from public.retention_runs)
  and public.t_error($$select * from public.retention_preview()$$) = 'owner_only');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal1"}', true);
select public.t_check('an owner with a password only (no two-factor) can do none of it',
  public.t_error($$select public.set_retention(true, 30, 24, 30)$$) = 'owner_only' and public.t_error($$select public.system_status()$$) = 'owner_only'
  and public.t_error($$select * from public.export_leads(current_date - 5, current_date)$$) = 'owner_only' and (select count(*) = 0 from public.system_heartbeats));
reset role;
set local role anon;
select public.t_check('visitors can read and run nothing here',
  public.t_denied('select * from public.system_heartbeats') and public.t_denied('select * from public.retention_settings')
  and public.t_denied('select * from public.retention_runs') and public.t_denied($$select public.system_status()$$) and public.t_denied($$select * from public.export_leads(current_date - 5, current_date)$$));
reset role;

-- the preview: counts, never removes -----------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('the preview counts what is past its age', (select out_unfinished >= 1 and out_enquiries >= 1 and out_crm_events >= 1 from public.retention_preview()));
reset role;
select public.t_check('...and removes nothing',
  exists (select 1 from public.leads where client_reference = 'MX-AAAA0001') and exists (select 1 from public.lead_captures where key_hash = 'ret-test-cap-1')
  and exists (select 1 from public.outbox_events where payload ->> 'marker' = 'ret-old'));

-- the daily job -------------------------------------------------------------------------------------------------------
set local role service_role;
select public.t_check('with deletion switched off, the daily job only counts', (select out_removed = false and out_enquiries >= 1 from public.retention_run()));
reset role;
select public.t_check('...nothing was removed, and the count was recorded',
  exists (select 1 from public.leads where client_reference = 'MX-AAAA0001') and exists (select 1 from public.lead_captures where key_hash = 'ret-test-cap-1')
  and (select dry_run and note like 'Deletion is switched off%' from public.retention_runs order by id desc limit 1));
select public.t_check('...and the job recorded that it ran', (select (detail ->> 'removed')::boolean = false from public.system_heartbeats where name = 'retention'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('an owner switches deletion on', (select public.set_retention(true, 30, 24, 30)::text is not null));
reset role;
set local role service_role;
select public.t_check('with deletion on, the daily job removes what is past its age', (select out_removed and out_enquiries >= 1 and out_unfinished >= 1 and out_crm_events >= 1 from public.retention_run()));
reset role;
select public.t_check('...the old enquiry, entry and CRM event are gone',
  not exists (select 1 from public.leads where client_reference = 'MX-AAAA0001') and not exists (select 1 from public.lead_captures where key_hash = 'ret-test-cap-1')
  and not exists (select 1 from public.outbox_events where payload ->> 'marker' = 'ret-old'));
select public.t_check('...the recent ones are untouched',
  exists (select 1 from public.leads where client_reference = 'MX-AAAA0002') and exists (select 1 from public.lead_captures where key_hash = 'ret-test-cap-2')
  and exists (select 1 from public.outbox_events where payload ->> 'marker' = 'ret-new'));
select public.t_check('...and the run says it removed them', (select not dry_run and note = 'Removed' from public.retention_runs order by id desc limit 1));
set local role anon;
select public.t_check('a service-role call is the only way to run it', public.t_denied($$select * from public.retention_run()$$));
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('not even an owner can run the removal by hand', public.t_denied($$select * from public.retention_run()$$));
reset role;

-- the System screen -----------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('an owner gets the system status',
  (select (s ->> 'db_bytes')::bigint > 0 and (s ->> 'db_limit_bytes')::bigint = 524288000 and (s ->> 'enquiries')::integer >= 1
     and jsonb_typeof(s -> 'heartbeats') = 'array' and s ? 'crm_failed' and s ? 'enquiries_unverified' and s ? 'latest_release'
   from (select public.system_status() as s) x));
select public.t_check('an owner sees who has signed in (names, never emails)',
  (select count(*) >= 2 and bool_or(out_full_name = 'Owner Test' and out_role = 'owner') from public.staff_sign_ins()));
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff get neither', public.t_error($$select public.system_status()$$) = 'owner_only' and public.t_error($$select * from public.staff_sign_ins()$$) = 'owner_only');
reset role;

-- export --------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('an owner exports enquiries by date range',
  (select count(*) = 1 from public.export_leads(current_date - 10, current_date + 1) where out_reference = 'MX-AAAA0002' and out_name = 'RET new' and out_status = 'new'));
reset role;
select public.t_check('...the export is in the activity log: who, the dates and how many, nothing about customers',
  (select actor = '00000000-0000-0000-0000-0000000000c1' and table_name = 'leads' and row_id::integer >= 1 and changed_columns = array[(current_date - 10)::text, (current_date + 1)::text]
   from public.audit_logs where action = 'EXPORT' order by id desc limit 1));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('later pages work, and a page past the end is empty, and a page number is never logged as a new export',
  (select count(*) = 0 from public.export_leads(current_date - 10, current_date + 1, 1000) where out_reference like 'MX-AAAA%')
  and (select count(*) = 0 from public.export_leads(current_date - 10, current_date + 1, 99999)));
reset role;
select public.t_check('...only the first page was logged (one entry for the export above, none for the later pages)',
  (select count(*) = 1 from public.audit_logs where action = 'EXPORT' and actor = '00000000-0000-0000-0000-0000000000c1' and created_at >= now() - interval '1 minute'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('a day outside the data returns nothing', (select count(*) = 0 from public.export_leads(date '2020-01-01', date '2020-01-31') where out_reference like 'MX-AAAA%'));
select public.t_check('a bad range is refused (backwards, empty, or longer than ten years)',
  public.t_error($$select * from public.export_leads(current_date, current_date - 1)$$) = 'bad_range'
  and public.t_error($$select * from public.export_leads(null, current_date)$$) = 'bad_range'
  and public.t_error($$select * from public.export_leads(date '2000-01-01', current_date)$$) = 'bad_range');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff cannot export', public.t_error($$select * from public.export_leads(current_date - 5, current_date)$$) = 'owner_only');
reset role;

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
