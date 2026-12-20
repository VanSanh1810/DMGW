import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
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

async function waitForCrApplied(
  request: APIRequestContext,
  token: string,
  crId: string,
  timeoutMs = 25_000,
): Promise<{ appliedDatasetVersionId: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const cr = await apiJson<{ status: string; appliedDatasetVersionId: string | null }>(
      request,
      'GET',
      `/change-requests/${crId}`,
      token,
    );
    if (cr.status === 'APPLIED' && cr.appliedDatasetVersionId) {
      return { appliedDatasetVersionId: cr.appliedDatasetVersionId };
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for Change Request ${crId} to reach APPLIED`);
}

test.describe('Phase 5 Versioning, Data Viewer & Audit History E2E', () => {
  let worker: { stop: () => Promise<void> } | undefined;

  test.beforeAll(async () => {
    worker = await startWorkerProcess();
  });

  test.afterAll(async () => {
    if (worker) {
      await worker.stop();
    }
  });

  test('SRS Screen 5 (Version History & Live DuckDB Data Viewer) + SRS Screen 20 (System & Project Audit History)', async ({
    page,
    request,
  }) => {
    const runId = Date.now().toString(36);

    // 1. Setup Org, Project, Dataset, Active Schema, and 2 real versions (v1 SUPERSEDED, v2 PUBLISHED) via API
    const adminLoginRes = await request.post(`${API_BASE}/auth/login`, {
      data: {
        email: BOOTSTRAP_ADMIN_CREDENTIALS.email,
        password: BOOTSTRAP_ADMIN_CREDENTIALS.password,
      },
    });
    expect(adminLoginRes.ok()).toBeTruthy();
    const { data: adminLogin } = (await adminLoginRes.json()) as { data: { accessToken: string } };
    const adminToken = adminLogin.accessToken;

    const me = await apiJson<{ user: { id: string } }>(request, 'GET', '/auth/me', adminToken);
    const roles = await apiJson<Array<{ id: string; code: string; scope: string }>>(
      request,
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

    const org = await apiJson<{ id: string }>(request, 'POST', '/organizations', adminToken, {
      code: `org-p5-${runId}`,
      name: `Org P5 ${runId}`,
    });
    await apiJson(request, 'POST', `/organizations/${org.id}/members`, adminToken, {
      userId: me.user.id,
      roleIds: [orgAdminRole!.id],
    });

    const project = await apiJson<{ id: string }>(request, 'POST', '/projects', adminToken, {
      organizationId: org.id,
      code: `prj-p5-${runId}`,
      name: `Project P5 ${runId}`,
    });
    await apiJson(request, 'POST', `/projects/${project.id}/members`, adminToken, {
      userId: me.user.id,
      roleIds: [projectAdminRole!.id, approverRole!.id],
    });

    // Separate Operator user so AntiSelfApprovalPolicy is respected when Admin approves CRs
    const operatorCreds = {
      email: `operator-p5-${runId}@dmgw.local`,
      password: 'OperatorPass123!',
    };
    const operatorUser = await apiJson<{ id: string }>(request, 'POST', '/users', adminToken, {
      email: operatorCreds.email,
      fullName: `Operator P5 ${runId}`,
      password: operatorCreds.password,
    });
    await apiJson(request, 'POST', `/organizations/${org.id}/members`, adminToken, {
      userId: operatorUser.id,
      roleIds: [orgAdminRole!.id],
    });
    await apiJson(request, 'POST', `/projects/${project.id}/members`, adminToken, {
      userId: operatorUser.id,
      roleIds: [dataOperatorRole!.id],
    });

    const opLoginRes = await request.post(`${API_BASE}/auth/login`, {
      data: operatorCreds,
    });
    expect(opLoginRes.ok()).toBeTruthy();
    const { data: opLogin } = (await opLoginRes.json()) as { data: { accessToken: string } };
    const operatorToken = opLogin.accessToken;

    const dataset = await apiJson<{ id: string }>(
      request,
      'POST',
      '/datasets',
      adminToken,
      {
        projectId: project.id,
        code: `asset-p5-${runId}`,
        name: `Asset Master P5 ${runId}`,
        domainType: 'Asset Master',
      },
      true,
    );

    const schema = await apiJson<{ id: string }>(
      request,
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
        changeNote: 'Phase 5 E2E schema v1',
      },
      true,
    );

    await apiJson(
      request,
      'POST',
      `/datasets/${dataset.id}/schemas/${schema.id}/activate`,
      adminToken,
      undefined,
      true,
    );

    // Produce v1 via Manual CR 1 (2 records)
    const cr1 = await apiJson<{ id: string }>(
      request,
      'POST',
      '/change-requests',
      operatorToken,
      {
        datasetId: dataset.id,
        requestReason: 'Initial v1 seed records',
        items: [
          {
            businessKeyValues: { asset_code: 'EQ-001' },
            changeType: 'INSERT',
            proposedValue: {
              asset_code: 'EQ-001',
              asset_name: 'Pump Alpha',
              qty: 10,
              status: 'ACTIVE',
            },
          },
          {
            businessKeyValues: { asset_code: 'EQ-002' },
            changeType: 'INSERT',
            proposedValue: {
              asset_code: 'EQ-002',
              asset_name: 'Valve Beta',
              qty: 5,
              status: 'MAINTENANCE',
            },
          },
        ],
      },
    );
    await apiJson(request, 'POST', `/change-requests/${cr1.id}/submit`, operatorToken);
    await apiJson(
      request,
      'POST',
      `/change-requests/${cr1.id}/approve`,
      adminToken,
      { reason: 'Approve v1' },
      true,
    );
    const { appliedDatasetVersionId: v1Id } = await waitForCrApplied(request, adminToken, cr1.id);

    // Create a stale DRAFT CR on v1 so applying v2 emits a guaranteed SYSTEM CR_MARKED_UNAVAILABLE audit event
    await apiJson<{ id: string }>(request, 'POST', '/change-requests', operatorToken, {
      datasetId: dataset.id,
      requestReason: 'Stale draft CR to trigger SYSTEM audit event',
      items: [
        {
          businessKeyValues: { asset_code: 'EQ-999' },
          changeType: 'INSERT',
          proposedValue: {
            asset_code: 'EQ-999',
            asset_name: 'Stale Unit',
            qty: 1,
            status: 'ACTIVE',
          },
        },
      ],
    });

    // Produce v2 via Manual CR 2 (update EQ-001 qty -> 25, insert EQ-003) -> v1 becomes SUPERSEDED, v2 PUBLISHED
    const cr2 = await apiJson<{ id: string }>(
      request,
      'POST',
      '/change-requests',
      operatorToken,
      {
        datasetId: dataset.id,
        requestReason: 'Update Pump Alpha qty and add Motor Gamma',
        items: [
          {
            businessKeyValues: { asset_code: 'EQ-001' },
            changeType: 'UPDATE',
            fieldName: 'qty',
            proposedValue: 25,
          },
          {
            businessKeyValues: { asset_code: 'EQ-003' },
            changeType: 'INSERT',
            proposedValue: {
              asset_code: 'EQ-003',
              asset_name: 'Motor Gamma',
              qty: 15,
              status: 'ACTIVE',
            },
          },
        ],
      },
    );
    await apiJson(request, 'POST', `/change-requests/${cr2.id}/submit`, operatorToken);
    await apiJson(
      request,
      'POST',
      `/change-requests/${cr2.id}/approve`,
      adminToken,
      { reason: 'Approve v2' },
      true,
    );
    const { appliedDatasetVersionId: v2Id } = await waitForCrApplied(request, adminToken, cr2.id);

    const datasetBasePath = `/projects/${project.id}/datasets/${dataset.id}`;

    // 2. Login via UI and navigate to Dataset Detail -> Version History (SRS Screen 5)
    await loginViaUi(page, BOOTSTRAP_ADMIN_CREDENTIALS.email, BOOTSTRAP_ADMIN_CREDENTIALS.password);

    await page.goto(datasetBasePath);
    await expect(page.getByTestId('manage-versions-link')).toBeVisible();
    await expect(page.getByTestId('open-current-version-link')).toBeVisible();

    await page.getByTestId('manage-versions-link').click();
    await expect(page).toHaveURL(new RegExp(`${datasetBasePath}/versions$`));

    // Verify v2 (PUBLISHED) and v1 (SUPERSEDED) render in versionNumber DESC order
    const versionRows = page.getByTestId('versions-table').locator('tbody tr');
    await expect(versionRows).toHaveCount(2);
    await expect(versionRows.nth(0)).toHaveAttribute('data-testid', `version-row-${v2Id}`);
    await expect(versionRows.nth(0)).toContainText('v2');
    await expect(versionRows.nth(0)).toContainText('PUBLISHED');
    await expect(versionRows.nth(0)).toContainText('3');
    await expect(versionRows.nth(0)).toContainText(`CR #${cr2.id}`);

    await expect(versionRows.nth(1)).toHaveAttribute('data-testid', `version-row-${v1Id}`);
    await expect(versionRows.nth(1)).toContainText('v1');
    await expect(versionRows.nth(1)).toContainText('SUPERSEDED');
    await expect(versionRows.nth(1)).toContainText('2');
    await expect(versionRows.nth(1)).toContainText(`CR #${cr1.id}`);

    // Status filter: SUPERSEDED shows only v1; reset to ALL shows both
    await page.getByTestId('versions-filter-status').selectOption('SUPERSEDED');
    await expect(versionRows).toHaveCount(1);
    await expect(page.getByTestId(`version-row-${v1Id}`)).toBeVisible();
    await expect(page.getByTestId(`version-row-${v2Id}`)).toHaveCount(0);

    await page.getByTestId('versions-filter-status').selectOption('ALL');
    await expect(versionRows).toHaveCount(2);

    // 3. Open v2 Version Detail -> Data Viewer (live DuckDB Parquet query) & Changes/Provenance
    await page.getByTestId(`version-link-${v2Id}`).click();
    await expect(page).toHaveURL(new RegExp(`${datasetBasePath}/versions/${v2Id}$`));

    await expect(page.getByTestId('tab-data-viewer')).toBeVisible();
    await expect(page.getByTestId('viewer-total-count')).toContainText('3');
    const viewerTable = page.getByTestId('viewer-rows-table');
    await expect(viewerTable.getByRole('cell', { name: 'EQ-001', exact: true })).toBeVisible();
    await expect(viewerTable.getByRole('cell', { name: 'Pump Alpha', exact: true })).toBeVisible();
    await expect(viewerTable.getByRole('cell', { name: '25', exact: true })).toBeVisible();
    await expect(viewerTable.getByRole('cell', { name: 'EQ-002', exact: true })).toBeVisible();
    await expect(viewerTable.getByRole('cell', { name: 'EQ-003', exact: true })).toBeVisible();
    await expect(viewerTable.getByRole('cell', { name: 'Motor Gamma', exact: true })).toBeVisible();

    // Filter builder: status EQ ACTIVE -> 2 rows (EQ-001 & EQ-003)
    await page.getByTestId('viewer-filter-field').selectOption('status');
    await page.getByTestId('viewer-filter-op').selectOption('EQ');
    await page.getByTestId('viewer-filter-value').fill('ACTIVE');
    await page.getByTestId('viewer-add-filter').click();

    await expect(page.getByTestId('viewer-total-count')).toContainText('2');
    await expect(viewerTable.locator('tbody tr')).toHaveCount(2);
    await expect(viewerTable.getByRole('cell', { name: 'EQ-002', exact: true })).toHaveCount(0);

    // Sort by qty DESC -> EQ-001 (25) before EQ-003 (15)
    await page.getByTestId('viewer-sort-field').selectOption('qty');
    await page.getByTestId('viewer-sort-dir').selectOption('DESC');
    await expect(viewerTable.locator('tbody tr').nth(0)).toContainText('EQ-001');
    await expect(viewerTable.locator('tbody tr').nth(1)).toContainText('EQ-003');

    // Clear & Business Key Search for EQ-002
    await page.getByTestId('viewer-clear').click();
    await expect(page.getByTestId('viewer-total-count')).toContainText('3');
    await page.getByTestId('viewer-search-input').fill('EQ-002');
    await page.getByTestId('viewer-apply').click();
    await expect(page.getByTestId('viewer-total-count')).toContainText('1');
    await expect(viewerTable.getByRole('cell', { name: 'Valve Beta', exact: true })).toBeVisible();

    // Switch to Changes & Provenance tab
    await page.getByTestId('tab-changes-provenance').click();
    await expect(page.getByText('Change Summary', { exact: true })).toBeVisible();
    await expect(page.getByText('Parent Version Comparison', { exact: true })).toBeVisible();
    await expect(
      page.locator(`a[href="${datasetBasePath}/versions/${v1Id}"]`).filter({ hasText: 'v1' }).first(),
    ).toBeVisible();
    await expect(
      page
        .locator(`a[href="${datasetBasePath}/change-requests/${cr2.id}"]`)
        .filter({ hasText: `Change Request #${cr2.id}` }),
    ).toBeVisible();

    // 4. SRS Screen 20: System Audit History (/admin/audit) via nav-admin-audit
    await page.getByTestId('nav-admin-audit').click();
    await expect(page).toHaveURL(/\/admin\/audit$/);

    await page.getByTestId('audit-filter-action').fill('CR_APPROVED_APPLIED');
    await page.getByTestId('audit-filter-project-id').fill(project.id);
    await page.getByTestId('audit-filter-apply').click();

    await expect(page).toHaveURL(/action=CR_APPROVED_APPLIED/);
    const auditTable = page.getByTestId('audit-table');
    await expect(auditTable.locator('tbody tr').first()).toContainText('CR_APPROVED_APPLIED');

    // Open detail modal and assert afterValue JSON contains versionNumber
    await auditTable.locator('button[data-testid^="audit-detail-btn-"]').first().click();
    await expect(page.getByTestId('audit-detail-modal')).toBeVisible();
    await expect(page.getByTestId('audit-detail-before')).toBeVisible();
    await expect(page.getByTestId('audit-detail-after')).toContainText('"versionNumber": 2');
    await page.getByTestId('audit-detail-close').click();
    await expect(page.getByTestId('audit-detail-modal')).toHaveCount(0);

    // 5. SRS Screen 20: Project Audit History (/projects/:p/audit) via nav-project-audit + SYSTEM filter + reload persistence
    await page.getByTestId('nav-project-audit').click();
    await expect(page).toHaveURL(new RegExp(`/projects/${project.id}/audit$`));

    await page.getByTestId('audit-filter-actor-type').selectOption('SYSTEM');
    await page.getByTestId('audit-filter-apply').click();

    await expect(page).toHaveURL(/actorType=SYSTEM/);
    await expect(page.getByTestId('audit-table')).toContainText('SYSTEM');
    await expect(page.getByTestId('audit-table')).toContainText('CR_MARKED_UNAVAILABLE');

    // Reload and verify URL-synced filter state & filtered audit rows persist cleanly
    await page.reload();
    await expect(page).toHaveURL(/actorType=SYSTEM/);
    await expect(page.getByTestId('audit-filter-actor-type')).toHaveValue('SYSTEM');
    await expect(page.getByTestId('audit-table')).toContainText('SYSTEM');
    await expect(page.getByTestId('audit-table')).toContainText('CR_MARKED_UNAVAILABLE');
  });
});
