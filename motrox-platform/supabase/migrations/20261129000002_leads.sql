-- 002 leads: the enquiry table and the only function that writes to it.
-- Rule: the database accepts anything the website form accepts (name + 7-digit phone required,
-- everything else optional). Length checks are a safety net; the API truncates before insert.

create type public.lead_status as enum ('new', 'contacted', 'closed');
create type public.contact_pref as enum ('whatsapp', 'call', 'email');
create type public.lead_verification as enum ('verified', 'unverified');

create table public.leads (
  id bigint generated always as identity primary key,
  client_reference text not null check (client_reference ~ '^MX-[0-9A-F]{8}$'),

  -- form fields
  name text not null check (char_length(name) between 1 and 150),
  phone text not null check (char_length(phone) <= 40),
  phone_digits text generated always as (regexp_replace(phone, '\D', '', 'g')) stored,
  email text check (char_length(email) <= 255),
  vehicle text check (char_length(vehicle) <= 150),
  service_requested text check (char_length(service_requested) <= 120),
  message text check (char_length(message) <= 4000),
  contact_pref public.contact_pref not null default 'whatsapp',
  source_page text check (char_length(source_page) <= 200),
  form_variant text check (form_variant in ('inline', 'dialog')),

  -- attribution (first touch)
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

  -- handling
  verification public.lead_verification not null default 'unverified',
  possible_duplicate boolean not null default false,
  status public.lead_status not null default 'new',
  internal_note text check (char_length(internal_note) <= 4000),
  status_changed_at timestamptz,
  status_changed_by uuid references auth.users (id) on delete set null,
  idempotency_key_hash text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  check (char_length(regexp_replace(phone, '\D', '', 'g')) >= 7)
);

create index leads_status_created_idx on public.leads (status, created_at desc);
create index leads_created_idx on public.leads (created_at desc);
create index leads_phone_digits_idx on public.leads (phone_digits, created_at desc);
create index leads_reference_idx on public.leads (client_reference);
create index leads_status_changed_by_idx on public.leads (status_changed_by);

-- who changed the status and when; staff cannot write these columns directly (no column grant)
create function public.leads_before_update() returns trigger
  language plpgsql set search_path = public as $$
begin
  if new.status is distinct from old.status then
    new.status_changed_at = now();
    new.status_changed_by = (select auth.uid());
  end if;
  new.updated_at = now();
  return new;
end $$;

create trigger leads_before_update before update on public.leads
  for each row execute function public.leads_before_update();

-- The only way an enquiry enters the database. Executable by service_role only (see 003).
-- Output columns are prefixed out_ so they never clash with leads columns.
create function public.create_lead(p jsonb)
  returns table (out_reference text, out_inserted boolean)
  language plpgsql security definer set search_path = public as $$
declare
  v_ref text;
  v_dup boolean;
begin
  select exists (
    select 1 from public.leads l
    where l.phone_digits = regexp_replace(p->>'phone', '\D', '', 'g')
      and l.created_at > now() - interval '60 minutes'
  ) into v_dup;

  insert into public.leads (
    client_reference, name, phone, email, vehicle, service_requested, message,
    contact_pref, source_page, form_variant, landing_page, referrer,
    utm_source, utm_medium, utm_campaign, utm_term, utm_content,
    gclid, gbraid, wbraid, fbclid, verification, possible_duplicate, idempotency_key_hash
  ) values (
    p->>'client_reference', p->>'name', p->>'phone', p->>'email', p->>'vehicle',
    p->>'service_requested', p->>'message',
    coalesce((p->>'contact_pref')::public.contact_pref, 'whatsapp'),
    p->>'source_page', p->>'form_variant', p->>'landing_page', p->>'referrer',
    p->>'utm_source', p->>'utm_medium', p->>'utm_campaign', p->>'utm_term', p->>'utm_content',
    p->>'gclid', p->>'gbraid', p->>'wbraid', p->>'fbclid',
    coalesce((p->>'verification')::public.lead_verification, 'unverified'),
    v_dup, p->>'idempotency_key_hash'
  )
  on conflict (idempotency_key_hash) do nothing
  returning leads.client_reference into v_ref;

  if v_ref is not null then
    return query select v_ref, true;
  else
    return query
      select l.client_reference, false from public.leads l
      where l.idempotency_key_hash = p->>'idempotency_key_hash';
  end if;
  -- future: insert into outbox_events here, in the same transaction
end $$;
