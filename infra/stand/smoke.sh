#!/usr/bin/env bash
# Synthetic Linux Actions runner only. Self-issued ephemeral CA, no trust-store edits.
set -euo pipefail
[[ $GITHUB_ACTIONS == true && $1 == hub-test-* ]]
tmp=$(mktemp -d)
project="$1-preview"
export HUB_IMAGE="$1-app:dev" HUB_HOST=hub.example.org:19443
export XDG_DATA_HOME="$tmp/data" XDG_CONFIG_HOME="$tmp/config"
# A test-only observer reports fixed failure stages, never inputs or exceptions.
docker run --rm --network none --entrypoint cat "$HUB_IMAGE" /hub/apps/api/passkey.js |
  sed '/"\/v1\/auth\/verify"/,/"\/v1\/auth\/logout"/{
    /const parsed = assertion.safeParse/a\            console.info("challenge and schema", Boolean(expectedChallenge), parsed.success, parsed.success ? "ok" : parsed.error.issues.map(e => [e.path.join("."), e.code]).join(";"));
    /const token = await sessions.create/i\            console.info("signature accepted");
    /const result = await verifyAuthenticationResponse/i\            console.info("identity accepted");
  }' >"$tmp/passkey.js"
chmod 644 "$tmp/passkey.js"
printf 'services:\n  api:\n    volumes: ["%s/passkey.js:/hub/apps/api/passkey.js:ro"]\n' "$tmp" >"$tmp/observe.yaml"
stack() { docker compose --env-file .env.example -p "$project" -f infra/stand/compose.yaml -f "$tmp/observe.yaml" "$@"; }
cleanup() {
  if [[ -n ${chrome:-} ]]; then kill "$chrome" || true; fi
  if [[ -n ${proxy:-} ]]; then kill "$proxy" || true; fi
  stack logs api | grep -E "challenge and schema|signature accepted|identity accepted|rejected stage" || true
  stack down -v
  rm -rf -- "$tmp"
}
trap cleanup EXIT
export PATH="$tmp/usr/bin:$PATH"
sudo apt-get update -qq
(cd "$tmp"; apt-get download age caddy; for file in *.deb; do dpkg-deb -x "$file" .; done)
stack up --wait -d postgres redis
stack run --rm -T migrate
code=$(stack exec -T postgres psql -XqAt -U hub_admin -d hub -v owner="$WORKER_OWNER_ID" <infra/stand/issue.sql)
stack up --wait -d api worker
{
  printf '{\n admin off\n skip_install_trust\n auto_https disable_redirects\n}\n'
  sed '1a\    bind 127.0.0.1\n    tls internal' infra/stand/Caddyfile
} >"$tmp/Caddyfile"
caddy validate --config "$tmp/Caddyfile"
caddy run --config "$tmp/Caddyfile" >"$tmp/caddy.log" 2>&1 &
proxy=$!
ca="$tmp/data/caddy/pki/authorities/local/root.crt"
get() {
  curl --noproxy '*' --max-time 5 --resolve "$HUB_HOST:127.0.0.1" --cacert "$ca" -sS "https://$HUB_HOST/$1" "${@:2}"
}
for i in {1..30}; do
  if get login -f 2>/dev/null | grep -q 'id="login"'; then break; fi
  sleep 1
done
get login -f | grep -q 'id="login"'
get manifest.webmanifest -f | grep -q standalone
test "$(get ready -o /dev/null -w '%{http_code}')" = 404
test "$(get v1/health/batches -o /dev/null -w '%{http_code}')" = 404
pin=$(openssl s_client -connect 127.0.0.1:19443 -servername hub.example.org </dev/null 2>/dev/null |
  openssl x509 -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64)
for attempt in 1 2; do
profile="$tmp/browser-$attempt"
google-chrome --headless --disable-dev-shm-usage --disable-gpu --no-first-run --no-proxy-server --disable-background-networking \
  --user-data-dir="$profile" --remote-debugging-port=0 --ignore-certificate-errors-spki-list="$pin" \
  --host-resolver-rules="MAP hub.example.org 127.0.0.1" about:blank >"$tmp/chrome.log" 2>&1 &
chrome=$!
for i in {1..150}; do
  if [[ -s "$profile/DevToolsActivePort" ]]; then break 2; fi
  kill -0 "$chrome" 2>/dev/null || break
  sleep .2
done
kill "$chrome" 2>/dev/null || true
done
if [[ ! -s "$profile/DevToolsActivePort" ]]; then
  grep -Ei 'fatal|ERROR|permission denied' "$tmp/chrome.log" | head -5
  exit 1
fi
TEST_CODE="$code" timeout 55 node infra/stand/phone.mjs "$profile/DevToolsActivePort"
age-keygen -o "$tmp/key" 2>/dev/null
age-keygen -y "$tmp/key" >"$tmp/public"
stack exec -T postgres pg_dump -Fc -U hub_admin hub | age -R "$tmp/public" >"$tmp/snapshot.age"
stack exec -T postgres createdb -U hub_admin hub_restore
age -d -i "$tmp/key" "$tmp/snapshot.age" |
  stack exec -T postgres pg_restore --single-transaction --exit-on-error -U hub_admin -d hub_restore
test "$(stack exec -T postgres psql -U hub_admin -d hub_restore -Atc 'select count(*) from owner_keys where credential is not null')" = 1
echo 'Encrypted backup restored into a distinct DB'
