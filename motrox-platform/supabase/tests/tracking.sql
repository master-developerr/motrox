-- Meta Pixel settings tests (migration 021). Run against the cloud DEV project only.
-- One transaction, rolled back at the end. A failing check raises an exception. It sets its own values inside the
-- transaction and rolls everything back, so the real settings are never changed.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/tracking.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000a2', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000a1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000a2', 'Staff', 'staff', true);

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

update public.tracking_settings set meta_pixel_id = null, meta_enabled = false, meta_wait_consent = false, meta_test_event_code = null where id = 1;

-- an owner sets the pixel --------------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('the pixel starts off, with no id and no wait for consent', (select not meta_enabled and meta_pixel_id is null and not meta_wait_consent from public.tracking_settings));
select public.t_check('an owner turns the pixel on', (select public.set_meta_pixel('1234567890123456', true, false, 'TEST12345')::text is not null));
select public.t_check('...the id, switches and test code are saved, with who changed them',
  (select meta_pixel_id = '1234567890123456' and meta_enabled and not meta_wait_consent and meta_test_event_code = 'TEST12345' and updated_by = '00000000-0000-0000-0000-0000000000a1' from public.tracking_settings));
select public.t_check('an owner can ask the pixel to wait for the Accept button', (select public.set_meta_pixel('1234567890123456', true, true, null)::text is not null));
select public.t_check('...and it is saved (the test code is cleared)', (select meta_wait_consent and meta_test_event_code is null from public.tracking_settings));
select public.t_check('a bad id, a missing id when switched on, and a bad test code are refused',
  public.t_error($$select public.set_meta_pixel('12ab', true, false, null)$$) = 'bad_pixel_id'
  and public.t_error($$select public.set_meta_pixel('123', false, false, null)$$) = 'bad_pixel_id'
  and public.t_error($$select public.set_meta_pixel(null, true, false, null)$$) = 'pixel_id_required'
  and public.t_error($$select public.set_meta_pixel('1234567890123456', true, false, 'nope')$$) = 'bad_test_code'
  and public.t_error($$select public.set_meta_pixel('<script>', true, false, null)$$) = 'bad_pixel_id');
select public.t_check('an owner can remove the pixel', (select public.set_meta_pixel(null, false, false, null)::text is not null));
select public.t_check('...and it is gone', (select meta_pixel_id is null and not meta_enabled from public.tracking_settings));
select public.t_check('the change is in the activity log', exists (select 1 from public.audit_logs where table_name = 'tracking_settings' and action = 'UPDATE'));
reset role;

-- who may change or read it --------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff can neither change nor read it', public.t_error($$select public.set_meta_pixel('1234567890123456', true, false, null)$$) = 'owner_only' and (select count(*) = 0 from public.tracking_settings));
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select public.t_check('an owner with a password only (no two-factor) can neither change nor read it', public.t_error($$select public.set_meta_pixel('1234567890123456', true, false, null)$$) = 'owner_only' and (select count(*) = 0 from public.tracking_settings));
reset role;
set local role anon;
select public.t_check('visitors can neither change nor read it, nor read the Worker configuration',
  public.t_denied($$select public.set_meta_pixel('1234567890123456', true, false, null)$$) and public.t_denied('select * from public.tracking_settings') and public.t_denied('select * from public.get_tracking_config()'));
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('not even an owner can read the Worker configuration (it carries the test code)', public.t_denied('select * from public.get_tracking_config()'));
reset role;

-- the Worker and the website build --------------------------------------------------------------------------------------------------------------
update public.tracking_settings set meta_pixel_id = '1234567890123456', meta_enabled = true, meta_wait_consent = true, meta_test_event_code = 'TEST999' where id = 1;
set local role service_role;
select public.t_check('the Worker reads the id, on/off and test code', (select out_pixel_id = '1234567890123456' and out_enabled and out_test_event_code = 'TEST999' from public.get_tracking_config()));
select public.t_check('the website build gets the pixel settings with the newest release, and never the test code',
  (select out_snapshot -> 'tracking' @> '{"meta_pixel_id": "1234567890123456", "meta_enabled": true, "meta_wait_consent": true}'::jsonb
      and out_snapshot ? 'schema' and not (out_snapshot::text like '%TEST999%') from public.get_latest_release()));
select public.t_check('the Worker can record the result of a server-side send', (select public.record_heartbeat('meta_capi', '{"ok":true,"status":200}')::text is not null));
reset role;
select public.t_check('...and it is stored once, with the detail', (select count(*) = 1 and bool_and((detail ->> 'status') = '200') from public.system_heartbeats where name = 'meta_capi'));
select public.t_check('an unknown heartbeat name is still refused', public.t_error($$select public.record_heartbeat('other', '{}')$$) like '%check constraint%' or public.t_error($$select public.record_heartbeat('other', '{}')$$) like '%violates%');
select public.t_check('a pixel id that is not digits cannot be stored even directly',
  public.t_error($$update public.tracking_settings set meta_pixel_id = 'abc' where id = 1$$) like '%check constraint%'
  and public.t_error($$update public.tracking_settings set meta_pixel_id = null, meta_enabled = true where id = 1$$) like '%check constraint%');

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
