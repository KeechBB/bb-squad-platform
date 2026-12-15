#!/usr/bin/env bash
# Enrich a parsed replay archive → update archive/viewer.json + site copy.
# Usage: REPLAY_STEM=bb_YYYYMMDD_HHMMSS_Layer bash scripts/replay_enrich_all.sh
set -euo pipefail
STEM="${REPLAY_STEM:?set REPLAY_STEM=bb_...}"
ROOT="${BB_PLATFORM_ROOT:-/var/www/bb-squad-platform}"
SCRIPTS="$ROOT/scripts"
ARCH="/opt/bb-replay/archive/$STEM"
SITE="$ROOT/data/replays/$STEM.json"

if [[ ! -f "$ARCH/match.sqrj.json" ]]; then
  echo "missing $ARCH/match.sqrj.json" >&2
  exit 1
fi
if [[ ! -f "$ARCH/viewer.json" ]]; then
  echo "missing $ARCH/viewer.json" >&2
  exit 1
fi

# Some enrichers read the site copy first — seed it before the pipeline.
mkdir -p "$(dirname "$SITE")"
cp -f "$ARCH/viewer.json" "$SITE"

export REPLAY_STEM="$STEM"
cd "$ROOT"

order=(
  _enrich_player_tracks.py
  _enrich_vehicles.py
  _enrich_world_hover.py
  _enrich_map_markers.py
  _enrich_facing_repmov.py
  _enrich_player_status.py
  _enrich_player_mags.py
  _enrich_replay_combat.py
  _enrich_killfeed.py
  _enrich_hab_bleed_shots.py
  _enrich_mortars.py
  _enrich_tickets.py
)

for s in "${order[@]}"; do
  echo "==> $s"
  python3 "$SCRIPTS/$s"
done

# team colors from raw_team_id (parser often collapses to team 1)
if [[ -f "$SCRIPTS/replay_fix_teams_from_raw.py" ]]; then
  echo "==> replay_fix_teams_from_raw.py"
  python3 "$SCRIPTS/replay_fix_teams_from_raw.py" --archive "$ARCH" --site "$SITE"
fi

# publish
cp -f "$ARCH/viewer.json" "$SITE"
echo "published $SITE ($(wc -c <"$SITE") bytes)"
