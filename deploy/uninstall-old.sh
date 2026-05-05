#!/usr/bin/env bash
set -euo pipefail

systemctl stop nat-lxc-panel 2>/dev/null || true
systemctl disable nat-lxc-panel 2>/dev/null || true
rm -f /etc/systemd/system/nat-lxc-panel.service
systemctl daemon-reload

systemctl stop nat-lxc-agent 2>/dev/null || true
systemctl disable nat-lxc-agent 2>/dev/null || true
rm -f /etc/systemd/system/nat-lxc-agent.service
systemctl daemon-reload

rm -rf /opt/nat-lxc-agent
nft delete table ip nat_panel 2>/dev/null || true

echo "Old panel/agent services removed. Project files are not deleted by this script."
