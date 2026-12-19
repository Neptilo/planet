import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run build && node server/js/main.js',
    url: 'http://127.0.0.1',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
