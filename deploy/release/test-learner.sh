#!/bin/bash
# Exercise the same protected resources and API limits as check-release.sh, using only an in-memory database.
set -euo pipefail
umask 077
cd "$(dirname "$(readlink -f "$0")")/../.."
export ACADEMY_BOOK_ROOT=${ACADEMY_BOOK_ROOT:-/var/lib/onenetlab/textbooks-onl-2}
export ACADEMY_PRACTICE_ROOT=${ACADEMY_PRACTICE_ROOT:-"$PWD/output/practice-data"}
test -r "$ACADEMY_BOOK_ROOT/index.json" && test -r "$ACADEMY_PRACTICE_ROOT/5-1.json" || {
  echo "Install the local textbook and practice packages before running this test." >&2
  exit 1
}
log=$(mktemp)
ASPNETCORE_ENVIRONMENT=Development ASPNETCORE_URLS=http://127.0.0.1:0 ACADEMY_USE_INMEMORY_DB=true \
  dotnet server/Academy.Api/bin/Debug/net8.0/Academy.Api.dll >"$log" 2>&1 &
api=$!
trap 'kill "$api" 2>/dev/null || true; rm -f "$log"' EXIT
for n in {1..40}; do
  kill -0 "$api"
  url=$(sed -nE 's/^.*Now listening on: (http:\/\/127\.0\.0\.1:[0-9]+).*$/\1/p' "$log")
  [[ -n $url ]] && break
  sleep 1
done
[[ $url =~ ^http://127\.0\.0\.1:[0-9]+$ ]]
# Use the release script verbatim apart from the isolated API origin.
sed -n -e '/^import assert /p' -e '/^const get=/p' -e '/^const practice=/,/^console.log(.56 protected/p' deploy/release/check-release.sh \
  | sed "s%http://web%$url%g" | timeout 150 node --input-type=module
[[ $(grep -c 'Request finished .*textbooks/ONL-.* - 206 ' "$log") == 112 ]]
[[ $(grep -c 'Request finished .*practice/ccna/.* - 200 ' "$log") == 7 ]]
! grep -q 'Request finished .* - 429 ' "$log" || exit 1
echo 'All 112 range reads and seven practice parts passed without throttling.'
