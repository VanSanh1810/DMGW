'use client';

import {
  type EffectiveProjectConfigDto,
  EntityStatus,
  MemberStatus,
  Permission,
  type ProjectMemberDto,
  RbacScope,
} from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { adminApi } from '@/lib/api-client';
import { hasOrgPermission, hasProjectPermission, hasSystemPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

function formatVal(val: unknown): string {
  if (val === null || val === undefined) return '';
  return typeof val === 'string' ? val : JSON.stringify(val);
}

function parseTypedVal(raw: string, sample: unknown): unknown {
  const trimmed = raw.trim();
  if (typeof sample === 'number') {
    const n = Number(trimmed);
    return Number.isNaN(n) ? trimmed : n;
  }
  if (typeof sample === 'boolean') {
    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed !== '' && !Number.isNaN(Number(trimmed)) && typeof sample !== 'string') {
    return Number(trimmed);
  }
  return trimmed;
}

export default function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  const { me, refreshSession } = useAuth();
  const { selectedProjectId, setSelectedProjectId } = useWorkspace();

  const [isEditingProject, setIsEditingProject] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editStatus, setEditStatus] = useState<EntityStatus>(EntityStatus.ACTIVE);

  const [newMemberUserId, setNewMemberUserId] = useState('');
  const [newMemberRoleIds, setNewMemberRoleIds] = useState<string[]>([]);
  const [editingMember, setEditingMember] = useState<ProjectMemberDto | null>(null);
  const [editMemberStatus, setEditMemberStatus] = useState<MemberStatus>(MemberStatus.ACTIVE);
  const [editMemberRoleIds, setEditMemberRoleIds] = useState<string[]>([]);

  const [editingConfigKey, setEditingConfigKey] = useState<string | null>(null);
  const [editConfigValue, setEditConfigValue] = useState('');
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const projectQuery = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => adminApi.getProject(projectId),
    enabled: Boolean(me && projectId),
  });

  const project = projectQuery.data;
  const orgId = project?.organizationId;
  const canUpdateProject = hasProjectPermission(me, projectId, Permission.PROJECT_UPDATE, orgId);
  const canManageMembers = hasProjectPermission(
    me,
    projectId,
    Permission.PROJECT_MEMBER_MANAGE,
    orgId,
  );
  const canUpdateConfig = hasProjectPermission(
    me,
    projectId,
    Permission.PROJECT_CONFIG_UPDATE,
    orgId,
  );
  const canReadPipelines = hasProjectPermission(me, projectId, Permission.PIPELINE_READ, orgId);
  const canReadAudit =
    hasSystemPermission(me, Permission.AUDIT_READ_SYSTEM) ||
    hasOrgPermission(me, orgId, Permission.AUDIT_READ_ORG) ||
    hasProjectPermission(me, projectId, Permission.AUDIT_READ, orgId);

  const membersQuery = useQuery({
    queryKey: ['project-members', projectId],
    queryFn: () => adminApi.listProjectMembers(projectId, { limit: 100 }),
    enabled: Boolean(me && projectId),
  });

  const orgMembersQuery = useQuery({
    queryKey: ['org-members-for-project', orgId],
    queryFn: () => adminApi.listOrgMembers(orgId!, { limit: 100 }),
    enabled: Boolean(me && orgId && canManageMembers),
  });

  const projectRolesQuery = useQuery({
    queryKey: ['roles', RbacScope.PROJECT],
    queryFn: () => adminApi.listRoles(RbacScope.PROJECT),
    enabled: Boolean(me && canManageMembers),
  });

  const configQuery = useQuery({
    queryKey: ['project-config', projectId],
    queryFn: () => adminApi.getProjectConfig(projectId),
    enabled: Boolean(me && projectId),
  });

  const updateProjectMutation = useMutation({
    mutationFn: () =>
      adminApi.updateProject(projectId, {
        name: editName.trim(),
        description: editDescription.trim() || null,
        status: editStatus,
      }),
    onSuccess: async () => {
      setError(null);
      setIsEditingProject(false);
      await queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      await queryClient.invalidateQueries({ queryKey: ['workspace', 'projects'] });
    },
    onError: (err) => setError(err),
  });

  const addMemberMutation = useMutation({
    mutationFn: () =>
      adminApi.addProjectMember(projectId, {
        userId: newMemberUserId.trim(),
        roleIds: newMemberRoleIds,
      }),
    onSuccess: async () => {
      setError(null);
      setNewMemberUserId('');
      setNewMemberRoleIds([]);
      await queryClient.invalidateQueries({ queryKey: ['project-members', projectId] });
      await refreshSession();
    },
    onError: (err) => setError(err),
  });

  const updateMemberMutation = useMutation({
    mutationFn: () =>
      adminApi.updateProjectMember(projectId, editingMember!.id, {
        status: editMemberStatus,
        roleIds: editMemberRoleIds,
      }),
    onSuccess: async () => {
      setError(null);
      setEditingMember(null);
      await queryClient.invalidateQueries({ queryKey: ['project-members', projectId] });
      await refreshSession();
    },
    onError: (err) => setError(err),
  });

  const saveConfigMutation = useMutation({
    mutationFn: (cfg: EffectiveProjectConfigDto) =>
      adminApi.patchProjectConfig(projectId, {
        configs: [
          {
            configKey: cfg.configKey,
            configValue: parseTypedVal(editConfigValue, cfg.effectiveValue),
          },
        ],
      }),
    onSuccess: async () => {
      setError(null);
      setEditingConfigKey(null);
      await queryClient.invalidateQueries({ queryKey: ['project-config', projectId] });
    },
    onError: (err) => setError(err),
  });

  const toggleRoleId = (id: string, list: string[], setList: (next: string[]) => void) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const members = membersQuery.data?.data ?? [];
  const orgMembers = orgMembersQuery.data?.data ?? [];
  const projectRoles = projectRolesQuery.data ?? [];
  const configs = configQuery.data ?? [];

  return (
    <AppShell
      title={project ? `${project.name} (${project.code})` : 'Project Detail'}
      subtitle="Project overview, member role assignments, and effective configuration"
    >
      <div className="space-y-6">
        <ErrorAlert
          error={error ?? projectQuery.error ?? membersQuery.error ?? configQuery.error}
          testId="project-detail-error"
        />

        {project && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-900">Project Overview</h2>
                  <span
                    data-testid="project-status-badge"
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                      project.status === EntityStatus.ACTIVE
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {project.status}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-600">
                  {project.description ?? 'No description provided.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/projects/${projectId}/datasets`}
                  data-testid="link-project-datasets"
                  className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  Datasets ({project.datasetCount ?? 0})
                </Link>
                <Link
                  href={`/projects/${projectId}/data-sources`}
                  data-testid="link-project-data-sources"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Data Sources
                </Link>
                {canReadPipelines && (
                  <Link
                    href={`/projects/${projectId}/pipelines`}
                    data-testid="link-project-pipelines"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Pipelines ({project.pipelineCount ?? 0})
                  </Link>
                )}
                {canReadAudit && (
                  <Link
                    href={`/projects/${projectId}/audit`}
                    data-testid="link-project-audit"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Audit History
                  </Link>
                )}
                {canUpdateProject && !isEditingProject && (
                  <button
                    type="button"
                    data-testid="edit-project-button"
                    onClick={() => {
                      setIsEditingProject(true);
                      setEditName(project.name);
                      setEditDescription(project.description ?? '');
                      setEditStatus(project.status);
                    }}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Edit Project
                  </button>
                )}
              </div>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">Datasets</p>
                <p className="mt-0.5 text-lg font-bold text-slate-900" data-testid="project-dataset-count">
                  {project.datasetCount ?? 0}
                </p>
              </div>
              <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">Pipelines</p>
                <p className="mt-0.5 text-lg font-bold text-slate-900" data-testid="project-pipeline-count">
                  {project.pipelineCount ?? 0}
                </p>
              </div>
              <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">Members</p>
                <p className="mt-0.5 text-lg font-bold text-slate-900">{members.length}</p>
              </div>
            </div>

            {isEditingProject && (
              <form
                data-testid="edit-project-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  updateProjectMutation.mutate();
                }}
                className="mt-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3"
              >
                <div>
                  <label className="block text-xs font-medium text-slate-700">Name</label>
                  <input
                    required
                    data-testid="edit-project-name"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Description</label>
                  <input
                    data-testid="edit-project-description"
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Status</label>
                  <select
                    data-testid="edit-project-status"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as EntityStatus)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  >
                    <option value={EntityStatus.ACTIVE}>ACTIVE</option>
                    <option value={EntityStatus.ARCHIVED}>ARCHIVED</option>
                  </select>
                </div>
                <div className="flex gap-2 sm:col-span-3">
                  <button
                    type="submit"
                    disabled={updateProjectMutation.isPending}
                    data-testid="save-project-button"
                    className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Save Changes
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditingProject(false)}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs text-slate-600"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </section>
        )}

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">Project Members</h2>

          {canManageMembers && (
            <form
              data-testid="add-project-member-form"
              onSubmit={(e) => {
                e.preventDefault();
                addMemberMutation.mutate();
              }}
              className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
            >
              <div className="flex flex-wrap items-end gap-4">
                <div className="min-w-60 flex-1">
                  <label className="block text-xs font-medium text-slate-700">
                    {orgMembers.length > 0 ? 'Organization Member' : 'User ID'}
                  </label>
                  {orgMembers.length > 0 ? (
                    <select
                      required
                      data-testid="project-member-user-select"
                      value={newMemberUserId}
                      onChange={(e) => setNewMemberUserId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      <option value="">Select organization member...</option>
                      {orgMembers.map((om) => (
                        <option key={om.userId} value={om.userId}>
                          {om.fullName} ({om.email})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      required
                      data-testid="project-member-user-id"
                      value={newMemberUserId}
                      onChange={(e) => setNewMemberUserId(e.target.value)}
                      placeholder="Enter User ID"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  )}
                </div>
                <button
                  type="submit"
                  disabled={addMemberMutation.isPending || newMemberRoleIds.length === 0}
                  data-testid="add-project-member-submit"
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {addMemberMutation.isPending ? 'Adding...' : 'Add Member'}
                </button>
              </div>
              <div className="flex flex-wrap gap-3">
                {projectRoles.map((role) => (
                  <label key={role.id} className="flex items-center gap-1.5 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={newMemberRoleIds.includes(role.id)}
                      onChange={() =>
                        toggleRoleId(role.id, newMemberRoleIds, setNewMemberRoleIds)
                      }
                    />
                    <span>{role.name}</span>
                  </label>
                ))}
              </div>
            </form>
          )}

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="project-members-table">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Member</th>
                  <th className="py-2 pr-4">Roles</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => {
                  const isEditing = editingMember?.id === m.id;
                  return (
                    <tr key={m.id} data-testid={`project-member-row-${m.id}`}>
                      <td className="py-2.5 pr-4">
                        <p className="font-medium text-slate-900">{m.fullName}</p>
                        <p className="text-xs text-slate-500">{m.email}</p>
                      </td>
                      <td className="py-2.5 pr-4">
                        {isEditing ? (
                          <div className="flex flex-wrap gap-2">
                            {projectRoles.map((role) => (
                              <label key={role.id} className="flex items-center gap-1 text-xs">
                                <input
                                  type="checkbox"
                                  checked={editMemberRoleIds.includes(role.id)}
                                  onChange={() =>
                                    toggleRoleId(role.id, editMemberRoleIds, setEditMemberRoleIds)
                                  }
                                />
                                <span>{role.name}</span>
                              </label>
                            ))}
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {m.roles.map((r) => (
                              <span
                                key={r.id}
                                className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700"
                              >
                                {r.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-4">
                        {isEditing ? (
                          <select
                            value={editMemberStatus}
                            onChange={(e) => setEditMemberStatus(e.target.value as MemberStatus)}
                            className="rounded border border-slate-300 px-2 py-1 text-xs"
                          >
                            <option value={MemberStatus.ACTIVE}>ACTIVE</option>
                            <option value={MemberStatus.INACTIVE}>INACTIVE</option>
                          </select>
                        ) : (
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              m.status === MemberStatus.ACTIVE
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {m.status}
                          </span>
                        )}
                      </td>
                      <td className="space-x-2 py-2.5 text-right">
                        {canManageMembers &&
                          (isEditing ? (
                            <>
                              <button
                                type="button"
                                data-testid="save-project-member-button"
                                onClick={() => updateMemberMutation.mutate()}
                                className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingMember(null)}
                                className="rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-600"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              data-testid={`edit-project-member-${m.id}`}
                              onClick={() => {
                                setEditingMember(m);
                                setEditMemberStatus(m.status);
                                setEditMemberRoleIds(m.roles.map((r) => r.id));
                              }}
                              className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Edit
                            </button>
                          ))}
                      </td>
                    </tr>
                  );
                })}
                {members.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-4 text-center text-sm text-slate-500">
                      No project members assigned.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">Project Configuration</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Only keys marked overridable by system configuration can be customized within the hard
            ceiling.
          </p>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="project-config-table">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Config Key</th>
                  <th className="py-2 pr-4">System Default</th>
                  <th className="py-2 pr-4">Max Ceiling</th>
                  <th className="py-2 pr-4">Project Override</th>
                  <th className="py-2 pr-4">Effective</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {configs.map((cfg) => {
                  const isEditing = editingConfigKey === cfg.configKey;
                  return (
                    <tr key={cfg.configKey} data-testid={`project-config-row-${cfg.configKey}`}>
                      <td className="py-2.5 pr-4">
                        <p className="font-mono text-xs font-medium text-slate-900">
                          {cfg.configKey}
                        </p>
                        {cfg.description && (
                          <p className="text-[11px] text-slate-500">{cfg.description}</p>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">
                        {formatVal(cfg.systemDefaultValue)}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">
                        {cfg.maxCeilingValue !== null ? formatVal(cfg.maxCeilingValue) : '—'}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-800">
                        {isEditing ? (
                          <input
                            data-testid={`project-config-input-${cfg.configKey}`}
                            value={editConfigValue}
                            onChange={(e) => setEditConfigValue(e.target.value)}
                            className="w-32 rounded border border-slate-300 px-2 py-1 text-xs"
                          />
                        ) : cfg.projectOverrideValue !== null ? (
                          formatVal(cfg.projectOverrideValue)
                        ) : (
                          <span className="text-slate-400">Inherited</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs font-semibold text-indigo-700">
                        {formatVal(cfg.effectiveValue)}
                      </td>
                      <td className="space-x-2 py-2.5 text-right">
                        {cfg.isOverridableByProject && canUpdateConfig ? (
                          isEditing ? (
                            <>
                              <button
                                type="button"
                                disabled={saveConfigMutation.isPending}
                                data-testid={`project-config-save-${cfg.configKey}`}
                                onClick={() => saveConfigMutation.mutate(cfg)}
                                className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingConfigKey(null)}
                                className="rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-600"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              data-testid={`project-config-edit-${cfg.configKey}`}
                              onClick={() => {
                                setEditingConfigKey(cfg.configKey);
                                setEditConfigValue(
                                  formatVal(cfg.projectOverrideValue ?? cfg.effectiveValue),
                                );
                              }}
                              className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Override
                            </button>
                          )
                        ) : (
                          <span className="text-xs text-slate-400">
                            {cfg.isOverridableByProject ? 'Read-only' : 'Locked'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {configs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-4 text-center text-sm text-slate-500">
                      No project configurations available.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
