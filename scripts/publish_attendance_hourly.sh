#!/usr/bin/env bash
# Publish public attendance snapshot (MSK :00). Cron: TZ=Europe/Moscow 0 * * * *
set -euo pipefail
ROOT="${BB_PLATFORM_ROOT:-/var/www/bb-squad-platform}"
cd "$ROOT"
URL="${ATTENDANCE_PUBLISH_URL:-http://127.0.0.1:3000/api/cron/attendance-publish}"
# shellcheck source=cron_secret_header.sh
source "$ROOT/scripts/cron_secret_header.sh"
HDR=("${CRON_HDR[@]}" -H "Host: 127.0.0.1:3000")
curl -sS --max-time 120 "${HDR[@]}" -X POST "$URL" || curl -sS --max-time 120 "${HDR[@]}" "$URL" || true
echo
