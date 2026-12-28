#!/usr/bin/env bash
# Run via an already restricted SSH account. No env, command lines or logs.
set -eu
export LC_ALL=C
nproc
cat /proc/loadavg
free -m
df -Pm / /opt
df -Pi / /opt
vmstat 1 5
ss -H -lntu | awk '{print $1,$5}' | sed -E 's/ [^ ]*:([0-9]+)$/ port \1/' | sort -u
systemctl list-units --type=service --state=running --no-legend --no-pager | awk '{print $1}'
docker version --format '{{.Server.Version}}'
docker compose version
docker network ls --format '{{.Name}} {{.Driver}}'
docker ps -a --format '{{.Names}} {{.Status}}'
docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}'
docker system df
