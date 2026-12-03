#!/usr/bin/env bash
# Пассив кассы базы фракции — каждый день в 12:00 МСК.
set -euo pipefail
URL="${BASE_VAULT_CRON_URL:-http://127.0.0.1:3000/api/cron/base-vault}"
curl -fsS -X POST "$URL" \
  -H "x-bb-base-vault-cron: 1" \
  -H "content-type: application/json" \
  -d '{}' \
  >/dev/null
