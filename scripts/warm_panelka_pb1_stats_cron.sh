#!/usr/bin/env bash
# Precompute admin PB1 player-card stats → data/cache/panelka-pb1-stats/
set -euo pipefail
URL="${PANELKA_PB1_WARM_URL:-http://127.0.0.1:3000/api/cron/panelka-pb1-stats-warm}"
# shellcheck source=cron_secret_header.sh
source "$(dirname "$0")/cron_secret_header.sh"
curl -fsS -X POST "$URL" \
  "${CRON_HDR[@]}" \
  -H "content-type: application/json" \
  -d '{"limit":50,"skipLiveIp":true}' \
  || true
