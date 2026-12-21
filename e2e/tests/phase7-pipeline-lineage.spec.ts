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
): Promise<{ id: string; code: string; name: string }> {
  const dataset = await apiJson<{ id: string; code: string; name: string }>(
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
      changeNote: 'Phase 7 E2E schema v1',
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

test.describe('Phase 7 Pipeline DAG, Draft Publish & Lineage E2E', () => {
  let worker: { stop: () => Promise<void> } | undefined;

  test.beforeAll(async () => {
    worker = await startWorkerProcess();
  });

  test.afterAll(async () => {
    if (worker) {
      await worker.stop();
    }
  });

  test('SRS Screens 14–19: DAG Graph, Layout, Exec Test Preview, Execute -> Publish Draft, Dataset B v1 Viewer, Lineage & Executions', async ({
    page,
    request,
  }) => {
    test.setTimeout(180_000);
    const runId = Date.now().toString(36);

    // 1. Fast API Setup: Org, Project, Operator/Admin, Approver, Sandbox 0.5 vCPU / 0.5 GB cap, ds_a v1, ds_b, empty Pipeline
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
      code: `org-p7-${runId}`,
      name: `Org P7 ${runId}`,
    });
    await apiJson(request, 'POST', `/organizations/${org.id}/members`, adminToken, {
      userId: me.user.id,
      roleIds: [orgAdminRole!.id],
    });

    const project = await apiJson<{ id: string }>(request, 'POST', '/projects', adminToken, {
      organizationId: org.id,
      code: `prj-p7-${runId}`,
      name: `Project P7 ${runId}`,
    });

    const operatorCreds = {
      email: `operator-p7-${runId}@dmgw.local`,
      password: 'OperatorPass123!',
    };
    const operatorUser = await apiJson<{ id: string }>(request, 'POST', '/users', adminToken, {
      email: operatorCreds.email,
      fullName: `Operator P7 ${runId}`,
      password: operatorCreds.password,
    });
    await apiJson(request, 'POST', `/organizations/${org.id}/members`, adminToken, {
      userId: operatorUser.id,
      roleIds: [orgAdminRole!.id],
    });
    await apiJson(request, 'POST', `/projects/${project.id}/members`, adminToken, {
      userId: operatorUser.id,
      roleIds: [projectAdminRole!.id, dataOperatorRole!.id],
    });

    const approverCreds = {
      email: `approver-p7-${runId}@dmgw.local`,
      password: 'ApproverPass123!',
    };
    const approverUser = await apiJson<{ id: string }>(request, 'POST', '/users', adminToken, {
      email: approverCreds.email,
      fullName: `Approver P7 ${runId}`,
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

    const operatorLoginRes = await request.post(`${API_BASE}/auth/login`, { data: operatorCreds });
    expect(operatorLoginRes.ok()).toBeTruthy();
    const { data: operatorLogin } = (await operatorLoginRes.json()) as {
      data: { accessToken: string };
    };
    const operatorToken = operatorLogin.accessToken;

    const approverLoginRes = await request.post(`${API_BASE}/auth/login`, { data: approverCreds });
    expect(approverLoginRes.ok()).toBeTruthy();
    const { data: approverLogin } = (await approverLoginRes.json()) as {
      data: { accessToken: string };
    };
    const approverToken = approverLogin.accessToken;

    // Windows 8 GB RAM host constraint: cap sandbox resources BEFORE any run
    await apiJson(request, 'PATCH', `/projects/${project.id}/config`, operatorToken, {
      configs: [
        { configKey: 'sandbox.max_vcpu', configValue: 0.5 },
        { configKey: 'sandbox.max_memory_gb', configValue: 0.5 },
      ],
    });

    const dsA = await createDatasetWithActiveSchema(
      request,
      operatorToken,
      project.id,
      `ds_a_${runId}`,
      `Dataset A ${runId}`,
    );
    const dsB = await createDatasetWithActiveSchema(
      request,
      operatorToken,
      project.id,
      `ds_b_${runId}`,
      `Dataset B ${runId}`,
    );

    const cr1 = await apiJson<{ id: string }>(request, 'POST', '/change-requests', operatorToken, {
      datasetId: dsA.id,
      requestReason: 'Seed Dataset A v1 for Phase 7 E2E',
      items: [
        {
          businessKeyValues: { asset_code: 'A-001' },
          changeType: 'INSERT',
          proposedValue: { asset_code: 'A-001', qty: 10 },
        },
        {
          businessKeyValues: { asset_code: 'A-002' },
          changeType: 'INSERT',
          proposedValue: { asset_code: 'A-002', qty: 25 },
        },
      ],
    });
    await apiJson(request, 'POST', `/change-requests/${cr1.id}/submit`, operatorToken);
    await apiJson(
      request,
      'POST',
      `/change-requests/${cr1.id}/approve`,
      approverToken,
      { reason: 'Approve Dataset A v1' },
      true,
    );
    const { appliedDatasetVersionId: dsAV1Id } = await waitForCrApplied(
      request,
      operatorToken,
      cr1.id,
    );

    const pipeline = await apiJson<{ id: string }>(
      request,
      'POST',
      '/pipelines',
      operatorToken,
      {
        projectId: project.id,
        code: `pipe_${runId}`,
        name: 'Phase 7 E2E Pipeline',
      },
      true,
    );

    // 2. Login via UI as Operator/Admin
    await loginViaUi(page, operatorCreds.email, operatorCreds.password);

    // 3. Build Pipeline DAG A -> Transformer -> B & Save Layout (Screens 14–15)
    await page.goto(`/projects/${project.id}/pipelines/${pipeline.id}`);
    await expect(page.getByTestId('dag-canvas')).toBeVisible();
    await expect(page.getByTestId('active-version-badge')).toHaveText('v1');

    // Add DataNode src_a for ds_a
    await page.getByTestId('add-data-node-dataset').selectOption(dsA.id);
    await page.getByTestId('add-data-node-key').fill('src_a');
    await page.getByTestId('add-data-node-name').fill('Source A');
    await page.getByTestId('add-data-node-btn').click();
    await expect(page.getByTestId('dag-node-src_a')).toBeVisible();

    // Add TransformerNode tf_double
    await page.getByTestId('add-transformer-node-key').fill('tf_double');
    await page.getByTestId('add-transformer-node-name').fill('Double Qty');
    await page.getByTestId('add-transformer-node-btn').click();
    await expect(page.getByTestId('dag-node-tf_double')).toBeVisible();

    // Add DataNode tgt_b for ds_b
    await page.getByTestId('add-data-node-dataset').selectOption(dsB.id);
    await page.getByTestId('add-data-node-key').fill('tgt_b');
    await page.getByTestId('add-data-node-name').fill('Target B');
    await page.getByTestId('add-data-node-btn').click();
    await expect(page.getByTestId('dag-node-tgt_b')).toBeVisible();

    // Add Edge src_a -> tf_double (contractKey = source)
    await page.getByTestId('add-edge-source').selectOption('src_a');
    await page.getByTestId('add-edge-target').selectOption('tf_double');
    await page.getByTestId('add-edge-contract-key').fill('source');
    await page.getByTestId('add-edge-btn').click();

    // Add Edge tf_double -> tgt_b (contractKey = output)
    await page.getByTestId('add-edge-source').selectOption('tf_double');
    await page.getByTestId('add-edge-target').selectOption('tgt_b');
    await page.getByTestId('add-edge-contract-key').fill('output');
    await page.getByTestId('add-edge-btn').click();

    // Save Graph Version -> transitions to v2 and shows 3 / 100 nodes
    await page.getByTestId('graph-change-note').fill('Initial A->T->B DAG');
    await page.getByTestId('save-graph-btn').click();
    await expect(page.getByTestId('active-version-badge')).toHaveText('v2');
    await expect(page.getByTestId('dag-node-count')).toHaveText('3 / 100 nodes');

    // Update X position of tf_double and Save Layout -> version stays v2
    await page.getByTestId('node-posx-tf_double').fill('420');
    await page.getByTestId('save-layout-btn').click();
    await expect(page.getByTestId('graph-status-banner')).toContainText('Layout saved');
    await expect(page.getByTestId('active-version-badge')).toHaveText('v2');

    // 4. Open Workbench -> Save Version -> Run EXEC_TEST -> Verify Preview (Screens 16–17)
    await page.getByTestId('dag-node-tf_double').getByRole('link', { name: 'Workbench' }).click();
    await expect(page).toHaveURL(
      new RegExp(`/projects/${project.id}/pipelines/${pipeline.id}/transformers/\\d+$`),
    );

    const transformCode = [
      'def transform(inputs, context):',
      '    df = inputs["source"].copy()',
      '    df["qty"] = df["qty"] * 2',
      '    print("P7_E2E_TRANSFORM_OK", flush=True)',
      '    return {"output": df}',
      '',
    ].join('\n');
    await page.getByTestId('source-code-editor').fill(transformCode);
    await page.getByTestId('input-dataset-0').selectOption(dsA.id);
    await page.getByTestId('output-dataset-0').selectOption(dsB.id);
    await expect(page.getByTestId('dep-checkbox-pandas')).toBeChecked();

    await page.getByTestId('save-version-btn').click();
    await expect(page.getByTestId('version-history-list').getByTestId('version-item-1')).toBeVisible();

    await page.getByTestId('input-version-select-source').selectOption(dsAV1Id);
    await page.getByTestId('run-exec-test-btn').click();

    await expect(page.getByTestId('selected-run-status')).toHaveText('SUCCESS', {
      timeout: 60_000,
    });
    await expect(page.getByTestId('run-log-viewer')).toContainText('P7_E2E_TRANSFORM_OK', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('exec-test-preview-panel')).toBeVisible();
    const execPreviewTable = page.getByTestId('exec-test-preview-table');
    await expect(execPreviewTable).toContainText('A-001');
    await expect(execPreviewTable).toContainText('20');
    await expect(execPreviewTable).toContainText('A-002');
    await expect(execPreviewTable).toContainText('50');

    // 5. Run EXECUTE -> Open Draft Review -> Publish Draft (Screen 17 -> Screen 18)
    const [executeRes] = await Promise.all([
      page.waitForResponse(
        (res) => res.url().includes('/execute') && res.request().method() === 'POST',
      ),
      page.getByTestId('run-execute-btn').click(),
    ]);
    expect(executeRes.ok()).toBeTruthy();
    const executeBody = (await executeRes.json()) as { data: { run: { id: string } } };
    const executeRunId = executeBody.data.run.id;

    await expect(page.getByTestId(`run-item-${executeRunId}`)).toContainText('SUCCESS', {
      timeout: 60_000,
    });
    await expect(page.getByTestId('selected-run-status')).toHaveText('SUCCESS');
    await expect(page.getByTestId('open-draft-review-link')).toContainText('Active', {
      timeout: 15_000,
    });

    await page.getByTestId('open-draft-review-link').click();
    await expect(page).toHaveURL(
      new RegExp(`/projects/${project.id}/pipelines/${pipeline.id}/transformers/\\d+/draft$`),
    );

    await expect(page.getByTestId('draft-inputs-table')).toContainText('source');
    await expect(page.getByTestId('draft-outputs-list')).toContainText('output');
    const draftPreviewTable = page.getByTestId('draft-output-preview-table');
    await expect(draftPreviewTable).toContainText('A-001');
    await expect(draftPreviewTable).toContainText('20');
    await expect(draftPreviewTable).toContainText('A-002');
    await expect(draftPreviewTable).toContainText('50');

    await page.getByTestId('publish-draft-btn').click();
    await expect(page.getByTestId('publish-success-banner')).toBeVisible();
    await expect(page.getByTestId('published-execution-link')).toBeVisible();
    const publishedVersionLink = page.getByTestId('published-version-link-output');
    await expect(publishedVersionLink).toBeVisible();

    // 6. Verify Published Dataset B v1 Data in Screen 5 -> Open Lazy Lineage Viewer (Screen 5 -> Screen 19)
    await publishedVersionLink.click();
    await expect(page).toHaveURL(
      new RegExp(`/projects/${project.id}/datasets/${dsB.id}/versions/\\d+$`),
    );

    const viewerRowsTable = page.getByTestId('viewer-rows-table');
    await expect(viewerRowsTable).toContainText('A-001');
    await expect(viewerRowsTable).toContainText('20');
    await expect(viewerRowsTable).toContainText('A-002');
    await expect(viewerRowsTable).toContainText('50');

    await page.getByTestId('open-lineage-link').click();
    await expect(page).toHaveURL(new RegExp(`/projects/${project.id}/lineage/\\d+$`));

    const lineageRootCard = page.getByTestId('lineage-root-card');
    await expect(lineageRootCard).toContainText(dsB.name);
    await expect(lineageRootCard).toContainText('v1');
    await expect(page.locator('[data-testid^="lineage-execution-"]').first()).toBeVisible();

    const upstreamNodeA = page.getByTestId(`lineage-node-${dsAV1Id}`);
    await expect(upstreamNodeA).toBeVisible();
    await expect(upstreamNodeA).toContainText(dsA.name);
    await expect(upstreamNodeA).toContainText('v1');

    const expandUpstreamA = page.getByTestId(`expand-upstream-${dsAV1Id}`);
    if (await expandUpstreamA.isVisible()) {
      await expandUpstreamA.click();
      await expect(page.getByTestId(`lineage-origin-stop-${dsAV1Id}`)).toContainText(
        /MANUAL_CR|CR_APPLY/,
      );
    } else {
      await expect(upstreamNodeA).toContainText(/MANUAL_CR|CR_APPLY/);
    }

    // 7. Reload Persistence Check on Lineage & Executions History
    await page.reload();
    await expect(page.getByTestId('lineage-root-card')).toContainText(dsB.name);
    await expect(page.getByTestId(`lineage-node-${dsAV1Id}`)).toContainText(dsA.name);

    await page.goto(`/projects/${project.id}/executions`);
    const executionsTable = page.getByTestId('executions-table');
    await expect(executionsTable).toBeVisible();
    await expect(executionsTable).toContainText('Phase 7 E2E Pipeline');
    await expect(executionsTable).toContainText('Double Qty');
  });
});
