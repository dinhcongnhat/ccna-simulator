#!/bin/bash
# Runs the images of a prepared release on a copy of the production data, in a network of their own with
# no way out, and checks them. Production is not touched. Usage: check-release.sh <release folder>
set -euo pipefail
b=${1:?Usage: check-release.sh <release folder>}
tag=$(cat "$b/tag")
net=onl-check-$$
docker network create --internal "$net" >/dev/null
trap 'docker rm -fv "$net-web" "$net-api" "$net-grader" "$net-db" >/dev/null 2>&1 || true; docker network rm "$net" >/dev/null' EXIT
export POSTGRES_PASSWORD=$(openssl rand -hex 20)
export ACADEMY_JWT_SECRET=$(openssl rand -hex 48)
export GRADER_SHARED_SECRET=$(openssl rand -hex 32)
export ACADEMY_DB_CONNECTION="Host=postgres;Port=5432;Database=network_academy;Username=academy;Password=$POSTGRES_PASSWORD"
docker run -d --network "$net" --name "$net-db" --network-alias postgres --tmpfs /var/lib/postgresql/data:rw -e POSTGRES_PASSWORD -e POSTGRES_USER=academy -e POSTGRES_DB=network_academy postgres:16-alpine >/dev/null
for i in $(seq 1 40);do docker exec "$net-db" pg_isready -h 127.0.0.1 -U academy -d network_academy >/dev/null 2>&1 && break; sleep 1;done
docker exec -i "$net-db" pg_restore --no-owner --no-acl -U academy -d network_academy -e <"$b/academy.dump"
echo "Database restored to isolated memory."
counts(){ docker exec "$net-db" psql -U academy -d network_academy -At -c 'SELECT (SELECT count(*) FROM "Users"),(SELECT count(*) FROM "UserLabs"),(SELECT count(*) FROM "ExamAttempts"),(SELECT count(*) FROM "Questions")'; }
before=$(counts)
docker run -d --network "$net" --name "$net-grader" --network-alias grader -e GRADER_SHARED_SECRET -e GRADER_HOST=0.0.0.0 "network-academy-grader:$tag" >/dev/null
docker run -d --network "$net" --name "$net-api" --network-alias api -v "${ACADEMY_TEXTBOOK_DIR:-/var/lib/onenetlab/textbooks-onl-2}:/books:ro" -v "${ACADEMY_PRACTICE_DIR:-/var/lib/onenetlab/private/practice-v1}:/practice:ro" -e ACADEMY_DB_CONNECTION -e ACADEMY_JWT_SECRET -e ASPNETCORE_ENVIRONMENT=Production -e ASPNETCORE_URLS=http://0.0.0.0:5080 -e GRADER_SHARED_SECRET -e GRADER_BASE_URL=http://grader:4190 -e ACADEMY_PUBLIC_URL=https://onenetlab.com -e ACADEMY_CORS_ORIGINS=https://onenetlab.com -e GOOGLE_CLIENT_ID=local-test.apps.googleusercontent.com -e GOOGLE_CLIENT_SECRET=local-test-only "network-academy-api:$tag" >/dev/null
docker run -d --network "$net" --name "$net-web" --network-alias web "network-academy-web:$tag" >/dev/null
# The container writes its settings first, and with the firewall rules the server needs a moment before it listens.
for i in $(seq 1 30); do docker exec "$net-web" wget -q -O /dev/null http://127.0.0.1/robots.txt 2>/dev/null && break; sleep 1;done
docker exec "$net-web" nginx -t
docker exec "$net-web" sh -ec '
    worker=$(basename /usr/share/nginx/html/assets/pdf.worker.min-*.mjs)
    wget -S -O /dev/null "http://127.0.0.1/assets/$worker" 2>&1 | grep -i "Content-Type: application/javascript"
'
echo 'PDF.js worker served as JavaScript.'
for i in $(seq 1 24); do
  if docker exec "$net-web" wget -q -O /dev/null http://127.0.0.1/api/v1/health 2>/dev/null; then break; fi
  if ((i == 24)); then echo 'Release API did not become ready within 24 seconds.' >&2; exit 1; fi
  sleep 1
done
test "$before" = "$(counts)" && echo "Account, lab, exam, question counts preserved." || exit 1
docker run --rm -i --network "$net" node:22-alpine node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
const get=(path,headers={})=>fetch('http://web'+path,{redirect:'manual',headers});
const health=await (await get('/api/v1/health')).json()
assert.equal(health.status,'healthy');assert.equal(health.grader,'online')
assert.match(await (await get('/')).text(),/OneNetLab/)
for (const asset of new Set((await (await get('/')).text()).match(/assets\/[\w.-]+\.(?:js|css)/g))) {
  const file=await get('/'+asset,{'accept-encoding':'gzip'})
  assert.equal(file.status,200,asset);assert.equal(file.headers.get('cache-control'),'public, max-age=31536000, immutable',asset)
  if((await file.arrayBuffer()).byteLength>1024)assert.equal(file.headers.get('content-encoding'),'gzip',asset)
}
const homeHeaders = (await get('/')).headers
assert.equal(homeHeaders.get('cache-control'),'no-cache')
const connections = homeHeaders.get('content-security-policy').match(/connect-src ([^;]+)/)[1].split(' ')
// The browser talks to this site, to a model on the visitor's own computer and to Google Analytics when enabled.
assert.ok(connections.includes("'self'") && connections.includes('http://127.0.0.1:11434/v1/'))
const google=['https://*.google-analytics.com','https://*.analytics.google.com','https://analytics.google.com/g/collect','https://*.googletagmanager.com']
assert.ok(connections.every(url => url === "'self'" || google.includes(url) || /^http:\/\/(localhost|127\.0\.0\.1):\d+\/v1\/$/.test(url)))
for (const path of ['/.env','/.env.example','/.git/config','/.git/HEAD','/docker-compose.yml','/api/.env','/assets/.env','/backup.sql'])
  assert.ok([403,404].includes((await get(path)).status),path)
const nori=await (await get('/api/v1/ai/status')).json()
assert.equal(nori.signedIn,false);assert.ok(nori.limit>=0)
assert.ok(Array.isArray((await (await get('/api/v1/content')).json()).labs))
for (const path of ['settings','users','traffic','labs','audit']) assert.equal((await get('/api/v1/admin/'+path)).status,401,path)
assert.equal((await fetch('http://web/api/v1/ai/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({place:'general',action:'ask',question:'VLAN?'})})).status,401)
assert.equal((await get('/labs?q=%3Cscript%3Ealert(1)%3C/script%3E')).status,403)
assert.match((await get('/nori.svg')).headers.get('content-type'),/image\/svg\+xml/)
for (const [path,status] of [['/labs',200],['/en/labs/router-basics',200],['/sitemap.xml',200],['/robots.txt',200],['/boot.js',200],['/og.png',200],['/terms',200],['/no-such-page',404]]) assert.equal((await get(path)).status,status,path)
assert.match(await (await get('/en/labs')).text(),/<html lang="en"/)
// Pages of the lab are shown in a frame that has no network and no account, whatever address it asks for.
for (const path of ['/page-frame.html','/some/page.html?x=1','/labs','/api/v1/health']) {
  const frame=await get(path,{'sec-fetch-dest':'iframe'})
  assert.equal(frame.status,200,path)
  assert.match(frame.headers.get('content-security-policy'),/^sandbox allow-scripts allow-forms; default-src 'none'/,path)
  assert.match(await frame.text(),/function harness/,path)
}
const templates=await (await get('/api/v1/exams/templates')).json()
assert.deepEqual(templates.map(t=>t.count),[20,100])
const practice='/api/v1/practice/ccna/'
assert.equal((await get(practice+'5/1')).status,401)
const book='/api/v1/textbooks/'
assert.equal((await get(book+'ONL-1-01.pdf')).status,401)
const signup=await fetch('http://web/api/v1/auth/register',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({email:crypto.randomUUID()+'@example.test',password:crypto.randomUUID()+'A2!',displayName:'Release check',acceptTerms:true})})
assert.equal(signup.status,201)
const auth={authorization:'Bearer '+(await signup.json()).token}
// Keep the isolated learner under the API's 120 requests per fixed minute.
// Pace reads and writes together so a later progress update is never retried.
let requests=0
async function learner(path,init={}) {
  if(requests===100) {
    console.log('100 learner checks completed. Waiting 61 seconds for the next API window.')
    await new Promise(resolve=>setTimeout(resolve,61000))
    requests=0
  }
  requests++
  return fetch('http://web'+path,{...init,redirect:'manual',headers:{...init.headers,...auth}})
}
for (let part=5; part<=11; part++) {
  const res=await learner(practice+part+'/1')
  assert.equal(res.status,200,'practice part '+part)
  assert.match(res.headers.get('cache-control'),/private, no-store/)
  const q=await res.json()
  assert.equal(q.number,1)
  assert.ok(q.images.length && q.solution.length)
}
assert.equal((await learner(book+'index.json')).status,404)
assert.equal((await learner('/api/v1/admin/bank')).status,403)
for (const [term,total] of [[1,18],[2,18],[3,20]]) {
  for (let i=1; i<=total; i++) for (const language of ['','-en']) {
    const file='ONL-'+term+'-'+String(i).padStart(2,'0')+language+'.pdf'
    const pdf=await learner(book+file,{headers:{range:'bytes=0-4'}})
    assert.equal(pdf.status,206,file)
    assert.match(pdf.headers.get('cache-control'),/no-store/)
    assert.equal(await pdf.text(),'%PDF-')
  }
}
// The vendor's books that these replaced are not served any more.
for (const file of ['ITN_Module_1.pdf','SRWE_Module_1.pdf','ENSA_Module_14.pdf']) assert.equal((await learner(book+file)).status,404,file)
const progress='/api/v1/me/progress'
const saved=await learner(progress,{method:'PUT',headers:{'content-type':'application/json'},
  body:JSON.stringify({kind:'book',resource:'ONL-1-01.pdf',position:4,completed:false})})
assert.equal(saved.status,200)
assert.equal((await (await learner(progress)).json())[0].position,4)
console.log('56 protected textbooks in two languages, learner permissions and reading progress verified on restored DB.')
const providers=await (await get('/api/v1/auth/providers')).json();assert.equal(providers.google,true)
const start=await get('/api/v1/auth/google/start?returnTo=%23%2Fcourses')
assert.equal(start.status,302)
const url=new URL(start.headers.get('location'))
assert.equal(url.origin,'https://accounts.google.com')
assert.equal(url.searchParams.get('redirect_uri'),'https://onenetlab.com/api/v1/auth/google/callback')
assert.equal(url.searchParams.get('code_challenge_method'),'S256')
assert.equal(url.searchParams.get('scope'),'openid email profile')
assert.equal(url.searchParams.has('client_secret'),false)
const cookie=start.headers.get('set-cookie')
assert.match(cookie,/secure/i)
const cancel=await get('/api/v1/auth/google/callback?error=access_denied&state='+encodeURIComponent(url.searchParams.get('state')),{cookie:cookie.split(';')[0]})
assert.equal(cancel.status,302)
assert.equal(cancel.headers.get('location'),'https://onenetlab.com/#/login?error=google_cancelled&next=%23%2Fcourses')
console.log('Web, API, grader, exam templates, Google redirect, PKCE and cancellation verified on restored DB.')
NODE
here=$(dirname "$(readlink -f "$0")")
"$here/check-secrets.sh" "$b/app.env" "network-academy-web:$tag" "network-academy-api:$tag" "$net-web" "$net-api"
"$here/check-waf.sh" "network-academy-web:$tag"
date -u +%FT%TZ >"$b/checked"
