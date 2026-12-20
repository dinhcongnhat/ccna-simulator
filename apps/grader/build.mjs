import { build } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url));

await build({
  root: dir,
  logLevel: 'info',
  build: {
    ssr: resolve(dir, 'src/server.ts'),
    outDir: resolve(dir, 'dist'),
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
    // Bundle all internal workspace TypeScript packages into the single Node artifact!
    noExternal: [
      '@ccna-sim/contracts',
      '@ccna-sim/device-catalog',
      '@ccna-sim/engine',
      '@ccna-sim/lab-domain',
      '@ccna-sim/engine-adapter',
      '@ccna-sim/lab-runtime',
      'zod',
      'yaml',
    ],
  },
});
