import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, ShieldCheck, X } from 'lucide-react';
import { cpApi, type ProviderCatalogItem } from '../lib/api';

interface AddCredentialModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  onCreated: () => void;
}

export function AddCredentialModal({
  isOpen,
  onClose,
  projectId,
  onCreated,
}: AddCredentialModalProps) {
  const [providers, setProviders] = useState<ProviderCatalogItem[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState('');
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [quotaScopeTag, setQuotaScopeTag] = useState('');
  const [validateOnSave, setValidateOnSave] = useState(true);
  const [showKey, setShowKey] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setLabel('');
      setApiKey('');
      setQuotaScopeTag('');
      setError(null);
      return;
    }
    async function loadProviders() {
      try {
        const res = await cpApi.listPublicProviders();
        setProviders(res.providers);
        // Default to first active provider that supports validation, e.g. Gemini
        const def = res.providers.find((p) => p.supportsValidation) ?? res.providers[0];
        if (def) setSelectedProviderId(def.id);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load providers.');
      }
    }
    void loadProviders();
  }, [isOpen]);

  if (!isOpen) return null;

  const currentProvider = providers.find((p) => p.id === selectedProviderId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProviderId || !label.trim() || !apiKey.trim()) {
      setError('Please fill in all required fields.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await cpApi.createCredential(projectId, {
        providerId: selectedProviderId,
        label: label.trim(),
        apiKey: apiKey.trim(),
        quotaScopeTag: quotaScopeTag.trim() || undefined,
        validateOnSave: currentProvider?.supportsValidation ? validateOnSave : false,
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add credential.');
    } finally {
      // Invariant: Wipe plaintext key from component state immediately
      setApiKey('');
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-lg rounded-2xl border border-[#DADCE0] bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between pb-4 border-b border-[#DADCE0]">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[#E8F0FE] text-[#1967D2]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-slate-900">Add Provider Credential</h3>
              <p className="text-xs text-slate-600">
                Credentials are encrypted at rest with AES-256-GCM envelope encryption.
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
              AI Provider <span className="text-[#1967D2]">*</span>
            </label>
            <select
              value={selectedProviderId}
              onChange={(e) => setSelectedProviderId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs cursor-pointer"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName}{' '}
                  {p.supportsValidation ? '(Live Validation)' : '(Stored Only — Planned Phase 3)'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Credential Label <span className="text-[#1967D2]">*</span>
            </label>
            <input
              type="text"
              placeholder="e.g. Gemini 2.5 Flash Production Key #1"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full rounded-xl border border-[#DADCE0] bg-[#F8F9FA] px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Provider API Key Secret <span className="text-[#1967D2]">*</span>
            </label>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                placeholder="Paste your provider API key..."
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                className="w-full rounded-xl border border-[#DADCE0] bg-[#F8F9FA] px-3.5 py-2.5 pr-10 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-mono text-xs"
                required
              />
              <button
                type="button"
                onClick={() => setShowKey(!showKey)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 hover:text-[#1A73E8]"
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Plaintext key is discarded immediately after sealing. It is never returned to the UI.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Quota Scope / Account Tag <span className="text-slate-500">(Optional)</span>
            </label>
            <input
              type="text"
              placeholder="e.g. gcp-billing-project-a"
              value={quotaScopeTag}
              onChange={(e) => setQuotaScopeTag(e.target.value)}
              className="w-full rounded-xl border border-[#DADCE0] bg-[#F8F9FA] px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>

          {currentProvider?.supportsValidation && (
            <label className="flex items-center gap-2.5 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={validateOnSave}
                onChange={(e) => setValidateOnSave(e.target.checked)}
                className="rounded border-[#DADCE0] bg-[#F8F9FA] text-indigo-500 focus:ring-indigo-500"
              />
              <span className="text-xs text-slate-700 flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-[#1E8E3E]" />
                Validate credential and discover models before saving
              </span>
            </label>
          )}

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
              disabled={loading || !label.trim() || !apiKey.trim()}
              className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-500 disabled:opacity-50"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save Credential
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
