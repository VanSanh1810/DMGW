import * as os from 'node:os';
import * as path from 'node:path';

export interface DemuxedDockerLogEntry {
  streamType: 'STDOUT' | 'STDERR';
  text: string;
}

export function resolveSandboxWorkRoot(configuredDir?: string): string {
  const trimmed = configuredDir?.trim();
  return trimmed ? path.resolve(trimmed) : path.join(os.tmpdir(), 'dmgw-sandbox');
}

export function toDockerBindPath(
  hostPath: string,
  platform: NodeJS.Platform = process.platform,
  mountPrefix?: string,
): string {
  const cleanPrefix = (mountPrefix ?? '').trim().replace(/\/+$/, '');

  if (platform === 'win32') {
    const winMatch = /^([a-zA-Z]):[\\/]?(.*)$/.exec(hostPath.trim());
    if (winMatch) {
      const drive = winMatch[1]!.toLowerCase();
      const rest = winMatch[2]!.replace(/\\/g, '/').replace(/^\/+/, '');
      const prefix = cleanPrefix || '/run/desktop/mnt/host';
      return rest ? `${prefix}/${drive}/${rest}` : `${prefix}/${drive}`;
    }
  }

  const posixPath = hostPath.trim().replace(/\\/g, '/');
  if (cleanPrefix) {
    const rel = posixPath.replace(/^\/+/, '');
    return rel ? `${cleanPrefix}/${rel}` : cleanPrefix;
  }
  return posixPath;
}

/**
 * Demultiplex Docker attach/logs binary frames (8-byte header: [streamType, 0, 0, 0, sizeBE32])
 * across arbitrary TCP chunk boundaries.
 */
export function demuxDockerLogStream(
  chunk: Buffer,
  carry: Buffer = Buffer.alloc(0),
): { entries: DemuxedDockerLogEntry[]; remainder: Buffer } {
  const buf = carry.length > 0 ? Buffer.concat([carry, chunk]) : chunk;
  const entries: DemuxedDockerLogEntry[] = [];
  let offset = 0;

  while (offset + 8 <= buf.length) {
    const streamCode = buf[offset];
    const payloadSize = buf.readUInt32BE(offset + 4);
    if (offset + 8 + payloadSize > buf.length) {
      break;
    }

    if (payloadSize > 0) {
      const text = buf.subarray(offset + 8, offset + 8 + payloadSize).toString('utf8');
      entries.push({
        streamType: streamCode === 2 ? 'STDERR' : 'STDOUT',
        text,
      });
    }
    offset += 8 + payloadSize;
  }

  const remainder = offset < buf.length ? Buffer.from(buf.subarray(offset)) : Buffer.alloc(0);
  return { entries, remainder };
}
