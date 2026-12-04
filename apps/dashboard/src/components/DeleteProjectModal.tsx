import React, { useState } from 'react';
import { AlertTriangle, Loader2, Trash2, X } from 'lucide-react';
import { cpApi, type ProjectItem } from '../lib/api';

interface DeleteProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: ProjectItem;
  onDeleted: () => void;
}

export function DeleteProjectModal({
  isOpen,
  onClose,
  project,
  onDeleted,
}: DeleteProjectModalProps) {
  const [confirmName, setConfirmName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const isConfirmed = confirmName.trim() === project.name.trim();

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isConfirmed || loading) return;

    setLoading(true);
    setError(null);

    try {
      await cpApi.deleteProject(project.id);
      onDeleted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete project.');
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#F8F9FA]/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-project-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#FAD2CF] bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-500/15 text-[#D93025]">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2 id="delete-project-title" className="text-lg font-semibold text-slate-900">
                Delete Project
              </h2>
              <p className="text-xs text-[#D93025] font-medium">This action cannot be undone</p>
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

        <div className="mt-4 rounded-xl border border-[#FAD2CF] bg-[#FCE8E6] p-4 text-xs text-[#D93025] space-y-2">
          <p>
            You are about to permanently delete project{' '}
            <strong className="text-slate-900 font-mono bg-rose-950/50 px-1 py-0.5 rounded">
              {project.name}
            </strong>{' '}
            (<span className="font-mono text-[#D93025]">{project.slug}</span>).
          </p>
          <ul className="list-disc list-inside space-y-1 text-slate-700 pt-1">
            <li>All Project API Keys will be immediately revoked in Redis and the Gateway</li>
            <li>All API Groups and pool configurations will be removed</li>
            <li>All Provider credentials stored in the vault will be deleted</li>
            <li>Routing policies and health monitoring history will be wiped</li>
          </ul>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-[#FAD2CF] bg-[#FCE8E6] p-3 text-xs text-[#D93025]">
            {error}
          </div>
        )}

        <form onSubmit={handleDelete} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700" htmlFor="confirm-name">
              To confirm, type <strong className="text-slate-900 font-bold select-all">{project.name}</strong> below:
            </label>
            <input
              id="confirm-name"
              data-testid="delete-project-confirm-input"
              type="text"
              required
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              placeholder={project.name}
              className="mt-1.5 w-full rounded-xl border border-rose-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-1 focus:ring-rose-500 shadow-2xs"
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
              data-testid="delete-project-submit-btn"
              disabled={!isConfirmed || loading}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-slate-900 shadow-lg shadow-rose-600/30 hover:bg-rose-500 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Deleting...
                </>
              ) : (
                <>
                  <Trash2 className="h-3.5 w-3.5" />
                  Permanently Delete Project
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
