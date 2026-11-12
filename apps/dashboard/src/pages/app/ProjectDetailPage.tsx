import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Plus,
  Power,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { AddCredentialModal } from '../../components/AddCredentialModal';
import { AssignCredentialModal } from '../../components/AssignCredentialModal';
import { CreateGroupModal } from '../../components/CreateGroupModal';
import { DiscoveredModelsModal } from '../../components/DiscoveredModelsModal';
import { RotateCredentialModal } from '../../components/RotateCredentialModal';
import { useAuth } from '../../context/AuthContext';
import {
  cpApi,
  type ApiGroupItem,
  type ProjectApiKeyItem,
  type ProjectItem,
  type ProviderCredentialItem,
} from '../../lib/api';

export function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { authenticated, loading: authLoading, openAuthModal } = useAuth();
  const [project, setProject] = useState<ProjectItem | null>(null);
  const [activeTab, setActiveTab] = useState<'keys' | 'groups' | 'credentials'>('keys');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Tab 1: Keys
  const [keys, setKeys] = useState<ProjectApiKeyItem[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyEnv, setNewKeyEnv] = useState<'live' | 'test'>('live');
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Tab 2: Groups
  const [groups, setGroups] = useState<ApiGroupItem[]>([]);
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [selectedGroupForAssign, setSelectedGroupForAssign] = useState<ApiGroupItem | null>(null);

  // Tab 3: Credentials
  const [credentials, setCredentials] = useState<ProviderCredentialItem[]>([]);
  const [isAddCredentialOpen, setIsAddCredentialOpen] = useState(false);
  const [selectedCredentialForRotate, setSelectedCredentialForRotate] =
    useState<ProviderCredentialItem | null>(null);
  const [selectedCredentialForModels, setSelectedCredentialForModels] =
    useState<ProviderCredentialItem | null>(null);
  const [validatingId, setValidatingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const [projRes, keysRes, groupsRes, credsRes] = await Promise.all([
        cpApi.getProject(projectId),
        cpApi.listProjectKeys(projectId),
        cpApi.listGroups(projectId),
        cpApi.listCredentials(projectId),
      ]);
      setProject(projRes.project);
      setKeys(keysRes.keys);
      setGroups(groupsRes.groups);
      setCredentials(credsRes.credentials);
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

  // Keys Handlers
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
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  // Credentials Handlers
  const handleToggleCredentialStatus = async (cred: ProviderCredentialItem) => {
    if (!projectId) return;
    const newStatus = cred.status === 'active' ? 'disabled' : 'active';
    try {
      await cpApi.updateCredential(projectId, cred.id, { status: newStatus });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update credential status.');
    }
  };

  const handleValidateCredential = async (credId: string) => {
    if (!projectId) return;
    setValidatingId(credId);
    setError(null);
    try {
      await cpApi.validateCredential(projectId, credId);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation failed.');
    } finally {
      setValidatingId(null);
    }
  };

  const handleDeleteCredential = async (credId: string) => {
    if (!projectId) return;
    if (!confirm('Are you sure you want to delete this credential? It will be removed from all groups.'))
      return;
    try {
      await cpApi.deleteCredential(projectId, credId);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete credential.');
    }
  };

  // Groups Handlers
  const handleDeleteGroup = async (groupId: string) => {
    if (!projectId) return;
    if (!confirm('Are you sure you want to delete this API group?')) return;
    try {
      await cpApi.deleteGroup(projectId, groupId);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete group.');
    }
  };

  const handleUnassignCredential = async (groupId: string, credentialId: string) => {
    if (!projectId) return;
    try {
      await cpApi.unassignCredentialFromGroup(projectId, groupId, credentialId);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unassign credential.');
    }
  };

  if (authLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center backdrop-blur">
        <Lock className="mx-auto h-10 w-10 text-indigo-400" />
        <h2 className="mt-4 text-xl font-semibold text-white">Authentication Required</h2>
        <p className="mt-2 text-sm text-slate-400">
          Sign in to access your projects and manage API keys and provider credentials.
        </p>
        <button
          onClick={() => openAuthModal()}
          className="mt-6 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-500"
        >
          Sign In
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <Link
          to="/projects"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white mb-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Projects
        </Link>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight text-white">
                {project ? project.name : 'Loading project...'}
              </h1>
              {project && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    project.status === 'active'
                      ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                      : 'bg-slate-700 text-slate-400'
                  }`}
                >
                  {project.status}
                </span>
              )}
            </div>
            {project?.description && (
              <p className="mt-1 text-sm text-slate-400">{project.description}</p>
            )}
          </div>
          <button
            onClick={() => void loadData()}
            disabled={loading}
            className="self-start sm:self-auto flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300 flex items-start gap-3">
          <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Tabs Navigation */}
      <div className="border-b border-slate-800">
        <nav className="flex space-x-6" aria-label="Tabs">
          <button
            onClick={() => setActiveTab('keys')}
            className={`flex items-center gap-2 border-b-2 py-3 px-1 text-sm font-medium transition-colors ${
              activeTab === 'keys'
                ? 'border-indigo-500 text-indigo-400'
                : 'border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-300'
            }`}
          >
            <KeyRound className="h-4 w-4" />
            NOVA API Keys
            <span className="ml-1.5 rounded-full bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-300">
              {keys.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('groups')}
            className={`flex items-center gap-2 border-b-2 py-3 px-1 text-sm font-medium transition-colors ${
              activeTab === 'groups'
                ? 'border-indigo-500 text-indigo-400'
                : 'border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-300'
            }`}
          >
            <Layers className="h-4 w-4" />
            API Groups
            <span className="ml-1.5 rounded-full bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-300">
              {groups.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('credentials')}
            className={`flex items-center gap-2 border-b-2 py-3 px-1 text-sm font-medium transition-colors ${
              activeTab === 'credentials'
                ? 'border-indigo-500 text-indigo-400'
                : 'border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-300'
            }`}
          >
            <Shield className="h-4 w-4" />
            Provider Credentials Vault
            <span className="ml-1.5 rounded-full bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-300">
              {credentials.length}
            </span>
          </button>
        </nav>
      </div>

      {/* TAB 1: NOVA API Keys */}
      {activeTab === 'keys' && (
        <div className="space-y-6">
          {/* Secret Reveal Banner */}
          {revealedSecret && (
            <div data-testid="one-time-key-reveal" className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5">
              <div className="flex items-center gap-2 text-emerald-400 font-semibold text-sm">
                <Check className="h-4 w-4" /> New NOVA Project API Key Created
              </div>
              <p className="mt-1 text-xs text-slate-300">
                Copy this key now. For your security, it will{' '}
                <strong className="text-white">never be displayed again</strong>.
              </p>
              <div className="mt-3 flex items-center gap-2">
                <code
                  data-testid="revealed-plaintext-key"
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 font-mono text-xs text-emerald-300 select-all overflow-x-auto"
                >
                  {revealedSecret}
                </code>
                <button
                  onClick={handleCopySecret}
                  className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-500"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}

          {/* Issue Key Card */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <h2 className="text-sm font-semibold text-white">Issue New Project API Key</h2>
            <form onSubmit={handleCreateKey} className="mt-3 flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                data-testid="new-key-name-input"
                placeholder="Key label (e.g. backend-production-service)"
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                required
              />
              <select
                value={newKeyEnv}
                onChange={(e) => setNewKeyEnv(e.target.value as 'live' | 'test')}
                className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              >
                <option value="live">Live (nova_live_...)</option>
                <option value="test">Test (nova_test_...)</option>
              </select>
              <button
                type="submit"
                data-testid="issue-key-submit-btn"
                disabled={!newKeyName.trim()}
                className="flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" /> Generate Key
              </button>
            </form>
          </div>

          {/* Keys Table */}
          <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60">
            <div className="px-5 py-4 border-b border-slate-800">
              <h2 className="text-sm font-semibold text-white">Active & Revoked Project Keys</h2>
            </div>
            {keys.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No keys generated yet. Issue a key above to authenticate with the gateway.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-800/40 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Label</th>
                      <th className="py-3 px-4">Masked Key</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Created</th>
                      <th className="py-3 px-4">Last Used</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {keys.map((k) => (
                      <tr key={k.id} className="hover:bg-slate-800/20">
                        <td className="py-3.5 px-4 font-medium text-white">{k.name}</td>
                        <td className="py-3.5 px-4 font-mono text-slate-300">{k.maskedKey}</td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              k.status === 'active'
                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                            }`}
                          >
                            {k.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-slate-400">
                          {new Date(k.createdAt).toLocaleDateString()}
                        </td>
                        <td className="py-3.5 px-4 text-slate-400">
                          {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}
                        </td>
                        <td className="py-3.5 px-4 text-right space-x-2">
                          {k.status === 'active' && (
                            <>
                              <button
                                onClick={() => handleRotateKey(k.id)}
                                title="Rotate Key"
                                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                              >
                                <RefreshCw className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => handleRevokeKey(k.id)}
                                title="Revoke Key"
                                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: API Groups */}
      {activeTab === 'groups' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">API Groups</h2>
              <p className="text-xs text-slate-400">
                Organize credentials into same-provider or mixed-provider pools for failover routing.
              </p>
            </div>
            <button
              onClick={() => setIsCreateGroupOpen(true)}
              className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-500"
            >
              <Plus className="h-4 w-4" /> Create API Group
            </button>
          </div>

          {groups.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-12 text-center">
              <Layers className="mx-auto h-10 w-10 text-slate-600" />
              <h3 className="mt-4 text-sm font-medium text-white">No API groups configured</h3>
              <p className="mt-1 text-xs text-slate-400">
                Create your first API group to pool upstream credentials together.
              </p>
              <button
                onClick={() => setIsCreateGroupOpen(true)}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <Plus className="h-3.5 w-3.5" /> Create API Group
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {groups.map((g) => (
                <div
                  key={g.id}
                  className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-800 pb-3">
                    <div>
                      <div className="flex items-center gap-3">
                        <span className="text-base font-semibold text-white">{g.name}</span>
                        {/* Composition Badge */}
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium border ${
                            g.composition === 'same_provider'
                              ? 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20'
                              : g.composition === 'mixed_provider'
                              ? 'bg-purple-500/10 text-purple-400 border-purple-500/20'
                              : 'bg-slate-800 text-slate-400 border-slate-700'
                          }`}
                        >
                          {g.composition === 'same_provider'
                            ? 'Same-Provider Pool'
                            : g.composition === 'mixed_provider'
                            ? 'Mixed-Provider Pool'
                            : 'Empty Pool'}
                        </span>
                        <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                          Tier {g.priorityTier} &bull; W: {g.weight}
                        </span>
                      </div>
                      {g.description && (
                        <p className="mt-1 text-xs text-slate-400">{g.description}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 self-start sm:self-auto">
                      <button
                        onClick={() => setSelectedGroupForAssign(g)}
                        className="flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-xs font-medium text-indigo-300 hover:bg-indigo-500/20"
                      >
                        <Plus className="h-3.5 w-3.5" /> Assign Credential
                      </button>
                      <button
                        onClick={() => handleDeleteGroup(g.id)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                        title="Delete Group"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Assigned Credentials List */}
                  <div>
                    <div className="text-xs font-medium text-slate-400 mb-2">
                      Assigned Credentials ({g.assignedCredentials.length})
                    </div>
                    {g.assignedCredentials.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                        No credentials assigned yet. Click &ldquo;Assign Credential&rdquo; to add a key to this pool.
                      </div>
                    ) : (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {g.assignedCredentials.map((c) => (
                          <div
                            key={c.assignmentId}
                            className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-800/40 p-3"
                          >
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold text-white">{c.label}</span>
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                                  {c.providerDisplayName}
                                </span>
                              </div>
                              <div className="font-mono text-[11px] text-slate-400 mt-0.5">
                                {c.keyMask} &bull; W: {c.weight}
                              </div>
                            </div>
                            <button
                              onClick={() => handleUnassignCredential(g.id, c.credentialId)}
                              className="rounded-lg p-1 text-slate-400 hover:bg-slate-700 hover:text-rose-400"
                              title="Unassign Credential"
                            >
                              <XCircle className="h-4 w-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Provider Credentials Vault */}
      {activeTab === 'credentials' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">Provider Credentials Vault</h2>
              <p className="text-xs text-slate-400">
                Encrypted storage for upstream AI provider keys (Gemini, OpenAI, Groq).
              </p>
            </div>
            <button
              onClick={() => setIsAddCredentialOpen(true)}
              className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-500"
            >
              <Plus className="h-4 w-4" /> Add Credential
            </button>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60">
            {credentials.length === 0 ? (
              <div className="p-12 text-center">
                <Shield className="mx-auto h-10 w-10 text-slate-600" />
                <h3 className="mt-4 text-sm font-medium text-white">No credentials in vault</h3>
                <p className="mt-1 text-xs text-slate-400">
                  Add an upstream provider API key (such as Google Gemini) to get started.
                </p>
                <button
                  onClick={() => setIsAddCredentialOpen(true)}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Credential
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-800/40 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Credential & Provider</th>
                      <th className="py-3 px-4">Key Mask</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Validation Status</th>
                      <th className="py-3 px-4">Models Discovered</th>
                      <th className="py-3 px-4">Version</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {credentials.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-800/20">
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-white">{c.label}</div>
                          <div className="text-[11px] text-slate-400">
                            {c.providerDisplayName}{' '}
                            {c.quotaScopeTag && (
                              <span className="text-slate-500">&bull; {c.quotaScopeTag}</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-slate-300">{c.keyMask}</td>
                        <td className="py-3.5 px-4">
                          <button
                            onClick={() => handleToggleCredentialStatus(c)}
                            className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-medium border transition-colors ${
                              c.status === 'active'
                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/20'
                                : 'bg-slate-800 text-slate-400 border-slate-700 hover:bg-slate-700'
                            }`}
                            title={`Click to ${c.status === 'active' ? 'disable' : 'enable'}`}
                          >
                            <Power className="h-3 w-3" />
                            {c.status}
                          </button>
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium border ${
                              c.validationStatus === 'valid'
                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                : c.validationStatus === 'invalid'
                                ? 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                                : c.validationStatus === 'error'
                                ? 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                                : 'bg-slate-800 text-slate-400 border-slate-700'
                            }`}
                          >
                            {c.validationStatus === 'valid' && <CheckCircle2 className="h-3 w-3" />}
                            {c.validationStatus === 'invalid' && <XCircle className="h-3 w-3" />}
                            {c.validationStatus === 'error' && <ShieldAlert className="h-3 w-3" />}
                            {c.validationStatus === 'untested' && <Shield className="h-3 w-3" />}
                            {c.validationStatus}
                          </span>
                          {c.lastValidationError && (
                            <div
                              className="text-[10px] text-amber-400/80 truncate max-w-[140px] mt-0.5"
                              title={c.lastValidationError}
                            >
                              {c.lastValidationError}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          {c.discoveredModels && c.discoveredModels.length > 0 ? (
                            <button
                              onClick={() => setSelectedCredentialForModels(c)}
                              className="flex items-center gap-1 text-[11px] text-indigo-400 hover:underline"
                            >
                              <Cpu className="h-3.5 w-3.5" />
                              {c.discoveredModels.length} models
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-500">None</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-slate-400 font-medium">v{c.secretVersion}</td>
                        <td className="py-3.5 px-4 text-right space-x-1.5">
                          {c.providerSlug === 'gemini' && (
                            <button
                              onClick={() => handleValidateCredential(c.id)}
                              disabled={validatingId === c.id}
                              title="Re-validate with upstream provider"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-50"
                            >
                              <ShieldCheck
                                className={`h-4 w-4 ${validatingId === c.id ? 'animate-spin' : ''}`}
                              />
                            </button>
                          )}
                          <button
                            onClick={() => setSelectedCredentialForRotate(c)}
                            title="Rotate Secret"
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                          >
                            <RefreshCw className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => handleDeleteCredential(c.id)}
                            title="Delete Credential"
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      {projectId && (
        <>
          <AddCredentialModal
            isOpen={isAddCredentialOpen}
            onClose={() => setIsAddCredentialOpen(false)}
            projectId={projectId}
            onCreated={loadData}
          />
          <RotateCredentialModal
            isOpen={Boolean(selectedCredentialForRotate)}
            onClose={() => setSelectedCredentialForRotate(null)}
            projectId={projectId}
            credential={selectedCredentialForRotate}
            onRotated={loadData}
          />
          <DiscoveredModelsModal
            isOpen={Boolean(selectedCredentialForModels)}
            onClose={() => setSelectedCredentialForModels(null)}
            credential={selectedCredentialForModels}
          />
          <CreateGroupModal
            isOpen={isCreateGroupOpen}
            onClose={() => setIsCreateGroupOpen(false)}
            projectId={projectId}
            onCreated={loadData}
          />
          <AssignCredentialModal
            isOpen={Boolean(selectedGroupForAssign)}
            onClose={() => setSelectedGroupForAssign(null)}
            projectId={projectId}
            group={selectedGroupForAssign}
            credentials={credentials}
            onAssigned={loadData}
          />
        </>
      )}
    </div>
  );
}
