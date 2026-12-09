import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  use: {
    baseURL: 'http://localhost:9000',
    screenshot: 'only-on-failure',
    // (in CI, a trace of each failed test, which the workflow uploads: there's no rerunning it
    // locally to see what happened)
    trace: process.env.CI ? 'retain-on-failure' : 'off',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    command: 'npm start',
    url: 'http://localhost:9000',
    reuseExistingServer: true,
    timeout: 60000,
  },
  snapshotDir: 'tests/e2e/screenshots',
});
