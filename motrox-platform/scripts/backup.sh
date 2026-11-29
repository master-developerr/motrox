#!/usr/bin/env bash
# Encrypted database backup.
#
#   backup.sh OUTPUT_FILE
#
# Needs: pg_dump 17 and age on the PATH, and two environment variables:
#   SUPABASE_DB_URL   session-pooler connection string (never the "direct" one: it does not work from GitHub)
#   AGE_PUBLIC_KEY    the PUBLIC key (starts with age1). The matching private key stays offline with the owner.
#
# The dump streams straight into age, so readable data is never written to disk.
# Included: schemas public and private, and auth (users and identities only: no sessions, tokens or
# two-factor secrets, so people sign in again and re-enrol their authenticator after a restore).
set -euo pipefail

out="${1:?usage: backup.sh OUTPUT_FILE}"
: "${SUPABASE_DB_URL:?SUPABASE_DB_URL is not set}"
: "${AGE_PUBLIC_KEY:?AGE_PUBLIC_KEY is not set}"
case "$SUPABASE_DB_URL" in
  postgresql://*|postgres://*) ;;
  *) echo "SUPABASE_DB_URL must start with postgresql:// (copy the whole 'Session pooler' connection string from Supabase, Connect, and replace [YOUR-PASSWORD] with the database password)." >&2; exit 2 ;;
esac
case "$AGE_PUBLIC_KEY" in
  age1*) ;;
  *) echo "AGE_PUBLIC_KEY must be the public key (age1...). Never put the private key here." >&2; exit 2 ;;
esac

umask 077
tmp="${out}.partial"
trap 'rm -f "$tmp"' EXIT

pg_dump "$SUPABASE_DB_URL" \
  --format=custom --no-owner --no-privileges \
  --schema=public --schema=private --schema=auth \
  --exclude-table-data='auth.refresh_tokens' \
  --exclude-table-data='auth.sessions' \
  --exclude-table-data='auth.mfa_*' \
  --exclude-table-data='auth.one_time_tokens' \
  --exclude-table-data='auth.flow_state' \
  --exclude-table-data='auth.audit_log_entries' \
  --exclude-table-data='auth.saml_*' \
  --exclude-table-data='auth.sso_*' \
  --exclude-table-data='auth.webauthn_*' \
  --exclude-table-data='auth.oauth_*' \
  | age -r "$AGE_PUBLIC_KEY" -o "$tmp"

# a real backup is never tiny, and an age file always starts with this line
size=$(wc -c < "$tmp")
[ "$size" -gt 1024 ] || { echo "backup is only $size bytes: something went wrong" >&2; exit 1; }
head -c 21 "$tmp" | grep -q '^age-encryption.org/v1' || { echo "output is not an age file" >&2; exit 1; }

mv "$tmp" "$out"
echo "backup written: $(basename "$out") ($size bytes, encrypted)"
