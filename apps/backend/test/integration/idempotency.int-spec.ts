import { ErrorCode } from '@dmgw/shared';
import { Body, Controller, HttpCode, HttpStatus, type INestApplication, Post } from '@nestjs/common';
import request from 'supertest';
import { getEnv } from '../../src/core/config/env';
import { Idempotent } from '../../src/core/infrastructure/idempotency/idempotency.module';
import {
  createIsolatedTestDb,
  createTestApiApp,
  type IsolatedTestDb,
} from './test-db.helper';

let sideEffectCounter = 0;

@Controller('test-idempotency')
class TestIdempotencyController {
  @Post('action')
  @HttpCode(HttpStatus.CREATED)
  @Idempotent()
  runAction(@Body() body: { target: string }) {
    sideEffectCounter += 1;
    return { executionCount: sideEffectCounter, target: body.target };
  }
}

describe('Idempotency-Key Replay & Payload Mismatch (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;

  beforeAll(async () => {
    sideEffectCounter = 0;
    testDb = await createIsolatedTestDb();
    app = await createTestApiApp(testDb.databaseUrl, [TestIdempotencyController]);
  });

  afterAll(async () => {
    await app.close();
    await testDb.cleanup();
  });

  it('replays cached response without re-running side effects and rejects mismatched payload with 409', async () => {
    const env = getEnv();
    const token: string = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: env.BOOTSTRAP_ADMIN_EMAIL, password: env.BOOTSTRAP_ADMIN_PASSWORD })
        .expect(200)
    ).body.data.accessToken;

    // 1. First request executes side effect
    const first = await request(app.getHttpServer())
      .post('/api/v1/test-idempotency/action')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-key-001')
      .send({ target: 'asset-master' })
      .expect(201);

    expect(first.body.data).toEqual({ executionCount: 1, target: 'asset-master' });
    expect(sideEffectCounter).toBe(1);

    // 2. Duplicate request with SAME key & payload replays exact stored result without incrementing counter
    const replay = await request(app.getHttpServer())
      .post('/api/v1/test-idempotency/action')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-key-001')
      .send({ target: 'asset-master' })
      .expect(201);

    expect(replay.body.data).toEqual({ executionCount: 1, target: 'asset-master' });
    expect(sideEffectCounter).toBe(1);

    // 3. Same key with DIFFERENT payload -> 409 IDEMPOTENCY_PAYLOAD_MISMATCH
    const mismatch = await request(app.getHttpServer())
      .post('/api/v1/test-idempotency/action')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-key-001')
      .send({ target: 'different-dataset' })
      .expect(409);

    expect(mismatch.body.error.code).toBe(ErrorCode.IDEMPOTENCY_PAYLOAD_MISMATCH);
    expect(sideEffectCounter).toBe(1);
  });
});
