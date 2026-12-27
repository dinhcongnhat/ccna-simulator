#!/bin/bash
# Puts a prepared and checked release into production, and goes back by itself when the site does not
# answer. PostgreSQL is not restarted. Usage: switch.sh <release folder> [--rollback]
set -euo pipefail
b=${1:?Usage: switch.sh <release folder> [--rollback]}
b=$(readlink -f "$b")
tag=$(cat "$b/tag")
cd "$(dirname "$(readlink -f "$0")")/../.."
pre=$(docker compose ps -q postgres)
counts(){
 docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
SELECT (SELECT count(*) FROM "Users"),(SELECT count(*) FROM "UserLabs"),(SELECT count(*) FROM "ExamAttempts"),(SELECT count(*) FROM "Questions");
SQL
}
apply_release(){
 local version=$1 service
 for service in api grader web;do docker tag "network-academy-$service:$version" "network-academy-$service:latest" || return 1;done
 docker compose up -d --no-deps --no-build --pull never --force-recreate grader api web || return 1
 for service in api grader web;do
  test "$(docker inspect -f '{{.Image}}' network-academy-$service-1)" = "$(docker image inspect -f '{{.Id}}' "network-academy-$service:$version")" || return 1
 done
 for i in $(seq 1 35);do
   if curl -fsS --max-time 4 http://127.0.0.1:8080/api/v1/health 2>/dev/null |python3 -c "import json,sys; d=json.load(sys.stdin); assert d['status']=='healthy' and d['grader']=='online'" 2>/dev/null; then return 0; fi
   sleep 1
 done
 return 1
}
# Reads the whole page first: grep -q on a pipe stops early, curl then fails, and pipefail calls it an error.
home_answers(){
 local page
 page=$(curl -fsS --max-time 7 http://127.0.0.1:8080/) && [[ $page == *'<title>OneNetLab'* ]]
}
if [[ ${2-} == --rollback ]];then apply_release "before-$tag"; exit; fi
test -f "$b/checked" || { echo 'Run check-release.sh on this release first.'; exit 1; }
cmp -s "$b/app.env" .env || { echo 'Configuration changed, check latest OAuth settings before launch.'; exit 1; }
docker compose config -q
counts >"$b/counts.before"
if ! apply_release "$tag" || ! home_answers; then
 echo 'Applying prior version'
 apply_release "before-$tag"
 exit 1
fi
test "$pre" = "$(docker compose ps -q postgres)"
counts >"$b/counts.after"
cmp -s "$b/counts.before" "$b/counts.after" && echo 'PostgreSQL container and record counts unchanged.'
docker compose ps --format '{{.Name}} {{.Status}}'
