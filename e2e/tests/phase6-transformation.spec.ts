import { randomUUID } from 'node:crypto';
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

async function createDatasetWithActiveSchema(
  request: APIRequestContext,
  token: string,
  projectId: string,
  code: string,
  name: string,
): Promise<{ id: string }> {
  const dataset = await apiJson<{ id: string }>(
    request,
    'POST',
    '/datasets',
    token,
    { projectId, code, name, domainType: 'Asset Master' },
    true,
  );
  const schema = await apiJson<{ id: string }>(
    request,
    'POST',
    `/datasets/${dataset.id}/schemas`,
    token,
    {
      fieldsDefinition: [
        { name: 'asset_code', dataType: 'STRING', required: true, nullable: false },
        { name: 'qty', dataType: 'INTEGER', required: true, nullable: false },
      ],
      businessKeyColumns: ['asset_code'],
      validationRuleVersionIds: [],
      changeNote: 'Phase 6 E2E schema v1',
    },
    true,
  );
  await apiJson(
    request,
    'POST',
    `/datasets/${dataset.id}/schemas/${schema.id}/activate`,
    token,
    undefined,
    true,
  );
  return dataset;
}

test.describe('Phase 6 Transformation Workbench & Live Sandbox E2E', () => {
  let worker: { stop: () => Promise<void> } | undefined;

  test.beforeAll(async () => {
    worker = await startWorkerProcess();
  });

  test.afterAll(async () => {
    if (worker) {
      await worker.stop();
    }
  });

  test('SRS Screens 16–17: Pipeline, Transformer, Exec Test (SUCCESS), Heartbeat Cancel (CANCELLED) & Reload Persistence', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const runId = Date.now().toString(36);

    // 1. Setup Org, Project, Roles, Datasets, v1 Parquet (via CR) & 0.5 vCPU/0.5 GB sandbox cap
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
      code: `org-p6-${runId}`,
      name: `Org P6 ${runId}`,
    });
    await apiJson(request, 'POST', `/organizations/${org.id}/members`, adminToken, {
      userId: me.user.id,
      roleIds: [orgAdminRole!.id],
    });

    const project = await apiJson<{ id: string }>(request, 'POST', '/projects', adminToken, {
      organizationId: org.id,
      code: `prj-p6-${runId}`,
      name: `Project P6 ${runId}`,
    });
    await apiJson(request, 'POST', `/projects/${project.id}/members`, adminToken, {
      userId: me.user.id,
      roleIds: [projectAdminRole!.id, dataOperatorRole!.id],
    });

    // Separate Approver user so AntiSelfApprovalPolicy is respected when Admin creates & submits CR
    const approverCreds = {
      email: `approver-p6-${runId}@dmgw.local`,
      password: 'ApproverPass123!',
    };
    const approverUser = await apiJson<{ id: string }>(request, 'POST', '/users', adminToken, {
      email: approverCreds.email,
      fullName: `Approver P6 ${runId}`,
      password: approverCreds.password,
    });
    await apiJson(request, 'POST', `/organizations/${org.id}/members`, adminToken, {
      userId: approverUser.id,
      roleIds: [orgAdminRole!.id],
    });
    await apiJson(request, 'POST', `/projects/${project.id}/members`, adminToken, {
      userId: approverUser.id,
      roleIds: [approverRole!.id],
    });

    const approverLoginRes = await request.post(`${API_BASE}/auth/login`, { data: approverCreds });
    expect(approverLoginRes.ok()).toBeTruthy();
    const { data: approverLogin } = (await approverLoginRes.json()) as {
      data: { accessToken: string };
    };
    const approverToken = approverLogin.accessToken;

    // Cap sandbox resources for Windows 8 GB RAM host constraint
    await apiJson(request, 'PATCH', `/projects/${project.id}/config`, adminToken, {
      configs: [
        { configKey: 'sandbox.max_vcpu', configValue: 0.5 },
        { configKey: 'sandbox.max_memory_gb', configValue: 0.5 },
      ],
    });

    const sourceDs = await createDatasetWithActiveSchema(
      request,
      adminToken,
      project.id,
      `source-ds-${runId}`,
      `Source DS ${runId}`,
    );
    const targetDs = await createDatasetWithActiveSchema(
      request,
      adminToken,
      project.id,
      `target-ds-${runId}`,
      `Target DS ${runId}`,
    );

    const cr1 = await apiJson<{ id: string }>(request, 'POST', '/change-requests', adminToken, {
      datasetId: sourceDs.id,
      requestReason: 'Seed source_ds v1 for Phase 6 E2E',
      items: [
        {
          businessKeyValues: { asset_code: 'EQ-101' },
          changeType: 'INSERT',
          proposedValue: { asset_code: 'EQ-101', qty: 10 },
        },
        {
          businessKeyValues: { asset_code: 'EQ-102' },
          changeType: 'INSERT',
          proposedValue: { asset_code: 'EQ-102', qty: 25 },
        },
      ],
    });
    await apiJson(request, 'POST', `/change-requests/${cr1.id}/submit`, adminToken);
    await apiJson(
      request,
      'POST',
      `/change-requests/${cr1.id}/approve`,
      approverToken,
      { reason: 'Approve source_ds v1' },
      true,
    );
    const { appliedDatasetVersionId: sourceV1Id } = await waitForCrApplied(
      request,
      adminToken,
      cr1.id,
    );

    // 2. Login via UI and navigate to /projects/:projectId/pipelines
    await loginViaUi(page, BOOTSTRAP_ADMIN_CREDENTIALS.email, BOOTSTRAP_ADMIN_CREDENTIALS.password);
    await page.goto(`/projects/${project.id}/pipelines`);
    await expect(page.getByTestId('create-pipeline-form')).toBeVisible();

    // 3. Create Pipeline via UI and verify it appears in pipelines-list
    const pipelineCode = `pipe-p6-${runId}`;
    const pipelineName = `Pipeline P6 ${runId}`;
    await page.getByTestId('pipeline-code-input').fill(pipelineCode);
    await page.getByTestId('pipeline-name-input').fill(pipelineName);
    await page.getByTestId('create-pipeline-btn').click();

    const pipelineCard = page.getByTestId(`select-pipeline-${pipelineCode}`);
    await expect(page.getByTestId('pipelines-list')).toContainText(pipelineName);
    await expect(pipelineCard).toBeVisible();
    await pipelineCard.click();

    // 4. Create Transformer Node via UI and open SRS Screens 16–17 Workbench
    const nodeKey = `double_qty_${runId}`;
    await page.getByTestId('transformer-key-input').fill(nodeKey);
    await page.getByTestId('transformer-name-input').fill('Double Qty Transformer');
    await page.getByTestId('create-transformer-btn').click();

    const openWorkbenchLink = page.getByTestId(`open-workbench-${nodeKey}`);
    await expect(openWorkbenchLink).toBeVisible();
    await openWorkbenchLink.click();
    await expect(page).toHaveURL(
      new RegExp(`/projects/${project.id}/pipelines/\\d+/transformers/\\d+$`),
    );

    // 5. Happy Path Exec Test (Screen 16 -> Screen 17)
    const runtimeSelect = page.getByTestId('runtime-image-select');
    await expect(runtimeSelect).not.toHaveValue('');
    const selectedRuntimeText = await runtimeSelect.locator('option:checked').textContent();
    expect(selectedRuntimeText).toContain('dmgw-py-runtime:1.0.0');
    await expect(page.getByTestId('dep-checkbox-pandas')).toBeChecked();

    const happyCode = [
      'def transform(inputs, context):',
      '    df = inputs["source"].copy()',
      '    df["qty"] = df["qty"] * 2',
      '    print("E2E_TRANSFORM_OK_ROWS:", len(df), flush=True)',
      '    return {"output": df}',
      '',
    ].join('\n');
    await page.getByTestId('source-code-editor').fill(happyCode);
    await page.getByTestId('input-dataset-0').selectOption(sourceDs.id);
    await page.getByTestId('output-dataset-0').selectOption(targetDs.id);

    await page.getByTestId('save-version-btn').click();
    await expect(page.getByTestId('version-history-list').getByTestId('version-item-1')).toBeVisible();

    await page.getByTestId('input-version-select-source').selectOption(sourceV1Id);
    await page.getByTestId('run-exec-test-btn').click();

    await expect(page.getByTestId('selected-run-status')).toHaveText('SUCCESS', {
      timeout: 45_000,
    });
    await expect(page.getByTestId('run-log-viewer')).toContainText('E2E_TRANSFORM_OK_ROWS:', {
      timeout: 15_000,
    });

    // 6. Long-Running Cancel Flow (Screen 17 Heartbeat Cancel)
    const sleepCode = [
      'import time',
      'def transform(inputs, context):',
      '    print("E2E_SLEEPING_NOW", flush=True)',
      '    time.sleep(30)',
      '    return {"output": inputs["source"]}',
      '',
    ].join('\n');
    await page.getByTestId('source-code-editor').fill(sleepCode);
    await page.getByTestId('save-version-btn').click();
    await expect(page.getByTestId('version-history-list').getByTestId('version-item-2')).toBeVisible();

    await page.getByTestId('input-version-select-source').selectOption(sourceV1Id);
    await page.getByTestId('run-exec-test-btn').click();

    await expect(page.getByTestId('selected-run-status')).toHaveText('RUNNING', {
      timeout: 20_000,
    });
    const cancelBtn = page.getByTestId('cancel-run-btn');
    await expect(cancelBtn).toBeVisible();
    await expect(cancelBtn).toBeEnabled();
    await cancelBtn.click();

    await expect(page.getByTestId('selected-run-status')).toHaveText('CANCELLED', {
      timeout: 30_000,
    });

    // 7. Reload Persistence Check
    await page.reload();
    const versionList = page.getByTestId('version-history-list');
    await expect(versionList.getByTestId('version-item-1')).toBeVisible();
    await expect(versionList.getByTestId('version-item-2')).toBeVisible();

    const runsList = page.getByTestId('runs-history-list');
    await expect(runsList).toContainText('SUCCESS');
    await expect(runsList).toContainText('CANCELLED');
  });
});
