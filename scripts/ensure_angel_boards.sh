#!/usr/bin/env bash
# Post-sync / post-gold: re-apply angel tag+steam heal on training boards.
# SAFE: only patches angel rows inside existing training/players/*.json.
# Never deletes calendars, ladders, kits, public RP, or other players.
set -euo pipefail

ROOT="${BB_PLATFORM_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT"

LOOKBACK_DAYS="${ANGEL_HEAL_LOOKBACK_DAYS:-10}"
SINCE="$(python3 - <<PY
from datetime import datetime, timedelta, timezone
msk = timezone(timedelta(hours=3))
print((datetime.now(msk) - timedelta(days=int("${LOOKBACK_DAYS}"))).date().isoformat())
PY
)"

echo "==> ensure_angel_boards since ${SINCE} (lookback ${LOOKBACK_DAYS}d)"

if [[ ! -f "$ROOT/scripts/heal_angel_scoreboard_sides.py" ]]; then
  echo "  skip: heal_angel_scoreboard_sides.py missing"
  exit 0
fi

# 1) Heal boards from combat/log team map (writes only angel rows + angelSteamSplit flag).
python3 "$ROOT/scripts/heal_angel_scoreboard_sides.py" --since "$SINCE" || {
  echo "  WARN: heal_angel_scoreboard_sides failed"
  exit 0
}

# 2) Mirror steamId onto CanonMatchPlayer for tagged angel rows (no delete of other players).
if [[ -f "$ROOT/scripts/angel_tag_canon.py" ]]; then
  python3 "$ROOT/scripts/angel_tag_canon.py" --sync-canon-steam --since "$SINCE" || \
    echo "  WARN: canon steam sync skipped/failed"
fi

# 3) Light regression: boards that still have plain angel without steam
python3 "$ROOT/scripts/angel_tag_canon.py" --check-recent "$SINCE" || \
  echo "  WARN: angel board check reported issues (non-fatal)"

echo "==> ensure_angel_boards done"
