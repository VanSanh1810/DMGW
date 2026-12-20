import { createHash } from 'crypto';
import { createReadStream, createWriteStream } from 'fs';
import { stat } from 'fs/promises';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { getEnv } from '../../config/env';
import { ArtifactCleanupService } from './artifact-cleanup.service';

export interface UploadStreamResult {
  bucket: string;
  key: string;
  checksumSha256: string;
  sizeBytes: number;
}

@Injectable()
export class S3Service implements OnModuleDestroy {
  readonly client: S3Client;
  readonly bucket: string;

  constructor() {
    const env = getEnv();
    this.bucket = env.S3_BUCKET;
    this.client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY,
        secretAccessKey: env.S3_SECRET_KEY,
      },
    });
  }

  async uploadStream(
    key: string,
    body: Buffer | Readable,
    contentType = 'application/octet-stream',
    bucket = this.bucket,
  ): Promise<UploadStreamResult> {
    const chunks: Buffer[] = [];
    const hash = createHash('sha256');
    let sizeBytes = 0;

    if (Buffer.isBuffer(body)) {
      hash.update(body);
      sizeBytes = body.length;
      chunks.push(body);
    } else {
      for await (const chunk of body) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        hash.update(buf);
        sizeBytes += buf.length;
        chunks.push(buf);
      }
    }

    const buffer = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks);
    await this.client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      }),
    );

    return {
      bucket,
      key,
      checksumSha256: hash.digest('hex'),
      sizeBytes,
    };
  }

  async downloadStream(key: string, bucket = this.bucket): Promise<Readable> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );
    if (!response.Body) {
      throw new Error(`Empty S3 object body for key: ${key}`);
    }
    return response.Body as Readable;
  }

  async uploadFileFromPath(
    key: string,
    filePath: string,
    contentType = 'application/octet-stream',
    precomputed?: { checksumSha256: string; sizeBytes: number },
    bucket = this.bucket,
  ): Promise<UploadStreamResult> {
    let checksumSha256 = precomputed?.checksumSha256;
    let sizeBytes = precomputed?.sizeBytes;

    if (checksumSha256 === undefined || sizeBytes === undefined) {
      const [fileStat, computedHash] = await Promise.all([
        stat(filePath),
        (async () => {
          const hash = createHash('sha256');
          for await (const chunk of createReadStream(filePath)) {
            hash.update(chunk as Buffer);
          }
          return hash.digest('hex');
        })(),
      ]);
      sizeBytes = fileStat.size;
      checksumSha256 = computedHash;
    }

    await this.client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: createReadStream(filePath),
        ContentLength: sizeBytes,
        ContentType: contentType,
      }),
    );

    return {
      bucket,
      key,
      checksumSha256,
      sizeBytes,
    };
  }

  async downloadToFile(key: string, destPath: string, bucket = this.bucket): Promise<void> {
    const stream = await this.downloadStream(key, bucket);
    await pipeline(stream, createWriteStream(destPath));
  }

  async deleteObject(key: string, bucket = this.bucket): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs: number; message?: string }> {
    const start = Date.now();
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return { ok: true, latencyMs: Date.now() - start };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'MinIO/S3 bucket check failed',
      };
    }
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }
}

@Global()
@Module({
  providers: [S3Service, ArtifactCleanupService],
  exports: [S3Service, ArtifactCleanupService],
})
export class S3Module {}
