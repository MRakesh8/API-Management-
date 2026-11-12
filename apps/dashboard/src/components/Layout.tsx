import { useState } from 'react';
import {
  Activity,
  BookOpen,
  Compass,
  Cpu,
  FolderKanban,
  LogOut,
  Menu,
  Plus,
  Settings,
  X,
} from 'lucide-react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { GoogleLoginModal } from './GoogleLoginModal';

export function Layout() {
  const { authenticated, user, openAuthModal, requireAuthOrNavigate, logout, refreshAuth } =
    useAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleCreateProjectClick = () => {
    setMobileMenuOpen(false);
    requireAuthOrNavigate(
      {
        returnTo: '/projects?action=create',
        actionLabel: 'create your NOVA Project',
      },
      () => navigate('/projects?action=create'),
    );
  };

  const handleLogout = async () => {
    try {
      await logout();
      setMobileMenuOpen(false);
      navigate('/');
    } catch {
      await refreshAuth();
    }
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
      isActive
        ? 'bg-cyan-500/15 text-cyan-300'
        : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
    }`;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
              className="rounded-lg border border-slate-800 p-2 text-slate-300 hover:bg-slate-900 md:hidden"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>

            <Link to="/" className="flex items-center gap-2.5 text-white">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-indigo-600 shadow-lg shadow-cyan-500/20">
                <Cpu className="h-5 w-5 text-white" />
              </div>
              <div>
                <span className="text-base font-bold tracking-tight">NOVA</span>
                <span className="ml-1.5 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                  AI API HUB
                </span>
              </div>
            </Link>

            <nav className="hidden items-center gap-1 md:flex">
              <NavLink to="/explore" className={navLinkClass}>
                <Compass className="h-4 w-4" />
                Public Dashboard
              </NavLink>
              <NavLink to="/docs" className={navLinkClass}>
                <BookOpen className="h-4 w-4" />
                API Docs
              </NavLink>
              <NavLink to="/status" className={navLinkClass}>
                <Activity className="h-4 w-4" />
                Status
              </NavLink>
              <NavLink to="/projects" className={navLinkClass}>
                <FolderKanban className="h-4 w-4" />
                My Projects
              </NavLink>
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleCreateProjectClick}
              data-testid="nav-create-project-btn"
              className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">Create Project</span>
              <span className="sm:hidden">New</span>
            </button>

            {authenticated && user ? (
              <div className="flex items-center gap-2">
                <Link
                  to="/settings"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 hover:border-slate-700"
                >
                  {user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={user.displayName}
                      className="h-5 w-5 rounded-full"
                    />
                  ) : (
                    <Settings className="h-4 w-4 text-slate-400" />
                  )}
                  <span className="hidden max-w-[130px] truncate sm:inline">{user.displayName}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  title="Sign out"
                  data-testid="logout-btn"
                  className="rounded-xl border border-slate-800 p-2 text-slate-400 hover:bg-slate-900 hover:text-white"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal({ returnTo: '/projects', actionLabel: 'sign in to NOVA' })}
                data-testid="nav-signin-btn"
                className="rounded-xl border border-slate-700 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800"
              >
                Sign in
              </button>
            )}
          </div>
        </div>

        {mobileMenuOpen && (
          <nav className="flex flex-col gap-1 border-t border-slate-800/80 px-4 py-3 md:hidden">
            <NavLink to="/explore" onClick={() => setMobileMenuOpen(false)} className={navLinkClass}>
              <Compass className="h-4 w-4" />
              Public Dashboard
            </NavLink>
            <NavLink to="/docs" onClick={() => setMobileMenuOpen(false)} className={navLinkClass}>
              <BookOpen className="h-4 w-4" />
              API Docs
            </NavLink>
            <NavLink to="/status" onClick={() => setMobileMenuOpen(false)} className={navLinkClass}>
              <Activity className="h-4 w-4" />
              Status
            </NavLink>
            <NavLink to="/projects" onClick={() => setMobileMenuOpen(false)} className={navLinkClass}>
              <FolderKanban className="h-4 w-4" />
              My Projects
            </NavLink>
          </nav>
        )}
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <Outlet />
      </main>

      <GoogleLoginModal />
    </div>
  );
}
