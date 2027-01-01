#!/bin/sh
# Railway (like most volume hosts) mounts the persistent volume owned by root, but the server runs
# as the unprivileged `node` user (A8 hardening) and would fail persistence.load()'s write-probe
# with EACCES. So: start as root ONLY to hand the data dir(s) to `node`, then drop to `node` via
# su-exec and exec the server so it never runs privileged. Idempotent + cheap (a few small JSON
# files). Local dev / no volume: the dirs don't exist, the loop is a no-op, and we still drop to node.
set -e
for d in "$DATA_DIR" "$RAILWAY_VOLUME_MOUNT_PATH" /data; do
  [ -n "$d" ] && [ -d "$d" ] && chown -R node:node "$d" 2>/dev/null || true
done
exec su-exec node:node "$@"
