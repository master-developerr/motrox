-- 005 require MFA: staff access needs a second factor (aal2) in the session token.
-- The admin app also checks this, but the database enforces it, so a password alone
-- can never read or change anything through the API. Grants stay as they were.

create or replace function private.is_staff() returns boolean
  language sql stable security definer set search_path = public as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
    and exists (
      select 1 from public.staff s
      where s.user_id = (select auth.uid()) and s.is_active
    )
$$;

create or replace function private.is_owner() returns boolean
  language sql stable security definer set search_path = public as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
    and exists (
      select 1 from public.staff s
      where s.user_id = (select auth.uid()) and s.is_active and s.role = 'owner'
    )
$$;
