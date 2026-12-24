#!/bin/bash
# Daily copy of the OneNetLab database. A copy counts only after it has been restored into an empty
# PostgreSQL that has no network and lives in memory. Then the oldest copies are removed.
set -euo pipefail
umask 077
project=${PROJECT_DIR:-/root/CCNA/network-academy}
dir=${BACKUP_DIR:-/var/backups/onenetlab/daily}
keep=${BACKUP_KEEP:-14}
here=$(dirname "$(readlink -f "$0")")
mkdir -p "$dir"
exec 9>"$dir/.lock"
flock -n 9 || { echo 'Another backup is running.' >&2; exit 1; }

file=$dir/academy-$(date -u +%Y%m%dT%H%M%SZ).dump
trap 'rm -f "$file.part"' EXIT
db=$(docker compose --project-directory "$project" -f "$project/docker-compose.yml" ps -q postgres)
test -n "$db" || { echo 'The database is not running.' >&2; exit 1; }
docker exec "$db" sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >"$file.part"
"$here/restore-check.sh" "$file.part"
mv "$file.part" "$file"
echo "Saved $file ($(stat -c %s "$file") bytes)."

# Only files this script made, newest first.
find "$dir" -maxdepth 1 -type f -name 'academy-????????T??????Z.dump' -printf '%f\n' | sort -r | tail -n +"$((keep + 1))" | while read -r old; do
  rm -f -- "$dir/$old"
  echo "Removed $old."
done
