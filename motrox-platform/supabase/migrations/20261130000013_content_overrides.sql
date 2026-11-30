-- 013 content edits (Phase 13): staff can change any text, photo, photo description, page title and search
-- description on the website, one piece at a time.
--
-- Every edit is one row: a key that says WHICH piece (built from what the page says today, see
-- scripts/site-build/slots.mjs) and the new value. These rows are the DRAFT. They reach the website only when an
-- owner publishes (migration 012): the release freezes a copy of them, and a restore puts them back.
-- The database checks the shape of every value, so a pasted script or a made-up file path cannot be saved.

-- Key (which piece) and value rules. The website build and the admin editor enforce the same rules.
create function private.override_ok(p_key text, p_kind text, p_value jsonb) returns boolean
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

  return false; -- videos arrive with the media library
end $$;

revoke execute on function private.override_ok(text, text, jsonb) from public, anon;
grant execute on function private.override_ok(text, text, jsonb) to authenticated;

create table public.content_overrides (
  id bigint generated always as identity primary key,
  key text not null unique,
  kind text not null check (kind in ('text', 'image', 'video', 'meta')),
  value jsonb not null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  check (private.override_ok(key, kind, value))
);

create function private.touch_override() returns trigger
  language plpgsql as $$
begin
  new.updated_by := (select auth.uid());
  new.updated_at := now();
  if tg_op = 'INSERT' and (select count(*) from public.content_overrides) >= 5000 then
    raise exception 'too_many_edits' using errcode = '54000';
  end if;
  return new;
end $$;
revoke execute on function private.touch_override() from public, anon, authenticated;

create trigger content_overrides_touch before insert or update on public.content_overrides
  for each row execute function private.touch_override();
create trigger audit_content_overrides after insert or update or delete on public.content_overrides
  for each row execute function public.audit_row();

alter table public.content_overrides enable row level security;
revoke all on public.content_overrides from anon, authenticated;
grant select, delete on public.content_overrides to authenticated;
grant insert (key, kind, value) on public.content_overrides to authenticated;
grant update (key, kind, value) on public.content_overrides to authenticated;

create policy content_overrides_staff_read on public.content_overrides
  for select to authenticated using ((select private.is_staff()));
create policy content_overrides_staff_insert on public.content_overrides
  for insert to authenticated with check ((select private.is_staff()));
create policy content_overrides_staff_update on public.content_overrides
  for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy content_overrides_staff_delete on public.content_overrides
  for delete to authenticated using ((select private.is_staff()));

-- Releases now carry the edits too. Earlier releases (none have edits) get an empty set so they compare equal.
create or replace function private.content_snapshot() returns jsonb
  language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'schema', 1,
    'settings', (select to_jsonb(s) - 'id' - 'updated_by' - 'updated_at' from public.site_settings s),
    'overrides', coalesce((select jsonb_object_agg(o.key, jsonb_build_object('kind', o.kind, 'value', o.value)) from public.content_overrides o), '{}'::jsonb)
  )
$$;

update public.content_releases set snapshot = snapshot || '{"overrides": {}}'::jsonb where not (snapshot ? 'overrides');

-- Restoring a release now puts its edits back as well as its site details.
create or replace function public.restore_release(p_version integer)
returns table (out_id bigint, out_version integer)
language plpgsql security definer set search_path = public as $$
declare
  v_snap jsonb;
  v_set jsonb;
  v_ver integer;
  v_id bigint;
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(7012);
  if (select count(*) from public.content_releases where created_at > now() - interval '1 hour' and created_by is not null) >= 6 then
    raise exception 'publish_rate_limited' using errcode = '54000';
  end if;
  select snapshot into v_snap from public.content_releases where version = p_version;
  if v_snap is null then
    raise exception 'release_not_found' using errcode = 'P0002';
  end if;
  v_set := v_snap -> 'settings';
  update public.site_settings set
    phone_display = v_set ->> 'phone_display',
    whatsapp_display = v_set ->> 'whatsapp_display',
    email = v_set ->> 'email',
    address_line = v_set ->> 'address_line',
    hours = case when jsonb_typeof(v_set -> 'hours') = 'object' then v_set -> 'hours' else null end,
    company_legal_name = v_set ->> 'company_legal_name',
    trade_licence = v_set ->> 'trade_licence'
  where id = 1;
  delete from public.content_overrides where true; -- "where true": the API refuses a DELETE with no WHERE (pg_safeupdate)
  insert into public.content_overrides (key, kind, value)
    select e.key, e.value ->> 'kind', e.value -> 'value' from jsonb_each(coalesce(v_snap -> 'overrides', '{}'::jsonb)) e;
  select coalesce(max(version), 0) + 1 into v_ver from public.content_releases;
  insert into public.content_releases (version, snapshot, note, restored_from, created_by)
  values (v_ver, v_snap, 'Restored release ' || p_version, p_version, (select auth.uid()))
  returning id into v_id;
  return query select v_id, v_ver;
end $$;

revoke execute on function public.restore_release(integer) from public, anon, authenticated;
grant execute on function public.restore_release(integer) to authenticated;
