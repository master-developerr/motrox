-- Blog tests (Phase 13). Run against the cloud DEV project only, after migrations 012 to 016.
-- One transaction, rolled back at the end. A failing check raises an exception.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/blog.sql

begin;

-- The database may hold real work (published releases, draft edits). This test starts from the starting point:
-- release 1 only and no draft edits. It all happens inside this transaction, which is rolled back at the end.
delete from public.content_overrides where true;
delete from public.content_releases where version > 1;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000b1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000b2', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000b1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000b2', 'Staff', 'staff', true);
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

-- the starting point is exactly today's blog ---------------------------------------------------------------------
select public.t_check('the blog starts with the three posts the site has, all published, newest first in a release',
  (select count(*) = 3 and bool_and(status = 'published') from public.blog_posts)
  and (select jsonb_array_length(private.blog_snapshot() -> 'posts') = 3)
  and (private.blog_snapshot() -> 'posts' -> 0 ->> 'slug') = 'dubai-heat-and-your-car'
  and (private.blog_snapshot() -> 'posts' -> 2 ->> 'slug') = 'signs-your-brakes-need-attention');
select public.t_check('releases made before the blog existed hold the starting posts, so nothing looks changed',
  (select snapshot -> 'blog' = private.blog_snapshot() from public.content_releases where version = 1));

-- staff write posts ------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff see the posts', (select count(*) = 3 from public.blog_posts));
select public.t_check('staff start a draft with a website photo',
  public.t_rows($$insert into public.blog_posts (slug, title, seo_title, description, category, read_minutes, hero_src, hero_srcset, hero_alt, services, body) values
    ('new-post', 'A new post', 'A new post | Motrox', 'What this post is about.', 'Servicing', 3, 'assets/workshop/g2.webp', '[{"src":"assets/workshop/g2-800.webp","w":800},{"src":"assets/workshop/g2.webp","w":1300}]',
     'Engine bay', '[{"path":"services/major-service.html","label":"Major service"}]', E'First paragraph with **bold** and a [link](../services/brake-service.html).\n\n## A heading\n\n- one\n- two')$$) = 1);
reset role; -- private.blog_snapshot() is not callable by signed-in users, so these two checks read it as the owner
select public.t_check('a draft is not in releases, and does not count as an unpublished change',
  (select jsonb_array_length(private.blog_snapshot() -> 'posts') = 3) and not public.content_has_changes());
set local role authenticated;
select public.t_check('the post records who wrote it, the dates, and starts as a draft',
  (select status = 'draft' and created_by = '00000000-0000-0000-0000-0000000000b2' and updated_by = '00000000-0000-0000-0000-0000000000b2'
      and published_on = (now() at time zone 'Asia/Dubai')::date from public.blog_posts where slug = 'new-post'));
select public.t_check('staff start a draft with an uploaded photo',
  public.t_rows($$insert into public.blog_posts (slug, title, seo_title, description, category, read_minutes, hero_media, hero_alt, body) values
    ('with-upload', 'With an upload', 'With an upload', 'Described.', 'Safety', 2, '11111111-1111-1111-1111-111111111111', 'The workshop', 'Body text.')$$) = 1);
select public.t_check('staff publish a post', public.t_rows($$update public.blog_posts set status = 'published' where slug = 'new-post'$$) = 1);
reset role;
select public.t_check('...it enters the release data and counts as a change',
  (select jsonb_array_length(private.blog_snapshot() -> 'posts') = 4) and public.content_has_changes());
set local role authenticated;
select public.t_check('a bad post is refused: address, markup, lengths, reading time, links, services, photo',
  public.t_denied($$update public.blog_posts set slug = 'Bad Slug' where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set slug = 'index' where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set slug = repeat('a', 61) where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set title = '<b>x</b>' where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set title = '' where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set seo_title = repeat('x', 71) where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set description = repeat('x', 201) where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set read_minutes = 0 where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set read_minutes = 61 where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set body = 'Click [here](javascript:alert(1))' where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set body = 'Click [here](http://insecure.test)' where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set body = repeat('x', 20001) where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set services = '[{"path":"https://evil.test","label":"x"}]' where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set services = '[{"path":"services/a.html","label":"1"},{"path":"services/a.html","label":"2"},{"path":"services/a.html","label":"3"},{"path":"services/a.html","label":"4"},{"path":"services/a.html","label":"5"}]' where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set hero_alt = '<x>' where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set hero_src = 'assets/a.webp', hero_srcset = '[{"src":"assets/a.webp","w":1}]' where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set hero_media = null where slug = 'with-upload'$$)
  and public.t_denied($$update public.blog_posts set hero_media = '99999999-9999-9999-9999-999999999999' where slug = 'with-upload'$$));
select public.t_check('good links are accepted: a web address, a page of the site, an email',
  public.t_rows($$update public.blog_posts set body = 'See [us](https://www.motroxauto.ae/), [brakes](../services/brake-service.html), [mail](mailto:info@motroxauto.ae) and [call](tel:+97144918009).' where slug = 'with-upload'$$) = 1);
select public.t_check('a video cannot be the photo of a post', public.t_error($$update public.blog_posts set hero_media = '22222222-2222-2222-2222-222222222222' where slug = 'with-upload'$$) = 'not_a_photo');
select public.t_check('two posts cannot share an address',
  public.t_error($$update public.blog_posts set slug = 'new-post' where slug = 'with-upload'$$) = 'slug_taken'
  or public.t_denied($$update public.blog_posts set slug = 'new-post' where slug = 'with-upload'$$));

-- addresses change, and the old one is remembered ---------------------------------------------------------------
select public.t_check('a published post is renamed', public.t_rows($$update public.blog_posts set slug = 'renamed-post' where slug = 'new-post'$$) = 1);
select public.t_check('...and remembers the old address (for a redirect)', (select old_slugs = array['new-post'] from public.blog_posts where slug = 'renamed-post'));
select public.t_check('a draft is renamed', public.t_rows($$update public.blog_posts set slug = 'renamed-draft' where slug = 'with-upload'$$) = 1);
select public.t_check('...and does not remember its old address', (select old_slugs = '{}' from public.blog_posts where slug = 'renamed-draft'));
select public.t_check('an address that a published post redirects from cannot be taken by another post',
  public.t_denied($$update public.blog_posts set slug = 'new-post' where slug = 'renamed-draft'$$)
  or public.t_error($$update public.blog_posts set slug = 'new-post' where slug = 'renamed-draft'$$) = 'slug_taken');
select public.t_check('going back to the earlier address', public.t_rows($$update public.blog_posts set slug = 'new-post' where slug = 'renamed-post'$$) = 1);
select public.t_check('...ends its redirect, and the address it left now redirects',
  (select old_slugs = array['renamed-post'] from public.blog_posts where slug = 'new-post'));
select public.t_check('editing a post stamps today as its change date',
  (select modified_on = (now() at time zone 'Asia/Dubai')::date from public.blog_posts where slug = 'new-post'));

-- who may delete ------------------------------------------------------------------------------------------------------
select public.t_check('only a draft can be deleted',
  public.t_rows($$delete from public.blog_posts where slug = 'new-post'$$) = 0
  and public.t_rows($$delete from public.blog_posts where slug = 'renamed-draft'$$) = 1);
select public.t_check('staff cannot fake who wrote or changed a post', public.t_denied($$update public.blog_posts set created_by = null$$) and public.t_denied($$update public.blog_posts set updated_by = null$$));
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated","aal":"aal1"}', true);
select public.t_check('with a password only: no posts are readable or writable',
  (select count(*) = 0 from public.blog_posts)
  and public.t_denied($$insert into public.blog_posts (slug, title, seo_title, description, category, hero_src, hero_srcset, hero_alt, body) values ('x', 'x', 'x', 'x', 'x', 'assets/a.webp', '[{"src":"assets/a.webp","w":1}]', 'x', 'x')$$));
reset role;
set local role anon;
select public.t_check('visitors see and change nothing', public.t_denied('select * from public.blog_posts') and public.t_denied('delete from public.blog_posts'));
reset role;

-- releases and restore ------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('owner publishes: the release holds the four published posts, with photo, services and article',
  (select out_version = 2 from public.publish_release('blog')));
select public.t_check('...the new post is complete in the release, and the draft is not there',
  (select exists (select 1 from jsonb_array_elements(snapshot -> 'blog' -> 'posts') p where p ->> 'slug' = 'new-post' and (p -> 'hero' ->> 'src') = 'assets/workshop/g2.webp'
                   and jsonb_array_length(p -> 'services') = 1 and (p ->> 'body') like '%**bold**%')
      and jsonb_array_length(snapshot -> 'blog' -> 'posts') = 4
   from public.content_releases where version = 2));
select public.t_check('owner shelves a published post under another address, and a new draft takes the address the release needs',
  public.t_rows($$update public.blog_posts set status = 'draft', slug = 'shelved-post' where slug = 'new-post'$$) = 1
  and public.t_rows($$insert into public.blog_posts (slug, title, seo_title, description, category, hero_src, hero_srcset, hero_alt, body) values ('new-post', 'Newer draft', 'x', 'x', 'x', 'assets/a.webp', '[{"src":"assets/a.webp","w":1}]', 'x', 'x')$$) = 1);
select public.t_check('...and nothing published uses either address', not exists (select 1 from public.blog_posts where status = 'published' and slug in ('new-post', 'shelved-post')));
select public.t_check('owner restores release 2', (select out_version = 3 from public.restore_release(2)));
select public.t_check('...the four posts are back as published; the newer draft stays a draft under a different address',
  (select count(*) = 4 from public.blog_posts where status = 'published')
  and (select status = 'published' from public.blog_posts where slug = 'new-post' and title = 'A new post')
  and (select status = 'draft' and slug like 'new-post-draft-%' from public.blog_posts where title = 'Newer draft')
  and not public.content_has_changes());
select public.t_check('owner restores release 1', (select out_version = 4 from public.restore_release(1)));
select public.t_check('...the new post becomes a draft (nothing is deleted) and the three starting posts stay',
  (select count(*) = 3 from public.blog_posts where status = 'published')
  and (select status = 'draft' from public.blog_posts where slug = 'new-post')
  and (select count(*) = 5 from public.blog_posts)
  and not public.content_has_changes());
reset role;

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
