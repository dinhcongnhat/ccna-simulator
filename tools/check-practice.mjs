// Only use an isolated local API with an in-memory database.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
const api = 'http://127.0.0.1:5196/api/v1';
const path = api + '/practice/ccna/';
const catalog = JSON.parse(
  await readFile(new URL('../apps/web/src/features/academy/practice-parts.json', import.meta.url)),
);
assert.equal((await fetch(path + '5/1')).status, 401);
const register = await fetch(api + '/auth/register', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    email: randomUUID() + '@example.test',
    password: randomUUID() + 'A2!',
    displayName: 'Practice test',
    acceptTerms: true,
  }),
});
assert.equal(register.status, 201);
const { token } = await register.json();
const headers = { authorization: 'Bearer ' + token };
let count = 0,
  manual = 0,
  images = 0;
for (const part of catalog) {
  for (const number of part.numbers) {
    const id = part.part + '-' + number;
    let response = await fetch(path + part.part + '/' + number, { headers });
    if (response.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 61000));
      response = await fetch(path + part.part + '/' + number, { headers });
    }
    assert.equal(response.status, 200, id);
    assert.match(response.headers.get('cache-control'), /private, no-store/);
    const data = Buffer.from(await response.arrayBuffer());
    assert(data.equals(await readFile(new URL('../output/practice-data/' + id + '.json', import.meta.url))), id);
    const q = JSON.parse(data);
    assert.equal(q.number, number);
    assert.equal(!q.key.length, part.manual.includes(number));
    images += q.images.length + q.solution.length;
    manual += Number(!q.key.length);
    count++;
  }
}
assert.deepEqual([count, manual, images], [504, 52, 1210]);
console.log('Authenticated practice API verified', { count, manual, images });
