#!/bin/bash
# Prepares a release: saves the database, the settings and the running images, then builds new images from
# the committed source. Production is not touched. Prints the release folder.
set -euo pipefail
umask 077
cd "$(dirname "$(readlink -f "$0")")/../.."
test -z "$(git status --porcelain)" || { echo 'Commit first: a release is built from committed source.' >&2; exit 1; }
root=${RELEASE_ROOT:-/var/backups/onenetlab}
b=$(mktemp -d "$root/production-$(date -u +%Y%m%dT%H%M%SZ)-XXXX")
tag=$(basename "$b" | tr '[:upper:]' '[:lower:]')
echo "$tag" >"$b/tag"
git rev-parse HEAD >"$b/commit"
cp .env "$b/app.env"
docker compose exec -T postgres sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >"$b/academy.dump"
deploy/backup/restore-check.sh "$b/academy.dump" >&2
docker compose images >"$b/images.before"
{
  echo 'services:'
  for service in web api grader; do
    docker tag "$(docker inspect -f '{{.Image}}' "network-academy-$service-1")" "network-academy-$service:before-$tag"
    printf '  %s:\n    image: network-academy-%s:%s\n' "$service" "$service" "$tag"
  done
} >"$b/images.yml"
# One after the other: together they would take all the memory of the machine that also serves the site.
for service in api grader web; do
  docker compose -f docker-compose.yml -f "$b/images.yml" build "$service" >"$b/build-$service.log" 2>&1 || { tail -30 "$b/build-$service.log" >&2; exit 1; }
done
echo "$b"
