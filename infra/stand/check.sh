#!/usr/bin/env bash
set -euo pipefail
python3 infra/stand/test-diagnostics.py
for file in infra/stand/*.sh; do bash -n "$file"; done
export HUB_HOST=hub.example.org HUB_IMAGE="$1-app:dev"
[[ $1 == hub-test-* ]]
stand() { docker compose -p "$1" -f infra/stand/compose.yaml --env-file .env.example config --format json; }
stand "$1" | node -e '
const assert = require("node:assert/strict")
const config = JSON.parse(require("fs").readFileSync(0,"utf8"))
assert.equal(config.networks.data.internal,true)
const {api,worker,postgres,redis} = config.services
assert.equal(JSON.parse(api.environment.OWNER_PASSKEY).managed,true)
assert.equal(api.ports[0].host_ip,"127.0.0.1")
assert.equal(api.ports.length,1)
for (const service of [postgres,redis,worker]) assert(!service.ports)
for (const service of [api,worker,postgres,redis]) {
  assert(service.mem_limit && service.cpus && !service.privileged)
  assert(!JSON.stringify(service).includes("docker.sock"))
}
assert(!api.environment.POSTGRES_PASSWORD && !worker.environment.POSTGRES_PASSWORD)
'
bash infra/stand/simulate.sh
