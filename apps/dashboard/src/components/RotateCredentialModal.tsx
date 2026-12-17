import React, { useEffect, useState } from 'react';
import { Clipboard, Eye, EyeOff, Loader2, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { cpApi, type ProviderCredentialItem } from '../lib/api';

interface RotateCredentialModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  credential: ProviderCredentialItem | null;
  onRotated: () => void;
}

export function RotateCredentialModal({
  isOpen,
  onClose,
  projectId,
  credential,
  onRotated,
}: RotateCredentialModalProps) {
  const [apiKey, setApiKey] = useState('');
  const [validateOnRotate, setValidateOnRotate] = useState(true);
  const [showKey, setShowKey] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setApiKey('');
    setError(null);
  }, [isOpen, credential]);

  if (!isOpen || !credential) return null;

  const isGemini = credential.providerSlug === 'gemini';

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setApiKey(text.trim());
    } catch {
      // ignore clipboard permission error
    }
  };

  const handleClear = () => {
    setApiKey('');
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) {
      setError('Please enter or paste the new API key secret.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await cpApi.rotateCredential(projectId, credential.id, {
        apiKey: apiKey.trim(),
        validateOnRotate: isGemini ? validateOnRotate : false,
        expectedSecretVersion: credential.secretVersion,
      });
      onRotated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rewrite/rotate credential.');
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
              <RefreshCw className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-slate-900">Rewrite / Replace Provider API Key</h3>
              <p className="text-xs text-slate-600">
                Delete or replace secret key material for {credential.label}.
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

        <div className="mt-4 rounded-xl border border-[#DADCE0] bg-[#F8F9FA]/40 p-3.5 space-y-1.5 text-xs">
          <div className="flex justify-between text-slate-600">
            <span>Provider:</span>
            <span className="font-medium text-slate-900">{credential.providerDisplayName}</span>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>Existing Mask:</span>
            <span className="font-mono text-slate-900">{credential.keyMask}</span>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>Current Version:</span>
            <span className="font-medium text-[#1967D2]">v{credential.secretVersion}</span>
          </div>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-[#FAD2CF] bg-[#FCE8E6] p-3 text-xs text-[#D93025]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-medium text-slate-700">
                New API Key Secret <span className="text-[#1967D2]">*</span>
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePasteFromClipboard()}
                  className="text-[11px] font-medium text-[#1A73E8] hover:text-[#1A73E8] flex items-center gap-1"
                >
                  <Clipboard className="h-3 w-3" /> Paste
                </button>
                {apiKey && (
                  <button
                    type="button"
                    onClick={handleClear}
                    className="text-[11px] font-medium text-[#D93025] hover:text-[#D93025] flex items-center gap-1"
                  >
                    <Trash2 className="h-3 w-3" /> Clear
                  </button>
                )}
              </div>
            </div>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                placeholder="Paste new provider API key here..."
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
              The old secret will be overwritten and version incremented to v{credential.secretVersion + 1}.
            </p>
          </div>

          {isGemini && (
            <label className="flex items-center gap-2.5 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={validateOnRotate}
                onChange={(e) => setValidateOnRotate(e.target.checked)}
                className="rounded border-[#DADCE0] bg-[#F8F9FA] text-indigo-500 focus:ring-indigo-500"
              />
              <span className="text-xs text-slate-700 flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-[#1E8E3E]" />
                Validate new key and discover models before saving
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
              disabled={loading || !apiKey.trim()}
              className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-500 disabled:opacity-50"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save & Apply New Key
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
