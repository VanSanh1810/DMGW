'use client';

import { type OrganizationDto, type ProjectDto } from '@dmgw/shared';
import { useQuery } from '@tanstack/react-query';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { adminApi } from '@/lib/api-client';
import { useAuth } from '@/providers/app-providers';

const ORG_STORAGE_KEY = 'dmgw.selectedOrgId';
const PROJECT_STORAGE_KEY = 'dmgw.selectedProjectId';

interface WorkspaceContextValue {
  selectedOrgId: string | null;
  setSelectedOrgId: (orgId: string | null) => void;
  selectedProjectId: string | null;
  setSelectedProjectId: (projectId: string | null) => void;
  organizations: OrganizationDto[];
  projects: ProjectDto[];
  isLoadingWorkspaces: boolean;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { me } = useAuth();
  const [selectedOrgId, setSelectedOrgIdState] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectIdState] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setSelectedOrgIdState(window.localStorage.getItem(ORG_STORAGE_KEY));
    setSelectedProjectIdState(window.localStorage.getItem(PROJECT_STORAGE_KEY));
  }, []);

  const setSelectedOrgId = useCallback((orgId: string | null) => {
    setSelectedOrgIdState(orgId);
    setSelectedProjectIdState(null);
    if (typeof window !== 'undefined') {
      if (orgId) window.localStorage.setItem(ORG_STORAGE_KEY, orgId);
      else window.localStorage.removeItem(ORG_STORAGE_KEY);
      window.localStorage.removeItem(PROJECT_STORAGE_KEY);
    }
  }, []);

  const setSelectedProjectId = useCallback((projectId: string | null) => {
    setSelectedProjectIdState(projectId);
    if (typeof window !== 'undefined') {
      if (projectId) window.localStorage.setItem(PROJECT_STORAGE_KEY, projectId);
      else window.localStorage.removeItem(PROJECT_STORAGE_KEY);
    }
  }, []);

  const orgsQuery = useQuery({
    queryKey: ['workspace', 'organizations', me?.user.id],
    queryFn: () => adminApi.listOrganizations({ limit: 100 }),
    enabled: Boolean(me),
  });

  const organizations = orgsQuery.data?.data ?? [];

  useEffect(() => {
    if (!me) {
      setSelectedOrgIdState(null);
      setSelectedProjectIdState(null);
      return;
    }
    if (organizations.length === 0) return;
    const exists = selectedOrgId && organizations.some((o) => o.id === selectedOrgId);
    if (!exists) {
      const firstOrgId = organizations[0]!.id;
      setSelectedOrgIdState(firstOrgId);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(ORG_STORAGE_KEY, firstOrgId);
      }
    }
  }, [me, organizations, selectedOrgId]);

  const projectsQuery = useQuery({
    queryKey: ['workspace', 'projects', selectedOrgId, me?.user.id],
    queryFn: () =>
      adminApi.listProjects({
        organizationId: selectedOrgId ?? undefined,
        limit: 100,
      }),
    enabled: Boolean(me && selectedOrgId),
  });

  const projects = projectsQuery.data?.data ?? [];

  useEffect(() => {
    if (!me || !selectedProjectId || projectsQuery.isLoading) return;
    if (projects.length > 0 && !projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(null);
    }
  }, [me, projects, projectsQuery.isLoading, selectedProjectId, setSelectedProjectId]);

  return (
    <WorkspaceContext.Provider
      value={{
        selectedOrgId,
        setSelectedOrgId,
        selectedProjectId,
        setSelectedProjectId,
        organizations,
        projects,
        isLoadingWorkspaces: orgsQuery.isLoading || projectsQuery.isLoading,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside WorkspaceProvider');
  }
  return ctx;
}
