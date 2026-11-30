-- 020 more exports: unfinished entries and an advertising audience list, as rows for a CSV file (owners only).
-- Same rules as export_leads (017): an owner with two-factor sign-in only, by Dubai date range, 1000 rows a page, at most
-- 50,000 rows, and every export is written to the activity log (who, the dates and how many; never the details).
--  * export_captures(): what people typed into the forms, including entries never sent. The visitor's IP address is NOT exported.
--  * export_audience(): one row per person (de-duplicated by email or phone) from the enquiries sent in the range, for an
--    advertising audience upload (Meta custom audience, Google Customer Match). The admin screen makes the owner confirm
--    that these people may be used for advertising before it downloads.

create function public.export_captures(p_from date, p_to date, p_offset integer default 0)
returns table (out_reference text, out_first_seen timestamptz, out_last_seen timestamptz, out_name text, out_phone text, out_email text,
               out_vehicle text, out_service text, out_message text, out_status text, out_source_page text, out_utm_source text,
               out_utm_medium text, out_utm_campaign text, out_updates integer)
language plpgsql security definer set search_path = public as $$
declare
  v_from timestamptz;
  v_to timestamptz;
  v_count integer;
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 then
    raise exception 'bad_range' using errcode = '22023';
  end if;
  if coalesce(p_offset, 0) < 0 or coalesce(p_offset, 0) >= 50000 then
    return;
  end if;
  v_from := (p_from::timestamp) at time zone 'Asia/Dubai';
  v_to := ((p_to + 1)::timestamp) at time zone 'Asia/Dubai';
  if coalesce(p_offset, 0) = 0 then
    select least(count(*), 50000)::integer into v_count from public.lead_captures c where c.first_seen_at >= v_from and c.first_seen_at < v_to;
    insert into public.audit_logs (actor, action, table_name, row_id, changed_columns)
    values ((select auth.uid()), 'EXPORT', 'lead_captures', v_count::text, array[p_from::text, p_to::text]);
  end if;
  return query
    select c.client_reference, c.first_seen_at, c.last_seen_at, c.name, c.phone, c.email, c.vehicle, c.service_requested, c.message,
           c.status, c.source_page, c.utm_source, c.utm_medium, c.utm_campaign, c.update_count
    from public.lead_captures c
    where c.first_seen_at >= v_from and c.first_seen_at < v_to
    order by c.first_seen_at, c.id
    limit 1000 offset coalesce(p_offset, 0);
end $$;

create function public.export_audience(p_from date, p_to date, p_offset integer default 0)
returns table (out_email text, out_phone text, out_name text, out_last_enquiry timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  v_from timestamptz;
  v_to timestamptz;
  v_count integer;
begin
  if not (select private.is_owner()) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 then
    raise exception 'bad_range' using errcode = '22023';
  end if;
  if coalesce(p_offset, 0) < 0 or coalesce(p_offset, 0) >= 50000 then
    return;
  end if;
  v_from := (p_from::timestamp) at time zone 'Asia/Dubai';
  v_to := ((p_to + 1)::timestamp) at time zone 'Asia/Dubai';
  if coalesce(p_offset, 0) = 0 then
    select least(count(distinct (coalesce(lower(l.email), '') || '|' || l.phone_digits)), 50000)::integer into v_count
    from public.leads l where l.created_at >= v_from and l.created_at < v_to;
    insert into public.audit_logs (actor, action, table_name, row_id, changed_columns)
    values ((select auth.uid()), 'EXPORT', 'audience', v_count::text, array[p_from::text, p_to::text]);
  end if;
  return query
    select d.email, d.phone, d.name, d.created_at
    from (
      select distinct on (coalesce(lower(l.email), ''), l.phone_digits)
             lower(l.email) as email, l.phone, l.name, l.created_at, l.id
      from public.leads l
      where l.created_at >= v_from and l.created_at < v_to
      order by coalesce(lower(l.email), ''), l.phone_digits, l.created_at desc, l.id desc
    ) d
    order by d.created_at, d.id
    limit 1000 offset coalesce(p_offset, 0);
end $$;

revoke execute on function public.export_captures(date, date, integer), public.export_audience(date, date, integer) from public, anon, authenticated;
grant execute on function public.export_captures(date, date, integer), public.export_audience(date, date, integer) to authenticated;
