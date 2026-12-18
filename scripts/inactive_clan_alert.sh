#!/usr/bin/env bash
# Daily inactive BB clan alerts (MSK). Cron: TZ=Europe/Moscow
# Usage: bash inactive_clan_alert.sh [--dry] [--force]
set -euo pipefail
ROOT="${BB_PLATFORM_ROOT:-/var/www/bb-squad-platform}"
cd "$ROOT"
URL="${INACTIVE_ALERT_URL:-http://127.0.0.1:3000/api/cron/inactive-clan-alert}"
QS=()
for arg in "$@"; do
  case "$arg" in
    --dry|dry) QS+=("dry=1") ;;
    --force|force|resend) QS+=("force=1") ;;
  esac
done
if ((${#QS[@]})); then
  URL="${URL}?$(IFS='&'; echo "${QS[*]}")"
fi
# shellcheck source=cron_secret_header.sh
source "$ROOT/scripts/cron_secret_header.sh"
HDR=("${CRON_HDR[@]}" -H "Host: 127.0.0.1:3000")
curl -sS --max-time 300 "${HDR[@]}" -X POST "$URL" || curl -sS --max-time 300 "${HDR[@]}" "$URL" || true
echo
