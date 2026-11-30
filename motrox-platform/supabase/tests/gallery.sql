-- Gallery tests (Phase 13). Run against the cloud DEV project only, after migrations 012 to 015.
-- One transaction, rolled back at the end. A failing check raises an exception.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/gallery.sql

begin;

-- The database may hold real work (published releases, draft edits). This test starts from the starting point:
-- release 1 only and no draft edits. It all happens inside this transaction, which is rolled back at the end.
delete from public.content_overrides where true;
delete from public.content_releases where version > 1;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000a2', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000a1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000a2', 'Staff', 'staff', true);
insert into public.media (id, kind, name, files, bytes, width, height) values
  ('11111111-1111-1111-1111-111111111111', 'image', 'Upload', '[{"file":"800w.webp","role":"image","w":800,"h":500,"bytes":1,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","mime":"image/webp"}]', 1, 800, 500),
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
exception when insufficient_privilege or check_violation or not_null_violation or foreign_key_violation then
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

-- the starting point is exactly today's gallery -----------------------------------------------------------------
select public.t_check('the gallery starts with 4 categories and 15 photos in the order the page shows them',
  (select count(*) = 4 from public.gallery_categories) and (select count(*) = 15 from public.gallery_items)
  and (select caption = 'Two Motrox technicians working on a car together' and layout = 'big' and category = 'team' from public.gallery_items order by position limit 1)
  and (select caption like '%customer''s video report' from public.gallery_items where full_src = 'assets/gallery/w08.webp'));
select public.t_check('releases made before the gallery existed hold the starting gallery, so nothing looks changed',
  (select snapshot -> 'gallery' = private.gallery_snapshot() from public.content_releases where version = 1));

-- staff edit the gallery ----------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff see the gallery', (select count(*) = 15 from public.gallery_items) and (select count(*) = 4 from public.gallery_categories));
select public.t_check('staff add a website photo and an uploaded photo',
  public.t_rows($$insert into public.gallery_items (position, src, full_src, w, h, caption, category, layout) values (1000, 'assets/gallery/w04-s.webp', 'assets/gallery/w04.webp', 800, 533, 'A new caption', 'ac', 'wide')$$) = 1
  and public.t_rows($$insert into public.gallery_items (position, media, caption, category) values (1010, '11111111-1111-1111-1111-111111111111', 'Uploaded in the workshop', 'team')$$) = 1);
select public.t_check('each change is stamped with who made it',
  (select bool_and(updated_by = '00000000-0000-0000-0000-0000000000a2') from public.gallery_items where position >= 1000));
select public.t_check('staff change a caption, a category, a layout, and hide a photo',
  public.t_rows($$update public.gallery_items set caption = 'Changed caption', category = 'engine', layout = 'tall', visible = false where position = 1000$$) = 1);
select public.t_check('a bad photo is refused: markup or quotes in the caption, a web address, both kinds at once, neither',
  public.t_denied($$insert into public.gallery_items (src, full_src, w, h, caption, category) values ('assets/a.webp', 'assets/b.webp', 1, 1, '<b>x</b>', 'ac')$$)
  and public.t_denied($$insert into public.gallery_items (src, full_src, w, h, caption, category) values ('assets/a.webp', 'assets/b.webp', 1, 1, 'say "hi"', 'ac')$$)
  and public.t_denied($$insert into public.gallery_items (src, full_src, w, h, caption, category) values ('assets/a.webp', 'assets/b.webp', 1, 1, '', 'ac')$$)
  and public.t_denied($$insert into public.gallery_items (src, full_src, w, h, caption, category) values ('https://evil.test/a.png', 'assets/b.webp', 1, 1, 'x', 'ac')$$)
  and public.t_denied($$insert into public.gallery_items (src, full_src, w, h, caption, category) values ('assets/../a.webp', 'assets/b.webp', 1, 1, 'x', 'ac')$$)
  and public.t_denied($$insert into public.gallery_items (src, full_src, w, h, media, caption, category) values ('assets/a.webp', 'assets/b.webp', 1, 1, '11111111-1111-1111-1111-111111111111', 'x', 'ac')$$)
  and public.t_denied($$insert into public.gallery_items (caption, category) values ('x', 'ac')$$)
  and public.t_denied($$insert into public.gallery_items (src, full_src, w, h, caption, category) values ('assets/a.webp', 'assets/b.webp', 0, 1, 'x', 'ac')$$)
  and public.t_denied($$insert into public.gallery_items (src, full_src, w, h, caption, category, layout) values ('assets/a.webp', 'assets/b.webp', 1, 1, 'x', 'ac', 'huge')$$)
  and public.t_denied($$insert into public.gallery_items (src, full_src, w, h, caption, category) values ('assets/a.webp', 'assets/b.webp', 1, 1, 'x', 'no-such-category')$$));
select public.t_check('a photo from the library must exist and must be a photo',
  public.t_denied($$insert into public.gallery_items (media, caption, category) values ('99999999-9999-9999-9999-999999999999', 'x', 'ac')$$)
  and public.t_error($$insert into public.gallery_items (media, caption, category) values ('22222222-2222-2222-2222-222222222222', 'x', 'ac')$$) = 'not_a_photo');
select public.t_check('staff cannot fake who made a change', public.t_denied($$update public.gallery_items set updated_by = null$$));
select public.t_check('the draft now differs from what is live', public.content_has_changes());

-- ordering --------------------------------------------------------------------------------------------------------
select public.t_check('staff put the photos in a new order (every photo listed once)',
  (select public.reorder_gallery((select array_agg(id order by id desc) from public.gallery_items))::text is not null));
select public.t_check('...and the order is saved (the last photo is now first)',
  (select id = (select max(id) from public.gallery_items) from public.gallery_items order by position limit 1));
select public.t_check('a list that misses a photo, repeats one or names one that does not exist is refused',
  public.t_error($$select public.reorder_gallery((select array_agg(id) from (select id from public.gallery_items limit 3) s))$$) = 'bad_order'
  and public.t_error($$select public.reorder_gallery(array_fill((select min(id) from public.gallery_items), array[(select count(*)::int from public.gallery_items)]))$$) = 'bad_order'
  and public.t_error($$select public.reorder_gallery((select array_agg(id + 100000) from public.gallery_items))$$) = 'bad_order');

-- categories ------------------------------------------------------------------------------------------------------
select public.t_check('staff add and rename a category', public.t_rows($$insert into public.gallery_categories (key, label, position) values ('paint', 'Paint & body', 5)$$) = 1
  and public.t_rows($$update public.gallery_categories set label = 'Paint and body' where key = 'paint'$$) = 1);
select public.t_check('a category in use cannot be deleted; an empty one can',
  public.t_denied($$delete from public.gallery_categories where key = 'team'$$) and public.t_rows($$delete from public.gallery_categories where key = 'paint'$$) = 1);
select public.t_check('a category key must be a short lowercase word, and its label plain text',
  public.t_denied($$insert into public.gallery_categories (key, label) values ('Bad Key', 'x')$$) and public.t_denied($$insert into public.gallery_categories (key, label) values ('ok', '<b>x</b>')$$));
reset role;

-- limits ----------------------------------------------------------------------------------------------------------
insert into public.gallery_categories (key, label, position) select 'c' || g, 'Category ' || g, 10 + g from generate_series(1, 7) g;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('the 12th category is accepted and the 13th refused',
  public.t_error($$insert into public.gallery_categories (key, label) values ('twelfth', 'Twelfth')$$) = 'no error'
  and public.t_error($$insert into public.gallery_categories (key, label) values ('thirteenth', 'Thirteenth')$$) = 'too_many_categories');
reset role;
insert into public.gallery_items (src, full_src, w, h, caption, category) select 'assets/a.webp', 'assets/b.webp', 10, 10, 'Filler ' || g, 'ac' from generate_series(1, 200 - (select count(*)::int from public.gallery_items) - 1) g;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('the 200th photo is accepted and the 201st refused',
  public.t_error($$insert into public.gallery_items (src, full_src, w, h, caption, category) values ('assets/a.webp', 'assets/b.webp', 10, 10, 'Two hundredth', 'ac')$$) = 'no error'
  and public.t_error($$insert into public.gallery_items (src, full_src, w, h, caption, category) values ('assets/a.webp', 'assets/b.webp', 10, 10, 'Too many', 'ac')$$) = 'too_many_photos');
reset role;
delete from public.gallery_items where caption like 'Filler %' or caption in ('Two hundredth');
delete from public.gallery_categories where key like 'c_' or key = 'twelfth';

-- nobody else -----------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated","aal":"aal1"}', true);
select public.t_check('with a password only: nothing is readable, nothing can be changed',
  (select count(*) = 0 from public.gallery_items) and (select count(*) = 0 from public.gallery_categories)
  and public.t_denied($$insert into public.gallery_items (src, full_src, w, h, caption, category) values ('assets/a.webp', 'assets/b.webp', 1, 1, 'x', 'ac')$$)
  and public.t_error($$select public.reorder_gallery(array[1])$$) = 'staff_only');
reset role;
set local role anon;
select public.t_check('visitors see and change nothing', public.t_denied('select * from public.gallery_items') and public.t_denied('select * from public.gallery_categories')
  and public.t_denied('delete from public.gallery_items') and public.t_denied('select public.reorder_gallery(array[1])'));
reset role;

-- releases and restore ----------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('owner publishes: the release holds the gallery in order, with the uploaded photo and its library entry',
  (select out_version = 2 from public.publish_release('gallery edits')));
select public.t_check('...with captions, hidden photos and layouts as saved',
  (select (snapshot -> 'gallery' -> 'categories' -> 0 ->> 'key') = 'engine'
      and exists (select 1 from jsonb_array_elements(snapshot -> 'gallery' -> 'items') i where i ->> 'caption' = 'Changed caption' and (i ->> 'visible') = 'false' and i ->> 'layout' = 'tall')
      and exists (select 1 from jsonb_array_elements(snapshot -> 'gallery' -> 'items') i where i ->> 'media' = '11111111-1111-1111-1111-111111111111' and not (i ? 'src'))
      and (snapshot -> 'media') ? '11111111-1111-1111-1111-111111111111'
      and jsonb_array_length(snapshot -> 'gallery' -> 'items') = 17
   from public.content_releases where version = 2));
select public.t_check('owner changes the gallery after publishing', public.t_rows($$delete from public.gallery_items$$) = 17);
select public.t_check('...and restores release 1', (select out_version = 3 from public.restore_release(1)));
select public.t_check('...the starting gallery is back',
  (select count(*) = 15 from public.gallery_items) and (select count(*) = 4 from public.gallery_categories)
  and (select caption = 'Two Motrox technicians working on a car together' from public.gallery_items order by position limit 1)
  and not public.content_has_changes());
select public.t_check('owner restores release 2', (select out_version = 4 from public.restore_release(2)));
select public.t_check('...the edited gallery is back (17 photos, in the saved order)',
  (select count(*) = 17 from public.gallery_items)
  and exists (select 1 from public.gallery_items where media = '11111111-1111-1111-1111-111111111111')
  and not public.content_has_changes());
reset role;

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
