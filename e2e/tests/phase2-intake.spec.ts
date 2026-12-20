import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { BOOTSTRAP_ADMIN_CREDENTIALS, loginAsBootstrapAdmin } from '../fixtures/auth.fixture';
import { startWorkerProcess } from '../fixtures/worker.fixture';

const API_BASE = `http://localhost:${process.env.API_PORT ?? 3001}/api/v1`;

async function apiJson<T>(
  request: APIRequestContext,
  method: 'GET' | 'POST',
  path: string,
  token: string,
  body?: unknown,
  idempotent = false,
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (idempotent) {
    headers['Idempotency-Key'] = randomUUID();
  }
  const res = await request.fetch(`${API_BASE}${path}`, {
    method,
    headers,
    data: body,
  });
  if (!res.ok()) {
    throw new Error(`API ${method} ${path} failed (${res.status()}): ${await res.text()}`);
  }
  const json = (await res.json()) as { data: T };
  return json.data;
}

test.describe('Phase 2 Intake & Profiling/Validation Worker E2E', () => {
  let worker: { stop: () => Promise<void> } | undefined;

  test.beforeAll(async () => {
    worker = await startWorkerProcess();
  });

  test.afterAll(async () => {
    if (worker) {
      await worker.stop();
    }
  });

  test('valid CSV -> smart polling VALID -> Screen 9 profiling; invalid CSV -> smart polling INVALID -> error CSV & Screen 9 breakdown', async ({
    page,
  }) => {
    const runId = Date.now().toString(36);

    // 1. Login as Bootstrap System Admin in UI
    await loginAsBootstrapAdmin(page);

    // 2. Provision prerequisite Phase 1 resources via API
    const loginRes = await page.request.post(`${API_BASE}/auth/login`, {
      data: {
        email: BOOTSTRAP_ADMIN_CREDENTIALS.email,
        password: BOOTSTRAP_ADMIN_CREDENTIALS.password,
      },
    });
    expect(loginRes.ok()).toBeTruthy();
    const loginJson = (await loginRes.json()) as { data: { accessToken: string } };
    const token = loginJson.data.accessToken;

    const me = await apiJson<{ user: { id: string } }>(page.request, 'GET', '/auth/me', token);
    const roles = await apiJson<Array<{ id: string; code: string; scope: string }>>(
      page.request,
      'GET',
      '/roles',
      token,
    );
    const orgAdminRole = roles.find((r) => r.code === 'ORG_ADMIN' && r.scope === 'ORGANIZATION');
    const projectAdminRole = roles.find((r) => r.code === 'PROJECT_ADMIN' && r.scope === 'PROJECT');
    expect(orgAdminRole).toBeTruthy();
    expect(projectAdminRole).toBeTruthy();

    const org = await apiJson<{ id: string }>(page.request, 'POST', '/organizations', token, {
      code: `org-p2-${runId}`,
      name: `Org P2 ${runId}`,
    });
    await apiJson(page.request, 'POST', `/organizations/${org.id}/members`, token, {
      userId: me.user.id,
      roleIds: [orgAdminRole!.id],
    });

    const project = await apiJson<{ id: string }>(page.request, 'POST', '/projects', token, {
      organizationId: org.id,
      code: `prj-p2-${runId}`,
      name: `Project P2 ${runId}`,
    });
    await apiJson(page.request, 'POST', `/projects/${project.id}/members`, token, {
      userId: me.user.id,
      roleIds: [projectAdminRole!.id],
    });

    const dataSource = await apiJson<{ id: string }>(
      page.request,
      'POST',
      '/data-sources',
      token,
      {
        projectId: project.id,
        code: `ds-p2-${runId}`,
        name: `Customer Excel ${runId}`,
        sourceType: 'Customer Excel',
      },
      true,
    );

    const dataset = await apiJson<{ id: string }>(
      page.request,
      'POST',
      '/datasets',
      token,
      {
        projectId: project.id,
        code: `asset-p2-${runId}`,
        name: `Asset Master P2 ${runId}`,
        domainType: 'Asset Master',
      },
      true,
    );

    const rule = await apiJson<{ latestVersion: { id: string } | null }>(
      page.request,
      'POST',
      `/datasets/${dataset.id}/validation-rules`,
      token,
      {
        code: `status-enum-${runId}`,
        name: 'Status Enum',
        fieldName: 'status',
        ruleType: 'ENUM',
        severity: 'ERROR',
        ruleConfig: { allowedValues: ['ACTIVE', 'MAINTENANCE'] },
      },
      true,
    );
    expect(rule.latestVersion?.id).toBeTruthy();

    const schema = await apiJson<{ id: string }>(
      page.request,
      'POST',
      `/datasets/${dataset.id}/schemas`,
      token,
      {
        fieldsDefinition: [
          { name: 'asset_code', dataType: 'STRING', required: true, nullable: false },
          { name: 'asset_name', dataType: 'STRING', required: true, nullable: false },
          { name: 'qty', dataType: 'INTEGER', required: true, nullable: true },
          { name: 'status', dataType: 'STRING', required: true, nullable: false },
        ],
        businessKeyColumns: ['asset_code'],
        validationRuleVersionIds: [rule.latestVersion!.id],
        changeNote: 'Phase 2 E2E v1',
      },
      true,
    );

    await apiJson(
      page.request,
      'POST',
      `/datasets/${dataset.id}/schemas/${schema.id}/activate`,
      token,
      undefined,
      true,
    );

    // 3. Navigate to Dataset Detail -> click manage-imports-link -> Screen 8 (/imports)
    await page.goto(`/projects/${project.id}/datasets/${dataset.id}`);
    await page.getByTestId('manage-imports-link').click();
    await expect(page).toHaveURL(new RegExp(`/projects/${project.id}/datasets/${dataset.id}/imports$`));

    // 4. Valid CSV + Smart Polling + Screen 9 Profiling
    const validCsv = [
      'asset_code,asset_name,qty,status',
      'EQ-001,Pump A,10,ACTIVE',
      'EQ-002,Valve B,5,MAINTENANCE',
      '',
    ].join('\n');

    await page.getByTestId('import-file-input').setInputFiles({
      name: `valid-${runId}.csv`,
      mimeType: 'text/csv',
      buffer: Buffer.from(validCsv, 'utf8'),
    });
    await page.getByTestId('import-datasource-select').selectOption(dataSource.id);
    await page.getByTestId('import-mode-select').selectOption('FULL_IMPORT');

    const [validUploadRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes(`/datasets/${dataset.id}/imports`) && res.request().method() === 'POST',
      ),
      page.getByTestId('import-upload-submit').click(),
    ]);
    expect(validUploadRes.ok()).toBeTruthy();
    const validUploadJson = (await validUploadRes.json()) as { data: { batch: { id: string } } };
    const validBatchId = validUploadJson.data.batch.id;

    // Smart polling transitions status to VALID without reloading
    await expect(page.getByTestId(`batch-status-${validBatchId}`)).toHaveText('VALID', {
      timeout: 20_000,
    });

    await page.getByTestId(`view-batch-${validBatchId}`).click();
    await expect(page).toHaveURL(
      new RegExp(`/projects/${project.id}/datasets/${dataset.id}/imports/${validBatchId}$`),
    );

    await expect(page.getByTestId('batch-detail-status')).toHaveText('VALID');
    await expect(page.getByTestId('profile-total-records')).toHaveText('2');
    await expect(page.getByTestId('profile-duplicate-bk')).toHaveText('0');

    const colStatsTable = page.getByTestId('column-stats-table');
    for (const col of ['asset_code', 'asset_name', 'qty', 'status']) {
      await expect(colStatsTable).toContainText(col);
    }
    await expect(page.getByTestId('validation-run-status')).toHaveText('PASSED');
    await expect(page.getByTestId('validation-total-errors')).toHaveText('0');

    // 5. Invalid CSV + Smart Polling + Error Report Download
    await page.goto(`/projects/${project.id}/datasets/${dataset.id}/imports`);
    await expect(page).toHaveURL(new RegExp(`/projects/${project.id}/datasets/${dataset.id}/imports$`));

    const invalidCsv = [
      'asset_code,asset_name,qty,status',
      'EQ-001,,not_a_number,BROKEN',
      'EQ-001,Dup Asset,3,ACTIVE',
      '',
    ].join('\n');

    await page.getByTestId('import-file-input').setInputFiles({
      name: `invalid-${runId}.csv`,
      mimeType: 'text/csv',
      buffer: Buffer.from(invalidCsv, 'utf8'),
    });
    await page.getByTestId('import-datasource-select').selectOption(dataSource.id);
    await page.getByTestId('import-mode-select').selectOption('FULL_IMPORT');

    const [invalidUploadRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes(`/datasets/${dataset.id}/imports`) && res.request().method() === 'POST',
      ),
      page.getByTestId('import-upload-submit').click(),
    ]);
    expect(invalidUploadRes.ok()).toBeTruthy();
    const invalidUploadJson = (await invalidUploadRes.json()) as {
      data: { batch: { id: string } };
    };
    const invalidBatchId = invalidUploadJson.data.batch.id;

    // Smart polling transitions status to INVALID without reloading
    await expect(page.getByTestId(`batch-status-${invalidBatchId}`)).toHaveText('INVALID', {
      timeout: 20_000,
    });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId(`download-error-report-${invalidBatchId}`).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`batch-${invalidBatchId}-errors.csv`);

    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const errorCsvText = await fs.readFile(downloadPath!, 'utf8');
    expect(errorCsvText).toContain(
      'rowNumber,businessKey,fieldName,ruleCode,ruleVersion,ruleType,severity,rawValue,errorMessage',
    );
    expect(errorCsvText).toContain('EQ-001');
    expect(errorCsvText).toContain('not_a_number');
    expect(errorCsvText).toContain('BROKEN');

    await page.getByTestId(`view-batch-${invalidBatchId}`).click();
    await expect(page).toHaveURL(
      new RegExp(`/projects/${project.id}/datasets/${dataset.id}/imports/${invalidBatchId}$`),
    );

    await expect(page.getByTestId('validation-run-status')).toHaveText('FAILED');
    const totalErrorsText = await page.getByTestId('validation-total-errors').innerText();
    expect(Number(totalErrorsText)).toBeGreaterThan(0);
    await expect(page.getByTestId('validation-rules-breakdown')).toBeVisible();
  });
});
