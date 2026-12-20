import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { resetEnvCache } from '../../config/env';
import { DockerSandboxRunner } from './docker-sandbox.runner';
import {
  demuxDockerLogStream,
  resolveSandboxWorkRoot,
  toDockerBindPath,
} from './sandbox-path.helper';

function encodeDockerFrame(streamCode: 1 | 2, text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const header = Buffer.alloc(8);
  header[0] = streamCode;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

describe('sandbox-path.helper', () => {
  it('resolves default sandbox work root under os.tmpdir() when unconfigured', () => {
    expect(resolveSandboxWorkRoot('')).toBe(path.join(os.tmpdir(), 'dmgw-sandbox'));
    expect(resolveSandboxWorkRoot(undefined)).toBe(path.join(os.tmpdir(), 'dmgw-sandbox'));
  });

  it('maps Windows drive paths to Docker Desktop bind paths with optional prefix', () => {
    expect(toDockerBindPath('C:\\Users\\admin\\work\\inputs', 'win32')).toBe(
      '/run/desktop/mnt/host/c/Users/admin/work/inputs',
    );
    expect(toDockerBindPath('D:\\sandbox\\outputs', 'win32', '/host_mnt/')).toBe(
      '/host_mnt/d/sandbox/outputs',
    );
    expect(toDockerBindPath('/var/dmgw/job/inputs', 'linux')).toBe('/var/dmgw/job/inputs');
    expect(toDockerBindPath('/var/dmgw/job/inputs', 'linux', '/mnt/shared')).toBe(
      '/mnt/shared/var/dmgw/job/inputs',
    );
  });

  it('demultiplexes Docker binary log frames across arbitrary chunk splits', () => {
    const combined = Buffer.concat([
      encodeDockerFrame(1, 'hello stdout\n'),
      encodeDockerFrame(2, 'warn stderr\n'),
    ]);

    const part1 = demuxDockerLogStream(combined.subarray(0, 5));
    expect(part1.entries).toEqual([]);
    expect(part1.remainder.length).toBe(5);

    const part2 = demuxDockerLogStream(combined.subarray(5, 14), part1.remainder);
    expect(part2.entries).toEqual([]);

    const part3 = demuxDockerLogStream(combined.subarray(14), part2.remainder);
    expect(part3.entries).toEqual([
      { streamType: 'STDOUT', text: 'hello stdout\n' },
      { streamType: 'STDERR', text: 'warn stderr\n' },
    ]);
    expect(part3.remainder.length).toBe(0);
  });
});

describe('DockerSandboxRunner', () => {
  const originalEnv = { ...process.env };
  let server: http.Server | undefined;
  let proxyUrl: string;

  const setTestEnv = (url: string) => {
    process.env = {
      ...originalEnv,
      DATABASE_URL: 'postgresql://dmgw:pass@localhost:5434/dmgw',
      S3_ENDPOINT: 'http://localhost:9000',
      S3_ACCESS_KEY: 'key',
      S3_SECRET_KEY: 'secret',
      S3_BUCKET: 'dmgw-data',
      JWT_ACCESS_SECRET: 'valid-secret-key-at-least-16-chars',
      DOCKER_PROXY_URL: url,
      SANDBOX_PIDS_LIMIT: '128',
    };
    resetEnvCache();
  };

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
    process.env = { ...originalEnv };
    resetEnvCache();
  });

  async function startMockProxy(
    handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  ): Promise<string> {
    server = http.createServer(handler);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind mock server');
    }
    proxyUrl = `http://127.0.0.1:${addr.port}`;
    setTestEnv(proxyUrl);
    return proxyUrl;
  }

  it('builds a hardened create-container payload with strict isolation limits', () => {
    setTestEnv('http://127.0.0.1:2375');
    const runner = new DockerSandboxRunner();
    const expiresAt = new Date('2026-12-20T18:00:00.000Z');
    const payload = runner.buildCreateContainerPayload({
      runId: 'run-42',
      jobDir: path.join(os.tmpdir(), 'job-42'),
      runtimeImageTag: 'dmgw-py-runtime:1.0.0',
      dependencyManifest: { pandas: '2.2.3' },
      maxVcpu: 1.5,
      maxMemoryGb: 2,
      timeoutSec: 30,
      expiresAt,
      extraLabels: { 'dmgw.custom': 'ok', 'dmgw.managed': 'spoofed' },
      entrypointOverride: ['python3', '-c', 'print(1)'],
    });

    expect(payload.Image).toBe('dmgw-py-runtime:1.0.0');
    expect(payload.User).toBe('10001:10001');
    expect(payload.Tty).toBe(false);
    expect(payload.AttachStdout).toBe(true);
    expect(payload.AttachStderr).toBe(true);
    expect(payload.OpenStdin).toBe(false);
    expect(payload.Entrypoint).toEqual(['python3', '-c', 'print(1)']);
    expect(payload.Labels).toEqual({
      'dmgw.custom': 'ok',
      'dmgw.managed': 'true',
      'dmgw.execution_id': 'run-42',
      'dmgw.expires_at': '2026-12-20T18:00:00.000Z',
    });
    expect(payload.HostConfig.NetworkMode).toBe('none');
    expect(payload.HostConfig.ReadonlyRootfs).toBe(true);
    expect(payload.HostConfig.Tmpfs).toEqual({ '/tmp': 'rw,noexec,nosuid,size=64m' });
    expect(payload.HostConfig.NanoCpus).toBe(1_500_000_000);
    expect(payload.HostConfig.Memory).toBe(2 * 1024 * 1024 * 1024);
    expect(payload.HostConfig.MemorySwap).toBe(2 * 1024 * 1024 * 1024);
    expect(payload.HostConfig.PidsLimit).toBe(128);
    expect(payload.HostConfig.CapDrop).toEqual(['ALL']);
    expect(payload.HostConfig.SecurityOpt).toEqual(['no-new-privileges:true']);
    expect(payload.HostConfig.Mounts).toHaveLength(2);
    expect(payload.HostConfig.Mounts[0]).toMatchObject({ Target: '/inputs', ReadOnly: true });
    expect(payload.HostConfig.Mounts[1]).toMatchObject({ Target: '/outputs', ReadOnly: false });
  });

  it('executes happy path, streams ordered logs, and removes container on completion', async () => {
    const calls: string[] = [];
    await startMockProxy((req, res) => {
      const key = `${req.method} ${req.url}`;
      calls.push(key);
      if (req.method === 'POST' && req.url === '/containers/create') {
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ Id: 'ctr-happy' }));
        return;
      }
      if (req.method === 'POST' && req.url === '/containers/ctr-happy/start') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'GET' && req.url?.startsWith('/containers/ctr-happy/logs')) {
        res.writeHead(200);
        res.write(encodeDockerFrame(1, 'line-1\nline-2\n'));
        res.write(encodeDockerFrame(2, 'err-1\n'));
        res.end();
        return;
      }
      if (req.method === 'POST' && req.url === '/containers/ctr-happy/wait') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ StatusCode: 0 }));
        return;
      }
      if (req.method === 'DELETE' && req.url?.startsWith('/containers/ctr-happy')) {
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const runner = new DockerSandboxRunner();
    const createdIds: string[] = [];
    const logs: Array<{ streamType: string; chunk: string }> = [];

    const result = await runner.execute({
      runId: '1',
      jobDir: path.join(os.tmpdir(), 'job-happy'),
      runtimeImageTag: 'dmgw-py-runtime:1.0.0',
      dependencyManifest: {},
      maxVcpu: 1,
      maxMemoryGb: 0.5,
      timeoutSec: 10,
      onContainerCreated: (id) => {
        createdIds.push(id);
      },
      onLogChunk: (streamType, chunk) => {
        logs.push({ streamType, chunk });
      },
    });

    expect(result).toEqual({
      exitCode: 0,
      containerId: 'ctr-happy',
      timedOut: false,
      cancelled: false,
      startedContainer: true,
    });
    expect(createdIds).toEqual(['ctr-happy']);
    expect(logs).toEqual([
      { streamType: 'STDOUT', chunk: 'line-1\n' },
      { streamType: 'STDOUT', chunk: 'line-2\n' },
      { streamType: 'STDERR', chunk: 'err-1\n' },
    ]);
    expect(calls.some((c) => c.startsWith('DELETE /containers/ctr-happy'))).toBe(true);
  });

  it('returns startedContainer=false and systemError=true when create fails', async () => {
    await startMockProxy((_req, res) => {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'No such image' }));
    });

    const runner = new DockerSandboxRunner();
    const result = await runner.execute({
      runId: '2',
      jobDir: path.join(os.tmpdir(), 'job-fail'),
      runtimeImageTag: 'missing:1.0.0',
      dependencyManifest: {},
      maxVcpu: 1,
      maxMemoryGb: 0.5,
      timeoutSec: 5,
    });

    expect(result.startedContainer).toBe(false);
    expect(result.systemError).toBe(true);
    expect(result.exitCode).toBe(-1);
    expect(result.errorSummary).toContain('No such image');
  });

  it('kills and removes container on cancellation', async () => {
    let killed = false;
    let removed = false;
    let waitRes: http.ServerResponse | undefined;

    await startMockProxy((req, res) => {
      if (req.method === 'POST' && req.url === '/containers/create') {
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ Id: 'ctr-cancel' }));
        return;
      }
      if (req.method === 'POST' && req.url === '/containers/ctr-cancel/start') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'POST' && req.url === '/containers/ctr-cancel/wait') {
        waitRes = res;
        return;
      }
      if (req.method === 'POST' && req.url === '/containers/ctr-cancel/kill') {
        killed = true;
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'DELETE' && req.url?.startsWith('/containers/ctr-cancel')) {
        removed = true;
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const runner = new DockerSandboxRunner();
    let polls = 0;
    const result = await runner.execute({
      runId: '3',
      jobDir: path.join(os.tmpdir(), 'job-cancel'),
      runtimeImageTag: 'dmgw-py-runtime:1.0.0',
      dependencyManifest: {},
      maxVcpu: 1,
      maxMemoryGb: 0.5,
      timeoutSec: 10,
      cancelPollIntervalMs: 25,
      shouldCancel: () => {
        polls += 1;
        return polls >= 2;
      },
    });
    waitRes?.destroy();

    expect(result.cancelled).toBe(true);
    expect(result.timedOut).toBe(false);
    expect(result.startedContainer).toBe(true);
    expect(killed).toBe(true);
    expect(removed).toBe(true);
  });

  it('kills and removes container on timeout', async () => {
    let killed = false;
    let removed = false;
    let waitRes: http.ServerResponse | undefined;

    await startMockProxy((req, res) => {
      if (req.method === 'POST' && req.url === '/containers/create') {
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ Id: 'ctr-timeout' }));
        return;
      }
      if (req.method === 'POST' && req.url === '/containers/ctr-timeout/start') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'POST' && req.url === '/containers/ctr-timeout/wait') {
        waitRes = res;
        return;
      }
      if (req.method === 'POST' && req.url === '/containers/ctr-timeout/kill') {
        killed = true;
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'DELETE' && req.url?.startsWith('/containers/ctr-timeout')) {
        removed = true;
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const runner = new DockerSandboxRunner();
    const result = await runner.execute({
      runId: '4',
      jobDir: path.join(os.tmpdir(), 'job-timeout'),
      runtimeImageTag: 'dmgw-py-runtime:1.0.0',
      dependencyManifest: {},
      maxVcpu: 1,
      maxMemoryGb: 0.5,
      timeoutSec: 0.05,
    });
    waitRes?.destroy();

    expect(result.timedOut).toBe(true);
    expect(result.cancelled).toBe(false);
    expect(result.startedContainer).toBe(true);
    expect(killed).toBe(true);
    expect(removed).toBe(true);
  });

  it('lists managed containers and pings proxy', async () => {
    await startMockProxy((req, res) => {
      if (req.method === 'GET' && req.url === '/_ping') {
        res.writeHead(200);
        res.end('OK');
        return;
      }
      if (req.method === 'GET' && req.url?.startsWith('/containers/json')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              Id: 'ctr-1',
              State: 'running',
              Status: 'Up 2 minutes',
              Created: 1700000000,
              Labels: {
                'dmgw.managed': 'true',
                'dmgw.execution_id': '99',
                'dmgw.expires_at': '2026-12-20T19:00:00.000Z',
              },
            },
          ]),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const runner = new DockerSandboxRunner();
    expect(await runner.ping()).toBe(true);
    const managed = await runner.listManagedContainers();
    expect(managed).toEqual([
      {
        id: 'ctr-1',
        state: 'running',
        status: 'Up 2 minutes',
        labels: {
          'dmgw.managed': 'true',
          'dmgw.execution_id': '99',
          'dmgw.expires_at': '2026-12-20T19:00:00.000Z',
        },
        executionId: '99',
        expiresAt: '2026-12-20T19:00:00.000Z',
        createdAtEpochSec: 1700000000,
      },
    ]);
  });
});
