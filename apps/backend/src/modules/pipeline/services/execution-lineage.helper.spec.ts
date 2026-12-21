import { ErrorCode } from '@dmgw/shared';
import { AppError } from '../../../core/common/app-error';
import {
  assertLineageExpandGuards,
  decodeLineageCursor,
  encodeLineageCursor,
  isVersionDeduplicated,
} from './execution-lineage.service';

describe('execution-lineage helpers', () => {
  it('round-trips opaque base64url lineage cursor', () => {
    const encoded = encodeLineageCursor({ lastId: '987654321' });
    expect(encoded).not.toContain('987654321');
    expect(decodeLineageCursor(encoded)).toEqual({ lastId: '987654321' });
  });

  it('rejects malformed or non-numeric lineage cursors with 400 VALIDATION_ERROR', () => {
    const badCursors = [
      'not-valid-json',
      Buffer.from(JSON.stringify({ lastId: 'abc' }), 'utf8').toString('base64url'),
      Buffer.from(JSON.stringify({ other: '123' }), 'utf8').toString('base64url'),
      Buffer.from('null', 'utf8').toString('base64url'),
    ];

    for (const cursor of badCursors) {
      try {
        decodeLineageCursor(cursor);
        fail(`Expected cursor '${cursor}' to throw`);
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).getStatus()).toBe(400);
        expect((err as AppError).code).toBe(ErrorCode.VALIDATION_ERROR);
      }
    }
  });

  it('enforces max depth guard (49 ok, 50 throws 400)', () => {
    expect(() =>
      assertLineageExpandGuards({
        currentDepth: 49,
        maxDepth: 50,
        limit: 20,
        maxExpandNodes: 50,
      }),
    ).not.toThrow();

    try {
      assertLineageExpandGuards({
        currentDepth: 50,
        maxDepth: 50,
        limit: 20,
        maxExpandNodes: 50,
      });
      fail('Expected depth guard to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).getStatus()).toBe(400);
      expect((err as AppError).code).toBe(ErrorCode.VALIDATION_ERROR);
      expect((err as AppError).details).toEqual({ currentDepth: 50, maxDepth: 50 });
    }
  });

  it('enforces max expand nodes limit guard (50 ok, 51 throws 400)', () => {
    expect(() =>
      assertLineageExpandGuards({
        currentDepth: 0,
        maxDepth: 50,
        limit: 50,
        maxExpandNodes: 50,
      }),
    ).not.toThrow();

    try {
      assertLineageExpandGuards({
        currentDepth: 0,
        maxDepth: 50,
        limit: 51,
        maxExpandNodes: 50,
      });
      fail('Expected limit guard to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).getStatus()).toBe(400);
      expect((err as AppError).code).toBe(ErrorCode.VALIDATION_ERROR);
      expect((err as AppError).details).toEqual({ limit: 51, maxExpandNodes: 50 });
    }
  });

  it('flags visitedVersionIds accurately for diamond DAG deduplication', () => {
    const visited = new Set(['101', '202']);
    expect(isVersionDeduplicated('101', visited)).toBe(true);
    expect(isVersionDeduplicated('202', visited)).toBe(true);
    expect(isVersionDeduplicated('303', visited)).toBe(false);
  });
});
