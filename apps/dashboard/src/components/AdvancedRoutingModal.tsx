import React, { useState } from 'react';
import { GitMerge, Loader2, Save, ShieldCheck, X } from 'lucide-react';
import { cpApi, type ApiGroupItem } from '../lib/api';

interface AdvancedRoutingModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  group: ApiGroupItem | null;
  onUpdated: () => void;
}

export function AdvancedRoutingModal({
  isOpen,
  onClose,
  projectId,
  group,
  onUpdated,
}: AdvancedRoutingModalProps) {
  const [strategy, setStrategy] = useState<'health_priority' | 'weighted' | 'latency_optimized'>(
    group?.routingStrategy ?? 'health_priority',
  );
  const [failoverEnabled, setFailoverEnabled] = useState<boolean>(group?.failoverEnabled ?? true);
  const [maxFailoverAttempts, setMaxFailoverAttempts] = useState<number>(
    group?.maxFailoverAttempts ?? 3,
  );
  const [circuitBreakerEnabled, setCircuitBreakerEnabled] = useState<boolean>(
    group?.circuitBreakerEnabled ?? true,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  React.useEffect(() => {
    if (group) {
      setStrategy(group.routingStrategy ?? 'health_priority');
      setFailoverEnabled(group.failoverEnabled ?? true);
      setMaxFailoverAttempts(group.maxFailoverAttempts ?? 3);
      setCircuitBreakerEnabled(group.circuitBreakerEnabled ?? true);
    }
  }, [group]);

  if (!isOpen || !group) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      await cpApi.updateGroup(projectId, group.id, {
        routingStrategy: strategy,
        failoverEnabled,
        maxFailoverAttempts,
        circuitBreakerEnabled,
      });
      onUpdated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update routing configuration.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#F8F9FA]/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="routing-config-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#DADCE0] bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E8F0FE] text-[#1A73E8]">
              <GitMerge className="h-5 w-5" />
            </div>
            <div>
              <h2 id="routing-config-title" className="text-lg font-semibold text-slate-900">
                Routing & Failover Settings
              </h2>
              <p className="text-xs text-slate-600 font-mono">{group.name}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={loading}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-[#F8F9FA] hover:text-[#1A73E8] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-[#FAD2CF] bg-[#FCE8E6] p-3 text-xs text-[#D93025]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Routing Strategy
            </label>
            <select
              value={strategy}
              onChange={(e) =>
                setStrategy(e.target.value as 'health_priority' | 'weighted' | 'latency_optimized')
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs"
            >
              <option value="health_priority">Health Priority (Recommended for production)</option>
              <option value="weighted">Weighted Load Balancing</option>
              <option value="latency_optimized">Latency Optimized</option>
            </select>
            <p className="mt-1 text-[11px] text-slate-600">
              {strategy === 'health_priority' &&
                'Ranks healthy credentials first, degraded next, and excludes unhealthy credentials.'}
              {strategy === 'weighted' &&
                'Distributes requests according to configured weights among eligible credentials.'}
              {strategy === 'latency_optimized' &&
                'Favors responsive credentials with lowest observed roundtrip latencies.'}
            </p>
          </div>

          <div className="rounded-xl border border-[#DADCE0] bg-[#F8F9FA]/40 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-slate-900">Safe Failover</div>
                <div className="text-[11px] text-slate-600">
                  Retry on compatible credentials if request fails
                </div>
              </div>
              <input
                type="checkbox"
                checked={failoverEnabled}
                onChange={(e) => setFailoverEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-[#DADCE0] bg-white text-cyan-500 focus:ring-cyan-500"
              />
            </div>

            {failoverEnabled && (
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Max Failover Retries: {maxFailoverAttempts}
                </label>
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={maxFailoverAttempts}
                  onChange={(e) => setMaxFailoverAttempts(parseInt(e.target.value, 10))}
                  className="w-full accent-cyan-400"
                />
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[#DADCE0] bg-[#F8F9FA]/40 p-3.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#E37400] shrink-0" />
              <div>
                <div className="text-xs font-semibold text-slate-900">Circuit Breaker Protection</div>
                <div className="text-[11px] text-slate-600">
                  Automatically trip open on repeated provider outages
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={circuitBreakerEnabled}
              onChange={(e) => setCircuitBreakerEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-[#DADCE0] bg-white text-cyan-500 focus:ring-cyan-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="rounded-xl border border-[#DADCE0] px-4 py-2 text-xs font-medium text-slate-700 hover:bg-[#F8F9FA] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-lg shadow-cyan-500/20 hover:bg-cyan-400 disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" />
                  Save Settings
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
