-- Reviews tests (Phase 13, stage 13.4). Run against the cloud DEV project only, after migration 018.
-- One transaction, rolled back at the end. A failing check raises an exception.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/reviews.sql

begin;

-- The database may hold real work. This test starts from the starting point: release 1 only, no draft edits and no
-- reviews. It all happens inside this transaction, which is rolled back at the end.
delete from public.content_overrides where true;
delete from public.content_releases where version > 1;
delete from public.reviews where true;
update public.review_settings set google_rating = null, google_review_count = null where id = 1;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000d2', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000d1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000d2', 'Staff', 'staff', true);
insert into public.media (id, kind, name, files, bytes, width, height) values
  ('11111111-1111-1111-1111-111111111111', 'image', 'Customer', '[{"file":"800w.webp","role":"image","w":800,"h":800,"bytes":1,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","mime":"image/webp"}]', 1, 800, 800),
  ('22222222-2222-2222-2222-222222222222', 'video', 'Film', '[{"file":"video.mp4","role":"video","bytes":1,"sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","mime":"video/mp4"}]', 1, null, null);

create table public.t_results (name text, ok boolean);
alter table public.t_results disable row level security;
grant all on public.t_results to public;

create function public.t_check(test_name text, ok boolean) returns void
  language plpgsql as $$
begin
  insert into public.t_results values (test_name, ok);
  if ok is not true then raise exception 'FAILED: %', test_name; end if;
end $$;
create function public.t_denied(stmt text) returns boolean
  language plpgsql as $$
begin
  execute stmt;
  return false;
exception when insufficient_privilege or check_violation or not_null_violation or foreign_key_violation or unique_violation then
  return true;
end $$;
create function public.t_error(stmt text) returns text
  language plpgsql as $$
begin
  execute stmt;
  return 'no error';
exception when others then
  return sqlerrm;
end $$;
create function public.t_rows(stmt text) returns bigint
  language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function public.t_check(text, boolean), public.t_denied(text), public.t_error(text), public.t_rows(text) to public;

-- the starting point ---------------------------------------------------------------------------------------------------
select public.t_check('the website starts with no reviews, and no Google rating', (select count(*) = 0 from public.reviews) and (select google_rating is null and google_review_count is null from public.review_settings));
select public.t_check('earlier releases hold the starting reviews (none), so restoring one clears the reviews',
  (select snapshot -> 'reviews' -> 'items' = '[]'::jsonb and snapshot -> 'reviews' -> 'settings' = '{"google_rating": null, "google_review_count": null}'::jsonb from public.content_releases where version = 1));

-- staff write reviews --------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff add a review; it is not shown until someone marks it genuine',
  public.t_rows($$insert into public.reviews (author, car, body, rating, source, review_date) values ('Sara K.', 'BMW X5', 'They found the fault two other garages missed.', 5, 'Google', '2026-03-14')$$) = 1);
select public.t_check('...it starts hidden-by-default rules: not genuine, visible, on both pages, last in the order, with who wrote it',
  (select genuine = false and visible and on_home and on_offer and position = 10 and created_by = '00000000-0000-0000-0000-0000000000d2' and updated_by = '00000000-0000-0000-0000-0000000000d2' from public.reviews where author = 'Sara K.'));
select public.t_check('a second review goes after the first', public.t_rows($$insert into public.reviews (author, body) values ('Omar', 'Honest and fast.')$$) = 1);
select public.t_check('...at the next place', (select position = 20 from public.reviews where author = 'Omar'));
select public.t_check('a bad review is refused: name, text, stars, source, markup',
  public.t_denied($$insert into public.reviews (author, body) values ('', 'x')$$)
  and public.t_denied($$insert into public.reviews (author, body) values ('<b>x</b>', 'x')$$)
  and public.t_denied($$insert into public.reviews (author, body) values ('A', '')$$)
  and public.t_denied($$insert into public.reviews (author, body) values ('A', 'a <script> b')$$)
  and public.t_denied($$insert into public.reviews (author, body) values ('A', repeat('x', 601))$$)
  and public.t_denied($$insert into public.reviews (author, body, rating) values ('A', 'x', 0)$$)
  and public.t_denied($$insert into public.reviews (author, body, rating) values ('A', 'x', 6)$$)
  and public.t_denied($$insert into public.reviews (author, body, source) values ('A', 'x', 'Yelp')$$)
  and public.t_denied($$insert into public.reviews (author, car, body) values ('A', 'a"b', 'x')$$)
  and public.t_denied($$insert into public.reviews (author, body, photo_alt) values ('A', 'x', '<i>')$$));
select public.t_check('the customers own quotes are fine in the text', public.t_rows($$insert into public.reviews (author, body) values ('Lina', 'They said "no problem" and it was.')$$) = 1);
select public.t_check('a photo must be an uploaded photo, not a video or something that does not exist',
  public.t_error($$insert into public.reviews (author, body, photo_media) values ('A', 'x', '22222222-2222-2222-2222-222222222222')$$) = 'not_a_photo'
  and public.t_denied($$insert into public.reviews (author, body, photo_media) values ('A', 'x', '99999999-9999-9999-9999-999999999999')$$));
select public.t_check('an uploaded photo is accepted', public.t_rows($$update public.reviews set photo_media = '11111111-1111-1111-1111-111111111111', photo_alt = 'Sara with her car' where author = 'Sara K.'$$) = 1);
select public.t_check('staff cannot fake who wrote or changed a review', public.t_denied($$update public.reviews set created_by = null$$) and public.t_denied($$update public.reviews set updated_by = null$$));
select public.t_check('staff can mark a review genuine', public.t_rows($$update public.reviews set genuine = true where author in ('Sara K.', 'Omar')$$) = 2);

-- order -----------------------------------------------------------------------------------------------------------------
select public.t_check('staff put the reviews in a new order (each listed once)', (select public.reorder_reviews((select array_agg(id order by position desc) from public.reviews))::text is not null));
select public.t_check('...the order is saved', (select author = 'Lina' from public.reviews order by position limit 1) and (select author = 'Sara K.' from public.reviews order by position desc limit 1));
select public.t_check('a list that misses a review, repeats one or names one that does not exist is refused',
  public.t_error($$select public.reorder_reviews((select array_agg(id) from (select id from public.reviews limit 2) s))$$) = 'bad_order'
  and public.t_error($$select public.reorder_reviews(array_fill((select min(id) from public.reviews), array[(select count(*)::int from public.reviews)]))$$) = 'bad_order'
  and public.t_error($$select public.reorder_reviews((select array_agg(id + 100000) from public.reviews))$$) = 'bad_order');

-- the limit ---------------------------------------------------------------------------------------------------------------
reset role;
insert into public.reviews (author, body) select 'Filler ' || g, 'x' from generate_series(1, 20) g;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('the 24th review is accepted and the 25th refused',
  public.t_error($$insert into public.reviews (author, body) values ('Twenty-fourth', 'x')$$) = 'no error'
  and public.t_error($$insert into public.reviews (author, body) values ('Twenty-fifth', 'x')$$) = 'too_many_reviews');
reset role;
delete from public.reviews where author like 'Filler %' or author like 'Twenty-%';

-- the Google rating and count ---------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff set the Google rating and review count together', public.t_rows($$update public.review_settings set google_rating = 4.9, google_review_count = 212 where id = 1$$) = 1);
select public.t_check('...with who changed it', (select google_rating = 4.9 and google_review_count = 212 and updated_by = '00000000-0000-0000-0000-0000000000d2' from public.review_settings));
select public.t_check('one without the other, or a number out of range, is refused',
  public.t_denied($$update public.review_settings set google_rating = null where id = 1$$) and public.t_denied($$update public.review_settings set google_review_count = null where id = 1$$)
  and public.t_denied($$update public.review_settings set google_rating = 5.5 where id = 1$$) and public.t_denied($$update public.review_settings set google_rating = 0.5 where id = 1$$)
  and public.t_denied($$update public.review_settings set google_review_count = 0 where id = 1$$));

-- who may see and change ------------------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated","aal":"aal1"}', true);
select public.t_check('with a password only: nothing is readable, nothing can be changed',
  (select count(*) = 0 from public.reviews) and (select count(*) = 0 from public.review_settings)
  and public.t_denied($$insert into public.reviews (author, body) values ('X', 'x')$$) and public.t_error($$select public.reorder_reviews(array[1])$$) = 'staff_only');
reset role;
set local role anon;
select public.t_check('visitors see and change nothing', public.t_denied('select * from public.reviews') and public.t_denied('select * from public.review_settings')
  and public.t_denied('delete from public.reviews') and public.t_denied('select public.reorder_reviews(array[1])'));
reset role;

-- releases and restore ----------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('an owner publishes: the release holds the reviews with their flags, in order', (select out_version = 2 from public.publish_release('reviews')));
select public.t_check('...every review, its photo, the switches and the rating',
  (select jsonb_array_length(snapshot -> 'reviews' -> 'items') = 3
      and (snapshot -> 'reviews' -> 'items' -> 0 ->> 'author') = 'Lina' and (snapshot -> 'reviews' -> 'items' -> 2 ->> 'author') = 'Sara K.'
      and (snapshot -> 'reviews' -> 'items' -> 2 ->> 'photo_media') = '11111111-1111-1111-1111-111111111111'
      and (snapshot -> 'reviews' -> 'items' -> 2 ->> 'genuine')::boolean and not (snapshot -> 'reviews' -> 'items' -> 0 ->> 'genuine')::boolean
      and (snapshot -> 'reviews' -> 'settings' ->> 'google_rating')::numeric = 4.9 and (snapshot -> 'reviews' -> 'settings' ->> 'google_review_count')::integer = 212
   from public.content_releases where version = 2));
select public.t_check('...the review photo is in the library entries of the release, because that review will be shown',
  (select snapshot -> 'media' ? '11111111-1111-1111-1111-111111111111' from public.content_releases where version = 2));
select public.t_check('the owner changes the reviews after publishing', public.t_rows($$delete from public.reviews where author = 'Omar'$$) = 1);
select public.t_check('...and restores release 2', (select out_version = 3 from public.restore_release(2)));
select public.t_check('...all three reviews are back, in the saved order, with their photo and flags',
  (select count(*) = 3 from public.reviews)
  and (select array_agg(author order by position) = array['Lina', 'Omar', 'Sara K.'] from public.reviews)
  and (select photo_media = '11111111-1111-1111-1111-111111111111' and photo_alt = 'Sara with her car' and genuine and source = 'Google' and review_date = date '2026-03-14' from public.reviews where author = 'Sara K.')
  and (select google_rating = 4.9 and google_review_count = 212 from public.review_settings)
  and not public.content_has_changes());
select public.t_check('restoring the starting release puts the reviews back to none, and the rating to unset', (select out_version = 4 from public.restore_release(1)));
select public.t_check('...there are no reviews and no Google rating', (select count(*) = 0 from public.reviews) and (select google_rating is null and google_review_count is null from public.review_settings));
reset role;

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
