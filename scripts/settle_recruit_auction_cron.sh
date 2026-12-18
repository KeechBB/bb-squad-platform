#!/usr/bin/env bash
# Рекруты: дедлайн 01:00 МСК → settle во фракцию-победителя.
# Crontab MSK: 0 1 * * * (+ дубль 1 1 на случай лага).
set -euo pipefail
URL="${AUCTION_SETTLE_CRON_URL:-http://127.0.0.1:3000/api/cron/auction-settle}"
# shellcheck source=cron_secret_header.sh
source "$(dirname "$0")/cron_secret_header.sh"
curl -fsS -X POST "$URL" \
  "${CRON_HDR[@]}" \
  -H "content-type: application/json" \
  -d '{}'
echo
