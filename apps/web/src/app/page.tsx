'use client';

import {
  EntityStatus,
  MemberStatus,
  type OrganizationDto,
  type OrganizationMemberDto,
  Permission,
  RbacScope,
} from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { adminApi, dmgwApi } from '@/lib/api-client';
import { hasOrgPermission, hasSystemPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

export default function OrganizationDashboardPage() {
  const queryClient = useQueryClient();
  const { me, refreshSession } = useAuth();
  const { selectedOrgId, setSelectedOrgId, organizations } = useWorkspace();

  const [orgCode, setOrgCode] = useState('');
  const [orgName, setOrgName] = useState('');
  const [editingOrg, setEditingOrg] = useState<OrganizationDto | null>(null);
  const [editOrgName, setEditOrgName] = useState('');
  const [editOrgStatus, setEditOrgStatus] = useState<EntityStatus>(EntityStatus.ACTIVE);

  const [newMemberUserId, setNewMemberUserId] = useState('');
  const [newMemberRoleIds, setNewMemberRoleIds] = useState<string[]>([]);
  const [editingMember, setEditingMember] = useState<OrganizationMemberDto | null>(null);
  const [editMemberStatus, setEditMemberStatus] = useState<MemberStatus>(MemberStatus.ACTIVE);
  const [editMemberRoleIds, setEditMemberRoleIds] = useState<string[]>([]);
  const [actionError, setActionError] = useState<unknown>(null);

  const healthQuery = useQuery({
    queryKey: ['system-health'],
    queryFn: () => dmgwApi.getHealth(),
    enabled: Boolean(me),
    refetchInterval: 15_000,
  });

  const canCreateOrg = hasSystemPermission(me, Permission.ORG_CREATE);
  const canManageOrg = hasSystemPermission(me, Permission.ORG_MANAGE);
  const canManageUsers = hasSystemPermission(me, Permission.USER_MANAGE);
  const activeOrg = organizations.find((o) => o.id === selectedOrgId) ?? null;
  const canManageOrgMembers = hasOrgPermission(me, selectedOrgId, Permission.ORG_MEMBER_MANAGE);

  const orgMembersQuery = useQuery({
    queryKey: ['org-members', selectedOrgId],
    queryFn: () => adminApi.listOrgMembers(selectedOrgId!, { limit: 100 }),
    enabled: Boolean(me && selectedOrgId && canManageOrgMembers),
  });

  const orgRolesQuery = useQuery({
    queryKey: ['roles', RbacScope.ORGANIZATION],
    queryFn: () => adminApi.listRoles(RbacScope.ORGANIZATION),
    enabled: Boolean(me && canManageOrgMembers),
  });

  const usersQuery = useQuery({
    queryKey: ['users-lookup'],
    queryFn: () => adminApi.listUsers({ limit: 100 }),
    enabled: Boolean(me && canManageOrgMembers && canManageUsers),
  });

  const createOrgMutation = useMutation({
    mutationFn: () => adminApi.createOrganization({ code: orgCode.trim(), name: orgName.trim() }),
    onSuccess: async (created) => {
      setActionError(null);
      setOrgCode('');
      setOrgName('');
      await queryClient.invalidateQueries({ queryKey: ['workspace', 'organizations'] });
      await refreshSession();
      setSelectedOrgId(created.id);
    },
    onError: (err) => setActionError(err),
  });

  const updateOrgMutation = useMutation({
    mutationFn: () =>
      adminApi.updateOrganization(editingOrg!.id, {
        name: editOrgName.trim(),
        status: editOrgStatus,
      }),
    onSuccess: async () => {
      setActionError(null);
      setEditingOrg(null);
      await queryClient.invalidateQueries({ queryKey: ['workspace', 'organizations'] });
      await refreshSession();
    },
    onError: (err) => setActionError(err),
  });

  const addMemberMutation = useMutation({
    mutationFn: () =>
      adminApi.addOrgMember(selectedOrgId!, {
        userId: newMemberUserId.trim(),
        roleIds: newMemberRoleIds,
      }),
    onSuccess: async () => {
      setActionError(null);
      setNewMemberUserId('');
      setNewMemberRoleIds([]);
      await queryClient.invalidateQueries({ queryKey: ['org-members', selectedOrgId] });
      await refreshSession();
    },
    onError: (err) => setActionError(err),
  });

  const updateMemberMutation = useMutation({
    mutationFn: () =>
      adminApi.updateOrgMember(selectedOrgId!, editingMember!.id, {
        status: editMemberStatus,
        roleIds: editMemberRoleIds,
      }),
    onSuccess: async () => {
      setActionError(null);
      setEditingMember(null);
      await queryClient.invalidateQueries({ queryKey: ['org-members', selectedOrgId] });
      await refreshSession();
    },
    onError: (err) => setActionError(err),
  });

  const toggleRoleId = (id: string, list: string[], setList: (next: string[]) => void) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const health = healthQuery.data;
  const orgRoles = orgRolesQuery.data ?? [];
  const members = orgMembersQuery.data?.data ?? [];

  return (
    <AppShell
      title="Organization Dashboard"
      subtitle="Platform health, RBAC session identity, organizations, and organization membership"
    >
      <div className="space-y-6">
        <ErrorAlert error={actionError} testId="dashboard-error" />

        <div className="grid gap-6 md:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-semibold text-slate-900">Session &amp; RBAC Identity</h2>
            {me && (
              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate-500">User ID</dt>
                  <dd className="font-mono text-slate-900">{me.user.id}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Status</dt>
                  <dd className="font-medium text-emerald-700">{me.user.status}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">System Roles</dt>
                  <dd className="text-right text-slate-900">
                    {me.systemRoles.length > 0
                      ? me.systemRoles.map((r) => r.name).join(', ')
                      : 'None'}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Organizations</dt>
                  <dd className="text-slate-900">{me.organizations.length}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Projects</dt>
                  <dd className="text-slate-900">{me.projects.length}</dd>
                </div>
              </dl>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                System Infrastructure Health
              </h2>
              <span
                data-testid="health-overall-status"
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
                  health?.status === 'ok'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {healthQuery.isLoading ? 'CHECKING' : (health?.status ?? 'ERROR').toUpperCase()}
              </span>
            </div>

            <div className="mt-4 space-y-2">
              {health &&
                Object.entries(health.services).map(([name, info]) => (
                  <div
                    key={name}
                    data-testid={`health-service-${name}`}
                    className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-sm"
                  >
                    <span className="font-medium capitalize text-slate-700">{name}</span>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs text-slate-500">{info.latencyMs}ms</span>
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-semibold uppercase ${
                          info.status === 'up'
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {info.status}
                      </span>
                    </div>
                  </div>
                ))}
            </div>
          </section>
        </div>

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Organizations</h2>
              <p className="text-xs text-slate-500">
                Select an organization to inspect or manage its members.
              </p>
            </div>
          </div>

          {canCreateOrg && (
            <form
              data-testid="create-org-form"
              onSubmit={(e) => {
                e.preventDefault();
                createOrgMutation.mutate();
              }}
              className="mt-4 flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700">Code</label>
                <input
                  required
                  data-testid="create-org-code"
                  value={orgCode}
                  onChange={(e) => setOrgCode(e.target.value)}
                  placeholder="acme-corp"
                  className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
              </div>
              <div className="min-w-56 flex-1">
                <label className="block text-xs font-medium text-slate-700">Name</label>
                <input
                  required
                  data-testid="create-org-name"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  placeholder="Acme Corporation"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={createOrgMutation.isPending}
                data-testid="create-org-submit"
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {createOrgMutation.isPending ? 'Creating...' : 'Create Organization'}
              </button>
            </form>
          )}

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="organizations-table">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Code</th>
                  <th className="py-2 pr-4">Name</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {organizations.map((org) => {
                  const isEditing = editingOrg?.id === org.id;
                  const isSelected = selectedOrgId === org.id;
                  return (
                    <tr
                      key={org.id}
                      data-testid={`org-row-${org.id}`}
                      className={isSelected ? 'bg-indigo-50/40' : undefined}
                    >
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-700">{org.code}</td>
                      <td className="py-2.5 pr-4 font-medium text-slate-900">
                        {isEditing ? (
                          <input
                            data-testid="edit-org-name"
                            value={editOrgName}
                            onChange={(e) => setEditOrgName(e.target.value)}
                            className="rounded border border-slate-300 px-2 py-1 text-sm"
                          />
                        ) : (
                          org.name
                        )}
                      </td>
                      <td className="py-2.5 pr-4">
                        {isEditing ? (
                          <select
                            data-testid="edit-org-status"
                            value={editOrgStatus}
                            onChange={(e) => setEditOrgStatus(e.target.value as EntityStatus)}
                            className="rounded border border-slate-300 px-2 py-1 text-xs"
                          >
                            <option value={EntityStatus.ACTIVE}>ACTIVE</option>
                            <option value={EntityStatus.ARCHIVED}>ARCHIVED</option>
                          </select>
                        ) : (
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              org.status === EntityStatus.ACTIVE
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {org.status}
                          </span>
                        )}
                      </td>
                      <td className="space-x-2 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedOrgId(org.id)}
                          data-testid={`select-org-${org.id}`}
                          className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {isSelected ? 'Selected' : 'Select'}
                        </button>
                        {canManageOrg &&
                          (isEditing ? (
                            <>
                              <button
                                type="button"
                                data-testid="save-org-button"
                                onClick={() => updateOrgMutation.mutate()}
                                className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingOrg(null)}
                                className="rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-600"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              data-testid={`edit-org-${org.id}`}
                              onClick={() => {
                                setEditingOrg(org);
                                setEditOrgName(org.name);
                                setEditOrgStatus(org.status);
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
                {organizations.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-4 text-center text-sm text-slate-500">
                      No organizations available.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {activeOrg && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-semibold text-slate-900">
              Organization Members — {activeOrg.name}
            </h2>

            {canManageOrgMembers && (
              <form
                data-testid="add-org-member-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  addMemberMutation.mutate();
                }}
                className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
              >
                <div className="flex flex-wrap items-end gap-4">
                  <div className="min-w-60 flex-1">
                    <label className="block text-xs font-medium text-slate-700">User</label>
                    {canManageUsers && usersQuery.data ? (
                      <select
                        required
                        data-testid="org-member-user-select"
                        value={newMemberUserId}
                        onChange={(e) => setNewMemberUserId(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                      >
                        <option value="">Select user...</option>
                        {usersQuery.data.data.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.fullName} ({u.email})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        required
                        data-testid="org-member-user-id"
                        value={newMemberUserId}
                        onChange={(e) => setNewMemberUserId(e.target.value)}
                        placeholder="User ID"
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                      />
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={addMemberMutation.isPending || newMemberRoleIds.length === 0}
                    data-testid="add-org-member-submit"
                    className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                  >
                    {addMemberMutation.isPending ? 'Adding...' : 'Add Member'}
                  </button>
                </div>

                <div className="flex flex-wrap gap-3">
                  {orgRoles.map((role) => (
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
              <table className="w-full text-left text-sm" data-testid="org-members-table">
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
                      <tr key={m.id} data-testid={`org-member-row-${m.id}`}>
                        <td className="py-2.5 pr-4">
                          <p className="font-medium text-slate-900">{m.fullName}</p>
                          <p className="text-xs text-slate-500">{m.email}</p>
                        </td>
                        <td className="py-2.5 pr-4">
                          {isEditing ? (
                            <div className="flex flex-wrap gap-2">
                              {orgRoles.map((role) => (
                                <label
                                  key={role.id}
                                  className="flex items-center gap-1 text-xs text-slate-700"
                                >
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
                                  className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700"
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
                          {canManageOrgMembers &&
                            (isEditing ? (
                              <>
                                <button
                                  type="button"
                                  data-testid="save-org-member-button"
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
                                data-testid={`edit-org-member-${m.id}`}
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
                        No members found in this organization.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </AppShell>
  );
}
