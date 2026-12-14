#!/bin/bash
set -euo pipefail
cp -f /tmp/capzones.json /var/www/bb-squad-platform/data/replay-maps/capzones.json
cp -f /tmp/replayCapzones.ts /var/www/bb-squad-platform/src/lib/replayCapzones.ts
cp -f /tmp/ReplayViewer.tsx /var/www/bb-squad-platform/src/components/ReplayViewer.tsx
cd /var/www/bb-squad-platform
npm run build
pm2 restart bb-squad --update-env
echo DONE
