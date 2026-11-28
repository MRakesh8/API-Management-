import React, { useEffect, useState } from 'react';
import { Loader2, Pencil, X } from 'lucide-react';
import { ApiError, cpApi, type ProjectItem } from '../lib/api';

interface RenameProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: ProjectItem;
  onRenamed: (updatedProject: ProjectItem) => void;
}

export function RenameProjectModal({
  isOpen,
  onClose,
  project,
  onRenamed,
}: RenameProjectModalProps) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description || '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(project.name);
    setDescription(project.description || '');
    setError(null);
  }, [project, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length < 2) {
      setError('Project name must be at least 2 characters long.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await cpApi.updateProject(project.id, {
        name: trimmedName,
        description: description.trim() || undefined,
      });
      onRenamed(res.project);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to rename project.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rename-project-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#18201b] p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
              <Pencil className="h-4 w-4" />
            </div>
            <div>
              <h2 id="rename-project-modal-title" className="text-base font-bold text-white tracking-tight">
                Rename Project
              </h2>
              <p className="text-[11px] font-mono text-slate-400">
                Update display name and metadata
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300" htmlFor="rename-project-name">
              Project Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="rename-project-name"
              data-testid="rename-project-name-input"
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Production AI Gateway"
              className="mt-1.5 w-full rounded-xl border border-white/[0.1] bg-[#121815] px-3.5 py-2.5 text-xs text-white placeholder-slate-600 focus:border-cyan-500 focus:outline-none transition"
              autoFocus
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300" htmlFor="rename-project-desc">
              Description (optional)
            </label>
            <textarea
              id="rename-project-desc"
              data-testid="rename-project-desc-input"
              rows={3}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Enter optional description..."
              className="mt-1.5 w-full rounded-xl border border-white/[0.1] bg-[#121815] px-3.5 py-2 text-xs text-white placeholder-slate-600 focus:border-cyan-500 focus:outline-none transition"
            />
          </div>

          <div className="mt-6 flex justify-end gap-2.5 border-t border-white/[0.06] pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl border border-white/[0.1] px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800/80 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !name.trim()}
              data-testid="rename-project-submit-btn"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#5B6E58] px-4 py-2 text-xs font-semibold text-[#E9EAD4] hover:bg-[#6b8268] border border-[#8A9A83]/30 transition shadow-[0_0_12px_rgba(91,110,88,0.35)] disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <span>Save Changes</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
