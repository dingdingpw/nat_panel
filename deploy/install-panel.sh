#!/usr/bin/env bash
set -euo pipefail

INSTALL_DIR="/opt/xiaoji"
SERVICE_FILE="/etc/systemd/system/nat-lxc-panel.service"

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run as root." >&2
  exit 1
fi

cd "$INSTALL_DIR"
npm install --omit=dev

cp deploy/nat-lxc-panel.service "$SERVICE_FILE"
systemctl daemon-reload
systemctl enable --now nat-lxc-panel
systemctl status nat-lxc-panel --no-pager
