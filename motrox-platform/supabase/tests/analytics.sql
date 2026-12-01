-- Google Analytics settings tests (migration 022). Run against the cloud DEV project only.
-- One transaction, rolled back at the end. A failing check raises an exception. It sets its own values inside the
-- transaction and rolls everything back, so the real settings are never changed.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/analytics.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000b1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000b2', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000b1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000b2', 'Staff', 'staff', true);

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

update public.tracking_settings set ga_measurement_id = null, ga_enabled = false, ga_wait_consent = false where id = 1;

-- an owner sets Google Analytics -------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('it starts off, with no id and no wait for consent', (select not ga_enabled and ga_measurement_id is null and not ga_wait_consent from public.tracking_settings));
select public.t_check('an owner turns it on', (select public.set_google_analytics('G-ABC123XYZ9', true, false)::text is not null));
select public.t_check('...the id and switches are saved, with who changed them',
  (select ga_measurement_id = 'G-ABC123XYZ9' and ga_enabled and not ga_wait_consent and updated_by = '00000000-0000-0000-0000-0000000000b1' from public.tracking_settings));
select public.t_check('an owner can ask it to wait for the Accept button', (select public.set_google_analytics('G-ABC123XYZ9', true, true)::text is not null));
select public.t_check('...and it is saved', (select ga_wait_consent from public.tracking_settings));
select public.t_check('a bad id, a missing id when switched on, and pasted code are refused',
  public.t_error($$select public.set_google_analytics('UA-12345-1', true, false)$$) = 'bad_measurement_id'
  and public.t_error($$select public.set_google_analytics('G-abc', true, false)$$) = 'bad_measurement_id'
  and public.t_error($$select public.set_google_analytics('G-ABC123XYZ9''); alert(1);//', true, false)$$) = 'bad_measurement_id'
  and public.t_error($$select public.set_google_analytics('<script>', false, false)$$) = 'bad_measurement_id'
  and public.t_error($$select public.set_google_analytics(null, true, false)$$) = 'measurement_id_required');
select public.t_check('the Meta Pixel settings are not touched by it', (select meta_pixel_id is null and not meta_enabled from public.tracking_settings));
select public.t_check('an owner can remove it', (select public.set_google_analytics(null, false, false)::text is not null));
select public.t_check('...and it is gone', (select ga_measurement_id is null and not ga_enabled from public.tracking_settings));
select public.t_check('the change is in the activity log', exists (select 1 from public.audit_logs where table_name = 'tracking_settings' and action = 'UPDATE'));
reset role;

-- who may change or read it --------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff can neither change nor read it', public.t_error($$select public.set_google_analytics('G-ABC123XYZ9', true, false)$$) = 'owner_only' and (select count(*) = 0 from public.tracking_settings));
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated","aal":"aal1"}', true);
select public.t_check('an owner with a password only (no two-factor) can neither change nor read it', public.t_error($$select public.set_google_analytics('G-ABC123XYZ9', true, false)$$) = 'owner_only' and (select count(*) = 0 from public.tracking_settings));
reset role;
set local role anon;
select public.t_check('visitors can neither change nor read it',
  public.t_denied($$select public.set_google_analytics('G-ABC123XYZ9', true, false)$$) and public.t_denied('select * from public.tracking_settings'));
reset role;

-- the website build ------------------------------------------------------------------------------------------------------------------------
update public.tracking_settings set ga_measurement_id = 'G-ABC123XYZ9', ga_enabled = true, ga_wait_consent = true,
  meta_pixel_id = '1234567890123456', meta_enabled = true, meta_wait_consent = false, meta_test_event_code = 'TEST999' where id = 1;
set local role service_role;
select public.t_check('the website build gets the Google Analytics settings with the newest release, next to the Meta Pixel settings, and never the test code',
  (select out_snapshot -> 'tracking' @> '{"ga_measurement_id": "G-ABC123XYZ9", "ga_enabled": true, "ga_wait_consent": true, "meta_pixel_id": "1234567890123456", "meta_enabled": true}'::jsonb
      and out_snapshot ? 'schema' and not (out_snapshot::text like '%TEST999%') from public.get_latest_release()));
reset role;
select public.t_check('an id that is not a measurement id cannot be stored even directly',
  public.t_error($$update public.tracking_settings set ga_measurement_id = 'abc' where id = 1$$) like '%check constraint%'
  and public.t_error($$update public.tracking_settings set ga_measurement_id = null, ga_enabled = true where id = 1$$) like '%check constraint%');

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
