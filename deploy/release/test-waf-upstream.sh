#!/bin/bash
# Run the exact WAF stand-in locally on an ephemeral loopback port.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
stub=$(sed -n '/^require("http").createServer/,/^}).listen(5080)/p' check-waf.sh | sed 's/^}).listen(5080).*$/})/')
[[ $stub == require* ]]
{
printf 'const server = %s;\n' "$stub"
cat <<'NODE'
const http = require('node:http')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const agent = new http.Agent({keepAlive:true,maxSockets:1})
async function read() {
  const request = http.get({host:'127.0.0.1',port:server.address().port,path:'/api/v1/health',agent})
  const [response] = await once(request,'response')
  response.resume()
  await once(response,'end')
  assert.equal(response.statusCode,200)
  return request.reusedSocket
}
async function test() {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  assert.equal(await read(),false)
  await new Promise(resolve=>setTimeout(resolve,7000))
  assert.equal(await read(),true,'The WAF stand-in dropped its idle connection')
  assert.ok(server.keepAliveTimeout > 60000)
  console.log('WAF upstream retained the socket across a seven-second idle period.')
}
test().finally(()=>{agent.destroy();server.close()})
NODE
} | node
