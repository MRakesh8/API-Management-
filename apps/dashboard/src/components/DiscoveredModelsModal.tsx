import React from 'react';
import { Cpu, X } from 'lucide-react';
import { type ProviderCredentialItem } from '../lib/api';

interface DiscoveredModelsModalProps {
  isOpen: boolean;
  onClose: () => void;
  credential: ProviderCredentialItem | null;
}

export function DiscoveredModelsModal({
  isOpen,
  onClose,
  credential,
}: DiscoveredModelsModalProps) {
  if (!isOpen || !credential) return null;

  const models = credential.discoveredModels ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-2xl rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-400">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-white">Discovered Upstream Models</h3>
              <p className="text-xs text-slate-400">
                Models available under {credential.label} ({credential.providerDisplayName})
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

        <div className="flex-1 overflow-y-auto mt-4 space-y-2 pr-1">
          {models.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              No discovered models recorded. Run a validation probe to discover models.
            </div>
          ) : (
            models.map((m) => (
              <div
                key={m.modelId}
                className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-800/40 p-3 hover:border-slate-700"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-white">{m.displayName}</span>
                    {m.supportsGenerateContent && (
                      <span className="rounded-full bg-indigo-500/10 border border-indigo-500/20 px-2 py-0.5 text-[10px] font-medium text-indigo-400">
                        generateContent
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-400">{m.modelId}</div>
                </div>
                <div className="text-right text-[11px] text-slate-400">
                  {m.inputTokenLimit && (
                    <div>In: {m.inputTokenLimit.toLocaleString()} tok</div>
                  )}
                  {m.outputTokenLimit && (
                    <div>Out: {m.outputTokenLimit.toLocaleString()} tok</div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex justify-end pt-4 border-t border-slate-800 mt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700 hover:text-white"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
