-- 018 customer reviews (Phase 13, stage 13.4): staff add, edit, order, hide and show customer reviews, with an optional
-- photo, and the Google rating and review count for the offer page. They reach the home page and the offer page only
-- when an owner publishes (a release carries them). A review is shown on the website only when it is BOTH visible and
-- marked "genuine" (a real customer, with permission): that is the rule that keeps made-up praise off the site.
-- No star-rating markup is ever written for Google (DEC-18): reviews are ordinary page content.
--
-- The website starts with no reviews, so it keeps the dashed placeholder cards it has today until the first one is
-- published (a test proves the build is byte-identical until then).

-- ---------------------------------------------------------------------------------------------------------
-- The reviews
-- ---------------------------------------------------------------------------------------------------------

create table public.reviews (
  id bigint generated always as identity primary key,
  position integer not null default 0,
  author text not null check (char_length(author) between 1 and 80 and author !~ '[<>"\\\x01-\x1f]'),
  car text check (car is null or (char_length(car) between 1 and 80 and car !~ '[<>"\\\x01-\x1f]')),
  body text not null check (char_length(body) between 1 and 600 and body !~ '[<>\x01-\x08\x0b\x0c\x0e-\x1f]'),
  rating smallint not null default 5 check (rating between 1 and 5),
  review_date date,
  source text not null default 'Google' check (source in ('Google', 'WhatsApp', 'Facebook', 'Instagram', 'In person', 'Other')),
  photo_media uuid references public.media (id),
  photo_alt text check (photo_alt is null or (char_length(photo_alt) <= 200 and photo_alt !~ '[<>"\\\x01-\x1f]')),
  on_home boolean not null default true,
  on_offer boolean not null default true,
  genuine boolean not null default false,
  visible boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index reviews_position_idx on public.reviews (position, id);

create function private.reviews_guard() returns trigger
  language plpgsql as $$
declare
  v_kind text;
begin
  new.updated_by := (select auth.uid());
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := (select auth.uid());
    if (select count(*) from public.reviews) >= 24 then
      raise exception 'too_many_reviews' using errcode = '54000';
    end if;
    if coalesce(new.position, 0) = 0 then
      new.position := coalesce((select max(r.position) from public.reviews r), 0) + 10;
    end if;
  end if;
  if new.photo_media is not null then
    select m.kind into v_kind from public.media m where m.id = new.photo_media;
    if v_kind is distinct from 'image' then
      raise exception 'not_a_photo' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
revoke execute on function private.reviews_guard() from public, anon, authenticated;
create trigger reviews_guard before insert or update on public.reviews
  for each row execute function private.reviews_guard();
create trigger audit_reviews after insert or update or delete on public.reviews
  for each row execute function public.audit_row();

alter table public.reviews enable row level security;
revoke all on public.reviews from anon, authenticated;
grant select, delete on public.reviews to authenticated;
grant insert (position, author, car, body, rating, review_date, source, photo_media, photo_alt, on_home, on_offer, genuine, visible)
  on public.reviews to authenticated;
grant update (position, author, car, body, rating, review_date, source, photo_media, photo_alt, on_home, on_offer, genuine, visible)
  on public.reviews to authenticated;
create policy reviews_staff_read on public.reviews for select to authenticated using ((select private.is_staff()));
create policy reviews_staff_insert on public.reviews for insert to authenticated with check ((select private.is_staff()));
create policy reviews_staff_update on public.reviews for update to authenticated
  using ((select private.is_staff())) with check ((select private.is_staff()));
create policy reviews_staff_delete on public.reviews for delete to authenticated using ((select private.is_staff()));

-- Put all the reviews in a new order (every review listed exactly once).
create function public.reorder_reviews(p_ids bigint[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (select private.is_staff()) then
    raise exception 'staff_only' using errcode = '42501';
  end if;
  if coalesce(array_length(p_ids, 1), 0) <> (select count(*) from public.reviews)
     or (select count(distinct x) from unnest(p_ids) x) <> array_length(p_ids, 1)
     or exists (select 1 from unnest(p_ids) x where not exists (select 1 from public.reviews r where r.id = x)) then
    raise exception 'bad_order' using errcode = '22023';
  end if;
  update public.reviews r set position = o.n * 10
    from unnest(p_ids) with ordinality as o(id, n) where r.id = o.id;
end $$;
revoke execute on function public.reorder_reviews(bigint[]) from public, anon, authenticated;
grant execute on function public.reorder_reviews(bigint[]) to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- The Google rating and review count (offer page). Both or neither.
-- ---------------------------------------------------------------------------------------------------------

create table public.review_settings (
  id smallint primary key default 1 check (id = 1),
  google_rating numeric(2, 1) check (google_rating is null or google_rating between 1 and 5),
  google_review_count integer check (google_review_count is null or google_review_count between 1 and 100000),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  check ((google_rating is null) = (google_review_count is null))
);
insert into public.review_settings (id) values (1);

create function private.touch_review_settings() returns trigger
  language plpgsql as $$
begin
  new.updated_by := (select auth.uid());
  new.updated_at := now();
  return new;
end $$;
revoke execute on function private.touch_review_settings() from public, anon, authenticated;
create trigger review_settings_touch before update on public.review_settings
  for each row execute function private.touch_review_settings();
create trigger audit_review_settings after update on public.review_settings
  for each row execute function public.audit_row();

alter table public.review_settings enable row level security;
revoke all on public.review_settings from anon, authenticated;
grant select on public.review_settings to authenticated;
grant update (google_rating, google_review_count) on public.review_settings to authenticated;
create policy review_settings_staff_read on public.review_settings for select to authenticated using ((select private.is_staff()));
create policy review_settings_staff_update on public.review_settings for update to authenticated
  using ((select private.is_staff())) with check ((select private.is_staff()));

-- ---------------------------------------------------------------------------------------------------------
-- Releases carry the reviews (every review with its flags; the build shows only the visible, genuine ones)
-- ---------------------------------------------------------------------------------------------------------

create function private.reviews_snapshot() returns jsonb
  language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'settings', (select jsonb_build_object('google_rating', s.google_rating, 'google_review_count', s.google_review_count) from public.review_settings s where s.id = 1),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'author', r.author, 'car', r.car, 'body', r.body, 'rating', r.rating, 'review_date', r.review_date, 'source', r.source,
        'photo_media', r.photo_media, 'photo_alt', r.photo_alt, 'on_home', r.on_home, 'on_offer', r.on_offer, 'genuine', r.genuine, 'visible', r.visible
      ) order by r.position, r.id)
      from public.reviews r
    ), '[]'::jsonb)
  )
$$;
revoke execute on function private.reviews_snapshot() from public, anon, authenticated;

create or replace function private.content_snapshot() returns jsonb
  language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'schema', 1,
    'settings', (select to_jsonb(s) - 'id' - 'updated_by' - 'updated_at' from public.site_settings s),
    'overrides', coalesce((select jsonb_object_agg(o.key, jsonb_build_object('kind', o.kind, 'value', o.value)) from public.content_overrides o), '{}'::jsonb),
    'gallery', private.gallery_snapshot(),
    'blog', private.blog_snapshot(),
    'reviews', private.reviews_snapshot(),
    'media', coalesce((
      select jsonb_object_agg(m.id::text, jsonb_build_object('kind', m.kind, 'name', m.name, 'alt', m.alt, 'width', m.width, 'height', m.height, 'files', m.files))
      from public.media m
      where exists (select 1 from public.content_overrides o where o.value ->> 'media' = m.id::text)
         or exists (select 1 from public.gallery_items g where g.media = m.id)
         or exists (select 1 from public.blog_posts b where b.status = 'published' and b.hero_media = m.id)
         or exists (select 1 from public.reviews r where r.photo_media = m.id and r.visible and r.genuine)
    ), '{}'::jsonb)
  )
$$;

-- Earlier releases are given the starting reviews (none), so restoring one puts the reviews back to the start.
update public.content_releases set snapshot = snapshot || jsonb_build_object('reviews', private.reviews_snapshot()) where not (snapshot ? 'reviews');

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
  if v_snap ? 'blog' then
    perform set_config('motrox.restoring', '1', true);
    update public.blog_posts set status = 'draft' where status <> 'draft';
    -- an address the restored posts need may be held by a post written since: give that one a different address
    update public.blog_posts p set slug = left(p.slug, 40) || '-draft-' || p.id
      where p.slug in (select e.value ->> 'slug' from jsonb_array_elements(v_snap -> 'blog' -> 'posts') e)
        and p.id not in (select (e.value ->> 'id')::bigint from jsonb_array_elements(v_snap -> 'blog' -> 'posts') e);
    insert into public.blog_posts (id, slug, old_slugs, status, title, seo_title, description, category, author, published_on, modified_on, read_minutes,
                                   hero_media, hero_src, hero_srcset, hero_alt, services, body)
      overriding system value
      select (e.value ->> 'id')::bigint, e.value ->> 'slug', coalesce(array(select jsonb_array_elements_text(e.value -> 'old_slugs')), '{}'), 'published',
             e.value ->> 'title', e.value ->> 'seo_title', e.value ->> 'description', e.value ->> 'category', e.value ->> 'author',
             (e.value ->> 'published_on')::date, (e.value ->> 'modified_on')::date, (e.value ->> 'read_minutes')::integer,
             (e.value -> 'hero' ->> 'media')::uuid, e.value -> 'hero' ->> 'src', e.value -> 'hero' -> 'srcset', e.value -> 'hero' ->> 'alt',
             e.value -> 'services', e.value ->> 'body'
      from jsonb_array_elements(v_snap -> 'blog' -> 'posts') e
      on conflict (id) do update set
        slug = excluded.slug, old_slugs = excluded.old_slugs, status = 'published', title = excluded.title, seo_title = excluded.seo_title,
        description = excluded.description, category = excluded.category, author = excluded.author, published_on = excluded.published_on,
        modified_on = excluded.modified_on, read_minutes = excluded.read_minutes, hero_media = excluded.hero_media, hero_src = excluded.hero_src,
        hero_srcset = excluded.hero_srcset, hero_alt = excluded.hero_alt, services = excluded.services, body = excluded.body;
    perform set_config('motrox.restoring', '', true);
  end if;
  if v_snap ? 'reviews' then
    delete from public.reviews where true;
    update public.review_settings set
      google_rating = (v_snap -> 'reviews' -> 'settings' ->> 'google_rating')::numeric,
      google_review_count = (v_snap -> 'reviews' -> 'settings' ->> 'google_review_count')::integer
    where id = 1;
    insert into public.reviews (position, author, car, body, rating, review_date, source, photo_media, photo_alt, on_home, on_offer, genuine, visible)
      select i.ordinality::integer * 10, i.value ->> 'author', i.value ->> 'car', i.value ->> 'body', (i.value ->> 'rating')::smallint,
             (i.value ->> 'review_date')::date, i.value ->> 'source', (i.value ->> 'photo_media')::uuid, i.value ->> 'photo_alt',
             coalesce((i.value ->> 'on_home')::boolean, true), coalesce((i.value ->> 'on_offer')::boolean, true),
             coalesce((i.value ->> 'genuine')::boolean, false), coalesce((i.value ->> 'visible')::boolean, true)
      from jsonb_array_elements(v_snap -> 'reviews' -> 'items') with ordinality as i(value, ordinality);
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.content_releases;
  insert into public.content_releases (version, snapshot, note, restored_from, created_by)
  values (v_ver, v_snap, 'Restored release ' || p_version, p_version, (select auth.uid()))
  returning id into v_id;
  return query select v_id, v_ver;
end $$;

revoke execute on function public.restore_release(integer) from public, anon, authenticated;
grant execute on function public.restore_release(integer) to authenticated;
