import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  ArrowRight,
  Copy,
  ExternalLink,
  FolderKanban,
  Globe,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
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
  const [projectType, setProjectType] = useState('Chatbot');
  const [websiteUrl, setWebsiteUrl] = useState('');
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
      const res = await cpApi.createProject({
        name,
        description: description.trim() || undefined,
        projectType: projectType.trim() || 'Custom',
        websiteUrl: websiteUrl.trim() || null,
        rpmLimit,
      });
      setProjects((prev) => [res.project, ...prev]);
      setName('');
      setDescription('');
      setProjectType('Chatbot');
      setWebsiteUrl('');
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
    return <div className="py-12 text-center text-sm text-slate-600">Checking session...</div>;
  }

  if (!authenticated) {
    const intendedReturn =
      searchParams.get('action') === 'create' ? '/projects?action=create' : '/projects';
    return (
      <div className="mx-auto max-w-lg py-12">
        <div
          data-testid="projects-guest-gate"
          className="rounded-2xl border border-[#DADCE0] bg-white/70 p-8 text-center"
        >
          <div className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-[#E8F0FE] text-[#1A73E8]">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Sign in to manage your Projects</h1>
          <p className="mt-2 text-sm text-slate-700">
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
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center border-b border-[#DADCE0] pb-5">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900">
            <FolderKanban className="h-6 w-6 text-[#1A73E8]" />
            My Projects
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Each Project provides an isolated workspace with dedicated API keys, rate limits, and multi-provider routing pools.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenCreate}
          data-testid="projects-new-btn"
          className="inline-flex items-center gap-2 rounded-xl bg-[#1A73E8] px-4 py-2.5 text-xs font-semibold text-white shadow-xs border border-[#AECBFA]/30 transition hover:bg-[#1765CC] active:scale-[0.98]"
        >
          <Plus className="h-4 w-4" />
          New Project
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-[#FAD2CF] bg-[#FCE8E6] p-3.5 text-xs text-[#D93025]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-xs font-mono text-slate-600">Loading projects...</div>
      ) : projects.length === 0 ? (
        <div
          data-testid="projects-empty-state"
          className="rounded-2xl border border-dashed border-[#DADCE0] bg-[#FFFFFF] p-8 text-center max-w-lg mx-auto"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#1A73E8]/15 text-white border border-[#1A73E8]/30">
            <FolderKanban className="h-6 w-6" />
          </div>
          <p className="mt-3 text-sm font-semibold text-slate-900">No projects yet</p>
          <p className="mt-1 text-xs text-slate-600">
            Create your first project to configure providers, generate an API key, and route requests.
          </p>
          <button
            type="button"
            onClick={handleOpenCreate}
            data-testid="projects-empty-new-btn"
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#1A73E8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1765CC] border border-[#AECBFA]/30 transition"
          >
            <Plus className="h-4 w-4" />
            Create Project
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => (
            <div
              key={project.id}
              data-testid={`project-card-${project.id}`}
              className="flex flex-col justify-between rounded-2xl border border-[#DADCE0] bg-white p-5 border border-[#DADCE0] rounded-2xl shadow-sm hover:shadow transition-all"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 tracking-tight">{project.name}</h2>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-[#E8F0FE] border border-[#D2E3FC] px-2.5 py-0.5 text-[10px] font-semibold text-[#1967D2]">
                        {project.projectType || 'Custom'}
                      </span>
                      {project.websiteUrl && (
                        <a
                          href={project.websiteUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[10px] text-[#1A73E8] hover:underline"
                        >
                          <ExternalLink className="h-2.5 w-2.5" />
                          {project.websiteUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                        </a>
                      )}
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-mono font-medium ${
                      project.status === 'active' ? 'bg-emerald-50 text-emerald-700 border border-emerald-300 font-semibold shadow-2xs' : 'bg-slate-100 text-slate-600 border border-slate-200'
                    }`}
                  >
                    {project.status}
                  </span>
                </div>
                <p className="mt-2 font-mono text-[11px] font-medium text-[#1A73E8]">{project.slug}</p>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 line-clamp-2">
                  {project.description || 'No description provided.'}
                </p>
              </div>

              <div className="mt-5 flex items-center justify-between border-t border-[#DADCE0] pt-4">
                <span className="text-[11px] font-mono font-medium text-slate-500">{project.rpmLimit} RPM Limit</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setProjectToRename(project)}
                    title="Rename Project"
                    data-testid={`project-rename-btn-${project.id}`}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] transition shadow-2xs"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setProjectToClone(project)}
                    title="Clone Project (Zero-Secret)"
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] transition shadow-2xs"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleArchive(project)}
                    title={project.status === 'active' ? 'Archive Project' : 'Restore Project'}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-[#F8F9FA] hover:text-[#1A73E8] hover:border-[#1A73E8] transition shadow-2xs"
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
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-300 transition shadow-2xs"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                  <Link
                    to={`/projects/${project.id}`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1A73E8] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1765CC] shadow-sm transition"
                  >
                    Workspace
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-project-modal-title"
        >
          <form
            onSubmit={(e) => void handleCreateSubmit(e)}
            data-testid="create-project-form"
            className="w-full max-w-md space-y-4 rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-150"
          >
            <h2 id="create-project-modal-title" className="text-lg font-bold text-slate-900 tracking-tight">
              Create NOVA Project
            </h2>

            <div>
              <label className="block text-xs font-semibold text-slate-700" htmlFor="project-name">
                Project Name <span className="text-rose-500">*</span>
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
                placeholder="e.g., Portfolio Website, Chatbot, Business AI"
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs"
                autoFocus
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700" htmlFor="project-type">
                Project Type
              </label>
              <select
                id="project-type"
                value={projectType}
                onChange={(e) => setProjectType(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs cursor-pointer"
              >
                <option value="Chatbot">Chatbot</option>
                <option value="Website">Website</option>
                <option value="Web Application">Web Application</option>
                <option value="Mobile Application">Mobile Application</option>
                <option value="API">API</option>
                <option value="Custom">Custom</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700" htmlFor="project-url">
                Website URL (optional)
              </label>
              <input
                id="project-url"
                type="url"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://myportfolio.example"
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700" htmlFor="project-desc">
                Description (optional)
              </label>
              <textarea
                id="project-desc"
                rows={2}
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Primary gateway project for AI workloads"
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700" htmlFor="project-rpm">
                Project RPM Limit
              </label>
              <input
                id="project-rpm"
                type="number"
                min={1}
                max={100000}
                value={rpmLimit}
                onChange={(e) => setRpmLimit(Number(e.target.value))}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 focus:border-[#1A73E8] focus:ring-1 focus:ring-[#1A73E8] focus:outline-none shadow-2xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#DADCE0]">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-xl border border-[#DADCE0] px-4 py-2 text-xs font-medium text-slate-700 hover:bg-[#F8F9FA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                data-testid="create-project-submit-btn"
                className="rounded-xl bg-[#1A73E8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1765CC] border border-[#AECBFA]/30 disabled:opacity-50 transition"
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
