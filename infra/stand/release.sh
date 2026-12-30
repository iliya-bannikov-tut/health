#!/usr/bin/env bash
# Called with empty environment except HOME, PATH, XDG_RUNTIME_DIR, DOCKER_HOST.
set -euo pipefail
umask 077
[[ $# == 0 ]] || exit 64
IFS= read -r request || exit 64
case "$request" in
status|backup|restart)
  cd /opt/personal-health-hub
  state=/var/lib/health-releases
  exec 9>"$state/lock"
  flock -n 9 || exit 75
  if [[ ! -f $state/current ]]; then
    [[ $request == status ]] || exit 69
    echo uninitialized
    exit 0
  fi
  current=$(cat "$state/current")
  [[ $current =~ ^[a-f0-9]{40}\ sha256:[a-f0-9]{64}$ ]] || exit 65
  export HUB_IMAGE="ghcr.io/iliya-bannikov-tut/health@${current#* }"
  [[ $(docker info --format '{{.CgroupVersion}}:{{.CgroupDriver}}') == 2:systemd ]]
  docker info --format '{{range .SecurityOptions}}{{println .}}{{end}}' | grep -Fx 'name=rootless' >/dev/null
  service() { docker compose -p hub-stand -f infra/stand/compose.yaml --env-file /etc/health/runtime.env "$@"; }
  if [[ $request == backup ]]; then
    bash infra/stand/backup.sh >/dev/null
    echo 'backup ok'
  else
    if [[ $request == restart ]]; then
      service restart --no-deps api worker >/dev/null
    fi
    for name in api worker; do
      cid=$(service ps -q "$name")
      [[ $cid =~ ^[a-f0-9]{64}$ ]] || exit 69
      for _ in {1..30}; do
        [[ $(docker inspect --format '{{.State.Health.Status}}' "$cid") == healthy ]] && break
        sleep 2
      done
      [[ $(docker inspect --format '{{.State.Health.Status}}' "$cid") == healthy ]] || exit 69
    done
    curl -fsS --max-time 5 http://127.0.0.1:13461/ready | grep -q '"ok"'
    if [[ $request == status ]]; then echo ready; else echo 'restart ok'; fi
  fi
  exit 0 ;;
esac
[[ $request =~ ^(deploy|rollback)\ ([a-f0-9]{40})\ (sha256:[a-f0-9]{64})$ ]] || exit 64
action=${BASH_REMATCH[1]}
sha=${BASH_REMATCH[2]}
digest=${BASH_REMATCH[3]}
cd /opt/personal-health-hub
state=/var/lib/health-releases
exec 9>"$state/lock"
flock -n 9 || exit 75
old=none
if [[ -f $state/current ]]; then
  old=$(cat "$state/current")
  [[ $old =~ ^[a-f0-9]{40}\ sha256:[a-f0-9]{64}$ ]]
fi
# Operator opt-in delegates compatible transitions to the protected production job.
policy=/etc/health/production-policy
delegated() {
  [[ -f $policy && ! -L $policy && $(stat -c '%u:%a' "$policy") == 0:640 &&
     $(cat "$policy") == protected-main-v1 ]]
}
via_ci=0
if delegated; then
  via_ci=1
  if [[ $action == deploy ]]; then
    IFS= read -r -t 15 -n 4096 credential || exit 64
    [[ $credential =~ ^[A-Za-z0-9_.-]{20,4095}$ ]] || exit 64
  fi
fi
approval() {
  if (( via_ci )); then delegated; return; fi
  read -r until approved </etc/health/approval || return 1
  [[ $until =~ ^[0-9]{10}$ && $approved == "$request from $old compatible" ]] || return 1
  now=$(date +%s)
  (( now < until && until <= now + 1800 ))
}
approval
if [[ $action == rollback ]]; then
  [[ $(cat "$state/previous") == "$sha $digest" ]]
fi
(( $(nproc) >= 2 ))
awk '/MemAvailable:/{ok=$2>=2097152} END{exit !ok}' /proc/meminfo
awk -v limit="$(nproc)" '{exit !($2<=limit-1.25)}' /proc/loadavg
[[ $(docker info --format '{{.CgroupVersion}}:{{.CgroupDriver}}') == 2:systemd ]]
docker info --format '{{range .SecurityOptions}}{{println .}}{{end}}' | grep -Fx 'name=rootless' >/dev/null
if [[ $old != none ]]; then
  prior="ghcr.io/iliya-bannikov-tut/health@${old#* }"
  [[ $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$prior") == "${old%% *}" ]]
fi
disk=$(docker info --format '{{.DockerRootDir}}')
[[ -d $disk ]]
capacity() {
  local path
  for path in "$disk" /var/backups/health; do
    df -Pm "$path" | awk -v need="$1" 'NR==2{ok=$4>=need} END{exit !ok}'
    df -Pi "$path" | awk 'NR==2{ok=$4>0.2*$2} END{exit !ok}'
  done
}
capacity 12288
export HUB_IMAGE="ghcr.io/iliya-bannikov-tut/health@$digest"
stack() { docker compose -p hub-stand -f infra/stand/compose.yaml --env-file /etc/health/runtime.env "$@"; }
db() { stack exec -T postgres psql -XAt -v ON_ERROR_STOP=1 -U hub_admin -d hub -c "$1"; }
ready() {
  stack up -d --no-deps --wait --wait-timeout 90 api worker || return 1
  [[ $(db 'select 1') == 1 ]] || return 1
  curl -fsS --max-time 5 http://127.0.0.1:13461/ready | grep -q '"ok"' || return 1
  curl -fsS --max-time 10 "https://$(cat /etc/health/hostname)/login" | grep -q 'id="login"' || return 1
}
if (( via_ci )); then
  if [[ $action == deploy ]]; then
    (
      auth=$(mktemp -d "$XDG_RUNTIME_DIR/hub-auth.XXXXXXXX")
      trap 'rm -f -- "$auth/config.json"; rmdir "$auth"' EXIT
      printf '%s' "$credential" | docker --config "$auth" login ghcr.io -u iliya-bannikov-tut --password-stdin >/dev/null
      docker --config "$auth" pull "$HUB_IMAGE" >/dev/null
    )
    unset credential
  fi
else
  docker pull "$HUB_IMAGE"
fi
[[ $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$HUB_IMAGE") == "$sha" ]]
approval
if [[ $old == none ]]; then
  stack up -d --wait postgres redis
fi
size=$(db "select pg_database_size('hub')/1048576+1")
[[ $size =~ ^[0-9]+$ ]]
capacity "$((12288+2*size))"
recover() {
  trap - ERR INT TERM HUP
  if [[ $old == none ]]; then
    stack stop api worker
  else
    export HUB_IMAGE="ghcr.io/iliya-bannikov-tut/health@${old#* }"
    ready || { stack stop api worker; exit 71; }
  fi
  exit 70
}
approval
trap recover ERR INT TERM HUP
stack stop api worker
bash infra/stand/backup.sh
approval
capacity "$((12288+2*size))"
if [[ $action == deploy ]]; then stack run --no-deps --rm -T migrate; fi
ready || recover
printf '%s\n' "$old" >"$state/previous.tmp"
mv "$state/previous.tmp" "$state/previous"
printf '%s %s\n' "$sha" "$digest" >"$state/current.tmp"
mv "$state/current.tmp" "$state/current"
trap - ERR INT TERM HUP
echo "healthy $sha"
