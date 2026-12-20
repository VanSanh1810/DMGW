'use client';

import { Permission, type SystemConfigDto } from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { adminApi } from '@/lib/api-client';
import { hasSystemPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';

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
  try {
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      return JSON.parse(trimmed);
    }
  } catch {
    // keep raw string
  }
  return trimmed;
}

export default function AdminSystemConfigPage() {
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const canUpdate = hasSystemPermission(me, Permission.SYSTEM_CONFIG_UPDATE);

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editCeiling, setEditCeiling] = useState('');
  const [editOverridable, setEditOverridable] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const configQuery = useQuery({
    queryKey: ['system-config'],
    queryFn: () => adminApi.getSystemConfig(),
    enabled: Boolean(me),
  });

  const saveMutation = useMutation({
    mutationFn: (item: SystemConfigDto) =>
      adminApi.patchSystemConfig({
        configs: [
          {
            configKey: item.configKey,
            configValue: parseTypedVal(editValue, item.configValue),
            maxCeilingValue:
              editCeiling.trim() === ''
                ? null
                : parseTypedVal(editCeiling, item.maxCeilingValue ?? item.configValue),
            isOverridableByProject: editOverridable,
          },
        ],
      }),
    onSuccess: async () => {
      setError(null);
      setEditingKey(null);
      await queryClient.invalidateQueries({ queryKey: ['system-config'] });
    },
    onError: (err) => setError(err),
  });

  const configs = configQuery.data ?? [];

  return (
    <AppShell
      title="System Configuration"
      subtitle="Platform-wide defaults, hard ceilings, and project overridability flags"
    >
      <div className="space-y-4">
        <ErrorAlert error={error ?? configQuery.error} testId="system-config-error" />

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
          <table className="w-full text-left text-sm" data-testid="system-config-table">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Config Key</th>
                <th className="px-4 py-3">Value</th>
                <th className="px-4 py-3">Max Ceiling</th>
                <th className="px-4 py-3">Overridable</th>
                <th className="px-4 py-3">Description</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {configs.map((cfg) => {
                const isEditing = editingKey === cfg.configKey;
                return (
                  <tr key={cfg.id} data-testid={`system-config-row-${cfg.configKey}`}>
                    <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900">
                      {cfg.configKey}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-800">
                      {isEditing ? (
                        <input
                          data-testid={`system-config-value-input-${cfg.configKey}`}
                          value={editValue}
                          onChange={(e) => setEditValue(e.target.value)}
                          className="w-36 rounded border border-slate-300 px-2 py-1 text-xs"
                        />
                      ) : (
                        formatVal(cfg.configValue)
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {isEditing ? (
                        <input
                          data-testid={`system-config-ceiling-input-${cfg.configKey}`}
                          value={editCeiling}
                          onChange={(e) => setEditCeiling(e.target.value)}
                          placeholder="null"
                          className="w-28 rounded border border-slate-300 px-2 py-1 text-xs"
                        />
                      ) : cfg.maxCeilingValue !== null ? (
                        formatVal(cfg.maxCeilingValue)
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {isEditing ? (
                        <input
                          type="checkbox"
                          data-testid={`system-config-overridable-input-${cfg.configKey}`}
                          checked={editOverridable}
                          onChange={(e) => setEditOverridable(e.target.checked)}
                        />
                      ) : (
                        <span
                          className={`rounded-full px-2 py-0.5 font-semibold ${
                            cfg.isOverridableByProject
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {cfg.isOverridableByProject ? 'Yes' : 'No'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">{cfg.description ?? '—'}</td>
                    <td className="space-x-2 px-4 py-3 text-right">
                      {canUpdate &&
                        (isEditing ? (
                          <>
                            <button
                              type="button"
                              disabled={saveMutation.isPending}
                              data-testid={`system-config-save-${cfg.configKey}`}
                              onClick={() => saveMutation.mutate(cfg)}
                              className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingKey(null)}
                              className="rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-600"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            data-testid={`system-config-edit-${cfg.configKey}`}
                            onClick={() => {
                              setEditingKey(cfg.configKey);
                              setEditValue(formatVal(cfg.configValue));
                              setEditCeiling(formatVal(cfg.maxCeilingValue));
                              setEditOverridable(cfg.isOverridableByProject);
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
              {configs.length === 0 && !configQuery.isLoading && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    No system configurations found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
