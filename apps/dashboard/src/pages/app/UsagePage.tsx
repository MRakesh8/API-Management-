import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowDownToLine,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  Cpu,
  Filter,
  Layers,
  RefreshCw,
  TrendingUp,
  XCircle,
  Zap,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  cpApi,
  type AnalyticsFilterParams,
  type AnalyticsOverviewItem,
  type AnalyticsTrendItem,
  type ApiGroupAnalyticsItem,
  type ModelAnalyticsItem,
  type ProjectItem,
  type ProviderAnalyticsItem,
} from '../../lib/api';

export function UsagePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { authenticated, loading: authLoading } = useAuth();

  // Projects list
  const [projects, setProjects] = useState<ProjectItem[]>([]);

  // Filter state
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    searchParams.get('project') || 'all',
  );
  const [timeRange, setTimeRange] = useState<'24h' | '7d' | '30d'>(
    (searchParams.get('timeRange') as '24h' | '7d' | '30d') || '24h',
  );
  const [selectedProvider, setSelectedProvider] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'success' | 'error'>('all');

  // Analytics data state
  const [overview, setOverview] = useState<AnalyticsOverviewItem | null>(null);
  const [trends, setTrends] = useState<AnalyticsTrendItem[]>([]);
  const [providers, setProviders] = useState<ProviderAnalyticsItem[]>([]);
  const [models, setModels] = useState<ModelAnalyticsItem[]>([]);
  const [groups, setGroups] = useState<ApiGroupAnalyticsItem[]>([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Active tab for detailed tables
  const [activeTab, setActiveTab] = useState<'providers' | 'models' | 'groups' | 'latency'>('providers');

  // Load Projects
  useEffect(() => {
    if (!authLoading && authenticated) {
      cpApi
        .listProjects()
        .then((res) => {
          setProjects(res.projects);
        })
        .catch(() => undefined);
    }
  }, [authLoading, authenticated]);

  // Load All Analytics Data
  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const filters: AnalyticsFilterParams = {
        projectId: selectedProjectId !== 'all' ? selectedProjectId : undefined,
        timeRange,
        provider: selectedProvider !== 'all' ? selectedProvider : undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
      };

      const [overviewRes, trendsRes, providersRes, modelsRes, groupsRes] = await Promise.all([
        cpApi.getAnalyticsOverview(filters),
        cpApi.getAnalyticsTrends(filters),
        cpApi.getProviderAnalytics(filters),
        cpApi.getModelAnalytics(filters),
        cpApi.getApiGroupAnalytics(filters),
      ]);

      setOverview(overviewRes.overview);
      setTrends(trendsRes.trends);
      setProviders(providersRes.providers);
      setModels(modelsRes.models);
      setGroups(groupsRes.groups);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load analytics data.');
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId, timeRange, selectedProvider, statusFilter]);

  useEffect(() => {
    if (!authLoading && authenticated) {
      void loadAnalytics();
    }
  }, [authLoading, authenticated, loadAnalytics]);

  // Handle Export CSV
  const handleExportCsv = () => {
    const filters: AnalyticsFilterParams = {
      projectId: selectedProjectId !== 'all' ? selectedProjectId : undefined,
      timeRange,
      provider: selectedProvider !== 'all' ? selectedProvider : undefined,
      status: statusFilter !== 'all' ? statusFilter : undefined,
    };
    const exportUrl = cpApi.getExportAnalyticsUrl(filters);
    window.open(exportUrl, '_blank');
  };

  // Compute maximums for SVG trend chart normalization
  const maxTrendRequests = Math.max(...trends.map((t) => t.totalRequests), 1);
  const maxTrendTokens = Math.max(...trends.map((t) => t.totalTokens), 1);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <BarChart3 className="h-6 w-6 text-cyan-400" />
            Usage &amp; Analytics
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Real-time gateway request accounting, multi-provider latency analytics, and token usage intelligence.
          </p>
        </div>

        {/* Global Action Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-700 hover:text-white transition"
            title="Download RFC 4180 CSV export with formula injection protection"
          >
            <ArrowDownToLine className="h-3.5 w-3.5 text-emerald-400" />
            Export CSV
          </button>

          <button
            type="button"
            onClick={() => void loadAnalytics()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:border-slate-700 hover:text-white transition disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filter Control Bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-800 bg-[#0c0e15] p-3 text-xs">
        <div className="flex items-center gap-1.5 text-slate-400 font-medium">
          <Filter className="h-3.5 w-3.5 text-cyan-400" />
          <span>Filters:</span>
        </div>

        {/* Project Selector */}
        <div className="flex items-center gap-1.5">
          <span className="text-slate-400">Project:</span>
          <select
            value={selectedProjectId}
            onChange={(e) => {
              setSelectedProjectId(e.target.value);
              setSearchParams((prev) => {
                if (e.target.value === 'all') prev.delete('project');
                else prev.set('project', e.target.value);
                return prev;
              });
            }}
            className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            <option value="all">All Projects (Tenant-Wide)</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        {/* Time Range Selector */}
        <div className="flex items-center gap-1.5">
          <Calendar className="h-3.5 w-3.5 text-slate-400" />
          <span className="text-slate-400">Time:</span>
          <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900 p-0.5">
            <button
              type="button"
              onClick={() => setTimeRange('24h')}
              className={`rounded px-2 py-0.5 text-xs font-medium transition ${
                timeRange === '24h' ? 'bg-cyan-500/20 text-cyan-300 font-semibold' : 'text-slate-400 hover:text-white'
              }`}
            >
              24h
            </button>
            <button
              type="button"
              onClick={() => setTimeRange('7d')}
              className={`rounded px-2 py-0.5 text-xs font-medium transition ${
                timeRange === '7d' ? 'bg-cyan-500/20 text-cyan-300 font-semibold' : 'text-slate-400 hover:text-white'
              }`}
            >
              7d
            </button>
            <button
              type="button"
              onClick={() => setTimeRange('30d')}
              className={`rounded px-2 py-0.5 text-xs font-medium transition ${
                timeRange === '30d' ? 'bg-cyan-500/20 text-cyan-300 font-semibold' : 'text-slate-400 hover:text-white'
              }`}
            >
              30d
            </button>
          </div>
        </div>

        {/* Provider Selector */}
        <div className="flex items-center gap-1.5">
          <Cpu className="h-3.5 w-3.5 text-slate-400" />
          <span className="text-slate-400">Provider:</span>
          <select
            value={selectedProvider}
            onChange={(e) => setSelectedProvider(e.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            <option value="all">All Providers</option>
            <option value="openai">OpenAI</option>
            <option value="groq">Groq</option>
            <option value="gemini">Google Gemini</option>
          </select>
        </div>

        {/* Status Selector */}
        <div className="flex items-center gap-1.5">
          <span className="text-slate-400">Status:</span>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'success' | 'error')}
            className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="success">Success Only (200 OK)</option>
            <option value="error">Errors Only (4xx / 5xx)</option>
          </select>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Feature A & C: Overview KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Total Requests & Success/Error Rate */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c0e15] p-5">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[10px] font-mono uppercase tracking-wider">Total Requests</span>
            <Activity className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white font-mono">
            {overview ? overview.totalRequests.toLocaleString() : '0'}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs font-mono">
            <span className="text-emerald-400 flex items-center gap-1">
              <CheckCircle2 className="h-3 w-3" />
              {overview?.successfulRequests ?? 0} OK
            </span>
            <span className="text-rose-400 flex items-center gap-1">
              <XCircle className="h-3 w-3" />
              {overview?.failedRequests ?? 0} Err
            </span>
          </div>
        </div>

        {/* Success Rate */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c0e15] p-5">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[10px] font-mono uppercase tracking-wider">Success Rate</span>
            <TrendingUp className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-400 font-mono">
            {overview ? `${overview.successRate}%` : '100%'}
          </div>
          <p className="mt-2 text-xs text-slate-400">
            Error rate: <span className="font-mono text-rose-400">{overview ? `${overview.errorRate}%` : '0%'}</span>
          </p>
        </div>

        {/* Total Tokens (Input / Output Breakdown) */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c0e15] p-5">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[10px] font-mono uppercase tracking-wider">Total Tokens</span>
            <Zap className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white font-mono">
            {overview ? overview.totalTokens.toLocaleString() : '0'}
          </div>
          <div className="mt-2 text-xs text-slate-400 font-mono flex justify-between">
            <span>In: {overview?.inputTokens.toLocaleString() ?? 0}</span>
            <span>Out: {overview?.outputTokens.toLocaleString() ?? 0}</span>
          </div>
        </div>

        {/* Latency Percentiles (Avg / P50 / P95 / P99) */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c0e15] p-5">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[10px] font-mono uppercase tracking-wider">Latency (P95 / Avg)</span>
            <Clock className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-indigo-400 font-mono">
            {overview && overview.totalRequests > 0 ? `${overview.latency.p95Ms} ms` : '—'}
          </div>
          <div className="mt-2 text-xs text-slate-400 font-mono flex justify-between">
            <span>Avg: {overview?.latency.averageMs ?? 0}ms</span>
            <span>P50: {overview?.latency.p50Ms ?? 0}ms</span>
            <span>P99: {overview?.latency.p99Ms ?? 0}ms</span>
          </div>
        </div>
      </div>

      {/* Feature A Token Availability Notice */}
      {overview && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-3.5 text-xs text-slate-300 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 shrink-0 text-cyan-400" />
            <span>
              <strong className="text-white">Token Accounting Coverage:</strong>{' '}
              {overview.requestsWithTokenData} requests recorded full token usage.{' '}
              {overview.requestsMissingTokenData > 0 && (
                <span className="text-amber-300">
                  ({overview.requestsMissingTokenData} requests have unmetered/unavailable token metrics due to early upstream errors or unmetered streaming).
                </span>
              )}
            </span>
          </div>
        </div>
      )}

      {/* Feature B: Request & Token Time-Series Trends */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Request Volume Trend Chart */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c0e15] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-white font-semibold text-sm">
              <Activity className="h-4 w-4 text-cyan-400" />
              Request Traffic Trend
            </div>
            <span className="text-xs text-slate-400">
              {timeRange === '24h' ? 'Hourly intervals' : 'Daily intervals'}
            </span>
          </div>

          {trends.length > 0 ? (
            <div className="space-y-2">
              <div className="h-44 flex items-end gap-1.5 pt-4">
                {trends.map((t, idx) => {
                  const reqHeightPct = Math.max(Math.round((t.totalRequests / maxTrendRequests) * 100), 4);
                  const successHeightPct = t.totalRequests > 0 ? Math.round((t.successfulRequests / t.totalRequests) * 100) : 100;

                  return (
                    <div
                      key={idx}
                      className="group relative flex-1 flex flex-col items-center h-full justify-end"
                      title={`${t.timestamp}: ${t.totalRequests} reqs (${t.successfulRequests} OK, ${t.failedRequests} err)`}
                    >
                      {/* Bar */}
                      <div
                        className="w-full rounded-t-sm transition-all bg-slate-800 hover:bg-slate-700 flex flex-col justify-end overflow-hidden"
                        style={{ height: `${reqHeightPct}%` }}
                      >
                        <div
                          className="w-full bg-cyan-500/80 transition-all"
                          style={{ height: `${successHeightPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* X-axis labels */}
              <div className="flex justify-between text-[10px] text-slate-500 font-mono pt-1 border-t border-slate-800">
                <span>{trends[0]?.timestamp.slice(5, 16)}</span>
                <span>{trends[Math.floor(trends.length / 2)]?.timestamp.slice(5, 16)}</span>
                <span>{trends[trends.length - 1]?.timestamp.slice(5, 16)}</span>
              </div>
            </div>
          ) : (
            <div className="py-12 text-center text-slate-500 text-xs">No traffic trend points in this window.</div>
          )}
        </div>

        {/* Token Usage Trend Chart */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0c0e15] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-white font-semibold text-sm">
              <Zap className="h-4 w-4 text-amber-400" />
              Token Consumption Trend
            </div>
            <span className="text-xs text-slate-400">Prompt vs Completion</span>
          </div>

          {trends.length > 0 ? (
            <div className="space-y-2">
              <div className="h-44 flex items-end gap-1.5 pt-4">
                {trends.map((t, idx) => {
                  const tokenHeightPct = Math.max(Math.round((t.totalTokens / maxTrendTokens) * 100), 4);
                  const inPct = t.totalTokens > 0 ? Math.round((t.inputTokens / t.totalTokens) * 100) : 50;

                  return (
                    <div
                      key={idx}
                      className="group relative flex-1 flex flex-col items-center h-full justify-end"
                      title={`${t.timestamp}: ${t.totalTokens.toLocaleString()} tokens (${t.inputTokens.toLocaleString()} in / ${t.outputTokens.toLocaleString()} out)`}
                    >
                      <div
                        className="w-full rounded-t-sm transition-all bg-slate-800 hover:bg-slate-700 flex flex-col justify-end overflow-hidden"
                        style={{ height: `${tokenHeightPct}%` }}
                      >
                        <div
                          className="w-full bg-amber-500/80 transition-all"
                          style={{ height: `${inPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* X-axis labels */}
              <div className="flex justify-between text-[10px] text-slate-500 font-mono pt-1 border-t border-slate-800">
                <span>{trends[0]?.timestamp.slice(5, 16)}</span>
                <span>{trends[Math.floor(trends.length / 2)]?.timestamp.slice(5, 16)}</span>
                <span>{trends[trends.length - 1]?.timestamp.slice(5, 16)}</span>
              </div>
            </div>
          ) : (
            <div className="py-12 text-center text-slate-500 text-xs">No token usage points in this window.</div>
          )}
        </div>
      </div>

      {/* Feature D, E, G: Deep Breakdown Tables & Latency Analytics */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0c0e15] p-6 space-y-5">
        {/* Tab Switcher */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('providers')}
              className={`flex items-center gap-2 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                activeTab === 'providers'
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              Providers ({providers.length})
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('models')}
              className={`flex items-center gap-2 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                activeTab === 'models'
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              Models ({models.length})
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('groups')}
              className={`flex items-center gap-2 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                activeTab === 'groups'
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              API Groups &amp; Failover ({groups.length})
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('latency')}
              className={`flex items-center gap-2 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                activeTab === 'latency'
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              Latency Percentiles
            </button>
          </div>
        </div>

        {/* Tab 1: Providers Breakdown */}
        {activeTab === 'providers' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="border-b border-slate-800 text-slate-400 uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="pb-3 font-semibold">Provider</th>
                  <th className="pb-3 font-semibold text-right">Requests</th>
                  <th className="pb-3 font-semibold text-right">Success Rate</th>
                  <th className="pb-3 font-semibold text-right">Prompt Tokens</th>
                  <th className="pb-3 font-semibold text-right">Compl. Tokens</th>
                  <th className="pb-3 font-semibold text-right">Total Tokens</th>
                  <th className="pb-3 font-semibold text-right">Avg Latency</th>
                  <th className="pb-3 font-semibold text-right">P95 Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-850">
                {providers.length > 0 ? (
                  providers.map((p) => (
                    <tr key={p.providerSlug} className="hover:bg-slate-900/50 transition">
                      <td className="py-3 font-sans font-medium text-white flex items-center gap-2">
                        <span className="uppercase text-cyan-400">{p.providerSlug}</span>
                      </td>
                      <td className="py-3 text-right text-slate-200">{p.totalRequests.toLocaleString()}</td>
                      <td className="py-3 text-right">
                        <span
                          className={`font-semibold ${
                            p.successRate >= 99
                              ? 'text-emerald-400'
                              : p.successRate >= 95
                              ? 'text-cyan-400'
                              : 'text-amber-400'
                          }`}
                        >
                          {p.successRate}%
                        </span>
                      </td>
                      <td className="py-3 text-right text-slate-400">{p.inputTokens.toLocaleString()}</td>
                      <td className="py-3 text-right text-slate-400">{p.outputTokens.toLocaleString()}</td>
                      <td className="py-3 text-right text-white font-semibold">{p.totalTokens.toLocaleString()}</td>
                      <td className="py-3 text-right text-slate-300">{p.averageLatencyMs} ms</td>
                      <td className="py-3 text-right text-indigo-400 font-semibold">{p.p95LatencyMs} ms</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      No provider traffic in the selected time window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 2: Models Breakdown */}
        {activeTab === 'models' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="border-b border-slate-800 text-slate-400 uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="pb-3 font-semibold">Model Identifier</th>
                  <th className="pb-3 font-semibold">Provider</th>
                  <th className="pb-3 font-semibold text-right">Requests</th>
                  <th className="pb-3 font-semibold text-right">Success Rate</th>
                  <th className="pb-3 font-semibold text-right">Input Tokens</th>
                  <th className="pb-3 font-semibold text-right">Output Tokens</th>
                  <th className="pb-3 font-semibold text-right">Total Tokens</th>
                  <th className="pb-3 font-semibold text-right">P95 Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-850">
                {models.length > 0 ? (
                  models.map((m) => (
                    <tr key={`${m.providerSlug}-${m.model}`} className="hover:bg-slate-900/50 transition">
                      <td className="py-3 font-sans font-medium text-white">{m.model}</td>
                      <td className="py-3 font-sans uppercase text-slate-400">{m.providerSlug}</td>
                      <td className="py-3 text-right text-slate-200">{m.totalRequests.toLocaleString()}</td>
                      <td className="py-3 text-right font-semibold text-emerald-400">{m.successRate}%</td>
                      <td className="py-3 text-right text-slate-400">{m.inputTokens.toLocaleString()}</td>
                      <td className="py-3 text-right text-slate-400">{m.outputTokens.toLocaleString()}</td>
                      <td className="py-3 text-right text-white font-semibold">{m.totalTokens.toLocaleString()}</td>
                      <td className="py-3 text-right text-indigo-400 font-semibold">{m.p95LatencyMs} ms</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      No model traffic recorded in the selected window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 3: API Groups & Failover Breakdown */}
        {activeTab === 'groups' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 text-xs text-slate-300">
              <strong className="text-white">Gateway Requests vs Upstream Attempts:</strong> Gateway Requests measure actual incoming API calls from clients. Total Attempts measure all upstream HTTP attempts executed across pool members during intelligent failover.
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead className="border-b border-slate-800 text-slate-400 uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="pb-3 font-semibold">API Group Name</th>
                    <th className="pb-3 font-semibold text-right">Gateway Calls</th>
                    <th className="pb-3 font-semibold text-right">Total Upstream Attempts</th>
                    <th className="pb-3 font-semibold text-right">Failover Retries</th>
                    <th className="pb-3 font-semibold text-right">Success Rate</th>
                    <th className="pb-3 font-semibold text-right">Total Tokens</th>
                    <th className="pb-3 font-semibold text-right">P95 Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-850">
                  {groups.length > 0 ? (
                    groups.map((g) => (
                      <tr key={g.groupId || 'ungrouped'} className="hover:bg-slate-900/50 transition">
                        <td className="py-3 font-sans font-medium text-white flex items-center gap-2">
                          <Layers className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                          <span>{g.groupName}</span>
                        </td>
                        <td className="py-3 text-right text-slate-200">{g.gatewayRequests.toLocaleString()}</td>
                        <td className="py-3 text-right text-slate-300">{g.totalAttempts.toLocaleString()}</td>
                        <td className="py-3 text-right">
                          <span className={g.failoverAttempts > 0 ? 'text-amber-400 font-semibold' : 'text-slate-500'}>
                            {g.failoverAttempts}
                          </span>
                        </td>
                        <td className="py-3 text-right font-semibold text-emerald-400">{g.successRate}%</td>
                        <td className="py-3 text-right text-white">{g.totalTokens.toLocaleString()}</td>
                        <td className="py-3 text-right text-indigo-400 font-semibold">{g.p95LatencyMs} ms</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No API group traffic recorded in this period.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 4: Latency Percentiles */}
        {activeTab === 'latency' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 font-mono">
                <span className="text-[10px] text-slate-400 uppercase">Min</span>
                <div className="text-xl font-bold text-slate-200 mt-1">{overview?.latency.minMs ?? 0} ms</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 font-mono">
                <span className="text-[10px] text-slate-400 uppercase">Average</span>
                <div className="text-xl font-bold text-cyan-400 mt-1">{overview?.latency.averageMs ?? 0} ms</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 font-mono">
                <span className="text-[10px] text-slate-400 uppercase">P50 (Median)</span>
                <div className="text-xl font-bold text-emerald-400 mt-1">{overview?.latency.p50Ms ?? 0} ms</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 font-mono">
                <span className="text-[10px] text-slate-400 uppercase">P95</span>
                <div className="text-xl font-bold text-amber-400 mt-1">{overview?.latency.p95Ms ?? 0} ms</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 font-mono">
                <span className="text-[10px] text-slate-400 uppercase">P99</span>
                <div className="text-xl font-bold text-rose-400 mt-1">{overview?.latency.p99Ms ?? 0} ms</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 font-mono">
                <span className="text-[10px] text-slate-400 uppercase">Max</span>
                <div className="text-xl font-bold text-slate-200 mt-1">{overview?.latency.maxMs ?? 0} ms</div>
              </div>
            </div>

            <p className="text-xs text-slate-400">
              Percentiles are computed using PostgreSQL <code className="text-cyan-300 font-mono text-[11px]">PERCENTILE_CONT</code> exact quantile continuous interpolation over the recorded round-trip duration of gateway requests.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
