import React, { useEffect, useState } from 'react';
import { Bot, FolderKanban, MessageSquare, Plus, Sparkles } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ProjectChat } from '../../components/ProjectChat';
import { useAuth } from '../../context/AuthContext';
import { cpApi, type ProjectItem } from '../../lib/api';

export function ChatPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { authenticated, loading: authLoading, openAuthModal } = useAuth();
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!authLoading && authenticated) {
      setLoading(true);
      cpApi
        .listProjects()
        .then((res) => {
          setProjects(res.projects);
          const fromParam = searchParams.get('project');
          if (fromParam && res.projects.some((p) => p.id === fromParam)) {
            setSelectedProjectId(fromParam);
          } else if (res.projects.length > 0) {
            setSelectedProjectId(res.projects[0]!.id);
          }
        })
        .finally(() => setLoading(false));
    }
  }, [authLoading, authenticated, searchParams]);

  const handleSelectProject = (id: string) => {
    setSelectedProjectId(id);
    searchParams.set('project', id);
    setSearchParams(searchParams, { replace: true });
  };

  if (authLoading) {
    return <div className="py-12 text-center text-xs font-mono text-slate-600">Loading chat session...</div>;
  }

  if (!authenticated) {
    return (
      <div className="mx-auto max-w-lg py-12 text-center">
        <div className="rounded-2xl border border-[#DADCE0] bg-[#FFFFFF] p-8">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#E8F0FE]/70 text-[#1967D2]">
            <MessageSquare className="h-6 w-6" />
          </div>
          <h2 className="text-base font-bold text-slate-900">Sign In to Use NOVA Chat</h2>
          <p className="mt-1 text-xs text-slate-600">
            Access your projects, test intelligent multi-provider routing, and chat in real-time.
          </p>
          <button
            type="button"
            onClick={() => openAuthModal({ returnTo: '/chat', actionLabel: 'use AI Chat' })}
            className="mt-4 rounded-xl bg-[#1A73E8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1765CC] transition"
          >
            Sign In
          </button>
        </div>
      </div>
    );
  }

  if (projects.length === 0 && !loading) {
    return (
      <div className="mx-auto max-w-lg py-12 text-center">
        <div className="rounded-2xl border border-dashed border-[#DADCE0] bg-[#FFFFFF] p-8">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#E8F0FE]/70 text-[#1967D2]">
            <FolderKanban className="h-6 w-6" />
          </div>
          <h2 className="text-base font-bold text-slate-900">No Projects Available</h2>
          <p className="mt-1 text-xs text-slate-600">
            Create a project first to configure provider credentials and start chatting.
          </p>
          <button
            type="button"
            onClick={() => navigate('/projects?action=create')}
            className="mt-4 rounded-xl bg-[#1A73E8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1765CC] transition"
          >
            <Plus className="h-3.5 w-3.5 inline mr-1" />
            Create Project
          </button>
        </div>
      </div>
    );
  }

  const activeProject = projects.find((p) => p.id === selectedProjectId);

  return (
    <div className="space-y-4">
      {/* Header bar with project switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold text-slate-900 tracking-tight">AI Chat</h1>
            <span className="rounded-full bg-[#E8F0FE] border border-[#AECBFA] px-2 py-0.5 text-[10px] font-mono font-semibold text-[#1967D2]">
              Unified Router
            </span>
          </div>
          <p className="text-xs text-slate-600">
            Interactive AI conversation routed through your project credentials.
          </p>
        </div>

        {/* Project Selector dropdown */}
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-600">Project:</span>
          <select
            value={selectedProjectId}
            onChange={(e) => handleSelectProject(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-[#1A73E8] focus:outline-none shadow-2xs"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.projectType || 'Project'})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Chat Interface */}
      {selectedProjectId && (
        <ProjectChat
          projectId={selectedProjectId}
          projectName={activeProject?.name}
        />
      )}
    </div>
  );
}
