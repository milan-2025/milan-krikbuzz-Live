#!/usr/bin/env bash
# Sends one message to the team (architecture.md §11.1, §11.5):  ./scripts/notify.sh "text"
# Telegram: NOTIFY_TELEGRAM_TOKEN + NOTIFY_TELEGRAM_CHAT_ID. Slack: NOTIFY_SLACK_WEBHOOK.
# With neither set it only prints the message.
set -euo pipefail

text=${1:?usage: notify.sh "text"}
echo "$text"
status=0
# The addresses hold secrets, so curl reads them from its input instead of its arguments.
if [[ -n ${NOTIFY_TELEGRAM_TOKEN:-} && -n ${NOTIFY_TELEGRAM_CHAT_ID:-} ]]; then
  curl -fsS -m 10 --retry 3 -o /dev/null --data-urlencode "chat_id=$NOTIFY_TELEGRAM_CHAT_ID" \
    --data-urlencode "text=$text" -K - <<<"url = \"https://api.telegram.org/bot$NOTIFY_TELEGRAM_TOKEN/sendMessage\"" || status=1
fi
if [[ -n ${NOTIFY_SLACK_WEBHOOK:-} ]]; then
  json=${text//\\/\\\\}
  json=${json//\"/\\\"}
  json=${json//$'\t'/ }
  json=${json//$'\n'/\\n}
  curl -fsS -m 10 --retry 3 -o /dev/null -H 'Content-Type: application/json' \
    --data "{\"text\":\"$json\"}" -K - <<<"url = \"$NOTIFY_SLACK_WEBHOOK\"" || status=1
fi
exit "$status"
