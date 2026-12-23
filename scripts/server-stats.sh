#!/usr/bin/env bash
# How every app copy on this server is doing, one line each, every 10 seconds (Ctrl+C stops it).
#   ./scripts/server-stats.sh [seconds]
# During a load test: lag p99 must stay under 100 ms and heap under 80 % (architecture.md §12).
set -euo pipefail

cd "${KRIKBUZZ_DIR:-/opt/krikbuzz}"
every=${1:-10}
mapfile -t copies < <(docker compose ps --services --status running | grep '^app-' | sort)
((${#copies[@]})) || { echo "no app copy is running in $PWD" >&2; exit 1; }

printf '%-8s %-7s %8s %8s %13s %13s %8s %6s\n' time copy fans dropped 'ball p95 ms' 'lag p99 ms' 'heap %' 'MB'
while true; do
  for copy in "${copies[@]}"; do
    docker compose exec -T "$copy" node -e '
      fetch(`http://127.0.0.1:${process.env.PORT}/internal/metrics`, { signal: AbortSignal.timeout(5000) })
        .then((r) => r.json())
        .then((m) => console.log([
          m.at.slice(11, 19).padEnd(8), process.argv[1].padEnd(7), String(m.sockets.connected).padStart(8),
          String(m.sockets.slowDropped).padStart(8), String(m.broadcastMs.ballDelivery?.p95 ?? "-").padStart(13),
          String(m.eventLoopLagMs.p99).padStart(13), String(m.memory.heapUsedPercent).padStart(8),
          String(m.memory.rssMb).padStart(6)].join(" ")))
        .catch(() => process.exit(1))' "$copy" || echo "$copy: no answer"
  done
  sleep "$every"
done
