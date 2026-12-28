#!/usr/bin/env bash
set -euo pipefail
trap 'echo "Simulation failed at line $LINENO" >&2' ERR
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT
cd "$dir"
mkdir state
base=$(cd "$OLDPWD" && pwd)
sed -e "s|/opt/personal-health-hub|$dir|g;s|/var/lib/health-releases|$dir/state|g;s|/etc/health/|$dir/|g" \
    -e 's/^bash infra\/stand\/backup.sh$/echo backup >>events; test ! -f broken/' \
    -e 's|^awk .* /proc/.*|:|' "$base/infra/stand/release.sh" >test.sh
old=$(printf 'a%.0s' {1..40})
new=$(printf 'b%.0s' {1..40})
digest=sha256:$(printf 'c%.0s' {1..64})
other=sha256:$(printf 'd%.0s' {1..64})
echo hub.example.org >hostname
echo "$old $digest" >state/current
echo "$(($(date +%s)+600)) deploy $new $other from $old $digest compatible" >approval
docker() {
  echo "$*" >>events
  case "$1" in
    info) case "$*" in *Cgroup*) echo 2:systemd;; *SecurityOptions*) echo "${mode:-name=rootless}";; *) echo "$PWD";; esac;;
    image) if [[ $* == *"$other" ]]; then echo "$new"; else echo "${priorLabel:-$priorSha}"; fi;;
    compose)
      case "$*" in
        *pg_database_size*) echo 2;;
        *'select 1'*) echo 1;;
      esac;;
  esac
}
nproc() { echo 4; }
df() { printf 'header\nvol 100 1 99999\n'; }
curl() {
  if [[ $HUB_IMAGE == *"$other" && -f fail ]]; then return 1; fi
  echo '"ok" id="login"'
}
export -f docker nproc df curl
export new other priorSha="$old"
for invalid in 'sh' "deploy $old $digest" "deploy $new $other; id" "rollback $old $digest"; do
  if bash test.sh <<<"$invalid"; then exit 1; fi
done
test ! -f events
if mode=rootful bash test.sh <<<"deploy $new $other"; then exit 1; fi
if priorLabel=missing bash test.sh <<<"deploy $new $other"; then exit 1; fi
! grep -q 'stop api worker' events || exit 1
touch broken
rc=0
bash test.sh <<<"deploy $new $other" || rc=$?
test "$rc" = 70
test "$(cat state/current)" = "$old $digest"
if grep -q 'run .*migrate' events; then exit 1; fi
rm broken
: >events
touch fail
rc=0
bash test.sh <<<"deploy $new $other" || rc=$?
test "$rc" = 70
test "$(cat state/current)" = "$old $digest"
test "$(grep -c 'up .*api worker' events)" = 2
test "$(grep -n 'stop api worker' events | head -1 | cut -d: -f1)" -lt "$(grep -n '^backup' events | cut -d: -f1)"
test "$(grep -n '^backup' events | cut -d: -f1)" -lt "$(grep -n 'run .*migrate' events | cut -d: -f1)"
rm fail
bash test.sh <<<"deploy $new $other"
test "$(cat state/current)" = "$new $other"
test "$(cat state/previous)" = "$old $digest"

echo "$(($(date +%s)+600)) rollback $old $digest from $new $other compatible" >approval
: >events
bash test.sh <<<"rollback $old $digest"
test "$(cat state/current)" = "$old $digest"
if grep -q 'run .*migrate' events; then exit 1; fi
echo 'Isolation, missing image, backup failure, HTTP failure and explicit rollback passed'
