#!/usr/bin/env bash
# Деплой: maintenance ON → pull → билд → pm2 restart → maintenance OFF
# Заглушка: public/maintenance.html (nginx смотрит на maintenance.on)
# Запуск: bash scripts/deploy.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# One build at a time. A second next build in the same tree corrupts .next
# and the failed one restores the previous site.
exec 9>/tmp/bb-deploy.lock
if ! flock -n 9; then
  echo "==> ABORT: another deploy is already running (/tmp/bb-deploy.lock)" >&2
  exit 1
fi

# Untracked screens live only on this disk. reset/pull does not put them in
# the build. Stop before maintenance, even if BB_DEPLOY_FORCE_CLEAN=1.
mapfile -t UNTRACKED_SRC < <(git status --porcelain -u -- src | sed -n 's/^?? //p' | grep -E '\.(ts|tsx)$' | grep -v -E '(^|/)_tmp' || true)
if [[ ${#UNTRACKED_SRC[@]} -gt 0 ]]; then
  echo "==> ABORT: untracked TypeScript in src/ on VPS. The live site is built only from GitHub." >&2
  echo "==> Commit these from the PC, push, then deploy again:" >&2
  printf '  %s\n' "${UNTRACKED_SRC[@]}" >&2
  exit 1
fi

MAINT_FLAG="$ROOT/maintenance.on"
DEPLOY_OK=0
STOPPED=0

enable_maintenance() {
  touch "$MAINT_FLAG"
  echo "==> maintenance ON ($MAINT_FLAG)"
  if command -v nginx >/dev/null 2>&1; then
    nginx -t >/dev/null 2>&1 && nginx -s reload 2>/dev/null || true
  fi
}

disable_maintenance() {
  rm -f "$MAINT_FLAG"
  echo "==> maintenance OFF"
  if command -v nginx >/dev/null 2>&1; then
    nginx -t >/dev/null 2>&1 && nginx -s reload 2>/dev/null || true
  fi
}

cleanup() {
  if [[ "$DEPLOY_OK" == "1" ]]; then
    disable_maintenance
    python3 - <<PY || true
import sys
sys.path.insert(0, "$ROOT/scripts")
import bb_alerts as A
A.deploy_ok("$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo '?')")
PY
  else
    echo "==> deploy FAILED — leave maintenance.on (fix when ready, then: rm -f $MAINT_FLAG && nginx -s reload)" >&2
    python3 - <<PY || true
import sys
sys.path.insert(0, "$ROOT/scripts")
import bb_alerts as A
A.deploy_fail("deploy.sh завершился с ошибкой; maintenance.on может остаться")
PY
  fi
}
trap cleanup EXIT

ensure_swap() {
  if swapon --show 2>/dev/null | grep -q .; then
    echo "==> swap already on"
    return 0
  fi
  if [[ -f /swapfile ]]; then
    echo "==> enabling existing /swapfile"
    swapon /swapfile || true
    return 0
  fi
  echo "==> creating 2G /swapfile (one-time)"
  fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab 2>/dev/null; then
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
}

echo "==> $(date -Is) deploy in $ROOT"

enable_maintenance

echo "==> git pull"
# Runtime public data lives on disk / DB — never let hard-reset wipe a fuller ledger.
# Canonical public RP lives ONLY under data/public/ — never let git wipe it.
PRESERVE_PUBLIC=(
  "data/public/rp-ledger.json"
  "data/public/rp-ladder.json"
  "data/public/match-history.json"
  # Live BP progress — git stub is empty; never wipe with reset/pull.
  "data/public/battle-pass.json"
  "data/public/battle-pass-s1.json"
  "data/public/battle-pass-s2.json"
  # Replay card list — git has an old 3-track stub; live Mutaha/Narva nights stay on disk.
  "data/replays/index.json"
)
for f in "${PRESERVE_PUBLIC[@]}"; do
  if [[ -f "$f" ]]; then
    cp -a "$f" "$f.deploybak"
    echo "==> preserve $f"
  fi
done
# Vanilla minimaps are large — live on disk, not in git.
if [[ -d public/replay-maps ]]; then
  rm -rf /tmp/bb-replay-maps.bak
  cp -a public/replay-maps /tmp/bb-replay-maps.bak
  echo "==> preserve public/replay-maps"
fi
# Tournament team logos live only on disk (not in git).
if [[ -d storage/tournament-teams ]]; then
  rm -rf /tmp/bb-tournament-teams.bak
  cp -a storage/tournament-teams /tmp/bb-tournament-teams.bak
  echo "==> preserve storage/tournament-teams"
fi
# Faction HQ: module levels + page layouts — runtime only, never in git.
# NEVER git stash -u before deploy: that ate these dirs (17.12.2026).
if [[ -d data/faction-base ]]; then
  rm -rf /tmp/bb-faction-base.bak
  cp -a data/faction-base /tmp/bb-faction-base.bak
  echo "==> preserve data/faction-base"
fi
if [[ -d data/faction-layouts ]]; then
  rm -rf /tmp/bb-faction-layouts.bak
  cp -a data/faction-layouts /tmp/bb-faction-layouts.bak
  echo "==> preserve data/faction-layouts"
fi
if [[ -f data/faction-level-daily.json ]]; then
  cp -a data/faction-level-daily.json data/faction-level-daily.json.deploybak
  echo "==> preserve data/faction-level-daily.json"
fi
# CRITICAL: never stash-before-pull (esp. never stash -u). Old deploy stashed SCP
# edits / untracked runtime and never popped them → lost BP / faction HQ / RP.
# Source of truth = GitHub ONLY. Every deploy hard-resets to origin/main.
# Edit on PC → commit+push (scripts/deploy_from_pc.ps1) → then this script.
# Local VPS edits in src/docs/scripts/public are discarded on purpose.
echo "==> fetch + reset --hard origin/main (GitHub is sole truth)"
git fetch origin
BEFORE="$(git rev-parse --short HEAD 2>/dev/null || echo '?')"
git reset --hard origin/main
AFTER="$(git rev-parse --short HEAD 2>/dev/null || echo '?')"
echo "==> HEAD $BEFORE → $AFTER"
if [[ -n "$(git status --porcelain -- src docs scripts package.json package-lock.json public 2>/dev/null | grep -v '^public/replay-maps' || true)" ]]; then
  echo "==> WARN: still dirty after reset (unexpected paths):" >&2
  git status --porcelain -- src docs scripts package.json package-lock.json public 2>/dev/null | grep -v '^public/replay-maps' >&2 || true
fi
# Some ops use reset --hard after fetch; restore preserved files either way.
for f in "${PRESERVE_PUBLIC[@]}"; do
  if [[ -f "$f.deploybak" ]]; then
    # Prefer the larger bak — never let a concurrent deploy's stub overwrite live BP.
    if [[ -f "$f" ]] && [[ "$(stat -c%s "$f.deploybak" 2>/dev/null || echo 0)" -lt "$(stat -c%s "$f" 2>/dev/null || echo 0)" ]]; then
      echo "==> keep live $f (bigger than deploybak)"
      rm -f "$f.deploybak"
    else
      mv -f "$f.deploybak" "$f"
      echo "==> restored $f"
    fi
  fi
done
if [[ -d /tmp/bb-faction-base.bak ]]; then
  mkdir -p data/faction-base
  rsync -a /tmp/bb-faction-base.bak/ data/faction-base/
  echo "==> restored data/faction-base"
  rm -rf /tmp/bb-faction-base.bak
fi
if [[ -d /tmp/bb-faction-layouts.bak ]]; then
  mkdir -p data/faction-layouts
  rsync -a /tmp/bb-faction-layouts.bak/ data/faction-layouts/
  echo "==> restored data/faction-layouts"
  rm -rf /tmp/bb-faction-layouts.bak
fi
if [[ -f data/faction-level-daily.json.deploybak ]]; then
  mv -f data/faction-level-daily.json.deploybak data/faction-level-daily.json
  echo "==> restored data/faction-level-daily.json"
fi
# Battle Pass: git tracks an empty stub. If restore still left a stub, rebuild from ledger.
# Also: if live file is still Halloween S2 (hw2) while Season 3 is active — force migrate.
BP_LIVE="data/public/battle-pass.json"
if [[ -f "$BP_LIVE" ]]; then
  BP_META=$(python3 - <<'PY' 2>/dev/null || true
import json
from datetime import datetime, timedelta, timezone
p = "data/public/battle-pass.json"
d = json.load(open(p, encoding="utf-8"))
MSK = timezone(timedelta(hours=3))
S3_START = datetime(2026, 12, 14, 17, 55, 0, tzinfo=MSK)
sid = str(d.get("seasonId") or "")
scored = len(d.get("scoredMatchIds") or [])
cut = str(d.get("cutoverAfterMatchId") or "")
size = __import__("os").path.getsize(p)
need = (size < 1000) or (not cut) or (scored == 0)
# Stale S2 live file after NY3 start → must wipe+rebuild (heal alone refuses shrink).
stale_s2 = sid.startswith("hw2") and datetime.now(MSK) >= S3_START
print(f"{size}|{cut}|{scored}|{sid}|{int(need)}|{int(stale_s2)}")
PY
)
  BP_SIZE=$(echo "$BP_META" | cut -d'|' -f1)
  BP_CUT=$(echo "$BP_META" | cut -d'|' -f2)
  BP_SCORED=$(echo "$BP_META" | cut -d'|' -f3)
  BP_SID=$(echo "$BP_META" | cut -d'|' -f4)
  BP_NEED=$(echo "$BP_META" | cut -d'|' -f5)
  BP_STALE=$(echo "$BP_META" | cut -d'|' -f6)
  if [[ "${BP_STALE:-0}" == "1" ]]; then
    echo "==> BP stale season ${BP_SID} (Halloween) while S3 active — FORCE migrate from ledger"
    (cd scripts && BP_FORCE_WIPE=1 /usr/bin/python3 build_battle_pass.py --rebuild-from-ledger) || echo "==> WARN BP S3 migrate failed" >&2
  elif [[ "${BP_NEED:-1}" == "1" ]]; then
    echo "==> BP stub/empty detected (size=$BP_SIZE cut=${BP_CUT:-none} scored=${BP_SCORED:-0}) — rebuild from ledger"
    (cd scripts && /usr/bin/python3 build_battle_pass.py --rebuild-from-ledger) || echo "==> WARN BP rebuild failed" >&2
  else
    echo "==> BP ok size=$BP_SIZE cut=$BP_CUT scored=$BP_SCORED season=$BP_SID"
  fi
fi
if [[ -d /tmp/bb-replay-maps.bak ]]; then
  mkdir -p public/replay-maps
  # Keep git-tracked files; fill in any missing PNGs from backup.
  cp -an /tmp/bb-replay-maps.bak/. public/replay-maps/ 2>/dev/null || true
  # Always restore disk PNGs over empty/missing after pull wipe.
  rsync -a /tmp/bb-replay-maps.bak/ public/replay-maps/
  echo "==> restored public/replay-maps"
  rm -rf /tmp/bb-replay-maps.bak
fi
if [[ -d /tmp/bb-tournament-teams.bak ]]; then
  mkdir -p storage/tournament-teams
  rsync -a /tmp/bb-tournament-teams.bak/ storage/tournament-teams/
  echo "==> restored storage/tournament-teams"
  rm -rf /tmp/bb-tournament-teams.bak
fi
echo "==> HEAD=$(git rev-parse --short HEAD)"

echo "==> sync local KV cache (rp-ladder / ledger / indexes)"
bash scripts/sync_kv_cache.sh || true
bash scripts/repair_train_live.sh || true
# Restore critical runtime from last gold if sync wiped UI / public / months.
bash scripts/ensure_runtime_gold.sh || true
# Rifle growth builder: bb-jobs mirror must match platform (no stub ROSTER on 503).
if [[ -f "$ROOT/scripts/build_rifle_ladder.py" ]]; then
  mkdir -p /var/www/bb-jobs
  cp -f "$ROOT/scripts/build_rifle_ladder.py" /var/www/bb-jobs/build_rifle_ladder.py || true
  cp -f "$ROOT/scripts/rebuild_growth_ladders.py" /var/www/bb-jobs/rebuild_growth_ladders.py 2>/dev/null || true
  cp -f "$ROOT/scripts/build_medic_ladder.py" /var/www/bb-jobs/build_medic_ladder.py 2>/dev/null || true
  cp -f "$ROOT/scripts/build_lat_ladder.py" /var/www/bb-jobs/build_lat_ladder.py 2>/dev/null || true
fi
# Growth ladders hourly (rifle/medic/LAT + demotion on main-role change).
# Durable cron.d — root crontab alone can drift / get wiped.
echo "==> growth ladders hourly cron (:20 MSK)"
cat >/etc/cron.d/bb-growth-ladders <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
20 * * * * root flock -n /var/www/bb-jobs/growth-ladder.lock -c 'python3 /var/www/bb-jobs/rebuild_growth_ladders.py' >>/var/log/bb-growth-ladders.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-growth-ladders
touch /var/log/bb-growth-ladders.log
chmod 644 /var/log/bb-growth-ladders.log
# TR1 match demos: game-host watcher, plaza cron only keeps the process alive.
if [[ -f "$ROOT/scripts/bb_demorec.py" && -f "$ROOT/scripts/bb_demorec_ensure.py" ]]; then
  echo "==> TR1 demorec watcher cron"
  cp -f "$ROOT/scripts/bb_demorec.py" /usr/local/sbin/bb_demorec.py
  cp -f "$ROOT/scripts/bb_demorec_ensure.py" /usr/local/sbin/bb_demorec_ensure.py
  chmod 755 /usr/local/sbin/bb_demorec.py /usr/local/sbin/bb_demorec_ensure.py
  cat >/etc/cron.d/bb-demorec <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
*/2 * * * * root flock -n /var/lock/bb-demorec-ensure.lock -c 'python3 /usr/local/sbin/bb_demorec_ensure.py' >>/var/log/bb-demorec-ensure.log 2>&1
EOF
  chmod 644 /etc/cron.d/bb-demorec
  python3 /usr/local/sbin/bb_demorec_ensure.py >>/var/log/bb-demorec-ensure.log 2>&1 || true
fi
# Re-apply angel tag+steam heal AFTER gold (gold/sync must not leave plain angel boards).
# Safe: only patches angel rows in training/players — no ladder/calendar wipe.
bash scripts/ensure_angel_boards.sh || true

# Single source of truth: data/public/{rp-ledger,rp-ladder,match-history}.json
# Never pull public RP from kv-cache / github.io (that caused Farvort-class desync).
# One-way: if a legacy consumer still looks under kv-cache, mirror FROM disk only.
DISK_PUB="$ROOT/data/public"
KV_PUB="$ROOT/data/kv-cache/data/public"
mkdir -p "$KV_PUB"
for pubf in rp-ledger.json rp-ladder.json match-history.json; do
  if [[ -f "$DISK_PUB/$pubf" ]]; then
    cp -a "$DISK_PUB/$pubf" "$KV_PUB/$pubf"
    echo "==> mirror $pubf → kv-cache (disk is canonical)"
  fi
done

ensure_swap

if ! command -v pm2 >/dev/null 2>&1; then
  echo "pm2 not found" >&2
  exit 1
fi

echo "==> free -h (before build)"
free -h || true

# На время билда гасим Next — иначе без .next отдаёт «голый» HTML.
# Заглушку показывает nginx по maintenance.on
echo "==> pm2 stop bb-squad (maintenance page)"
pm2 stop bb-squad || true
STOPPED=1

# Keep the live build. A failed compile or a failed gate puts it back
# and the old pages stay up. npm run build also drops webpack cache.
echo "==> park previous .next"
NEXT_BAK="$(mktemp -d /tmp/bb-next-bak.XXXXXX)"
if [[ -d .next ]]; then
  mv .next "$NEXT_BAK/next"
fi

restore_previous_build() {
  echo "==> restoring previous build" >&2
  rm -rf .next
  if [[ -d "$NEXT_BAK/next" ]]; then
    mv "$NEXT_BAK/next" .next
  fi
  if [[ -f "$ROOT/ecosystem.config.cjs" ]]; then
    pm2 start "$ROOT/ecosystem.config.cjs" --only bb-squad >/dev/null 2>&1 \
      || pm2 restart bb-squad || true
  else
    pm2 start bb-squad >/dev/null 2>&1 || pm2 restart bb-squad || true
  fi
  disable_maintenance
}

echo "==> npm ci (install deps for build)"
if [[ -f package-lock.json ]]; then
  npm ci || npm install
else
  npm install
fi

echo "==> prisma db push (schema)"
# skip-generate: client already from postinstall/npm ci; reinstall mid-push
# races with empty node_modules and exit 254.
npx prisma db push --skip-generate
npx prisma generate

echo "==> critical export gate"
set +e
node scripts/check_critical_exports.mjs
EXPORT_RC=$?
set -e
if [[ "$EXPORT_RC" -ne 0 ]]; then
  echo "==> ABORT: critical exports missing (see check_critical_exports.mjs)" >&2
  restore_previous_build
  exit "$EXPORT_RC"
fi

echo "==> npm run build"
# 2048 OOM on plaza Next 15 builds; 8192 is safe on 64GB host
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=8192}"
set +e
npm run build
BUILD_RC=$?
set -e
if [[ "$BUILD_RC" -ne 0 ]]; then
  restore_previous_build
  exit "$BUILD_RC"
fi

# Next создаёт .next с правами 700. Nginx читает статику с диска от www-data
# и без прохода в каталог отдаёт 403, браузер показывает «client-side exception».
chmod 755 .next
find .next -type d ! -perm -005 -exec chmod 755 {} \;
find .next -type f ! -perm -004 -exec chmod 644 {} \;

echo "==> deploy gate (history columns + plaza covers disk matches)"
set +e
python3 scripts/check_deploy_gate.py
GATE_RC=$?
set -e
if [[ "$GATE_RC" -ne 0 ]]; then
  restore_previous_build
  exit "$GATE_RC"
fi
rm -rf "$NEXT_BAK"

echo "==> pm2 start/restart bb-squad (ecosystem: heap cap + max_memory_restart)"
if [[ -f "$ROOT/ecosystem.config.cjs" ]]; then
  # delete+start подхватывает NODE_OPTIONS / max_memory_restart из файла
  pm2 delete bb-squad >/dev/null 2>&1 || true
  pm2 start "$ROOT/ecosystem.config.cjs" --only bb-squad
  pm2 save >/dev/null 2>&1 || true
elif [[ "$STOPPED" == "1" ]]; then
  pm2 start bb-squad || pm2 restart bb-squad
else
  pm2 restart bb-squad
fi

# Hunt / log tail live in the collector process — must reload Python after pull.
echo "==> pm2 restart bb-squad-collector (Hunt Wound/noks + log parsers)"
pm2 restart bb-squad-collector || true

echo "==> free -h (after)"
free -h || true

echo "==> BB clan: squads only, no auto-join (заявка / инвайт)"
python3 scripts/sync_bb_squads_from_kv.py --apply || true

echo "==> sys-load cron (CPU/RAM/NVMe, every minute)"
NODE_BIN="$(command -v node || true)"
if [[ -n "$NODE_BIN" ]]; then
  CRON_LINE="* * * * * cd $ROOT && $NODE_BIN scripts/sys-load-sample.mjs >> /var/log/bb-sys-load.log 2>&1"
  (crontab -l 2>/dev/null | grep -v 'sys-load-sample' || true; echo "$CRON_LINE") | crontab - || true
  "$NODE_BIN" scripts/sys-load-sample.mjs || true
fi

DEPLOY_OK=1
# Do NOT rebuild public rp-ledger in the background during deploy:
# the 30MB parse + python + pm2 restart was OOMing the 4GB box → 502 storms.
# Rebuild manually when needed: python3 scripts/build_public_rp_ledger.py

# Warm endpoints require CRON_SECRET (or ATTENDANCE_CRON_SECRET) since 1.3.114
# || true: empty .env match must not abort deploy under `set -o pipefail`
# (otherwise post-DEPLOY_OK cron installs never run).
WARM_SECRET="$(
  grep -E '^(CRON_SECRET|ATTENDANCE_CRON_SECRET)=' "$ROOT/.env" 2>/dev/null \
    | head -1 | cut -d= -f2- | tr -d '\r' | sed 's/^"//;s/"$//' || true
)"
WARM_HDR=()
if [[ -n "${WARM_SECRET}" ]]; then
  WARM_HDR=(-H "x-cron-secret: ${WARM_SECRET}")
else
  echo "==> WARN: no CRON_SECRET in .env — warm curls will 401" >&2
fi

echo "==> warm public rating snapshot (disk cache for /public)"
curl -sk --max-time 120 -H 'Host: bb-squad.ru' \
  --resolve bb-squad.ru:443:127.0.0.1 \
  "${WARM_HDR[@]}" \
  "https://127.0.0.1/api/warm/public-rating" || true

echo "==> warm clan public stats cache (BB first, then all in background)"
curl -sk --max-time 180 -H 'Host: bb-squad.ru' \
  --resolve bb-squad.ru:443:127.0.0.1 \
  "${WARM_HDR[@]}" \
  "https://127.0.0.1/api/warm/clan-public-stats?tag=BB" || true
nohup curl -sk --max-time 600 -H 'Host: bb-squad.ru' \
  --resolve bb-squad.ru:443:127.0.0.1 \
  "${WARM_HDR[@]}" \
  "https://127.0.0.1/api/warm/clan-public-stats" \
  >/var/log/bb-warm-clan-public-stats.log 2>&1 &

# Keep /public hot every 5 min (shared disk snapshot across cluster workers).
# Single owner of public-rating warm — do NOT also curl it from bb-squad-warm.
if [[ -n "${WARM_SECRET}" ]]; then
  cat >/etc/cron.d/bb-squad-warm-public <<EOF
CRON_TZ=Europe/Moscow
*/5 * * * * root curl -sk --max-time 60 -o /dev/null -H 'Host: bb-squad.ru' -H 'x-cron-secret: ${WARM_SECRET}' --resolve bb-squad.ru:443:127.0.0.1 https://127.0.0.1/api/warm/public-rating >/dev/null 2>&1
EOF
  chmod 644 /etc/cron.d/bb-squad-warm-public
fi

# Home boards warm — WITHOUT public-rating (owned by bb-squad-warm-public above).
cat >/etc/cron.d/bb-squad-warm <<EOF
CRON_TZ=Europe/Moscow
*/5 * * * * root curl -sk --max-time 60 -o /dev/null https://127.0.0.1/api/warm/rp-ledgers -H 'Host: bb-squad.ru' --resolve bb-squad.ru:443:127.0.0.1; curl -sk --max-time 25 -o /dev/null https://127.0.0.1/api/home-cw-pwr -H 'Host: bb-squad.ru' --resolve bb-squad.ru:443:127.0.0.1; curl -sk --max-time 25 -o /dev/null https://127.0.0.1/api/home-attendance-streaks -H 'Host: bb-squad.ru' --resolve bb-squad.ru:443:127.0.0.1; curl -sk --max-time 15 -o /dev/null https://127.0.0.1/api/home-mvp -H 'Host: bb-squad.ru' --resolve bb-squad.ru:443:127.0.0.1; curl -sk --max-time 15 -o /dev/null https://127.0.0.1/api/home-train-pwr -H 'Host: bb-squad.ru' --resolve bb-squad.ru:443:127.0.0.1
EOF
chmod 644 /etc/cron.d/bb-squad-warm

# tier-board живёт вне git (KV autofit) — подтянуть с локального blackberry-kv зеркала
if [[ -f /var/www/blackberry-kv/data/tier-board.json ]]; then
  mkdir -p "$ROOT/data/kv-cache/data"
  cp -f /var/www/blackberry-kv/data/tier-board.json "$ROOT/data/kv-cache/data/tier-board.json"
  echo "==> tier-board.json restored into kv-cache/data"
fi

echo "==> attendance hourly publish cron (:00 MSK)"
chmod +x "$ROOT/scripts/publish_attendance_hourly.sh" 2>/dev/null || true
cat >/etc/cron.d/bb-attendance-hourly <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
0 * * * * root BB_PLATFORM_ROOT=$ROOT bash $ROOT/scripts/publish_attendance_hourly.sh >>/var/log/bb-attendance-hourly.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-attendance-hourly
# Bootstrap snapshot so /home is not empty until next :00
bash "$ROOT/scripts/publish_attendance_hourly.sh" >>/var/log/bb-attendance-hourly.log 2>&1 || true

echo "==> inactive BB clan alert cron (12:15 MSK daily)"
chmod +x "$ROOT/scripts/inactive_clan_alert.sh" 2>/dev/null || true
cat >/etc/cron.d/bb-inactive-clan <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
15 12 * * * root flock -n /tmp/bb-inactive-clan.lock env BB_PLATFORM_ROOT=$ROOT bash $ROOT/scripts/inactive_clan_alert.sh >>/var/log/bb-inactive-clan.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-inactive-clan
touch /var/log/bb-inactive-clan.log
chmod 644 /var/log/bb-inactive-clan.log

echo "==> solo clan purge (04:10 MSK, one member for 7 days)"
cat >/etc/cron.d/bb-solo-clans <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
10 4 * * * root python3 $ROOT/scripts/purge_solo_clans.py >>/var/log/bb-solo-clans.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-solo-clans

echo "==> profile view warm (throttled: 2 nicks / 5 min, flock, Prisma pool=1)"
chmod +x "$ROOT/scripts/warm-profile-views.sh" 2>/dev/null || true
rm -f /etc/cron.d/bb-profile-warm.disabled /etc/cron.d/bb-profile-warm.off
cat >/etc/cron.d/bb-profile-warm <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
*/5 * * * * root flock -n /tmp/bb-profile-warm.lock env BB_PLATFORM_ROOT=$ROOT bash $ROOT/scripts/warm-profile-views.sh 2 >>/var/log/bb-profile-warm.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-profile-warm
touch /var/log/bb-profile-warm.log
chmod 644 /var/log/bb-profile-warm.log

echo "==> ensure runtime gold still healthy (post-deploy)"
bash scripts/ensure_runtime_gold.sh || true
# Heal angel boards again after late gold restore, before freezing gold.
bash scripts/ensure_angel_boards.sh || true

echo "==> refresh runtime gold from live (known-good after successful deploy)"
bash scripts/save_runtime_gold.sh || true

echo "==> runtime gold cron (every 6h MSK) + integrity watch (every 15m)"
chmod +x "$ROOT/scripts/runtime_integrity_watch.sh" 2>/dev/null || true
chmod +x "$ROOT/scripts/safe_json_replace.py" 2>/dev/null || true
chmod +x "$ROOT/scripts/merge_month_calendar.py" 2>/dev/null || true
cat >/etc/cron.d/bb-runtime-gold <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
0 */6 * * * root flock -n /tmp/bb-runtime-gold.lock env BB_PLATFORM_ROOT=$ROOT bash $ROOT/scripts/save_runtime_gold.sh >>/var/log/bb-runtime-gold.log 2>&1
*/15 * * * * root flock -n /tmp/bb-runtime-integrity.lock env BB_PLATFORM_ROOT=$ROOT bash $ROOT/scripts/runtime_integrity_watch.sh
EOF
chmod 644 /etc/cron.d/bb-runtime-gold
# Run once now so gaps heal before next cron tick
bash "$ROOT/scripts/runtime_integrity_watch.sh" || true

echo "==> tournament hub smoke cron (hourly) + post-deploy check"
chmod +x "$ROOT/scripts/smoke_tournament_hub.sh" 2>/dev/null || true
cat >/etc/cron.d/bb-tournament-smoke <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
15 * * * * root flock -n /tmp/bb-tournament-smoke.lock env BB_PLATFORM_ROOT=$ROOT bash $ROOT/scripts/smoke_tournament_hub.sh --alert --quiet-ok >>/var/log/bb-tournament-smoke.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-tournament-smoke
bash scripts/smoke_tournament_hub.sh --alert || true

echo "==> train roster heal audit cron (hourly :25 + nightly 03:40 MSK)"
PY_COL="$ROOT/scripts/.venv-collector/bin/python"
if [[ ! -x "$PY_COL" ]]; then
  PY_COL="$(command -v python3)"
fi
cat >/etc/cron.d/bb-train-roster-heal <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
25 * * * * root flock -n /tmp/bb-train-roster-heal.lock bash -lc 'cd $ROOT/scripts && BB_KV_PUBLIC=$ROOT/data/kv-cache KV_LOCAL_DIR=$ROOT/data/kv-cache $PY_COL audit_train_roster_heal.py --quiet' >>/var/log/bb-train-roster-heal.log 2>&1
40 3 * * * root flock -n /tmp/bb-train-roster-heal.lock bash -lc 'cd $ROOT/scripts && BB_KV_PUBLIC=$ROOT/data/kv-cache KV_LOCAL_DIR=$ROOT/data/kv-cache $PY_COL audit_train_roster_heal.py' >>/var/log/bb-train-roster-heal.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-train-roster-heal
touch /var/log/bb-train-roster-heal.log
chmod 644 /var/log/bb-train-roster-heal.log
# Smoke once after deploy so gaps heal without waiting for :25
(cd "$ROOT/scripts" && BB_KV_PUBLIC="$ROOT/data/kv-cache" KV_LOCAL_DIR="$ROOT/data/kv-cache" "$PY_COL" audit_train_roster_heal.py) || true

echo "==> angel Steam split verify cron (00:45 + 01:45 MSK after TR nights)"
chmod +x "$ROOT/scripts/verify_angel_steam_split.sh" || true
cat >/etc/cron.d/bb-angel-steam-verify <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
45 0 * * * root flock -n /tmp/bb-angel-steam-verify.lock env BB_PLATFORM_ROOT=$ROOT bash $ROOT/scripts/verify_angel_steam_split.sh --fix
45 1 * * * root flock -n /tmp/bb-angel-steam-verify.lock env BB_PLATFORM_ROOT=$ROOT bash $ROOT/scripts/verify_angel_steam_split.sh --fix
EOF
chmod 644 /etc/cron.d/bb-angel-steam-verify
touch /var/log/bb-angel-steam-verify.log
chmod 644 /var/log/bb-angel-steam-verify.log

echo "==> bank daily collect cron (01:05 MSK)"
chmod +x "$ROOT/scripts/collect_bank_cron.sh" || true
cat >/etc/cron.d/bb-bank-collect <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
5 1 * * * root flock -n /tmp/bb-bank-collect.lock bash $ROOT/scripts/collect_bank_cron.sh >>/var/log/bb-bank-collect.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-bank-collect
touch /var/log/bb-bank-collect.log
chmod 644 /var/log/bb-bank-collect.log

echo "==> SEED pay cron (every 1 min: +400 B$ / 10 min on Seed PB1/PB2)"
chmod +x "$ROOT/scripts/collect_seed_pay_cron.sh" || true
cat >/etc/cron.d/bb-seed-pay <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
* * * * * root flock -n /tmp/bb-seed-pay.lock bash $ROOT/scripts/collect_seed_pay_cron.sh >>/var/log/bb-seed-pay.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-seed-pay
touch /var/log/bb-seed-pay.log
chmod 644 /var/log/bb-seed-pay.log

echo "==> faction base vault daily cron (12:00 MSK)"
chmod +x "$ROOT/scripts/collect_base_vault_cron.sh" || true
cat >/etc/cron.d/bb-base-vault <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
0 12 * * * root flock -n /tmp/bb-base-vault.lock bash $ROOT/scripts/collect_base_vault_cron.sh >>/var/log/bb-base-vault.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-base-vault
touch /var/log/bb-base-vault.log
chmod 644 /var/log/bb-base-vault.log

echo "==> recruit auction settle cron (01:00 + 01:01 MSK)"
chmod +x "$ROOT/scripts/settle_recruit_auction_cron.sh" || true
cat >/etc/cron.d/bb-auction-settle <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
0 1 * * * root flock -n /tmp/bb-auction-settle.lock bash $ROOT/scripts/settle_recruit_auction_cron.sh >>/var/log/bb-auction-settle.log 2>&1
1 1 * * * root flock -n /tmp/bb-auction-settle.lock bash $ROOT/scripts/settle_recruit_auction_cron.sh >>/var/log/bb-auction-settle.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-auction-settle
touch /var/log/bb-auction-settle.log
chmod 644 /var/log/bb-auction-settle.log
# One-shot: snap open recruit lots to next 01:00 + settle overdue
bash "$ROOT/scripts/settle_recruit_auction_cron.sh" || true

echo "==> night bets settle cron (01:02 MSK)"
chmod +x "$ROOT/scripts/settle_night_bets_cron.sh" || true
cat >/etc/cron.d/bb-night-bets-settle <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
2 1 * * * root flock -n /tmp/bb-night-bets-settle.lock bash $ROOT/scripts/settle_night_bets_cron.sh >>/var/log/bb-night-bets-settle.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-night-bets-settle
touch /var/log/bb-night-bets-settle.log
chmod 644 /var/log/bb-night-bets-settle.log

echo "==> panelka VIP/camera cfg heal cron (every 2 min, Sqstat wipe)"
chmod +x "$ROOT/scripts/heal_panelka_cfgs_cron.sh" || true
cat >/etc/cron.d/bb-panelka-cfg-heal <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
*/2 * * * * root flock -n /tmp/bb-panelka-cfg-heal.lock bash $ROOT/scripts/heal_panelka_cfgs_cron.sh >>/var/log/bb-panelka-cfg-heal.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-panelka-cfg-heal
touch /var/log/bb-panelka-cfg-heal.log
chmod 644 /var/log/bb-panelka-cfg-heal.log
bash "$ROOT/scripts/heal_panelka_cfgs_cron.sh" >/tmp/bb-panelka-cfg-heal-boot.log 2>&1 || true

echo "==> panelka VIP expire cron (every 1 min — endsAt, forever untouched)"
chmod +x "$ROOT/scripts/expire_panelka_vips_cron.sh" "$ROOT/scripts/expire_panelka_vips.cjs" || true
cat >/etc/cron.d/bb-panelka-vip-expire <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
* * * * * root flock -n /tmp/bb-panelka-vip-expire.lock bash $ROOT/scripts/expire_panelka_vips_cron.sh >>/var/log/bb-panelka-vip-expire.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-panelka-vip-expire
touch /var/log/bb-panelka-vip-expire.log
chmod 644 /var/log/bb-panelka-vip-expire.log
bash "$ROOT/scripts/expire_panelka_vips_cron.sh" >/tmp/bb-panelka-vip-expire-boot.log 2>&1 || true

echo "==> PB1 watchdog cron (every 1 min: auto-restart + Fatal alert + night update)"
cat >/etc/cron.d/bb-pb1-watchdog <<EOF
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
* * * * * root flock -n /tmp/bb-pb1-watchdog.lock cd $ROOT/scripts && $ROOT/scripts/.venv-collector/bin/python bb_pb1_watchdog.py >>/var/log/bb-pb1-watchdog.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-pb1-watchdog
touch /var/log/bb-pb1-watchdog.log
chmod 644 /var/log/bb-pb1-watchdog.log

echo "==> panelka PB1 player-card stats warm cron (every 10 min)"
chmod +x "$ROOT/scripts/warm_panelka_pb1_stats_cron.sh" || true
cat >/etc/cron.d/bb-panelka-pb1-stats-warm <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
*/10 * * * * root flock -n /tmp/bb-panelka-pb1-stats-warm.lock bash $ROOT/scripts/warm_panelka_pb1_stats_cron.sh >>/var/log/bb-panelka-pb1-stats-warm.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-panelka-pb1-stats-warm
touch /var/log/bb-panelka-pb1-stats-warm.log
chmod 644 /var/log/bb-panelka-pb1-stats-warm.log
# One warm batch in background (do not block deploy). Old 6× loop piled up
# with overlapping deploys and ate CPU while Next was already hot.
# Close deploy flock FD 9 so a hung curl cannot pin /tmp/bb-deploy.lock forever.
(
  exec 9>&-
  flock -n /tmp/bb-panelka-pb1-stats-warm.lock \
    ionice -c3 nice -n 15 bash "$ROOT/scripts/warm_panelka_pb1_stats_cron.sh" \
    || echo "pb1 stats warm boot skipped (lock busy or warm failed)"
) >/tmp/bb-panelka-pb1-stats-warm-boot.log 2>&1 &

echo "==> panelka teamkills cache cron (every 15 min, since 2026-11-01)"
chmod +x "$ROOT/scripts/warm_panelka_teamkills_cron.sh" || true
chmod +x "$ROOT/scripts/build_panelka_teamkills.py" || true
cat >/etc/cron.d/bb-panelka-teamkills <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
*/15 * * * * root flock -n /tmp/bb-panelka-teamkills.lock env BB_PLATFORM_ROOT=$ROOT bash $ROOT/scripts/warm_panelka_teamkills_cron.sh
EOF
chmod 644 /etc/cron.d/bb-panelka-teamkills
touch /var/log/bb-panelka-teamkills.log
chmod 644 /var/log/bb-panelka-teamkills.log
# Boot warm: ONLY incremental + flock. Full --since without flock used to
# stack 3×100% CPU across overlapping deploys and starve Next (site hang /
# Ctrl+F5). Cron every 15m already covers freshness.
(
  exec 9>&-
  flock -n /tmp/bb-panelka-teamkills.lock \
    ionice -c3 nice -n 15 env BB_PLATFORM_ROOT="$ROOT" \
    bash "$ROOT/scripts/warm_panelka_teamkills_cron.sh" \
    || echo "teamkills boot skipped (lock busy or warm failed)"
) >/tmp/bb-panelka-teamkills-boot.log 2>&1 &

echo "==> PB1/TR game-state load alert (systemd loop ~8s, same ops chat)"
chmod +x "$ROOT/scripts/watch_gamestate_bunch.py" || true
# Старый минутный cron больше не нужен — сервис крутит --loop 8
rm -f /etc/cron.d/bb-gamestate-bunch
touch /var/log/bb-gamestate-bunch.log
chmod 644 /var/log/bb-gamestate-bunch.log
cat >/etc/systemd/system/bb-gamestate-bunch.service <<EOF
[Unit]
Description=BB Squad GameState >64KB watcher
After=network.target

[Service]
Type=simple
WorkingDirectory=$ROOT
ExecStart=/usr/bin/python3 $ROOT/scripts/watch_gamestate_bunch.py --loop 8
Restart=always
RestartSec=2
StandardOutput=append:/var/log/bb-gamestate-bunch.log
StandardError=append:/var/log/bb-gamestate-bunch.log

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable bb-gamestate-bunch.service >/dev/null 2>&1 || true
systemctl restart bb-gamestate-bunch.service || true

echo "==> nginx security headers (F-01…F-05)"
chmod +x "$ROOT/scripts/apply_nginx_security_headers.sh" || true
bash "$ROOT/scripts/apply_nginx_security_headers.sh" || echo "WARN: security headers apply skipped"

echo "==> OK commit=$(git rev-parse --short HEAD) $(date -Is)"
