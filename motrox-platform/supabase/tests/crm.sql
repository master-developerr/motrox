-- CRM connectivity tests (Phase 15). Run against the cloud DEV project only.
-- One transaction, rolled back at the end. A failing check raises an exception.
-- Run with the Supabase MCP execute_sql, or: psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/crm.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'owner@test.invalid'),
  ('00000000-0000-0000-0000-0000000000c2', 'staff@test.invalid');
insert into public.staff (user_id, full_name, role, is_active) values
  ('00000000-0000-0000-0000-0000000000c1', 'Owner', 'owner', true),
  ('00000000-0000-0000-0000-0000000000c2', 'Staff', 'staff', true);

create table public.t_results (name text, ok boolean);
alter table public.t_results disable row level security;
grant all on public.t_results to public;

create function public.t_check(test_name text, ok boolean) returns void
  language plpgsql as $$
begin
  insert into public.t_results values (test_name, ok);
  if ok is not true then raise exception 'FAILED: %', test_name; end if;
end $$;
create function public.t_denied(stmt text) returns boolean
  language plpgsql as $$
begin
  execute stmt;
  return false;
exception when insufficient_privilege or check_violation or not_null_violation or foreign_key_violation then
  return true;
end $$;
create function public.t_fails(stmt text) returns boolean
  language plpgsql as $$
begin
  execute stmt;
  return false;
exception when others then
  return true;
end $$;
create function public.t_rows(stmt text) returns bigint
  language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function public.t_check(text, boolean), public.t_denied(text), public.t_fails(text), public.t_rows(text) to public;

-- the owner adds endpoints ----------------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('owner adds an endpoint and gets a standard secret back: whsec_ plus base64 of 32 random bytes',
  (select out_secret like 'whsec_%' and length(decode(substr(out_secret, 7), 'base64')) = 32
     from public.create_webhook_endpoint('CRM A', 'https://crm.example.com/hook', array['lead.created', 'lead.status_changed'])));
select public.t_check('owner adds a second endpoint that only wants new enquiries',
  (select out_id is not null from public.create_webhook_endpoint('CRM B', 'https://hooks.example.org/in', array['lead.created'])));
select public.t_check('http address refused', public.t_fails($$select * from public.create_webhook_endpoint('x', 'http://crm.example.com/h', null)$$));
select public.t_check('localhost refused', public.t_fails($$select * from public.create_webhook_endpoint('x', 'https://localhost/h', null)$$));
select public.t_check('private IP refused', public.t_fails($$select * from public.create_webhook_endpoint('x', 'https://10.1.2.3/h', null)$$));
select public.t_check('public IP literal refused', public.t_fails($$select * from public.create_webhook_endpoint('x', 'https://8.8.8.8/h', null)$$));
select public.t_check('.internal and .local names refused',
  public.t_fails($$select * from public.create_webhook_endpoint('x', 'https://db.internal/h', null)$$)
  and public.t_fails($$select * from public.create_webhook_endpoint('x', 'https://nas.local/h', null)$$));
select public.t_check('owner reads endpoints but never the secret',
  (select count(*) = 2 from public.webhook_endpoints) and public.t_denied('select secret from public.webhook_endpoints'));
select public.t_check('owner cannot read event payloads (customer details)', public.t_denied('select payload from public.outbox_events'));
select public.t_check('adding an endpoint is recorded in the activity log, column names only',
  (select count(*) >= 2 from public.audit_logs where table_name = 'webhook_endpoints' and action = 'INSERT'));
reset role;

-- staff and strangers have no access -----------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff (not owner) sees no endpoints', (select count(*) = 0 from public.webhook_endpoints));
select public.t_check('staff sees no deliveries or events', (select count(*) = 0 from public.webhook_deliveries) and (select count(*) = 0 from public.outbox_events));
select public.t_check('staff cannot add an endpoint', public.t_fails($$select * from public.create_webhook_endpoint('x', 'https://crm.example.com/h', null)$$));
select public.t_check('staff cannot write the tables directly', public.t_denied(
  $$insert into public.webhook_endpoints (name, url, secret) values ('x', 'https://a.example.com/h', 's')$$));
reset role;

set local role anon;
select public.t_check('anon reads nothing', public.t_denied('select * from public.webhook_endpoints')
  and public.t_denied('select * from public.webhook_deliveries') and public.t_denied('select * from public.outbox_events'));
select public.t_check('anon cannot claim deliveries', public.t_denied('select * from public.claim_webhook_deliveries(5)'));
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('even the owner cannot claim or complete deliveries (service key only)',
  public.t_denied('select * from public.claim_webhook_deliveries(5)')
  and public.t_denied($$select public.complete_webhook_delivery(1, true, 200, null)$$));
reset role;

-- a new enquiry queues one event per interested endpoint --------------------------------------------------
set local role service_role;
select public.t_check('create_lead still works', (select out_inserted from public.create_lead(jsonb_build_object(
  'client_reference', 'MX-C0000001', 'name', 'Crm One', 'phone', '+971 50 123 4567', 'email', 'one@example.com',
  'utm_source', 'google', 'idempotency_key_hash', 'crm-1'))));
reset role;
select public.t_check('one lead.created event was queued', (select count(*) = 1 from public.outbox_events where lead_reference = 'MX-C0000001' and event_type = 'lead.created'));
select public.t_check('...with a delivery for both endpoints', (select count(*) = 2 from public.webhook_deliveries d join public.outbox_events o on o.id = d.event_id where o.lead_reference = 'MX-C0000001'));
select public.t_check('the payload carries the enquiry and its attribution',
  (select payload #>> '{data,reference}' = 'MX-C0000001' and payload #>> '{data,email}' = 'one@example.com'
          and payload #>> '{data,attribution,utm_source}' = 'google' and payload ->> 'type' = 'lead.created'
     from public.outbox_events where lead_reference = 'MX-C0000001'));
select public.t_check('repeating the same enquiry (a retry) queues nothing more', (
  with r as (select * from public.create_lead(jsonb_build_object('client_reference', 'MX-C0000001', 'name', 'Crm One', 'phone', '+971 50 123 4567', 'idempotency_key_hash', 'crm-1')))
  select (select count(*) from public.outbox_events where lead_reference = 'MX-C0000001') = 1 from r));

-- staff changing status queues lead.status_changed for the endpoint that wants it only ---------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated","aal":"aal2"}', true);
select public.t_check('staff marks the enquiry Contacted',
  public.t_rows($$update public.leads set status = 'contacted' where client_reference = 'MX-C0000001'$$) = 1);
reset role;
select public.t_check('a lead.status_changed event is queued for CRM A only',
  (select count(*) = 1 from public.webhook_deliveries d join public.outbox_events o on o.id = d.event_id join public.webhook_endpoints e on e.id = d.endpoint_id
    where o.event_type = 'lead.status_changed' and e.name = 'CRM A')
  and (select count(*) = 0 from public.webhook_deliveries d join public.outbox_events o on o.id = d.event_id join public.webhook_endpoints e on e.id = d.endpoint_id
    where o.event_type = 'lead.status_changed' and e.name = 'CRM B'));
select public.t_check('a note change does not queue an event',
  public.t_rows($$update public.leads set internal_note = 'called' where client_reference = 'MX-C0000001'$$) = 1);
select public.t_check('...still exactly one status-changed event', (select count(*) = 1 from public.outbox_events where event_type = 'lead.status_changed'));

-- the worker claims, sends and reports ---------------------------------------------------------------------
set local role service_role;
select public.t_check('claim hands out due deliveries with address and secret', (select count(*) = 3 and bool_and(out_secret like 'whsec_%' and out_url like 'https://%') from public.claim_webhook_deliveries(10)));
select public.t_check('a second claim straight after gets nothing (they are leased)', (select count(*) = 0 from public.claim_webhook_deliveries(10)));
select public.t_check('a failure schedules a retry about a minute later',
  (select public.complete_webhook_delivery(d.id, false, 500, 'HTTP 500')::text is not null from public.webhook_deliveries d join public.webhook_endpoints e on e.id = d.endpoint_id where e.name = 'CRM B' limit 1));
reset role;
select public.t_check('...still waiting, 1 try, next attempt in the future', (select state = 'pending' and attempts = 1 and last_status = 500 and next_attempt_at > now() and next_attempt_at < now() + interval '2 minutes'
  from public.webhook_deliveries d join public.webhook_endpoints e on e.id = d.endpoint_id where e.name = 'CRM B'));
set local role service_role;
select public.t_check('success is recorded', (select public.complete_webhook_delivery(d.id, true, 200, null)::text is not null from public.webhook_deliveries d join public.webhook_endpoints e on e.id = d.endpoint_id where e.name = 'CRM A' and d.state = 'pending' order by d.id limit 1));
select public.t_check('after 10 failed tries a delivery is marked failed',
  (select count(*) = 9 from (select public.complete_webhook_delivery(d.id, false, 503, 'HTTP 503')
     from public.webhook_deliveries d join public.webhook_endpoints e on e.id = d.endpoint_id, generate_series(1, 9) g where e.name = 'CRM B') s));
reset role;
select public.t_check('...failed, 10 tries, error kept', (select state = 'failed' and attempts = 10 and last_error = 'HTTP 503'
  from public.webhook_deliveries d join public.webhook_endpoints e on e.id = d.endpoint_id where e.name = 'CRM B'));

-- owner retries a failed one, sends a test, pauses, deletes ----------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('owner sees the history with the lead reference',
  (select count(*) >= 3 and bool_or(o.lead_reference = 'MX-C0000001') from public.webhook_deliveries d join public.outbox_events o on o.id = d.event_id));
select public.t_check('owner retries a failed delivery', not public.t_fails($$select public.retry_webhook_delivery(d.id) from public.webhook_deliveries d where d.state = 'failed' limit 1$$));
reset role;
select public.t_check('...it is waiting again from zero tries', (select count(*) = 1 from public.webhook_deliveries where state = 'pending' and attempts = 0 and next_attempt_at <= now() + interval '1 second'));

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('owner sends a test event', not public.t_fails($$select public.send_test_webhook(e.id) from public.webhook_endpoints e where e.name = 'CRM A'$$));
select public.t_check('owner pauses CRM A', not public.t_fails($$select public.set_webhook_active(e.id, false) from public.webhook_endpoints e where e.name = 'CRM A'$$));
select public.t_check('a test cannot be sent to a paused endpoint', public.t_fails($$select public.send_test_webhook(e.id) from public.webhook_endpoints e where e.name = 'CRM A'$$));
select public.t_check('owner makes a new secret for CRM B (different, same length)',
  (select public.rotate_webhook_secret(e.id) like 'whsec_%' and length(decode(substr(public.rotate_webhook_secret(e.id), 7), 'base64')) = 32 from public.webhook_endpoints e where e.name = 'CRM B'));
reset role;
select public.t_check('the test event was queued for CRM A', (select count(*) = 1 from public.webhook_deliveries d join public.outbox_events o on o.id = d.event_id where o.event_type = 'test.ping'));
select public.t_check('CRM A is now paused', (select count(*) = 1 from public.webhook_endpoints where name = 'CRM A' and not is_active));

set local role service_role;
select public.t_check('a paused endpoint is skipped by the worker (its waiting deliveries stay waiting)',
  (select count(*) = 1 from public.claim_webhook_deliveries(10)));
select public.t_check('a new enquiry queues nothing for the paused endpoint', (select out_inserted from public.create_lead(jsonb_build_object(
  'client_reference', 'MX-C0000002', 'name', 'Crm Two', 'phone', '+971 50 222 3333', 'idempotency_key_hash', 'crm-2'))));
reset role;
select public.t_check('...only CRM B (still active) got it', (select count(*) = 1 from public.webhook_deliveries d join public.outbox_events o on o.id = d.event_id where o.lead_reference = 'MX-C0000002'));

-- the safety rule: a broken queue never stops an enquiry from being saved ----------------------------------
alter table public.outbox_events add constraint t_boom check (false) not valid;
set local role service_role;
select public.t_check('with the queue broken, create_lead still saves the enquiry', (select out_inserted from public.create_lead(jsonb_build_object(
  'client_reference', 'MX-C0000003', 'name', 'Crm Three', 'phone', '+971 50 333 4444', 'idempotency_key_hash', 'crm-3'))));
reset role;
select public.t_check('...the enquiry is there and just has no event', (select count(*) = 1 from public.leads where client_reference = 'MX-C0000003')
  and (select count(*) = 0 from public.outbox_events where lead_reference = 'MX-C0000003'));
alter table public.outbox_events drop constraint t_boom;

-- 410 Gone switches the endpoint off (Standard Webhooks) ------------------------------------------------------
set local role service_role;
select public.t_check('a 410 answer fails the delivery for good and switches the endpoint off',
  (select public.complete_webhook_delivery(d.id, false, 410, 'HTTP 410')::text is not null
     from public.webhook_deliveries d join public.webhook_endpoints e on e.id = d.endpoint_id where e.name = 'CRM B' and d.state = 'pending' limit 1));
reset role;
select public.t_check('...the delivery is failed with the 410 note, and CRM B is paused',
  (select count(*) = 1 from public.webhook_deliveries d join public.webhook_endpoints e on e.id = d.endpoint_id
     where e.name = 'CRM B' and d.last_status = 410 and d.state = 'failed' and not e.is_active));

-- deleting an endpoint removes its deliveries ----------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","aal":"aal2"}', true);
select public.t_check('owner deletes CRM B', not public.t_fails($$select public.delete_webhook_endpoint(e.id) from public.webhook_endpoints e where e.name = 'CRM B'$$));
reset role;
select public.t_check('...CRM B is gone', (select count(*) = 0 from public.webhook_endpoints where name = 'CRM B'));
select public.t_check('...and its deliveries go with it', (select count(*) = 0 from public.webhook_deliveries d where not exists (select 1 from public.webhook_endpoints e where e.id = d.endpoint_id)));

-- live updates: the admin hears about changes through Realtime, but the signing secret must never be sent ------
select public.t_check('live updates: leads, entries and deliveries are published (when Realtime exists)',
  not exists (select 1 from pg_publication where pubname = 'supabase_realtime')
  or (select count(*) = 3 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('leads', 'lead_captures', 'webhook_deliveries')));
select public.t_check('live updates: webhook_endpoints (it holds the signing secret) is never published',
  not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'webhook_endpoints'));

select count(*) as total, count(*) filter (where ok is true) as passed from public.t_results;
rollback;
