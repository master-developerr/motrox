-- 025 contact taps: a first-party log of every tap on a phone (tel:) or WhatsApp button on the website.
--
-- Google Ads counts these taps as conversions, but until now our own database had no record of them, so the numbers could
-- not be checked. One row per tap: when, which button, which page, the visitor's IP address and country (added by the
-- server, never by the browser), whether it came from an ad click (the click id), and the campaign.
--
-- Separate from `leads` and `lead_captures` on purpose: a tap is not an enquiry and has no name or number. It never
-- counts in the enquiry totals and never reaches a CRM.
--
-- Personal data: the visitor's IP address. Disclosed in the privacy policy once the owner and adviser have approved the
-- wording (see FINAL BUILD PLAN). There is no automatic deletion yet: the retention job (017) does not cover this table.

create table public.contact_taps (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('phone', 'whatsapp')),
  location text check (char_length(location) <= 60),       -- where on the page: mobile_bar, header, footer, a section id, body
  page text check (char_length(page) <= 200),               -- the page the button was on, e.g. index.html
  device text not null default 'desktop' check (device in ('mobile', 'desktop')),
  -- where the visit came from (same fields as an enquiry)
  landing_page text check (char_length(landing_page) <= 500),
  referrer text check (char_length(referrer) <= 500),
  utm_source text check (char_length(utm_source) <= 255),
  utm_medium text check (char_length(utm_medium) <= 255),
  utm_campaign text check (char_length(utm_campaign) <= 255),
  utm_term text check (char_length(utm_term) <= 255),
  utm_content text check (char_length(utm_content) <= 255),
  gclid text check (char_length(gclid) <= 255),
  gbraid text check (char_length(gbraid) <= 255),
  wbraid text check (char_length(wbraid) <= 255),
  fbclid text check (char_length(fbclid) <= 255),
  -- set by the server, never by the browser
  ip_address text check (char_length(ip_address) <= 64),
  country text check (char_length(country) <= 8)
);

create index contact_taps_created_idx on public.contact_taps (created_at desc);
create index contact_taps_kind_created_idx on public.contact_taps (kind, created_at desc);
create index contact_taps_ip_idx on public.contact_taps (ip_address, created_at desc) where ip_address is not null;

alter table public.contact_taps enable row level security;
revoke all on public.contact_taps from anon, authenticated;
grant select on public.contact_taps to authenticated;
create policy contact_taps_staff_read on public.contact_taps
  for select to authenticated using ((select private.is_staff()));

-- The only way a tap is written. Called by the API with the service key.
-- Returns true when a row was added. A repeat of the same tap (same IP, button kind and page) within 5 seconds is
-- one tap that the browser reported twice, so it is ignored. A single IP can add at most 60 taps an hour.
create function public.record_tap(p jsonb)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_ip text := nullif(p->>'ip_address', '');
begin
  if coalesce(p->>'kind', '') not in ('phone', 'whatsapp') then
    return false;
  end if;
  if v_ip is not null then
    if exists (select 1 from public.contact_taps
               where ip_address = v_ip and kind = p->>'kind' and page is not distinct from nullif(p->>'page', '')
                 and created_at > now() - interval '5 seconds') then
      return false;
    end if;
    if (select count(*) from public.contact_taps where ip_address = v_ip and created_at > now() - interval '1 hour') >= 60 then
      return false;
    end if;
  end if;

  insert into public.contact_taps (
    kind, location, page, device, landing_page, referrer, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
    gclid, gbraid, wbraid, fbclid, ip_address, country)
  values (
    p->>'kind', nullif(p->>'location', ''), nullif(p->>'page', ''),
    case when p->>'device' = 'mobile' then 'mobile' else 'desktop' end,
    nullif(p->>'landing_page', ''), nullif(p->>'referrer', ''),
    nullif(p->>'utm_source', ''), nullif(p->>'utm_medium', ''), nullif(p->>'utm_campaign', ''),
    nullif(p->>'utm_term', ''), nullif(p->>'utm_content', ''),
    nullif(p->>'gclid', ''), nullif(p->>'gbraid', ''), nullif(p->>'wbraid', ''), nullif(p->>'fbclid', ''),
    v_ip, nullif(p->>'country', ''));
  return true;
end $$;

revoke execute on function public.record_tap(jsonb) from public, anon, authenticated;
grant execute on function public.record_tap(jsonb) to service_role;

-- Counts for the admin screen: today, the last 7 days and the last 30 days (Dubai days), per button kind.
-- "from_ads" counts taps that carry a Google click id.
create function public.tap_summary()
returns table (out_period text, out_kind text, out_total integer, out_from_ads integer)
language plpgsql security definer set search_path = public as $$
declare
  v_today timestamptz := (date_trunc('day', now() at time zone 'Asia/Dubai')) at time zone 'Asia/Dubai';
begin
  if not (select private.is_staff()) then
    raise exception 'staff_only' using errcode = '42501';
  end if;
  return query
    select p.period, k.kind,
           count(t.id)::integer,
           count(t.id) filter (where coalesce(t.gclid, t.gbraid, t.wbraid) is not null)::integer
    from (values ('today', v_today), ('7d', v_today - interval '6 days'), ('30d', v_today - interval '29 days')) as p(period, since)
    cross join (values ('phone'), ('whatsapp')) as k(kind)
    left join public.contact_taps t on t.kind = k.kind and t.created_at >= p.since
    group by p.period, k.kind
    order by case p.period when 'today' then 1 when '7d' then 2 else 3 end, k.kind;
end $$;

revoke execute on function public.tap_summary() from public, anon;
grant execute on function public.tap_summary() to authenticated;

-- Live screen: tell the admin when a tap is added (only "something changed"; what staff may see is still decided by the rules above).
do $do$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'supabase_realtime publication not found; skipping';
    return;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'contact_taps'
  ) then
    alter publication supabase_realtime add table public.contact_taps;
  end if;
end
$do$;
