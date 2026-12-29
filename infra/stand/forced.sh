#!/bin/bash
set -eu
export PATH=/usr/bin:/bin LC_ALL=C
cmd=${SSH_ORIGINAL_COMMAND:-}
case "$cmd" in
  status|backup|restart) ;;
  *) [[ $cmd =~ ^(deploy|rollback)\ [a-f0-9]{40}\ sha256:[a-f0-9]{64}$ ]] || exit 64 ;;
esac
printf '%s\n' "$cmd" | sudo -n -u health-runtime -- /usr/local/libexec/health-release
