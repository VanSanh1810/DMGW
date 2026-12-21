'use client';

import { DatasetStatus, Permission } from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { datasetApi } from '@/lib/dataset-api';
import { hasProjectPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

export default function DatasetDetailPage() {
  const { projectId, datasetId } = useParams<{ projectId: string; datasetId: string }>();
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
  const canViewImports =
    hasProjectPermission(me, projectId, Permission.INTAKE_READ, project?.organizationId) ||
    hasProjectPermission(me, projectId, Permission.INTAKE_UPLOAD, project?.organizationId);
  const canViewChangeRequests = hasProjectPermission(
    me,
    projectId,
    Permission.CR_READ,
    project?.organizationId,
  );
  const canViewChangeSets = hasProjectPermission(
    me,
    projectId,
    Permission.CS_READ,
    project?.organizationId,
  );
  const canViewVersions = hasProjectPermission(
    me,
    projectId,
    Permission.VERSION_READ,
    project?.organizationId,
  );
  const canViewExports =
    hasProjectPermission(me, projectId, Permission.EXPORT_READ, project?.organizationId) ||
    hasProjectPermission(me, projectId, Permission.EXPORT_CREATE, project?.organizationId);

  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDomainType, setEditDomainType] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editStatus, setEditStatus] = useState<DatasetStatus>(DatasetStatus.ACTIVE);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const datasetQuery = useQuery({
    queryKey: ['dataset', datasetId],
    queryFn: () => datasetApi.getDataset(datasetId),
    enabled: Boolean(me && datasetId),
  });

  const dataset = datasetQuery.data;

  const updateMutation = useMutation({
    mutationFn: () =>
      datasetApi.updateDataset(datasetId, {
        name: editName.trim(),
        domainType: editDomainType.trim(),
        description: editDescription.trim() || null,
        status: editStatus,
      }),
    onSuccess: async () => {
      setError(null);
      setIsEditing(false);
      await queryClient.invalidateQueries({ queryKey: ['dataset', datasetId] });
      await queryClient.invalidateQueries({ queryKey: ['datasets', projectId] });
    },
    onError: (err) => setError(err),
  });

  const toggleArchiveMutation = useMutation({
    mutationFn: (nextStatus: DatasetStatus) =>
      datasetApi.updateDataset(datasetId, { status: nextStatus }),
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['dataset', datasetId] });
      await queryClient.invalidateQueries({ queryKey: ['datasets', projectId] });
    },
    onError: (err) => setError(err),
  });

  return (
    <AppShell
      title={dataset ? `${dataset.name} (${dataset.code})` : 'Dataset Detail'}
      subtitle="Dataset governance metadata, active schema, and current published version"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/projects/${projectId}/datasets`}
            data-testid="back-to-datasets-link"
            className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
          >
            &larr; Back to Datasets
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            {canViewImports && (
              <Link
                href={`/projects/${projectId}/datasets/${datasetId}/imports`}
                data-testid="manage-imports-link"
                className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                Data Intake / Imports
              </Link>
            )}
            {canViewChangeRequests && (
              <Link
                href={`/projects/${projectId}/datasets/${datasetId}/change-requests`}
                data-testid="manage-change-requests-link"
                className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                Change Requests
              </Link>
            )}
            {canViewChangeSets && (
              <Link
                href={`/projects/${projectId}/datasets/${datasetId}/change-sets`}
                data-testid="manage-change-sets-link"
                className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                Change Sets
              </Link>
            )}
            {canViewVersions && (
              <Link
                href={`/projects/${projectId}/datasets/${datasetId}/versions`}
                data-testid="manage-versions-link"
                className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                Version History
              </Link>
            )}
            {canViewExports && (
              <Link
                href={`/projects/${projectId}/datasets/${datasetId}/exports`}
                data-testid="manage-exports-link"
                className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                Export &amp; Delivery
              </Link>
            )}
            <Link
              href={`/projects/${projectId}/datasets/${datasetId}/schemas`}
              data-testid="manage-schemas-link"
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Manage Schemas &amp; Validation Rules
            </Link>
          </div>
        </div>

        <ErrorAlert error={error ?? datasetQuery.error} testId="dataset-detail-error" />

        {dataset && (
          <>
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-500">
                      {dataset.code}
                    </span>
                    <span
                      data-testid="dataset-detail-status"
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        dataset.status === DatasetStatus.ACTIVE
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {dataset.status}
                    </span>
                    <span
                      data-testid="dataset-detail-bk-lock"
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        dataset.isBusinessKeyLocked
                          ? 'bg-indigo-100 text-indigo-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {dataset.isBusinessKeyLocked ? 'Business Key Locked' : 'Business Key Unlocked'}
                    </span>
                    <span
                      data-testid="dataset-detail-freshness"
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        dataset.isOutdated
                          ? 'bg-amber-100 text-amber-800'
                          : dataset.currentVersion
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {dataset.isOutdated
                        ? 'OUTDATED'
                        : dataset.currentVersion
                          ? 'Fresh'
                          : 'No Published Data'}
                    </span>
                    {dataset.hasPendingCommit && (
                      <span
                        data-testid="dataset-detail-pending-commit"
                        className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800"
                      >
                        Pending Commit
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-slate-600">
                    Domain: <span className="font-medium text-slate-900">{dataset.domainType}</span>
                  </p>
                  <p className="text-sm text-slate-600">
                    {dataset.description ?? 'No description provided.'}
                  </p>
                </div>

                {canManage && !isEditing && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      data-testid="edit-dataset-button"
                      onClick={() => {
                        setIsEditing(true);
                        setEditName(dataset.name);
                        setEditDomainType(dataset.domainType);
                        setEditDescription(dataset.description ?? '');
                        setEditStatus(dataset.status);
                      }}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Edit Dataset
                    </button>
                    <button
                      type="button"
                      disabled={toggleArchiveMutation.isPending}
                      data-testid="toggle-archive-dataset-button"
                      onClick={() =>
                        toggleArchiveMutation.mutate(
                          dataset.status === DatasetStatus.ACTIVE
                            ? DatasetStatus.ARCHIVED
                            : DatasetStatus.ACTIVE,
                        )
                      }
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {dataset.status === DatasetStatus.ACTIVE ? 'Archive' : 'Activate'}
                    </button>
                  </div>
                )}
              </div>

              {isEditing && (
                <form
                  data-testid="edit-dataset-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    updateMutation.mutate();
                  }}
                  className="mt-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-4"
                >
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Name</label>
                    <input
                      required
                      data-testid="edit-dataset-name"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Domain Type</label>
                    <input
                      required
                      data-testid="edit-dataset-domain-type"
                      value={editDomainType}
                      onChange={(e) => setEditDomainType(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Description</label>
                    <input
                      data-testid="edit-dataset-description"
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Status</label>
                    <select
                      data-testid="edit-dataset-status"
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as DatasetStatus)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      <option value={DatasetStatus.ACTIVE}>ACTIVE</option>
                      <option value={DatasetStatus.ARCHIVED}>ARCHIVED</option>
                    </select>
                  </div>
                  <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
                    <button
                      type="submit"
                      disabled={updateMutation.isPending}
                      data-testid="save-dataset-button"
                      className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditing(false)}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs text-slate-600"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </section>

            <div className="grid gap-6 md:grid-cols-2">
              <section
                data-testid="active-schema-card"
                className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-900">Active Schema</h2>
                  <Link
                    href={`/projects/${projectId}/datasets/${datasetId}/schemas`}
                    className="text-xs font-medium text-indigo-600 hover:underline"
                  >
                    Open Schema Manager
                  </Link>
                </div>
                {dataset.activeSchemaVersion ? (
                  <dl className="mt-4 space-y-2 text-sm">
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Version</dt>
                      <dd className="font-mono font-semibold text-slate-900">
                        v{dataset.activeSchemaVersion.versionNumber}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Fields</dt>
                      <dd className="text-slate-900">{dataset.activeSchemaVersion.fieldCount}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Attached Rules</dt>
                      <dd className="text-slate-900">{dataset.activeSchemaVersion.ruleCount}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Business Keys</dt>
                      <dd className="font-mono text-xs text-slate-900">
                        {dataset.activeSchemaVersion.businessKeyColumns.join(', ') || '—'}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-4 text-sm text-slate-500">
                    No active schema version yet. Create and activate a schema to enable imports.
                  </p>
                )}
              </section>

              <section
                data-testid="current-version-card"
                className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-900">
                    Current Published Version
                  </h2>
                  {dataset.currentVersion && canViewVersions && (
                    <Link
                      href={`/projects/${projectId}/datasets/${datasetId}/versions/${dataset.currentVersion.id}`}
                      data-testid="open-current-version-link"
                      className="text-xs font-medium text-indigo-600 hover:underline"
                    >
                      Open Version v{dataset.currentVersion.versionNumber}
                    </Link>
                  )}
                </div>
                {dataset.currentVersion ? (
                  <dl className="mt-4 space-y-2 text-sm">
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Version</dt>
                      <dd className="font-mono font-semibold text-slate-900">
                        v{dataset.currentVersion.versionNumber}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Operation</dt>
                      <dd className="font-mono text-xs text-slate-900">
                        {dataset.currentVersion.operationType}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Record Count</dt>
                      <dd className="text-slate-900">{dataset.currentVersion.recordCount}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Status</dt>
                      <dd className="text-slate-900">{dataset.currentVersion.status}</dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-4 text-sm text-slate-500">
                    No published dataset version yet.
                  </p>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
