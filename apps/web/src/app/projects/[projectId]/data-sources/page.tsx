'use client';

import { type DataSourceDto, DataSourceStatus, Permission } from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { datasetApi } from '@/lib/dataset-api';
import { hasProjectPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

const SOURCE_TYPE_PRESETS = [
  'Customer Excel',
  'Legacy System Export',
  'Manual Correction',
  'External System',
] as const;

export default function ProjectDataSourcesPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId, projects } = useWorkspace();

  const project = projects.find((p) => p.id === projectId);
  const canManage = hasProjectPermission(
    me,
    projectId,
    Permission.DATA_SOURCE_MANAGE,
    project?.organizationId,
  );

  const [statusFilter, setStatusFilter] = useState<DataSourceStatus | ''>('');
  const [page, setPage] = useState(1);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [sourceType, setSourceType] = useState('');
  const [description, setDescription] = useState('');

  const [editing, setEditing] = useState<DataSourceDto | null>(null);
  const [editName, setEditName] = useState('');
  const [editSourceType, setEditSourceType] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editStatus, setEditStatus] = useState<DataSourceStatus>(DataSourceStatus.ACTIVE);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const dataSourcesQuery = useQuery({
    queryKey: ['data-sources', projectId, statusFilter, page],
    queryFn: () =>
      datasetApi.listDataSources({
        projectId,
        status: statusFilter || undefined,
        page,
        limit: 20,
      }),
    enabled: Boolean(me && projectId),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      datasetApi.createDataSource({
        projectId,
        code: code.trim(),
        name: name.trim(),
        sourceType: sourceType.trim(),
        description: description.trim() || null,
      }),
    onSuccess: async () => {
      setError(null);
      setCode('');
      setName('');
      setSourceType('');
      setDescription('');
      await queryClient.invalidateQueries({ queryKey: ['data-sources', projectId] });
    },
    onError: (err) => setError(err),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: { id: string; dto: Parameters<typeof datasetApi.updateDataSource>[1] }) =>
      datasetApi.updateDataSource(payload.id, payload.dto),
    onSuccess: async () => {
      setError(null);
      setEditing(null);
      await queryClient.invalidateQueries({ queryKey: ['data-sources', projectId] });
    },
    onError: (err) => setError(err),
  });

  const dataSources = dataSourcesQuery.data?.data ?? [];
  const meta = dataSourcesQuery.data?.meta;

  return (
    <AppShell
      title="Data Sources"
      subtitle="Register and manage upstream data sources for dataset imports"
    >
      <div className="space-y-6">
        <ErrorAlert error={error ?? dataSourcesQuery.error} testId="data-sources-error" />

        {canManage && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-semibold text-slate-900">Register Data Source</h2>
            <form
              data-testid="create-data-source-form"
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate();
              }}
              className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700">Code</label>
                <input
                  required
                  data-testid="create-ds-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="SRC_SAP_EXPORT"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Name</label>
                <input
                  required
                  data-testid="create-ds-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="SAP Legacy Export"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Source Type</label>
                <input
                  required
                  list="data-source-type-presets"
                  data-testid="create-ds-source-type"
                  value={sourceType}
                  onChange={(e) => setSourceType(e.target.value)}
                  placeholder="Customer Excel"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
                <datalist id="data-source-type-presets">
                  {SOURCE_TYPE_PRESETS.map((preset) => (
                    <option key={preset} value={preset} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Description</label>
                <input
                  data-testid="create-ds-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional description"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={createMutation.isPending}
                  data-testid="create-ds-submit"
                  className="w-full rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {createMutation.isPending ? 'Creating...' : 'Create Data Source'}
                </button>
              </div>
            </form>
          </section>
        )}

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">Data Source Catalog</h2>
            <select
              data-testid="filter-ds-status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as DataSourceStatus | '');
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              <option value={DataSourceStatus.ACTIVE}>ACTIVE</option>
              <option value={DataSourceStatus.ARCHIVED}>ARCHIVED</option>
            </select>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="data-sources-table">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Code</th>
                  <th className="py-2 pr-4">Name</th>
                  <th className="py-2 pr-4">Source Type</th>
                  <th className="py-2 pr-4">Description</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dataSources.map((ds) => {
                  const isEditing = editing?.id === ds.id;
                  return (
                    <tr key={ds.id} data-testid={`data-source-row-${ds.id}`}>
                      <td className="py-2.5 pr-4 font-mono text-xs font-medium text-slate-900">
                        {ds.code}
                      </td>
                      <td className="py-2.5 pr-4">
                        {isEditing ? (
                          <input
                            data-testid={`edit-ds-name-${ds.id}`}
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                          />
                        ) : (
                          <span className="font-medium text-slate-900">{ds.name}</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-slate-700">
                        {isEditing ? (
                          <input
                            list="data-source-type-presets"
                            data-testid={`edit-ds-type-${ds.id}`}
                            value={editSourceType}
                            onChange={(e) => setEditSourceType(e.target.value)}
                            className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                          />
                        ) : (
                          ds.sourceType
                        )}
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-slate-500">
                        {isEditing ? (
                          <input
                            data-testid={`edit-ds-description-${ds.id}`}
                            value={editDescription}
                            onChange={(e) => setEditDescription(e.target.value)}
                            className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                          />
                        ) : (
                          ds.description ?? '—'
                        )}
                      </td>
                      <td className="py-2.5 pr-4">
                        {isEditing ? (
                          <select
                            data-testid={`edit-ds-status-${ds.id}`}
                            value={editStatus}
                            onChange={(e) => setEditStatus(e.target.value as DataSourceStatus)}
                            className="rounded border border-slate-300 px-2 py-1 text-xs"
                          >
                            <option value={DataSourceStatus.ACTIVE}>ACTIVE</option>
                            <option value={DataSourceStatus.ARCHIVED}>ARCHIVED</option>
                          </select>
                        ) : (
                          <span
                            data-testid={`ds-status-${ds.id}`}
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              ds.status === DataSourceStatus.ACTIVE
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {ds.status}
                          </span>
                        )}
                      </td>
                      <td className="space-x-2 py-2.5 text-right whitespace-nowrap">
                        {canManage &&
                          (isEditing ? (
                            <>
                              <button
                                type="button"
                                disabled={updateMutation.isPending}
                                data-testid={`save-ds-${ds.id}`}
                                onClick={() =>
                                  updateMutation.mutate({
                                    id: ds.id,
                                    dto: {
                                      name: editName.trim(),
                                      sourceType: editSourceType.trim(),
                                      description: editDescription.trim() || null,
                                      status: editStatus,
                                    },
                                  })
                                }
                                className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditing(null)}
                                className="rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-600"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                data-testid={`edit-ds-${ds.id}`}
                                onClick={() => {
                                  setEditing(ds);
                                  setEditName(ds.name);
                                  setEditSourceType(ds.sourceType);
                                  setEditDescription(ds.description ?? '');
                                  setEditStatus(ds.status);
                                }}
                                className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={updateMutation.isPending}
                                data-testid={`toggle-ds-status-${ds.id}`}
                                onClick={() =>
                                  updateMutation.mutate({
                                    id: ds.id,
                                    dto: {
                                      status:
                                        ds.status === DataSourceStatus.ACTIVE
                                          ? DataSourceStatus.ARCHIVED
                                          : DataSourceStatus.ACTIVE,
                                    },
                                  })
                                }
                                className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                {ds.status === DataSourceStatus.ACTIVE ? 'Archive' : 'Reactivate'}
                              </button>
                            </>
                          ))}
                      </td>
                    </tr>
                  );
                })}
                {dataSources.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-sm text-slate-500">
                      {dataSourcesQuery.isLoading
                        ? 'Loading data sources...'
                        : 'No data sources found.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {meta && meta.totalPages > 1 && (
            <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
              <span>
                Page {meta.page} of {meta.totalPages} ({meta.total} total)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  data-testid="ds-prev-page"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= meta.totalPages}
                  data-testid="ds-next-page"
                  onClick={() => setPage((p) => p + 1)}
                  className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
