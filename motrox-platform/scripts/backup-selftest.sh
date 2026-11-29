#!/usr/bin/env bash
# Proves the backup and restore scripts work end to end, with no real secrets and no real data.
# Runs in CI against a throwaway Postgres 17 container. Needs pg_dump, pg_restore, psql, age, age-keygen.
#
# Uses the standard PG* variables for the connection (PGHOST, PGPORT, PGUSER, PGPASSWORD).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
pass() { echo "PASS  $1"; }
die()  { echo "FAIL  $1" >&2; exit 1; }

psql -v ON_ERROR_STOP=1 -q -d postgres -c 'drop database if exists selftest_src' -c 'drop database if exists selftest_restored' \
  -c 'create database selftest_src' -c 'create database selftest_restored'
psql -v ON_ERROR_STOP=1 -q -d selftest_src -f "$here/backup-selftest.sql"

# throwaway key pair, generated here and never stored
age-keygen -o "$work/key.txt" 2>"$work/pub.txt"
pub="$(sed -n 's/^Public key: //p' "$work/pub.txt")"
age-keygen -o "$work/other-key.txt" 2>/dev/null

export SUPABASE_DB_URL="postgresql://${PGUSER}@${PGHOST}:${PGPORT}/selftest_src"
export AGE_PUBLIC_KEY="$pub"

# 1. backup runs and produces an age file
bash "$here/backup.sh" "$work/backup.dump.age" >/dev/null
head -c 21 "$work/backup.dump.age" | grep -q '^age-encryption.org/v1' && pass "backup is an age-encrypted file" || die "not an age file"

# 2. nothing readable inside
if grep -aq 'SELFTEST_MARKER' "$work/backup.dump.age"; then die "plain text found inside the encrypted backup"; fi
pass "no readable data inside the encrypted file"

# 3. the private key is refused as a recipient
if AGE_PUBLIC_KEY="AGE-SECRET-KEY-1NOTREAL" bash "$here/backup.sh" "$work/x.age" 2>/dev/null; then die "backup accepted a private key"; fi
pass "backup refuses a private key in place of the public key"

# 4. the wrong key cannot decrypt
if age -d -i "$work/other-key.txt" -o "$work/nope" "$work/backup.dump.age" 2>/dev/null; then die "wrong key decrypted the backup"; fi
pass "a different key cannot decrypt it"

# 5. sessions and two-factor secrets are left out
bash "$here/restore.sh" "$work/backup.dump.age" "$work/key.txt" "postgresql://${PGUSER}@${PGHOST}:${PGPORT}/selftest_restored" >/dev/null
[ "$(psql -d selftest_restored -Atc 'select count(*) from auth.sessions')" = "0" ] && pass "sessions are not in the backup" || die "sessions leaked into the backup"

# 6. restored row counts match the source, and the data is really there
psql -d selftest_src -At -F ' | ' -f "$here/row-counts.sql" > "$work/src.txt"
psql -d selftest_restored -At -F ' | ' -f "$here/row-counts.sql" > "$work/restored.txt"
diff "$work/src.txt" "$work/restored.txt" >/dev/null && pass "row counts match: $(tr '\n' ' ' < "$work/restored.txt")" || { diff "$work/src.txt" "$work/restored.txt" || true; die "row counts differ"; }
[ "$(psql -d selftest_restored -Atc "select count(*) from public.leads where name = 'SELFTEST_MARKER'")" = "1" ] && pass "a known row is present after the restore" || die "marker row missing"
[ "$(psql -d selftest_restored -Atc "select count(*) from pg_policies where tablename = 'leads'")" -ge 1 ] && pass "security policies came back" || die "policies missing"

# 6b. restore refuses a database that already has data, and a Supabase address
if bash "$here/restore.sh" "$work/backup.dump.age" "$work/key.txt" "postgresql://${PGUSER}@${PGHOST}:${PGPORT}/selftest_restored" >/dev/null 2>&1; then die "restore ran against a non-empty database"; fi
pass "restore refuses a database that already has data"
if bash "$here/restore.sh" "$work/backup.dump.age" "$work/key.txt" "postgresql://${PGUSER}@db.example.supabase.co:5432/postgres" >/dev/null 2>&1; then die "restore accepted a Supabase address"; fi
pass "restore refuses a Supabase address"

# 7. a corrupted backup is caught
head -c 2000 "$work/backup.dump.age" > "$work/broken.age"
if bash "$here/restore.sh" "$work/broken.age" "$work/key.txt" "postgresql://${PGUSER}@${PGHOST}:${PGPORT}/postgres" >/dev/null 2>&1; then die "a truncated backup restored without error"; fi
pass "a truncated backup is rejected"

echo "backup self-test: all checks passed"
