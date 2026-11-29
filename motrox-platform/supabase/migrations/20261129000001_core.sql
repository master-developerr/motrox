-- 001 core: staff, access helpers, audit log
-- RLS is enabled and policies are added in 003. Deny by default.

create table public.staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 1 and 120),
  role text not null default 'staff' check (role in ('owner', 'staff')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Helpers used by RLS policies. security definer so they can read staff without
-- recursing into staff's own policies. Wrapped auth.uid() call lets Postgres cache it.
create function public.is_staff() returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff s
    where s.user_id = (select auth.uid()) and s.is_active
  )
$$;

create function public.is_owner() returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff s
    where s.user_id = (select auth.uid()) and s.is_active and s.role = 'owner'
  )
$$;

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor uuid,
  action text not null,
  table_name text not null,
  row_id text,
  changed_columns text[],
  created_at timestamptz not null default now()
);
create index audit_logs_created_idx on public.audit_logs (created_at desc);
