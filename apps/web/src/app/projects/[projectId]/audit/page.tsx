'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect } from 'react';
import { AppShell } from '@/components/app-shell';
import { AuditHistoryView } from '@/components/audit-history-view';
import { useWorkspace } from '@/providers/workspace-context';

export default function ProjectAuditPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { selectedProjectId, setSelectedProjectId } = useWorkspace();

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  return (
    <AppShell
      title="Project Audit History"
      subtitle="Append-only governance audit trail scoped to this project"
    >
      <div className="space-y-4">
        <Link
          href={`/projects/${projectId}`}
          className="inline-block text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
        >
          &larr; Back to Project Detail
        </Link>
        <AuditHistoryView mode="PROJECT" projectId={projectId} />
      </div>
    </AppShell>
  );
}
