#!/usr/bin/env bash
set -euo pipefail
umask 077
cd /opt/personal-health-hub
out=/var/backups/health
tmp=$(mktemp "$out/.pending.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
# The age identity never resides on the application server.
docker compose -p hub-stand -f infra/stand/compose.yaml --env-file /etc/health/runtime.env \
  exec -T postgres pg_dump -Fc -U hub_admin hub |
  age -R /etc/health/recipients >"$tmp"
test -s "$tmp"
name="$(date -u +%Y%m%dT%H%M%SZ).dump.age"
cd "$out"
mv -n "$tmp" "$name"
test ! -e "$tmp"
sha256sum "$name" >"$name.sha256"
# Fixed, independently provisioned append-only remote.
rclone copyto --immutable "$name" "health-vault:hub/$name"
rclone copyto --immutable "$name.sha256" "health-vault:hub/$name.sha256"
rclone cat "health-vault:hub/$name" | cmp - "$name"
rclone cat "health-vault:hub/$name.sha256" | cmp - "$name.sha256"
