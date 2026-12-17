import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  Cpu,
  Download,
  Edit3,
  ExternalLink,
  GitMerge,
  Globe,
  History,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  XCircle,
  Zap,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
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
import { ProjectChat } from '../../components/ProjectChat';
import { RenameProjectModal } from '../../components/RenameProjectModal';
import { RotateCredentialModal } from '../../components/RotateCredentialModal';
import { useAuth } from '../../context/AuthContext';
import { useUiMode } from '../../context/UiModeContext';
import {
  cpApi,
  type ApiGroupItem,
  type AuditLogItem,
  type GatewayRequestItem,
  type ProjectApiKeyItem,
  type ProjectItem,
  type ProviderCredentialItem,
  type UsageSummaryItem,
} from '../../lib/api';

type WorkspaceTab = 'overview' | 'api' | 'pool' | 'chat' | 'usage' | 'settings';

export function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { authenticated, loading: authLoading, openAuthModal } = useAuth();
  const { isSimple } = useUiMode();

  const [project, setProject] = useState<ProjectItem | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Modals
  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isCloneOpen, setIsCloneOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [selectedGroupForRouting, setSelectedGroupForRouting] = useState<ApiGroupItem | null>(null);

  // Project API Keys
  const [keys, setKeys] = useState<ProjectApiKeyItem[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyEnv, setNewKeyEnv] = useState<'live' | 'test'>('live');
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [activeTokenSnippet, setActiveTokenSnippet] = useState<string>('');

  // Groups
  const [groups, setGroups] = useState<ApiGroupItem[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [selectedGroupForAssign, setSelectedGroupForAssign] = useState<ApiGroupItem | null>(null);

  // Provider Pool Credentials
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

  // Usage & Requests
  const [usageSummary, setUsageSummary] = useState<UsageSummaryItem | null>(null);
  const [recentRequests, setRecentRequests] = useState<GatewayRequestItem[]>([]);
  const [usageLoading, setUsageLoading] = useState(false);

  // Activity & Audit Logs
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Code Snippet Tab
  const [codeLanguage, setCodeLanguage] = useState<'curl' | 'js' | 'python'>('curl');
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  // Settings Form State
  const [settingsName, setSettingsName] = useState('');
  const [settingsType, setSettingsType] = useState('Custom');
  const [settingsWebsiteUrl, setSettingsWebsiteUrl] = useState('');
  const [settingsDescription, setSettingsDescription] = useState('');
  const [settingsRpmLimit, setSettingsRpmLimit] = useState<number>(60);
  const [savingSettings, setSavingSettings] = useState(false);

  // Handle URL query tab parameter
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam) {
      if (['overview', 'api', 'pool', 'chat', 'usage', 'settings'].includes(tabParam)) {
        setActiveTab(tabParam as WorkspaceTab);
      } else if (tabParam === 'keys') {
        setActiveTab('api');
      } else if (tabParam === 'groups' || tabParam === 'credentials') {
        setActiveTab('pool');
      } else if (tabParam === 'audit') {
        setActiveTab('settings');
      }
    }
  }, [searchParams]);

  const switchTab = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    setSearchParams((prev) => {
      prev.set('tab', tab);
      return prev;
    });
  };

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

  const loadUsageAndRequests = useCallback(async () => {
    if (!projectId) return;
    setUsageLoading(true);
    try {
      const [sumRes, reqRes] = await Promise.all([
        cpApi.getUsageSummary(projectId).catch(() => null),
        cpApi.listGatewayRequests(projectId, { limit: 10 }).catch(() => null),
      ]);
      if (sumRes) setUsageSummary(sumRes.summary);
      if (reqRes) setRecentRequests(reqRes.requests);
    } catch {
      // non-fatal
    } finally {
      setUsageLoading(false);
    }
  }, [projectId]);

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

      // Populate settings form
      setSettingsName(projRes.project.name);
      setSettingsType(projRes.project.projectType || 'Custom');
      setSettingsWebsiteUrl(projRes.project.websiteUrl || '');
      setSettingsDescription(projRes.project.description || '');
      setSettingsRpmLimit(projRes.project.rpmLimit || 60);

      // Attempt playground token for snippets
      if (keysRes.keys.length > 0) {
        cpApi
          .getPlaygroundToken(projectId, keysRes.keys[0]?.id)
          .then((tok) => {
            if (tok?.token) setActiveTokenSnippet(tok.token);
          })
          .catch(() => undefined);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project details.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (!authLoading && authenticated && projectId) {
      void loadData();
      void loadUsageAndRequests();
    }
  }, [authLoading, authenticated, projectId, loadData, loadUsageAndRequests]);

  useEffect(() => {
    if (activeTab === 'settings' && projectId) {
      void loadAuditLogs();
    } else if (activeTab === 'usage' && projectId) {
      void loadUsageAndRequests();
    }
  }, [activeTab, projectId, loadAuditLogs, loadUsageAndRequests]);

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
      setActiveTokenSnippet(res.plaintextKey);
      setCopiedSecret(false);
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
      setActiveTokenSnippet(res.plaintextKey);
      setCopiedSecret(false);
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
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2500);
    } catch {
      setCopiedSecret(false);
    }
  };

  // Bulk Credentials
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

  // Bulk Groups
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

  // Credentials Single Actions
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

  // Groups Single Actions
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

  // Settings Save Handler
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !project) return;
    setSavingSettings(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await cpApi.updateProject(projectId, {
        name: settingsName.trim(),
        projectType: settingsType,
        websiteUrl: settingsWebsiteUrl.trim() || null,
        description: settingsDescription.trim() || undefined,
        rpmLimit: settingsRpmLimit,
      });
      setProject(res.project);
      setSuccessMsg('Project settings updated successfully.');
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update project settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const getOrigin = () => {
    if (typeof window !== 'undefined' && window.location.origin) {
      return window.location.origin;
    }
    return 'https://api.nova.ai';
  };

  const activeKeys = keys.filter((k) => k.status === 'active');
  const hasSavedApiKey = activeKeys.length > 0;
  const effectiveKeyToken = activeTokenSnippet || activeKeys[0]?.maskedKey || 'nova_pk_live_your_project_key';

  // Code Snippet Generator
  const getCodeSnippet = (lang: 'curl' | 'js' | 'python') => {
    const origin = getOrigin();
    if (lang === 'curl') {
      return `curl ${origin}/v1/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${effectiveKeyToken}" \\
  -d '{
    "model": "auto",
    "messages": [
      {"role": "system", "content": "You are a helpful AI assistant."},
      {"role": "user", "content": "Hello NOVA AI API HUB!"}
    ],
    "temperature": 0.7,
    "stream": true
  }'`;
    }
    if (lang === 'js') {
      return `import OpenAI from 'openai';

// Point OpenAI official SDK to NOVA AI API HUB
const client = new OpenAI({
  baseURL: '${origin}/v1',
  apiKey: '${effectiveKeyToken}',
});

async function main() {
  const stream = await client.chat.completions.create({
    model: 'auto',
    messages: [{ role: 'user', content: 'Hello NOVA AI!' }],
    stream: true,
  });

  for await (const chunk of stream) {
    process.stdout.write(chunk.choices[0]?.delta?.content || '');
  }
}

main();`;
    }
    return `from openai import OpenAI

# Point OpenAI official Python SDK to NOVA AI API HUB
client = OpenAI(
    base_url="${origin}/v1",
    api_key="${effectiveKeyToken}"
)

stream = client.chat.completions.create(
    model="auto",
    messages=[{"role": "user", "content": "Hello NOVA AI!"}],
    stream=True
)

for chunk in stream:
    if chunk.choices[0].delta.content is not None:
        print(chunk.choices[0].delta.content, end="", flush=True)`;
  };

  const handleCopySnippet = () => {
    void navigator.clipboard.writeText(getCodeSnippet(codeLanguage));
    setCopiedSnippet(true);
    setTimeout(() => setCopiedSnippet(false), 2000);
  };

  if (authLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[#1A73E8]" />
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-8 text-center backdrop-blur">
        <Lock className="mx-auto h-10 w-10 text-[#1A73E8]" />
        <h2 className="mt-4 text-xl font-semibold text-slate-900">Authentication Required</h2>
        <p className="mt-2 text-sm text-slate-600">
          Sign in to access your projects and manage API keys and provider credentials.
        </p>
        <button
          onClick={() => openAuthModal()}
          className="mt-6 rounded-xl bg-[#1A73E8] px-5 py-2.5 text-sm font-medium text-white shadow-lg shadow-black/20 hover:bg-[#67529D]"
        >
          Sign In
        </button>
      </div>
    );
  }

  const activeCredentials = credentials.filter((c) => c.status === 'active');
  const totalDiscoveredModels = credentials.reduce(
    (acc, c) => acc + (c.discoveredModels?.length || 0),
    0,
  );
  const successRate = usageSummary
    ? usageSummary.totalRequests > 0
      ? Math.round((usageSummary.successfulRequests / usageSummary.totalRequests) * 100)
      : 100
    : 100;

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb & Action Header */}
      <div>
        <Link
          to="/projects"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1A73E8] hover:text-[#1967D2] mb-2 transition"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Projects
        </Link>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
                {project ? project.name : 'Loading project...'}
                {project && (
                  <button
                    onClick={() => setIsRenameOpen(true)}
                    title="Rename Project"
                    data-testid="project-title-rename-btn"
                    className="rounded-lg p-1 text-slate-600 hover:text-[#1A73E8] hover:bg-[#F8F9FA] transition"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                )}
              </h1>
              {project?.projectType && (
                <span className="rounded-md border border-[#D2E3FC] bg-[#E8F0FE] px-2.5 py-0.5 text-xs font-semibold text-[#1967D2]">
                  {project.projectType}
                </span>
              )}
              {project && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    project.status === 'active' ? 'bg-emerald-50 text-emerald-700 border border-emerald-300 font-semibold shadow-2xs' : 'bg-slate-100 text-slate-600 border border-slate-200'
                  }`}
                >
                  {project.status}
                </span>
              )}
            </div>
            {project?.description && (
              <p className="mt-1 text-sm text-slate-600">{project.description}</p>
            )}
            {project?.websiteUrl && (
              <a
                href={project.websiteUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-[#1A73E8] hover:text-[#1967D2] transition font-mono"
              >
                <Globe className="h-3.5 w-3.5 text-[#1A73E8]" />
                {project.websiteUrl}
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              onClick={() => setIsRenameOpen(true)}
              title="Rename Project"
              data-testid="project-rename-action-btn"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition"
            >
              <Pencil className="h-3.5 w-3.5 text-[#1A73E8]" />
              Rename
            </button>
            <button
              onClick={() => setIsCloneOpen(true)}
              title="Clone Project"
              data-testid="project-clone-action-btn"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition"
            >
              <Copy className="h-3.5 w-3.5 text-[#1A73E8]" />
              Clone
            </button>
            <button
              onClick={() => setIsExportOpen(true)}
              title="Export Configuration"
              data-testid="project-export-action-btn"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition"
            >
              <Download className="h-3.5 w-3.5 text-[#1A73E8]" />
              Export
            </button>
            <button
              onClick={() => setIsImportOpen(true)}
              title="Import Configuration"
              data-testid="project-import-action-btn"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition"
            >
              <Upload className="h-3.5 w-3.5 text-[#1A73E8]" />
              Import
            </button>
            <button
              onClick={() => void loadData()}
              disabled={loading}
              title="Refresh Data"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={() => setIsDeleteOpen(true)}
              title="Delete Project"
              data-testid="project-delete-action-btn"
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 shadow-2xs transition"
            >
              <Trash2 className="h-3.5 w-3.5 text-rose-600" />
              Delete Project
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 flex items-start gap-3">
          <AlertCircle className="h-5 w-5 shrink-0 mt-0.5 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 flex items-start gap-3">
          <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* 6 Workspace Tabs Navigation */}
      <div className="border-b border-[#DADCE0]">
        <nav className="flex space-x-1 sm:space-x-3 overflow-x-auto pb-px scrollbar-none" aria-label="Tabs">
          <button
            onClick={() => switchTab('overview')}
            className={`flex items-center gap-1.5 border-b-2 py-2.5 px-3 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              activeTab === 'overview'
                ? 'border-[#1A73E8] text-[#1967D2] font-semibold'
                : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            <Activity className="h-4 w-4" />
            Overview
          </button>

          <button
            onClick={() => switchTab('api')}
            className={`flex items-center gap-1.5 border-b-2 py-2.5 px-3 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              activeTab === 'api'
                ? 'border-[#1A73E8] text-[#1967D2] font-semibold'
                : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            <Code2 className="h-4 w-4" />
            Project API
            <span className="rounded-full bg-[#E8F0FE] px-2 py-0.5 text-[10px] font-semibold text-[#1967D2]">
              {keys.length}
            </span>
          </button>

          <button
            onClick={() => switchTab('pool')}
            className={`flex items-center gap-1.5 border-b-2 py-2.5 px-3 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              activeTab === 'pool'
                ? 'border-[#1A73E8] text-[#1967D2] font-semibold'
                : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            <Shield className="h-4 w-4" />
            Provider Pool
            <span className="rounded-full bg-[#E8F0FE] px-2 py-0.5 text-[10px] font-semibold text-[#1967D2]">
              {credentials.length}
            </span>
          </button>

          <button
            onClick={() => switchTab('chat')}
            className={`flex items-center gap-1.5 border-b-2 py-2.5 px-3 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              activeTab === 'chat'
                ? 'border-[#1A73E8] text-[#1967D2] font-semibold'
                : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            <MessageSquare className="h-4 w-4" />
            Project Chat
            <span className="rounded-md bg-[#1A73E8] px-1.5 py-0.5 text-[10px] text-white font-medium">
              Live SSE
            </span>
          </button>

          <button
            onClick={() => switchTab('usage')}
            className={`flex items-center gap-1.5 border-b-2 py-2.5 px-3 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              activeTab === 'usage'
                ? 'border-[#1A73E8] text-[#1967D2] font-semibold'
                : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            <BarChart3 className="h-4 w-4" />
            Usage &amp; Logs
          </button>

          <button
            onClick={() => switchTab('settings')}
            data-testid="tab-audit-logs"
            className={`flex items-center gap-1.5 border-b-2 py-2.5 px-3 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              activeTab === 'settings'
                ? 'border-[#1A73E8] text-[#1967D2] font-semibold'
                : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            <Settings className="h-4 w-4" />
            Settings &amp; Audit
          </button>
        </nav>
      </div>

      {/* ======================================================== */}
      {/* TAB 1: OVERVIEW                                          */}
      {/* ======================================================== */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Quick Actions Bar */}
          <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => switchTab('chat')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1A73E8] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#67529D] transition shadow-sm"
              >
                <MessageSquare className="h-3.5 w-3.5" /> Open Chat
              </button>
              <Link
                to={`/playground?project=${projectId}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition"
              >
                <Terminal className="h-3.5 w-3.5 text-[#1A73E8]" /> Test API (Playground)
              </Link>
              {keys[0] && (
                <button
                  type="button"
                  onClick={() => keys[0] && handleCopyKeyOrToken(keys[0].id, keys[0].maskedKey)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition"
                >
                  {keys[0] && copiedId === keys[0].id ? (
                    <Check className="h-3.5 w-3.5 text-[#1E8E3E]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-[#1A73E8]" />
                  )}
                  {keys[0] && copiedId === keys[0].id ? 'Key Copied!' : 'Copy API Key'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  switchTab('pool');
                  setIsAddCredentialOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition"
              >
                <Plus className="h-3.5 w-3.5 text-[#1A73E8]" /> Add Provider
              </button>
              {project?.websiteUrl && (
                <a
                  href={project.websiteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition"
                >
                  <Globe className="h-3.5 w-3.5 text-[#1A73E8]" /> Open Website
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>

            <span className="text-xs text-slate-500 font-mono">
              ID: {projectId?.slice(0, 8)}...
            </span>
          </div>

          {/* 4 Compact Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-4">
              <div className="flex items-center justify-between text-slate-600 font-medium text-xs">
                <span>Connected Providers</span>
                <Shield className="h-4 w-4 text-[#1A73E8]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono">
                {activeCredentials.length}
                <span className="text-xs font-normal text-slate-500 ml-1.5">
                  / {credentials.length} total
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {activeCredentials.length > 0 ? (
                  <span className="text-emerald-700 font-semibold">Vault pool operational</span>
                ) : (
                  <span className="text-amber-800 font-semibold">No active upstream keys</span>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-4">
              <div className="flex items-center justify-between text-slate-600 font-medium text-xs">
                <span>Available Models</span>
                <Cpu className="h-4 w-4 text-[#1A73E8]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono">
                {totalDiscoveredModels > 0 ? totalDiscoveredModels : '3+'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                OpenAI, Gemini &amp; Groq pool
              </div>
            </div>

            <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-4">
              <div className="flex items-center justify-between text-slate-600 font-medium text-xs">
                <span>Total Requests</span>
                <Activity className="h-4 w-4 text-[#1A73E8]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono">
                {usageSummary ? usageSummary.totalRequests.toLocaleString() : '0'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Success rate:{' '}
                <span className="text-emerald-700 font-bold">{successRate}%</span>
              </div>
            </div>

            <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-4">
              <div className="flex items-center justify-between text-slate-600 font-medium text-xs">
                <span>Project API Status</span>
                <CheckCircle2 className="h-4 w-4 text-[#1E8E3E]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-emerald-700 font-mono">
                {keys.length > 0 ? 'Ready' : 'Setup Needed'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {keys.length} active key(s) issued
              </div>
            </div>
          </div>

          {/* Provider Pool Summary & Quick Snippet Preview */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Provider Pool Preview (7 cols) */}
            <div className="lg:col-span-7 rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[#DADCE0] pb-3">
                <div className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-[#1A73E8]" />
                  <h2 className="text-sm font-semibold text-slate-900">Active Provider Credentials</h2>
                </div>
                <button
                  type="button"
                  onClick={() => switchTab('pool')}
                  className="text-xs font-semibold text-[#1A73E8] hover:text-[#1967D2] transition flex items-center gap-1"
                >
                  Manage Pool &rarr;
                </button>
              </div>

              {credentials.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-600">
                  No upstream provider credentials connected yet.
                  <div className="mt-2">
                    <button
                      type="button"
                      onClick={() => {
                        switchTab('pool');
                        setIsAddCredentialOpen(true);
                      }}
                      className="text-[#1A73E8] font-bold hover:underline"
                    >
                      + Add Google Gemini, OpenAI, or Groq Key
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {credentials.slice(0, 4).map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between rounded-xl border border-[#DADCE0] bg-[#F0EBF9]/60 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-3">
                        <span className="font-semibold text-slate-900">{c.label}</span>
                        <span className="rounded bg-[#E8F0FE] px-2 py-0.5 text-[10px] font-mono text-[#1967D2] font-medium">
                          {c.providerDisplayName}
                        </span>
                        <span className="font-mono text-slate-600 text-[11px]">{c.keyMask}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <HealthStatusBadge
                          status={c.healthStatus}
                          latencyMs={c.healthLatencyMs}
                          failureReason={c.lastFailureReason}
                        />
                      </div>
                    </div>
                  ))}
                  {credentials.length > 4 && (
                    <p className="text-center text-xs text-slate-600 pt-1">
                      + {credentials.length - 4} more credentials in pool
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Right: One Common API Snapshot (5 cols) */}
            <div className="lg:col-span-5 rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[#DADCE0] pb-3">
                <div className="flex items-center gap-2">
                  <Code2 className="h-4 w-4 text-[#1A73E8]" />
                  <h2 className="text-sm font-semibold text-slate-900">One Project API</h2>
                </div>
                <button
                  type="button"
                  onClick={() => switchTab('api')}
                  className="text-xs font-semibold text-[#1A73E8] hover:text-[#1967D2] transition flex items-center gap-1"
                >
                  Full API Docs &rarr;
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-900 p-3 text-xs font-mono space-y-1">
                <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">
                  {hasSavedApiKey ? 'Gateway Endpoint' : 'API Key Required'}
                </div>
                <div className={`font-medium truncate ${hasSavedApiKey ? 'text-emerald-400 select-all' : 'text-slate-300'}`}>
                  {hasSavedApiKey
                    ? `POST ${getOrigin()}/v1/chat/completions`
                    : 'Issue a Project API Key to unlock your Gateway endpoint'}
                </div>
              </div>

              <div className="text-xs text-slate-600 leading-relaxed">
                One unified endpoint powering your chatbots, websites, and apps. Automatic fallback between multiple credentials.
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => switchTab('chat')}
                  className="flex-1 rounded-xl border border-slate-300 bg-white py-2 text-center text-xs font-semibold text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition"
                >
                  Test in Chat
                </button>
                <button
                  type="button"
                  onClick={() => switchTab('api')}
                  className="flex-1 rounded-xl border border-[#DADCE0] bg-[#FFFFFF] py-2 text-center text-xs font-semibold text-[#1A73E8] hover:bg-[#E8F0FE] transition"
                >
                  {hasSavedApiKey ? 'Manage & Copy Key' : '+ Create API Key'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 2: PROJECT API                                       */}
      {/* ======================================================== */}
      {activeTab === 'api' && (
        <div className="space-y-6">
          {/* One Common API Info Banner */}
          <div className="rounded-2xl border border-[#1A73E8]/30 bg-[#F0EBF9]/60 p-5 space-y-2">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
              <Sparkles className="h-4 w-4 text-[#1A73E8]" />
              One Common API for {project?.name}
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              Every project provides one common API. Behind this endpoint, NOVA routes requests to your pool of Gemini, OpenAI, or Groq credentials. You never have to re-deploy your website or app when provider keys rotate or fail.
            </p>
          </div>

          {/* Issue Key Card (Always first so users can create & save a key immediately) */}
          <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-5">
            <h2 className="text-sm font-semibold text-slate-900">Issue New Project API Key</h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Create and save a Project API Key to authenticate external apps and unlock copyable endpoint snippets.
            </p>
            <form onSubmit={handleCreateKey} className="mt-3 flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                data-testid="new-key-name-input"
                placeholder="Key label (e.g. backend-production-service)"
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs"
                required
              />
              <select
                value={newKeyEnv}
                onChange={(e) => setNewKeyEnv(e.target.value as 'live' | 'test')}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs cursor-pointer"
              >
                <option value="live">Live (nova_pk_live_...)</option>
                <option value="test">Test (nova_pk_test_...)</option>
              </select>
              <button
                type="submit"
                data-testid="issue-key-submit-btn"
                disabled={!newKeyName.trim()}
                className="flex items-center justify-center gap-2 rounded-xl bg-[#1A73E8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1765CC] disabled:opacity-50 transition cursor-pointer shadow-sm"
              >
                <Plus className="h-4 w-4" /> Generate Key
              </button>
            </form>
          </div>

          {/* Secret Reveal Banner */}
          {revealedSecret && (
            <div data-testid="one-time-key-reveal" className="rounded-2xl border border-emerald-300 bg-emerald-50 p-5">
              <div className="flex items-center gap-2 text-emerald-800 font-semibold text-sm">
                <Check className="h-4 w-4 text-emerald-600" /> New NOVA Project API Key Created
              </div>
              <p className="mt-1 text-xs text-slate-700">
                Copy this key now. For your security, it will{' '}
                <strong className="text-slate-900 font-bold">never be displayed again</strong>.
              </p>
              <div className="mt-3 flex items-center gap-2">
                <code
                  data-testid="revealed-plaintext-key"
                  className="flex-1 rounded-xl border border-emerald-200 bg-white px-3.5 py-2 font-mono text-xs text-emerald-800 font-bold select-all overflow-x-auto"
                >
                  {revealedSecret}
                </code>
                <button
                  onClick={handleCopySecret}
                  className="flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 transition"
                >
                  {copiedSecret ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedSecret ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}

          {/* Copyable Endpoint & SDK Snippets — shown ONLY when at least 1 active API Key is saved */}
          {hasSavedApiKey || revealedSecret ? (
            <>
              {/* Unified Endpoint Display */}
              <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Project API Endpoint</h2>
                    <p className="text-xs text-slate-600">OpenAI-compatible chat completions endpoint</p>
                  </div>
                  <span className="rounded-md border border-[#1A73E8]/30 bg-[#F0EBF9] px-2 py-0.5 text-[11px] font-mono text-slate-700 self-start sm:self-auto">
                    POST /v1/chat/completions
                  </span>
                </div>

                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-900 p-2.5 font-mono text-xs">
                  <span className="text-slate-400 select-none font-semibold">POST</span>
                  <span className="flex-1 text-slate-100 truncate select-all">
                    {getOrigin()}/v1/chat/completions
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyText(`${getOrigin()}/v1/chat/completions`, 'endpoint')}
                    className="rounded-lg p-1 text-slate-400 hover:text-white transition"
                    title="Copy Endpoint"
                  >
                    {copiedId === 'endpoint' ? (
                      <Check className="h-3.5 w-3.5 text-[#1E8E3E]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {/* Interactive Code Integration Snippets */}
              <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#DADCE0] pb-3">
                  <div className="flex items-center gap-2">
                    <Terminal className="h-4 w-4 text-[#1A73E8]" />
                    <h2 className="text-sm font-semibold text-slate-900">SDK &amp; Integration Examples</h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5">
                      {(['curl', 'js', 'python'] as const).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => setCodeLanguage(lang)}
                          className={`rounded-lg px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                            codeLanguage === lang
                              ? 'bg-[#1A73E8] text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {lang === 'curl' ? 'cURL' : lang === 'js' ? 'Node.js (OpenAI)' : 'Python (OpenAI)'}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={handleCopySnippet}
                      className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition cursor-pointer"
                    >
                      {copiedSnippet ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedSnippet ? 'Copied!' : 'Copy Code'}
                    </button>
                  </div>
                </div>

                <pre className="rounded-xl border border-slate-800 bg-slate-900 p-4 font-mono text-xs text-slate-100 overflow-x-auto leading-relaxed select-all">
                  {getCodeSnippet(codeLanguage)}
                </pre>
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-dashed border-[#DADCE0] bg-[#FFFFFF] p-6 text-center text-xs text-slate-600">
              No saved API Key yet. Generate and save a Project API Key above to unlock your copyable Gateway Endpoint and SDK code snippets.
            </div>
          )}

          {/* Keys Table */}
          <div className="overflow-hidden rounded-2xl border border-[#DADCE0] bg-[#FFFFFF]">
            <div className="px-5 py-4 border-b border-[#DADCE0] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Project API Keys ({keys.length})</h2>
              <span className="text-xs text-slate-600">Stored as cryptographic hashes</span>
            </div>
            {keys.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-600">
                No keys generated yet. Issue a key above to authenticate your application with the gateway.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F0EBF9]/40 text-slate-700 font-semibold border-b border-[#DADCE0]">
                    <tr>
                      <th className="py-3 px-4">Label</th>
                      <th className="py-3 px-4">Masked Key</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Created</th>
                      <th className="py-3 px-4">Last Used</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {keys.map((k) => (
                      <tr key={k.id} className="hover:bg-[#F0EBF9]/30 transition">
                        <td className="py-3.5 px-4 font-medium text-slate-900">{k.name}</td>
                        <td className="py-3.5 px-4 font-mono text-slate-800">
                          <div className="flex items-center gap-2">
                            <span>{k.maskedKey}</span>
                            {k.status === 'active' && (
                              <button
                                type="button"
                                onClick={() => void handleCopyKeyOrToken(k.id, k.maskedKey)}
                                title="Copy API Key"
                                className="rounded p-1 text-slate-600 hover:text-[#1A73E8] hover:bg-[#E8F0FE] transition"
                              >
                                {copiedId === k.id ? (
                                  <Check className="h-3.5 w-3.5 text-[#1E8E3E]" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              k.status === 'active'
                                ? 'bg-[#E6F4EA] text-[#1E8E3E] border border-[#CEEAD6]'
                                : 'bg-[#FCE8E6] text-[#D93025] border border-[#FAD2CF]'
                            }`}
                          >
                            {k.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-slate-600">
                          {new Date(k.createdAt).toLocaleDateString()}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600">
                          {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}
                        </td>
                        <td className="py-3.5 px-4 text-right space-x-2">
                          {k.status === 'active' && (
                            <>
                              <button
                                onClick={() => handleRotateKey(k.id)}
                                title="Rotate Key"
                                className="rounded-lg p-1 text-slate-600 hover:bg-[#F0EBF9] hover:text-[#1A73E8] transition"
                              >
                                <RefreshCw className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => handleRevokeKey(k.id)}
                                title="Revoke Key"
                                className="rounded-lg p-1 text-slate-600 hover:bg-[#F0EBF9] hover:text-[#D93025] transition"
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

      {/* ======================================================== */}
      {/* TAB 3: PROVIDER POOL                                     */}
      {/* ======================================================== */}
      {activeTab === 'pool' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Provider Credentials Vault</h2>
              <p className="text-xs text-slate-600">
                Encrypted storage for upstream AI keys (OpenAI, Gemini, Groq) with intelligent health routing.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsCreateGroupOpen(true)}
                className="flex items-center gap-1.5 rounded-xl border border-[#DADCE0] border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition"
              >
                <Plus className="h-3.5 w-3.5" /> Create Group
              </button>
              <button
                onClick={() => setIsAddCredentialOpen(true)}
                className="flex items-center gap-2 rounded-xl bg-[#1A73E8] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#67529D] transition"
              >
                <Plus className="h-4 w-4" /> Add Credential
              </button>
            </div>
          </div>

          {/* Bulk credentials action bar */}
          {selectedCredIds.length > 0 && (
            <div className="flex items-center justify-between rounded-xl border border-[#1A73E8]/30 bg-[#F0EBF9]/80 px-4 py-2 text-xs">
              <span className="font-medium text-slate-900">
                {selectedCredIds.length} credential(s) selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleBulkCredentialAction('enable')}
                  disabled={bulkProcessing}
                  data-testid="bulk-enable-creds-btn"
                  className="rounded-lg bg-emerald-600 px-3 py-1 font-medium text-slate-900 hover:bg-emerald-500 disabled:opacity-50"
                >
                  Enable Selected
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkCredentialAction('disable')}
                  disabled={bulkProcessing}
                  data-testid="bulk-disable-creds-btn"
                  className="rounded-lg bg-[#F8F9FA] px-3 py-1 font-medium text-slate-700 hover:bg-slate-700 disabled:opacity-50"
                >
                  Disable Selected
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedCredIds([])}
                  className="text-slate-600 hover:text-white"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* Credentials Vault Table */}
          <div className="overflow-hidden rounded-2xl border border-[#DADCE0] bg-[#FFFFFF]">
            {credentials.length === 0 ? (
              <div className="p-12 text-center">
                <Shield className="mx-auto h-10 w-10 text-[#1A73E8]" />
                <h3 className="mt-4 text-sm font-medium text-slate-900">No credentials in vault</h3>
                <p className="mt-1 text-xs text-slate-600">
                  Add an upstream provider API key (such as Google Gemini) to get started.
                </p>
                <button
                  onClick={() => setIsAddCredentialOpen(true)}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#1A73E8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#67529D] transition"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Credential
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F0EBF9]/40 text-slate-700 font-semibold border-b border-[#DADCE0]">
                    <tr>
                      <th className="py-3 px-3 w-8">
                        <input
                          type="checkbox"
                          checked={
                            credentials.length > 0 && selectedCredIds.length === credentials.length
                          }
                          onChange={handleToggleSelectAllCreds}
                          className="h-3.5 w-3.5 rounded border-[#DADCE0] bg-white text-[#1A73E8] focus:ring-[#1A73E8]"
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
                  <tbody className="divide-y divide-white/[0.06]">
                    {credentials.map((c) => (
                      <tr key={c.id} className="hover:bg-[#F0EBF9]/20 transition">
                        <td className="py-3.5 px-3">
                          <input
                            type="checkbox"
                            checked={selectedCredIds.includes(c.id)}
                            onChange={() => handleToggleCredSelect(c.id)}
                            className="h-3.5 w-3.5 rounded border-[#DADCE0] bg-white text-[#1A73E8] focus:ring-[#1A73E8]"
                          />
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-slate-900">{c.label}</div>
                          <div className="text-[11px] text-slate-500">
                            {c.providerDisplayName}{' '}
                            {c.quotaScopeTag && (
                              <span className="text-slate-600">&bull; {c.quotaScopeTag}</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-slate-800">
                          <div className="flex items-center gap-2">
                            <span>{c.keyMask}</span>
                            <button
                              type="button"
                              onClick={() => handleCopyText(c.keyMask, c.id)}
                              title="Copy Key Mask"
                              className="rounded p-1 text-slate-600 hover:text-white hover:bg-[#F0EBF9] transition"
                            >
                              {copiedId === c.id ? (
                                <Check className="h-3.5 w-3.5 text-[#1E8E3E]" />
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
                                ? 'bg-[#E6F4EA] text-[#1E8E3E] border-[#CEEAD6] hover:bg-emerald-500/20'
                                : 'bg-[#F8F9FA] text-slate-600 border-[#DADCE0] hover:bg-slate-700'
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
                                ? 'bg-[#E6F4EA] text-[#1E8E3E] border-[#CEEAD6]'
                                : c.validationStatus === 'invalid'
                                ? 'bg-[#FCE8E6] text-[#D93025] border-[#FAD2CF]'
                                : c.validationStatus === 'error'
                                ? 'bg-amber-500/10 text-[#E37400] border-amber-500/20'
                                : 'bg-[#F8F9FA] text-slate-600 border-[#DADCE0]'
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
                              className="text-[10px] text-[#E37400]/80 truncate max-w-[140px] mt-0.5"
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
                              className="flex items-center gap-1 text-[11px] text-slate-600 hover:underline"
                            >
                              <Cpu className="h-3.5 w-3.5 text-[#1A73E8]" />
                              {c.discoveredModels.length} models
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-500">None</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 font-medium">v{c.secretVersion}</td>
                        <td className="py-3.5 px-4 text-right space-x-1.5">
                          <button
                            onClick={() => handleCheckCredentialHealth(c.id)}
                            disabled={checkingHealthId === c.id || c.status === 'disabled'}
                            title="Check health now"
                            className="rounded-lg p-1.5 text-slate-600 hover:bg-[#F0EBF9] hover:text-[#1A73E8] disabled:opacity-50 transition"
                          >
                            <Activity
                              className={`h-4 w-4 ${checkingHealthId === c.id ? 'animate-spin text-slate-900' : ''}`}
                            />
                          </button>
                          <button
                            onClick={() => setSelectedCredentialForHealth(c)}
                            title="View health check history"
                            className="rounded-lg p-1.5 text-slate-600 hover:bg-[#F0EBF9] hover:text-[#1A73E8] transition"
                          >
                            <Clock className="h-4 w-4" />
                          </button>
                          {c.providerSlug === 'gemini' && (
                            <button
                              onClick={() => handleValidateCredential(c.id)}
                              disabled={validatingId === c.id}
                              title="Re-validate with upstream provider"
                              className="rounded-lg p-1.5 text-slate-600 hover:bg-[#F0EBF9] hover:text-[#1A73E8] disabled:opacity-50 transition"
                            >
                              <ShieldCheck
                                className={`h-4 w-4 ${validatingId === c.id ? 'animate-spin' : ''}`}
                              />
                            </button>
                          )}
                          <button
                            onClick={() => setSelectedCredentialForRotate(c)}
                            title="Rewrite / Replace API Key"
                            className="rounded-lg p-1.5 text-slate-600 hover:bg-[#F0EBF9] hover:text-[#1A73E8] transition"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => handleDeleteCredential(c.id)}
                            title="Delete Credential"
                            className="rounded-lg p-1.5 text-slate-600 hover:bg-[#F0EBF9] hover:text-[#D93025] transition"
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

          {/* API Groups & Routing Policies */}
          <div className="space-y-4 pt-4 border-t border-[#DADCE0]">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">API Groups &amp; Routing Policies</h3>
                <p className="text-xs text-slate-600">
                  Pool credentials for weighted load balancing, automatic failover, and circuit breaker protection.
                </p>
              </div>
              {groups.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleSelectAllGroups}
                  className="text-xs text-slate-600 hover:text-white transition"
                >
                  {selectedGroupIds.length === groups.length ? 'Deselect All' : 'Select All'}
                </button>
              )}
            </div>

            {/* Bulk groups action bar */}
            {selectedGroupIds.length > 0 && (
              <div className="flex items-center justify-between rounded-xl border border-[#1A73E8]/30 bg-[#F0EBF9]/80 px-4 py-2 text-xs">
                <span className="font-medium text-slate-900">
                  {selectedGroupIds.length} group(s) selected
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleBulkGroupAction('enable')}
                    disabled={bulkProcessing}
                    data-testid="bulk-enable-groups-btn"
                    className="rounded-lg bg-emerald-600 px-3 py-1 font-medium text-slate-900 hover:bg-emerald-500 disabled:opacity-50"
                  >
                    Enable Selected
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBulkGroupAction('disable')}
                    disabled={bulkProcessing}
                    data-testid="bulk-disable-groups-btn"
                    className="rounded-lg bg-[#F8F9FA] px-3 py-1 font-medium text-slate-700 hover:bg-slate-700 disabled:opacity-50"
                  >
                    Disable Selected
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedGroupIds([])}
                    className="text-slate-600 hover:text-white"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}

            {groups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-600">
                No API groups configured. NOVA gateway automatically uses direct routing across your active credentials.
              </div>
            ) : (
              <div className="space-y-3">
                {groups.map((g) => (
                  <div
                    key={g.id}
                    className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-4 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-[#DADCE0] pb-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedGroupIds.includes(g.id)}
                          onChange={() => handleToggleGroupSelect(g.id)}
                          className="h-3.5 w-3.5 rounded border-[#DADCE0] bg-white text-[#1A73E8] focus:ring-[#1A73E8]"
                        />
                        <span className="font-semibold text-slate-900 text-xs sm:text-sm">{g.name}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium border ${
                            g.composition === 'same_provider'
                              ? 'bg-[#F0EBF9] text-slate-700 border-[#1A73E8]/30'
                              : g.composition === 'mixed_provider'
                              ? 'bg-[#67529D] text-white border-[#1A73E8]/40'
                              : 'bg-[#F8F9FA] text-slate-600 border-[#DADCE0]'
                          }`}
                        >
                          {g.composition === 'same_provider'
                            ? 'Same-Provider'
                            : g.composition === 'mixed_provider'
                            ? 'Mixed-Provider'
                            : 'Empty Pool'}
                        </span>
                        <span className="rounded-full bg-[#F0EBF9] px-2 py-0.5 text-[10px] font-medium text-slate-700">
                          Tier {g.priorityTier} &bull; W: {g.weight}
                        </span>
                        <span className="rounded-full bg-[#E6F4EA] border border-[#CEEAD6] px-2 py-0.5 text-[10px] font-medium text-[#1E8E3E] capitalize">
                          {(g.routingStrategy || 'health_priority').replace('_', ' ')}
                        </span>
                        {g.failoverEnabled !== false && (
                          <span className="rounded-full bg-[#F0EBF9] border border-[#1A73E8]/30 px-2 py-0.5 text-[10px] font-medium text-slate-900">
                            Failover (max {g.maxFailoverAttempts ?? 3})
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 self-start sm:self-auto">
                        <button
                          onClick={() => setSelectedGroupForRouting(g)}
                          title="Routing & Failover Settings"
                          data-testid={`group-routing-settings-btn-${g.id}`}
                          className="flex items-center gap-1 rounded-lg border border-[#DADCE0] bg-[#F0EBF9] px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-[#67529D] hover:text-[#1A73E8] transition"
                        >
                          <GitMerge className="h-3 w-3 text-[#1A73E8]" /> Settings
                        </button>
                        <button
                          onClick={() => setSelectedGroupForAssign(g)}
                          className="flex items-center gap-1 rounded-lg border border-[#1A73E8]/30 bg-[#F0EBF9] px-2.5 py-1 text-xs font-medium text-slate-900 hover:bg-[#67529D] transition"
                        >
                          <Plus className="h-3 w-3" /> Assign
                        </button>
                        <button
                          onClick={() => handleDeleteGroup(g.id)}
                          className="rounded-lg p-1 text-slate-600 hover:bg-[#F0EBF9] hover:text-[#D93025] transition"
                          title="Delete Group"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Assigned Credentials */}
                    <div>
                      {g.assignedCredentials.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-[#DADCE0] p-2.5 text-center text-[11px] text-slate-500">
                          No credentials assigned yet. Click &ldquo;Assign&rdquo; to add a key to this pool.
                        </div>
                      ) : (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {g.assignedCredentials.map((c) => (
                            <div
                              key={c.assignmentId}
                              className="flex items-center justify-between rounded-xl border border-[#DADCE0] bg-[#F0EBF9]/40 p-2.5 text-xs"
                            >
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold text-slate-900">{c.label}</span>
                                  <span className="rounded bg-[#FFFFFF] px-1.5 py-0.5 text-[10px] text-slate-500">
                                    {c.providerDisplayName}
                                  </span>
                                </div>
                                <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                                  {c.keyMask} &bull; W: {c.weight}
                                </div>
                              </div>
                              <button
                                onClick={() => handleUnassignCredential(g.id, c.credentialId)}
                                className="rounded-lg p-1 text-slate-600 hover:bg-[#FFFFFF] hover:text-[#D93025] transition"
                                title="Unassign Credential"
                              >
                                <XCircle className="h-3.5 w-3.5" />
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
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 4: PROJECT CHAT                                      */}
      {/* ======================================================== */}
      {activeTab === 'chat' && projectId && project && (
        <div className="space-y-4">
          <ProjectChat
            projectId={projectId}
            projectName={project.name}
            credentials={credentials}
          />
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 5: USAGE & LOGS                                      */}
      {/* ======================================================== */}
      {activeTab === 'usage' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Project Usage &amp; Requests</h2>
              <p className="text-xs text-slate-600">
                Telemetry, request accounting, and execution logs for {project?.name}.
              </p>
            </div>
            <button
              onClick={() => void loadUsageAndRequests()}
              disabled={usageLoading}
              className="flex items-center gap-1.5 rounded-xl border border-[#DADCE0] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#F0EBF9] transition disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${usageLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {/* Usage Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-4">
              <span className="text-[10px] font-mono uppercase text-slate-500 font-semibold tracking-wider">Total Requests</span>
              <div className="mt-1 text-2xl font-bold font-mono text-slate-900">
                {usageSummary ? usageSummary.totalRequests.toLocaleString() : '0'}
              </div>
              <div className="mt-1 text-[11px] text-emerald-700 font-mono font-semibold">
                {usageSummary?.successfulRequests ?? 0} successful
              </div>
            </div>

            <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-4">
              <span className="text-[10px] font-mono uppercase text-slate-500 font-semibold tracking-wider">Success Rate</span>
              <div className="mt-1 text-2xl font-bold font-mono text-emerald-700">
                {successRate}%
              </div>
              <div className="mt-1 text-[11px] text-rose-700 font-mono font-semibold">
                {usageSummary?.failedRequests ?? 0} failed
              </div>
            </div>

            <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-4">
              <span className="text-[10px] font-mono uppercase text-slate-500 font-semibold tracking-wider">Total Tokens</span>
              <div className="mt-1 text-2xl font-bold font-mono text-slate-900">
                {usageSummary ? usageSummary.totalTokens.toLocaleString() : '0'}
              </div>
              <div className="mt-1 text-[11px] text-slate-600 font-mono font-medium">
                In: {usageSummary?.inputTokens ?? 0} | Out: {usageSummary?.outputTokens ?? 0}
              </div>
            </div>

            <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-4">
              <span className="text-[10px] font-mono uppercase text-slate-500 font-semibold tracking-wider">Avg Duration</span>
              <div className="mt-1 text-2xl font-bold font-mono text-slate-900">
                {usageSummary?.averageDurationMs ?? 0} ms
              </div>
              <div className="mt-1 text-[11px] text-slate-600 font-medium">Per chat completion</div>
            </div>
          </div>

          {/* Recent Gateway Requests Table */}
          <div className="overflow-hidden rounded-2xl border border-[#DADCE0] bg-[#FFFFFF]">
            <div className="px-5 py-4 border-b border-[#DADCE0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Recent Gateway Requests</h3>
              <Link
                to={`/requests?project=${projectId}`}
                className="text-xs text-slate-600 hover:text-[#1A73E8] transition"
              >
                View all requests &rarr;
              </Link>
            </div>

            {recentRequests.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-600">
                No gateway requests recorded for this project yet.
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={() => switchTab('chat')}
                    className="text-[#1A73E8] font-bold hover:underline"
                  >
                    Open Project Chat to make your first request
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-[#FAF8FE] text-slate-700 font-semibold border-b border-[#DADCE0]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      <th className="py-3 px-4 font-semibold">Provider</th>
                      <th className="py-3 px-4 font-semibold">Model</th>
                      <th className="py-3 px-4 font-semibold text-right">Duration</th>
                      <th className="py-3 px-4 font-semibold text-right">Tokens</th>
                      <th className="py-3 px-4 font-semibold">Stream</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recentRequests.map((r) => (
                      <tr key={r.id} className="hover:bg-[#FAF8FE] transition">
                        <td className="py-3 px-4">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              r.status === 'success'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {r.httpStatus} {r.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-800 uppercase font-medium">{r.providerSlug}</td>
                        <td className="py-3 px-4 text-slate-900 font-medium truncate max-w-[150px]">{r.resolvedModel}</td>
                        <td className="py-3 px-4 text-right text-slate-600">{r.durationMs}ms</td>
                        <td className="py-3 px-4 text-right text-slate-600">
                          {(r.inputTokens ?? 0) + (r.outputTokens ?? 0)}
                        </td>
                        <td className="py-3 px-4 text-slate-600">{r.isStreaming ? 'Yes' : 'No'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 6: SETTINGS & AUDIT                                  */}
      {/* ======================================================== */}
      {activeTab === 'settings' && (
        <div className="space-y-6">
          {/* Metadata Edit Form */}
          <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Project Information</h2>
            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-700 uppercase tracking-wider block mb-1.5">
                    Project Name *
                  </label>
                  <input
                    type="text"
                    value={settingsName}
                    onChange={(e) => setSettingsName(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 uppercase tracking-wider block mb-1.5">
                    Project Type
                  </label>
                  <select
                    value={settingsType}
                    onChange={(e) => setSettingsType(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs cursor-pointer"
                  >
                    <option value="Chatbot">Chatbot</option>
                    <option value="Website">Website</option>
                    <option value="Web Application">Web Application</option>
                    <option value="Mobile Application">Mobile Application</option>
                    <option value="API">API</option>
                    <option value="Custom">Custom</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 uppercase tracking-wider block mb-1.5">
                  Website URL (Optional)
                </label>
                <input
                  type="url"
                  placeholder="https://mywebsite.example"
                  value={settingsWebsiteUrl}
                  onChange={(e) => setSettingsWebsiteUrl(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 uppercase tracking-wider block mb-1.5">
                  Description
                </label>
                <textarea
                  rows={2}
                  placeholder="Brief description of this project and its AI application..."
                  value={settingsDescription}
                  onChange={(e) => setSettingsDescription(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs"
                />
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={savingSettings || !settingsName.trim()}
                  className="rounded-xl bg-[#1A73E8] px-5 py-2 text-xs font-semibold text-white hover:bg-[#67529D] disabled:opacity-50 transition shadow-sm"
                >
                  {savingSettings ? 'Saving Changes...' : 'Save Settings'}
                </button>
              </div>
            </form>
          </div>

          {/* Configuration Transfer */}
          <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-6 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Project Portability &amp; Backup</h3>
            <p className="text-xs text-slate-600">
              Export your routing topologies, provider group definitions, and project structure as JSON.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsExportOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition"
              >
                <Download className="h-3.5 w-3.5 text-[#1A73E8]" /> Export Configuration
              </button>
              <button
                type="button"
                onClick={() => setIsImportOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] shadow-2xs transition"
              >
                <Upload className="h-3.5 w-3.5 text-[#1A73E8]" /> Import Configuration
              </button>
            </div>
          </div>

          {/* Audit Logs Table */}
          <div className="overflow-hidden rounded-2xl border border-[#DADCE0] bg-[#FFFFFF]">
            <div className="px-5 py-4 border-b border-[#DADCE0] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Activity &amp; Change History</h3>
                <p className="text-xs text-slate-600">Immutable audit trail of project modifications.</p>
              </div>
              <button
                onClick={() => void loadAuditLogs()}
                disabled={auditLoading}
                className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] disabled:opacity-50 shadow-2xs transition"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
                Refresh Logs
              </button>
            </div>

            {auditLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-600">
                <History className="mx-auto h-8 w-8 text-[#1A73E8] mb-2" />
                {auditLoading ? 'Loading activity history...' : 'No activity records found for this project.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-[#F0EBF9]/40 text-slate-700 font-semibold border-b border-[#DADCE0]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Timestamp</th>
                      <th className="py-3 px-4 font-semibold">Action</th>
                      <th className="py-3 px-4 font-semibold">Resource</th>
                      <th className="py-3 px-4 font-semibold">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#F0EBF9]/20 transition">
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="py-3 px-4">
                          <span className="rounded-full bg-[#F0EBF9] border border-[#1A73E8]/30 px-2 py-0.5 text-[10px] text-slate-800">
                            {log.action}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-800">{log.resourceType}</td>
                        <td
                          className="py-3 px-4 text-[11px] text-slate-500 max-w-xs truncate"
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

          {/* Danger Zone */}
          <div className="rounded-2xl border border-[#FAD2CF] bg-rose-500/5 p-6 space-y-3">
            <h3 className="text-sm font-semibold text-[#D93025]">Danger Zone</h3>
            <p className="text-xs text-[#D93025]/80">
              Permanently delete this project, along with all associated API keys, group policies, and credentials assignments.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setIsDeleteOpen(true)}
                className="rounded-xl border border-rose-500/40 bg-[#FCE8E6] px-4 py-2 text-xs font-semibold text-[#D93025] hover:bg-rose-500/20 transition"
              >
                Delete This Project
              </button>
            </div>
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
            onRenamed={(updated) => {
              setProject(updated);
              setSettingsName(updated.name);
              setSettingsType(updated.projectType || 'Custom');
              setSettingsWebsiteUrl(updated.websiteUrl || '');
              setSettingsDescription(updated.description || '');
            }}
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
            existingCredentials={credentials}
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
