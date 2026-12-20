import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { BOOTSTRAP_ADMIN_CREDENTIALS, loginViaUi } from '../fixtures/auth.fixture';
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

test.describe('Phase 4 Change Management & Governance E2E', () => {
  let worker: { stop: () => Promise<void> } | undefined;

  test.beforeAll(async () => {
    worker = await startWorkerProcess();
  });

  test.afterAll(async () => {
    if (worker) {
      await worker.stop();
    }
  });

  test('2-actor governance: Operator submits Import CR + Manual CR -> bundles & validates Change Set -> Approver approves -> v1 applied & BK locked', async ({
    page,
  }) => {
    const runId = Date.now().toString(36);

    // 1. Provision Org, Project, DataSource, Dataset, Active Schema & 2 users via Bootstrap Admin API
    const loginRes = await page.request.post(`${API_BASE}/auth/login`, {
      data: {
        email: BOOTSTRAP_ADMIN_CREDENTIALS.email,
        password: BOOTSTRAP_ADMIN_CREDENTIALS.password,
      },
    });
    expect(loginRes.ok()).toBeTruthy();
    const { data: loginData } = (await loginRes.json()) as { data: { accessToken: string } };
    const adminToken = loginData.accessToken;

    const me = await apiJson<{ user: { id: string } }>(page.request, 'GET', '/auth/me', adminToken);
    const roles = await apiJson<Array<{ id: string; code: string; scope: string }>>(
      page.request,
      'GET',
      '/roles',
      adminToken,
    );
    const orgAdminRole = roles.find((r) => r.code === 'ORG_ADMIN' && r.scope === 'ORGANIZATION');
    const projectAdminRole = roles.find((r) => r.code === 'PROJECT_ADMIN' && r.scope === 'PROJECT');
    const dataOperatorRole = roles.find((r) => r.code === 'DATA_OPERATOR' && r.scope === 'PROJECT');
    const approverRole = roles.find((r) => r.code === 'APPROVER' && r.scope === 'PROJECT');
    expect(orgAdminRole).toBeTruthy();
    expect(projectAdminRole).toBeTruthy();
    expect(dataOperatorRole).toBeTruthy();
    expect(approverRole).toBeTruthy();

    const org = await apiJson<{ id: string }>(page.request, 'POST', '/organizations', adminToken, {
      code: `org-p4-${runId}`,
      name: `Org P4 ${runId}`,
    });
    await apiJson(page.request, 'POST', `/organizations/${org.id}/members`, adminToken, {
      userId: me.user.id,
      roleIds: [orgAdminRole!.id],
    });

    const project = await apiJson<{ id: string }>(page.request, 'POST', '/projects', adminToken, {
      organizationId: org.id,
      code: `prj-p4-${runId}`,
      name: `Project P4 ${runId}`,
    });
    await apiJson(page.request, 'POST', `/projects/${project.id}/members`, adminToken, {
      userId: me.user.id,
      roleIds: [projectAdminRole!.id],
    });

    const dataSource = await apiJson<{ id: string }>(
      page.request,
      'POST',
      '/data-sources',
      adminToken,
      {
        projectId: project.id,
        code: `ds-p4-${runId}`,
        name: `Asset Source P4 ${runId}`,
        sourceType: 'Customer Excel',
      },
      true,
    );

    const dataset = await apiJson<{ id: string }>(
      page.request,
      'POST',
      '/datasets',
      adminToken,
      {
        projectId: project.id,
        code: `asset-p4-${runId}`,
        name: `Asset Master P4 ${runId}`,
        domainType: 'Asset Master',
      },
      true,
    );

    const schema = await apiJson<{ id: string }>(
      page.request,
      'POST',
      `/datasets/${dataset.id}/schemas`,
      adminToken,
      {
        fieldsDefinition: [
          { name: 'asset_code', dataType: 'STRING', required: true, nullable: false },
          { name: 'asset_name', dataType: 'STRING', required: true, nullable: false },
          { name: 'qty', dataType: 'INTEGER', required: true, nullable: true },
          { name: 'status', dataType: 'STRING', required: true, nullable: false },
        ],
        businessKeyColumns: ['asset_code'],
        validationRuleVersionIds: [],
        changeNote: 'Phase 4 E2E v1',
      },
      true,
    );

    await apiJson(
      page.request,
      'POST',
      `/datasets/${dataset.id}/schemas/${schema.id}/activate`,
      adminToken,
      undefined,
      true,
    );

    const operatorCreds = {
      email: `operator-p4-${runId}@dmgw.local`,
      password: 'OperatorPass123!',
    };
    const approverCreds = {
      email: `approver-p4-${runId}@dmgw.local`,
      password: 'ApproverPass123!',
    };

    const operatorUser = await apiJson<{ id: string }>(page.request, 'POST', '/users', adminToken, {
      email: operatorCreds.email,
      fullName: `Operator P4 ${runId}`,
      password: operatorCreds.password,
    });
    const approverUser = await apiJson<{ id: string }>(page.request, 'POST', '/users', adminToken, {
      email: approverCreds.email,
      fullName: `Approver P4 ${runId}`,
      password: approverCreds.password,
    });

    await apiJson(page.request, 'POST', `/organizations/${org.id}/members`, adminToken, {
      userId: operatorUser.id,
      roleIds: [orgAdminRole!.id],
    });
    await apiJson(page.request, 'POST', `/organizations/${org.id}/members`, adminToken, {
      userId: approverUser.id,
      roleIds: [orgAdminRole!.id],
    });
    await apiJson(page.request, 'POST', `/projects/${project.id}/members`, adminToken, {
      userId: operatorUser.id,
      roleIds: [dataOperatorRole!.id],
    });
    await apiJson(page.request, 'POST', `/projects/${project.id}/members`, adminToken, {
      userId: approverUser.id,
      roleIds: [approverRole!.id],
    });

    const datasetBasePath = `/projects/${project.id}/datasets/${dataset.id}`;

    // 2. Actor 1 (Operator): Import -> Reconcile -> Submit Import CR -> Create & Submit Manual CR -> Bundle & Validate CS
    await loginViaUi(page, operatorCreds.email, operatorCreds.password);

    await page.goto(`${datasetBasePath}/imports`);
    await expect(page).toHaveURL(new RegExp(`${datasetBasePath}/imports$`));

    const csv = [
      'asset_code,asset_name,qty,status',
      'EQ-001,Pump A,10,ACTIVE',
      'EQ-002,Valve B,5,MAINTENANCE',
      '',
    ].join('\n');

    const batchId = await uploadCsvBatch(page, dataset.id, dataSource.id, `p4-${runId}.csv`, csv);
    await expect(page.getByTestId(`batch-status-${batchId}`)).toHaveText('VALID', {
      timeout: 25_000,
    });

    await page.getByTestId(`view-batch-${batchId}`).click();
    await expect(page).toHaveURL(new RegExp(`${datasetBasePath}/imports/${batchId}$`));
    await expect(page.getByTestId('batch-detail-status')).toHaveText('VALID');

    await page.getByTestId('run-reconciliation-button').click();
    await expect(page).toHaveURL(new RegExp(`${datasetBasePath}/reconciliations/[^/]+$`));
    await expect(page.getByTestId('reconciliation-status')).toHaveText('COMPLETED', {
      timeout: 25_000,
    });
    await expect(page.getByTestId('import-cr-card')).toBeVisible();
    await expect(page.getByTestId('import-cr-status')).toHaveText('DRAFT');

    await page.getByTestId('open-import-cr-link').click();
    await expect(page).toHaveURL(new RegExp(`${datasetBasePath}/change-requests/[^/]+$`));
    await expect(page.getByTestId('cr-detail-status')).toHaveText('DRAFT');

    await page.getByTestId('submit-cr-btn').click();
    await expect(page.getByTestId('cr-detail-status')).toHaveText('SUBMITTED');

    // Create Manual CR with INSERT EQ-003 and submit
    await page.goto(`${datasetBasePath}/change-requests`);
    await expect(page.getByTestId('create-manual-cr-form')).toBeVisible();
    await page.getByTestId('manual-cr-reason-input').fill('Manual addition of Motor C');
    await page.getByTestId('create-manual-cr-submit').click();
    await expect(page).toHaveURL(new RegExp(`${datasetBasePath}/change-requests/[^/]+$`));

    await expect(page.getByTestId('manual-item-editor')).toBeVisible();
    await page.getByTestId('manual-item-type').selectOption('INSERT');
    await page.getByTestId('manual-item-bk-asset_code').fill('EQ-003');
    await page.getByTestId('manual-item-insert-asset_name').fill('Motor C');
    await page.getByTestId('manual-item-insert-qty').fill('3');
    await page.getByTestId('manual-item-insert-status').fill('ACTIVE');
    await page.getByTestId('manual-item-add-btn').click();
    await expect(page.getByRole('cell', { name: 'EQ-003', exact: true })).toBeVisible();

    await page.getByTestId('submit-cr-btn').click();
    await expect(page.getByTestId('cr-detail-status')).toHaveText('SUBMITTED');
    await expect(page.getByTestId('cr-submit-grouping-warning')).toBeVisible();

    // Bundle both SUBMITTED CRs into a Change Set & run combined validation
    await page.goto(`${datasetBasePath}/change-sets`);
    const bundleBtn = page.getByTestId('bundle-all-eligible-btn');
    await expect(bundleBtn).toBeEnabled();
    await expect(bundleBtn).toContainText('(2)');
    await bundleBtn.click();

    await expect(page).toHaveURL(new RegExp(`${datasetBasePath}/change-sets/[^/]+$`));
    const csId = page.url().split('/').pop()!;
    expect(csId).toBeTruthy();

    await expect(page.getByTestId('cs-completeness-banner')).toContainText('100% Complete');
    const membersTable = page.getByTestId('cs-members-table');
    await expect(membersTable.locator('tbody tr')).toHaveCount(2);
    await expect(membersTable.getByText('ACTIVE', { exact: true })).toHaveCount(2);

    await page.getByTestId('validate-cs-btn').click();
    await expect(page.getByTestId('cs-detail-status')).toHaveText('READY_FOR_APPROVAL', {
      timeout: 25_000,
    });

    await page.getByTestId('logout-button').click();
    await expect(page).toHaveURL(/\/login$/);

    // 3. Actor 2 (Approver): Review Change Set -> Approve -> Verify v1 & Business Key Locked + reload persistence
    await loginViaUi(page, approverCreds.email, approverCreds.password);

    await page.goto(`${datasetBasePath}/change-sets/${csId}`);
    await expect(page.getByTestId('cs-detail-status')).toHaveText('READY_FOR_APPROVAL');
    await expect(page.getByTestId('cs-completeness-banner')).toContainText('100% Complete');
    const approverMembersTable = page.getByTestId('cs-members-table');
    await expect(approverMembersTable.locator('tbody tr')).toHaveCount(2);
    await expect(approverMembersTable).toContainText('IMPORT');
    await expect(approverMembersTable).toContainText('MANUAL');
    await expect(page.getByTestId('cs-validation-panel')).toContainText('PASSED');

    await page.getByTestId('approve-cs-btn').click();
    await expect(page.getByTestId('cs-detail-status')).toHaveText('APPLIED', {
      timeout: 25_000,
    });
    await expect(page.getByTestId('cs-applied-version')).toContainText('v1');
    await expect(page.getByTestId('cs-approvals-table')).toContainText('APPROVED');

    // Verify Dataset Detail shows v1 (CS_APPLY, 3 records) and Business Key Locked
    await page.goto(datasetBasePath);
    const versionCard = page.getByTestId('current-version-card');
    await expect(versionCard).toContainText('v1');
    await expect(versionCard).toContainText('CS_APPLY');
    await expect(versionCard).toContainText('3');
    await expect(page.getByTestId('dataset-detail-bk-lock')).toHaveText('Business Key Locked');

    await page.reload();
    await expect(versionCard).toContainText('v1');
    await expect(versionCard).toContainText('CS_APPLY');
    await expect(versionCard).toContainText('3');
    await expect(page.getByTestId('dataset-detail-bk-lock')).toHaveText('Business Key Locked');
  });
});
