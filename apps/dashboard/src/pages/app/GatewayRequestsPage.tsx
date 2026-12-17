import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Filter,
  RefreshCw,
  Search,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { cpApi, type GatewayRequestItem, type ProjectItem } from '../../lib/api';

export function GatewayRequestsPage() {
  const [searchParams] = useSearchParams();
  const { authenticated, loading: authLoading } = useAuth();

  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [requests, setRequests] = useState<GatewayRequestItem[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState<'all' | 'success' | 'error'>('all');
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [modelFilter, setModelFilter] = useState<string>('');

  // Selected request for detail modal
  const [selectedRequest, setSelectedRequest] = useState<GatewayRequestItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Load Projects
  useEffect(() => {
    if (!authLoading && authenticated) {
      cpApi
        .listProjects()
        .then((res) => {
          setProjects(res.projects);
          const initialId = searchParams.get('project') || res.projects[0]?.id;
          if (initialId) {
            setSelectedProjectId(initialId);
          }
        })
        .catch(() => undefined);
    }
  }, [authLoading, authenticated, searchParams]);

  const loadRequests = useCallback(async () => {
    if (!selectedProjectId) return;
    setLoading(true);
    try {
      const res = await cpApi.listGatewayRequests(selectedProjectId, {
        status: statusFilter !== 'all' ? statusFilter : undefined,
        provider: providerFilter !== 'all' ? providerFilter : undefined,
        model: modelFilter.trim() || undefined,
        limit: 50,
      });
      setRequests(res.requests);
      setTotal(res.total);
    } catch {
      setRequests([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId, statusFilter, providerFilter, modelFilter]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const copyToClipboard = (text: string, id: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="space-y-6">
      {/* Header & Project Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-[#DADCE0] pb-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Gateway Request Logs</h1>
            <span className="rounded-md bg-[#E8F0FE] px-2.5 py-0.5 text-xs font-semibold text-[#1A73E8] border border-cyan-500/20">
              {total} Total
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Audit and observability logs for all requests routed through your project gateway.
          </p>
        </div>

        {projects.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-600">Project:</span>
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 focus:border-[#1A73E8] focus:outline-none shadow-2xs"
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

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#DADCE0] bg-white/40 p-4">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-600 mr-2">
          <Filter className="h-3.5 w-3.5" />
          Filter By:
        </div>

        {/* Status Filter */}
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'success' | 'error')}
          className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-[#1A73E8] focus:outline-none shadow-2xs"
        >
          <option value="all">All Statuses</option>
          <option value="success">Success (200 OK)</option>
          <option value="error">Errors (4xx / 5xx)</option>
        </select>

        {/* Provider Filter */}
        <select
          value={providerFilter}
          onChange={(e) => setProviderFilter(e.target.value)}
          className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-[#1A73E8] focus:outline-none shadow-2xs"
        >
          <option value="all">All Providers</option>
          <option value="openai">OpenAI</option>
          <option value="gemini">Google Gemini</option>
          <option value="groq">Groq</option>
        </select>

        {/* Model Filter */}
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={modelFilter}
            onChange={(e) => setModelFilter(e.target.value)}
            placeholder="Search model name..."
            className="rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs"
          />
        </div>

        <button
          type="button"
          onClick={() => void loadRequests()}
          className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-[#DADCE0] bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-[#1A73E8] transition"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#1A73E8]' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Requests Table */}
      <div className="rounded-2xl border border-[#DADCE0] bg-[#F8F9FA] text-slate-700 overflow-hidden">
        {requests.length === 0 ? (
          <div className="py-16 text-center">
            <Activity className="h-10 w-10 text-slate-600 mx-auto" />
            <p className="mt-3 text-sm font-semibold text-slate-700">No requests recorded yet</p>
            <p className="mt-1 text-xs text-slate-600 max-w-sm mx-auto">
              {statusFilter !== 'all' || providerFilter !== 'all' || modelFilter
                ? 'Try adjusting your filters to see more requests.'
                : 'Send your first AI completion from the Playground to see live execution telemetry here.'}
            </p>
            {statusFilter === 'all' && providerFilter === 'all' && !modelFilter && (
              <div className="mt-4">
                <Link
                  to={`/playground?project=${selectedProjectId}`}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 transition"
                >
                  Make First Request in Playground →
                </Link>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-700">
              <thead className="border-b border-[#DADCE0] text-xs font-semibold uppercase tracking-wider text-slate-500 bg-[#F8F9FA]/40">
                <tr>
                  <th className="py-3.5 px-4">Request ID</th>
                  <th className="py-3.5 px-4">Model</th>
                  <th className="py-3.5 px-4">Provider</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Type</th>
                  <th className="py-3.5 px-4">Duration</th>
                  <th className="py-3.5 px-4">Tokens</th>
                  <th className="py-3.5 px-4 text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono text-xs">
                {requests.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setSelectedRequest(r)}
                    className="hover:bg-[#F8F9FA]/40 transition cursor-pointer"
                  >
                    <td className="py-3 px-4 font-semibold text-[#1A73E8] flex items-center gap-1.5">
                      <span className="truncate max-w-[120px]">{r.requestId}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          copyToClipboard(r.requestId, r.id);
                        }}
                        className="text-slate-500 hover:text-[#1A73E8]"
                      >
                        {copiedId === r.id ? (
                          <Check className="h-3 w-3 text-[#1E8E3E]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    </td>
                    <td className="py-3 px-4 font-sans font-medium text-slate-900">{r.requestedModel}</td>
                    <td className="py-3 px-4 uppercase text-[11px] text-slate-600">{r.providerSlug}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          r.status === 'success'
                            ? 'bg-[#E6F4EA] text-[#1E8E3E] border border-[#CEEAD6]'
                            : 'bg-[#FCE8E6] text-[#D93025] border border-[#FAD2CF]'
                        }`}
                      >
                        {r.status === 'success' ? (
                          <CheckCircle2 className="h-2.5 w-2.5" />
                        ) : (
                          <XCircle className="h-2.5 w-2.5" />
                        )}
                        {r.httpStatus}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      {r.isStreaming ? (
                        <span className="inline-flex items-center gap-1 text-[10px] text-[#1A73E8] font-sans">
                          <Zap className="h-3 w-3" /> SSE
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-500 font-sans">JSON</span>
                      )}
                    </td>
                    <td className="py-3 px-4">{r.durationMs}ms</td>
                    <td className="py-3 px-4 text-slate-600">{r.totalTokens ?? '—'}</td>
                    <td className="py-3 px-4 text-right font-sans text-slate-500">
                      {new Date(r.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Request Detail Modal */}
      {selectedRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#F8F9FA]/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#DADCE0] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#DADCE0] pb-4">
              <div className="flex items-center gap-2">
                <Cpu className="h-5 w-5 text-[#1A73E8]" />
                <h3 className="text-base font-bold text-slate-900">Gateway Request Detail</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRequest(null)}
                className="rounded-lg p-1 text-slate-600 hover:bg-[#F8F9FA] hover:text-[#1A73E8]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs font-mono">
              <div className="flex justify-between py-1.5 border-b border-[#DADCE0]/60">
                <span className="text-slate-600 font-sans">Request ID:</span>
                <span className="text-[#1A73E8] font-semibold">{selectedRequest.requestId}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#DADCE0]/60">
                <span className="text-slate-600 font-sans">Timestamp:</span>
                <span className="text-slate-700">{new Date(selectedRequest.createdAt).toISOString()}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#DADCE0]/60">
                <span className="text-slate-600 font-sans">Requested Model:</span>
                <span className="text-slate-900 font-sans font-medium">{selectedRequest.requestedModel}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#DADCE0]/60">
                <span className="text-slate-600 font-sans">Provider Slug:</span>
                <span className="text-slate-700 uppercase font-medium">{selectedRequest.providerSlug}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#DADCE0]/60">
                <span className="text-slate-600 font-sans">Status Code:</span>
                <span
                  className={selectedRequest.status === 'success' ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}
                >
                  {selectedRequest.httpStatus} ({selectedRequest.status})
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#DADCE0]/60">
                <span className="text-slate-600 font-sans">Round-Trip Duration:</span>
                <span className="text-slate-700">{selectedRequest.durationMs} ms</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#DADCE0]/60">
                <span className="text-slate-600 font-sans">Streaming SSE:</span>
                <span className="text-slate-700">{selectedRequest.isStreaming ? 'Yes' : 'No'}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#DADCE0]/60">
                <span className="text-slate-600 font-sans">Token Usage:</span>
                <span className="text-slate-700">
                  {selectedRequest.totalTokens !== null
                    ? `${selectedRequest.inputTokens ?? 0} in / ${selectedRequest.outputTokens ?? 0} out (${selectedRequest.totalTokens} total)`
                    : 'Not reported by provider'}
                </span>
              </div>

              {selectedRequest.errorCode && (
                <div className="rounded-xl border border-[#FAD2CF] bg-[#FCE8E6] p-3 text-[#D93025] font-sans">
                  <div className="font-semibold text-[#D93025]">Error: {selectedRequest.errorCode}</div>
                  <div className="mt-1 text-xs text-[#D93025]/90">{selectedRequest.errorMessage}</div>
                </div>
              )}
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedRequest(null)}
                className="rounded-xl bg-[#F8F9FA] px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-700 transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
