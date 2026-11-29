-- 004 private helpers: keep SECURITY DEFINER functions out of the public REST API.
-- Policies reference functions by object id, so they keep working after the move.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

alter function public.is_staff() set schema private;
alter function public.is_owner() set schema private;

revoke execute on function private.is_staff() from public, anon;
revoke execute on function private.is_owner() from public, anon;
grant execute on function private.is_staff() to authenticated;
grant execute on function private.is_owner() to authenticated;

-- trigger function: fires as the table owner, never needs to be callable through the API
revoke execute on function public.audit_row() from public, anon, authenticated;
