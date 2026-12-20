import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { Injectable } from '@nestjs/common';
import { getEnv } from '../../../core/config/env';
import { resolveSandboxWorkRoot } from '../../../core/infrastructure/sandbox/sandbox-path.helper';

const DEFAULT_MAX_AGE_MS = 30 * 60 * 1000;

@Injectable()
export class WorkerTempSweeperService {
  async sweepOrphanedTempDirs(options?: {
    maxAgeMs?: number;
    now?: Date;
  }): Promise<{ scannedDirs: number; removedDirs: number }> {
    const maxAgeMs = options?.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
    const cutoffMs = (options?.now ?? new Date()).getTime() - maxAgeMs;

    const roots = Array.from(
      new Set([
        path.resolve(resolveSandboxWorkRoot(getEnv().SANDBOX_WORK_DIR)),
        path.resolve(path.join(os.tmpdir(), 'dmgw-jobs')),
      ]),
    );

    let scannedDirs = 0;
    let removedDirs = 0;

    for (const root of roots) {
      let entries;
      try {
        entries = await fs.readdir(root, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const entry of entries) {
        if (!entry.isDirectory()) {
          continue;
        }
        scannedDirs += 1;
        const dirPath = path.join(root, entry.name);
        const stats = await fs.stat(dirPath).catch(() => null);
        if (stats && stats.mtimeMs < cutoffMs) {
          await fs.rm(dirPath, { recursive: true, force: true });
          removedDirs += 1;
        }
      }
    }

    return { scannedDirs, removedDirs };
  }
}
