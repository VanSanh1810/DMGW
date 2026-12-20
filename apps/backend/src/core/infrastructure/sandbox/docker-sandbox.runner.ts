import * as http from 'node:http';
import * as https from 'node:https';
import * as path from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { getEnv } from '../../config/env';
import { demuxDockerLogStream, toDockerBindPath } from './sandbox-path.helper';
import {
  type ManagedSandboxContainerInfo,
  type SandboxContainerInspectInfo,
  type SandboxExecutionRequest,
  type SandboxExecutionResult,
  type SandboxRunnerPort,
} from './sandbox-runner.port';

const MAX_LINE_BUFFER_CHARS = 8192;
const LOG_DRAIN_TIMEOUT_MS = 1500;
const DEFAULT_CANCEL_POLL_MS = 1500;

interface DockerHttpResponse {
  statusCode: number;
  body: string;
}

export interface DockerCreateContainerPayload {
  Image: string;
  User: string;
  Tty: false;
  AttachStdout: true;
  AttachStderr: true;
  OpenStdin: false;
  Entrypoint?: string[];
  Labels: Record<string, string>;
  HostConfig: {
    NetworkMode: 'none';
    ReadonlyRootfs: true;
    Tmpfs: Record<string, string>;
    NanoCpus: number;
    Memory: number;
    MemorySwap: number;
    PidsLimit: number;
    CapDrop: string[];
    SecurityOpt: string[];
    Mounts: Array<{
      Type: 'bind';
      Source: string;
      Target: string;
      ReadOnly: boolean;
    }>;
  };
}

@Injectable()
export class DockerSandboxRunner implements SandboxRunnerPort {
  private readonly logger = new Logger(DockerSandboxRunner.name);

  buildCreateContainerPayload(request: SandboxExecutionRequest): DockerCreateContainerPayload {
    const env = getEnv();
    const memoryBytes = Math.round(request.maxMemoryGb * 1024 * 1024 * 1024);
    const nanoCpus = Math.round(request.maxVcpu * 1e9);
    const pidsLimit = request.pidsLimit ?? env.SANDBOX_PIDS_LIMIT;
    const expiresAtIso = (
      request.expiresAt ?? new Date(Date.now() + (request.timeoutSec + 60) * 1000)
    ).toISOString();

    const inputsBindPath = toDockerBindPath(
      path.join(request.jobDir, 'inputs'),
      process.platform,
      env.SANDBOX_DOCKER_MOUNT_PREFIX,
    );
    const outputsBindPath = toDockerBindPath(
      path.join(request.jobDir, 'outputs'),
      process.platform,
      env.SANDBOX_DOCKER_MOUNT_PREFIX,
    );

    const payload: DockerCreateContainerPayload = {
      Image: request.runtimeImageTag,
      User: '10001:10001',
      Tty: false,
      AttachStdout: true,
      AttachStderr: true,
      OpenStdin: false,
      Labels: {
        ...(request.extraLabels ?? {}),
        'dmgw.managed': 'true',
        'dmgw.execution_id': request.runId,
        'dmgw.expires_at': expiresAtIso,
      },
      HostConfig: {
        NetworkMode: 'none',
        ReadonlyRootfs: true,
        Tmpfs: { '/tmp': 'rw,noexec,nosuid,size=64m' },
        NanoCpus: nanoCpus,
        Memory: memoryBytes,
        MemorySwap: memoryBytes,
        PidsLimit: pidsLimit,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges:true'],
        Mounts: [
          { Type: 'bind', Source: inputsBindPath, Target: '/inputs', ReadOnly: true },
          { Type: 'bind', Source: outputsBindPath, Target: '/outputs', ReadOnly: false },
        ],
      },
    };

    if (request.entrypointOverride && request.entrypointOverride.length > 0) {
      payload.Entrypoint = request.entrypointOverride;
    }

    return payload;
  }

  async execute(request: SandboxExecutionRequest): Promise<SandboxExecutionResult> {
    let containerId: string | undefined;
    let startedContainer = false;
    let timeoutHandle: NodeJS.Timeout | undefined;
    let cancelHandle: NodeJS.Timeout | undefined;
    let logReq: http.ClientRequest | undefined;
    let waitReq: http.ClientRequest | undefined;

    try {
      const createPayload = this.buildCreateContainerPayload(request);
      const createRes = await this.dockerRequest('POST', '/containers/create', createPayload);
      if (createRes.statusCode < 200 || createRes.statusCode >= 300) {
        return {
          exitCode: -1,
          timedOut: false,
          cancelled: false,
          startedContainer: false,
          systemError: true,
          errorSummary: `Docker create container failed (${createRes.statusCode}): ${this.extractDockerMessage(createRes.body)}`,
        };
      }

      const parsed = this.parseJson<{ Id?: string }>(createRes.body);
      if (!parsed?.Id) {
        return {
          exitCode: -1,
          timedOut: false,
          cancelled: false,
          startedContainer: false,
          systemError: true,
          errorSummary: 'Docker create container response missing Id.',
        };
      }
      containerId = parsed.Id;

      await request.onContainerCreated?.(containerId);

      const startRes = await this.dockerRequest(
        'POST',
        `/containers/${encodeURIComponent(containerId)}/start`,
      );
      if (startRes.statusCode < 200 || startRes.statusCode >= 300) {
        await this.removeContainer(containerId, true);
        return {
          exitCode: -1,
          containerId,
          timedOut: false,
          cancelled: false,
          startedContainer: false,
          systemError: true,
          errorSummary: `Docker start container failed (${startRes.statusCode}): ${this.extractDockerMessage(startRes.body)}`,
        };
      }
      startedContainer = true;

      // Stream container stdout/stderr sequentially so log offsets remain strictly ordered.
      const logStream = request.onLogChunk
        ? this.attachLogStream(containerId, request.onLogChunk)
        : null;
      logReq = logStream?.req;

      const outcome = await new Promise<{
        kind: 'EXIT' | 'TIMEOUT' | 'CANCELLED' | 'ERROR';
        exitCode?: number;
        errorSummary?: string;
      }>((resolve) => {
        let settled = false;
        const finish = (res: {
          kind: 'EXIT' | 'TIMEOUT' | 'CANCELLED' | 'ERROR';
          exitCode?: number;
          errorSummary?: string;
        }) => {
          if (settled) return;
          settled = true;
          resolve(res);
        };

        const waitCall = this.startWaitRequest(containerId!);
        waitReq = waitCall.req;
        waitCall.promise
          .then((res) => {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              const waitJson = this.parseJson<{
                StatusCode?: number;
                Error?: { Message?: string } | null;
              }>(res.body);
              finish({
                kind: 'EXIT',
                exitCode: typeof waitJson?.StatusCode === 'number' ? waitJson.StatusCode : -1,
                errorSummary: waitJson?.Error?.Message,
              });
            } else {
              finish({
                kind: 'ERROR',
                errorSummary: `Docker wait failed (${res.statusCode}): ${this.extractDockerMessage(res.body)}`,
              });
            }
          })
          .catch((err: unknown) => {
            finish({
              kind: 'ERROR',
              errorSummary: err instanceof Error ? err.message : String(err),
            });
          });

        timeoutHandle = setTimeout(() => {
          finish({ kind: 'TIMEOUT' });
        }, Math.max(10, Math.round(request.timeoutSec * 1000)));

        if (request.shouldCancel) {
          const pollMs = request.cancelPollIntervalMs ?? DEFAULT_CANCEL_POLL_MS;
          let polling = false;
          cancelHandle = setInterval(() => {
            if (polling || settled) return;
            polling = true;
            Promise.resolve(request.shouldCancel!())
              .then((shouldStop) => {
                if (shouldStop) {
                  finish({ kind: 'CANCELLED' });
                }
              })
              .catch(() => undefined)
              .finally(() => {
                polling = false;
              });
          }, pollMs);
        }
      });

      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (cancelHandle) clearInterval(cancelHandle);
      timeoutHandle = undefined;
      cancelHandle = undefined;

      if (outcome.kind === 'TIMEOUT' || outcome.kind === 'CANCELLED') {
        waitReq?.destroy();
        await this.killContainer(containerId);
        await this.removeContainer(containerId, true);
      }

      if (logStream) {
        await this.drainLogStream(logStream.done, LOG_DRAIN_TIMEOUT_MS);
      }

      if (outcome.kind === 'TIMEOUT') {
        return {
          exitCode: 124,
          containerId,
          timedOut: true,
          cancelled: false,
          startedContainer,
          errorSummary: `Sandbox execution timed out after ${request.timeoutSec}s.`,
        };
      }

      if (outcome.kind === 'CANCELLED') {
        return {
          exitCode: 137,
          containerId,
          timedOut: false,
          cancelled: true,
          startedContainer,
          errorSummary: 'Sandbox execution was cancelled.',
        };
      }

      if (outcome.kind === 'ERROR') {
        return {
          exitCode: -1,
          containerId,
          timedOut: false,
          cancelled: false,
          startedContainer,
          systemError: true,
          errorSummary: outcome.errorSummary ?? 'Docker wait error.',
        };
      }

      return {
        exitCode: outcome.exitCode ?? -1,
        containerId,
        timedOut: false,
        cancelled: false,
        startedContainer,
        ...(outcome.errorSummary ? { errorSummary: outcome.errorSummary } : {}),
      };
    } catch (err) {
      return {
        exitCode: -1,
        ...(containerId ? { containerId } : {}),
        timedOut: false,
        cancelled: false,
        startedContainer,
        systemError: true,
        errorSummary: err instanceof Error ? err.message : String(err),
      };
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (cancelHandle) clearInterval(cancelHandle);
      logReq?.destroy();
      waitReq?.destroy();
      if (containerId) {
        await this.removeContainer(containerId, true).catch(() => undefined);
      }
    }
  }

  async killContainer(containerId: string): Promise<void> {
    try {
      const res = await this.dockerRequest(
        'POST',
        `/containers/${encodeURIComponent(containerId)}/kill`,
      );
      if (res.statusCode >= 400 && res.statusCode !== 404 && res.statusCode !== 409) {
        this.logger.warn(
          `Docker kill ${containerId} returned ${res.statusCode}: ${this.extractDockerMessage(res.body)}`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Docker kill ${containerId} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async removeContainer(containerId: string, force = true): Promise<void> {
    try {
      const res = await this.dockerRequest(
        'DELETE',
        `/containers/${encodeURIComponent(containerId)}?force=${force ? 'true' : 'false'}`,
      );
      if (res.statusCode >= 400 && res.statusCode !== 404 && res.statusCode !== 409) {
        this.logger.warn(
          `Docker remove ${containerId} returned ${res.statusCode}: ${this.extractDockerMessage(res.body)}`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Docker remove ${containerId} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async listManagedContainers(): Promise<ManagedSandboxContainerInfo[]> {
    const filters = encodeURIComponent(JSON.stringify({ label: ['dmgw.managed=true'] }));
    const res = await this.dockerRequest('GET', `/containers/json?all=true&filters=${filters}`);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error(
        `Docker list containers failed (${res.statusCode}): ${this.extractDockerMessage(res.body)}`,
      );
    }

    const rows =
      this.parseJson<
        Array<{
          Id: string;
          State?: string;
          Status?: string;
          Labels?: Record<string, string>;
          Created?: number;
        }>
      >(res.body) ?? [];

    return rows.map((row) => {
      const labels = row.Labels ?? {};
      return {
        id: row.Id,
        state: row.State ?? '',
        status: row.Status ?? '',
        labels,
        executionId: labels['dmgw.execution_id'] ?? null,
        expiresAt: labels['dmgw.expires_at'] ?? null,
        createdAtEpochSec: row.Created ?? 0,
      };
    });
  }

  async inspectContainer(containerId: string): Promise<SandboxContainerInspectInfo | null> {
    const res = await this.dockerRequest(
      'GET',
      `/containers/${encodeURIComponent(containerId)}/json`,
    );
    if (res.statusCode === 404) {
      return null;
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error(
        `Docker inspect ${containerId} failed (${res.statusCode}): ${this.extractDockerMessage(res.body)}`,
      );
    }

    const data = this.parseJson<{
      Id: string;
      Config?: { User?: string; Labels?: Record<string, string> };
      HostConfig?: {
        NetworkMode?: string;
        ReadonlyRootfs?: boolean;
        NanoCpus?: number;
        Memory?: number;
        PidsLimit?: number;
      };
      Mounts?: Array<{ Type?: string; Source?: string; Destination?: string; RW?: boolean }>;
    }>(res.body);

    if (!data) return null;
    return {
      id: data.Id,
      networkMode: data.HostConfig?.NetworkMode ?? '',
      readonlyRootfs: Boolean(data.HostConfig?.ReadonlyRootfs),
      user: data.Config?.User ?? '',
      nanoCpus: data.HostConfig?.NanoCpus ?? 0,
      memoryBytes: data.HostConfig?.Memory ?? 0,
      pidsLimit: data.HostConfig?.PidsLimit ?? 0,
      labels: data.Config?.Labels ?? {},
      mounts: (data.Mounts ?? []).map((m) => ({
        type: m.Type ?? '',
        source: m.Source ?? '',
        destination: m.Destination ?? '',
        rw: Boolean(m.RW),
      })),
    };
  }

  async ping(): Promise<boolean> {
    try {
      const res = await this.dockerRequest('GET', '/_ping');
      return res.statusCode === 200;
    } catch {
      return false;
    }
  }

  private attachLogStream(
    containerId: string,
    onLogChunk: (streamType: 'STDOUT' | 'STDERR', chunk: string) => Promise<void> | void,
  ): { req: http.ClientRequest; done: Promise<void> } {
    let carry: Buffer = Buffer.alloc(0);
    const buffers: Record<'STDOUT' | 'STDERR', string> = { STDOUT: '', STDERR: '' };
    let chain = Promise.resolve();

    const enqueue = (streamType: 'STDOUT' | 'STDERR', text: string) => {
      if (!text) return;
      chain = chain
        .then(() => Promise.resolve(onLogChunk(streamType, text)))
        .catch((err: unknown) => {
          this.logger.warn(
            `Log chunk callback failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
    };

    const flushLines = (streamType: 'STDOUT' | 'STDERR', forceAll: boolean) => {
      let current = buffers[streamType];
      if (!current) return;

      while (true) {
        const nlIdx = current.indexOf('\n');
        if (nlIdx !== -1) {
          enqueue(streamType, current.slice(0, nlIdx + 1));
          current = current.slice(nlIdx + 1);
        } else if (current.length >= MAX_LINE_BUFFER_CHARS) {
          enqueue(streamType, current.slice(0, MAX_LINE_BUFFER_CHARS));
          current = current.slice(MAX_LINE_BUFFER_CHARS);
        } else {
          break;
        }
      }

      if (forceAll && current.length > 0) {
        enqueue(streamType, current);
        current = '';
      }
      buffers[streamType] = current;
    };

    const { req, client, url } = this.createRequestOptions(
      'GET',
      `/containers/${encodeURIComponent(containerId)}/logs?follow=1&stdout=1&stderr=1`,
    );

    let clientReq!: http.ClientRequest;
    const done = new Promise<void>((resolve) => {
      clientReq = client.request(url, req, (res) => {
        res.on('data', (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          const demuxed = demuxDockerLogStream(buf, carry);
          carry = demuxed.remainder;
          for (const entry of demuxed.entries) {
            buffers[entry.streamType] += entry.text;
            flushLines(entry.streamType, false);
          }
        });
        res.on('end', () => {
          flushLines('STDOUT', true);
          flushLines('STDERR', true);
          chain.finally(() => resolve());
        });
        res.on('error', () => {
          flushLines('STDOUT', true);
          flushLines('STDERR', true);
          chain.finally(() => resolve());
        });
      });
      clientReq.on('error', () => {
        chain.finally(() => resolve());
      });
      clientReq.end();
    });

    return { req: clientReq, done };
  }

  private async drainLogStream(done: Promise<void>, timeoutMs: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        done,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private startWaitRequest(containerId: string): {
    req: http.ClientRequest;
    promise: Promise<DockerHttpResponse>;
  } {
    const { req, client, url } = this.createRequestOptions(
      'POST',
      `/containers/${encodeURIComponent(containerId)}/wait`,
    );

    let clientReq!: http.ClientRequest;
    const promise = new Promise<DockerHttpResponse>((resolve, reject) => {
      clientReq = client.request(url, req, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', reject);
      });
      clientReq.on('error', reject);
      clientReq.end();
    });

    return { req: clientReq, promise };
  }

  private dockerRequest(
    method: 'GET' | 'POST' | 'DELETE',
    reqPath: string,
    jsonBody?: unknown,
  ): Promise<DockerHttpResponse> {
    const payload = jsonBody !== undefined ? JSON.stringify(jsonBody) : undefined;
    const { req, client, url } = this.createRequestOptions(method, reqPath, payload);

    return new Promise<DockerHttpResponse>((resolve, reject) => {
      const clientReq = client.request(url, req, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', reject);
      });
      clientReq.on('error', reject);
      if (payload !== undefined) {
        clientReq.write(payload);
      }
      clientReq.end();
    });
  }

  private createRequestOptions(
    method: 'GET' | 'POST' | 'DELETE',
    reqPath: string,
    payload?: string,
  ): {
    client: typeof http | typeof https;
    url: URL;
    req: http.RequestOptions;
  } {
    const baseUrl = new URL(getEnv().DOCKER_PROXY_URL);
    const url = new URL(reqPath, baseUrl);
    const client = url.protocol === 'https:' ? https : http;
    const headers: http.OutgoingHttpHeaders = {};
    if (payload !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    return {
      client,
      url,
      req: { method, headers },
    };
  }

  private parseJson<T>(raw: string): T | null {
    if (!raw.trim()) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  private extractDockerMessage(body: string): string {
    const parsed = this.parseJson<{ message?: string }>(body);
    return parsed?.message ?? (body.trim() || 'Unknown Docker proxy error');
  }
}
