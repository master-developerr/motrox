-- 012 content management foundation (Phase 13, stages 13.0 and 13.1).
--
-- How it works:
--  * site_settings is the DRAFT: one row. Active staff (with 2FA) edit it. Nothing the public sees changes.
--  * content_releases are numbered, frozen copies of everything published. Only an OWNER (with 2FA) can make one,
--    by calling publish_release(). A release is what the website build reads, so the website only changes when an
--    owner publishes, and any earlier release can be restored.
--  * A Worker timer asks claim_release_deploy() for a release that still needs a website build, calls the Vercel
--    deploy hook, and the build reports back through set_release_deploy(). The database never calls out.
--  * The website never talks to the database while a visitor browses: the build bakes the content into plain HTML.
--
-- Every rule below is enforced here, in the database, not only on the screen.

-- ---------------------------------------------------------------------------------------------------------
-- Checks
-- ---------------------------------------------------------------------------------------------------------

-- Opening hours: null (not set) or an object with all seven days, each {"closed": true} or {"open": "HH:MM", "close": "HH:MM"}.
create function private.valid_hours(h jsonb) returns boolean
  language plpgsql immutable as $$
declare
  k text;
  v jsonb;
begin
  if h is null then return true; end if;
  if jsonb_typeof(h) <> 'object' then return false; end if;
  if (select count(*) from jsonb_object_keys(h)) <> 7 then return false; end if;
  for k, v in select * from jsonb_each(h) loop
    if k not in ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun') then return false; end if;
    if jsonb_typeof(v) <> 'object' then return false; end if;
    if v = '{"closed": true}'::jsonb then continue; end if;
    if (select count(*) from jsonb_object_keys(v)) <> 2 then return false; end if;
    if coalesce(v ->> 'open', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
    if coalesce(v ->> 'close', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
    if (v ->> 'open') >= (v ->> 'close') then return false; end if;
  end loop;
  return true;
end $$;

revoke execute on function private.valid_hours(jsonb) from public, anon;
grant execute on function private.valid_hours(jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- The draft: one row of site details. The starting values are exactly what the website shows today.
-- ---------------------------------------------------------------------------------------------------------

create table public.site_settings (
  id smallint primary key default 1 check (id = 1),
  phone_display text not null
    check (phone_display ~ '^\+[0-9][0-9 ]{6,18}[0-9]$'
           and char_length(regexp_replace(phone_display, '\D', '', 'g')) between 8 and 15),
  whatsapp_display text not null
    check (whatsapp_display ~ '^\+[0-9][0-9 ]{6,18}[0-9]$'
           and char_length(regexp_replace(whatsapp_display, '\D', '', 'g')) between 8 and 15),
  email text not null
    check (char_length(email) <= 120 and email ~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'),
  address_line text not null
    check (char_length(address_line) between 5 and 160 and address_line !~ '[<>"&\\]'),
  hours jsonb check (private.valid_hours(hours)),
  company_legal_name text
    check (company_legal_name is null or (char_length(company_legal_name) between 2 and 160 and company_legal_name !~ '[<>"\\]')),
  trade_licence text
    check (trade_licence is null or trade_licence ~ '^[A-Za-z0-9 ./-]{2,60}$'),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.site_settings (id, phone_display, whatsapp_display, email, address_line)
values (1, '+971 4 491 8009', '+971 58 588 2654', 'info@motroxauto.ae', '19 Street, Al Quoz Industrial Area 1');

create function private.touch_site_settings() returns trigger
  language plpgsql as $$
begin
  new.updated_by := (select auth.uid());
  new.updated_at := now();
  return new;
end $$;
revoke execute on function private.touch_site_settings() from public, anon, authenticated;

create trigger site_settings_touch before update on public.site_settings
  for each row execute function private.touch_site_settings();
create trigger audit_site_settings after update on public.site_settings
  for each row execute function public.audit_row();

alter table public.site_settings enable row level security;
revoke all on public.site_settings from anon, authenticated;
grant select on public.site_settings to authenticated;
grant update (phone_display, whatsapp_display, email, address_line, hours, company_legal_name, trade_licence)
  on public.site_settings to authenticated;

create policy site_settings_staff_read on public.site_settings
  for select to authenticated using ((select private.is_staff()));
create policy site_settings_staff_update on public.site_settings
  for update to authenticated
  using ((select private.is_staff())) with check ((select private.is_staff()));

-- ---------------------------------------------------------------------------------------------------------
-- Releases: frozen, numbered copies of everything published
-- ---------------------------------------------------------------------------------------------------------

create table public.content_releases (
  id bigint generated always as identity primary key,
  version integer not null unique check (version >= 1),
  snapshot jsonb not null,
  note text check (note is null or char_length(note) <= 200),
  restored_from integer,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  deploy_state text not null default 'pending'
    check (deploy_state in ('pending', 'requested', 'ready', 'failed', 'superseded')),
  deploy_message text check (deploy_message is null or char_length(deploy_message) <= 300),
  deploy_updated_at timestamptz
);
create index content_releases_created_idx on public.content_releases (created_at desc);
create index content_releases_pending_idx on public.content_releases (version desc) where deploy_state = 'pending';

alter table public.content_releases enable row level security;
revoke all on public.content_releases from anon, authenticated;
grant select on public.content_releases to authenticated;
create policy content_releases_staff_read on public.content_releases
  for select to authenticated using ((select private.is_staff()));

create trigger audit_content_releases after insert on public.content_releases
  for each row execute function public.audit_row();

-- Everything that is published, as one JSON document. Later stages add their own keys here.
create function private.content_snapshot() returns jsonb
  language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'schema', 1,
    'settings', (select to_jsonb(s) - 'id' - 'updated_by' - 'updated_at' from public.site_settings s)
  )
$$;
revoke execute on function private.content_snapshot() from public, anon, authenticated;

-- Release 1 is the site exactly as it is today (the build of it must be byte-for-byte identical).
insert into public.content_releases (version, snapshot, note, deploy_state, deploy_message, deploy_updated_at)
values (1, private.content_snapshot(), 'Starting point: the website exactly as it is today', 'ready', 'This is the site as it was before content management.', now());

-- ---------------------------------------------------------------------------------------------------------
-- Owner-only actions (the database checks the role and 2FA itself)
-- ---------------------------------------------------------------------------------------------------------

-- Freezes the current draft as the next numbered release and queues a website build.
create function public.publish_release(p_note text default null)
returns table (out_id bigint, out_version integer)
language plpgsql security definer set search_path = public as $$
declare
  v_ver integer;
  v_id bigint;
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(7012);
  -- a few builds an hour is plenty; this also keeps the free hosting limits safe
  if (select count(*) from public.content_releases where created_at > now() - interval '1 hour' and created_by is not null) >= 6 then
    raise exception 'publish_rate_limited' using errcode = '54000';
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.content_releases;
  insert into public.content_releases (version, snapshot, note, created_by)
  values (v_ver, private.content_snapshot(), nullif(left(btrim(coalesce(p_note, '')), 200), ''), (select auth.uid()))
  returning id into v_id;
  return query select v_id, v_ver;
end $$;

-- Puts an earlier release back: the draft is set to it and a NEW release is made from it (history stays in order).
create function public.restore_release(p_version integer)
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
  select coalesce(max(version), 0) + 1 into v_ver from public.content_releases;
  insert into public.content_releases (version, snapshot, note, restored_from, created_by)
  values (v_ver, v_snap, 'Restored release ' || p_version, p_version, (select auth.uid()))
  returning id into v_id;
  return query select v_id, v_ver;
end $$;

-- Asks for the build of a failed release to be tried again.
create function public.retry_release_deploy(p_version integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  update public.content_releases
    set deploy_state = 'pending', deploy_message = null, deploy_updated_at = now()
    where version = p_version and deploy_state = 'failed';
end $$;

-- True when the draft differs from the latest release (staff only).
create function public.content_has_changes() returns boolean
language sql stable security definer set search_path = public as $$
  select (select private.is_staff())
     and private.content_snapshot() is distinct from (select snapshot from public.content_releases order by version desc limit 1)
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Used by the Worker and the website build (service key only)
-- ---------------------------------------------------------------------------------------------------------

-- The release the website should be built from: the newest one. Its content is public by design.
create function public.get_latest_release()
returns table (out_version integer, out_snapshot jsonb, out_created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.version, r.snapshot, r.created_at from public.content_releases r order by r.version desc limit 1
$$;

-- Hands the newest release that still needs a build to the Worker (once), and retires older waiting ones.
create function public.claim_release_deploy()
returns table (out_version integer)
language plpgsql security definer set search_path = public as $$
declare
  v integer;
begin
  select r.version into v from public.content_releases r
    where r.deploy_state = 'pending' order by r.version desc limit 1 for update skip locked;
  if v is null then return; end if;
  update public.content_releases
    set deploy_state = 'superseded', deploy_message = 'A newer release was published before this one was built.', deploy_updated_at = now()
    where deploy_state = 'pending' and version < v;
  update public.content_releases
    set deploy_state = 'requested', deploy_message = null, deploy_updated_at = now()
    where version = v;
  return query select v;
end $$;

-- The Worker (build could not be started) and the website build (finished or failed) report here.
create function public.set_release_deploy(p_version integer, p_state text, p_message text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_state not in ('ready', 'failed') then
    raise exception 'bad_state' using errcode = '22023';
  end if;
  update public.content_releases
    set deploy_state = p_state, deploy_message = nullif(left(coalesce(p_message, ''), 300), ''), deploy_updated_at = now()
    where version = p_version;
  if p_state = 'ready' then
    update public.content_releases
      set deploy_state = 'superseded', deploy_message = 'A newer release was built.', deploy_updated_at = now()
      where version < p_version and deploy_state in ('pending', 'requested');
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Who may call what: strip every default, then add back only what is needed
-- ---------------------------------------------------------------------------------------------------------

revoke execute on function public.publish_release(text), public.restore_release(integer),
  public.retry_release_deploy(integer), public.content_has_changes(),
  public.get_latest_release(), public.claim_release_deploy(), public.set_release_deploy(integer, text, text)
  from public, anon, authenticated;

grant execute on function public.publish_release(text), public.restore_release(integer),
  public.retry_release_deploy(integer), public.content_has_changes() to authenticated;
grant execute on function public.get_latest_release(), public.claim_release_deploy(),
  public.set_release_deploy(integer, text, text) to service_role;

-- ---------------------------------------------------------------------------------------------------------
-- Live updates: the Content screen hears about build progress. Staff-only rules still apply to every listener.
-- Guarded so it also runs on a plain Postgres (the CI test database has no Realtime publication).
-- ---------------------------------------------------------------------------------------------------------

do $do$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'supabase_realtime publication not found; skipping';
    return;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'content_releases'
  ) then
    alter publication supabase_realtime add table public.content_releases;
  end if;
end
$do$;
