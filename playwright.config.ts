import { defineConfig } from '@playwright/test';

// port 80 may be held by another local web server (Apache/Laragon, IIS): the game
// server port is then overridden with TEST_HTTP_PORT
const TEST_HTTP_PORT = process.env.TEST_HTTP_PORT ?? '8090';
const TEST_URL = `http://127.0.0.1:${TEST_HTTP_PORT}`;

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: TEST_URL,
    trace: 'retain-on-failure',
    // headless Chromium renders WebGL in software (SwiftShader), where the sky shader
    // drops the frame rate far enough to break the timing-sensitive tests
    headless: false,
  },
  webServer: {
    command: 'npm run build && node server/js/main.js',
    url: TEST_URL,
    env: { PORT: TEST_HTTP_PORT },
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
