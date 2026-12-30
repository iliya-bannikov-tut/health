#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
project="hub-test-$(node -p 'crypto.randomUUID()')"
export WEB_PORT=0
export WORKER_OWNER_ID=00000000-0000-4000-8000-000000000001
# Keep developer overrides and credentials out of this disposable project.
unset OWNER_PASSKEY DB_PASSWORD POSTGRES_PASSWORD REDIS_PASSWORD
stack() { docker compose --env-file .env.example -p "$project" "$@"; }
cleanup() {
  stack down -v --remove-orphans --rmi local
}
trap cleanup EXIT
up() { stack up -d --wait --wait-timeout 70; }
db() { stack exec -T postgres psql -v ON_ERROR_STOP=1 -U hub_admin -d hub -Atc "$1"; }
cache() { stack exec -T redis redis-cli "$@"; }
verify() {
  test "$(db 'select id from restart_probe')" = 42
  test "$(cache get hub:test)" = synthetic
  test "$(cache get hub:worker:heartbeat)" = alive
  local address
  address=$(stack port web 3000)
  [[ $address == 127.0.0.1:* ]]
  curl -fsS "http://$address/ready" | grep -q '"ok"'
  curl -fsS "http://$address/" | grep -q 'Personal Health Hub'
  test "$(curl -s -o /dev/null -w '%{http_code}' "http://$address/sources")" = 404
}
bash infra/stand/check.sh "$project"
stack build
if [[ ${GITHUB_ACTIONS:-} == true ]]; then bash infra/stand/smoke.sh "$project"; fi
stack up -d --wait postgres
stack run --rm -T migrate node --input-type=module <tests/upgrade.mjs
test "$(db 'select count(*) from drizzle.__drizzle_migrations')" = 1
db "insert into users(user_id) values ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
    insert into profiles(user_id) values ('00000000-0000-4000-8000-000000000001')"
stack run --rm -T migrate
stack run --rm -T migrate
test "$(db 'select count(*) from drizzle.__drizzle_migrations')" -ge 15
stack exec -T postgres psql -X -v ON_ERROR_STOP=1 -U hub_admin -d hub <tests/nutrition.sql
stack run --rm --no-deps -T worker node --input-type=module <tests/nutrition-cache.mjs
stack run --rm --no-deps -T worker node --input-type=module <tests/rls.mjs
stack run --rm --no-deps -T worker node --input-type=module <tests/health.mjs
stack run --rm --no-deps -T worker node --input-type=module <tests/daily.mjs
stack up -d --wait redis
# Simulate an existing signed-in owner upgrading from the previous release.
db "insert into owner_keys(user_id,credential,public_key) values ('$WORKER_OWNER_ID','legacy','fixture')"
stack run --rm --no-deps -T api node --input-type=module <tests/auth.mjs
issue() {
  stack exec -T postgres psql -qAt -U hub_admin -d hub -v owner="$WORKER_OWNER_ID" <infra/stand/issue.sql
}
for pass in first recovery; do
  export TEST_CODE=$(issue)
  stack run --rm --no-deps -T -e TEST_CODE api node --input-type=module <tests/enroll.mjs
  unset TEST_CODE
done
db 'create database restored'
stack exec -T postgres pg_dump -U hub_admin -Fc hub |
  stack exec -T postgres pg_restore --exit-on-error -U hub_admin -d restored
test "$(stack exec -T postgres psql -U hub_admin -d restored -Atc 'select cursor from sync_cursors')" = synthetic
echo "Schema upgrade, owner isolation and restore passed"
up
test "$(db "select rolsuper or rolbypassrls from pg_roles where rolname='hub_app'")" = f
db 'create table restart_probe(id int primary key); insert into restart_probe values(42)'
cache set hub:test synthetic
verify
# Keep committed work pending until after the forced interruption.
stack exec -T api node --input-type=module <tests/outbox.mjs
test "$(db "select count(*) from outbox where status='pending'")" = 2
stack stop -t 0 worker redis
db "update outbox set publish_at=now() where status='pending'"
up
for attempt in {1..40}; do
  if test "$(db "select count(*) from outbox where status='pending'")" = 0; then break; fi
  sleep 1
done
test "$(db "select attempts from outbox where status='dead'")" = 3
test "$(db "select count(*) from outbox where status='done'")" = 1
stack exec -T api node --input-type=module <tests/outbox.mjs
test "$(db "select count(*) from audit_events where action='batch.received'")" = 1
echo "Outbox recovery and dead-letter checks passed"
stack restart
up
verify
for service in postgres redis; do
  echo "Testing abrupt stop of $service"
  stack stop -t 0 "$service"
  for app in api web worker; do
    stack exec -T "$app" node -e '
      (async()=>{
        for(const [path,code] of [["health",200],["ready",503]]){
          const r=await fetch("http://127.0.0.1:3000/"+path,{signal:AbortSignal.timeout(5000)});
          if(r.status!==code) throw Error(path+" returned "+r.status)
        }
      })()'
  done
  stack start "$service"
  up
  verify
done
stack down
up
verify
test "$(db "select count(*) from audit_events where action='batch.received'")" = 1
stack exec -T api node --input-type=module <tests/batches.mjs
echo "Persistence and recovery passed"
node tests/apple-fixture.mjs | stack exec -T api node --input-type=module -e "$(cat tests/import.mjs)"
node --max-old-space-size=96 tests/apple-memory.mjs
stack exec -T api node --input-type=module <tests/gmail-web.mjs
stack exec -T worker node --input-type=module <tests/orders.mjs
stack exec -T worker node --input-type=module <tests/mail-scan.mjs
stack exec -T api node --input-type=module <tests/sources.mjs
