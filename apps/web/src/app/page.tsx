'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import React, { useEffect } from 'react';
import { dmgwApi } from '@/lib/api-client';
import { useAuth } from '@/providers/app-providers';

export default function WorkspaceShellPage() {
  const router = useRouter();
  const { me, isBootstrapping, logout } = useAuth();

  useEffect(() => {
    if (!isBootstrapping && !me) {
      router.replace('/login');
    }
  }, [isBootstrapping, me, router]);

  const healthQuery = useQuery({
    queryKey: ['system-health'],
    queryFn: () => dmgwApi.getHealth(),
    enabled: Boolean(me),
    refetchInterval: 15_000,
  });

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

  const health = healthQuery.data;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div>
            <span className="text-lg font-bold tracking-tight text-slate-900">DMGW</span>
            <span className="ml-2 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
              Phase 0 Backbone
            </span>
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
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-6 px-6 py-8 md:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">Session &amp; RBAC Identity</h2>
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-500">User ID</dt>
              <dd className="font-mono text-slate-900">{me.user.id}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Status</dt>
              <dd className="font-medium text-emerald-700">{me.user.status}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">System Roles</dt>
              <dd className="text-slate-900">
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
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">System Infrastructure Health</h2>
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
      </main>
    </div>
  );
}
