-- 026 Google Sheet copy: every enquiry (sent) and every unfinished entry is also written to one Google Sheet, two tabs.
--
-- How it works: the Worker's 2-minute timer asks sheet_sync_pending() for rows that changed since the last time, sends them
-- to a small Google Apps Script that belongs to the sheet, and only when the sheet accepted them calls sheet_sync_advance().
-- A failed push leaves the marker where it was, so the same rows are sent again on the next tick (the sheet updates a row by
-- its reference, so a repeat never makes a duplicate).
--
--  * Sent enquiries: one row per enquiry (leads). The staff's internal note is NOT sent.
--  * Unfinished entries: only entries that were never sent. When an entry is sent, its row leaves this tab and the enquiry
--    appears in the other one. An entry is pushed only after its visitor has been quiet for 2 minutes, so a person who is
--    still typing does not cause a write on every tick.
--  * Rows deleted here (retention, or by hand) are not removed from the sheet: the sheet is a copy.
--
-- Personal data: names, phone numbers, emails and IP addresses are copied to Google Sheets. Disclosed in the privacy policy
-- (see FINAL BUILD PLAN, F-218). Nothing is sent until the Worker has the sheet's address and secret.

create table public.sheet_sync_state (
  kind text primary key check (kind in ('leads', 'captures')),
  cursor_at timestamptz not null default 'epoch',
  cursor_id bigint not null default 0,
  last_run_at timestamptz,
  last_ok boolean,
  last_pushed integer not null default 0,
  total_pushed bigint not null default 0,
  last_error text check (char_length(last_error) <= 300)
);
insert into public.sheet_sync_state (kind) values ('leads'), ('captures');

alter table public.sheet_sync_state enable row level security;
revoke all on public.sheet_sync_state from anon, authenticated;
grant select on public.sheet_sync_state to authenticated;
create policy sheet_sync_state_owner_read on public.sheet_sync_state
  for select to authenticated using ((select private.is_owner()));

-- Rows that changed since the marker, oldest first. Called by the Worker with the service key.
-- out_row holds exactly what goes into the sheet (no internal notes). out_sent is true for an unfinished entry that has since been sent.
create function public.sheet_sync_pending(p_kind text, p_limit integer default 100)
returns table (out_id bigint, out_changed_at timestamptz, out_sent boolean, out_row jsonb)
language plpgsql security definer set search_path = public as $$
declare
  s public.sheet_sync_state;
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 200);
begin
  select * into s from public.sheet_sync_state where kind = p_kind;
  if not found then
    return;
  end if;

  if p_kind = 'leads' then
    return query
      select l.id, greatest(l.created_at, l.updated_at), false,
        jsonb_build_object(
          'reference', l.client_reference, 'received', l.created_at, 'name', l.name, 'phone', l.phone, 'email', l.email,
          'vehicle', l.vehicle, 'service', l.service_requested, 'message', l.message, 'contact_pref', l.contact_pref::text,
          'page', l.source_page, 'status', l.status::text, 'verified', l.verification::text,
          'source', case when coalesce(l.gclid, l.gbraid, l.wbraid) is not null then 'Google ad'
                         else coalesce(l.utm_campaign, l.utm_source, 'Direct') end,
          'ip', c.ip_address, 'country', c.country)
      from public.leads l
      left join lateral (select x.ip_address, x.country from public.lead_captures x where x.lead_id = l.id order by x.id limit 1) c on true
      where (greatest(l.created_at, l.updated_at), l.id) > (s.cursor_at, s.cursor_id)
        and greatest(l.created_at, l.updated_at) < now() - interval '10 seconds'
      order by greatest(l.created_at, l.updated_at), l.id
      limit v_limit;
  elsif p_kind = 'captures' then
    return query
      select c.id, c.last_seen_at, (c.status = 'submitted'),
        jsonb_build_object(
          'reference', c.client_reference, 'started', c.first_seen_at, 'last_typed', c.last_seen_at, 'name', c.name,
          'phone', c.phone, 'email', c.email, 'vehicle', c.vehicle, 'service', c.service_requested, 'message', c.message,
          'page', c.source_page,
          'source', case when coalesce(c.gclid, c.gbraid, c.wbraid) is not null then 'Google ad'
                         else coalesce(c.utm_campaign, c.utm_source, 'Direct') end,
          'updates', c.update_count, 'ip', c.ip_address, 'country', c.country)
      from public.lead_captures c
      where (c.last_seen_at, c.id) > (s.cursor_at, s.cursor_id)
        and c.last_seen_at < now() - interval '2 minutes'
      order by c.last_seen_at, c.id
      limit v_limit;
  end if;
end $$;

revoke execute on function public.sheet_sync_pending(text, integer) from public, anon, authenticated;
grant execute on function public.sheet_sync_pending(text, integer) to service_role;

-- The sheet accepted everything up to this row: move the marker (never backwards) and record the run.
create function public.sheet_sync_advance(p_kind text, p_at timestamptz, p_id bigint, p_pushed integer)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.sheet_sync_state set
    cursor_at = case when (p_at, p_id) > (cursor_at, cursor_id) then p_at else cursor_at end,
    cursor_id = case when (p_at, p_id) > (cursor_at, cursor_id) then p_id else cursor_id end,
    last_run_at = now(), last_ok = true, last_pushed = greatest(coalesce(p_pushed, 0), 0),
    total_pushed = total_pushed + greatest(coalesce(p_pushed, 0), 0), last_error = null
  where kind = p_kind;
end $$;

-- A push failed: keep the marker, record why (a short code, never a name or a number).
create function public.sheet_sync_failed(p_kind text, p_error text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.sheet_sync_state set last_run_at = now(), last_ok = false, last_error = left(coalesce(p_error, 'error'), 300)
  where kind = p_kind;
end $$;

revoke execute on function public.sheet_sync_advance(text, timestamptz, bigint, integer) from public, anon, authenticated;
revoke execute on function public.sheet_sync_failed(text, text) from public, anon, authenticated;
grant execute on function public.sheet_sync_advance(text, timestamptz, bigint, integer) to service_role;
grant execute on function public.sheet_sync_failed(text, text) to service_role;
