import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Cpu,
  KeyRound,
  Layers,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useUiMode } from '../../context/UiModeContext';
import {
  cpApi,
  type GatewayRequestItem,
  type ProjectHealthSummary,
  type ProjectItem,
  type UsageSummaryItem,
} from '../../lib/api';

export function OverviewPage() {
  const { authenticated, loading: authLoading } = useAuth();
  const { isSimple, isAdvanced, setMode } = useUiMode();
  const navigate = useNavigate();

  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [usage, setUsage] = useState<UsageSummaryItem | null>(null);
  const [recentRequests, setRecentRequests] = useState<GatewayRequestItem[]>([]);
  const [activeKeysCount, setActiveKeysCount] = useState<number>(0);
  const [activeCredsCount, setActiveCredsCount] = useState<number>(0);
  const [activeGroupsCount, setActiveGroupsCount] = useState<number>(0);
  const [healthSummary, setHealthSummary] = useState<ProjectHealthSummary | null>(null);
  const [loading, setLoading] = useState(false);

  // Load user's projects
  useEffect(() => {
    if (!authLoading && authenticated) {
      cpApi
        .listProjects()
        .then((res) => {
          setProjects(res.projects);
          if (res.projects.length > 0 && !selectedProjectId) {
            setSelectedProjectId(res.projects[0]!.id);
          }
        })
        .catch(() => undefined);
    }
  }, [authLoading, authenticated, selectedProjectId]);

  const loadProjectOverview = useCallback(async (projId: string) => {
    setLoading(true);
    try {
      const [usageRes, reqsRes, keysRes, credsRes, groupsRes, healthRes] = await Promise.all([
        cpApi.getUsageSummary(projId).catch(() => ({ summary: null })),
        cpApi.listGatewayRequests(projId, { limit: 5 }).catch(() => ({ requests: [], total: 0 })),
        cpApi.listProjectKeys(projId).catch(() => ({ keys: [] })),
        cpApi.listCredentials(projId).catch(() => ({ credentials: [] })),
        cpApi.listGroups(projId).catch(() => ({ groups: [] })),
        cpApi.getProjectHealthSummary(projId).catch(() => ({ summary: null })),
      ]);

      setUsage(usageRes.summary);
      setRecentRequests(reqsRes.requests);
      setActiveKeysCount(keysRes.keys.filter((k) => k.status === 'active').length);
      setActiveCredsCount(credsRes.credentials.filter((c) => c.status === 'active').length);
      setActiveGroupsCount(groupsRes.groups.filter((g) => g.isEnabled).length);
      setHealthSummary(healthRes.summary);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedProjectId) {
      void loadProjectOverview(selectedProjectId);
    }
  }, [selectedProjectId, loadProjectOverview]);

  if (projects.length === 0 && !loading) {
    return (
      <div className="py-16 text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 shadow-[0_0_25px_rgba(91, 110, 88,0.2)]">
          <Cpu className="h-8 w-8" />
        </div>
        <h2 className="mt-5 text-2xl font-bold tracking-tight text-white">Welcome to NOVA AI API HUB</h2>
        <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-slate-400">
          Create your first project to unlock multi-provider AI Gateway routing, API keys, and credential management.
        </p>
        <div className="mt-6">
          <button
            type="button"
            onClick={() => navigate('/projects?action=create')}
            className="inline-flex items-center gap-2 rounded-xl bg-[#5B6E58] px-5 py-2.5 text-xs font-semibold text-[#E9EAD4] transition hover:bg-[#6b8268] border border-[#8A9A83]/30 shadow-[0_0_15px_rgba(91,110,88,0.35)] active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" />
            Create Your First Project
          </button>
        </div>
      </div>
    );
  }

  const successRate =
    usage && usage.totalRequests > 0
      ? Math.round((usage.successfulRequests / usage.totalRequests) * 100)
      : 100;

  return (
    <div className="space-y-8">
      {/* Top Header & Project Switcher */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-white/[0.08] pb-6">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-white">Gateway Overview</h1>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-mono font-semibold text-emerald-400 border border-emerald-500/20">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Operational &bull; 99.995%
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Real-time infrastructure health, routing pools, and usage metrics across providers.
          </p>
        </div>

        {projects.length > 1 && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono uppercase text-slate-500">Project:</span>
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="rounded-xl border border-white/[0.1] bg-[#18201b] px-3 py-1.5 text-xs font-medium text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Simple Mode: Guided Onboarding Tracker */}
      {isSimple && (
        <div className="rounded-2xl border border-cyan-500/20 bg-gradient-to-br from-cyan-950/20 via-[#18201b] to-indigo-950/20 p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold uppercase tracking-wider text-cyan-400">
                <Sparkles className="h-3.5 w-3.5" />
                Quickstart Setup Tracker
              </div>
              <h2 className="mt-1 text-base font-bold text-white">4 Simple Steps to Your First AI Request</h2>
              <p className="mt-0.5 text-xs text-slate-400">
                NOVA unifies your AI models into a single gateway. Complete these steps to make your first request.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMode('advanced')}
              className="self-start sm:self-auto text-xs text-slate-400 hover:text-cyan-300 transition"
            >
              Want to manage multi-key failover pools? <span className="font-semibold text-cyan-400">Switch to Advanced Mode →</span>
            </button>
          </div>

          {/* Stepper Cards */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            {/* Step 1 */}
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono font-bold text-emerald-400 uppercase tracking-wider">Step 1</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              </div>
              <div className="mt-2 text-xs font-semibold text-white">Project Created</div>
              <p className="mt-1 text-[11px] text-slate-400">Active project ready.</p>
            </div>

            {/* Step 2 */}
            <div
              className={`rounded-xl border p-4 ${
                activeCredsCount > 0
                  ? 'border-emerald-500/30 bg-emerald-950/20'
                  : 'border-cyan-500/40 bg-cyan-950/30 shadow-[0_0_15px_rgba(91, 110, 88,0.15)]'
              }`}
            >
              <div className="flex items-center justify-between text-xs">
                <span
                  className={`font-mono font-bold uppercase tracking-wider ${
                    activeCredsCount > 0 ? 'text-emerald-400' : 'text-cyan-400'
                  }`}
                >
                  Step 2
                </span>
                {activeCredsCount > 0 ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <span className="rounded-full bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold text-cyan-300">
                    Next Action
                  </span>
                )}
              </div>
              <div className="mt-2 text-xs font-semibold text-white">Connect Provider</div>
              <p className="mt-1 text-[11px] text-slate-400">
                {activeCredsCount > 0
                  ? `${activeCredsCount} provider key in vault.`
                  : 'Add OpenAI, Gemini, or Groq key.'}
              </p>
              {activeCredsCount === 0 && (
                <Link
                  to={`/projects/${selectedProjectId}`}
                  className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-300 hover:text-cyan-200"
                >
                  Connect Key <ArrowRight className="h-3 w-3" />
                </Link>
              )}
            </div>

            {/* Step 3 */}
            <div
              className={`rounded-xl border p-4 ${
                activeKeysCount > 0
                  ? 'border-emerald-500/30 bg-emerald-950/20'
                  : 'border-white/[0.08] bg-[#161d19]'
              }`}
            >
              <div className="flex items-center justify-between text-xs">
                <span
                  className={`font-mono font-bold uppercase tracking-wider ${
                    activeKeysCount > 0 ? 'text-emerald-400' : 'text-slate-500'
                  }`}
                >
                  Step 3
                </span>
                {activeKeysCount > 0 ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <span className="text-[10px] text-slate-500 font-mono">Pending</span>
                )}
              </div>
              <div className="mt-2 text-xs font-semibold text-white">Create NOVA Key</div>
              <p className="mt-1 text-[11px] text-slate-400">
                {activeKeysCount > 0
                  ? `${activeKeysCount} client key active.`
                  : 'Issue your client API key.'}
              </p>
              {activeKeysCount === 0 && (
                <Link
                  to={`/projects/${selectedProjectId}`}
                  className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-300 hover:text-cyan-200"
                >
                  Issue Key <ArrowRight className="h-3 w-3" />
                </Link>
              )}
            </div>

            {/* Step 4 */}
            <div
              className={`rounded-xl border p-4 ${
                usage && usage.totalRequests > 0
                  ? 'border-emerald-500/30 bg-emerald-950/20'
                  : 'border-white/[0.08] bg-[#161d19]'
              }`}
            >
              <div className="flex items-center justify-between text-xs">
                <span
                  className={`font-mono font-bold uppercase tracking-wider ${
                    usage && usage.totalRequests > 0 ? 'text-emerald-400' : 'text-slate-500'
                  }`}
                >
                  Step 4
                </span>
                {usage && usage.totalRequests > 0 ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Play className="h-3.5 w-3.5 text-cyan-400" />
                )}
              </div>
              <div className="mt-2 text-xs font-semibold text-white">Test in Playground</div>
              <p className="mt-1 text-[11px] text-slate-400">
                {usage && usage.totalRequests > 0
                  ? `${usage.totalRequests} calls processed!`
                  : 'Send a live test prompt.'}
              </p>
              <Link
                to={`/playground?project=${selectedProjectId}`}
                className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-300 hover:text-cyan-200"
              >
                Open Playground <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Gateway Status Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5 transition hover:border-white/[0.15]">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">Provider Health</span>
            <Activity className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white capitalize">
              {healthSummary?.overallStatus === 'no_credentials' ? 'None' : (healthSummary?.overallStatus ?? 'Unknown')}
            </span>
            {healthSummary && (
              <span className="text-xs font-mono text-slate-500">
                {healthSummary.counts.healthy}/{healthSummary.counts.total} healthy
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400">Continuous Provider Probing</p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5 transition hover:border-white/[0.15]">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">Connected Providers</span>
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white font-mono">{activeCredsCount}</span>
            <span className="text-xs text-slate-500 font-mono">keys secured</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">AES-256-GCM Vault</p>
        </div>

        {isAdvanced ? (
          <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5 transition hover:border-white/[0.15]">
            <div className="flex items-center justify-between text-slate-400">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">Routing Pools</span>
              <Layers className="h-4 w-4 text-indigo-400" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-white font-mono">{activeGroupsCount}</span>
              <span className="text-xs text-slate-500 font-mono">API groups</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">Active Routing Groups</p>
          </div>
        ) : (
          <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5 transition hover:border-white/[0.15]">
            <div className="flex items-center justify-between text-slate-400">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">Quick Action</span>
              <Play className="h-4 w-4 text-cyan-400" />
            </div>
            <div className="mt-3">
              <Link
                to={`/playground?project=${selectedProjectId}`}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-400 hover:text-cyan-300"
              >
                Launch Playground <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
            <p className="mt-1 text-xs text-slate-400">Interactive live tester</p>
          </div>
        )}

        <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5 transition hover:border-white/[0.15]">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">NOVA Client Keys</span>
            <KeyRound className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white font-mono">{activeKeysCount}</span>
            <span className="text-xs text-slate-500 font-mono">active keys</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">Client Access</p>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">Total Requests</span>
          <div className="mt-2 text-2xl font-bold text-white font-mono">
            {usage?.totalRequests.toLocaleString() ?? '0'}
          </div>
          <span className="text-xs text-emerald-400 font-medium font-mono">{successRate}% success rate</span>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">Tokens Processed</span>
          <div className="mt-2 text-2xl font-bold text-white font-mono">
            {usage?.totalTokens ? usage.totalTokens.toLocaleString() : '0'}
          </div>
          <span className="text-xs text-slate-400 font-mono">
            {usage ? `${usage.inputTokens.toLocaleString()} in / ${usage.outputTokens.toLocaleString()} out` : 'No usage yet'}
          </span>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">Average Latency</span>
          <div className="mt-2 text-2xl font-bold text-white font-mono">
            {usage && usage.totalRequests > 0 ? `${usage.averageDurationMs} ms` : '—'}
          </div>
          <span className="text-xs text-slate-400">Round-trip gateway duration</span>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">Failed Probes / Errors</span>
          <div className="mt-2 text-2xl font-bold text-white font-mono">
            {usage?.failedRequests ?? 0}
          </div>
          <span className="text-xs text-slate-400">Upstream or client errors</span>
        </div>
      </div>

      {/* Quick Action Banner */}
      <div className="rounded-2xl border border-cyan-500/20 bg-gradient-to-r from-cyan-950/20 via-[#18201b] to-indigo-950/20 p-6 flex flex-col md:flex-row md:items-center justify-between gap-6 shadow-[0_0_20px_rgba(91, 110, 88,0.1)]">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Play className="h-4 w-4 text-cyan-400 fill-cyan-400/20" />
            Interactive API Playground
          </h3>
          <p className="mt-1 text-xs text-slate-300 max-w-xl">
            Test models, execute real-time streaming completions, inspect latency &amp; token usage, and generate production cURL and SDK code snippets.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            to={selectedProjectId ? `/projects/${selectedProjectId}` : '/projects'}
            className="inline-flex items-center gap-2 rounded-xl border border-white/[0.1] bg-slate-900/80 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition"
          >
            Manage Project
          </Link>
          <Link
            to={`/playground?project=${selectedProjectId}`}
            data-testid="overview-open-playground-btn"
            className="inline-flex items-center gap-2 rounded-xl bg-[#5B6E58] px-4 py-2 text-xs font-semibold text-[#E9EAD4] hover:bg-[#6b8268] border border-[#8A9A83]/30 transition shadow-[0_0_12px_rgba(91,110,88,0.35)]"
          >
            Open Playground
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* Recent Requests Section */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white">Recent Gateway Requests</h3>
            <p className="text-xs text-slate-400">Live request telemetry from the data-plane gateway.</p>
          </div>
          <Link
            to={`/requests?project=${selectedProjectId}`}
            className="text-xs font-semibold text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1"
          >
            View all requests
            <ArrowRight className="h-3 w-3" />
          </Link>
        </div>

        {recentRequests.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-white/[0.08] rounded-xl bg-[#121815]">
            <Activity className="h-7 w-7 text-slate-600 mx-auto" />
            <p className="mt-2 text-xs text-slate-400">No gateway requests recorded for this project yet.</p>
            <p className="text-[11px] text-slate-500 mt-1">
              Send your first request from the API Playground or external API client.
            </p>
            <Link
              to={`/playground?project=${selectedProjectId}`}
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-400 hover:underline"
            >
              Launch Playground <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/[0.06] bg-[#121815]">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="border-b border-white/[0.08] bg-[#151c17] text-[11px] font-mono font-semibold uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="py-2.5 px-4">Request ID</th>
                  <th className="py-2.5 px-4">Model</th>
                  <th className="py-2.5 px-4">Provider</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Duration</th>
                  <th className="py-2.5 px-4">Tokens</th>
                  <th className="py-2.5 px-4 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] font-mono text-xs">
                {recentRequests.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-800/20 transition">
                    <td className="py-3 px-4 text-cyan-300 truncate max-w-[120px]">{r.requestId}</td>
                    <td className="py-3 px-4 font-sans font-medium text-white">{r.requestedModel}</td>
                    <td className="py-3 px-4 uppercase text-[10px] text-slate-400">{r.providerSlug}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          r.status === 'success'
                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                            : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                        }`}
                      >
                        {r.httpStatus} {r.status}
                      </span>
                    </td>
                    <td className="py-3 px-4">{r.durationMs}ms</td>
                    <td className="py-3 px-4 text-slate-400">{r.totalTokens ?? '—'}</td>
                    <td className="py-3 px-4 text-right font-sans text-slate-500">
                      {new Date(r.createdAt).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
