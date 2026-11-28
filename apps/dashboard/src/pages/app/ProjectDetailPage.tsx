import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  Download,
  Edit3,
  GitMerge,
  History,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AddCredentialModal } from '../../components/AddCredentialModal';
import { AdvancedRoutingModal } from '../../components/AdvancedRoutingModal';
import { AssignCredentialModal } from '../../components/AssignCredentialModal';
import { CloneProjectModal } from '../../components/CloneProjectModal';
import { CreateGroupModal } from '../../components/CreateGroupModal';
import { DeleteProjectModal } from '../../components/DeleteProjectModal';
import { DiscoveredModelsModal } from '../../components/DiscoveredModelsModal';
import { ExportConfigModal } from '../../components/ExportConfigModal';
import { HealthHistoryModal } from '../../components/HealthHistoryModal';
import { HealthStatusBadge } from '../../components/HealthStatusBadge';
import { ImportConfigModal } from '../../components/ImportConfigModal';
import { RenameProjectModal } from '../../components/RenameProjectModal';
import { RotateCredentialModal } from '../../components/RotateCredentialModal';
import { useAuth } from '../../context/AuthContext';
import { useUiMode } from '../../context/UiModeContext';
import {
  cpApi,
  type ApiGroupItem,
  type AuditLogItem,
  type ProjectApiKeyItem,
  type ProjectItem,
  type ProviderCredentialItem,
} from '../../lib/api';

export function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const { authenticated, loading: authLoading, openAuthModal } = useAuth();
  const { isSimple } = useUiMode();
  const [project, setProject] = useState<ProjectItem | null>(null);
  const [activeTab, setActiveTab] = useState<'keys' | 'groups' | 'credentials' | 'audit'>('keys');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Modals
  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isCloneOpen, setIsCloneOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [selectedGroupForRouting, setSelectedGroupForRouting] = useState<ApiGroupItem | null>(null);

  // Tab 1: Keys
  const [keys, setKeys] = useState<ProjectApiKeyItem[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyEnv, setNewKeyEnv] = useState<'live' | 'test'>('live');
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Tab 2: Groups
  const [groups, setGroups] = useState<ApiGroupItem[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [selectedGroupForAssign, setSelectedGroupForAssign] = useState<ApiGroupItem | null>(null);

  // Tab 3: Credentials
  const [credentials, setCredentials] = useState<ProviderCredentialItem[]>([]);
  const [selectedCredIds, setSelectedCredIds] = useState<string[]>([]);
  const [isAddCredentialOpen, setIsAddCredentialOpen] = useState(false);
  const [selectedCredentialForRotate, setSelectedCredentialForRotate] =
    useState<ProviderCredentialItem | null>(null);
  const [selectedCredentialForModels, setSelectedCredentialForModels] =
    useState<ProviderCredentialItem | null>(null);
  const [selectedCredentialForHealth, setSelectedCredentialForHealth] =
    useState<ProviderCredentialItem | null>(null);
  const [validatingId, setValidatingId] = useState<string | null>(null);
  const [checkingHealthId, setCheckingHealthId] = useState<string | null>(null);

  // Tab 4: Audit Logs
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyText = (text: string, id: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleCopyKeyOrToken = async (keyId: string, fallbackMask: string) => {
    try {
      if (projectId) {
        const res = await cpApi.getPlaygroundToken(projectId, keyId);
        if (res.token) {
          await navigator.clipboard.writeText(res.token);
          setCopiedId(keyId);
          setTimeout(() => setCopiedId(null), 2000);
          return;
        }
      }
    } catch {
      // fallback
    }
    await navigator.clipboard.writeText(fallbackMask);
    setCopiedId(keyId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const loadAuditLogs = useCallback(async () => {
    if (!projectId) return;
    setAuditLoading(true);
    try {
      const res = await cpApi.getProjectAuditLogs(projectId);
      setAuditLogs(res.logs);
    } catch {
      // non-fatal
    } finally {
      setAuditLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (activeTab === 'audit' && projectId) {
      void loadAuditLogs();
    }
  }, [activeTab, projectId, loadAuditLogs]);

  const handleToggleSelectAllCreds = () => {
    if (selectedCredIds.length === credentials.length) {
      setSelectedCredIds([]);
    } else {
      setSelectedCredIds(credentials.map((c) => c.id));
    }
  };

  const handleToggleCredSelect = (id: string) => {
    setSelectedCredIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
    );
  };

  const handleBulkCredentialAction = async (action: 'enable' | 'disable') => {
    if (!projectId || selectedCredIds.length === 0 || bulkProcessing) return;
    setBulkProcessing(true);
    setError(null);
    try {
      await cpApi.bulkUpdateCredentials(projectId, {
        credentialIds: selectedCredIds,
        action,
      });
      setSelectedCredIds([]);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk operation failed.');
    } finally {
      setBulkProcessing(false);
    }
  };

  const handleToggleSelectAllGroups = () => {
    if (selectedGroupIds.length === groups.length) {
      setSelectedGroupIds([]);
    } else {
      setSelectedGroupIds(groups.map((g) => g.id));
    }
  };

  const handleToggleGroupSelect = (id: string) => {
    setSelectedGroupIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
    );
  };

  const handleBulkGroupAction = async (action: 'enable' | 'disable') => {
    if (!projectId || selectedGroupIds.length === 0 || bulkProcessing) return;
    setBulkProcessing(true);
    setError(null);
    try {
      await cpApi.bulkUpdateGroups(projectId, {
        groupIds: selectedGroupIds,
        action,
      });
      setSelectedGroupIds([]);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk operation failed.');
    } finally {
      setBulkProcessing(false);
    }
  };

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

  const handleCheckCredentialHealth = async (credId: string) => {
    if (!projectId || checkingHealthId) return;
    setCheckingHealthId(credId);
    setError(null);
    try {
      await cpApi.triggerCredentialHealthCheck(projectId, credId);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Health check failed.');
    } finally {
      setCheckingHealthId(null);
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
              <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
                {project ? project.name : 'Loading project...'}
                {project && (
                  <button
                    onClick={() => setIsRenameOpen(true)}
                    title="Rename Project"
                    data-testid="project-title-rename-btn"
                    className="rounded-lg p-1 text-slate-500 hover:text-amber-400 hover:bg-slate-800 transition"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                )}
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
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              onClick={() => setIsRenameOpen(true)}
              title="Rename Project"
              data-testid="project-rename-action-btn"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-slate-900/60 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-amber-300 transition"
            >
              <Pencil className="h-3.5 w-3.5 text-amber-400" />
              Rename
            </button>
            <button
              onClick={() => setIsCloneOpen(true)}
              title="Clone Project"
              data-testid="project-clone-action-btn"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              <Copy className="h-3.5 w-3.5 text-cyan-400" />
              Clone
            </button>
            <button
              onClick={() => setIsExportOpen(true)}
              title="Export Configuration"
              data-testid="project-export-action-btn"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5 text-indigo-400" />
              Export
            </button>
            <button
              onClick={() => setIsImportOpen(true)}
              title="Import Configuration"
              data-testid="project-import-action-btn"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              <Upload className="h-3.5 w-3.5 text-emerald-400" />
              Import
            </button>
            <button
              onClick={() => void loadData()}
              disabled={loading}
              title="Refresh Data"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={() => setIsDeleteOpen(true)}
              title="Delete Project"
              data-testid="project-delete-action-btn"
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
            >
              <Trash2 className="h-3.5 w-3.5 text-rose-400" />
              Delete Project
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300 flex items-start gap-3">
          <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Beginner Quickstart Checklist Banner */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            <span className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
              Project Onboarding Roadmap
            </span>
          </div>
          {keys.length > 0 && credentials.length > 0 && (
            <Link
              to={`/playground?project=${projectId}`}
              className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 transition shadow-sm"
            >
              Test in Playground →
            </Link>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          {/* Step 1 */}
          <div
            className={`flex items-start gap-3 rounded-xl border p-3.5 ${
              credentials.length > 0
                ? 'border-emerald-500/20 bg-emerald-950/10 text-emerald-300'
                : 'border-cyan-500/30 bg-cyan-950/20 text-cyan-200'
            }`}
          >
            <div
              className={`mt-0.5 rounded-full p-1 ${
                credentials.length > 0
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : 'bg-cyan-500/20 text-cyan-400'
              }`}
            >
              {credentials.length > 0 ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Shield className="h-3.5 w-3.5" />
              )}
            </div>
            <div className="flex-1">
              <div className="font-semibold text-white">1. Connect Provider Key</div>
              <p className="mt-0.5 text-slate-400 text-[11px]">
                {credentials.length > 0
                  ? `${credentials.length} provider key(s) secured.`
                  : 'Add OpenAI, Gemini, or Groq API key.'}
              </p>
              {credentials.length === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('credentials');
                    setIsAddCredentialOpen(true);
                  }}
                  className="mt-2 text-cyan-400 hover:underline font-medium text-xs flex items-center gap-1"
                >
                  + Connect Key Now
                </button>
              )}
            </div>
          </div>

          {/* Step 2 */}
          <div
            className={`flex items-start gap-3 rounded-xl border p-3.5 ${
              keys.length > 0
                ? 'border-emerald-500/20 bg-emerald-950/10 text-emerald-300'
                : 'border-slate-800 bg-slate-950/40 text-slate-300'
            }`}
          >
            <div
              className={`mt-0.5 rounded-full p-1 ${
                keys.length > 0
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {keys.length > 0 ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <KeyRound className="h-3.5 w-3.5" />
              )}
            </div>
            <div className="flex-1">
              <div className="font-semibold text-white">2. Create NOVA Key</div>
              <p className="mt-0.5 text-slate-400 text-[11px]">
                {keys.length > 0
                  ? `${keys.length} client key(s) active.`
                  : 'Generate the key your app will use.'}
              </p>
              {keys.length === 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('keys')}
                  className="mt-2 text-cyan-400 hover:underline font-medium text-xs flex items-center gap-1"
                >
                  Generate Key Below
                </button>
              )}
            </div>
          </div>

          {/* Step 3 */}
          <div
            className={`flex items-start gap-3 rounded-xl border p-3.5 ${
              keys.length > 0 && credentials.length > 0
                ? 'border-cyan-500/30 bg-cyan-950/20 text-cyan-200'
                : 'border-slate-800 bg-slate-950/40 text-slate-400'
            }`}
          >
            <div
              className={`mt-0.5 rounded-full p-1 ${
                keys.length > 0 && credentials.length > 0
                  ? 'bg-cyan-500/20 text-cyan-400'
                  : 'bg-slate-800 text-slate-500'
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
            </div>
            <div className="flex-1">
              <div className="font-semibold text-white">3. Test in Playground</div>
              <p className="mt-0.5 text-slate-400 text-[11px]">
                Make a test AI call with real-time SSE streaming.
              </p>
              {keys.length > 0 && credentials.length > 0 && (
                <Link
                  to={`/playground?project=${projectId}`}
                  className="mt-2 text-cyan-400 hover:underline font-medium text-xs inline-flex items-center gap-1"
                >
                  Go to Playground →
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>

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
            {isSimple && (
              <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-400 font-normal">
                Advanced
              </span>
            )}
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

          <button
            onClick={() => setActiveTab('audit')}
            data-testid="tab-audit-logs"
            className={`flex items-center gap-2 border-b-2 py-3 px-1 text-sm font-medium transition-colors ${
              activeTab === 'audit'
                ? 'border-indigo-500 text-indigo-400'
                : 'border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-300'
            }`}
          >
            <History className="h-4 w-4" />
            Activity & Audit Logs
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
                        <td className="py-3.5 px-4 font-mono text-slate-300">
                          <div className="flex items-center gap-2">
                            <span>{k.maskedKey}</span>
                            <button
                              type="button"
                              onClick={() => void handleCopyKeyOrToken(k.id, k.maskedKey)}
                              title="Copy API Key"
                              className="rounded p-1 text-slate-400 hover:text-white hover:bg-slate-800 transition"
                            >
                              {copiedId === k.id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </td>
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
                                title="Rewrite / Rotate Key"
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
            <div className="flex items-center gap-3">
              {groups.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleSelectAllGroups}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  {selectedGroupIds.length === groups.length ? 'Deselect All' : 'Select All'}
                </button>
              )}
              <button
                onClick={() => setIsCreateGroupOpen(true)}
                className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-500"
              >
                <Plus className="h-4 w-4" /> Create API Group
              </button>
            </div>
          </div>

          {isSimple && (
            <div className="rounded-xl border border-indigo-500/20 bg-indigo-950/20 p-4 text-xs text-indigo-200 flex items-start gap-3">
              <Layers className="h-4 w-4 shrink-0 mt-0.5 text-indigo-400" />
              <div>
                <strong>How API Groups work:</strong> Groups let you pool multiple provider keys (e.g. 2 OpenAI keys + 1 Groq key) for weighted load balancing and failover routing.
                <p className="mt-1 text-slate-400">
                  <em>Beginner note:</em> If you only have one key or want standard direct routing, NOVA automatically routes to your active vault credentials without needing any groups.
                </p>
              </div>
            </div>
          )}

          {/* Bulk groups action bar */}
          {selectedGroupIds.length > 0 && (
            <div className="flex items-center justify-between rounded-xl border border-cyan-500/30 bg-cyan-950/30 px-4 py-2 text-xs">
              <span className="font-medium text-cyan-300">
                {selectedGroupIds.length} group(s) selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleBulkGroupAction('enable')}
                  disabled={bulkProcessing}
                  data-testid="bulk-enable-groups-btn"
                  className="rounded-lg bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  Enable Selected
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkGroupAction('disable')}
                  disabled={bulkProcessing}
                  data-testid="bulk-disable-groups-btn"
                  className="rounded-lg bg-slate-800 px-3 py-1 font-medium text-slate-300 hover:bg-slate-700 disabled:opacity-50"
                >
                  Disable Selected
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedGroupIds([])}
                  className="text-slate-400 hover:text-white"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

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
                        <input
                          type="checkbox"
                          checked={selectedGroupIds.includes(g.id)}
                          onChange={() => handleToggleGroupSelect(g.id)}
                          className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
                        />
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
                        <span className="rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-400 capitalize">
                          {(g.routingStrategy || 'health_priority').replace('_', ' ')}
                        </span>
                        {g.failoverEnabled !== false ? (
                          <span className="rounded-full bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 text-[10px] font-medium text-cyan-400">
                            Failover (max {g.maxFailoverAttempts ?? 3})
                          </span>
                        ) : (
                          <span className="rounded-full bg-slate-800 border border-slate-700 px-2 py-0.5 text-[10px] font-medium text-slate-400">
                            Failover Off
                          </span>
                        )}
                        {g.circuitBreakerEnabled !== false && (
                          <span className="rounded-full bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 text-[10px] font-medium text-amber-400">
                            CB Active
                          </span>
                        )}
                      </div>
                      {g.description && (
                        <p className="mt-1 text-xs text-slate-400">{g.description}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 self-start sm:self-auto">
                      <button
                        onClick={() => setSelectedGroupForRouting(g)}
                        title="Routing & Failover Settings"
                        data-testid={`group-routing-settings-btn-${g.id}`}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700"
                      >
                        <GitMerge className="h-3.5 w-3.5 text-cyan-400" /> Settings
                      </button>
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

          {isSimple && (
            <div className="rounded-xl border border-cyan-500/20 bg-cyan-950/20 p-4 text-xs text-cyan-200 flex items-start gap-3">
              <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-cyan-400" />
              <div>
                <strong>Zero-Exposure Envelope Encryption:</strong> External provider keys (OpenAI, Gemini, Groq) are sealed with AES-256-GCM encryption. Decrypted keys exist only in volatile memory during model execution and are never returned to clients, logged, or sent in headers.
              </div>
            </div>
          )}

          {/* Bulk credentials action bar */}
          {selectedCredIds.length > 0 && (
            <div className="flex items-center justify-between rounded-xl border border-cyan-500/30 bg-cyan-950/30 px-4 py-2 text-xs">
              <span className="font-medium text-cyan-300">
                {selectedCredIds.length} credential(s) selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleBulkCredentialAction('enable')}
                  disabled={bulkProcessing}
                  data-testid="bulk-enable-creds-btn"
                  className="rounded-lg bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  Enable Selected
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkCredentialAction('disable')}
                  disabled={bulkProcessing}
                  data-testid="bulk-disable-creds-btn"
                  className="rounded-lg bg-slate-800 px-3 py-1 font-medium text-slate-300 hover:bg-slate-700 disabled:opacity-50"
                >
                  Disable Selected
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedCredIds([])}
                  className="text-slate-400 hover:text-white"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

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
                      <th className="py-3 px-3 w-8">
                        <input
                          type="checkbox"
                          checked={
                            credentials.length > 0 && selectedCredIds.length === credentials.length
                          }
                          onChange={handleToggleSelectAllCreds}
                          className="h-3.5 w-3.5 rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
                        />
                      </th>
                      <th className="py-3 px-4">Credential & Provider</th>
                      <th className="py-3 px-4">Key Mask</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Health Status</th>
                      <th className="py-3 px-4">Validation Status</th>
                      <th className="py-3 px-4">Models</th>
                      <th className="py-3 px-4">Version</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {credentials.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-800/20">
                        <td className="py-3.5 px-3">
                          <input
                            type="checkbox"
                            checked={selectedCredIds.includes(c.id)}
                            onChange={() => handleToggleCredSelect(c.id)}
                            className="h-3.5 w-3.5 rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
                          />
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-white">{c.label}</div>
                          <div className="text-[11px] text-slate-400">
                            {c.providerDisplayName}{' '}
                            {c.quotaScopeTag && (
                              <span className="text-slate-500">&bull; {c.quotaScopeTag}</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-slate-300">
                          <div className="flex items-center gap-2">
                            <span>{c.keyMask}</span>
                            <button
                              type="button"
                              onClick={() => handleCopyText(c.keyMask, c.id)}
                              title="Copy Key Mask"
                              className="rounded p-1 text-slate-400 hover:text-white hover:bg-slate-800 transition"
                            >
                              {copiedId === c.id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </td>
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
                          <div className="flex flex-col gap-1">
                            <HealthStatusBadge
                              status={c.healthStatus}
                              latencyMs={c.healthLatencyMs}
                              failureReason={c.lastFailureReason}
                            />
                            {c.lastHealthCheckedAt && (
                              <span className="text-[10px] text-slate-500">
                                {new Date(c.lastHealthCheckedAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            )}
                          </div>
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
                          <button
                            onClick={() => handleCheckCredentialHealth(c.id)}
                            disabled={checkingHealthId === c.id || c.status === 'disabled'}
                            title="Check health now"
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-cyan-400 disabled:opacity-50"
                          >
                            <Activity
                              className={`h-4 w-4 ${checkingHealthId === c.id ? 'animate-spin text-cyan-400' : ''}`}
                            />
                          </button>
                          <button
                            onClick={() => setSelectedCredentialForHealth(c)}
                            title="View health check history"
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                          >
                            <Clock className="h-4 w-4" />
                          </button>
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
                            title="Rewrite / Replace API Key"
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-cyan-400"
                          >
                            <Edit3 className="h-4 w-4" />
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

      {/* TAB 4: Activity & Audit Logs */}
      {activeTab === 'audit' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">Project Activity & Change History</h2>
              <p className="text-xs text-slate-400">
                Audit trail of changes made to projects, credentials, and API groups.
              </p>
            </div>
            <button
              onClick={() => void loadAuditLogs()}
              disabled={auditLoading}
              className="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
              Refresh Logs
            </button>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60">
            {auditLogs.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-400">
                <History className="mx-auto h-8 w-8 text-slate-600 mb-2" />
                {auditLoading ? 'Loading activity history...' : 'No activity records found for this project.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-800/40 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4">Action</th>
                      <th className="py-3 px-4">Resource</th>
                      <th className="py-3 px-4">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-800/20">
                        <td className="py-3 px-4 text-slate-400 whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="py-3 px-4">
                          <span className="rounded-full bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 text-[10px] font-mono text-cyan-300">
                            {log.action}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-300">
                          {log.resourceType}
                        </td>
                        <td
                          className="py-3 px-4 font-mono text-[11px] text-slate-400 max-w-xs truncate"
                          title={JSON.stringify(log.metadataJson)}
                        >
                          {JSON.stringify(log.metadataJson)}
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
      {projectId && project && (
        <>
          <DeleteProjectModal
            isOpen={isDeleteOpen}
            onClose={() => setIsDeleteOpen(false)}
            project={project}
            onDeleted={() => navigate('/projects')}
          />
          <RenameProjectModal
            isOpen={isRenameOpen}
            onClose={() => setIsRenameOpen(false)}
            project={project}
            onRenamed={(updated) => setProject(updated)}
          />
          <CloneProjectModal
            isOpen={isCloneOpen}
            onClose={() => setIsCloneOpen(false)}
            project={project}
            onCloned={() => void loadData()}
          />
          <ExportConfigModal
            isOpen={isExportOpen}
            onClose={() => setIsExportOpen(false)}
            project={project}
          />
          <ImportConfigModal
            isOpen={isImportOpen}
            onClose={() => setIsImportOpen(false)}
            project={project}
            onImported={() => void loadData()}
          />
          <AdvancedRoutingModal
            isOpen={Boolean(selectedGroupForRouting)}
            onClose={() => setSelectedGroupForRouting(null)}
            projectId={projectId}
            group={selectedGroupForRouting}
            onUpdated={() => void loadData()}
          />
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
          <HealthHistoryModal
            isOpen={Boolean(selectedCredentialForHealth)}
            onClose={() => setSelectedCredentialForHealth(null)}
            projectId={projectId}
            credential={selectedCredentialForHealth}
            onCheckCompleted={loadData}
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
