'use client';

import React from 'react';
import { AppShell } from '@/components/app-shell';
import { AuditHistoryView } from '@/components/audit-history-view';

export default function AdminAuditPage() {
  return (
    <AppShell
      title="System Audit History"
      subtitle="Append-only governance audit trail across organizations, projects, and system events"
    >
      <AuditHistoryView mode="SYSTEM" />
    </AppShell>
  );
}
