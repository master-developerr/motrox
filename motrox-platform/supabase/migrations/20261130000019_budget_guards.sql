-- 019 budget guards: keep the database inside the Supabase free plan (500 MB) without changing how anything works.
--  * The activity log (audit_logs) is kept for a number of days (starting value: 1 day) and older entries are removed by the
--    daily job, but ONLY when an owner has switched deletion on in System (the same switch as the other retention rules).
--  * Old release copies are "thinned": a release older than 90 days that is not one of the newest 30 and is not the starting
--    point (release 1) keeps its row (version, date, note) but its large content copy is emptied. Restoring one is then refused
--    with a clear message. Also removed only when deletion is switched on.
--  * Indexes on the links the database follows when it deletes or checks things (outbox events, deliveries, photos).
--  * A person can send at most 5 access requests a day (a withdraw-and-ask-again loop could otherwise fill the log).
-- Nothing here changes what a screen shows or what an owner can do today.

-- ---------------------------------------------------------------------------------------------------------
-- Settings and the thinned marker
-- ---------------------------------------------------------------------------------------------------------

alter table public.retention_settings
  add column audit_days integer not null default 1 check (audit_days between 1 and 365);

alter table public.content_releases
  add column thinned_at timestamptz;

-- ---------------------------------------------------------------------------------------------------------
-- Indexes (small tables today; these keep deletes and "is this still used?" checks cheap as data grows)
-- ---------------------------------------------------------------------------------------------------------

create index outbox_events_lead_idx on public.outbox_events (lead_id);
create index webhook_deliveries_endpoint_idx on public.webhook_deliveries (endpoint_id);
create index gallery_items_media_idx on public.gallery_items (media);
create index gallery_items_category_idx on public.gallery_items (category);
create index blog_posts_hero_media_idx on public.blog_posts (hero_media);
create index reviews_photo_media_idx on public.reviews (photo_media);

-- ---------------------------------------------------------------------------------------------------------
-- Owner: how many days the activity log is kept
-- ---------------------------------------------------------------------------------------------------------

create function public.set_audit_days(p_days integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  update public.retention_settings set
    audit_days = p_days,
    updated_by = (select auth.uid()),
    updated_at = now()
  where id = 1;
end $$;
revoke execute on function public.set_audit_days(integer) from public, anon, authenticated;
grant execute on function public.set_audit_days(integer) to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- The work: counts what is past its age; removes it only when asked to AND deletion is switched on
-- ---------------------------------------------------------------------------------------------------------

create function private.budget_core(p_remove boolean) returns table (out_audit integer, out_releases integer, out_removed boolean)
language plpgsql security definer set search_path = public as $$
declare
  s public.retention_settings;
  v_remove boolean;
  v_audit integer;
  v_rel integer;
begin
  select * into s from public.retention_settings where id = 1;
  v_remove := p_remove and s.enabled;
  if v_remove then
    -- the activity log: oldest first, 5000 at most per run
    with d as (
      delete from public.audit_logs where id in (
        select a.id from public.audit_logs a where a.created_at < now() - make_interval(days => s.audit_days) order by a.id limit 5000
      ) returning 1
    ) select count(*)::integer into v_audit from d;
    -- old release copies: never release 1, never one of the newest 30, only older than 90 days; 200 at most per run
    with t as (
      update public.content_releases set snapshot = '{}'::jsonb, thinned_at = now() where id in (
        select r.id from public.content_releases r
        where r.version > 1 and r.thinned_at is null and r.created_at < now() - interval '90 days'
          and r.version not in (select k.version from public.content_releases k order by k.version desc limit 30)
        order by r.version limit 200
      ) returning 1
    ) select count(*)::integer into v_rel from t;
  else
    select count(*)::integer into v_audit from public.audit_logs where created_at < now() - make_interval(days => s.audit_days);
    select count(*)::integer into v_rel from public.content_releases r
      where r.version > 1 and r.thinned_at is null and r.created_at < now() - interval '90 days'
        and r.version not in (select k.version from public.content_releases k order by k.version desc limit 30);
  end if;
  return query select v_audit, v_rel, v_remove;
end $$;
revoke execute on function private.budget_core(boolean) from public, anon, authenticated;

-- The daily job keeps its name and its answer; it now also runs the two cleanups above. A failure in the new part can
-- never stop the existing retention rules, so it is caught and recorded as nothing done.
create or replace function public.retention_run() returns table (out_unfinished integer, out_enquiries integer, out_crm_events integer, out_removed boolean)
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_audit integer := 0;
  v_rel integer := 0;
begin
  select * into r from private.retention_core(true);
  begin
    select b.out_audit, b.out_releases into v_audit, v_rel from private.budget_core(true) b;
  exception when others then
    v_audit := 0;
    v_rel := 0;
  end;
  perform public.record_heartbeat('retention', jsonb_build_object(
    'removed', r.out_removed, 'unfinished', r.out_unfinished, 'enquiries', r.out_enquiries, 'crm_events', r.out_crm_events,
    'audit_logs', v_audit, 'releases_thinned', v_rel));
  return query select r.out_unfinished, r.out_enquiries, r.out_crm_events, r.out_removed;
end $$;
revoke execute on function public.retention_run() from public, anon, authenticated;
grant execute on function public.retention_run() to service_role;

-- Owner: what is stored and what would be removed right now. Counts only, never removes.
create function public.budget_info() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s public.retention_settings;
  c record;
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  select * into s from public.retention_settings where id = 1;
  select * into c from private.budget_core(false);
  return jsonb_build_object(
    'audit_days', s.audit_days,
    'audit_total', (select count(*) from public.audit_logs),
    'audit_old', c.out_audit,
    'releases_total', (select count(*) from public.content_releases),
    'releases_thinned', (select count(*) from public.content_releases where thinned_at is not null),
    'releases_to_thin', c.out_releases,
    'snapshot_bytes', (select coalesce(sum(pg_column_size(snapshot)), 0) from public.content_releases),
    'deletion_on', s.enabled
  );
end $$;
revoke execute on function public.budget_info() from public, anon, authenticated;
grant execute on function public.budget_info() to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Restore refuses a release whose copy was thinned (it would otherwise restore an empty site)
-- ---------------------------------------------------------------------------------------------------------

alter function public.restore_release(integer) set schema private;
alter function private.restore_release(integer) rename to restore_release_core;
revoke execute on function private.restore_release_core(integer) from public, anon, authenticated;

create function public.restore_release(p_version integer)
returns table (out_id bigint, out_version integer)
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if exists (select 1 from public.content_releases where version = p_version and thinned_at is not null) then
    raise exception 'release_thinned' using errcode = 'P0002';
  end if;
  return query select c.out_id, c.out_version from private.restore_release_core(p_version) c;
end $$;
revoke execute on function public.restore_release(integer) from public, anon, authenticated;
grant execute on function public.restore_release(integer) to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- At most 5 access requests per person per day
-- ---------------------------------------------------------------------------------------------------------

create function private.access_requests_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.access_requests where user_id = new.user_id and created_at > now() - interval '1 day') >= 5 then
    raise exception 'too_many_requests' using errcode = '54000';
  end if;
  return new;
end $$;
revoke execute on function private.access_requests_limit() from public, anon, authenticated;
create trigger access_requests_limit before insert on public.access_requests
  for each row execute function private.access_requests_limit();
