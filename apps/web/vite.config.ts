import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `base` is relative so static bundle builds work under subpaths as well as root domains.
export default defineConfig({
  plugins: [react()],
  base: './',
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
