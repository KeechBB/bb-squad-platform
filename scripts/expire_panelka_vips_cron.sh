#!/bin/bash
# Каждую минуту: снять VIP с истёкшим endsAt (не forever / не клановые бессрочные).
set -euo pipefail
ROOT=/var/www/bb-squad-platform
cd "$ROOT"
/usr/bin/node "$ROOT/scripts/expire_panelka_vips.cjs"
