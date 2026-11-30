-- 021 Meta Pixel and Conversions API settings.
--  * tracking_settings: one row. The Meta Pixel id (public: it is written into every page), whether the pixel is on, and
--    whether it should wait for the visitor to press Accept on the cookie banner. A test event code (from Meta's Test Events
--    screen) is kept here too but is NEVER put on the website.
--  * set_meta_pixel(): owners only, with two-factor sign-in. The admin then publishes, which rebuilds the website with the pixel.
--  * get_latest_release() now adds these settings (without the test code) to what the website build reads, so the pixel reaches
--    every page through the same publish pipeline as everything else.
--  * get_tracking_config(): the Worker (service key) reads the id and test code to send the server-side Conversions API event.
--    The Conversions API access token is a secret: it lives only as a Worker secret and is never in the database.
--  * The Worker records the result of each server-side send in system_heartbeats ('meta_capi') so the admin can see it works.

create table public.tracking_settings (
  id smallint primary key default 1 check (id = 1),
  meta_pixel_id text check (meta_pixel_id is null or meta_pixel_id ~ '^[0-9]{10,20}$'),
  meta_enabled boolean not null default false,
  -- false: the pixel does not wait for "Accept" (an explicit "No thanks" or Global Privacy Control still switches it off).
  -- true: it waits for "Accept", like the site's other measurement tools.
  meta_wait_consent boolean not null default false,
  meta_test_event_code text check (meta_test_event_code is null or meta_test_event_code ~ '^TEST[A-Z0-9]{1,20}$'),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  check (not meta_enabled or meta_pixel_id is not null)
);
insert into public.tracking_settings (id) values (1);
create index tracking_settings_updated_by_idx on public.tracking_settings (updated_by);
alter table public.tracking_settings enable row level security;
revoke all on public.tracking_settings from anon, authenticated;
grant select on public.tracking_settings to authenticated;
create policy tracking_settings_owner_read on public.tracking_settings
  for select to authenticated using ((select private.is_owner()));
create trigger audit_tracking_settings after update on public.tracking_settings
  for each row execute function public.audit_row();

create function public.set_meta_pixel(p_pixel_id text, p_enabled boolean, p_wait_consent boolean, p_test_code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if p_pixel_id is not null and p_pixel_id !~ '^[0-9]{10,20}$' then
    raise exception 'bad_pixel_id' using errcode = '22023';
  end if;
  if coalesce(p_enabled, false) and p_pixel_id is null then
    raise exception 'pixel_id_required' using errcode = '22023';
  end if;
  if nullif(p_test_code, '') is not null and p_test_code !~ '^TEST[A-Z0-9]{1,20}$' then
    raise exception 'bad_test_code' using errcode = '22023';
  end if;
  update public.tracking_settings set
    meta_pixel_id = p_pixel_id,
    meta_enabled = coalesce(p_enabled, false),
    meta_wait_consent = coalesce(p_wait_consent, false),
    meta_test_event_code = nullif(p_test_code, ''),
    updated_by = (select auth.uid()),
    updated_at = now()
  where id = 1;
end $$;
revoke execute on function public.set_meta_pixel(text, boolean, boolean, text) from public, anon, authenticated;
grant execute on function public.set_meta_pixel(text, boolean, boolean, text) to authenticated;

create function public.get_tracking_config()
returns table (out_pixel_id text, out_enabled boolean, out_test_event_code text)
language sql stable security definer set search_path = public as $$
  select t.meta_pixel_id, t.meta_enabled, t.meta_test_event_code from public.tracking_settings t where t.id = 1
$$;
revoke execute on function public.get_tracking_config() from public, anon, authenticated;
grant execute on function public.get_tracking_config() to service_role;

-- The website build reads the newest release plus the tracking settings (never the test code).
create or replace function public.get_latest_release()
returns table (out_version integer, out_snapshot jsonb, out_created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.version,
         r.snapshot || jsonb_build_object('tracking', (
           select jsonb_build_object('meta_pixel_id', t.meta_pixel_id, 'meta_enabled', t.meta_enabled, 'meta_wait_consent', t.meta_wait_consent)
           from public.tracking_settings t where t.id = 1)),
         r.created_at
  from public.content_releases r order by r.version desc limit 1
$$;

-- one more kind of heartbeat: the last server-side Conversions API send
alter table public.system_heartbeats drop constraint system_heartbeats_name_check;
alter table public.system_heartbeats add constraint system_heartbeats_name_check
  check (name in ('keepalive', 'backup', 'retention', 'meta_capi'));
