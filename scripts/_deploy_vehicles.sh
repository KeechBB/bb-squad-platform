#!/bin/bash
set -euo pipefail
python3 /tmp/_enrich_vehicles.py
python3 - <<'PY'
import json
from pathlib import Path
d=json.loads(Path('/var/www/bb-squad-platform/data/replays/bb_20261213_232238_Narva_AAS_v1.json').read_text())
for v in d['tracks']['vehicles']:
    print(v['label'], 'samples', len(v['samples']), 'hp0', (v.get('health') or [{}])[0], 'seats', [s['label'] for s in v.get('seats') or []])
PY
cp -f /tmp/ReplayViewer.tsx /var/www/bb-squad-platform/src/components/ReplayViewer.tsx
cp -f /tmp/replayTypes.ts /var/www/bb-squad-platform/src/lib/replayTypes.ts
cp -f /tmp/replayMapIcons.ts /var/www/bb-squad-platform/src/lib/replayMapIcons.ts
cd /var/www/bb-squad-platform
npm run build
pm2 restart bb-squad --update-env
echo DONE
