#!/usr/bin/env bash
# SEED: +400 B$ / 10 мин участникам фракций на Seed (PB1/PB2).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
URL="${SEED_PAY_CRON_URL:-http://127.0.0.1:3000/api/cron/seed-pay}"
# shellcheck source=cron_secret_header.sh
source "$(dirname "$0")/cron_secret_header.sh"

# Иногда сразу после pm2 restart :3000 ещё не слушает — короткий retry.
ok=0
for i in 1 2 3 4 5; do
  if curl -fsS -X POST "$URL" \
    -H "Host: 127.0.0.1:3000" \
    "${CRON_HDR[@]}" \
    -H "content-type: application/json" \
    -d '{}' \
    --max-time 90 \
    >/tmp/bb-seed-pay-last.json 2>/tmp/bb-seed-pay-last.err
  then
    ok=1
    break
  fi
  sleep 2
done

if [[ "$ok" -ne 1 ]]; then
  echo "[bb-seed-pay] curl failed after retries" >&2
  cat /tmp/bb-seed-pay-last.err >&2 || true
  exit 1
fi

# Лог одной строкой для journal
python3 - <<'PY' 2>/dev/null || cat /tmp/bb-seed-pay-last.json
import json
from pathlib import Path
p = Path("/tmp/bb-seed-pay-last.json")
try:
    d = json.loads(p.read_text(encoding="utf-8"))
    print(
        f"[bb-seed-pay] ok servers={d.get('seedServers')} paid={d.get('paid')} "
        f"onlineFaction={d.get('onlineFaction')} dup={d.get('skippedDup')} "
        f"noUser={d.get('skippedNoUser')} err={d.get('errors')}"
    )
except Exception as e:
    print(p.read_text(encoding="utf-8")[:500])
PY
