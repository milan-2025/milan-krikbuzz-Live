#!/usr/bin/env bash
# Puts the previous good version back, one copy at a time, with no downtime (architecture.md §11.5).
#   ./scripts/rollback.sh [--force]
# After a deploy that stopped halfway, it puts every copy back on the version from before it.
set -euo pipefail

cd "${KRIKBUZZ_DIR:-/opt/krikbuzz}"
deployed=$(cat DEPLOYED_TAG 2>/dev/null || true)
target=$(cat PREVIOUS_TAG 2>/dev/null || true)
others=$(grep '^  app-' docker-compose.override.yml 2>/dev/null | grep -vF ":$deployed\"" || true)
if [[ -n $deployed && -n $others ]]; then target=$deployed; fi
if [[ -z $target ]]; then
  echo "ERROR: there is no previous version to go back to" >&2
  exit 1
fi
exec "$(dirname "$(readlink -f "$0")")/deploy.sh" "$target" --rollback "$@"
