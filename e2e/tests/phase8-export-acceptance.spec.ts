import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { BOOTSTRAP_ADMIN_CREDENTIALS, loginViaUi } from '../fixtures/auth.fixture';
import { startWorkerProcess } from '../fixtures/worker.fixture';

const API_BASE = `http://localhost:${process.env.API_PORT ?? 3001}/api/v1`;

async function apiJson<T>(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PATCH',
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

async function loginApi(
  request: APIRequestContext,
  email: string,
  password: string,
): Promise<string> {
  const res = await request.post(`${API_BASE}/auth/login`, {
    data: { email, password },
  });
  if (!res.ok()) {
    throw new Error(`Login failed for ${email} (${res.status()}): ${await res.text()}`);
  }
  const json = (await res.json()) as { data: { accessToken: string } };
  return json.data.accessToken;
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

function extractDeliveryId(feedbackText: string | null): string {
  const match = feedbackText?.match(/#(\d+)/);
  if (!match?.[1]) {
    throw new Error(`Could not extract delivery ID from feedback: ${String(feedbackText)}`);
  }
  return match[1];
}

test.describe('Phase 8 Export & Delivery E2E', () => {
  let worker: { stop: () => Promise<void> } | undefined;

  test.beforeAll(async () => {
    worker = await startWorkerProcess();
  });

  test.afterAll(async () => {
    if (worker) {
      await worker.stop();
    }
  });

  test('SRS Screen 21 & AC-25: Export XLSX/CSV, Smart Polling, Delivery Metadata, Authenticated Downloads & Reload Persistence', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const runId = Date.now().toString(36);

    // 1. Fast API Setup: Org, Project, Operator, Approver (anti-self-approval), Data Requester (403 check), Dataset v1
    const adminToken = await loginApi(
      request,
      BOOTSTRAP_ADMIN_CREDENTIALS.email,
      BOOTSTRAP_ADMIN_CREDENTIALS.password,
    );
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
    const dataRequesterRole = roles.find(
      (r) => r.code === 'DATA_REQUESTER' && r.scope === 'PROJECT',
    );
    expect(orgAdminRole).toBeTruthy();
    expect(projectAdminRole).toBeTruthy();
    expect(dataOperatorRole).toBeTruthy();
    expect(approverRole).toBeTruthy();
    expect(dataRequesterRole).toBeTruthy();

    const org = await apiJson<{ id: string }>(request, 'POST', '/organizations', adminToken, {
      code: `org-p8-${runId}`,
      name: `Org P8 ${runId}`,
    });
    await apiJson(request, 'POST', `/organizations/${org.id}/members`, adminToken, {
      userId: me.user.id,
      roleIds: [orgAdminRole!.id],
    });

    const project = await apiJson<{ id: string }>(request, 'POST', '/projects', adminToken, {
      organizationId: org.id,
      code: `prj-p8-${runId}`,
      name: `Project P8 ${runId}`,
    });

    const createProjectUser = async (
      prefix: string,
      password: string,
      projectRoleIds: string[],
    ): Promise<{ email: string; password: string; token: string }> => {
      const email = `${prefix}-p8-${runId}@dmgw.local`;
      const user = await apiJson<{ id: string }>(request, 'POST', '/users', adminToken, {
        email,
        fullName: `${prefix} P8 ${runId}`,
        password,
      });
      await apiJson(request, 'POST', `/organizations/${org.id}/members`, adminToken, {
        userId: user.id,
        roleIds: [orgAdminRole!.id],
      });
      await apiJson(request, 'POST', `/projects/${project.id}/members`, adminToken, {
        userId: user.id,
        roleIds: projectRoleIds,
      });
      const token = await loginApi(request, email, password);
      return { email, password, token };
    };

    const operator = await createProjectUser('operator', 'OperatorPass123!', [
      projectAdminRole!.id,
      dataOperatorRole!.id,
    ]);
    const approver = await createProjectUser('approver', 'ApproverPass123!', [approverRole!.id]);
    const requester = await createProjectUser('requester', 'RequesterPass123!', [
      dataRequesterRole!.id,
    ]);

    const dataset = await apiJson<{ id: string; code: string; name: string }>(
      request,
      'POST',
      '/datasets',
      operator.token,
      {
        projectId: project.id,
        code: `ds_exp_${runId}`,
        name: `Export Dataset ${runId}`,
        domainType: 'Asset Master',
      },
      true,
    );

    const schema = await apiJson<{ id: string }>(
      request,
      'POST',
      `/datasets/${dataset.id}/schemas`,
      operator.token,
      {
        fieldsDefinition: [
          { name: 'asset_code', dataType: 'STRING', required: true, nullable: false },
          { name: 'name', dataType: 'STRING', required: true, nullable: false },
          { name: 'qty', dataType: 'INTEGER', required: true, nullable: false },
          { name: 'meta', dataType: 'JSON', required: false, nullable: true },
        ],
        businessKeyColumns: ['asset_code'],
        validationRuleVersionIds: [],
        changeNote: 'Phase 8 E2E export schema v1',
      },
      true,
    );
    await apiJson(
      request,
      'POST',
      `/datasets/${dataset.id}/schemas/${schema.id}/activate`,
      operator.token,
      undefined,
      true,
    );

    const cr = await apiJson<{ id: string }>(request, 'POST', '/change-requests', operator.token, {
      datasetId: dataset.id,
      requestReason: 'Seed dataset v1 rows for Phase 8 export E2E',
      items: [
        {
          businessKeyValues: { asset_code: 'EQ-001' },
          changeType: 'INSERT',
          proposedValue: {
            asset_code: 'EQ-001',
            name: 'Pump, "Alpha"',
            qty: 12,
            meta: { zone: 'north', tier: 1 },
          },
        },
        {
          businessKeyValues: { asset_code: 'EQ-002' },
          changeType: 'INSERT',
          proposedValue: {
            asset_code: 'EQ-002',
            name: 'Valve Beta',
            qty: 5,
            meta: { zone: 'south', tier: 2 },
          },
        },
      ],
    });
    await apiJson(request, 'POST', `/change-requests/${cr.id}/submit`, operator.token);
    await apiJson(
      request,
      'POST',
      `/change-requests/${cr.id}/approve`,
      approver.token,
      { reason: 'Approve dataset v1 for export acceptance' },
      true,
    );
    const { appliedDatasetVersionId: v1Id } = await waitForCrApplied(
      request,
      operator.token,
      cr.id,
    );

    // RBAC check: DATA_REQUESTER lacks export:read -> 403
    const forbiddenRes = await request.get(`${API_BASE}/datasets/${dataset.id}/exports`, {
      headers: { Authorization: `Bearer ${requester.token}` },
    });
    expect(forbiddenRes.status()).toBe(403);

    // 2. UI Flow as Operator
    await loginViaUi(page, operator.email, operator.password);

    await page.goto(`/projects/${project.id}/datasets/${dataset.id}`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByTestId('manage-exports-link')).toBeVisible();
    await expect(page.getByText(dataset.name)).toBeVisible();

    await page.goto(`/projects/${project.id}/datasets/${dataset.id}/versions/${v1Id}`, {
      waitUntil: 'domcontentloaded',
    });
    const exportVersionLink = page.getByTestId('export-this-version-link');
    await expect(exportVersionLink).toBeVisible();
    await exportVersionLink.click();

    await expect(page).toHaveURL(
      new RegExp(`/projects/${project.id}/datasets/${dataset.id}/exports\\?versionId=${v1Id}`),
    );
    await expect(page.getByTestId('export-version-select')).toHaveValue(v1Id);

    // 3. XLSX Export + Smart Polling + Delivery Metadata + ZIP/XLSX Download
    await page.getByTestId('export-format-select').selectOption('XLSX');
    await page.getByTestId('export-reason-input').fill('E2E XLSX delivery');
    await page.getByTestId('create-export-submit').click();

    const feedback = page.getByTestId('export-create-feedback');
    await expect(feedback).toContainText('queued (XLSX)');
    const xlsxId = extractDeliveryId(await feedback.textContent());

    await expect(page.getByTestId(`delivery-status-${xlsxId}`)).toHaveText('COMPLETED', {
      timeout: 30_000,
    });
    await expect(page.getByTestId(`delivery-version-link-${xlsxId}`)).toHaveAttribute(
      'href',
      `/projects/${project.id}/datasets/${dataset.id}/versions/${v1Id}`,
    );

    await page.getByTestId(`inspect-delivery-${xlsxId}`).click();
    const detailPanel = page.getByTestId('delivery-detail-panel');
    await expect(detailPanel).toBeVisible();
    await expect(detailPanel).toContainText(xlsxId);
    await expect(detailPanel).toContainText(dataset.id);
    await expect(detailPanel).toContainText(v1Id);
    await expect(detailPanel).toContainText('XLSX');
    await expect(detailPanel).toContainText(/\.xlsx/);
    await expect(detailPanel).toContainText(/[a-f0-9]{64}/);
    await expect(
      detailPanel.locator('div', { hasText: /^Record Count/ }).locator('dd'),
    ).toHaveText('2');

    const [xlsxDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId(`download-delivery-${xlsxId}`).click(),
    ]);
    expect(xlsxDownload.suggestedFilename()).toMatch(/\.xlsx$/);
    const xlsxPath = await xlsxDownload.path();
    expect(xlsxPath).toBeTruthy();
    const xlsxBytes = fs.readFileSync(xlsxPath!);
    expect(xlsxBytes.length).toBeGreaterThan(100);
    expect(xlsxBytes[0]).toBe(0x50);
    expect(xlsxBytes[1]).toBe(0x4b);

    // 4. CSV Export + Smart Polling + UTF-8 BOM & Escaping Verification
    await page.getByTestId('export-format-select').selectOption('CSV');
    await page.getByTestId('create-export-submit').click();

    await expect(feedback).toContainText('queued (CSV)');
    const csvId = extractDeliveryId(await feedback.textContent());
    expect(csvId).not.toBe(xlsxId);

    await expect(page.getByTestId(`delivery-status-${csvId}`)).toHaveText('COMPLETED', {
      timeout: 30_000,
    });

    const [csvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId(`download-delivery-${csvId}`).click(),
    ]);
    expect(csvDownload.suggestedFilename()).toMatch(/\.csv$/);
    const csvPath = await csvDownload.path();
    expect(csvPath).toBeTruthy();
    const csvBytes = fs.readFileSync(csvPath!);
    expect(csvBytes[0]).toBe(0xef);
    expect(csvBytes[1]).toBe(0xbb);
    expect(csvBytes[2]).toBe(0xbf);

    const csvText = csvBytes.subarray(3).toString('utf8');
    expect(csvText).toContain('asset_code,name,qty,meta');
    expect(csvText).toContain('"Pump, ""Alpha"""');
    expect(csvText).toContain('north');
    expect(csvText).not.toContain('[object Object]');

    // 5. Reload Persistence
    await page.reload();
    await expect(page.getByTestId(`delivery-row-${xlsxId}`)).toBeVisible();
    await expect(page.getByTestId(`delivery-status-${xlsxId}`)).toHaveText('COMPLETED');
    await expect(page.getByTestId(`delivery-row-${csvId}`)).toBeVisible();
    await expect(page.getByTestId(`delivery-status-${csvId}`)).toHaveText('COMPLETED');
  });
});
