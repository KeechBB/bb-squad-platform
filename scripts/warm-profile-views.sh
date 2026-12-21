#!/usr/bin/env bash
# Переписать файлы профиля вне процесса сайта.
# Страница этот пересчёт не ждёт.
set -euo pipefail
ROOT="${BB_PLATFORM_ROOT:-/var/www/bb-squad-platform}"
cd "$ROOT"
if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

load="$(cut -d' ' -f1 /proc/loadavg)"
awk -v load="$load" 'BEGIN { exit !(load+0 > 8) }' && {
  echo "skip warm: load $load"
  exit 0
}

# Если воркер сайта уже близко к лимиту памяти, не добавляем пересчёт рядом.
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
  echo "skip warm: site worker memory high"
  exit 0
fi

# Site copies keep 4. This job must not open a pool sized for every CPU.
export BB_PRISMA_CONNECTION_LIMIT=1
export BB_PRISMA_POOL_TIMEOUT=8
export BB_PRISMA_APP_NAME=bb-warm
npx --yes tsx scripts/warm-profile-views.ts "${1:-1}"
