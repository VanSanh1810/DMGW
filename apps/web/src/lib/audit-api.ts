'use client';

import { type AuditEventDto, type AuditEventListQueryDto } from '@dmgw/shared';
import { apiRequest, apiRequestWithMeta } from '@/lib/api-client';

function toQueryString(params?: Record<string, string | number | undefined>): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val === undefined || val === '') continue;
    sp.set(key, String(val));
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

export const auditApi = {
  listAuditEvents(params?: AuditEventListQueryDto) {
    return apiRequestWithMeta<AuditEventDto>(
      `/audit-events${toQueryString(params as Record<string, string | number | undefined>)}`,
    );
  },

  getAuditEvent(eventId: string) {
    return apiRequest<AuditEventDto>(`/audit-events/${eventId}`);
  },
};
