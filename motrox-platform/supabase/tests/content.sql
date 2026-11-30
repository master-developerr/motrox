-- Content management tests (Phase 13, stages 13.0 and 13.1). Run against the cloud DEV project only, after migration 012.
-- One transaction, rolled back at the end. A failing check raises an exception.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/content.sql

begin;

-- The database may hold real work (published releases, draft edits). This test starts from the starting point:
-- release 1 only and no draft edits. It all happens inside this transaction, which is rolled back at the end.
delete from public.content_overrides where true;
delete from public.content_releases where version > 1;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000d2', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000d1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000d2', 'Staff', 'staff', true);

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
exception when insufficient_privilege or check_violation or not_null_violation or foreign_key_violation then
  return true;
end $$;
create function public.t_fails(stmt text) returns boolean
  language plpgsql as $$
begin
  execute stmt;
  return false;
exception when others then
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
grant execute on function public.t_check(text, boolean), public.t_denied(text), public.t_fails(text),
  public.t_error(text), public.t_rows(text) to public;

-- the starting point is exactly today's website -------------------------------------------------------------
select public.t_check('the draft starts with the numbers and address the site shows today',
  (select phone_display = '+971 4 491 8009' and whatsapp_display = '+971 58 588 2654'
      and email = 'info@motroxauto.ae' and address_line = '19 Street, Al Quoz Industrial Area 1'
      and hours is null and company_legal_name is null and trade_licence is null
   from public.site_settings));
select public.t_check('there is exactly one settings row, and it cannot be a second',
  (select count(*) = 1 from public.site_settings)
  and public.t_fails($$insert into public.site_settings (id, phone_display, whatsapp_display, email, address_line) values (2, '+971 4 000 0000', '+971 5 000 0000', 'a@b.co', 'Somewhere 1')$$));
select public.t_check('release 1 is the starting point, already live',
  (select version = 1 and deploy_state = 'ready' and created_by is null and snapshot -> 'settings' ->> 'phone_display' = '+971 4 491 8009'
   from public.content_releases where version = 1));

-- staff edit the draft ---------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff read the draft and the releases',
  (select count(*) = 1 from public.site_settings) and (select count(*) = 1 from public.content_releases));
select public.t_check('staff change the phone number',
  public.t_rows($$update public.site_settings set phone_display = '+971 4 555 0100' where id = 1$$) = 1);
select public.t_check('the change is stamped with who made it',
  (select updated_by = '00000000-0000-0000-0000-0000000000d2' from public.site_settings));
select public.t_check('staff cannot fake who made the change or when', public.t_denied($$update public.site_settings set updated_by = null where id = 1$$)
  and public.t_denied($$update public.site_settings set updated_at = now() where id = 1$$));
select public.t_check('a phone number must look like a phone number', public.t_denied($$update public.site_settings set phone_display = 'call us' where id = 1$$)
  and public.t_denied($$update public.site_settings set phone_display = '+971' where id = 1$$)
  and public.t_denied($$update public.site_settings set whatsapp_display = '0585882654' where id = 1$$));
select public.t_check('an email must look like an email', public.t_denied($$update public.site_settings set email = 'not an email' where id = 1$$));
select public.t_check('the address cannot carry markup or quotes', public.t_denied($$update public.site_settings set address_line = '<b>19 Street</b>' where id = 1$$)
  and public.t_denied($$update public.site_settings set address_line = '19 "Street"' where id = 1$$)
  and public.t_denied($$update public.site_settings set address_line = 'A & B Street 1' where id = 1$$));
select public.t_check('company and licence cannot carry markup', public.t_denied($$update public.site_settings set company_legal_name = '<script>x</script>' where id = 1$$)
  and public.t_denied($$update public.site_settings set trade_licence = '<1>' where id = 1$$));
select public.t_check('opening hours need all seven days', public.t_denied($$update public.site_settings set hours = '{"mon": {"closed": true}}'::jsonb where id = 1$$));
select public.t_check('opening hours must open before they close', public.t_denied(
  $$update public.site_settings set hours = '{"mon":{"open":"18:00","close":"09:00"},"tue":{"closed":true},"wed":{"closed":true},"thu":{"closed":true},"fri":{"closed":true},"sat":{"closed":true},"sun":{"closed":true}}'::jsonb where id = 1$$));
select public.t_check('opening hours must be real times', public.t_denied(
  $$update public.site_settings set hours = '{"mon":{"open":"9am","close":"6pm"},"tue":{"closed":true},"wed":{"closed":true},"thu":{"closed":true},"fri":{"closed":true},"sat":{"closed":true},"sun":{"closed":true}}'::jsonb where id = 1$$));
select public.t_check('valid opening hours, company and licence are accepted', public.t_rows(
  $$update public.site_settings set hours = '{"mon":{"open":"09:00","close":"19:00"},"tue":{"open":"09:00","close":"19:00"},"wed":{"open":"09:00","close":"19:00"},"thu":{"open":"09:00","close":"19:00"},"fri":{"open":"09:00","close":"19:00"},"sat":{"open":"09:00","close":"17:00"},"sun":{"closed":true}}'::jsonb,
      company_legal_name = 'Motrox Automotive Co. L.L.C', trade_licence = '123456' where id = 1$$) = 1);
select public.t_check('staff cannot add or delete settings rows', public.t_denied(
  $$insert into public.site_settings (id, phone_display, whatsapp_display, email, address_line) values (3, '+971 4 000 0000', '+971 5 000 0000', 'a@b.co', 'Somewhere 1')$$)
  and public.t_denied($$delete from public.site_settings$$));
select public.t_check('the draft now differs from what is live', public.content_has_changes());
select public.t_check('staff cannot publish, restore or retry (owners only)',
  public.t_error($$select * from public.publish_release('x')$$) = 'owner_only'
  and public.t_error($$select * from public.restore_release(1)$$) = 'owner_only'
  and public.t_error($$select public.retry_release_deploy(1)$$) = 'owner_only');
select public.t_check('staff cannot write releases directly', public.t_denied($$insert into public.content_releases (version, snapshot) values (99, '{}'::jsonb)$$)
  and public.t_denied($$update public.content_releases set note = 'x'$$) and public.t_denied($$delete from public.content_releases$$));
select public.t_check('staff cannot call the Worker functions',
  public.t_denied('select * from public.get_latest_release()') and public.t_denied('select * from public.claim_release_deploy()')
  and public.t_denied($$select public.set_release_deploy(1, 'ready', null)$$));
reset role;

-- without a second factor nothing works ----------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
select public.t_check('an owner signed in with a password only sees nothing and can do nothing',
  (select count(*) = 0 from public.site_settings) and (select count(*) = 0 from public.content_releases)
  and public.t_rows($$update public.site_settings set email = 'x@example.com' where id = 1$$) = 0
  and not public.content_has_changes()
  and public.t_error($$select * from public.publish_release('x')$$) = 'owner_only');
reset role;

-- strangers --------------------------------------------------------------------------------------------------
set local role anon;
select public.t_check('visitors read and run nothing', public.t_denied('select * from public.site_settings')
  and public.t_denied('select * from public.content_releases')
  and public.t_denied($$select * from public.publish_release('x')$$)
  and public.t_denied('select public.content_has_changes()')
  and public.t_denied('select * from public.get_latest_release()'));
reset role;

-- the owner publishes, restores, and is rate limited ---------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('owner publishes: release 2 with the staff edits',
  (select out_version = 2 from public.publish_release('  New phone and hours  ')));
select public.t_check('release 2 holds the new values, a trimmed note, who made it, and waits for a build',
  (select snapshot -> 'settings' ->> 'phone_display' = '+971 4 555 0100'
      and snapshot -> 'settings' -> 'hours' -> 'sat' ->> 'close' = '17:00'
      and snapshot -> 'settings' ->> 'company_legal_name' = 'Motrox Automotive Co. L.L.C'
      and snapshot ->> 'schema' = '1'
      and not (snapshot -> 'settings' ? 'updated_by') and not (snapshot -> 'settings' ? 'id')
      and note = 'New phone and hours' and created_by = '00000000-0000-0000-0000-0000000000d1' and deploy_state = 'pending'
   from public.content_releases where version = 2));
select public.t_check('right after publishing there is nothing unpublished', not public.content_has_changes());
select public.t_check('release 1 is untouched', (select snapshot -> 'settings' ->> 'phone_display' = '+971 4 491 8009' from public.content_releases where version = 1));
select public.t_check('owner edits the draft again', public.t_rows($$update public.site_settings set phone_display = '+971 4 999 0000' where id = 1$$) = 1);
select public.t_check('...and it shows as unpublished', public.content_has_changes());
select public.t_check('owner restores release 1: a new release 3 is made from it',
  (select out_version = 3 from public.restore_release(1)));
select public.t_check('the draft is back to the original values, hours and company cleared',
  (select phone_display = '+971 4 491 8009' and hours is null and company_legal_name is null and trade_licence is null from public.site_settings));
select public.t_check('release 3 is a copy of release 1 and says where it came from',
  (select r3.snapshot = r1.snapshot and r3.restored_from = 1 and r3.note = 'Restored release 1'
   from public.content_releases r3, public.content_releases r1 where r3.version = 3 and r1.version = 1));
select public.t_check('after a restore nothing is unpublished', not public.content_has_changes());
select public.t_check('restoring a release that does not exist fails', public.t_error($$select * from public.restore_release(999)$$) = 'release_not_found');
select public.t_check('owner cannot write releases directly either', public.t_denied($$insert into public.content_releases (version, snapshot) values (99, '{}'::jsonb)$$)
  and public.t_denied($$update public.content_releases set note = 'x'$$) and public.t_denied($$delete from public.content_releases$$));
select public.t_check('publish 4', (select out_version = 4 from public.publish_release('a')));
select public.t_check('publish 5', (select out_version = 5 from public.publish_release('b')));
select public.t_check('publish 6', (select out_version = 6 from public.publish_release('c')));
select public.t_check('publish 7 (the sixth in the hour)', (select out_version = 7 from public.publish_release('d')));
select public.t_check('the seventh in an hour is refused, publish and restore alike',
  public.t_error($$select * from public.publish_release('e')$$) = 'publish_rate_limited'
  and public.t_error($$select * from public.restore_release(1)$$) = 'publish_rate_limited');
reset role;

-- the Worker and the build -----------------------------------------------------------------------------------
set local role service_role;
select public.t_check('the build reads the newest release', (select out_version = 7 from public.get_latest_release()));
select public.t_check('the Worker is handed the newest waiting release', (select out_version = 7 from public.claim_release_deploy()));
select public.t_check('a second claim straight after gets nothing', (select count(*) = 0 from public.claim_release_deploy()));
select public.t_check('a bad state is refused', public.t_fails($$select public.set_release_deploy(7, 'pending', null)$$));
reset role;
select public.t_check('older waiting releases were retired, the claimed one is requested',
  (select count(*) = 5 from public.content_releases where version between 2 and 6 and deploy_state = 'superseded')
  and (select deploy_state = 'requested' from public.content_releases where version = 7));
set local role service_role;
select public.t_check('the build reports a failure with a reason', (select public.set_release_deploy(7, 'failed', 'The SEO check stopped the build')::text is not null));
reset role;
select public.t_check('...which is kept', (select deploy_state = 'failed' and deploy_message = 'The SEO check stopped the build' from public.content_releases where version = 7));

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('owner asks for the failed build to be tried again', (select public.retry_release_deploy(7)::text is not null));
select public.t_check('...it is waiting again', (select deploy_state = 'pending' and deploy_message is null from public.content_releases where version = 7));
reset role;
set local role service_role;
select public.t_check('the Worker picks it up again', (select out_version = 7 from public.claim_release_deploy()));
select public.t_check('the build succeeds', (select public.set_release_deploy(7, 'ready', null)::text is not null));
reset role;
select public.t_check('release 7 is live', (select deploy_state = 'ready' from public.content_releases where version = 7));

-- a newer build retires older ones that never reported -------------------------------------------------------
insert into public.content_releases (version, snapshot, created_by, deploy_state) values (8, '{}'::jsonb, null, 'requested'), (9, '{}'::jsonb, null, 'requested');
set local role service_role;
select public.t_check('a successful build of 9 retires 8', (select public.set_release_deploy(9, 'ready', null)::text is not null));
reset role;
select public.t_check('...8 is superseded, 9 is ready', (select deploy_state = 'superseded' from public.content_releases where version = 8)
  and (select deploy_state = 'ready' from public.content_releases where version = 9));

-- the activity log -------------------------------------------------------------------------------------------
select public.t_check('settings edits and new releases are in the activity log, with column names only',
  (select count(*) >= 3 from public.audit_logs where table_name = 'site_settings' and action = 'UPDATE')
  and (select count(*) >= 6 from public.audit_logs where table_name = 'content_releases' and action = 'INSERT')
  and (select bool_or(changed_columns @> array['phone_display']) from public.audit_logs where table_name = 'site_settings'));

-- live updates -----------------------------------------------------------------------------------------------
select public.t_check('live updates: release progress is published (when Realtime exists)',
  not exists (select 1 from pg_publication where pubname = 'supabase_realtime')
  or exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'content_releases'));

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
