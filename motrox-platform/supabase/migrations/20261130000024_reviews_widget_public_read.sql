-- 024 Let the home page ask which Google reviews widget to show, so switching TO Trustindex needs no publishing.
--  * public_reviews_widget(): returns one word, 'sociablekit' or 'trustindex', to anyone (the website visitor's browser).
--    It reveals nothing else: no other setting, no id, no person. The word is already public (it decides which script loads).
--  * The page only asks when its built copy still says SociableKIT. Once a build has written 'trustindex' into config.js the page
--    loads Trustindex straight away (so going back to SociableKIT is done by publishing, as agreed).
-- The tracking_settings table itself stays closed to visitors and staff.

create function public.public_reviews_widget() returns text
language sql stable security definer set search_path = public as $$
  select t.reviews_widget from public.tracking_settings t where t.id = 1
$$;
revoke execute on function public.public_reviews_widget() from public, anon, authenticated;
grant execute on function public.public_reviews_widget() to anon, authenticated;
