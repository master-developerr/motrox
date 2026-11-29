-- 003 security: RLS, grants, audit triggers, dashboard view.
-- Deny by default: strip every default grant, then add back only what is needed.

alter table public.staff enable row level security;
alter table public.leads enable row level security;
alter table public.audit_logs enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- helper functions are safe to call: they only report on the caller
grant execute on function public.is_staff() to authenticated;
grant execute on function public.is_owner() to authenticated;

-- the lead writer is for the API's service key only
grant execute on function public.create_lead(jsonb) to service_role;

-- staff ---------------------------------------------------------------------
grant select on public.staff to authenticated;
grant update (is_active) on public.staff to authenticated;

create policy staff_read on public.staff
  for select to authenticated
  using ((select public.is_staff()));

-- only an owner may change is_active, and never on their own row
create policy staff_owner_update on public.staff
  for update to authenticated
  using ((select public.is_owner()) and user_id <> (select auth.uid()))
  with check ((select public.is_owner()) and user_id <> (select auth.uid()));

-- leads: read, and update exactly two columns. No insert or delete for staff at all.
grant select on public.leads to authenticated;
grant update (status, internal_note) on public.leads to authenticated;

create policy leads_staff_read on public.leads
  for select to authenticated
  using ((select public.is_staff()));

create policy leads_staff_update on public.leads
  for update to authenticated
  using ((select public.is_staff()))
  with check ((select public.is_staff()));

-- audit log: read only
grant select on public.audit_logs to authenticated;
create policy audit_staff_read on public.audit_logs
  for select to authenticated
  using ((select public.is_staff()));

-- audit trigger: records who changed what, never the values ------------------
create function public.audit_row() returns trigger
  language plpgsql security definer set search_path = public as $$
declare
  cols text[];
begin
  if tg_op = 'UPDATE' then
    select array_agg(n.key order by n.key) into cols
    from jsonb_each(to_jsonb(new)) n
    join jsonb_each(to_jsonb(old)) o using (key)
    where n.value is distinct from o.value and n.key <> 'updated_at';
  end if;

  insert into public.audit_logs (actor, action, table_name, row_id, changed_columns)
  values (
    (select auth.uid()), tg_op, tg_table_name,
    coalesce(to_jsonb(new)->>'id', to_jsonb(new)->>'user_id',
             to_jsonb(old)->>'id', to_jsonb(old)->>'user_id'),
    cols
  );
  return null;
end $$;

create trigger audit_leads after update on public.leads
  for each row execute function public.audit_row();
create trigger audit_staff after insert or update or delete on public.staff
  for each row execute function public.audit_row();

-- dashboard counts. security_invoker: the view obeys the caller's RLS.
create view public.lead_stats with (security_invoker = true) as
select
  count(*) as total,
  count(*) filter (where status = 'new') as new_count,
  count(*) filter (where status = 'contacted') as contacted_count,
  count(*) filter (where status = 'closed') as closed_count,
  count(*) filter (
    where created_at >= (date_trunc('day', now() at time zone 'Asia/Dubai')) at time zone 'Asia/Dubai'
  ) as today_count
from public.leads;

grant select on public.lead_stats to authenticated;
