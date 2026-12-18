# shellcheck shell=bash
# Prints nothing. Sets CRON_HDR to the x-cron-secret header from platform .env.
ROOT_CRON="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CRON_SECRET_VALUE="${CRON_SECRET:-}"
if [[ -z "$CRON_SECRET_VALUE" && -f "$ROOT_CRON/.env" ]]; then
  CRON_SECRET_VALUE="$(grep -E '^(CRON_SECRET|ATTENDANCE_CRON_SECRET)=' "$ROOT_CRON/.env" | head -1 | cut -d= -f2- | tr -d '\r' | sed 's/^"//;s/"$//')"
fi
if [[ -z "$CRON_SECRET_VALUE" ]]; then
  echo "CRON_SECRET missing" >&2
  exit 1
fi
CRON_HDR=(-H "x-cron-secret: ${CRON_SECRET_VALUE}")
