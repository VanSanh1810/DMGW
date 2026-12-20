import { loadEnv } from './env';

describe('Environment validation (fail-fast)', () => {
  it('rejects missing DATABASE_URL and short JWT_ACCESS_SECRET', () => {
    expect(() =>
      loadEnv({
        DATABASE_URL: '',
        S3_ENDPOINT: 'http://localhost:9000',
        S3_ACCESS_KEY: 'key',
        S3_SECRET_KEY: 'secret',
        S3_BUCKET: 'bucket',
        JWT_ACCESS_SECRET: 'too-short',
      }),
    ).toThrow(/Invalid environment configuration/);
  });

  it('parses valid environment configuration with defaults', () => {
    const env = loadEnv({
      DATABASE_URL: 'postgresql://dmgw:pass@localhost:5434/dmgw',
      S3_ENDPOINT: 'http://localhost:9000',
      S3_ACCESS_KEY: 'key',
      S3_SECRET_KEY: 'secret',
      S3_BUCKET: 'dmgw-data',
      JWT_ACCESS_SECRET: 'valid-secret-key-at-least-16-chars',
    });
    expect(env.API_PORT).toBe(3001);
    expect(env.REFRESH_TOKEN_TTL_DAYS).toBe(7);
    expect(env.DOCKER_PROXY_URL).toBe('http://127.0.0.1:2375');
    expect(env.DOCKER_PROXY_PORT).toBe(2375);
    expect(env.SANDBOX_WORK_DIR).toBe('');
    expect(env.SANDBOX_DOCKER_MOUNT_PREFIX).toBe('');
    expect(env.SANDBOX_DEFAULT_IMAGE_TAG).toBe('dmgw-py-runtime:1.0.0');
    expect(env.SANDBOX_PIDS_LIMIT).toBe(128);
  });

  it('accepts sandbox environment overrides', () => {
    const env = loadEnv({
      DATABASE_URL: 'postgresql://dmgw:pass@localhost:5434/dmgw',
      S3_ENDPOINT: 'http://localhost:9000',
      S3_ACCESS_KEY: 'key',
      S3_SECRET_KEY: 'secret',
      S3_BUCKET: 'dmgw-data',
      JWT_ACCESS_SECRET: 'valid-secret-key-at-least-16-chars',
      DOCKER_PROXY_URL: 'http://docker-proxy:2375',
      DOCKER_PROXY_PORT: '2376',
      SANDBOX_WORK_DIR: 'C:\\sandbox-work',
      SANDBOX_DOCKER_MOUNT_PREFIX: '/host_mnt',
      SANDBOX_DEFAULT_IMAGE_TAG: 'dmgw-py-runtime:2.0.0',
      SANDBOX_PIDS_LIMIT: '256',
    });
    expect(env.DOCKER_PROXY_URL).toBe('http://docker-proxy:2375');
    expect(env.DOCKER_PROXY_PORT).toBe(2376);
    expect(env.SANDBOX_WORK_DIR).toBe('C:\\sandbox-work');
    expect(env.SANDBOX_DOCKER_MOUNT_PREFIX).toBe('/host_mnt');
    expect(env.SANDBOX_DEFAULT_IMAGE_TAG).toBe('dmgw-py-runtime:2.0.0');
    expect(env.SANDBOX_PIDS_LIMIT).toBe(256);
  });
});
