-- RLS and constraint tests. Run against the cloud DEV project only (never production).
-- Everything happens in one transaction and is rolled back. A failing check raises an exception.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls.sql

begin;

-- fixtures ---------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000a2', 'staff@test.invalid'),
  ('00000000-0000-0000-0000-0000000000a3', 'inactive@test.invalid'),
  ('00000000-0000-0000-0000-0000000000a4', 'stranger@test.invalid');

insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000a1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000a2', 'Staff', 'staff', true),
  ('00000000-0000-0000-0000-0000000000a3', 'Inactive', 'staff', false);

create table public.t_results (name text, ok boolean);
-- the project's rls_auto_enable event trigger turns RLS on for every new public table
alter table public.t_results disable row level security;
grant all on public.t_results to public;

create function public.t_check(test_name text, ok boolean) returns void
  language plpgsql as $$
begin
  insert into public.t_results values (test_name, ok);
  if ok is not true then raise exception 'FAILED: %', test_name; end if;
end $$;

-- helper: run a statement and report whether it raised insufficient_privilege / RLS error
create function public.t_denied(stmt text) returns boolean
  language plpgsql as $$
begin
  execute stmt;
  return false;
exception when insufficient_privilege or check_violation or not_null_violation or foreign_key_violation then
  return true;
end $$;

-- helper: run a statement and return how many rows it changed
create function public.t_rows(stmt text) returns bigint
  language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;

-- default privileges revoke execute from public in this schema, so grant the helpers explicitly
grant execute on function public.t_check(text, boolean) to public;
grant execute on function public.t_denied(text) to public;
grant execute on function public.t_rows(text) to public;

-- service_role: create_lead works and is idempotent -------------------------------
set local role service_role;
select public.t_check('create_lead inserts once',
  (select out_inserted from public.create_lead(jsonb_build_object(
    'client_reference', 'MX-AAAAAAAA', 'name', 'Test One', 'phone', '+971 50 123 4567',
    'contact_pref', 'whatsapp', 'verification', 'verified', 'idempotency_key_hash', 'hash-1')))) ;
select public.t_check('create_lead repeat returns existing, inserted=false',
  (select out_inserted = false and out_reference = 'MX-AAAAAAAA'
     from public.create_lead(jsonb_build_object(
    'client_reference', 'MX-BBBBBBBB', 'name', 'Test One', 'phone', '+971 50 123 4567',
    'idempotency_key_hash', 'hash-1'))));
select public.t_check('second lead with the same phone digits is stored',
  (select out_inserted from public.create_lead(jsonb_build_object(
    'client_reference', 'MX-CCCCCCCC', 'name', 'Test Two', 'phone', '+971501234567',
    'idempotency_key_hash', 'hash-2'))));
select public.t_check('...and is flagged as possible duplicate',
  (select possible_duplicate from public.leads where client_reference = 'MX-CCCCCCCC'));
reset role;

-- anon: no access at all -----------------------------------------------------------
set local role anon;
select public.t_check('anon cannot read leads', public.t_denied('select * from public.leads'));
select public.t_check('anon cannot read staff', public.t_denied('select * from public.staff'));
select public.t_check('anon cannot read audit_logs', public.t_denied('select * from public.audit_logs'));
select public.t_check('anon cannot read lead_stats', public.t_denied('select * from public.lead_stats'));
select public.t_check('anon cannot insert a lead', public.t_denied(
  $$insert into public.leads (client_reference, name, phone, idempotency_key_hash)
    values ('MX-DDDDDDDD', 'x', '1234567', 'h')$$));
select public.t_check('anon cannot call create_lead', public.t_denied(
  $$select * from public.create_lead('{}'::jsonb)$$));
select public.t_check('anon cannot call audit_row', public.t_denied('select public.audit_row()'));
select public.t_check('anon cannot call private.is_staff', public.t_denied('select private.is_staff()'));
reset role;

-- authenticated but not staff: sees nothing ----------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated","aal":"aal2"}', true);
select public.t_check('non-staff sees zero leads', (select count(*) = 0 from public.leads));
select public.t_check('non-staff sees zero audit rows', (select count(*) = 0 from public.audit_logs));
select public.t_check('non-staff cannot call create_lead', public.t_denied(
  $$select * from public.create_lead('{}'::jsonb)$$));
select public.t_check('signed-in user cannot call audit_row', public.t_denied('select public.audit_row()'));
reset role;

-- inactive staff: blocked ------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
select public.t_check('inactive staff sees zero leads', (select count(*) = 0 from public.leads));
reset role;

-- active staff WITHOUT a second factor (password only, aal1): blocked at the database ----
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated","aal":"aal1"}', true);
select public.t_check('staff at aal1 sees zero leads', (select count(*) = 0 from public.leads));
select public.t_check('staff at aal1 sees zero audit rows', (select count(*) = 0 from public.audit_logs));
select public.t_check('staff at aal1 cannot update a lead',
  public.t_rows($$update public.leads set internal_note = 'x' where client_reference = 'MX-AAAAAAAA'$$) = 0);
select public.t_check('staff at aal1 can read only their own staff row, not the team list', (select count(*) = 1 from public.staff));
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
select public.t_check('owner at aal1 cannot deactivate anyone',
  public.t_rows($$update public.staff set is_active = false where user_id = '00000000-0000-0000-0000-0000000000a3'$$) = 0);
reset role;

-- active staff ----------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff sees leads', (select count(*) >= 2 from public.leads));
select public.t_check('staff can update status and note',
  public.t_rows($$update public.leads set status = 'contacted', internal_note = 'called'
                  where client_reference = 'MX-AAAAAAAA'$$) = 1);
select public.t_check('status change records who and when',
  (select status_changed_by = '00000000-0000-0000-0000-0000000000a2' and status_changed_at is not null
     from public.leads where client_reference = 'MX-AAAAAAAA'));
select public.t_check('staff cannot change customer name', public.t_denied(
  $$update public.leads set name = 'Hacked' where client_reference = 'MX-AAAAAAAA'$$));
select public.t_check('staff cannot change phone', public.t_denied(
  $$update public.leads set phone = '0000000' where client_reference = 'MX-AAAAAAAA'$$));
select public.t_check('staff cannot forge status_changed_by', public.t_denied(
  $$update public.leads set status_changed_by = null where client_reference = 'MX-AAAAAAAA'$$));
select public.t_check('staff cannot delete leads', public.t_denied('delete from public.leads'));
select public.t_check('staff cannot insert leads', public.t_denied(
  $$insert into public.leads (client_reference, name, phone, idempotency_key_hash)
    values ('MX-EEEEEEEE', 'x', '1234567', 'h2')$$));
select public.t_check('staff cannot write audit_logs', public.t_denied(
  $$insert into public.audit_logs (action, table_name) values ('x', 'y')$$));
select public.t_check('non-owner cannot deactivate anyone',
  public.t_rows($$update public.staff set is_active = false
                  where user_id = '00000000-0000-0000-0000-0000000000a3'$$) = 0);
select public.t_check('audit log recorded the lead update with column names only',
  (select count(*) >= 1 from public.audit_logs
    where table_name = 'leads' and changed_columns @> array['status']));
select public.t_check('lead_stats works for staff', (select total >= 2 from public.lead_stats));
reset role;

-- live capture (lead_captures + record_capture) ---------------------------------------------
set local role service_role;
select public.t_check('record_capture stores a phone-only entry',
  (select out_inserted and not out_limited from public.record_capture(jsonb_build_object(
    'key_hash', 'cap-1', 'client_reference', 'MX-CA000001', 'phone', '+971 50 111 2222',
    'name', 'Jo', 'ip_address', '203.0.113.7', 'country', 'AE', 'status', 'unfinished'))));
select public.t_check('a later update adds the email, keeps the phone, counts the update',
  (select not out_inserted from public.record_capture(jsonb_build_object(
    'key_hash', 'cap-1', 'client_reference', 'MX-CA000001', 'email', 'jo@example.com', 'name', '', 'status', 'unfinished'))));
select public.t_check('...phone kept, name not erased by an empty value, email added, 2 updates',
  (select phone = '+971 50 111 2222' and name = 'Jo' and email = 'jo@example.com'
          and update_count = 2 and ip_address = '203.0.113.7' and status = 'unfinished'
     from public.lead_captures where key_hash = 'cap-1'));
select public.t_check('an entry with neither phone nor email is refused', public.t_denied(
  $$select * from public.record_capture('{"key_hash":"cap-2","client_reference":"MX-CA000002","name":"x"}'::jsonb)$$));
-- the same key hash as an existing lead ("hash-1"): sending the form links the entry to the lead
select public.t_check('submitted entry links to its lead',
  (select not out_inserted or out_inserted from public.record_capture(jsonb_build_object(
    'key_hash', 'hash-1', 'client_reference', 'MX-AAAAAAAA', 'phone', '+971 50 123 4567', 'status', 'submitted', 'ip_address', '198.51.100.9'))));
select public.t_check('...status submitted, lead id set, IP kept',
  (select status = 'submitted' and lead_id = (select id from public.leads where idempotency_key_hash = 'hash-1')
          and ip_address = '198.51.100.9' and submitted_at is not null
     from public.lead_captures where key_hash = 'hash-1'));
select public.t_check('a later unfinished update never takes "submitted" back',
  (select out_inserted is false from public.record_capture(jsonb_build_object(
    'key_hash', 'hash-1', 'client_reference', 'MX-AAAAAAAA', 'phone', '+971 50 123 4567', 'status', 'unfinished'))));
select public.t_check('...still submitted',
  (select status = 'submitted' from public.lead_captures where key_hash = 'hash-1'));
-- one IP can start 60 new entries an hour, not more
select public.t_check('60 new entries from one IP are accepted',
  (select count(*) filter (where not r.out_limited) = 60
     from generate_series(1, 60) g,
     lateral public.record_capture(jsonb_build_object('key_hash', 'flood-' || g, 'client_reference', 'MX-F' || lpad(g::text, 7, '0'),
       'phone', '+9715000' || lpad(g::text, 5, '0'), 'ip_address', '192.0.2.1')) r));
select public.t_check('the 61st new entry from that IP is refused',
  (select out_limited from public.record_capture(jsonb_build_object('key_hash', 'flood-61', 'client_reference', 'MX-F0000061',
    'phone', '+971500099999', 'ip_address', '192.0.2.1'))));
select public.t_check('...but an update to an existing entry from that IP still works',
  (select not out_limited from public.record_capture(jsonb_build_object('key_hash', 'flood-1', 'client_reference', 'MX-F0000001',
    'phone', '+971500000001', 'ip_address', '192.0.2.1'))));
reset role;

set local role anon;
select public.t_check('anon cannot read lead_captures', public.t_denied('select * from public.lead_captures'));
select public.t_check('anon cannot call record_capture', public.t_denied(
  $$select * from public.record_capture('{}'::jsonb)$$));
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated","aal":"aal2"}', true);
select public.t_check('non-staff sees zero captures', (select count(*) = 0 from public.lead_captures));
select public.t_check('signed-in user cannot call record_capture', public.t_denied(
  $$select * from public.record_capture('{}'::jsonb)$$));
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated","aal":"aal1"}', true);
select public.t_check('staff at aal1 sees zero captures', (select count(*) = 0 from public.lead_captures));
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff with 2FA reads captures including the IP',
  (select count(*) >= 2 and bool_or(ip_address = '203.0.113.7') from public.lead_captures));
select public.t_check('staff cannot insert a capture', public.t_denied(
  $$insert into public.lead_captures (key_hash, client_reference, phone) values ('x', 'MX-ABCDEF01', '1234567')$$));
select public.t_check('staff cannot change a capture', public.t_denied(
  $$update public.lead_captures set phone = '000' where key_hash = 'cap-1'$$));
select public.t_check('staff cannot delete a capture', public.t_denied(
  $$delete from public.lead_captures where key_hash = 'cap-1'$$));
reset role;

-- owner -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('owner can deactivate another staff member',
  public.t_rows($$update public.staff set is_active = false
                  where user_id = '00000000-0000-0000-0000-0000000000a2'$$) = 1);
select public.t_check('owner cannot deactivate themselves',
  public.t_rows($$update public.staff set is_active = false
                  where user_id = '00000000-0000-0000-0000-0000000000a1'$$) = 0);
reset role;

-- constraints (as postgres) ------------------------------------------------------------
select public.t_check('rejects a phone with fewer than 7 digits', public.t_denied(
  $$insert into public.leads (client_reference, name, phone, idempotency_key_hash)
    values ('MX-FFFFFFFF', 'x', '12-34', 'h3')$$));
select public.t_check('rejects a malformed reference', public.t_denied(
  $$insert into public.leads (client_reference, name, phone, idempotency_key_hash)
    values ('bad', 'x', '1234567', 'h4')$$));

select name, ok from public.t_results order by 1;
rollback;
