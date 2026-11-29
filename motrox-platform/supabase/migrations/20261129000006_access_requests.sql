-- 006 access requests, staff invites and owner approvals.
-- A signed-in stranger can ask for access (one open request, own row only). Only an active owner
-- with 2FA can approve, reject, invite or change roles, and only through the private functions below.

-- A signed-in person can always read their own staff row, so the app can tell "not staff" apart
-- from "needs 2FA". Everything else about staff still needs active staff plus 2FA (policy staff_read).
create policy staff_self_read on public.staff
  for select to authenticated
  using (user_id = (select auth.uid()));

-- requests ----------------------------------------------------------------------------------
create type public.access_request_status as enum ('pending', 'approved', 'rejected', 'withdrawn');

create table public.access_requests (
  id bigint generated always as identity primary key,
  -- user_id and email come from the sign-in token, never from the form, so they cannot be spoofed
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  email text not null default lower(auth.jwt() ->> 'email') check (char_length(email) between 3 and 255),
  full_name text not null check (char_length(btrim(full_name)) between 1 and 120),
  message text check (char_length(message) <= 500),
  status public.access_request_status not null default 'pending',
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  decision_role text check (decision_role in ('owner', 'staff')),
  created_at timestamptz not null default now()
);

create unique index access_requests_one_open on public.access_requests (user_id) where status = 'pending';
create index access_requests_user_idx on public.access_requests (user_id, created_at desc);
create index access_requests_status_idx on public.access_requests (status, created_at desc);
create index access_requests_decided_by_idx on public.access_requests (decided_by);

alter table public.access_requests enable row level security;
revoke all on public.access_requests from anon, authenticated;
grant select on public.access_requests to authenticated;
grant insert (full_name, message) on public.access_requests to authenticated;
grant update (status) on public.access_requests to authenticated;

create policy access_requests_read_own on public.access_requests
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy access_requests_read_owner on public.access_requests
  for select to authenticated
  using ((select private.is_owner()));

-- Not already staff, and not sooner than 7 days after a rejection.
create policy access_requests_insert_own on public.access_requests
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'pending'
    and not exists (
      select 1 from public.staff s where s.user_id = (select auth.uid()) and s.is_active
    )
    and not exists (
      select 1 from public.access_requests r
      where r.user_id = (select auth.uid()) and r.status = 'rejected' and r.decided_at > now() - interval '7 days'
    )
  );

-- The requester may only withdraw their own open request.
create policy access_requests_withdraw_own on public.access_requests
  for update to authenticated
  using (user_id = (select auth.uid()) and status = 'pending')
  with check (user_id = (select auth.uid()) and status = 'withdrawn');

create trigger audit_access_requests after insert or update on public.access_requests
  for each row execute function public.audit_row();

-- invites (pre-approval by email) -------------------------------------------------------------
create table public.staff_invites (
  email text primary key check (email = lower(email) and char_length(email) between 3 and 255),
  role text not null default 'staff' check (role in ('owner', 'staff')),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index staff_invites_invited_by_idx on public.staff_invites (invited_by);

alter table public.staff_invites enable row level security;
revoke all on public.staff_invites from anon, authenticated;
grant select on public.staff_invites to authenticated;
create policy staff_invites_read_owner on public.staff_invites
  for select to authenticated
  using ((select private.is_owner()));

-- private functions: all checks live here, in the database ----------------------------------
create function private.approve_access_request(p_id bigint, p_role text) returns void
  language plpgsql security definer set search_path = public as $$
declare r public.access_requests;
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_role not in ('owner', 'staff') then raise exception 'invalid role' using errcode = '22023'; end if;
  select * into r from public.access_requests where id = p_id and status = 'pending' for update;
  if not found then raise exception 'request is not pending' using errcode = 'P0002'; end if;
  insert into public.staff (user_id, full_name, role, is_active)
    values (r.user_id, r.full_name, p_role, true)
  on conflict (user_id) do update
    set role = excluded.role, is_active = true, full_name = excluded.full_name;
  update public.access_requests
    set status = 'approved', decided_by = (select auth.uid()), decided_at = now(), decision_role = p_role
    where id = p_id;
end $$;

create function private.reject_access_request(p_id bigint) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.access_requests
    set status = 'rejected', decided_by = (select auth.uid()), decided_at = now()
    where id = p_id and status = 'pending';
  if not found then raise exception 'request is not pending' using errcode = 'P0002'; end if;
end $$;

-- Adds someone who may not have signed in yet. Existing account: access now. New: invite on file.
create function private.add_staff_by_email(p_email text, p_role text) returns text
  language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(btrim(p_email));
  v_user uuid;
  v_name text;
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_role not in ('owner', 'staff') then raise exception 'invalid role' using errcode = '22023'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 255 then
    raise exception 'invalid email' using errcode = '22023';
  end if;

  select u.id, left(coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                             nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
                             split_part(u.email, '@', 1)), 120)
    into v_user, v_name
    from auth.users u where lower(u.email) = v_email limit 1;

  if v_user is not null then
    insert into public.staff (user_id, full_name, role, is_active) values (v_user, v_name, p_role, true)
    on conflict (user_id) do update set role = excluded.role, is_active = true;
    update public.access_requests
      set status = 'approved', decided_by = (select auth.uid()), decided_at = now(), decision_role = p_role
      where user_id = v_user and status = 'pending';
    return 'added';
  end if;

  insert into public.staff_invites (email, role, invited_by) values (v_email, p_role, (select auth.uid()))
  on conflict (email) do update set role = excluded.role, invited_by = excluded.invited_by;
  return 'invited';
end $$;

create function private.cancel_staff_invite(p_email text) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from public.staff_invites where email = lower(btrim(p_email));
end $$;

-- Called by the app right after sign-in. Turns a waiting invite for this verified email into access.
-- Never touches an existing staff row, so a deactivated person is not brought back by an old invite.
create function private.claim_staff_invite() returns boolean
  language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text := lower(auth.jwt() ->> 'email');
  v_inv public.staff_invites;
  v_name text;
begin
  if v_uid is null or v_email is null then return false; end if;
  if exists (select 1 from public.staff where user_id = v_uid) then return false; end if;
  delete from public.staff_invites where email = v_email returning * into v_inv;
  if not found then return false; end if;
  select left(coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                       nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
                       split_part(u.email, '@', 1)), 120)
    into v_name from auth.users u where u.id = v_uid;
  insert into public.staff (user_id, full_name, role) values (v_uid, coalesce(v_name, 'Staff'), v_inv.role);
  update public.access_requests
    set status = 'approved', decided_at = now(), decision_role = v_inv.role
    where user_id = v_uid and status = 'pending';
  return true;
end $$;

-- An owner can change anyone's role except their own, so at least one owner always remains.
create function private.change_staff_role(p_user uuid, p_role text) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_role not in ('owner', 'staff') then raise exception 'invalid role' using errcode = '22023'; end if;
  if p_user = (select auth.uid()) then raise exception 'you cannot change your own role' using errcode = '42501'; end if;
  update public.staff set role = p_role where user_id = p_user;
  if not found then raise exception 'no such staff member' using errcode = 'P0002'; end if;
end $$;

-- Thin public wrappers (security invoker) so the app can call them; the real work and checks are above.
create function public.approve_access_request(p_id bigint, p_role text) returns void
  language sql security invoker set search_path = '' as $$ select private.approve_access_request(p_id, p_role) $$;
create function public.reject_access_request(p_id bigint) returns void
  language sql security invoker set search_path = '' as $$ select private.reject_access_request(p_id) $$;
create function public.add_staff_by_email(p_email text, p_role text) returns text
  language sql security invoker set search_path = '' as $$ select private.add_staff_by_email(p_email, p_role) $$;
create function public.cancel_staff_invite(p_email text) returns void
  language sql security invoker set search_path = '' as $$ select private.cancel_staff_invite(p_email) $$;
create function public.claim_staff_invite() returns boolean
  language sql security invoker set search_path = '' as $$ select private.claim_staff_invite() $$;
create function public.change_staff_role(p_user uuid, p_role text) returns void
  language sql security invoker set search_path = '' as $$ select private.change_staff_role(p_user, p_role) $$;

-- Only signed-in users may run these (functions default to PUBLIC, so revoke first).
revoke execute on function
  private.approve_access_request(bigint, text), private.reject_access_request(bigint),
  private.add_staff_by_email(text, text), private.cancel_staff_invite(text),
  private.claim_staff_invite(), private.change_staff_role(uuid, text),
  public.approve_access_request(bigint, text), public.reject_access_request(bigint),
  public.add_staff_by_email(text, text), public.cancel_staff_invite(text),
  public.claim_staff_invite(), public.change_staff_role(uuid, text)
  from public, anon;
grant execute on function
  private.approve_access_request(bigint, text), private.reject_access_request(bigint),
  private.add_staff_by_email(text, text), private.cancel_staff_invite(text),
  private.claim_staff_invite(), private.change_staff_role(uuid, text),
  public.approve_access_request(bigint, text), public.reject_access_request(bigint),
  public.add_staff_by_email(text, text), public.cancel_staff_invite(text),
  public.claim_staff_invite(), public.change_staff_role(uuid, text)
  to authenticated;
