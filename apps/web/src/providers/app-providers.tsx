'use client';

import { type AuthMeResponseDto, type LoginRequestDto } from '@dmgw/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { dmgwApi, getAccessToken, setAccessToken, silentRefresh } from '@/lib/api-client';
import { WorkspaceProvider } from '@/providers/workspace-context';

interface AuthContextValue {
  me: AuthMeResponseDto | null;
  isBootstrapping: boolean;
  login: (dto: LoginRequestDto) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<AuthMeResponseDto | null>(null);
  const [isBootstrapping, setIsBootstrapping] = useState(true);

  const refreshSession = useCallback(async (): Promise<boolean> => {
    try {
      if (!getAccessToken()) {
        const refreshed = await silentRefresh();
        if (!refreshed) {
          setMe(null);
          return false;
        }
      }
      const profile = await dmgwApi.getMe();
      setMe(profile);
      return true;
    } catch {
      setAccessToken(null);
      setMe(null);
      return false;
    }
  }, []);

  useEffect(() => {
    let active = true;
    void refreshSession().finally(() => {
      if (active) setIsBootstrapping(false);
    });
    return () => {
      active = false;
    };
  }, [refreshSession]);

  const login = useCallback(async (dto: LoginRequestDto) => {
    await dmgwApi.login(dto);
    const profile = await dmgwApi.getMe();
    setMe(profile);
  }, []);

  const logout = useCallback(async () => {
    await dmgwApi.logout();
    setMe(null);
  }, []);

  return (
    <AuthContext.Provider value={{ me, isBootstrapping, login, logout, refreshSession }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AppProviders');
  }
  return ctx;
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <WorkspaceProvider>{children}</WorkspaceProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
