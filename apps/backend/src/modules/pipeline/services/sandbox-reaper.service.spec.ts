import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { AuditActorType, TransformationRunStatus } from '@dmgw/shared';
import { resetEnvCache } from '../../../core/config/env';
import { type DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  type ManagedSandboxContainerInfo,
  type SandboxRunnerPort,
} from '../../../core/infrastructure/sandbox/sandbox-runner.port';
import { type AuditFacade } from '../../audit/facades/audit.facade';
import { type WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import { SandboxReaperService } from './sandbox-reaper.service';
import { WorkerTempSweeperService } from './worker-temp-sweeper.service';

interface MockRunRow {
  id: string;
  status: string;
  transformerNodeId: string;
}

function createMockDb(runRows: MockRunRow[], projectId = '10') {
  const updatedRows: Array<Record<string, unknown>> = [];

  const txDb = {
    select: jest.fn((selection?: Record<string, unknown>) => {
      if (selection && 'projectId' in selection) {
        return {
          from: () => ({
            innerJoin: () => ({
              where: () => ({
                limit: async () => [{ projectId }],
              }),
            }),
          }),
        };
      }
      return {
        from: () => ({
          where: () => ({
            for: () => ({
              limit: async () => runRows,
            }),
          }),
        }),
      };
    }),
    update: jest.fn(() => ({
      set: (values: Record<string, unknown>) => {
        updatedRows.push(values);
        return {
          where: async () => undefined,
        };
      },
    })),
  };

  const database = {
    withTransaction: jest.fn(async (fn: (tx: { db: typeof txDb }) => Promise<unknown>) =>
      fn({ db: txDb }),
    ),
  } as unknown as DatabaseService;

  return { database, updatedRows };
}

function makeContainer(
  overrides: Partial<ManagedSandboxContainerInfo>,
): ManagedSandboxContainerInfo {
  return {
    id: 'ctr-default',
    state: 'running',
    status: 'Up 10 minutes',
    labels: {},
    executionId: '100',
    expiresAt: '2026-01-01T00:00:00.000Z',
    createdAtEpochSec: 1_767_225_600,
    ...overrides,
  };
}

describe('SandboxReaperService', () => {
  const now = new Date('2026-01-01T01:00:00.000Z');

  it('reaps expired container, marks active run SYSTEM_ERROR, and emits SYSTEM audit', async () => {
    const { database, updatedRows } = createMockDb([
      { id: '101', status: TransformationRunStatus.RUNNING, transformerNodeId: '50' },
    ]);
    const workspaceFacade = {
      getProjectById: jest.fn().mockResolvedValue({
        id: '10',
        organizationId: '1',
        code: 'PRJ',
        name: 'Project',
        status: 'ACTIVE',
      }),
    } as unknown as WorkspaceFacade;
    const auditFacade = {
      recordEvent: jest.fn().mockResolvedValue({}),
    } as unknown as AuditFacade;
    const sandboxRunner = {
      listManagedContainers: jest.fn().mockResolvedValue([
        makeContainer({
          id: 'ctr-expired',
          executionId: '101',
          expiresAt: '2026-01-01T00:30:00.000Z',
        }),
      ]),
      removeContainer: jest.fn().mockResolvedValue(undefined),
    } as unknown as SandboxRunnerPort;

    const service = new SandboxReaperService(
      database,
      workspaceFacade,
      auditFacade,
      sandboxRunner,
    );

    const result = await service.reapExpiredContainers(now);

    expect(result).toEqual({
      scannedCount: 1,
      reapedCount: 1,
      markedRunsCount: 1,
      reapedContainerIds: ['ctr-expired'],
    });
    expect(sandboxRunner.removeContainer).toHaveBeenCalledWith('ctr-expired', true);
    expect(updatedRows).toHaveLength(1);
    expect(updatedRows[0]).toMatchObject({
      status: TransformationRunStatus.SYSTEM_ERROR,
      completedAt: now,
    });
    expect(auditFacade.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorType: AuditActorType.SYSTEM,
        systemActorName: 'SANDBOX_REAPER',
        action: 'SANDBOX_CONTAINER_REAPED',
        organizationId: '1',
        projectId: '10',
        resourceType: 'TRANSFORMATION_RUN',
        resourceId: '101',
      }),
      expect.anything(),
    );
  });

  it('skips non-expired containers', async () => {
    const { database } = createMockDb([]);
    const workspaceFacade = { getProjectById: jest.fn() } as unknown as WorkspaceFacade;
    const auditFacade = { recordEvent: jest.fn() } as unknown as AuditFacade;
    const sandboxRunner = {
      listManagedContainers: jest.fn().mockResolvedValue([
        makeContainer({
          id: 'ctr-fresh',
          executionId: '102',
          expiresAt: '2026-01-01T02:00:00.000Z',
        }),
      ]),
      removeContainer: jest.fn(),
    } as unknown as SandboxRunnerPort;

    const service = new SandboxReaperService(
      database,
      workspaceFacade,
      auditFacade,
      sandboxRunner,
    );

    const result = await service.reapExpiredContainers(now);

    expect(result).toEqual({
      scannedCount: 1,
      reapedCount: 0,
      markedRunsCount: 0,
      reapedContainerIds: [],
    });
    expect(sandboxRunner.removeContainer).not.toHaveBeenCalled();
    expect(auditFacade.recordEvent).not.toHaveBeenCalled();
  });

  it('reaps expired container without overwriting an already-terminal SUCCESS run', async () => {
    const { database, updatedRows } = createMockDb([
      { id: '103', status: TransformationRunStatus.SUCCESS, transformerNodeId: '50' },
    ]);
    const workspaceFacade = { getProjectById: jest.fn() } as unknown as WorkspaceFacade;
    const auditFacade = { recordEvent: jest.fn() } as unknown as AuditFacade;
    const sandboxRunner = {
      listManagedContainers: jest.fn().mockResolvedValue([
        makeContainer({
          id: 'ctr-done',
          executionId: '103',
          expiresAt: '2026-01-01T00:15:00.000Z',
        }),
      ]),
      removeContainer: jest.fn().mockResolvedValue(undefined),
    } as unknown as SandboxRunnerPort;

    const service = new SandboxReaperService(
      database,
      workspaceFacade,
      auditFacade,
      sandboxRunner,
    );

    const result = await service.reapExpiredContainers(now);

    expect(result).toEqual({
      scannedCount: 1,
      reapedCount: 1,
      markedRunsCount: 0,
      reapedContainerIds: ['ctr-done'],
    });
    expect(sandboxRunner.removeContainer).toHaveBeenCalledWith('ctr-done', true);
    expect(updatedRows).toHaveLength(0);
    expect(auditFacade.recordEvent).not.toHaveBeenCalled();
  });

  it('reaps and audits non-numeric/orphan containers with fallback age expiration', async () => {
    const { database } = createMockDb([]);
    const workspaceFacade = { getProjectById: jest.fn() } as unknown as WorkspaceFacade;
    const auditFacade = {
      recordEvent: jest.fn().mockResolvedValue({}),
    } as unknown as AuditFacade;
    const sandboxRunner = {
      listManagedContainers: jest.fn().mockResolvedValue([
        makeContainer({
          id: 'ctr-orphan',
          executionId: 'orphan-abc',
          expiresAt: null,
          createdAtEpochSec: Math.floor(now.getTime() / 1000) - 7200,
        }),
      ]),
      removeContainer: jest.fn().mockResolvedValue(undefined),
    } as unknown as SandboxRunnerPort;

    const service = new SandboxReaperService(
      database,
      workspaceFacade,
      auditFacade,
      sandboxRunner,
    );

    const result = await service.reapExpiredContainers(now);

    expect(result).toEqual({
      scannedCount: 1,
      reapedCount: 1,
      markedRunsCount: 0,
      reapedContainerIds: ['ctr-orphan'],
    });
    expect(sandboxRunner.removeContainer).toHaveBeenCalledWith('ctr-orphan', true);
    expect(auditFacade.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        actorType: AuditActorType.SYSTEM,
        systemActorName: 'SANDBOX_REAPER',
        action: 'SANDBOX_CONTAINER_REAPED',
        resourceType: 'SANDBOX_CONTAINER',
        resourceId: 'ctr-orphan',
      }),
    );
  });
});

describe('WorkerTempSweeperService', () => {
  const originalSandboxWorkDir = process.env.SANDBOX_WORK_DIR;
  let tempRoot: string;

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dmgw-sweeper-test-'));
    process.env.SANDBOX_WORK_DIR = tempRoot;
    resetEnvCache();
  });

  afterEach(async () => {
    if (originalSandboxWorkDir === undefined) {
      delete process.env.SANDBOX_WORK_DIR;
    } else {
      process.env.SANDBOX_WORK_DIR = originalSandboxWorkDir;
    }
    resetEnvCache();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('removes stale temp directories and preserves fresh ones', async () => {
    const staleDir = path.join(tempRoot, 'stale-job');
    const freshDir = path.join(tempRoot, 'fresh-job');
    await fs.mkdir(staleDir, { recursive: true });
    await fs.mkdir(freshDir, { recursive: true });

    const now = new Date();
    const staleTime = new Date(now.getTime() - 60 * 60 * 1000);
    await fs.utimes(staleDir, staleTime, staleTime);

    const service = new WorkerTempSweeperService();
    const result = await service.sweepOrphanedTempDirs({ maxAgeMs: 30 * 60 * 1000, now });

    expect(result.scannedDirs).toBeGreaterThanOrEqual(2);
    expect(result.removedDirs).toBeGreaterThanOrEqual(1);
    await expect(fs.stat(staleDir)).rejects.toThrow();
    await expect(fs.stat(freshDir)).resolves.toBeDefined();
  });
});
