-- Content edit tests (Phase 13: text, photos, titles). Run against the cloud DEV project only, after migrations 012 and 013.
-- One transaction, rolled back at the end. A failing check raises an exception.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/overrides.sql

begin;

-- The database may hold real work (published releases, draft edits). This test starts from the starting point:
-- release 1 only and no draft edits. It all happens inside this transaction, which is rolled back at the end.
delete from public.content_overrides where true;
delete from public.content_releases where version > 1;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000e2', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000e1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000e2', 'Staff', 'staff', true);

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

-- the rules for a key and a value ----------------------------------------------------------------------------
select public.t_check('keys: this place, everywhere, and page titles are accepted; anything else is not',
  private.override_ok('g:t:0123456789', 'text', '{"text":"x"}')
  and private.override_ok('p:services/brake-service.html:t:abcdef0123:4', 'text', '{"text":"x"}')
  and private.override_ok('g:i:0123456789', 'image', '{"alt":"x"}')
  and private.override_ok('p:index.html:i:abcdef0123:0', 'image', '{"alt":"x"}')
  and private.override_ok('p:index.html:m:title', 'meta', '{"text":"x"}')
  and private.override_ok('p:index.html:m:tw_description', 'meta', '{"text":"x"}')
  and not private.override_ok('', 'text', '{"text":"x"}')
  and not private.override_ok('g:t:xyz', 'text', '{"text":"x"}')
  and not private.override_ok('g:t:0123456789', 'image', '{"alt":"x"}')
  and not private.override_ok('p:index.html:m:other', 'meta', '{"text":"x"}')
  and not private.override_ok('p:../index.html:t:abcdef0123:0', 'text', '{"text":"x"}')
  and not private.override_ok('p:a/../b.html:i:abcdef0123:0', 'image', '{"alt":"x"}')
  and not private.override_ok('p:t:t:abcdef0123:0', 'text', '{"text":"x"}')
  and not private.override_ok('p:index.html:t:abcdef0123', 'text', '{"text":"x"}')
  and not private.override_ok('g:t:0123456789', 'text', '[]'));
select public.t_check('text: 1 to 2000 characters, no < or >, no control characters, nothing else in the value',
  private.override_ok('g:t:0123456789', 'text', '{"text":"Dubai''s best & \"quoted\""}')
  and not private.override_ok('g:t:0123456789', 'text', '{"text":""}')
  and not private.override_ok('g:t:0123456789', 'text', jsonb_build_object('text', repeat('x', 2001)))
  and private.override_ok('g:t:0123456789', 'text', jsonb_build_object('text', repeat('x', 2000)))
  and not private.override_ok('g:t:0123456789', 'text', '{"text":"a <b>"}')
  and not private.override_ok('g:t:0123456789', 'text', '{"text":"a > b"}')
  and not private.override_ok('g:t:0123456789', 'text', '{"text":"bell \u0007"}')
  and not private.override_ok('g:t:0123456789', 'text', '{"text":"x","html":"y"}')
  and not private.override_ok('g:t:0123456789', 'text', '{"text":5}')
  and not private.override_ok('p:index.html:m:title', 'meta', jsonb_build_object('text', repeat('x', 301))));
select public.t_check('photos: a file under assets/, sizes, a description of up to 300 characters; no web addresses, no ..',
  private.override_ok('g:i:0123456789', 'image', '{"src":"assets/workshop/g5.webp","srcset":[{"src":"assets/workshop/g5-800.webp","w":800}],"width":1100,"height":785,"alt":"Technicians"}')
  and private.override_ok('g:i:0123456789', 'image', '{"media":"a0a0a0a0-a0a0-a0a0-a0a0-a0a0a0a0a0a0"}')
  and not private.override_ok('g:i:0123456789', 'image', '{}')
  and not private.override_ok('g:i:0123456789', 'image', '{"src":"https://evil.test/x.png"}')
  and not private.override_ok('g:i:0123456789', 'image', '{"src":"assets/../secret.png"}')
  and not private.override_ok('g:i:0123456789', 'image', '{"src":"/etc/passwd"}')
  and not private.override_ok('g:i:0123456789', 'image', '{"src":"assets/a.webp","media":"a0a0a0a0-a0a0-a0a0-a0a0-a0a0a0a0a0a0"}')
  and not private.override_ok('g:i:0123456789', 'image', '{"media":"not-an-id"}')
  and not private.override_ok('g:i:0123456789', 'image', '{"alt":"<img onerror=x>"}')
  and not private.override_ok('g:i:0123456789', 'image', jsonb_build_object('alt', repeat('x', 301)))
  and not private.override_ok('g:i:0123456789', 'image', '{"src":"assets/a.webp","width":0}')
  and not private.override_ok('g:i:0123456789', 'image', '{"src":"assets/a.webp","width":"10"}')
  and not private.override_ok('g:i:0123456789', 'image', '{"onerror":"x"}')
  and not private.override_ok('g:i:0123456789', 'image', '{"src":"assets/a.webp","srcset":[{"src":"http://x/y.webp","w":1}]}')
  and not private.override_ok('g:i:0123456789', 'image', '{"src":"assets/a.webp","srcset":[{"src":"assets/a.webp","w":1},{"src":"assets/a.webp","w":1},{"src":"assets/a.webp","w":1},{"src":"assets/a.webp","w":1},{"src":"assets/a.webp","w":1},{"src":"assets/a.webp","w":1},{"src":"assets/a.webp","w":1}]}'));
select public.t_check('a video edit that is not exactly {"media": id} is refused', private.override_ok('g:v:0123456789', 'video', '{"src":"assets/a.mp4"}') is false);
select public.t_check('a text or title edit whose one key is not "text" is refused (a table check lets null through, so the answer must be false)',
  private.override_ok('g:t:0123456789', 'text', '{"html":"y"}') is false
  and private.override_ok('p:index.html:m:title', 'meta', '{"x":"y"}') is false
  and private.override_ok('g:t:0123456789', 'text', '{"text":null}') is false);

-- staff save edits --------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff save a text edit for one place',
  public.t_rows($$insert into public.content_overrides (key, kind, value) values ('p:about.html:t:abcdef0123:0', 'text', '{"text":"Our story, rewritten"}')$$) = 1);
select public.t_check('...and one for everywhere, one photo description, one title',
  public.t_rows($$insert into public.content_overrides (key, kind, value) values
    ('g:t:0123456789', 'text', '{"text":"Everywhere"}'),
    ('p:index.html:i:abcdef0123:0', 'image', '{"alt":"A better description"}'),
    ('p:index.html:m:title', 'meta', '{"text":"New title"}')$$) = 3);
select public.t_check('each edit is stamped with who made it',
  (select count(*) = 4 and bool_and(updated_by = '00000000-0000-0000-0000-0000000000e2') from public.content_overrides));
select public.t_check('staff change an edit (a save of the same piece again)',
  public.t_rows($$insert into public.content_overrides (key, kind, value) values ('g:t:0123456789', 'text', '{"text":"Everywhere, updated"}')
    on conflict (key) do update set value = excluded.value, kind = excluded.kind$$) = 1);
select public.t_check('...the old value is replaced, not duplicated',
  (select count(*) = 1 and bool_and(value ->> 'text' = 'Everywhere, updated') from public.content_overrides where key = 'g:t:0123456789'));
select public.t_check('a bad edit is refused: markup, a web address as a photo, a wrong kind, a wrong key',
  public.t_denied($$insert into public.content_overrides (key, kind, value) values ('g:t:1111111111', 'text', '{"text":"<script>x</script>"}')$$)
  and public.t_denied($$insert into public.content_overrides (key, kind, value) values ('g:i:1111111111', 'image', '{"src":"https://evil.test/a.png"}')$$)
  and public.t_denied($$insert into public.content_overrides (key, kind, value) values ('g:t:1111111111', 'image', '{"alt":"x"}')$$)
  and public.t_denied($$insert into public.content_overrides (key, kind, value) values ('whatever', 'text', '{"text":"x"}')$$));
select public.t_check('staff cannot fake who made an edit or when', public.t_denied($$update public.content_overrides set updated_by = null$$)
  and public.t_denied($$update public.content_overrides set updated_at = now()$$)
  and public.t_denied($$insert into public.content_overrides (key, kind, value, updated_by) values ('g:t:2222222222', 'text', '{"text":"x"}', null)$$));
select public.t_check('staff remove an edit (go back to what the page says)',
  public.t_rows($$delete from public.content_overrides where key = 'p:about.html:t:abcdef0123:0'$$) = 1);
select public.t_check('the draft now differs from what is live', public.content_has_changes());
select public.t_check('staff still cannot publish', public.t_error($$select * from public.publish_release('x')$$) = 'owner_only');
reset role;

-- nobody else ------------------------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated","aal":"aal1"}', true);
select public.t_check('signed in with a password only: nothing is readable, nothing can be saved or removed',
  (select count(*) = 0 from public.content_overrides)
  and public.t_denied($$insert into public.content_overrides (key, kind, value) values ('g:t:3333333333', 'text', '{"text":"x"}')$$)
  and public.t_rows($$delete from public.content_overrides$$) = 0);
reset role;
set local role anon;
select public.t_check('visitors read and write nothing', public.t_denied('select * from public.content_overrides')
  and public.t_denied($$insert into public.content_overrides (key, kind, value) values ('g:t:3333333333', 'text', '{"text":"x"}')$$)
  and public.t_denied('delete from public.content_overrides'));
reset role;

-- releases carry the edits, and a restore puts them back -----------------------------------------------------------
select public.t_check('earlier releases have an empty set of edits, so nothing looks changed by the upgrade',
  (select snapshot -> 'overrides' = '{}'::jsonb from public.content_releases where version = 1));

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('owner publishes: release 2 holds the three edits', (select out_version = 2 from public.publish_release('with edits')));
select public.t_check('the release holds each edit with its kind and value',
  (select snapshot -> 'overrides' -> 'g:t:0123456789' = '{"kind":"text","value":{"text":"Everywhere, updated"}}'::jsonb
      and snapshot -> 'overrides' -> 'p:index.html:m:title' ->> 'kind' = 'meta'
      and (select count(*) from jsonb_object_keys(snapshot -> 'overrides')) = 3
   from public.content_releases where version = 2));
select public.t_check('right after publishing nothing is unpublished', not public.content_has_changes());
select public.t_check('owner changes one edit, removes another and adds a new one',
  public.t_rows($$update public.content_overrides set value = '{"text":"Changed after publishing"}' where key = 'g:t:0123456789'$$) = 1
  and public.t_rows($$delete from public.content_overrides where key = 'p:index.html:m:title'$$) = 1
  and public.t_rows($$insert into public.content_overrides (key, kind, value) values ('p:gallery.html:t:aaaaaaaaaa:0', 'text', '{"text":"Added later"}')$$) = 1);
select public.t_check('owner restores release 1: all edits are gone', (select out_version = 3 from public.restore_release(1)));
select public.t_check('...the draft has no edits', (select count(*) = 0 from public.content_overrides));
select public.t_check('...and nothing is unpublished', not public.content_has_changes());
select public.t_check('owner restores release 2: the three edits are back exactly as published', (select out_version = 4 from public.restore_release(2)));
select public.t_check('...with the published values, not the later changes',
  (select count(*) = 3 from public.content_overrides)
  and (select value ->> 'text' = 'Everywhere, updated' from public.content_overrides where key = 'g:t:0123456789')
  and exists (select 1 from public.content_overrides where key = 'p:index.html:m:title')
  and not exists (select 1 from public.content_overrides where key = 'p:gallery.html:t:aaaaaaaaaa:0'));
select public.t_check('...and the restored draft equals what is live', not public.content_has_changes());
reset role;

-- a limit so nobody can fill the table -----------------------------------------------------------------------
delete from public.content_overrides;
insert into public.content_overrides (key, kind, value)
  select 'g:t:' || lpad(to_hex(g), 10, '0'), 'text', '{"text":"filler"}'::jsonb from generate_series(1, 4999) g;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('the 5000th edit is accepted and the 5001st is refused',
  public.t_error($$insert into public.content_overrides (key, kind, value) values ('g:t:fffffffff1', 'text', '{"text":"fifth thousand"}')$$) = 'no error'
  and public.t_error($$insert into public.content_overrides (key, kind, value) values ('g:t:fffffffff2', 'text', '{"text":"too many"}')$$) = 'too_many_edits');
reset role;

select public.t_check('edits appear in the activity log by id, never with their text',
  (select count(*) >= 6 from public.audit_logs where table_name = 'content_overrides')
  and not exists (select 1 from public.audit_logs where table_name = 'content_overrides' and coalesce(array_to_string(changed_columns, ','), '') like '%text%'));

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
