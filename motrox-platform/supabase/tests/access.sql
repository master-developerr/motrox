-- Access request, invite and approval tests. Run against the cloud DEV project only.
-- One transaction, rolled back. A failing check raises an exception.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/access.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000b1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000b2', 'staff@test.invalid'),
  ('00000000-0000-0000-0000-0000000000b3', 'inactive@test.invalid'),
  ('00000000-0000-0000-0000-0000000000b4', 'x1@test.invalid'),
  ('00000000-0000-0000-0000-0000000000b5', 'x2@test.invalid'),
  ('00000000-0000-0000-0000-0000000000b6', 'x3@test.invalid'),
  ('00000000-0000-0000-0000-0000000000b7', 'existing@test.invalid');

insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000b1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000b2', 'Staff', 'staff', true),
  ('00000000-0000-0000-0000-0000000000b3', 'Inactive', 'staff', false);

create table public.t_results (name text, ok boolean);
alter table public.t_results disable row level security;
grant all on public.t_results to public;

create function public.t_check(test_name text, ok boolean) returns void
  language plpgsql as $$
begin
  insert into public.t_results values (test_name, ok);
  if ok is not true then raise exception 'FAILED: %', test_name; end if;
end $$;

-- true when the statement raises any error at all
create function public.t_fails(stmt text) returns boolean
  language plpgsql as $$
begin
  execute stmt;
  return false;
exception when others then
  return true;
end $$;

create function public.t_rows(stmt text) returns bigint
  language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function public.t_check(text, boolean) to public;
grant execute on function public.t_fails(text) to public;
grant execute on function public.t_rows(text) to public;

-- anon: nothing -----------------------------------------------------------------------------
set local role anon;
select public.t_check('anon cannot read access_requests', public.t_fails('select * from public.access_requests'));
select public.t_check('anon cannot read staff_invites', public.t_fails('select * from public.staff_invites'));
select public.t_check('anon cannot call approve', public.t_fails($$select public.approve_access_request(1, 'staff')$$));
select public.t_check('anon cannot call claim_staff_invite', public.t_fails('select public.claim_staff_invite()'));
reset role;

-- a stranger (signed in with Google, not staff, password level) asks for access -----------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b4","role":"authenticated","aal":"aal1","email":"X1@test.invalid"}', true);
select public.t_check('stranger can ask for access',
  public.t_rows($$insert into public.access_requests (full_name, message) values ('X One', 'please')$$) = 1);
select public.t_check('the request carries the token user id and lower-cased email, not form values',
  (select user_id = '00000000-0000-0000-0000-0000000000b4' and email = 'x1@test.invalid' and status = 'pending'
     from public.access_requests));
select public.t_check('a second open request is refused', public.t_fails(
  $$insert into public.access_requests (full_name) values ('X One again')$$));
select public.t_check('cannot choose the user id', public.t_fails(
  $$insert into public.access_requests (user_id, full_name) values ('00000000-0000-0000-0000-0000000000b5', 'Spoof')$$));
select public.t_check('cannot choose the email', public.t_fails(
  $$insert into public.access_requests (email, full_name) values ('boss@test.invalid', 'Spoof')$$));
select public.t_check('cannot pre-approve themselves on insert', public.t_fails(
  $$insert into public.access_requests (full_name, status) values ('Sneaky', 'approved')$$));
select public.t_check('stranger sees only their own request', (select count(*) = 1 from public.access_requests));
select public.t_check('stranger cannot approve their own request', public.t_fails(
  $$select public.approve_access_request((select id from public.access_requests limit 1), 'staff')$$));
select public.t_check('stranger cannot approve by updating status', public.t_fails(
  $$update public.access_requests set status = 'approved'$$));
select public.t_check('stranger cannot read leads', (select count(*) = 0 from public.leads));
select public.t_check('stranger is not staff', not private.is_staff());
select public.t_check('stranger cannot add staff by email', public.t_fails(
  $$select public.add_staff_by_email('someone@test.invalid', 'staff')$$));
reset role;

-- another stranger cannot see it -----------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b5","role":"authenticated","aal":"aal1","email":"x2@test.invalid"}', true);
select public.t_check('another stranger sees no one else''s requests', (select count(*) = 0 from public.access_requests));
reset role;

-- staff (2FA) are not owners -----------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated","aal":"aal2","email":"staff@test.invalid"}', true);
select public.t_check('staff cannot see requests', (select count(*) = 0 from public.access_requests));
select public.t_check('staff cannot approve', public.t_fails(
  $$select public.approve_access_request((select id from public.access_requests limit 1), 'staff')$$));
select public.t_check('staff cannot add staff', public.t_fails(
  $$select public.add_staff_by_email('someone@test.invalid', 'staff')$$));
select public.t_check('staff cannot change roles', public.t_fails(
  $$select public.change_staff_role('00000000-0000-0000-0000-0000000000b1', 'staff')$$));
select public.t_check('staff cannot see invites', (select count(*) = 0 from public.staff_invites));
reset role;

-- an owner without 2FA can do nothing ---------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated","aal":"aal1","email":"owner@test.invalid"}', true);
select public.t_check('owner at password level cannot approve', public.t_fails(
  $$select public.approve_access_request((select id from public.access_requests limit 1), 'staff')$$));
select public.t_check('owner at password level sees no requests', (select count(*) = 0 from public.access_requests));
reset role;

-- the owner (2FA) approves ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated","aal":"aal2","email":"owner@test.invalid"}', true);
select public.t_check('owner sees the pending request', (select count(*) = 1 from public.access_requests where status = 'pending'));
select public.t_check('an invalid role is refused', public.t_fails(
  $$select public.approve_access_request((select id from public.access_requests limit 1), 'god')$$));
select public.t_check('owner approves as staff', not public.t_fails(
  $$select public.approve_access_request((select id from public.access_requests where status = 'pending' limit 1), 'staff')$$));
select public.t_check('approval created an active staff member with the right role',
  (select role = 'staff' and is_active and full_name = 'X One' from public.staff where user_id = '00000000-0000-0000-0000-0000000000b4'));
select public.t_check('the request records who decided and when',
  (select status = 'approved' and decided_by = '00000000-0000-0000-0000-0000000000b1' and decided_at is not null and decision_role = 'staff'
     from public.access_requests where user_id = '00000000-0000-0000-0000-0000000000b4'));
select public.t_check('approving the same request again fails', public.t_fails(
  $$select public.approve_access_request((select id from public.access_requests where user_id = '00000000-0000-0000-0000-0000000000b4'), 'staff')$$));
select public.t_check('the approval is in the audit log with the owner as actor',
  (select count(*) >= 1 from public.audit_logs
    where table_name = 'staff' and action = 'INSERT' and actor = '00000000-0000-0000-0000-0000000000b1'));
reset role;

-- the approved person: staff, but still needs 2FA ------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b4","role":"authenticated","aal":"aal1","email":"x1@test.invalid"}', true);
select public.t_check('approved person without 2FA still has no data access', not private.is_staff());
select public.t_check('approved person can read their own staff row at password level',
  (select count(*) = 1 from public.staff));
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b4","role":"authenticated","aal":"aal2","email":"x1@test.invalid"}', true);
select public.t_check('approved person with 2FA is staff', private.is_staff());
reset role;

-- rejection and the 7 day wait ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b5","role":"authenticated","aal":"aal1","email":"x2@test.invalid"}', true);
select public.t_check('second stranger asks for access',
  public.t_rows($$insert into public.access_requests (full_name) values ('X Two')$$) = 1);
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated","aal":"aal2","email":"owner@test.invalid"}', true);
select public.t_check('owner rejects it', not public.t_fails(
  $$select public.reject_access_request((select id from public.access_requests where user_id = '00000000-0000-0000-0000-0000000000b5' and status = 'pending'))$$));
select public.t_check('rejecting a request that is not pending fails', public.t_fails(
  $$select public.reject_access_request((select id from public.access_requests where user_id = '00000000-0000-0000-0000-0000000000b5'))$$));
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b5","role":"authenticated","aal":"aal1","email":"x2@test.invalid"}', true);
select public.t_check('a rejected person cannot ask again straight away', public.t_fails(
  $$insert into public.access_requests (full_name) values ('X Two again')$$));
select public.t_check('they can see their request was rejected',
  (select status = 'rejected' from public.access_requests));
reset role;

-- withdrawing -----------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b6","role":"authenticated","aal":"aal1","email":"x3@test.invalid"}', true);
select public.t_check('third stranger asks for access',
  public.t_rows($$insert into public.access_requests (full_name) values ('X Three')$$) = 1);
select public.t_check('cannot rewrite the request text after sending', public.t_fails(
  $$update public.access_requests set full_name = 'Changed'$$));
select public.t_check('can withdraw their own open request',
  public.t_rows($$update public.access_requests set status = 'withdrawn' where status = 'pending'$$) = 1);
select public.t_check('a withdrawn request cannot be turned back into approved (no row can be changed)',
  public.t_rows($$update public.access_requests set status = 'approved'$$) = 0);
select public.t_check('...and it is still withdrawn', (select status = 'withdrawn' from public.access_requests));
reset role;

-- owner adds people by email ---------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated","aal":"aal2","email":"owner@test.invalid"}', true);
select public.t_check('adding an email that has not signed in yet leaves an invite',
  public.add_staff_by_email('  New.Person@Test.Invalid ', 'staff') = 'invited');
select public.t_check('the invite is stored lower-cased',
  (select count(*) = 1 from public.staff_invites where email = 'new.person@test.invalid' and role = 'staff'));
select public.t_check('adding someone who already has an account gives access now',
  public.add_staff_by_email('existing@test.invalid', 'staff') = 'added');
select public.t_check('...and they are active staff',
  (select is_active and role = 'staff' from public.staff where user_id = '00000000-0000-0000-0000-0000000000b7'));
select public.t_check('a malformed email is refused', public.t_fails($$select public.add_staff_by_email('not-an-email', 'staff')$$));
select public.t_check('an invalid role is refused', public.t_fails($$select public.add_staff_by_email('a@b.co', 'root')$$));
select public.t_check('owner can see invites', (select count(*) >= 1 from public.staff_invites));
reset role;

-- the invited person signs up for the first time, after the invite exists
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000b8', 'new.person@test.invalid');

-- claiming an invite -------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b8","role":"authenticated","aal":"aal1","email":"new.person@test.invalid"}', true);
select public.t_check('the invited person gets access on first sign-in', public.claim_staff_invite());
select public.t_check('...as staff', (select role = 'staff' and is_active from public.staff where user_id = '00000000-0000-0000-0000-0000000000b8'));
select public.t_check('an invite can only be claimed once', not public.claim_staff_invite());
reset role;
select public.t_check('the claimed invite is gone', (select count(*) = 0 from public.staff_invites where email = 'new.person@test.invalid'));

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b6","role":"authenticated","aal":"aal1","email":"x3@test.invalid"}', true);
select public.t_check('someone without an invite gets nothing', not public.claim_staff_invite());
reset role;

insert into public.staff_invites (email, role) values ('inactive@test.invalid', 'owner');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated","aal":"aal1","email":"inactive@test.invalid"}', true);
select public.t_check('an old invite does not bring back a deactivated person', not public.claim_staff_invite());
reset role;
select public.t_check('...they stay deactivated and staff',
  (select not is_active and role = 'staff' from public.staff where user_id = '00000000-0000-0000-0000-0000000000b3'));

-- roles --------------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated","aal":"aal2","email":"owner@test.invalid"}', true);
select public.t_check('owner can promote staff to owner', not public.t_fails(
  $$select public.change_staff_role('00000000-0000-0000-0000-0000000000b2', 'owner')$$));
select public.t_check('...and it took effect',
  (select role = 'owner' from public.staff where user_id = '00000000-0000-0000-0000-0000000000b2'));
select public.t_check('an owner cannot change their own role', public.t_fails(
  $$select public.change_staff_role('00000000-0000-0000-0000-0000000000b1', 'staff')$$));
select public.t_check('an owner cannot deactivate themselves',
  public.t_rows($$update public.staff set is_active = false where user_id = '00000000-0000-0000-0000-0000000000b1'$$) = 0);
select public.t_check('changing the role of someone who does not exist fails', public.t_fails(
  $$select public.change_staff_role('00000000-0000-0000-0000-0000000000ff', 'staff')$$));
select public.t_check('owner can cancel an invite', not public.t_fails($$select public.cancel_staff_invite('x@y.co')$$));
reset role;

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
