import {
  ErrorCode,
  type TransformationDependencyManifest,
  type TransformationInputContract,
  type TransformationOutputContract,
} from '@dmgw/shared';
import { HttpStatus } from '@nestjs/common';
import { AppError } from '../../../core/common/app-error';

export const CONTRACT_KEY_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function assertDependencyManifestAllowed(
  dependencyManifest: TransformationDependencyManifest,
  allowedPackages: Record<string, string>,
): void {
  const disallowed: Array<{ package: string; requested: string; allowed: string | null }> = [];

  for (const [pkg, version] of Object.entries(dependencyManifest)) {
    const isAllowed = Object.prototype.hasOwnProperty.call(allowedPackages, pkg);
    const allowedVersion = isAllowed ? allowedPackages[pkg] : undefined;
    if (!isAllowed || allowedVersion !== version) {
      disallowed.push({
        package: pkg,
        requested: version,
        allowed: allowedVersion ?? null,
      });
    }
  }

  if (disallowed.length > 0) {
    throw new AppError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      ErrorCode.DISALLOWED_DEPENDENCY,
      'One or more dependencies are not permitted by the selected runtime image allowlist.',
      { disallowed },
    );
  }
}

export function assertValidContracts(
  inputContract: TransformationInputContract,
  outputContract: TransformationOutputContract,
): void {
  const inputKeys = Object.keys(inputContract);
  const outputKeys = Object.keys(outputContract);

  if (inputKeys.length === 0) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ErrorCode.VALIDATION_ERROR,
      'inputContract must define at least one input dataset.',
    );
  }

  if (outputKeys.length === 0) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ErrorCode.VALIDATION_ERROR,
      'outputContract must define at least one output dataset.',
    );
  }

  const invalidInputKeys = inputKeys.filter((k) => !CONTRACT_KEY_PATTERN.test(k));
  if (invalidInputKeys.length > 0) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ErrorCode.VALIDATION_ERROR,
      'inputContract keys must be valid Python identifiers (/^[a-zA-Z_][a-zA-Z0-9_]*$/).',
      { invalidKeys: invalidInputKeys },
    );
  }

  const invalidOutputKeys = outputKeys.filter((k) => !CONTRACT_KEY_PATTERN.test(k));
  if (invalidOutputKeys.length > 0) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ErrorCode.VALIDATION_ERROR,
      'outputContract keys must be valid Python identifiers (/^[a-zA-Z_][a-zA-Z0-9_]*$/).',
      { invalidKeys: invalidOutputKeys },
    );
  }
}

export function assertExplicitInputVersionsMatchContract(
  inputVersions: Record<string, string>,
  inputContract: TransformationInputContract,
): void {
  const expectedKeys = Object.keys(inputContract);
  const providedKeys = Object.keys(inputVersions);

  const missingKeys = expectedKeys.filter(
    (k) => !Object.prototype.hasOwnProperty.call(inputVersions, k),
  );
  const extraKeys = providedKeys.filter(
    (k) => !Object.prototype.hasOwnProperty.call(inputContract, k),
  );

  if (missingKeys.length > 0 || extraKeys.length > 0) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ErrorCode.VALIDATION_ERROR,
      'inputVersions keys must match transformation inputContract keys 1:1 (explicit version selection required).',
      { missingKeys, extraKeys },
    );
  }
}
