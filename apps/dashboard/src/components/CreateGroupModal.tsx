import React, { useState } from 'react';
import { Layers, Loader2, X } from 'lucide-react';
import { cpApi } from '../lib/api';

interface CreateGroupModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  onCreated: () => void;
}

export function CreateGroupModal({
  isOpen,
  onClose,
  projectId,
  onCreated,
}: CreateGroupModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [priorityTier, setPriorityTier] = useState(1);
  const [weight, setWeight] = useState(100);
  const [routingStrategy, setRoutingStrategy] = useState<
    'health_priority' | 'weighted' | 'latency_optimized'
  >('health_priority');
  const [failoverEnabled, setFailoverEnabled] = useState(true);
  const [maxFailoverAttempts, setMaxFailoverAttempts] = useState(3);
  const [circuitBreakerEnabled, setCircuitBreakerEnabled] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please provide a group name.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await cpApi.createGroup(projectId, {
        name: name.trim(),
        description: description.trim() || undefined,
        priorityTier,
        weight,
        routingMode: 'hybrid',
        routingStrategy,
        failoverEnabled,
        maxFailoverAttempts,
        circuitBreakerEnabled,
      });
      setName('');
      setDescription('');
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create API group.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-lg rounded-2xl border border-[#DADCE0] bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between pb-4 border-b border-[#DADCE0]">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#E8F0FE] text-[#1967D2]">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-slate-900">Create API Group</h3>
              <p className="text-xs text-slate-600">
                Configure a pool of credentials for intelligent failover and load balancing.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-[#F8F9FA] hover:text-[#1A73E8]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-[#FAD2CF] bg-[#FCE8E6] p-3 text-xs text-[#D93025]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Group Name <span className="text-[#1967D2]">*</span>
            </label>
            <input
              type="text"
              placeholder="e.g. Primary Production Pool"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-[#DADCE0] bg-[#F8F9FA] px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Description <span className="text-slate-500">(Optional)</span>
            </label>
            <textarea
              placeholder="Describe the workload or routing purpose of this group..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              className="w-full rounded-xl border border-[#DADCE0] bg-[#F8F9FA] px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Priority Tier (1-100)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={priorityTier}
                onChange={(e) => setPriorityTier(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs"
              />
              <span className="text-[11px] text-slate-500">Tier 1 is highest priority</span>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Base Weight (1-1000)
              </label>
              <input
                type="number"
                min={1}
                max={1000}
                value={weight}
                onChange={(e) => setWeight(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs"
              />
              <span className="text-[11px] text-slate-500">Traffic distribution factor</span>
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-[#DADCE0] bg-[#F8F9FA]/40 p-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Routing Strategy
              </label>
              <select
                value={routingStrategy}
                onChange={(e) =>
                  setRoutingStrategy(
                    e.target.value as 'health_priority' | 'weighted' | 'latency_optimized',
                  )
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 focus:border-[#1A73E8] focus:outline-none shadow-2xs"
              >
                <option value="health_priority">Health Priority (Healthy &gt; Unknown &gt; Degraded)</option>
                <option value="weighted">Weighted Round-Robin (Distribute by weights)</option>
                <option value="latency_optimized">Latency Optimized (Fastest responsive keys)</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={failoverEnabled}
                  onChange={(e) => setFailoverEnabled(e.target.checked)}
                  className="rounded border-[#DADCE0] bg-[#F8F9FA] text-indigo-600 focus:ring-indigo-500"
                />
                <span>Enable Safe Failover</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={circuitBreakerEnabled}
                  onChange={(e) => setCircuitBreakerEnabled(e.target.checked)}
                  className="rounded border-[#DADCE0] bg-[#F8F9FA] text-indigo-600 focus:ring-indigo-500"
                />
                <span>Circuit Breaker</span>
              </label>
            </div>

            {failoverEnabled && (
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Max Failover Retries: {maxFailoverAttempts}
                </label>
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={maxFailoverAttempts}
                  onChange={(e) => setMaxFailoverAttempts(Number(e.target.value))}
                  className="w-full accent-indigo-500 cursor-pointer"
                />
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#DADCE0]">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="rounded-xl border border-[#DADCE0] bg-[#F8F9FA] text-slate-700 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-700 hover:text-[#1A73E8] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || !name.trim()}
              className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-500 disabled:opacity-50"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Create Group
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
