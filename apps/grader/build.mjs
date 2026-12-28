import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { build } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url));
// The tests build a copy of their own.
const out = resolve(dir, process.env.GRADER_OUT ?? 'dist');

await build({
  root: dir,
  logLevel: 'info',
  build: {
    ssr: resolve(dir, 'src/server.ts'),
    outDir: out,
    emptyOutDir: true,
    target: 'node22',
    rollupOptions: {
      output: {
        entryFileNames: 'server.mjs',
        format: 'es',
      },
    },
  },
  ssr: {
    // The server image holds this one file and no node_modules, so everything has to be inside it.
    noExternal: true,
  },
});

// A package left outside would only show when the server starts.
const text = readFileSync(resolve(out, 'server.mjs'), 'utf8');
const outside = [...text.matchAll(/^import\s[^'"]*?["']([^'"]+)["'];?$/gm)].map((m) => m[1]).filter((name) => !name.startsWith('node:') && !builtinModules.includes(name));
if (outside.length) throw new Error(`Not bundled into the grader: ${[...new Set(outside)].join(', ')}`);
