#!/usr/bin/env bash
# Upload one encrypted backup to private S3-compatible storage (Cloudflare R2 today), check it arrived
# intact, and only then delete the previous backup(s). So there is exactly one backup afterwards, and a
# failed or damaged upload never costs you the one you already had.
#
#   backup-upload.sh BACKUP.dump.age
#
# Needs the AWS command line (preinstalled on GitHub's ubuntu runners) and these environment variables:
#   BACKUP_S3_ENDPOINT           for R2: https://<account id>.r2.cloudflarestorage.com
#   BACKUP_S3_BUCKET             the private bucket (motrox-backups)
#   BACKUP_S3_ACCESS_KEY_ID      } an S3 key limited to that one bucket, Object Read and Write
#   BACKUP_S3_SECRET_ACCESS_KEY  }
#   BACKUP_S3_PREFIX             optional folder inside the bucket, default "weekly/"
#
# Moving to another provider (any S3-compatible one): change these four values. Nothing else.
# Only objects named like motrox-*.dump.age inside the prefix are ever deleted; anything else is left alone.
set -euo pipefail

file="${1:?usage: backup-upload.sh BACKUP.dump.age}"
: "${BACKUP_S3_ENDPOINT:?BACKUP_S3_ENDPOINT is not set}"
: "${BACKUP_S3_BUCKET:?BACKUP_S3_BUCKET is not set}"
: "${BACKUP_S3_ACCESS_KEY_ID:?BACKUP_S3_ACCESS_KEY_ID is not set}"
: "${BACKUP_S3_SECRET_ACCESS_KEY:?BACKUP_S3_SECRET_ACCESS_KEY is not set}"
prefix="${BACKUP_S3_PREFIX-weekly/}"

name="$(basename "$file")"
case "$name" in
  motrox-*.dump.age) ;;
  *) echo "Refusing: '$name' does not look like a backup (motrox-*.dump.age)." >&2; exit 2 ;;
esac
[ -f "$file" ] || { echo "Backup file not found: $file" >&2; exit 2; }
local_size=$(wc -c < "$file" | tr -d ' ')
[ "$local_size" -gt 1024 ] || { echo "Refusing: the backup is only $local_size bytes." >&2; exit 2; }
head -c 21 "$file" | grep -q '^age-encryption.org/v1' || { echo "Refusing: this is not an age-encrypted file." >&2; exit 2; }

export AWS_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION=auto
export AWS_PAGER=""
# the newer AWS CLI adds checksum headers that R2 does not accept; only send them when required
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required
export AWS_RESPONSE_CHECKSUM_VALIDATION=when_required

s3() { aws --endpoint-url "$BACKUP_S3_ENDPOINT" "$@"; }

key="${prefix}${name}"

# 1. upload
s3 s3api put-object --bucket "$BACKUP_S3_BUCKET" --key "$key" --body "$file" > /dev/null

# 2. prove it arrived complete: the stored size must equal the local size
remote_size=$(s3 s3api head-object --bucket "$BACKUP_S3_BUCKET" --key "$key" --query ContentLength --output text)
if [ "$remote_size" != "$local_size" ]; then
  echo "Upload check failed: stored $remote_size bytes, expected $local_size. Previous backup kept." >&2
  exit 1
fi
echo "uploaded and checked: $key ($local_size bytes)"

# 3. only now remove the older backups
listing=$(s3 s3api list-objects-v2 --bucket "$BACKUP_S3_BUCKET" --prefix "$prefix" --query 'Contents[].Key' --output text)
removed=0
if [ -n "$listing" ] && [ "$listing" != "None" ]; then
  for old in $(printf '%s' "$listing" | tr '\t' '\n'); do
    [ "$old" = "$key" ] && continue
    case "${old#"$prefix"}" in
      */*) continue ;;                       # never reach into sub-folders
      motrox-*.dump.age) ;;
      *) continue ;;
    esac
    s3 s3api delete-object --bucket "$BACKUP_S3_BUCKET" --key "$old" > /dev/null
    echo "deleted previous backup: $old"
    removed=$((removed + 1))
  done
fi
echo "done: 1 backup kept ($name), $removed previous deleted"
