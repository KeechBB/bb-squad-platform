#!/bin/bash
# Install / refresh PB1 watchdog cron on the VPS.
set -euo pipefail
cat >/etc/cron.d/bb-pb1-watchdog <<'EOF'
CRON_TZ=Europe/Moscow
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
# PB1 down→restart + Fatal alert + nightly Squad DS update if empty
* * * * * root flock -n /tmp/bb-pb1-watchdog.lock cd /var/www/bb-squad-platform/scripts && /var/www/bb-squad-platform/scripts/.venv-collector/bin/python bb_pb1_watchdog.py >>/var/log/bb-pb1-watchdog.log 2>&1
EOF
chmod 644 /etc/cron.d/bb-pb1-watchdog
echo "installed /etc/cron.d/bb-pb1-watchdog"
