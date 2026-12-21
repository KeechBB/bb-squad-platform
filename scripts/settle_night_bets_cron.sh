#!/usr/bin/env bash
# Повторяем итог каждые 5 минут, пока статистика сыгранных карт догружается.
set -euo pipefail
URL="${NIGHT_BETS_CRON_URL:-http://127.0.0.1:3000/api/cron/night-bets-settle}"
# shellcheck source=cron_secret_header.sh
source "$(dirname "$0")/cron_secret_header.sh"
response="$(curl -fsS --max-time 120 -X POST "$URL" \
  "${CRON_HDR[@]}" \
  -H "content-type: application/json" \
  -d '{}')"
case "$response" in
  *'"settled":true'*|*'"training_'*) printf '%s %s\n' "$(date -Iseconds)" "$response" ;;
esac
