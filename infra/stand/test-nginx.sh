#!/usr/bin/env bash
# Isolated, unprivileged instance on the synthetic Actions runner.
set -euo pipefail
trap 'echo "Nginx probe failed at line $LINENO" >&2' ERR
[[ $GITHUB_ACTIONS == true && $1 == /tmp/* ]]
dir="$1/health-nginx"
mkdir -m 700 "$dir"
bash -n infra/stand/bootstrap.sh
if bash infra/stand/bootstrap.sh invalid; then exit 1; fi
python3 -B infra/stand/test-prepare.py
python3 -B infra/stand/prepare.py hub.example.org "$dir/staged"
cmp "$dir/staged/https.conf" infra/stand/nginx.conf
echo 'Private staging and refusal to overwrite credentials passed'
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 \
  -subj /CN=hub.example.org -addext subjectAltName=DNS:hub.example.org \
  -keyout "$dir/privkey.pem" -out "$dir/fullchain.pem" 2>/dev/null
{
  echo 'pid nginx.pid; error_log stderr; events {} http {'
  echo 'access_log off; client_body_temp_path body; proxy_temp_path proxy;'
  echo 'fastcgi_temp_path fastcgi; scgi_temp_path scgi; uwsgi_temp_path uwsgi;'
  echo 'server { listen 127.0.0.1:19443 ssl default_server; ssl_reject_handshake on; return 421; }'
  sed -e 's/listen 443 ssl/listen 127.0.0.1:19443 ssl/' \
      -e 's/listen 80;/listen 127.0.0.1:18080;/' \
      -e "s|/etc/letsencrypt/live/hub.example.org|$dir|g" infra/stand/nginx.conf
  echo '}'
} >"$dir/test.conf"
nginx_bin="$1/usr/sbin/nginx"
{
  echo 'pid nginx.pid; error_log stderr; events {} http {'
  echo 'access_log off; client_body_temp_path body; proxy_temp_path proxy;'
  echo 'fastcgi_temp_path fastcgi; scgi_temp_path scgi; uwsgi_temp_path uwsgi;'
  sed 's/listen 80;/listen 127.0.0.1:18080;/' "$dir/staged/acme.conf"
  echo '}'
} >"$dir/http.conf"
"$nginx_bin" -e stderr -p "$dir/" -c http.conf -t
"$nginx_bin" -e stderr -p "$dir/" -c test.conf -t
"$nginx_bin" -e stderr -p "$dir/" -c test.conf -g 'daemon off;' &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
probe() {
  curl --noproxy '*' --max-time 5 --resolve hub.example.org:19443:127.0.0.1 \
    --cacert "$dir/fullchain.pem" -sS "https://hub.example.org:19443/$1" "${@:2}"
}
probe login --retry 3 --retry-connrefused -f -D "$dir/headers" | grep -q 'id="login"'
grep -qi '^Cache-Control: no-store' "$dir/headers"
probe manifest.webmanifest -f | grep -q standalone
for path in ready v1/health/batches v1/auth/gmail/start v1/settings-extra v1/sources/private; do
  test "$(probe "$path" -o /dev/null -w '%{http_code}')" = 404
done
test "$(probe login -H 'Host: other.example.org' -o /dev/null -w '%{http_code}')" = 421
test "$(probe '' -o /dev/null -w '%{http_code}')" = 303
head -c 32769 /dev/zero >"$dir/large"
test "$(probe v1/auth/enroll --data-binary "@$dir/large" -o /dev/null -w '%{http_code}')" = 413
echo 'Nginx TLS, host, routing and size checks passed'
