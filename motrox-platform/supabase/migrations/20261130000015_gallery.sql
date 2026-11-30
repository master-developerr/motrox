-- 015 gallery (Phase 13): staff can add, caption, categorise, reorder and hide the photos on the Gallery page.
--
-- The gallery tables start with exactly what the page shows today (the block between the markers below is
-- generated from gallery.html, and a test keeps them identical). They are the DRAFT: they reach the website only
-- when an owner publishes (migration 012). A release carries a copy of them, and a restore puts them back.
-- A photo is either one already on the website (src, full_src and its size) or one from the uploads library (media).

create table public.gallery_categories (
  key text primary key check (key ~ '^[a-z0-9-]{1,24}$'),
  label text not null check (char_length(label) between 1 and 40 and label !~ '[<>"\\\x01-\x1f]'),
  position integer not null default 0
);

create table public.gallery_items (
  id bigint generated always as identity primary key,
  position integer not null default 0,
  src text check (src ~ '^assets/[A-Za-z0-9._/-]{1,200}$' and src !~ '\.\.'),
  full_src text check (full_src ~ '^assets/[A-Za-z0-9._/-]{1,200}$' and full_src !~ '\.\.'),
  w integer check (w between 1 and 20000),
  h integer check (h between 1 and 20000),
  media uuid references public.media (id),
  caption text not null check (char_length(caption) between 1 and 150 and caption !~ '[<>"\\\x01-\x1f]'),
  category text not null references public.gallery_categories (key) on update cascade on delete restrict,
  layout text not null default '' check (layout in ('', 'big', 'tall', 'wide', 'wide m-tall')),
  visible boolean not null default true,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  check ((media is not null and src is null and full_src is null and w is null and h is null)
      or (media is null and src is not null and full_src is not null and w is not null and h is not null))
);
create index gallery_items_position_idx on public.gallery_items (position, id);

-- limits, who changed it, and a photo from the library must be a photo
create function private.gallery_guard() returns trigger
  language plpgsql as $$
declare
  v_kind text;
begin
  if tg_table_name = 'gallery_items' then
    new.updated_by := (select auth.uid());
    new.updated_at := now();
    if tg_op = 'INSERT' and (select count(*) from public.gallery_items) >= 200 then
      raise exception 'too_many_photos' using errcode = '54000';
    end if;
    if new.media is not null then
      select m.kind into v_kind from public.media m where m.id = new.media;
      if v_kind is distinct from 'image' then
        raise exception 'not_a_photo' using errcode = '23514';
      end if;
    end if;
  elsif tg_op = 'INSERT' and (select count(*) from public.gallery_categories) >= 12 then
    raise exception 'too_many_categories' using errcode = '54000';
  end if;
  return new;
end $$;
revoke execute on function private.gallery_guard() from public, anon, authenticated;

create trigger gallery_items_guard before insert or update on public.gallery_items
  for each row execute function private.gallery_guard();
create trigger gallery_categories_guard before insert on public.gallery_categories
  for each row execute function private.gallery_guard();
create trigger audit_gallery_items after insert or update or delete on public.gallery_items
  for each row execute function public.audit_row();

alter table public.gallery_categories enable row level security;
alter table public.gallery_items enable row level security;
revoke all on public.gallery_categories, public.gallery_items from anon, authenticated;
grant select, delete on public.gallery_categories, public.gallery_items to authenticated;
grant insert (key, label, position), update (label, position) on public.gallery_categories to authenticated;
grant insert (position, src, full_src, w, h, media, caption, category, layout, visible),
      update (position, src, full_src, w, h, media, caption, category, layout, visible) on public.gallery_items to authenticated;

create policy gallery_categories_staff_read on public.gallery_categories for select to authenticated using ((select private.is_staff()));
create policy gallery_categories_staff_insert on public.gallery_categories for insert to authenticated with check ((select private.is_staff()));
create policy gallery_categories_staff_update on public.gallery_categories for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy gallery_categories_staff_delete on public.gallery_categories for delete to authenticated using ((select private.is_staff()));
create policy gallery_items_staff_read on public.gallery_items for select to authenticated using ((select private.is_staff()));
create policy gallery_items_staff_insert on public.gallery_items for insert to authenticated with check ((select private.is_staff()));
create policy gallery_items_staff_update on public.gallery_items for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy gallery_items_staff_delete on public.gallery_items for delete to authenticated using ((select private.is_staff()));

-- Puts the photos in the order given (every photo must be listed once).
create function public.reorder_gallery(p_ids bigint[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_staff()) then
    raise exception 'staff_only' using errcode = '42501';
  end if;
  if coalesce(array_length(p_ids, 1), 0) <> (select count(*) from public.gallery_items)
     or (select count(distinct x) from unnest(p_ids) x) <> array_length(p_ids, 1)
     or exists (select 1 from unnest(p_ids) x where not exists (select 1 from public.gallery_items i where i.id = x)) then
    raise exception 'bad_order' using errcode = '22023';
  end if;
  update public.gallery_items i set position = o.n * 10
    from unnest(p_ids) with ordinality as o(id, n) where i.id = o.id;
end $$;
revoke execute on function public.reorder_gallery(bigint[]) from public, anon, authenticated;
grant execute on function public.reorder_gallery(bigint[]) to authenticated;

-- BEGIN GALLERY SEED (generated by scripts/gen-gallery-seed.mjs from gallery.html; a test keeps it identical)
insert into public.gallery_categories (key, label, position) values
  ('engine', 'Engine & diagnostics', 1),
  ('ac', 'Air conditioning', 2),
  ('under', 'Brakes & underbody', 3),
  ('team', 'The team', 4);

insert into public.gallery_items (position, src, full_src, w, h, caption, category, layout, visible) values
  (10, 'assets/gallery/g5-s.webp', 'assets/workshop/g5.webp', 1100, 785, 'Two Motrox technicians working on a car together', 'team', 'big', true),
  (20, 'assets/gallery/w01-s.webp', 'assets/gallery/w01.webp', 1067, 1600, 'Technicians working under an open bonnet', 'engine', 'tall', true),
  (30, 'assets/gallery/w03-s.webp', 'assets/gallery/w03.webp', 1600, 1067, 'Technician reading air conditioning pressure gauges', 'ac', 'wide', true),
  (40, 'assets/gallery/w06-s.webp', 'assets/gallery/w06.webp', 1067, 1600, 'Brake disc and hub inspected on the lift', 'under', 'tall', true),
  (50, 'assets/gallery/g1-s.webp', 'assets/workshop/g1.webp', 1500, 1250, 'Air conditioning service in progress', 'ac', '', true),
  (60, 'assets/gallery/g4-s.webp', 'assets/workshop/g4.webp', 1100, 785, 'Brake work on the lift', 'under', '', true),
  (70, 'assets/gallery/w02-s.webp', 'assets/gallery/w02.webp', 1067, 1600, 'Two technicians checking an engine together', 'team', 'tall', true),
  (80, 'assets/gallery/g2-s.webp', 'assets/workshop/g2.webp', 1300, 742, 'Engine bay during a service', 'engine', 'wide', true),
  (90, 'assets/gallery/w04-s.webp', 'assets/gallery/w04.webp', 1600, 1067, 'Air conditioning manifold gauges connected to a car', 'ac', '', true),
  (100, 'assets/gallery/w07-s.webp', 'assets/gallery/w07.webp', 1067, 1600, 'Underbody inspection with the car raised on a lift', 'under', 'tall', true),
  (110, 'assets/gallery/g3-s.webp', 'assets/workshop/g3.webp', 1300, 742, 'Suspension work on the lift', 'under', 'wide', true),
  (120, 'assets/gallery/w05-s.webp', 'assets/gallery/w05.webp', 1067, 1600, 'Close-up of work in an engine bay', 'engine', 'tall', true),
  (130, 'assets/gallery/why-s.webp', 'assets/workshop/why.webp', 1200, 1200, 'Technician working under a car on the lift', 'under', '', true),
  (140, 'assets/gallery/w08-s.webp', 'assets/gallery/w08.webp', 1067, 1600, 'Technician filming the underside of a car for the customer''s video report', 'team', 'tall', true),
  (150, 'assets/gallery/g6-s.webp', 'assets/workshop/g6.webp', 1100, 785, 'Body preparation before paint', 'team', 'wide m-tall', true);
-- END GALLERY SEED

-- The gallery as one JSON document, in order.
create function private.gallery_snapshot() returns jsonb
  language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'categories', coalesce((select jsonb_agg(jsonb_build_object('key', c.key, 'label', c.label) order by c.position, c.key) from public.gallery_categories c), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('src', i.src, 'full', i.full_src, 'w', i.w, 'h', i.h, 'media', i.media,
                                                            'caption', i.caption, 'category', i.category, 'layout', i.layout, 'visible', i.visible))
                       order by i.position, i.id)
      from public.gallery_items i), '[]'::jsonb)
  )
$$;
revoke execute on function private.gallery_snapshot() from public, anon, authenticated;

-- Releases carry the gallery, and the library entries its photos use.
create or replace function private.content_snapshot() returns jsonb
  language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'schema', 1,
    'settings', (select to_jsonb(s) - 'id' - 'updated_by' - 'updated_at' from public.site_settings s),
    'overrides', coalesce((select jsonb_object_agg(o.key, jsonb_build_object('kind', o.kind, 'value', o.value)) from public.content_overrides o), '{}'::jsonb),
    'gallery', private.gallery_snapshot(),
    'media', coalesce((
      select jsonb_object_agg(m.id::text, jsonb_build_object('kind', m.kind, 'name', m.name, 'alt', m.alt, 'width', m.width, 'height', m.height, 'files', m.files))
      from public.media m
      where exists (select 1 from public.content_overrides o where o.value ->> 'media' = m.id::text)
         or exists (select 1 from public.gallery_items g where g.media = m.id)
    ), '{}'::jsonb)
  )
$$;

-- Earlier releases never changed the gallery, so they hold the starting gallery.
update public.content_releases set snapshot = snapshot || jsonb_build_object('gallery', private.gallery_snapshot()) where not (snapshot ? 'gallery');

-- Restoring a release now puts its gallery back too.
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
  delete from public.content_overrides where true;
  insert into public.content_overrides (key, kind, value)
    select e.key, e.value ->> 'kind', e.value -> 'value' from jsonb_each(coalesce(v_snap -> 'overrides', '{}'::jsonb)) e;
  if v_snap ? 'gallery' then
    delete from public.gallery_items where true;
    delete from public.gallery_categories where true;
    insert into public.gallery_categories (key, label, position)
      select c.value ->> 'key', c.value ->> 'label', c.ordinality::integer
      from jsonb_array_elements(v_snap -> 'gallery' -> 'categories') with ordinality as c(value, ordinality);
    insert into public.gallery_items (position, src, full_src, w, h, media, caption, category, layout, visible)
      select i.ordinality::integer * 10, i.value ->> 'src', i.value ->> 'full', (i.value ->> 'w')::integer, (i.value ->> 'h')::integer,
             (i.value ->> 'media')::uuid, i.value ->> 'caption', i.value ->> 'category', coalesce(i.value ->> 'layout', ''), coalesce((i.value ->> 'visible')::boolean, true)
      from jsonb_array_elements(v_snap -> 'gallery' -> 'items') with ordinality as i(value, ordinality);
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.content_releases;
  insert into public.content_releases (version, snapshot, note, restored_from, created_by)
  values (v_ver, v_snap, 'Restored release ' || p_version, p_version, (select auth.uid()))
  returning id into v_id;
  return query select v_id, v_ver;
end $$;

revoke execute on function public.restore_release(integer) from public, anon, authenticated;
grant execute on function public.restore_release(integer) to authenticated;
