#!/bin/sh
# Orders database, signed powers of attorney and logs must survive redeploys.
# Mount a persistent volume at $STORAGE_DIR (default /storage).
set -e
STORAGE_DIR="${STORAGE_DIR:-/storage}"
for d in uploads data logs; do
  mkdir -p "$STORAGE_DIR/$d"
  rm -rf "/app/$d"
  ln -s "$STORAGE_DIR/$d" "/app/$d"
done
exec node server.js
