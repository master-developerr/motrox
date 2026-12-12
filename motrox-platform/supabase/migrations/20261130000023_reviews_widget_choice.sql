-- 023 Which Google reviews widget the home page shows (SociableKIT or Trustindex), switched from the admin in one click.
--  * tracking_settings gets one word, reviews_widget. 'sociablekit' is the starting value (what the site shows today).
--  * set_reviews_widget(): owners only, with two-factor sign-in (the same rule as Meta Pixel and Google Analytics). The admin then
--    publishes, which rebuilds the website; the build writes the choice into the public settings file (assets/js/config.js).
--  * get_latest_release() adds the choice to what the website build reads (alongside the Meta Pixel and Analytics settings).
-- The existing audit trigger on tracking_settings already records who changed it. Nothing secret is stored.

alter table public.tracking_settings
  add column reviews_widget text not null default 'sociablekit' check (reviews_widget in ('sociablekit', 'trustindex'));

create function public.set_reviews_widget(p_widget text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if p_widget is null or p_widget not in ('sociablekit', 'trustindex') then
    raise exception 'bad_widget' using errcode = '22023';
  end if;
  update public.tracking_settings set
    reviews_widget = p_widget,
    updated_by = (select auth.uid()),
    updated_at = now()
  where id = 1;
end $$;
revoke execute on function public.set_reviews_widget(text) from public, anon, authenticated;
grant execute on function public.set_reviews_widget(text) to authenticated;

-- The website build reads the newest release plus the tracking settings (never the Meta test code).
create or replace function public.get_latest_release()
returns table (out_version integer, out_snapshot jsonb, out_created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.version,
         r.snapshot || jsonb_build_object('tracking', (
           select jsonb_build_object(
             'meta_pixel_id', t.meta_pixel_id, 'meta_enabled', t.meta_enabled, 'meta_wait_consent', t.meta_wait_consent,
             'ga_measurement_id', t.ga_measurement_id, 'ga_enabled', t.ga_enabled, 'ga_wait_consent', t.ga_wait_consent,
             'reviews_widget', t.reviews_widget)
           from public.tracking_settings t where t.id = 1)),
         r.created_at
  from public.content_releases r order by r.version desc limit 1
$$;
