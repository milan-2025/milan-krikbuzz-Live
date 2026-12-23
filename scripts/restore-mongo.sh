#!/usr/bin/env bash
# Restores a backup made by backup-mongo.sh (steps: deploy/db/README.md).
#   restore-mongo.sh latest|<daily/krikbuzz-….age> <mongodb-uri> [--drop]
# Needs BACKUP_REMOTE with its RCLONE_CONFIG_* settings, and AGE_IDENTITY_FILE: the file with the
# private key. --drop replaces collections that already exist there; without it they are left alone.
set -euo pipefail

usage='usage: restore-mongo.sh latest|<daily/name.age> <mongodb-uri> [--drop]'
backup=${1:?$usage}
uri=${2:?$usage}
drop=()
case "${3:-}" in
  '') ;;
  --drop) drop=(--drop) ;;
  *) echo "$usage" >&2; exit 1 ;;
esac
: "${BACKUP_REMOTE:?set BACKUP_REMOTE}" "${AGE_IDENTITY_FILE:?set AGE_IDENTITY_FILE}"

if [[ $backup == latest ]]; then
  backup=daily/$(rclone lsf --files-only --include 'krikbuzz-*.age' "$BACKUP_REMOTE/daily/" | sort | tail -n 1)
  [[ $backup != daily/ ]] || { echo "there is no backup in $BACKUP_REMOTE/daily" >&2; exit 1; }
fi
echo "restoring $backup"
rclone cat "$BACKUP_REMOTE/$backup" | age -d -i "$AGE_IDENTITY_FILE" |
  mongorestore --config <(printf 'uri: "%s"\n' "$uri") --archive --gzip --oplogReplay --stopOnError "${drop[@]}"
echo "restored $backup"
