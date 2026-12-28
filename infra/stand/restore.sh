#!/usr/bin/env bash
# Only on the isolated recovery host, never against a running application.
set -euo pipefail
umask 077
[[ $# == 1 && $1 =~ ^[0-9]{8}T[0-9]{6}Z\.dump\.age$ ]]
[[ -f /etc/health/isolated-restore ]]
unset PGHOSTADDR PGSERVICE PGOPTIONS
export PGHOST=/run/health-restore PGUSER=hub_admin PGPORT=5432
sha256sum "$1" | cmp - "$1.sha256"
# Reject an unreadable archive before allocating a recovery database.
age -d -i /run/health-restore/identity "$1" | pg_restore --file=/dev/null
createdb --template=template0 hub_restore
age -d -i /run/health-restore/identity "$1" |
  pg_restore --single-transaction --exit-on-error -d hub_restore
psql -X -v ON_ERROR_STOP=1 -d hub_restore -f "$(dirname "$0")/sanitize.sql"
