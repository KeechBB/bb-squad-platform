#!/usr/bin/env bash
# Ежедневные платежи банка после 01:00 МСК.
set -euo pipefail
URL="${BANK_CRON_URL:-http://127.0.0.1:3000/api/cron/bank-collect}"
curl -fsS -X POST "$URL" \
  -H "x-bb-bank-cron: 1" \
  -H "content-type: application/json" \
  -d '{}' \
  >/dev/null
