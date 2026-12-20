import {
  DEFAULT_ROLE_DEFINITIONS,
  DEFAULT_SANDBOX_ALLOWED_PACKAGES,
  DEFAULT_SANDBOX_PYTHON_VERSION,
  DEFAULT_SYSTEM_CONFIGS,
  PERMISSION_CATALOG,
  RoleCode,
  RuntimeImageStatus,
  UserStatus,
} from '@dmgw/shared';
import * as bcrypt from 'bcryptjs';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { getEnv } from '../../config/env';
import * as schema from './schema';

export interface SeedOptions {
  databaseUrl?: string;
  bootstrapAdminEmail?: string;
  bootstrapAdminPassword?: string;
  bootstrapAdminName?: string;
}

export async function seedDatabase(options: SeedOptions = {}): Promise<{
  permissionsCount: number;
  rolesCount: number;
  systemConfigsCount: number;
  runtimeImagesCount: number;
  bootstrapAdminId: string;
}> {
  const env = getEnv();
  const url = options.databaseUrl ?? env.DATABASE_URL;
  const adminEmail = (options.bootstrapAdminEmail ?? env.BOOTSTRAP_ADMIN_EMAIL).toLowerCase();
  const adminPassword = options.bootstrapAdminPassword ?? env.BOOTSTRAP_ADMIN_PASSWORD;
  const adminName = options.bootstrapAdminName ?? env.BOOTSTRAP_ADMIN_NAME;

  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      // 1. Seed all 52 Permissions idempotently
      for (const perm of PERMISSION_CATALOG) {
        await tx
          .insert(schema.permissions)
          .values({
            code: perm.code,
            scope: perm.scope,
            resource: perm.resource,
            action: perm.action,
            description: perm.description,
          })
          .onConflictDoUpdate({
            target: schema.permissions.code,
            set: {
              scope: perm.scope,
              resource: perm.resource,
              action: perm.action,
              description: perm.description,
            },
          });
      }

      const allPerms = await tx.select().from(schema.permissions);
      const permIdByCode = new Map(allPerms.map((p) => [p.code, p.id]));

      // 2. Seed all 6 default Roles idempotently
      for (const roleDef of DEFAULT_ROLE_DEFINITIONS) {
        await tx
          .insert(schema.roles)
          .values({
            code: roleDef.code,
            name: roleDef.name,
            scope: roleDef.scope,
            isSystemDefined: true,
            description: roleDef.description,
          })
          .onConflictDoUpdate({
            target: schema.roles.code,
            set: {
              name: roleDef.name,
              scope: roleDef.scope,
              description: roleDef.description,
              updatedAt: sql`NOW()`,
            },
          });
      }

      const allRoles = await tx.select().from(schema.roles);
      const roleIdByCode = new Map(allRoles.map((r) => [r.code, r.id]));

      // 3. Seed role_permissions idempotently (sync exact default mappings for system-defined roles)
      for (const roleDef of DEFAULT_ROLE_DEFINITIONS) {
        const roleId = roleIdByCode.get(roleDef.code);
        if (!roleId) {
          throw new Error(`Missing seeded role: ${roleDef.code}`);
        }
        for (const permCode of roleDef.permissions) {
          const permissionId = permIdByCode.get(permCode);
          if (!permissionId) {
            throw new Error(`Missing seeded permission: ${permCode}`);
          }
          await tx
            .insert(schema.rolePermissions)
            .values({ roleId, permissionId })
            .onConflictDoNothing();
        }
      }

      // 4. Seed all 16 default system_configs idempotently (preserve admin edits on re-run)
      for (const cfg of DEFAULT_SYSTEM_CONFIGS) {
        await tx
          .insert(schema.systemConfigs)
          .values({
            configKey: cfg.configKey,
            configValue: cfg.configValue,
            maxCeilingValue: cfg.maxCeilingValue,
            isOverridableByProject: cfg.isOverridableByProject,
            description: cfg.description,
          })
          .onConflictDoNothing({ target: schema.systemConfigs.configKey });
      }

      // 5. Seed Bootstrap System Admin user idempotently
      const existingAdmins = await tx
        .select()
        .from(schema.users)
        .where(sql`LOWER(${schema.users.email}) = ${adminEmail}`)
        .limit(1);

      let bootstrapAdminId: string;
      if (existingAdmins[0]) {
        bootstrapAdminId = existingAdmins[0].id;
      } else {
        const passwordHash = await bcrypt.hash(adminPassword, 10);
        const inserted = await tx
          .insert(schema.users)
          .values({
            email: adminEmail,
            passwordHash,
            fullName: adminName,
            status: UserStatus.ACTIVE,
          })
          .returning({ id: schema.users.id });
        const row = inserted[0];
        if (!row) {
          throw new Error('Failed to create bootstrap System Admin user');
        }
        bootstrapAdminId = row.id;
      }

      const systemAdminRoleId = roleIdByCode.get(RoleCode.SYSTEM_ADMIN);
      if (!systemAdminRoleId) {
        throw new Error('SYSTEM_ADMIN role missing');
      }

      await tx
        .insert(schema.userSystemRoles)
        .values({
          userId: bootstrapAdminId,
          roleId: systemAdminRoleId,
          assignedBy: bootstrapAdminId,
        })
        .onConflictDoNothing();

      // 6. Seed default curated runtime_images record idempotently (preserve admin edits)
      const defaultImageTag = env.SANDBOX_DEFAULT_IMAGE_TAG;
      const existingImage = await tx
        .select({ id: schema.runtimeImages.id })
        .from(schema.runtimeImages)
        .where(eq(schema.runtimeImages.imageTag, defaultImageTag))
        .limit(1);

      if (existingImage.length === 0) {
        const existingDefault = await tx
          .select({ id: schema.runtimeImages.id })
          .from(schema.runtimeImages)
          .where(eq(schema.runtimeImages.isDefault, true))
          .limit(1);

        await tx
          .insert(schema.runtimeImages)
          .values({
            imageTag: defaultImageTag,
            pythonVersion: DEFAULT_SANDBOX_PYTHON_VERSION,
            allowedPackages: { ...DEFAULT_SANDBOX_ALLOWED_PACKAGES },
            status: RuntimeImageStatus.ACTIVE,
            isDefault: existingDefault.length === 0,
            createdBy: bootstrapAdminId,
          })
          .onConflictDoNothing();
      }

      // Ensure bootstrap admin remains ACTIVE if re-seeded cleanly (do not alter existing users unnecessarily)
      const [permCount] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.permissions);
      const [roleCount] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.roles)
        .where(eq(schema.roles.isSystemDefined, true));
      const [configCount] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.systemConfigs);
      const [runtimeImagesCount] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.runtimeImages);

      return {
        permissionsCount: permCount?.count ?? 0,
        rolesCount: roleCount?.count ?? 0,
        systemConfigsCount: configCount?.count ?? 0,
        runtimeImagesCount: runtimeImagesCount?.count ?? 0,
        bootstrapAdminId,
      };
    });
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  seedDatabase()
    .then((summary) => {
      console.log('[db:seed] Seed completed idempotently:', JSON.stringify(summary));
      process.exit(0);
    })
    .catch((err) => {
      console.error('[db:seed] Seed failed:', err);
      process.exit(1);
    });
}
