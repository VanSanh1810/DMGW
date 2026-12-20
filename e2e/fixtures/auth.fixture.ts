import { expect, type Page } from '@playwright/test';

export const BOOTSTRAP_ADMIN_CREDENTIALS = {
  email: process.env.BOOTSTRAP_ADMIN_EMAIL ?? 'admin@dmgw.local',
  password: process.env.BOOTSTRAP_ADMIN_PASSWORD ?? 'ChangeMe123!',
  fullName: process.env.BOOTSTRAP_ADMIN_NAME ?? 'System Administrator',
};

/**
 * Reusable E2E authentication helper for Swarm Phase 1+ Test Agents.
 */
export async function loginViaUi(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('user-email')).toHaveText(email.toLowerCase());
}

export async function loginAsBootstrapAdmin(page: Page): Promise<void> {
  await loginViaUi(page, BOOTSTRAP_ADMIN_CREDENTIALS.email, BOOTSTRAP_ADMIN_CREDENTIALS.password);
}
