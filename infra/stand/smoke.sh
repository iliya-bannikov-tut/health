#!/usr/bin/env bash
# Synthetic Linux Actions runner only. Self-issued ephemeral CA, no trust-store edits.
set -euo pipefail
[[ $GITHUB_ACTIONS == true && $1 == hub-test-* ]]
tmp=$(mktemp -d)
project="$1-preview"
export HUB_IMAGE="$1-app:dev" HUB_HOST=hub.example.org:19443
export XDG_DATA_HOME="$tmp/data" XDG_CONFIG_HOME="$tmp/config"
stack() { docker compose --env-file .env.example -p "$project" -f infra/stand/compose.yaml "$@"; }
cleanup() {
  if [[ -n ${chrome:-} ]]; then kill "$chrome" || true; fi
  if [[ -n ${proxy:-} ]]; then kill "$proxy" || true; fi
  stack down -v
  rm -rf -- "$tmp"
}
trap cleanup EXIT
export PATH="$tmp/usr/bin:$PATH"
sudo apt-get update -qq
(cd "$tmp"; apt-get download age caddy nginx; for file in *.deb; do dpkg-deb -x "$file" .; done)
stack up --wait -d postgres redis
stack run --rm -T migrate
code=$(stack exec -T postgres psql -XqAt -U hub_admin -d hub -v owner="$WORKER_OWNER_ID" <infra/stand/issue.sql)
stack up --wait -d api worker
bash infra/stand/test-nginx.sh "$tmp"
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
age -d -i "$tmp/key" "$tmp/snapshot.age" |
  stack exec -T postgres pg_restore --file=/dev/null
head -c 128 "$tmp/snapshot.age" >"$tmp/truncated.age"
if age -d -i "$tmp/key" "$tmp/truncated.age" >/dev/null 2>&1; then exit 1; fi
echo 'Archive preflight and rejection of truncated ciphertext passed'
stack exec -T postgres createdb -U hub_admin hub_restore
age -d -i "$tmp/key" "$tmp/snapshot.age" |
  stack exec -T postgres pg_restore --single-transaction --exit-on-error -U hub_admin -d hub_restore
test "$(stack exec -T postgres psql -U hub_admin -d hub_restore -Atc 'select count(*) from owner_keys where credential is not null')" = 1
echo 'Encrypted backup restored into a distinct DB'
stack exec -T postgres psql -X -U hub_admin -d hub_restore -v ON_ERROR_STOP=1 <infra/stand/sanitize.sql
test "$(stack exec -T postgres psql -U hub_admin -d hub_restore -Atc 'select count(*) from owner_keys where credential is not null or ticket is not null')" = 0
echo 'Restored database requires fresh owner verification'

# Rehearse production scripts on this disposable Compose project only.
mkdir -m 700 "$tmp/out" "$tmp/recovery"
sed -e "s|/opt/personal-health-hub|$PWD|g;s|/var/backups/health|$tmp/out|g" \
    -e "s|/etc/health/recipients|$tmp/public|g;s|/etc/health/runtime.env|.env.example|g" \
    -e "s|-p hub-stand |-p $project |g" \
    infra/stand/backup.sh >"$tmp/backup.sh"
if grep -Eq 'rclone|health-vault:|/etc/health/|/var/backups/health|-p hub-stand ' "$tmp/backup.sh"; then exit 1; fi
chmod 755 "$tmp/out"
if bash "$tmp/backup.sh"; then exit 1; fi
chmod 700 "$tmp/out"
bash "$tmp/backup.sh"
archives=("$tmp"/out/*.dump.age)
test "${#archives[@]}" = 1
name=$(basename "${archives[0]}")
test -s "$tmp/out/$name"
test "$(stat -c %a "$tmp/out/$name")" = 600
test "$(stat -c %a "$tmp/out/$name.sha256")" = 600
(cd "$tmp/out" && sha256sum -c "$name.sha256" >/dev/null)
sed "s/^name=.*/name=$name/" "$tmp/backup.sh" >"$tmp/collision.sh"
if bash "$tmp/collision.sh"; then exit 1; fi
test -z "$(find "$tmp/out" -name '.pending.*' -print -quit)"
echo 'Local encrypted backup, permissions and collision checks passed'

stack exec -T postgres psql -U hub_admin -d hub -v ON_ERROR_STOP=1 \
  -c 'ALTER DATABASE hub_restore RENAME TO hub_restore_control'
cid=$(stack ps -q postgres)
[[ $cid =~ ^[a-f0-9]{64}$ ]]
# Run PostgreSQL tools inside the test container, using its Unix socket.
sed -e "s|/etc/health/isolated-restore|$tmp/recovery/marker|g;s|/run/health-restore/identity|$tmp/key|g" \
    -e "s|pg_restore --|docker exec -i $cid pg_restore -U hub_admin --|g" \
    -e "s|^createdb |docker exec $cid createdb -U hub_admin |" \
    -e "s|^psql |docker exec -i $cid psql -U hub_admin |;s| -f .*sanitize.sql.*| < $PWD/infra/stand/sanitize.sql|" \
    infra/stand/restore.sh >"$tmp/recovery/restore.sh"
(
  cd "$tmp/recovery"
  cp "$tmp/out/$name.sha256" .
  head -c 128 "$tmp/out/$name" >"$name"
  touch marker
  if bash restore.sh "$name" >/dev/null 2>&1; then exit 1; fi
  sha256sum "$name" >"$name.sha256"
  if bash restore.sh "$name" >/dev/null 2>&1; then exit 1; fi
  test "$(docker exec "$cid" psql -U hub_admin -d hub -Atc "select count(*) from pg_database where datname='hub_restore'")" = 0
  cp "$tmp/out/$name" "$tmp/out/$name.sha256" .
  bash restore.sh "$name"
)
test "$(stack exec -T postgres psql -U hub_admin -d hub_restore -Atc 'select count(*) from owner_keys where credential is null and ticket is null')" = 1
test "$(stack exec -T postgres psql -U hub_admin -d hub -Atc 'select count(*) from owner_keys where credential is not null')" = 1
echo 'Recovery script rejected damaged archives and sanitized a separate database'
