-- 014 media library (Phase 13): staff can upload new photos and videos, and use them anywhere on the website.
--
-- The files themselves live in a PRIVATE Cloudflare R2 bucket; the Worker stores them and serves them. This table
-- only describes them (name, description, sizes, a fingerprint of each file). Only the Worker (service key) adds a
-- row, after it has checked the file really is a photo or video of the allowed kind and size. Rows are never
-- deleted: "archive" hides one from the library, so an older release that used it can still be restored.

create function private.media_files_ok(f jsonb) returns boolean
  language plpgsql immutable as $$
declare
  e jsonb;
begin
  if f is null or jsonb_typeof(f) <> 'array' or jsonb_array_length(f) not between 1 and 8 then return false; end if;
  for e in select * from jsonb_array_elements(f) loop
    if jsonb_typeof(e) <> 'object' or (e - array['file', 'role', 'w', 'h', 'bytes', 'sha256', 'mime']) <> '{}'::jsonb then return false; end if;
    if coalesce(e ->> 'file', '') !~ '^[A-Za-z0-9._-]{1,80}$' or (e ->> 'file') ~ '\.\.' then return false; end if;
    if coalesce(e ->> 'role', '') not in ('image', 'video', 'webm', 'poster') then return false; end if;
    if coalesce(e ->> 'sha256', '') !~ '^[0-9a-f]{64}$' then return false; end if;
    if coalesce(e ->> 'mime', '') not in ('image/webp', 'image/jpeg', 'image/png', 'video/mp4', 'video/webm') then return false; end if;
    if jsonb_typeof(e -> 'bytes') <> 'number' or (e ->> 'bytes') !~ '^[0-9]{1,9}$' or (e ->> 'bytes')::bigint not between 1 and 100000000 then return false; end if;
    if e ? 'w' and not (jsonb_typeof(e -> 'w') = 'number' and (e ->> 'w') ~ '^[0-9]{1,5}$' and (e ->> 'w')::integer between 1 and 20000) then return false; end if;
    if e ? 'h' and not (jsonb_typeof(e -> 'h') = 'number' and (e ->> 'h') ~ '^[0-9]{1,5}$' and (e ->> 'h')::integer between 1 and 20000) then return false; end if;
  end loop;
  return true;
end $$;

revoke execute on function private.media_files_ok(jsonb) from public, anon;
grant execute on function private.media_files_ok(jsonb) to authenticated;

create table public.media (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('image', 'video')),
  name text not null check (char_length(name) between 1 and 120 and name !~ '[<>"\\/]'),
  alt text check (alt is null or (char_length(alt) <= 300 and alt !~ '[<>]')),
  width integer check (width is null or width between 1 and 20000),
  height integer check (height is null or height between 1 and 20000),
  files jsonb not null check (private.media_files_ok(files)),
  bytes bigint not null check (bytes between 1 and 400000000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
create index media_created_idx on public.media (created_at desc);

alter table public.media enable row level security;
revoke all on public.media from anon, authenticated;
grant select on public.media to authenticated;
create policy media_staff_read on public.media for select to authenticated using ((select private.is_staff()));

create trigger audit_media after insert or update on public.media
  for each row execute function public.audit_row();

-- Is the person calling signed in as active, two-factor staff? (The Worker asks this with the person's own token.)
create function public.content_can_upload() returns boolean
language sql stable security definer set search_path = public as $$
  select (select private.is_staff())
$$;

-- Adds a row for a file the Worker has just stored. Service key only.
create function public.add_media(p_id uuid, p_kind text, p_name text, p_alt text, p_width integer, p_height integer,
                                 p_files jsonb, p_bytes bigint, p_by uuid) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.media) >= 3000 then
    raise exception 'library_full' using errcode = '54000';
  end if;
  insert into public.media (id, kind, name, alt, width, height, files, bytes, created_by)
  values (p_id, p_kind, p_name, nullif(btrim(coalesce(p_alt, '')), ''), p_width, p_height, p_files, p_bytes, p_by);
  return p_id;
end $$;

-- Hides a photo or video from the library, unless an edit in the draft uses it. Nothing is deleted.
create function public.archive_media(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_staff()) then
    raise exception 'staff_only' using errcode = '42501';
  end if;
  if exists (select 1 from public.content_overrides o where o.value ->> 'media' = p_id::text) then
    raise exception 'media_in_use' using errcode = '23503';
  end if;
  update public.media set archived_at = now() where id = p_id and archived_at is null;
end $$;

-- An edit may only point at a file that exists in the library.
create function private.check_override_media() returns trigger
  language plpgsql as $$
declare
  v_kind text;
begin
  if new.value ? 'media' then
    select m.kind into v_kind from public.media m where m.id::text = new.value ->> 'media';
    if v_kind is null then
      raise exception 'unknown_media' using errcode = '23503';
    end if;
    if v_kind <> new.kind then
      raise exception 'wrong_media_kind' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
revoke execute on function private.check_override_media() from public, anon, authenticated;
create trigger content_overrides_media_check before insert or update on public.content_overrides
  for each row execute function private.check_override_media();

-- Videos are now accepted: a video edit points at a library video.
create or replace function private.override_ok(p_key text, p_kind text, p_value jsonb) returns boolean
  language plpgsql immutable as $$
declare
  v_letter text;
  s jsonb;
  v_max integer;
begin
  if p_key !~ '^(g:[tiv]:[0-9a-f]{10}|p:[A-Za-z0-9._/-]{1,112}\.html:[tiv]:[0-9a-f]{10}:[0-9]{1,3}|p:[A-Za-z0-9._/-]{1,112}\.html:m:(title|description|og_title|og_description|tw_title|tw_description))$' or p_key ~ '\.\.' then
    return false;
  end if;
  v_letter := case when p_key like 'g:%' then substr(p_key, 3, 1) else substring(p_key from ':([tivm]):') end;
  if p_kind is distinct from (case v_letter when 't' then 'text' when 'i' then 'image' when 'v' then 'video' when 'm' then 'meta' end) then
    return false;
  end if;
  if p_value is null or jsonb_typeof(p_value) <> 'object' then return false; end if;

  if p_kind in ('text', 'meta') then
    v_max := case when p_kind = 'meta' then 300 else 2000 end;
    return coalesce((select count(*) from jsonb_object_keys(p_value)) = 1
      and jsonb_typeof(p_value -> 'text') = 'string'
      and char_length(p_value ->> 'text') between 1 and v_max
      and (p_value ->> 'text') !~ '[<>]'
      and (p_value ->> 'text') !~ '[\x01-\x08\x0b\x0c\x0e-\x1f]', false); -- never null: a table check lets null through
  end if;

  if p_kind = 'video' then
    return coalesce((select count(*) from jsonb_object_keys(p_value)) = 1
      and jsonb_typeof(p_value -> 'media') = 'string'
      and (p_value ->> 'media') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false);
  end if;

  if p_kind = 'image' then
    if p_value = '{}'::jsonb then return false; end if;
    if (p_value - array['src', 'srcset', 'width', 'height', 'alt', 'media']) <> '{}'::jsonb then return false; end if;
    if p_value ? 'src' and p_value ? 'media' then return false; end if;
    if p_value ? 'src' and not (jsonb_typeof(p_value -> 'src') = 'string'
        and (p_value ->> 'src') ~ '^assets/[A-Za-z0-9._/-]{1,200}$' and (p_value ->> 'src') !~ '\.\.') then return false; end if;
    if p_value ? 'media' and not (jsonb_typeof(p_value -> 'media') = 'string'
        and (p_value ->> 'media') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then return false; end if;
    if p_value ? 'srcset' then
      if jsonb_typeof(p_value -> 'srcset') <> 'array' or jsonb_array_length(p_value -> 'srcset') > 6 then return false; end if;
      for s in select * from jsonb_array_elements(p_value -> 'srcset') loop
        if jsonb_typeof(s) <> 'object' or (s - array['src', 'w']) <> '{}'::jsonb
           or jsonb_typeof(s -> 'src') <> 'string' or (s ->> 'src') !~ '^assets/[A-Za-z0-9._/-]{1,200}$' or (s ->> 'src') ~ '\.\.'
           or jsonb_typeof(s -> 'w') <> 'number' or (s ->> 'w') !~ '^[0-9]{1,5}$' or (s ->> 'w')::integer not between 1 and 10000 then
          return false;
        end if;
      end loop;
    end if;
    if p_value ? 'width' and not (jsonb_typeof(p_value -> 'width') = 'number' and (p_value ->> 'width') ~ '^[0-9]{1,5}$' and (p_value ->> 'width')::integer between 1 and 10000) then return false; end if;
    if p_value ? 'height' and not (jsonb_typeof(p_value -> 'height') = 'number' and (p_value ->> 'height') ~ '^[0-9]{1,5}$' and (p_value ->> 'height')::integer between 1 and 10000) then return false; end if;
    if p_value ? 'alt' and not (jsonb_typeof(p_value -> 'alt') = 'string' and char_length(p_value ->> 'alt') <= 300
        and (p_value ->> 'alt') !~ '[<>]' and (p_value ->> 'alt') !~ '[\x01-\x08\x0b\x0c\x0e-\x1f]') then return false; end if;
    return true;
  end if;

  return false;
end $$;

-- Releases carry the library entries their edits use, so the website build knows where each file is.
create or replace function private.content_snapshot() returns jsonb
  language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'schema', 1,
    'settings', (select to_jsonb(s) - 'id' - 'updated_by' - 'updated_at' from public.site_settings s),
    'overrides', coalesce((select jsonb_object_agg(o.key, jsonb_build_object('kind', o.kind, 'value', o.value)) from public.content_overrides o), '{}'::jsonb),
    'media', coalesce((
      select jsonb_object_agg(m.id::text, jsonb_build_object('kind', m.kind, 'name', m.name, 'alt', m.alt, 'width', m.width, 'height', m.height, 'files', m.files))
      from public.media m
      where exists (select 1 from public.content_overrides o where o.value ->> 'media' = m.id::text)
    ), '{}'::jsonb)
  )
$$;

update public.content_releases set snapshot = snapshot || '{"media": {}}'::jsonb where not (snapshot ? 'media');

revoke execute on function public.content_can_upload(), public.archive_media(uuid) from public, anon, authenticated;
grant execute on function public.content_can_upload(), public.archive_media(uuid) to authenticated;
revoke execute on function public.add_media(uuid, text, text, text, integer, integer, jsonb, bigint, uuid) from public, anon, authenticated;
grant execute on function public.add_media(uuid, text, text, text, integer, integer, jsonb, bigint, uuid) to service_role;
