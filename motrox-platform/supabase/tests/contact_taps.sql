-- Contact taps tests (migration 025). Run against the cloud DEV project only.
-- One transaction, rolled back at the end. A failing check raises an exception. Before migration 025 is applied for real, run this with
-- the migration's SQL pasted right after the first "begin;" (so it is applied inside the transaction and rolled back with it).
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/contact_taps.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000d1', 'Staff', 'staff', true);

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

-- the API writes taps ---------------------------------------------------------------------------------------------------------------------
set local role service_role;
select public.t_check('a phone tap is stored', public.record_tap('{"kind":"phone","location":"footer","page":"index.html","device":"mobile","ip_address":"203.0.113.1","country":"AE","gclid":"g1","utm_campaign":"c1"}'::jsonb));
select public.t_check('a WhatsApp tap from another visitor is stored', public.record_tap('{"kind":"whatsapp","page":"landing/index.html","ip_address":"203.0.113.2"}'::jsonb));
select public.t_check('the same tap reported twice within 5 seconds is ignored', not public.record_tap('{"kind":"phone","page":"index.html","ip_address":"203.0.113.1"}'::jsonb));
select public.t_check('a different button from the same visitor is stored', public.record_tap('{"kind":"whatsapp","page":"index.html","ip_address":"203.0.113.1"}'::jsonb));
select public.t_check('any other kind is refused', not public.record_tap('{"kind":"email","ip_address":"203.0.113.3"}'::jsonb));
select public.t_check('a missing kind is refused', not public.record_tap('{"ip_address":"203.0.113.3"}'::jsonb));
reset role;
select public.t_check('what was stored is right (device, campaign, IP, country)',
  (select device = 'mobile' and gclid = 'g1' and utm_campaign = 'c1' and ip_address = '203.0.113.1' and country = 'AE' and location = 'footer' from public.contact_taps where kind = 'phone' limit 1));
select public.t_check('a missing device is a computer', (select device = 'desktop' from public.contact_taps where ip_address = '203.0.113.2'));
select public.t_check('exactly 3 rows exist', (select count(*) = 3 from public.contact_taps));

-- the hourly limit: one IP can add at most 60 taps an hour ---------------------------------------------------------------------------------
insert into public.contact_taps (kind, page, ip_address, created_at)
  select 'phone', 'p' || g, '198.51.100.9', now() - interval '10 minutes' from generate_series(1, 60) g;
set local role service_role;
select public.t_check('the 61st tap in an hour from one IP is ignored', not public.record_tap('{"kind":"whatsapp","page":"new.html","ip_address":"198.51.100.9"}'::jsonb));
select public.t_check('another IP is not affected', public.record_tap('{"kind":"whatsapp","page":"new.html","ip_address":"198.51.100.10"}'::jsonb));
reset role;

-- who may read taps -----------------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('signed-in staff can read the taps', (select count(*) > 0 from public.contact_taps));
select public.t_check('staff cannot write taps directly', public.t_denied($$insert into public.contact_taps (kind) values ('phone')$$) and public.t_denied($$delete from public.contact_taps$$));
select public.t_check('staff cannot call the writer', public.t_denied($$select public.record_tap('{"kind":"phone"}'::jsonb)$$));
select public.t_check('the summary has 6 rows (3 periods x 2 buttons)', (select count(*) = 6 from public.tap_summary()));
select public.t_check('today: 61 phone taps (1 + the 60 test rows) of which 1 from a Google ad',
  (select out_total = 61 and out_from_ads = 1 from public.tap_summary() where out_period = 'today' and out_kind = 'phone'));
select public.t_check('30 days has at least as many as today', (select s30.out_total >= s1.out_total from public.tap_summary() s30, public.tap_summary() s1 where s30.out_period = '30d' and s30.out_kind = 'phone' and s1.out_period = 'today' and s1.out_kind = 'phone'));
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
select public.t_check('staff with a password only (no two-factor) cannot read the taps', (select count(*) = 0 from public.contact_taps));
select public.t_check('...nor the summary', public.t_error($$select * from public.tap_summary()$$) = 'staff_only');
reset role;

set local role anon;
select public.t_check('visitors can neither read nor write taps nor call anything',
  public.t_denied('select * from public.contact_taps')
  and public.t_denied($$select public.record_tap('{"kind":"phone"}'::jsonb)$$)
  and public.t_denied('select * from public.tap_summary()'));
reset role;

select name, ok from public.t_results order by 1;
rollback;
