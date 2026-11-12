import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { cpApi, type ProjectApiKeyItem, type ProjectItem } from '../../lib/api';

export function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { authenticated, loading: authLoading, openAuthModal } = useAuth();
  const [project, setProject] = useState<ProjectItem | null>(null);
  const [keys, setKeys] = useState<ProjectApiKeyItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyEnv, setNewKeyEnv] = useState<'live' | 'test'>('live');
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadData = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const [projRes, keysRes] = await Promise.all([
        cpApi.getProject(projectId),
        cpApi.listProjectKeys(projectId),
      ]);
      setProject(projRes.project);
      setKeys(keysRes.keys);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project details.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (!authLoading && authenticated && projectId) {
      void loadData();
    }
  }, [authLoading, authenticated, projectId, loadData]);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError(null);
    try {
      const res = await cpApi.createProjectKey(projectId, {
        name: newKeyName,
        environment: newKeyEnv,
      });
      setKeys((prev) => [res.key, ...prev]);
      setNewKeyName('');
      setRevealedSecret(res.plaintextKey);
      setCopied(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue NOVA key.');
    }
  };

  const handleRotateKey = async (keyId: string) => {
    if (!projectId) return;
    setError(null);
    try {
      const res = await cpApi.rotateProjectKey(projectId, keyId);
      setRevealedSecret(res.plaintextKey);
      setCopied(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rotate key.');
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    if (!projectId) return;
    setError(null);
    try {
      await cpApi.revokeProjectKey(projectId, keyId);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke key.');
    }
  };

  const handleCopySecret = async () => {
    if (!revealedSecret) return;
    try {
      await navigator.clipboard.writeText(revealedSecret);
      setCopied(true);
    } catch {
      setError('Unable to access clipboard. Please copy the key manually before dismissing.');
    }
  };

  if (authLoading) {
    return <div className="py-12 text-center text-sm text-slate-400">Checking session...</div>;
  }

  if (!authenticated) {
    return (
      <div className="mx-auto max-w-lg py-12 text-center">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8">
          <Lock className="mx-auto mb-3 h-8 w-8 text-cyan-400" />
          <h1 className="text-xl font-bold text-white">Authentication Required</h1>
          <p className="mt-2 text-sm text-slate-300">
            Sign in with Google to access your private Project configuration and API keys.
          </p>
          <button
            type="button"
            onClick={() =>
              openAuthModal({
                returnTo: `/projects/${projectId ?? ''}`,
                actionLabel: 'view your Project API keys',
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

  if (loading && !project) {
    return <div className="py-12 text-center text-sm text-slate-400">Loading project...</div>;
  }

  if (!project) {
    return (
      <div className="space-y-4">
        <Link to="/projects" className="inline-flex items-center gap-1.5 text-sm text-cyan-400">
          <ArrowLeft className="h-4 w-4" />
          Back to Projects
        </Link>
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          {error ?? 'Project not found.'}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <Link
            to="/projects"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-400 hover:text-cyan-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Projects
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-white">{project.name}</h1>
          <p className="mt-1 text-sm text-slate-400">
            {project.description || 'Manage NOVA Project API Keys for Gateway authentication.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-300">
            RPM Limit: <strong className="text-white">{project.rpmLimit}</strong>
          </span>
          <span
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
              project.status === 'active'
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            {project.status}
          </span>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-200">
          {error}
        </div>
      )}

      {revealedSecret && (
        <div
          data-testid="one-time-key-reveal"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-5"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            <div className="w-full space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-amber-200">
                  Copy your NOVA Project API Key now
                </h2>
                <p className="text-xs text-amber-200/80">
                  For security, NOVA stores only an HMAC hash and will never display this key again.
                </p>
              </div>
              <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-slate-950 p-3">
                <code className="flex-1 break-all font-mono text-xs text-cyan-300">
                  {revealedSecret}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopySecret()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <form
          onSubmit={(e) => void handleCreateKey(e)}
          className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-6"
        >
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <KeyRound className="h-4 w-4 text-cyan-400" />
            Issue NOVA Project Key
          </h2>
          <div>
            <label className="block text-xs font-medium text-slate-300" htmlFor="key-name">
              Key Label
            </label>
            <input
              id="key-name"
              data-testid="new-key-name-input"
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder="e.g., Production Backend Key"
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300" htmlFor="key-env">
              Environment Prefix
            </label>
            <select
              id="key-env"
              value={newKeyEnv}
              onChange={(e) => setNewKeyEnv(e.target.value as 'live' | 'test')}
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
            >
              <option value="live">Live (nova_pk_live_...)</option>
              <option value="test">Test (nova_pk_test_...)</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={project.status !== 'active'}
            data-testid="issue-key-submit-btn"
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            Generate Key
          </button>
        </form>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-2">
          <h2 className="text-base font-semibold text-white">Issued NOVA Project API Keys</h2>
          <p className="mt-1 text-xs text-slate-400">
            Keys authenticate external apps calling the Gateway independently of Google sessions.
          </p>

          <div className="mt-4 space-y-3">
            {keys.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400">
                No keys issued for this project yet.
              </p>
            ) : (
              keys.map((k) => (
                <div
                  key={k.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 sm:flex-row sm:items-center"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-white">{k.name}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          k.status === 'active'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {k.status}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-xs text-slate-400">{k.maskedKey}</p>
                  </div>

                  {k.status === 'active' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleRotateKey(k.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Rotate
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRevokeKey(k.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Revoke
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800/80 bg-slate-900/30 p-4">
          <p className="text-xs font-semibold uppercase text-cyan-400">Phase 2 Upcoming</p>
          <p className="mt-1 text-sm font-medium text-white">API Groups &amp; Provider Keys</p>
          <p className="mt-1 text-xs text-slate-400">
            Configure same-provider and mixed-provider pools with encrypted Gemini/OpenAI/Groq keys.
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/80 bg-slate-900/30 p-4">
          <p className="text-xs font-semibold uppercase text-indigo-400">Phase 4 Upcoming</p>
          <p className="mt-1 text-sm font-medium text-white">Health Scores &amp; Rankings</p>
          <p className="mt-1 text-xs text-slate-400">
            View 0–100 health scores, circuit breakers, and Group availability status.
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/80 bg-slate-900/30 p-4">
          <p className="text-xs font-semibold uppercase text-emerald-400">Phase 6 Upcoming</p>
          <p className="mt-1 text-sm font-medium text-white">Request Logs &amp; Usage Analytics</p>
          <p className="mt-1 text-xs text-slate-400">
            Inspect private request traces, TTFT latency percentiles, and token rollups.
          </p>
        </div>
      </div>
    </div>
  );
}
