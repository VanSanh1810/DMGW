import {
  DEFAULT_ROLE_DEFINITIONS,
  DEFAULT_SYSTEM_CONFIGS,
  PERMISSION_CATALOG,
  Permission,
  RbacScope,
  RoleCode,
  SchemaFieldDataType,
} from './index';

describe('@dmgw/shared RBAC & Config baseline contracts', () => {
  it('defines exactly 52 permissions (7 SYSTEM, 4 ORG, 41 PROJECT) with unique codes', () => {
    expect(PERMISSION_CATALOG).toHaveLength(52);
    const uniqueCodes = new Set(PERMISSION_CATALOG.map((p) => p.code));
    expect(uniqueCodes.size).toBe(52);
    expect(PERMISSION_CATALOG.filter((p) => p.scope === RbacScope.SYSTEM)).toHaveLength(7);
    expect(PERMISSION_CATALOG.filter((p) => p.scope === RbacScope.ORGANIZATION)).toHaveLength(4);
    expect(PERMISSION_CATALOG.filter((p) => p.scope === RbacScope.PROJECT)).toHaveLength(41);
  });

  it('enforces SRS §3.2 separation between PROJECT_ADMIN and APPROVER', () => {
    const projectAdmin = DEFAULT_ROLE_DEFINITIONS.find((r) => r.code === RoleCode.PROJECT_ADMIN)!;
    const approver = DEFAULT_ROLE_DEFINITIONS.find((r) => r.code === RoleCode.APPROVER)!;

    expect(projectAdmin.permissions).not.toContain(Permission.CR_APPROVE);
    expect(projectAdmin.permissions).not.toContain(Permission.CS_APPROVE);
    expect(approver.permissions).toContain(Permission.CR_APPROVE);
    expect(approver.permissions).toContain(Permission.CS_APPROVE);
    expect(approver.permissions).toContain(Permission.INTAKE_READ);
    expect(approver.permissions).toContain(Permission.RECONCILIATION_READ);
  });

  it('defines all 16 default system_configs matching SRS §14.2 & HLD §5.3', () => {
    expect(DEFAULT_SYSTEM_CONFIGS).toHaveLength(16);
    for (const cfg of DEFAULT_SYSTEM_CONFIGS) {
      if (cfg.isOverridableByProject) {
        expect(cfg.maxCeilingValue).toBe(cfg.configValue);
      } else {
        expect(cfg.maxCeilingValue).toBeNull();
      }
    }
  });

  it('exports all 7 canonical SchemaFieldDataType values (CONFLICT-06)', () => {
    expect(Object.values(SchemaFieldDataType)).toEqual([
      'STRING',
      'INTEGER',
      'DECIMAL',
      'BOOLEAN',
      'DATE',
      'TIMESTAMP',
      'JSON',
    ]);
  });
});
