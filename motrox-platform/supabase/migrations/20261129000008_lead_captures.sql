-- 008 live capture: keep what a visitor types into the enquiry form while they type, even if they never press send.
--
-- Separate from `leads` on purpose: an unfinished entry may have only a phone or only an email, and it must never
-- count as an enquiry, appear in the dashboard totals, or reach a CRM. One row per form attempt. The key is the same
-- one the browser later uses to send the enquiry, so an unfinished row turns into "submitted" and links to its lead.
--
-- Personal data: phone, email, name and the visitor's IP address. Disclosed in the privacy policy (see FINAL BUILD PLAN,
-- Phase 9b). Old unfinished rows are deleted by the retention job (Phase 17).

create table public.lead_captures (
  id bigint generated always as identity primary key,
  key_hash text not null unique,                    -- sha256 of the browser's key; equals leads.idempotency_key_hash
  client_reference text not null check (client_reference ~ '^MX-[0-9A-F]{8}$'),
  -- whatever has been typed so far
  name text check (char_length(name) <= 150),
  phone text check (char_length(phone) <= 40),
  phone_digits text generated always as (regexp_replace(coalesce(phone, ''), '\D', '', 'g')) stored,
  email text check (char_length(email) <= 255),
  vehicle text check (char_length(vehicle) <= 150),
  service_requested text check (char_length(service_requested) <= 120),
  message text check (char_length(message) <= 4000),
  contact_pref contact_pref,
  source_page text check (char_length(source_page) <= 200),
  form_variant text check (form_variant in ('inline', 'dialog')),
  -- where the visit came from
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
  country text check (char_length(country) <= 8),
  status text not null default 'unfinished' check (status in ('unfinished', 'submitted')),
  lead_id bigint references public.leads (id) on delete set null,
  update_count integer not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  submitted_at timestamptz,
  -- an entry is only kept when there is a way to reach the person
  check (phone is not null or email is not null)
);

create index lead_captures_last_seen_idx on public.lead_captures (last_seen_at desc);
create index lead_captures_status_seen_idx on public.lead_captures (status, last_seen_at desc);
create index lead_captures_lead_idx on public.lead_captures (lead_id) where lead_id is not null;
create index lead_captures_ip_idx on public.lead_captures (ip_address, first_seen_at desc) where ip_address is not null;

alter table public.lead_captures enable row level security;
revoke all on public.lead_captures from anon, authenticated;
grant select on public.lead_captures to authenticated;
create policy lead_captures_staff_read on public.lead_captures
  for select to authenticated using ((select private.is_staff()));

-- The only way a capture is written. Called by the API with the service key.
-- Fields typed later replace earlier ones; a field the visitor clears is not forgotten (we keep the last value).
-- A single IP can start at most 60 new entries an hour, so a script cannot fill the table.
create function public.record_capture(p jsonb)
returns table (out_inserted boolean, out_limited boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_ip text := nullif(p->>'ip_address', '');
  v_exists boolean;
begin
  select exists (select 1 from public.lead_captures where key_hash = p->>'key_hash') into v_exists;

  if not v_exists and v_ip is not null
     and (select count(*) from public.lead_captures
          where ip_address = v_ip and first_seen_at > now() - interval '1 hour') >= 60 then
    return query select false, true;
    return;
  end if;

  insert into public.lead_captures (
    key_hash, client_reference, name, phone, email, vehicle, service_requested, message, contact_pref,
    source_page, form_variant, landing_page, referrer, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
    gclid, gbraid, wbraid, fbclid, ip_address, country, status, lead_id, submitted_at)
  values (
    p->>'key_hash', p->>'client_reference', nullif(p->>'name', ''), nullif(p->>'phone', ''), nullif(p->>'email', ''),
    nullif(p->>'vehicle', ''), nullif(p->>'service_requested', ''), nullif(p->>'message', ''),
    (nullif(p->>'contact_pref', ''))::contact_pref,
    nullif(p->>'source_page', ''), nullif(p->>'form_variant', ''), nullif(p->>'landing_page', ''), nullif(p->>'referrer', ''),
    nullif(p->>'utm_source', ''), nullif(p->>'utm_medium', ''), nullif(p->>'utm_campaign', ''),
    nullif(p->>'utm_term', ''), nullif(p->>'utm_content', ''),
    nullif(p->>'gclid', ''), nullif(p->>'gbraid', ''), nullif(p->>'wbraid', ''), nullif(p->>'fbclid', ''),
    v_ip, nullif(p->>'country', ''),
    case when p->>'status' = 'submitted' then 'submitted' else 'unfinished' end,
    (select l.id from public.leads l where l.idempotency_key_hash = p->>'key_hash'),
    case when p->>'status' = 'submitted' then now() end)
  on conflict (key_hash) do update set
    name = coalesce(excluded.name, public.lead_captures.name),
    phone = coalesce(excluded.phone, public.lead_captures.phone),
    email = coalesce(excluded.email, public.lead_captures.email),
    vehicle = coalesce(excluded.vehicle, public.lead_captures.vehicle),
    service_requested = coalesce(excluded.service_requested, public.lead_captures.service_requested),
    message = coalesce(excluded.message, public.lead_captures.message),
    contact_pref = coalesce(excluded.contact_pref, public.lead_captures.contact_pref),
    ip_address = coalesce(excluded.ip_address, public.lead_captures.ip_address),
    country = coalesce(excluded.country, public.lead_captures.country),
    status = case when public.lead_captures.status = 'submitted' or excluded.status = 'submitted'
                  then 'submitted' else 'unfinished' end,
    submitted_at = case when excluded.status = 'submitted'
                        then coalesce(public.lead_captures.submitted_at, now()) else public.lead_captures.submitted_at end,
    lead_id = coalesce(public.lead_captures.lead_id,
                       (select l.id from public.leads l where l.idempotency_key_hash = excluded.key_hash)),
    update_count = public.lead_captures.update_count + 1,
    last_seen_at = now();

  return query select not v_exists, false;
end $$;

revoke execute on function public.record_capture(jsonb) from public, anon, authenticated;
grant execute on function public.record_capture(jsonb) to service_role;
