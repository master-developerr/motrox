-- 022 Google Analytics 4 settings (same pattern as the Meta Pixel in 021).
--  * tracking_settings gets the GA4 measurement id (public: it is written into every page), an on/off switch and a switch for
--    "wait for the visitor to press Accept". Nothing secret is stored: GA4 has no token in this setup.
--  * set_google_analytics(): owners only, with two-factor sign-in. The admin then publishes, which rebuilds the website.
--  * get_latest_release() adds these settings to what the website build reads (alongside the Meta Pixel settings).
-- The existing audit trigger on tracking_settings already records who changed it.

alter table public.tracking_settings
  add column ga_measurement_id text check (ga_measurement_id is null or ga_measurement_id ~ '^G-[A-Z0-9]{6,14}$'),
  add column ga_enabled boolean not null default false,
  add column ga_wait_consent boolean not null default false,
  add constraint tracking_settings_ga_id_required check (not ga_enabled or ga_measurement_id is not null);

create function public.set_google_analytics(p_measurement_id text, p_enabled boolean, p_wait_consent boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if p_measurement_id is not null and p_measurement_id !~ '^G-[A-Z0-9]{6,14}$' then
    raise exception 'bad_measurement_id' using errcode = '22023';
  end if;
  if coalesce(p_enabled, false) and p_measurement_id is null then
    raise exception 'measurement_id_required' using errcode = '22023';
  end if;
  update public.tracking_settings set
    ga_measurement_id = p_measurement_id,
    ga_enabled = coalesce(p_enabled, false),
    ga_wait_consent = coalesce(p_wait_consent, false),
    updated_by = (select auth.uid()),
    updated_at = now()
  where id = 1;
end $$;
revoke execute on function public.set_google_analytics(text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.set_google_analytics(text, boolean, boolean) to authenticated;

-- The website build reads the newest release plus the tracking settings (never the Meta test code).
create or replace function public.get_latest_release()
returns table (out_version integer, out_snapshot jsonb, out_created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.version,
         r.snapshot || jsonb_build_object('tracking', (
           select jsonb_build_object(
             'meta_pixel_id', t.meta_pixel_id, 'meta_enabled', t.meta_enabled, 'meta_wait_consent', t.meta_wait_consent,
             'ga_measurement_id', t.ga_measurement_id, 'ga_enabled', t.ga_enabled, 'ga_wait_consent', t.ga_wait_consent)
           from public.tracking_settings t where t.id = 1)),
         r.created_at
  from public.content_releases r order by r.version desc limit 1
$$;
