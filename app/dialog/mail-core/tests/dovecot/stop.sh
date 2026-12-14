#!/bin/sh
# Остановка тестового Dovecot: sh stop.sh <каталог>
DIR=${1:?каталог}
[ -f "$DIR/run/master.pid" ] && kill "$(cat "$DIR/run/master.pid")" 2>/dev/null || true
