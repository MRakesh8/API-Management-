import React, { useCallback, useEffect, useState } from 'react';
import { Archive, ArrowRight, Copy, FolderKanban, Lock, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { CloneProjectModal } from '../../components/CloneProjectModal';
import { DeleteProjectModal } from '../../components/DeleteProjectModal';
import { RenameProjectModal } from '../../components/RenameProjectModal';
import { useAuth } from '../../context/AuthContext';
import { ApiError, cpApi, type ProjectItem } from '../../lib/api';

export function ProjectsPage() {
  const { authenticated, loading: authLoading, openAuthModal } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [projectToRename, setProjectToRename] = useState<ProjectItem | null>(null);
  const [projectToClone, setProjectToClone] = useState<ProjectItem | null>(null);
  const [projectToDelete, setProjectToDelete] = useState<ProjectItem | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [rpmLimit, setRpmLimit] = useState(60);
  const [submitting, setSubmitting] = useState(false);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await cpApi.listProjects();
      setProjects(res.projects);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load projects.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoading && authenticated) {
      void loadProjects();
    } else if (!authLoading && !authenticated) {
      setProjects([]);
      setCreateOpen(false);
    }
  }, [authLoading, authenticated, loadProjects]);

  useEffect(() => {
    if (!authLoading && authenticated && searchParams.get('action') === 'create') {
      setCreateOpen(true);
    }
  }, [authLoading, authenticated, searchParams]);

  const handleOpenCreate = () => {
    if (!authenticated) {
      openAuthModal({
        returnTo: '/projects?action=create',
        actionLabel: 'create a NOVA Project',
      });
      return;
    }
    setCreateOpen(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await cpApi.createProject({ name, description, rpmLimit });
      setProjects((prev) => [res.project, ...prev]);
      setName('');
      setDescription('');
      setRpmLimit(60);
      setCreateOpen(false);
      if (searchParams.has('action')) {
        searchParams.delete('action');
        setSearchParams(searchParams, { replace: true });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create project.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleArchive = async (project: ProjectItem) => {
    const nextStatus = project.status === 'active' ? 'archived' : 'active';
    try {
      const res = await cpApi.updateProject(project.id, { status: nextStatus });
      setProjects((prev) => prev.map((p) => (p.id === project.id ? res.project : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update project status.');
    }
  };

  if (authLoading) {
    return <div className="py-12 text-center text-sm text-slate-400">Checking session...</div>;
  }

  if (!authenticated) {
    const intendedReturn =
      searchParams.get('action') === 'create' ? '/projects?action=create' : '/projects';
    return (
      <div className="mx-auto max-w-lg py-12">
        <div
          data-testid="projects-guest-gate"
          className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center"
        >
          <div className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-white">Sign in to manage your Projects</h1>
          <p className="mt-2 text-sm text-slate-300">
            Projects, NOVA Project API Keys, and provider credentials are private to your account.
            Sign in with Google to create or view your personal Projects.
          </p>
          <button
            type="button"
            onClick={() =>
              openAuthModal({
                returnTo: intendedReturn,
                actionLabel: 'create and manage your NOVA Projects',
              })
            }
            data-testid="projects-gate-signin-btn"
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400"
          >
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 py-2">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center border-b border-white/[0.08] pb-5">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-white">
            <FolderKanban className="h-6 w-6 text-cyan-400" />
            My Projects
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Each Project provides an isolated workspace with dedicated API keys, rate limits, and multi-provider routing pools.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenCreate}
          data-testid="projects-new-btn"
          className="inline-flex items-center gap-2 rounded-xl bg-[#5B6E58] px-4 py-2.5 text-xs font-semibold text-[#E9EAD4] shadow-[0_0_15px_rgba(91,110,88,0.35)] border border-[#8A9A83]/30 transition hover:bg-[#6b8268] active:scale-[0.98]"
        >
          <Plus className="h-4 w-4" />
          New Project
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-xs font-mono text-slate-400">Loading projects...</div>
      ) : projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/[0.08] bg-[#18201b] p-12 text-center">
          <p className="text-sm font-semibold text-white">No projects created yet</p>
          <p className="mt-1 text-xs text-slate-400">
            Create your first NOVA Project to issue a Project API Key and connect providers.
          </p>
          <button
            type="button"
            onClick={handleOpenCreate}
            data-testid="projects-empty-new-btn"
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <Plus className="h-4 w-4" />
            Create First Project
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => (
            <div
              key={project.id}
              data-testid={`project-card-${project.id}`}
              className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#18201b] p-5 hover:border-white/[0.16] transition-all"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-base font-semibold text-white tracking-tight">{project.name}</h2>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-mono font-medium ${
                      project.status === 'active'
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/20'
                        : 'bg-slate-800 text-slate-400 border border-slate-700'
                    }`}
                  >
                    {project.status}
                  </span>
                </div>
                <p className="mt-1 font-mono text-[11px] text-cyan-300">{project.slug}</p>
                <p className="mt-2.5 text-xs leading-relaxed text-slate-400">
                  {project.description || 'No description provided.'}
                </p>
              </div>

              <div className="mt-5 flex items-center justify-between border-t border-white/[0.06] pt-4">
                <span className="text-[11px] font-mono text-slate-400">{project.rpmLimit} RPM Limit</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setProjectToRename(project)}
                    title="Rename Project"
                    data-testid={`project-rename-btn-${project.id}`}
                    className="rounded-lg border border-white/[0.08] p-1.5 text-slate-400 hover:bg-slate-800 hover:text-amber-300 transition"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setProjectToClone(project)}
                    title="Clone Project (Zero-Secret)"
                    className="rounded-lg border border-white/[0.08] p-1.5 text-slate-400 hover:bg-slate-800 hover:text-cyan-300 transition"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleArchive(project)}
                    title={project.status === 'active' ? 'Archive Project' : 'Restore Project'}
                    className="rounded-lg border border-white/[0.08] p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition"
                  >
                    {project.status === 'active' ? (
                      <Archive className="h-3.5 w-3.5" />
                    ) : (
                      <RotateCcw className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setProjectToDelete(project)}
                    title="Delete Project"
                    className="rounded-lg border border-white/[0.08] p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400 transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                  <Link
                    to={`/projects/${project.id}`}
                    className="inline-flex items-center gap-1 rounded-lg bg-cyan-500/10 border border-cyan-500/30 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 transition"
                  >
                    Manage Keys
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-project-modal-title"
        >
          <form
            onSubmit={(e) => void handleCreateSubmit(e)}
            data-testid="create-project-form"
            className="w-full max-w-md space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl"
          >
            <h2 id="create-project-modal-title" className="text-xl font-semibold text-white">
              Create NOVA Project
            </h2>

            <div>
              <label className="block text-xs font-medium text-slate-300" htmlFor="project-name">
                Project Name
              </label>
              <input
                id="project-name"
                data-testid="project-name-input"
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Production Support Agent"
                className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300" htmlFor="project-desc">
                Description (optional)
              </label>
              <textarea
                id="project-desc"
                rows={2}
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Primary gateway project for AI workloads"
                className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300" htmlFor="project-rpm">
                Project RPM Limit
              </label>
              <input
                id="project-rpm"
                type="number"
                min={1}
                max={100000}
                value={rpmLimit}
                onChange={(e) => setRpmLimit(Number(e.target.value))}
                className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                data-testid="create-project-submit-btn"
                className="rounded-xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                {submitting ? 'Creating...' : 'Create Project'}
              </button>
            </div>
          </form>
        </div>
      )}
      {projectToDelete && (
        <DeleteProjectModal
          isOpen={Boolean(projectToDelete)}
          onClose={() => setProjectToDelete(null)}
          project={projectToDelete}
          onDeleted={() => void loadProjects()}
        />
      )}

      {projectToClone && (
        <CloneProjectModal
          isOpen={Boolean(projectToClone)}
          onClose={() => setProjectToClone(null)}
          project={projectToClone}
          onCloned={() => void loadProjects()}
        />
      )}

      {projectToRename && (
        <RenameProjectModal
          isOpen={Boolean(projectToRename)}
          onClose={() => setProjectToRename(null)}
          project={projectToRename}
          onRenamed={() => void loadProjects()}
        />
      )}
    </div>
  );
}
