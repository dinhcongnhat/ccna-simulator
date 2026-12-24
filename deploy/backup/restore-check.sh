#!/bin/bash
# Restores a dump into a throwaway PostgreSQL (no network, data in memory) and counts what is in it.
# Usage: restore-check.sh <dump>
set -euo pipefail
file=${1:?Usage: restore-check.sh <dump>}
name=onl-restore-$$
docker run -d --rm --name "$name" --network none --tmpfs /var/lib/postgresql/data:rw -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_USER=academy -e POSTGRES_DB=network_academy postgres:16-alpine >/dev/null
trap 'docker rm -fv "$name" >/dev/null 2>&1 || true' EXIT
# The image starts a first server on the socket only while it sets itself up: ask over TCP.
for _ in $(seq 1 60); do docker exec "$name" pg_isready -q -h 127.0.0.1 -U academy -d network_academy && break; sleep 1; done
docker exec -i "$name" pg_restore --no-owner --no-acl --exit-on-error -U academy -d network_academy <"$file"
counts=$(docker exec "$name" psql -U academy -d network_academy -At -c 'SELECT (SELECT count(*) FROM "Users"),(SELECT count(*) FROM "UserLabs"),(SELECT count(*) FROM "ExamAttempts"),(SELECT count(*) FROM "Questions")')
[[ $counts =~ ^[0-9]+\|[0-9]+\|[0-9]+\|[0-9]+$ ]] || { echo "Unreadable dump: $file" >&2; exit 1; }
echo "Restores. Accounts|labs|attempts|questions: $counts"
