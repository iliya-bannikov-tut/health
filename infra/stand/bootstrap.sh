#!/bin/bash
# One-time operator actions only. Never expose through SSH or sudoers.
set -Eeuo pipefail
umask 022
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
trap 'echo "Setup stopped at line $LINENO" >&2' ERR
[[ $EUID == 0 && -z ${GITHUB_ACTIONS:-} ]] || exit 64
u=health-runtime
uid=$(id -u "$u")
p=/opt/personal-health-hub
s=$p/infra/stand
home=/var/lib/$u
run=/run/user/$uid
as_user() {
  runuser -u "$u" -- env -i HOME="$home" PATH="$p/bin:/usr/bin:/bin" \
    XDG_RUNTIME_DIR="$run" DOCKER_HOST="unix://$run/docker.sock" "$@"
}
[[ $uid -ge 1000 && $(id -Gn "$u") == "$u" && ! -e /etc/health/approval ]]
case ${1:-} in
stage)
  [[ $# == 2 && $(stat -c %u:%a "$p") == 0:755 && ! -L $p ]]
  for path in /etc/health "$p/infra" /var/lib/health-releases /var/lib/health-acme; do
    [[ ! -e $path && ! -L $path ]]
  done
  python3 -B infra/stand/prepare.py "$2" private
  install -d -m750 -g "$u" /etc/health
  install -m640 -g "$u" private/{hostname,runtime.env} /etc/health/
  install -m600 private/{acme,https}.conf /etc/health/
  install -d -m700 -o "$u" /var/lib/health-releases
  install -d -m755 /var/lib/health-acme/.well-known/acme-challenge "$s"
  find infra/stand -maxdepth 1 -type f -exec install -m644 -t "$s" {} +
  install -m755 infra/init.sh "$p/infra/"
  install -d -m700 /etc/health/original
  cp -a /usr/local/libexec/health-{forced,release} /etc/health/original/
  for pair in forced:forced entry:release; do
    dst=/usr/local/libexec/health-${pair#*:}
    install -m755 "$s/${pair%:*}.sh" "$dst.new"
    mv -T "$dst.new" "$dst"
  done
  forced() { runuser -u health-deploy -- env SSH_ORIGINAL_COMMAND="$1" /usr/local/libexec/health-forced; }
  [[ $(forced status) == uninitialized ]]
  forced id && exit 1 || test "$?" = 64
  forced backup && exit 1 || test "$?" = 69
  echo 'Restricted handler verified'
  ;;
runtime)
  [[ $# == 2 && $2 == /var/tmp/hub.* && $(stat -c %u:%a "$2") == 0:700 ]]
  src=$2/staging/usr
  [[ ! -e $p/bin && ! -e /run/docker.sock && ! -e $run/docker.sock ]]
  install -d -m750 -g "$u" "$p/bin"
  install -m755 "$src"/bin/{docker,dockerd,docker-init,docker-proxy,containerd,containerd-shim-runc-v2,runc} "$p/bin/"
  install -m755 "$src/libexec/docker/cli-plugins/docker-compose" "$p/bin/"
  as_user mkdir -p "$home/.docker/cli-plugins" "$home/.config/systemd/user"
  as_user ln -s "$p/bin/docker-compose" "$home/.docker/cli-plugins/docker-compose"
  as_user cp "$s"/health-backup.{service,timer} "$home/.config/systemd/user/"
  mkdir "/etc/systemd/system/user@$uid.service.d" "/etc/systemd/system/user-$uid.slice.d"
  printf '[Service]\nDelegate=cpu cpuset io memory pids\n' >"/etc/systemd/system/user@$uid.service.d/health.conf"
  printf '[Slice]\nCPUQuota=125%%\nMemoryMax=2G\nTasksMax=768\n' >"/etc/systemd/system/user-$uid.slice.d/health.conf"
  as_user tee "$home/.config/systemd/user/docker.service" >/dev/null <<EOF
[Unit]
Description=Health rootless engine
[Service]
Environment=PATH=$p/bin:/usr/sbin:/usr/bin:/bin
ExecStart=/usr/bin/rootlesskit --state-dir=%t/dockerd-rootless --net=slirp4netns --disable-host-loopback --port-driver=builtin --copy-up=/etc --copy-up=/run --propagation=rslave /usr/bin/env _DOCKERD_ROOTLESS_CHILD=1 $p/bin/dockerd --rootless --host=unix://%t/docker.sock --exec-opt native.cgroupdriver=systemd
Delegate=yes
Restart=on-failure
RestartSec=10
[Install]
WantedBy=default.target
EOF
  systemctl daemon-reload
  loginctl enable-linger "$u"
  for i in {1..20}; do [[ -S $run/bus ]] && break; sleep 1; done
  as_user systemctl --user daemon-reload
  as_user systemctl --user enable --now docker.service
  for i in {1..20}; do as_user docker info >/dev/null 2>&1 && break; sleep 1; done
  as_user docker compose version
  [[ $(as_user docker info --format '{{.CgroupVersion}}:{{.CgroupDriver}}') == 2:systemd ]]
  as_user docker info --format '{{json .SecurityOptions}}' | grep -F name=rootless
  systemctl show "user-$uid.slice" -p CPUQuotaPerSecUSec -p MemoryMax -p TasksMax
  ;;
edge)
  h=$(cat /etc/health/hostname)
  [[ $h == health.* && $# == 1 ]]
  site=/etc/nginx/sites-enabled/zz-health.conf
  web=/var/lib/health-acme
  [[ ! -e $site && ! -L $site && ! -e /etc/letsencrypt/live/$h ]]
  code() { curl --max-time 10 -sS -o /dev/null -w '%{http_code}' "$1"; }
  parent() { [[ $(code "https://${h#*.}/") == 200 ]]; }
  apply() {
    install -m644 "$1" /etc/nginx/.health-next
    mv -T /etc/nginx/.health-next "$site"
    nginx -t && systemctl reload nginx || return 1
    sleep 2
    parent
  }
  parent
  nginx -t
  probe=$(mktemp "$web/.well-known/acme-challenge/check.XXXXXXXX")
  echo verified >"$probe"
  chmod 644 "$probe"
  trap 'unlink "$probe"' EXIT
  trap 'trap - ERR; echo "Reverting health vhost at $LINENO"; rm -f "$site"; nginx -t && systemctl reload nginx' ERR
  apply /etc/health/acme.conf
  test "$(curl -fsS --max-time 10 "http://$h/.well-known/acme-challenge/${probe##*/}")" = verified
  test "$(code "http://$h/login")" = 404
  certbot certonly --non-interactive --webroot -w "$web" -d "$h" --cert-name "$h" --deploy-hook 'nginx -t && systemctl reload nginx'
  sed 's@proxy_pass http://127.0.0.1:13461;@return 503;@' /etc/health/https.conf >/etc/health/closed.conf
  test "$(grep -c proxy_pass /etc/health/closed.conf || true)" = 0
  apply /etc/health/closed.conf
  test "$(code "https://$h/login")" = 503
  test "$(code "https://$h/ready")" = 404
  echo 'TLS closed, parent healthy'
  ;;
*) exit 64 ;;
esac
