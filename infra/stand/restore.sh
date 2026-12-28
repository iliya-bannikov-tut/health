#!/usr/bin/env bash
# Only on the isolated recovery host, never against a running application.
set -euo pipefail
umask 077
[[ $# == 1 && $1 =~ ^[0-9]{8}T[0-9]{6}Z\.dump\.age$ ]]
[[ -f /etc/health/isolated-restore ]]
unset PGHOSTADDR PGSERVICE PGOPTIONS
export PGHOST=/run/health-restore PGUSER=hub_admin PGPORT=5432
sha256sum "$1" | cmp - "$1.sha256"
createdb --template=template0 hub_restore
age -d -i /run/health-restore/identity "$1" |
  pg_restore --single-transaction --exit-on-error -d hub_restore
psql -X -v ON_ERROR_STOP=1 -d hub_restore <<'SQL'
BEGIN;
DELETE FROM owner_sessions;
DELETE FROM device_tokens;
UPDATE owner_keys SET ticket=NULL,deadline=NULL,credential=NULL,public_key=NULL;
DO $$ BEGIN
 IF (SELECT count(*) FROM drizzle.__drizzle_migrations)<13 OR
    EXISTS(SELECT FROM pg_class WHERE relname='owner_keys' AND NOT relforcerowsecurity)
 THEN RAISE EXCEPTION 'schema check failed'; END IF;
END $$;
COMMIT;
SQL
