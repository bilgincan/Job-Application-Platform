#!/bin/sh
set -e

# The server refuses to start without JWT_SECRET. If none is configured, generate one once and
# keep it in the /data volume so logins survive container restarts.
if [ -z "$JWT_SECRET" ]; then
  SECRET_FILE=/data/jwt_secret
  if [ ! -s "$SECRET_FILE" ]; then
    node -e "console.log(require('crypto').randomBytes(48).toString('hex'))" > "$SECRET_FILE"
    chmod 600 "$SECRET_FILE"
    echo "Generated a JWT secret in $SECRET_FILE"
  fi
  JWT_SECRET=$(cat "$SECRET_FILE")
  export JWT_SECRET
fi

exec "$@"
