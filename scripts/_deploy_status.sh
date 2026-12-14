#!/bin/bash
set -euo pipefail
python3 /tmp/_enrich_player_status.py
cp -f /tmp/_enrich_player_status.py /var/www/bb-squad-platform/scripts/_enrich_player_status.py
cp -f /tmp/ReplayViewer.tsx /var/www/bb-squad-platform/src/components/ReplayViewer.tsx
cp -f /tmp/replayMapIcons.ts /var/www/bb-squad-platform/src/lib/replayMapIcons.ts
cp -f /tmp/globals.css /var/www/bb-squad-platform/src/app/globals.css
cd /var/www/bb-squad-platform
npm run build
pm2 restart bb-squad --update-env
echo DONE
