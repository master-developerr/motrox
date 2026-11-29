-- A tiny stand-in for the real database, used only by backup-selftest.sh.
-- Same shape as the real thing: an auth schema, public tables with row security, a private schema.
create schema auth;
create table auth.users (id uuid primary key, email text);
create table auth.identities (id uuid primary key, user_id uuid references auth.users (id));
create table auth.sessions (id uuid primary key, user_id uuid references auth.users (id));
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;

create schema private;
create function private.is_staff() returns boolean language sql stable as $$ select false $$;

create table public.staff (user_id uuid primary key references auth.users (id), full_name text not null, role text not null);
create table public.leads (id bigint generated always as identity primary key, name text not null, phone text not null, created_at timestamptz not null default now());
alter table public.leads enable row level security;
create policy leads_staff_read on public.leads for select to authenticated using ((select private.is_staff()));

insert into auth.users values ('00000000-0000-0000-0000-000000000001', 'owner@selftest.invalid'), ('00000000-0000-0000-0000-000000000002', 'staff@selftest.invalid');
insert into auth.identities values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001');
insert into auth.sessions values ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001');
insert into public.staff values ('00000000-0000-0000-0000-000000000001', 'Owner', 'owner'), ('00000000-0000-0000-0000-000000000002', 'Staff', 'staff');
insert into public.leads (name, phone) select 'Lead ' || g, '+9715000' || lpad(g::text, 5, '0') from generate_series(1, 200) g;
insert into public.leads (name, phone) values ('SELFTEST_MARKER', '+971500000000');
