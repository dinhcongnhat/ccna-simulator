// Only the seven approved practice sets. No textbooks, attachments or source PDFs.
import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync, lstatSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const source = resolve(repo, 'apps/web/ccna-preview');
const destination = resolve(repo, 'output/practice-data');
const catalogFile = resolve(repo, 'apps/web/src/features/academy/practice-parts.json');
const expected = [[5,51,50],[6,33,31],[7,54,48],[8,82,75],[9,107,98],[10,95,82],[11,82,68]];
const catalog = [];
const digest = createHash('sha256');
const outputs = new Map();
const figures = new Set();
function read(name, max) {
  const path = resolve(source, name);
  const stat = lstatSync(path);
  assert(stat.isFile() && stat.size > 0 && stat.size <= max, name);
  return readFileSync(path);
}
for (const [part, count, graded] of expected) {
  const questions = JSON.parse(read('part-' + part + '.json', 200000));
  assert.equal(questions.length, count);
  assert.equal(questions.filter(q => q.key.length).length, graded);
  const numbers = [];
  const manual = [];
  for (const q of questions) {
    const { number, illustrated, text, choices, key } = q;
    assert(Number.isInteger(number) && number > 0 && number <= 108 && !numbers.includes(number));
    numbers.push(number);
    assert(typeof text === 'string' && text.length > 0 && text.length <= 10000 && typeof illustrated === 'boolean');
    for (const list of [choices,key]) {
      assert(Array.isArray(list) && list.length <= 8 && list.every(c => typeof c === 'string' && /^[A-H]$/.test(c)));
      assert.equal(new Set(list).size,list.length);
    }
    assert(key.every(c => choices.includes(c)));
    if (!key.length) manual.push(number);
    function images(kind) {
      const list = q[kind];
      assert(Array.isArray(list) && list.length >= 1 && list.length <= 2);
      return list.map(name => {
        const prefix = 'p' + part + '-q' + number + (kind === 'solution' ? '-key-' : '-');
        assert(name.startsWith(prefix) && /^\d+\.png$/.test(name.slice(prefix.length)), name);
        const png = read(name, 600000);
        assert.equal(png.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
        assert(png.readUInt32BE(16) * png.readUInt32BE(20) <= 16000000);
        figures.add(name);
        return png.toString('base64');
      });
    }
    const payload = JSON.stringify({number, illustrated, text, choices, key, images: images('images'), solution: images('solution')});
    const filename = part + '-' + number + '.json';
    digest.update(filename).update(payload);
    outputs.set(filename,payload);
  }
  catalog.push({part,numbers,manual});
}
assert.equal(figures.size,1210);
const fingerprint = digest.digest('hex');
const metadata = JSON.stringify(catalog, null, 2) + '\n';
if (process.argv.includes('--review-catalog')) {
  writeFileSync(catalogFile,metadata,{flag:'wx'});
  console.log(fingerprint);
} else {
  assert.equal(fingerprint,'39c17c77bc1f3eb8efaad7e613c265531ad23ad366655e4fb471d28499536d0e','The approved material changed. Review the new edition first.');
  assert.equal(readFileSync(catalogFile,'utf8'),metadata);
  mkdirSync(destination, {recursive:true,mode:0o700});
  for (const [file,data] of outputs) writeFileSync(resolve(destination,file),data,{mode:0o600});
  console.log('Validated and packaged', outputs.size, 'practice questions and', figures.size, 'images.');
}
