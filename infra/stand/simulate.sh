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
    --config) if [[ $3 == login ]]; then cat >/dev/null; fi;;
    info) case "$*" in *Cgroup*) echo 2:systemd;; *SecurityOptions*) echo "${mode:-name=rootless}";; *) echo "$PWD";; esac;;
    image) if [[ $* == *"$other" ]]; then echo "$new"; else echo "${priorLabel:-$priorSha}"; fi;;
    inspect) echo healthy;;
    compose)
      case "$*" in
        *'ps -q '*) printf 'e%.0s' {1..64};;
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
for cmd in 'status extra' 'restart postgres' 'backup;id' 'id' ''; do
  code=0
  SSH_ORIGINAL_COMMAND="$cmd" bash "$base/infra/stand/forced.sh" || code=$?
  test "$code" = 64
done
: >events
test "$(bash test.sh <<<status)" = ready
mkdir -p infra/stand
echo 'echo copied >>events' >infra/stand/backup.sh
test "$(bash test.sh <<<backup)" = 'backup ok'
grep -qx copied events
test "$(bash test.sh <<<restart)" = 'restart ok'
grep -q 'restart --no-deps api worker' events
if grep -Eq 'stop |migrate|restart .*postgres' events; then exit 1; fi
if mode=rootful bash test.sh <<<restart; then exit 1; fi
mv state/current state/held
test "$(bash test.sh <<<status)" = uninitialized
if bash test.sh <<<backup; then exit 1; fi
echo 'Isolation, missing image, backup failure, HTTP failure and explicit rollback passed'

# Simulate the protected path without a host approval or persistent auth.
mv state/held state/current
mv approval legacy
echo protected-main-v1 >production-policy
chmod 640 production-policy
sed -i "s/== 0:640/== $(id -u):640/" test.sh
export XDG_RUNTIME_DIR="$dir"
if bash test.sh <<<"deploy $new $other"; then exit 1; fi
if bash test.sh <<<"deploy $new $other"$'\ninvalid'; then exit 1; fi
: >events
printf 'deploy %s %s\n%s\n' "$new" "$other" synthetic-registry-value | bash test.sh
grep -q -- '--config .* pull ghcr.io/' events
if grep -q 'synthetic-registry-value' events; then exit 1; fi
test -z "$(find . -name 'hub-auth.*' -print -quit)"
: >events
bash test.sh <<<"rollback $old $digest"
if grep -q 'pull ' events; then exit 1; fi
echo 'Protected deployment and local rollback passed'

# Exercise the exact preflight before the job can acquire production secrets.
sed -n '/# Begin branch guard/,/# End branch guard/p' "$base/.github/workflows/deploy.yml" >guard.sh
grep -q GITHUB_REF_PROTECTED guard.sh
export GITHUB_SHA=$new GITHUB_REPOSITORY=example/test
gh() { printf '%s\n' "$fixture"; }
export -f gh
export fixture="{\"name\":\"main\",\"commit\":{\"sha\":\"$new\"},\"protected\":true,\"protection\":{\"required_status_checks\":{\"contexts\":[\"verify\"]}}}"
export OP=status GITHUB_REF_PROTECTED=true
bash -eu guard.sh
if GITHUB_REF_PROTECTED=false bash -eu guard.sh; then exit 1; fi
if GITHUB_SHA=$old bash -eu guard.sh; then exit 1; fi
if fixture=${fixture/verify/other} bash -eu guard.sh; then exit 1; fi
fixture=${fixture/true/false}
for OP in deploy rollback status restart backup; do
  if bash -eu guard.sh; then exit 1; fi
done
OP=build GITHUB_REF_PROTECTED=false bash -eu guard.sh
echo 'Branch guard passed'
