import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The one file the server image runs. Its workers load the same file, so the tests need the real one. */
export async function bundle() {
  const dir = mkdtempSync(join(tmpdir(), 'grader-'));
  execFileSync('node', ['build.mjs'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, NODE_ENV: 'production', GRADER_OUT: dir }, stdio: 'pipe' });
  const file = pathToFileURL(join(dir, 'server.mjs'));
  const code = (await import(/* @vite-ignore */ file.href)) as typeof import('../src/server');
  return { file, ...code, remove: () => rmSync(dir, { recursive: true, force: true }) };
}
