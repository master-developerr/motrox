-- 010 Align CRM webhooks with the Standard Webhooks specification v1.0.0 (https://www.standardwebhooks.com).
--
--  * New signing secrets are "whsec_" + base64 of 32 random bytes, which is what every Standard Webhooks library expects.
--    (Secrets made before this are "whsec_" + 64 hex characters. They are valid base64 too, so the Worker and the standard
--    libraries decode them the same way and they keep working; make a new secret whenever you like.)
--  * Retries run over about 3 days (the spec recommends several days), 10 tries in all.
--  * HTTP 410 Gone means "this address no longer exists": stop sending and switch the endpoint off, as the spec says.

create or replace function private.create_webhook_endpoint(p_name text, p_url text, p_events text[])
returns table (out_id bigint, out_secret text)
language plpgsql security definer set search_path = public as $$
declare
  v_url text := btrim(p_url);
  v_secret text := 'whsec_' || encode(decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex'), 'base64');
  v_id bigint;
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if v_url !~* '^https://[^/\s]+' or char_length(v_url) > 500 then
    raise exception 'The address must start with https://' using errcode = '22023';
  end if;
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

create or replace function private.rotate_webhook_secret(p_id bigint) returns text
  language plpgsql security definer set search_path = public as $$
declare v_secret text := 'whsec_' || encode(decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex'), 'base64');
begin
  if not private.is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.webhook_endpoints set secret = v_secret where id = p_id;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  return v_secret;
end $$;

-- Records the outcome of one delivery attempt.
-- Waits between tries: 1 min, 5 min, 15 min, 1 h, 3 h, 6 h, 12 h, 24 h, 24 h (about 70 hours in all), then "failed"
-- until an owner retries it by hand.
create or replace function public.complete_webhook_delivery(p_id bigint, p_ok boolean, p_status integer, p_error text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_attempts integer;
  v_endpoint bigint;
begin
  select d.attempts + 1, d.endpoint_id into v_attempts, v_endpoint
    from public.webhook_deliveries d where d.id = p_id;
  if v_attempts is null then return; end if;

  if p_ok then
    update public.webhook_deliveries
      set state = 'delivered', attempts = v_attempts, last_status = p_status, last_error = null, delivered_at = now()
      where id = p_id;
  elsif p_status = 410 then
    update public.webhook_deliveries
      set state = 'failed', attempts = v_attempts, last_status = 410, last_error = 'HTTP 410: address switched off'
      where id = p_id;
    update public.webhook_endpoints set is_active = false where id = v_endpoint;
  elsif v_attempts >= 10 then
    update public.webhook_deliveries
      set state = 'failed', attempts = v_attempts, last_status = p_status, last_error = left(p_error, 300)
      where id = p_id;
  else
    update public.webhook_deliveries
      set attempts = v_attempts, last_status = p_status, last_error = left(p_error, 300),
          next_attempt_at = now() + interval '1 minute' * (array[1, 5, 15, 60, 180, 360, 720, 1440, 1440])[least(v_attempts, 9)]
      where id = p_id;
  end if;
end $$;
