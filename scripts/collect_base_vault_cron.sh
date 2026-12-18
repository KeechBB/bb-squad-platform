#!/usr/bin/env bash
# Пассив кассы базы фракции — каждый день в 12:00 МСК.
set -euo pipefail
URL="${BASE_VAULT_CRON_URL:-http://127.0.0.1:3000/api/cron/base-vault}"
# shellcheck source=cron_secret_header.sh
source "$(dirname "$0")/cron_secret_header.sh"
curl -fsS -X POST "$URL" \
  "${CRON_HDR[@]}" \
  -H "content-type: application/json" \
  -d '{}' \
  >/dev/null
