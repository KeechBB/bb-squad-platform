#!/usr/bin/env bash
# SEED: +400 B$ / 10 мин участникам фракций на Seed (PB1/PB2).
set -euo pipefail
URL="${SEED_PAY_CRON_URL:-http://127.0.0.1:3000/api/cron/seed-pay}"
curl -fsS -X POST "$URL" \
  -H "x-bb-seed-pay-cron: 1" \
  -H "content-type: application/json" \
  -d '{}' \
  >/dev/null
