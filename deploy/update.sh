#!/usr/bin/env bash
# ProctorExam — install the latest version from GitHub and restart (keeps settings and data).
#   sudo bash /opt/proctorexam/deploy/update.sh
set -euo pipefail
APP="/opt/proctorexam"; SVC_USER="proctor"
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo"; exit 1; }
git -C "$APP" pull --ff-only
chown -R "$SVC_USER:$SVC_USER" "$APP"
sudo -u "$SVC_USER" bash -c "cd '$APP' && npm ci --prefix server --omit=dev --no-audit --no-fund && npm ci --prefix client --no-audit --no-fund && npm run build --prefix client"
systemctl restart proctorexam
sleep 5; curl -fsS http://127.0.0.1:5000/api/health >/dev/null && echo "Updated and running." || journalctl -u proctorexam -n 40 --no-pager
