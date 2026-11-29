import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Proves scripts/backup-upload.sh against a pretend S3 bucket (a folder on disk behind a fake `aws`),
// so no real credentials or network are needed. The fake understands exactly the four calls the script makes.

const script = join(dirname(fileURLToPath(import.meta.url)), 'backup-upload.sh').replace(/\\/g, '/');
const posix = (p) => p.replace(/\\/g, '/');

const FAKE_AWS = `#!/usr/bin/env bash
# fake aws: s3api put-object | head-object | list-objects-v2 | delete-object against $FAKE_BUCKET_DIR
set -e
op=""; bucket=""; key=""; body=""; prefix=""
args=("$@")
for ((i=0; i<\${#args[@]}; i++)); do
  case "\${args[i]}" in
    put-object|head-object|list-objects-v2|delete-object) op="\${args[i]}" ;;
    --bucket) bucket="\${args[i+1]}" ;;
    --key) key="\${args[i+1]}" ;;
    --body) body="\${args[i+1]}" ;;
    --prefix) prefix="\${args[i+1]}" ;;
  esac
done
echo "$op $key" >> "$FAKE_BUCKET_DIR/../calls.log"
store="$FAKE_BUCKET_DIR/$bucket"
mkdir -p "$store"
flat() { printf '%s' "$1" | sed 's#/#__#g'; }
case "$op" in
  put-object)
    [ -z "$FAKE_FAIL_PUT" ] || { echo "simulated upload failure" >&2; exit 1; }
    cp "$body" "$store/$(flat "$key")"
    [ -z "$FAKE_TRUNCATE_PUT" ] || head -c 100 "$body" > "$store/$(flat "$key")"
    ;;
  head-object)
    wc -c < "$store/$(flat "$key")" | tr -d ' '
    ;;
  list-objects-v2)
    out=""
    for f in "$store"/*; do
      [ -e "$f" ] || continue
      k="$(basename "$f" | sed 's#__#/#g')"
      case "$k" in "$prefix"*) out="$out$k"$'\\t' ;; esac
    done
    if [ -z "$out" ]; then echo None; else printf '%s\\n' "\${out%$'\\t'}"; fi
    ;;
  delete-object)
    rm -f "$store/$(flat "$key")"
    ;;
esac
`;

let dir;
let bucketDir;
let binDir;
const goodFile = (name, extra = 3000) => {
  const p = join(dir, name);
  writeFileSync(p, 'age-encryption.org/v1\n' + 'x'.repeat(extra));
  return posix(p);
};
const bucketFiles = () => (existsSync(join(bucketDir, 'b')) ? readdirSync(join(bucketDir, 'b')).sort() : []);
const put = (name, content = 'old') => {
  mkdirSync(join(bucketDir, 'b'), { recursive: true });
  writeFileSync(join(bucketDir, 'b', name), content);
};
const run = (file, env = {}) =>
  spawnSync('bash', [script, file], {
    encoding: 'utf8',
    env: {
      PATH: `${posix(binDir)}:${process.env.PATH}`,
      HOME: process.env.HOME ?? '',
      FAKE_BUCKET_DIR: posix(bucketDir),
      BACKUP_S3_ENDPOINT: 'https://example.invalid',
      BACKUP_S3_BUCKET: 'b',
      BACKUP_S3_ACCESS_KEY_ID: 'AKIATEST',
      BACKUP_S3_SECRET_ACCESS_KEY: 'test-secret',
      ...env,
    },
  });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bkup-'));
  bucketDir = join(dir, 'bucket');
  binDir = join(dir, 'bin');
  mkdirSync(bucketDir);
  mkdirSync(binDir);
  const aws = join(binDir, 'aws');
  writeFileSync(aws, FAKE_AWS, { mode: 0o755 });
  chmodSync(aws, 0o755);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('backup-upload.sh', () => {
  it('uploads the first backup when the bucket is empty', () => {
    const r = run(goodFile('motrox-20261129T0240Z.dump.age'));
    expect(r.status, r.stderr).toBe(0);
    expect(bucketFiles()).toEqual(['weekly__motrox-20261129T0240Z.dump.age']);
    expect(r.stdout).toContain('0 previous deleted');
  });

  it('keeps exactly one backup: the new one replaces the previous one', () => {
    put('weekly__motrox-20261122T0240Z.dump.age');
    const r = run(goodFile('motrox-20261129T0240Z.dump.age'));
    expect(r.status, r.stderr).toBe(0);
    expect(bucketFiles()).toEqual(['weekly__motrox-20261129T0240Z.dump.age']);
    expect(r.stdout).toContain('deleted previous backup: weekly/motrox-20261122T0240Z.dump.age');
  });

  it('cleans up several leftovers from earlier runs', () => {
    put('weekly__motrox-20261108T0240Z.dump.age');
    put('weekly__motrox-20261115T0240Z.dump.age');
    put('weekly__motrox-20261122T0240Z.dump.age');
    const r = run(goodFile('motrox-20261129T0240Z.dump.age'));
    expect(r.status, r.stderr).toBe(0);
    expect(bucketFiles()).toEqual(['weekly__motrox-20261129T0240Z.dump.age']);
  });

  it('never deletes anything that is not a backup in the weekly folder', () => {
    put('weekly__motrox-20261122T0240Z.dump.age');
    put('weekly__notes.txt');
    put('weekly__sub__motrox-20250101T0000Z.dump.age'); // a sub-folder
    put('other__motrox-20260101T0000Z.dump.age'); // a different folder
    const r = run(goodFile('motrox-20261129T0240Z.dump.age'));
    expect(r.status, r.stderr).toBe(0);
    expect(bucketFiles()).toEqual([
      'other__motrox-20260101T0000Z.dump.age',
      'weekly__motrox-20261129T0240Z.dump.age',
      'weekly__notes.txt',
      'weekly__sub__motrox-20250101T0000Z.dump.age',
    ]);
  });

  it('keeps the previous backup when the upload fails', () => {
    put('weekly__motrox-20261122T0240Z.dump.age');
    const r = run(goodFile('motrox-20261129T0240Z.dump.age'), { FAKE_FAIL_PUT: '1' });
    expect(r.status).not.toBe(0);
    expect(bucketFiles()).toEqual(['weekly__motrox-20261122T0240Z.dump.age']);
  });

  it('keeps the previous backup when the stored file is the wrong size', () => {
    put('weekly__motrox-20261122T0240Z.dump.age');
    const r = run(goodFile('motrox-20261129T0240Z.dump.age'), { FAKE_TRUNCATE_PUT: '1' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Previous backup kept');
    expect(bucketFiles()).toContain('weekly__motrox-20261122T0240Z.dump.age');
    expect(readFileSync(join(dir, 'calls.log'), 'utf8')).not.toContain('delete-object');
  });

  it('can be re-run for the same backup without deleting it', () => {
    const f = goodFile('motrox-20261129T0240Z.dump.age');
    expect(run(f).status).toBe(0);
    const again = run(f);
    expect(again.status, again.stderr).toBe(0);
    expect(bucketFiles()).toEqual(['weekly__motrox-20261129T0240Z.dump.age']);
  });

  it('honours a different folder name', () => {
    put('weekly__motrox-20261122T0240Z.dump.age');
    const r = run(goodFile('motrox-20261129T0240Z.dump.age'), { BACKUP_S3_PREFIX: 'db/' });
    expect(r.status, r.stderr).toBe(0);
    expect(bucketFiles()).toEqual(['db__motrox-20261129T0240Z.dump.age', 'weekly__motrox-20261122T0240Z.dump.age']);
  });

  it('refuses a file that is not an encrypted backup', () => {
    const bad = join(dir, 'motrox-20261129T0240Z.dump.age');
    writeFileSync(bad, 'plain text, definitely not encrypted '.repeat(100));
    const r = run(posix(bad));
    expect(r.status).toBe(2);
    expect(bucketFiles()).toEqual([]);
  });

  it('refuses a tiny file and a wrongly named file', () => {
    const tiny = join(dir, 'motrox-1.dump.age');
    writeFileSync(tiny, 'age-encryption.org/v1\nx');
    expect(run(posix(tiny)).status).toBe(2);
    const odd = join(dir, 'database.sql');
    writeFileSync(odd, 'age-encryption.org/v1\n' + 'x'.repeat(3000));
    expect(run(posix(odd)).status).toBe(2);
    expect(bucketFiles()).toEqual([]);
  });

  it('stops when a setting is missing', () => {
    const r = run(goodFile('motrox-20261129T0240Z.dump.age'), { BACKUP_S3_BUCKET: '' });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('BACKUP_S3_BUCKET');
    expect(bucketFiles()).toEqual([]);
  });
});
