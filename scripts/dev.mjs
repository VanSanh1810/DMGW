#!/usr/bin/env node
/**
 * One-command local development launcher for DMGW (Windows Native & POSIX).
 *
 * Usage:
 *   pnpm dev              # Start Docker -> wait healthy -> migrate & seed -> API + Worker + Web
 *   pnpm dev -- --skip-db # Skip db:migrate and db:seed
 *   pnpm dev -- --down    # Also run `docker compose down` when stopping with Ctrl+C
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const IS_WIN = process.platform === 'win32';
const args = new Set(process.argv.slice(2));
const skipDb = args.has('--skip-db');
const downOnExit = args.has('--down');

const REQUIRED_CONTAINERS = [
  'dmgw-postgres',
  'dmgw-postgres-test',
  'dmgw-redis',
  'dmgw-minio',
  'dmgw-docker-socket-proxy',
];

const SERVICES = [
  {
    name: 'backend',
    color: '\x1b[36m',
    commandArgs: ['--filter', '@dmgw/backend', 'dev:backend'],
    rawOutput: true,
  },
  {
    name: 'web',
    color: '\x1b[35m',
    commandArgs: ['dev:web'],
    rawOutput: false,
  },
];
const RESET = '\x1b[0m';

function ensureEnvFiles() {
  for (const rel of ['apps/backend', 'apps/web']) {
    const envPath = resolve(ROOT, rel, '.env');
    const examplePath = resolve(ROOT, rel, '.env.example');
    if (!existsSync(envPath)) {
      if (!existsSync(examplePath)) {
        throw new Error(`Missing ${envPath} and ${examplePath}`);
      }
      copyFileSync(examplePath, envPath);
      console.log(`[dev] Created ${rel}/.env from .env.example`);
    }
  }
}

function runSyncOrFail(command, cmdArgs, label) {
  console.log(`[dev] ${label}...`);
  const res = spawnSync(command, cmdArgs, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: IS_WIN,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`${label} failed with exit code ${res.status ?? 1}`);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForContainersHealthy(timeoutMs = 60_000) {
  console.log('[dev] Waiting for Docker services to become healthy...');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const statuses = REQUIRED_CONTAINERS.map((name) => {
      const res = spawnSync(
        'docker',
        ['inspect', '--format', '{{.State.Health.Status}}', name],
        { cwd: ROOT, encoding: 'utf8', shell: false },
      );
      return [name, res.status === 0 ? res.stdout.trim() : 'missing'];
    });
    if (statuses.every(([, status]) => status === 'healthy')) {
      console.log('[dev] All Docker services are healthy.');
      return;
    }
    await sleep(1500);
  }
  throw new Error(
    'Timed out waiting for Docker containers to become healthy. Check `docker compose -f docker-compose.dev.yml ps`.',
  );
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

function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (IS_WIN) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
    });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}

async function main() {
  ensureEnvFiles();
  runSyncOrFail(
    'docker',
    ['compose', '-f', 'docker-compose.dev.yml', 'up', '-d'],
    'Starting Docker infrastructure',
  );
  await waitForContainersHealthy();

  if (!skipDb) {
    runSyncOrFail('pnpm', ['db:migrate'], 'Running database migrations');
    runSyncOrFail('pnpm', ['db:seed'], 'Seeding database (idempotent)');
  }

  console.log('');
  console.log('==============================================================');
  console.log(' DMGW Local Development Stack');
  console.log('  Web App : http://localhost:3000  (admin@dmgw.local / ChangeMe123!)');
  console.log('  API     : http://localhost:3001/api/v1/health');
  console.log('  Swagger : http://localhost:3001/api/docs');
  console.log('  MinIO   : http://localhost:9001  (dmgw_minio / dmgw_minio_password)');
  console.log('  Stop    : Press Ctrl+C');
  console.log('==============================================================');
  console.log('');

  const children = [];
  let shuttingDown = false;

  const shutdown = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\n[dev] Stopping API, Worker, and Web...');
    for (const child of children) {
      killTree(child);
    }
    if (downOnExit) {
      console.log('[dev] Stopping Docker containers...');
      spawnSync('docker', ['compose', '-f', 'docker-compose.dev.yml', 'down'], {
        cwd: ROOT,
        stdio: 'inherit',
        shell: IS_WIN,
      });
    }
    process.exit(exitCode);
  };

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  for (const svc of SERVICES) {
    const child = spawn('pnpm', svc.commandArgs, {
      cwd: ROOT,
      shell: IS_WIN,
      detached: !IS_WIN,
      stdio: svc.rawOutput ? ['ignore', 'inherit', 'inherit'] : ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '1' },
    });
    if (!svc.rawOutput) {
      const tag = `${svc.color}[${svc.name.padEnd(6)}]${RESET}`;
      prefixStream(child.stdout, tag, process.stdout);
      prefixStream(child.stderr, tag, process.stderr);
    }

    child.on('exit', (code) => {
      if (!shuttingDown) {
        console.error(
          `\n[dev] Process "${svc.name}" exited unexpectedly (code ${code ?? 'null'}). Shutting down...`,
        );
        shutdown(code ?? 1);
      }
    });
    children.push(child);
  }
}

main().catch((err) => {
  console.error(`[dev] Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
