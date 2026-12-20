import * as path from 'path';
import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';

dotenv.config({ path: path.resolve(__dirname, '../apps/backend/.env') });

const webPort = Number(process.env.WEB_PORT ?? 3000);
const apiPort = Number(process.env.API_PORT ?? 3001);

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${webPort}`,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  // Chromium only for lightweight Windows Native execution (Phase 0 §3.7)
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @dmgw/backend start:api',
      url: `http://localhost:${apiPort}/api/v1/health`,
      cwd: path.resolve(__dirname, '..'),
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      command: 'pnpm --filter @dmgw/web start',
      url: `http://localhost:${webPort}/login`,
      cwd: path.resolve(__dirname, '..'),
      reuseExistingServer: true,
      timeout: 60_000,
    },
  ],
});
