import { ErrorCode, SchemaFieldDataType, type SchemaFieldDefinitionDto } from '@dmgw/shared';
import { AppError } from '../../../core/common/app-error';
import { SchemasService } from './schemas.service';

describe('SchemasService.validateSchemaInvariants (Unit)', () => {
  const service = new SchemasService(
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
  );

  const validate = (
    fieldsDefinition: SchemaFieldDefinitionDto[],
    businessKeyColumns: string[],
  ) =>
    (
      service as unknown as {
        validateSchemaInvariants: (
          f: SchemaFieldDefinitionDto[],
          bk: string[],
        ) => { fieldsDefinition: SchemaFieldDefinitionDto[]; businessKeyColumns: string[] };
      }
    ).validateSchemaInvariants(fieldsDefinition, businessKeyColumns);

  const expectValidationError = (
    fieldsDefinition: SchemaFieldDefinitionDto[],
    businessKeyColumns: string[],
  ) => {
    try {
      validate(fieldsDefinition, businessKeyColumns);
      throw new Error('Expected AppError VALIDATION_ERROR');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).getStatus()).toBe(400);
      expect((err as AppError).code).toBe(ErrorCode.VALIDATION_ERROR);
    }
  };

  it('rejects empty fieldsDefinition', () => {
    expectValidationError([], ['id']);
  });

  it('rejects invalid field names', () => {
    expectValidationError(
      [{ name: '1invalid-name', dataType: SchemaFieldDataType.STRING, required: true, nullable: false }],
      ['1invalid-name'],
    );
  });

  it('rejects duplicate field names', () => {
    expectValidationError(
      [
        { name: 'code', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
        { name: 'code', dataType: SchemaFieldDataType.STRING, required: false, nullable: true },
      ],
      ['code'],
    );
  });

  it('rejects business key column missing from fieldsDefinition', () => {
    expectValidationError(
      [{ name: 'code', dataType: SchemaFieldDataType.STRING, required: true, nullable: false }],
      ['missing_col'],
    );
  });

  it('rejects business key column with required: false or nullable: true', () => {
    expectValidationError(
      [{ name: 'code', dataType: SchemaFieldDataType.STRING, required: false, nullable: false }],
      ['code'],
    );
    expectValidationError(
      [{ name: 'code', dataType: SchemaFieldDataType.STRING, required: true, nullable: true }],
      ['code'],
    );
  });

  it('rejects business key column with dataType JSON', () => {
    expectValidationError(
      [{ name: 'payload', dataType: SchemaFieldDataType.JSON, required: true, nullable: false }],
      ['payload'],
    );
  });

  it('accepts valid schema and deduplicates trimmed businessKeyColumns', () => {
    const result = validate(
      [
        { name: ' asset_code ', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
        { name: 'meta', dataType: SchemaFieldDataType.JSON, required: false, nullable: true },
      ],
      ['asset_code', ' asset_code '],
    );

    expect(result.fieldsDefinition.map((f) => f.name)).toEqual(['asset_code', 'meta']);
    expect(result.businessKeyColumns).toEqual(['asset_code']);
  });
});
