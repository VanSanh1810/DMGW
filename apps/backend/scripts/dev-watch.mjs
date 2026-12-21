#!/usr/bin/env node
/**
 * Windows-native NestJS dev watcher using `tsc --watch` (emits decorator metadata)
 * instead of `tsx`/esbuild (see docs/governance/incidents/INCIDENTS_v1.0_dev_runtime.md).
 *
 * Usage:
 *   node scripts/dev-watch.mjs api
 *   node scripts/dev-watch.mjs worker
 *   node scripts/dev-watch.mjs api worker
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)));
const ROOT_DIR = resolve(BACKEND_DIR, '../..');
const IS_WIN = process.platform === 'win32';
const RESET = '\x1b[0m';
// eslint-disable-next-line no-control-regex
const ANSI_REGEX = /\x1b\[[0-9;]*m/g;

const TARGETS = {
  api: { entry: resolve(BACKEND_DIR, 'dist/main.api.js'), color: '\x1b[36m', label: 'api' },
  worker: { entry: resolve(BACKEND_DIR, 'dist/main.worker.js'), color: '\x1b[33m', label: 'worker' },
};

const requestedTargets = process.argv.slice(2);
if (requestedTargets.length === 0 || requestedTargets.some((t) => !(t in TARGETS))) {
  console.error(
    `[dev-watch] Invalid target(s): ${requestedTargets.join(', ') || '(none)'}. Expected: api | worker`,
  );
  process.exit(1);
}

const uniqueTargets = Array.from(new Set(requestedTargets)).map((t) => TARGETS[t]);
const multiTarget = uniqueTargets.length > 1;

function ensureSharedBuilt() {
  const sharedEntry = resolve(ROOT_DIR, 'packages/shared/dist/index.js');
  if (existsSync(sharedEntry)) return;
  console.log('[dev-watch] Building @dmgw/shared first...');
  const res = spawnSync('pnpm', ['--filter', '@dmgw/shared', 'build'], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    shell: IS_WIN,
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function prefixStream(stream, prefix, target) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) target.write(`${prefix} ${buffer}\n`);
  });
}

function stopChild(child, timeoutMs = 3_000) {
  if (!child || child.exitCode !== null || child.killed) {
    return Promise.resolve();
  }
  return new Promise((done) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done();
    };
    const timer = setTimeout(() => {
      if (IS_WIN && child.pid) {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      finish();
    }, timeoutMs);

    child.once('exit', finish);
    try {
      child.kill('SIGTERM');
    } catch {
      finish();
    }
  });
}

ensureSharedBuilt();

const require = createRequire(import.meta.url);
const tscBin = require.resolve('typescript/bin/tsc');

const running = new Map();
let shuttingDown = false;
let restartChain = Promise.resolve();

function restartTargets() {
  restartChain = restartChain.then(async () => {
    if (shuttingDown) return;
    await Promise.all(
      uniqueTargets.map(async (target) => {
        const prev = running.get(target.label);
        if (prev) {
          await stopChild(prev);
          running.delete(target.label);
        }
      }),
    );
    if (shuttingDown) return;

    for (const target of uniqueTargets) {
      const child = spawn(process.execPath, [target.entry], {
        cwd: BACKEND_DIR,
        stdio: multiTarget ? ['ignore', 'pipe', 'pipe'] : 'inherit',
        env: process.env,
      });
      if (multiTarget) {
        const tag = `${target.color}[${target.label.padEnd(6)}]${RESET}`;
        prefixStream(child.stdout, tag, process.stdout);
        prefixStream(child.stderr, tag, process.stderr);
      }
      running.set(target.label, child);
    }
  });
}

const tsc = spawn(
  process.execPath,
  [tscBin, '-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput'],
  {
    cwd: BACKEND_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  },
);

const tscPrefix = `\x1b[90m[${'tsc'.padEnd(6)}]${RESET}`;

function attachTscStream(stream, writer) {
  let buffer = '';
  const flushLine = (rawLine) => {
    if (!rawLine) return;
    writer.write(multiTarget ? `${tscPrefix} ${rawLine}\n` : `${rawLine}\n`);
    const clean = rawLine.replace(ANSI_REGEX, '');
    if (/Found 0 errors\.\s*Watching for file changes\./.test(clean)) {
      restartTargets();
    }
  };
  stream.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) flushLine(line);
  });
  stream.on('end', () => {
    if (buffer.length > 0) flushLine(buffer);
  });
}

attachTscStream(tsc.stdout, process.stdout);
attachTscStream(tsc.stderr, process.stderr);

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  await Promise.all([...running.values()].map((child) => stopChild(child)));
  await stopChild(tsc);
  process.exit(code);
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

tsc.on('exit', (code) => {
  if (!shuttingDown) {
    void shutdown(code ?? 1);
  }
});
