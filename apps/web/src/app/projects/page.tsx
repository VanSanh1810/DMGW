'use client';

import { EntityStatus, Permission } from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { adminApi } from '@/lib/api-client';
import { hasOrgPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

export default function ProjectsListPage() {
  const queryClient = useQueryClient();
  const { me, refreshSession } = useAuth();
  const { selectedOrgId, setSelectedProjectId, organizations } = useWorkspace();

  const [formOrgId, setFormOrgId] = useState(selectedOrgId ?? '');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [statusFilter, setStatusFilter] = useState<EntityStatus | ''>('');
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (selectedOrgId) {
      setFormOrgId(selectedOrgId);
    }
  }, [selectedOrgId]);

  const targetOrgId = formOrgId || selectedOrgId;
  const canCreateProject = hasOrgPermission(me, targetOrgId, Permission.PROJECT_CREATE);

  const projectsQuery = useQuery({
    queryKey: ['projects-list', selectedOrgId, statusFilter],
    queryFn: () =>
      adminApi.listProjects({
        organizationId: selectedOrgId ?? undefined,
        status: statusFilter || undefined,
        limit: 100,
      }),
    enabled: Boolean(me),
  });

  const createProjectMutation = useMutation({
    mutationFn: () =>
      adminApi.createProject({
        organizationId: targetOrgId!,
        code: code.trim(),
        name: name.trim(),
        description: description.trim() || null,
      }),
    onSuccess: async (created) => {
      setError(null);
      setCode('');
      setName('');
      setDescription('');
      await queryClient.invalidateQueries({ queryKey: ['projects-list'] });
      await queryClient.invalidateQueries({ queryKey: ['workspace', 'projects'] });
      await refreshSession();
      setSelectedProjectId(created.id);
    },
    onError: (err) => setError(err),
  });

  const projects = projectsQuery.data?.data ?? [];

  return (
    <AppShell
      title="Projects"
      subtitle="Browse and create governance projects within the selected organization"
    >
      <div className="space-y-6">
        <ErrorAlert error={error ?? projectsQuery.error} testId="projects-error" />

        {canCreateProject && (
          <form
            data-testid="create-project-form"
            onSubmit={(e) => {
              e.preventDefault();
              createProjectMutation.mutate();
            }}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
          >
            <h2 className="text-sm font-semibold text-slate-900">Create Project</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Organization</label>
                <select
                  required
                  data-testid="create-project-org"
                  value={formOrgId}
                  onChange={(e) => setFormOrgId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  <option value="">Select org...</option>
                  {organizations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} ({o.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Project Code</label>
                <input
                  required
                  data-testid="create-project-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="fin-mig-2026"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Project Name</label>
                <input
                  required
                  data-testid="create-project-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Finance Migration 2026"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-64 flex-1">
                <label className="block text-xs font-medium text-slate-700">Description</label>
                <input
                  data-testid="create-project-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional project scope description"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={createProjectMutation.isPending || !targetOrgId}
                data-testid="create-project-submit"
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {createProjectMutation.isPending ? 'Creating...' : 'Create Project'}
              </button>
            </div>
          </form>
        )}

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Projects ({projects.length})
            </h2>
            <select
              data-testid="projects-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as EntityStatus | '')}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            >
              <option value="">All Statuses</option>
              <option value={EntityStatus.ACTIVE}>ACTIVE</option>
              <option value={EntityStatus.ARCHIVED}>ARCHIVED</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="projects-table">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Code</th>
                  <th className="py-2 pr-4">Name</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Datasets</th>
                  <th className="py-2 pr-4">Pipelines</th>
                  <th className="py-2 text-right">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {projects.map((p) => (
                  <tr key={p.id} data-testid={`project-row-${p.id}`}>
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-700">{p.code}</td>
                    <td className="py-2.5 pr-4">
                      <Link
                        href={`/projects/${p.id}`}
                        onClick={() => setSelectedProjectId(p.id)}
                        className="font-medium text-indigo-600 hover:underline"
                      >
                        {p.name}
                      </Link>
                      {p.description && (
                        <p className="text-xs text-slate-500">{p.description}</p>
                      )}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                          p.status === EntityStatus.ACTIVE
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-700">
                      {p.datasetCount ?? 0}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-700">
                      {p.pipelineCount ?? 0}
                    </td>
                    <td className="py-2.5 text-right">
                      <Link
                        href={`/projects/${p.id}`}
                        onClick={() => setSelectedProjectId(p.id)}
                        data-testid={`open-project-${p.id}`}
                        className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Detail
                      </Link>
                    </td>
                  </tr>
                ))}
                {projects.length === 0 && !projectsQuery.isLoading && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-sm text-slate-500">
                      No projects found for the selected organization.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
