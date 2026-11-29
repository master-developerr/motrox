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

pg_restore --no-owner --no-privileges --exit-on-error -d "$target" "$work/backup.dump"
echo "restore finished"
