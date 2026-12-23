#!/usr/bin/env bash
# Nightly MongoDB backup (architecture.md §11.3): dump → encrypt → upload off the server.
#   backup-mongo.sh           make a backup, then keep the newest 14 daily and 8 weekly ones
#   backup-mongo.sh --check   fail if the newest backup is older than 26 hours
# Runs on server-2 from the timers in deploy/db, with the settings from /etc/krikbuzz/backup.env.
set -euo pipefail

: "${BACKUP_REMOTE:?set BACKUP_REMOTE}"
KEEP_DAILY=14
KEEP_WEEKLY=8
MAX_AGE_HOURS=26

list() { rclone lsf --files-only --include 'krikbuzz-*.age' "$BACKUP_REMOTE/$1/" | sort; }

# How many hours ago the newest backup in a folder was made, from its name. None at all: 999999.
newest_age_hours() {
  local newest
  newest=$(list "$1" | tail -n 1)
  if [[ ! $newest =~ ^krikbuzz-([0-9]{8})T([0-9]{2})([0-9]{2})([0-9]{2})Z ]]; then
    echo 999999
    return
  fi
  newest="${BASH_REMATCH[1]} ${BASH_REMATCH[2]}:${BASH_REMATCH[3]}:${BASH_REMATCH[4]}"
  echo $((($(date +%s) - $(date -u -d "$newest" +%s)) / 3600))
}

# Counts copies instead of days, so if backups ever stop, the old ones are not deleted too.
prune() {
  local name
  list "$1" | head -n "-$2" | while read -r name; do
    rclone deletefile "$BACKUP_REMOTE/$1/$name"
    echo "removed $1/$name"
  done
}

if [[ ${1:-} == --check ]]; then
  age=$(newest_age_hours daily)
  ((age <= MAX_AGE_HOURS)) || { echo "the newest backup is $age hours old" >&2; exit 1; }
  echo "ok: the newest backup is $age hours old"
  exit 0
fi

: "${BACKUP_MONGODB_URI:?set BACKUP_MONGODB_URI}" "${AGE_RECIPIENT:?set AGE_RECIPIENT}"
work=$(mktemp -d "${CACHE_DIRECTORY:-/var/tmp}/dump.XXXXXX")
trap 'rm -rf "$work"' EXIT
name=krikbuzz-$(date -u +%Y%m%dT%H%M%SZ).archive.gz.age

# --oplog: everything as it was at one moment, although the app keeps writing. The address holds a
# password, so it goes through a file instead of the command line.
mongodump --config <(printf 'uri: "%s"\n' "$BACKUP_MONGODB_URI") --oplog --gzip --archive |
  age -r "$AGE_RECIPIENT" -o "$work/$name"
# Uploaded only when complete; rclone compares the copy with the original.
rclone copyto "$work/$name" "$BACKUP_REMOTE/daily/$name"
echo "uploaded daily/$name ($(du -h "$work/$name" | cut -f1))"

if (($(newest_age_hours weekly) >= 6 * 24 + 12)); then
  rclone copyto "$work/$name" "$BACKUP_REMOTE/weekly/$name"
  echo "uploaded weekly/$name"
fi
prune daily "$KEEP_DAILY"
prune weekly "$KEEP_WEEKLY"
