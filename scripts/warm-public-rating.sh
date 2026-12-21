#!/usr/bin/env bash
# Переписать файл рейтинга паблика вне процесса сайта.
set -euo pipefail
ROOT="${BB_PLATFORM_ROOT:-/var/www/bb-squad-platform}"
cd "$ROOT"
if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

avg="$(cut -d' ' -f1 /proc/loadavg)"
awk -v avg="$avg" 'BEGIN { exit !(avg+0 > 8) }' && {
  echo "skip public rating warm: load $avg"
  exit 0
}

hot="$(pm2 jlist 2>/dev/null | python3 -c '
import json,sys
rows=json.load(sys.stdin)
hot=0
for r in rows:
    if r.get("name")!="bb-squad":
        continue
    mem=(r.get("monit") or {}).get("memory") or 0
    if mem > 1800*1024*1024:
        hot=1
print(hot)
' || echo 0)"
if [[ "$hot" == "1" ]]; then
  echo "skip public rating warm: site worker memory high"
  exit 0
fi

export BB_PRISMA_CONNECTION_LIMIT=1
export BB_PRISMA_POOL_TIMEOUT=8
export BB_PRISMA_APP_NAME=bb-warm-public
npx --yes tsx scripts/warm-public-rating.ts "$@"
