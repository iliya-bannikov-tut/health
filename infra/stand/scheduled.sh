#!/usr/bin/env bash
set -euo pipefail
read -r sha digest </var/lib/health-releases/current
[[ $sha =~ ^[a-f0-9]{40}$ && $digest =~ ^sha256:[a-f0-9]{64}$ ]]
export HUB_IMAGE="ghcr.io/iliya-bannikov-tut/health@$digest"
exec bash infra/stand/backup.sh
