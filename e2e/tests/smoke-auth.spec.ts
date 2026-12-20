import { expect, test } from '@playwright/test';
import {
  BOOTSTRAP_ADMIN_CREDENTIALS,
  loginAsBootstrapAdmin,
} from '../fixtures/auth.fixture';

test.describe('Phase 0 Auth & Workspace Shell Smoke E2E', () => {
  test('unauthenticated redirect -> login -> health OK -> reload keeps session -> logout blocks home', async ({
    page,
  }) => {
    // 1. Visiting protected / redirects to /login
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);

    // 2. Invalid credentials show standard API Error Envelope
    await page.getByLabel('Email').fill(BOOTSTRAP_ADMIN_CREDENTIALS.email);
    await page.getByLabel('Password').fill('WrongPassword999!');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toBeVisible();
    await expect(page.getByTestId('login-error')).toContainText('UNAUTHORIZED');

    // 3. Valid login enters Workspace Shell
    await loginAsBootstrapAdmin(page);
    await expect(page.getByTestId('user-fullname')).toHaveText(
      BOOTSTRAP_ADMIN_CREDENTIALS.fullName,
    );

    // 4. Health status displays OK for all 4 infrastructure services
    await expect(page.getByTestId('health-overall-status')).toHaveText('OK', {
      timeout: 15_000,
    });
    for (const service of ['postgres', 'redis', 'minio', 'duckdb']) {
      await expect(page.getByTestId(`health-service-${service}`)).toContainText('up', {
        ignoreCase: true,
      });
    }

    // 5. Full browser reload retains session via HttpOnly Refresh Cookie silent refresh
    await page.reload();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('user-email')).toHaveText(
      BOOTSTRAP_ADMIN_CREDENTIALS.email.toLowerCase(),
    );

    // 6. Logout clears session and redirects to /login; protected route stays blocked
    await page.getByTestId('logout-button').click();
    await expect(page).toHaveURL(/\/login$/);

    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
  });
});
