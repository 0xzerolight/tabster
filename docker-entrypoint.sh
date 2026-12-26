#!/bin/sh
# Tabster container entrypoint.
#
# A bind-mounted data directory keeps its HOST ownership, so a host user whose
# uid is not the image's 1000 cannot write it and the database fails to open.
# Started as root, this aligns the data directory with the host-supplied
# PUID/PGID and then drops to that user, so node never runs as root. Started as
# a non-root user already (a compose `user:` override), it cannot chown
# anything, so it checks writability and fails with the fix.
set -eu

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
DATA_DIR="${TABSTER_DATA_DIR:-/data}"

case "$PUID" in *[!0-9]*) echo "ERROR: PUID must be numeric (got '$PUID')" >&2; exit 1;; esac
case "$PGID" in *[!0-9]*) echo "ERROR: PGID must be numeric (got '$PGID')" >&2; exit 1;; esac

if [ "$(id -u)" != "0" ]; then
    mkdir -p "$DATA_DIR" 2>/dev/null || true
    if ! { touch "$DATA_DIR/.wtest" 2>/dev/null && rm -f "$DATA_DIR/.wtest"; }; then
        echo "ERROR: $DATA_DIR is not writable by uid=$(id -u) gid=$(id -g)." >&2
        echo "       On the host: chown -R $(id -u):$(id -g) <the directory mounted at $DATA_DIR>" >&2
        echo "       or drop the compose 'user:' override and set PUID/PGID instead." >&2
        exit 1
    fi
    exec "$@"
fi

mkdir -p "$DATA_DIR"
# Skip the recursive chown when everything already matches: it is slow on a
# large library and buys nothing when nothing changed. The folder's own owner is
# not enough: a backup unpacked as root puts root's files into a folder that
# still matches.
if [ -n "$(find "$DATA_DIR" \( ! -user "$PUID" -o ! -group "$PGID" \) -print -quit)" ]; then
    chown -R "$PUID:$PGID" "$DATA_DIR"
fi

exec su-exec "$PUID:$PGID" "$@"
