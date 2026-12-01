#!/usr/bin/env bash
# Рекруты: дедлайн 01:00 МСК → settle во фракцию-победителя.
# Crontab MSK: 0 1 * * * (+ дубль 1 1 на случай лага).
set -euo pipefail
URL="${AUCTION_SETTLE_CRON_URL:-http://127.0.0.1:3000/api/cron/auction-settle}"
curl -fsS -X POST "$URL" \
  -H "x-bb-auction-settle-cron: 1" \
  -H "content-type: application/json" \
  -d '{}'
echo
