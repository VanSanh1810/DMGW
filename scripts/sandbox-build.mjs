#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const imageTag = process.env.SANDBOX_DEFAULT_IMAGE_TAG || 'dmgw-py-runtime:1.0.0';

console.log(`[sandbox:build] Building ${imageTag} from runtime/python-sandbox...`);
const build = spawnSync('docker', ['build', '-t', imageTag, 'runtime/python-sandbox'], {
  cwd: ROOT,
  stdio: 'inherit',
  shell: false,
});

if (build.error) {
  console.error(`[sandbox:build] Failed to invoke docker: ${build.error.message}`);
  process.exit(1);
}
if (build.status !== 0) {
  console.error(`[sandbox:build] Docker build failed with exit code ${build.status ?? 1}`);
  process.exit(build.status ?? 1);
}

const inspect = spawnSync('docker', ['image', 'inspect', '--format', '{{.Id}}', imageTag], {
  cwd: ROOT,
  encoding: 'utf8',
  shell: false,
});

if (inspect.error || inspect.status !== 0 || !inspect.stdout.trim()) {
  console.error(`[sandbox:build] Failed to verify image ${imageTag}`);
  process.exit(1);
}

console.log(`[sandbox:build] Verified image ${imageTag} (${inspect.stdout.trim()})`);
