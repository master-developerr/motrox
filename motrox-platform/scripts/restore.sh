#!/usr/bin/env bash
# Restore an encrypted backup into an EMPTY scratch database. Never run this against the live project.
#
#   restore.sh BACKUP.dump.age IDENTITY_FILE TARGET_DB_URL
#
#   IDENTITY_FILE   the age private key file, kept offline by the owner
#   TARGET_DB_URL   an empty Postgres 17 database (for the drill: a throwaway database, not Supabase production)
#
# Afterwards compare scripts/row-counts.sql output between the source and the restored database.
set -euo pipefail

backup="${1:?usage: restore.sh BACKUP.dump.age IDENTITY_FILE TARGET_DB_URL}"
identity="${2:?identity file missing}"
target="${3:?target database URL missing}"

# Safety: this script replaces the target's public schema, so it must never be pointed at real data.
case "$target" in
  *supabase.co*|*supabase.com*)
    if [ "${I_AM_USING_A_SCRATCH_PROJECT:-}" != "yes" ]; then
      echo "Refusing: the target looks like a Supabase project. Use a throwaway database, or set I_AM_USING_A_SCRATCH_PROJECT=yes for a scratch Supabase project that holds no real data." >&2
      exit 3
    fi ;;
esac
existing="$(psql "$target" -Atc "select count(*) from pg_tables where schemaname in ('private') or (schemaname = 'public' and tablename <> 'spatial_ref_sys')")"
if [ "$existing" != "0" ]; then
  echo "Refusing: the target database already has $existing table(s). Restore only into an empty scratch database." >&2
  exit 3
fi

umask 077
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

age -d -i "$identity" -o "$work/backup.dump" "$backup"

# the dump's security rules name Supabase's roles; a plain scratch database does not have them yet
psql "$target" -v ON_ERROR_STOP=1 -q <<'SQL'
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
SQL

# --clean --if-exists: a brand-new database already has an empty "public" schema, which the dump recreates
pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error -d "$target" "$work/backup.dump"
echo "restore finished"
