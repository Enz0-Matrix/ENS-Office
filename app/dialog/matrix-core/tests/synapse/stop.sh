#!/bin/sh
# Остановка тестового Synapse: sh stop.sh <каталог> [<каталог venv>]
DIR=${1:?каталог}
VENV=${2:-/var/tmp/syn}
[ -f "$DIR/oidc.pid" ] && kill "$(cat "$DIR/oidc.pid")" 2>/dev/null
cd "$DIR" && "$VENV/bin/synctl" stop h.yaml >/dev/null 2>&1
true
