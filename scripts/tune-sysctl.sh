#!/usr/bin/env bash
# Linux limits for tens of thousands of live connections (architecture.md §11.2). Run once as root
# on server-1 (Stage A), or on the lb and app servers (Stage B), then restart Docker or reboot.
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "run this as root: sudo $0" >&2; exit 1; }

cat >/etc/sysctl.d/90-krikbuzz.conf <<'CONF'
fs.file-max = 2097152
fs.nr_open = 2097152
net.core.somaxconn = 65535
net.ipv4.tcp_max_syn_backlog = 65535
net.ipv4.ip_local_port_range = 1024 65535
net.ipv4.tcp_tw_reuse = 1
net.ipv4.tcp_fin_timeout = 15
net.core.netdev_max_backlog = 65535
# The firewall remembers every connection: at 100k fans Caddy has two for each.
net.netfilter.nf_conntrack_max = 1048576
# Redis can then save its data in the background even when memory is nearly full.
vm.overcommit_memory = 1
CONF

# nf_conntrack_max only exists once this module is loaded.
echo nf_conntrack >/etc/modules-load.d/krikbuzz.conf
modprobe nf_conntrack
sysctl -q -p /etc/sysctl.d/90-krikbuzz.conf

# Open files: each connection is one. For people logged in, and for Docker (which runs Caddy).
cat >/etc/security/limits.d/90-krikbuzz.conf <<'CONF'
* soft nofile 1048576
* hard nofile 1048576
root soft nofile 1048576
root hard nofile 1048576
CONF
mkdir -p /etc/systemd/system/docker.service.d
printf '[Service]\nLimitNOFILE=1048576\n' >/etc/systemd/system/docker.service.d/90-krikbuzz.conf
systemctl daemon-reload

echo "Done. Restart Docker (or reboot) before the app takes visitors: systemctl restart docker"
