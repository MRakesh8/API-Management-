import React, { useState } from 'react';
import { KeyRound, Loader2, Plus, X } from 'lucide-react';
import { cpApi, type ApiGroupItem, type ProviderCredentialItem } from '../lib/api';

interface AssignCredentialModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  group: ApiGroupItem | null;
  credentials: ProviderCredentialItem[];
  onAssigned: () => void;
}

export function AssignCredentialModal({
  isOpen,
  onClose,
  projectId,
  group,
  credentials,
  onAssigned,
}: AssignCredentialModalProps) {
  const [selectedCredentialId, setSelectedCredentialId] = useState('');
  const [weight, setWeight] = useState(100);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen || !group) return null;

  // Filter out already assigned credentials
  const assignedIds = new Set(group.assignedCredentials.map((a) => a.credentialId));
  const available = credentials.filter((c) => !assignedIds.has(c.id));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCredentialId) {
      setError('Please select a credential to assign.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await cpApi.assignCredentialToGroup(projectId, group.id, {
        credentialId: selectedCredentialId,
        weight,
        isEnabled: true,
      });
      setSelectedCredentialId('');
      onAssigned();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign credential.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-400">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-white">Assign Credential to Group</h3>
              <p className="text-xs text-slate-400">
                Add an upstream provider key into &ldquo;{group.name}&rdquo;.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        {available.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            All available credentials in this project have already been assigned to this group.
            Add more credentials in the Provider Credentials vault.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Select Provider Credential <span className="text-indigo-400">*</span>
              </label>
              <select
                value={selectedCredentialId}
                onChange={(e) => setSelectedCredentialId(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                required
              >
                <option value="">-- Select a credential --</option>
                {available.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} ({c.providerDisplayName} &bull; {c.keyMask})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Assignment Weight (1-1000)
              </label>
              <input
                type="number"
                min={1}
                max={1000}
                value={weight}
                onChange={(e) => setWeight(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
              <span className="text-[11px] text-slate-500">
                Relative load distribution weight inside this group
              </span>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                className="rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700 hover:text-white disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || !selectedCredentialId}
                className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-500 disabled:opacity-50"
              >
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <Plus className="h-4 w-4" />
                Assign Credential
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
