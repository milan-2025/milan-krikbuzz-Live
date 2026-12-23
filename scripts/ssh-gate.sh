#!/usr/bin/env bash
# The only thing GitHub Actions' SSH key may run on an app server (architecture.md §11.5).
# In the deploy user's ~/.ssh/authorized_keys, all on one line:
#   restrict,command="/opt/krikbuzz/scripts/ssh-gate.sh" ssh-ed25519 AAAA... github-actions
# Accepts "deploy <tag> [--force]" and "rollback [--force]".
set -euo pipefail

DIR=${KRIKBUZZ_DIR:-/opt/krikbuzz}
read -ra words <<<"${SSH_ORIGINAL_COMMAND:-}"
case "${words[0]:-}" in
  deploy | rollback) script=$(dirname "$(readlink -f "$0")")/${words[0]}.sh ;;
  *)
    echo "only 'deploy <tag>' and 'rollback' are allowed" >&2
    exit 2
    ;;
esac
args=("${words[@]:1}")
for arg in "${args[@]}"; do
  if [[ ! $arg =~ ^(--force|[A-Za-z0-9_][A-Za-z0-9._-]*)$ ]]; then
    echo "not allowed: $arg" >&2
    exit 2
  fi
done

# The deploy runs on its own, so a lost connection can't stop it halfway.
mkdir -p "$DIR/logs"
log=$DIR/logs/$(date -u +%Y%m%dT%H%M%SZ)-${words[0]}.log
: >"$log"
setsid "$script" "${args[@]}" >"$log" 2>&1 </dev/null &
pid=$!
tail -n +1 -f --pid="$pid" "$log" || true
find "$DIR/logs" -name '*.log' -mtime +90 -delete
wait "$pid"
