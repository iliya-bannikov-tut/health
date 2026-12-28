#!/bin/sh
set -eu
[ -n "${SSH_ORIGINAL_COMMAND:-}" ]
[ "$(printf %s "$SSH_ORIGINAL_COMMAND" | wc -l)" -eq 0 ]
printf '%s\n' "$SSH_ORIGINAL_COMMAND" | sudo -n -u health-runtime -- /usr/local/libexec/health-release
