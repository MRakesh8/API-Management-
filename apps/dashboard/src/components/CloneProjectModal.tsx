import React, { useState } from 'react';
import { Copy, Loader2, Sparkles, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { cpApi, type ProjectItem } from '../lib/api';

interface CloneProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: ProjectItem;
  onCloned?: (newProject: ProjectItem) => void;
}

export function CloneProjectModal({
  isOpen,
  onClose,
  project,
  onCloned,
}: CloneProjectModalProps) {
  const navigate = useNavigate();
  const [name, setName] = useState(`${project.name} (Copy)`);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleClone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || loading) return;

    setLoading(true);
    setError(null);

    try {
      const res = await cpApi.cloneProject(project.id, { name: name.trim() });
      if (onCloned) {
        onCloned(res.project);
      }
      onClose();
      navigate(`/projects/${res.project.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clone project.');
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="clone-project-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
              <Copy className="h-5 w-5" />
            </div>
            <div>
              <h2 id="clone-project-title" className="text-lg font-semibold text-white">
                Clone Project
              </h2>
              <p className="text-xs text-slate-400">Duplicate settings and pool configurations</p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={loading}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/40 p-4 text-xs text-slate-300 space-y-2">
          <div className="flex items-center gap-2 font-medium text-cyan-300">
            <Sparkles className="h-3.5 w-3.5" />
            What is cloned:
          </div>
          <ul className="list-disc list-inside space-y-1 text-slate-400">
            <li>API Groups and routing priorities</li>
            <li>Failover thresholds and circuit breaker settings</li>
            <li>Project RPM limits and description</li>
          </ul>
          <p className="text-amber-300/90 text-[11px] pt-1">
            * For security, upstream provider secrets and existing API keys are not duplicated.
          </p>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleClone} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300" htmlFor="cloned-name">
              New Project Name
            </label>
            <input
              id="cloned-name"
              data-testid="cloned-project-name-input"
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Production Staging"
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="clone-project-submit-btn"
              disabled={!name.trim() || loading}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-lg shadow-cyan-500/20 hover:bg-cyan-400 disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Cloning...
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Create Clone
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
