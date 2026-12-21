import { DeliveryStatus, ExportFormat } from '@dmgw/shared';
import { z } from 'zod';

export const createExportBodySchema = z.object({
  datasetVersionId: z.string().regex(/^\d+$/),
  exportFormat: z.enum([ExportFormat.XLSX, ExportFormat.CSV]),
  reason: z.string().trim().max(500).nullable().optional(),
});

export const listExportsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).optional(),
  status: z
    .enum([
      DeliveryStatus.QUEUED,
      DeliveryStatus.RUNNING,
      DeliveryStatus.COMPLETED,
      DeliveryStatus.FAILED,
    ])
    .optional(),
  exportFormat: z.enum([ExportFormat.XLSX, ExportFormat.CSV]).optional(),
  format: z.enum([ExportFormat.XLSX, ExportFormat.CSV]).optional(),
  datasetVersionId: z.string().regex(/^\d+$/).optional(),
});

export type CreateExportBodyInput = z.infer<typeof createExportBodySchema>;
export type ListExportsQueryInput = z.infer<typeof listExportsQuerySchema>;
