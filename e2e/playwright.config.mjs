import { defineConfig, devices } from '@playwright/test';

/**
 * UI contract tests: the console runs against fixture API responses (e2e/fixtures/mock-api.mjs),
 * so every page, theme and viewport can be verified without SQL Server.
 * Full-stack tests (real API + DB) run with E2E_FULLSTACK=1 against a running stack.
 */
const fullStack = process.env.E2E_FULLSTACK === '1';

export default defineConfig({
  testDir: '.',
  testMatch: fullStack ? ['full-stack.spec.mjs'] : ['ui.spec.mjs'],
  outputDir: './test-results',
  fullyParallel: false,
  workers: 2,
  retries: 0,
  timeout: 60_000,
  reporter: [['list'], ['html', { outputFolder: './playwright-report', open: 'never' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
  webServer: fullStack ? undefined : {
    command: 'npm run dev -w @prism/console',
    url: 'http://localhost:5173',
    cwd: '..',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
