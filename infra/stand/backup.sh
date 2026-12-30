#!/usr/bin/env bash
set -euo pipefail
umask 077
cd /opt/personal-health-hub
out=/var/backups/health
[[ ! -L $out && $(stat -c '%u:%a' "$out") == "$(id -u):700" ]]
tmp=$(mktemp -d "$out/.pending.XXXXXXXX")
name="$(date -u +%Y%m%dT%H%M%SZ).dump.age"
trap 'rm -f -- "$tmp/$name" "$tmp/$name.sha256"; rmdir "$tmp"' EXIT
# Keep the decryption identity separate. No network destination.
docker compose -p hub-stand -f infra/stand/compose.yaml --env-file /etc/health/runtime.env \
  exec -T postgres pg_dump -Fc -U hub_admin hub |
  age -R /etc/health/recipients >"$tmp/$name"
test -s "$tmp/$name"
(cd "$tmp" && sha256sum "$name" >"$name.sha256")
cd "$out"
# No-clobber links on the same filesystem. Only a complete pair is usable.
[[ ! -e $name.sha256 && ! -L $name.sha256 ]]
ln -T "$tmp/$name" "$name"
ln -T "$tmp/$name.sha256" "$name.sha256"
sync -f "$out"
sha256sum "$name" | cmp - "$name.sha256"
