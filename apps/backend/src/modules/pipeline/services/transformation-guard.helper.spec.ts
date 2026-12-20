import { ErrorCode } from '@dmgw/shared';
import { HttpStatus } from '@nestjs/common';
import { AppError } from '../../../core/common/app-error';
import {
  assertDependencyManifestAllowed,
  assertExplicitInputVersionsMatchContract,
  assertValidContracts,
} from './transformation-guard.helper';

describe('transformation-guard.helper', () => {
  describe('assertDependencyManifestAllowed', () => {
    const allowlist = {
      pandas: '2.2.3',
      pyarrow: '18.1.0',
      numpy: '2.1.3',
    };

    it('accepts empty manifest and exact allowlist matches', () => {
      expect(() => assertDependencyManifestAllowed({}, allowlist)).not.toThrow();
      expect(() =>
        assertDependencyManifestAllowed({ pandas: '2.2.3', numpy: '2.1.3' }, allowlist),
      ).not.toThrow();
    });

    it('rejects unlisted package with 422 DISALLOWED_DEPENDENCY', () => {
      expect(() =>
        assertDependencyManifestAllowed({ requests: '2.32.0' }, allowlist),
      ).toThrow(AppError);

      try {
        assertDependencyManifestAllowed({ requests: '2.32.0' }, allowlist);
      } catch (err) {
        const appErr = err as AppError;
        expect(appErr.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
        expect(appErr.code).toBe(ErrorCode.DISALLOWED_DEPENDENCY);
      }
    });

    it('rejects version mismatch with 422 DISALLOWED_DEPENDENCY', () => {
      try {
        assertDependencyManifestAllowed({ pandas: '2.2.2' }, allowlist);
        fail('Expected AppError');
      } catch (err) {
        const appErr = err as AppError;
        expect(appErr.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
        expect(appErr.code).toBe(ErrorCode.DISALLOWED_DEPENDENCY);
      }
    });

    it('rejects inherited Object.prototype keys', () => {
      expect(() =>
        assertDependencyManifestAllowed({ toString: '1.0.0' }, allowlist),
      ).toThrow(AppError);
    });
  });

  describe('assertValidContracts', () => {
    const validInput = { customers_in: { datasetId: '10' } };
    const validOutput = { _cleaned_out_1: { targetDatasetId: '20' } };

    it('accepts valid non-empty contracts with Python-identifier keys', () => {
      expect(() => assertValidContracts(validInput, validOutput)).not.toThrow();
    });

    it('rejects empty inputContract or outputContract with 400 VALIDATION_ERROR', () => {
      for (const [inp, out] of [
        [{}, validOutput],
        [validInput, {}],
      ] as const) {
        try {
          assertValidContracts(inp, out);
          fail('Expected AppError');
        } catch (err) {
          const appErr = err as AppError;
          expect(appErr.getStatus()).toBe(HttpStatus.BAD_REQUEST);
          expect(appErr.code).toBe(ErrorCode.VALIDATION_ERROR);
        }
      }
    });

    it('rejects invalid contract key names', () => {
      expect(() =>
        assertValidContracts({ '1invalid': { datasetId: '10' } }, validOutput),
      ).toThrow(AppError);
      expect(() =>
        assertValidContracts(validInput, { 'bad-key': { targetDatasetId: '20' } }),
      ).toThrow(AppError);
    });
  });

  describe('assertExplicitInputVersionsMatchContract', () => {
    const contract = {
      orders: { datasetId: '1' },
      customers: { datasetId: '2' },
    };

    it('accepts exact 1:1 key match', () => {
      expect(() =>
        assertExplicitInputVersionsMatchContract({ orders: '101', customers: '202' }, contract),
      ).not.toThrow();
    });

    it('rejects missing or extra input keys with 400 VALIDATION_ERROR', () => {
      const cases: Array<Record<string, string>> = [
        { orders: '101' },
        { orders: '101', customers: '202', extra: '303' },
      ];
      for (const provided of cases) {
        try {
          assertExplicitInputVersionsMatchContract(provided, contract);
          fail('Expected AppError');
        } catch (err) {
          const appErr = err as AppError;
          expect(appErr.getStatus()).toBe(HttpStatus.BAD_REQUEST);
          expect(appErr.code).toBe(ErrorCode.VALIDATION_ERROR);
        }
      }
    });
  });
});
