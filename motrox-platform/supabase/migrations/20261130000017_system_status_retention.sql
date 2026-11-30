-- 017 system status, data retention and exports (Phase 17).
--
--  * system_heartbeats: the last time the daily keep-alive, the weekly backup and the retention job ran. The Worker and the
--    backup workflow write them; only an owner reads them (the System screen shows how fresh each one is).
--  * retention_settings and retention_run(): old data is removed on a schedule, but ONLY when an owner has switched
--    deletion on. Until then the daily job only counts what it would remove (a "dry run") and records the count.
--    Unfinished entries (default 30 days), enquiries (24 months) and CRM events (30 days). At most 5000 rows of each kind
--    per run. Every statement has a WHERE (the API refuses one without; a test checks every migration).
--  * system_status(), staff_sign_ins(): the owner's System screen.
--  * export_leads(): enquiries by date range as rows for a CSV file; every export is written to the activity log.
--
-- Everything is owner-only (an owner with a two-factor sign-in), enforced here in the database.

-- ---------------------------------------------------------------------------------------------------------
-- Heartbeats
-- ---------------------------------------------------------------------------------------------------------

create table public.system_heartbeats (
  name text primary key check (name in ('keepalive', 'backup', 'retention')),
  last_at timestamptz not null default now(),
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) < 2000)
);
alter table public.system_heartbeats enable row level security;
revoke all on public.system_heartbeats from anon, authenticated;
grant select on public.system_heartbeats to authenticated;
create policy system_heartbeats_owner_read on public.system_heartbeats
  for select to authenticated using ((select private.is_owner()));

create function public.record_heartbeat(p_name text, p_detail jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.system_heartbeats (name, last_at, detail) values (p_name, now(), coalesce(p_detail, '{}'::jsonb))
  on conflict (name) do update set last_at = excluded.last_at, detail = excluded.detail;
end $$;
revoke execute on function public.record_heartbeat(text, jsonb) from public, anon, authenticated;
grant execute on function public.record_heartbeat(text, jsonb) to service_role;

-- ---------------------------------------------------------------------------------------------------------
-- Retention
-- ---------------------------------------------------------------------------------------------------------

create table public.retention_settings (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default false,
  unfinished_days integer not null default 30 check (unfinished_days between 7 and 365),
  enquiries_months integer not null default 24 check (enquiries_months between 6 and 120),
  crm_days integer not null default 30 check (crm_days between 7 and 365),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.retention_settings (id) values (1);
alter table public.retention_settings enable row level security;
revoke all on public.retention_settings from anon, authenticated;
grant select on public.retention_settings to authenticated;
create policy retention_settings_owner_read on public.retention_settings
  for select to authenticated using ((select private.is_owner()));
create trigger audit_retention_settings after update on public.retention_settings
  for each row execute function public.audit_row();

create table public.retention_runs (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  -- true: nothing was removed (counted only)
  dry_run boolean not null,
  unfinished integer not null,
  enquiries integer not null,
  crm_events integer not null,
  note text check (note is null or char_length(note) <= 200)
);
create index retention_runs_ran_idx on public.retention_runs (ran_at desc);
alter table public.retention_runs enable row level security;
revoke all on public.retention_runs from anon, authenticated;
grant select on public.retention_runs to authenticated;
create policy retention_runs_owner_read on public.retention_runs
  for select to authenticated using ((select private.is_owner()));

-- Owner: change the periods, or switch deletion on or off.
create function public.set_retention(p_enabled boolean, p_unfinished_days integer, p_enquiries_months integer, p_crm_days integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  update public.retention_settings set
    enabled = coalesce(p_enabled, false),
    unfinished_days = p_unfinished_days,
    enquiries_months = p_enquiries_months,
    crm_days = p_crm_days,
    updated_by = (select auth.uid()),
    updated_at = now()
  where id = 1;
end $$;

-- The work itself. Counts what is past its age; removes it only when asked to AND when an owner has switched deletion on.
create function private.retention_core(p_remove boolean) returns table (out_unfinished integer, out_enquiries integer, out_crm_events integer, out_removed boolean)
language plpgsql security definer set search_path = public as $$
declare
  s public.retention_settings;
  v_remove boolean;
  v_un integer;
  v_enq integer;
  v_crm integer;
begin
  select * into s from public.retention_settings where id = 1;
  v_remove := p_remove and s.enabled;
  if v_remove then
    -- CRM events first (their delivery records go with them), then unfinished entries, then enquiries; oldest first, 5000 at most
    with d as (
      delete from public.outbox_events where id in (
        select e.id from public.outbox_events e where e.created_at < now() - make_interval(days => s.crm_days) order by e.id limit 5000
      ) returning 1
    ) select count(*)::integer into v_crm from d;
    with d as (
      delete from public.lead_captures where id in (
        select c.id from public.lead_captures c where c.last_seen_at < now() - make_interval(days => s.unfinished_days) order by c.id limit 5000
      ) returning 1
    ) select count(*)::integer into v_un from d;
    with d as (
      delete from public.leads where id in (
        select l.id from public.leads l where l.created_at < now() - make_interval(months => s.enquiries_months) order by l.id limit 5000
      ) returning 1
    ) select count(*)::integer into v_enq from d;
  else
    select count(*)::integer into v_crm from public.outbox_events where created_at < now() - make_interval(days => s.crm_days);
    select count(*)::integer into v_un from public.lead_captures where last_seen_at < now() - make_interval(days => s.unfinished_days);
    select count(*)::integer into v_enq from public.leads where created_at < now() - make_interval(months => s.enquiries_months);
  end if;
  insert into public.retention_runs (dry_run, unfinished, enquiries, crm_events, note)
  values (not v_remove, v_un, v_enq, v_crm,
          case when p_remove and not s.enabled then 'Deletion is switched off: counted only' when v_remove then 'Removed' else 'Counted only' end);
  return query select v_un, v_enq, v_crm, v_remove;
end $$;
revoke execute on function private.retention_core(boolean) from public, anon, authenticated;

-- The daily job (Worker, service key): removes if an owner switched deletion on, otherwise only counts.
create function public.retention_run() returns table (out_unfinished integer, out_enquiries integer, out_crm_events integer, out_removed boolean)
language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  select * into r from private.retention_core(true);
  perform public.record_heartbeat('retention', jsonb_build_object('removed', r.out_removed, 'unfinished', r.out_unfinished, 'enquiries', r.out_enquiries, 'crm_events', r.out_crm_events));
  return query select r.out_unfinished, r.out_enquiries, r.out_crm_events, r.out_removed;
end $$;
revoke execute on function public.retention_run() from public, anon, authenticated;
grant execute on function public.retention_run() to service_role;

-- Owner: "what would be removed right now?" Counts only, never removes.
create function public.retention_preview() returns table (out_unfinished integer, out_enquiries integer, out_crm_events integer)
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  return query select c.out_unfinished, c.out_enquiries, c.out_crm_events from private.retention_core(false) c;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- The System screen
-- ---------------------------------------------------------------------------------------------------------

create function public.system_status() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'db_limit_bytes', 524288000,
    'enquiries', (select count(*) from public.leads),
    'enquiries_new', (select count(*) from public.leads where status = 'new'),
    'enquiries_unverified', (select count(*) from public.leads where verification = 'unverified'),
    'enquiries_possible_duplicates', (select count(*) from public.leads where possible_duplicate),
    'unfinished_entries', (select count(*) from public.lead_captures where status = 'unfinished'),
    'crm_pending', (select count(*) from public.webhook_deliveries where state = 'pending'),
    'crm_failed', (select count(*) from public.webhook_deliveries where state = 'failed'),
    'heartbeats', (select coalesce(jsonb_agg(jsonb_build_object('name', h.name, 'last_at', h.last_at, 'detail', h.detail)), '[]'::jsonb) from public.system_heartbeats h),
    'latest_release', (select jsonb_build_object('version', r.version, 'state', r.deploy_state, 'at', r.created_at) from public.content_releases r order by r.version desc limit 1)
  );
end $$;

-- Who has signed in and when (owner). Names only, never the email.
create function public.staff_sign_ins() returns table (out_user_id uuid, out_full_name text, out_role text, out_is_active boolean, out_last_sign_in timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  return query
    select s.user_id, s.full_name, s.role, s.is_active, u.last_sign_in_at
    from public.staff s left join auth.users u on u.id = s.user_id
    order by u.last_sign_in_at desc nulls last, s.full_name;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Export
-- ---------------------------------------------------------------------------------------------------------

-- Enquiries created between two Dubai dates (both included), as rows for a CSV: 1000 per call (the API never returns more
-- in one go), at most 50000 in all, so the screen asks page by page (p_offset 0, 1000, 2000 ...). The export is logged once,
-- on the first page: who, the date range and how many rows (never the customers' details).
create function public.export_leads(p_from date, p_to date, p_offset integer default 0)
returns table (out_reference text, out_created_at timestamptz, out_name text, out_phone text, out_email text, out_vehicle text, out_service text,
               out_message text, out_contact_pref text, out_source_page text, out_form_variant text, out_utm_source text, out_utm_medium text,
               out_utm_campaign text, out_status text, out_verification text, out_possible_duplicate boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_from timestamptz;
  v_to timestamptz;
  v_count integer;
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 then
    raise exception 'bad_range' using errcode = '22023';
  end if;
  if coalesce(p_offset, 0) < 0 or coalesce(p_offset, 0) >= 50000 then
    return;
  end if;
  v_from := (p_from::timestamp) at time zone 'Asia/Dubai';
  v_to := ((p_to + 1)::timestamp) at time zone 'Asia/Dubai';
  if coalesce(p_offset, 0) = 0 then
    select least(count(*), 50000)::integer into v_count from public.leads l where l.created_at >= v_from and l.created_at < v_to;
    insert into public.audit_logs (actor, action, table_name, row_id, changed_columns)
    values ((select auth.uid()), 'EXPORT', 'leads', v_count::text, array[p_from::text, p_to::text]);
  end if;
  return query
    select l.client_reference, l.created_at, l.name, l.phone, l.email, l.vehicle, l.service_requested, l.message, l.contact_pref::text,
           l.source_page, l.form_variant, l.utm_source, l.utm_medium, l.utm_campaign, l.status::text, l.verification::text, l.possible_duplicate
    from public.leads l
    where l.created_at >= v_from and l.created_at < v_to
    order by l.created_at, l.id
    limit 1000 offset coalesce(p_offset, 0);
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------------------------------------

revoke execute on function public.set_retention(boolean, integer, integer, integer), public.retention_preview(),
  public.system_status(), public.staff_sign_ins(), public.export_leads(date, date, integer) from public, anon, authenticated;
grant execute on function public.set_retention(boolean, integer, integer, integer), public.retention_preview(),
  public.system_status(), public.staff_sign_ins(), public.export_leads(date, date, integer) to authenticated;
