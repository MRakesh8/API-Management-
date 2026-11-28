import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileUp,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { cpApi, type ImportPreviewResponse, type ProjectItem } from '../lib/api';

interface ImportConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: ProjectItem;
  onImported: () => void;
}

export function ImportConfigModal({
  isOpen,
  onClose,
  project,
  onImported,
}: ImportConfigModalProps) {
  const [content, setContent] = useState('');
  const [format, setFormat] = useState<'json' | 'csv'>('json');
  const [conflictStrategy, setConflictStrategy] = useState<'skip' | 'overwrite' | 'error'>('skip');
  const [preview, setPreview] = useState<ImportPreviewResponse['preview'] | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successSummary, setSuccessSummary] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 1024 * 1024) {
      setError('File exceeds 1MB maximum limit.');
      return;
    }

    const detectedFormat = file.name.endsWith('.csv') ? 'csv' : 'json';
    setFormat(detectedFormat);

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      setContent(text);
      setPreview(null);
      setError(null);
    };
    reader.onerror = () => {
      setError('Failed to read file.');
    };
    reader.readAsText(file);
  };

  const handlePreview = async () => {
    if (!content.trim()) {
      setError('Please provide configuration content to import.');
      return;
    }

    setPreviewing(true);
    setError(null);

    try {
      const res = await cpApi.previewImportConfig(project.id, {
        format,
        content,
        conflictStrategy,
      });
      setPreview(res.preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import preview failed.');
    } finally {
      setPreviewing(false);
    }
  };

  const handleApply = async () => {
    if (!content.trim()) return;

    setApplying(true);
    setError(null);

    try {
      const res = await cpApi.applyImportConfig(project.id, {
        format,
        content,
        conflictStrategy,
      });

      setSuccessSummary(
        `Import complete! Created ${res.summary.groupsCreated} group(s), updated ${res.summary.groupsUpdated}, skipped ${res.summary.groupsSkipped}.`,
      );
      onImported();
      setTimeout(() => {
        onClose();
      }, 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed to apply.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-config-title"
    >
      <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
              <Upload className="h-5 w-5" />
            </div>
            <div>
              <h2 id="import-config-title" className="text-lg font-semibold text-white">
                Import Configuration
              </h2>
              <p className="text-xs text-slate-400">Import groups and settings from JSON or CSV</p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={previewing || applying}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {successSummary && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successSummary}</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-300 flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Step 1: Input / File Upload */}
        {!successSummary && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-400">Format:</span>
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value as 'json' | 'csv')}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
                >
                  <option value="json">JSON</option>
                  <option value="csv">CSV</option>
                </select>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-400">Conflict Policy:</span>
                <select
                  value={conflictStrategy}
                  onChange={(e) =>
                    setConflictStrategy(e.target.value as 'skip' | 'overwrite' | 'error')
                  }
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
                >
                  <option value="skip">Skip existing</option>
                  <option value="overwrite">Overwrite existing</option>
                  <option value="error">Stop on conflict</option>
                </select>
              </div>
            </div>

            {/* File Upload zone */}
            <label className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-4 cursor-pointer hover:border-cyan-500/50 transition">
              <FileUp className="h-6 w-6 text-slate-400 mb-1" />
              <span className="text-xs text-slate-300 font-medium">
                Click to upload JSON/CSV configuration file (&lt;1MB)
              </span>
              <input
                type="file"
                accept=".json,.csv"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>

            {/* Or Paste Raw Text */}
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">
                Or paste configuration data:
              </label>
              <textarea
                rows={6}
                value={content}
                onChange={(e) => {
                  setContent(e.target.value);
                  setPreview(null);
                }}
                placeholder={
                  format === 'json'
                    ? '{\n  "version": 1,\n  "apiGroups": [\n    {\n      "name": "Production Pool",\n      "routingStrategy": "health_priority"\n    }\n  ]\n}'
                    : 'SECTION,NAME,DESCRIPTION,IS_ENABLED,PRIORITY_TIER,WEIGHT,ROUTING_STRATEGY,FAILOVER_ENABLED,MAX_FAILOVER_ATTEMPTS\ngroup,"Production Pool","Main pool",true,1,100,"health_priority",true,3'
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white placeholder-slate-600 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            {/* Validation Preview */}
            {preview && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs font-semibold text-white">
                  <span>Validation Preview</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] ${
                      preview.valid
                        ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/20'
                        : 'bg-rose-500/15 text-rose-400 border border-rose-500/20'
                    }`}
                  >
                    {preview.valid ? 'Ready to Apply' : 'Has Conflicts'}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-lg bg-emerald-950/30 border border-emerald-800/40 p-2">
                    <div className="font-semibold text-emerald-400">
                      +{preview.summary.groupsToCreate}
                    </div>
                    <div className="text-[10px] text-slate-400">To Create</div>
                  </div>
                  <div className="rounded-lg bg-cyan-950/30 border border-cyan-800/40 p-2">
                    <div className="font-semibold text-cyan-400">
                      ~{preview.summary.groupsToUpdate}
                    </div>
                    <div className="text-[10px] text-slate-400">To Update</div>
                  </div>
                  <div className="rounded-lg bg-slate-800/40 border border-slate-700/40 p-2">
                    <div className="font-semibold text-slate-400">
                      {preview.summary.groupsToSkip}
                    </div>
                    <div className="text-[10px] text-slate-500">Skipped</div>
                  </div>
                </div>

                {preview.warnings.length > 0 && (
                  <div className="rounded-lg border border-amber-500/20 bg-amber-950/20 p-2.5 text-[11px] text-amber-300 space-y-1">
                    <div className="flex items-center gap-1 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" /> Warnings:
                    </div>
                    <ul className="list-disc list-inside">
                      {preview.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                disabled={previewing || applying}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
              >
                Cancel
              </button>
              {!preview ? (
                <button
                  type="button"
                  onClick={handlePreview}
                  disabled={!content.trim() || previewing}
                  data-testid="import-validate-btn"
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-800 px-4 py-2 text-xs font-semibold text-cyan-300 hover:bg-slate-700 disabled:opacity-50"
                >
                  {previewing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Validating...
                    </>
                  ) : (
                    <>
                      <FileUp className="h-3.5 w-3.5" />
                      Validate & Preview
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleApply}
                  disabled={!preview.valid || applying}
                  data-testid="import-apply-btn"
                  className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-lg shadow-cyan-500/20 hover:bg-cyan-400 disabled:opacity-50"
                >
                  {applying ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Applying...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Confirm & Apply Import
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
