-- 009 CRM connectivity (Phase 15): send every new enquiry (and status change) to any tool that accepts webhooks.
--
-- Rule: a CRM must never be in the path of saving an enquiry.
--  * Events are queued by a trigger on `leads`, inside the same transaction as the enquiry, but the trigger swallows
--    every error, so a problem here can never stop an enquiry from being saved.
--  * Nothing is sent from the database. A Worker on a timer claims due deliveries, sends them with a signature,
--    and reports back. A slow or dead CRM only delays its own deliveries.
--  * Everything here is owner-only. The signing secret is never readable from the browser.

create table public.webhook_endpoints (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 1 and 80),
  url text not null check (char_length(url) <= 500 and url ~* '^https://[^/\s]+'),
  secret text not null,
  events text[] not null default array['lead.created']
    check (cardinality(events) >= 1 and events <@ array['lead.created', 'lead.status_changed']),
  is_active boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.outbox_events (
  id bigint generated always as identity primary key,
  event_id uuid not null unique default gen_random_uuid(),
  event_type text not null check (event_type in ('lead.created', 'lead.status_changed', 'test.ping')),
  lead_id bigint references public.leads (id) on delete set null,
  lead_reference text,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create table public.webhook_deliveries (
  id bigint generated always as identity primary key,
  event_id bigint not null references public.outbox_events (id) on delete cascade,
  endpoint_id bigint not null references public.webhook_endpoints (id) on delete cascade,
  state text not null default 'pending' check (state in ('pending', 'delivered', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_status integer,
  last_error text check (char_length(last_error) <= 300),
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  unique (event_id, endpoint_id)
);

create index webhook_deliveries_due_idx on public.webhook_deliveries (next_attempt_at) where state = 'pending';
create index webhook_deliveries_created_idx on public.webhook_deliveries (created_at desc);
create index outbox_events_created_idx on public.outbox_events (created_at desc);

alter table public.webhook_endpoints enable row level security;
alter table public.outbox_events enable row level security;
alter table public.webhook_deliveries enable row level security;

revoke all on public.webhook_endpoints, public.outbox_events, public.webhook_deliveries from anon, authenticated;
-- owners can read everything except the signing secret and the event payload (which holds customer details)
grant select (id, name, url, events, is_active, created_by, created_at) on public.webhook_endpoints to authenticated;
grant select (id, event_id, event_type, lead_id, lead_reference, created_at) on public.outbox_events to authenticated;
grant select on public.webhook_deliveries to authenticated;

create policy webhook_endpoints_owner_read on public.webhook_endpoints
  for select to authenticated using ((select private.is_owner()));
create policy outbox_events_owner_read on public.outbox_events
  for select to authenticated using ((select private.is_owner()));
create policy webhook_deliveries_owner_read on public.webhook_deliveries
  for select to authenticated using ((select private.is_owner()));

create trigger audit_webhook_endpoints after insert or update or delete on public.webhook_endpoints
  for each row execute function public.audit_row();

-- Queue an event for every active endpoint that wants it. Never raises.
create function private.enqueue_lead_event() returns trigger
  language plpgsql security definer set search_path = public as $$
declare
  v_type text;
  v_uuid uuid := gen_random_uuid();
  v_id bigint;
  v_data jsonb;
begin
  begin
    if tg_op = 'INSERT' then
      v_type := 'lead.created';
    elsif new.status is distinct from old.status then
      v_type := 'lead.status_changed';
    else
      return null;
    end if;

    if not exists (select 1 from public.webhook_endpoints e where e.is_active and v_type = any (e.events)) then
      return null;
    end if;

    v_data := jsonb_build_object(
      'reference', new.client_reference, 'name', new.name, 'phone', new.phone, 'email', new.email,
      'vehicle', new.vehicle, 'service', new.service_requested, 'message', new.message,
      'contact_preference', new.contact_pref, 'status', new.status, 'verification', new.verification,
      'possible_duplicate', new.possible_duplicate, 'source_page', new.source_page, 'form_variant', new.form_variant,
      'created_at', new.created_at,
      'attribution', jsonb_build_object(
        'landing_page', new.landing_page, 'referrer', new.referrer,
        'utm_source', new.utm_source, 'utm_medium', new.utm_medium, 'utm_campaign', new.utm_campaign,
        'utm_term', new.utm_term, 'utm_content', new.utm_content,
        'gclid', new.gclid, 'gbraid', new.gbraid, 'wbraid', new.wbraid, 'fbclid', new.fbclid));
    if tg_op = 'UPDATE' then
      v_data := v_data || jsonb_build_object('previous_status', old.status);
    end if;

    insert into public.outbox_events (event_id, event_type, lead_id, lead_reference, payload)
    values (v_uuid, v_type, new.id, new.client_reference,
            jsonb_build_object('id', v_uuid, 'type', v_type, 'created_at', now(), 'data', v_data))
    returning id into v_id;

    insert into public.webhook_deliveries (event_id, endpoint_id)
    select v_id, e.id from public.webhook_endpoints e where e.is_active and v_type = any (e.events);
  exception when others then
    null; -- an integration problem must never stop an enquiry from being saved
  end;
  return null;
end $$;

revoke execute on function private.enqueue_lead_event() from public, anon, authenticated;

create trigger leads_enqueue_created after insert on public.leads
  for each row execute function private.enqueue_lead_event();
create trigger leads_enqueue_status after update of status on public.leads
  for each row execute function private.enqueue_lead_event();

-- ---------------------------------------------------------------------------------------------------------
-- Used by the delivery Worker (service key only)
-- ---------------------------------------------------------------------------------------------------------

-- Hands out due deliveries and leases them for 3 minutes, so two overlapping runs never send the same one twice.
create function public.claim_webhook_deliveries(p_limit integer default 20)
returns table (out_delivery_id bigint, out_attempts integer, out_url text, out_secret text,
               out_event_uuid uuid, out_event_type text, out_payload jsonb)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with due as (
    select d.id
    from public.webhook_deliveries d
    join public.webhook_endpoints e on e.id = d.endpoint_id
    where d.state = 'pending' and d.next_attempt_at <= now() and e.is_active
    order by d.next_attempt_at
    limit greatest(1, least(p_limit, 50))
    for update of d skip locked
  ), leased as (
    update public.webhook_deliveries d
      set next_attempt_at = now() + interval '3 minutes'
      from due where d.id = due.id
      returning d.id, d.attempts, d.endpoint_id, d.event_id
  )
  select l.id, l.attempts, e.url, e.secret, o.event_id, o.event_type, o.payload
  from leased l
  join public.webhook_endpoints e on e.id = l.endpoint_id
  join public.outbox_events o on o.id = l.event_id;
end $$;

-- Records the outcome. Up to 8 tries with growing waits (1 min, 5 min, 15 min, 1 h, 3 h, 6 h, 12 h), then "failed"
-- until an owner retries it by hand.
create function public.complete_webhook_delivery(p_id bigint, p_ok boolean, p_status integer, p_error text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_attempts integer;
begin
  select d.attempts + 1 into v_attempts from public.webhook_deliveries d where d.id = p_id;
  if v_attempts is null then return; end if;
  if p_ok then
    update public.webhook_deliveries
      set state = 'delivered', attempts = v_attempts, last_status = p_status, last_error = null, delivered_at = now()
      where id = p_id;
  elsif v_attempts >= 8 then
    update public.webhook_deliveries
      set state = 'failed', attempts = v_attempts, last_status = p_status, last_error = left(p_error, 300)
      where id = p_id;
  else
    update public.webhook_deliveries
      set attempts = v_attempts, last_status = p_status, last_error = left(p_error, 300),
          next_attempt_at = now() + interval '1 minute' * (array[1, 5, 15, 60, 180, 360, 720])[least(v_attempts, 7)]
      where id = p_id;
  end if;
end $$;

revoke execute on function public.claim_webhook_deliveries(integer), public.complete_webhook_delivery(bigint, boolean, integer, text)
  from public, anon, authenticated;
grant execute on function public.claim_webhook_deliveries(integer), public.complete_webhook_delivery(bigint, boolean, integer, text)
  to service_role;

-- ---------------------------------------------------------------------------------------------------------
-- Owner actions (private functions that check the caller, behind thin public wrappers)
-- ---------------------------------------------------------------------------------------------------------

create function private.create_webhook_endpoint(p_name text, p_url text, p_events text[])
returns table (out_id bigint, out_secret text)
language plpgsql security definer set search_path = public as $$
declare
  v_url text := btrim(p_url);
  v_secret text := 'whsec_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_id bigint;
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if v_url !~* '^https://[^/\s]+' or char_length(v_url) > 500 then
    raise exception 'The address must start with https://' using errcode = '22023';
  end if;
  -- no local or private targets, and no bare IP addresses
  if v_url ~* '^https://(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.|\[|[^/]*\.(local|internal|localhost)(:|/|$))'
     or v_url ~* '^https://[0-9.]+(:|/|$)' then
    raise exception 'That address is not allowed' using errcode = '22023';
  end if;
  insert into public.webhook_endpoints (name, url, secret, events, created_by)
  values (left(btrim(p_name), 80), v_url, v_secret,
          coalesce(nullif(p_events, '{}'), array['lead.created']), (select auth.uid()))
  returning id into v_id;
  return query select v_id, v_secret;
end $$;

create function private.set_webhook_active(p_id bigint, p_active boolean) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.webhook_endpoints set is_active = p_active where id = p_id;
end $$;

create function private.delete_webhook_endpoint(p_id bigint) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from public.webhook_endpoints where id = p_id;
end $$;

create function private.rotate_webhook_secret(p_id bigint) returns text
  language plpgsql security definer set search_path = public as $$
declare v_secret text := 'whsec_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.webhook_endpoints set secret = v_secret where id = p_id;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  return v_secret;
end $$;

create function private.send_test_webhook(p_id bigint) returns void
  language plpgsql security definer set search_path = public as $$
declare
  v_uuid uuid := gen_random_uuid();
  v_event bigint;
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.webhook_endpoints where id = p_id and is_active) then
    raise exception 'Resume the endpoint first' using errcode = '22023';
  end if;
  insert into public.outbox_events (event_id, event_type, lead_reference, payload)
  values (v_uuid, 'test.ping', 'MX-TEST0000',
          jsonb_build_object('id', v_uuid, 'type', 'test.ping', 'created_at', now(),
            'data', jsonb_build_object('message', 'This is a test event from Motrox. No real enquiry was made.',
              'reference', 'MX-TEST0000', 'name', 'Test Person', 'phone', '+971 50 000 0000')))
  returning id into v_event;
  insert into public.webhook_deliveries (event_id, endpoint_id) values (v_event, p_id);
end $$;

create function private.retry_webhook_delivery(p_id bigint) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.webhook_deliveries
    set state = 'pending', attempts = 0, next_attempt_at = now(), last_error = null
    where id = p_id and state <> 'delivered';
end $$;

create function public.create_webhook_endpoint(p_name text, p_url text, p_events text[])
  returns table (out_id bigint, out_secret text)
  language sql security invoker set search_path = '' as $$ select * from private.create_webhook_endpoint(p_name, p_url, p_events) $$;
create function public.set_webhook_active(p_id bigint, p_active boolean) returns void
  language sql security invoker set search_path = '' as $$ select private.set_webhook_active(p_id, p_active) $$;
create function public.delete_webhook_endpoint(p_id bigint) returns void
  language sql security invoker set search_path = '' as $$ select private.delete_webhook_endpoint(p_id) $$;
create function public.rotate_webhook_secret(p_id bigint) returns text
  language sql security invoker set search_path = '' as $$ select private.rotate_webhook_secret(p_id) $$;
create function public.send_test_webhook(p_id bigint) returns void
  language sql security invoker set search_path = '' as $$ select private.send_test_webhook(p_id) $$;
create function public.retry_webhook_delivery(p_id bigint) returns void
  language sql security invoker set search_path = '' as $$ select private.retry_webhook_delivery(p_id) $$;

revoke execute on function
  private.create_webhook_endpoint(text, text, text[]), private.set_webhook_active(bigint, boolean),
  private.delete_webhook_endpoint(bigint), private.rotate_webhook_secret(bigint),
  private.send_test_webhook(bigint), private.retry_webhook_delivery(bigint),
  public.create_webhook_endpoint(text, text, text[]), public.set_webhook_active(bigint, boolean),
  public.delete_webhook_endpoint(bigint), public.rotate_webhook_secret(bigint),
  public.send_test_webhook(bigint), public.retry_webhook_delivery(bigint)
  from public, anon;
grant execute on function
  private.create_webhook_endpoint(text, text, text[]), private.set_webhook_active(bigint, boolean),
  private.delete_webhook_endpoint(bigint), private.rotate_webhook_secret(bigint),
  private.send_test_webhook(bigint), private.retry_webhook_delivery(bigint),
  public.create_webhook_endpoint(text, text, text[]), public.set_webhook_active(bigint, boolean),
  public.delete_webhook_endpoint(bigint), public.rotate_webhook_secret(bigint),
  public.send_test_webhook(bigint), public.retry_webhook_delivery(bigint)
  to authenticated;
