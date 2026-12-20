import { defineConfig, devices } from '@playwright/test';

// End-to-end tests run against the production build (`vite preview`).
// `chromium` verifies Network Academy in unmodified default Vietnamese (`vi`) locale.
// `upstream-en` verifies all 4 original upstream specs with `en` locale selected (ADR-005).
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    {
      name: 'chromium',
      testMatch: /academy-.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, ...launchOptions() },
    },
    {
      name: 'upstream-en',
      testIgnore: [/screenshots\.spec\.ts/, /academy-.*\.spec\.ts/],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        storageState: {
          cookies: [],
          origins: [
            {
              origin: 'http://localhost:4173',
              localStorage: [{ name: 'academy:locale', value: 'en' }],
            },
          ],
        },
        ...launchOptions(),
      },
    },
    {
      name: 'screenshots',
      testMatch: /screenshots\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 860 },
        deviceScaleFactor: 2,
        colorScheme: 'light',
        ...launchOptions(),
      },
    },
  ],
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
});

function launchOptions() {
  const executablePath = process.env.PW_CHROMIUM_PATH;
  return executablePath ? { launchOptions: { executablePath } } : {};
}
