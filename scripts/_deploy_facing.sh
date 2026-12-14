#!/bin/bash
set -euo pipefail
python3 /tmp/_enrich_facing_repmov.py
cp -f /tmp/_enrich_facing_repmov.py /var/www/bb-squad-platform/scripts/_enrich_facing_repmov.py
cp -f /tmp/_enrich_replay_combat.py /var/www/bb-squad-platform/scripts/_enrich_replay_combat.py
cp -f /tmp/ReplayViewer.tsx /var/www/bb-squad-platform/src/components/ReplayViewer.tsx
cd /var/www/bb-squad-platform
npm run build
pm2 restart bb-squad --update-env
echo DONE
