import { AuditActorType } from '@dmgw/shared';
import { z } from 'zod';

const NUMERIC_ID_REGEX = /^\d+$/;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const isoDatetimeSchema = z.string().datetime({ offset: true });

export function parseAuditDateParam(value: string, boundary: 'from' | 'to'): Date | null {
  if (DATE_ONLY_REGEX.test(value)) {
    const iso = boundary === 'from' ? `${value}T00:00:00.000Z` : `${value}T23:59:59.999Z`;
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      return null;
    }
    return parsed;
  }

  if (!isoDatetimeSchema.safeParse(value).success) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export const auditEventIdParamSchema = z
  .string()
  .regex(NUMERIC_ID_REGEX, 'eventId must be a numeric identifier.');

export const auditQuerySchema = z
  .object({
    projectId: z.string().regex(NUMERIC_ID_REGEX).optional(),
    organizationId: z.string().regex(NUMERIC_ID_REGEX).optional(),
    resourceType: z.string().max(64).optional(),
    resourceId: z.string().regex(NUMERIC_ID_REGEX).optional(),
    entityType: z.string().max(64).optional(),
    entityId: z.string().regex(NUMERIC_ID_REGEX).optional(),
    actorType: z.nativeEnum(AuditActorType).optional(),
    actorId: z.string().regex(NUMERIC_ID_REGEX).optional(),
    systemActorName: z.string().max(64).optional(),
    action: z.string().max(100).optional(),
    correlationId: z.string().uuid().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    fromDate: z.string().optional(),
    toDate: z.string().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).optional(),
  })
  .superRefine((raw, ctx) => {
    const fromRaw = raw.from ?? raw.fromDate;
    const toRaw = raw.to ?? raw.toDate;

    let from: Date | undefined;
    let to: Date | undefined;

    if (fromRaw !== undefined) {
      const parsed = parseAuditDateParam(fromRaw, 'from');
      if (!parsed) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [raw.from !== undefined ? 'from' : 'fromDate'],
          message: 'Invalid ISO-8601 datetime or YYYY-MM-DD date.',
        });
      } else {
        from = parsed;
      }
    }

    if (toRaw !== undefined) {
      const parsed = parseAuditDateParam(toRaw, 'to');
      if (!parsed) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [raw.to !== undefined ? 'to' : 'toDate'],
          message: 'Invalid ISO-8601 datetime or YYYY-MM-DD date.',
        });
      } else {
        to = parsed;
      }
    }

    if (from && to && from.getTime() > to.getTime()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['from'],
        message: 'from must be less than or equal to to.',
      });
    }
  });

export type AuditQueryDto = z.infer<typeof auditQuerySchema>;
