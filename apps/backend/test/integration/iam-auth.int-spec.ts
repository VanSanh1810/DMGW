import { ErrorCode } from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { getEnv } from '../../src/core/config/env';
import {
  createIsolatedTestDb,
  createTestApiApp,
  type IsolatedTestDb,
} from './test-db.helper';

function extractRefreshCookie(setCookieHeader: string | string[] | undefined): string {
  const headers = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = headers.find((c) => c.startsWith('dmgw_refresh_token='));
  if (!found) throw new Error('Expected dmgw_refresh_token cookie in Set-Cookie header');
  return found.split(';')[0]!;
}

describe('IAM Auth: Login, Refresh Rotation & Reuse Detection (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    app = await createTestApiApp(testDb.databaseUrl);
  });

  afterAll(async () => {
    await app.close();
    await testDb.cleanup();
  });

  it('performs login, rotates refresh token, and revokes entire family on reuse detection', async () => {
    const env = getEnv();

    // 1. Login
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        email: env.BOOTSTRAP_ADMIN_EMAIL,
        password: env.BOOTSTRAP_ADMIN_PASSWORD,
      })
      .expect(200);

    expect(loginRes.body.data.accessToken).toBeTruthy();
    expect(loginRes.body.data.user.email).toBe(env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase());

    const rawSetCookie = loginRes.headers['set-cookie'];
    const setCookieStr = Array.isArray(rawSetCookie) ? rawSetCookie.join(';') : String(rawSetCookie);
    expect(setCookieStr).toContain('HttpOnly');
    expect(setCookieStr).toContain('Path=/api/v1/auth');
    expect(setCookieStr).toContain('SameSite=Lax');

    const cookie1 = extractRefreshCookie(rawSetCookie);

    // 2. Verify /auth/me works with Bearer Access Token
    const meRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.data.accessToken}`)
      .expect(200);
    expect(meRes.body.data.systemPermissions).toContain('org:create');
    expect(meRes.body.data.systemPermissions).toContain('audit:read_system');

    // 3. Rotate Refresh Token -> token2
    const refreshRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', [cookie1])
      .expect(200);

    expect(refreshRes.body.data.accessToken).toBeTruthy();
    const cookie2 = extractRefreshCookie(refreshRes.headers['set-cookie']);
    expect(cookie2).not.toBe(cookie1);

    // 4. REUSE ATTACK: replaying old cookie1 must fail with REFRESH_TOKEN_REUSE_DETECTED
    const reuseRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', [cookie1])
      .expect(401);
    expect(reuseRes.body.error.code).toBe(ErrorCode.REFRESH_TOKEN_REUSE_DETECTED);

    // 5. Entire family must now be revoked: even the newer cookie2 is now invalid!
    const afterReuseRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', [cookie2])
      .expect(401);
    expect([
      ErrorCode.REFRESH_TOKEN_REUSE_DETECTED,
      ErrorCode.INVALID_REFRESH_TOKEN,
    ]).toContain(afterReuseRes.body.error.code);

    // 6. Fresh login + logout
    const login2 = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        email: env.BOOTSTRAP_ADMIN_EMAIL,
        password: env.BOOTSTRAP_ADMIN_PASSWORD,
      })
      .expect(200);
    const freshCookie = extractRefreshCookie(login2.headers['set-cookie']);

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${login2.body.data.accessToken}`)
      .set('Cookie', [freshCookie])
      .expect(204);

    // Revoked token cannot refresh after logout
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', [freshCookie])
      .expect(401);
  });
});
