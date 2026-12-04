import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Clock,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  cpApi,
  type CredentialHealthHistoryItem,
  type ProviderCredentialItem,
} from '../lib/api';
import { HealthStatusBadge } from './HealthStatusBadge';

interface HealthHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  credential: ProviderCredentialItem | null;
  onCheckCompleted?: () => void;
}

export function HealthHistoryModal({
  isOpen,
  onClose,
  projectId,
  credential,
  onCheckCompleted,
}: HealthHistoryModalProps) {
  const [history, setHistory] = useState<CredentialHealthHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = async () => {
    if (!credential) return;
    setLoading(true);
    setError(null);
    try {
      const res = await cpApi.getCredentialHealthHistory(projectId, credential.id, 25);
      setHistory(res.history);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load health history.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && credential) {
      void loadHistory();
    }
  }, [isOpen, credential]);

  const handleCheckNow = async () => {
    if (!credential || checking) return;
    setChecking(true);
    setError(null);
    try {
      await cpApi.triggerCredentialHealthCheck(projectId, credential.id);
      await loadHistory();
      onCheckCompleted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Health check failed to execute.');
    } finally {
      setChecking(false);
    }
  };

  if (!isOpen || !credential) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-2xl border border-[#DADCE0] bg-white shadow-2xl flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#DADCE0] p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E8F0FE] text-[#1A73E8] border border-cyan-500/20">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Health Check History: {credential.label}
              </h2>
              <p className="text-xs text-slate-600">
                {credential.providerDisplayName} &bull; {credential.keyMask}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleCheckNow}
              disabled={checking}
              className="flex items-center gap-1.5 rounded-xl bg-[#E8F0FE] border border-[#D2E3FC] px-3 py-1.5 text-xs font-semibold text-[#1A73E8] hover:bg-[#E8F0FE] disabled:opacity-50 transition"
              title="Trigger an immediate health check"
            >
              {checking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {checking ? 'Checking...' : 'Check Now'}
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-[#F8F9FA] hover:text-[#1A73E8]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[#FAD2CF] bg-[#FCE8E6] p-3 text-xs text-[#D93025]">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#D93025]" />
              <div>{error}</div>
            </div>
          )}

          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-slate-600">
              <Loader2 className="h-6 w-6 animate-spin text-[#1A73E8]" />
              <p className="mt-2 text-xs">Loading health check history...</p>
            </div>
          ) : history.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#DADCE0] p-8 text-center text-slate-600">
              <Clock className="mx-auto h-8 w-8 text-slate-600" />
              <h3 className="mt-3 text-xs font-semibold text-slate-900">
                No health check records yet
              </h3>
              <p className="mt-1 text-[11px] text-slate-500">
                Click &ldquo;Check Now&rdquo; to execute the first active health probe.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-[#DADCE0] bg-[#F8F9FA]/60">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8F9FA] text-slate-700 text-slate-600 border-b border-[#DADCE0]">
                  <tr>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Latency</th>
                    <th className="py-2.5 px-3">HTTP</th>
                    <th className="py-2.5 px-3">Classification & Reason</th>
                    <th className="py-2.5 px-3 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {history.map((item) => (
                    <tr key={item.id} className="hover:bg-[#F8F9FA]/30">
                      <td className="py-2.5 px-3">
                        <HealthStatusBadge
                          status={item.status}
                          showLatency={false}
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="rounded bg-[#F8F9FA] text-slate-700 px-2 py-0.5 text-[10px] font-mono capitalize text-slate-700">
                          {item.checkType}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                        {item.latencyMs}ms
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                        {item.httpStatus ?? '—'}
                      </td>
                      <td className="py-2.5 px-3 text-[11px]">
                        {item.failureClassification ? (
                          <div>
                            <span className="rounded bg-[#FCE8E6] text-[#D93025] px-1.5 py-0.5 text-[10px] font-mono border border-[#FAD2CF]">
                              {item.failureClassification}
                            </span>
                            {item.errorMessage && (
                              <p className="text-[10px] text-slate-600 mt-1 truncate max-w-[200px]" title={item.errorMessage}>
                                {item.errorMessage}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500">Normal</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[10px] text-slate-600 whitespace-nowrap">
                        {new Date(item.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#DADCE0] bg-[#F8F9FA] text-slate-700 p-4">
          <p className="text-[11px] text-slate-500">
            Automated health checks run periodically with exponential backoff on failure.
          </p>
          <button
            onClick={onClose}
            className="rounded-xl border border-[#DADCE0] bg-[#F8F9FA] px-4 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
