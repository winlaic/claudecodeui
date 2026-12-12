import { defineConfig } from '@playwright/test';
import path from 'node:path';

export default defineConfig({
  testDir: './src/modules',
  testMatch: '**/tests/e2e/*.spec.ts',
  workers: 1,
  timeout: 60_000,
  outputDir: './tmp/playwright-results',
  use: { baseURL: 'http://127.0.0.1:5188', locale: 'en-US', launchOptions: { executablePath: process.env.CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--disable-dev-shm-usage'] } },
  webServer: [
    { command: 'node_modules/.bin/tsx --tsconfig server/tsconfig.json scripts/codex-browser-server.ts', url: 'http://127.0.0.1:3088/api/auth/status', timeout: 120_000, reuseExistingServer: false,
      env: { HOST: '127.0.0.1', SERVER_PORT: '3088', VITE_PORT: '5188', TMPDIR: path.resolve('tmp'), IS_PLATFORM: 'false' } },
    { command: 'npm run client', url: 'http://127.0.0.1:5188', timeout: 120_000, reuseExistingServer: false,
      env: { HOST: '127.0.0.1', SERVER_PORT: '3088', VITE_PORT: '5188', TMPDIR: path.resolve('tmp'), VITE_IS_PLATFORM: 'false' } },
  ],
});
