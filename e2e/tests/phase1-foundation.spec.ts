import { expect, test } from '@playwright/test';
import {
  BOOTSTRAP_ADMIN_CREDENTIALS,
  loginAsBootstrapAdmin,
} from '../fixtures/auth.fixture';

test.describe('Phase 1 Foundation E2E', () => {
  test('org -> project -> config ceiling -> data source -> dataset -> rule & schema v1 activation -> reload persistence', async ({
    page,
  }) => {
    const runId = Date.now().toString(36);
    const orgCode = `org-${runId}`;
    const orgName = `Org ${runId}`;
    const projectCode = `prj-${runId}`;
    const projectName = `Project ${runId}`;
    const dsCode = `ds-${runId}`;
    const dsName = `Customer Excel ${runId}`;
    const datasetCode = `asset-${runId}`;
    const datasetName = `Asset Master ${runId}`;
    const ruleCode = `rule-${runId}`;

    // 1. Login as Bootstrap System Admin
    await loginAsBootstrapAdmin(page);

    // 2. On /: Create Organization and add Bootstrap Admin as ORG_ADMIN
    await page.getByTestId('create-org-code').fill(orgCode);
    await page.getByTestId('create-org-name').fill(orgName);
    await page.getByTestId('create-org-submit').click();

    const orgRow = page.getByTestId('organizations-table').locator('tr', { hasText: orgCode });
    await expect(orgRow).toBeVisible();

    const addOrgMemberForm = page.getByTestId('add-org-member-form');
    await expect(addOrgMemberForm).toBeVisible();

    const orgUserSelect = page.getByTestId('org-member-user-select');
    const adminOptionValue = await orgUserSelect
      .locator('option', { hasText: BOOTSTRAP_ADMIN_CREDENTIALS.email })
      .first()
      .getAttribute('value');
    expect(adminOptionValue).toBeTruthy();
    await orgUserSelect.selectOption(adminOptionValue!);
    await addOrgMemberForm.getByLabel('Org Admin').check();
    await page.getByTestId('add-org-member-submit').click();

    const orgMemberRow = page
      .getByTestId('org-members-table')
      .locator('tr', { hasText: BOOTSTRAP_ADMIN_CREDENTIALS.email });
    await expect(orgMemberRow).toBeVisible();
    await expect(orgMemberRow).toContainText('Org Admin');

    // 3. Navigate to /projects, create Project under the new Org, and open Project Detail
    await page.getByTestId('nav-projects').click();
    await expect(page).toHaveURL(/\/projects$/);

    await page.getByTestId('create-project-code').fill(projectCode);
    await page.getByTestId('create-project-name').fill(projectName);
    await page.getByTestId('create-project-submit').click();

    const projectRow = page.getByTestId('projects-table').locator('tr', { hasText: projectCode });
    await expect(projectRow).toBeVisible();
    await projectRow.locator('a[data-testid^="open-project-"]').click();
    await expect(page).toHaveURL(/\/projects\/[^/]+$/);

    // 4. On Project Detail: assign Bootstrap Admin as PROJECT_ADMIN & test config ceiling
    const addProjectMemberForm = page.getByTestId('add-project-member-form');
    const projectUserSelect = page.getByTestId('project-member-user-select');
    const projAdminOptionValue = await projectUserSelect
      .locator('option', { hasText: BOOTSTRAP_ADMIN_CREDENTIALS.email })
      .first()
      .getAttribute('value');
    expect(projAdminOptionValue).toBeTruthy();
    await projectUserSelect.selectOption(projAdminOptionValue!);
    await addProjectMemberForm.getByLabel('Project Admin').check();
    await page.getByTestId('add-project-member-submit').click();

    const projectMemberRow = page
      .getByTestId('project-members-table')
      .locator('tr', { hasText: BOOTSTRAP_ADMIN_CREDENTIALS.email });
    await expect(projectMemberRow).toBeVisible();
    await expect(projectMemberRow).toContainText('Project Admin');

    const configKey = 'upload.max_xlsx_size_mb';
    const configRow = page.getByTestId(`project-config-row-${configKey}`);
    await expect(configRow).toBeVisible();

    // Above ceiling (50) -> CONFIG_EXCEEDS_CEILING
    await page.getByTestId(`project-config-edit-${configKey}`).click();
    await page.getByTestId(`project-config-input-${configKey}`).fill('999');
    await page.getByTestId(`project-config-save-${configKey}`).click();
    await expect(page.getByTestId('project-detail-error')).toContainText('CONFIG_EXCEEDS_CEILING');

    // Valid override within ceiling -> effective value becomes 25
    await page.getByTestId(`project-config-input-${configKey}`).fill('25');
    await page.getByTestId(`project-config-save-${configKey}`).click();
    await expect(page.getByTestId('project-detail-error')).toBeHidden();
    await expect(configRow).toContainText('25');

    // 5. Navigate to Data Sources and create a Data Source
    await page.getByTestId('link-project-data-sources').click();
    await expect(page).toHaveURL(/\/projects\/[^/]+\/data-sources$/);

    await page.getByTestId('create-ds-code').fill(dsCode);
    await page.getByTestId('create-ds-name').fill(dsName);
    await page.getByTestId('create-ds-source-type').fill('Customer Excel');
    await page.getByTestId('create-ds-submit').click();

    const dsRow = page.getByTestId('data-sources-table').locator('tr', { hasText: dsCode });
    await expect(dsRow).toBeVisible();
    await expect(dsRow).toContainText('Customer Excel');

    // 6. Navigate to Datasets, create Dataset, open Dataset Detail, verify badges, go to Schemas
    await page.getByTestId('nav-project-datasets').click();
    await expect(page).toHaveURL(/\/projects\/[^/]+\/datasets$/);

    await page.getByTestId('create-dataset-code').fill(datasetCode);
    await page.getByTestId('create-dataset-name').fill(datasetName);
    await page.getByTestId('create-dataset-domain-type').fill('Asset Master');
    await page.getByTestId('create-dataset-submit').click();

    const datasetRow = page.getByTestId('datasets-table').locator('tr', { hasText: datasetCode });
    await expect(datasetRow).toBeVisible();
    await datasetRow.locator('a[data-testid^="dataset-link-"]').click();
    await expect(page).toHaveURL(/\/projects\/[^/]+\/datasets\/[^/]+$/);

    await expect(page.getByTestId('dataset-detail-bk-lock')).toHaveText('Business Key Unlocked');
    await expect(page.getByTestId('dataset-detail-freshness')).toHaveText('No Published Data');

    await page.getByTestId('manage-schemas-link').click();
    await expect(page).toHaveURL(/\/projects\/[^/]+\/datasets\/[^/]+\/schemas$/);

    // 7. On Schema Management: create Validation Rule, DRAFT Schema (with JSON BK guard), and Activate
    await page.getByTestId('create-rule-code').fill(ruleCode);
    await page.getByTestId('create-rule-name').fill('Asset Code Required');
    await page.getByTestId('create-rule-field-name').fill('asset_code');
    await page.getByTestId('create-rule-type').selectOption('REQUIRED');
    await page.getByTestId('create-rule-severity').selectOption('ERROR');
    await page.getByTestId('create-rule-config').fill('{}');
    await page.getByTestId('create-rule-submit').click();

    const ruleCard = page
      .getByTestId('validation-rules-list')
      .locator('[data-testid^="validation-rule-card-"]', { hasText: ruleCode });
    await expect(ruleCard).toBeVisible();

    // Field 0: asset_code (STRING, BK checked)
    await page.getByTestId('schema-field-name-0').fill('asset_code');
    await page.getByTestId('schema-field-type-0').selectOption('STRING');
    await page.getByTestId('schema-field-bk-0').check();
    await expect(page.getByTestId('schema-field-required-0')).toBeChecked();
    await expect(page.getByTestId('schema-field-nullable-0')).not.toBeChecked();

    // Field 1: asset_name (STRING, required, nullable)
    await page.getByTestId('add-schema-field-button').click();
    await page.getByTestId('schema-field-name-1').fill('asset_name');
    await page.getByTestId('schema-field-type-1').selectOption('STRING');
    await page.getByTestId('schema-field-required-1').check();
    await page.getByTestId('schema-field-nullable-1').check();

    // Field 2: extra_meta (JSON -> BK checkbox must be disabled per CONFLICT-06)
    await page.getByTestId('add-schema-field-button').click();
    await page.getByTestId('schema-field-name-2').fill('extra_meta');
    await page.getByTestId('schema-field-type-2').selectOption('JSON');
    await expect(page.getByTestId('schema-field-bk-2')).toBeDisabled();

    // Attach created validation rule version
    const attachRow = page
      .getByTestId('schema-editor-form')
      .locator('div', { hasText: ruleCode })
      .filter({ has: page.locator('select[data-testid^="attach-rule-select-"]') })
      .first();
    const attachSelect = attachRow.locator('select[data-testid^="attach-rule-select-"]');
    const ruleVersionValue = await attachSelect.locator('option').nth(1).getAttribute('value');
    expect(ruleVersionValue).toBeTruthy();
    await attachSelect.selectOption(ruleVersionValue!);

    await page.getByTestId('schema-change-note').fill('Initial v1 schema');
    await page.getByTestId('save-schema-button').click();

    const schemaV1Row = page.getByTestId('schemas-table').locator('tr', { hasText: 'v1' });
    await expect(schemaV1Row).toBeVisible();
    await expect(schemaV1Row).toContainText('DRAFT');

    // Activate v1 DRAFT
    await schemaV1Row.locator('button[data-testid^="activate-schema-"]').click();
    await expect(page.getByTestId('schema-activation-summary')).toContainText('Activated Schema v1');
    await expect(schemaV1Row).toContainText('ACTIVE');

    // 8. Full browser reload on Schema Management & Dataset Detail to verify persistence
    await page.reload();
    await expect(
      page.getByTestId('schemas-table').locator('tr', { hasText: 'v1' }),
    ).toContainText('ACTIVE');

    const reloadedRuleCard = page
      .getByTestId('validation-rules-list')
      .locator('[data-testid^="validation-rule-card-"]', { hasText: ruleCode });
    await expect(reloadedRuleCard.locator('[data-testid^="rule-field-locked-"]')).toBeVisible();
    await reloadedRuleCard.locator('button[data-testid^="edit-rule-"]').click();
    await expect(
      reloadedRuleCard.locator('input[data-testid^="edit-rule-field-name-"]'),
    ).toBeDisabled();

    await page.getByTestId('back-to-dataset-detail').click();
    await expect(page).toHaveURL(/\/projects\/[^/]+\/datasets\/[^/]+$/);
    await page.reload();
    await expect(page.getByTestId('active-schema-card')).toContainText('v1');
    await expect(page.getByTestId('active-schema-card')).toContainText('1');
  });
});
