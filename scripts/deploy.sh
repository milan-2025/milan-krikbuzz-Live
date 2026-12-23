#!/usr/bin/env bash
# Rolling deploy with no downtime (architecture.md §11.5): one app copy at a time.
#   ./scripts/deploy.sh <image-tag> [--force]
# Runs on an app server, in the folder that holds docker-compose.yml and .env (/opt/krikbuzz).
# Safe to run by hand. --force deploys even though a real match is live.
# Running it again with the current tag applies changes made in .env.
set -euo pipefail

DIR=${KRIKBUZZ_DIR:-/opt/krikbuzz}
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-60}
SETTLE_SECONDS=${SETTLE_SECONDS:-10}
KEEP_IMAGES=5
OVERRIDE=docker-compose.override.yml

say() { echo "[$(date +%H:%M:%S)] $*"; }
die() {
  say "ERROR: $*" >&2
  exit 1
}

tag='' force='' rollback=''
for arg in "$@"; do
  case $arg in
    --force) force=1 ;;
    --rollback) rollback=1 ;; # used by rollback.sh: the version being left is not a good one
    -*) die "unknown option $arg" ;;
    *) [[ -z $tag ]] || die "give one image tag" && tag=$arg ;;
  esac
done
[[ $tag =~ ^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$ ]] || die "usage: deploy.sh <image-tag> [--force]"

cd "$DIR"
exec 9>.deploy.lock
flock -n 9 || die "another deploy is in progress"

services=$(docker compose config --services | sort)
mapfile -t copies < <(grep '^app-' <<<"$services")
((${#copies[@]})) || die "no app copies found in $DIR/docker-compose.yml"
image=$(docker compose config --images "${copies[0]}")
image=${image%:*}
deployed=$(cat DEPLOYED_TAG 2>/dev/null || true)

# Which image a service runs, one line per service, kept across deploys.
set_tag() {
  {
    echo "# Written by scripts/deploy.sh: the version each copy runs. Don't edit."
    echo "services:"
    grep '^  [a-z]' "$OVERRIDE" 2>/dev/null | grep -v "^  $1:" || true
    [[ -z $2 ]] || echo "  $1: { image: \"$image:$2\", environment: { IMAGE_TAG: \"$2\" } }"
  } >"$OVERRIDE.new"
  mv "$OVERRIDE.new" "$OVERRIDE"
}

health() {
  docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -aq "$1")" 2>/dev/null || true
}

# Starts one copy on a tag. Succeeds when it is healthy and still is after its fans have settled.
start_copy() {
  local copy=$1 deadline
  set_tag "$copy" "$2"
  docker compose up -d --no-deps --quiet-pull "$copy" || return 1
  deadline=$((SECONDS + HEALTH_TIMEOUT))
  until [[ $(health "$copy") == healthy ]]; do
    ((SECONDS < deadline)) || return 1
    sleep 1
  done
  sleep "$SETTLE_SECONDS"
  [[ $(health "$copy") == healthy ]]
}

# Deploy freeze: wait for the end of a real match. The demo match never counts.
check_freeze() {
  local copy answer running=''
  for copy in "${copies[@]}"; do
    [[ -n $(docker compose ps -q "$copy") ]] || continue
    running=1
    answer=$(docker compose exec -T "$copy" node -e '
      fetch(`http://127.0.0.1:${process.env.PORT}/internal/deploy-check`, { signal: AbortSignal.timeout(5000) })
        .then((r) => r.json())
        .then((b) => console.log(b.liveMatches.length ? `live ${b.liveMatches.join(" ")}` : "free"))
        .catch(() => process.exit(1))' 2>/dev/null) || continue
    [[ $answer == free ]] && return
    die "a real match is live (${answer#live }). Deploy after it, or add --force"
  done
  [[ -z $running ]] || die "no copy could say whether a real match is live. Add --force to deploy anyway"
}
if [[ -z $force ]]; then check_freeze; fi

say "deploying $tag to ${copies[*]} (now: ${deployed:-nothing})"
docker pull -q "$image:$tag" || die "could not download $image:$tag. Nothing was changed"

if grep -qx static <<<"$(docker compose --profile tools config --services)"; then
  set_tag static "$tag"
  docker compose run --rm --no-deps -T static || die "could not publish the scripts and styles. No copy was changed"
fi

for copy in "${copies[@]}"; do
  say "$copy: updating"
  if start_copy "$copy" "$tag"; then
    say "$copy: healthy on $tag"
    continue
  fi
  say "$copy: did not become healthy on $tag. Its last log lines:"
  docker compose logs --no-log-prefix --tail 20 "$copy" | cut -c1-400 || true
  if [[ -z $deployed ]]; then
    docker compose rm -sf "$copy"
    set_tag "$copy" ''
    die "deploy of $tag stopped at $copy, which is switched off (there is no earlier version)"
  fi
  # The version is the one that already ran here, so the cause is .env or something it depends on.
  [[ $deployed != "$tag" ]] || die "$copy can't start on $tag. Check .env, MongoDB and Redis. The next copies were not touched"
  say "$copy: going back to $deployed"
  start_copy "$copy" "$deployed" || die "deploy of $tag failed AND $copy is not healthy on $deployed. Look at it now"
  [[ $copy == "${copies[0]}" ]] || say "copies before $copy still run $tag. To put them back: ./scripts/rollback.sh"
  die "deploy of $tag stopped at $copy, which is back on $deployed"
done

if [[ -n $deployed && $deployed != "$tag" && -z $rollback ]]; then echo "$deployed" >PREVIOUS_TAG; fi
echo "$tag" >DEPLOYED_TAG
say "done: every copy runs $tag"

# Old images fill the disk. Keep the newest few, and whatever is in use or needed for a rollback.
docker images "$image" --format '{{.CreatedAt}}|{{.Tag}}' | sort -r | tail -n +$((KEEP_IMAGES + 1)) |
  cut -d'|' -f2 | grep -vxF -e "$tag" -e "$(cat PREVIOUS_TAG 2>/dev/null || echo "$tag")" -e '<none>' |
  while read -r old; do docker rmi "$image:$old" >/dev/null && say "removed old image $old"; done || true
