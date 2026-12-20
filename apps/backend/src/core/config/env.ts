import * as path from 'path';
import * as dotenv from 'dotenv';
import { z } from 'zod';

// Load backend .env when running from repo root or apps/backend
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const booleanFromEnv = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    return val.toLowerCase() === 'true' || val === '1';
  });

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:3000'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  TEST_DATABASE_ADMIN_URL: z.string().optional(),

  REDIS_HOST: z.string().min(1).default('localhost'),
  REDIS_PORT: z.coerce.number().int().min(1).max(65535).default(6379),
  REDIS_PASSWORD: z.string().optional().default(''),

  S3_ENDPOINT: z.string().url('S3_ENDPOINT must be a valid URL'),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_ACCESS_KEY: z.string().min(1, 'S3_ACCESS_KEY is required'),
  S3_SECRET_KEY: z.string().min(1, 'S3_SECRET_KEY is required'),
  S3_BUCKET: z.string().min(1, 'S3_BUCKET is required'),
  S3_FORCE_PATH_STYLE: booleanFromEnv.default(true),

  JWT_ACCESS_SECRET: z
    .string()
    .min(16, 'JWT_ACCESS_SECRET must be at least 16 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().min(1).default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  COOKIE_SECURE: booleanFromEnv.default(false),

  BOOTSTRAP_ADMIN_EMAIL: z.string().email().default('admin@dmgw.local'),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().min(8).default('ChangeMe123!'),
  BOOTSTRAP_ADMIN_NAME: z.string().min(1).default('System Administrator'),

  DUCKDB_WORKER_MEMORY_LIMIT: z.string().min(1).default('1GB'),
  WORKER_HEALTH_KEY: z.string().min(1).default('dmgw:worker:health'),

  DOCKER_PROXY_URL: z.string().url().default('http://127.0.0.1:2375'),
  DOCKER_PROXY_PORT: z.coerce.number().int().min(1).max(65535).default(2375),
  SANDBOX_WORK_DIR: z.string().optional().default(''),
  SANDBOX_DOCKER_MOUNT_PREFIX: z.string().optional().default(''),
  SANDBOX_DEFAULT_IMAGE_TAG: z.string().min(1).default('dmgw-py-runtime:1.0.0'),
  SANDBOX_PIDS_LIMIT: z.coerce.number().int().min(16).max(4096).default(128),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function loadEnv(overrides?: Partial<Record<string, string>>): AppEnv {
  const raw = overrides ? { ...process.env, ...overrides } : process.env;
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = loadEnv();
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
