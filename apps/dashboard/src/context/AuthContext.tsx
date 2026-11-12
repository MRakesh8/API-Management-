import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { cpApi, setApiCsrfToken, type AuthUser } from '../lib/api';
import { sanitizeReturnTo } from '../lib/navigation';

export interface AuthPromptIntent {
  returnTo: string;
  actionLabel: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  authenticated: boolean;
  loading: boolean;
  authPrompt: AuthPromptIntent | null;
  openAuthModal: (intent?: Partial<AuthPromptIntent>) => void;
  closeAuthModal: () => void;
  requireAuthOrNavigate: (
    intent: AuthPromptIntent,
    onAuthenticated: () => void,
  ) => void;
  refreshAuth: () => Promise<void>;
  devLogin: (input?: { email?: string; displayName?: string }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authPrompt, setAuthPrompt] = useState<AuthPromptIntent | null>(null);

  const refreshAuth = useCallback(async () => {
    try {
      const me = await cpApi.getMe();
      setAuthenticated(me.authenticated);
      setUser(me.user);
      setApiCsrfToken(me.csrfToken);
    } catch {
      setAuthenticated(false);
      setUser(null);
      setApiCsrfToken(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const openAuthModal = useCallback((intent?: Partial<AuthPromptIntent>) => {
    const returnTo = sanitizeReturnTo(intent?.returnTo, '/projects');
    const actionLabel = intent?.actionLabel ?? 'manage your NOVA projects and API keys';
    setAuthPrompt({ returnTo, actionLabel });
  }, []);

  const closeAuthModal = useCallback(() => {
    setAuthPrompt(null);
  }, []);

  const requireAuthOrNavigate = useCallback(
    (intent: AuthPromptIntent, onAuthenticated: () => void) => {
      if (authenticated) {
        onAuthenticated();
        return;
      }
      openAuthModal(intent);
    },
    [authenticated, openAuthModal],
  );

  const devLogin = useCallback(async (input?: { email?: string; displayName?: string }) => {
    const res = await cpApi.devLogin(input);
    setUser(res.user);
    setAuthenticated(true);
    setApiCsrfToken(res.csrfToken);
    setAuthPrompt(null);
  }, []);

  const logout = useCallback(async () => {
    await cpApi.logout();
    setAuthenticated(false);
    setUser(null);
    setApiCsrfToken(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authenticated,
        loading,
        authPrompt,
        openAuthModal,
        closeAuthModal,
        requireAuthOrNavigate,
        refreshAuth,
        devLogin,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}

export function buildGoogleLoginStartUrl(returnTo: string): string {
  const safe = sanitizeReturnTo(returnTo, '/projects');
  return `/api/cp/auth/google/start?returnTo=${encodeURIComponent(safe)}`;
}

export function buildDevLoginUrl(returnTo: string): string {
  const safe = sanitizeReturnTo(returnTo, '/projects');
  return `/api/cp/auth/dev-login?redirect=true&returnTo=${encodeURIComponent(safe)}`;
}
