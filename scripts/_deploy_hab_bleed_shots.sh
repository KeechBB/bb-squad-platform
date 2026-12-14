#!/bin/bash
set -euo pipefail
python3 /tmp/_enrich_hab_bleed_shots.py
cp -f /tmp/_enrich_hab_bleed_shots.py /var/www/bb-squad-platform/scripts/_enrich_hab_bleed_shots.py
cp -f /tmp/ReplayViewer.tsx /var/www/bb-squad-platform/src/components/ReplayViewer.tsx
cp -f /tmp/replayMapIcons.ts /var/www/bb-squad-platform/src/lib/replayMapIcons.ts
cp -f /tmp/replayTypes.ts /var/www/bb-squad-platform/src/lib/replayTypes.ts
cd /var/www/bb-squad-platform
npm run build
pm2 restart bb-squad --update-env || pm2 restart bb-squad
echo DONE
