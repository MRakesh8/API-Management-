import { useCallback, useEffect, useState } from 'react';
import { Lock, LogOut, Shield, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { cpApi, type UserSessionItem } from '../../lib/api';

export function SettingsPage() {
  const { authenticated, loading: authLoading, user, openAuthModal, logout } = useAuth();
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<UserSessionItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    try {
      const res = await cpApi.getSessions();
      setSessions(res.sessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load active sessions.');
    }
  }, []);

  useEffect(() => {
    if (!authLoading && authenticated) {
      void loadSessions();
    }
  }, [authLoading, authenticated, loadSessions]);

  const handleRevokeSession = async (sessionId: string, isCurrent: boolean) => {
    try {
      await cpApi.revokeSession(sessionId);
      if (isCurrent) {
        await logout();
        navigate('/');
        return;
      }
      await loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke session.');
    }
  };

  const handleSignOut = async () => {
    try {
      await logout();
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign out right now.');
    }
  };

  if (authLoading) {
    return <div className="py-12 text-center text-sm text-slate-600">Checking session...</div>;
  }

  if (!authenticated || !user) {
    return (
      <div className="mx-auto max-w-lg py-12 text-center">
        <div className="rounded-2xl border border-[#DADCE0] bg-white/70 p-8">
          <Lock className="mx-auto mb-3 h-8 w-8 text-[#1A73E8]" />
          <h1 className="text-xl font-bold text-slate-900">Account Settings</h1>
          <p className="mt-2 text-sm text-slate-700">
            Sign in with Google to view your profile and manage active sessions.
          </p>
          <button
            type="button"
            onClick={() =>
              openAuthModal({
                returnTo: '/settings',
                actionLabel: 'manage account settings',
              })
            }
            className="mt-5 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400"
          >
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-slate-900">Account Settings</h1>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] shadow-2xs transition cursor-pointer"
        >
          <LogOut className="h-4 w-4" />
          Sign out
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800">
          {error}
        </div>
      )}

      <div className="flex items-center gap-4 rounded-2xl border border-[#DADCE0] bg-[#F8F9FA] text-slate-700 p-6">
        {user.avatarUrl ? (
          <img src={user.avatarUrl} alt={user.displayName} className="h-14 w-14 rounded-full" />
        ) : (
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#E8F0FE] text-[#1A73E8]">
            <Shield className="h-6 w-6" />
          </div>
        )}
        <div>
          <p className="text-lg font-semibold text-slate-900">{user.displayName}</p>
          <p className="text-sm text-slate-600">{user.email}</p>
          <p className="mt-1 font-mono text-xs text-slate-500">Internal ID: {user.id}</p>
        </div>
      </div>

      <div className="rounded-2xl border border-[#DADCE0] bg-[#F8F9FA] text-slate-700 p-6">
        <h2 className="text-base font-semibold text-slate-900">Active &amp; Recent Sessions</h2>
        <div className="mt-4 space-y-3">
          {sessions.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between rounded-xl border border-[#DADCE0] bg-[#F8F9FA]/60 p-3.5 text-xs"
            >
              <div>
                <span className="font-mono text-slate-800 font-medium">{s.id.slice(0, 8)}...</span>
                {s.isCurrent && (
                  <span className="ml-2 rounded-full bg-[#E8F0FE] border border-[#D2E3FC] px-2 py-0.5 text-[11px] font-semibold text-[#1967D2]">
                    Current
                  </span>
                )}
                {s.revokedAt && (
                  <span className="ml-2 rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                    Revoked
                  </span>
                )}
                <p className="mt-1 text-slate-600">
                  Created: {new Date(s.createdAt).toLocaleString()}
                </p>
              </div>
              {!s.revokedAt && (
                <button
                  type="button"
                  onClick={() => void handleRevokeSession(s.id, s.isCurrent)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-rose-700 hover:bg-rose-50 transition cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
