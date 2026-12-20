'use client';

import { Permission, RbacScope, UserStatus, type UserSummaryDto } from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { adminApi } from '@/lib/api-client';
import { hasSystemPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';

export default function AdminUsersPage() {
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const canManageUsers = hasSystemPermission(me, Permission.USER_MANAGE);

  const [activeTab, setActiveTab] = useState<'users' | 'catalog'>('users');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<UserStatus | ''>('');

  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [newRoleIds, setNewRoleIds] = useState<string[]>([]);

  const [editingUser, setEditingUser] = useState<UserSummaryDto | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editStatus, setEditStatus] = useState<UserStatus>(UserStatus.ACTIVE);
  const [editRoleIds, setEditRoleIds] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);

  const usersQuery = useQuery({
    queryKey: ['admin-users', search, statusFilter],
    queryFn: () =>
      adminApi.listUsers({
        limit: 100,
        search: search.trim() || undefined,
        status: statusFilter || undefined,
      }),
    enabled: Boolean(me && canManageUsers),
  });

  const rolesQuery = useQuery({
    queryKey: ['admin-roles'],
    queryFn: () => adminApi.listRoles(),
    enabled: Boolean(me),
  });

  const permissionsQuery = useQuery({
    queryKey: ['admin-permissions'],
    queryFn: () => adminApi.listPermissions(),
    enabled: Boolean(me && activeTab === 'catalog'),
  });

  const createUserMutation = useMutation({
    mutationFn: () =>
      adminApi.createUser({
        email: email.trim(),
        fullName: fullName.trim(),
        password,
        systemRoleIds: newRoleIds.length > 0 ? newRoleIds : undefined,
      }),
    onSuccess: async () => {
      setError(null);
      setEmail('');
      setFullName('');
      setPassword('');
      setNewRoleIds([]);
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => setError(err),
  });

  const updateUserMutation = useMutation({
    mutationFn: () =>
      adminApi.updateUser(editingUser!.id, {
        fullName: editFullName.trim(),
        status: editStatus,
        systemRoleIds: editRoleIds,
      }),
    onSuccess: async () => {
      setError(null);
      setEditingUser(null);
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => setError(err),
  });

  const toggleId = (id: string, list: string[], setList: (next: string[]) => void) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const allRoles = rolesQuery.data ?? [];
  const systemRoles = allRoles.filter((r) => r.scope === RbacScope.SYSTEM);
  const users = usersQuery.data?.data ?? [];
  const permissions = permissionsQuery.data ?? [];

  return (
    <AppShell title="Users &amp; RBAC" subtitle="Manage platform user accounts and inspect role/permission catalog">
      <div className="space-y-6">
        <div className="flex gap-2 border-b border-slate-200">
          <button
            type="button"
            data-testid="tab-users"
            onClick={() => setActiveTab('users')}
            className={`border-b-2 px-4 py-2 text-sm font-medium ${
              activeTab === 'users'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            Users
          </button>
          <button
            type="button"
            data-testid="tab-roles-catalog"
            onClick={() => setActiveTab('catalog')}
            className={`border-b-2 px-4 py-2 text-sm font-medium ${
              activeTab === 'catalog'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            Roles &amp; Permissions Catalog
          </button>
        </div>

        <ErrorAlert error={error ?? usersQuery.error} testId="admin-users-error" />

        {activeTab === 'users' ? (
          <div className="space-y-6">
            {canManageUsers && (
              <form
                data-testid="create-user-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  createUserMutation.mutate();
                }}
                className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <h2 className="text-sm font-semibold text-slate-900">Create User</h2>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Email</label>
                    <input
                      required
                      type="email"
                      data-testid="create-user-email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="user@dmgw.local"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Full Name</label>
                    <input
                      required
                      data-testid="create-user-fullname"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Jane Doe"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Password</label>
                    <input
                      required
                      minLength={8}
                      type="password"
                      data-testid="create-user-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Min 8 characters"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap gap-3">
                    <span className="text-xs font-medium text-slate-500">System Roles:</span>
                    {systemRoles.map((role) => (
                      <label key={role.id} className="flex items-center gap-1.5 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={newRoleIds.includes(role.id)}
                          onChange={() => toggleId(role.id, newRoleIds, setNewRoleIds)}
                        />
                        <span>{role.name}</span>
                      </label>
                    ))}
                  </div>
                  <button
                    type="submit"
                    disabled={createUserMutation.isPending}
                    data-testid="create-user-submit"
                    className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                  >
                    {createUserMutation.isPending ? 'Creating...' : 'Create User'}
                  </button>
                </div>
              </form>
            )}

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <input
                  data-testid="users-search-input"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search email or name..."
                  className="w-64 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
                <select
                  data-testid="users-status-filter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as UserStatus | '')}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                >
                  <option value="">All Statuses</option>
                  <option value={UserStatus.ACTIVE}>ACTIVE</option>
                  <option value={UserStatus.SUSPENDED}>SUSPENDED</option>
                  <option value={UserStatus.INACTIVE}>INACTIVE</option>
                </select>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm" data-testid="users-table">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-4">User</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 pr-4">System Roles</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {users.map((u) => {
                      const isEditing = editingUser?.id === u.id;
                      return (
                        <tr key={u.id} data-testid={`user-row-${u.id}`}>
                          <td className="py-2.5 pr-4">
                            {isEditing ? (
                              <input
                                data-testid="edit-user-fullname"
                                value={editFullName}
                                onChange={(e) => setEditFullName(e.target.value)}
                                className="rounded border border-slate-300 px-2 py-1 text-sm"
                              />
                            ) : (
                              <p className="font-medium text-slate-900">{u.fullName}</p>
                            )}
                            <p className="text-xs text-slate-500">{u.email}</p>
                          </td>
                          <td className="py-2.5 pr-4">
                            {isEditing ? (
                              <select
                                data-testid="edit-user-status"
                                value={editStatus}
                                onChange={(e) => setEditStatus(e.target.value as UserStatus)}
                                className="rounded border border-slate-300 px-2 py-1 text-xs"
                              >
                                <option value={UserStatus.ACTIVE}>ACTIVE</option>
                                <option value={UserStatus.SUSPENDED}>SUSPENDED</option>
                                <option value={UserStatus.INACTIVE}>INACTIVE</option>
                              </select>
                            ) : (
                              <span
                                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                                  u.status === UserStatus.ACTIVE
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {u.status}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 pr-4">
                            {isEditing ? (
                              <div className="flex flex-wrap gap-2">
                                {systemRoles.map((role) => (
                                  <label key={role.id} className="flex items-center gap-1 text-xs">
                                    <input
                                      type="checkbox"
                                      checked={editRoleIds.includes(role.id)}
                                      onChange={() => toggleId(role.id, editRoleIds, setEditRoleIds)}
                                    />
                                    <span>{role.name}</span>
                                  </label>
                                ))}
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {(u.systemRoles ?? []).map((r) => (
                                  <span
                                    key={r.id}
                                    className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700"
                                  >
                                    {r.name}
                                  </span>
                                ))}
                                {(!u.systemRoles || u.systemRoles.length === 0) && (
                                  <span className="text-xs text-slate-400">None</span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="space-x-2 py-2.5 text-right">
                            {canManageUsers &&
                              (isEditing ? (
                                <>
                                  <button
                                    type="button"
                                    data-testid="save-user-button"
                                    onClick={() => updateUserMutation.mutate()}
                                    className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingUser(null)}
                                    className="rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-600"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  data-testid={`edit-user-${u.id}`}
                                  onClick={() => {
                                    setEditingUser(u);
                                    setEditFullName(u.fullName);
                                    setEditStatus(u.status);
                                    setEditRoleIds((u.systemRoles ?? []).map((r) => r.id));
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
                    {users.length === 0 && (
                      <tr>
                        <td colSpan={4} className="py-4 text-center text-sm text-slate-500">
                          No users found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h2 className="mb-3 text-sm font-semibold text-slate-900">Roles ({allRoles.length})</h2>
              <div className="space-y-3" data-testid="roles-catalog-list">
                {allRoles.map((role) => (
                  <div key={role.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-900">{role.name}</span>
                      <span className="rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                        {role.scope}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-xs text-slate-500">{role.code}</p>
                    <p className="mt-1 text-xs text-slate-600">{role.description ?? '—'}</p>
                    <p className="mt-2 text-[11px] text-slate-500">
                      {role.permissions.length} permissions
                    </p>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h2 className="mb-3 text-sm font-semibold text-slate-900">
                Permissions ({permissions.length})
              </h2>
              <div className="max-h-[32rem] overflow-y-auto divide-y divide-slate-100" data-testid="permissions-catalog-list">
                {permissions.map((perm) => (
                  <div key={perm.id} className="py-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-slate-800">{perm.code}</span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                        {perm.scope}
                      </span>
                    </div>
                    <p className="mt-0.5 text-slate-500">{perm.description ?? '—'}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </AppShell>
  );
}
