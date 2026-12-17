import React, { useState } from 'react';
import { Download, FileJson, FileSpreadsheet, Loader2, ShieldCheck, X } from 'lucide-react';
import { cpApi, type ProjectItem } from '../lib/api';

interface ExportConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: ProjectItem;
}

export function ExportConfigModal({ isOpen, onClose, project }: ExportConfigModalProps) {
  const [format, setFormat] = useState<'json' | 'csv'>('json');
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleDownload = async () => {
    setDownloading(true);
    setError(null);

    try {
      const response = await cpApi.exportProjectConfig(project.id, format);
      const blob = await response.blob();
      const filename = `nova-project-${project.slug}-${Date.now()}.${format}`;

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export configuration.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#F8F9FA]/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-config-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#DADCE0] bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E8F0FE] text-[#1A73E8]">
              <Download className="h-5 w-5" />
            </div>
            <div>
              <h2 id="export-config-title" className="text-lg font-semibold text-slate-900">
                Export Configuration
              </h2>
              <p className="text-xs text-slate-600">Download sanitized project configuration</p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={downloading}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-[#F8F9FA] hover:text-[#1A73E8] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-[#CEEAD6] bg-emerald-950/20 p-4 text-xs text-emerald-200 flex items-start gap-3">
          <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-[#1E8E3E]" />
          <div>
            <strong>Strict Zero-Secret Export:</strong> Plaintext API keys, encryption keys (DEKs), and encrypted secret blobs are completely excluded from the export for your security.
          </div>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-[#FAD2CF] bg-[#FCE8E6] p-3 text-xs text-[#D93025]">
            {error}
          </div>
        )}

        <div className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-2">Export Format</label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setFormat('json')}
                className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition-all ${
                  format === 'json'
                    ? 'border-[#1A73E8] bg-[#E8F0FE] text-[#1967D2]'
                    : 'border-[#DADCE0] bg-[#F8F9FA] text-slate-700 hover:border-[#AECBFA] hover:text-slate-900'
                }`}
              >
                <FileJson className={`h-5 w-5 ${format === 'json' ? 'text-[#1A73E8]' : 'text-slate-500'}`} />
                <div>
                  <div className="text-xs font-semibold">JSON Format</div>
                  <div className="text-[10px] text-slate-600">Structured backup</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFormat('csv')}
                className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition-all ${
                  format === 'csv'
                    ? 'border-[#1A73E8] bg-[#E8F0FE] text-[#1967D2]'
                    : 'border-[#DADCE0] bg-[#F8F9FA] text-slate-700 hover:border-[#AECBFA] hover:text-slate-900'
                }`}
              >
                <FileSpreadsheet
                  className={`h-5 w-5 ${format === 'csv' ? 'text-[#1A73E8]' : 'text-slate-500'}`}
                />
                <div>
                  <div className="text-xs font-semibold">CSV Format</div>
                  <div className="text-[10px] text-slate-600">Spreadsheet friendly</div>
                </div>
              </button>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={downloading}
              className="rounded-xl border border-[#DADCE0] px-4 py-2 text-xs font-medium text-slate-700 hover:bg-[#F8F9FA] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading}
              data-testid="export-download-btn"
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-lg shadow-cyan-500/20 hover:bg-cyan-400 disabled:opacity-50"
            >
              {downloading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Exporting...
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" />
                  Download Export ({format.toUpperCase()})
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
