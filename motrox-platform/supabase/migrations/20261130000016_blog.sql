-- 016 blog (Phase 13): staff write, edit, publish and unpublish blog posts.
--
-- Posts are the DRAFT until an owner publishes (migration 012): only posts marked "published" go into a release, so
-- a draft is never public and never in a release. The three posts the site has today are the starting data (the
-- block between the markers below is generated from the real pages, and a test keeps them identical). The website
-- build writes each post's page, the blog index, the "keep reading" lists and the sitemap entries from this data.
-- An article is plain text with a few marks (see scripts/site-build/blog.mjs); no HTML can be saved.

create function private.blog_services_ok(s jsonb) returns boolean
  language plpgsql immutable as $$
declare
  e jsonb;
begin
  if s is null or jsonb_typeof(s) <> 'array' or jsonb_array_length(s) > 4 then return false; end if;
  for e in select * from jsonb_array_elements(s) loop
    if jsonb_typeof(e) <> 'object' or (e - array['path', 'label']) <> '{}'::jsonb then return false; end if;
    if coalesce(e ->> 'path', '') !~ '^services/[a-z0-9-]+\.html$' then return false; end if;
    if coalesce(e ->> 'label', '') !~ '^[^<>"\\\x01-\x1f]{1,60}$' then return false; end if;
  end loop;
  return true;
end $$;

create function private.blog_srcset_ok(s jsonb) returns boolean
  language plpgsql immutable as $$
declare
  e jsonb;
begin
  if s is null or jsonb_typeof(s) <> 'array' or jsonb_array_length(s) not between 1 and 4 then return false; end if;
  for e in select * from jsonb_array_elements(s) loop
    if jsonb_typeof(e) <> 'object' or (e - array['src', 'w']) <> '{}'::jsonb then return false; end if;
    if coalesce(e ->> 'src', '') !~ '^assets/[A-Za-z0-9._/-]{1,200}$' or (e ->> 'src') ~ '\.\.' then return false; end if;
    if jsonb_typeof(e -> 'w') <> 'number' or (e ->> 'w') !~ '^[0-9]{1,5}$' or (e ->> 'w')::integer < 1 then return false; end if;
  end loop;
  return true;
end $$;

-- Every link in an article must be a web address, an email, a phone number or a page of this website.
create function private.blog_links_ok(body text) returns boolean
  language plpgsql immutable as $$
declare
  m text[];
begin
  for m in select regexp_matches(body, '\[[^\]]+\]\(([^)\s]+)\)', 'g') loop
    if m[1] !~ '^(https://[^\s"<>()]+|mailto:[^\s"<>()]+|tel:\+?[0-9]+|\.\./[A-Za-z0-9._/-]+\.html|[A-Za-z0-9._-]+\.html)$' then return false; end if;
  end loop;
  return true;
end $$;

revoke execute on function private.blog_services_ok(jsonb), private.blog_srcset_ok(jsonb), private.blog_links_ok(text) from public, anon;
grant execute on function private.blog_services_ok(jsonb), private.blog_srcset_ok(jsonb), private.blog_links_ok(text) to authenticated;

create table public.blog_posts (
  id bigint generated always as identity primary key,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60 and slug <> 'index'),
  old_slugs text[] not null default '{}' check (cardinality(old_slugs) <= 10),
  status text not null default 'draft' check (status in ('draft', 'published')),
  title text not null check (char_length(title) between 1 and 140 and title !~ '[<>"\\\x01-\x1f]'),
  seo_title text not null check (char_length(seo_title) between 1 and 70 and seo_title !~ '[<>"\\\x01-\x1f]'),
  description text not null check (char_length(description) between 1 and 200 and description !~ '[<>"\\\x01-\x1f]'),
  category text not null check (char_length(category) between 1 and 30 and category !~ '[<>"\\\x01-\x1f]'),
  author text not null default 'By the Motrox team' check (char_length(author) between 1 and 60 and author !~ '[<>"\\\x01-\x1f]'),
  published_on date not null default ((now() at time zone 'Asia/Dubai')::date),
  modified_on date not null default ((now() at time zone 'Asia/Dubai')::date),
  read_minutes integer not null default 1 check (read_minutes between 1 and 60),
  hero_media uuid references public.media (id),
  hero_src text check (hero_src ~ '^assets/[A-Za-z0-9._/-]{1,200}$' and hero_src !~ '\.\.'),
  hero_srcset jsonb check (hero_srcset is null or private.blog_srcset_ok(hero_srcset)), -- null for an uploaded photo (the table check below pairs them)
  hero_alt text not null check (char_length(hero_alt) between 1 and 300 and hero_alt !~ '[<>]'),
  services jsonb not null default '[]'::jsonb check (private.blog_services_ok(services)),
  body text not null check (char_length(body) between 1 and 20000 and body !~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' and private.blog_links_ok(body)),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((hero_media is not null and hero_src is null and hero_srcset is null)
      or (hero_media is null and hero_src is not null and hero_srcset is not null))
);
create index blog_posts_published_idx on public.blog_posts (published_on desc, slug);

-- limits, who changed it, when it changed, old addresses, and a hero photo from the library must be a photo
create function private.blog_guard() returns trigger
  language plpgsql as $$
declare
  v_kind text;
  v_restoring boolean := coalesce(current_setting('motrox.restoring', true), '') = '1';
begin
  if tg_op = 'INSERT' then
    new.created_by := (select auth.uid());
    if (select count(*) from public.blog_posts) >= 200 then
      raise exception 'too_many_posts' using errcode = '54000';
    end if;
  elsif not v_restoring then
    if new.slug is distinct from old.slug and old.status = 'published' and not (old.slug = any (new.old_slugs)) then
      new.old_slugs := array_append(new.old_slugs, old.slug);
    end if;
    new.modified_on := ((now() at time zone 'Asia/Dubai')::date);
  end if;
  if not v_restoring then
    new.updated_by := (select auth.uid());
    new.updated_at := now();
    new.old_slugs := array_remove(new.old_slugs, new.slug); -- going back to an earlier address ends its redirect
  end if;
  if exists (select 1 from public.blog_posts p where p.id is distinct from new.id and (p.slug = new.slug or (p.status = 'published' and new.slug = any (p.old_slugs)))) then
    raise exception 'slug_taken' using errcode = '23505';
  end if;
  if new.hero_media is not null then
    select m.kind into v_kind from public.media m where m.id = new.hero_media;
    if v_kind is distinct from 'image' then
      raise exception 'not_a_photo' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
revoke execute on function private.blog_guard() from public, anon, authenticated;

create trigger blog_posts_guard before insert or update on public.blog_posts
  for each row execute function private.blog_guard();
create trigger audit_blog_posts after insert or update or delete on public.blog_posts
  for each row execute function public.audit_row();

alter table public.blog_posts enable row level security;
revoke all on public.blog_posts from anon, authenticated;
grant select, delete on public.blog_posts to authenticated;
grant insert (slug, status, title, seo_title, description, category, author, published_on, read_minutes, hero_media, hero_src, hero_srcset, hero_alt, services, body),
      update (slug, status, title, seo_title, description, category, author, published_on, read_minutes, hero_media, hero_src, hero_srcset, hero_alt, services, body)
  on public.blog_posts to authenticated;
create policy blog_posts_staff_read on public.blog_posts for select to authenticated using ((select private.is_staff()));
create policy blog_posts_staff_insert on public.blog_posts for insert to authenticated with check ((select private.is_staff()));
create policy blog_posts_staff_update on public.blog_posts for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
-- only a draft can be deleted: unpublish a post first, then publish a release, then it may go
create policy blog_posts_staff_delete on public.blog_posts for delete to authenticated using ((select private.is_staff()) and status = 'draft');

-- BEGIN BLOG SEED (generated by scripts/gen-blog-seed.mjs from the blog pages; a test keeps it identical)
insert into public.blog_posts (slug, status, title, seo_title, description, category, author, published_on, modified_on, read_minutes, hero_src, hero_srcset, hero_alt, services, body) values
  ('signs-your-brakes-need-attention', 'published', 'Six signs your brakes need attention, and what each one means', '6 signs your brakes need attention | Motrox Dubai', 'Squealing, grinding, vibration or a soft pedal each point to a different problem. Here''s how to read the signs before they become a bigger bill.', 'Safety', 'By the Motrox team', '2026-11-04', '2026-11-26', 4, 'assets/workshop/g4.webp', '[{"src":"assets/workshop/g4-800.webp","w":800},{"src":"assets/workshop/g4.webp","w":1100}]'::jsonb, 'Brake disc and caliper on a car in the workshop', '[{"path":"services/brake-service.html","label":"Brake service"},{"path":"services/suspension-repair.html","label":"Suspension repairs"},{"path":"services/steering-repair.html","label":"Steering repair"}]'::jsonb, 'Brakes usually tell you when something''s wrong. The trick is knowing what each sign means and how urgent it is.

## 1. A warning light

Most European cars have pad wear sensors. When the warning comes on, the pads are close to their limit. Book a brake check soon; you typically have some distance left, but not much.

## 2. Squealing

A light squeal can come from dust or a glazed pad surface. A persistent high-pitched squeal can be a wear indicator. Either way, it''s worth having the pads measured.

## 3. Grinding

Grinding often means the pad material is gone and metal is touching the disc. Stop driving as soon as it''s safe and get it checked, because braking performance drops and the disc is being damaged.

## 4. Vibration when braking

A pulsing pedal or a shaking steering wheel when slowing down usually points to uneven disc thickness or deposits. New discs and pads fix it; a sticking caliper can be the root cause, so that gets checked too.

## 5. A soft or sinking pedal

If the pedal feels spongy or travels further than normal, there may be air or moisture in the fluid, or a leak. This is urgent: have the car inspected before driving further than you need to.

## 6. Pulling to one side

If the car pulls when you brake, one side is braking harder than the other. It can be a sticking caliper, contaminated pads or a suspension issue.

## How often should brakes be checked?

At every service, and any time you notice a change. Brake fluid on most cars should be changed every two years, because it absorbs moisture and boils sooner under heavy braking.

> Noticed one of these signs? Tell us what you''re feeling on WhatsApp. We''ll measure the pads and discs and show you the results before any work.'),
  ('minor-vs-major-service', 'published', 'Minor service or major service? What your European car actually needs', 'Minor vs major car service: what each includes | Motrox', 'The names vary from garage to garage. Here''s what each service should include, how to tell which one is due, and how to avoid paying for work you don''t need.', 'Servicing', 'By the Motrox team', '2026-11-12', '2026-11-26', 5, 'assets/workshop/g2.webp', '[{"src":"assets/workshop/g2-800.webp","w":800},{"src":"assets/workshop/g2.webp","w":1300}]'::jsonb, 'Engine bay of a car being serviced', '[{"path":"services/engine-oil-filter-change.html","label":"Engine oil and filter change"},{"path":"services/major-service.html","label":"Major service"},{"path":"services/car-inspection.html","label":"Car inspections"}]'::jsonb, '"Minor", "major", "interim", "full", "Inspection I", "Service B". Every workshop and manufacturer seems to use different names. The good news is that the idea behind them is simple.

## The minor service

A minor service is built around an **oil and filter change**, plus the essential safety checks: fluid levels, tyres, brakes, lights, wipers and a look underneath for leaks. It keeps the engine protected between bigger services. Most cars need one at least once a year.

## The major service

A major service includes everything in a minor service, plus the **scheduled replacements** that come up every few years or tens of thousands of kilometres. That usually means air and cabin filters, spark plugs on petrol engines, brake fluid, and sometimes coolant, fuel filter or gearbox fluid. It also includes a more detailed inspection and a diagnostic scan.

For many European cars, a major service falls somewhere around 40,000 to 50,000 km, then repeats at multiples of that. Your service indicator and handbook are the real guide.

## How to tell which one is due

- **Check the dashboard.** Most BMW, Mercedes-Benz, Audi and Porsche models show what''s due, either as a list or a service code.
- **Check the history.** When were the plugs, brake fluid and filters last changed?
- **Think about how you drive.** Short trips, heat, dust and heavy traffic count as hard use and justify shorter intervals.

## How to avoid paying for what you don''t need

Ask for a list of exactly what''s included before you book. A good workshop will tell you what your car''s schedule calls for at its mileage, and show you evidence (photos, video or measurements) before replacing anything outside it.

> Not sure what your car is due? Send us the mileage and a photo of the service display on WhatsApp and we''ll tell you.'),
  ('dubai-heat-and-your-car', 'published', 'What Dubai''s summer heat does to your car, and how to stay ahead of it', 'Dubai summer heat and your car: what to check | Motrox', 'Batteries, tyres, AC, coolant and oil all age faster in the heat. Here''s what to check, and when, so summer doesn''t catch you out.', 'Maintenance', 'By the Motrox team', '2026-11-20', '2026-11-26', 6, 'assets/workshop/g1.webp', '[{"src":"assets/workshop/g1-800.webp","w":800},{"src":"assets/workshop/g1.webp","w":1500}]'::jsonb, 'Technician checking a car''s air conditioning in the workshop', '[{"path":"services/ac-service-repair.html","label":"AC service & repairs"},{"path":"services/battery-replacement.html","label":"Car battery replacement"},{"path":"services/engine-oil-filter-change.html","label":"Engine oil and filter change"}]'::jsonb, 'Summer in Dubai is the toughest test most cars will ever face. Ambient temperatures above 45°C, engine bays far hotter than that, and stop-start traffic with the AC on full all add up. Most heat damage builds slowly, so a few checks at the right time make a big difference.

## 1. Battery

Heat speeds up the chemical reactions inside a battery, which shortens its life. A battery that lasts five years in Europe often lasts two to three here. The problem is that batteries rarely warn you: they work fine until one morning they don''t.

Ask for a battery test at every service. It takes minutes and tells you the battery''s actual health, not just its voltage. If your car has start-stop, make sure any replacement is the correct type (usually AGM or EFB) and registered to the car.

## 2. Air conditioning

Your AC works harder here than almost anywhere. If it''s slower to cool than last year, the refrigerant is probably low, and that means a leak somewhere. A regas alone is a short-term fix; finding the leak is the long-term one. Replace the cabin filter at least once a year to keep airflow strong and the air clean.

## 3. Cooling system

Coolant breaks down over time and loses its ability to protect against corrosion and overheating. Plastic parts such as expansion tanks, thermostat housings and hoses become brittle with heat. Watch your temperature gauge, look for coolant loss or a sweet smell, and have the system checked at each service.

## 4. Tyres

Hot roads raise tyre pressure and soften the rubber. Check pressures when the tyres are cold, ideally in the morning, using the figures on the door pillar. Look at the tyre''s date code too: rubber ages in the sun even when the tread looks fine.

## 5. Engine oil

Idling in traffic and short trips are hard on oil, and high temperatures speed up its breakdown. Use the oil specification your manufacturer approves and don''t stretch the interval. If you mainly drive in the city, changing oil around every 10,000 km or once a year is a sensible habit.

## A simple pre-summer checklist

- Battery health test
- AC performance check and cabin filter
- Coolant level and condition, hoses and expansion tank
- Tyre pressures, tread and age
- Oil level and service due date

> Want us to run through this list on your car? Send us your make, model and mileage on WhatsApp and we''ll book you in.');
-- END BLOG SEED

-- The published posts as one JSON document, newest first.
create function private.blog_snapshot() returns jsonb
  language sql stable security definer set search_path = public as $$
  select jsonb_build_object('posts', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'slug', p.slug, 'old_slugs', to_jsonb(p.old_slugs), 'title', p.title, 'seo_title', p.seo_title, 'description', p.description,
      'category', p.category, 'author', p.author, 'published_on', p.published_on, 'modified_on', p.modified_on, 'read_minutes', p.read_minutes,
      'hero', case when p.hero_media is not null then jsonb_build_object('media', p.hero_media, 'alt', p.hero_alt)
                   else jsonb_build_object('src', p.hero_src, 'srcset', p.hero_srcset, 'alt', p.hero_alt) end,
      'services', p.services, 'body', p.body) order by p.published_on desc, p.slug)
    from public.blog_posts p where p.status = 'published'), '[]'::jsonb))
$$;
revoke execute on function private.blog_snapshot() from public, anon, authenticated;

-- Releases carry the published posts, and the library entries their photos use.
create or replace function private.content_snapshot() returns jsonb
  language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'schema', 1,
    'settings', (select to_jsonb(s) - 'id' - 'updated_by' - 'updated_at' from public.site_settings s),
    'overrides', coalesce((select jsonb_object_agg(o.key, jsonb_build_object('kind', o.kind, 'value', o.value)) from public.content_overrides o), '{}'::jsonb),
    'gallery', private.gallery_snapshot(),
    'blog', private.blog_snapshot(),
    'media', coalesce((
      select jsonb_object_agg(m.id::text, jsonb_build_object('kind', m.kind, 'name', m.name, 'alt', m.alt, 'width', m.width, 'height', m.height, 'files', m.files))
      from public.media m
      where exists (select 1 from public.content_overrides o where o.value ->> 'media' = m.id::text)
         or exists (select 1 from public.gallery_items g where g.media = m.id)
         or exists (select 1 from public.blog_posts b where b.status = 'published' and b.hero_media = m.id)
    ), '{}'::jsonb)
  )
$$;

-- Earlier releases never changed the blog, so they hold the starting posts.
update public.content_releases set snapshot = snapshot || jsonb_build_object('blog', private.blog_snapshot()) where not (snapshot ? 'blog');

-- Restoring a release now puts its published posts back; every other post becomes a draft (nothing is deleted).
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
  select coalesce(max(version), 0) + 1 into v_ver from public.content_releases;
  insert into public.content_releases (version, snapshot, note, restored_from, created_by)
  values (v_ver, v_snap, 'Restored release ' || p_version, p_version, (select auth.uid()))
  returning id into v_id;
  return query select v_id, v_ver;
end $$;

revoke execute on function public.restore_release(integer) from public, anon, authenticated;
grant execute on function public.restore_release(integer) to authenticated;
