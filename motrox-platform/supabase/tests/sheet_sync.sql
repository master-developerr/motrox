-- Google Sheet copy tests (migration 026). Run against the cloud DEV project only.
-- One transaction, rolled back at the end, so the real rows and the real marker are never changed. A failing check raises an exception.
-- Before migration 026 is applied for real, run this with the migration's SQL pasted right after the first "begin;".
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/sheet_sync.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000e2', 'staff@test.invalid');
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
exception when insufficient_privilege then
  return true;
end $$;
grant execute on function public.t_check(text, boolean), public.t_denied(text) to public;

-- fixtures: references MX-5E5E00xx never exist for real ----------------------------------------------------------------------------------
-- an old enquiry from a Google ad, with its saved copy (which holds the IP address), a fresh enquiry, and three captures
insert into public.leads (client_reference, name, phone, email, service_requested, contact_pref, source_page, gclid, verification, internal_note, idempotency_key_hash, created_at, updated_at)
values ('MX-5E5E0001', 'Test Old', '+971501110001', 'old@test.invalid', 'Major service', 'whatsapp', 'index.html', 'g-abc', 'verified', 'PRIVATE NOTE', 'sync-test-1', now() - interval '1 hour', now() - interval '1 hour');
insert into public.leads (client_reference, name, phone, idempotency_key_hash, created_at, updated_at)
values ('MX-5E5E0002', 'Test Fresh', '+971501110002', 'sync-test-2', now(), now());
insert into public.lead_captures (key_hash, client_reference, name, phone, lead_id, ip_address, country, status, first_seen_at, last_seen_at, submitted_at)
values ('sync-test-1', 'MX-5E5E0001', 'Test Old', '+971501110001', (select id from public.leads where client_reference = 'MX-5E5E0001'), '203.0.113.5', 'AE', 'submitted', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour');
insert into public.lead_captures (key_hash, client_reference, name, phone, ip_address, status, first_seen_at, last_seen_at)
values ('sync-test-3', 'MX-5E5E0003', 'Abandoned', '+971501110003', '198.51.100.7', 'unfinished', now() - interval '30 minutes', now() - interval '10 minutes');
insert into public.lead_captures (key_hash, client_reference, name, phone, status, first_seen_at, last_seen_at)
values ('sync-test-4', 'MX-5E5E0004', 'Still typing', '+971501110004', 'unfinished', now() - interval '1 minute', now() - interval '30 seconds');

-- reading what changed ---------------------------------------------------------------------------------------------------------------------
set local role service_role;
select public.t_check('the old enquiry is listed, with the exact words for the sheet',
  (select (out_row ->> 'name') = 'Test Old' and (out_row ->> 'source') = 'Google ad' and (out_row ->> 'status') = 'new' and (out_row ->> 'verified') = 'verified'
     and (out_row ->> 'contact_pref') = 'whatsapp' and (out_row ->> 'service') = 'Major service'
   from public.sheet_sync_pending('leads', 100) where out_row ->> 'reference' = 'MX-5E5E0001'));
select public.t_check('...with the IP address and country from its saved copy',
  (select (out_row ->> 'ip') = '203.0.113.5' and (out_row ->> 'country') = 'AE' from public.sheet_sync_pending('leads', 100) where out_row ->> 'reference' = 'MX-5E5E0001'));
select public.t_check('the staff internal note is NOT in what is sent',
  not exists (select 1 from public.sheet_sync_pending('leads', 100) where out_row::text like '%PRIVATE NOTE%' or out_row ? 'internal_note'));
select public.t_check('an enquiry from the last 10 seconds waits', not exists (select 1 from public.sheet_sync_pending('leads', 100) where out_row ->> 'reference' = 'MX-5E5E0002'));
select public.t_check('an abandoned entry (quiet for 10 minutes) is listed as not sent',
  (select out_sent = false and (out_row ->> 'ip') = '198.51.100.7' and (out_row ->> 'source') = 'Direct' from public.sheet_sync_pending('captures', 100) where out_row ->> 'reference' = 'MX-5E5E0003'));
select public.t_check('an entry still being typed (last seen 30 seconds ago) waits', not exists (select 1 from public.sheet_sync_pending('captures', 100) where out_row ->> 'reference' = 'MX-5E5E0004'));
select public.t_check('an entry that was sent is listed as sent, so its row can leave the Unfinished tab',
  (select out_sent from public.sheet_sync_pending('captures', 100) where out_row ->> 'reference' = 'MX-5E5E0001'));
select public.t_check('rows come oldest first', (select bool_and(ok) from (select out_changed_at >= lag(out_changed_at) over (order by ord) as ok from (select *, row_number() over () as ord from public.sheet_sync_pending('leads', 100)) x) y where ok is not null) is not false);
select public.t_check('the limit is respected', (select count(*) <= 1 from public.sheet_sync_pending('leads', 1)));
select public.t_check('a made-up kind returns nothing', (select count(*) = 0 from public.sheet_sync_pending('nonsense', 100)));

-- moving the marker -------------------------------------------------------------------------------------------------------------------------
select public.sheet_sync_advance('leads', (select out_changed_at from public.sheet_sync_pending('leads', 100) where out_row ->> 'reference' = 'MX-5E5E0001'), (select out_id from public.sheet_sync_pending('leads', 100) where out_row ->> 'reference' = 'MX-5E5E0001'), 7);
select public.t_check('after a successful push the old enquiry is not listed again',
  not exists (select 1 from public.sheet_sync_pending('leads', 100) where out_row ->> 'reference' = 'MX-5E5E0001'));
select public.t_check('the run is recorded', (select last_ok and last_pushed = 7 and total_pushed = 7 and last_error is null from public.sheet_sync_state where kind = 'leads'));
select public.sheet_sync_advance('leads', 'epoch', 0, 1);
select public.t_check('the marker never moves backwards', (select cursor_at > 'epoch' from public.sheet_sync_state where kind = 'leads'));
reset role;

-- inside one transaction now() never moves, so the change is made to look like it happened a minute ago (the real trigger sets updated_at = now())
alter table public.leads disable trigger user;
update public.leads set status = 'contacted', updated_at = now() - interval '1 minute' where client_reference = 'MX-5E5E0001';
alter table public.leads enable trigger user;
set local role service_role;
select public.t_check('a later change (a staff member marks it contacted) is sent again, with the new status',
  (select (out_row ->> 'status') = 'contacted' from public.sheet_sync_pending('leads', 100) where out_row ->> 'reference' = 'MX-5E5E0001'));

-- a failed push keeps the marker -------------------------------------------------------------------------------------------------------------
select public.sheet_sync_failed('leads', 'http_500');
select public.t_check('a failed push keeps the marker and records a short code',
  (select last_ok = false and last_error = 'http_500' and cursor_at > 'epoch' from public.sheet_sync_state where kind = 'leads')
  and exists (select 1 from public.sheet_sync_pending('leads', 100) where out_row ->> 'reference' = 'MX-5E5E0001'));
reset role;

-- who may do what -------------------------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('an owner can read the sync state', (select count(*) = 2 from public.sheet_sync_state));
select public.t_check('...but cannot write it or call the functions',
  public.t_denied($$update public.sheet_sync_state set cursor_id = 0$$)
  and public.t_denied($$select * from public.sheet_sync_pending('leads', 10)$$)
  and public.t_denied($$select public.sheet_sync_advance('leads', now(), 1, 1)$$));
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff cannot read the sync state', (select count(*) = 0 from public.sheet_sync_state));
reset role;
set local role anon;
select public.t_check('visitors can neither read it nor call anything',
  public.t_denied('select * from public.sheet_sync_state') and public.t_denied($$select * from public.sheet_sync_pending('leads', 10)$$));
reset role;

select name, ok from public.t_results order by 1;
rollback;
