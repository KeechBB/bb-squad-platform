#!/usr/bin/env bash
# Аукцион игроков: закрыть лоты, у которых вышло endsAt.
# База рекрута — 01:00 МСК; ставка в последние 5 минут сдвигает конец.
# Crontab: каждую минуту, чтобы продлённое окно закрылось сразу после тишины.
set -euo pipefail
URL="${AUCTION_SETTLE_CRON_URL:-http://127.0.0.1:3000/api/cron/auction-settle}"
# shellcheck source=cron_secret_header.sh
source "$(dirname "$0")/cron_secret_header.sh"
curl -fsS -X POST "$URL" \
  "${CRON_HDR[@]}" \
  -H "content-type: application/json" \
  -d '{}'
echo
