import { spawn } from 'node:child_process';
import * as net from 'node:net';
import * as path from 'node:path';

const WORKER_READY_LOG = 'DMGW Worker started';
const DEFAULT_HEARTBEAT_KEY = 'dmgw:worker:health';
const STARTUP_TIMEOUT_MS = 20_000;
const STOP_TIMEOUT_MS = 3_000;

function redisGet(host: string, port: number, key: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let buffer = '';
    let settled = false;

    const finish = (err: Error | null, value: string | null = null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(value);
    };

    socket.setTimeout(2_000, () => finish(new Error('Redis GET timeout')));
    socket.on('error', (err) => finish(err));

    socket.on('connect', () => {
      const cmd = `*2\r\n$3\r\nGET\r\n$${Buffer.byteLength(key)}\r\n${key}\r\n`;
      socket.write(cmd);
    });

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (buffer.startsWith('$-1\r\n')) {
        finish(null, null);
        return;
      }
      if (buffer.startsWith('-')) {
        finish(new Error(`Redis error: ${buffer.trim()}`));
        return;
      }
      if (buffer.startsWith('$')) {
        const firstCrlf = buffer.indexOf('\r\n');
        if (firstCrlf === -1) return;
        const len = Number(buffer.slice(1, firstCrlf));
        const bodyStart = firstCrlf + 2;
        if (buffer.length >= bodyStart + len + 2) {
          finish(null, buffer.slice(bodyStart, bodyStart + len));
        }
      }
    });
  });
}

async function waitForRedisHeartbeat(
  host: string,
  port: number,
  key: string,
  deadlineMs: number,
): Promise<void> {
  while (Date.now() < deadlineMs) {
    try {
      const val = await redisGet(host, port, key);
      if (val && val.length > 0) return;
    } catch {
      // Retry until deadline
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Redis heartbeat key "${key}" at ${host}:${port}`);
}

export async function startWorkerProcess(): Promise<{ stop: () => Promise<void> }> {
  const backendDir = path.resolve(__dirname, '../../apps/backend');
  const workerEntry = path.resolve(__dirname, '../../apps/backend/dist/main.worker.js');
  const redisHost = process.env.REDIS_HOST ?? '127.0.0.1';
  const redisPort = Number(process.env.REDIS_PORT ?? 6379);
  const heartbeatKey = process.env.WORKER_HEALTH_KEY ?? DEFAULT_HEARTBEAT_KEY;

  const child = spawn(process.execPath, [workerEntry], {
    cwd: backendDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let exited = false;
  let exitCode: number | null = null;
  let logs = '';

  const stop = async (): Promise<void> => {
    if (exited) return;
    await new Promise<void>((resolve) => {
      const forceTimer = setTimeout(() => {
        if (!exited) {
          try {
            child.kill('SIGKILL');
          } catch {
            // Ignore if already exited
          }
        }
      }, STOP_TIMEOUT_MS);

      child.once('exit', () => {
        clearTimeout(forceTimer);
        resolve();
      });

      try {
        child.kill();
      } catch {
        clearTimeout(forceTimer);
        resolve();
      }
    });
  };

  const deadline = Date.now() + STARTUP_TIMEOUT_MS;

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new Error(
            `Timed out after ${STARTUP_TIMEOUT_MS}ms waiting for "${WORKER_READY_LOG}". Logs:\n${logs}`,
          ),
        );
      }, STARTUP_TIMEOUT_MS);

      const onOutput = (chunk: Buffer) => {
        logs += chunk.toString('utf8');
        if (logs.includes(WORKER_READY_LOG)) {
          clearTimeout(timer);
          resolve();
        }
      };

      child.stdout?.on('data', onOutput);
      child.stderr?.on('data', onOutput);

      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });

      child.once('exit', (code) => {
        exited = true;
        exitCode = code;
        clearTimeout(timer);
        reject(new Error(`Worker exited prematurely with code ${String(exitCode)}. Logs:\n${logs}`));
      });
    });

    child.once('exit', (code) => {
      exited = true;
      exitCode = code;
    });

    await waitForRedisHeartbeat(redisHost, redisPort, heartbeatKey, deadline);
    return { stop };
  } catch (err) {
    await stop();
    throw err;
  }
}
