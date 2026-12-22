import { defineConfig } from 'vitest/config';

/** Unit tests for the parts of the web app that need no browser. Playwright runs `e2e/`. */
export default defineConfig({ test: { include: ['test/**/*.test.ts'] } });
