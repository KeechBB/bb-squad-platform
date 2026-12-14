#!/bin/bash
set -euo pipefail
python3 /tmp/_patch_rally_teams.py
cp -f /tmp/_patch_rally_teams.py /var/www/bb-squad-platform/scripts/_patch_rally_teams.py
cp -f /tmp/_enrich_world_hover.py /var/www/bb-squad-platform/scripts/_enrich_world_hover.py
cp -f /tmp/ReplayViewer.tsx /var/www/bb-squad-platform/src/components/ReplayViewer.tsx
cp -f /tmp/replayMapIcons.ts /var/www/bb-squad-platform/src/lib/replayMapIcons.ts
cd /var/www/bb-squad-platform
npm run build
pm2 restart bb-squad --update-env
echo DONE
