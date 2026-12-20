import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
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

async function uploadCsvBatch(
  page: Page,
  datasetId: string,
  dataSourceId: string,
  fileName: string,
  csv: string,
): Promise<string> {
  await page.getByTestId('import-file-input').setInputFiles({
    name: fileName,
    mimeType: 'text/csv',
    buffer: Buffer.from(csv, 'utf8'),
  });
  await page.getByTestId('import-datasource-select').selectOption(dataSourceId);
  await page.getByTestId('import-mode-select').selectOption('FULL_IMPORT');

  const [uploadRes] = await Promise.all([
    page.waitForResponse(
      (res) =>
        res.url().includes(`/datasets/${datasetId}/imports`) && res.request().method() === 'POST',
    ),
    page.getByTestId('import-upload-submit').click(),
  ]);
  expect(uploadRes.ok()).toBeTruthy();
  const uploadJson = (await uploadRes.json()) as { data: { batch: { id: string } } };
  return uploadJson.data.batch.id;
}

test.describe('Phase 3 Reconciliation & Conflict Resolution E2E', () => {
  let worker: { stop: () => Promise<void> } | undefined;

  test.beforeAll(async () => {
    worker = await startWorkerProcess();
  });

  test.afterAll(async () => {
    if (worker) {
      await worker.stop();
    }
  });

  test('Batch 1 -> Run Reconciliation -> Screen 10 httpfs Diff & Auto CR; Batch 2 competing -> CONFLICT -> Screen 11 Resolve & SM-1C -> reload persistence', async ({
    page,
  }) => {
    const runId = Date.now().toString(36);

    // 1. Login as Bootstrap System Admin in UI
    await loginAsBootstrapAdmin(page);

    // 2. Provision fresh Org, Project, DataSource, Dataset, and Active Schema via API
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
      code: `org-p3-${runId}`,
      name: `Org P3 ${runId}`,
    });
    await apiJson(page.request, 'POST', `/organizations/${org.id}/members`, token, {
      userId: me.user.id,
      roleIds: [orgAdminRole!.id],
    });

    const project = await apiJson<{ id: string }>(page.request, 'POST', '/projects', token, {
      organizationId: org.id,
      code: `prj-p3-${runId}`,
      name: `Project P3 ${runId}`,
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
        code: `ds-p3-${runId}`,
        name: `Asset Source ${runId}`,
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
        code: `asset-p3-${runId}`,
        name: `Asset Master P3 ${runId}`,
        domainType: 'Asset Master',
      },
      true,
    );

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
        validationRuleVersionIds: [],
        changeNote: 'Phase 3 E2E v1',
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

    // 3. Batch 1 -> Run Reconciliation -> Screen 10 httpfs Diff & Auto CR
    const importsUrl = `/projects/${project.id}/datasets/${dataset.id}/imports`;
    await page.goto(importsUrl);
    await expect(page).toHaveURL(new RegExp(`${importsUrl}$`));

    const batch1Csv = [
      'asset_code,asset_name,qty,status',
      'EQ-001,Pump A,10,ACTIVE',
      'EQ-002,Valve B,5,MAINTENANCE',
      '',
    ].join('\n');

    const batch1Id = await uploadCsvBatch(
      page,
      dataset.id,
      dataSource.id,
      `batch1-${runId}.csv`,
      batch1Csv,
    );

    await expect(page.getByTestId(`batch-status-${batch1Id}`)).toHaveText('VALID', {
      timeout: 25_000,
    });

    await page.getByTestId(`view-batch-${batch1Id}`).click();
    await expect(page).toHaveURL(new RegExp(`${importsUrl}/${batch1Id}$`));
    await expect(page.getByTestId('batch-detail-status')).toHaveText('VALID');

    await page.getByTestId('run-reconciliation-button').click();
    await expect(page).toHaveURL(
      new RegExp(`/projects/${project.id}/datasets/${dataset.id}/reconciliations/[^/]+$`),
    );

    await expect(page.getByTestId('reconciliation-status')).toHaveText('COMPLETED', {
      timeout: 25_000,
    });
    await expect(page.getByTestId('summary-insert')).toHaveText('2');
    await expect(page.getByTestId('summary-conflict')).toHaveText('0');
    await expect(page.getByTestId('import-cr-card')).toBeVisible();
    await expect(page.getByTestId('import-cr-status')).toHaveText('DRAFT');

    const diffTable = page.getByTestId('diff-items-table');
    await expect(diffTable).toContainText('EQ-001');
    await expect(diffTable).toContainText('EQ-002');

    const searchInput = page.getByTestId('diff-search-bk');
    await searchInput.fill('EQ-001');
    await expect(diffTable).toContainText('EQ-001');
    await expect(diffTable).not.toContainText('EQ-002');
    await searchInput.fill('');
    await expect(diffTable).toContainText('EQ-002');

    await page.reload();
    await expect(page.getByTestId('reconciliation-status')).toHaveText('COMPLETED');
    await expect(page.getByTestId('import-cr-card')).toBeVisible();
    await expect(page.getByTestId('import-cr-status')).toHaveText('DRAFT');

    // 4. Batch 2 competing -> CONFLICT -> Screen 11 Resolve & SM-1C -> reload persistence
    await page.goto(importsUrl);
    await expect(page).toHaveURL(new RegExp(`${importsUrl}$`));

    const batch2Csv = [
      'asset_code,asset_name,qty,status',
      'EQ-001,Pump A Revised,10,ACTIVE',
      'EQ-003,Motor C,2,ACTIVE',
      '',
    ].join('\n');

    const batch2Id = await uploadCsvBatch(
      page,
      dataset.id,
      dataSource.id,
      `batch2-${runId}.csv`,
      batch2Csv,
    );

    await expect(page.getByTestId(`batch-status-${batch2Id}`)).toHaveText('VALID', {
      timeout: 25_000,
    });

    await page.getByTestId(`view-batch-${batch2Id}`).click();
    await expect(page).toHaveURL(new RegExp(`${importsUrl}/${batch2Id}$`));
    await expect(page.getByTestId('batch-detail-status')).toHaveText('VALID');

    await page.getByTestId('run-reconciliation-button').click();
    await expect(page).toHaveURL(
      new RegExp(`/projects/${project.id}/datasets/${dataset.id}/reconciliations/[^/]+$`),
    );
    const rec2Url = page.url();

    await expect(page.getByTestId('reconciliation-status')).toHaveText('COMPLETED', {
      timeout: 25_000,
    });
    await expect(page.getByTestId('summary-insert')).toHaveText('1');
    await expect(page.getByTestId('summary-conflict')).toHaveText('1');
    await expect(page.getByTestId('import-cr-card')).toBeVisible();
    await expect(page.getByTestId('import-cr-status')).toHaveText('DRAFT');

    await page.getByTestId('open-conflicts-link').first().click();
    await expect(page).toHaveURL(
      new RegExp(`/projects/${project.id}/datasets/${dataset.id}/reconciliations/[^/]+/conflicts$`),
    );

    const conflictsList = page.getByTestId('conflicts-list');
    await expect(conflictsList).toBeVisible();
    await expect(conflictsList).toContainText('EQ-001');
    await expect(conflictsList).toContainText('asset_name');
    await expect(conflictsList).toContainText('Pump A');
    await expect(conflictsList).toContainText('Pump A Revised');

    const conflictCard = page.locator('[data-testid^="conflict-card-"]').first();
    await expect(conflictCard).toBeVisible();
    const cardTestId = await conflictCard.getAttribute('data-testid');
    expect(cardTestId).toBeTruthy();
    const conflictId = cardTestId!.replace('conflict-card-', '');

    // Resolve conflict (OPEN -> RESOLVED)
    await page.getByTestId(`conflict-value-input-${conflictId}`).fill('Pump A Approved');
    await page.getByTestId(`conflict-reason-input-${conflictId}`).fill('Confirmed with plant lead');
    await page.getByTestId(`resolve-conflict-submit-${conflictId}`).click();

    await expect(page.getByTestId(`conflict-status-${conflictId}`)).toHaveText('RESOLVED');
    await expect(conflictCard).toContainText('Pump A Approved');

    // Update resolution (SM-1C: RESOLVED -> RESOLVED)
    await page.getByTestId(`conflict-value-input-${conflictId}`).fill('Pump A Final v2');
    await page
      .getByTestId(`conflict-reason-input-${conflictId}`)
      .fill('Revised during DRAFT review');
    await page.getByTestId(`resolve-conflict-submit-${conflictId}`).click();

    await expect(conflictCard).toContainText('Pump A Final v2');
    await expect(conflictCard).toContainText('Pump A Approved');

    // Reload Screen 11 -> persistence check
    await page.reload();
    await expect(page.getByTestId(`conflict-status-${conflictId}`)).toHaveText('RESOLVED');
    await expect(page.getByTestId(`conflict-card-${conflictId}`)).toContainText('Pump A Final v2');

    // Navigate back to Screen 10 for Reconciliation 2 -> resolved value reflected in diff table
    await page.goto(rec2Url);
    await expect(page.getByTestId('diff-items-table')).toContainText('Pump A Final v2');
  });
});
