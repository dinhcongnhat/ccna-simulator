import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `base` is relative so static bundle builds work under subpaths as well as root domains.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: 'lab-catalog', test: /packages[\\/]engine[\\/]src[\\/]labs[\\/]catalog[\\/]/, priority: 2 },
            { name: 'assessments', test: /packages[\\/]engine[\\/]src[\\/](exam|pbq)[\\/]/, priority: 2 },
            { name: 'simulation', test: /packages[\\/]engine[\\/]src[\\/]/ },
            { name: 'storage', test: /node_modules[\\/]dexie[\\/]/ },
            { name: 'tutor', test: /packages[\\/]ai-gateway[\\/]src[\\/]/ },
            { name: 'terminal', test: /node_modules[\\/]@xterm[\\/]/ },
            { name: 'ui-runtime', test: /node_modules[\\/](react|react-dom|scheduler|zustand|use-sync-external-store)[\\/]/, priority: 3 },
            // The engine uses yaml: left to itself it lands in the studio chunk, which imports the engine (a cycle that crashes on load).
            { name: 'yaml', test: /node_modules[\\/]yaml[\\/]/, priority: 3 },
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
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:5080',
        changeOrigin: true,
      },
    },
  },
});
