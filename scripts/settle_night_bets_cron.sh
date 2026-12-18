#!/usr/bin/env bash
# Итог ставок фракций после 01:00 МСК. Crontab: 2 22 * * * (01:02 МСК = 22:02 UTC).
set -euo pipefail
URL="${NIGHT_BETS_CRON_URL:-http://127.0.0.1:3000/api/cron/night-bets-settle}"
# shellcheck source=cron_secret_header.sh
source "$(dirname "$0")/cron_secret_header.sh"
curl -fsS -X POST "$URL" \
  "${CRON_HDR[@]}" \
  -H "content-type: application/json" \
  -d '{}' \
  >/dev/null
