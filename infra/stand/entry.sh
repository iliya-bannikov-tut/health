#!/bin/sh
set -eu
uid=$(id -u health-runtime)
test "$(id -u)" = "$uid"
exec env -i HOME=/var/lib/health-runtime PATH=/opt/personal-health-hub/bin:/usr/local/bin:/usr/bin:/bin \
  XDG_RUNTIME_DIR="/run/user/$uid" DOCKER_HOST="unix:///run/user/$uid/docker.sock" \
  /bin/bash /opt/personal-health-hub/infra/stand/release.sh
