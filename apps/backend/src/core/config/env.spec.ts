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
  });
});
