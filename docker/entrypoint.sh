#!/bin/sh
set -eu

if [ "${SKIP_DB_MIGRATE:-0}" != "1" ]; then
  echo "[entrypoint] Applying Prisma database migrations..."
  ./node_modules/.bin/prisma migrate deploy
fi

echo "[entrypoint] Starting Next.js standalone server on port ${PORT:-3000}..."
if [ -f "/app/cluster.mjs" ]; then
  exec node /app/cluster.mjs
fi
exec node server.js
