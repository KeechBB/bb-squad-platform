#!/usr/bin/env bash
# Ensure CRON_SECRET exists in platform .env. Never prints the secret.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV="$ROOT/.env"
touch "$ENV"
if grep -qE '^CRON_SECRET=.+' "$ENV"; then
  echo "==> CRON_SECRET already set"
  exit 0
fi
SECRET="$(python3 - <<'PY'
import secrets
print(secrets.token_urlsafe(32))
PY
)"
if grep -qE '^CRON_SECRET=' "$ENV"; then
  python3 - "$ENV" "$SECRET" <<'PY'
import pathlib, sys
path = pathlib.Path(sys.argv[1])
secret = sys.argv[2]
lines = path.read_text(encoding="utf-8").splitlines()
out = []
done = False
for line in lines:
    if line.startswith("CRON_SECRET="):
        out.append("CRON_SECRET=" + secret)
        done = True
    else:
        out.append(line)
if not done:
    out.append("CRON_SECRET=" + secret)
path.write_text("\n".join(out) + "\n", encoding="utf-8")
PY
else
  printf '\nCRON_SECRET=%s\n' "$SECRET" >> "$ENV"
fi
chmod 600 "$ENV" || true
echo "==> CRON_SECRET created"
