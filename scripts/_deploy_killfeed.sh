#!/bin/bash
set -euo pipefail
python3 /tmp/_enrich_killfeed.py
cp -f /tmp/ReplayViewer.tsx /var/www/bb-squad-platform/src/components/ReplayViewer.tsx
cp -f /tmp/globals.css /var/www/bb-squad-platform/src/app/globals.css
cp -f /tmp/_enrich_killfeed.py /var/www/bb-squad-platform/scripts/_enrich_killfeed.py
cd /var/www/bb-squad-platform
npm run build
pm2 restart bb-squad --update-env
echo DONE
