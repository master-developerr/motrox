-- Export tests (migration 020): unfinished entries and the advertising audience list. Run against the cloud DEV project only.
-- One transaction, rolled back at the end. A failing check raises an exception. It uses its own marked rows (names starting
-- "EXP "), never counts whole tables, and everything is rolled back.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/export.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000f2', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000f1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000f2', 'Staff', 'staff', true);

create table public.t_results (name text, ok boolean);
alter table public.t_results disable row level security;
grant all on public.t_results to public;
create function public.t_check(test_name text, ok boolean) returns void
  language plpgsql as $$
begin
  insert into public.t_results values (test_name, ok);
  if ok is not true then raise exception 'FAILED: %', test_name; end if;
end $$;
create function public.t_error(stmt text) returns text
  language plpgsql as $$
begin
  execute stmt;
  return 'no error';
exception when others then
  return sqlerrm;
end $$;
create function public.t_denied(stmt text) returns boolean
  language plpgsql as $$
begin
  execute stmt;
  return false;
exception when insufficient_privilege then
  return true;
end $$;
grant execute on function public.t_check(text, boolean), public.t_error(text), public.t_denied(text) to public;

-- fixtures: enquiries (two from the same person), unfinished entries (one old, one with an IP address) ---------------------------
insert into public.leads (client_reference, name, phone, email, idempotency_key_hash, created_at) values
  ('MX-EEEE0001', 'EXP Sara', '+971500000101', 'Sara@Example.com', 'exp-test-1', now() - interval '3 days'),
  ('MX-EEEE0002', 'EXP Sara again', '+971 50 000 0101', 'sara@example.com', 'exp-test-2', now() - interval '1 day'),
  ('MX-EEEE0003', 'EXP Omar', '+971500000103', null, 'exp-test-3', now() - interval '2 days'),
  ('MX-EEEE0004', 'EXP Old', '+971500000104', null, 'exp-test-4', now() - interval '400 days');
insert into public.lead_captures (key_hash, client_reference, name, phone, ip_address, source_page, first_seen_at, last_seen_at) values
  ('exp-cap-1', 'MX-EEEE0011', 'EXP Typed', '+971500000111', '203.0.113.9', '/offer/', now() - interval '2 days', now() - interval '2 days'),
  ('exp-cap-2', 'MX-EEEE0012', 'EXP Typed old', '+971500000112', '203.0.113.10', '/', now() - interval '400 days', now() - interval '400 days');

-- unfinished entries ----------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('an owner exports unfinished entries by date range, with no IP address in the result',
  (select count(*) = 1 and bool_and(out_name = 'EXP Typed' and out_source_page = '/offer/' and out_status = 'unfinished')
     from public.export_captures(current_date - 10, current_date + 1) where out_name like 'EXP %')
  and not exists (select 1 from information_schema.routines r join information_schema.parameters p on p.specific_name = r.specific_name
                  where r.routine_name = 'export_captures' and r.routine_schema = 'public' and p.parameter_mode = 'OUT' and p.parameter_name ilike '%ip%'));
reset role;
select public.t_check('...it is in the activity log: who, the dates and how many, nothing about the people',
  (select actor = '00000000-0000-0000-0000-0000000000f1' and table_name = 'lead_captures' and row_id::integer >= 1 and changed_columns = array[(current_date - 10)::text, (current_date + 1)::text]
   from public.audit_logs where action = 'EXPORT' and table_name = 'lead_captures' order by id desc limit 1));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('a later page is empty and is not logged as a new export',
  (select count(*) = 0 from public.export_captures(current_date - 10, current_date + 1, 1000) where out_name like 'EXP %'));
reset role;
select public.t_check('...only the first page was logged', (select count(*) = 1 from public.audit_logs where action = 'EXPORT' and table_name = 'lead_captures' and actor = '00000000-0000-0000-0000-0000000000f1'));

-- the audience list -------------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('the audience list has one row per person: the same person twice becomes one, with the newest name',
  (select count(*) = 1 and bool_and(out_email = 'sara@example.com' and out_name = 'EXP Sara again') from public.export_audience(current_date - 10, current_date + 1) where out_name like 'EXP Sara%'));
select public.t_check('...a person with only a phone is kept, and one outside the dates is not',
  (select count(*) = 1 from public.export_audience(current_date - 10, current_date + 1) where out_name = 'EXP Omar')
  and (select count(*) = 0 from public.export_audience(current_date - 10, current_date + 1) where out_name = 'EXP Old'));
reset role;
select public.t_check('...the audience export is in the activity log too',
  (select actor = '00000000-0000-0000-0000-0000000000f1' and table_name = 'audience' and row_id::integer >= 2 from public.audit_logs where action = 'EXPORT' and table_name = 'audience' order by id desc limit 1));

-- who may export ----------------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('a backwards, empty or ten-year-plus range is refused',
  public.t_error($$select * from public.export_captures(current_date, current_date - 1)$$) = 'bad_range'
  and public.t_error($$select * from public.export_audience(null, current_date)$$) = 'bad_range'
  and public.t_error($$select * from public.export_audience(date '2000-01-01', current_date)$$) = 'bad_range');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff can export neither',
  public.t_error($$select * from public.export_captures(current_date - 5, current_date)$$) = 'owner_only'
  and public.t_error($$select * from public.export_audience(current_date - 5, current_date)$$) = 'owner_only');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated","aal":"aal1"}', true);
select public.t_check('an owner with a password only (no two-factor) can export neither',
  public.t_error($$select * from public.export_captures(current_date - 5, current_date)$$) = 'owner_only'
  and public.t_error($$select * from public.export_audience(current_date - 5, current_date)$$) = 'owner_only');
reset role;
set local role anon;
select public.t_check('visitors can export neither',
  public.t_denied($$select * from public.export_captures(current_date - 5, current_date)$$) and public.t_denied($$select * from public.export_audience(current_date - 5, current_date)$$));
reset role;

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
