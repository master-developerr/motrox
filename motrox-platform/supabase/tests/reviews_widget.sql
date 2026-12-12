-- Reviews widget choice tests (migration 023). Run against the cloud DEV project only.
-- One transaction, rolled back at the end. A failing check raises an exception. It sets its own values inside the
-- transaction and rolls everything back, so the real settings are never changed.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/reviews_widget.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000c2', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000c1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000c2', 'Staff', 'staff', true);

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

create table public.t_before as select meta_pixel_id, meta_enabled, ga_measurement_id, ga_enabled from public.tracking_settings where id = 1;
alter table public.t_before disable row level security;
grant select on public.t_before to public;
update public.tracking_settings set reviews_widget = 'sociablekit' where id = 1;

-- an owner switches the widget ------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('it starts on SociableKIT', (select reviews_widget = 'sociablekit' from public.tracking_settings));
select public.t_check('an owner switches to Trustindex', (select public.set_reviews_widget('trustindex')::text is not null));
select public.t_check('...it is saved, with who changed it',
  (select reviews_widget = 'trustindex' and updated_by = '00000000-0000-0000-0000-0000000000c1' from public.tracking_settings));
select public.t_check('an owner switches back to SociableKIT', (select public.set_reviews_widget('sociablekit')::text is not null));
select public.t_check('...and it is saved', (select reviews_widget = 'sociablekit' from public.tracking_settings));
select public.t_check('anything else, empty or pasted code is refused',
  public.t_error($$select public.set_reviews_widget('elfsight')$$) = 'bad_widget'
  and public.t_error($$select public.set_reviews_widget(null)$$) = 'bad_widget'
  and public.t_error($$select public.set_reviews_widget('trustindex''); drop table x;--')$$) = 'bad_widget'
  and public.t_error($$select public.set_reviews_widget('<script>')$$) = 'bad_widget');
select public.t_check('the Meta Pixel and Analytics settings are not touched by it',
  (select (s.meta_pixel_id, s.meta_enabled, s.ga_measurement_id, s.ga_enabled) is not distinct from (b.meta_pixel_id, b.meta_enabled, b.ga_measurement_id, b.ga_enabled) from public.tracking_settings s, public.t_before b));
select public.t_check('the change is in the activity log', exists (select 1 from public.audit_logs where table_name = 'tracking_settings' and action = 'UPDATE'));
reset role;

-- who may change or read it ---------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff can neither change nor read it', public.t_error($$select public.set_reviews_widget('trustindex')$$) = 'owner_only' and (select count(*) = 0 from public.tracking_settings));
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal1"}', true);
select public.t_check('an owner with a password only (no two-factor) can neither change nor read it', public.t_error($$select public.set_reviews_widget('trustindex')$$) = 'owner_only' and (select count(*) = 0 from public.tracking_settings));
reset role;
set local role anon;
select public.t_check('visitors can neither change nor read it',
  public.t_denied($$select public.set_reviews_widget('trustindex')$$) and public.t_denied('select * from public.tracking_settings'));
reset role;

-- the website build -----------------------------------------------------------------------------------------------------------------------
update public.tracking_settings set reviews_widget = 'trustindex' where id = 1;
set local role service_role;
select public.t_check('the website build is given the choice with the newest release', (select (out_snapshot -> 'tracking' ->> 'reviews_widget') = 'trustindex' from public.get_latest_release()));
select public.t_check('...next to the Meta and Analytics settings, which are still there', (select (out_snapshot -> 'tracking') ? 'meta_enabled' and (out_snapshot -> 'tracking') ? 'ga_enabled' from public.get_latest_release()));
reset role;

-- migration 024: the home page reads the choice -------------------------------------------------------------------------------------------
update public.tracking_settings set reviews_widget = 'sociablekit' where id = 1;
set local role anon;
select public.t_check('a visitor can read the one word', public.public_reviews_widget() = 'sociablekit');
select public.t_check('...but still cannot read the settings table', public.t_denied('select * from public.tracking_settings'));
reset role;
update public.tracking_settings set reviews_widget = 'trustindex' where id = 1;
set local role anon;
select public.t_check('a visitor sees Trustindex once it is chosen', public.public_reviews_widget() = 'trustindex');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated","aal":"aal1"}', true);
select public.t_check('a signed-in person can read the word too', public.public_reviews_widget() = 'trustindex');
reset role;

select name, ok from public.t_results order by 1;
rollback;
