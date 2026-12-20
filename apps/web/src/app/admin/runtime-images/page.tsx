'use client';

import { Permission, type RuntimeImageDto, RuntimeImageStatus } from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { adminApi } from '@/lib/api-client';
import { hasSystemPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';

export default function AdminRuntimeImagesPage() {
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const canManage = hasSystemPermission(me, Permission.RUNTIME_IMAGE_MANAGE);

  const [imageTag, setImageTag] = useState('');
  const [pythonVersion, setPythonVersion] = useState('3.11');
  const [packagesJson, setPackagesJson] = useState('{"pandas": "2.2.0", "numpy": "1.26.4"}');
  const [isDefault, setIsDefault] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const imagesQuery = useQuery({
    queryKey: ['runtime-images'],
    queryFn: () => adminApi.listRuntimeImages(),
    enabled: Boolean(me),
  });

  const createMutation = useMutation({
    mutationFn: () => {
      const parsedPackages = JSON.parse(packagesJson) as Record<string, string>;
      return adminApi.createRuntimeImage({
        imageTag: imageTag.trim(),
        pythonVersion: pythonVersion.trim(),
        allowedPackages: parsedPackages,
        isDefault,
      });
    },
    onSuccess: async () => {
      setError(null);
      setImageTag('');
      setIsDefault(false);
      await queryClient.invalidateQueries({ queryKey: ['runtime-images'] });
    },
    onError: (err) => setError(err),
  });

  const updateMutation = useMutation({
    mutationFn: (vars: { id: string; status?: RuntimeImageStatus; isDefault?: boolean }) =>
      adminApi.updateRuntimeImage(vars.id, {
        status: vars.status,
        isDefault: vars.isDefault,
      }),
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['runtime-images'] });
    },
    onError: (err) => setError(err),
  });

  const images: RuntimeImageDto[] = imagesQuery.data ?? [];

  return (
    <AppShell
      title="Curated Runtime Images"
      subtitle="Manage sandbox Python runtime images and allowed package manifests"
    >
      <div className="space-y-6">
        <ErrorAlert error={error ?? imagesQuery.error} testId="runtime-images-error" />

        {canManage && (
          <form
            data-testid="create-runtime-image-form"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
          >
            <h2 className="text-sm font-semibold text-slate-900">Register New Runtime Image</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Image Tag</label>
                <input
                  required
                  data-testid="runtime-image-tag"
                  value={imageTag}
                  onChange={(e) => setImageTag(e.target.value)}
                  placeholder="dmgw/python-sandbox:3.11-v2"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Python Version</label>
                <input
                  required
                  data-testid="runtime-python-version"
                  value={pythonVersion}
                  onChange={(e) => setPythonVersion(e.target.value)}
                  placeholder="3.11"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div className="flex items-end pb-1.5">
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    data-testid="runtime-is-default"
                    checked={isDefault}
                    onChange={(e) => setIsDefault(e.target.checked)}
                  />
                  <span>Set as Default</span>
                </label>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Allowed Packages (JSON object)
              </label>
              <textarea
                required
                rows={2}
                data-testid="runtime-allowed-packages"
                value={packagesJson}
                onChange={(e) => setPackagesJson(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={createMutation.isPending}
                data-testid="create-runtime-image-submit"
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {createMutation.isPending ? 'Registering...' : 'Register Image'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
          <table className="w-full text-left text-sm" data-testid="runtime-images-table">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Image Tag</th>
                <th className="px-4 py-3">Python</th>
                <th className="px-4 py-3">Allowed Packages</th>
                <th className="px-4 py-3">Default</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {images.map((img) => (
                <tr key={img.id} data-testid={`runtime-image-row-${img.id}`}>
                  <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900">
                    {img.imageTag}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-700">{img.pythonVersion}</td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-600">
                    {Object.entries(img.allowedPackages)
                      .map(([k, v]) => `${k}==${v}`)
                      .join(', ') || '—'}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {img.isDefault ? (
                      <span className="rounded-full bg-indigo-100 px-2 py-0.5 font-semibold text-indigo-700">
                        Default
                      </span>
                    ) : (
                      <span className="text-slate-400">No</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <select
                      disabled={!canManage || updateMutation.isPending}
                      data-testid={`runtime-status-${img.id}`}
                      value={img.status}
                      onChange={(e) =>
                        updateMutation.mutate({
                          id: img.id,
                          status: e.target.value as RuntimeImageStatus,
                        })
                      }
                      className="rounded border border-slate-300 px-2 py-1 text-xs disabled:bg-slate-100"
                    >
                      <option value={RuntimeImageStatus.ACTIVE}>ACTIVE</option>
                      <option value={RuntimeImageStatus.DEPRECATED}>DEPRECATED</option>
                      <option value={RuntimeImageStatus.DISABLED}>DISABLED</option>
                    </select>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {canManage && !img.isDefault && img.status === RuntimeImageStatus.ACTIVE && (
                      <button
                        type="button"
                        data-testid={`runtime-set-default-${img.id}`}
                        onClick={() => updateMutation.mutate({ id: img.id, isDefault: true })}
                        className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Set Default
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {images.length === 0 && !imagesQuery.isLoading && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    No runtime images registered.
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
