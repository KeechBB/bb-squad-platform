#!/bin/bash
# Restore panelka cameras + VIPs: JSON store heal, then DB active VIP → Admins.cfg.
set -euo pipefail
ROOT=/var/www/bb-squad-platform
cd "$ROOT"
PY="$ROOT/scripts/.venv-collector/bin/python"
SCRIPT="$ROOT/scripts/panelka_rcon.py"
if [[ ! -x "$PY" ]]; then
  PY=python3
fi
"$PY" "$SCRIPT" cameras-heal
"$PY" "$SCRIPT" vips-heal
# Paid / panel VIP must stay until endsAt even if store/cfg desync
/usr/bin/node "$ROOT/scripts/heal_panelka_vips_db.cjs"
