'use client';

import { Permission } from '@dmgw/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import React, { useEffect } from 'react';
import { ApiClientError } from '@/lib/api-client';
import { hasOrgPermission, hasProjectPermission, hasSystemPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

export function ErrorAlert({
  error,
  testId = 'error-alert',
}: {
  error: unknown;
  testId?: string;
}) {
  if (!error) return null;
  const code = error instanceof ApiClientError ? error.code : null;
  const message =
    error instanceof Error ? error.message : typeof error === 'string' ? error : 'Request failed';

  return (
    <div
      role="alert"
      data-testid={testId}
      className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
    >
      <p className="font-medium">{message}</p>
      {code && <p className="mt-0.5 font-mono text-xs text-red-600">{code}</p>}
    </div>
  );
}

interface NavLinkItem {
  href: string;
  label: string;
  testId: string;
  exact?: boolean;
}

export function AppShell({
  title,
  subtitle,
  children,
}: {
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { me, isBootstrapping, logout } = useAuth();
  const {
    selectedOrgId,
    setSelectedOrgId,
    selectedProjectId,
    setSelectedProjectId,
    organizations,
    projects,
  } = useWorkspace();

  useEffect(() => {
    if (!isBootstrapping && !me) {
      router.replace('/login');
    }
  }, [isBootstrapping, me, router]);

  if (isBootstrapping || !me) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50">
        <p className="text-sm text-slate-500">Verifying workspace session...</p>
      </main>
    );
  }

  async function handleLogout() {
    await logout();
    router.replace('/login');
  }

  const canReadSysConfig =
    hasSystemPermission(me, Permission.SYSTEM_CONFIG_READ) ||
    hasSystemPermission(me, Permission.SYSTEM_CONFIG_UPDATE);
  const canManageUsers = hasSystemPermission(me, Permission.USER_MANAGE);
  const canManageRuntime = hasSystemPermission(me, Permission.RUNTIME_IMAGE_MANAGE);
  const canReadSystemAudit = hasSystemPermission(me, Permission.AUDIT_READ_SYSTEM);
  const showAdminSection =
    canReadSysConfig || canManageUsers || canManageRuntime || canReadSystemAudit;

  const activeProject = projects.find((p) => p.id === selectedProjectId);
  const activeProjectOrgId = activeProject?.organizationId ?? selectedOrgId;
  const canReadPipelines =
    Boolean(selectedProjectId) &&
    hasProjectPermission(me, selectedProjectId, Permission.PIPELINE_READ, activeProjectOrgId);
  const canReadVersions =
    Boolean(selectedProjectId) &&
    hasProjectPermission(me, selectedProjectId, Permission.VERSION_READ, activeProjectOrgId);
  const canReadProjectAudit =
    Boolean(selectedProjectId) &&
    (canReadSystemAudit ||
      hasOrgPermission(me, activeProjectOrgId, Permission.AUDIT_READ_ORG) ||
      hasProjectPermission(me, selectedProjectId, Permission.AUDIT_READ, activeProjectOrgId));

  const workspaceLinks: NavLinkItem[] = [
    { href: '/', label: 'Dashboard', testId: 'nav-dashboard', exact: true },
    { href: '/projects', label: 'Projects', testId: 'nav-projects', exact: true },
  ];

  const activeProjectLinks: NavLinkItem[] = selectedProjectId
    ? [
        {
          href: `/projects/${selectedProjectId}`,
          label: 'Project Detail',
          testId: 'nav-project-detail',
          exact: true,
        },
        {
          href: `/projects/${selectedProjectId}/datasets`,
          label: 'Datasets',
          testId: 'nav-project-datasets',
        },
        {
          href: `/projects/${selectedProjectId}/data-sources`,
          label: 'Data Sources',
          testId: 'nav-project-data-sources',
        },
        ...(canReadPipelines
          ? [
              {
                href: `/projects/${selectedProjectId}/pipelines`,
                label: 'Pipelines',
                testId: 'nav-project-pipelines',
              },
            ]
          : []),
        ...(canReadVersions
          ? [
              {
                href: `/projects/${selectedProjectId}/executions`,
                label: 'Executions',
                testId: 'nav-project-executions',
              },
            ]
          : []),
        ...(canReadProjectAudit
          ? [
              {
                href: `/projects/${selectedProjectId}/audit`,
                label: 'Audit History',
                testId: 'nav-project-audit',
              },
            ]
          : []),
      ]
    : [];

  const adminLinks: NavLinkItem[] = [
    ...(canReadSysConfig
      ? [{ href: '/admin/config', label: 'System Config', testId: 'nav-admin-config' }]
      : []),
    ...(canManageUsers
      ? [{ href: '/admin/users', label: 'Users & Roles', testId: 'nav-admin-users' }]
      : []),
    ...(canManageRuntime
      ? [{ href: '/admin/runtime-images', label: 'Runtime Images', testId: 'nav-admin-runtime' }]
      : []),
    ...(canReadSystemAudit
      ? [{ href: '/admin/audit', label: 'Audit History', testId: 'nav-admin-audit' }]
      : []),
  ];

  const isLinkActive = (item: NavLinkItem) =>
    item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);

  const renderNavGroup = (heading: string, items: NavLinkItem[]) => {
    if (items.length === 0) return null;
    return (
      <div className="space-y-1">
        <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {heading}
        </p>
        {items.map((item) => {
          const active = isLinkActive(item);
          return (
            <Link
              key={item.href}
              href={item.href}
              data-testid={item.testId}
              className={`block rounded-lg px-3 py-2 text-sm font-medium transition ${
                active
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white md:flex md:flex-col">
        <div className="flex h-16 items-center gap-2 border-b border-slate-200 px-5">
          <span className="text-lg font-bold tracking-tight text-slate-900">DMGW</span>
          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
            Workspace
          </span>
        </div>

        <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
          {renderNavGroup('Workspace', workspaceLinks)}
          {renderNavGroup('Active Project', activeProjectLinks)}
          {showAdminSection && renderNavGroup('Administration', adminLinks)}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-6">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
              <span>Org</span>
              <select
                aria-label="Organization"
                data-testid="workspace-org-select"
                value={selectedOrgId ?? ''}
                onChange={(e) => setSelectedOrgId(e.target.value || null)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">Select org...</option>
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name} ({org.code})
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
              <span>Project</span>
              <select
                aria-label="Project"
                data-testid="workspace-project-select"
                value={selectedProjectId ?? ''}
                disabled={!selectedOrgId}
                onChange={(e) => {
                  const nextId = e.target.value || null;
                  setSelectedProjectId(nextId);
                  if (nextId && pathname.startsWith('/projects/')) {
                    router.push(`/projects/${nextId}`);
                  }
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
              >
                <option value="">All projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.code})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right">
              <p className="text-sm font-semibold text-slate-900" data-testid="user-fullname">
                {me.user.fullName}
              </p>
              <p className="text-xs text-slate-500" data-testid="user-email">
                {me.user.email}
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              data-testid="logout-button"
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Logout
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-6">
          {(title || subtitle) && (
            <div className="mb-6">
              {title && <h1 className="text-xl font-bold text-slate-900">{title}</h1>}
              {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
