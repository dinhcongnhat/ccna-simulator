import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Chunks that import each other can run before what they need exists: the page then dies on load. Fail the build instead.
 *  The parts of the engine do import each other, and only use what they import once a lab runs. */
const ENGINE = /^assets\/(simulation|lab-catalog|assessments)-/;
const noChunkCycles = (): Plugin => ({
  name: 'no-chunk-cycles',
  apply: 'build',
  generateBundle(_, bundle) {
    const done = new Set<string>();
    const visit = (name: string, path: string[]): void => {
      if (path.includes(name)) {
        const cycle = path.slice(path.indexOf(name));
        if (cycle.every((c) => ENGINE.test(c))) return;
        this.error(`Chunks import each other: ${[...cycle, name].join(' -> ')}. Give what they share a group of its own in vite.config.ts.`);
      }
      const chunk = bundle[name];
      if (done.has(name) || chunk?.type !== 'chunk') return;
      for (const next of chunk.imports) visit(next, [...path, name]);
      done.add(name);
    };
    for (const name of Object.keys(bundle)) visit(name, []);
  },
});

/** The sizes (KB) of the larger files, for the percentage of the loading screen (src/services/pageLoad.ts). */
const chunkSizes = (): Plugin => ({
  name: 'chunk-sizes',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(_, { bundle = {} }) {
      const sizes = Object.values(bundle)
        .filter((file) => /\.(js|css)$/.test(file.fileName))
        .map((file) => [file.fileName.slice(file.fileName.lastIndexOf('/') + 1), Math.round((file.type === 'chunk' ? file.code : file.source).length / 1024)] as const)
        .filter(([, size]) => size > 10);
      return [{ tag: 'script', attrs: { type: 'application/json', id: 'chunk-sizes' }, children: JSON.stringify(Object.fromEntries(sizes)), injectTo: 'body' }];
    },
  },
});

/** Frames get the empty page of the simulated browser at whatever address they ask for, as nginx does it (deploy/nginx.conf). */
const labFrame = (): Plugin => {
  type Server = { middlewares: { use(f: (req: { url?: string; headers: Record<string, unknown> }, res: { setHeader(name: string, value: string): void }, next: () => void) => void): unknown } };
  const use = (headers: [string, string][]) => (server: Server) =>
    void server.middlewares.use((req, res, next) => {
      if (req.headers['sec-fetch-dest'] === 'iframe') req.url = '/page-frame.html';
      else for (const [name, value] of headers) res.setHeader(name, value);
      next();
    });
  return {
    name: 'lab-frame',
    configureServer: use([]),
    // The built site is tried with the policy it has in production.
    configurePreviewServer: (server) => use(productionHeaders())(server as Server),
  };
};
const productionHeaders = (): [string, string][] =>
  [...readFileSync(new URL('../../deploy/security-headers.conf', import.meta.url), 'utf8').matchAll(/^add_header (\S+) "(.+)" always;$/gm)].map((m): [string, string] => [m[1]!, m[2]!]).filter(([name]) => name !== 'Strict-Transport-Security');

// `base` is relative so static bundle builds work under subpaths as well as root domains.
export default defineConfig({
  plugins: [react(), noChunkCycles(), chunkSizes(), labFrame()],
  optimizeDeps: { include: ['pdfjs-dist'] },
  base: './',
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            // 430 KB of translated questions: only for the pages that show questions, not for whatever shares a chunk with them.
            { name: 'question-text', test: /academy[\\/]question(I18n\.ts|Translations\.json)/, priority: 4 },
            { name: 'lab-catalog', test: /packages[\\/]engine[\\/]src[\\/]labs[\\/]catalog[\\/]/, priority: 2 },
            { name: 'assessments', test: /packages[\\/]engine[\\/]src[\\/](exam|pbq)[\\/]/, priority: 2 },
            { name: 'simulation', test: /packages[\\/]engine[\\/]src[\\/]/ },
            { name: 'storage', test: /node_modules[\\/]dexie[\\/]/ },
            { name: 'tutor', test: /packages[\\/]ai-gateway[\\/]src[\\/]/ },
            { name: 'terminal', test: /node_modules[\\/]@xterm[\\/]/ },
            { name: 'ui-runtime', test: /node_modules[\\/](react|react-dom|scheduler|zustand|use-sync-external-store)[\\/]/, priority: 3 },
            // The engine uses yaml: left to itself it lands in the studio chunk, which imports the engine (a cycle that crashes on load).
            { name: 'yaml', test: /node_modules[\\/]yaml[\\/]/, priority: 3 },
            // The same for the cryptography behind VPN, TLS and certificates.
            { name: 'crypto', test: /node_modules[\\/]@noble[\\/]/, priority: 3 },
            // Every page needs these three. Left alone they share a chunk with the helpers of the bundler, which React imports as well (a cycle).
            { name: 'site-core', test: /apps[\\/]web[\\/]src[\\/](i18n[\\/]locale|seo[\\/]pages|services[\\/]apiClient)\.ts$/, priority: 3 },
            { name: 'validation', test: /node_modules[\\/]zod[\\/]/ },
            { name: 'topology', includeDependenciesRecursively: true, test: /node_modules[\\/](@xyflow|d3-[^/\\]+)[\\/]/ },
          ],
        },
      },
    },
  },
  worker: {
    format: 'es',
  },
  server: {
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/ccna-preview/**', '**/CCNA Documents/**', '**/output/**'] },
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:5080',
        changeOrigin: true,
      },
    },
  },
});
