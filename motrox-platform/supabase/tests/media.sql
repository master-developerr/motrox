-- Media library tests (Phase 13: uploaded photos and videos). Run against the cloud DEV project only, after migrations 012, 013 and 014.
-- One transaction, rolled back at the end. A failing check raises an exception.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/media.sql

begin;

-- The database may hold real work (published releases, draft edits). This test starts from the starting point:
-- release 1 only and no draft edits. It all happens inside this transaction, which is rolled back at the end.
delete from public.content_overrides where true;
delete from public.content_releases where version > 1;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000f2', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000f1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000f2', 'Staff', 'staff', true);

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

-- the Worker adds files (service key only) -------------------------------------------------------------------
set local role service_role;
select public.t_check('the Worker adds a photo with its sizes and fingerprints',
  (select public.add_media('11111111-1111-1111-1111-111111111111', 'image', 'Front of the workshop', 'The workshop front in Al Quoz', 1600, 1000,
    '[{"file":"800.webp","role":"image","w":800,"h":500,"bytes":40000,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","mime":"image/webp"},
      {"file":"1600.webp","role":"image","w":1600,"h":1000,"bytes":120000,"sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","mime":"image/webp"}]'::jsonb,
    160000, '00000000-0000-0000-0000-0000000000f2') = '11111111-1111-1111-1111-111111111111'));
select public.t_check('...and a video with its poster',
  (select public.add_media('22222222-2222-2222-2222-222222222222', 'video', 'Hero video', null, 1920, 1080,
    '[{"file":"hero.mp4","role":"video","bytes":9000000,"sha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","mime":"video/mp4"},
      {"file":"poster.webp","role":"poster","w":1920,"h":1080,"bytes":90000,"sha256":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","mime":"image/webp"}]'::jsonb,
    9090000, '00000000-0000-0000-0000-0000000000f2') = '22222222-2222-2222-2222-222222222222'));
select public.t_check('a bad file entry is refused: a path in the name, a wrong type, a bad fingerprint, no files, too many',
  public.t_denied($$select public.add_media(gen_random_uuid(), 'image', 'x', null, 10, 10, '[{"file":"../x.webp","role":"image","bytes":1,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","mime":"image/webp"}]'::jsonb, 1, null)$$)
  and public.t_denied($$select public.add_media(gen_random_uuid(), 'image', 'x', null, 10, 10, '[{"file":"x.exe","role":"image","bytes":1,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","mime":"application/x-msdownload"}]'::jsonb, 1, null)$$)
  and public.t_denied($$select public.add_media(gen_random_uuid(), 'image', 'x', null, 10, 10, '[{"file":"x.webp","role":"image","bytes":1,"sha256":"nothex","mime":"image/webp"}]'::jsonb, 1, null)$$)
  and public.t_denied($$select public.add_media(gen_random_uuid(), 'image', 'x', null, 10, 10, '[]'::jsonb, 1, null)$$)
  and public.t_denied($$select public.add_media(gen_random_uuid(), 'image', '<b>x</b>', null, 10, 10, '[{"file":"x.webp","role":"image","bytes":1,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","mime":"image/webp"}]'::jsonb, 1, null)$$)
  and public.t_denied($$select public.add_media(gen_random_uuid(), 'image', 'x', '<script>', 10, 10, '[{"file":"x.webp","role":"image","bytes":1,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","mime":"image/webp"}]'::jsonb, 1, null)$$));
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff cannot add or change library rows themselves', public.t_denied($$select public.add_media(gen_random_uuid(), 'image', 'x', null, 1, 1, '[]'::jsonb, 1, null)$$)
  and public.t_denied($$insert into public.media (kind, name, files, bytes) values ('image', 'x', '[]', 1)$$)
  and public.t_denied($$update public.media set name = 'renamed'$$) and public.t_denied($$delete from public.media$$));
select public.t_check('staff see the library, and who may upload', (select count(*) = 2 from public.media where id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222')) and public.content_can_upload());
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated","aal":"aal1"}', true);
select public.t_check('with a password only: no library, no uploading, no archiving',
  (select count(*) = 0 from public.media) and not public.content_can_upload()
  and public.t_error($$select public.archive_media('11111111-1111-1111-1111-111111111111')$$) = 'staff_only');
reset role;
set local role anon;
select public.t_check('visitors see and do nothing', public.t_denied('select * from public.media') and public.t_denied('select public.content_can_upload()')
  and public.t_denied($$select public.archive_media('11111111-1111-1111-1111-111111111111')$$)
  and public.t_denied($$select public.add_media(gen_random_uuid(), 'image', 'x', null, 1, 1, '[]'::jsonb, 1, null)$$));
reset role;

-- edits that use library files -------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff replace a photo with an uploaded one, and a video with an uploaded video',
  public.t_rows($$insert into public.content_overrides (key, kind, value) values
    ('p:about.html:i:abcdef0123:0', 'image', '{"media":"11111111-1111-1111-1111-111111111111","alt":"The workshop"}'),
    ('p:index.html:v:abcdef0123:0', 'video', '{"media":"22222222-2222-2222-2222-222222222222"}')$$) = 2);
select public.t_check('an edit pointing at a file that is not in the library is refused',
  public.t_error($$insert into public.content_overrides (key, kind, value) values ('p:about.html:i:abcdef0124:0', 'image', '{"media":"99999999-9999-9999-9999-999999999999"}')$$) = 'unknown_media');
select public.t_check('a photo cannot be used as a video, nor a video as a photo',
  public.t_error($$insert into public.content_overrides (key, kind, value) values ('p:about.html:v:abcdef0125:0', 'video', '{"media":"11111111-1111-1111-1111-111111111111"}')$$) = 'wrong_media_kind'
  and public.t_error($$insert into public.content_overrides (key, kind, value) values ('p:about.html:i:abcdef0126:0', 'image', '{"media":"22222222-2222-2222-2222-222222222222"}')$$) = 'wrong_media_kind');
select public.t_check('a video edit may carry nothing but the file',
  public.t_denied($$insert into public.content_overrides (key, kind, value) values ('p:about.html:v:abcdef0127:0', 'video', '{"media":"22222222-2222-2222-2222-222222222222","src":"assets/x.mp4"}')$$)
  and public.t_denied($$insert into public.content_overrides (key, kind, value) values ('p:about.html:v:abcdef0128:0', 'video', '{}')$$));
select public.t_check('a file that edits use cannot be archived', public.t_error($$select public.archive_media('11111111-1111-1111-1111-111111111111')$$) = 'media_in_use');
reset role;

-- releases carry the files they use, and restoring still works after a file is archived -------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('owner publishes: the release holds the two library entries its edits use',
  (select out_version = 2 from public.publish_release('with media')));
select public.t_check('...with their files and fingerprints',
  (select (snapshot -> 'media' -> '11111111-1111-1111-1111-111111111111' -> 'files' -> 1 ->> 'file') = '1600.webp'
      and (snapshot -> 'media' -> '22222222-2222-2222-2222-222222222222' ->> 'kind') = 'video'
      and (select count(*) from jsonb_object_keys(snapshot -> 'media')) = 2
      and (snapshot -> 'media' -> '11111111-1111-1111-1111-111111111111' -> 'files' -> 0 ->> 'sha256') = repeat('a', 64)
   from public.content_releases where version = 2));
select public.t_check('owner removes the edits; the files can now be archived',
  public.t_rows($$delete from public.content_overrides$$) = 2
  and (select public.archive_media('11111111-1111-1111-1111-111111111111')::text is not null));
select public.t_check('an archived file is hidden from the library list but the row stays',
  (select archived_at is not null from public.media where id = '11111111-1111-1111-1111-111111111111')
  and (select count(*) = 2 from public.media where id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222')));
select public.t_check('restoring the release works even though a file was archived', (select out_version = 3 from public.restore_release(2)));
select public.t_check('...and brings the edits back', (select count(*) = 2 from public.content_overrides));
select public.t_check('a release can be made after the restore', (select out_version = 4 from public.publish_release('after restore')));
select public.t_check('...and holds only the library entries its edits use (both are used again)',
  (select (select count(*) from jsonb_object_keys(snapshot -> 'media')) = 2 from public.content_releases where version = 4));
reset role;

select public.t_check('earlier releases have an empty media list, so nothing looks changed by the upgrade',
  (select snapshot -> 'media' = '{}'::jsonb from public.content_releases where version = 1));

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
