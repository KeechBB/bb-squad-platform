#!/usr/bin/env bash
# Ежедневные платежи банка после 01:00 МСК.
set -euo pipefail
URL="${BANK_CRON_URL:-http://127.0.0.1:3000/api/cron/bank-collect}"
# shellcheck source=cron_secret_header.sh
source "$(dirname "$0")/cron_secret_header.sh"
curl -fsS -X POST "$URL" \
  "${CRON_HDR[@]}" \
  -H "content-type: application/json" \
  -d '{}' \
  >/dev/null
