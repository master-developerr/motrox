-- 007 fix: the insert policy on access_requests read its own table, which Postgres rejects as
-- infinite recursion. The two "may this person ask?" checks move into a private function that
-- runs as the table owner (so it does not trigger the table's own policies).

create function private.can_request_access() returns boolean
  language sql stable security definer set search_path = public as $$
  select
    not exists (
      select 1 from public.staff s
      where s.user_id = (select auth.uid()) and s.is_active
    )
    and not exists (
      select 1 from public.access_requests r
      where r.user_id = (select auth.uid()) and r.status = 'rejected'
        and r.decided_at > now() - interval '7 days'
    )
$$;

revoke execute on function private.can_request_access() from public, anon;
grant execute on function private.can_request_access() to authenticated;

drop policy access_requests_insert_own on public.access_requests;
create policy access_requests_insert_own on public.access_requests
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'pending'
    and (select private.can_request_access())
  );
