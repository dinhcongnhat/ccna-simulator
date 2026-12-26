// The simulator itself, bundled for Node: whatever the books print was typed into it.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'rolldown';
const root = resolve(import.meta.dirname, '../..');
const file = join(mkdtempSync(join(tmpdir(), 'onl-books-')), 'engine.mjs');
await build({ input: join(root, 'packages/engine/src/index.ts'), platform: 'node', logLevel: 'silent', output: { file, format: 'esm', codeSplitting: false } });
export const engine = await import(pathToFileURL(file).href);
