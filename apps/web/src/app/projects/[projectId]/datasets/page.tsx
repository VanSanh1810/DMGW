'use client';

import { type DatasetDto, DatasetStatus, Permission } from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { datasetApi } from '@/lib/dataset-api';
import { hasProjectPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

const DOMAIN_TYPE_PRESETS = [
  'Asset Master',
  'Location Master',
  'Spare Parts',
  'Equipment',
] as const;

export default function ProjectDatasetsPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId, projects } = useWorkspace();

  const project = projects.find((p) => p.id === projectId);
  const canManage = hasProjectPermission(
    me,
    projectId,
    Permission.DATASET_MANAGE,
    project?.organizationId,
  );

  const [domainFilter, setDomainFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<DatasetStatus | ''>('');
  const [page, setPage] = useState(1);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [domainType, setDomainType] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const datasetsQuery = useQuery({
    queryKey: ['datasets', projectId, domainFilter, statusFilter, page],
    queryFn: () =>
      datasetApi.listDatasets({
        projectId,
        domainType: domainFilter.trim() || undefined,
        status: statusFilter || undefined,
        page,
        limit: 20,
      }),
    enabled: Boolean(me && projectId),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      datasetApi.createDataset({
        projectId,
        code: code.trim(),
        name: name.trim(),
        domainType: domainType.trim(),
        description: description.trim() || null,
      }),
    onSuccess: async () => {
      setError(null);
      setCode('');
      setName('');
      setDomainType('');
      setDescription('');
      await queryClient.invalidateQueries({ queryKey: ['datasets', projectId] });
      await queryClient.invalidateQueries({ queryKey: ['project', projectId] });
    },
    onError: (err) => setError(err),
  });

  const toggleStatusMutation = useMutation({
    mutationFn: (ds: DatasetDto) =>
      datasetApi.updateDataset(ds.id, {
        status: ds.status === DatasetStatus.ACTIVE ? DatasetStatus.ARCHIVED : DatasetStatus.ACTIVE,
      }),
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['datasets', projectId] });
    },
    onError: (err) => setError(err),
  });

  const datasets = datasetsQuery.data?.data ?? [];
  const meta = datasetsQuery.data?.meta;

  return (
    <AppShell
      title="Datasets"
      subtitle="Manage master datasets, schema versions, and freshness status"
    >
      <div className="space-y-6">
        <ErrorAlert error={error ?? datasetsQuery.error} testId="datasets-error" />

        {canManage && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-semibold text-slate-900">Create Dataset</h2>
            <form
              data-testid="create-dataset-form"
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
                  data-testid="create-dataset-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="ASSET_MASTER"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Name</label>
                <input
                  required
                  data-testid="create-dataset-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Asset Master"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Domain Type</label>
                <input
                  required
                  list="dataset-domain-presets"
                  data-testid="create-dataset-domain-type"
                  value={domainType}
                  onChange={(e) => setDomainType(e.target.value)}
                  placeholder="Asset Master"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
                <datalist id="dataset-domain-presets">
                  {DOMAIN_TYPE_PRESETS.map((preset) => (
                    <option key={preset} value={preset} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Description</label>
                <input
                  data-testid="create-dataset-description"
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
                  data-testid="create-dataset-submit"
                  className="w-full rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {createMutation.isPending ? 'Creating...' : 'Create Dataset'}
                </button>
              </div>
            </form>
          </section>
        )}

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">Dataset Catalog</h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                data-testid="filter-dataset-domain"
                value={domainFilter}
                onChange={(e) => {
                  setDomainFilter(e.target.value);
                  setPage(1);
                }}
                placeholder="Filter domainType..."
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <select
                data-testid="filter-dataset-status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as DatasetStatus | '');
                  setPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="">All Statuses</option>
                <option value={DatasetStatus.ACTIVE}>ACTIVE</option>
                <option value={DatasetStatus.ARCHIVED}>ARCHIVED</option>
              </select>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="datasets-table">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Code</th>
                  <th className="py-2 pr-4">Name</th>
                  <th className="py-2 pr-4">Domain</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Active Schema</th>
                  <th className="py-2 pr-4">Current Version</th>
                  <th className="py-2 pr-4">BK Lock</th>
                  <th className="py-2 pr-4">Freshness</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {datasets.map((ds) => {
                  const freshnessLabel = ds.isOutdated
                    ? 'OUTDATED'
                    : ds.currentVersion
                      ? 'Fresh'
                      : 'No Data';
                  const freshnessClass = ds.isOutdated
                    ? 'bg-amber-100 text-amber-800'
                    : ds.currentVersion
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-slate-100 text-slate-600';

                  return (
                    <tr key={ds.id} data-testid={`dataset-row-${ds.id}`}>
                      <td className="py-2.5 pr-4 font-mono text-xs font-medium text-slate-900">
                        {ds.code}
                      </td>
                      <td className="py-2.5 pr-4">
                        <Link
                          href={`/projects/${projectId}/datasets/${ds.id}`}
                          data-testid={`dataset-link-${ds.id}`}
                          className="font-medium text-indigo-600 hover:underline"
                        >
                          {ds.name}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-slate-700">{ds.domainType}</td>
                      <td className="py-2.5 pr-4">
                        <span
                          data-testid={`dataset-status-${ds.id}`}
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                            ds.status === DatasetStatus.ACTIVE
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {ds.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-700">
                        {ds.activeSchemaVersion ? `v${ds.activeSchemaVersion.versionNumber}` : 'None'}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-700">
                        {ds.currentVersion ? `v${ds.currentVersion.versionNumber}` : 'None'}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span
                          data-testid={`dataset-bk-lock-${ds.id}`}
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                            ds.isBusinessKeyLocked
                              ? 'bg-indigo-100 text-indigo-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {ds.isBusinessKeyLocked ? 'Locked' : 'Unlocked'}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4">
                        <span
                          data-testid={`dataset-freshness-${ds.id}`}
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${freshnessClass}`}
                        >
                          {freshnessLabel}
                        </span>
                      </td>
                      <td className="space-x-2 py-2.5 text-right whitespace-nowrap">
                        <Link
                          href={`/projects/${projectId}/datasets/${ds.id}/schemas`}
                          data-testid={`dataset-schemas-link-${ds.id}`}
                          className="rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                        >
                          Schemas
                        </Link>
                        {canManage && (
                          <button
                            type="button"
                            disabled={toggleStatusMutation.isPending}
                            data-testid={`dataset-toggle-status-${ds.id}`}
                            onClick={() => toggleStatusMutation.mutate(ds)}
                            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            {ds.status === DatasetStatus.ACTIVE ? 'Archive' : 'Activate'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {datasets.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-6 text-center text-sm text-slate-500">
                      {datasetsQuery.isLoading ? 'Loading datasets...' : 'No datasets found.'}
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
                  data-testid="datasets-prev-page"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= meta.totalPages}
                  data-testid="datasets-next-page"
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
